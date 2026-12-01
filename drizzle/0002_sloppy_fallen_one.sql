ALTER TABLE `orders` ADD `invoice_total_cents` integer;--> statement-breakpoint
ALTER TABLE `orders` ADD `square_order_id` text;--> statement-breakpoint
ALTER TABLE `orders` ADD `revenue_cents` integer;--> statement-breakpoint
ALTER TABLE `orders` ADD `shipping_revenue_cents` integer;--> statement-breakpoint
ALTER TABLE `orders` ADD `cost_cents` integer;--> statement-breakpoint
ALTER TABLE `products` ADD `cost_usd_cents` integer;--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `pl_lines` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `capacity_cbm` real;--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `fx_rate` real;--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `duty_percent` real;--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `freight_cents` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `other_cents` integer DEFAULT 0 NOT NULL;