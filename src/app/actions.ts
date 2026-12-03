"use server";

import { and, eq, inArray, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { inbound, orders, products, purchaseOrders, pushSubscriptions, retailers } from "@/db/schema";
import { SESSION_COOKIE, sessionToken } from "@/lib/auth";
import { SUPPLIER_GROUPS } from "@/lib/catalog";
import { askBusiness, businessSnapshot, type Turn } from "@/lib/connect/ask";
import { blendedUnitCost, CONTAINERS, planContainer, SUPPLIER_STAGES, unitCbm, type PrivateLabelLine } from "@/lib/container";
import { readerConfigured } from "@/lib/connect/read-order";
import { addDays, isIsoDate, localDate } from "@/lib/dates";
import { completeStepManually, runFulfilment } from "@/lib/fulfil";
import { draftOrderFromMessage } from "@/lib/inbox";
import { notify } from "@/lib/notify";
import { parseAddress } from "@/lib/orders";
import { liveServices } from "@/lib/services";
import { importStartingData, parseStartingData } from "@/lib/import";
import { addMovement, buildResolver, cancelOrder, getOverview, getSettings, mapTitle, receiveInbound, recordOrder, setSetting, stockByProduct } from "@/lib/inventory";
import { applyStocktake, compareCounts, parseCountReport, type Comparison } from "@/lib/reconcile";
import { shopifyConfigured, syncShopify } from "@/lib/shopify";

export type Result = { ok: boolean; message: string } | null;

const fail = (message: string): Result => ({ ok: false, message });
const done = (message: string): Result => ({ ok: true, message });
const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const dateOrToday = (form: FormData, name: string) => (isIsoDate(text(form, name)) ? text(form, name) : localDate());
const describe = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong");

function wholeNumber(value: string): number | null {
  const n = Number(value);
  return value !== "" && Number.isInteger(n) ? n : null;
}

// --------------------------------------------------------------- sign in

export async function login(_: Result, form: FormData): Promise<Result> {
  const password = process.env.APP_PASSWORD;
  if (!password) return fail("No password is set for this app yet. Add APP_PASSWORD in the hosting settings.");
  if (text(form, "password") !== password) return fail("That password is not right.");
  (await cookies()).set(SESSION_COOKIE, await sessionToken(password), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 90,
    path: "/",
  });
  redirect("/");
}

export async function logout(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}

// ---------------------------------------------------------- stock changes

export async function recordShipment(_: Result, form: FormData): Promise<Result> {
  const channel = text(form, "channel");
  if (channel !== "retail" && channel !== "shopify" && channel !== "manual") return fail("Choose where the order came from.");

  let lines: { title: string; qty: number }[];
  try {
    lines = (JSON.parse(text(form, "lines")) as { sku: string; qty: number }[])
      .filter((l) => l.sku)
      .map((l) => ({ title: l.sku, qty: Number(l.qty) }));
  } catch {
    return fail("Could not read the order lines.");
  }
  if (lines.length === 0) return fail("Add at least one item.");
  if (lines.some((l) => !Number.isInteger(l.qty) || l.qty <= 0)) return fail("Every quantity must be a whole number above zero.");

  const db = getDb();
  const resolve = await buildResolver(db);
  if (lines.some((l) => resolve(l.title).productId === null)) return fail("One of the items is not in the catalogue.");

  let ref = text(form, "ref");
  // Shopify references are stored as "#1234" so a later sync recognises the order.
  if (channel === "shopify") {
    if (!ref) return fail("Enter the Shopify order number so it is not counted twice when Shopify syncs.");
    ref = `#${ref.replace(/^#/, "")}`;
  }
  const orderedOn = dateOrToday(form, "date");
  const created = await recordOrder(
    db,
    { channel, ref: ref || `Manual ${orderedOn} ${Date.now().toString(36)}`, customer: text(form, "customer"), orderedOn, lines, deductStock: true },
    resolve,
  );
  if (created === null) return fail(`An order with reference "${ref}" is already recorded.`);
  await stockChanged();
  redirect("/orders");
}

