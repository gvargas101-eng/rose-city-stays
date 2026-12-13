ALTER TABLE `booking_changes` ADD `taxSnapshotBefore` text;--> statement-breakpoint
ALTER TABLE `booking_changes` ADD `taxSnapshotAfter` text;--> statement-breakpoint
ALTER TABLE `booking_extensions` ADD `taxSnapshotBefore` text;--> statement-breakpoint
ALTER TABLE `booking_extensions` ADD `taxSnapshotAfter` text;--> statement-breakpoint
ALTER TABLE `bookings` ADD `taxSnapshot` text;--> statement-breakpoint
ALTER TABLE `manual_booking_links` ADD `taxSnapshot` text;