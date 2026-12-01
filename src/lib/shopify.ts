import type { Db } from "@/db";
import { orders } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { shopifyLabel } from "./catalog";
import { addDays, localDate } from "./dates";
import type { Services } from "./fulfil";
import { buildResolver, cancelOrder, getSettings, recordOrder, setSetting } from "./inventory";

const API_VERSION = "2026-10";
/** Re-read this many days on every sync so late cancellations are picked up. */
const OVERLAP_DAYS = 14;
/** The first sync reaches back three years, so sales history and finance start complete. */
const FIRST_SYNC_DAYS = 1095;

export type ShopifyOrder = {
  name: string;
  createdAt: string;
  cancelledAt: string | null;
  test: boolean;
  displayFulfillmentStatus?: string | null;
  email?: string | null;
  shippingAddress?: {
    name: string | null;
    company: string | null;
    address1: string | null;
    address2: string | null;
    city: string | null;
    provinceCode: string | null;
    zip: string | null;
    countryCodeV2: string | null;
    phone: string | null;
  } | null;
  currentSubtotalPriceSet?: { shopMoney: { amount: string } } | null;
  totalShippingPriceSet?: { shopMoney: { amount: string } } | null;
  currentTotalTaxSet?: { shopMoney: { amount: string } } | null;
  taxLines?: { title: string; priceSet: { shopMoney: { amount: string } } }[] | null;
  lineItems: { nodes: { title: string; variantTitle: string | null; sku: string | null; currentQuantity: number }[] };
};

const cents = (money?: { shopMoney: { amount: string } } | null) => (money ? Math.round(Number(money.shopMoney.amount) * 100) : null);

/** Tax collected on a Shopify order, split by the name Shopify gives each tax (GST, PST, HST...). */
function taxOf(order: ShopifyOrder): { cents: number; detail: Record<string, number> } | null {
  const total = cents(order.currentTotalTaxSet);
  if (total === null) return null;
  const detail: Record<string, number> = {};
  for (const line of order.taxLines ?? []) detail[line.title] = (detail[line.title] ?? 0) + cents(line.priceSet)!;
  return { cents: total, detail: Object.keys(detail).length > 0 ? detail : { "Sales tax": total } };
}

export type SyncResult = { fetched: number; added: number; cancelled: number };

export function shopifyConfigured(): boolean {
  const env = process.env;
  return Boolean(env.SHOPIFY_STORE_DOMAIN && (env.SHOPIFY_ADMIN_TOKEN || (env.SHOPIFY_CLIENT_ID && env.SHOPIFY_CLIENT_SECRET)));
}

