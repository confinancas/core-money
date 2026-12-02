CREATE TABLE `alerts` (
	`id` text PRIMARY KEY NOT NULL,
	`household_id` text NOT NULL,
	`kind` text NOT NULL,
	`threshold` integer NOT NULL,
	`enabled` integer DEFAULT 0 NOT NULL,
	`created_by` text NOT NULL,
	`status` text DEFAULT 'proposto' NOT NULL,
	`created_at` text NOT NULL,
	`answered_at` text,
	`answered_by` text,
	FOREIGN KEY (`household_id`) REFERENCES `households`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "alerts_kind_ck" CHECK("alerts"."kind" IN ('limite_pct')),
	CONSTRAINT "alerts_enabled_ck" CHECK("alerts"."enabled" IN (0, 1)),
	CONSTRAINT "alerts_created_by_ck" CHECK("alerts"."created_by" IN ('ia', 'member')),
	CONSTRAINT "alerts_status_ck" CHECK("alerts"."status" IN ('proposto', 'ativo', 'recusado', 'desligado'))
);
--> statement-breakpoint
CREATE INDEX `alerts_household_status_idx` ON `alerts` (`household_id`,`status`);--> statement-breakpoint
ALTER TABLE `households` ADD `notifications_slot` text;