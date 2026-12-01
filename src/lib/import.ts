import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { movements, products, retailers, settings as settingsTable } from "@/db/schema";
import { addDays, isIsoDate } from "./dates";
import { buildResolver, getSettings, recordOrder, setSetting, type AppSettings } from "./inventory";

/**
 * The private starting data: stock counts, unit costs and past sales.
 * Kept out of the code repository and loaded once through Settings.
 */
export type StartingData = {
  /** The day the stock counts were true. */
  asOf: string;
  opening: { sku: string; qty: number }[];
  costs?: { sku: string; unitCostCents: number }[];
  /** What retailers are invoiced per unit. */
  wholesale?: { sku: string; cents: number }[];
  retailers?: { name: string; emails?: string; squareCustomerId?: string | null; termsDays?: number; address?: Record<string, string> | null }[];
  /** Settings to apply where nothing has been set yet (warehouse email, invoice note, ...). */
  settings?: Record<string, string | number>;
  history?: {
    channel: "shopify" | "retail" | "private_label" | "other";
    ref: string;
    customer?: string;
    date: string;
    lines: { sku: string; qty: number }[];
    /** Sales before tax and shipping, in cents. */
    revenueCents?: number | null;
    shippingRevenueCents?: number | null;
    /** What was sold, in words, for sales that are not stock items (private label, other). */
    note?: string;
    invoice?: { id?: string; number?: string; totalCents?: number | null; paidOn?: string | null; squareOrderId?: string };
    tax?: { cents: number; detail?: Record<string, number> };
  }[];
  /** Per-item supplier facts and shipping rules. Only the fields given are set. */
  items?: { sku: string; costUsdCents?: number; cbm?: number; dutyPercent?: number; maxLabelCents?: number; maxLabelSingleCents?: number; wholesaleCents?: number }[];
};

export type ImportResult = { opening: number; costs: number; orders: number; skippedOrders: number };

export function parseStartingData(json: string): StartingData {
  let data: StartingData;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error("That file is not valid JSON");
  }
  if (!data || !isIsoDate(data.asOf) || !Array.isArray(data.opening)) {
    throw new Error('The file needs an "asOf" date and an "opening" list');
  }
  return data;
}

/** Loads starting data. Opening stock is only set for products that have no ledger entries yet. */
export async function importStartingData(db: Db, data: StartingData): Promise<ImportResult> {
  const all = await db.select().from(products);
  const bySku = new Map(all.map((p) => [p.sku, p]));
  const unknown = [...data.opening, ...(data.costs ?? []), ...(data.wholesale ?? []), ...(data.items ?? []), ...(data.history ?? []).flatMap((o) => o.lines)]
    .map((r) => r.sku)
    .filter((sku) => !bySku.has(sku));
  if (unknown.length > 0) throw new Error(`Unknown SKUs in file: ${[...new Set(unknown)].join(", ")}`);

  const result: ImportResult = { opening: 0, costs: 0, orders: 0, skippedOrders: 0 };
  const hasLedger = new Set((await db.selectDistinct({ id: movements.productId }).from(movements)).map((r) => r.id));

  for (const row of data.opening) {
    const product = bySku.get(row.sku)!;
    if (hasLedger.has(product.id) || row.qty === 0) continue;
    await db.insert(movements).values({
      productId: product.id,
      qty: row.qty,
      type: "opening",
      occurredOn: data.asOf,
      note: "Opening stock",
    });
    result.opening += 1;
  }

  for (const row of data.costs ?? []) {
    await db.update(products).set({ unitCostCents: row.unitCostCents }).where(eq(products.sku, row.sku));
    result.costs += 1;
  }

  for (const row of data.wholesale ?? []) {
    await db.update(products).set({ wholesaleCents: row.cents }).where(eq(products.sku, row.sku));
  }

  for (const { sku, ...fields } of data.items ?? []) {
    if (Object.keys(fields).length > 0) await db.update(products).set(fields).where(eq(products.sku, sku));
  }

  // Retailers already in the app keep whatever was entered there.
  const known = await db.select().from(retailers);
  for (const r of data.retailers ?? []) {
    await db
      .insert(retailers)
      .values({ name: r.name, emails: r.emails ?? "", squareCustomerId: r.squareCustomerId ?? null, termsDays: r.termsDays ?? 14, address: r.address ? JSON.stringify(r.address) : null })
      .onConflictDoNothing();
  }
  const retailerIds = new Map([...known, ...(await db.select().from(retailers))].map((r) => [r.name, r.id]));

  const stored = new Set((await db.select().from(settingsTable)).map((r) => r.key));
  for (const [key, value] of Object.entries(data.settings ?? {})) {
    if (!stored.has(key)) await setSetting(db, key as keyof AppSettings, value);
  }

  // From the day after the count, orders reduce stock. Never move an existing start date.
  if ((await getSettings(db)).trackingStart === null) await setSetting(db, "trackingStart", addDays(data.asOf, 1));

  const resolve = await buildResolver(db);
  for (const order of data.history ?? []) {
    const added = await recordOrder(
      db,
      {
        channel: order.channel,
        ref: order.ref,
        customer: order.customer,
        retailerId: (order.customer && retailerIds.get(order.customer)) || null,
        orderedOn: order.date,
        lines: order.lines.map((l) => ({ title: l.sku, qty: l.qty })),
        deductStock: false,
        revenueCents: order.revenueCents ?? null,
        shippingRevenueCents: order.shippingRevenueCents ?? null,
        source: order.note ?? null,
        invoice: order.invoice,
        tax: order.tax ?? null,
      },
      resolve,
    );
    if (added !== null) result.orders += 1;
    else result.skippedOrders += 1;
  }
  return result;
}
