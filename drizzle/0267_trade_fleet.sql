CREATE TABLE `trade_fleet_shares` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_uid` text NOT NULL,
	`member_id` text NOT NULL,
	`actor_uid` text NOT NULL,
	`vehicle_id` text,
	`started_at` integer NOT NULL,
	`ends_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`lat` real,
	`lng` real,
	`accuracy` real,
	`captured_at` integer,
	FOREIGN KEY (`owner_uid`,`vehicle_id`) REFERENCES `trade_fleet_vehicles`(`owner_uid`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fleet_share_person` ON `trade_fleet_shares` (`owner_uid`,`member_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `fleet_share_vehicle` ON `trade_fleet_shares` (`owner_uid`,`vehicle_id`);--> statement-breakpoint
CREATE INDEX `fleet_share_expiry` ON `trade_fleet_shares` (`expires_at`);--> statement-breakpoint
CREATE TABLE `trade_fleet_vehicles` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_uid` text NOT NULL,
	`name` text NOT NULL,
	`serial` text NOT NULL,
	`token_hash` text NOT NULL,
	`last_contact` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `trade_fleet_vehicles_token_hash_unique` ON `trade_fleet_vehicles` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `fleet_vehicle_owner_id` ON `trade_fleet_vehicles` (`owner_uid`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `fleet_vehicle_serial` ON `trade_fleet_vehicles` (`owner_uid`,`serial`);--> statement-breakpoint
CREATE UNIQUE INDEX `fleet_vehicle_name` ON `trade_fleet_vehicles` (`owner_uid`,`name`);