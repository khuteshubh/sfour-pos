-- AlterTable
ALTER TABLE "customers" ADD COLUMN "mobileKey" TEXT;

-- AlterTable
ALTER TABLE "products" ADD COLUMN "bridgeSize" REAL;
ALTER TABLE "products" ADD COLUMN "costPrice" REAL;
ALTER TABLE "products" ADD COLUMN "eyeSize" REAL;
ALTER TABLE "products" ADD COLUMN "material" TEXT;
ALTER TABLE "products" ADD COLUMN "supplierName" TEXT;
ALTER TABLE "products" ADD COLUMN "templeSize" REAL;

-- AlterTable
ALTER TABLE "bill_items" ADD COLUMN "costAtSale" REAL;

-- CreateTable
CREATE TABLE "prescriptions" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "customerId" INTEGER NOT NULL,
    "doctor" TEXT NOT NULL,
    "prescribedAt" DATETIME NOT NULL,
    "rightSph" REAL,
    "rightCyl" REAL,
    "rightAxis" INTEGER,
    "rightAdd" REAL,
    "rightPd" REAL,
    "leftSph" REAL,
    "leftCyl" REAL,
    "leftAxis" INTEGER,
    "leftAdd" REAL,
    "leftPd" REAL,
    "notes" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "prescriptions_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "optical_orders" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "billId" INTEGER NOT NULL,
    "prescriptionId" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Ordered',
    "expectedAt" DATETIME,
    "gstAmount" REAL NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "optical_orders_billId_fkey" FOREIGN KEY ("billId") REFERENCES "bills" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "optical_orders_prescriptionId_fkey" FOREIGN KEY ("prescriptionId") REFERENCES "prescriptions" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "order_status_history" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "orderId" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "order_status_history_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "optical_orders" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "optical_returns" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "orderId" INTEGER NOT NULL,
    "creditAmount" REAL NOT NULL,
    "refundAmount" REAL NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "optical_returns_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "optical_orders" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "optical_return_items" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "returnId" INTEGER NOT NULL,
    "billItemId" INTEGER NOT NULL,
    "qty" REAL NOT NULL,
    CONSTRAINT "optical_return_items_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "optical_returns" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "optical_return_items_billItemId_fkey" FOREIGN KEY ("billItemId") REFERENCES "bill_items" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "prescriptions_customerId_prescribedAt_idx" ON "prescriptions"("customerId", "prescribedAt");

-- CreateIndex
CREATE UNIQUE INDEX "optical_orders_billId_key" ON "optical_orders"("billId");

-- CreateIndex
CREATE INDEX "optical_orders_status_expectedAt_idx" ON "optical_orders"("status", "expectedAt");

-- CreateIndex
CREATE INDEX "order_status_history_orderId_createdAt_idx" ON "order_status_history"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "optical_return_items_billItemId_idx" ON "optical_return_items"("billItemId");

-- CreateIndex
CREATE INDEX "customers_phone_idx" ON "customers"("phone");

-- CreateIndex
CREATE INDEX "customers_mobileKey_idx" ON "customers"("mobileKey");


UPDATE "customers" SET "mobileKey" = replace(replace(replace(replace(replace(replace("phone", ' ', ''), '-', ''), '+', ''), '(', ''), ')', ''), '.', '') WHERE "phone" IS NOT NULL;
UPDATE "customers" SET "mobileKey" = substr("mobileKey", 3) WHERE length("mobileKey") = 12 AND substr("mobileKey", 1, 2) = '91';
