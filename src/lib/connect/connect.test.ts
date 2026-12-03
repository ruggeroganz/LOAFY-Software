import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db";
import { orders, retailers } from "@/db/schema";
import { draftOrderFromMessage, processInbox } from "../inbox";
import { buildResolver, recordOrder, setSetting, stockByProduct } from "../inventory";
import { applyEtransfer, parseEtransfer } from "../payments";
import { ingestShopifyOrders } from "../shopify";
import { productId, testDb } from "../testing";
import { freightcom } from "./freightcom";
import { mimeMessage } from "./google";
import { sendMailBody } from "./microsoft";
import { readOrder, type ReadOrderResult } from "./read-order";
import { externalPaymentBody, invoiceBody, orderBody } from "./square";

const FROM = { name: "Dock", company: "Acumen", line1: "1 Dock Rd", city: "Delta", region: "BC", postal: "V4G 1A1", country: "CA" };
const TO = { name: "Sam Buyer", line1: "1 Main St", city: "Calgary", region: "AB", postal: "T2P 1J9", country: "CA", phone: "4035550100" };
const BOX = [{ description: "Luxe Queen", weightLb: 95, lengthIn: 44, widthIn: 17, heightIn: 17 }];

afterEach(() => vi.unstubAllGlobals());

describe("Freightcom", () => {
  let calls: { method: string; path: string; auth: string | null; body: unknown }[];
  /** Answers each request from a queue of canned replies keyed by "METHOD path". */
  function stub(replies: Record<string, unknown[]>) {
    calls = [];
    vi.stubEnv("FREIGHTCOM_API_KEY", "key-123");
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      calls.push({ method: init.method!, path, auth: new Headers(init.headers).get("authorization"), body: init.body ? JSON.parse(init.body as string) : undefined });
      const queue = replies[`${init.method} ${path}`];
      if (!queue?.length) return new Response("no such thing", { status: 404 });
      return new Response(JSON.stringify(queue.length > 1 ? queue.shift() : queue[0]));
    });
  }

  it("requests rates, waits for them, and reads prices as cents", async () => {
    stub({
      "POST /rate": [{ request_id: "r1" }],
      "GET /rate/r1": [{ status: { done: false } }, { status: { done: true }, rates: [{ service_id: "canpar.ground", carrier_name: "Canpar", service_name: "Ground", total: { value: "7012", currency: "CAD" }, transit_time_days: 3 }] }],
    });
    const rates = await freightcom("schedule", 0).quote(FROM, TO, BOX);
    expect(rates).toEqual([{ serviceId: "canpar.ground", carrier: "Canpar", service: "Ground", totalCents: 7012, transitDays: 3 }]);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /rate", "GET /rate/r1", "GET /rate/r1"]);
    expect(calls[0].auth).toBe("key-123");
    expect(calls[0].body).toMatchObject({
      details: {
        origin: { name: "Acumen", address: { address_line_1: "1 Dock Rd", city: "Delta", region: "BC", country: "CA", postal_code: "V4G 1A1" }, residential: false },
        destination: { name: "Sam Buyer", residential: true, phone_number: { number: "4035550100" }, ready_at: { hour: 9, minute: 0 }, ready_until: { hour: 17, minute: 0 }, signature_requirement: "not-required" },
        packaging_type: "package",
        packaging_properties: { packages: [{ measurements: { weight: { unit: "lb", value: 95 }, cuboid: { unit: "in", l: 44, w: 17, h: 17 } } }] },
      },
    });
  });

  it("books the chosen service once and returns the label and tracking", async () => {
    stub({
      "GET /finance/payment-methods": [[{ id: "card1", type: "credit-card" }, { id: "pm1", type: "prepaid" }]],
      "POST /shipment": [{ id: "s1" }],
      "GET /shipment/s1": [{ shipment: { id: "s1" } }, { shipment: { id: "s1", state: "waiting-for-transit", primary_tracking_number: "D420", tracking_url: "https://track/D420", rate: { total: { value: "7150", currency: "CAD" } }, labels: [{ format: "zpl", url: "https://l/z" }, { format: "pdf", url: "https://l/p.pdf" }] } }],
    });
    const rate = { serviceId: "canpar.ground", carrier: "Canpar", service: "Ground", totalCents: 7012, transitDays: 3 };
    const booked = await freightcom("schedule", 0).book(FROM, TO, BOX, rate, "LOAFY-42");
    expect(booked).toEqual({ shipmentId: "s1", carrier: "Canpar Ground", tracking: "D420", trackingUrl: "https://track/D420", labelUrl: "https://l/p.pdf", costCents: 7150 });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ unique_id: "LOAFY-42", payment_method_id: "pm1", service_id: "canpar.ground", pickup_details: { pre_scheduled_pickup: false, ready_at: { hour: 10, minute: 0 }, contact_name: "Dock" } });
  });

  it("requests no pickup when the warehouse has a standing one", async () => {
    stub({ "GET /finance/payment-methods": [[{ id: "pm1", type: "net-terms" }]], "POST /shipment": [{ id: "s2" }], "GET /shipment/s2": [{ shipment: { id: "s2", primary_tracking_number: "D421", labels: [] } }] });
    await freightcom("prescheduled", 0).book(FROM, TO, BOX, { serviceId: "x", carrier: "X", service: "Y", totalCents: 100, transitDays: null }, "LOAFY-43");
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject({ pickup_details: { pre_scheduled_pickup: true } });
  });

  it("stops with an error when Freightcom reports the shipment failed", async () => {
    stub({ "GET /finance/payment-methods": [[{ id: "pm1", type: "prepaid" }]], "POST /shipment": [{ id: "s3" }], "GET /shipment/s3": [{ shipment: { id: "s3", state: "exception" } }] });
    await expect(freightcom("schedule", 0).book(FROM, TO, BOX, { serviceId: "x", carrier: "X", service: "Y", totalCents: 100, transitDays: null }, "LOAFY-44")).rejects.toThrow("could not book shipment s3 (state: exception)");
  });

  it("reports Freightcom's own error text when a request is refused", async () => {
    stub({});
    await expect(freightcom("schedule", 0).quote(FROM, TO, BOX)).rejects.toThrow("Freightcom POST /rate failed (HTTP 404): no such thing");
  });
});

