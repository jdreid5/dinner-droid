-- CreateTable
CREATE TABLE "PlanExtraItem" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "planId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "qtyText" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlanExtraItem_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "PlanExtraItem_planId_idx" ON "PlanExtraItem"("planId");

-- CreateIndex
CREATE UNIQUE INDEX "PlanExtraItem_planId_nameKey_key" ON "PlanExtraItem"("planId", "nameKey");
