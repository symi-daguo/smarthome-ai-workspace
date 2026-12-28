-- 采集端入站与需求单→方案草稿（1.7.24）
-- 订单：来源标记 + 草稿生成状态/错误（失败可人工重试；重复触发不重复建方案）
ALTER TABLE "OrderRequest"
  ADD COLUMN "source" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "sourceRef" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "draftPlanStatus" TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN "draftPlanError" TEXT NOT NULL DEFAULT '';

-- 方案：DRAFT 标记（客户分享链接对草稿 404；发布后解除）
ALTER TABLE "PlanProject"
  ADD COLUMN "draft" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "OrderRequest_tenantId_source_idx" ON "OrderRequest"("tenantId", "source");
