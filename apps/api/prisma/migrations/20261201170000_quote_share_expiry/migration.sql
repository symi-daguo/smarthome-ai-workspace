-- 1.3.11：报价单阶段 2 —— 分享链接可设有效期
--
-- 为什么加这一列：分享 token 挂在「已定稿的版本」上，客户手里可能存很久。
-- 链接一旦发出就无法收回（对方可以转发），只能靠有效期自然失效。
-- 过期判定放在**读接口**（GET /api/public/quotes/{token} 命中过期即 404），
-- 不起定时任务：定时任务要管生命周期、多实例还要防重入，而读时判一次是零成本。
--
-- 可空：NULL 表示这条链接不自动过期（历史数据与默认不传 ttlDays 之外的场景）。
--
-- 用 IF NOT EXISTS：开发库可能已手工加过列，裸 ADD COLUMN 会让容器启动时
-- migrate deploy 直接失败，整个 api 起不来。

ALTER TABLE "QuoteVersion" ADD COLUMN IF NOT EXISTS "shareExpiresAt" TIMESTAMP(3);