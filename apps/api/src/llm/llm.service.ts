import { Injectable, Logger, NotFoundException, BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { ModelConfigService } from './model-config.service.js';
import { DEFAULT_CHAT_MODEL } from './llm.constants.js';
import { hostOf, providerKeyOf, scopeOf, type ChatModelOption } from './llm-options.js';
import { PrismaService } from '../prisma/prisma.module.js';
import { formatKnowledgeContext, searchExternalKnowledge } from '../knowledge/knowledge-adapter.js';
import { rankLocalChunks } from '../knowledge/knowledge-doc.service.js';
import { fetchUpstream, UPSTREAM_TIMEOUT_MS } from '../common/upstream-timeout.js';

/**
 * OpenAI 兼容 chat 客户端（多模型适配层）
 *
 * 配置来源优先级：数据库（「模型配置」页在线保存，即时生效）> .env
 *   （LLM_BASE_URL / LLM_API_KEY / LLM_MODEL，未设置回退 MiniMax_*）。
 * 支持任意 OpenAI 兼容端点：DeepSeek、通义千问、智谱、Kimi、OpenAI、MiniMax、
 * 本地 Ollama / LM Studio / vLLM 等。
 * 模型名解析：显式配置模型时全局锁定；否则沿用调用方传入的 model。
 * RAG 联动：传入 rag 上下文时自动检索外部知识库（WeKnora/Obsidian）注入 system prompt，
 *   检索失败降级为无知识库模式不阻塞主链路。检索留痕走**运行日志**（不是审计表）：
 *   审计只记写操作，且由 AuditInterceptor 统一写、带 requestId；
 *   service 层这里拿不到 HTTP 上下文，硬写一条反而是缺字段的半截记录。
 */
export interface RagContext {
  tenantId: string;
  userId?: string;
  /** 场景标识（chat / order-intake / plan 等），用于审计 */
  scene: string;
  /** 检索 query（缺省用 prompt） */
  query?: string;
}

/** OpenAI 兼容的多模态内容块 */
type ChatContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

/**
 * 本次请求实际使用的上游运行时（1.7.0）。
 *
 * 与 `ModelConfigService.chatConfig()` 同形，多带 profileId / profileName ——
 * 选择某个方案时**只影响这一次请求**：不写回 ModelSetting，不改全局生效配置。
 * 一个人的临时切换不该把全店正在用的模型换掉。
 */
export interface ChatRuntimeOverride {
  baseUrl: string;
  apiKey?: string;
  /** 方案里显式配的模型；空则沿用调用方 model / 默认模型 */
  model?: string;
  source: 'profile';
  profileId: string;
  profileName: string;
}

/** 单个附件的字符上限：再多也会被模型截断，白白占 token */
const ATTACH_TEXT_LIMIT = 8000;

/**
 * 解析本次请求实际使用的对话模型名。
 *
 * **为什么必须用 `||` 而不是 `??`**：
 * 调用方常用「空串」表达「不锁死模型、跟随默认」（灯光诊断就是 `model: ''`），
 * 而 `??` 只认 null/undefined —— 空串会原样透传，最终发给上游的是 `model: ''`，
 * 上游回 `unknown model ''`，功能 100% 不可用，且报错完全指不到真因。
 * 空模型名在任何场景下都没有意义，一律按「未指定」回退默认模型。
 *
 * 优先级：数据库显式配置 > 调用方指定 > 默认模型。
 */
export function resolveChatModel(cfgModel?: string, inputModel?: string): string {
  return cfgModel || inputModel || DEFAULT_CHAT_MODEL;
}

/**
 * 判断这次上游返回是不是「预算被吃光、正文一个字都没吐出来」。
 *
 * **为什么单独抽成纯函数**：这个故障在现场的表现是「功能点了没反应、数据全空」，
 * 上层解析失败后只能给一句「暂无数据」，把根因吞掉了。判据必须可测：
 * 断在预算上（finish_reason=length）还是断在模型格式上，处置方式完全不同。
 *
 * 实测依据（M3.1-Flash，灯光诊断任务，max_tokens=1200）：
 * finish_reason=length，completion_tokens=1200 里 reasoning_tokens=1199，
 * 正文长度 0 —— 预算全被思考吃掉，一个字正文都没吐。
 */
export function isTruncatedOutput(finishReason: string, reply: string): boolean {
  return finishReason === 'length' && reply.trim() === '';
}

/**
 * 把附件真正组装进用户消息。
 *
 * **修复的是「看似能用、实则完全没用」**：此前前端只把「文件名(类型,大小)」拼进
 * 提示词，模型只收到一行 `[附件 a.pdf(PDF, 123KB)]`——用户以为 AI 读过附件了。
 *
 * 三类分开处理，因为它们对模型的价值完全不同：
 * - 图片 → 传 `image_url` 块，模型能**看**
 * - 文本类（txt/md/csv/json）→ 解 base64 内联，模型能**读**
 * - PDF/zip 等二进制 → **不假装给了内容**，明确告知未附带并引导去「内容提取」
 *   （那里已有 mammoth/pdfjs 的解析能力，不在这里重复造一遍）
 *
 * 导出供 smoke 直接断言：这段逻辑决定了"用户以为 AI 看过附件"是不是真的，
 * 属于不能只靠人工看一眼的部分。
 */
export function buildUserContent(
  prompt: string,
  attachments?: { name: string; dataUrl: string }[],
): string | ChatContentPart[] {
  if (!attachments?.length) return prompt;
  const parts: ChatContentPart[] = [{ type: 'text', text: prompt }];
  const unreadable: string[] = [];
  for (const a of attachments) {
    const m = /^data:([^;,]+);base64,(.*)$/s.exec(a.dataUrl);
    if (!m) {
      unreadable.push(a.name);
      continue;
    }
    const mime = m[1].toLowerCase();
    if (mime.startsWith('image/')) {
      parts.push({ type: 'image_url', image_url: { url: a.dataUrl } });
    } else if (mime.startsWith('text/') || mime === 'application/json') {
      const text = Buffer.from(m[2], 'base64').toString('utf8');
      const cut = text.length > ATTACH_TEXT_LIMIT ? `\n…（已截断，原文共 ${text.length} 字）` : '';
      parts.push({ type: 'text', text: `【附件 ${a.name}】\n${text.slice(0, ATTACH_TEXT_LIMIT)}${cut}` });
    } else {
      unreadable.push(a.name);
    }
  }
  if (unreadable.length) {
    parts.push({
      type: 'text',
      text: `（附件 ${unreadable.join('、')} 属 PDF/压缩包类二进制，本次**未附带内容**，不要假设你看过它们；需要读取请到「内容提取」上传后引用。）`,
    });
  }
  // 没有任何附件真的带上了内容时，退回纯字符串：部分模型对纯文本数组格式兼容不好
  return parts.length === 1 ? prompt : parts;
}

/**
 * 从模型回复里抠出**第一个完整的 JSON 值**。
 *
 * ## 为什么不能用 lastIndexOf 找结尾
 *
 * 原来的写法是「取第一个 `{`，再取最后一个 `}`，中间整段当 JSON」。
 * 踩过的坑：模型在 JSON 后面又输出了一段话（或干脆输出了两个 JSON），
 * 于是截出来的是 `{...} 的说明文字 {第二个 JSON}` 这种拼接串，
 * `JSON.parse` 直接报 "Unexpected non-whitespace character after JSON at position N"。
 * 报错位置还落在中间，肉眼看不出是哪一步错位——很难定位。
 *
 * 改成**括号配平扫描**：从第一个 `{` 或 `[` 开始，遇到字符串就跳过
 * （JSON 字符串里可能有 `{` `}`，不算结构），括号深度归零的那一刻就是结尾。
 * 这样即使后面跟着解释文字、第二个 JSON、markdown 围栏，都能取到第一个完整值。
 *
 * 导出供 smoke 直接断言：这段逻辑决定了「模型返回了带说明的 JSON」时能不能解析成功，
 * 不能只靠人工看一眼。
 */
export function extractJsonValue(text: string): string | null {
  const start = text.search(/[{[]/);
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{' || ch === '[') depth += 1;
    else if (ch === '}' || ch === ']') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  // 括号没配平（被 max_tokens 截断）：交给调用方按解析失败处理
  return null;
}

/**
 * 判断「取不到 JSON」属于哪一种失败 —— 两者的处置完全不同：
 *  - `LLM_JSON_TRUNCATED`：模型**说到一半被截断**（输出撞 max_tokens 上限）。
 *    处置是加输出预算或减少内容，不是改提示词。
 *  - `LLM_JSON_PARSE_FAILED`：模型压根没按要求输出 JSON（连 '{' / '[' 都没有）。
 *    处置是改提示词或换模型。
 *
 * 判据：`extractJsonValue` 返回 null 有两种成因 —— 括号没配平（截断），
 * 或连开始符都没找到（没输出 JSON）。这里用「有没有开始符」把两者分开。
 *
 * 抽成纯函数是为了能直接断言：以前两种失败都报同一个码，
 * 运维只能靠猜「是模型格式差还是长度不够」。
 */
export function classifyJsonFailure(stripped: string): 'LLM_JSON_TRUNCATED' | 'LLM_JSON_PARSE_FAILED' {
  return /[{[]/.test(stripped) ? 'LLM_JSON_TRUNCATED' : 'LLM_JSON_PARSE_FAILED';
}

/**
 * 把模型返回的 JSON 对象按**原结构**收敛成结果值。
 *
 * **修的是「数组/对象被 String() 拍平」**：原来只保留字符串，其余一律
 * `String(value)` —— 数组 `["lighting"]` 变成 `"lighting"`、
 * 对象变成 `"[object Object]"`。接单解析的 `scenes` / `systems` 恰好是这两种形状，
 * 下游拿到字符串后 `Array.isArray` / `typeof === 'object'` 判定必然不过，
 * 于是**恒为空**：销售在接单页永远看不到客户说过的场景与系统。
 *
 * 收敛规则（三个层级分别处理，不能一刀切）：
 * - 顶层字符串 trim（模型常在值前后带换行）；
 * - 顶层数字/布尔 `String()`（沿用旧行为：`area` / `budgetMin` 这类槽位是文本，
 *   下游按 `typeof === 'string'` 取值，直接留数字会静默丢字段）；
 * - 顶层数组/对象**递归保留结构**，只把内部字符串 trim、丢掉 null（不制造 'null' 字符串）。
 *
 * 导出供 smoke 直接断言：这段决定了「模型照要求给了数组」能不能真的落到业务字段上。
 */
export function normalizeObjectFields<T extends Record<string, unknown>>(parsed: Record<string, unknown>): T {
  const deep = (value: unknown): unknown => {
    if (typeof value === 'string') return value.trim();
    if (Array.isArray(value)) return value.map(deep);
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (v == null) continue;
        out[k] = deep(v);
      }
      return out;
    }
    // 数组/对象内部的数字与布尔原样保留，交给调用方按需转换
    return value;
  };
  const result = {} as T;
  for (const [key, value] of Object.entries(parsed)) {
    if (value == null) continue;
    if (typeof value === 'string') (result as Record<string, unknown>)[key] = value.trim();
    else if (typeof value === 'object') (result as Record<string, unknown>)[key] = deep(value);
    else (result as Record<string, unknown>)[key] = String(value);
  }
  return result;
}

@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);

  constructor(
    private readonly modelConfig: ModelConfigService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * 前台可选模型列表（1.7.0）：当前生效配置 + 本租户可见的方案。
   *
   * 只用登录态与 `content:generate`，**不需要管理员权限** —— 选模型是使用者的日常动作，
   * 不是配置动作。也正因为不经过管理员接口，返回体必须自己保证「只有安全字段」：
   * 每条选项都过 `llm-options.ts` 的投影，不含 apiKey、不含完整 baseUrl（只给主机名）。
   *
   * 可见范围：`tenantId = 当前租户`（租户私有）+ `tenantId IS NULL`（部署级共享）。
   * 别家租户的私有方案既不会出现在列表里，也不能通过 profileId 选中（见 resolveChatRuntime）。
   */
  async chatOptions(tenantId: string): Promise<{ current: ChatModelOption | null; options: ChatModelOption[] }> {
    const cfg = await this.modelConfig.chatConfig();
    const model = resolveChatModel(cfg.model, undefined);
    const options: ChatModelOption[] = [];

    if (cfg.apiKey) {
      options.push({
        id: `current:${model}`,
        profileId: null,
        name: cfg.source === 'db' ? '在线配置' : '默认配置（.env）',
        providerKey: providerKeyOf(cfg.baseUrl),
        model,
        scope: scopeOf(cfg.baseUrl),
        source: cfg.source,
        baseUrlHost: hostOf(cfg.baseUrl),
      });
    }

    const rows = await this.prisma.modelProfile.findMany({
      where: { OR: [{ tenantId }, { tenantId: null }] },
      orderBy: [{ active: 'desc' }, { updatedAt: 'desc' }],
    });
    for (const row of rows) {
      const scopes = row.scopes as Record<string, { baseUrl?: string; apiKey?: string; model?: string }>;
      const chat = scopes?.chat;
      if (!chat || typeof chat !== 'object') continue;
      const baseUrl = (chat.baseUrl ?? '').trim() || cfg.baseUrl;
      // 方案自己不存 Key 时可以借用全局 Key（同一个厂商多条模型时不必重复填）
      if (!(chat.apiKey ?? '').trim() && !cfg.apiKey) continue;
      options.push({
        id: `profile:${row.id}`,
        profileId: row.id,
        name: row.name,
        providerKey: providerKeyOf(baseUrl),
        model: (chat.model ?? '').trim() || model,
        scope: scopeOf(baseUrl),
        source: 'profile',
        baseUrlHost: hostOf(baseUrl),
      });
    }

    return { current: options.find((o) => o.profileId === null) ?? null, options };
  }

  /**
   * 把 profileId 解析成**本次请求**的运行配置。
   *
   * 三条边界都在这里收口：
   *   - 不存在 / 属于别的租户 → 404（不区分两者，避免用 id 探测别家方案是否存在）
   *   - 方案里没有 chat 段 → 400（选了却跑不通，必须当场说清，而不是静默用全局配置）
   *   - 方案没存 Key 但全局有 → 借用全局 Key；两边都没有 → 交给 chat() 报 LLM_KEY_MISSING
   */
  async resolveChatRuntime(tenantId: string, profileId?: string): Promise<ChatRuntimeOverride | undefined> {
    if (!profileId) return undefined;
    const row = await this.prisma.modelProfile.findFirst({
      where: { id: profileId, OR: [{ tenantId }, { tenantId: null }] },
    });
    if (!row) {
      throw new NotFoundException({ code: 'PROFILE_NOT_FOUND', message: '模型方案不存在，或不属于当前租户' });
    }
    const scopes = row.scopes as Record<string, { baseUrl?: string; apiKey?: string; model?: string }>;
    const chat = scopes?.chat;
    if (!chat || typeof chat !== 'object') {
      throw new BadRequestException({
        code: 'PROFILE_SCOPE_MISSING',
        message: `模型方案「${row.name}」没有对话配置，请先在「模型配置」里补上对话模型`,
      });
    }
    const cfg = await this.modelConfig.chatConfig();
    return {
      source: 'profile',
      profileId: row.id,
      profileName: row.name,
      baseUrl: ((chat.baseUrl ?? '').trim() || cfg.baseUrl).replace(/\/+$/, ''),
      apiKey: (chat.apiKey ?? '').trim() || cfg.apiKey,
      model: (chat.model ?? '').trim() || undefined,
    };
  }

  /**
   * 只做「模型是否可用」的前置检查，**不发起上游请求**（1.7.13）。
   *
   * 计费要「失败不扣」，就必须在扣费之前确认 Key 存在：
   * 灯光问诊原先先扣 60 再调 chat()，Key 没配时抛 503，钱已经扣了（终验 B-1）。
   * 调用方把它传给 `TokenService.chargeAndRun` 的 `precheck`。
   */
  async assertChatReady(runtime?: ChatRuntimeOverride): Promise<void> {
    const cfg = runtime ?? (await this.modelConfig.chatConfig());
    requireChatKey(cfg.apiKey);
  }

  /** 知识库检索并拼上下文；外部引擎优先，不可用时回落到内置本地资料库 */
  private async ragContext(rag: RagContext, fallbackQuery: string): Promise<string> {
    const query = (rag.query ?? fallbackQuery).slice(0, 300);
    try {
      const cfg = await this.modelConfig.knowledgeConfig();
      if (cfg.enabled && cfg.provider !== 'none' && cfg.baseUrl) {
        const chunks = await searchExternalKnowledge(cfg, query);
        this.audit(rag, `${(rag.query ?? fallbackQuery).slice(0, 60)} -> ${chunks.length} hits (${cfg.provider})`);
        return formatKnowledgeContext(chunks);
      }
    } catch (e) {
      // 外部引擎不可达不应让对话失败——回落到本地资料库，这正是零配置兜底的意义
      this.logger.warn(`外部知识库不可用，回落本地资料库（${rag.scene}）: ${e instanceof Error ? e.message : String(e)}`);
    }
    try {
      const docs = await this.prisma.knowledgeDoc.findMany({
        where: { tenantId: rag.tenantId, enabled: true },
        select: { title: true, content: true },
      });
      const local = rankLocalChunks(docs, query);
      this.audit(rag, `${(rag.query ?? fallbackQuery).slice(0, 60)} -> ${local.length} hits (local)`);
      return formatKnowledgeContext(local);
    } catch (e) {
      this.logger.warn(`本地资料库检索降级（${rag.scene}）: ${e instanceof Error ? e.message : String(e)}`);
      return '';
    }
  }

  private audit(rag: RagContext, target: string): void {
    // 同 knowledge.service：检索明细进日志，不写审计表（审计表只记写操作，且由拦截器统一落库）。
    // 这里若也写审计，会与拦截器记的「POST /api/llm/chat」重复，且缺 requestId 无法串联。
    this.logger.log(`知识库检索 ${rag.scene}:${target}`);
  }

  async chat(input: {
    /** 模型名可省：省了就用 llm.constants.ts 的默认模型（数据库里配了则优先用数据库的） */
    model?: string;
    prompt: string;
    systemPrompt?: string;
    maxTokens?: number;
    /** 覆盖本次请求的上游超时（批量结构化任务要用更短的超时，失败要能快速重试） */
    timeoutMs?: number;
    rag?: RagContext;
    /** 附件 dataURL；图片走多模态、文本类内联、二进制明确告知未附带 */
    attachments?: { name: string; dataUrl: string }[];
    /**
     * 本次请求专用的上游配置（1.7.0，来自 profileId）。
     * 传了就用它，**不写回** ModelSetting —— 临时切换不影响全局生效配置。
     */
    runtime?: ChatRuntimeOverride;
  }): Promise<{
    reply: string;
    model: string;
    latencyMs: number;
    /** 上游结束原因：stop / length（被 max_tokens 截断）/ content_filter 等 */
    finishReason: string;
    /** token 用量：reasoningTokens 是思考占掉的额度，也算 max_tokens 预算 */
    usage: { completionTokens: number; reasoningTokens: number };
  }> {
    const cfg = input.runtime ?? (await this.modelConfig.chatConfig());
    const key = cfg.apiKey;
    requireChatKey(key);

    const messages: { role: 'system' | 'user'; content: string | ChatContentPart[] }[] = [];
    let system = input.systemPrompt ?? '';
    if (input.rag) system += await this.ragContext(input.rag, input.prompt);
    if (system.trim()) messages.push({ role: 'system', content: system.trim() });
    messages.push({ role: 'user', content: buildUserContent(input.prompt, input.attachments) });

    const model = resolveChatModel(cfg.model, input.model);
    const start = Date.now();
    const response = await fetchUpstream(
      `${cfg.baseUrl}/chat/completions`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0.3,
          // 默认 4096：工作是默认模型（MiniMax-M3.1-Flash）属于推理模型，思考 token 也占
          // max_tokens 预算；给 512 时思考就吃掉 511，正文为空直接 503（实测）。
          max_tokens: input.maxTokens ?? 4096,
        }),
      },
      input.timeoutMs ?? UPSTREAM_TIMEOUT_MS.llm,
      'LLM',
      '模型对话',
    );    const latencyMs = Date.now() - start;

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      this.logger.warn(`LLM ${response.status}: ${body.slice(0, 200)}`);
      throw new ServiceUnavailableException({
        code: 'LLM_UPSTREAM_ERROR',
        message: `模型服务返回 ${response.status}`,
        upstream: body.slice(0, 200),
      });
    }

    const data = (await response.json()) as {
      choices?: { message?: { content?: string }; finish_reason?: string }[];
      model?: string;
      usage?: { completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number } };
    };
    // 推理模型（MiniMax-M3.1-Flash、DeepSeek-R1 等）可能把思考过程包在  内一并返回，剥离后再交付
    const reply = (data.choices?.[0]?.message?.content ?? '').replace(/[\s\S]*?<\/think>\s*/g, '').trim();
    // finish_reason 与 token 用量要带出来：**思考 token 也占 max_tokens 预算**
    // （M3.1-Flash 实测思考占 55%），输出被截断时只有这两个数能说明真相，
    // 否则排查只能靠猜「是模型格式差还是长度不够」。
    const finishReason = data.choices?.[0]?.finish_reason ?? 'unknown';
    const usage = {
      completionTokens: data.usage?.completion_tokens ?? 0,
      reasoningTokens: data.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
    };
    // 输出被预算截断且正文为空 —— 必须当场报出，不能把空串交给上层。
    // 上层拿到空串只能显示「暂无数据」，用户与运维都无从判断是模型没听话、
    // 还是预算被思考吃光；前者改提示词，后者改 max_tokens，处置方式完全不同。
    if (isTruncatedOutput(finishReason, reply)) {
      throw new ServiceUnavailableException({
        code: 'LLM_OUTPUT_TRUNCATED',
        message: `模型输出被 max_tokens 预算截断，正文为空（思考 token 用了 ${usage.reasoningTokens}/${usage.completionTokens}）。该任务需要调大 max_tokens 后重试。`,
        usage,
      });
    }
    return { reply, model: data.model ?? model, latencyMs, finishReason, usage };
  }

  /** 是否可用（用于调用方在 key 缺失时降级到规则通道） */
  async isConfigured(): Promise<boolean> {
    const cfg = await this.modelConfig.chatConfig();
    return Boolean(cfg.apiKey);
  }

  /**
   * 结构化 JSON 抽取：要求模型只返回符合字段说明的 JSON 对象。
   * 解析失败或 key 未配置时抛出，由调用方降级。
   *
   * 约束放宽为 `Record<string, unknown>`（原为 `Record<string, string>`）：
   * 模型输出的字段不都是字符串——接单解析就要返回场景数组、系统三态对象、预算数字。
   * 调用方负责做运行时白名单过滤与转型，这里不做臆测。
   */
  async chatObject<T extends Record<string, unknown>>(input: {
    model?: string;
    systemPrompt: string;
    prompt: string;
    rag?: RagContext;
  }): Promise<T> {
    const { reply } = await this.chat({
      model: input.model ?? DEFAULT_CHAT_MODEL,
      maxTokens: 2048,
      rag: input.rag,
      systemPrompt: `${input.systemPrompt}\n只返回一个 JSON 对象，不要输出 markdown 代码块、解释或多余文字。文本字段给字符串；字段本身是数组或对象（如场景列表、系统三态对象）时按其结构返回，不要拼成一句字符串；无法识别的字段给空字符串或留空。`,
      prompt: input.prompt,
    });

    const stripped = reply
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '');
    const jsonText = extractJsonValue(stripped);
    if (!jsonText) {
      // 两种「取不到 JSON」要分开报，否则运维与客户都只能看到一句「格式异常」：
      //  - 有 '{' 或 '[' 却配不平 → **输出被 max_tokens 截断**（模型说到一半没了）
      //  - 连开始符都没有 → 模型压根没按要求输出 JSON
      // 前者要调「输出预算或页数」，后者要调「提示词或模型」，动作完全不同。
      throw new Error(classifyJsonFailure(stripped));
    }
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    return normalizeObjectFields<T>(parsed);
  }

  /**
   * 结构化 JSON 生成：返回任意 JSON 值（对象/数组），保留嵌套结构。
   * 用于方案页等需要数组的场景；解析失败抛错由调用方处理。
   *
   * `model` 可以覆盖默认模型，但**用户在「模型配置」里设的模型优先**
   * （`chat()` 里是 `cfg.model ?? input.model`）——
   * 所以这里只是给「这类任务更适合某个模型」留个口子，不会盖掉用户的设置。
   */
  async chatJson<T>(input: {
    systemPrompt: string;
    prompt: string;
    model?: string;
    maxTokens?: number;
    /** 覆盖上游超时（批量任务要能快速失败重试，不能干等 4 分钟） */
    timeoutMs?: number;
    rag?: RagContext;
    /**
     * 附件 dataURL：图片走多模态，模型能**看**。
     * 「看图识别」这类任务必须走这里——只给文字的话模型会明确回「未收到图片」。
     */
    attachments?: { name: string; dataUrl: string }[];
  }): Promise<T> {
    const { reply, finishReason, usage } = await this.chat({
      model: input.model ?? DEFAULT_CHAT_MODEL,
      maxTokens: input.maxTokens ?? 8192,
      timeoutMs: input.timeoutMs,
      rag: input.rag,
      attachments: input.attachments,
      systemPrompt: `${input.systemPrompt}\n只返回一个 JSON 值（对象或数组），不要输出 markdown 代码块、解释或多余文字。`,
      prompt: input.prompt,
    });
    const stripped = reply
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '');
    const jsonText = extractJsonValue(stripped);
    if (!jsonText) {
      // 同 chatObject：截断与「压根没输出 JSON」分开报，两者要采取的动作不同。
      const truncated = classifyJsonFailure(stripped) === 'LLM_JSON_TRUNCATED';
      // 让脚本自己说话：finish_reason=length 或 content 长度接近预算，就是被截断了。
      // 没有这几个数，排查只能靠猜「是模型格式差还是长度不够」。
      this.logger.warn(
        `LLM JSON 取不到（${truncated ? '截断' : '格式不符'}）`
        + ` finish_reason=${finishReason} 输出=${usage.completionTokens}tok`
        + `（其中思考 ${usage.reasoningTokens}tok）回复长度=${stripped.length}字`,
      );
      throw new Error(truncated ? 'LLM_JSON_TRUNCATED' : 'LLM_JSON_PARSE_FAILED');
    }
    return JSON.parse(jsonText) as T;
  }
}

/**
 * 对话模型的前置条件：没有 Key 一律 503（LLM_KEY_MISSING）。
 * 抽成一处，`chat()` 与 `assertChatReady()` 共用 —— 两边各写一遍，
 * 迟早出现「预检说能用、真调用说没配」的错位。
 */
function requireChatKey(apiKey?: string): void {
  if (apiKey) return;
  throw new ServiceUnavailableException({
    code: 'LLM_KEY_MISSING',
    message: '对话模型 API Key 未配置，请在「系统管理 → 模型配置」中填写，或在 .env 设置 LLM_API_KEY',
  });
}
