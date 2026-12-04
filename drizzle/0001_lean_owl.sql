CREATE TABLE `hub_assets` (
	`id` varchar(36) NOT NULL,
	`ownerId` int NOT NULL,
	`workId` varchar(36),
	`storageKey` text NOT NULL,
	`name` varchar(255) NOT NULL,
	`mime` varchar(128) NOT NULL,
	`size` bigint NOT NULL,
	`kind` enum('video','cover') NOT NULL,
	`status` enum('initiated','ready') NOT NULL DEFAULT 'initiated',
	`createdAt` bigint NOT NULL,
	CONSTRAINT `hub_assets_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `hub_invites` (
	`id` varchar(36) NOT NULL,
	`tokenHash` varchar(64) NOT NULL,
	`createdBy` int NOT NULL,
	`expiresAt` bigint NOT NULL,
	`usedBy` int,
	`usedAt` bigint,
	CONSTRAINT `hub_invites_id` PRIMARY KEY(`id`),
	CONSTRAINT `hub_invites_tokenHash_unique` UNIQUE(`tokenHash`)
);
--> statement-breakpoint
CREATE TABLE `hub_members` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`role` enum('admin','creator') NOT NULL DEFAULT 'creator',
	`joinedAt` bigint NOT NULL,
	CONSTRAINT `hub_members_id` PRIMARY KEY(`id`),
	CONSTRAINT `hub_members_userId_unique` UNIQUE(`userId`)
);
--> statement-breakpoint
CREATE TABLE `hub_versions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workId` varchar(36) NOT NULL,
	`revision` int NOT NULL,
	`authorId` int NOT NULL,
	`source` enum('ai','manual') NOT NULL,
	`title` varchar(1000) NOT NULL,
	`body` text NOT NULL,
	`tags` json NOT NULL,
	`createdAt` bigint NOT NULL,
	CONSTRAINT `hub_versions_id` PRIMARY KEY(`id`),
	CONSTRAINT `work_revision` UNIQUE(`workId`,`revision`)
);
--> statement-breakpoint
CREATE TABLE `hub_works` (
	`id` varchar(36) NOT NULL,
	`creatorId` int NOT NULL,
	`ip` varchar(32) NOT NULL,
	`episode` int,
	`topic` varchar(240) NOT NULL,
	`scene` varchar(32) NOT NULL DEFAULT 'life',
	`platform` varchar(32) NOT NULL,
	`notes` text NOT NULL,
	`transcript` text,
	`status` enum('draft','processing','needs_info','ready','approved') NOT NULL DEFAULT 'draft',
	`videoId` varchar(36) NOT NULL,
	`coverId` varchar(36),
	`duration` int,
	`title` varchar(1000) NOT NULL DEFAULT '',
	`body` text NOT NULL,
	`tags` json NOT NULL,
	`summary` text,
	`warnings` json NOT NULL,
	`revision` int NOT NULL DEFAULT 0,
	`skillVersion` varchar(32) NOT NULL DEFAULT '1.0',
	`createdAt` bigint NOT NULL,
	`updatedAt` bigint NOT NULL,
	CONSTRAINT `hub_works_id` PRIMARY KEY(`id`)
);