describe("Microsoft 365 mail", () => {
  it("sends the label as a file attachment", () => {
    const body = sendMailBody({ to: "w@example.com", subject: "Order to fulfill: PO 1", text: "1 x LF-E-Q", attachments: [{ filename: "label-1.pdf", contentType: "application/pdf", content: new Uint8Array([37, 80, 68, 70]) }] });
    expect(body.message.toRecipients).toEqual([{ emailAddress: { address: "w@example.com" } }]);
    expect(body.message.attachments).toEqual([{ "@odata.type": "#microsoft.graph.fileAttachment", name: "label-1.pdf", contentType: "application/pdf", contentBytes: "JVBERg==" }]);
  });
});

describe("Square invoice", () => {
  const request = {
    customerId: "CUST1",
    reference: "PO 6013",
    lines: [{ name: "Luxe Queen Medium-Plush", qty: 2, unitCents: 60000 }],
    shippingCents: 9100,
    taxPercent: 5,
    dueDate: "2026-12-16",
    note: "Pay by e-transfer",
    send: false,
  };

  it("lists items and shipping with GST on the whole order", () => {
    const { order, idempotency_key } = orderBody(request, "LOC1");
    expect(order.line_items).toEqual([
      { name: "Luxe Queen Medium-Plush", quantity: "2", base_price_money: { amount: 60000, currency: "CAD" } },
      { name: "Shipping", quantity: "1", base_price_money: { amount: 9100, currency: "CAD" } },
    ]);
    expect(order.taxes).toEqual([{ uid: "gst", name: "GST", percentage: "5", type: "ADDITIVE", scope: "ORDER" }]);
    expect(orderBody(request, "LOC1").idempotency_key).toBe(idempotency_key);
    expect(orderBody({ ...request, reference: "PO 6014" }, "LOC1").idempotency_key).not.toBe(idempotency_key);
  });

  it("records an e-transfer as an outside bank payment against the invoice's order", () => {
    expect(externalPaymentBody("ORDER1", 94798, "LOC1")).toMatchObject({ source_id: "EXTERNAL", amount_money: { amount: 94798, currency: "CAD" }, order_id: "ORDER1", external_details: { type: "BANK_TRANSFER", source: "Interac e-Transfer" } });
  });

  it("asks for the balance by the due date and accepts no card payment", () => {
    const { invoice } = invoiceBody(request, "LOC1", "ORDER1");
    expect(invoice).toMatchObject({ order_id: "ORDER1", primary_recipient: { customer_id: "CUST1" }, payment_requests: [{ request_type: "BALANCE", due_date: "2026-12-16" }], delivery_method: "EMAIL", description: "Pay by e-transfer" });
    expect(Object.values(invoice.accepted_payment_methods)).toEqual([false, false, false, false, false]);
  });
});

