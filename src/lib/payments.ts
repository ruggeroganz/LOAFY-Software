import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "@/db";
import { orders } from "@/db/schema";
import type { InboxEmail } from "./connect/google";
import { money } from "./orders";

export type Etransfer = { amountCents: number; sender: string; /** Invoice numbers the payer wrote in the transfer message. */ invoiceNumbers: string[] };

/** Reads an Interac e-Transfer deposit notice. Returns null for any other email. */
export function parseEtransfer(email: Pick<InboxEmail, "from" | "subject" | "text">): Etransfer | null {
  if (!/@payments\.interac\.ca$/i.test(email.from.trim())) return null;
  const text = `${email.subject}\n${email.text}`;
  // Only money that has landed counts: not requests, transfers we sent, or ones still to accept.
  if (!/deposited/i.test(text) || /request(ed)? money|you sent|expired|cancel/i.test(email.subject)) return null;
  const amount = text.match(/\$\s?([\d,]+\.\d{2})/);
  if (!amount) return null;
  const sender = email.subject.match(/from\s+(.+?)\s+and it has been/i)?.[1] ?? text.match(/Sent From:\s*([^\n]+(?:\n(?!\s*(?:Amount|Date|Reference|Message))[^\n:]+)?)/i)?.[1] ?? "";
  // The payer's own note: everything between "Message:" and the next field of the notice.
  const message = text.match(/Message:[ \t]*\n?([\s\S]*?)(?=^[ \t]*(?:Date|Reference Number|Sent From|Amount):)/im)?.[1] ?? "";
  return {
    amountCents: Math.round(Number(amount[1].replace(/,/g, "")) * 100),
    sender: sender.replace(/\s+/g, " ").trim(),
    invoiceNumbers: [...new Set(message.match(/\b\d{4,8}\b/g) ?? [])],
  };
}

const words = (name: string) => name.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !["inc", "ltd", "the", "and"].includes(w));

export type PaidInvoice = { orderId: number; invoiceNumber: string | null; squareOrderId: string | null; totalCents: number };
export type PaymentMatch = { outcome: "paid"; invoices: PaidInvoice[] } | { outcome: "unmatched"; reason: string };

/**
 * Marks the invoices an e-transfer pays for.
 *
 * If the payer named invoice numbers, those invoices are paid only when their
 * totals add up to exactly the amount received. Otherwise the amount must equal
 * one unpaid invoice's total; if several share it, the sender's name must pick
 * out one. Part payments and anything else unclear are left for a person.
 */
export async function applyEtransfer(db: Db, payment: Etransfer, today: string): Promise<PaymentMatch> {
  const unpaid = await db.select().from(orders).where(and(eq(orders.cancelled, false), isNull(orders.paidOn), isNotNull(orders.invoiceTotalCents)));
  const label = `${money(payment.amountCents)}${payment.sender ? ` from ${payment.sender}` : ""}`;
  const settle = async (matched: typeof unpaid): Promise<PaymentMatch> => {
    for (const order of matched) await db.update(orders).set({ paidOn: today }).where(eq(orders.id, order.id));
    return { outcome: "paid", invoices: matched.map((o) => ({ orderId: o.id, invoiceNumber: o.invoiceNumber, squareOrderId: o.squareOrderId, totalCents: o.invoiceTotalCents! })) };
  };

  const named = unpaid.filter((o) => o.invoiceNumber && payment.invoiceNumbers.includes(o.invoiceNumber));
  if (named.length > 0) {
    const total = named.reduce((sum, o) => sum + o.invoiceTotalCents!, 0);
    if (total === payment.amountCents) return settle(named);
    return {
      outcome: "unmatched",
      reason: `An e-transfer of ${label} mentions ${named.length === 1 ? "invoice" : "invoices"} ${named.map((o) => o.invoiceNumber).join(" and ")}, which ${named.length === 1 ? "is" : "come to"} ${money(total)}. The amounts differ, so nothing was marked paid.`,
    };
  }

  const sameAmount = unpaid.filter((o) => o.invoiceTotalCents === payment.amountCents);
  if (sameAmount.length === 0) {
    const mentioned = payment.invoiceNumbers.length > 0 ? ` Its message mentions ${payment.invoiceNumbers.join(", ")}.` : "";
    return { outcome: "unmatched", reason: `An e-transfer of ${label} arrived, but no unpaid invoice is for that amount.${mentioned}` };
  }
  if (sameAmount.length === 1) return settle(sameAmount);
  const sender = new Set(words(payment.sender));
  const byName = sameAmount.filter((o) => words(o.customer ?? "").some((w) => sender.has(w)));
  if (byName.length === 1) return settle(byName);
  return { outcome: "unmatched", reason: `An e-transfer of ${label} arrived, and ${sameAmount.length} unpaid invoices are for that amount (${sameAmount.map((o) => o.invoiceNumber ?? o.ref).join(", ")}). Mark the right one paid.` };
}
