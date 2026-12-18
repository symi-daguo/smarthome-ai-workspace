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
import { App as AntApp, Avatar, Button, Dropdown, Modal, Tooltip, Typography, Upload, theme as antdTheme, type MenuProps } from 'antd';
import { Bubble, Sender, type BubbleItemType } from '@ant-design/x';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { BrandMark } from '../BrandMark';
import { useBranding } from '../../lib/branding';
import { api } from '../../lib/api';
import { downloadMarkdown, downloadWord } from '../../lib/mdExport';
import { detectIntent } from '../../lib/intent';
import { useSpeechInput } from '../../hooks/useSpeechInput';
import { useActiveConfig } from '../../lib/configStore';
import { useAuth } from '../../store/AuthContext';
import { useChatStore } from '../../store/ChatStore';
import { effectivePermissions, ROUTE_PERMISSIONS } from '../../lib/permissions';

const { Text, Title } = Typography;
const { useToken } = antdTheme;

/** GET /api/llm/chat/options 的选项形状（只含安全字段） */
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

const INPUT_CHIPS: { key: 'attachment' | 'image' | 'video' | 'plan'; label: string; helper: string; route: string }[] = [
  { key: 'attachment', label: '上传附件', helper: '把图片/户型/对话纪要上传到资料库', route: '/content' },
  { key: 'image', label: '图生图', helper: '上传参考图后生图', route: '/image' },
  { key: 'video', label: '生视频', helper: '首帧图/纯文字生成短视频', route: '/video' },
  { key: 'plan', label: '生方案', helper: '9 页可编辑 PPT 智能方案', route: '/plan' },
];

const COMPOSER_HINT = 'Enter 发送 · Shift + Enter 换行';

const QUICK_PROMPTS = [
  { key: 'todo', label: '今天先做哪几件事', prompt: '根据我今天的待办和客户阶段，帮我排一下今天最该先做的三件事' },
  { key: 'quote', label: '催一下报价', prompt: '帮我写一条催客户确认报价的微信，语气客气但不失推进力' },
  { key: 'plan', label: '补一份方案', prompt: '给一位 140㎡ 三居客户做一份全屋智能方案大纲' },
];

interface AttachmentItem {
  uid: string;
  name: string;
  size: number;
  kind: 'image' | 'file';
  dataUrl: string;
}

/** 逐条回复的操作条：复制 / 下载 Markdown / 下载 Word（只挂 AI 回复） */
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
    <div style={{ display: 'flex', gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
      <Button size="small" type="text" onClick={() => void copy()} style={{ fontSize: 12 }}>{copied ? '已复制' : '复制'}</Button>
      <Button size="small" type="text" onClick={() => downloadMarkdown(content)} style={{ fontSize: 12 }}>Markdown</Button>
      <Button size="small" type="text" onClick={() => downloadWord(content)} style={{ fontSize: 12 }}>Word</Button>
    </div>
  );
}

/**
 * 右侧 AI 助手（1.7.13）。
 *
 * 从原来的「整页对话」收进作战台右栏：对话能力一个不减（模型切换、附件、语音、
 * 意图识别、停止/重试/重新生成），只是不再和 KPI、地图抢首屏。
 * 窄屏时这一栏落到地图下方，输入区仍然常驻可见。
 */
