import { and, eq, gte, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { aliases, inbound, movements, orderLines, orders, products, settings } from "@/db/schema";
import { ALIASES, CATALOG } from "./catalog";
import { addDays } from "./dates";
import { DEFAULT_SETTINGS, forecastSku, type ForecastSettings, type Sale, type SkuForecast } from "./forecast";
import { aliasKey } from "./normalize";

export type Product = typeof products.$inferSelect;
export type MovementType = "opening" | "receipt" | "sale" | "adjustment" | "stocktake";

/** Adds any catalogue products and aliases the database does not have yet. Safe to run repeatedly. */
export async function seedCatalog(db: Db): Promise<void> {
  await db
    .insert(products)
    .values(
      CATALOG.map((p, i) => ({
        sku: p.sku,
        name: p.name,
        family: p.family,
        size: p.size ?? null,
        firmness: p.firmness ?? null,
        supplierGroup: p.supplierGroup,
        packSize: p.packSize ?? 1,
        reorder: p.reorder ?? true,
        sort: i,
      })),
    )
    // The catalogue file owns these fields; costs and anything entered in the app are left alone.
    .onConflictDoUpdate({
      target: products.sku,
      set: {
        name: sql`excluded.name`,
        family: sql`excluded.family`,
        supplierGroup: sql`excluded.supplier_group`,
        packSize: sql`excluded.pack_size`,
        sort: sql`excluded.sort`,
      },
    });

  const idBySku = new Map((await db.select().from(products)).map((p) => [p.sku, p.id]));
  await db
    .insert(aliases)
    .values(
      ALIASES.map((a) => {
        const productId = a.sku === null ? null : idBySku.get(a.sku);
        if (productId === undefined) throw new Error(`Alias "${a.label}" points at unknown SKU ${a.sku}`);
        return { key: aliasKey(a.label), label: a.label, productId, multiplier: a.multiplier ?? 1, source: a.source };
      }),
    )
    // Catalogue aliases follow the file; ones taught through the app ("manual") are never overwritten.
    .onConflictDoUpdate({
      target: aliases.key,
      set: { productId: sql`excluded.product_id`, multiplier: sql`excluded.multiplier` },
      setWhere: sql`${aliases.source} <> 'manual'`,
    });
}

// ---------------------------------------------------------------- settings

export type AppSettings = ForecastSettings & {
  /** Orders dated on or after this day reduce stock; earlier ones are sales history only. */
  trackingStart: string | null;
  shopifyLastSync: string | null;
  /** Label price limit per box, for items without their own limit. */
  defaultMaxLabelCents: number;
  /** Shipping billed to retailers is the label cost plus this percentage... */
  shippingMarkupPercent: number;
  /** ...and never less than the label cost plus this amount. */
  shippingMarkupMinCents: number;
  taxPercent: number;
  /** "draft" leaves new invoices in Square for a last look; "send" emails them to the retailer. */
  invoiceMode: "draft" | "send";
  warehouseEmail: string;
  /** Text printed on invoices (payment instructions). */
  invoiceNote: string;
  /** Where labels ship from, as JSON (see Address in lib/orders). */
  shipFrom: string;
  /** "schedule" asks the carrier to collect each shipment; "prescheduled" means the warehouse has a standing pickup. */
  pickupMode: "schedule" | "prescheduled";
  /** An address retailers send orders to; anything sent there is read as a possible order. */
  ordersAddress: string;
  /** Import duty on each supplier's goods, as a percentage of purchase cost. */
  dutyMattressPercent: number;
  dutyPillowPercent: number;
  dutySleepkitPercent: number;
  /** Canadian dollars per US dollar, as the starting point for new supplier orders. */
  fxRate: number;
};

const NUMERIC_KEYS = [
  "leadTimeDays",
  "targetCoverDays",
  "containerUnits",
  "orderNowShare",
  "growthRate",
  "defaultMaxLabelCents",
  "shippingMarkupPercent",
  "shippingMarkupMinCents",
  "taxPercent",
  "dutyMattressPercent",
  "dutyPillowPercent",
  "dutySleepkitPercent",
  "fxRate",
] as const;
const TEXT_KEYS = ["warehouseEmail", "invoiceNote", "shipFrom", "ordersAddress"] as const;

export async function getSettings(db: Db): Promise<AppSettings> {
  const stored = new Map((await db.select().from(settings)).map((r) => [r.key, r.value]));
  const result: AppSettings = {
    ...DEFAULT_SETTINGS,
    trackingStart: stored.get("trackingStart") ?? null,
    shopifyLastSync: stored.get("shopifyLastSync") ?? null,
    defaultMaxLabelCents: 10000,
    shippingMarkupPercent: 30,
    shippingMarkupMinCents: 1500,
    taxPercent: 5,
    invoiceMode: stored.get("invoiceMode") === "send" ? "send" : "draft",
    pickupMode: stored.get("pickupMode") === "prescheduled" ? "prescheduled" : "schedule",
    warehouseEmail: "",
    invoiceNote: "",
    shipFrom: "",
    ordersAddress: "",
    dutyMattressPercent: 8.5,
    dutyPillowPercent: 14,
    dutySleepkitPercent: 0,
    fxRate: 1.4,
  };
  for (const key of NUMERIC_KEYS) {
    const value = Number(stored.get(key));
    if (stored.has(key) && Number.isFinite(value)) result[key] = value;
  }
  for (const key of TEXT_KEYS) result[key] = stored.get(key) ?? "";
  return result;
}

export async function setSetting(db: Db, key: keyof AppSettings, value: string | number): Promise<void> {
  await db
    .insert(settings)
    .values({ key, value: String(value) })
    .onConflictDoUpdate({ target: settings.key, set: { value: String(value) } });
}

// ----------------------------------------------------------------- lookups

export type Resolution =
  | { known: true; productId: number | null; multiplier: number }
  | { known: false; productId: null; multiplier: 1 };

/** Returns a function that turns any SKU, warehouse code or Shopify title into a product. */
export async function buildResolver(db: Db): Promise<(label: string) => Resolution> {
  const byKey = new Map<string, Resolution>();
  for (const a of await db.select().from(aliases)) {
    byKey.set(a.key, { known: true, productId: a.productId, multiplier: a.multiplier });
  }
  // An official SKU always wins over an alias spelled the same way.
  for (const p of await db.select().from(products)) {
    byKey.set(aliasKey(p.sku), { known: true, productId: p.id, multiplier: 1 });
  }
  return (label) => byKey.get(aliasKey(label)) ?? { known: false, productId: null, multiplier: 1 };
}

export async function stockByProduct(db: Db): Promise<Map<number, number>> {
  const rows = await db
    .select({ productId: movements.productId, total: sql<number>`sum(${movements.qty})` })
    .from(movements)
    .groupBy(movements.productId);
  return new Map(rows.map((r) => [r.productId, Number(r.total)]));
}

/** Units ordered from suppliers that have not arrived yet. */
export async function inboundByProduct(db: Db): Promise<Map<number, number>> {
  const rows = await db
    .select({ productId: inbound.productId, total: sql<number>`sum(${inbound.qty})` })
    .from(inbound)
    .where(isNull(inbound.receivedOn))
    .groupBy(inbound.productId);
  return new Map(rows.map((r) => [r.productId, Number(r.total)]));
}

export async function salesByProduct(db: Db, since: string): Promise<Map<number, Sale[]>> {
  const rows = await db
    .select({ productId: orderLines.productId, date: orders.orderedOn, qty: orderLines.qty })
    .from(orderLines)
    .innerJoin(orders, eq(orders.id, orderLines.orderId))
    .where(and(eq(orders.cancelled, false), gte(orders.orderedOn, since)));
  const result = new Map<number, Sale[]>();
  for (const r of rows) {
    if (r.productId === null) continue;
    if (!result.has(r.productId)) result.set(r.productId, []);
    result.get(r.productId)!.push({ date: r.date, qty: r.qty });
  }
  return result;
}

export type OverviewRow = { product: Product; forecast: SkuForecast };

/** Every product with its stock position and forecast, in catalogue order. */
export async function getOverview(db: Db, today: string): Promise<{ rows: OverviewRow[]; settings: AppSettings }> {
  const [all, stock, incoming, sales, appSettings] = await Promise.all([
    db.select().from(products).orderBy(products.sort),
    stockByProduct(db),
    inboundByProduct(db),
    salesByProduct(db, addDays(today, -365)),
    getSettings(db),
  ]);
  const rows = all.map((product) => ({
    product,
    forecast: forecastSku(
      {
        onHand: stock.get(product.id) ?? 0,
        incoming: incoming.get(product.id) ?? 0,
        sales: sales.get(product.id) ?? [],
        packSize: product.packSize,
        reorder: product.reorder,
      },
      appSettings,
      today,
    ),
  }));
  return { rows, settings: appSettings };
}

// ------------------------------------------------------------------ writes

export async function addMovement(
  db: Db,
  m: { productId: number; qty: number; type: MovementType; occurredOn: string; note?: string | null; orderId?: number },
): Promise<void> {
  if (!Number.isInteger(m.qty) || m.qty === 0) throw new Error("Quantity must be a whole number other than zero");
  await db.insert(movements).values({ ...m, note: m.note || null });
}

export type NewOrder = {
  channel: "shopify" | "retail" | "manual" | "private_label" | "other";
  ref: string;
  customer?: string | null;
  orderedOn: string;
  cancelled?: boolean;
  lines: { title: string; qty: number }[];
  /** False for sales history that predates the opening stock count. */
  deductStock: boolean;
  /** "pending" puts the order in the approval queue. Defaults to "fulfilled" (already handled). */
  status?: "pending" | "fulfilled";
  retailerId?: number | null;
  shipTo?: string | null;
  source?: string | null;
  /** Product sales before tax and shipping, when known. Retailer orders default to wholesale prices. */
  revenueCents?: number | null;
  shippingRevenueCents?: number | null;
  /** Sales tax collected, with its breakdown by tax name, in cents. */
  tax?: { cents: number; detail?: Record<string, number> } | null;
  invoice?: { id?: string | null; number?: string | null; totalCents?: number | null; paidOn?: string | null; squareOrderId?: string | null };
};

/** Stores an order once. Returns its id, or null when that channel + reference is already recorded. */
export async function recordOrder(db: Db, order: NewOrder, resolve: (label: string) => Resolution): Promise<number | null> {
  const priced = new Map((await db.select().from(products)).map((p) => [p.id, p]));
  const matched = order.lines
    .filter((l) => Number.isInteger(l.qty) && l.qty > 0)
    .map((l) => ({ line: l, match: resolve(l.title) }))
    .map(({ line, match }) => ({ line, match, qty: line.qty * match.multiplier, product: match.productId === null ? undefined : priced.get(match.productId) }));
  const stocked = matched.filter((m) => m.product);
  // Cost of goods is fixed now, at today's landed cost, so later cost changes do not rewrite past profit.
  const costCents = stocked.some((m) => m.product!.unitCostCents === null) ? null : stocked.reduce((sum, m) => sum + m.qty * m.product!.unitCostCents!, 0);
  const atWholesale = order.channel !== "retail" || stocked.some((m) => m.product!.wholesaleCents === null) ? null : stocked.reduce((sum, m) => sum + m.qty * m.product!.wholesaleCents!, 0);

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(orders)
      .values({
        channel: order.channel,
        ref: order.ref,
        customer: order.customer || null,
        orderedOn: order.orderedOn,
        cancelled: order.cancelled ?? false,
        status: order.status ?? "fulfilled",
        retailerId: order.retailerId ?? null,
        shipTo: order.shipTo ?? null,
        source: order.source ?? null,
        revenueCents: order.revenueCents ?? atWholesale,
        shippingRevenueCents: order.shippingRevenueCents ?? null,
        costCents: stocked.length > 0 ? costCents : null,
        taxCents: order.tax?.cents ?? null,
        taxDetail: order.tax ? JSON.stringify(order.tax.detail ?? { "Sales tax": order.tax.cents }) : null,
        invoiceId: order.invoice?.id ?? null,
        invoiceNumber: order.invoice?.number ?? null,
        invoiceTotalCents: order.invoice?.totalCents ?? null,
        paidOn: order.invoice?.paidOn ?? null,
        squareOrderId: order.invoice?.squareOrderId ?? null,
      })
      .onConflictDoNothing()
      .returning({ id: orders.id });
    if (!created) return null;

    for (const { line, match, qty } of matched) {
      await tx.insert(orderLines).values({
        orderId: created.id,
        productId: match.productId,
        title: line.title,
        // Only lines nobody has classified yet keep a key, so they can be mapped later.
        aliasKey: match.known ? null : aliasKey(line.title),
        rawQty: line.qty,
        qty,
      });
      if (match.productId !== null && order.deductStock && !order.cancelled) {
        await tx.insert(movements).values({
          productId: match.productId,
          qty: -qty,
          type: "sale",
          occurredOn: order.orderedOn,
          note: `${order.channel} ${order.ref}`,
          orderId: created.id,
        });
      }
    }
    return created.id;
  });
}

