CREATE TABLE `insights` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`kind` text NOT NULL,
	`cycle_key` text NOT NULL,
	`local_date` text NOT NULL,
	`text` text NOT NULL,
	`data_json` text,
	`status` text DEFAULT 'pronto' NOT NULL,
	`batch_id` text,
	`alert` integer DEFAULT 0 NOT NULL,
	`notified_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "insights_kind_ck" CHECK("insights"."kind" IN ('dia', 'mes')),
	CONSTRAINT "insights_status_ck" CHECK("insights"."status" IN ('pendente', 'pronto', 'modelo'))
);
--> statement-breakpoint
CREATE INDEX `insights_household_kind_date_idx` ON `insights` (`household_id`,`kind`,`local_date`);--> statement-breakpoint
CREATE INDEX `insights_household_kind_cycle_idx` ON `insights` (`household_id`,`kind`,`cycle_key`);