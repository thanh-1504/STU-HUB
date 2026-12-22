-- AlterTable
ALTER TABLE "solutions" ADD COLUMN     "removal_reason" TEXT,
ADD COLUMN     "removed_at" TIMESTAMPTZ(3),
ADD COLUMN     "removed_by_id" UUID;

-- CreateIndex
CREATE INDEX "solutions_removed_by_id_idx" ON "solutions"("removed_by_id");

-- AddForeignKey
ALTER TABLE "solutions" ADD CONSTRAINT "solutions_removed_by_id_fkey" FOREIGN KEY ("removed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A reason needs a removal; a removal by the author has no reason (DATABASE.md section 6)
ALTER TABLE "solutions" ADD CONSTRAINT "solutions_removal_check" CHECK (removal_reason IS NULL OR removed_at IS NOT NULL);