/** Marks an order cancelled and puts back any stock it had taken. */
export async function cancelOrder(db: Db, orderId: number, today: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
    if (!order || order.cancelled) return;
    await tx.update(orders).set({ cancelled: true, status: "cancelled", attention: null }).where(eq(orders.id, orderId));
    const taken = await tx
      .select({ productId: movements.productId, total: sql<number>`sum(${movements.qty})` })
      .from(movements)
      .where(eq(movements.orderId, orderId))
      .groupBy(movements.productId);
    for (const row of taken) {
      const total = Number(row.total);
      if (total === 0) continue;
      await tx.insert(movements).values({
        productId: row.productId,
        qty: -total,
        type: "adjustment",
        occurredOn: today,
        note: `Cancelled ${order.channel} ${order.ref}`,
        orderId,
      });
    }
  });
}

export type UnmappedTitle = { aliasKey: string; title: string; lines: number; units: number; lastSeen: string };

/** Order lines whose product name the app has never been told how to read. */
export async function getUnmappedTitles(db: Db): Promise<UnmappedTitle[]> {
  const rows = await db
    .select({
      aliasKey: orderLines.aliasKey,
      title: sql<string>`max(${orderLines.title})`,
      lines: sql<number>`count(*)`,
      units: sql<number>`sum(${orderLines.rawQty})`,
      lastSeen: sql<string>`max(${orders.orderedOn})`,
    })
    .from(orderLines)
    .innerJoin(orders, eq(orders.id, orderLines.orderId))
    .where(sql`${orderLines.aliasKey} is not null`)
    .groupBy(orderLines.aliasKey);
  return rows.map((r) => ({ ...r, aliasKey: r.aliasKey!, lines: Number(r.lines), units: Number(r.units) }));
}

