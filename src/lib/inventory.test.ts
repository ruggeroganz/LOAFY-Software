import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import { inbound } from "@/db/schema";
import { importStartingData } from "./import";
import {
  addMovement,
  buildResolver,
  cancelOrder,
  getOverview,
  getUnmappedTitles,
  mapTitle,
  receiveInbound,
  recordOrder,
  seedCatalog,
  stockByProduct,
} from "./inventory";
import { applyStocktake, compareCounts, parseCountReport } from "./reconcile";
import { ingestShopifyOrders, type ShopifyOrder } from "./shopify";
import { productId, testDb } from "./testing";

let db: Db;
const stock = async (sku: string) => (await stockByProduct(db)).get(await productId(db, sku)) ?? 0;

beforeEach(async () => {
  db = await testDb();
  await importStartingData(db, {
    asOf: "2026-11-30",
    opening: [
      { sku: "LF-L-Q-A", qty: 8 },
      { sku: "LF-E-Q", qty: 24 },
      { sku: "LF-P-S", qty: 952 },
    ],
    history: [{ channel: "retail", ref: "Square 1", date: "2026-10-01", lines: [{ sku: "LF-L-Q-A", qty: 5 }] }],
  });
});

describe("catalogue", () => {
  it("can be seeded twice without duplicating anything", async () => {
    await seedCatalog(db);
    expect(await stock("LF-L-Q-A")).toBe(8);
  });

  it("reads warehouse codes, old codes and Shopify titles as the same product", async () => {
    const resolve = await buildResolver(db);
    const elementQueen = await productId(db, "LF-E-Q");
    expect(resolve("LOAFY ORIGIANL Q").productId).toBe(elementQueen);
    expect(resolve("lf-e-q").productId).toBe(elementQueen);
    expect(resolve("LOAFY Element™ - Original Hybrid | Queen").productId).toBe(elementQueen);
    expect(resolve("LF-P-4S")).toMatchObject({ productId: await productId(db, "LF-P-S"), multiplier: 1 });
    expect(resolve("LF-P-S-X2")).toMatchObject({ productId: await productId(db, "LF-P-S"), multiplier: 2 });
    expect(resolve("LF-P-K").productId).toBe(await productId(db, "LF-P-K"));
    expect(resolve("LOAFY Hat")).toMatchObject({ known: true, productId: null });
    expect(resolve("Mystery item").known).toBe(false);
  });
});

describe("starting data", () => {
  it("sets opening stock without letting past sales reduce it", async () => {
    expect(await stock("LF-L-Q-A")).toBe(8);
    const { rows } = await getOverview(db, "2026-12-01");
    expect(rows.find((r) => r.product.sku === "LF-L-Q-A")!.forecast.units365).toBe(5);
  });

  it("does not double stock or history when loaded again", async () => {
    const again = await importStartingData(db, {
      asOf: "2026-11-30",
      opening: [{ sku: "LF-L-Q-A", qty: 8 }],
      history: [{ channel: "retail", ref: "Square 1", date: "2026-10-01", lines: [{ sku: "LF-L-Q-A", qty: 5 }] }],
    });
    expect(again).toMatchObject({ opening: 0, orders: 0, skippedOrders: 1 });
    expect(await stock("LF-L-Q-A")).toBe(8);
  });

  it("rejects a file that names a SKU the catalogue does not have", async () => {
    await expect(importStartingData(db, { asOf: "2026-11-30", opening: [{ sku: "NOPE", qty: 1 }] })).rejects.toThrow("NOPE");
  });
});

