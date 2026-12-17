-- 1.7.0：模型方案加归属租户。
-- null = 部署级共享（现有方案全部落在这一档，行为不变）；非 null = 该租户私有，
-- 其他租户既不在列表里看到、也不能通过 profileId 选中（服务端按租户校验后 404）。
ALTER TABLE "ModelProfile" ADD COLUMN "tenantId" TEXT;

CREATE INDEX "ModelProfile_tenantId_idx" ON "ModelProfile"("tenantId");
