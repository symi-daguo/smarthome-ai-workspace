-- 接待教练最小闭环：把 AI 跟进建议落库，避免刷新页面就丢。
-- 用两列而非新建表，备份/恢复清单覆盖的表数保持 36 张不变。
ALTER TABLE "OrderRequest"
  ADD COLUMN "coachAdvice" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "coachAdviceAt" TIMESTAMP(3);
