-- CreateTable
CREATE TABLE "UserIngredient" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "ownerId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "normalisedName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "UserIngredient_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RecipeUserIngredient" (
    "recipeId" INTEGER NOT NULL,
    "userIngredientId" INTEGER NOT NULL,
    "qty" REAL,
    "unit" TEXT,
    "altText" TEXT,

    PRIMARY KEY ("recipeId", "userIngredientId"),
    CONSTRAINT "RecipeUserIngredient_recipeId_fkey" FOREIGN KEY ("recipeId") REFERENCES "Recipe" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RecipeUserIngredient_userIngredientId_fkey" FOREIGN KEY ("userIngredientId") REFERENCES "UserIngredient" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "UserIngredient_ownerId_idx" ON "UserIngredient"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "UserIngredient_ownerId_normalisedName_key" ON "UserIngredient"("ownerId", "normalisedName");

-- CreateIndex
CREATE INDEX "RecipeUserIngredient_userIngredientId_idx" ON "RecipeUserIngredient"("userIngredientId");
