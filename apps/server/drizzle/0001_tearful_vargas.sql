CREATE TABLE `tool_calls` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text NOT NULL,
	`connector_id` text NOT NULL,
	`tool` text NOT NULL,
	`name` text NOT NULL,
	`outcome` text NOT NULL,
	`error` text,
	`duration_ms` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `tool_calls_user` ON `tool_calls` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `tool_calls_created` ON `tool_calls` (`created_at`);