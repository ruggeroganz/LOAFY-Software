CREATE TABLE `inbox_seen` (
	`message_id` text PRIMARY KEY NOT NULL,
	`outcome` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `notices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`order_id` integer,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `purchase_orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`supplier_group` text NOT NULL,
	`title` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`anchor_customer` text,
	`anchor_units` integer DEFAULT 0 NOT NULL,
	`container_units` integer,
	`eta` text,
	`note` text,
	`lines` text DEFAULT '[]' NOT NULL,
	`created_on` text NOT NULL,
	`ordered_on` text
);
--> statement-breakpoint
CREATE TABLE `push_subscriptions` (
	`endpoint` text PRIMARY KEY NOT NULL,
	`subscription` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `retailers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`emails` text DEFAULT '' NOT NULL,
	`billing_email` text,
	`terms_days` integer DEFAULT 14 NOT NULL,
	`square_customer_id` text,
	`address` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `retailers_name_unique` ON `retailers` (`name`);--> statement-breakpoint
ALTER TABLE `inbound` ADD `po_id` integer REFERENCES purchase_orders(id);--> statement-breakpoint
ALTER TABLE `orders` ADD `status` text DEFAULT 'fulfilled' NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `attention` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `retailer_id` integer REFERENCES retailers(id);--> statement-breakpoint
ALTER TABLE `orders` ADD `ship_to` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `source` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `label_step` text DEFAULT 'todo' NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `warehouse_step` text DEFAULT 'todo' NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `billing_step` text DEFAULT 'todo' NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `carrier` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `tracking` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `tracking_url` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `label_url` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `shipment_id` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `label_cost_cents` integer;--> statement-breakpoint
ALTER TABLE `orders` ADD `shipping_charge_cents` integer;--> statement-breakpoint
ALTER TABLE `orders` ADD `invoice_id` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `invoice_number` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `invoice_url` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `paid_on` text;--> statement-breakpoint
CREATE INDEX `orders_status` ON `orders` (`status`);--> statement-breakpoint
ALTER TABLE `products` ADD `wholesale_cents` integer;--> statement-breakpoint
ALTER TABLE `products` ADD `weight_lb` integer;--> statement-breakpoint
ALTER TABLE `products` ADD `length_in` integer;--> statement-breakpoint
ALTER TABLE `products` ADD `width_in` integer;--> statement-breakpoint
ALTER TABLE `products` ADD `height_in` integer;--> statement-breakpoint
ALTER TABLE `products` ADD `max_label_cents` integer;