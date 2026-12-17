-- 报价分享回执与在线确认（1.5.2）
--
-- 为什么挂在 QuoteVersion 而不是 Quote：客户手里那条链接指向的是**冻结的某一版**，
-- 回执也必须按版本记（同一份报价发过三版，客户回过 v1、v2 没回，不能混成一条）。
--
-- 可重复执行：ADD COLUMN IF NOT EXISTS。开发库被手工改过时裸 ALTER 会直接失败，
-- 容器启动时 migrate deploy 挂掉、整个 api 起不来。

ALTER TABLE "QuoteVersion" ADD COLUMN IF NOT EXISTS "firstViewedAt" TIMESTAMP(3);
ALTER TABLE "QuoteVersion" ADD COLUMN IF NOT EXISTS "confirmationStatus" TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE "QuoteVersion" ADD COLUMN IF NOT EXISTS "confirmedAt" TIMESTAMP(3);
ALTER TABLE "QuoteVersion" ADD COLUMN IF NOT EXISTS "customerNote" TEXT NOT NULL DEFAULT '';
