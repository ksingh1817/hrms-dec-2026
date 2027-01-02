-- AlterTable
ALTER TABLE "candidates" ADD COLUMN "trackingToken" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "candidates_trackingToken_key" ON "candidates"("trackingToken");
