-- AlterTable
ALTER TABLE "resources" ADD COLUMN     "removal_reason" TEXT,
ADD COLUMN     "removed_at" TIMESTAMPTZ(3),
ADD COLUMN     "removed_by_id" UUID;

-- CreateIndex
CREATE INDEX "resources_removed_by_id_idx" ON "resources"("removed_by_id");

-- AddForeignKey
ALTER TABLE "resources" ADD CONSTRAINT "resources_removed_by_id_fkey" FOREIGN KEY ("removed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Removal details are set together (DATABASE.md section 6)
ALTER TABLE "resources" ADD CONSTRAINT "resources_removal_check" CHECK ((removal_reason IS NULL) = (removed_at IS NULL));