export async function recordAdjustment(_: Result, form: FormData): Promise<Result> {
  const kind = text(form, "kind");
  const productId = wholeNumber(text(form, "productId"));
  const qty = wholeNumber(text(form, "qty"));
  if (productId === null) return fail("Choose an item.");
  if (qty === null || qty === 0) return fail("Enter a whole number other than zero.");
  if (kind === "receipt" && qty < 0) return fail("Received stock must be a positive number.");
  try {
    await addMovement(getDb(), {
      productId,
      qty,
      type: kind === "receipt" ? "receipt" : "adjustment",
      occurredOn: dateOrToday(form, "date"),
      note: text(form, "note"),
    });
  } catch (error) {
    return fail(describe(error));
  }
  await stockChanged();
  redirect("/");
}

// ----------------------------------------------------------------- orders

export async function cancelOrderAction(form: FormData): Promise<void> {
  const id = wholeNumber(text(form, "id"));
  if (id !== null) await cancelOrder(getDb(), id, localDate());
  await stockChanged();
}

export async function mapTitleAction(form: FormData): Promise<void> {
  const key = text(form, "key");
  const target = text(form, "productId");
  const multiplier = wholeNumber(text(form, "multiplier")) ?? 1;
  if (!key || !target || multiplier < 1) return;
  await mapTitle(getDb(), key, { productId: target === "ignore" ? null : Number(target), multiplier });
  revalidatePath("/", "layout");
}

export async function syncShopifyAction(): Promise<Result> {
  if (!shopifyConfigured()) return fail("Shopify is not connected yet. See Settings for what is needed.");
  try {
    const db = getDb();
    const r = await syncShopify(db, (orderId, name) => notify(db, `New Shopify order ${name}`, "Waiting for your approval.", orderId));
    revalidatePath("/", "layout");
    return done(`Checked ${r.fetched} Shopify orders: ${r.added} new, ${r.cancelled} cancelled.`);
  } catch (error) {
    return fail(describe(error));
  }
}

// --------------------------------------------------------------- incoming

export async function addInbound(_: Result, form: FormData): Promise<Result> {
  const lines = parseCountReport(text(form, "lines"));
  if (lines.length === 0) return fail("Enter one item per line: the SKU, then the quantity.");
  const eta = text(form, "eta");
  if (eta && !isIsoDate(eta)) return fail("The arrival date is not valid.");

  const db = getDb();
  const resolve = await buildResolver(db);
  const rows = [];
  const unknown = [];
  for (const line of lines) {
    const match = resolve(line.label);
    if (match.productId === null || line.qty <= 0) unknown.push(line.label);
    else rows.push({ productId: match.productId, qty: line.qty * match.multiplier, eta: eta || null, note: text(form, "note") || null });
  }
  if (unknown.length > 0) return fail(`Nothing was added. Not recognised: ${unknown.join(", ")}`);
  await db.insert(inbound).values(rows);
  revalidatePath("/", "layout");
  return done(`Added ${rows.length} incoming ${rows.length === 1 ? "line" : "lines"}.`);
}

export async function receiveInboundAction(form: FormData): Promise<void> {
  const id = wholeNumber(text(form, "id"));
  if (id !== null) await receiveInbound(getDb(), id, localDate());
  await stockChanged();
}

export async function removeInboundAction(form: FormData): Promise<void> {
  const id = wholeNumber(text(form, "id"));
  if (id !== null) await getDb().delete(inbound).where(eq(inbound.id, id));
  revalidatePath("/", "layout");
}

// -------------------------------------------------------------- reconcile

export async function compareCountsAction(report: string): Promise<Comparison | null> {
  const lines = parseCountReport(report);
  return lines.length === 0 ? null : compareCounts(getDb(), lines);
}

export async function applyStocktakeAction(accepted: { productId: number; counted: number }[], note: string): Promise<Result> {
  if (!accepted.every((a) => Number.isInteger(a.productId) && Number.isInteger(a.counted))) return fail("Could not read the counts.");
  const applied = await applyStocktake(getDb(), accepted, localDate(), note.trim() || "Warehouse count");
  await stockChanged();
  return done(`Updated ${applied} ${applied === 1 ? "item" : "items"} to match the warehouse count.`);
}

