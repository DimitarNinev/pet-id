-- CreateEnum
CREATE TYPE "DocumentCategory" AS ENUM ('PASSPORT', 'LAB_RESULTS', 'PRESCRIPTION', 'INSURANCE', 'CERTIFICATE', 'OTHER');

-- CreateTable
CREATE TABLE "AnimalDocument" (
    "id" TEXT NOT NULL,
    "animalId" TEXT NOT NULL,
    "uploadedById" TEXT,
    "category" "DocumentCategory" NOT NULL,
    "title" TEXT NOT NULL,
    "originalFileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storagePath" TEXT NOT NULL,
    "documentDate" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AnimalDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AnimalDocument_storagePath_key" ON "AnimalDocument"("storagePath");

-- CreateIndex
CREATE INDEX "AnimalDocument_animalId_idx" ON "AnimalDocument"("animalId");

-- AddForeignKey
ALTER TABLE "AnimalDocument" ADD CONSTRAINT "AnimalDocument_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnimalDocument" ADD CONSTRAINT "AnimalDocument_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