/**
 * Teaches the app what an unrecognised title means (productId null = ignore it),
 * then fixes the order lines already recorded under that title.
 */
export async function mapTitle(
  db: Db,
  key: string,
  target: { productId: number | null; multiplier: number },
): Promise<void> {
  const { trackingStart } = await getSettings(db);
  await db.transaction(async (tx) => {
    const lines = await tx
      .select({ line: orderLines, order: orders })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .where(eq(orderLines.aliasKey, key));
    if (lines.length === 0) return;

    await tx
      .insert(aliases)
      .values({ key, label: lines[0].line.title, productId: target.productId, multiplier: target.multiplier, source: "manual" })
      .onConflictDoUpdate({ target: aliases.key, set: { productId: target.productId, multiplier: target.multiplier } });

    for (const { line, order } of lines) {
      const qty = line.rawQty * target.multiplier;
      await tx.update(orderLines).set({ productId: target.productId, qty, aliasKey: null }).where(eq(orderLines.id, line.id));
      const live = trackingStart === null || order.orderedOn >= trackingStart;
      if (target.productId !== null && live && !order.cancelled) {
        await tx.insert(movements).values({
          productId: target.productId,
          qty: -qty,
          type: "sale",
          occurredOn: order.orderedOn,
          note: `${order.channel} ${order.ref}`,
          orderId: order.id,
        });
      }
    }
  });
}

/** Turns an expected delivery into stock on hand. */
export async function receiveInbound(db: Db, inboundId: number, receivedOn: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(inbound).where(eq(inbound.id, inboundId));
    if (!row || row.receivedOn) return;
    await tx.update(inbound).set({ receivedOn }).where(eq(inbound.id, inboundId));
    await tx.insert(movements).values({
      productId: row.productId,
      qty: row.qty,
      type: "receipt",
      occurredOn: receivedOn,
      note: row.note,
    });
  });
}
