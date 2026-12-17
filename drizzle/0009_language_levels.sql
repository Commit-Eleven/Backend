CREATE TABLE `user_language_level` (
	`user_id` bigint NOT NULL,
	`language` varchar(20) NOT NULL,
	`level` enum('beginner','intermediate','advanced') NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `pk_user_language_level` PRIMARY KEY(`user_id`,`language`)
);
--> statement-breakpoint
ALTER TABLE `user_language_level` ADD CONSTRAINT `user_language_level_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
INSERT INTO `user_language_level` (`user_id`, `language`, `level`) SELECT `id`, `study_language`, `study_level` FROM `user` WHERE `study_level` IS NOT NULL;
