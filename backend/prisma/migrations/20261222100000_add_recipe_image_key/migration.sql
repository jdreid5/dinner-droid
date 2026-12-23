-- AlterTable
ALTER TABLE "Recipe" ADD COLUMN "imageKey" TEXT;

-- CreateIndex
CREATE INDEX "Recipe_imageKey_idx" ON "Recipe"("imageKey");
