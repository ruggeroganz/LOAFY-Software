import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { orders, products, retailers } from "@/db/schema";
import { completeStepManually, labelLimitCents, runFulfilment, type Booked, type InvoiceRequest, type Rate, type Services } from "./fulfil";
import { buildResolver, cancelOrder, recordOrder, setSetting, stockByProduct } from "./inventory";
import { shippingCharge } from "./orders";
import { productId, testDb } from "./testing";

const TODAY = "2026-12-02";
const ADDRESS = JSON.stringify({ name: "Sam Buyer", line1: "1 Main St", city: "Calgary", region: "AB", postal: "T2P 1J9", country: "CA" });

let db: Db;
let log: string[];
let sent: { to: string; subject: string; text: string; attached: number }[];
let invoices: InvoiceRequest[];
let notices: string[];
let rateCents: number;

/** Stand-ins for Freightcom, email, Square and Shopify that record what they were asked to do. */
function services(overrides: Partial<Services> = {}): Services {
  return {
    carrier: {
      quote: async (): Promise<Rate[]> => [
        { serviceId: "slow", carrier: "Canpar", service: "Ground", totalCents: rateCents, transitDays: 4 },
        { serviceId: "fast", carrier: "Purolator", service: "Express", totalCents: rateCents + 4000, transitDays: 1 },
      ],
      book: async (_f, _t, packages, rate): Promise<Booked> => {
        log.push(`book ${rate.serviceId} x${packages.length}`);
        return { shipmentId: "S1", carrier: rate.carrier, tracking: "TRACK1", trackingUrl: "https://t/TRACK1", labelUrl: "https://l/1.pdf", costCents: rate.totalCents };
      },
    },
    mailer: { send: async (m) => void sent.push({ to: m.to, subject: m.subject, text: m.text, attached: m.attachments?.length ?? 0 }) },
    invoicer: { create: async (i) => (invoices.push(i), { id: "INV1", number: "0100800", url: "https://sq/INV1" }) },
    storefront: { fulfil: async (name, t) => void log.push(`shopify ${name} ${t.number}`) },
    fetchLabel: async () => new Uint8Array([1, 2, 3]),
    notify: async (title, body) => void notices.push(body),
    ...overrides,
  };
}

async function newOrder(channel: "retail" | "shopify", ref: string, lines: [string, number][], shipTo: string | null = ADDRESS) {
  const [retailer] = await db.select().from(retailers);
  const id = await recordOrder(
    db,
    { channel, ref, customer: channel === "retail" ? retailer.name : null, orderedOn: TODAY, lines: lines.map(([title, qty]) => ({ title, qty })), deductStock: true, status: "pending", shipTo, retailerId: channel === "retail" ? retailer.id : null },
    await buildResolver(db),
  );
  return id!;
}
const order = async (id: number) => (await db.select().from(orders).where(eq(orders.id, id)))[0];

beforeEach(async () => {
  db = await testDb();
  log = [];
  sent = [];
  invoices = [];
  notices = [];
  rateCents = 7000;
  await db.update(products).set({ weightLb: 80, lengthIn: 44, widthIn: 16, heightIn: 16, wholesaleCents: 60000 });
  await db.insert(retailers).values({ name: "Example Store", squareCustomerId: "CUST1", termsDays: 14 });
  await setSetting(db, "warehouseEmail", "warehouse@example.com");
  await setSetting(db, "shipFrom", JSON.stringify({ name: "Acumen", line1: "1 Dock Rd", city: "Delta", region: "BC", postal: "V4G 1A1", country: "CA" }));
  await setSetting(db, "invoiceNote", "Pay by e-transfer");
});

describe("approving a retailer order", () => {
  it("books the cheapest label, emails the warehouse with it attached, and invoices with marked-up shipping", async () => {
    const id = await newOrder("retail", "PO 6013", [["LF-L-Q-A", 1]]);
    await runFulfilment(db, id, services(), TODAY);

    expect(log).toEqual(["book slow x1"]);
    expect(sent).toEqual([expect.objectContaining({ to: "warehouse@example.com", subject: "Order to fulfill: Example Store PO 6013", attached: 1 })]);
    expect(sent[0].text).toContain("1 x LF-L-Q-A");
    expect(sent[0].text).toContain("Tracking: TRACK1");
    expect(invoices).toEqual([
      {
        customerId: "CUST1",
        reference: "PO 6013",
        lines: [{ name: "Luxe Queen Medium-Plush", qty: 1, unitCents: 60000 }],
        shippingCents: expect.any(Number),
        taxPercent: 5,
        dueDate: "2026-12-16",
        note: "Pay by e-transfer",
        send: false,
      },
    ]);
    expect(await order(id)).toMatchObject({ status: "fulfilled", attention: null, tracking: "TRACK1", labelCostCents: 7000, invoiceNumber: "0100800" });
    // The invoice carries exactly the shipping charge saved on the order.
    expect(invoices[0].shippingCents).toBe((await order(id)).shippingChargeCents);
    expect(invoices[0].shippingCents).toBe(shippingCharge(7000, { shippingMarkupPercent: 30, shippingMarkupMinCents: 1500 }, id));
    expect(notices).toEqual([]);
  });

  it("records the GST charged on the invoice, on items and shipping", async () => {
    const id = await newOrder("retail", "PO 6014", [["LF-L-Q-A", 1]]);
    await runFulfilment(db, id, services({ invoicer: { create: async () => ({ id: "INV2", number: "0100801", url: null }) } }), TODAY);
    const saved = await order(id);
    const expected = Math.round((60000 + saved.shippingChargeCents!) * 0.05);
    expect(saved).toMatchObject({ taxCents: expected, taxDetail: JSON.stringify({ GST: expected }), invoiceTotalCents: 60000 + saved.shippingChargeCents! + expected });
  });

  it("sends the invoice instead of drafting it once that is switched on", async () => {
    await setSetting(db, "invoiceMode", "send");
    await runFulfilment(db, await newOrder("retail", "PO 1", [["LF-E-Q", 2]]), services(), TODAY);
    expect(invoices[0].send).toBe(true);
  });
});

