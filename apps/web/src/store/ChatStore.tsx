import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { useActiveConfig } from '../lib/configStore';
import { DEFAULT_CHAT_MODEL } from '../theme/tokens';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  /**
   * 这条是**失败提示**而不是模型回复（1.7.0）。
   * 界面据此给「重试」，并且在上下文裁剪时把它当普通回复一样对待 ——
   * 不能让一句「模型服务暂时不可用」永久占着会话历史。
   */
  error?: boolean;
}

/** 随请求上行的附件最小形状（内容用 dataURL 内联） */
export interface SendAttachment {
  name: string;
  dataUrl: string;
}

export interface WorkbenchConversation {
  key: string;
  label: string;
  messages: ChatMessage[];
  updatedAt: number;
  /** 由智能体市场进入时记录的智能体名 */
  agent?: string;
  /** 自建智能体的自定义人设（有值时优先于内置 systemPromptFor） */
  systemPrompt?: string;
}

/** 任务球使用的轻量生成任务队列（"生成任务"面板） */
export interface GenTask {
  id: string;
  title: string;
  status: 'running' | 'done';
  createdAt: number;
}

const CONV_STORAGE_KEY = 'ai_workbench_conversations_v1';
const TASK_STORAGE_KEY = 'ai_generation_tasks_v1';
/** 用户选定的模型方案（profileId）；空 = 跟随当前生效配置 */
const PROFILE_STORAGE_KEY = 'chat_model_profile_v1';

/**
 * 单会话消息上限（1.7.0）。
 *
 * 为什么必须有：一座会话聊几百轮之后，每次渲染要把全部消息塞进 Bubble，
 * 还要整段存进 localStorage —— 前者卡顿、后者撞 5MB 配额（撞上之后就不再落盘）。
 * 200 条对上下文足够（再早的内容模型也很难用上），超出就丢最早的**消息对**，
 * 保证剩下的仍以用户消息开头，不出现「凭空一句回复」。
 */
export const MAX_MESSAGES = 200;
export function capMessages(list: ChatMessage[], max = MAX_MESSAGES): ChatMessage[] {
  if (list.length <= max) return list;
  const rest = list.slice(list.length - max);
  // 切点可能落在「助手回复」上：再丢一条，让首条一定是用户提问
  return rest[0]?.role === 'assistant' ? rest.slice(1) : rest;
}

