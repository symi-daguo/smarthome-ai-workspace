import {
  AudioOutlined,
  CloudServerOutlined,
  PaperClipOutlined,
  PlusOutlined,
  ReloadOutlined,
  SendOutlined,
  StopOutlined,
  ThunderboltFilled,
} from '@ant-design/icons';
import { App as AntApp, Avatar, Button, Dropdown, Grid, Modal, Tooltip, Typography, Upload, theme, type MenuProps } from 'antd';
import { Bubble, Sender, type BubbleItemType } from '@ant-design/x';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';
import {
  ActivityAndPending,
  MetricRow,
  PrimaryEntries,
  PromptSuggestions,
  RecentPanels,
  WelcomeHeader,
  useDashboardSummary,
} from '../components/DashboardOverview';
import { useBranding } from '../lib/branding';
import { api } from '../lib/api';
import { effectivePermissions, ROUTE_PERMISSIONS } from '../lib/permissions';
import { useAuth } from '../store/AuthContext';
import { useChatStore } from '../store/ChatStore';
import { downloadMarkdown, downloadWord } from '../lib/mdExport';
import { useActiveConfig } from '../lib/configStore';
import { detectIntent } from '../lib/intent';
import { useSpeechInput } from '../hooks/useSpeechInput';

/** GET /api/llm/chat/options 的选项形状（只含安全字段，见后端 llm-options.ts） */
interface ChatModelOption {
  id: string;
  profileId: string | null;
  name: string;
  providerKey: string;
  model: string;
  scope: 'local' | 'cloud';
  source: 'db' | 'env' | 'profile';
  baseUrlHost: string;
}

const { Text, Title } = Typography;
const { useToken } = theme;

/**
 * 输入卡底部功能 chip：每个 chip 真实可点击，触发对应能力（避免装饰性死按钮）
 */
const INPUT_CHIPS: { key: 'attachment' | 'image' | 'video' | 'plan'; label: string; helper: string; route: string; needsAttachment?: boolean }[] = [
  { key: 'attachment', label: '上传附件', helper: '把图片/户型/对话纪要上传到资料库', route: '/content', needsAttachment: true },
  { key: 'image', label: '图生图', helper: '上传参考图后生图', route: '/image' },
  { key: 'video', label: '生视频', helper: '首帧图/纯文字生成短视频', route: '/video' },
  { key: 'plan', label: '生方案', helper: '9 页可编辑 PPT 智能方案', route: '/plan' },
];

/**
 * 键盘提示：欢迎态与会话态**共用同一句**（1.7.1）。
 *
 * 1.7.0 两种状态两套语义（欢迎态只认 Ctrl / ⌘ + Enter，会话态纯 Enter 发、
 * Ctrl / ⌘ + Enter 反而换行），提示文案也随之分裂 —— 同一个输入框像两个产品。
 */
const COMPOSER_HINT = 'Enter 发送 · Shift + Enter 换行 · Ctrl / ⌘ + Enter 也可发送';

/**
 * 能力状态条（宽屏一行铺满，窄屏自动换行）
 */

interface AttachmentItem {
  uid: string;
  name: string;
  size: number;
  kind: 'image' | 'file';
  dataUrl: string;
}

/**
 * 逐条回复的操作条：复制 / 下载 Markdown / 下载 Word。
 *
 * 只挂在 AI 回复上（见下方 bubbleRoles.ai.footer）——用户自己说的话没什么可导出的。
 * 复制必须带降级：非 HTTPS 或老浏览器里 navigator.clipboard 不可用，
 * 直接报"复制失败"等于让人自己去选文本。
 */
function ChatActions({ content }: { content: string }): ReactNode | null {
  const { message } = AntApp.useApp();
  const [copied, setCopied] = useState(false);

  if (!content.trim()) return null;

  const copy = async (): Promise<void> => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = content;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (ok) {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      } else {
        message.error('自动复制没成功，请手动选中后按 Cmd+C');
      }
    }
  };

  return (
    <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
      <Button size="small" type="text" onClick={() => void copy()} style={{ fontSize: 12 }}>
        {copied ? '已复制' : '复制'}
      </Button>
      <Button size="small" type="text" onClick={() => downloadMarkdown(content)} style={{ fontSize: 12 }}>
        下载 Markdown
      </Button>
      <Button size="small" type="text" onClick={() => downloadWord(content)} style={{ fontSize: 12 }}>
        下载 Word
      </Button>
    </div>
  );
}

