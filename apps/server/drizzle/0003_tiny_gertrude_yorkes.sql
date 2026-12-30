CREATE TABLE `audit_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` text,
	`type` text NOT NULL,
	`detail` text,
	`token_name` text,
	`client_name` text,
	`client_version` text,
	`user_agent` text,
	`ip` text,
	`country` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `audit_events_user` ON `audit_events` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `audit_events_created` ON `audit_events` (`created_at`);--> statement-breakpoint
CREATE TABLE `skills` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`instructions` text NOT NULL,
	`shared` integer DEFAULT false NOT NULL,
	`source_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `skills_user_name` ON `skills` (`user_id`,`name`);--> statement-breakpoint
ALTER TABLE `installs` ADD `discovered` text;--> statement-breakpoint
ALTER TABLE `tool_calls` ADD `install_id` text;--> statement-breakpoint
ALTER TABLE `tool_calls` ADD `install_name` text;--> statement-breakpoint
ALTER TABLE `tool_calls` ADD `token_id` text;--> statement-breakpoint
ALTER TABLE `tool_calls` ADD `token_name` text;--> statement-breakpoint
ALTER TABLE `tool_calls` ADD `client_name` text;--> statement-breakpoint
ALTER TABLE `tool_calls` ADD `client_version` text;--> statement-breakpoint
ALTER TABLE `tool_calls` ADD `user_agent` text;--> statement-breakpoint
ALTER TABLE `tool_calls` ADD `ip` text;--> statement-breakpoint
ALTER TABLE `tool_calls` ADD `country` text;--> statement-breakpoint
ALTER TABLE `tool_calls` ADD `session_id` text;