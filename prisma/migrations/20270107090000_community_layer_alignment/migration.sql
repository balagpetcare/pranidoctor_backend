-- Community layer alignment: brings the tables in line with the Prisma models.
-- Adds the missing progress table and the columns, indexes and foreign keys the services need. Community tables only.

ALTER TABLE "community_posts" ADD COLUMN "tags" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "community_posts" ADD COLUMN "published_at" TIMESTAMP(3);
ALTER TABLE "community_posts" ADD COLUMN "client_post_id" TEXT;
ALTER TABLE "community_posts" ADD COLUMN "removed_reason" TEXT;
ALTER TABLE "community_comments" ADD COLUMN "client_comment_id" TEXT;
ALTER TABLE "community_media_assets" ADD COLUMN "processed_at" TIMESTAMP(3);
ALTER TABLE "community_media_assets" ADD COLUMN "source_deleted_at" TIMESTAMP(3);
ALTER TABLE "community_courses" ADD COLUMN "cover_asset_id" TEXT;
ALTER TABLE "community_courses" ADD COLUMN "review_note" TEXT;
ALTER TABLE "community_courses" ADD COLUMN "reviewed_by" TEXT;
ALTER TABLE "community_courses" ADD COLUMN "reviewed_at" TIMESTAMP(3);
ALTER TABLE "community_courses" ADD COLUMN "archived_at" TIMESTAMP(3);
ALTER TABLE "community_courses" ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "community_course_lessons" ADD COLUMN "review_status" TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE "community_course_lessons" ADD COLUMN "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "community_course_orders" ADD COLUMN "refund_ref" TEXT;
ALTER TABLE "community_course_orders" ADD COLUMN "refund_reason" TEXT;
ALTER TABLE "community_course_orders" ADD COLUMN "refunded_at" TIMESTAMP(3);
ALTER TABLE "community_conversation_members" ADD COLUMN "last_read_at" TIMESTAMP(3);
ALTER TABLE "community_conversation_members" ADD COLUMN "hidden_before_at" TIMESTAMP(3);
ALTER TABLE "community_conversations" ADD COLUMN "created_by_id" TEXT;
ALTER TABLE "community_reports" ADD COLUMN "note" TEXT;
ALTER TABLE "community_reports" ADD COLUMN "resolved_by" TEXT;
ALTER TABLE "community_reports" ADD COLUMN "resolved_at" TIMESTAMP(3);
ALTER TABLE "community_purge_batches" ADD COLUMN "message_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "community_purge_batches" ADD COLUMN "reason" TEXT;
ALTER TABLE "community_notifications" ADD COLUMN "group_key" TEXT;
ALTER TABLE "community_notifications" ADD COLUMN "count" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "community_notifications" ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "community_notifications" ADD COLUMN "last_pushed_at" TIMESTAMP(3);
ALTER TABLE "community_home_sections" ADD COLUMN "title_en" TEXT;

CREATE TABLE "community_course_progress" ("id" TEXT NOT NULL, "user_id" TEXT NOT NULL, "course_id" TEXT NOT NULL, "lesson_id" TEXT NOT NULL, "seconds" INTEGER NOT NULL DEFAULT 0, "completed" BOOLEAN NOT NULL DEFAULT false, "updated_at" TIMESTAMP(3) NOT NULL, CONSTRAINT "community_course_progress_pkey" PRIMARY KEY ("id"));
CREATE TABLE "community_media_views" ("media_asset_id" TEXT NOT NULL, "day" DATE NOT NULL, "views" INTEGER NOT NULL DEFAULT 0, CONSTRAINT "community_media_views_pkey" PRIMARY KEY ("media_asset_id", "day"));
CREATE TABLE "community_course_reviews" ("id" TEXT NOT NULL, "course_id" TEXT NOT NULL, "reviewer_id" TEXT NOT NULL, "decision" TEXT NOT NULL, "notes" TEXT, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "community_course_reviews_pkey" PRIMARY KEY ("id"));

