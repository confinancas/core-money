ALTER TABLE `fixed_income_receipts` ADD `extra_cents` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `fixed_incomes` ADD `limit_basis` text DEFAULT 'media3' NOT NULL;