export function Dashboard(): ReactNode {
  const branding = useBranding();
  const { message } = AntApp.useApp();
  const { token } = useToken();
  const { user } = useAuth();
  /**
   * 「更多板块」与侧栏用**同一张权限表**（ROUTE_PERMISSIONS）裁剪（1.6.1）。
   *
   * 以前这 8 张卡是写死渲染的：只读成员或销售点进去直接被路由守卫送到 /forbidden，
   * 或者进页面后一保存就 403 —— 卡片看起来能点，实际是陷阱。
   * 与侧栏一致：没有权限的入口**不渲染**，不做「置灰但可点」。
   */
  const granted = useMemo<Set<string>>(() => effectivePermissions(user), [user]);
  /**
   * 输入区功能 chip 同样按权限裁剪（1.6.3）。
   *
   * 这四个 chip 一共把你送进 /content、/image、/video、/plan：只读账号四个都点不得，
   * 以前照常渲染、点一下就被路由守卫送到 /forbidden。与侧栏同一张 ROUTE_PERMISSIONS 表，
   * 没权限的 chip 直接不渲染（留一个空的 chip 位反而是新的困惑）。
   */
  const inputChips = useMemo(
    () => INPUT_CHIPS.filter((chip) => {
      const perm = ROUTE_PERMISSIONS[chip.route];
      return !perm || granted.has(perm);
    }),
    [granted],
  );
  /** 对话就是一次内容生成：没有 content:generate 时输入区直接禁用（1.6.4），不发必然 403 的请求 */
  const canGenerate = granted.has('content:generate');
  const screens = Grid.useBreakpoint();
  const isWide = screens.md ?? false;
  const navigate = useNavigate();

  // 首页概览数据：一条聚合请求，服务端按权限裁剪（无权限区块为 null）
  const { summary, loading: summaryLoading, error: summaryError, reload: reloadSummary } = useDashboardSummary();

  const { activeConversation, setActiveKey, sending, createNew, send, stop, regenerate, retry, modelProfileId, setModelProfileId } = useChatStore();
  const { refresh: refreshConfig } = useActiveConfig();
  const location = useLocation();
  const [input, setInput] = useState('');
  // 意图建议：命中「要去某个板块」的关键词时给一条可点提示；不自动跳转、不劫持对话
  const intent = useMemo(() => detectIntent(input), [input]);
  const [intentDismissed, setIntentDismissed] = useState('');
  const suggest = intent && intent.key !== 'chat' && intent.label !== intentDismissed ? intent : null;
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [attachmentPreview, setAttachmentPreview] = useState<AttachmentItem | null>(null);
  const agentRef = useRef<string | undefined>(undefined);
  const promptRef = useRef<string | undefined>(undefined);
  const [agentName, setAgentName] = useState<string | undefined>();

  /**
   * 可选模型（1.7.0）。
   *
   * 用 `/api/llm/chat/options`（登录 + content:generate 即可读）而不是管理员接口：
   * 选模型是使用者的日常动作，不该要求管理员权限；那个接口还会带回配置细节，前台不需要。
   */
  const [modelOptions, setModelOptions] = useState<ChatModelOption[]>([]);
  const [modelCurrent, setModelCurrent] = useState<ChatModelOption | null>(null);
  useEffect(() => {
    if (!canGenerate) return;
    let alive = true;
    void api<{ current: ChatModelOption | null; options: ChatModelOption[] }>('/api/llm/chat/options')
      .then((r) => {
        if (!alive) return;
        setModelOptions(r.options ?? []);
        setModelCurrent(r.current ?? null);
      })
      .catch(() => {
        // 列表拿不到就退到「当前生效配置」的展示，不编造选项
        if (!alive) return;
        setModelOptions([]);
        setModelCurrent(null);
      });
    return () => {
      alive = false;
    };
  }, [canGenerate]);

  // 选中的方案可能已被删除：找不到就回落到「当前生效配置」，不显示一个不存在的名字
  const pickedOption = modelProfileId ? modelOptions.find((o) => o.profileId === modelProfileId) ?? null : null;
  const shownModel = pickedOption ?? modelCurrent;
  const modelLabel = shownModel ? `${shownModel.name} · ${shownModel.model}` : '未配置';
  const noModelConfigured = modelOptions.length === 0;

  /** 语音输入：浏览器识别，不上传音频、不落盘（见 hooks/useSpeechInput.ts） */
  const speech = useSpeechInput({
    onText: (text) => setInput((prev) => (prev.trim() ? `${prev.trimEnd()} ${text}` : text)),
    onError: (msg) => message.warning(msg),
  });

  // 智能体市场点击卡片进入：携带智能体名（自建智能体另带人设提示词），首条消息归属该智能体
  // 百宝箱工具卡进入：携带预填提示词
  useEffect(() => {
    const st = location.state as { agent?: string; prompt?: string; systemPrompt?: string } | null;
    if (st?.agent) {
      agentRef.current = st.agent;
      promptRef.current = st.systemPrompt;
      setAgentName(st.agent);
    }
    if (st?.prompt) setInput(st.prompt);
  }, [location.state]);

  const messages = activeConversation?.messages ?? [];
  const isChatting = messages.length > 0;
  const currentAgent = activeConversation?.agent ?? agentName;

  // 流式宽度：内容区随视口铺满（4K 同样拉宽不留大片空白），可读性由气泡/卡片自身限宽保证
  const contentMaxWidth = '100%';

  const bubbleItems = useMemo<BubbleItemType[]>(() => {
    const list: BubbleItemType[] = messages.map((m) => ({
      key: m.id,
      role: m.role === 'user' ? 'user' : 'ai',
      // 操作条只挂在 AI 回复下：用户自己说的话没什么可导出的。
      // （不用 Bubble 的 footer 槽——它的类型不接受这个签名，直接包进 content 更省）
      content: m.role === 'user'
        ? m.content
        : (
          <>
            {m.content}
            <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', marginTop: 4 }}>
              <ChatActions content={m.content} />
              {m.error ? (
                // 失败提示给「重试」：同一句提问重跑，不用重新打一遍
                <Button size="small" type="link" icon={<ReloadOutlined />} onClick={() => retry(m.id)} disabled={sending}>
                  重试
                </Button>
              ) : (
                <Button size="small" type="link" icon={<ReloadOutlined />} onClick={() => regenerate(m.id)} disabled={sending}>
                  重新生成
                </Button>
              )}
            </div>
          </>
        ),
    }));
    if (sending) {
      list.push({ key: 'pending', role: 'ai', content: '', loading: true });
    }
    return list;
  }, [messages, regenerate, retry, sending]);

  const bubbleRoles = useMemo(
    () => ({
      user: {
        placement: 'end' as const,
        avatar: (
          <Avatar size={32} style={{ background: token.colorPrimaryBg, color: token.colorPrimary }}>
            {(user?.displayName ?? 'U').slice(0, 1)}
          </Avatar>
        ),
        style: { background: token.colorPrimary, color: token.colorTextLightSolid, border: 'none', maxWidth: 'min(62%, 680px)' },
      },
      ai: {
        placement: 'start' as const,
        avatar: <BrandMark size={32} logoUrl={branding.logoUrl} />,
        style: {
          maxWidth: 'min(62%, 680px)',
          background: token.colorBgContainer,
          border: `1px solid ${token.colorBorderSecondary}`,
          boxShadow: token.boxShadowTertiary,
        },
      },
    }),
    [token.colorPrimary, token.colorPrimaryBg, token.colorBgContainer, token.colorBorderSecondary, token.boxShadowTertiary, user?.displayName],
  );

  const handleSubmit = (value: string): void => {
    const content = value.trim();
    if (!content || sending) return;
    /**
     * 没有 content:generate 就没必要发出去（1.6.4）。
     *
     * 输入框与发送按钮在无权限时已经禁用，这里再兜一层：示例 chip、意图提示等
     * 入口也可能把内容送进来，发出去的结果必然是 403 —— 用户看到一条报错，
     * 还会以为是自己写错了。直接给出可执行的一句话（找管理员开通）。
     */
    if (!canGenerate) {
      message.warning('当前角色没有内容生成权限，请联系管理员开通');
      return;
    }
    // 发送时就把麦克风停掉：识别还在跑的话，下一段话会落进已经清空的输入框
    speech.stop();
    // 附件以摘要形式追加到提示词中，模型可参考（图片用 <img src> data URL）
    // 附件内容随请求上行给模型（后端按图片/文本类分别处理），
    // 这里不再拼「文件名(类型,大小)」的假摘要——那只会让模型以为自己看过附件
    const promptWithAttachments = content;
    send(promptWithAttachments, agentRef.current, promptRef.current, attachments);
    agentRef.current = undefined;
    promptRef.current = undefined;
    setInput('');
    setAttachments([]);
    // 模型方案若有变化，刷新活动配置展示
    void refreshConfig();
  };

  /**
   * 输入区键盘语义（1.7.1 统一，欢迎态与会话态共用这一个处理函数）。
   *
   * Enter 发送、Shift + Enter 换行、Ctrl / ⌘ + Enter 也发送（别名）。
   * 用**捕获阶段**并 stopPropagation：Sender 自己也会按 Enter 提交一次，
   * 一次按键发出两条消息（state 异步，handleSubmit 里的 sending 守卫拦不住）。
   */
  const onComposerKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    // 中文输入法选词时的 Enter 是「确认候选词」，不能当发送（keyCode 229 是老浏览器兜底）
    const native = e.nativeEvent as { isComposing?: boolean };
    if (native.isComposing || e.keyCode === 229) return;
    // 只处理输入框自己的按键：底部功能 chip 也用 Enter 激活，不能被这里劫走
    if ((e.target as HTMLElement).tagName !== 'TEXTAREA') return;
    if (e.key !== 'Enter' || e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (!sending) handleSubmit(input);
  };

  /**
   * Esc 停止生成（1.7.1）。
   *
   * 会话态输入框可能已经失焦（用户在看回复），只挂在输入区的 Esc 等于没生效；
   * 全局监听才能做到两种状态一致。弹窗自己要用 Esc 关闭时不抢（附件预览）。
   */
  useEffect(() => {
    if (!sending) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('.ant-modal-wrap')) return;
      stop();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sending, stop]);

  /** 读取文件为 dataURL（≤4MB，仅类型白名单；大文件走产物库/产品中心更合适） */
  const readFile = (file: File): Promise<AttachmentItem> =>
    new Promise((resolve, reject) => {
      if (file.size > 4 * 1024 * 1024) {
        reject(new Error('附件单文件 ≤4MB；大文件请到「内容提取」上传'));
        return;
      }
      if (!/^image\/(png|jpe?g|webp|gif)$|^text\/|^application\/(pdf|json|zip)$/.test(file.type)) {
        reject(new Error('不支持的附件类型'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () =>
        resolve({
          uid: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          name: file.name,
          size: file.size,
          kind: file.type.startsWith('image/') ? 'image' : 'file',
          dataUrl: String(reader.result),
        });
      reader.onerror = () => reject(new Error('读取失败'));
      reader.readAsDataURL(file);
    });

  const onUpload = useCallback(
    async (file: File) => {
      try {
        const item = await readFile(file);
        setAttachments((prev) => [...prev, item]);
        if (item.kind === 'image') setAttachmentPreview(item);
        return false; // 阻止 antd Upload 默认上传
      } catch (e) {
        message.error((e as Error).message);
        return false;
      }
    },
    [message],
  );

  const removeAttachment = (uid: string): void => {
    setAttachments((prev) => prev.filter((a) => a.uid !== uid));
  };

  /** chip 点击：图片/视频/方案直接跳到对应能力页，上传附件打开「内容提取」 */
  const onChipClick = (key: 'attachment' | 'image' | 'video' | 'plan'): void => {
    if (key === 'attachment') {
      message.info('已为您打开「内容提取」上传资料，提取后可同步到产品中心', 2);
      navigate('/content');
      return;
    }
    const route = INPUT_CHIPS.find((c) => c.key === key)?.route ?? '/';
    message.info(`已为你打开「${INPUT_CHIPS.find((c) => c.key === key)?.label}」`, 1.5);
    navigate(route);
  };

  /**
   * 输入区模型下拉（1.7.0）：按「云端 / 本地」分组列出可选方案。
   *
   * 以前这里只有一行「当前：…」+「去配置」，换模型必须去模型配置页，而且改的是
   * **全店生效**的配置。现在选中的只写进本机偏好，随下一次请求带 `profileId`，
   * 后端按该方案跑**本次请求**，不动全局配置。
   */
  const modelMenuItems = useMemo<NonNullable<MenuProps['items']>>(() => {
    const groupOf = (scope: 'local' | 'cloud', labelText: string) => {
      const children = modelOptions.filter((o) => o.scope === scope);
      if (!children.length) return null;
      return {
        type: 'group' as const,
        key: `group-${scope}`,
        label: labelText,
        children: children.map((o) => ({
          key: o.id,
          label: (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxWidth: 280 }}>
              <span style={{ fontSize: 13 }}>
                {o.name} · {o.model}
              </span>
              <span style={{ fontSize: 11, color: token.colorTextTertiary }}>
                {o.providerKey} · {o.baseUrlHost}
                {o.scope === 'local' ? ' · 本地' : ''}
              </span>
            </div>
          ),
          onClick: () => {
            setModelProfileId(o.profileId);
            message.success(o.profileId ? `本次对话使用「${o.name}」` : '已改为跟随当前生效配置');
          },
        })),
      };
    };
    const items: NonNullable<MenuProps['items']> = [];
    const cloud = groupOf('cloud', '云端模型');
    const local = groupOf('local', '本地模型');
    if (cloud) items.push(cloud);
    if (local) items.push(local);
    if (!items.length) items.push({ key: 'empty', label: '还没有可用的模型配置', disabled: true });
    items.push({ type: 'divider', key: 'divider' });
    items.push({
      key: 'follow',
      label: '跟随当前生效配置',
      disabled: !modelProfileId,
      onClick: () => {
        setModelProfileId(null);
        message.success('已改为跟随当前生效配置');
      },
    });
    items.push({
      key: 'config',
      label: '管理模型配置',
      icon: <CloudServerOutlined />,
      onClick: () => navigate('/model-config'),
    });
    return items;
  }, [modelOptions, modelProfileId, navigate, setModelProfileId, message, token.colorTextTertiary]);

  return (
    <div style={{ minHeight: 'calc(100dvh - var(--app-header-height))', display: 'flex', flexDirection: 'column', background: token.colorBgLayout, position: 'relative' }}>
      <div style={{ flex: 1, overflowY: 'auto', position: 'relative' }}>
        <div style={{ maxWidth: contentMaxWidth, width: '100%', margin: '0 auto', padding: isChatting ? (isWide ? '24px 24px 16px' : '16px') : isWide ? '24px 24px 16px' : '16px' }}>
          {isChatting ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                {/* 对话态下欢迎区的 h1 不渲染，这里补一个（视觉仍是 15px 的小标题），保证每页恰好一个 h1 */}
                <Title level={1} style={{ fontSize: 15, margin: 0 }}>{currentAgent ?? '智居助手 · 通用对话'}</Title>
                {/*
                 * 新对话（1.7.2）：侧栏那两张彩色大卡已经删掉，聊天重置动作留在聊天区 ——
                 * 中性小按钮 + 图标，aria / title 都是「新对话」，不做彩色大卡、不占侧栏首屏。
                 */}
                <Button
                  size="small"
                  icon={<PlusOutlined />}
                  aria-label="新对话"
                  title="新对话（回到欢迎页，历史对话仍在侧栏）"
                  onClick={() => setActiveKey(null)}
                >
                  新对话
                </Button>
              </div>
              <Bubble.List items={bubbleItems} autoScroll style={{ maxWidth: '100%' }} role={bubbleRoles} />
            </>
          ) : (
            <>
              {/* 欢迎区 + 关键指标：数字来自 /api/dashboard/summary（与列表页同口径） */}
              <WelcomeHeader summary={summary} loading={summaryLoading} onRefresh={reloadSummary} />
              <MetricRow summary={summary} loading={summaryLoading} />

              {/*
               * 大输入卡：附件 + 文本 + 模型方案 + 发送。
               * 这是工作台与模型对话的通道 —— 门店在这里提需求、传户型图、接方案，
               * 是「每条业务线都能自己走完」的起点，不能收起来。
               */}
              <div
                style={{
                  background: token.colorBgContainer,
                  borderRadius: 12,
                  border: `1px solid ${token.colorBorderSecondary}`,
                  boxShadow: token.boxShadowSecondary,
                  padding: attachments.length ? '14px 16px 10px' : isWide ? '22px 28px 14px' : '14px 16px 10px',
                  marginBottom: 12,
                }}
              >
                {attachments.length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                    {attachments.map((a) => (
                      <div
                        key={a.uid}
                        style={{
                          position: 'relative',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '4px 8px 4px 4px',
                          background: token.colorFillTertiary,
                          borderRadius: 8,
                          fontSize: 12,
                        }}
                      >
                        {a.kind === 'image' ? (
                          <img
                            src={a.dataUrl}
                            alt={a.name}
                            onClick={() => setAttachmentPreview(a)}
                            style={{ width: 28, height: 28, objectFit: 'cover', borderRadius: 4, cursor: 'pointer' }}
                          />
                        ) : (
                          <PaperClipOutlined style={{ color: token.colorTextSecondary }} />
                        )}
                        <span style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</span>
                        <Button type="text" size="small" onClick={() => removeAttachment(a.uid)} style={{ padding: '0 4px', height: 20 }}>
                          ×
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : null}

{suggest ? (
                  <div
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
                      marginBottom: 8, padding: '6px 12px', borderRadius: 10,
                      background: token.colorPrimaryBg, fontSize: 12.5,
                    }}
                  >
                    <ThunderboltFilled style={{ color: token.colorPrimary }} />
                    <span>
                      识别到你要做「{suggest.label}」
                      <Text type="secondary" style={{ marginInlineStart: 6 }}>（命中「{suggest.hit}」）</Text>
                    </span>
                    <Button
                      size="small"
                      type="primary"
                      onClick={() => { navigate(suggest.route); setInput(''); }}
                    >
                      前往{suggest.label}
                    </Button>
                    <Button size="small" type="text" onClick={() => setIntentDismissed(suggest.label)}>
                      不用，直接对话
                    </Button>
                  </div>
                ) : null}

                <Tooltip
                  title={canGenerate ? undefined : '当前角色没有内容生成权限，请联系管理员开通'}
                  placement="topLeft"
                >
                  <div
                    // 键盘语义由 onComposerKeyDown 统一处理（Enter 发送 / Shift+Enter 换行），
                    // 这里不再单独写一套 Ctrl / ⌘ + Enter —— 两处各写一遍必然长歪（1.7.1）。
                    onKeyDownCapture={onComposerKeyDown}
                  >
                <Sender
                  value={input}
                  onChange={setInput}
                  onSubmit={handleSubmit}
                  loading={sending}
                  disabled={!canGenerate}
                  placeholder={canGenerate
                    ? '描述你想做的内容…例如：给 140㎡ 为一套三居室做全屋智能方案'
                    : '当前角色没有内容生成权限，请联系管理员开通'}
                  suffix={false}
                  header={
                    // Sender 的 header 走自定义节点，不会套 antd 的 header 容器内边距，
                    // 这里补上与输入区/底部一致的 paddingSM，「当前模型」才不会被卡片边框切到。
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', padding: '4px 12px' }}>
                      {/* 1.6.4：390 宽下模型胶囊会把「添加附件」挤到重叠（gap 实测 -31px）。
                          左块 flex:1 + minWidth:0，按钮 minWidth:0 且文字省略，右侧 flex:none ——
                          模型名再长也只是省略，不会盖住附件按钮。 */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: '1 1 0' }}>
                        <span style={{ fontSize: 12, color: token.colorTextTertiary, whiteSpace: 'nowrap' }}>当前模型</span>
                        <Dropdown menu={{ items: modelMenuItems }} placement="bottomLeft" trigger={['click']}>
                          <Button
                            size="small"
                            type="text"
                            // 390 宽下这行文字会被省略，title 让人能悬停看全名（不改布局）
                            title={modelLabel}
                            onClick={() => {
                              // 一条配置都没有时，点胶囊就是去配置 —— 别让下拉里只有一句「暂无」
                              if (noModelConfigured) navigate('/model-config');
                            }}
                            style={{
                              padding: '2px 10px',
                              height: 24,
                              fontSize: 12,
                              color: token.colorTextSecondary,
                              background: token.colorFillQuaternary,
                              border: `1px solid ${token.colorBorderSecondary}`,
                              borderRadius: 999,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              maxWidth: '100%',
                              minWidth: 0,
                              overflow: 'hidden',
                            }}
                          >
                            <CloudServerOutlined style={{ fontSize: 12, flex: 'none', color: shownModel ? token.colorPrimary : token.colorWarning }} />
                            <span style={{ flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: shownModel ? token.colorText : token.colorWarning }}>
                              {modelLabel}
                            </span>
                          </Button>
                        </Dropdown>
                        {noModelConfigured ? (
                          <a style={{ fontSize: 12, whiteSpace: 'nowrap' }} onClick={() => navigate('/model-config')}>
                            去配置
                          </a>
                        ) : null}
                      </div>
                      <span style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                        {speech.supported ? (
                          <Tooltip title={speech.listening ? '停止语音输入' : '语音输入（浏览器识别，不上传音频）'}>
                            <Button
                              type="text"
                              size="small"
                              icon={<AudioOutlined />}
                              onClick={speech.toggle}
                              aria-label="语音输入"
                              aria-pressed={speech.listening}
                              style={{ color: speech.listening ? token.colorError : undefined }}
                            />
                          </Tooltip>
                        ) : null}
                        <Upload
                          beforeUpload={onUpload}
                          showUploadList={false}
                          accept="image/*,text/*,.pdf,.json,.zip"
                        >
                          <Button type="text" size="small" icon={<PaperClipOutlined />} style={{ whiteSpace: 'nowrap' }}>
                            添加附件
                          </Button>
                        </Upload>
                      </span>
                    </div>
                  }
                  footer={
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', paddingTop: 8 }}>
                      {inputChips.map((chip) => (
                        <span
                          key={chip.key}
                          role="button"
                          tabIndex={0}
                          onClick={() => onChipClick(chip.key)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onChipClick(chip.key);
                            }
                          }}
                          title={chip.helper}
                          style={{
                            fontSize: 12,
                            padding: '3px 12px',
                            borderRadius: 9999,
                            background: token.colorFillTertiary,
                            color: token.colorTextSecondary,
                            cursor: 'pointer',
                            userSelect: 'none',
                          }}
                        >
                          {chip.label}
                        </span>
                      ))}
                      <div style={{ flex: 1 }} />
                      {/* 键盘提示：与会话态同一句文案（COMPOSER_HINT） */}
                      <Text type="secondary" style={{ fontSize: 12, lineHeight: 1.4 }}>{COMPOSER_HINT}</Text>
                      <Button
                        shape="circle"
                        type="primary"
                        icon={sending ? <StopOutlined /> : <SendOutlined />}
                        // 发送中同一个位置变成「停止」（1.7.0）：真中止请求，不是只改界面
                        onClick={() => (sending ? stop() : handleSubmit(input))}
                        disabled={sending ? false : !input.trim() || !canGenerate}
                        title={sending ? '停止生成（Esc）' : '发送（Enter）'}
                        aria-label={sending ? '停止生成' : '发送'}
                        style={sending
                          ? {
                            background: token.colorError,
                            color: token.colorTextLightSolid,
                            border: 'none',
                            boxShadow: 'none',
                          }
                          : canGenerate
                            ? {
                              background: token.colorPrimary,
                              color: token.colorTextLightSolid,
                              border: 'none',
                              boxShadow: 'none',
                            }
                            : {
                            /**
                             * 1.6.5：没有 content:generate 时不能还是品牌渐变。
                             *
                             * 圆钮已 disabled，但内联的 `background: 主色` 会盖掉 antd 的
                             * 禁用底色，看起来仍是「一个能点的彩色按钮」（只是点不动）——
                             * 禁用态必须是中性填充 + 降透明度 + not-allowed，明暗主题都从 token 取色。
                             */
                              background: token.colorFillSecondary,
                              color: token.colorTextDisabled,
                              border: 'none',
                              boxShadow: 'none',
                              opacity: 0.65,
                              cursor: 'not-allowed',
                            }}
                      />
                    </div>
                  }
                />
                  </div>
                </Tooltip>
              </div>

              <Modal
                title={attachmentPreview?.name ?? ''}
                open={!!attachmentPreview && attachmentPreview.kind === 'image'}
                onCancel={() => setAttachmentPreview(null)}
                footer={<Button type="primary" onClick={() => setAttachmentPreview(null)}>返回编辑</Button>}
                width={720}
                destroyOnHidden
              >
                {attachmentPreview ? (
                  <img src={attachmentPreview.dataUrl} alt={attachmentPreview.name} style={{ width: '100%', borderRadius: 12 }} />
                ) : null}
              </Modal>

              {/* 能力状态条：每个标签可点击进入对应能力页 */}
              {/*
               * 1.7.6：删掉「能力标签条」与「更多板块」卡片墙。
               *
               * 两组内容都与左侧菜单、输入区 chip 重复：同一入口在首屏出现三次，
               * 用户要分辨「哪个才是真的入口」。现在首屏只留三段 ——
               * 真实指标、对话输入、最近方案/报价与待办；完整板块导航交给侧栏。
               */}
              <PromptSuggestions onPick={handleSubmit} />
              <PrimaryEntries />
              <RecentPanels summary={summary} loading={summaryLoading} error={summaryError} onRetry={reloadSummary} />
              <ActivityAndPending summary={summary} loading={summaryLoading} />
            </>
          )}
        </div>
      </div>

      {isChatting ? (
        <footer
          style={{
            flex: 'none',
            padding: isWide ? '8px 24px 20px' : '8px 16px 16px',
            background: token.colorBgLayout,
          }}
        >
          <div style={{ maxWidth: '100%', margin: '0 auto' }}>
            {suggest ? (
              <div
                style={{
                  display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
                  marginBottom: 8, padding: '6px 12px', borderRadius: 10,
                  background: token.colorPrimaryBg, fontSize: 12.5,
                }}
              >
                <ThunderboltFilled style={{ color: token.colorPrimary }} />
                <span>
                  识别到你要做「{suggest.label}」
                  <Text type="secondary" style={{ marginInlineStart: 6 }}>（命中「{suggest.hit}」）</Text>
                </span>
                <Button
                  size="small"
                  type="primary"
                  onClick={() => { navigate(suggest.route); setInput(''); }}
                >
                  前往{suggest.label}
                </Button>
                <Button size="small" type="text" onClick={() => setIntentDismissed(suggest.label)}>
                  不用，直接对话
                </Button>
              </div>
            ) : null}

            <div onKeyDownCapture={onComposerKeyDown}>
              <Sender
                value={input}
                onChange={setInput}
                onSubmit={handleSubmit}
                loading={sending}
                placeholder="描述你的需求，例如：为 120㎡ 三居生成一套无主灯设计方案"
                /**
                 * 会话态也必须有停止按钮（1.7.1）。
                 *
                 * 1.7.0 只有欢迎态的圆钮能停止；会话态正在生成时只是 Sender 自带的
                 * loading 圆钮 —— 点它虽然会触发 onCancel，但既没有可读名称，
                 * 也没有任何提示能让人知道「点这里能停」，用户只能干等。
                 * 这里显式换成带文字的停止按钮：aria / title 都是「停止生成」，
                 * 点击走 ChatStore.stop() 真 abort（不写失败消息）。
                 */
                suffix={sending ? (
                  <Button
                    type="primary"
                    danger
                    icon={<StopOutlined />}
                    onClick={stop}
                    title="停止生成（Esc）"
                    aria-label="停止生成"
                    style={{ height: 32, borderRadius: 9999 }}
                  >
                    停止生成
                  </Button>
                ) : undefined}
                footer={
                  <div style={{ paddingTop: 6, textAlign: 'right' }}>
                    <Text type="secondary" style={{ fontSize: 12 }}>{COMPOSER_HINT}</Text>
                  </div>
                }
              />
            </div>
          </div>
        </footer>
      ) : (
        <div style={{ textAlign: 'center', padding: '0 0 16px', position: 'relative' }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            资料、产品与情报都在这里沉淀 ·{' '}
            <a
              onClick={() => {
                createNew();
                setActiveKey(null);
              }}
            >
              查看历史对话
            </a>
          </Text>
        </div>
      )}
    </div>
  );
}
