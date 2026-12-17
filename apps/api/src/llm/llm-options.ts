/**
 * 对话模型选项的「安全投影」（1.7.0）。
 *
 * 前台（普通成员，不需要管理员权限）要能选「这次用哪个模型」，但模型配置里有
 * API Key 与完整 baseUrl —— 那两样绝不能出现在响应里。这里把「能给的字段」
 * 收敛成纯函数，由 smoke 直接断言：新增字段时若不小心带上 key / 完整地址，门禁会红。
 *
 * 返回字段固定为：
 *   id / profileId / name / providerKey / model / scope / source / baseUrlHost
 * 其中 baseUrlHost **只有主机名**（如 api.minimaxi.com），不带路径与查询串 ——
 * 路径里偶尔有人塞代理凭据，整条回传给浏览器等于把它公开。
 */

/** 这些主机视为「本地推理」（Ollama / LM Studio / vLLM 等私有部署） */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', 'host.docker.internal']);

/** 私网地址（10./172.16-31./192.168.）也算本地：局域网里的推理服务方 */
function isPrivateHost(host: string): boolean {
  if (LOCAL_HOSTS.has(host)) return true;
  if (/^10\./.test(host)) return true;
  if (/^192\.168\./.test(host)) return true;
  const m = /^172\.(\d+)\./.exec(host);
  return Boolean(m && Number(m[1]) >= 16 && Number(m[1]) <= 31);
}

/** URL 里的 IPv6 主机名带方括号（`[::1]`），比对前必须去掉，否则本机地址会被判成云端 */
function bareHost(host: string): string {
  return host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
}

/** 从 baseUrl 里取主机名；解析失败就是空串（不猜测、不返回原始字符串） */
export function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host.toLowerCase();
  } catch {
    return '';
  }
}

/** local = 本机/局域网推理；cloud = 公网厂商 API */
export function scopeOf(baseUrl: string): 'local' | 'cloud' {
  const host = bareHost(hostOf(baseUrl));
  return host && isPrivateHost(host) ? 'local' : 'cloud';
}

/**
 * 厂商标识：用于前端图标与「按厂商分组」文案。
 * 认不出就 custom —— 不把整个域名当标识（域名会变，标识不该跟着变）。
 */
export function providerKeyOf(baseUrl: string): string {
  const host = hostOf(baseUrl);
  if (!host) return 'custom';
  if (isPrivateHost(bareHost(host))) return 'local';
  if (host.includes('minimaxi') || host.includes('minimax')) return 'minimax';
  if (host.includes('openai')) return 'openai';
  if (host.includes('deepseek')) return 'deepseek';
  if (host.includes('dashscope') || host.includes('aliyun')) return 'dashscope';
  if (host.includes('moonshot') || host.includes('kimi')) return 'moonshot';
  if (host.includes('bigmodel') || host.includes('zhipu')) return 'zhipu';
  if (host.includes('volces') || host.includes('volcengine')) return 'volcengine';
  if (host.includes('siliconflow')) return 'siliconflow';
  return 'custom';
}

export interface ChatModelOption {
  /** 选项标识：profile 用 profileId，当前生效配置用 current:<model> */
  id: string;
  /** 可选方案 id；当前生效配置为 null（它不是一条 profile） */
  profileId: string | null;
  name: string;
  providerKey: string;
  model: string;
  scope: 'local' | 'cloud';
  source: 'db' | 'env' | 'profile';
  baseUrlHost: string;
}
