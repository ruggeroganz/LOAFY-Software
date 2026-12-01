ALTER TABLE `orders` ADD `tax_cents` integer;--> statement-breakpoint
ALTER TABLE `orders` ADD `tax_detail` text;--> statement-breakpoint
ALTER TABLE `products` ADD `max_label_single_cents` integer;--> statement-breakpoint
ALTER TABLE `products` ADD `cbm` real;--> statement-breakpoint
ALTER TABLE `products` ADD `duty_percent` real;--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `deposit_paid_on` text;--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `balance_paid_on` text;--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD `shipped_on` text;