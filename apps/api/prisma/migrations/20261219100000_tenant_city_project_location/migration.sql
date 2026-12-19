-- 1.7.16：门店城市持久化 + 无房屋项目的项目级坐标
--
-- 只新增可空列，不改既有列、不回填、不清空任何数据：
--   升级前请先按运维手册做一次备份（pg_dump / ops:backup），再执行 prisma migrate deploy。
--
-- 1) 门店城市：地图默认视口的事实源。四项全空 = 未设置，地图回全国视图。
--    adcode 用 GB/T 2260（台湾省 710000 / 香港特别行政区 810000 / 澳门特别行政区 820000
--    用省级代码），坐标为 WGS84 中心点。
ALTER TABLE "Tenant" ADD COLUMN "cityAdcode" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "cityName" TEXT;
ALTER TABLE "Tenant" ADD COLUMN "cityLongitude" DOUBLE PRECISION;
ALTER TABLE "Tenant" ADD COLUMN "cityLatitude" DOUBLE PRECISION;
ALTER TABLE "Tenant" ADD COLUMN "cityUpdatedAt" TIMESTAMP(3);

-- 2) 项目级坐标：只给没有挂房屋的项目用。
--    挂了房屋的项目位置落在 CustomerHouse 上，避免同一项目存两份坐标。
ALTER TABLE "Project" ADD COLUMN "longitude" DOUBLE PRECISION;
ALTER TABLE "Project" ADD COLUMN "latitude" DOUBLE PRECISION;
ALTER TABLE "Project" ADD COLUMN "locationSource" TEXT;
ALTER TABLE "Project" ADD COLUMN "locationUpdatedAt" TIMESTAMP(3);
