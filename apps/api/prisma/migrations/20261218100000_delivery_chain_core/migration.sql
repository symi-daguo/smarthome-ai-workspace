-- 1.7.7 交付链最小闭环：水电点位 / 采购行 / 执行任务 / 验收记录 / 售后工单
--
-- 口径与 AGENTS「只加表、只加可空列」一致：
--   * 只新增 5 张表与索引，不删列、不改现有列类型、不回填历史数据；
--   * 每张表都带 tenantId 与 projectId（外键，项目删除时级联清理）；
--   * 每张表都建 [tenantId, projectId] 复合索引（列表接口的固定查询条件）。
--
-- 本文件**刻意不含**两条与本批无关的漂移修正（与 1.7.4 迁移同一处理）：
--   1) DROP INDEX "OrderRequest_tenantId_journeyStage_idx"
--   2) ALTER INDEX "idempotency_tenant_key" RENAME TO ...
-- 这两处是既有库结构与 schema 的命名差异，删/改都会动到历史对象，不属于本批范围。

-- CreateTable
CREATE TABLE "ProjectCoordinationPoint" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "area" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "photoAssetId" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectCoordinationPoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectPurchaseLine" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unitPriceCents" INTEGER NOT NULL DEFAULT 0,
    "supplier" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectPurchaseLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectExecutionTask" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "owner" TEXT NOT NULL DEFAULT '',
    "plannedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectExecutionTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectAcceptance" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "inspector" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "result" TEXT NOT NULL,
    "issues" TEXT NOT NULL DEFAULT '',
    "basisHash" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectAcceptance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectAftersaleTicket" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "status" TEXT NOT NULL DEFAULT 'open',
    "records" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectAftersaleTicket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectCoordinationPoint_tenantId_projectId_idx" ON "ProjectCoordinationPoint"("tenantId", "projectId");

-- CreateIndex
CREATE INDEX "ProjectPurchaseLine_tenantId_projectId_idx" ON "ProjectPurchaseLine"("tenantId", "projectId");

-- CreateIndex
CREATE INDEX "ProjectExecutionTask_tenantId_projectId_idx" ON "ProjectExecutionTask"("tenantId", "projectId");

-- CreateIndex
CREATE INDEX "ProjectAcceptance_tenantId_projectId_idx" ON "ProjectAcceptance"("tenantId", "projectId");

-- CreateIndex
CREATE INDEX "ProjectAftersaleTicket_tenantId_projectId_idx" ON "ProjectAftersaleTicket"("tenantId", "projectId");

-- AddForeignKey
ALTER TABLE "ProjectCoordinationPoint" ADD CONSTRAINT "ProjectCoordinationPoint_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectPurchaseLine" ADD CONSTRAINT "ProjectPurchaseLine_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectExecutionTask" ADD CONSTRAINT "ProjectExecutionTask_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectAcceptance" ADD CONSTRAINT "ProjectAcceptance_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectAftersaleTicket" ADD CONSTRAINT "ProjectAftersaleTicket_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
