import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { orderLines, orders, products, retailers } from "@/db/schema";
import { addDays } from "./dates";
import { getSettings, type AppSettings } from "./inventory";
import { money, parseAddress, shippingCharge, warehouseEmail, type Address } from "./orders";

export type Package = { description: string; weightLb: number; lengthIn: number; widthIn: number; heightIn: number };
export type Rate = { serviceId: string; carrier: string; service: string; totalCents: number; transitDays: number | null };
export type Booked = { shipmentId: string; carrier: string; tracking: string; trackingUrl: string | null; labelUrl: string | null; costCents: number };
export type Attachment = { filename: string; contentType: string; content: Uint8Array };

export type InvoiceRequest = {
  customerId: string;
  reference: string;
  lines: { name: string; qty: number; unitCents: number }[];
  shippingCents: number;
  taxPercent: number;
  dueDate: string;
  note: string;
  send: boolean;
};

/** The outside services fulfilment uses. Any that are missing fall back to a manual step. */
export type Services = {
  carrier?: {
    quote(from: Address, to: Address, packages: Package[]): Promise<Rate[]>;
    book(from: Address, to: Address, packages: Package[], rate: Rate, reference: string): Promise<Booked>;
  };
  mailer?: { send(message: { to: string; subject: string; text: string; attachments?: Attachment[] }): Promise<void> };
  invoicer?: { create(invoice: InvoiceRequest): Promise<{ id: string; number: string | null; url: string | null; orderId?: string | null; totalCents?: number | null }> };
  storefront?: { fulfil(orderName: string, tracking: { number: string; company: string | null; url: string | null }): Promise<void> };
  fetchLabel?: (url: string) => Promise<Uint8Array>;
  notify: (title: string, body: string, orderId: number) => Promise<void>;
};

type Order = typeof orders.$inferSelect;
type Line = { qty: number; product: typeof products.$inferSelect };

/** Thrown to stop fulfilment and hand the order to a person, with the reason. */
class Hold extends Error {}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function packagesFor(lines: Line[]): Package[] {
  const missing = lines.filter(({ product: p }) => !p.weightLb || !p.lengthIn || !p.widthIn || !p.heightIn).map((l) => l.product.name);
  if (missing.length > 0) throw new Hold(`Add the shipping box size and weight for: ${[...new Set(missing)].join(", ")}.`);
  return lines.flatMap(({ qty, product: p }) =>
    Array.from({ length: Math.ceil(qty / p.packSize) }, () => ({
      description: p.name,
      weightLb: p.weightLb!,
      lengthIn: p.lengthIn!,
      widthIn: p.widthIn!,
      heightIn: p.heightIn!,
    })),
  );
}

/**
 * The most this order's labels may cost in total without asking. Each full box
 * counts at the item's limit (or the default). A part-filled carton counts
 * between the single-unit limit and the full-carton limit, by how full it is.
 */
export function labelLimitCents(lines: Line[], settings: Pick<AppSettings, "defaultMaxLabelCents">): number {
  return lines.reduce((sum, { qty, product: p }) => {
    const full = p.maxLabelCents ?? settings.defaultMaxLabelCents;
    const loose = qty % p.packSize;
    const single = p.maxLabelSingleCents ?? full;
    const partBox = loose === 0 ? 0 : p.packSize <= 1 ? full : single + ((full - single) * (loose - 1)) / (p.packSize - 1);
    return sum + Math.floor(qty / p.packSize) * full + Math.round(partBox);
  }, 0);
}

