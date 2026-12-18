-- 1.7.9：客户 / 房屋 / 项目写入口与接单自动建档
--
-- 本批只加两处结构：Project.type 列与 Customer 手机号唯一索引。
-- 不带任何历史漂移（不回填数据、不改既有列、不动交付链五张表）。

-- 1) 项目类型：住宅 / 别墅 / 商业… 空串表示未填。
--    独立成列而不是复用 remark —— 类型要参与展示与筛选，写进备注就查不动。
ALTER TABLE "Project" ADD COLUMN "type" TEXT NOT NULL DEFAULT '';

-- 2) 手机号在同租户内唯一。
--    原来只有普通索引：同一手机号可以静默建出两位「同一个客户」，
--    接单按手机号自动建档时只会随机命中一位，档案与历史就对不上。
--    唯一索引同时对「按手机号找客户」生效，同组列的普通索引因此删除。
DROP INDEX "Customer_tenantId_phone_idx";
CREATE UNIQUE INDEX "Customer_tenantId_phone_key" ON "Customer"("tenantId", "phone");
