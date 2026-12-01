import { getDb } from "@/db";
import { readerConfigured } from "@/lib/connect/read-order";
import { localDate } from "@/lib/dates";
import { processInbox } from "@/lib/inbox";
import { notify } from "@/lib/notify";
import { inboxFetcher, inboxHooks, mailConfigured } from "@/lib/services";
import { shopifyConfigured, syncShopify } from "@/lib/shopify";

/**
 * The scheduled job: brings in Shopify orders and reads the inbox for retailer
 * orders and e-transfer notices. The host calls it with CRON_SECRET as a bearer
 * token. Each part runs on its own, so one failing does not stop the others.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const db = getDb();
  const today = localDate();
  const report: Record<string, unknown> = {};
  const attempt = async (name: string, enabled: boolean, run: () => Promise<unknown>) => {
    if (!enabled) return void (report[name] = "not connected");
    try {
      report[name] = await run();
    } catch (error) {
      report[name] = { error: error instanceof Error ? error.message : "failed" };
    }
  };

  await attempt("shopify", shopifyConfigured(), () => syncShopify(db, (id, name) => notify(db, `New Shopify order ${name}`, "Waiting for your approval.", id)));
  // Payments are matched without the order reader; orders in the inbox need it.
  await attempt("inbox", mailConfigured(), () => processInbox(db, today, inboxHooks(db), inboxFetcher(), readerConfigured() ? undefined : async () => ({ isOrder: false, retailer: null, reference: null, lines: [], shipTo: null, unclear: [] })));
  return Response.json(report);
}
