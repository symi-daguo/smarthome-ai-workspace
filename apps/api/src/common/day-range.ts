/**
 * 日期（YYYY-MM-DD）→ Asia/Shanghai 整天闭区间的 UTC 瞬时。
 *
 * 为什么不用时区库：东八区 1991 年后没有夏令时，固定 +08:00 就够用（YAGNI），
 * 而前端 RangePicker 交上来的本来就是「日历日」，语义是「店里的那一天」，
 * 不是「服务器所在时区的那一天」。
 *
 * 口径：
 *   from=2026-12-15 → 2026-12-15T00:00:00.000+08:00（= 前一天 16:00Z）
 *   to  =2026-12-15 → 2026-12-15T23:59:59.999+08:00（= 当天 15:59:59.999Z）
 *   用 `gte` / `lte` 查询即为闭区间：当天 23:59:59.999 含，次日 00:00:00.000 不含。
 */
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

/** 解析器返回值：null = 不是合法日历日（调用方据此 400，而不是静默当成今天） */
export function shanghaiDayStart(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const utcMidnight = Date.UTC(y, mo - 1, d);
  const probe = new Date(utcMidnight);
  // 2026-02-31 这类「格式对但不存在」的日期，Date.UTC 会滚到 3 月，必须回读校验
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
  return new Date(utcMidnight - SHANGHAI_OFFSET_MS);
}

/** 当天最后一毫秒（23:59:59.999 +08:00） */
export function shanghaiDayEnd(value: string): Date | null {
  const start = shanghaiDayStart(value);
  return start ? new Date(start.getTime() + DAY_MS - 1) : null;
}

/**
 * 某个瞬时在 Asia/Shanghai 是哪一个日历日（YYYY-MM-DD）。
 *
 * 与上面两个解析器是**同一套偏移口径**：先平移到东八区，再取日期部分。
 * 工作台首页的「今日」指标要按门店所在地的今天算 —— 直接用服务器 UTC 日期，
 * 早上 8 点前会把「昨天」当成今天，数字与列表页筛出来的对不上。
 */
export function shanghaiDateOf(at: Date = new Date()): string {
  return new Date(at.getTime() + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10);
}
