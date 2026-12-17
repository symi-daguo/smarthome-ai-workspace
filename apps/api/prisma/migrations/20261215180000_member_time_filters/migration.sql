-- 「成员 × 时间 × 关键字」筛选的索引（1.5.5）
--
-- 为什么加这两条：
--   审计页新增 actorId 筛选 + 日期闭区间，查询形如
--     WHERE tenantId = ? AND actorId IN (...) AND createdAt BETWEEN ? AND ?
--     ORDER BY createdAt DESC
--   已有 [tenantId, createdAt] 只能吃掉租户与时间，actorId 要靠回表过滤；
--   复合到 [tenantId, actorId, createdAt] 后三个条件与排序都落在索引上。
--
--   任务中心同理：WHERE tenantId = ? AND userId IN (...) AND createdAt BETWEEN ?
--
-- 为什么**不加** pg_trgm：
--   模糊搜索（action / path / requestId / 任务标题）先用 LIKE 承担，
--   数据量本身被 90 天保留期与租户条件限住。而 CREATE EXTENSION pg_trgm 在
--   桌面端的内嵌 PostgreSQL（裁剪过的 runtime）上可能不存在，迁移会直接失败 ——
--   那会让「装完打不开」而不是「搜得慢一点」。宁可慢，不可装不上。
--
-- 全部 IF NOT EXISTS：开发库被手工改过时裸 CREATE INDEX 会失败，容器启动 migrate deploy 挂掉。

CREATE INDEX IF NOT EXISTS "AuditLog_tenantId_actorId_createdAt_idx"
  ON "AuditLog" ("tenantId", "actorId", "createdAt");

CREATE INDEX IF NOT EXISTS "GenerationJob_tenantId_userId_createdAt_idx"
  ON "GenerationJob" ("tenantId", "userId", "createdAt");
