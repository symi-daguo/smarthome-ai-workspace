import {
  AuditOutlined,
  BookOutlined,
  BorderOutlined,
  BulbFilled,
  BulbOutlined,
  DollarOutlined,
  LayoutOutlined,
  PlayCircleOutlined,
  MoonFilled,
  CheckOutlined,
  CloseOutlined,
  FilePptOutlined,
  FileSearchOutlined,
  FolderOpenOutlined,
  HomeOutlined,
  LeftOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MoreOutlined,
  PictureOutlined,
  PlusOutlined,
  QuestionCircleOutlined,
  RightOutlined,
  RobotOutlined,
  SearchOutlined,
  SettingOutlined,
  ShopOutlined,
  AimOutlined,
  UnorderedListOutlined,
  ThunderboltOutlined,
  ToolOutlined,
  VideoCameraOutlined,
  WalletOutlined, ApartmentOutlined, TeamOutlined, ReadOutlined,
} from '@ant-design/icons';
import {
  App as AntApp,
  Tooltip,
  Button,
  Divider,
  Drawer,
  Dropdown,
  Grid,
  Layout,
  Menu,
  Modal,
  Popconfirm,
  Segmented,
  Space,
  Typography,
  theme,
  type MenuProps,
} from 'antd';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { trackRoute } from '../lib/errorContext';
import { api } from '../lib/api';
import { tokenToYuan } from '../lib/money';
import { PAGE_GUTTER } from '../theme/tokens';
import { BrandMark } from '../components/BrandMark';
import { UserAvatar } from '../components/UserAvatar';
import { TaskBall } from '../components/TaskBall';
import { AppErrorBoundary } from '../components/AppErrorBoundary';
import { CommandPalette } from '../components/CommandPalette';
import { useAuth } from '../store/AuthContext';
import { useChatStore, type WorkbenchConversation } from '../store/ChatStore';
import { useTheme, type ThemeMode } from '../theme/ThemeProvider';
import { getHiddenSidebarKeys, subscribeSidebarVisibility } from '../lib/sidebarVisibility';
import { effectivePermissions, ROUTE_PERMISSIONS } from '../lib/permissions';
import { SIDEBAR_GROUP_LABELS, SIDEBAR_LABELS } from '../data/sidebarEntries';
import { applyRouteTitle } from '../lib/pageTitle';
import { useBranding } from '../lib/branding';
import { formatTime } from '../lib/format';

const { Text } = Typography;
const { useToken } = theme;

/**
 * 使用指引弹窗内容（计费口径说明由部署者按自有模型成本配置）
 *
 * 界面不渲染计费说明：明示「按额度扣费」会被读成「要先充值才能用」，
 * 与本项目免费开源的定位相反。额度数据本身在个人中心可见（余额与账本明细），
 * 顶栏胶囊与开源说明按钮由设置里的开关控制、默认隐藏。
 */

interface TokenBalance {
  tenantId: string;
  tokenBalance: number;
}

/** 侧栏"历史对话"中混排的方案记录（方案会话直接可见、可点回） */
interface PlanSidebarItem {
  id: string;
  title: string;
  pageCount: number;
  versionNo: number;
  updatedAt: string;
}

const THEME_ITEMS: { key: ThemeMode; label: string }[] = [
  { key: 'auto', label: '跟随系统' },
  { key: 'light', label: '浅色模式' },
  { key: 'dark', label: '深色模式' },
];

/** 顶栏额度卡片的显示开关（0.1.54）。默认不显示 */
const SHOW_BILLING_KEY = 'show_billing';
/**
 * 侧栏折叠状态（宽屏）。
 * 必须持久化：宽屏用户收起侧栏是为了让表格/画布多出一列视线，
 * 每次刷新都弹回来等于这个交互没做。
 */
const SIDEBAR_COLLAPSED_KEY = 'sidebar_collapsed';
export const SHOW_BILLING_EVENT = 'billing-visibility-changed';
/** 供设置页调用：写 localStorage 并广播（同标签页 storage 事件不触发） */
export function setShowBilling(next: boolean): void {
  localStorage.setItem(SHOW_BILLING_KEY, next ? '1' : '0');
  window.dispatchEvent(new Event(SHOW_BILLING_EVENT));
}