// --------------------------------------------------------------- settings

export async function saveSettings(_: Result, form: FormData): Promise<Result> {
  const lead = wholeNumber(text(form, "leadTimeDays"));
  const cover = wholeNumber(text(form, "targetCoverDays"));
  const container = wholeNumber(text(form, "containerUnits"));
  const share = wholeNumber(text(form, "orderNowPercent"));
  if (lead === null || lead < 1 || lead > 365) return fail("Lead time must be between 1 and 365 days.");
  if (cover === null || cover < 1 || cover > 730) return fail("Target stock must be between 1 and 730 days.");
  if (container === null || container < 1) return fail("Container size must be at least 1.");
  if (share === null || share < 1 || share > 100) return fail("The order-now threshold must be between 1 and 100%.");
  const growth = wholeNumber(text(form, "growthPercent"));
  if (growth === null || growth < 0 || growth > 300) return fail("Expected growth must be between 0 and 300%.");
  const db = getDb();
  await setSetting(db, "leadTimeDays", lead);
  await setSetting(db, "targetCoverDays", cover);
  await setSetting(db, "containerUnits", container);
  await setSetting(db, "orderNowShare", share / 100);
  await setSetting(db, "growthRate", growth / 100);
  revalidatePath("/", "layout");
  return done("Saved.");
}

export async function importData(_: Result, form: FormData): Promise<Result> {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("Choose the starting-data file first.");
  try {
    const r = await importStartingData(getDb(), parseStartingData(await file.text()));
    revalidatePath("/", "layout");
    return done(
      `Loaded opening stock for ${r.opening} items, ${r.costs} costs and ${r.orders} past orders` +
        (r.skippedOrders ? ` (${r.skippedOrders} were already there).` : "."),
    );
  } catch (error) {
    return fail(describe(error));
  }
}

// ------------------------------------------------------ approval workflow

const addressFrom = (form: FormData) =>
  JSON.stringify({
    name: text(form, "shipName"),
    company: text(form, "shipCompany") || undefined,
    line1: text(form, "shipLine1"),
    line2: text(form, "shipLine2") || undefined,
    city: text(form, "shipCity"),
    region: text(form, "shipRegion").toUpperCase(),
    postal: text(form, "shipPostal").toUpperCase(),
    country: (text(form, "shipCountry") || "CA").toUpperCase(),
    phone: text(form, "shipPhone") || undefined,
  });

const dollars = (value: string): number | null => {
  const n = Number(value);
  return value !== "" && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};

/** Refreshes every page after stock or an order changed. */
async function stockChanged(): Promise<void> {
  revalidatePath("/", "layout");
}

export async function createOrder(_: Result, form: FormData): Promise<Result> {
  let lines: { title: string; qty: number }[];
  try {
    lines = (JSON.parse(text(form, "lines")) as { sku: string; qty: number }[]).filter((l) => l.sku).map((l) => ({ title: l.sku, qty: Number(l.qty) }));
  } catch {
    return fail("Could not read the order lines.");
  }
  if (lines.length === 0) return fail("Add at least one item.");
  if (lines.some((l) => !Number.isInteger(l.qty) || l.qty <= 0)) return fail("Every quantity must be a whole number above zero.");

  const db = getDb();
  const retailerId = wholeNumber(text(form, "retailerId"));
  const [retailer] = retailerId ? await db.select().from(retailers).where(eq(retailers.id, retailerId)) : [];
  const typed = addressFrom(form);
  const orderedOn = dateOrToday(form, "date");
  const ref = text(form, "ref") || `Order ${orderedOn} ${Date.now().toString(36)}`;
  const id = await recordOrder(
    db,
    {
      channel: retailer ? "retail" : "manual",
      ref,
      customer: retailer?.name ?? text(form, "shipName"),
      orderedOn,
      lines,
      deductStock: true,
      status: "pending",
      retailerId: retailer?.id ?? null,
      shipTo: parseAddress(typed) ? typed : (retailer?.address ?? typed),
    },
    await buildResolver(db),
  );
  if (id === null) return fail(`An order with reference "${ref}" is already recorded.`);
  await stockChanged();
  redirect(`/orders/${id}`);
}