async function bookLabel(db: Db, order: Order, lines: Line[], settings: AppSettings, services: Services, acceptRate: boolean): Promise<void> {
  if (!services.carrier) throw new Hold("Freightcom is not connected. Book the label yourself, then enter the tracking number and cost below.");
  const to = parseAddress(order.shipTo);
  if (!to) throw new Hold("Add a complete ship-to address.");
  const from = parseAddress(settings.shipFrom);
  if (!from) throw new Hold("Add the warehouse address in Settings so labels have somewhere to ship from.");
  const packages = packagesFor(lines);

  const rates = await services.carrier.quote(from, to, packages);
  if (rates.length === 0) throw new Hold("Freightcom returned no rates for this shipment.");
  const best = rates.reduce((a, b) => (b.totalCents < a.totalCents ? b : a));
  const limit = labelLimitCents(lines, settings);
  if (best.totalCents > limit && !acceptRate) {
    throw new Hold(
      `The cheapest label is ${money(best.totalCents)} (${best.carrier} ${best.service}) for ${packages.length} ${packages.length === 1 ? "box" : "boxes"}. ` +
        `Your limit for this order is ${money(limit)}. Nothing has been booked.`,
    );
  }

  const booked = await services.carrier.book(from, to, packages, best, `LOAFY-${order.id}`);
  await db
    .update(orders)
    .set({
      labelStep: "done",
      carrier: booked.carrier,
      tracking: booked.tracking,
      trackingUrl: booked.trackingUrl,
      labelUrl: booked.labelUrl,
      shipmentId: booked.shipmentId,
      labelCostCents: booked.costCents,
      shippingChargeCents: shippingCharge(booked.costCents, settings, order.id),
    })
    .where(eq(orders.id, order.id));
}

async function emailWarehouse(db: Db, order: Order, lines: Line[], settings: AppSettings, services: Services): Promise<void> {
  if (!services.mailer || !settings.warehouseEmail) {
    throw new Hold("Email is not connected. Send the order to the warehouse yourself (the text is below), then mark it sent.");
  }
  let attachments: Attachment[] | undefined;
  if (order.labelUrl && services.fetchLabel) {
    try {
      attachments = [{ filename: `label-${order.id}.pdf`, contentType: "application/pdf", content: await services.fetchLabel(order.labelUrl) }];
    } catch {
      // The email still goes out with a link to the label.
    }
  }
  const email = warehouseEmail(order, parseAddress(order.shipTo), lines.map((l) => ({ sku: l.product.sku, name: l.product.name, qty: l.qty })), Boolean(attachments));
  await services.mailer.send({ to: settings.warehouseEmail, ...email, attachments });
  await db.update(orders).set({ warehouseStep: "done" }).where(eq(orders.id, order.id));
}

async function bill(db: Db, order: Order, lines: Line[], settings: AppSettings, services: Services, today: string): Promise<void> {
  if (order.channel === "shopify") {
    if (!order.tracking) throw new Hold("There is no tracking number to send to Shopify yet.");
    if (!services.storefront) throw new Hold("Shopify is not connected for updates. Add the tracking number to the Shopify order yourself, then mark it done.");
    await services.storefront.fulfil(order.ref, { number: order.tracking, company: order.carrier, url: order.trackingUrl });
    await db.update(orders).set({ billingStep: "done" }).where(eq(orders.id, order.id));
    return;
  }
  if (order.channel !== "retail") {
    await db.update(orders).set({ billingStep: "skipped" }).where(eq(orders.id, order.id));
    return;
  }

  if (!services.invoicer) throw new Hold("Square is not connected. Create the invoice yourself, then mark it done.");
  const [retailer] = order.retailerId ? await db.select().from(retailers).where(eq(retailers.id, order.retailerId)) : [];
  if (!retailer) throw new Hold("Choose which retailer this order is for, so it can be invoiced.");
  if (!retailer.squareCustomerId) throw new Hold(`Add ${retailer.name}'s Square customer on the Retailers page.`);
  const unpriced = lines.filter((l) => l.product.wholesaleCents === null).map((l) => l.product.name);
  if (unpriced.length > 0) throw new Hold(`Add a wholesale price for: ${[...new Set(unpriced)].join(", ")}.`);

  const subtotal = lines.reduce((sum, l) => sum + l.qty * l.product.wholesaleCents!, 0) + (order.shippingChargeCents ?? 0);
  const tax = Math.round(subtotal * (settings.taxPercent / 100));
  const invoice = await services.invoicer.create({
    customerId: retailer.squareCustomerId,
    reference: order.ref,
    lines: lines.map((l) => ({ name: l.product.name, qty: l.qty, unitCents: l.product.wholesaleCents! })),
    shippingCents: order.shippingChargeCents ?? 0,
    taxPercent: settings.taxPercent,
    dueDate: addDays(today, retailer.termsDays),
    note: settings.invoiceNote,
    send: settings.invoiceMode === "send",
  });
  await db
    .update(orders)
    .set({
      billingStep: "done",
      invoiceId: invoice.id,
      invoiceNumber: invoice.number,
      invoiceUrl: invoice.url,
      squareOrderId: invoice.orderId ?? null,
      invoiceTotalCents: invoice.totalCents ?? subtotal + tax,
      taxCents: tax,
      taxDetail: JSON.stringify({ GST: tax }),
    })
    .where(eq(orders.id, order.id));
}

