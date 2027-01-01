ALTER TABLE "products" ADD COLUMN "itemType" TEXT NOT NULL DEFAULT 'PRODUCT';
ALTER TABLE "products" ADD COLUMN "lensType" TEXT;
ALTER TABLE "products" ADD COLUMN "lensIndex" TEXT;
ALTER TABLE "products" ADD COLUMN "lensCoating" TEXT;
CREATE UNIQUE INDEX "products_lensType_lensIndex_lensCoating_key" ON "products"("lensType", "lensIndex", "lensCoating");
