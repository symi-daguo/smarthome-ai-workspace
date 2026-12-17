-- 1.3.9：报价单后端化（阶段 1：建表 + 保存 + 按订单/客户查历史 + 导出）
--
-- 背景：/quote 一直是纯前端页面，报价单只活在浏览器内存里，刷新即失，
-- 后端没有模型，Agent 读不到也生成不了 —— 「接单→报价→方案→成交」唯一的断链处。
--
-- 金额一律整数分（前端「改单价」允许两位小数）；
-- 比率一律万分比整数（前端费用允许 3.5%）；
-- 不使用浮点，避免合计出现 0.30000000000000004 这类值。
--
-- status 用 TEXT 不建 enum：与 OrderRequest.status、LightingScene.status 口径一致，
-- 新增状态不必做 enum 迁移。
--
-- 用 IF NOT EXISTS：开发库可能被手工改过，裸 CREATE 遇到已存在会直接失败，
-- 容器启动时 migrate deploy 挂掉、整个 api 起不来。
-- 外键没有 IF NOT EXISTS 语法（PostgreSQL 不支持），改用 DO 块捕获 duplicate_object，
-- 保证重复执行安全。

CREATE TABLE IF NOT EXISTS "Quote" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "quoteNo" TEXT NOT NULL,
    "orderId" TEXT,
    "title" TEXT NOT NULL DEFAULT '',
    "customerName" TEXT NOT NULL DEFAULT '',
    "customerPhone" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "priceMode" TEXT NOT NULL DEFAULT 'retail',
    "currency" TEXT NOT NULL DEFAULT 'CNY',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "deviceSubtotalCents" INTEGER NOT NULL DEFAULT 0,
    "feeTotalCents" INTEGER NOT NULL DEFAULT 0,
    "grandTotalCents" INTEGER NOT NULL DEFAULT 0,
    "costTotalCents" INTEGER NOT NULL DEFAULT 0,
    "profitCents" INTEGER NOT NULL DEFAULT 0,
    "rebateL1Cents" INTEGER NOT NULL DEFAULT 0,
    "rebateL2Cents" INTEGER NOT NULL DEFAULT 0,
    "rebateDesignerCents" INTEGER NOT NULL DEFAULT 0,
    "deviceCount" INTEGER NOT NULL DEFAULT 0,
    "planImageAssetId" TEXT,
    "planLabels" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "roomOrder" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "createdById" TEXT,
    "updatedById" TEXT,
    "issuedAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "rejectedAt" TIMESTAMP(3),
    "voidAt" TIMESTAMP(3),
    "voidReason" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Quote_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "QuoteItem" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "productId" TEXT,
    "name" TEXT NOT NULL DEFAULT '',
    "sku" TEXT NOT NULL DEFAULT '',
    "barcode" TEXT NOT NULL DEFAULT '',
    "snRule" TEXT NOT NULL DEFAULT '',
    "spec" TEXT NOT NULL DEFAULT '',
    "category" TEXT NOT NULL DEFAULT '',
    "unit" TEXT NOT NULL DEFAULT '台',
    "warranty" INTEGER NOT NULL DEFAULT 12,
    "pricingMode" TEXT NOT NULL DEFAULT 'per_unit',
    "qty" INTEGER NOT NULL DEFAULT 1,
    "listUnitPriceCents" INTEGER NOT NULL DEFAULT 0,
    "unitPriceCents" INTEGER NOT NULL DEFAULT 0,
    "priceOverridden" BOOLEAN NOT NULL DEFAULT false,
    "costUnitPriceCents" INTEGER NOT NULL DEFAULT 0,
    "rebateL1Bp" INTEGER NOT NULL DEFAULT 0,
    "rebateL2Bp" INTEGER NOT NULL DEFAULT 0,
    "rebateDesignerBp" INTEGER NOT NULL DEFAULT 0,
    "subtotalCents" INTEGER NOT NULL DEFAULT 0,
    "costSubtotalCents" INTEGER NOT NULL DEFAULT 0,
    "room" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "QuoteItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "QuoteFee" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "mode" TEXT NOT NULL DEFAULT 'fixed',
    "fixedAmountCents" INTEGER NOT NULL DEFAULT 0,
    "rateBp" INTEGER NOT NULL DEFAULT 0,
    "amountCents" INTEGER NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "QuoteFee_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "QuoteVersion" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "priceMode" TEXT NOT NULL DEFAULT 'retail',
    "currency" TEXT NOT NULL DEFAULT 'CNY',
    "snapshot" JSONB NOT NULL,
    "grandTotalCents" INTEGER NOT NULL DEFAULT 0,
    "shareToken" TEXT,
    "sharedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuoteVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "Quote_tenantId_quoteNo_key" ON "Quote"("tenantId", "quoteNo");
CREATE INDEX IF NOT EXISTS "Quote_tenantId_status_updatedAt_idx" ON "Quote"("tenantId", "status", "updatedAt");
CREATE INDEX IF NOT EXISTS "Quote_tenantId_orderId_idx" ON "Quote"("tenantId", "orderId");
CREATE INDEX IF NOT EXISTS "Quote_tenantId_customerName_idx" ON "Quote"("tenantId", "customerName");

CREATE INDEX IF NOT EXISTS "QuoteItem_quoteId_sortOrder_idx" ON "QuoteItem"("quoteId", "sortOrder");
CREATE INDEX IF NOT EXISTS "QuoteItem_tenantId_idx" ON "QuoteItem"("tenantId");

CREATE INDEX IF NOT EXISTS "QuoteFee_quoteId_sortOrder_idx" ON "QuoteFee"("quoteId", "sortOrder");
CREATE INDEX IF NOT EXISTS "QuoteFee_tenantId_idx" ON "QuoteFee"("tenantId");

CREATE UNIQUE INDEX IF NOT EXISTS "QuoteVersion_quoteId_revision_key" ON "QuoteVersion"("quoteId", "revision");
CREATE UNIQUE INDEX IF NOT EXISTS "QuoteVersion_shareToken_key" ON "QuoteVersion"("shareToken");
CREATE INDEX IF NOT EXISTS "QuoteVersion_tenantId_createdAt_idx" ON "QuoteVersion"("tenantId", "createdAt");

DO $$ BEGIN
  ALTER TABLE "Quote" ADD CONSTRAINT "Quote_orderId_fkey"
    FOREIGN KEY ("orderId") REFERENCES "OrderRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "QuoteItem" ADD CONSTRAINT "QuoteItem_quoteId_fkey"
    FOREIGN KEY ("quoteId") REFERENCES "Quote"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "QuoteItem" ADD CONSTRAINT "QuoteItem_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "QuoteFee" ADD CONSTRAINT "QuoteFee_quoteId_fkey"
    FOREIGN KEY ("quoteId") REFERENCES "Quote"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "QuoteVersion" ADD CONSTRAINT "QuoteVersion_quoteId_fkey"
    FOREIGN KEY ("quoteId") REFERENCES "Quote"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;