-- Prisma DateTime is TIMESTAMP(3); the first migrations used plain TIMESTAMP.
ALTER TABLE "community_posts" ALTER COLUMN "scheduled_at" TYPE TIMESTAMP(3), ALTER COLUMN "created_at" TYPE TIMESTAMP(3), ALTER COLUMN "updated_at" TYPE TIMESTAMP(3);
ALTER TABLE "community_reactions" ALTER COLUMN "created_at" TYPE TIMESTAMP(3);
ALTER TABLE "community_media_assets" ALTER COLUMN "original_expires_at" TYPE TIMESTAMP(3), ALTER COLUMN "created_at" TYPE TIMESTAMP(3), ALTER COLUMN "updated_at" TYPE TIMESTAMP(3);
ALTER TABLE "community_comments" ALTER COLUMN "created_at" TYPE TIMESTAMP(3);
ALTER TABLE "community_shares" ALTER COLUMN "created_at" TYPE TIMESTAMP(3);
ALTER TABLE "community_follows" ALTER COLUMN "created_at" TYPE TIMESTAMP(3);
ALTER TABLE "community_blocks" ALTER COLUMN "created_at" TYPE TIMESTAMP(3);
ALTER TABLE "community_reports" ALTER COLUMN "created_at" TYPE TIMESTAMP(3);
ALTER TABLE "community_courses" ALTER COLUMN "published_at" TYPE TIMESTAMP(3), ALTER COLUMN "created_at" TYPE TIMESTAMP(3);
ALTER TABLE "community_course_entitlements" ALTER COLUMN "granted_at" TYPE TIMESTAMP(3), ALTER COLUMN "revoked_at" TYPE TIMESTAMP(3);
ALTER TABLE "community_course_orders" ALTER COLUMN "created_at" TYPE TIMESTAMP(3), ALTER COLUMN "paid_at" TYPE TIMESTAMP(3);
ALTER TABLE "community_revenue_settings" ALTER COLUMN "effective_from" TYPE TIMESTAMP(3);
ALTER TABLE "community_conversations" ALTER COLUMN "created_at" TYPE TIMESTAMP(3), ALTER COLUMN "last_message_at" TYPE TIMESTAMP(3);
ALTER TABLE "community_messages" ALTER COLUMN "created_at" TYPE TIMESTAMP(3), ALTER COLUMN "purge_eligible_at" TYPE TIMESTAMP(3);
ALTER TABLE "community_purge_batches" ALTER COLUMN "created_at" TYPE TIMESTAMP(3), ALTER COLUMN "executed_at" TYPE TIMESTAMP(3);
ALTER TABLE "community_notifications" ALTER COLUMN "created_at" TYPE TIMESTAMP(3), ALTER COLUMN "read_at" TYPE TIMESTAMP(3);
ALTER TABLE "community_doctor_settings" ALTER COLUMN "updated_at" TYPE TIMESTAMP(3);
ALTER TABLE "community_platform_settings" ALTER COLUMN "changed_at" TYPE TIMESTAMP(3);

