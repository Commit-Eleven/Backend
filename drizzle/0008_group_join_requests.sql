CREATE TABLE `group_join_request` (
	`group_id` bigint NOT NULL,
	`user_id` bigint NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `pk_group_join_request` PRIMARY KEY(`group_id`,`user_id`)
);
--> statement-breakpoint
ALTER TABLE `notification` MODIFY COLUMN `type` enum('friend_request','friend_accepted','group_invite','group_joined','document_submitted','document_reviewed','document_comment','system','group_join_request','group_join_accepted') NOT NULL;--> statement-breakpoint
ALTER TABLE `notification_setting` MODIFY COLUMN `type` enum('friend_request','friend_accepted','group_invite','group_joined','document_submitted','document_reviewed','document_comment','system','group_join_request','group_join_accepted') NOT NULL;--> statement-breakpoint
ALTER TABLE `study_group` ADD `visibility` enum('public','private') DEFAULT 'public' NOT NULL;--> statement-breakpoint
ALTER TABLE `group_join_request` ADD CONSTRAINT `group_join_request_group_id_study_group_id_fk` FOREIGN KEY (`group_id`) REFERENCES `study_group`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `group_join_request` ADD CONSTRAINT `group_join_request_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_gjr_user` ON `group_join_request` (`user_id`);