describe("the label price limit", () => {
  it("books nothing and asks when the cheapest rate is over the limit", async () => {
    rateCents = 18000;
    const id = await newOrder("retail", "PO 2", [["LF-L-Q-A", 1]]);
    await runFulfilment(db, id, services(), TODAY);

    expect(log).toEqual([]);
    expect(sent).toEqual([]);
    expect(invoices).toEqual([]);
    const held = await order(id);
    expect(held.status).toBe("attention");
    expect(held.attention).toBe("The cheapest label is $180.00 (Canpar Ground) for 1 box. Your limit for this order is $100.00. Nothing has been booked.");
    expect(notices).toEqual([held.attention]);
  });

  it("books at the high rate once the owner accepts it, and does not notify twice on a plain retry", async () => {
    rateCents = 18000;
    const id = await newOrder("retail", "PO 3", [["LF-L-Q-A", 1]]);
    await runFulfilment(db, id, services(), TODAY);
    await runFulfilment(db, id, services(), TODAY);
    expect(notices).toHaveLength(1);

    await runFulfilment(db, id, services(), TODAY, { acceptRate: true });
    expect(log).toEqual(["book slow x1"]);
    expect(await order(id)).toMatchObject({ status: "fulfilled", labelCostCents: 18000 });
  });

  it("scales the limit with the number of boxes and honours an item's own limit", async () => {
    await db.update(products).set({ maxLabelCents: 5000 }).where(eq(products.sku, "LF-P-S"));
    // Two mattresses at the default $100 each, plus 8 pillows = 2 cartons at $50 each: limit $300.
    rateCents = 30000;
    const within = await newOrder("retail", "PO 4", [["LF-E-Q", 2], ["LF-P-S", 8]]);
    await runFulfilment(db, within, services(), TODAY);
    expect(log).toEqual(["book slow x4"]);

    rateCents = 30001;
    const over = await newOrder("retail", "PO 5", [["LF-E-Q", 2], ["LF-P-S", 8]]);
    await runFulfilment(db, over, services(), TODAY);
    expect((await order(over)).status).toBe("attention");
  });
});

describe("label limit for part-filled cartons", () => {
  it("allows less for one pillow than for a full carton of four", async () => {
    await db.update(products).set({ maxLabelCents: 3000, maxLabelSingleCents: 2000 }).where(eq(products.sku, "LF-P-S"));
    const [pillow] = await db.select().from(products).where(eq(products.sku, "LF-P-S"));
    const limit = (qty: number) => labelLimitCents([{ qty, product: pillow }], { defaultMaxLabelCents: 10000 });
    expect([1, 2, 3, 4, 5, 8].map(limit)).toEqual([2000, 2333, 2667, 3000, 5000, 6000]);
  });
});

describe("a Shopify order", () => {
  it("pushes tracking to Shopify and creates no invoice", async () => {
    const id = await newOrder("shopify", "#110300", [["LF-L-K-A", 1]]);
    await runFulfilment(db, id, services(), TODAY);
    expect(log).toEqual(["book slow x1", "shopify #110300 TRACK1"]);
    expect(invoices).toEqual([]);
    expect((await order(id)).status).toBe("fulfilled");
  });
});

