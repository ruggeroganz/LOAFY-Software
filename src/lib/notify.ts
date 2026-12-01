import { sendNotification, setVapidDetails } from "web-push";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { notices, pushSubscriptions } from "@/db/schema";

export function pushConfigured(): boolean {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

/** Records something the owner should see and pushes it to every subscribed phone or browser. */
export async function notify(db: Db, title: string, body: string, orderId?: number): Promise<void> {
  await db.insert(notices).values({ title, body, orderId: orderId ?? null });
  if (!pushConfigured()) return;
  setVapidDetails(process.env.VAPID_SUBJECT ?? "mailto:support@loafy.ca", process.env.VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  const payload = JSON.stringify({ title, body, url: orderId ? `/orders/${orderId}` : "/orders" });
  for (const row of await db.select().from(pushSubscriptions)) {
    try {
      await sendNotification(JSON.parse(row.subscription), payload);
    } catch (error) {
      // 404 and 410 mean the browser dropped the subscription; anything else is left for the next try.
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, row.endpoint));
    }
  }
}