describe("warehouse email", () => {
  it("is a multipart message carrying the label as a PDF attachment", () => {
    const mime = mimeMessage({ to: "w@example.com", subject: "Order to fulfill: PO 1", text: "1 x LF-E-Q", attachments: [{ filename: "label-1.pdf", contentType: "application/pdf", content: new Uint8Array([37, 80, 68, 70]) }] });
    expect(mime).toContain("To: w@example.com\r\nSubject: Order to fulfill: PO 1");
    expect(mime).toContain(Buffer.from("1 x LF-E-Q").toString("base64"));
    expect(mime).toContain('Content-Disposition: attachment; filename="label-1.pdf"');
    expect(mime).toContain(Buffer.from("%PDF").toString("base64"));
  });
});

describe("reading an order from a message", () => {
  const read = (result: Partial<ReadOrderResult>) => async (): Promise<ReadOrderResult> => ({ isOrder: true, retailer: null, reference: null, lines: [], shipTo: null, unclear: [], ...result });
  let db: Db;
  beforeEach(async () => {
    db = await testDb();
    await db.insert(retailers).values({ name: "Example Store", emails: "orders@store.example", address: JSON.stringify(TO) });
  });
  const all = () => db.select().from(orders);

  it("drops any SKU the model made up and flags it for a person", async () => {
    const parsed = { isOrder: true, retailer: null, reference: null, shipTo: null, unclear: [], lines: [{ sku: "LF-E-Q", qty: 1, wording: "a queen element" }, { sku: "LF-X-9", qty: 1, wording: "the new one" }] };
    const client = { beta: { messages: { parse: async () => ({ stop_reason: "end_turn", parsed_output: parsed }) } } } as never;
    const result = await readOrder("hi", { catalogue: [{ sku: "LF-E-Q", name: "Element Queen" }], retailers: [] }, client);
    expect(result.lines.map((l) => l.sku)).toEqual(["LF-E-Q"]);
    expect(result.unclear).toEqual(['Could not match "the new one" to a product.']);
  });

  it("queues a recognised retailer's order for approval, reserving stock and using their usual address", async () => {
    const result = await draftOrderFromMessage(db, "2 queen luxe plush pls, PO 6020", "2026-12-02", read({ retailer: "Example Store", reference: "PO 6020", lines: [{ sku: "LF-L-Q-A", qty: 2, wording: "2 queen luxe plush" }] }));
    const [order] = await all();
    expect(result.orderId).toBe(order.id);
    expect(order).toMatchObject({ status: "pending", channel: "retail", ref: "PO 6020", customer: "Example Store", attention: null, source: "2 queen luxe plush pls, PO 6020" });
    expect(JSON.parse(order.shipTo!).city).toBe("Calgary");
    expect((await stockByProduct(db)).get(await productId(db, "LF-L-Q-A"))).toBe(-2);
  });

  it("flags what a person must check instead of guessing", async () => {
    await draftOrderFromMessage(db, "a luxe king and a pillow", "2026-12-02", read({ retailer: "Someone New", lines: [{ sku: "LF-P-S", qty: 1, wording: "a pillow" }], unclear: ["Luxe King: firmness not given."] }));
    const [order] = await all();
    expect(order.attention).toBe("Check before approving: Luxe King: firmness not given. The retailer was not recognised: choose one before approving. The ship-to address is missing or incomplete.");
  });

  it("creates nothing for a message that is not an order", async () => {
    expect(await draftOrderFromMessage(db, "payment sent", "2026-12-02", read({ isOrder: false }))).toEqual({ orderId: null, reason: "That message does not look like an order." });
    expect(await all()).toEqual([]);
  });

  it("reads a retailer's email once, and never reads mail from anyone else", async () => {
    const mail = (id: string, from: string, to = "support@loafy.example") => ({ id, from, fromName: "", to: [to], subject: "Order", text: "1 element queen" });
    const emails = async () => [mail("m1", "orders@store.example"), mail("m2", "newsletter@shop.example")];
    let reads = 0;
    const reader: typeof readOrder = async () => (reads++, { isOrder: true, retailer: "Example Store", reference: null, shipTo: null, unclear: [], lines: [{ sku: "LF-E-Q", qty: 1, wording: "1 element queen" }] });
    const hooks = { onNewOrder: async () => {}, onPayment: async () => {} };
    expect(await processInbox(db, "2026-12-02", hooks, emails, reader)).toEqual({ checked: 2, drafted: 1, payments: 0 });
    expect(await processInbox(db, "2026-12-02", hooks, emails, reader)).toEqual({ checked: 0, drafted: 0, payments: 0 });
    expect(reads).toBe(1);
    expect(await all()).toHaveLength(1);
  });

  it("also reads anything sent to the orders address", async () => {
    await setSetting(db, "ordersAddress", "orders@loafy.example");
    const emails = async () => [{ id: "m3", from: "new@buyer.example", fromName: "New Buyer", to: ["Orders@loafy.example"], subject: "PO", text: "1 element queen" }];
    const reader = read({ lines: [{ sku: "LF-E-Q", qty: 1, wording: "1 element queen" }] });
    expect((await processInbox(db, "2026-12-02", { onNewOrder: async () => {}, onPayment: async () => {} }, emails, reader)).drafted).toBe(1);
  });
});

