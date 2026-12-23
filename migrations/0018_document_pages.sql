CREATE TABLE `document_pages` (
	`id` integer PRIMARY KEY NOT NULL,
	`object_key` text NOT NULL,
	`page` integer NOT NULL,
	`body` text NOT NULL,
	FOREIGN KEY (`object_key`) REFERENCES `objects`(`key`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `document_pages_object` ON `document_pages` (`object_key`,`page`);--> statement-breakpoint
ALTER TABLE `objects` ADD `text_indexed_at` integer;