export async function draftFromMessage(_: Result, form: FormData): Promise<Result> {
  const message = text(form, "message");
  if (!message) return fail("Paste the email or text message first.");
  if (!readerConfigured()) return fail("The order reader is not connected yet (it needs an Anthropic API key). Enter the order below instead.");
  let result;
  try {
    result = await draftOrderFromMessage(getDb(), message, localDate());
  } catch (error) {
    return fail(describe(error));
  }
  if (result.orderId === null) return fail(result.reason ?? "No order found in that message.");
  await stockChanged();
  redirect(`/orders/${result.orderId}`);
}

export async function approveOrder(form: FormData): Promise<void> {
  const id = wholeNumber(text(form, "id"));
  if (id === null) return;
  const db = getDb();
  await runFulfilment(db, id, liveServices(db, await getSettings(db)), localDate(), { acceptRate: text(form, "acceptRate") === "yes" });
  await stockChanged();
}

export async function standbyOrder(form: FormData): Promise<void> {
  const id = wholeNumber(text(form, "id"));
  if (id === null) return;
  await getDb().update(orders).set({ status: "standby" }).where(and(eq(orders.id, id), inArray(orders.status, ["pending", "attention"])));
  revalidatePath("/", "layout");
}

export async function completeStep(form: FormData): Promise<void> {
  const id = wholeNumber(text(form, "id"));
  const step = text(form, "step");
  if (id === null || (step !== "label" && step !== "warehouse" && step !== "billing")) return;
  const db = getDb();
  await completeStepManually(db, id, step, {
    carrier: text(form, "carrier"),
    tracking: text(form, "tracking"),
    labelCostCents: dollars(text(form, "labelCost")) ?? undefined,
    invoiceNumber: text(form, "invoiceNumber"),
  });
  await runFulfilment(db, id, liveServices(db, await getSettings(db)), localDate());
  await stockChanged();
}

export async function saveShipTo(form: FormData): Promise<void> {
  const id = wholeNumber(text(form, "id"));
  if (id === null) return;
  const retailerId = wholeNumber(text(form, "retailerId"));
  const db = getDb();
  const [retailer] = retailerId ? await db.select().from(retailers).where(eq(retailers.id, retailerId)) : [];
  await db
    .update(orders)
    .set({ shipTo: addressFrom(form), ...(retailer ? { retailerId: retailer.id, customer: retailer.name, channel: "retail" } : {}), attention: null })
    .where(eq(orders.id, id));
  revalidatePath("/", "layout");
}

export async function togglePaid(form: FormData): Promise<void> {
  const id = wholeNumber(text(form, "id"));
  if (id === null) return;
  const db = getDb();
  const [order] = await db.select().from(orders).where(eq(orders.id, id));
  if (order) await db.update(orders).set({ paidOn: order.paidOn ? null : localDate() }).where(eq(orders.id, id));
  revalidatePath("/", "layout");
}

export async function saveRetailer(_: Result, form: FormData): Promise<Result> {
  const name = text(form, "name");
  if (!name) return fail("Give the retailer a name.");
  const terms = wholeNumber(text(form, "termsDays")) ?? 14;
  if (terms < 0 || terms > 120) return fail("Payment terms must be between 0 and 120 days.");
  const address = addressFrom(form);
  const values = {
    name,
    emails: text(form, "emails"),
    termsDays: terms,
    squareCustomerId: text(form, "squareCustomerId") || null,
    address: parseAddress(address) ? address : null,
  };
  const id = wholeNumber(text(form, "id"));
  const db = getDb();
  try {
    if (id === null) await db.insert(retailers).values(values);
    else await db.update(retailers).set(values).where(eq(retailers.id, id));
  } catch {
    return fail(`A retailer named "${name}" already exists.`);
  }
  revalidatePath("/", "layout");
  return done("Saved.");
}

