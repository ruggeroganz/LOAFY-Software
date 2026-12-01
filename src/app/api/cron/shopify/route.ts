import { getDb } from "@/db";
import { shopifyConfigured, syncShopify } from "@/lib/shopify";

/** Scheduled Shopify sync. The host calls this with the CRON_SECRET as a bearer token. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!shopifyConfigured()) return Response.json({ error: "shopify not configured" }, { status: 503 });
  try {
    return Response.json(await syncShopify(getDb()));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "sync failed" }, { status: 502 });
  }
}