export function AssistantPanel(): ReactNode {
  const branding = useBranding();
  const { message } = AntApp.useApp();
  const { token } = useToken();
  const { user } = useAuth();
  const navigate = useNavigate();
  const granted = useMemo<Set<string>>(() => effectivePermissions(user), [user]);
  const canGenerate = granted.has('content:generate');
  const inputChips = useMemo(
    () => INPUT_CHIPS.filter((chip) => {
      const perm = ROUTE_PERMISSIONS[chip.route];
      return !perm || granted.has(perm);
    }),
    [granted],
  );

  const { activeConversation, setActiveKey, sending, send, stop, regenerate, retry, modelProfileId, setModelProfileId } = useChatStore();
  const { refresh: refreshConfig } = useActiveConfig();
  const [input, setInput] = useState('');
  const intent = useMemo(() => detectIntent(input), [input]);
  const [intentDismissed, setIntentDismissed] = useState('');
  const suggest = intent && intent.key !== 'chat' && intent.label !== intentDismissed ? intent : null;
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [attachmentPreview, setAttachmentPreview] = useState<AttachmentItem | null>(null);
  const agentRef = useRef<string | undefined>(undefined);
  const promptRef = useRef<string | undefined>(undefined);
  const [modelOptions, setModelOptions] = useState<ChatModelOption[]>([]);
  const [modelCurrent, setModelCurrent] = useState<ChatModelOption | null>(null);
  const [modelLoading, setModelLoading] = useState(false);

  useEffect(() => {
    if (!canGenerate) return undefined;
    let alive = true;
    setModelLoading(true);
    void api<{ current: ChatModelOption | null; options: ChatModelOption[] }>('/api/llm/chat/options')
      .then((r) => {
        if (!alive) return;
        setModelOptions(r.options ?? []);
        setModelCurrent(r.current ?? null);
      })
      .catch(() => {
        if (!alive) return;
        setModelOptions([]);
        setModelCurrent(null);
      })
      .finally(() => {
        if (alive) setModelLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [canGenerate]);

  const pickedOption = modelProfileId ? modelOptions.find((o) => o.profileId === modelProfileId) ?? null : null;
  const shownModel = pickedOption ?? modelCurrent;
  const modelLabel = shownModel ? `${shownModel.name} · ${shownModel.model}` : '未配置';
  const noModelConfigured = modelOptions.length === 0;

  const speech = useSpeechInput({
    onText: (text) => setInput((prev) => (prev.trim() ? `${prev.trimEnd()} ${text}` : text)),
    onError: (msg) => message.warning(msg),
  });

  const messages = activeConversation?.messages ?? [];
  const isChatting = messages.length > 0;
  const currentAgent = activeConversation?.agent;

  const bubbleItems = useMemo<BubbleItemType[]>(() => {
    const list: BubbleItemType[] = messages.map((m) => ({
      key: m.id,
      role: m.role === 'user' ? 'user' : 'ai',
      content: m.role === 'user'
        ? m.content
        : (
          <>
            {m.content}
            <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', marginTop: 4 }}>
              <ChatActions content={m.content} />
              {m.error ? (
                <Button size="small" type="link" icon={<ReloadOutlined />} onClick={() => retry(m.id)} disabled={sending}>重试</Button>
              ) : (
                <Button size="small" type="link" icon={<ReloadOutlined />} onClick={() => regenerate(m.id)} disabled={sending}>重新生成</Button>
              )}
            </div>
          </>
        ),
    }));
    if (sending) list.push({ key: 'pending', role: 'ai', content: '', loading: true });
    return list;
  }, [messages, regenerate, retry, sending]);

  const bubbleRoles = useMemo(
    () => ({
      user: {
        placement: 'end' as const,
        avatar: (
          <Avatar size={28} style={{ background: token.colorPrimaryBg, color: token.colorPrimary }}>
            {(user?.displayName ?? 'U').slice(0, 1)}
          </Avatar>
        ),
        style: { background: token.colorPrimary, color: token.colorTextLightSolid, border: 'none', maxWidth: '86%', fontSize: 13 },
      },
      ai: {
        placement: 'start' as const,
        avatar: <BrandMark size={28} logoUrl={branding.logoUrl} />,
        style: {
          maxWidth: '86%',
          background: token.colorBgContainer,
          border: `1px solid ${token.colorBorderSecondary}`,
          boxShadow: token.boxShadowTertiary,
          fontSize: 13,
        },
      },
    }),
    [token.colorPrimary, token.colorPrimaryBg, token.colorBgContainer, token.colorBorderSecondary, token.boxShadowTertiary, user?.displayName, branding.logoUrl],
  );

  const handleSubmit = (value: string): void => {
    const content = value.trim();
    if (!content || sending) return;
    if (!canGenerate) {
      message.warning('当前角色没有内容生成权限，请联系管理员开通');
      return;
    }
    speech.stop();
    send(content, agentRef.current, promptRef.current, attachments);
    agentRef.current = undefined;
    promptRef.current = undefined;
    setInput('');
    setAttachments([]);
    void refreshConfig();
  };

  const onComposerKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    const native = e.nativeEvent as { isComposing?: boolean };
    if (native.isComposing || e.keyCode === 229) return;
    if ((e.target as HTMLElement).tagName !== 'TEXTAREA') return;
    if (e.key !== 'Enter' || e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (!sending) handleSubmit(input);
  };

  // Esc 停止生成（弹窗打开时不抢 Esc）
  useEffect(() => {
    if (!sending) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('.ant-modal-wrap')) return;
      stop();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sending, stop]);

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
      reader.onload = () => resolve({
        uid: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        name: file.name,
        size: file.size,
        kind: file.type.startsWith('image/') ? 'image' : 'file',
        dataUrl: String(reader.result),
      });
      reader.onerror = () => reject(new Error('读取失败'));
      reader.readAsDataURL(file);
    });

  const onUpload = useCallback(async (file: File) => {
    try {
      const item = await readFile(file);
      setAttachments((prev) => [...prev, item]);
      if (item.kind === 'image') setAttachmentPreview(item);
    } catch (e) {
      message.error((e as Error).message);
    }
    return false;
  }, [message]);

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
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxWidth: 260 }}>
              <span style={{ fontSize: 13 }}>{o.name} · {o.model}</span>
              <span style={{ fontSize: 11, color: token.colorTextTertiary }}>{o.providerKey} · {o.baseUrlHost}{o.scope === 'local' ? ' · 本地' : ''}</span>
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
    <section
      className="warroom-assistant"
      style={{
        background: token.colorBgContainer,
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: 12,
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        minHeight: 560,
        overflow: 'hidden',
      }}
    >
      <header style={{ padding: '12px 14px 8px', borderBottom: `1px solid ${token.colorBorderSecondary}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <BrandMark size={22} logoUrl={branding.logoUrl} />
          <Text strong style={{ fontSize: 14, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {currentAgent ?? 'AI 助手'}
          </Text>
          <Button size="small" icon={<PlusOutlined />} onClick={() => setActiveKey(null)} aria-label="新对话" title="新对话（历史对话仍在侧栏）">
            新对话
          </Button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, minWidth: 0 }}>
          <span style={{ fontSize: 12, color: token.colorTextTertiary, whiteSpace: 'nowrap' }}>当前模型</span>
          <Dropdown menu={{ items: modelMenuItems }} placement="bottomLeft" trigger={['click']}>
            <Button
              size="small"
              type="text"
              title={modelLabel}
              loading={modelLoading}
              onClick={() => {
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
                minWidth: 0,
                overflow: 'hidden',
              }}
            >
              <CloudServerOutlined style={{ fontSize: 12, flex: 'none', color: shownModel ? token.colorPrimary : token.colorWarning }} />
              <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: shownModel ? token.colorText : token.colorWarning }}>
                {modelLabel}
              </span>
            </Button>
          </Dropdown>
          {noModelConfigured ? <a style={{ fontSize: 12, whiteSpace: 'nowrap' }} onClick={() => navigate('/model-config')}>去配置</a> : null}
        </div>
      </header>

      <div style={{ flex: 1, minHeight: 160, overflowY: 'auto', padding: '12px 14px' }}>
        {isChatting ? (
          <Bubble.List items={bubbleItems} autoScroll style={{ maxWidth: '100%' }} role={bubbleRoles} />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div>
              <Title level={2} style={{ margin: 0, fontSize: 15 }}>今天要做什么？</Title>
              <Text type="secondary" style={{ fontSize: 12, lineHeight: 1.7 }}>
                可以直接问客户跟进、方案与报价的问题；需要产出内容时，我会带着上下文起草。
              </Text>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {QUICK_PROMPTS.map((p) => (
                <span
                  key={p.key}
                  role="button"
                  tabIndex={0}
                  onClick={() => setInput(p.prompt)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setInput(p.prompt);
                    }
                  }}
                  style={{
                    fontSize: 12,
                    padding: '4px 10px',
                    borderRadius: 999,
                    border: `1px solid ${token.colorBorderSecondary}`,
                    background: token.colorFillQuaternary,
                    color: token.colorTextSecondary,
                    cursor: 'pointer',
                  }}
                >
                  {p.label}
                </span>
              ))}
            </div>
            <Text type="secondary" style={{ fontSize: 11 }}>
              附件与语音只用于本次对话；文件不超过 4MB。
            </Text>
          </div>
        )}
      </div>

      <div style={{ borderTop: `1px solid ${token.colorBorderSecondary}`, padding: '8px 12px 10px' }}>
        {attachments.length > 0 ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
            {attachments.map((a) => (
              <span
                key={a.uid}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 6px', background: token.colorFillTertiary, borderRadius: 8, fontSize: 12 }}
              >
                {a.kind === 'image' ? (
                  <img src={a.dataUrl} alt={a.name} onClick={() => setAttachmentPreview(a)} style={{ width: 24, height: 24, objectFit: 'cover', borderRadius: 4, cursor: 'pointer' }} />
                ) : <PaperClipOutlined />}
                <span style={{ maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</span>
                <Button type="text" size="small" onClick={() => setAttachments((prev) => prev.filter((x) => x.uid !== a.uid))} style={{ padding: '0 2px', height: 18 }}>×</Button>
              </span>
            ))}
          </div>
        ) : null}

        {suggest ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6, padding: '5px 10px', borderRadius: 10, background: token.colorPrimaryBg, fontSize: 12 }}>
            <ThunderboltFilled style={{ color: token.colorPrimary }} />
            <span style={{ flex: 1, minWidth: 0 }}>识别到你要做「{suggest.label}」</span>
            <Button size="small" type="primary" onClick={() => { navigate(suggest.route); setInput(''); }}>前往</Button>
            <Button size="small" type="text" onClick={() => setIntentDismissed(suggest.label)}>继续对话</Button>
          </div>
        ) : null}

        <Tooltip title={canGenerate ? undefined : '当前角色没有内容生成权限，请联系管理员开通'}>
          <div onKeyDownCapture={onComposerKeyDown}>
            <Sender
              value={input}
              onChange={setInput}
              onSubmit={handleSubmit}
              loading={sending}
              disabled={!canGenerate}
              placeholder={canGenerate ? '问客户跟进、方案、报价…' : '当前角色没有内容生成权限'}
              header={(
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', padding: '2px 6px 0' }}>
                  {inputChips.map((chip) => (
                    <span
                      key={chip.key}
                      role="button"
                      tabIndex={0}
                      onClick={() => navigate(chip.route)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          navigate(chip.route);
                        }
                      }}
                      title={chip.helper}
                      style={{
                        fontSize: 11,
                        padding: '2px 9px',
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
                  <span style={{ flex: 1 }} />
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
                  <Upload beforeUpload={onUpload} showUploadList={false} accept="image/*,text/*,.pdf,.json,.zip">
                    <Button type="text" size="small" icon={<PaperClipOutlined />} aria-label="添加附件" />
                  </Upload>
                </div>
              )}
              footer={(
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 4 }}>
                  <Text type="secondary" style={{ fontSize: 11 }}>{COMPOSER_HINT}</Text>
                  <span style={{ flex: 1 }} />
                  <Button
                    shape="circle"
                    type="primary"
                    icon={sending ? <StopOutlined /> : <SendOutlined />}
                    onClick={() => (sending ? stop() : handleSubmit(input))}
                    disabled={sending ? false : !input.trim() || !canGenerate}
                    title={sending ? '停止生成（Esc）' : '发送（Enter）'}
                    aria-label={sending ? '停止生成' : '发送'}
                    style={sending
                      ? { background: token.colorError, color: token.colorTextLightSolid, border: 'none' }
                      : !canGenerate
                        ? { background: token.colorFillSecondary, color: token.colorTextDisabled, border: 'none', opacity: 0.65, cursor: 'not-allowed' }
                        : { background: token.colorPrimary, color: token.colorTextLightSolid, border: 'none' }}
                  />
                </div>
              )}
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
        {attachmentPreview ? <img src={attachmentPreview.dataUrl} alt={attachmentPreview.name} style={{ width: '100%', borderRadius: 12 }} /> : null}
      </Modal>
    </section>
  );
}