/** A fixed Admin API token if one is set, otherwise a short-lived one from the app's client credentials. */
async function accessToken(domain: string): Promise<string> {
  if (process.env.SHOPIFY_ADMIN_TOKEN) return process.env.SHOPIFY_ADMIN_TOKEN;
  const res = await fetch(`https://${domain}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: process.env.SHOPIFY_CLIENT_ID!,
      client_secret: process.env.SHOPIFY_CLIENT_SECRET!,
    }),
  });
  if (!res.ok) throw new Error(`Shopify refused the app credentials (HTTP ${res.status})`);
  return ((await res.json()) as { access_token: string }).access_token;
}

const ORDERS_QUERY = `
  query Orders($query: String!, $after: String) {
    orders(first: 100, after: $after, query: $query, sortKey: CREATED_AT) {
      nodes {
        name createdAt cancelledAt test displayFulfillmentStatus email
        currentSubtotalPriceSet { shopMoney { amount } } totalShippingPriceSet { shopMoney { amount } }
        currentTotalTaxSet { shopMoney { amount } } taxLines { title priceSet { shopMoney { amount } } }
        shippingAddress { name company address1 address2 city provinceCode zip countryCodeV2 phone }
        lineItems(first: 50) { nodes { title variantTitle sku currentQuantity } }
      }
      pageInfo { hasNextPage endCursor }
    }
  }`;

async function shopifyGraphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const domain = process.env.SHOPIFY_STORE_DOMAIN!;
  const res = await fetch(`https://${domain}/admin/api/${API_VERSION}/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": await accessToken(domain) },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`Shopify request failed (HTTP ${res.status})`);
  const body = (await res.json()) as { errors?: { message: string }[]; data?: T };
  if (body.errors?.length || !body.data) throw new Error(`Shopify error: ${body.errors?.[0]?.message ?? "empty response"}`);
  return body.data;
}

type OrdersPage = { orders: { nodes: ShopifyOrder[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };

export async function fetchShopifyOrders(since: string): Promise<ShopifyOrder[]> {
  const all: ShopifyOrder[] = [];
  let after: string | null = null;
  do {
    const page: OrdersPage = await shopifyGraphql<OrdersPage>(ORDERS_QUERY, { query: `created_at:>=${since}`, after });
    all.push(...page.orders.nodes);
    after = page.orders.pageInfo.hasNextPage ? page.orders.pageInfo.endCursor : null;
  } while (after);
  return all;
}

const FULFILMENT_ORDERS = `
  query FulfilmentOrders($query: String!) {
    orders(first: 1, query: $query) { nodes { name fulfillmentOrders(first: 20) { nodes { id status } } } }
  }`;

const FULFIL = `
  mutation Fulfil($fulfillment: FulfillmentInput!) {
    fulfillmentCreate(fulfillment: $fulfillment) { fulfillment { id } userErrors { field message } }
  }`;

/** Marks a Shopify order shipped with its tracking number; Shopify then emails the customer. */
export const shopifyStorefront: NonNullable<Services["storefront"]> = {
  async fulfil(orderName, tracking) {
    type Found = { orders: { nodes: { name: string; fulfillmentOrders: { nodes: { id: string; status: string }[] } }[] } };
    const found = await shopifyGraphql<Found>(FULFILMENT_ORDERS, { query: `name:${orderName}` });
    const order = found.orders.nodes.find((o) => o.name === orderName);
    if (!order) throw new Error(`Shopify has no order ${orderName}`);
    const open = order.fulfillmentOrders.nodes.filter((f) => f.status === "OPEN" || f.status === "IN_PROGRESS");
    // Nothing open means someone already marked it shipped in Shopify.
    if (open.length === 0) return;
    type Done = { fulfillmentCreate: { userErrors: { message: string }[] } };
    const done = await shopifyGraphql<Done>(FULFIL, {
      fulfillment: {
        lineItemsByFulfillmentOrder: open.map((f) => ({ fulfillmentOrderId: f.id })),
        notifyCustomer: true,
        trackingInfo: { number: tracking.number, company: tracking.company ?? undefined, url: tracking.url ?? undefined },
      },
    });
    const problem = done.fulfillmentCreate.userErrors[0];
    if (problem) throw new Error(`Shopify would not mark ${orderName} shipped: ${problem.message}`);
  },
};

function shipToJson(order: ShopifyOrder): string | null {
  const a = order.shippingAddress;
  if (!a) return null;
  return JSON.stringify({
    name: a.name ?? "",
    company: a.company ?? undefined,
    line1: a.address1 ?? "",
    line2: a.address2 ?? undefined,
    city: a.city ?? "",
    region: a.provinceCode ?? "",
    postal: a.zip ?? "",
    country: a.countryCodeV2 ?? "CA",
    phone: a.phone ?? undefined,
    email: order.email ?? undefined,
  });
}

/** Records Shopify orders the app has not seen and reverses ones cancelled since. */
export async function ingestShopifyOrders(
  db: Db,
  fetched: ShopifyOrder[],
  today: string,
  onNewOrder?: (orderId: number, name: string) => Promise<void>,
): Promise<SyncResult> {
  const [resolve, { trackingStart }] = await Promise.all([buildResolver(db), getSettings(db)]);
  const result: SyncResult = { fetched: fetched.length, added: 0, cancelled: 0 };

  for (const order of fetched) {
    if (order.test) continue;
    const orderedOn = localDate(order.createdAt);

    if (order.cancelledAt) {
      const [existing] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.channel, "shopify"), eq(orders.ref, order.name)));
      if (existing && !existing.cancelled) {
        await cancelOrder(db, existing.id, today);
        result.cancelled += 1;
      }
      continue;
    }

    const live = trackingStart === null || orderedOn >= trackingStart;
    // New orders wait for approval, unless Shopify says they have already shipped.
    const pending = live && order.displayFulfillmentStatus !== "FULFILLED";
    const added = await recordOrder(
      db,
      {
        channel: "shopify",
        ref: order.name,
        orderedOn,
        // Units refunded or removed from the order no longer count as sold.
        // The variant SKU is the reliable match; titles cover variants that have none.
        lines: order.lineItems.nodes.map((l) => ({
          title: l.sku && resolve(l.sku).known ? l.sku : shopifyLabel(l.title, l.variantTitle),
          qty: l.currentQuantity,
        })),
        deductStock: live,
        status: pending ? "pending" : "fulfilled",
        customer: order.shippingAddress?.name ?? null,
        shipTo: pending ? shipToJson(order) : null,
        revenueCents: cents(order.currentSubtotalPriceSet),
        shippingRevenueCents: cents(order.totalShippingPriceSet),
        tax: taxOf(order),
      },
      resolve,
    );
    if (added !== null) {
      result.added += 1;
      if (pending) await onNewOrder?.(added, order.name);
    } else if (order.currentSubtotalPriceSet) {
      // An order loaded earlier gets its amounts and its tax breakdown filled in from Shopify.
      const tax = taxOf(order);
      await db
        .update(orders)
        .set({
          revenueCents: cents(order.currentSubtotalPriceSet),
          shippingRevenueCents: cents(order.totalShippingPriceSet),
          ...(tax ? { taxCents: tax.cents, taxDetail: JSON.stringify(tax.detail) } : {}),
        })
        .where(and(eq(orders.channel, "shopify"), eq(orders.ref, order.name)));
    }
  }
  return result;
}

export async function syncShopify(db: Db, onNewOrder?: (orderId: number, name: string) => Promise<void>): Promise<SyncResult> {
  const today = localDate();
  const { shopifyLastSync } = await getSettings(db);
  const since = addDays(shopifyLastSync ?? today, shopifyLastSync ? -OVERLAP_DAYS : -FIRST_SYNC_DAYS);
  const result = await ingestShopifyOrders(db, await fetchShopifyOrders(since), today, onNewOrder);
  await setSetting(db, "shopifyLastSync", today);
  return result;
}
