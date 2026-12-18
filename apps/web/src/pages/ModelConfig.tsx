import {
  ApiOutlined,
  CheckCircleFilled,
  CloudServerOutlined,
  CopyOutlined,
  DeleteOutlined,
  DesktopOutlined,
  PictureOutlined,
  ReloadOutlined,
  RobotOutlined,
  SaveOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons';
import {
  App as AntApp,
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Divider,
  Form,
  Grid,
  Input,
  Radio,
  Row,
  Select,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../store/AuthContext';
import { PageHeader } from '../components/PageHeader';
import { BRAND_PRIMARY, DEFAULT_CHAT_MODEL, pageContainerStyle } from '../theme/tokens';
import { PAGE_TITLES } from '../data/pageTitles';

const { Text } = Typography;

interface ProviderView {
  provider: string;
  providerKey: string;
  baseUrl: string;
  model: string;
  keyConfigured: boolean;
  keyMasked: string | null;
  source: 'db' | 'env';
  comfyBaseUrl?: string;
  comfyKeyConfigured?: boolean;
  comfyKeyMasked?: string | null;
  workflowPath?: string;
  promptNode?: string;
  negativeNode?: string;
  latentNode?: string;
  seedNode?: string;
}

interface ConfigStatus {
  chat: ProviderView;
  image: ProviderView;
  video: ProviderView;
}

interface TestResult {
  ok: boolean;
  model?: string;
  latencyMs?: number;
  detail?: string;
  error?: string;
}

interface ModelProfile {
  id: string;
  name: string;
  active: boolean;
  updatedAt: string;
  scopes: Record<string, { hasKey: boolean }>;
}

interface ChatForm {
  baseUrl: string;
  apiKey: string;
  model: string;
}
interface ImageForm {
  provider: 'minimax' | 'openai' | 'comfyui';
  baseUrl: string;
  apiKey: string;
  model: string;
}
interface ComfyForm {
  comfyBaseUrl: string;
  comfyApiKey: string;
  workflowPath: string;
  promptNode: string;
  negativeNode: string;
  latentNode: string;
  seedNode: string;
}
interface VideoForm {
  provider: 'minimax' | 'openai';
  baseUrl: string;
  apiKey: string;
  model: string;
}

/** 拉模型清单端点的返回：只有模型 id 列表，没有任何密钥 */
interface ModelListResult {
  models: string[];
  source: 'live' | 'cache';
  baseUrl: string;
}

/** 云端 OpenAI 兼容对话 provider 目录（点「选用」一键填入对话表单） */
const CLOUD_PROVIDERS = [
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', keyUrl: 'https://platform.deepseek.com/api_keys' },
  { name: '通义千问（阿里云百炼）', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', keyUrl: 'https://bailian.console.aliyun.com' },
  { name: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-plus', keyUrl: 'https://open.bigmodel.cn' },
  { name: 'Kimi 月之暗面', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k', keyUrl: 'https://platform.moonshot.cn' },
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', keyUrl: 'https://platform.openai.com/api-keys' },
  { name: 'MiniMax', baseUrl: 'https://api.minimaxi.com/v1', model: DEFAULT_CHAT_MODEL, keyUrl: 'https://platform.minimaxi.com' },
];

/** 本地大模型 provider（OpenAI 兼容，key 填任意占位串） */
const LOCAL_PROVIDERS = [
  { name: 'Ollama', baseUrl: 'http://localhost:11434/v1', model: 'qwen3', install: 'ollama.com/download → ollama pull qwen3' },
  { name: 'LM Studio', baseUrl: 'http://localhost:1234/v1', model: '界面已加载的模型名', install: 'lmstudio.ai → 下载模型并开启本地服务器' },
  { name: 'vLLM', baseUrl: 'http://localhost:8000/v1', model: 'served-model-name', install: 'pip install vllm → vllm serve <model>' },
];

function StatusTag({ view }: { view: ProviderView }): ReactNode {
  return (
    <Space size={6} wrap>
      {view.keyConfigured ? (
        <Tag icon={<CheckCircleFilled />} style={{ marginInlineEnd: 0 }}>
          Key 已配置{view.keyMasked ? ` ${view.keyMasked}` : ''}
        </Tag>
      ) : (
        <Tag color="orange" style={{ marginInlineEnd: 0 }}>Key 未配置</Tag>
      )}
      <Tag style={{ marginInlineEnd: 0 }}>
        {view.source === 'db' ? '在线配置生效' : '.env 默认'}
      </Tag>
    </Space>
  );
}

function TestAlert({ result }: { result: TestResult | null }): ReactNode {
  if (!result) return null;
  return result.ok ? (
    <Alert
      type="success"
      showIcon
      title={result.model ? `连通正常 · model=${result.model} · 延迟 ${result.latencyMs}ms` : `连通正常 · ${result.detail ?? ''}`}
      style={{ marginTop: 12 }}
    />
  ) : (
    <Alert type="error" showIcon title="连通失败" description={result.error} style={{ marginTop: 12 }} />
  );
}

export function ModelConfig(): ReactNode {
  const { message, modal } = AntApp.useApp();
  const screens = Grid.useBreakpoint();
  const isWide = screens.md ?? false;
  const { user } = useAuth();
  // 开源自部署：tenant_admin 默认含此权限（seed），即每个部署者都能配置自己的模型
  const canManageModels = user?.memberships.some((m) => m.permissions.includes('platform:billing:manage'));
  const [status, setStatus] = useState<ConfigStatus | null>(null);
  const [loading, setLoading] = useState(true);
  /** 读取失败的原因：没有它，页面只剩标题 + 空白，用户不知道该重试还是找管理员 */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [results, setResults] = useState<{ chat: TestResult | null; image: TestResult | null; comfy: TestResult | null; video: TestResult | null }>({ chat: null, image: null, comfy: null, video: null });
  const [profiles, setProfiles] = useState<ModelProfile[]>([]);
  const [profileName, setProfileName] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);
  const [skillBusy, setSkillBusy] = useState(false);
  // —— 对话模型清单：从服务商那边拉回来的可用模型名 ——
  const [chatModels, setChatModels] = useState<string[]>([]);
  const [chatModelsLoading, setChatModelsLoading] = useState(false);
  const [chatModelsError, setChatModelsError] = useState<string | null>(null);
  const [chatModelSearch, setChatModelSearch] = useState('');
  /** 模型清单的飞行中请求与成功缓存（键 = 地址|密钥|是否跳过缓存），见 loadChatModels 注释 */
  const chatModelsReq = useRef(new Map<string, Promise<void>>());
  const chatModelsCache = useRef(new Map<string, string[]>());

  const [chatForm] = Form.useForm<ChatForm>();
  const [imageForm] = Form.useForm<ImageForm>();
  const [comfyForm] = Form.useForm<ComfyForm>();
  const [videoForm] = Form.useForm<VideoForm>();

  const load = useCallback(async (): Promise<void> => {
    const s = await api<ConfigStatus>('/api/admin/model-config');
    // 接口异常返回（代理错误页、旧后端）时，下面几行会在渲染期读 s.chat.baseUrl 崩掉整个页面；
    // 在数据入口处判一次，把它变成「读取失败 + 可重试」，而不是白屏。
    if (!s || !s.chat || !s.image || !s.video) throw new Error('模型配置接口返回格式异常，请确认后端版本与前端一致');
    setStatus(s);
  }, []);

  /**
   * 配置读出来之后再把值灌进表单。
   *
   * 为什么不在 load() 里直接 setFieldsValue：表单在 `status` 就绪前不渲染（见下面的分支），
   * 那时对 useForm 实例赋值会触发 antd 的「instance not connected to any Form element」告警，
   * 而且值根本灌不进去。放到 effect 里，执行时机天然在表单挂载之后。
   */
  useEffect(() => {
    if (!status) return;
    chatForm.setFieldsValue({ baseUrl: status.chat.baseUrl, apiKey: '', model: status.chat.model.startsWith('（') ? '' : status.chat.model });
    imageForm.setFieldsValue({
      provider: status.image.providerKey === 'comfyui' ? 'minimax' : (status.image.providerKey as 'minimax' | 'openai'),
      baseUrl: status.image.baseUrl,
      apiKey: '',
      model: status.image.providerKey === 'comfyui' ? '' : status.image.model,
    });
    comfyForm.setFieldsValue({
      comfyBaseUrl: status.image.comfyBaseUrl ?? '',
      // Key 只进不出：表单恒为空，用户留空即保持原值不变
      comfyApiKey: '',
      workflowPath: status.image.workflowPath ?? '',
      promptNode: status.image.promptNode ?? '',
      negativeNode: status.image.negativeNode ?? '',
      latentNode: status.image.latentNode ?? '',
      seedNode: status.image.seedNode ?? '',
    });
    videoForm.setFieldsValue({
      provider: status.video.providerKey === 'openai' ? 'openai' : 'minimax',
      baseUrl: status.video.baseUrl,
      apiKey: '',
      model: status.video.providerKey === 'openai' ? status.video.model : '',
    });
  }, [status, chatForm, imageForm, comfyForm, videoForm]);

  /**
   * 拉取服务商可用模型清单。
   *
   * 不传参数就用服务端已保存的配置；传了就用表单里刚填的地址/密钥。
   *
   * 1.4.3 三处收口（逐页验收：首屏曾等 20 秒，且同一次加载发了两次请求）：
   * - **3 秒超时**：服务端拉清单要等上游，实测 503 `LLM_MODELS_TIMEOUT` 要 10 秒量级；
   *   这份清单只是「可选提示」，不该按常规接口的 120 秒等
   * - **同一配置去重**：按「地址 + 密钥 + 是否跳过缓存」做键，飞行中复用同一个 Promise，
   *   成功过的配置直接读缓存 —— 首屏补拉与用户手点刷新不会再各打一次上游
   * - 拉不到**不是致命错误**：不少服务商与本地模型服务并不提供 /models，
   *   这时只提示一句并给「重新拉取」，模型名照样能手填，不能把用户堵死。
   */
  const loadChatModels = useCallback(async (query?: { baseUrl?: string; apiKey?: string; refresh?: boolean }): Promise<void> => {
    const q = query ?? {};
    const key = `${q.baseUrl ?? ''}|${q.apiKey ?? ''}|${q.refresh ? 'r' : ''}`;
    if (!q.refresh) {
      const cached = chatModelsCache.current.get(key);
      if (cached) {
        setChatModels(cached);
        setChatModelsError(null);
        return;
      }
      const inflight = chatModelsReq.current.get(key);
      if (inflight) return inflight;
    }
    setChatModelsLoading(true);
    const task = (async (): Promise<void> => {
      try {
        const r = await api<ModelListResult>('/api/admin/model-config/chat/models', {
          method: 'POST',
          body: JSON.stringify(q),
          // 3 秒还没回来就当拉不到：清单是锦上添花，不能拖住首屏
          timeoutMs: 3000,
        });
        const list = r?.models ?? [];
        chatModelsCache.current.set(key, list);
        setChatModels(list);
        setChatModelsError(null);
      } catch (e) {
        setChatModels([]);
        setChatModelsError((e as Error).message);
      } finally {
        chatModelsReq.current.delete(key);
        setChatModelsLoading(false);
      }
    })();
    chatModelsReq.current.set(key, task);
    return task;
  }, []);

  /** 重新读取：失败后原地重试，不用刷新整页（表单里已填的内容也不会丢） */
  const reload = useCallback(async (): Promise<void> => {
    setLoading(true);
    setLoadError(null);
    try {
      await load();
      // 清单不 await：配置一到就渲染表单，清单自己慢慢补
      void loadChatModels({ refresh: true });
    } catch (e) {
      setLoadError((e as Error).message);
      setStatus(null);
      message.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [load, loadChatModels, message]);

  /**
   * 首屏只加载一次的闸门。
   *
   * effect 的依赖里有 `message`（AntApp 的 message API），它在挂载后会换一次身份，
   * effect 于是重跑一遍 —— 配置与方案清单各被请求两次（逐页验收里看到的「发 2 次」）。
   * 用 ref 卡住「本组件实例只加载一次」，依赖抖动不再重复打接口。
   */
  const booted = useRef(false);

  useEffect(() => {
    if (!canManageModels || booted.current) return;
    booted.current = true;
    load()
      .catch((e) => {
        setLoadError((e as Error).message);
        setStatus(null);
        message.error((e as Error).message);
      })
      .finally(() => setLoading(false));
    void loadProfiles();
  }, [canManageModels, load, message]);

  /**
   * 配置就绪后再补拉模型清单：**不 await、不阻塞渲染**。
   * 以前它挂在 load() 的 then 里，服务端 503 要等 10 秒，首屏就跟着转 10~20 秒。
   */
  useEffect(() => {
    if (!canManageModels || !status) return;
    void loadChatModels();
  }, [canManageModels, status, loadChatModels]);

  const loadProfiles = async (): Promise<void> => {
    try {
      setProfiles(await api<ModelProfile[]>('/api/admin/model-config/profiles'));
    } catch {
      setProfiles([]);
    }
  };

  /** 把当前生效配置快照为命名方案（同名覆盖更新） */
  const saveAsProfile = async (): Promise<void> => {
    const name = profileName.trim();
    if (!name) {
      message.warning('请先给方案起个名称，如「文案快省」「出图高质量」');
      return;
    }
    setProfileBusy(true);
    try {
      await api('/api/admin/model-config/profiles/save', { method: 'POST', body: JSON.stringify({ name }) });
      message.success(`方案「${name}」已保存（同名覆盖更新）`);
      setProfileName('');
      await loadProfiles();
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setProfileBusy(false);
    }
  };

  const activateProfile = async (p: ModelProfile): Promise<void> => {
    setProfileBusy(true);
    try {
      await api(`/api/admin/model-config/profiles/${p.id}/activate`, { method: 'POST' });
      message.success(`已切换到方案「${p.name}」，即时生效`);
      await Promise.all([load(), loadProfiles()]);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setProfileBusy(false);
    }
  };

  const deleteProfile = (p: ModelProfile): void => {
    modal.confirm({
      title: `删除方案「${p.name}」？`,
      content: '仅删除该命名快照，不影响当前生效配置。',
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        try {
          await api(`/api/admin/model-config/profiles/${p.id}`, { method: 'DELETE' });
          message.success('已删除');
          await loadProfiles();
        } catch (e) {
          message.error((e as Error).message);
        }
      },
    });
  };

  /** 复制 Agent 集成技能包（API 端点+认证+用法，可直接粘贴给任意智能体） */
  const copySkillPack = async (): Promise<void> => {
    setSkillBusy(true);
    try {
      const r = await api<{ text: string }>('/api/admin/model-config/agent-skillpack');
      await navigator.clipboard.writeText(r.text);
      message.success('技能包已复制（Markdown），粘贴给你的智能体即可接入全部能力');
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setSkillBusy(false);
    }
  };

  if (!canManageModels) {
    return (
      <Card>
        <Alert type="warning" showIcon title="无权访问" description="仅管理员角色（tenant_admin / super_admin）可配置与测试模型服务。" />
      </Card>
    );
  }

  /** 保存：scope 对应后端端点；comfy 复用 image scope（后端按字段合并） */
  const save = async (scope: 'chat' | 'image' | 'comfy' | 'video'): Promise<void> => {
    const form = scope === 'chat' ? chatForm : scope === 'image' ? imageForm : scope === 'comfy' ? comfyForm : videoForm;
    let values: Record<string, string>;
    try {
      values = await form.validateFields() as unknown as Record<string, string>;
    } catch {
      return;
    }
    setSaving(scope);
    try {
      const endpoint = scope === 'comfy' ? 'image' : scope;
      // 当前 provider 是 comfyui 时，生图表单里那个下拉只是占位（本地 SD 走独立表单），
      // 保存时必须**不提交 provider**：后端按字段合并，不传就不改。
      // 一起提交的话会把出图通道从 comfyui 悄悄切回 minimax —— 用户只是改了个 Key，出图后端却换了。
      if (scope === 'image' && status?.image.providerKey === 'comfyui') delete values.provider;
      await api(`/api/admin/model-config/${endpoint}`, { method: 'PUT', body: JSON.stringify(values) });
      message.success('已保存，即时生效（无需重启）');
      await load();
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setSaving(null);
    }
  };

  const runTest = async (scope: 'chat' | 'image' | 'comfy' | 'video'): Promise<void> => {
    setTesting(scope);
    setResults((r) => ({ ...r, [scope]: null }));
    try {
      const r = await api<TestResult>(`/api/admin/model-config/test-${scope}`, { method: 'POST' });
      setResults((prev) => ({ ...prev, [scope]: r }));
    } catch (e) {
      setResults((prev) => ({ ...prev, [scope]: { ok: false, error: (e as Error).message } }));
    } finally {
      setTesting(null);
    }
  };

  const resetScope = (scope: 'chat' | 'image' | 'video', label: string): void => {
    modal.confirm({
      title: `恢复「${label}」的 .env 默认？`,
      content: '将删除该能力的在线配置（含已存 API Key），回退读取 .env。此操作不可撤销。',
      okText: '确认恢复',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        await api(`/api/admin/model-config/${scope}`, { method: 'DELETE' });
        message.success('已恢复 .env 默认');
        await load();
      },
    });
  };

  const applyPreset = (baseUrl: string, model: string): void => {
    chatForm.setFieldsValue({ baseUrl, model });
    message.success('已填入对话配置表单，补上 API Key 后点「保存配置」');
  };

  /**
   * 手动刷新模型清单。
   *
   * 带上表单里刚填的地址与密钥：用户填完还没点保存，也能先看看这个 Key 能用哪些模型
   * （没填密钥就用服务端已存的那把，密钥明文不出服务端）。
   * refresh=true 跳过服务端那 5 分钟缓存，否则点「刷新」拿到的还是旧清单。
   */
  const refreshChatModels = async (): Promise<void> => {
    const v = (chatForm.getFieldsValue() ?? {}) as ChatForm;
    await loadChatModels({
      baseUrl: (v.baseUrl ?? '').trim() || undefined,
      apiKey: (v.apiKey ?? '').trim() || undefined,
      refresh: true,
    });
  };

  const imageProvider = Form.useWatch('provider', imageForm);
  const videoProvider = Form.useWatch('provider', videoForm);
  const chatModelValue = Form.useWatch('model', chatForm);

  /**
   * 下拉选项 = 服务商拉回来的模型 + 当前已填的模型名。
   *
   * 带上「当前已填的」是因为：清单是刚拉的，而配置可能是上次填的，
   * 那个模型名未必还在现在的清单里 —— 但它是当前生效的值，必须能选中、不能凭空消失。
   */
  const chatModelOptions = useMemo(() => {
    const names = new Set(chatModels);
    const current = typeof chatModelValue === 'string' ? chatModelValue.trim() : '';
    if (current) names.add(current);
    const list = [...names].sort().map((m) => ({ value: m, label: m }));
    // 手填兜底：搜出来的名字不在清单里时，给一条「使用「xxx」」，
    // 否则用户敲完名字按回车没反应，只能干瞪眼。
    const s = chatModelSearch.trim();
    if (s && !names.has(s)) return [{ value: s, label: `使用「${s}」` }, ...list];
    return list;
  }, [chatModels, chatModelSearch, chatModelValue]);

  const actionButtons = (opts: { saveScope: 'chat' | 'image' | 'comfy' | 'video'; testScope: 'chat' | 'image' | 'comfy' | 'video'; resetScope?: 'chat' | 'image' | 'video'; resetLabel: string; showReset: boolean }): ReactNode => (
    <Space wrap style={{ marginTop: 4 }}>
      <Button type="primary" icon={<SaveOutlined />} loading={saving === opts.saveScope} onClick={() => void save(opts.saveScope)}>
        保存配置
      </Button>
      <Button icon={<ReloadOutlined />} loading={testing === opts.testScope} onClick={() => void runTest(opts.testScope)}>
        连通性测试
      </Button>
      {opts.showReset && opts.resetScope ? (
        <Button danger type="text" icon={<DeleteOutlined />} onClick={() => resetScope(opts.resetScope as 'chat' | 'image' | 'video', opts.resetLabel)}>
          恢复 .env 默认
        </Button>
      ) : null}
    </Space>
  );

  return (
    <div style={pageContainerStyle}>
      <PageHeader
        title={PAGE_TITLES['/model-config']}
        description="在线配置对话 / 生图 / ComfyUI / 生视频的大模型：支持国内外云端 API 与本地模型（Ollama / LM Studio / vLLM / ComfyUI / Sora）。保存即生效，配置持久化到数据库并优先于 .env。"
      />

      {loading ? (
        <Card style={{ textAlign: 'center', padding: 40 }}>
          <Spin /> <Text type="secondary">读取当前配置…</Text>
        </Card>
      ) : status ? (
        <Space orientation="vertical" size={16} style={{ width: '100%' }}>
          <Alert
            type="info"
            showIcon
            className="app-alert-quiet"
            title="配置优先级：本页保存的在线配置 > .env 默认值。API Key 保存后不再回显（仅显示末四位），留空保存表示保持原 Key 不变。"
          />

          {/* —— 模型方案（多套配置，不同需求用不同模型） —— */}
          <Card
            title={<Space><ApiOutlined style={{ color: BRAND_PRIMARY }} />模型方案（多套配置 · 一键切换）</Space>}
            styles={{ body: { padding: 16 } }}
          >
            <Text type="secondary">
              把当前「对话 / 生图 / ComfyUI / 生视频」的全部配置存为一个命名方案（如「文案快省」用 DeepSeek、「出图高质量」用 OpenAI 图像），
              不同需求随时切换，切换即时生效；方案持久化到数据库，升级迁移不丢失。
            </Text>
            <Space wrap style={{ margin: '12px 0', width: '100%' }}>
              <Input
                placeholder="方案名称，如：文案快省 / 出图高质量 / 本地离线"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                maxLength={40}
                style={{ width: 300 }}
                onPressEnter={() => void saveAsProfile()}
              />
              <Button type="primary" icon={<SaveOutlined />} loading={profileBusy} onClick={() => void saveAsProfile()}>
                保存当前配置为方案
              </Button>
            </Space>
            {profiles.length === 0 ? (
              <Alert type="warning" showIcon title="还没有命名方案：配好一组模型后输入名称保存即可" />
            ) : (
              <Table<ModelProfile>
                size="small"
                rowKey="id"
                pagination={false}
                dataSource={profiles}
                scroll={{ x: 'max-content' }}
                columns={[
                  { title: '方案', dataIndex: 'name', render: (v: string, r) => <Space size={6}><Text strong>{v}</Text>{r.active ? <Tag icon={<CheckCircleFilled />}>当前使用</Tag> : null}</Space> },
                  {
                    title: '包含配置',
                    dataIndex: 'scopes',
                    render: (v: ModelProfile['scopes']) => (
                      <Space size={4} wrap>
                        {Object.entries(v).map(([k, s]) => <Tag key={k} color={s.hasKey ? undefined : 'default'}>{({ chat: '对话', image: '生图', video: '生视频', knowledge: '知识库' } as Record<string, string>)[k] ?? k}</Tag>)}
                      </Space>
                    ),
                  },
                  { title: '更新时间', dataIndex: 'updatedAt', width: 160, render: (v: string) => <Text type="secondary" style={{ fontSize: 12 }}>{new Date(v).toLocaleString('zh-CN')}</Text> },
                  {
                    title: '操作',
                    width: 140,
                    render: (_, r) => (
                      <Space size={4}>
                        <Button size="small" type={r.active ? 'default' : 'primary'} disabled={r.active || profileBusy} onClick={() => void activateProfile(r)}>
                          {r.active ? '使用中' : '切换使用'}
                        </Button>
                        {!r.active ? (
                          <Button
                            size="small"
                            type="text"
                            danger
                            icon={<DeleteOutlined />}
                            aria-label={`删除方案「${r.name}」`}
                            title={`删除方案「${r.name}」`}
                            style={{ width: 32, height: 32 }}
                            onClick={() => deleteProfile(r)}
                          />
                        ) : null}
                      </Space>
                    ),
                  },
                ]}
              />
            )}
          </Card>

          {/* —— 对话 —— */}
          <Card
            title={<Tooltip title="对话大模型（OpenAI 兼容协议）"><Space><ApiOutlined style={{ color: BRAND_PRIMARY }} />对话大模型（OpenAI 兼容协议）</Space></Tooltip>}
            extra={<StatusTag view={status.chat} />}
            styles={{ body: { padding: 16 } }}
          >
            <Form form={chatForm} layout={isWide ? 'horizontal' : 'vertical'} labelCol={isWide ? { span: 4 } : undefined} wrapperCol={isWide ? { span: 20 } : undefined}>
              <Form.Item name="baseUrl" label="Base URL" rules={[{ required: true, message: '请填写 Base URL' }, { pattern: /^https?:\/\/.+/, message: '需以 http:// 或 https:// 开头' }]} extra="云端填服务商地址，本地填 http://localhost:端口/v1">
                <Input placeholder="https://api.deepseek.com" allowClear />
              </Form.Item>
              <Form.Item name="apiKey" label="API Key" extra={status.chat.keyConfigured ? `已保存（${status.chat.keyMasked}），留空则保持不变` : '本地 Ollama / LM Studio 填任意占位串即可'}>
                <Input.Password placeholder="sk-…" autoComplete="off" allowClear />
              </Form.Item>
              <Form.Item
                name="model"
                label="模型"
                // Select 清空时给的是 undefined，规整成空串：
                // 否则「清空」这个动作在提交时会被 JSON.stringify 丢掉，等于清不掉。
                normalize={(v) => (typeof v === 'string' ? v : '')}
                extra={
                  chatModelsError
                    ? `拉取模型清单失败：${chatModelsError}。不影响保存，可直接手动输入模型名。`
                    : `可选：锁定全局模型；留空则跟随各功能默认（对话默认 ${DEFAULT_CHAT_MODEL}）`
                }
              >
                <Select
                  showSearch
                  allowClear
                  loading={chatModelsLoading}
                  style={{ width: '100%' }}
                  placeholder="选择或搜索模型名（也可直接输入后回车）"
                  options={chatModelOptions}
                  onSearch={setChatModelSearch}
                  onChange={() => setChatModelSearch('')}
                  notFoundContent={chatModelsLoading ? '正在拉取模型清单…' : '未拉取到清单，可直接输入模型名后回车'}
                />
              </Form.Item>
            </Form>
            <Space size={8} wrap style={{ marginTop: -4 }}>
              <Button
                size="small"
                icon={<ReloadOutlined />}
                loading={chatModelsLoading}
                onClick={() => void refreshChatModels()}
              >
                刷新模型清单
              </Button>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {chatModelsLoading
                  ? '正在从服务商拉取可用模型…'
                  : chatModelsError
                    ? '拉取失败，可手动输入模型名后保存'
                    : chatModels.length > 0
                      ? `已拉取 ${chatModels.length} 个可用模型`
                      : '尚未拉取到模型清单，可手动输入模型名'}
              </Text>
            </Space>
            {actionButtons({ saveScope: 'chat', testScope: 'chat', resetScope: 'chat', resetLabel: '对话', showReset: status.chat.source === 'db' })}
            {chatModelsError ? (
              <Alert
                type="warning"
                showIcon
                style={{ marginTop: 12 }}
                title="未能从服务商拉取模型清单"
                description={`${chatModelsError}。这不影响保存配置：直接在上面的「模型」框里手动输入模型名即可。`}
                action={
                  // 逐页验收：失败时只有一句提示，用户只能刷新整页。给一个原地重试
                  <Button size="small" icon={<ReloadOutlined />} loading={chatModelsLoading} onClick={() => void refreshChatModels()}>
                    重新拉取
                  </Button>
                }
              />
            ) : null}
            <TestAlert result={results.chat} />
          </Card>

          {/* —— 生图 —— */}
          <Card
            title={<Tooltip title="生图服务"><Space><PictureOutlined style={{ color: BRAND_PRIMARY }} />生图服务</Space></Tooltip>}
            extra={<StatusTag view={status.image} />}
            styles={{ body: { padding: 16 } }}
          >
            <Form form={imageForm} layout={isWide ? 'horizontal' : 'vertical'} labelCol={isWide ? { span: 4 } : undefined} wrapperCol={isWide ? { span: 20 } : undefined}>
              <Form.Item name="provider" label="Provider" rules={[{ required: true }]} extra="选 ComfyUI 时请在下方「ComfyUI 生图」卡片配置地址与工作流">
                <Radio.Group optionType="button" buttonStyle="solid">
                  <Radio.Button value="minimax">MiniMax（云端）</Radio.Button>
                  <Radio.Button value="openai">OpenAI 兼容</Radio.Button>
                  <Radio.Button value="comfyui">ComfyUI</Radio.Button>
                </Radio.Group>
              </Form.Item>
              {imageProvider === 'comfyui' ? (
                <Alert type="info" showIcon className="app-alert-quiet" style={{ marginBottom: 12 }} title="已选择 ComfyUI 生图，连接参数见下方独立卡片（本机与云端实例都支持）；保存本卡即切换出图后端为 ComfyUI。" />
              ) : (
                <>
                  <Form.Item name="baseUrl" label="Base URL" rules={[{ required: true, message: '请填写 Base URL' }, { pattern: /^https?:\/\/.+/, message: '需以 http:// 开头' }]}>
                    <Input placeholder={imageProvider === 'openai' ? 'https://api.openai.com/v1' : 'https://api.minimaxi.com/v1'} allowClear />
                  </Form.Item>
                  <Form.Item name="apiKey" label="API Key" extra={status.image.keyConfigured && status.image.providerKey !== 'comfyui' ? `已保存（${status.image.keyMasked}），留空则保持不变` : undefined}>
                    <Input.Password placeholder="sk-…" autoComplete="off" allowClear />
                  </Form.Item>
                  <Form.Item name="model" label="模型">
                    <Input placeholder={imageProvider === 'openai' ? 'gpt-image-1' : 'image-01'} allowClear />
                  </Form.Item>
                </>
              )}
            </Form>
            {actionButtons({ saveScope: 'image', testScope: 'image', resetScope: 'image', resetLabel: '生图', showReset: status.image.source === 'db' })}
            <TestAlert result={results.image} />
          </Card>

          {/* —— ComfyUI 生图（常驻可见，本机 / 云端均支持） —— */}
          <Card
            title={<Space><DesktopOutlined style={{ color: BRAND_PRIMARY }} />ComfyUI 生图（本地 / 云端，工作流配置）</Space>}
            styles={{ body: { padding: 16 } }}
          >
            <Text type="secondary">本机启动 ComfyUI 后，在此填写地址与工作流；把上方「生图服务」Provider 选为 ComfyUI 即启用。镜像已内置 SD1.5 模板（apps/api/comfyui-workflow.json），留空即用；也可填自定义导出文件路径。云端实例（RunPod / autodl 反代 / 自建网关）同样支持：填云端地址 + API Key 即可。</Text>
            <Divider style={{ margin: '12px 0' }} />
            <Form form={comfyForm} layout={isWide ? 'horizontal' : 'vertical'} labelCol={isWide ? { span: 4 } : undefined} wrapperCol={isWide ? { span: 20 } : undefined}>
              <Form.Item name="comfyBaseUrl" label="ComfyUI 地址" rules={[{ pattern: /^https?:\/\/.+/, message: '需以 http:// 开头' }]} extra="本机部署（容器内）：http://host.docker.internal:8188；未用容器的本机直连： http://127.0.0.1:8188">
                <Input placeholder="http://host.docker.internal:8188" allowClear />
              </Form.Item>
              <Form.Item name="comfyApiKey" label="API Key" extra={status.image.comfyKeyConfigured ? `已保存（${status.image.comfyKeyMasked}），留空则保持不变` : '本机直连留空；云端实例填 API Key（作 Bearer 鉴权）'}>
                <Input.Password placeholder="本机直连留空；云端实例填 API Key" autoComplete="new-password" />
              </Form.Item>
              <Form.Item name="workflowPath" label="工作流 JSON" extra="留空用镜像内置模板；自定义填 ComfyUI「Workflow → Export (API)」导出的文件路径">
                <Input placeholder="留空 = 内置 apps/api/comfyui-workflow.json" allowClear />
              </Form.Item>
              <Row gutter={12}>
                {(['promptNode', 'negativeNode', 'latentNode', 'seedNode'] as const).map((node, i) => (
                  <Col span={isWide ? 6 : 12} key={node}>
                    <Form.Item name={node} label={['正向节点', '负向节点', '尺寸节点', '种子节点'][i]}>
                      <Input placeholder={['6', '7', '5', '3'][i]} allowClear />
                    </Form.Item>
                  </Col>
                ))}
              </Row>
            </Form>
            {actionButtons({ saveScope: 'comfy', testScope: 'comfy', resetScope: 'image', resetLabel: 'ComfyUI', showReset: status.image.source === 'db' })}
            <TestAlert result={results.comfy} />
          </Card>

          {/* —— 生视频 —— */}
          <Card
            title={<Tooltip title={`生视频服务（${status.video.provider}）`}><Space><VideoCameraOutlined style={{ color: BRAND_PRIMARY }} />生视频服务（{status.video.provider}）</Space></Tooltip>}
            extra={<StatusTag view={status.video} />}
            styles={{ body: { padding: 16 } }}
          >
            <Form form={videoForm} layout={isWide ? 'horizontal' : 'vertical'} labelCol={isWide ? { span: 4 } : undefined} wrapperCol={isWide ? { span: 20 } : undefined}>
              <Form.Item name="provider" label="Provider" rules={[{ required: true }]} extra="MiniMax（默认走 T2V/I2V-01-Director，也可填 MiniMax-H3 等带原生音轨的新模型）或 OpenAI Sora 2（videos API）">
                <Radio.Group optionType="button" buttonStyle="solid">
                  <Radio.Button value="minimax">MiniMax</Radio.Button>
                  <Radio.Button value="openai">OpenAI Sora</Radio.Button>
                </Radio.Group>
              </Form.Item>
              <Form.Item name="baseUrl" label="Base URL" rules={[{ required: true, message: '请填写 Base URL' }, { pattern: /^https?:\/\/.+/, message: '需以 http:// 开头' }]}>
                <Input placeholder={videoProvider === 'openai' ? 'https://api.openai.com/v1' : 'https://api.minimaxi.com/v1'} allowClear />
              </Form.Item>
              <Form.Item name="apiKey" label="API Key" extra={status.video.keyConfigured ? `已保存（${status.video.keyMasked}），留空则保持不变` : videoProvider === 'openai' ? 'OpenAI 平台的 API Key' : 'MiniMax 平台 Key，可与对话共用'}>
                <Input.Password placeholder="sk-…" autoComplete="off" allowClear />
              </Form.Item>
              <Form.Item name="model" label="模型" extra={videoProvider === 'openai' ? 'Sora 模型名，如 sora-2' : '留空＝按有无首帧自动选 T2V/I2V-01-Director；填具体模型名则原样下发，如需原生音轨可填 MiniMax-H3。换模型后若参数档位不同，以平台返回的错误为准'}>
                <Input placeholder={videoProvider === 'openai' ? 'sora-2' : '留空＝自动'} allowClear />
              </Form.Item>
            </Form>
            {actionButtons({ saveScope: 'video', testScope: 'video', resetScope: 'video', resetLabel: '生视频', showReset: status.video.source === 'db' })}
            <TestAlert result={results.video} />
          </Card>

          {/* —— Agent 集成技能包 —— */}
          <Card
            title={<Space><RobotOutlined style={{ color: BRAND_PRIMARY }} />Agent 集成技能包（Skill Pack）</Space>}
            styles={{ body: { padding: 16 } }}
          >
            <Text type="secondary">
              一键复制完整接入文档（能力清单入口 + JWT 认证 + 端点清单 + 计费/权限/限流规则 + 典型工作流提示词），
              粘贴给任意具备 HTTP 调用能力的智能体，即可让外部 Agent 直接驱动本工作台的对话、生图、生视频、
              方案、接单、产品库、知识库与对标情报全部板块，操作自动按租户隔离并留痕。
            </Text>
            <div style={{ marginTop: 12 }}>
              <Button type="primary" icon={<CopyOutlined />} loading={skillBusy} onClick={() => void copySkillPack()}>
                复制技能包（Markdown）
              </Button>
            </div>
          </Card>

          {/* —— 接入指南 —— */}
          <Card title="接入指南" styles={{ body: { paddingTop: 8 } }}>
            <Tabs
              items={[
                {
                  key: 'cloud',
                  label: <Space><CloudServerOutlined />云端大模型</Space>,
                  children: (
                    <Space orientation="vertical" size={12} style={{ width: '100%' }}>
                      <Text type="secondary">任选一家服务商，点「选用」把地址与模型填入上方对话配置表单，再到其控制台创建 API Key 粘贴保存即可。</Text>
                      <Table
                        size="small"
                        pagination={false}
                        scroll={{ x: 560 }}
                        dataSource={CLOUD_PROVIDERS}
                        rowKey="name"
                        columns={[
                          { title: 'Provider', dataIndex: 'name', width: 170 },
                          { title: 'Base URL', dataIndex: 'baseUrl', ellipsis: true, render: (v: string) => <Text code style={{ fontSize: 12 }}>{v}</Text> },
                          { title: '推荐模型', dataIndex: 'model', width: 130 },
                          { title: '获取 Key', dataIndex: 'keyUrl', width: 80, render: (v: string) => <a href={v} target="_blank" rel="noreferrer">控制台</a> },
                          { title: '', key: 'use', width: 70, render: (_: unknown, r: (typeof CLOUD_PROVIDERS)[number]) => <Button size="small" onClick={() => applyPreset(r.baseUrl, r.model)}>选用</Button> },
                        ]}
                      />
                    </Space>
                  ),
                },
                {
                  key: 'local',
                  label: <Space><DesktopOutlined />本地大模型</Space>,
                  children: (
                    <Space orientation="vertical" size={12} style={{ width: '100%' }}>
                      <Text type="secondary">本机跑 OpenAI 兼容服务（数据不出本机），点「选用」填入地址，API Key 填任意占位串（如 ollama）保存即可。</Text>
                      <Table
                        size="small"
                        pagination={false}
                        scroll={{ x: 560 }}
                        dataSource={LOCAL_PROVIDERS}
                        rowKey="name"
                        columns={[
                          { title: '工具', dataIndex: 'name', width: 100 },
                          { title: 'Base URL', dataIndex: 'baseUrl', width: 200, render: (v: string) => <Text code style={{ fontSize: 12 }}>{v}</Text> },
                          { title: '模型名', dataIndex: 'model', width: 150 },
                          { title: '安装 / 启动', dataIndex: 'install', ellipsis: true },
                          { title: '', key: 'use', width: 70, render: (_: unknown, r: (typeof LOCAL_PROVIDERS)[number]) => <Button size="small" onClick={() => applyPreset(r.baseUrl, r.model)}>选用</Button> },
                        ]}
                      />
                      <Divider style={{ margin: '4px 0' }} />
                      <Descriptions size="small" column={1} items={[
                        { key: '1', label: 'ComfyUI（生图，支持本机/云端）', children: '本机方案：① 启动 ComfyUI → ② 搭好工作流，菜单 Workflow → Export (API) 导出 JSON → ③ 存为 comfyui-workflow.json → ④ 在「ComfyUI 生图」卡填地址（容器部署用 http://host.docker.internal:8188）与工作流并保存，再把「生图服务」Provider 选 ComfyUI；API Key 留空即可，项目已内置一份 SD1.5 模板可直接用。云端方案：地址填云端实例地址（如 https://xxx.runpod.ws/proxy/8188），API Key 填云端密钥，按 Bearer 鉴权自动带入 /prompt、/history、/view 三次请求。' },
                        { key: '2', label: 'OpenAI Sora（本地/云生视频）', children: '生视频 Provider 选 OpenAI Sora，Base URL 填 https://api.openai.com/v1（或兼容网关），Key 填 OpenAI 平台 Key，模型填 sora-2，保存即可。' },
                      ]} />
                    </Space>
                  ),
                },
              ]}
            />
          </Card>

          <Card size="small" styles={{ body: { padding: '12px 18px' } }}>
            <Descriptions
              size="small"
              column={isWide ? 3 : 1}
              title="当前生效配置"
              items={[
                { key: 'c', label: '对话', children: `${status.chat.provider} · ${status.chat.baseUrl}` },
                { key: 'i', label: '生图', children: `${status.image.provider} · ${status.image.providerKey === 'comfyui' ? (status.image.comfyBaseUrl ?? '') : status.image.baseUrl}` },
                { key: 'v', label: '生视频', children: `${status.video.provider} · ${status.video.baseUrl}` },
              ]}
            />
          </Card>
        </Space>
      ) : (
        // 读取失败时的兜底：只有标题、下面一片空白，用户不知道该重试还是找管理员。
        // 这里明确给出原因与「重新读取」按钮，而不是留白页。
        <Card style={{ textAlign: 'center', padding: 40 }}>
          <Text type="danger">{loadError ?? '模型配置读取失败'}</Text>
          <div style={{ marginTop: 12 }}>
            <Button icon={<ReloadOutlined />} onClick={() => void reload()}>
              重新读取
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
