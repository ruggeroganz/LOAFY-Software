/** Square invoices: an order with the line items, then an invoice for it. */
import { createHash } from "node:crypto";
import type { InvoiceRequest, Services } from "../fulfil";

const VERSION = "2025-01-23";

export function squareConfigured(): boolean {
  return Boolean(process.env.SQUARE_ACCESS_TOKEN && process.env.SQUARE_LOCATION_ID);
}

async function square<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`https://connect.squareup.com/v2${path}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.SQUARE_ACCESS_TOKEN}`, "Square-Version": VERSION, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json()) as T & { errors?: { detail?: string; code?: string }[] };
  if (!res.ok || json.errors?.length) throw new Error(`Square ${path} failed: ${json.errors?.[0]?.detail ?? json.errors?.[0]?.code ?? `HTTP ${res.status}`}`);
  return json;
}

const money = (amount: number) => ({ amount, currency: "CAD" });
/** The same order always produces the same key, so Square ignores an accidental repeat. */
const key = (...parts: string[]) => createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 40);

export function orderBody(invoice: InvoiceRequest, locationId: string) {
  return {
    idempotency_key: key("order", invoice.customerId, invoice.reference),
    order: {
      location_id: locationId,
      customer_id: invoice.customerId,
      reference_id: invoice.reference.slice(0, 40),
      line_items: [
        ...invoice.lines.map((l) => ({ name: l.name, quantity: String(l.qty), base_price_money: money(l.unitCents) })),
        ...(invoice.shippingCents > 0 ? [{ name: "Shipping", quantity: "1", base_price_money: money(invoice.shippingCents) }] : []),
      ],
      taxes: invoice.taxPercent > 0 ? [{ uid: "gst", name: "GST", percentage: String(invoice.taxPercent), type: "ADDITIVE", scope: "ORDER" }] : [],
    },
  };
}

export function invoiceBody(invoice: InvoiceRequest, locationId: string, orderId: string) {
  return {
    idempotency_key: key("invoice", invoice.customerId, invoice.reference),
    invoice: {
      location_id: locationId,
      order_id: orderId,
      primary_recipient: { customer_id: invoice.customerId },
      payment_requests: [{ request_type: "BALANCE", due_date: invoice.dueDate }],
      delivery_method: "EMAIL",
      title: "Thank you for your order!",
      description: invoice.note || undefined,
      // Retailers pay by e-transfer, outside Square.
      accepted_payment_methods: { card: false, square_gift_card: false, bank_account: false, buy_now_pay_later: false, cash_app_pay: false },
    },
  };
}

type Invoice = { id: string; version: number; invoice_number?: string; public_url?: string; status?: string };

export const squareInvoicer: NonNullable<Services["invoicer"]> = {
  async create(request) {
    const location = process.env.SQUARE_LOCATION_ID!;
    const { order } = await square<{ order: { id: string } }>("POST", "/orders", orderBody(request, location));
    let { invoice } = await square<{ invoice: Invoice }>("POST", "/invoices", invoiceBody(request, location, order.id));
    if (request.send) {
      ({ invoice } = await square<{ invoice: Invoice }>("POST", `/invoices/${invoice.id}/publish`, {
        version: invoice.version,
        idempotency_key: key("publish", request.customerId, request.reference),
      }));
    }
    return { id: invoice.id, number: invoice.invoice_number ?? null, url: invoice.public_url ?? null };
  },
};

/** Whether Square shows the invoice as paid. Retailers pay by e-transfer, so this is marked in Square by hand. */
export async function invoiceIsPaid(invoiceId: string): Promise<boolean> {
  const { invoice } = await square<{ invoice: Invoice }>("GET", `/invoices/${invoiceId}`);
  return invoice.status === "PAID";
}