/**
 * Carries an approved order as far as it can go: label, warehouse email, then
 * tracking (Shopify) or invoice (retailers). Each finished step is saved, so
 * running this again continues where it stopped and never repeats a step.
 * When a step needs a person, the order is parked with the reason.
 */
export async function runFulfilment(db: Db, orderId: number, services: Services, today: string, options: { acceptRate?: boolean } = {}): Promise<void> {
  const load = async () => (await db.select().from(orders).where(eq(orders.id, orderId)))[0];
  const first = await load();
  if (!first || first.cancelled || first.status === "fulfilled") return;

  const lines: Line[] = (
    await db
      .select({ qty: orderLines.qty, product: products })
      .from(orderLines)
      .innerJoin(products, eq(products.id, orderLines.productId))
      .where(eq(orderLines.orderId, orderId))
  ).filter((l) => l.qty > 0);
  const settings = await getSettings(db);

  try {
    if (lines.length === 0) throw new Hold("None of this order's items are recognised. Map them on the Orders page first.");
    if (first.labelStep === "todo") await bookLabel(db, first, lines, settings, services, options.acceptRate ?? false);
    const labelled = await load();
    if (labelled.warehouseStep === "todo") await emailWarehouse(db, labelled, lines, settings, services);
    const sent = await load();
    if (sent.billingStep === "todo") await bill(db, sent, lines, settings, services, today);
    await db.update(orders).set({ status: "fulfilled", attention: null }).where(eq(orders.id, orderId));
  } catch (error) {
    const reason = error instanceof Hold ? error.message : `Something went wrong: ${errorText(error)}. Nothing after this step has run.`;
    await db.update(orders).set({ status: "attention", attention: reason }).where(eq(orders.id, orderId));
    // Tell the owner once per distinct problem, not on every retry.
    if (reason !== first.attention) await services.notify(`${first.customer ?? first.ref} needs you`, reason, orderId);
  }
}

export type StepName = "label" | "warehouse" | "billing";

/** Records that a person did a step by hand, so fulfilment can carry on past it. */
export async function completeStepManually(
  db: Db,
  orderId: number,
  step: StepName,
  details: { carrier?: string; tracking?: string; labelCostCents?: number; invoiceNumber?: string } = {},
): Promise<void> {
  const settings = await getSettings(db);
  const update: Partial<Order> =
    step === "label"
      ? {
          labelStep: "done",
          carrier: details.carrier || null,
          tracking: details.tracking || null,
          labelCostCents: details.labelCostCents ?? null,
          shippingChargeCents: details.labelCostCents !== undefined ? shippingCharge(details.labelCostCents, settings, orderId) : null,
        }
      : step === "warehouse"
        ? { warehouseStep: "done" }
        : { billingStep: "done", invoiceNumber: details.invoiceNumber || null };
  await db.update(orders).set(update).where(eq(orders.id, orderId));
}
