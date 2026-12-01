import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "@/db";
import { orders } from "@/db/schema";
import type { InboxEmail } from "./connect/google";
import { money } from "./orders";

export type Etransfer = { amountCents: number; sender: string };

/** Reads an Interac e-Transfer deposit notice. Returns null for any other email. */
export function parseEtransfer(email: Pick<InboxEmail, "from" | "subject" | "text">): Etransfer | null {
  if (!/@payments\.interac\.ca$/i.test(email.from.trim())) return null;
  const text = `${email.subject}\n${email.text}`;
  // A notice that money still has to be accepted, or one we sent, is not a deposit.
  if (!/deposit|received|sent you/i.test(text) || /request(ed)? money|you sent|expired|cancel/i.test(email.subject)) return null;
  const amount = text.match(/\$\s?([\d,]+\.\d{2})/);
  if (!amount) return null;
  const sender = text.match(/(?:from|de)\s+([^\n$]{2,80}?)(?:\s+(?:and|has|was|for)\b|[.,\n])/i)?.[1] ?? email.subject.match(/:\s*(.+?)\s+sent you/i)?.[1] ?? "";
  return { amountCents: Math.round(Number(amount[1].replace(/,/g, "")) * 100), sender: sender.trim() };
}

const words = (name: string) => name.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !["inc", "ltd", "the", "and"].includes(w));

export type PaymentMatch =
  | { outcome: "paid"; orderId: number; invoiceNumber: string | null; squareOrderId: string | null }
  | { outcome: "unmatched"; reason: string };

/**
 * Marks the one unpaid invoice an e-transfer pays for. The amount must equal an
 * invoice total exactly; if several invoices share that total, the sender's
 * name must pick out one of them. Anything else is left for a person.
 */
export async function applyEtransfer(db: Db, payment: Etransfer, today: string): Promise<PaymentMatch> {
  const unpaid = await db
    .select()
    .from(orders)
    .where(and(eq(orders.cancelled, false), isNull(orders.paidOn), isNotNull(orders.invoiceTotalCents), eq(orders.invoiceTotalCents, payment.amountCents)));
  const label = `${money(payment.amountCents)}${payment.sender ? ` from ${payment.sender}` : ""}`;
  if (unpaid.length === 0) return { outcome: "unmatched", reason: `An e-transfer of ${label} arrived, but no unpaid invoice is for that amount.` };

  let candidates = unpaid;
  if (unpaid.length > 1) {
    const sender = new Set(words(payment.sender));
    candidates = unpaid.filter((o) => words(o.customer ?? "").some((w) => sender.has(w)));
    if (candidates.length !== 1) {
      return { outcome: "unmatched", reason: `An e-transfer of ${label} arrived, and ${unpaid.length} unpaid invoices are for that amount (${unpaid.map((o) => o.invoiceNumber ?? o.ref).join(", ")}). Mark the right one paid.` };
    }
  }
  const [order] = candidates;
  await db.update(orders).set({ paidOn: today }).where(eq(orders.id, order.id));
  return { outcome: "paid", orderId: order.id, invoiceNumber: order.invoiceNumber, squareOrderId: order.squareOrderId };
}