/** 顶栏额度胶囊（中性描边 + 数字，强调色只落在一个小圆点上） */
function TokenPill(): ReactNode {
  const { token } = useToken();
  const { message } = AntApp.useApp();
  const navigate = useNavigate();
  const [balance, setBalance] = useState<number | null>(null);

  useEffect(() => {
    api<TokenBalance>('/api/tenants/current/tokens')
      .then((res) => setBalance(res.tokenBalance))
      .catch((e: unknown) => {
        // 静默置空只剩一个「--」，用户以为额度是 0。
        // 先提示取数失败，再置空 —— 胶囊显示「--」而不是「0.00」。
        message.error((e as Error).message || '额度读取失败');
        setBalance(null);
      });
  }, [message]);

  return (
    <Button
      type="text"
      size="small"
      onClick={() => navigate('/tokens')}
      style={{
        height: 32,
        padding: '0 12px',
        borderRadius: 999,
        background: token.colorFillQuaternary,
        border: `1px solid ${token.colorBorderSecondary}`,
        color: token.colorText,
        fontWeight: 500,
      }}
    >
      <Space size={6}>
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            background: token.colorPrimary,
            display: 'inline-block',
          }}
        />
        <span>{balance === null ? '--' : tokenToYuan(balance)}</span>
      </Space>
    </Button>
  );
}

/** 统一历史条目：工作台会话与智能方案按更新时间混排（侧栏历史） */
type HistoryItem =
  | { kind: 'conv'; ts: number; conv: WorkbenchConversation }
  | { kind: 'plan'; ts: number; plan: PlanSidebarItem };

