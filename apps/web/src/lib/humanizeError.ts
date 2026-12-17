/**
 * 把后端错误转成用户能读的一句话（1.7.4）。
 *
 * 后端用稳定的英文 code（`PROJECT_NOT_FOUND`）区分原因，这对排查有用，
 * 但不该直接铺在界面上 —— 用户看到一串大写英文只会以为系统坏了。
 * 这里优先按 code / HTTP 状态给中文，其次才用后端 message；
 * message 本身就是纯大写 code 时再兜一层，确保**界面不出现英文错误码**。
 */
const CODE_TEXT: Record<string, string> = {
  CUSTOMER_NOT_FOUND: '没有找到这位客户，可能已被删除或不属于当前团队',
  PROJECT_NOT_FOUND: '没有找到这个项目，可能已被删除或不属于当前团队',
  QUOTE_NOT_FOUND: '没有找到这张报价单，可能已被删除或不属于当前团队',
  QUOTE_SHARE_EXPIRED: '这份报价的分享链接已过期，需要门店重新发送',
  QUOTE_SHARE_VOID: '这张报价单已作废，链接不再提供内容',
  QUOTE_SHARE_NOT_FOUND: '报价链接无效，请确认链接是否完整',
  ORDER_NOT_FOUND: '没有找到这条接待记录，可能已被删除',
  FORBIDDEN: '当前账号没有查看这项内容的权限',
  UNAUTHORIZED: '登录已过期，请重新登录',
};

export function humanizeError(error: unknown): string {
  const err = error as { code?: string; status?: number; message?: string; name?: string } | null;
  if (!err) return '操作没有完成，请稍后重试';

  if (err.status === 401) return '登录已过期，请重新登录后再试';
  if (err.status === 403) return '当前账号没有查看这项内容的权限，请联系管理员开通';
  if (err.status === 404) return '没有找到这项内容，可能已被删除或不属于当前团队';
  if (err.status === 429) return '操作太频繁了，请稍等片刻再试';

  if (err.code && CODE_TEXT[err.code]) return CODE_TEXT[err.code];

  const message = (err.message ?? '').trim();
  if (!message) return '操作没有完成，请稍后重试';
  if (CODE_TEXT[message]) return CODE_TEXT[message];
  // 纯英文大写 + 下划线 = 机器码，不外露；其余（后端已经是中文）原样使用
  if (/^[A-Z][A-Z0-9_]+$/.test(message)) return '操作没有完成，请稍后重试';
  return message;
}
