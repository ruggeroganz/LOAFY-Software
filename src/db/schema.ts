import { sql } from "drizzle-orm";
import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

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
  /** Units per supplier carton; suggested orders round up to whole cartons. */
  packSize: integer("pack_size").notNull().default(1),
  /** Landed cost per unit in CAD: purchase price, duty and freight. Updated when a supplier order is received. */
  unitCostCents: integer("unit_cost_cents"),
  /** What the supplier charges per unit, in US cents. */
  costUsdCents: integer("cost_usd_cents"),
  /** False for samples, banners and discontinued items: never suggest a reorder. */
  reorder: integer({ mode: "boolean" }).notNull().default(true),
  sort: integer().notNull().default(0),
  /** What retailers are invoiced per unit. */
  wholesaleCents: integer("wholesale_cents"),
  /** The shipping box, for label quotes. */
  weightLb: integer("weight_lb"),
  lengthIn: integer("length_in"),
  widthIn: integer("width_in"),
  heightIn: integer("height_in"),
  /** Most a label for one box of this item may cost before a person must decide. Null = the default limit. */
  maxLabelCents: integer("max_label_cents"),
  /** Label limit for a box holding a single unit, for items that ship several to a carton. */
  maxLabelSingleCents: integer("max_label_single_cents"),
  /** Container space one unit takes, in cubic metres. Falls back to the box size when not set. */
  cbm: real(),
  /** Import duty on this item, as a percentage of its purchase price. Null uses the supplier's default. */
  dutyPercent: real("duty_percent"),
});

export const retailers = sqliteTable("retailers", {
  id: integer().primaryKey({ autoIncrement: true }),
  name: text().notNull().unique(),
  /** Addresses this retailer orders from, comma separated. Used to recognise their emails. */
  emails: text().notNull().default(""),
  /** Where invoices are sent. */
  billingEmail: text("billing_email"),
  termsDays: integer("terms_days").notNull().default(14),
  squareCustomerId: text("square_customer_id"),
  /** Default ship-to, as JSON (see Address in lib/orders). */
  address: text(),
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
    /**
     * pending: waiting for approval. standby: parked by the owner.
     * attention: approved, but a step needs a decision. fulfilled: nothing left to do.
     */
    status: text().notNull().default("fulfilled"),
    /** Why the order needs a decision, in plain words. */
    attention: text(),
    retailerId: integer("retailer_id").references(() => retailers.id),
    /** Ship-to as JSON (see Address in lib/orders). */
    shipTo: text("ship_to"),
    /** The email or message the order was read from. */
    source: text(),
    // Each fulfilment step is "todo", "done" or "skipped".
    labelStep: text("label_step").notNull().default("todo"),
    warehouseStep: text("warehouse_step").notNull().default("todo"),
    billingStep: text("billing_step").notNull().default("todo"),
    carrier: text(),
    tracking: text(),
    trackingUrl: text("tracking_url"),
    labelUrl: text("label_url"),
    shipmentId: text("shipment_id"),
    labelCostCents: integer("label_cost_cents"),
    /** Shipping billed to the retailer: label cost plus markup. */
    shippingChargeCents: integer("shipping_charge_cents"),
    invoiceId: text("invoice_id"),
    invoiceNumber: text("invoice_number"),
    invoiceUrl: text("invoice_url"),
    paidOn: text("paid_on"),
    /** Invoice total including tax, for matching incoming payments. */
    invoiceTotalCents: integer("invoice_total_cents"),
    squareOrderId: text("square_order_id"),
    /** Product sales before tax and shipping. */
    revenueCents: integer("revenue_cents"),
    /** Shipping charged to the customer, for orders not fulfilled through the app. */
    shippingRevenueCents: integer("shipping_revenue_cents"),
    /** Landed cost of the goods sold, fixed when the order was recorded. */
    costCents: integer("cost_cents"),
    /** Sales tax collected on this order, and its breakdown as JSON, e.g. {"GST": 4514, "PST": 6320}. */
    taxCents: integer("tax_cents"),
    taxDetail: text("tax_detail"),
  },
  (t) => [uniqueIndex("orders_channel_ref").on(t.channel, t.ref), index("orders_status").on(t.status)],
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
  poId: integer("po_id").references(() => purchaseOrders.id),
});

/** An order placed with a supplier, usually sharing a container with a private-label customer. */
export const purchaseOrders = sqliteTable("purchase_orders", {
  id: integer().primaryKey({ autoIncrement: true }),
  supplierGroup: text("supplier_group").notNull(),
  title: text().notNull(),
  /** draft: being planned. ordered: placed with the supplier. received: in the warehouse. */
  status: text().notNull().default("draft"),
  /** Units the private-label customer is putting in the same container. */
  anchorCustomer: text("anchor_customer"),
  anchorUnits: integer("anchor_units").notNull().default(0),
  containerUnits: integer("container_units"),
  eta: text(),
  note: text(),
  /** Planned lines, as JSON [{productId, qty, costUsd}]. Become inbound rows when ordered. */
  lines: text().notNull().default("[]"),
  /** The private-label customer's items, as JSON (see PrivateLabelLine in lib/container). */
  plLines: text("pl_lines").notNull().default("[]"),
  /** Usable space in the container, in cubic metres. */
  capacityCbm: real("capacity_cbm"),
  /** Canadian dollars per US dollar for this order. */
  fxRate: real("fx_rate"),
  dutyPercent: real("duty_percent"),
  /** Freight and other import costs LOAFY pays on its own goods, in CAD cents. */
  freightCents: integer("freight_cents").notNull().default(0),
  otherCents: integer("other_cents").notNull().default(0),
  depositPaidOn: text("deposit_paid_on"),
  balancePaidOn: text("balance_paid_on"),
  shippedOn: text("shipped_on"),
  createdOn: text("created_on").notNull(),
  orderedOn: text("ordered_on"),
});

/** Things the owner should see: new orders, rates over the limit, failed steps. */
export const notices = sqliteTable("notices", {
  id: integer().primaryKey({ autoIncrement: true }),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  title: text().notNull(),
  body: text().notNull(),
  orderId: integer("order_id").references(() => orders.id),
});

/** Browsers and phones that asked for push notifications. */
export const pushSubscriptions = sqliteTable("push_subscriptions", {
  endpoint: text().primaryKey(),
  subscription: text().notNull(),
});

/** Inbox messages already turned into orders (or judged not to be orders). */
export const inboxSeen = sqliteTable("inbox_seen", {
  messageId: text("message_id").primaryKey(),
  outcome: text().notNull(),
});

export const settings = sqliteTable("settings", {
  key: text().primaryKey(),
  value: text().notNull(),
});