describe("e-transfer payments", () => {
  /** The wording of a real Interac deposit notice, with the details changed. */
  const notice = (amount: string, sender: string, message = "") => ({
    id: `p-${amount}-${sender}-${message}`,
    from: "notify@payments.interac.ca",
    fromName: sender,
    to: ["support@loafy.example"],
    subject: `Interac e-Transfer: You've received $${amount} from ${sender} and it has been automatically deposited.`,
    text: `Hi EXAMPLE MATTRESS CORPORA\nTION,\nFunds Deposited!\n$${amount}\nYour funds have been automatically deposited into your account at Example Bank.\n\nTransfer Details\nMessage:\n${message}\nDate:\nOct 30, 2026\nReference Number:\nCA1Bc2De3Fg4\nSent From:\nEXAMPLE STO\nRE INC.\nAmount:\n$${amount} (CAD)`,
  });
  let db: Db;
  const invoice = async (ref: string, customer: string, totalCents: number) =>
    recordOrder(db, { channel: "retail", ref, customer, orderedOn: "2026-11-20", lines: [], deductStock: false, invoice: { number: ref, totalCents, squareOrderId: `SQ-${ref}` } }, await buildResolver(db));
  const paid = async () => (await db.select().from(orders)).filter((o) => o.paidOn).map((o) => o.ref).sort();
  beforeEach(async () => {
    db = await testDb();
  });

  it("reads the amount, sender and any invoice numbers from a deposit notice", () => {
    expect(parseEtransfer(notice("304.76", "EXAMPLE STORE INC.", "invoice 0100111 0100222 balance"))).toEqual({ amountCents: 30476, sender: "EXAMPLE STORE INC.", invoiceNumbers: ["0100111", "0100222"] });
    expect(parseEtransfer(notice("1,947.98", "EXAMPLE STORE INC."))).toEqual({ amountCents: 194798, sender: "EXAMPLE STORE INC.", invoiceNumbers: [] });
  });

  it("does not take the reference number or the date for an invoice number", () => {
    expect(parseEtransfer(notice("50.00", "X CO", "thanks"))!.invoiceNumbers).toEqual([]);
  });

  it("ignores mail that is not a deposit notice from Interac", () => {
    expect(parseEtransfer({ ...notice("50.00", "X"), from: "someone@gmail.com" })).toBeNull();
    expect(parseEtransfer({ from: "notify@payments.interac.ca", subject: "Interac e-Transfer: You sent money", text: "You sent $50.00 to Bob." })).toBeNull();
    expect(parseEtransfer({ from: "notify@payments.interac.ca", subject: "Interac e-Transfer: X sent you money", text: "X sent you $50.00. Deposit your money." })).toBeNull();
  });

  it("marks the one invoice with that exact total as paid", async () => {
    await invoice("0100801", "Example Store", 94798);
    await invoice("0100802", "Other Shop", 50000);
    const result = await applyEtransfer(db, { amountCents: 94798, sender: "EXAMPLE STORE INC", invoiceNumbers: [] }, "2026-12-03");
    expect(result).toEqual({ outcome: "paid", invoices: [expect.objectContaining({ invoiceNumber: "0100801", squareOrderId: "SQ-0100801", totalCents: 94798 })] });
    expect(await paid()).toEqual(["0100801"]);
  });

  it("pays several named invoices with one transfer when they add up", async () => {
    await invoice("0100746", "Example Store", 20000);
    await invoice("0100739", "Example Store", 10476);
    await invoice("0100700", "Example Store", 30476);
    const result = await applyEtransfer(db, { amountCents: 30476, sender: "EXAMPLE STORE INC.", invoiceNumbers: ["0100746", "0100739"] }, "2026-12-03");
    expect(result.outcome).toBe("paid");
    expect(await paid()).toEqual(["0100739", "0100746"]);
  });

  it("marks nothing when named invoices do not add up to the amount (a part payment)", async () => {
    await invoice("0100746", "Example Store", 50000);
    const result = await applyEtransfer(db, { amountCents: 30476, sender: "EXAMPLE STORE INC.", invoiceNumbers: ["0100746", "0100739"] }, "2026-12-03");
    expect(result).toEqual({ outcome: "unmatched", reason: "An e-transfer of $304.76 from EXAMPLE STORE INC. mentions invoice 0100746, which is $500.00. The amounts differ, so nothing was marked paid." });
    expect(await paid()).toEqual([]);
  });

  it("uses the sender's name when two invoices share a total", async () => {
    await invoice("0100803", "Example Store", 41475);
    await invoice("0100804", "Other Shop", 41475);
    expect(await applyEtransfer(db, { amountCents: 41475, sender: "OTHER SHOP LTD.", invoiceNumbers: [] }, "2026-12-03")).toMatchObject({ outcome: "paid", invoices: [{ invoiceNumber: "0100804" }] });
  });

  it("marks nothing when the amount matches no invoice, or the sender cannot decide between two", async () => {
    await invoice("0100805", "Example Store", 41475);
    await invoice("0100806", "Other Shop", 41475);
    expect((await applyEtransfer(db, { amountCents: 100, sender: "Example Store", invoiceNumbers: [] }, "2026-12-03")).outcome).toBe("unmatched");
    const tie = await applyEtransfer(db, { amountCents: 41475, sender: "J SMITH", invoiceNumbers: [] }, "2026-12-03");
    expect(tie).toEqual({ outcome: "unmatched", reason: "An e-transfer of $414.75 from J SMITH arrived, and 2 unpaid invoices are for that amount (0100805, 0100806). Mark the right one paid." });
    expect(await paid()).toEqual([]);
  });

  it("is handled from the inbox once, without the order reader", async () => {
    await invoice("0100807", "Example Store", 94798);
    const seen: string[] = [];
    const hooks = { onNewOrder: async () => {}, onPayment: async (_p: unknown, m: { outcome: string }) => void seen.push(m.outcome) };
    const emails = async () => [notice("947.98", "EXAMPLE STORE INC.")];
    const never: typeof readOrder = async () => { throw new Error("reader must not be called"); };
    expect(await processInbox(db, "2026-12-03", hooks, emails, never)).toEqual({ checked: 1, drafted: 0, payments: 1 });
    await processInbox(db, "2026-12-03", hooks, emails, never);
    expect(seen).toEqual(["paid"]);
    expect(await paid()).toEqual(["0100807"]);
  });
});

