CREATE TABLE `learning_reset` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `learning_reset_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
-- 이 표가 생기기 전에 한 초기화도 브라우저에 반영되게 한 줄 넣어 둔다
INSERT INTO `learning_reset` () VALUES ();