export async function saveProductDetails(_: Result, form: FormData): Promise<Result> {
  const id = wholeNumber(text(form, "id"));
  if (id === null) return fail("Unknown item.");
  const size = (name: string) => {
    const n = wholeNumber(text(form, name));
    return n !== null && n > 0 ? n : null;
  };
  await getDb()
    .update(products)
    .set({
      wholesaleCents: dollars(text(form, "wholesale")),
      costUsdCents: dollars(text(form, "costUsd")),
      unitCostCents: dollars(text(form, "unitCost")),
      maxLabelCents: dollars(text(form, "maxLabel")),
      maxLabelSingleCents: dollars(text(form, "maxLabelSingle")),
      cbm: Number(text(form, "cbm")) > 0 ? Number(text(form, "cbm")) : null,
      weightLb: size("weightLb"),
      lengthIn: size("lengthIn"),
      widthIn: size("widthIn"),
      heightIn: size("heightIn"),
    })
    .where(eq(products.id, id));
  revalidatePath("/", "layout");
  return done("Saved.");
}

export async function saveFulfilmentSettings(_: Result, form: FormData): Promise<Result> {
  const limit = dollars(text(form, "defaultMaxLabel"));
  const percent = wholeNumber(text(form, "shippingMarkupPercent"));
  const minimum = dollars(text(form, "shippingMarkupMin"));
  const tax = Number(text(form, "taxPercent"));
  if (limit === null || limit === 0) return fail("Enter the label price limit in dollars.");
  if (percent === null || percent < 0 || percent > 200) return fail("The shipping markup must be between 0 and 200%.");
  if (minimum === null) return fail("Enter the minimum shipping markup in dollars.");
  if (!Number.isFinite(tax) || tax < 0 || tax > 30) return fail("Tax must be between 0 and 30%.");
  const from = addressFrom(form);
  if (!parseAddress(from)) return fail("Nothing was saved: the warehouse address needs a name, street, city, province and postal code.");
  const db = getDb();
  await setSetting(db, "defaultMaxLabelCents", limit);
  await setSetting(db, "shippingMarkupPercent", percent);
  await setSetting(db, "shippingMarkupMinCents", minimum);
  await setSetting(db, "taxPercent", tax);
  await setSetting(db, "invoiceMode", text(form, "invoiceMode") === "send" ? "send" : "draft");
  await setSetting(db, "pickupMode", text(form, "pickupMode") === "prescheduled" ? "prescheduled" : "schedule");
  await setSetting(db, "warehouseEmail", text(form, "warehouseEmail"));
  await setSetting(db, "invoiceNote", text(form, "invoiceNote"));
  await setSetting(db, "shipFrom", from);
  revalidatePath("/", "layout");
  return done("Saved.");
}

export async function savePushSubscription(subscription: string): Promise<Result> {
  let endpoint: unknown;
  try {
    endpoint = JSON.parse(subscription).endpoint;
  } catch {
    return fail("Could not read the subscription.");
  }
  if (typeof endpoint !== "string" || !endpoint.startsWith("https://")) return fail("Could not read the subscription.");
  const db = getDb();
  await db.insert(pushSubscriptions).values({ endpoint, subscription }).onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { subscription } });
  await notify(db, "Notifications are on", "This device will be told about new orders and anything that needs a decision.");
  return done("Notifications are on for this device. A test was sent.");
}

// --------------------------------------------------------- supplier orders

export async function createPurchaseOrder(form: FormData): Promise<void> {
  const group = text(form, "group");
  const supplier = SUPPLIER_GROUPS.find((g) => g.key === group);
  if (!supplier) return;
  const db = getDb();
  const today = localDate();
  const { rows, settings } = await getOverview(db, today);
  const lines = rows
    .filter((r) => r.product.supplierGroup === group && r.forecast.suggestedQty > 0)
    .map((r) => ({ productId: r.product.id, qty: r.forecast.suggestedQty, costUsd: (r.product.costUsdCents ?? 0) / 100 }));
  const duty = { mattress: settings.dutyMattressPercent, pillow: settings.dutyPillowPercent, sleepkit: settings.dutySleepkitPercent }[supplier.key];
  const [po] = await db
    .insert(purchaseOrders)
    .values({
      supplierGroup: group,
      title: `${supplier.name} order, ${today}`,
      lines: JSON.stringify(lines),
      createdOn: today,
      capacityCbm: CONTAINERS[1].cbm,
      fxRate: settings.fxRate,
      dutyPercent: duty,
    })
    .returning();
  redirect(`/incoming/${po.id}`);
}

