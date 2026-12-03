-- CreateEnum
CREATE TYPE "ReminderCloseReason" AS ENUM ('DONE_ELSEWHERE', 'POSTPONED_OR_CANCELLED', 'OTHER');

-- AlterTable
ALTER TABLE "Deworming" ADD COLUMN     "reminderCloseNote" TEXT,
ADD COLUMN     "reminderCloseReason" "ReminderCloseReason",
ADD COLUMN     "reminderClosedAt" TIMESTAMP(3),
ADD COLUMN     "reminderClosedById" TEXT,
ADD COLUMN     "reminderPerformedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Vaccination" ADD COLUMN     "reminderCloseNote" TEXT,
ADD COLUMN     "reminderCloseReason" "ReminderCloseReason",
ADD COLUMN     "reminderClosedAt" TIMESTAMP(3),
ADD COLUMN     "reminderClosedById" TEXT,
ADD COLUMN     "reminderPerformedAt" TIMESTAMP(3);

-- AddForeignKey
ALTER TABLE "Vaccination" ADD CONSTRAINT "Vaccination_reminderClosedById_fkey" FOREIGN KEY ("reminderClosedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Deworming" ADD CONSTRAINT "Deworming_reminderClosedById_fkey" FOREIGN KEY ("reminderClosedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