describe("orders", () => {
  const order = (ref: string) => ({
    channel: "retail" as const,
    ref,
    orderedOn: "2026-12-02",
    lines: [{ title: "LF-L-Q-A", qty: 2 }],
    deductStock: true,
  });

  it("reduces stock once, even if the same order is recorded twice", async () => {
    const resolve = await buildResolver(db);
    expect(await recordOrder(db, order("PO 1"), resolve)).toEqual(expect.any(Number));
    expect(await recordOrder(db, order("PO 1"), resolve)).toBeNull();
    expect(await stock("LF-L-Q-A")).toBe(6);
  });

  it("returns stock when an order is cancelled, and only once", async () => {
    const resolve = await buildResolver(db);
    await recordOrder(db, order("PO 2"), resolve);
    const { rows } = await getOverview(db, "2026-12-03");
    expect(rows.find((r) => r.product.sku === "LF-L-Q-A")!.forecast.units90).toBe(7);
    const [{ id }] = await db.query.orders.findMany({ where: (o, { eq }) => eq(o.ref, "PO 2") });
    await cancelOrder(db, id, "2026-12-03");
    await cancelOrder(db, id, "2026-12-03");
    expect(await stock("LF-L-Q-A")).toBe(8);
    const after = await getOverview(db, "2026-12-03");
    expect(after.rows.find((r) => r.product.sku === "LF-L-Q-A")!.forecast.units90).toBe(5);
  });
});

describe("Shopify sync", () => {
  const shopifyOrder = (name: string, createdAt: string, items: [string, string | null, number, string?][], cancelledAt: string | null = null): ShopifyOrder => ({
    name,
    createdAt,
    cancelledAt,
    test: false,
    lineItems: { nodes: items.map(([title, variantTitle, currentQuantity, sku]) => ({ title, variantTitle, currentQuantity, sku: sku ?? null })) },
  });

  it("deducts new orders, keeps older ones as history, and is safe to repeat", async () => {
    const batch = [
      shopifyOrder("#1", "2026-11-11T19:46:20Z", [["LOAFY LUXE™ - Premium Hybrid", "Queen / Medium-Plush", 1]]),
      shopifyOrder("#2", "2026-12-02T19:00:00Z", [
        ["LOAFY LUXE™ - Premium Hybrid", "Queen / Medium-Plush", 1],
        ["The LOAFY Pillow™ Pair (Mattress Perk)", "Standard", 1, "LF-P-S-X2"],
        ["LOAFY Hat", null, 1],
      ]),
    ];
    expect(await ingestShopifyOrders(db, batch, "2026-12-02")).toMatchObject({ added: 2 });
    expect(await ingestShopifyOrders(db, batch, "2026-12-02")).toMatchObject({ added: 0 });
    expect(await stock("LF-L-Q-A")).toBe(7);
    expect(await stock("LF-P-S")).toBe(950);
    expect(await getUnmappedTitles(db)).toEqual([]);
  });

  it("trusts the variant SKU over the title", async () => {
    await ingestShopifyOrders(db, [shopifyOrder("#9", "2026-12-02T19:00:00Z", [["Renamed product", "Whatever", 1, "LF-E-Q"]])], "2026-12-02");
    expect(await stock("LF-E-Q")).toBe(23);
    expect(await getUnmappedTitles(db)).toEqual([]);
  });

  it("dates an evening order by Vancouver time, not UTC", async () => {
    // 05:30 UTC on 1 Dec is still 30 Nov in Vancouver: before tracking starts.
    await ingestShopifyOrders(db, [shopifyOrder("#3", "2026-12-01T05:30:00Z", [["LOAFY Element™ - Original Hybrid", "Queen", 1]])], "2026-12-01");
    expect(await stock("LF-E-Q")).toBe(24);
  });

  it("puts stock back when Shopify later reports the order cancelled", async () => {
    const items: [string, string, number][] = [["LOAFY Element™ - Original Hybrid", "Queen", 2]];
    await ingestShopifyOrders(db, [shopifyOrder("#4", "2026-12-02T19:00:00Z", items)], "2026-12-02");
    expect(await stock("LF-E-Q")).toBe(22);
    const result = await ingestShopifyOrders(db, [shopifyOrder("#4", "2026-12-02T19:00:00Z", items, "2026-12-03T10:00:00Z")], "2026-12-03");
    expect(result.cancelled).toBe(1);
    expect(await stock("LF-E-Q")).toBe(24);
  });

  it("holds an unrecognised title for mapping, then deducts once mapped", async () => {
    await ingestShopifyOrders(db, [shopifyOrder("#5", "2026-12-02T19:00:00Z", [["LOAFY Element 2.0", "Queen", 3]])], "2026-12-02");
    const [unmapped] = await getUnmappedTitles(db);
    expect(unmapped).toMatchObject({ title: "LOAFY Element 2.0 | Queen", units: 3 });
    expect(await stock("LF-E-Q")).toBe(24);

    await mapTitle(db, unmapped.aliasKey, { productId: await productId(db, "LF-E-Q"), multiplier: 1 });
    expect(await stock("LF-E-Q")).toBe(21);
    expect(await getUnmappedTitles(db)).toEqual([]);

    // The next order under that title needs no help.
    await ingestShopifyOrders(db, [shopifyOrder("#6", "2026-12-03T19:00:00Z", [["LOAFY Element 2.0", "Queen", 1]])], "2026-12-03");
    expect(await stock("LF-E-Q")).toBe(20);
  });
});

