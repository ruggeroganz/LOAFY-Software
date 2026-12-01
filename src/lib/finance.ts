import { desc, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { orders, purchaseOrders } from "@/db/schema";
import { planContainer, type PrivateLabelLine } from "./container";

/** Channels that sell LOAFY's own stock. */
const OWN_CHANNELS = new Set(["shopify", "retail", "manual"]);

export type MonthFinance = {
  month: string;
  shopify: number;
  retail: number;
  privateLabel: number;
  other: number;
  /** Shipping charged to customers on LOAFY's own sales. */
  shippingBilled: number;
  productCost: number;
  labelCost: number;
  /** Own sales plus shipping billed, less product and label cost. Private-label and other sales are not in it. */
  grossProfit: number;
  orders: number;
  /** Own-stock orders with no sale amount or no cost on record, so profit for the month is incomplete. */
  incomplete: number;
};

const emptyMonth = (month: string): MonthFinance => ({ month, shopify: 0, retail: 0, privateLabel: 0, other: 0, shippingBilled: 0, productCost: 0, labelCost: 0, grossProfit: 0, orders: 0, incomplete: 0 });

/** Sales and gross profit per calendar month, oldest first. All amounts in cents. */
export async function monthlyFinance(db: Db, fromMonth: string, toMonth: string): Promise<MonthFinance[]> {
  const months = new Map<string, MonthFinance>();
  for (let cursor = fromMonth; cursor <= toMonth; ) {
    months.set(cursor, emptyMonth(cursor));
    const [y, m] = cursor.split("-").map(Number);
    cursor = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  }
  for (const order of await db.select().from(orders).where(eq(orders.cancelled, false))) {
    const row = months.get(order.orderedOn.slice(0, 7));
    if (!row) continue;
    row.orders += 1;
    const revenue = order.revenueCents ?? 0;
    if (order.channel === "private_label") row.privateLabel += revenue;
    else if (!OWN_CHANNELS.has(order.channel)) row.other += revenue;
    else {
      if (order.channel === "shopify") row.shopify += revenue;
      else row.retail += revenue;
      row.shippingBilled += order.shippingChargeCents ?? order.shippingRevenueCents ?? 0;
      row.productCost += order.costCents ?? 0;
      row.labelCost += order.labelCostCents ?? 0;
      if (order.revenueCents === null || order.costCents === null) row.incomplete += 1;
    }
  }
  for (const row of months.values()) row.grossProfit = row.shopify + row.retail + row.shippingBilled - row.productCost - row.labelCost;
  return [...months.values()];
}

export type CustomerTotal = { customer: string; channel: string; revenue: number; orders: number };

/** Sales by customer since a date, largest first. Website customers are grouped as one. */
export async function salesByCustomer(db: Db, since: string): Promise<CustomerTotal[]> {
  const totals = new Map<string, CustomerTotal>();
  for (const order of await db.select().from(orders).where(eq(orders.cancelled, false))) {
    if (order.orderedOn < since) continue;
    const customer = order.channel === "shopify" ? "Website customers" : (order.customer ?? "Unnamed");
    const key = `${order.channel === "private_label" ? "private_label" : "own"}|${customer}`;
    const row = totals.get(key) ?? { customer, channel: order.channel === "private_label" ? "Private label" : order.channel === "shopify" ? "Shopify" : "Retailer", revenue: 0, orders: 0 };
    row.revenue += order.revenueCents ?? 0;
    row.orders += 1;
    totals.set(key, row);
  }
  return [...totals.values()].sort((a, b) => b.revenue - a.revenue);
}

export type Receivable = { orderId: number; customer: string | null; invoiceNumber: string | null; totalCents: number | null; orderedOn: string };

export async function unpaidInvoices(db: Db): Promise<Receivable[]> {
  return (await db.select().from(orders).where(eq(orders.cancelled, false)))
    .filter((o) => o.invoiceNumber && !o.paidOn && o.channel !== "shopify")
    .map((o) => ({ orderId: o.id, customer: o.customer, invoiceNumber: o.invoiceNumber, totalCents: o.invoiceTotalCents, orderedOn: o.orderedOn }))
    .sort((a, b) => a.orderedOn.localeCompare(b.orderedOn));
}

export type Deal = { id: number; title: string; customer: string | null; status: string; units: number; revenueCad: number; costCad: number; profitCad: number };

/** Each private-label deal planned in a supplier order, with what it earns. */
export async function privateLabelDeals(db: Db): Promise<Deal[]> {
  return (await db.select().from(purchaseOrders).orderBy(desc(purchaseOrders.id)))
    .map((po) => {
      const lines = JSON.parse(po.plLines) as PrivateLabelLine[];
      const plan = planContainer({ own: [], privateLabel: lines, capacityCbm: po.capacityCbm ?? 0, fxRate: po.fxRate ?? 1, dutyPercent: 0, gstPercent: 0, freightCad: 0, otherCad: 0 });
      return { id: po.id, title: po.title, customer: po.anchorCustomer, status: po.status, units: plan.privateLabelUnits, ...plan.privateLabel };
    })
    .filter((d) => d.units > 0);
}

export type MonthTax = { month: string; total: number; byName: Record<string, number> };

/** Sales tax collected per month, by tax name, newest first. This is money held for the government. */
export async function taxCollected(db: Db, fromMonth: string): Promise<MonthTax[]> {
  const months = new Map<string, MonthTax>();
  for (const order of await db.select().from(orders).where(eq(orders.cancelled, false))) {
    const month = order.orderedOn.slice(0, 7);
    if (month < fromMonth || !order.taxCents) continue;
    const row = months.get(month) ?? { month, total: 0, byName: {} };
    row.total += order.taxCents;
    const detail = (order.taxDetail ? JSON.parse(order.taxDetail) : { "Sales tax": order.taxCents }) as Record<string, number>;
    for (const [name, cents] of Object.entries(detail)) row.byName[name] = (row.byName[name] ?? 0) + cents;
    months.set(month, row);
  }
  return [...months.values()].sort((a, b) => b.month.localeCompare(a.month));
}