const amount = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0);

export async function savePurchaseOrder(_: Result, form: FormData): Promise<Result> {
  const id = wholeNumber(text(form, "id"));
  if (id === null) return fail("Unknown order.");
  let lines: { productId: number; qty: number; costUsd: number }[];
  let plLines: PrivateLabelLine[];
  try {
    lines = (JSON.parse(text(form, "lines")) as { productId: number; qty: number; costUsd: number }[])
      .filter((l) => Number.isInteger(l.productId) && Number.isInteger(l.qty) && l.qty > 0)
      .map((l) => ({ productId: l.productId, qty: l.qty, costUsd: amount(l.costUsd) }));
    plLines = (JSON.parse(text(form, "plLines")) as PrivateLabelLine[])
      .filter((l) => typeof l.name === "string" && l.name.trim())
      .map((l) => ({ name: l.name.trim(), qty: Math.round(amount(l.qty)), cbm: amount(l.cbm), weightKg: amount(l.weightKg), costUsd: amount(l.costUsd), sellCad: amount(l.sellCad) }));
  } catch {
    return fail("Could not read the order lines.");
  }
  const eta = text(form, "eta");
  if (eta && !isIsoDate(eta)) return fail("The arrival date is not valid.");
  const fxRate = Number(text(form, "fxRate"));
  if (!Number.isFinite(fxRate) || fxRate <= 0) return fail("Enter the US dollar exchange rate, for example 1.40.");
  const db = getDb();
  const [po] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, id));
  if (!po || po.status !== "draft") return fail("This order has already been placed and can no longer be edited.");
  const title = text(form, "title") || po.title;
  await db
    .update(purchaseOrders)
    .set({
      title,
      anchorCustomer: text(form, "anchorCustomer") || null,
      anchorUnits: plLines.reduce((sum, l) => sum + l.qty, 0),
      capacityCbm: amount(Number(text(form, "capacityCbm"))),
      fxRate,
      dutyPercent: amount(Number(text(form, "dutyPercent"))),
      freightCents: dollars(text(form, "freight")) ?? 0,
      otherCents: dollars(text(form, "other")) ?? 0,
      eta: eta || null,
      note: text(form, "note") || null,
      lines: JSON.stringify(lines),
      plLines: JSON.stringify(plLines),
    })
    .where(eq(purchaseOrders.id, id));

  if (text(form, "intent") === "place") {
    if (lines.length === 0) return fail("Add at least one LOAFY item before placing the order.");
    // Without a stated arrival date, use the usual pace: ready, shipped, then in transit.
    const arrival = eta || addDays(localDate(), SUPPLIER_STAGES.readyAfterDays + SUPPLIER_STAGES.shipsAfterReadyDays + SUPPLIER_STAGES.transitDays);
    await db.insert(inbound).values(lines.map((l) => ({ productId: l.productId, qty: l.qty, eta: arrival, note: title, poId: id })));
    await db.update(purchaseOrders).set({ status: "ordered", orderedOn: localDate(), eta: eta || null }).where(eq(purchaseOrders.id, id));
    await stockChanged();
    return done("Marked as ordered. These units now count as incoming stock.");
  }
  revalidatePath("/", "layout");
  return done("Saved.");
}