describe("incoming stock", () => {
  it("counts toward cover while on order and becomes stock when received", async () => {
    const id = await productId(db, "LF-L-Q-A");
    const [row] = await db.insert(inbound).values({ productId: id, qty: 40, eta: "2027-02-01" }).returning();
    const before = await getOverview(db, "2026-12-01");
    expect(before.rows.find((r) => r.product.sku === "LF-L-Q-A")!.forecast).toMatchObject({ onHand: 8, incoming: 40 });

    await receiveInbound(db, row.id, "2027-02-03");
    await receiveInbound(db, row.id, "2027-02-03");
    expect(await stock("LF-L-Q-A")).toBe(48);
    const after = await getOverview(db, "2027-02-03");
    expect(after.rows.find((r) => r.product.sku === "LF-L-Q-A")!.forecast.incoming).toBe(0);
  });
});

describe("warehouse reconcile", () => {
  it("parses a pasted report and skips headers and blanks", () => {
    expect(parseCountReport("SKU\tQty\nLOAFY ORIGIANL Q\t14\n\nLF-L-Q-A, 7\nLOAFY ELEMENT TM (Q) 10.\nTotal: 31")).toEqual([
      { label: "LOAFY ORIGIANL Q", qty: 14 },
      { label: "LF-L-Q-A", qty: 7 },
      { label: "LOAFY ELEMENT TM (Q)", qty: 10 },
      { label: "Total", qty: 31 },
    ]);
  });

  it("adds up codes for the same product and lists only real differences", async () => {
    const report = parseCountReport("LOAFY ORIGIANL Q 14\nLOAFY ELEMENT TM (Q) 10\nLF-L-Q-A 7\nLF-P-4S 952\nWIDGET 3");
    const result = await compareCounts(db, report);
    expect(result.matched).toBe(2);
    expect(result.differences).toEqual([
      expect.objectContaining({ sku: "LF-L-Q-A", system: 8, counted: 7, difference: -1 }),
    ]);
    expect(result.unknown).toEqual([{ label: "WIDGET", qty: 3 }]);
    expect(result.missing).toEqual([]);

    const applied = await applyStocktake(db, result.differences, "2026-12-05", "Acumen report 5 Dec");
    expect(applied).toBe(1);
    expect(await stock("LF-L-Q-A")).toBe(7);
  });

  it("reports stocked products the warehouse left off its report", async () => {
    const result = await compareCounts(db, parseCountReport("LF-L-Q-A 8"));
    expect(result.missing.map((m) => m.sku)).toEqual(["LF-E-Q", "LF-P-S"]);
  });
});

describe("manual movements", () => {
  it("rejects a zero or fractional quantity", async () => {
    const id = await productId(db, "LF-E-Q");
    await expect(addMovement(db, { productId: id, qty: 0, type: "adjustment", occurredOn: "2026-12-01" })).rejects.toThrow();
    await expect(addMovement(db, { productId: id, qty: 1.5, type: "adjustment", occurredOn: "2026-12-01" })).rejects.toThrow();
  });
});
