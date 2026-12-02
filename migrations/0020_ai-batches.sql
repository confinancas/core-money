CREATE TABLE `ai_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`purpose` text NOT NULL,
	`cycle_key` text NOT NULL,
	`batch_id` text,
	`status` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`error` text,
	`numbers_json` text,
	`submitted_at` text,
	`ended_at` text,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ai_batches_purpose_ck" CHECK("ai_batches"."purpose" IN ('resumo_mes')),
	CONSTRAINT "ai_batches_status_ck" CHECK("ai_batches"."status" IN ('enviado', 'ok', 'erro', 'vazio'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_batches_household_purpose_cycle_idx` ON `ai_batches` (`household_id`,`purpose`,`cycle_key`);