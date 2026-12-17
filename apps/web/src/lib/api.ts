import { recordFailedRequest } from './errorContext';

const TOKEN_KEY = 'sas_token';

export const tokenStore = {
  get(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  },
  set(token: string): void {
    localStorage.setItem(TOKEN_KEY, token);
  },
  clear(): void {
    localStorage.removeItem(TOKEN_KEY);
  },
};

/** img/video/下载链接无法携带 Authorization 头，以 ?token= 查询参数认证（本地部署形态） */
export function fileUrl(path: string): string {
  const token = tokenStore.get();
  const sep = path.includes('?') ? '&' : '?';
  return token ? `${path}${sep}token=${encodeURIComponent(token)}` : path;
}

/** 常规接口超时：绝大多数请求秒级完成 */
const DEFAULT_TIMEOUT_MS = 120_000;
/** 生图：服务端最多等模型 3 分钟 */
export const IMAGE_TIMEOUT_MS = 200_000;
/**
 * 生成方案：服务端最多等模型 4 分钟，**格式异常时会重试一次**，
 * 所以最坏要等两轮 —— 这里必须按两轮算，否则界面会先于服务端放弃，
 * 用户看到的是"卡住"，而不是服务端那句明确的重试提示。
 */
export const PLAN_TIMEOUT_MS = 600_000;
/**
 * 交付打包：服务端可能先调语音服务合成讲解音频（单次最长 300 秒），
 * 再把 PPTX + 讲稿 + 图片包压成 zip。沿用默认 120 秒会在音频合成阶段被前端掐断，
 * 服务端却仍在继续打包 —— 用户只看到失败，实际上产物已经生成。
 * nginx 的 /api/plans 已放宽到 800 秒，这里取 700 秒留出代理余量。
 */
export const PACKAGE_TIMEOUT_MS = 700_000;
/** 生视频：服务端轮询生成结果最长约 8 分钟 */
export const VIDEO_TIMEOUT_MS = 700_000;

export interface ApiInit extends RequestInit {
  /** 该请求的超时上限（毫秒）。长任务必须显式放宽，否则会被默认上限先掐断 */
  timeoutMs?: number;
  /**
   * 调用方自己的取消信号（1.7.0，「停止生成」）。
   *
   * `RequestInit` 里本来就有 `signal`，但以前被内部的超时控制器整个覆盖掉 ——
   * 传进来的 signal 完全不起作用。现在两者并联：外部先 abort 就按「用户停止」报，
   * 内部计时器到点就按「超时」报，两种失败的原因不会混。
   */
  signal?: AbortSignal;
}

/**
 * 同一时刻的重复 GET 只发一次。
 *
 * 重复从哪来：全局 `lib/configStore` 与「模型配置」页各自请求
 * `/api/admin/model-config` 与 `/profiles`，两者几乎同时发出 ——
 * 逐页验收看到的「一次加载发 2 次」就是这两份。
 *
 * 只合并**同一 URL、同一时刻在飞行中**的 GET：响应落定立刻从表里删除，
 * 不做结果缓存，所以「保存后再读」仍会拿到新值；POST/带 body 的请求不参与。
 */
const inflightGet = new Map<string, Promise<unknown>>();

/** 统一请求封装：自动附带 Bearer Token, 非 2xx 抛出 Error(message) */
export async function api<T>(path: string, init?: ApiInit): Promise<T> {
  const method = String(init?.method ?? 'GET').toUpperCase();
  const isGet = method === 'GET' && init?.body === undefined;
  const key = `${import.meta.env.VITE_API_BASE_URL ?? ''}${path}`;
  if (isGet) {
    const existing = inflightGet.get(key);
    if (existing) return existing as Promise<T>;
  }
  const task = request<T>(path, init);
  if (isGet) {
    inflightGet.set(key, task);
    const drop = (): void => { inflightGet.delete(key); };
    task.then(drop, drop);
  }
  return task;
}

async function request<T>(path: string, init?: ApiInit): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, signal: externalSignal, ...rest } = init ?? {};
  const headers: Record<string, string> = {};
  // FormData 由浏览器自动设置 multipart boundary，不能手动指定 Content-Type
  const isForm = typeof FormData !== 'undefined' && rest?.body instanceof FormData;
  if (!isForm) headers['Content-Type'] = 'application/json';
  const token = tokenStore.get();
  if (token) headers.Authorization = `Bearer ${token}`;
  /**
   * 失败记一笔：用户报错时反馈页要能带上「最近哪个请求失败」。
   * 只在已登录时记 —— 未登录的失败与业务无关（反馈页本身也要登录才能用）。
   */
  const noteFailure = (msg: string): void => {
    if (token) recordFailedRequest(path, msg);
  };

  const base = import.meta.env.VITE_API_BASE_URL ?? '';
  // 自己管超时：浏览器 fetch 默认无限等，接口卡住时界面只会一直转圈，
  // 用户既看不到原因也走不掉（只能刷新，重复提交还可能重复扣额度）。
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  /** 外部取消（用户点「停止」）与超时都用同一个 controller，但报出来的原因必须能区分 */
  let stoppedByCaller = false;
  const onExternalAbort = (): void => {
    stoppedByCaller = true;
    controller.abort();
  };
  if (externalSignal) {
    if (externalSignal.aborted) onExternalAbort();
    else externalSignal.addEventListener('abort', onExternalAbort);
  }
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, { ...rest, headers, signal: controller.signal });
  } catch (e) {
    if ((e as { name?: string })?.name === 'AbortError') {
      if (stoppedByCaller) {
        // 用户主动停止：不是故障，不该弹「请求失败/超时」。带上稳定 code 让上层静默处理
        const aborted = new Error('已停止本次请求') as Error & { code?: string };
        aborted.code = 'ABORTED';
        throw aborted;
      }
      const msg = `请求超时（超过 ${Math.round(timeoutMs / 1000)} 秒未返回），请稍后重试`;
      noteFailure(msg);
      throw new Error(msg);
    }
    noteFailure(e instanceof Error ? e.message : String(e));
    throw e;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as
      | { message?: string; code?: string; details?: unknown[] }
      | null;
    // 把后端的 code 一并带出来：否则前端只能靠文案匹配判断是哪类错误，
    // 改个字面量就静默失效。Nest 的异常体本身就是 { code, message }。
    const err = new Error(body?.message ?? response.statusText) as Error & {
      code?: string;
      status?: number;
      details?: unknown[];
    };
    if (body?.code) err.code = body.code;
    // details 是逐条明细（如导入时每行的问题清单）——不透传的话前端只能显示一句概括，
    // 用户不知道到底哪几行有问题。
    if (Array.isArray(body?.details)) err.details = body.details;
    err.status = response.status;
    noteFailure(err.message);
    throw err;
  }
  // DELETE/204 等空响应体：response.json() 会抛 SyntaxError，先取 text 再解析
  const text = await response.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}
