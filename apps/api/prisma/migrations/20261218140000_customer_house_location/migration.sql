-- 1.7.13：客户 / 房屋 WGS84 坐标与地图接口
--
-- 本批只给 CustomerHouse 加四列 + 一个复合索引，不改既有列、不回填数据。
-- 落库口径统一为 WGS84：GCJ-02 / BD-09 在服务层换算后再写，库里不存第二套坐标。

-- 1) 经纬度：可空，null 表示「还没标注位置」。
--    不用 (0,0) 兜底 —— 几内亚湾那个点会被地图当成真实客户。
ALTER TABLE "CustomerHouse" ADD COLUMN "longitude" DOUBLE PRECISION;
ALTER TABLE "CustomerHouse" ADD COLUMN "latitude" DOUBLE PRECISION;

-- 2) 来源与更新时间：manual 手工标注 / import 批量导入 / null 从未标注。
ALTER TABLE "CustomerHouse" ADD COLUMN "locationSource" TEXT;
ALTER TABLE "CustomerHouse" ADD COLUMN "locationUpdatedAt" TIMESTAMP(3);

-- 3) 地图接口按租户取「有坐标的房屋」，复合索引覆盖租户条件与坐标过滤。
CREATE INDEX "CustomerHouse_tenantId_latitude_longitude_idx"
  ON "CustomerHouse"("tenantId", "latitude", "longitude");
