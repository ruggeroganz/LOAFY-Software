import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { orders, products, purchaseOrders } from "@/db/schema";
import { askBusiness, businessSnapshot } from "./connect/ask";
import { monthlyFinance, privateLabelDeals, salesByCustomer, taxCollected, unpaidInvoices } from "./finance";
import { buildResolver, cancelOrder, recordOrder, type NewOrder } from "./inventory";
import { testDb } from "./testing";

let db: Db;
const add = async (order: Partial<NewOrder> & { ref: string }) =>
  (await recordOrder(db, { channel: "retail", orderedOn: "2026-10-10", lines: [], deductStock: false, ...order }, await buildResolver(db)))!;

beforeEach(async () => {
  db = await testDb();
  await db.update(products).set({ unitCostCents: 30000, wholesaleCents: 60000 }).where(eq(products.sku, "LF-L-Q-A"));
});

describe("monthlyFinance", () => {
  it("prices a retailer order at wholesale and fixes its cost when recorded", async () => {
    const id = await add({ ref: "PO 1", customer: "Example Store", lines: [{ title: "LF-L-Q-A", qty: 2 }] });
    await db.update(products).set({ unitCostCents: 99900 }).where(eq(products.sku, "LF-L-Q-A"));
    await db.update(orders).set({ labelCostCents: 7000, shippingChargeCents: 9161 }).where(eq(orders.id, id));
    const [october] = await monthlyFinance(db, "2026-10", "2026-10");
    // 2 x $600 sold + $91.61 shipping billed - 2 x $300 cost - $70 label.
    expect(october).toMatchObject({ retail: 120000, shippingBilled: 9161, productCost: 60000, labelCost: 7000, grossProfit: 62161, incomplete: 0 });
  });

  it("keeps channels apart, leaves private label out of gross profit, and skips cancelled orders", async () => {
    await add({ ref: "#1", channel: "shopify", lines: [{ title: "LF-L-Q-A", qty: 1 }], revenueCents: 118900, shippingRevenueCents: 0 });
    await add({ ref: "PL 1", channel: "private_label", customer: "Big Buyer", revenueCents: 5000000 });
    await add({ ref: "Sofa", channel: "other", revenueCents: 200000 });
    await cancelOrder(db, await add({ ref: "PO 2", lines: [{ title: "LF-L-Q-A", qty: 5 }] }), "2026-10-11");
    await add({ ref: "PO 3", orderedOn: "2026-11-02", lines: [{ title: "LF-L-Q-A", qty: 1 }] });
    const [october, november] = await monthlyFinance(db, "2026-10", "2026-11");
    expect(october).toMatchObject({ shopify: 118900, retail: 0, privateLabel: 5000000, other: 200000, productCost: 30000, grossProfit: 88900, orders: 3 });
    expect(november).toMatchObject({ retail: 60000, grossProfit: 30000 });
  });

  it("flags a month whose profit rests on an order with no cost on record", async () => {
    await add({ ref: "PO 4", lines: [{ title: "LF-E-Q", qty: 1 }] });
    expect((await monthlyFinance(db, "2026-10", "2026-10"))[0].incomplete).toBe(1);
  });

  it("returns a row for every month in the range, even with no sales", async () => {
    expect((await monthlyFinance(db, "2025-11", "2026-02")).map((m) => m.month)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });
});

describe("customers, receivables and deals", () => {
  it("ranks customers by sales and groups website buyers together", async () => {
    await add({ ref: "#1", channel: "shopify", customer: "Pat Lee", revenueCents: 100000 });
    await add({ ref: "#2", channel: "shopify", customer: "Sam Roy", revenueCents: 50000 });
    await add({ ref: "PL 1", channel: "private_label", customer: "Big Buyer", revenueCents: 900000 });
    await add({ ref: "old", customer: "Example Store", orderedOn: "2024-01-01", revenueCents: 999999 });
    expect(await salesByCustomer(db, "2026-01-01")).toEqual([
      { customer: "Big Buyer", channel: "Private label", revenue: 900000, orders: 1 },
      { customer: "Website customers", channel: "Shopify", revenue: 150000, orders: 2 },
    ]);
  });

  it("lists invoices that are not paid, oldest first", async () => {
    await add({ ref: "A", customer: "Example Store", orderedOn: "2026-11-05", invoice: { number: "0100802", totalCents: 50000 } });
    await add({ ref: "B", customer: "Other Shop", orderedOn: "2026-08-24", invoice: { number: "0100748", totalCents: 319247 } });
    await add({ ref: "C", customer: "Paid Co", invoice: { number: "0100700", totalCents: 100, paidOn: "2026-10-20" } });
    expect((await unpaidInvoices(db)).map((u) => [u.invoiceNumber, u.totalCents])).toEqual([["0100748", 319247], ["0100802", 50000]]);
  });

  it("works out each private-label deal from its supplier order", async () => {
    await db.insert(purchaseOrders).values({ supplierGroup: "mattress", title: "Spring container", anchorCustomer: "Big Buyer", status: "ordered", fxRate: 1.4, createdOn: "2026-12-01", plLines: JSON.stringify([{ name: "Queen", qty: 200, cbm: 0.22, weightKg: 30, costUsd: 100, sellCad: 190 }]) });
    expect(await privateLabelDeals(db)).toEqual([expect.objectContaining({ customer: "Big Buyer", units: 200, revenueCad: 38000, costCad: 28000, profitCad: 10000 })]);
  });
});

describe("taxCollected", () => {
  it("adds up tax per month by name, newest first, leaving out cancelled orders", async () => {
    await add({ ref: "#1", channel: "shopify", orderedOn: "2026-11-03", tax: { cents: 12000, detail: { GST: 5000, PST: 7000 } } });
    await add({ ref: "Sq 1", orderedOn: "2026-11-20", tax: { cents: 4514, detail: { GST: 4514 } } });
    await add({ ref: "#2", channel: "shopify", orderedOn: "2026-10-09", tax: { cents: 29380 } });
    await cancelOrder(db, await add({ ref: "#3", channel: "shopify", orderedOn: "2026-11-21", tax: { cents: 99999, detail: { GST: 99999 } } }), "2026-11-22");
    await add({ ref: "old", orderedOn: "2026-01-01", tax: { cents: 500, detail: { GST: 500 } } });
    expect(await taxCollected(db, "2026-10")).toEqual([
      { month: "2026-11", total: 16514, byName: { GST: 9514, PST: 7000 } },
      { month: "2026-10", total: 29380, byName: { "Sales tax": 29380 } },
    ]);
  });
});

describe("the assistant", () => {
  it("is given stock, monthly finance, customers and unpaid invoices to answer from", async () => {
    await add({ ref: "PO 1", customer: "Example Store", lines: [{ title: "LF-L-Q-A", qty: 2 }], invoice: { number: "0100802", totalCents: 126000 } });
    const snapshot = await businessSnapshot(db, "2026-12-01");
    expect(snapshot).toContain("Today is 2026-12-01");
    expect(snapshot).toMatch(/LF-L-Q-A \| Luxe Queen Medium-Plush \| mattress \| 0 \| 0 \| 2 \| 2 /);
    expect(snapshot).toContain("2026-10 | 0.00 | 1200.00 | 0.00 | 0.00 | 0.00 | 600.00 | 0.00 | 600.00 | 1 | 0");
    expect(snapshot).toContain("Example Store | Retailer | 1200.00 | 1");
    expect(snapshot).toContain("0100802 | Example Store | 1260.00 | 2026-10-10");
  });

  it("sends the snapshot and the conversation, and returns the answer text", async () => {
    let sent: { system: { text: string }[]; messages: unknown[]; model: string } | undefined;
    const client = { beta: { messages: { create: async (request: never) => ((sent = request), { stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "October gross profit was $600." }] }) } } } as never;
    const answer = await askBusiness("SNAPSHOT", [{ role: "user", content: "Profit in October?" }], client);
    expect(answer).toBe("October gross profit was $600.");
    expect(sent!.model).toBe("claude-opus-5-5");
    expect(sent!.system[0].text).toContain("<snapshot>\nSNAPSHOT\n</snapshot>");
    expect(sent!.messages).toEqual([{ role: "user", content: "Profit in October?" }]);
  });

  it("reports a declined request instead of returning an empty answer", async () => {
    const client = { beta: { messages: { create: async () => ({ stop_reason: "refusal", content: [] }) } } } as never;
    await expect(askBusiness("S", [{ role: "user", content: "?" }], client)).rejects.toThrow("could not be answered");
  });
});
