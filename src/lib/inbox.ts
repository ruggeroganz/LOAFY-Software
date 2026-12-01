import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { inboxSeen, orders, products, retailers } from "@/db/schema";
import { recentEmailsFrom } from "./connect/google";
import { readOrder, type ReadOrderResult } from "./connect/read-order";
import { buildResolver, recordOrder } from "./inventory";
import { parseAddress } from "./orders";

type Reader = (message: string, context: { catalogue: { sku: string; name: string }[]; retailers: string[] }) => Promise<ReadOrderResult>;

export type DraftResult = { orderId: number | null; reason?: string };

/**
 * Reads a retailer's message and, if it is an order, puts it in the approval
 * queue. Stock is reserved straight away; nothing ships until it is approved.
 */
export async function draftOrderFromMessage(db: Db, message: string, today: string, read: Reader = readOrder, fallbackRef?: string): Promise<DraftResult> {
  const [catalogue, allRetailers] = await Promise.all([db.select().from(products).orderBy(products.sort), db.select().from(retailers)]);
  const parsed = await read(message, {
    catalogue: catalogue.filter((p) => p.reorder).map((p) => ({ sku: p.sku, name: p.name })),
    retailers: allRetailers.map((r) => r.name),
  });
  if (!parsed.isOrder) return { orderId: null, reason: "That message does not look like an order." };
  if (parsed.lines.length === 0) return { orderId: null, reason: `No products could be matched. ${parsed.unclear.join(" ")}`.trim() };

  const retailer = allRetailers.find((r) => r.name === parsed.retailer);
  const stated = parsed.shipTo ? JSON.stringify(Object.fromEntries(Object.entries(parsed.shipTo).filter(([, v]) => v))) : null;
  const shipTo = parseAddress(stated) ? stated : (retailer?.address ?? stated);
  const checks = [...parsed.unclear];
  if (!retailer) checks.push("The retailer was not recognised: choose one before approving.");
  if (!parseAddress(shipTo)) checks.push("The ship-to address is missing or incomplete.");

  const ref = parsed.reference ?? fallbackRef ?? `Message ${today} ${Date.now().toString(36)}`;
  const orderId = await recordOrder(
    db,
    {
      channel: "retail",
      ref,
      customer: retailer?.name ?? parsed.retailer,
      orderedOn: today,
      lines: parsed.lines.map((l) => ({ title: l.sku, qty: l.qty })),
      deductStock: true,
      status: "pending",
      retailerId: retailer?.id ?? null,
      shipTo,
      source: message,
    },
    await buildResolver(db),
  );
  if (orderId === null) return { orderId: null, reason: `Order ${ref} is already recorded.` };
  if (checks.length > 0) {
    await db.update(orders).set({ attention: `Check before approving: ${checks.join(" ")}` }).where(eq(orders.id, orderId));
  }
  return { orderId };
}

/** Looks for new emails from known retailers and drafts an order from each one that is an order. */
export async function processInbox(
  db: Db,
  today: string,
  onNewOrder: (orderId: number, from: string) => Promise<void>,
  fetchEmails = recentEmailsFrom,
  read: Reader = readOrder,
): Promise<{ checked: number; drafted: number }> {
  const senders = (await db.select().from(retailers)).flatMap((r) => r.emails.split(",").map((e) => e.trim()).filter(Boolean));
  const seen = new Set((await db.select().from(inboxSeen)).map((r) => r.messageId));
  let checked = 0;
  let drafted = 0;
  for (const email of await fetchEmails(senders)) {
    if (seen.has(email.id)) continue;
    checked += 1;
    const result = await draftOrderFromMessage(db, `From: ${email.from}\nSubject: ${email.subject}\n\n${email.text}`, today, read, `Email ${email.id}`);
    await db.insert(inboxSeen).values({ messageId: email.id, outcome: result.orderId ? "order" : "skipped" }).onConflictDoNothing();
    if (result.orderId) {
      drafted += 1;
      await onNewOrder(result.orderId, email.from);
    }
  }
  return { checked, drafted };
}
