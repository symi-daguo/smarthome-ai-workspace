-- 客户八段交付旅程：在既有销售漏斗 status 之外，叠加一条从接单到售后的交付状态线。
-- 不新建表：备份/恢复清单覆盖的表数不变，避免连带修改 36 张表的对账。
ALTER TABLE "OrderRequest"
  ADD COLUMN "journeyStage" TEXT NOT NULL DEFAULT 'intake',
  ADD COLUMN "journeyHistory" JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX "OrderRequest_tenantId_journeyStage_idx"
  ON "OrderRequest"("tenantId", "journeyStage");
