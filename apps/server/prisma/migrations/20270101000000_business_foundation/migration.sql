CREATE TABLE "business_profiles" (
  "id" INTEGER NOT NULL PRIMARY KEY,
  "business_type" TEXT NOT NULL DEFAULT 'GENERAL',
  "updatedAt" DATETIME NOT NULL
);
INSERT INTO "business_profiles" ("id", "business_type", "updatedAt")
SELECT 1, COALESCE((SELECT "value" FROM "settings" WHERE "key" = 'businessType'
  AND "value" IN ('GENERAL', 'DAIRY', 'SUPERMARKET') LIMIT 1), 'GENERAL'), CURRENT_TIMESTAMP;

CREATE TABLE "feature_flags" (
  "business_type" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY ("business_type", "key")
);
INSERT INTO "feature_flags" ("business_type", "key", "enabled") VALUES
 ('GENERAL','milk_collection',false), ('GENERAL','farmers',false), ('GENERAL','barcode',false),
 ('DAIRY','milk_collection',true), ('DAIRY','farmers',true), ('DAIRY','barcode',false),
 ('SUPERMARKET','milk_collection',false), ('SUPERMARKET','farmers',false), ('SUPERMARKET','barcode',true);