-- Indexes, named and ordered the way the schema declares them.
DROP INDEX "community_posts_feed_idx";
DROP INDEX "community_media_owner_idx";
DROP INDEX "community_post_author_idx";
DROP INDEX "community_comments_post_idx";
DROP INDEX "community_messages_conversation_idx";
DROP INDEX "community_notifications_scope_idx";
CREATE UNIQUE INDEX "community_posts_author_id_client_post_id_key" ON "community_posts"("author_id", "client_post_id");
CREATE INDEX "community_posts_status_published_at_id_idx" ON "community_posts"("status", "published_at", "id");
CREATE INDEX "community_posts_author_id_created_at_id_idx" ON "community_posts"("author_id", "created_at", "id");
CREATE INDEX "community_media_assets_owner_id_created_at_idx" ON "community_media_assets"("owner_id", "created_at");
CREATE UNIQUE INDEX "community_comments_author_id_client_comment_id_key" ON "community_comments"("author_id", "client_comment_id");
CREATE INDEX "community_comments_post_id_created_at_id_idx" ON "community_comments"("post_id", "created_at", "id");
CREATE INDEX "community_shares_post_id_created_at_idx" ON "community_shares"("post_id", "created_at");
CREATE INDEX "community_follows_following_id_idx" ON "community_follows"("following_id");
CREATE INDEX "community_blocks_blocked_id_idx" ON "community_blocks"("blocked_id");
CREATE INDEX "community_reports_target_type_target_id_idx" ON "community_reports"("target_type", "target_id");
CREATE INDEX "community_reports_status_created_at_idx" ON "community_reports"("status", "created_at");
CREATE INDEX "community_courses_doctor_id_created_at_idx" ON "community_courses"("doctor_id", "created_at");
CREATE INDEX "community_courses_status_published_at_idx" ON "community_courses"("status", "published_at");
CREATE INDEX "community_course_orders_status_created_at_idx" ON "community_course_orders"("status", "created_at");
CREATE INDEX "community_course_orders_course_id_status_idx" ON "community_course_orders"("course_id", "status");
CREATE INDEX "community_course_orders_user_id_created_at_idx" ON "community_course_orders"("user_id", "created_at");
CREATE INDEX "community_conversations_user_b_id_idx" ON "community_conversations"("user_b_id");
CREATE INDEX "community_conversation_members_user_id_idx" ON "community_conversation_members"("user_id");
CREATE INDEX "community_messages_purge_eligible_at_idx" ON "community_messages"("purge_eligible_at");
CREATE INDEX "community_messages_conversation_id_created_at_id_idx" ON "community_messages"("conversation_id", "created_at", "id");
CREATE INDEX "community_notifications_recipient_id_group_key_idx" ON "community_notifications"("recipient_id", "group_key");
CREATE INDEX "community_notifications_created_at_idx" ON "community_notifications"("created_at");
CREATE INDEX "community_notifications_recipient_id_scope_created_at_idx" ON "community_notifications"("recipient_id", "scope", "created_at");
CREATE INDEX "community_home_sections_enabled_sort_order_idx" ON "community_home_sections"("enabled", "sort_order");
CREATE UNIQUE INDEX "community_course_progress_user_id_lesson_id_key" ON "community_course_progress"("user_id", "lesson_id");
CREATE INDEX "community_course_progress_user_id_course_id_idx" ON "community_course_progress"("user_id", "course_id");
CREATE INDEX "community_course_reviews_course_id_created_at_idx" ON "community_course_reviews"("course_id", "created_at");

-- Foreign keys: the ones that were missing, and the update rule Prisma expects.
ALTER TABLE "community_reactions" ADD CONSTRAINT "community_reactions_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "community_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "community_post_media" DROP CONSTRAINT "community_post_media_post_id_fkey";
ALTER TABLE "community_post_media" ADD CONSTRAINT "community_post_media_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "community_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "community_post_media" DROP CONSTRAINT "community_post_media_media_asset_id_fkey";
ALTER TABLE "community_post_media" ADD CONSTRAINT "community_post_media_media_asset_id_fkey" FOREIGN KEY ("media_asset_id") REFERENCES "community_media_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "community_comments" DROP CONSTRAINT "community_comments_post_id_fkey";
ALTER TABLE "community_comments" ADD CONSTRAINT "community_comments_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "community_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "community_comments" ADD CONSTRAINT "community_comments_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "community_comments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "community_course_lessons" DROP CONSTRAINT "community_course_lessons_course_id_fkey";
ALTER TABLE "community_course_lessons" ADD CONSTRAINT "community_course_lessons_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "community_courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "community_messages" DROP CONSTRAINT "community_messages_conversation_fk";
ALTER TABLE "community_messages" ADD CONSTRAINT "community_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "community_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "community_conversations_created_by_id_created_at_idx" ON "community_conversations"("created_by_id", "created_at");
