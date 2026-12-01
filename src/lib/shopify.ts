import type { Db } from "@/db";
import { orders } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { shopifyLabel } from "./catalog";
import { addDays, localDate } from "./dates";
import { buildResolver, cancelOrder, getSettings, recordOrder, setSetting } from "./inventory";

const API_VERSION = "2026-10";
/** Re-read this many days on every sync so late cancellations are picked up. */
const OVERLAP_DAYS = 14;
const FIRST_SYNC_DAYS = 365;

export type ShopifyOrder = {
  name: string;
  createdAt: string;
  cancelledAt: string | null;
  test: boolean;
  lineItems: { nodes: { title: string; variantTitle: string | null; sku: string | null; currentQuantity: number }[] };
};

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
        name createdAt cancelledAt test
        lineItems(first: 50) { nodes { title variantTitle sku currentQuantity } }
      }
      pageInfo { hasNextPage endCursor }
    }
  }`;

export async function fetchShopifyOrders(since: string): Promise<ShopifyOrder[]> {
  const domain = process.env.SHOPIFY_STORE_DOMAIN!;
  const token = await accessToken(domain);
  const all: ShopifyOrder[] = [];
  let after: string | null = null;
  do {
    const res = await fetch(`https://${domain}/admin/api/${API_VERSION}/graphql.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
      body: JSON.stringify({ query: ORDERS_QUERY, variables: { query: `created_at:>=${since}`, after } }),
    });
    if (!res.ok) throw new Error(`Shopify request failed (HTTP ${res.status})`);
    const body = (await res.json()) as {
      errors?: { message: string }[];
      data?: { orders: { nodes: ShopifyOrder[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };
    };
    if (body.errors?.length || !body.data) throw new Error(`Shopify error: ${body.errors?.[0]?.message ?? "empty response"}`);
    all.push(...body.data.orders.nodes);
    after = body.data.orders.pageInfo.hasNextPage ? body.data.orders.pageInfo.endCursor : null;
  } while (after);
  return all;
}

/** Records Shopify orders the app has not seen and reverses ones cancelled since. */
export async function ingestShopifyOrders(db: Db, fetched: ShopifyOrder[], today: string): Promise<SyncResult> {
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
        deductStock: trackingStart === null || orderedOn >= trackingStart,
      },
      resolve,
    );
    if (added) result.added += 1;
  }
  return result;
}

export async function syncShopify(db: Db): Promise<SyncResult> {
  const today = localDate();
  const { shopifyLastSync } = await getSettings(db);
  const since = addDays(shopifyLastSync ?? today, shopifyLastSync ? -OVERLAP_DAYS : -FIRST_SYNC_DAYS);
  const result = await ingestShopifyOrders(db, await fetchShopifyOrders(since), today);
  await setSetting(db, "shopifyLastSync", today);
  return result;
}