function uid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function loadList<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as T[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** 落盘时保留的最近条数（会话 / 任务各一份） */
const MAX_PERSIST_ITEMS = 20;

/**
 * 落盘一份列表：**只写最近 N 条**，写入撞上配额时再砍一半重试一次。
 *
 * 为什么必须裁：
 * - 会话正文越存越大，而 localStorage 只有 5MB 上限；
 * - 全量写一旦撞上配额，`setItem` 直接抛 QuotaExceededError ——
 *   那一次之后**整份历史都存不下去**（不是只丢最新的一条，是从此再也写不进去），
 *   页面却看不出哪里出了问题。
 *
 * 为什么失败不抛：内存里的数据还在，只是这一次没落盘。
 * 抛出去会把「写本地存储失败」变成一次白屏级异常，比少几条历史糟得多。
 */
function persistList<T>(key: string, list: T[]): void {
  // 列表是**新的在前**（setConversations / setTasks 都是 [new, ...prev]），
  // 所以取头部就是最近的那些。
  const trimmed = list.length > MAX_PERSIST_ITEMS ? list.slice(0, MAX_PERSIST_ITEMS) : list;
  try {
    localStorage.setItem(key, JSON.stringify(trimmed));
  } catch (err) {
    // 配额异常：砍掉最旧的一半（旧的在尾部）再试一次
    console.warn('[ChatStore] 本地存储写入失败，裁剪后重试', err);
    const half = trimmed.slice(0, Math.ceil(trimmed.length / 2));
    try {
      localStorage.setItem(key, JSON.stringify(half));
    } catch (err2) {
      console.warn('[ChatStore] 裁剪后仍无法写入本地存储，本次不落盘', err2);
    }
  }
}

/** 后端 LLM 不可用时的兜底回复（key 未配置或上游异常） */
function offlineReply(prompt: string): string {
  return '模型服务暂时不可用（API Key 未配置或上游异常），已记录你的需求：「' + prompt.slice(0, 30) + '」。请在「系统管理 - 模型配置」检查 provider 与 Key 后重试。';
}

/**
 * 发送失败的原因分类（1.6.4）。
 *
 * 403 是「这个角色没有生成权限」，与「模型挂了 / Key 没配」是两件事：
 * 前者改模型配置也修不好，只会让人白折腾。以前一律走 offlineReply，
 * 只读账号会收到「模型服务暂时不可用，请检查 provider 与 Key」—— 指引完全指错。
 * 错误对象由 lib/api.ts 统一附带 status 与后端 code，这里只做分流。
 */
function sendFailureReply(prompt: string, err: unknown): string {
  const e = err as { status?: number; code?: string; message?: string } | null;
  if (e?.status === 403) {
    return '当前角色没有生成权限，请联系管理员开通内容生成权限。';
  }
  return offlineReply(prompt);
}

/** 智能体人设：按市场卡片名称注入 system prompt */
function systemPromptFor(agent?: string): string {
  if (!agent || agent.includes('通用对话')) {
    return '你是智能家居 AI 工作站的助手，服务智能家居服务商（门店老板、销售、设计师）。回答简洁实用，中文，优先给出可直接使用的文案、脚本或方案要点。';
  }
  if (agent.includes('朋友圈')) {
    return '你是朋友圈文案智能体。为智能家居服务商写朋友圈文案：口语化、有现场感，200 字内，结尾给发布建议（配图与定位）。不要使用夸张承诺。';
  }
  if (agent.includes('短视频脚本') || agent.includes('脚本')) {
    return '你是短视频脚本智能体。输出分镜脚本：镜头序号、画面、口播、时长，适合工地实拍或产品演示，中文。';
  }
  if (agent.includes('直播')) {
    return '你是直播逐字稿智能体。按开场、卖点讲解、互动、逼单四段输出完整逐字稿，中文。';
  }
  if (agent.includes('小红书')) {
    return '你是小红书图文智能体。输出标题、正文、标签，风格真实分享，避免硬广与违规词。';
  }
  if (agent.includes('投流')) {
    return '你是本地推投流文案智能体。按城市+门店+服务区域产出投放文案与人群定向建议，中文。';
  }
  if (agent.includes('诊断')) {
    return '你是经营问题诊断智能体。先定位问题环节（获客/转化/交付），再给 3 条可执行建议，中文。';
  }
  if (agent.includes('方案')) {
    return '你是全屋智能方案助手。按空间逐个列出设备与场景联动，给出预算区间，中文。';
  }
  return `你是「${agent}」智能体，围绕智能家居业务回答用户问题，中文，给出可直接使用的成果。`;
}

interface ChatStoreValue {
  conversations: WorkbenchConversation[];
  activeConversation: WorkbenchConversation | null;
  activeKey: string | null;
  setActiveKey: (key: string | null) => void;
  createNew: () => void;
  remove: (key: string) => void;
  send: (text: string, agent?: string, systemPrompt?: string, attachments?: SendAttachment[]) => void;
  sending: boolean;
  /** 停止正在进行的生成（真中止请求，不是只改界面状态） */
  stop: () => void;
  /** 让某条回复重新生成（丢掉落魄的这条及其后所有消息，用同一个提问重跑） */
  regenerate: (messageId: string) => void;
  /** 失败提示的「重试」：与重新生成同一条路径，只是文案含义不同 */
  retry: (messageId: string) => void;
  /** 当前选定的模型方案 id（null = 跟随当前生效配置） */
  modelProfileId: string | null;
  setModelProfileId: (id: string | null) => void;
  tasks: GenTask[];
  clearFinished: () => void;
  unreadDone: number;
  markTasksRead: () => void;
}

const ChatStoreContext = createContext<ChatStoreValue | null>(null);

export function ChatStoreProvider({ children }: { children: ReactNode }): ReactNode {
  const [conversations, setConversations] = useState<WorkbenchConversation[]>(() =>
    loadList<WorkbenchConversation>(CONV_STORAGE_KEY),
  );
  const [tasks, setTasks] = useState<GenTask[]>(() => loadList<GenTask>(TASK_STORAGE_KEY));
  const [readAt, setReadAt] = useState<number>(() => Number(localStorage.getItem('ai_task_read_at') ?? 0));
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  /**
   * 用户选定的模型方案（1.7.0）：只存在本机偏好里，不写回服务端全局配置 ——
   * 一个人临时换模型，不该把全店正在用的模型换掉。
   */
  const [modelProfileId, setModelProfileIdState] = useState<string | null>(() => {
    try {
      return localStorage.getItem(PROFILE_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  /** 当前在飞请求的中止句柄 */
  const abortRef = useRef<AbortController | null>(null);
  const setModelProfileId = useCallback((id: string | null): void => {
    setModelProfileIdState(id);
    try {
      if (id) localStorage.setItem(PROFILE_STORAGE_KEY, id);
      else localStorage.removeItem(PROFILE_STORAGE_KEY);
    } catch (err) {
      console.warn('[ChatStore] 模型偏好写入失败', err);
    }
  }, []);
  // 读取当前激活模型方案（ConfigProvider 注入），发送时把模型名传给后端
  const { config } = useActiveConfig();

  useEffect(() => {
    persistList(CONV_STORAGE_KEY, conversations);
  }, [conversations]);

  useEffect(() => {
    persistList(TASK_STORAGE_KEY, tasks);
  }, [tasks]);

  /** 卸载时掐掉在飞请求：否则页面切走后连接还挂着，白烧一次上游调用 */
  useEffect(() => () => abortRef.current?.abort(), []);

  const activeConversation = conversations.find((c) => c.key === activeKey) ?? null;

  const createNew = useCallback(() => {
    setActiveKey(null);
  }, []);

  const remove = useCallback(
    (key: string) => {
      setConversations((prev) => prev.filter((c) => c.key !== key));
      if (activeKey === key) setActiveKey(null);
    },
    [activeKey],
  );

  /** 追加一条消息并做 200 条上限裁剪 */
  const appendMessage = useCallback((convKey: string, msg: ChatMessage): void => {
    setConversations((prev) =>
      prev.map((c) =>
        c.key === convKey
          ? { ...c, messages: capMessages([...c.messages, msg]), updatedAt: Date.now() }
          : c,
      ),
    );
  }, []);

  /**
   * 真发一次请求并把结果落成消息（1.7.0）。
   * send / regenerate / retry 共用这一段：三者的差别只在「发什么、要不要新增用户消息」，
   * 请求、停止、失败分类、任务收尾必须只有一份实现，否则三条路径迟早走歪。
   */
  const runTurn = useCallback(
    async (
      convKey: string,
      content: string,
      systemPrompt: string | undefined,
      attachments: SendAttachment[] | undefined,
      taskId?: string,
    ): Promise<void> => {
      const controller = new AbortController();
      abortRef.current = controller;
      setSending(true);
      try {
        const body: Record<string, unknown> = {
          // 选了方案时后端以方案里的模型为准；这里仍带 model，供「没选方案」时兜底
          model: config.chatModel || DEFAULT_CHAT_MODEL,
          prompt: content,
          systemPrompt: systemPrompt ?? systemPromptFor(undefined),
          // 附件内容随请求上行；dataURL 只在这一次请求里存在，不落本地存储
          ...(attachments?.length
            ? { attachments: attachments.map((a) => ({ name: a.name, dataUrl: a.dataUrl })) }
            : {}),
          ...(modelProfileId ? { profileId: modelProfileId } : {}),
        };
        const r = await api<{ reply: string }>('/api/llm/chat', {
          method: 'POST',
          body: JSON.stringify(body),
          // 真中止：用户点「停止」时前端不再等，连接断掉后后端也不再往上游要结果
          signal: controller.signal,
        });
        appendMessage(convKey, { id: uid(), role: 'assistant', content: r.reply, createdAt: Date.now() });
      } catch (err) {
        // 主动停止不是失败：不写消息，否则会话里会多出一句莫名其妙的报错
        if ((err as { code?: string })?.code === 'ABORTED') return;
        appendMessage(convKey, {
          id: uid(),
          role: 'assistant',
          content: sendFailureReply(content, err),
          createdAt: Date.now(),
          error: true,
        });
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setSending(false);
        if (taskId) setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status: 'done' } : t)));
      }
    },
    [appendMessage, config.chatModel, modelProfileId],
  );

  const send = useCallback(
    (text: string, agent?: string, systemPrompt?: string, attachments?: SendAttachment[]) => {
      const content = text.trim();
      if (!content || sending) return;

      const userMessage: ChatMessage = { id: uid(), role: 'user', content, createdAt: Date.now() };
      // 新会话的 key 在状态更新前确定，避免在 updater 内产生副作用
      const existingConv = activeKey ? conversations.find((c) => c.key === activeKey) : undefined;
      const convKey = existingConv ? existingConv.key : uid();
      const taskId = uid();
      // 续聊沿用会话原有人设；新会话用本次传入的
      const effAgent = existingConv?.agent ?? agent;
      const effPrompt = existingConv?.systemPrompt ?? systemPrompt;

      setTasks((prev) => [
        { id: taskId, title: content.length > 20 ? `${content.slice(0, 20)}…` : content, status: 'running', createdAt: Date.now() },
        ...prev,
      ]);

      if (existingConv) {
        appendMessage(convKey, userMessage);
      } else {
        const created: WorkbenchConversation = {
          key: convKey,
          label: content.length > 18 ? `${content.slice(0, 18)}…` : content,
          messages: capMessages([userMessage]),
          updatedAt: Date.now(),
          agent,
          systemPrompt,
        };
        setConversations((prev) => [created, ...prev]);
        setActiveKey(convKey);
      }
      void runTurn(convKey, content, effPrompt ?? systemPromptFor(effAgent), attachments, taskId);
    },
    [activeKey, appendMessage, conversations, runTurn, sending],
  );

  /** 停止生成：中止在飞请求，并把这轮任务标成结束（不能一直显示「进行中」） */
  const stop = useCallback((): void => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSending(false);
    setTasks((prev) => prev.map((t) => (t.status === 'running' ? { ...t, status: 'done' } : t)));
  }, []);

  /**
   * 重新生成 / 重试：删掉那条回复及其后的全部消息，用同一个提问重跑。
   * 只对「紧跟在用户提问之后的助手消息」生效 —— 别的形态（例如被裁剪过的历史）
   * 找不到对应提问就什么都不做，而不是凭空发一条空提示。
   */
  const rerun = useCallback(
    (messageId: string): void => {
      if (sending) return;
      const conv = conversations.find((c) => c.messages.some((m) => m.id === messageId));
      if (!conv) return;
      const idx = conv.messages.findIndex((m) => m.id === messageId);
      const prevMsg = idx > 0 ? conv.messages[idx - 1] : undefined;
      if (!prevMsg || prevMsg.role !== 'user') return;
      setConversations((prev) =>
        prev.map((c) =>
          c.key === conv.key
            ? { ...c, messages: c.messages.slice(0, idx), updatedAt: Date.now() }
            : c,
        ),
      );
      void runTurn(conv.key, prevMsg.content, conv.systemPrompt ?? systemPromptFor(conv.agent), undefined);
    },
    [conversations, runTurn, sending],
  );

  const clearFinished = useCallback(() => {
    setTasks((prev) => prev.filter((t) => t.status !== 'done'));
  }, []);

  const markTasksRead = useCallback(() => {
    const now = Date.now();
    setReadAt(now);
    try {
      localStorage.setItem('ai_task_read_at', String(now));
    } catch (err) {
      // 配额满时「标记已读」不该把整个回调炸掉：内存里的已读状态已经生效
      console.warn('[ChatStore] 已读标记写入失败', err);
    }
  }, []);

  const unreadDone = useMemo(
    () => tasks.filter((t) => t.status === 'done' && t.createdAt > readAt).length,
    [tasks, readAt],
  );

  const value = useMemo(
    () => ({
      conversations,
      activeConversation,
      activeKey,
      setActiveKey,
      createNew,
      remove,
      send,
      sending,
      stop,
      regenerate: rerun,
      retry: rerun,
      modelProfileId,
      setModelProfileId,
      tasks,
      clearFinished,
      unreadDone,
      markTasksRead,
    }),
    [conversations, activeConversation, activeKey, createNew, remove, send, sending, stop, rerun, modelProfileId, setModelProfileId, tasks, clearFinished, unreadDone, markTasksRead],
  );

  return <ChatStoreContext.Provider value={value}>{children}</ChatStoreContext.Provider>;
}

export function useChatStore(): ChatStoreValue {
  const context = useContext(ChatStoreContext);
  if (!context) throw new Error('useChatStore must be used within ChatStoreProvider');
  return context;
}
