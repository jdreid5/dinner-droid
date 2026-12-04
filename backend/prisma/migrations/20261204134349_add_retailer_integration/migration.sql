-- CreateTable
CREATE TABLE "Retailer" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "searchUrlTemplate" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "RetailerProduct" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "retailerId" INTEGER NOT NULL,
    "productId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "packSize" TEXT,
    "priceInPence" INTEGER,
    "imageUrl" TEXT,
    "productUrl" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "RetailerProduct_retailerId_fkey" FOREIGN KEY ("retailerId") REFERENCES "Retailer" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "UserProductChoice" (
    "userId" INTEGER NOT NULL,
    "ingredientId" INTEGER NOT NULL,
    "retailerId" INTEGER NOT NULL,
    "retailerProductId" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,

    PRIMARY KEY ("userId", "ingredientId", "retailerId"),
    CONSTRAINT "UserProductChoice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "UserProductChoice_ingredientId_fkey" FOREIGN KEY ("ingredientId") REFERENCES "Ingredient" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "UserProductChoice_retailerId_fkey" FOREIGN KEY ("retailerId") REFERENCES "Retailer" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "UserProductChoice_retailerProductId_fkey" FOREIGN KEY ("retailerProductId") REFERENCES "RetailerProduct" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Retailer_slug_key" ON "Retailer"("slug");

-- CreateIndex
CREATE INDEX "Retailer_slug_idx" ON "Retailer"("slug");

-- CreateIndex
CREATE INDEX "RetailerProduct_retailerId_idx" ON "RetailerProduct"("retailerId");

-- CreateIndex
CREATE INDEX "RetailerProduct_name_idx" ON "RetailerProduct"("name");

-- CreateIndex
CREATE UNIQUE INDEX "RetailerProduct_retailerId_productId_key" ON "RetailerProduct"("retailerId", "productId");

-- CreateIndex
CREATE INDEX "UserProductChoice_userId_idx" ON "UserProductChoice"("userId");

-- CreateIndex
CREATE INDEX "UserProductChoice_ingredientId_idx" ON "UserProductChoice"("ingredientId");

-- CreateIndex
CREATE INDEX "UserProductChoice_retailerId_idx" ON "UserProductChoice"("retailerId");