describe("new Shopify orders", () => {
  it("wait for approval with the customer's address, unless Shopify already shipped them", async () => {
    const db = await testDb();
    const base = { createdAt: "2026-12-02T19:00:00Z", cancelledAt: null, test: false, email: "c@example.com", lineItems: { nodes: [{ title: "x", variantTitle: null, sku: "LF-E-Q", currentQuantity: 1 }] } };
    const address = { name: "Pat Lee", company: null, address1: "9 Oak Ave", address2: null, city: "Vancouver", provinceCode: "BC", zip: "V5K 0A1", countryCodeV2: "CA", phone: null };
    const announced: string[] = [];
    await ingestShopifyOrders(db, [
      { ...base, name: "#1", displayFulfillmentStatus: "UNFULFILLED", shippingAddress: address },
      { ...base, name: "#2", displayFulfillmentStatus: "FULFILLED", shippingAddress: address },
    ], "2026-12-02", async (_id, name) => void announced.push(name));
    const rows = await db.select().from(orders).orderBy(orders.ref);
    expect(rows.map((o) => [o.ref, o.status])).toEqual([["#1", "pending"], ["#2", "fulfilled"]]);
    expect(JSON.parse(rows[0].shipTo!)).toMatchObject({ name: "Pat Lee", line1: "9 Oak Ave", region: "BC", postal: "V5K 0A1", email: "c@example.com" });
    expect(announced).toEqual(["#1"]);
  });
});
