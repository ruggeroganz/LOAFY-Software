import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/** One row per sellable item, identified by its one official SKU. */
export const products = sqliteTable("products", {
  id: integer().primaryKey({ autoIncrement: true }),
  sku: text().notNull().unique(),
  name: text().notNull(),
  family: text().notNull(),
  size: text(),
  firmness: text(),
  /** Which purchase order this item rides on: "mattress", "pillow" or "other". */
  supplierGroup: text("supplier_group").notNull(),
  /** Units per carton as the warehouse counts them (pillows ship 4 to a carton). */
  packSize: integer("pack_size").notNull().default(1),
  unitCostCents: integer("unit_cost_cents"),
  /** False for samples, banners and discontinued items: never suggest a reorder. */
  reorder: integer({ mode: "boolean" }).notNull().default(true),
  sort: integer().notNull().default(0),
});

/**
 * Every other name an item goes by: old warehouse codes, Shopify titles, typos.
 * A null productId means "known, and deliberately ignored" (merchandise, etc.).
 */
export const aliases = sqliteTable("aliases", {
  id: integer().primaryKey({ autoIncrement: true }),
  key: text().notNull().unique(),
  label: text().notNull(),
  productId: integer("product_id").references(() => products.id),
  /** Stock units per one of this alias (a carton alias for pillows is 4). */
  multiplier: integer().notNull().default(1),
  source: text().notNull(),
});

export const orders = sqliteTable(
  "orders",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    channel: text().notNull(),
    ref: text().notNull(),
    customer: text(),
    orderedOn: text("ordered_on").notNull(),
    cancelled: integer({ mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (t) => [uniqueIndex("orders_channel_ref").on(t.channel, t.ref)],
);

export const orderLines = sqliteTable(
  "order_lines",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    orderId: integer("order_id")
      .notNull()
      .references(() => orders.id),
    productId: integer("product_id").references(() => products.id),
    title: text().notNull(),
    aliasKey: text("alias_key"),
    /** Quantity as written on the order, before any alias multiplier. */
    rawQty: integer("raw_qty").notNull(),
    /** Quantity in stock units. */
    qty: integer().notNull(),
  },
  (t) => [index("order_lines_order").on(t.orderId), index("order_lines_product").on(t.productId)],
);

/** The stock ledger. Stock on hand is always the sum of these rows. */
export const movements = sqliteTable(
  "movements",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    qty: integer().notNull(),
    type: text().notNull(),
    occurredOn: text("occurred_on").notNull(),
    note: text(),
    orderId: integer("order_id").references(() => orders.id),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (t) => [index("movements_product").on(t.productId), index("movements_order").on(t.orderId)],
);

/** Stock that has been ordered from a supplier and not yet received. */
export const inbound = sqliteTable("inbound", {
  id: integer().primaryKey({ autoIncrement: true }),
  productId: integer("product_id")
    .notNull()
    .references(() => products.id),
  qty: integer().notNull(),
  eta: text(),
  note: text(),
  receivedOn: text("received_on"),
});

export const settings = sqliteTable("settings", {
  key: text().primaryKey(),
  value: text().notNull(),
});