/** Adds a received supplier order to stock and blends its landed cost into each item's unit cost. */
export async function receivePurchaseOrder(form: FormData): Promise<void> {
  const id = wholeNumber(text(form, "id"));
  if (id === null) return;
  const db = getDb();
  const today = localDate();
  const [po] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, id));
  if (!po || po.status !== "ordered") return;

  const all = new Map((await db.select().from(products)).map((p) => [p.id, p]));
  const stock = await stockByProduct(db);
  const own = (JSON.parse(po.lines) as { productId: number; qty: number; costUsd: number }[]).map((l) => ({ ...l, cbm: unitCbm(all.get(l.productId)), dutyPercent: all.get(l.productId)?.dutyPercent }));
  const plan = planContainer({ own, privateLabel: [], capacityCbm: 0, fxRate: po.fxRate ?? 1, dutyPercent: po.dutyPercent ?? 0, gstPercent: 0, freightCad: po.freightCents / 100, otherCad: po.otherCents / 100 });
  for (const line of own) {
    const product = all.get(line.productId);
    const landed = plan.landed.find((l) => l.productId === line.productId);
    // An item entered without a purchase price keeps the cost it already has.
    if (!product || !landed || line.costUsd <= 0) continue;
    await db
      .update(products)
      .set({ unitCostCents: blendedUnitCost(stock.get(product.id) ?? 0, product.unitCostCents, line.qty, landed.unitCad * 100), costUsdCents: Math.round(line.costUsd * 100) })
      .where(eq(products.id, product.id));
  }
  for (const row of await db.select().from(inbound).where(and(eq(inbound.poId, id), isNull(inbound.receivedOn)))) {
    await receiveInbound(db, row.id, today);
  }
  await db.update(purchaseOrders).set({ status: "received" }).where(eq(purchaseOrders.id, id));
  await stockChanged();
}

/** Records a milestone on a placed supplier order (or clears it if pressed again). */
export async function togglePurchaseOrderMilestone(form: FormData): Promise<void> {
  const id = wholeNumber(text(form, "id"));
  const which = text(form, "milestone");
  if (id === null || (which !== "depositPaidOn" && which !== "balancePaidOn" && which !== "shippedOn")) return;
  const db = getDb();
  const [po] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, id));
  if (!po || po.status === "draft") return;
  const today = localDate();
  await db.update(purchaseOrders).set({ [which]: po[which] ? null : today }).where(eq(purchaseOrders.id, id));
  // Once it has shipped, incoming stock is expected a transit time later unless an arrival date was given.
  if (which === "shippedOn" && !po.eta) {
    const shipped = po.shippedOn ? null : today;
    const arrival = addDays(shipped ?? addDays(po.orderedOn ?? today, SUPPLIER_STAGES.readyAfterDays + SUPPLIER_STAGES.shipsAfterReadyDays), SUPPLIER_STAGES.transitDays);
    await db.update(inbound).set({ eta: arrival }).where(and(eq(inbound.poId, id), isNull(inbound.receivedOn)));
  }
  revalidatePath("/", "layout");
}

export async function deletePurchaseOrder(form: FormData): Promise<void> {
  const id = wholeNumber(text(form, "id"));
  if (id === null) return;
  await getDb().delete(purchaseOrders).where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.status, "draft")));
  redirect("/incoming");
}

// -------------------------------------------------------------------- ask

export async function askQuestion(conversation: Turn[]): Promise<{ ok: boolean; answer: string }> {
  if (!readerConfigured()) return { ok: false, answer: "The assistant is not connected yet. It needs an Anthropic API key (see the README)." };
  const turns = conversation.filter((t) => (t.role === "user" || t.role === "assistant") && typeof t.content === "string" && t.content.trim()).slice(-20);
  if (turns.length === 0 || turns[turns.length - 1].role !== "user") return { ok: false, answer: "Ask a question first." };
  try {
    return { ok: true, answer: await askBusiness(await businessSnapshot(getDb(), localDate()), turns) };
  } catch (error) {
    return { ok: false, answer: describe(error) };
  }
}

export async function saveImportSettings(_: Result, form: FormData): Promise<Result> {
  const fx = Number(text(form, "fxRate"));
  if (!Number.isFinite(fx) || fx <= 0 || fx > 5) return fail("Enter the exchange rate as Canadian dollars per US dollar, for example 1.40.");
  const duties = ["dutyMattressPercent", "dutyPillowPercent", "dutySleepkitPercent"] as const;
  const values = duties.map((name) => Number(text(form, name)));
  if (values.some((v) => !Number.isFinite(v) || v < 0 || v > 100)) return fail("Duty rates must be between 0 and 100%.");
  const db = getDb();
  await setSetting(db, "fxRate", fx);
  for (const [i, name] of duties.entries()) await setSetting(db, name, values[i]);
  await setSetting(db, "ordersAddress", text(form, "ordersAddress"));
  revalidatePath("/", "layout");
  return done("Saved.");
}
