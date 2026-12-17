-- 1.7.4 P0：客户 / 房屋 / 项目主数据 + 四处可空外键
--
-- 口径（与 AGENTS 的「只加表、只加可空列」一致）：
--   * 只新增表与可空列，不删列、不改现有列类型、不回填历史数据；
--   * 每张新表都带 tenantId，并为租户查询建复合索引；
--   * 新外键一律 SET NULL / CASCADE（新表是附加数据，不能因为被引用方删除而阻塞）。
--
-- 本文件**刻意不含**两条与本批无关的漂移修正：
--   1) DROP INDEX "OrderRequest_tenantId_journeyStage_idx"
--      （该索引由 20261130184500_order_journey 建立，schema.prisma 里没有对应声明）
--   2) ALTER INDEX "idempotency_tenant_key" RENAME TO ...
--      （该索引名由 20261018112400_idempotency_record 的裸 SQL 指定，与 Prisma 默认命名不同）
-- 这两处是既有库结构与 schema 的命名差异，删/改都会动到历史对象，不属于本批范围。

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL DEFAULT '',
    "wechat" TEXT NOT NULL DEFAULT '',
    "city" TEXT NOT NULL DEFAULT '',
    "community" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "area" TEXT NOT NULL DEFAULT '',
    "houseType" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL DEFAULT '',
    "sourceNote" TEXT NOT NULL DEFAULT '',
    "intentLevel" TEXT NOT NULL DEFAULT '',
    "renovationStage" TEXT NOT NULL DEFAULT '',
    "needs" TEXT NOT NULL DEFAULT '',
    "remark" TEXT NOT NULL DEFAULT '',
    "profileDetails" JSONB NOT NULL DEFAULT '{}',
    "systemRequirements" JSONB NOT NULL DEFAULT '{}',
    "customerBudget" JSONB NOT NULL DEFAULT '{}',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerHouse" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "community" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "area" TEXT NOT NULL DEFAULT '',
    "houseType" TEXT NOT NULL DEFAULT '',
    "layout" JSONB NOT NULL DEFAULT '{}',
    "floorplanAssetId" TEXT,
    "remark" TEXT NOT NULL DEFAULT '',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerHouse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Project" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "customerHouseId" TEXT,
    "orderId" TEXT,
    "name" TEXT NOT NULL DEFAULT '',
    "nextAction" TEXT NOT NULL DEFAULT '',
    "nextDate" TIMESTAMP(3),
    "deliveryOwner" TEXT NOT NULL DEFAULT '',
    "remark" TEXT NOT NULL DEFAULT '',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- AlterTable（四处可空外键，历史行为 NULL）
ALTER TABLE "FloorplanLayout" ADD COLUMN "projectId" TEXT;
ALTER TABLE "OrderRequest" ADD COLUMN "customerId" TEXT;
ALTER TABLE "PlanProject" ADD COLUMN "projectId" TEXT;
ALTER TABLE "Quote" ADD COLUMN "projectId" TEXT;

-- CreateIndex
CREATE INDEX "Customer_tenantId_updatedAt_idx" ON "Customer"("tenantId", "updatedAt");
CREATE INDEX "Customer_tenantId_name_idx" ON "Customer"("tenantId", "name");
CREATE INDEX "Customer_tenantId_phone_idx" ON "Customer"("tenantId", "phone");
CREATE INDEX "CustomerHouse_tenantId_customerId_idx" ON "CustomerHouse"("tenantId", "customerId");
CREATE INDEX "CustomerHouse_tenantId_updatedAt_idx" ON "CustomerHouse"("tenantId", "updatedAt");
CREATE INDEX "Project_tenantId_customerId_idx" ON "Project"("tenantId", "customerId");
CREATE INDEX "Project_tenantId_updatedAt_idx" ON "Project"("tenantId", "updatedAt");
CREATE INDEX "FloorplanLayout_tenantId_projectId_idx" ON "FloorplanLayout"("tenantId", "projectId");
CREATE INDEX "OrderRequest_tenantId_customerId_idx" ON "OrderRequest"("tenantId", "customerId");
CREATE INDEX "PlanProject_tenantId_projectId_idx" ON "PlanProject"("tenantId", "projectId");
CREATE INDEX "Quote_tenantId_projectId_idx" ON "Quote"("tenantId", "projectId");

-- AddForeignKey
ALTER TABLE "PlanProject" ADD CONSTRAINT "PlanProject_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OrderRequest" ADD CONSTRAINT "OrderRequest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Quote" ADD CONSTRAINT "Quote_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "FloorplanLayout" ADD CONSTRAINT "FloorplanLayout_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CustomerHouse" ADD CONSTRAINT "CustomerHouse_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Project" ADD CONSTRAINT "Project_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Project" ADD CONSTRAINT "Project_customerHouseId_fkey" FOREIGN KEY ("customerHouseId") REFERENCES "CustomerHouse"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Project" ADD CONSTRAINT "Project_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OrderRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;
