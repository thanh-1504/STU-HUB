-- OTP codes now verify an email or reset a password; LOGIN was never used.
BEGIN;
CREATE TYPE "OtpPurpose_new" AS ENUM ('VERIFY_EMAIL', 'RESET_PASSWORD');
ALTER TABLE "otp_codes" ALTER COLUMN "purpose" DROP DEFAULT;
ALTER TABLE "otp_codes" ALTER COLUMN "purpose" TYPE "OtpPurpose_new" USING ("purpose"::text::"OtpPurpose_new");
ALTER TYPE "OtpPurpose" RENAME TO "OtpPurpose_old";
ALTER TYPE "OtpPurpose_new" RENAME TO "OtpPurpose";
DROP TYPE "OtpPurpose_old";
COMMIT;

-- Rows created before passwords existed (the seeded admin) get a value that no
-- password can match, so they cannot sign in until `prisma db seed` sets a real hash.
ALTER TABLE "users" ADD COLUMN "faculty_id" UUID,
ADD COLUMN "password_hash" TEXT NOT NULL DEFAULT '!no-password';
ALTER TABLE "users" ALTER COLUMN "password_hash" DROP DEFAULT;

CREATE INDEX "users_faculty_id_idx" ON "users"("faculty_id");

ALTER TABLE "users" ADD CONSTRAINT "users_faculty_id_fkey" FOREIGN KEY ("faculty_id") REFERENCES "faculties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
