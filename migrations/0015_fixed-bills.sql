CREATE TABLE `fixed_bill_occurrences` (
	`id` text PRIMARY KEY NOT NULL,
	`fixed_bill_id` text NOT NULL,
	`cycle_key` text NOT NULL,
	`due_on` text,
	`expected_cents` integer NOT NULL,
	`paid_transaction_id` text,
	`paid_on` text,
	`status` text NOT NULL,
	FOREIGN KEY (`fixed_bill_id`) REFERENCES `fixed_bills`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "fixed_bill_occurrences_status_ck" CHECK("fixed_bill_occurrences"."status" IN ('pendente', 'paga', 'dispensada'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fixed_bill_occurrences_bill_cycle_uq` ON `fixed_bill_occurrences` (`fixed_bill_id`,`cycle_key`);--> statement-breakpoint
CREATE INDEX `fixed_bill_occurrences_cycle_idx` ON `fixed_bill_occurrences` (`cycle_key`,`status`);--> statement-breakpoint
CREATE TABLE `fixed_bills` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`name` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`due_day` integer,
	`payment_method` text NOT NULL,
	`source` text NOT NULL,
	`match_scope` text,
	`match_value` text,
	`category_id` text,
	`spend_type` text,
	`remind_3_days` integer DEFAULT 0 NOT NULL,
	`archived_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "fixed_bills_payment_method_ck" CHECK("fixed_bills"."payment_method" IN ('boleto', 'pix', 'debito', 'cartao')),
	CONSTRAINT "fixed_bills_source_ck" CHECK("fixed_bills"."source" IN ('marcada', 'manual'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fixed_bills_active_match_uq` ON `fixed_bills` (`household_id`,`match_scope`,`match_value`) WHERE "fixed_bills"."archived_at" IS NULL AND "fixed_bills"."match_value" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `fixed_bills_household_idx` ON `fixed_bills` (`household_id`,`archived_at`);