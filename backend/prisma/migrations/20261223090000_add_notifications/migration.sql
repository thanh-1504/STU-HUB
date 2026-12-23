-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('RESOURCE_APPROVED', 'RESOURCE_REJECTED', 'RESOURCE_REMOVED', 'SOLUTION_APPROVED', 'SOLUTION_REJECTED', 'SOLUTION_REMOVED', 'NEW_SOLUTION', 'NEW_COMMENT', 'NEW_REPLY');

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "resource_id" UUID NOT NULL,
    "solution_id" UUID,
    "comment_id" UUID,
    "reason" TEXT,
    "group_key" TEXT,
    "count" INTEGER NOT NULL DEFAULT 1,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notifications_user_id_occurred_at_idx" ON "notifications"("user_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "notifications_resource_id_idx" ON "notifications"("resource_id");

-- CreateIndex
CREATE INDEX "notifications_solution_id_idx" ON "notifications"("solution_id");

-- CreateIndex
CREATE INDEX "notifications_comment_id_idx" ON "notifications"("comment_id");

-- CreateIndex
CREATE INDEX "notifications_occurred_at_idx" ON "notifications"("occurred_at");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_resource_id_fkey" FOREIGN KEY ("resource_id") REFERENCES "resources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_solution_id_fkey" FOREIGN KEY ("solution_id") REFERENCES "solutions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- One unread notification per group: a new comment adds to it. Read ones do not count, so
-- the next comment starts a new one. Prisma cannot express a partial index: see DATABASE.md §8.
CREATE UNIQUE INDEX "notifications_one_unread_per_group" ON "notifications" ("user_id", "group_key") WHERE "read_at" IS NULL;
