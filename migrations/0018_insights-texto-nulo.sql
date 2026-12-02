PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_insights` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`kind` text NOT NULL,
	`cycle_key` text NOT NULL,
	`local_date` text NOT NULL,
	`text` text,
	`data_json` text,
	`status` text DEFAULT 'pronto' NOT NULL,
	`batch_id` text,
	`alert` integer DEFAULT 0 NOT NULL,
	`notified_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "insights_kind_ck" CHECK("__new_insights"."kind" IN ('dia', 'mes')),
	CONSTRAINT "insights_status_ck" CHECK("__new_insights"."status" IN ('pendente', 'pronto', 'modelo'))
);
--> statement-breakpoint
INSERT INTO `__new_insights`("id", "household_id", "kind", "cycle_key", "local_date", "text", "data_json", "status", "batch_id", "alert", "notified_at", "created_at", "updated_at") SELECT "id", "household_id", "kind", "cycle_key", "local_date", "text", "data_json", "status", "batch_id", "alert", "notified_at", "created_at", "updated_at" FROM `insights`;--> statement-breakpoint
DROP TABLE `insights`;--> statement-breakpoint
ALTER TABLE `__new_insights` RENAME TO `insights`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `insights_household_kind_date_idx` ON `insights` (`household_id`,`kind`,`local_date`);--> statement-breakpoint
CREATE INDEX `insights_household_kind_cycle_idx` ON `insights` (`household_id`,`kind`,`cycle_key`);