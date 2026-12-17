-- 客户分享页要能区分「过期 / 作废 / 链接无效」三种状态（1.3.13）。
--
-- 作废时仍按 1.3.11 的口径把 shareToken 清空（库里不留任何可读凭证），
-- 另存一份 revokedShareToken 只是让公开读接口能回答「这条链接是被作废掉的」。
-- 该 token 本身已不可读任何内容：publicView 命中 revoked 分支一律 404，
-- 与「链接无效」同一状态码，只是正文里的 code 不同。
--
-- 用 IF NOT EXISTS：开发库可能被手工改过，裸 ALTER 遇到已存在会直接失败，
-- 容器启动时 migrate deploy 挂掉、整个 api 起不来。

ALTER TABLE "QuoteVersion" ADD COLUMN IF NOT EXISTS "revokedShareToken" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "QuoteVersion_revokedShareToken_key"
  ON "QuoteVersion"("revokedShareToken");