describe("when something is missing or fails", () => {
  it.each([
    ["no ship-to address", async () => newOrder("retail", "PO 6", [["LF-E-Q", 1]], null), "Add a complete ship-to address."],
    ["an item with no box size", async () => (await db.update(products).set({ weightLb: null }).where(eq(products.sku, "LF-E-Q")), newOrder("retail", "PO 7", [["LF-E-Q", 1]])), "Add the shipping box size and weight for: Element Queen."],
  ])("holds the order for %s", async (_name, make, reason) => {
    const id = await make();
    await runFulfilment(db, id, services(), TODAY);
    expect(await order(id)).toMatchObject({ status: "attention", attention: reason, labelStep: "todo" });
    expect(log).toEqual([]);
  });

  it("stops after a failed step and resumes without booking a second label", async () => {
    const id = await newOrder("retail", "PO 8", [["LF-E-Q", 1]]);
    const broken = services({ mailer: { send: async () => { throw new Error("mailbox unavailable"); } } });
    await runFulfilment(db, id, broken, TODAY);
    expect(await order(id)).toMatchObject({ status: "attention", labelStep: "done", warehouseStep: "todo", billingStep: "todo" });
    expect((await order(id)).attention).toContain("mailbox unavailable");
    expect(invoices).toEqual([]);

    await runFulfilment(db, id, services(), TODAY);
    expect(log).toEqual(["book slow x1"]);
    expect(sent).toHaveLength(1);
    expect(invoices).toHaveLength(1);
    expect((await order(id)).status).toBe("fulfilled");
  });

  it("holds at the invoice when an item has no wholesale price, after label and email are done", async () => {
    await db.update(products).set({ wholesaleCents: null }).where(eq(products.sku, "LF-E-Q"));
    const id = await newOrder("retail", "PO 9", [["LF-E-Q", 1]]);
    await runFulfilment(db, id, services(), TODAY);
    expect(await order(id)).toMatchObject({ status: "attention", labelStep: "done", warehouseStep: "done", billingStep: "todo", attention: "Add a wholesale price for: Element Queen." });
  });
});

describe("with nothing connected", () => {
  const manual = () => services({ carrier: undefined, mailer: undefined, invoicer: undefined, storefront: undefined });

  it("walks the owner through each step by hand", async () => {
    const id = await newOrder("retail", "PO 10", [["LF-E-Q", 1]]);
    await runFulfilment(db, id, manual(), TODAY);
    expect((await order(id)).attention).toContain("Freightcom is not connected");

    await completeStepManually(db, id, "label", { carrier: "Canpar", tracking: "D123", labelCostCents: 7250 });
    await runFulfilment(db, id, manual(), TODAY);
    expect(await order(id)).toMatchObject({ tracking: "D123", shippingChargeCents: shippingCharge(7250, { shippingMarkupPercent: 30, shippingMarkupMinCents: 1500 }, id) });
    expect((await order(id)).attention).toContain("Email is not connected");

    await completeStepManually(db, id, "warehouse");
    await runFulfilment(db, id, manual(), TODAY);
    expect((await order(id)).attention).toContain("Square is not connected");

    await completeStepManually(db, id, "billing", { invoiceNumber: "0100801" });
    await runFulfilment(db, id, manual(), TODAY);
    expect(await order(id)).toMatchObject({ status: "fulfilled", invoiceNumber: "0100801" });
    expect(notices).toHaveLength(3);
  });
});

describe("cancelled and finished orders", () => {
  it("does nothing for a cancelled order and returns its stock", async () => {
    const id = await newOrder("retail", "PO 11", [["LF-E-Q", 1]]);
    await cancelOrder(db, id, TODAY);
    await runFulfilment(db, id, services(), TODAY);
    expect(log).toEqual([]);
    expect((await order(id)).status).toBe("cancelled");
    expect((await stockByProduct(db)).get(await productId(db, "LF-E-Q")) ?? 0).toBe(0);
  });

  it("does not repeat anything when run again after finishing", async () => {
    const id = await newOrder("retail", "PO 12", [["LF-E-Q", 1]]);
    await runFulfilment(db, id, services(), TODAY);
    await runFulfilment(db, id, services(), TODAY);
    expect(log).toHaveLength(1);
    expect(invoices).toHaveLength(1);
  });
});

describe("shippingCharge", () => {
  const rule = { shippingMarkupPercent: 30, shippingMarkupMinCents: 1500 };

  it("adds 30%, or $15 when that is more, then lands on uneven cents just above", () => {
    expect(shippingCharge(7000, rule, 1)).toBe(9161);
    expect(shippingCharge(4000, rule, 1)).toBe(5561);
    // 30% of $72.50 is $94.25; order 2's cents (.98) already clear it.
    expect(shippingCharge(7250, rule, 2)).toBe(9498);
  });

  it("never undercuts the marked-up amount, never looks round, and is stable per order", () => {
    for (let orderId = 1; orderId <= 300; orderId++) {
      for (const cost of [2236, 7012, 9999, 18050]) {
        const charge = shippingCharge(cost, rule, orderId);
        const target = Math.max(cost * 1.3, cost + 1500);
        expect(charge).toBeGreaterThanOrEqual(target);
        expect(charge - target).toBeLessThan(200);
        expect(charge % 5).not.toBe(0);
        expect(shippingCharge(cost, rule, orderId)).toBe(charge);
      }
    }
  });
});