export function MainLayout(): ReactNode {
  const branding = useBranding();
  const { modal } = AntApp.useApp();
  const { token } = useToken();
  const { user, logout, refresh } = useAuth();
  const { message } = AntApp.useApp();
  const { mode, setMode } = useTheme();
  const { conversations, activeKey, setActiveKey, createNew, remove } = useChatStore();
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    trackRoute(location.pathname);
  }, [location.pathname]);
  /**
   * 浏览器标签标题：菜单名 · 品牌名。
   * 不按路由改的话，同时开五个页面在标签栏上全是「智能家居 AI 工作台」，切页时分不清。
   *
   * 统一交给 lib/pageTitle：页面自己的动态标题（如方案名）优先于路由标题。
   * 以前这里直接写 `document.title = ...`，会把子页面刚设好的方案名覆盖掉
   * （React 的 effect 是子先父后执行，父布局总能最后写一次）—— 1.5.8 修。
   */
  useEffect(() => {
    applyRouteTitle();
  }, [location.pathname, branding.name]);
  const screens = Grid.useBreakpoint();
  const isDesktop = screens.lg ?? false;
  const [drawerOpen, setDrawerOpen] = useState(false);
  /**
   * 全局命令面板（Ctrl / Cmd + K）。
   * 入口按钮常驻顶栏：窄屏没有键盘快捷键，也必须留一个可点的入口。
   */
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1');
  // 折叠状态落盘：下一次打开保持同一布局（宽屏用户收起侧栏通常是为了多看一列表格）
  useEffect(() => {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0');
  }, [collapsed]);
  /**
   * Ctrl / Cmd + K 打开命令面板。
   * 只拦这一组组合键（其余快捷键不动）：输入框里也生效，与编辑器类产品的习惯一致 ——
   * 正在写提示词的人想跳页，不必先点空白处。
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const [guideOpen, setGuideOpen] = useState(false);
  const [plans, setPlans] = useState<PlanSidebarItem[]>([]);
  /**
   * 额度胶囊与「开源说明」按钮：**默认隐藏**（0.1.54）。
   * 项目定位是开源免费自部署，这两个数字对使用者没有实际意义，却占着顶栏最显眼的位置，
   * 还容易被误读成「要先充值才能用」。留一个开关，需要看账的人可以在个人中心打开。
   */
  const [showBilling, setShowBilling] = useState(() => localStorage.getItem(SHOW_BILLING_KEY) === '1');
  useEffect(() => {
    const onStorage = (e: StorageEvent): void => {
      if (e.key === SHOW_BILLING_KEY) setShowBilling(e.newValue === '1');
    };
    window.addEventListener('storage', onStorage);
    // 同标签页内自定义事件（设置页改的是同一个窗口，storage 事件不跨标签页触发）
    const onToggle = (): void => setShowBilling(localStorage.getItem(SHOW_BILLING_KEY) === '1');
    window.addEventListener(SHOW_BILLING_EVENT, onToggle);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(SHOW_BILLING_EVENT, onToggle);
    };
  }, []);

  /**
   * 侧栏历史列表需要方案记录；在路由切换时刷新，保证生成/编辑后及时更新。
   *
   * in-flight 去重：连着点几个菜单时同一个 `/api/plans` 会并发多次 ——
   * 每次切换都打一遍纯属浪费，而且后到的响应可能把先到的覆盖掉（列表顺序错乱）。
   * 上一次请求还在飞就跳过（列表内容与路由无关，落地的那份就是最新的）。
   */
  // 权限集合要在历史请求之前算好：没 content:read 的人连 /api/plans 都不该打
  const granted = useMemo<Set<string>>(() => effectivePermissions(user), [user]);
  const plansReq = useRef<Promise<unknown> | null>(null);
  /** 没有 content:read 的角色连 /api/plans 都不该打：每切一次页面就弹一次「方案列表加载失败」 */
  const canReadPlans = granted.has('content:read');
  useEffect(() => {
    // 无权限：不发请求，历史里只留会话记录
    if (!canReadPlans) {
      setPlans([]);
      return;
    }
    if (plansReq.current) return;
    plansReq.current = api<PlanSidebarItem[]>('/api/plans')
      .then(setPlans)
      .catch((e: unknown) => {
        // 静默置空会让用户以为「我没有方案」—— 先提示，再置空。
        message.error((e as Error).message || '方案列表加载失败');
        setPlans([]);
      })
      .finally(() => { plansReq.current = null; });
  }, [location.pathname, message, canReadPlans]);

  // 首次登录自动弹出使用说明（按用户 id 记忆，仅弹一次）
  useEffect(() => {
    if (!user) return;
    const seenKey = `guide_seen_${user.id}`;
    if (!localStorage.getItem(seenKey)) {
      setGuideOpen(true);
      localStorage.setItem(seenKey, '1');
    }
  }, [user]);

  /**
   * 是不是管理员（只有管理员需要立刻处理「预置账号」这件事）。
   * 普通成员看不到这条提示，避免第一次打开就收到与自己无关的警告。
   */
  const isAdmin = !!user?.memberships?.some((m) => m.roleKey === 'super_admin' || m.roleKey === 'tenant_admin');

  const historyItems = useMemo<HistoryItem[]>(
    () =>
      [
        ...conversations.map((c) => ({ kind: 'conv' as const, ts: c.updatedAt, conv: c })),
        ...plans.map((p) => ({ kind: 'plan' as const, ts: Date.parse(p.updatedAt), plan: p })),
      ].sort((a, b) => b.ts - a.ts),
    [conversations, plans],
  );

  const removePlan = (id: string, title: string): void => {
    modal.confirm({
      title: '删除该方案？',
      content: `方案「${title}」删除后分享链接立即失效，不可恢复。`,
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        await api(`/api/plans/${id}`, { method: 'DELETE' });
        setPlans((prev) => prev.filter((p) => p.id !== id));
      },
    });
  };

  /**
   * 当前租户的**有效权限**集合。
   *
   * 菜单必须按真实权限点过滤（1.3.2）：以前只有「团队」与「模型配置」两项做了判断，
   * 只读成员登录后满屏入口 —— 点一个 403、点一个 403，看起来像系统坏了。
   * 没有权限的入口直接不出现，比留在那里等人点更诚实。
   *
   * 写 / 删隐含读的规则与路由守卫共用 lib/permissions.ts：一处定义，
   * 菜单显隐、路由拦截、页面内的按权限请求才不会各判各的。
   */
  /** 无 perm 的入口人人可见（工作台、个人中心） */
  const may = (perm?: string): boolean => !perm || granted.has(perm);

  // 命名说明：这里判的是 platform:billing:manage 权限（seed 里 tenant_admin 与 super_admin 都有），
  // 不是 super_admin 角色本身。叫 isSuperAdmin 会让后来者误以为只有超管可见，与 ModelConfig.tsx 的 canManageModels 也对不上。
  const canManageModels = may('platform:billing:manage');
  // 团队与接入的每个端点都要求 tenant:member:manage。菜单原来对所有人可见：
  // 销售/设计师点进去，四个请求全被 403，页面一片空白，只闪一条 toast。
  const canManageTeam = may('tenant:member:manage');

  /**
   * 侧栏入口的显示由「设置 → 侧栏功能」逐项控制，默认全部显示。
   * 这里存的是**被隐藏的 key 集合**：新增入口不用动老配置（老配置自动兼容），
   * 且不显示的入口不会占用任何渲染开销。
   */
  const [hiddenSidebarKeys, setHiddenSidebarKeys] = useState<Set<string>>(() => getHiddenSidebarKeys());
  useEffect(() => subscribeSidebarVisibility(() => setHiddenSidebarKeys(getHiddenSidebarKeys())), []);

  const menuItems: MenuProps['items'] = useMemo(() => {
    const visible = (key: string): boolean => !hiddenSidebarKeys.has(key);
    // 入口权限统一从 ROUTE_PERMISSIONS 取：菜单与路由守卫必须是同一张表
    // 文案统一从 SIDEBAR_LABELS 取：菜单名与页面 H1 是同一句话，两处手写必然漂
    type Entry = { key: string; icon: ReactNode };
    const group = (key: string, label: string, entries: Entry[]): NonNullable<MenuProps['items']>[number] => ({
      type: 'group',
      key,
      label,
      // 没权限的直接不出现；分组内一个都不剩时整组也不出现（否则留一个空标题）
      children: entries
        .filter((e) => visible(e.key) && may(ROUTE_PERMISSIONS[e.key]))
        .map((e) => ({ key: e.key, icon: e.icon, label: SIDEBAR_LABELS[e.key] ?? e.key })),
    });
    return [
      // 接单与方案：门店每天的主线（接单 → 选型 → 报价 → 方案）
      group('g-order', SIDEBAR_GROUP_LABELS.order, [
        { key: '/', icon: <HomeOutlined /> },
        // 这几个入口是业务主线的起点（接单 / 选型 / 报价 / 做方案），
        // 收起来门店就只剩「看」，自己的业务走不完 —— 有权限就必须留着。
        { key: '/order', icon: <AuditOutlined /> },
        { key: '/customers', icon: <TeamOutlined /> },
        { key: '/products', icon: <ShopOutlined /> },
        { key: '/quote', icon: <DollarOutlined /> },
        { key: '/plan', icon: <FilePptOutlined /> },
      ]),
      group('g-create', SIDEBAR_GROUP_LABELS.create, [
        { key: '/agents', icon: <RobotOutlined /> },
        { key: '/canvas', icon: <ApartmentOutlined /> },
        { key: '/image', icon: <PictureOutlined /> },
        { key: '/video', icon: <VideoCameraOutlined /> },
      ]),
      // 设计与交付：点位/设备布局/灯光都要反复改，改完的成果被 PPT 引用，
      // 各自有独立入口，不塞在百宝箱里当一个工具卡片。
      group('g-design', SIDEBAR_GROUP_LABELS.design, [
        { key: '/floorplan', icon: <BorderOutlined /> },
        { key: '/device-layout', icon: <LayoutOutlined /> },
        { key: '/lighting', icon: <BulbOutlined /> },
        // 页型配图与其他三项同属「设计交付」：都是方案交付件的视觉素材，门店自己配
        { key: '/page-images', icon: <PictureOutlined /> },
      ]),
      group('g-toolbox', SIDEBAR_GROUP_LABELS.toolbox, [
        // 短视频工作台原来是百宝箱卡片：门店自己拍、自己剪的演示视频都在这页
        { key: '/biography', icon: <PlayCircleOutlined /> },
        // 百宝箱里的工具绝大多数是出图/出方案（content 域），没有内容读权限的人点进去只会 403
        { key: '/treasure', icon: <ToolOutlined /> },
        { key: '/knowledge', icon: <BookOutlined /> },
        { key: '/works', icon: <FolderOpenOutlined /> },
        { key: '/benchmark', icon: <AimOutlined /> },
        { key: '/content', icon: <FileSearchOutlined /> },
        // 1.4.5 新增的生成任务中心：上一版只登记了 SIDEBAR_ENTRIES 与路由，
        // 侧栏菜单漏渲染 —— 入口清单有、菜单里找不到，用户只能手输 /tasks。
        { key: '/tasks', icon: <UnorderedListOutlined /> },
      ]),
      // 个人中心人人可见；团队与接入要成员管理权、模型配置要平台配置权（开源自部署默认 tenant_admin 即有）
      group('g-system', SIDEBAR_GROUP_LABELS.system, [
        { key: '/team', icon: <TeamOutlined /> },
        { key: '/audit', icon: <AuditOutlined /> },
        { key: '/tokens', icon: <WalletOutlined /> },
        { key: '/model-config', icon: <ThunderboltOutlined /> },
        { key: '/roadmap', icon: <ReadOutlined /> },
      ]),
    ].filter((g) => ((g as { children?: unknown[] }).children ?? []).length > 0);
    // canManageModels / canManageTeam 已并入 may()，这里保留依赖项以表达「权限变化要重算」
  }, [canManageModels, canManageTeam, granted, hiddenSidebarKeys]);

  /**
   * 折叠态侧栏用的扁平菜单。
   * 分组标题（「AI 超能力」等）在 48px 宽度里会被压成省略号，所以这里摊平成分隔线分组：
   * 图标保留，文字转成 antd 内置的悬停提示。
   */
  const collapsedMenuItems: MenuProps['items'] = useMemo(() => {
    const flat: NonNullable<MenuProps['items']> = [];
    (menuItems ?? []).forEach((group, index) => {
      if (index > 0) flat.push({ type: 'divider' });
      const children = (group as { children?: NonNullable<MenuProps['items']> }).children;
      if (children) flat.push(...children);
    });
    return flat;
  }, [menuItems]);

  const selectedKey = useMemo(() => {
    const p = location.pathname;
    if (p === '/') return '/';
    // 平面图板块有两条路径：/floorplan（专门板块）与 /device-layout（旧书签与百宝箱入口），
    // 两者是同一个编辑器，选中态要统一指向板块入口。
    if (p.startsWith('/floorplan') || p.startsWith('/device-layout')) return '/floorplan';
    // 项目工作区不是侧栏一级入口：选中态统一落在「客户与项目」
    if (p.startsWith('/projects')) return '/customers';
    for (const k of ['/agents', '/canvas', '/image', '/video', '/plan', '/order', '/customers', '/biography', '/treasure', '/products', '/knowledge', '/works', '/benchmark', '/content', '/tasks', '/team', '/audit', '/tokens', '/model-config', '/roadmap', '/lighting', '/lighting-diagnosis', '/feedback', '/quota', '/page-images']) {
      if (p.startsWith(k)) return k;
    }
    return '/';
  }, [location.pathname]);

  const go = (key: string): void => {
    navigate(key);
    setDrawerOpen(false);
  };

  const confirmRemove = (key: string): void => {
    const conv = conversations.find((c) => c.key === key);
    modal.confirm({
      title: '删除该会话？',
      content: `会话「${conv?.label ?? ''}」删除后不可恢复。`,
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => remove(key),
    });
  };

  /**
   * 工作台名取当前租户；点标题可改（需 tenant:member:manage，后端会校验）。1.6.3：只按 activeTenantId 精确命中
   */
  const tenantName =
    user?.memberships.find((m) => m.tenantId === user.activeTenantId)?.tenantName
    ?? branding.name;

  const renameTenant = async (): Promise<void> => {
    const next = window.prompt('工作台名称', tenantName);
    if (!next?.trim() || next.trim() === tenantName) return;
    try {
      await api('/api/tenants/current', { method: 'PATCH', body: JSON.stringify({ name: next.trim() }) });
      await refresh();
      message.success('已改名');
    } catch (e) {
      message.error(e instanceof Error ? e.message : '改名失败');
    }
  };

  const sideContent: ReactNode = (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* 顶部品牌行（1.7.2） */}
      <div style={{ height: 56, display: 'flex', alignItems: 'center', gap: 10, padding: '0 12px 0 16px' }}>
        <BrandMark size={28} logoUrl={branding.logoUrl} />
        {/*
         * 产品名 + 租户名分两行（1.7.2）。
         *
         * 以前这里只有一行租户名（截图里的「平台运营」），左侧是个占位闪电图标 ——
         * 用户看不出这是哪个产品、也分不清「平台运营」到底是产品名还是自己的团队名。
         * 现在上行为产品名（branding.name，来自部署级品牌配置），下行为租户名（可点击改名）。
         */}
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <Text
            strong
            title={branding.name}
            style={{ fontSize: 13, lineHeight: '17px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
          >
            {branding.name}
          </Text>
          <Tooltip title="点击改名">
            <Text
              type="secondary"
              title={tenantName}
              style={{
                fontSize: 11.5,
                lineHeight: '15px',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                cursor: 'pointer',
              }}
              onClick={() => void renameTenant()}
            >
              {tenantName}
            </Text>
          </Tooltip>
        </div>
        {isDesktop ? (
          <Button
            type="text"
            size="small"
            icon={<MenuFoldOutlined />}
            aria-label="收起侧栏"
            onClick={() => setCollapsed(true)}
          />
        ) : null}
      </div>

      {/*
       * 1.7.2：删掉「新对话」「短视频工作台」两张彩色大卡。
       *
       * 它们与侧栏条目重复：`/biography`（短视频工作台）本来就在「内容与工具」分组里，
       * 「新对话」是聊天重置动作、不是页面入口。彩色大卡占掉侧栏首屏最显眼的两行，
       * 却只是同一个入口的第二份拷贝 —— 用户截图里问「为什么还在」就是这个原因。
       * 新对话保留为聊天区的中性小按钮（Dashboard 里 `aria-label="新对话"`，
       * 折叠侧栏里也有一个中性图标按钮），不做彩色大卡。
       */}

      {/* 分组导航 */}
      <Menu
        theme="light"
        mode="inline"
        selectedKeys={[selectedKey]}
        items={menuItems}
        onClick={({ key }) => go(key)}
        style={{ borderInlineEnd: 0, padding: '0 8px' }}
      />

      {/* 历史对话 */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: '0 8px' }}>
        <Text type="secondary" style={{ fontSize: 12, padding: '12px 8px 4px', display: 'block' }}>
          历史对话
        </Text>
        {/*
         * minHeight: 0 是关键：flex 子项的 min-height 默认是 auto（= 内容高度），
         * 只写 flex:1 + overflow 时它仍会被内容撑大，把底部的个人中心卡顶出首屏 ——
         * 390 宽实测「退出登录」要向下滚 725px 才看得到。
         */}
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          {historyItems.length === 0 ? (
            <Text type="secondary" style={{ fontSize: 12, padding: '8px', display: 'block' }}>
              暂无历史对话
            </Text>
          ) : (
            historyItems.map((item) => {
              if (item.kind === 'plan') {
                const p = item.plan;
                const active = location.pathname === '/plan' && location.search === `?id=${p.id}`;
                return (
                  <div
                    key={`plan-${p.id}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => go(`/plan?id=${p.id}`)}
                    onKeyDown={(e) => e.key === 'Enter' && go(`/plan?id=${p.id}`)}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 8,
                      cursor: 'pointer',
                      background: active ? token.colorPrimaryBg : 'transparent',
                      marginBottom: 2,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, lineHeight: '18px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {p.title}
                      </div>
                      <div style={{ fontSize: 11, color: token.colorTextTertiary, marginTop: 2 }}>
                        智能方案 · {p.pageCount} 页文案 · 文案版本 {p.versionNo} · {formatTime(item.ts, 'slash-md-hm')}
                      </div>
                    </div>
                    <Dropdown
                      trigger={['click']}
                      menu={{
                        items: [{ key: 'delete', label: '删除方案', danger: true }],
                        onClick: ({ key, domEvent }) => {
                          domEvent.stopPropagation();
                          if (key === 'delete') removePlan(p.id, p.title);
                        },
                      }}
                    >
                      <Button
                        type="text"
                        size="small"
                        aria-label="方案操作"
                        icon={<MoreOutlined style={{ fontSize: 14 }} />}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </Dropdown>
                  </div>
                );
              }
              const c = item.conv;
              const active = c.key === activeKey && location.pathname === '/';
              return (
                <div
                  key={c.key}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setActiveKey(c.key);
                    go('/');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      setActiveKey(c.key);
                      go('/');
                    }
                  }}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 8,
                    cursor: 'pointer',
                    background: active ? token.colorPrimaryBg : 'transparent',
                    marginBottom: 2,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, lineHeight: '18px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {c.label}
                    </div>
                    <div style={{ fontSize: 11, color: token.colorTextTertiary, marginTop: 2 }}>
                      {c.agent ? `${c.agent} · ${formatTime(c.updatedAt, 'slash-md-hm')}` : `智居助手 · 通用对话 · ${formatTime(c.updatedAt, 'slash-md-hm')}`}
                    </div>
                  </div>
                  <Dropdown
                    trigger={['click']}
                    menu={{
                      items: [{ key: 'delete', label: '删除会话', danger: true }],
                      onClick: ({ key, domEvent }) => {
                        domEvent.stopPropagation();
                        if (key === 'delete') confirmRemove(c.key);
                      },
                    }}
                  >
                    <Button
                      type="text"
                      size="small"
                      aria-label="会话操作"
                      icon={<MoreOutlined style={{ fontSize: 14 }} />}
                      onClick={(e) => e.stopPropagation()}
                    />
                  </Dropdown>
                </div>
              );
            })
          )}
        </div>
      </div>

      <Divider style={{ margin: '8px 0' }} />

      {/* 底部个人中心卡 */}
      <div style={{ padding: '8px 12px 12px', display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
        <UserAvatar user={user} size={36} cursor="pointer" onClick={() => navigate('/tokens')} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {user?.displayName ?? '未命名'}
          </div>
          <Space size={4} separator={<Divider orientation="vertical" style={{ margin: 0 }} />} style={{ fontSize: 12, color: token.colorTextTertiary }}>
            {/* 额度入口与顶栏胶囊同一个开关：这个项目是开源免费自部署，
                「额度」摆在侧栏底部同样会被读成「要先充值才能用」。
                开关关掉时这一项整个不渲染（不是置灰）—— 置灰反而更像「有但不给看」。 */}
            {showBilling ? (
              <span
                style={{ cursor: 'pointer' }}
                onClick={() => go('/tokens')}
              >
                额度
              </span>
            ) : null}

            <span
              style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 3 }}
              onClick={() => go('/tokens')}
            >
              <SettingOutlined />
              设置
            </span>
            <Popconfirm title="确认退出登录？" okText="退出" cancelText="取消" onConfirm={logout}>
              <span style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                <LogoutOutlined />
                退出
              </span>
            </Popconfirm>
          </Space>
        </div>
      </div>
    </div>
  );

  const userMenu: MenuProps = {
    items: [
      {
        key: 'tenant',
        disabled: true,
        label: (
          <Space orientation="vertical" size={0}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              当前租户
            </Text>
            <Text>{user?.memberships.find((m) => m.tenantId === user.activeTenantId)?.tenantName ?? '-'}</Text>
          </Space>
        ),
      },
      { type: 'divider' },
      ...THEME_ITEMS.map((item) => ({
        key: item.key,
        label: (
          <Space>
            <BulbOutlined />
            <span>{item.label}</span>
            {mode === item.key ? <CheckOutlined style={{ color: token.colorPrimary }} /> : null}
          </Space>
        ),
        onClick: () => setMode(item.key),
      })),
      { type: 'divider' },
      { key: 'profile', icon: <SettingOutlined />, label: '个人设置', onClick: () => go('/tokens') },
      { type: 'divider' },
      { key: 'logout', icon: <LogoutOutlined />, label: '退出登录', onClick: logout },
    ],
  };

  const showSider = isDesktop && !collapsed;

  return (
    <Layout style={{ minHeight: '100dvh' }}>
      {isDesktop ? (
        showSider ? (
          <Layout.Sider
            width={264}
            theme="light"
            style={{
              position: 'sticky',
              top: 0,
              height: '100dvh',
              overflow: 'hidden',
              background: token.colorBgContainer,
              borderInlineEnd: `1px solid ${token.colorBorderSecondary}`,
            }}
          >
            {sideContent}
          </Layout.Sider>
        ) : (
          <Layout.Sider
            width={48}
            collapsedWidth={48}
            theme="light"
            style={{
              position: 'sticky',
              top: 0,
              height: '100dvh',
              background: token.colorBgContainer,
              borderInlineEnd: `1px solid ${token.colorBorderSecondary}`,
              overflow: 'hidden',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', height: '100%', paddingTop: 14, gap: 10, overflow: 'hidden' }}>
              <Button type="text" icon={<RightOutlined />} aria-label="展开侧栏" onClick={() => setCollapsed(false)} />
              <BrandMark size={28} logoUrl={branding.logoUrl} />
              <Tooltip title="新对话" placement="right">
                <Button type="text" icon={<PlusOutlined />} aria-label="新对话" onClick={() => { createNew(); go('/'); }} />
              </Tooltip>
              {/* 1.7.2：折叠态同样删掉「短视频工作台」图标按钮 ——
                  `/biography` 就在下面的折叠菜单里，同一入口不该出现两次。 */}
              {/* 折叠后仍要能直接跳页：图标竖排 + 悬停出中文名 */}
              <div style={{ width: '100%', flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden' }}>
                <Menu
                  theme="light"
                  mode="inline"
                  inlineCollapsed
                  selectedKeys={[selectedKey]}
                  items={collapsedMenuItems}
                  onClick={({ key }) => go(key)}
                  style={{ borderInlineEnd: 0, padding: 0 }}
                />
              </div>
            </div>
          </Layout.Sider>
        )
      ) : (
        <Drawer
          placement="left"
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          size={264}
          styles={{ body: { padding: 0, background: token.colorBgContainer } }}
          /* 1.7.12：窄屏抽屉补关闭按钮 —— 原来只能点遮罩退出，首次使用的人找不到出口 */
          closable
          closeIcon={<CloseOutlined style={{ fontSize: 16 }} />}
        >
          {sideContent}
        </Drawer>
      )}

      <Layout style={{ minHeight: '100dvh' }}>
        <Layout.Header
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 9,
            height: 'var(--app-header-height)',
            // 顶栏左右留白与内容区同源（PAGE_GUTTER）：不然 2K 屏上标题会缩在比正文更靠里的位置
            padding: `0 ${PAGE_GUTTER}`,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            background: token.colorBgContainer,
            borderBottom: `1px solid ${token.colorBorderSecondary}`,
          }}
        >
          {!isDesktop ? (
            <Button type="text" icon={<MenuFoldOutlined />} aria-label="打开侧栏" title="打开侧栏" onClick={() => setDrawerOpen(true)} />
          ) : null}

          {/* 全局返回：任何子页面都能退回上一页（无历史时回工作台） */}
          {location.pathname !== '/' ? (
            <Button
              type="text"
              icon={<LeftOutlined />}
              aria-label="返回上一页"
              onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}
              style={{ color: token.colorTextSecondary }}
            >
              {isDesktop ? '返回' : null}
            </Button>
          ) : null}

          <div style={{ flex: 1 }} />

          {/* 命令面板入口：窄屏只留图标，宽屏带文字与快捷键提示 */}
          <Tooltip title="搜索页面与功能（Ctrl / Cmd + K）">
            <Button
              size="small"
              icon={<SearchOutlined />}
              aria-label="搜索页面与功能"
              onClick={() => setPaletteOpen(true)}
            >
              {isDesktop ? '搜索' : null}
            </Button>
          </Tooltip>
          {showBilling && <TokenPill />}
          {/* 主题切换：常驻顶栏，不再只藏在头像菜单里。
              明暗两套的卡片配色由 AntD 算法派生，这里只提供入口与当前态指示。 */}
          <Segmented
            size="small"
            value={mode}
            onChange={(v) => setMode(v as ThemeMode)}
            options={[
              { label: '跟随', value: 'auto', icon: <BulbOutlined /> },
              { label: '浅色', value: 'light', icon: <BulbFilled /> },
              { label: '深色', value: 'dark', icon: <MoonFilled /> },
            ]}
            style={{ marginRight: 8, display: screens.md ? undefined : 'none' }}
          />
          <Button
            size="small"
            icon={<QuestionCircleOutlined />}
            aria-label="使用指引"
            title="使用指引"
            onClick={() => setGuideOpen(true)}
            style={{ display: isDesktop ? 'inline-flex' : 'none' }}
          >
            {isDesktop ? '使用指引' : null}
          </Button>
          <Modal
            title="使用说明"
            open={guideOpen}
            onCancel={() => setGuideOpen(false)}
            onOk={() => setGuideOpen(false)}
            okText="明白，开始使用"
            cancelButtonProps={{ style: { display: 'none' } }}
          >
            <Text style={{ display: 'block', marginBottom: 12 }}>
              开源自部署：模型与算力由部署者自备，不设付费墙，不提供在线充值。
            </Text>
            {isAdmin && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  border: `1px solid ${token.colorWarningBorder}`,
                  background: token.colorWarningBg,
                  marginBottom: 12,
                }}
              >
                <Text strong style={{ display: 'block' }}>
                  先把管理员账号改成你自己的
                </Text>
                <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 4 }}>
                  部署时预置的管理员手机号与默认密码是写在文档里的公开示例值，
                  任何拿到这个部署地址的人都能用它们登录。手机号与密码都可以在「个人中心」改，
                  改完当前会话会立即失效，用新手机号重新登录即可。
                </Text>
                <Button
                  size="small"
                  onClick={() => {
                    setGuideOpen(false);
                    navigate('/tokens');
                  }}
                  style={{ marginTop: 8 }}
                >
                  去个人中心修改
                </Button>
              </div>
            )}
            <Text type="secondary" style={{ fontSize: 12 }}>
              一个公司可开通多个员工账号，个人对话与资料相互隔离；所有内容与数据都留在你自己的部署里。
            </Text>
          </Modal>
          {showBilling && (
            <Button
              size="small"
              onClick={() => navigate('/quota')}
              style={{
                display: isDesktop ? 'inline-flex' : 'none',
              }}
            >
              开源说明
            </Button>
          )}

          <Dropdown menu={userMenu} trigger={['click']} placement="bottomRight">
            <Button
              type="text"
              aria-label="用户菜单"
              style={{ height: 40, padding: '0 6px', display: 'inline-flex', alignItems: 'center', gap: 8 }}
            >
              <UserAvatar user={user} size={32} />
              {isDesktop ? <Text>{user?.displayName ?? ''}</Text> : null}
            </Button>
          </Dropdown>
        </Layout.Header>

        <Layout.Content
          style={{
            background: token.colorBgLayout,
            padding: 0,
          }}
        >
          {/* 内容区留白用弹性 gutter：1366 不挤、4K 不贴边；工作台自己管全宽（对话流） */}
          <div style={{ width: '100%', padding: location.pathname === '/' ? 0 : PAGE_GUTTER }}>
            {/* 单页崩溃只影响内容区：侧栏与顶栏仍在，用户能换页或返回工作台 */}
            <AppErrorBoundary resetKey={location.pathname}>
              {/*
                页面切换过渡（1.7.0）：按 pathname 换 key，触发一次 160ms 淡入 + 8px 上移。
                只包住内容区而不是整个布局 —— 侧栏与顶栏不该跟着闪。
                prefers-reduced-motion 下由 styles.css 关掉动画，直接硬切。
              */}
              <div key={location.pathname} className="route-fade">
                <Outlet />
              </div>
            </AppErrorBoundary>
          </div>
        </Layout.Content>
      </Layout>

      <TaskBall />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </Layout>
  );
}
