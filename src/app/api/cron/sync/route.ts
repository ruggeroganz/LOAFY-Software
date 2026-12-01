import { getDb } from "@/db";
import { gmailConfigured } from "@/lib/connect/google";
import { readerConfigured } from "@/lib/connect/read-order";
import { sheetConfigured, syncStockSheet } from "@/lib/connect/sheet";
import { localDate } from "@/lib/dates";
import { processInbox } from "@/lib/inbox";
import { getOverview } from "@/lib/inventory";
import { notify } from "@/lib/notify";
import { shopifyConfigured, syncShopify } from "@/lib/shopify";

/**
 * The scheduled job: brings in Shopify orders, reads retailer emails, and
 * refreshes the stock sheet. The host calls it with CRON_SECRET as a bearer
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
  await attempt("inbox", gmailConfigured() && readerConfigured(), () => processInbox(db, today, (id, from) => notify(db, "New retailer order", `From ${from}. Waiting for your approval.`, id)));
  await attempt("sheet", sheetConfigured(), async () => (await syncStockSheet((await getOverview(db, today)).rows, new Date().toISOString()), "updated"));
  return Response.json(report);
}
