import {
  ArrowRightOutlined,
  CheckCircleFilled,
  ClockCircleOutlined,
  CloseCircleFilled,
  FilePptOutlined,
  PictureOutlined,
  ReloadOutlined,
  RiseOutlined,
  TeamOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { Alert, Button, Empty, Grid, Skeleton, Tag, Timeline, Typography, theme } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { AsyncState } from './AsyncState';
import { effectivePermissions, ROUTE_PERMISSIONS } from '../lib/permissions';
import { useAuth } from '../store/AuthContext';
import { BRAND_PRIMARY } from '../theme/tokens';

const { Text, Title } = Typography;
const { useToken } = theme;

/**
 * 工作台首页的数据面板（1.6.0）。
 *
 * 为什么单独一个文件：Dashboard.tsx 里已经有整套对话状态（消息、附件、模型切换、
 * 意图识别），再把这六个面板塞进去会让「对话」与「概览」两件事互相干扰 ——
 * 本轮重构的起点正是「首页同时是对话页又是卡片墙」。这里只放**概览**，
 * 对话仍由 Dashboard.tsx 负责，两者只共享一个摘要接口。
 *
 * 数据只有一条请求（/api/dashboard/summary）：服务端按调用者权限裁剪，
 * **没权限的区块返回 null**。所以这里不需要再抄一份前端权限表 ——
 * 「谁能看什么」只在后端判定一次，不会出现「前端显示、后端 403」。
 */

export interface DashboardSummary {
  generatedAt: string;
  today: string;
  metrics: {
    ordersToday: number | null;
    plansToday: number | null;
    quotesToday: number | null;
    tasksRunning: number | null;
    tasksDoneToday: number | null;
  };
  recentPlans: RecentPlanItem[] | null;
  recentQuotes: RecentQuoteItem[] | null;
  pending: { leads: number | null; quotes: number | null; tasks: number | null };
  activities: DashboardActivityItem[] | null;
  tenant: { id: string; name: string; roleKey: string; roleName: string };
}

interface RecentPlanItem {
  id: string;
  title: string;
  customer: string;
  pageCount: number;
  status: 'draft' | 'reviewed';
  updatedAt: string;
}

interface RecentQuoteItem {
  id: string;
  quoteNo: string;
  title: string;
  customerName: string;
  status: string;
  grandTotalCents: number;
  updatedAt: string;
}

interface DashboardActivityItem {
  id: string;
  action: string;
  method: string | null;
  path: string | null;
  ok: boolean;
  actorName: string | null;
  createdAt: string;
}

/**
 * 首页摘要的取数与刷新。
 *
 * in-flight 去重：用户连点刷新不该并发多次（后到的响应可能把先到的覆盖掉）。
 * 卸载后不再 setState（否则切页时会报「更新已卸载组件」的警告）。
 */
export function useDashboardSummary(): {
  summary: DashboardSummary | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
} {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const alive = useRef(true);

  const load = useCallback(async (): Promise<void> => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const data = await api<DashboardSummary>('/api/dashboard/summary');
      if (!alive.current) return;
      setSummary(data);
      setError(null);
    } catch (e) {
      if (!alive.current) return;
      setError((e as Error).message || '概览数据加载失败');
    } finally {
      inFlight.current = false;
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; };
  }, [load]);

  return { summary, loading, error, reload: () => void load() };
}

/** 时段问候（本机时钟）：门店早上开门、晚上收工，问候语跟着时间走比「欢迎回来」更像人话 */
function greetingOf(hour: number): string {
  if (hour < 6) return '夜深了';
  if (hour < 9) return '早上好';
  if (hour < 12) return '上午好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  if (hour < 23) return '晚上好';
  return '夜深了';
}

function two(n: number): string {
  return String(n).padStart(2, '0');
}

/** 更新时间的展示：今天只给时分，昨天/更早给月日 —— 首页看的是「多久之前」 */
function whenText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return sameDay ? `今天 ${two(d.getHours())}:${two(d.getMinutes())}` : `${d.getMonth() + 1}-${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

function todayText(): string {
  const d = new Date();
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 ${week}`;
}

/**
 * 两个主入口（1.6.0）。
 *
 * 原来首页左上角是「生成智能方案」「做一张海报」两张彩色快捷卡，点一下会以示例需求
 * 发起对话 —— 而侧栏里已经有「智能方案」「AI 生图」两个同名入口。用户看到的是
 * 「同一个功能出现了两次」，且首页那两张卡把人引向对话而不是板块，越点越绕。
 * 现在改成主内容区的入口卡：图标 + 一句说明 + 点进对应板块，视觉与侧栏菜单区分开。
 */
const PRIMARY_ENTRIES = [
  {
    key: 'plan',
    icon: <FilePptOutlined />,
    title: '智能方案',
    desc: '从户型到全屋方案，逐页校对后导出可编辑 PPT',
    route: '/plan',
  },
  {
    key: 'image',
    icon: <PictureOutlined />,
    title: 'AI 生图',
    desc: '空间效果图、产品海报与平面图精修',
    route: '/image',
  },
] as const;

export function PrimaryEntries(): ReactNode {
  const { token } = useToken();
  const navigate = useNavigate();
  const { user } = useAuth();
  /**
   * 主入口卡也要按权限裁剪（1.6.2，review B1）。
   *
   * 1.6.1 只修了「更多板块」，这两张卡仍是写死渲染：只读账号点「智能方案 / AI 生图」
   * 会被路由守卫送去 /forbidden —— 首页第一屏最显眼的两个按钮就是两个陷阱。
   * 与侧栏共用 ROUTE_PERMISSIONS 这一张表，没有权限就**不渲染**。
   */
  const granted = useMemo<Set<string>>(() => effectivePermissions(user), [user]);
  const entries = PRIMARY_ENTRIES.filter((entry) => {
    const perm = ROUTE_PERMISSIONS[entry.route];
    return !perm || granted.has(perm);
  });

  if (entries.length === 0) {
    return (
      <div style={{ marginBottom: 20 }}>
        <Text type="secondary" style={{ fontSize: 12.5 }}>
          当前角色没有方案与生图的权限，需要时请联系管理员调整角色。
        </Text>
      </div>
    );
  }

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
        gap: 14,
        marginBottom: 20,
      }}
    >
      {entries.map((entry) => (
        <div
          key={entry.key}
          role="button"
          tabIndex={0}
          className="entry-card"
          onClick={() => navigate(entry.route)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              navigate(entry.route);
            }
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            padding: '16px 18px',
            background: token.colorBgContainer,
            border: `1px solid ${token.colorBorderSecondary}`,
            borderRadius: 12,
            cursor: 'pointer',
            minWidth: 0,
            // 描边色由 CSS 的 :hover / :focus-visible 使用，全站只有一个强调色
            ['--entry-tone' as string]: BRAND_PRIMARY,
          }}
        >
          <span
            aria-hidden
            style={{
              width: 44,
              height: 44,
              flex: 'none',
              borderRadius: 10,
              background: token.colorFillQuaternary,
              color: token.colorText,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 20,
            }}
          >
            {entry.icon}
          </span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <Text strong style={{ display: 'block', fontSize: 15 }}>{entry.title}</Text>
            <Text type="secondary" style={{ display: 'block', fontSize: 12.5, lineHeight: 1.6 }}>{entry.desc}</Text>
          </span>
          <ArrowRightOutlined style={{ color: token.colorTextTertiary, flex: 'none' }} />
        </div>
      ))}
    </div>
  );
}

export function WelcomeHeader({
  summary,
  loading,
  onRefresh,
}: {
  summary: DashboardSummary | null;
  loading: boolean;
  onRefresh: () => void;
}): ReactNode {
  const { token } = useToken();
  const { user } = useAuth();
  const name = user?.displayName ?? '你好';
  const updatedAt = summary ? new Date(summary.generatedAt) : null;
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        gap: 12,
        marginBottom: 20,
      }}
    >
      <div style={{ minWidth: 0 }}>
        <Title level={1} style={{ margin: 0, fontSize: 'clamp(22px, 2.2vw, 28px)', lineHeight: 1.35 }}>
          {greetingOf(new Date().getHours())}，{name}
        </Title>
        <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {summary ? (
            <>
              <Tag style={{ marginInlineEnd: 0 }}>{summary.tenant.name}</Tag>
              <Text type="secondary" style={{ fontSize: 13 }}>{summary.tenant.roleName}</Text>
            </>
          ) : (
            <Text type="secondary" style={{ fontSize: 13 }}>
              {loading ? '正在读取门店信息…' : '门店信息暂不可用'}
            </Text>
          )}
          <Text type="secondary" style={{ fontSize: 13 }}>今天先从哪件事开始？</Text>
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <Text type="secondary" style={{ fontSize: 13 }}>{todayText()}</Text>
        <Text type="secondary" style={{ fontSize: 12 }}>
          {updatedAt ? `更新于 ${two(updatedAt.getHours())}:${two(updatedAt.getMinutes())}` : ''}
        </Text>
        <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={onRefresh} style={{ color: token.colorText }}>
          刷新
        </Button>
      </div>
    </div>
  );
}

interface MetricDef {
  key: keyof DashboardSummary['metrics'];
  label: string;
  unit: string;
  icon: ReactNode;
  /**
   * 点进去落到的那一屏（1.6.1）。
   *
   * 必须是**带筛选**的列表地址，否则「今日接待 3」点进去是全部 30 条，
   * 数字与列表对不上。日期用 summary.today（后端按 Asia/Shanghai 算好的那一天），
   * 不在前端另取一次 new Date() —— 跨零点的请求会差一天。
   */
  href: (today: string) => string;
  hint: string;
}

const METRICS: MetricDef[] = [
  {
    key: 'ordersToday', label: '今日接待', unit: '单', icon: <TeamOutlined />,
    href: (today) => `/order?from=${today}&to=${today}`,
    hint: '今天有跟进记录的接单（点进去是同样筛选的列表）',
  },
  {
    key: 'plansToday', label: '今日方案', unit: '份', icon: <FilePptOutlined />,
    href: (today) => `/plan?history=1&from=${today}&to=${today}`,
    hint: '今天动过的方案（打开历史方案抽屉并按今天筛选）',
  },
  {
    key: 'quotesToday', label: '今日报价', unit: '张', icon: <RiseOutlined />,
    href: (today) => `/quote?from=${today}&to=${today}`,
    hint: '今天保存或定稿的报价单（点进去是同样筛选的列表）',
  },
  {
    key: 'tasksRunning', label: '生成中', unit: '个', icon: <ThunderboltOutlined />,
    href: () => '/tasks?status=running',
    hint: '正在生成图片或视频的任务',
  },
  {
    key: 'tasksDoneToday', label: '今日完成', unit: '个', icon: <CheckCircleFilled />,
    href: (today) => `/tasks?status=done&from=${today}&to=${today}`,
    hint: '今天发起并已完成的任务（与任务中心同一套日期筛选）',
  },
];

function MetricCard({ def, value, today }: { def: MetricDef; value: number; today: string }): ReactNode {
  const { token } = useToken();
  const navigate = useNavigate();
  const href = def.href(today);
  return (
    <div
      role="button"
      tabIndex={0}
      title={def.hint}
      onClick={() => navigate(href)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          navigate(href);
        }
      }}
      style={{
        background: token.colorBgContainer,
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: 12,
        padding: '14px 16px',
        cursor: 'pointer',
        minWidth: 0,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: token.colorTextSecondary, fontSize: 12.5 }}>
        <span style={{ color: token.colorPrimary, fontSize: 15 }}>{def.icon}</span>
        <span style={{ whiteSpace: 'nowrap' }}>{def.label}</span>
      </div>
      <div style={{ marginTop: 6, display: 'flex', alignItems: 'baseline', gap: 4 }}>
        <span style={{ fontSize: 'clamp(24px, 2.4vw, 30px)', fontWeight: 650, lineHeight: 1.2, color: token.colorText }}>
          {value}
        </span>
        <span style={{ fontSize: 12, color: token.colorTextTertiary }}>{def.unit}</span>
      </div>
    </div>
  );
}

/**
 * 关键指标行。
 *
 * 数字全部来自 `/api/dashboard/summary`（与各列表页同一条查询口径），**不编环比**：
 * 后端没有「昨天同一时刻」的快照，编一个 +12% 只会让门店按假趋势做决策。
 * 无权限的指标是 null，整张卡不渲染（显示 0 会被误读成「今天一单都没有」）。
 */
export function MetricRow({ summary, loading }: { summary: DashboardSummary | null; loading: boolean }): ReactNode {
  const { token } = useToken();
  const screens = Grid.useBreakpoint();
  /**
   * 列数按断点定，不用 auto-fit（1.6.1）。
   *
   * 1024 宽时侧栏占 240px，内容区约 736px：auto-fit 的最小 150px 会排成 **4 列 + 1 个落单**，
   * 最后一张卡孤零零占一整行右半，看起来像少了一张。按断点给 3 列（3+2）更均衡；
   * 1440 以上 5 列一行排满。
   */
  const columns = screens.xl ? 5 : screens.lg ? 3 : 2;
  const gridStyle = {
    display: 'grid',
    gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
    gap: 14,
    marginBottom: 20,
  } as const;
  if (!summary) {
    if (!loading) return null;
    return (
      <div style={gridStyle}>
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} style={{ background: token.colorBgContainer, border: `1px solid ${token.colorBorderSecondary}`, borderRadius: 12, padding: '14px 16px' }}>
            <Skeleton active title={false} paragraph={{ rows: 1, width: '80%' }} />
          </div>
        ))}
      </div>
    );
  }
  const visible = METRICS.filter((m) => summary.metrics[m.key] !== null);
  if (!visible.length) {
    return (
      <div style={{ marginBottom: 20 }}>
        <Text type="secondary" style={{ fontSize: 12.5 }}>
          当前角色没有查看业务指标的权限，可以直接在下方对话或进入板块开始工作。
        </Text>
      </div>
    );
  }
  return (
    <div style={gridStyle}>
      {visible.map((def) => (
        <MetricCard key={def.key} def={def} value={summary.metrics[def.key] as number} today={summary.today} />
      ))}
    </div>
  );
}

/** 面板外壳：标题 + 右上角说明/入口 + 内容 */
function Panel({
  title,
  extra,
  children,
}: {
  title: string;
  extra?: ReactNode;
  children: ReactNode;
}): ReactNode {
  const { token } = useToken();
  return (
    <section
      style={{
        background: token.colorBgContainer,
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: 12,
        padding: '16px 18px',
        minWidth: 0,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
        <Text strong style={{ fontSize: 14 }}>{title}</Text>
        {extra}
      </div>
      {children}
    </section>
  );
}

/** 不可点的行（无权限时）：说清原因，不假装「没有数据」 */
function NoAccess({ what }: { what: string }): ReactNode {
  return (
    <Text type="secondary" style={{ fontSize: 12.5, display: 'block', padding: '10px 0' }}>
      当前角色没有查看{what}的权限，如需查看请联系管理员调整角色。
    </Text>
  );
}

function EmptyLine({ text }: { text: string }): ReactNode {
  return (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description={<Text type="secondary" style={{ fontSize: 12.5 }}>{text}</Text>}
      style={{ margin: '14px 0' }}
    />
  );
}

/** 列表行：可点进详情，键盘也能进（role=button + Enter/Space） */
function RecentRow({
  title,
  meta,
  right,
  onClick,
}: {
  title: ReactNode;
  meta: ReactNode;
  right?: ReactNode;
  onClick: () => void;
}): ReactNode {
  const { token } = useToken();
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '9px 8px',
        borderRadius: 10,
        cursor: 'pointer',
        minWidth: 0,
      }}
      onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.background = token.colorFillQuaternary; }}
      onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = 'transparent'; }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ display: 'block', fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {title}
        </Text>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2, minWidth: 0 }}>{meta}</div>
      </div>
      {right}
    </div>
  );
}

const PLAN_STATUS: Record<RecentPlanItem['status'], { label: string; color: string }> = {
  draft: { label: '待校对', color: 'default' },
  reviewed: { label: '已校对', color: 'default' },
};

const QUOTE_STATUS: Record<string, { label: string; color: string }> = {
  draft: { label: '草稿', color: 'default' },
  issued: { label: '已定稿', color: 'default' },
  accepted: { label: '客户已接受', color: 'default' },
  rejected: { label: '客户已拒绝', color: 'default' },
  void: { label: '已作废', color: 'default' },
};

/**
 * 最近方案 / 最近报价。
 *
 * 各取 5 条，带状态、客户与更新时间，点一行进详情（方案走 `/plan?id=`，
 * 报价走 `/quote?id=`，两者都是编辑页已有的载入入口）。
 * 无权限时不是「空态」而是「无权限说明」—— 两者对用户含义完全不同。
 */
export function RecentPanels({
  summary,
  loading,
  error,
  onRetry,
}: {
  summary: DashboardSummary | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}): ReactNode {
  const navigate = useNavigate();
  const plans = summary?.recentPlans ?? null;
  const quotes = summary?.recentQuotes ?? null;
  /** 概览整体没拿到时的失败：两块面板都在等同一份数据，错误条只出一条 */
  const totalFailure = !summary && !!error;
  const panelLoading = loading || totalFailure;

  return (
    <div style={{ marginBottom: 20 }}>
      {/* 错误条统一在这里：给一块面板挂错误、另一块挂骨架，会让人以为「一半坏了一半没有」 */}
      {error ? (
        <Alert
          type={summary ? 'warning' : 'error'}
          showIcon
          style={{ marginBottom: 12 }}
          title={summary ? '本次刷新失败，下面是上一次成功取到的数据' : '概览数据加载失败'}
          description={error}
          action={<Button size="small" onClick={onRetry}>重试</Button>}
        />
      ) : null}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14 }}>
        <Panel
          title="最近方案"
          extra={plans && plans.length > 0 ? <Button type="link" size="small" onClick={() => navigate('/plan?history=1')}>全部</Button> : null}
        >
          {/* 骨架 / 空态 / 重试 统一走 AsyncState（1.7.0）：以前这一块自己写了一套
              Skeleton + Empty，与产品中心、知识库等页面的表现不一致 */}
          {plans === null && summary ? (
            <NoAccess what="方案" />
          ) : (
            <AsyncState
              loading={panelLoading}
              empty={!plans || plans.length === 0}
              emptyText="还没有方案，从上方「智能方案」开始做一份"
              onRetry={onRetry}
            >
              {(plans ?? []).map((p) => (
                <RecentRow
                  key={p.id}
                  onClick={() => navigate(`/plan?id=${encodeURIComponent(p.id)}`)}
                  title={p.title || '未命名方案'}
                  meta={(
                    <>
                      <Text type="secondary" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {p.customer || '未填客户'}
                      </Text>
                      <Tag color={PLAN_STATUS[p.status].color} style={{ marginInlineEnd: 0 }}>{PLAN_STATUS[p.status].label}</Tag>
                      <Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{p.pageCount} 页</Text>
                    </>
                  )}
                  right={<Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{whenText(p.updatedAt)}</Text>}
                />
              ))}
            </AsyncState>
          )}
        </Panel>

        <Panel
          title="最近报价"
          extra={quotes && quotes.length > 0 ? <Button type="link" size="small" onClick={() => navigate('/quote')}>全部</Button> : null}
        >
          {quotes === null && summary ? (
            <NoAccess what="报价" />
          ) : (
            <AsyncState
              loading={panelLoading}
              empty={!quotes || quotes.length === 0}
              emptyText="还没有报价单，可在「智能方案」完成后生成报价，或直接到报价页新建"
              onRetry={onRetry}
            >
              {(quotes ?? []).map((q) => {
                const meta = QUOTE_STATUS[q.status] ?? { label: q.status, color: 'default' };
                return (
                  <RecentRow
                    key={q.id}
                    onClick={() => navigate(`/quote?id=${encodeURIComponent(q.id)}`)}
                    title={q.title || q.quoteNo}
                    meta={(
                      <>
                        <Text type="secondary" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {q.customerName || '未填客户'}
                        </Text>
                        <Tag color={meta.color} style={{ marginInlineEnd: 0 }}>{meta.label}</Tag>
                      </>
                    )}
                    right={<Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{whenText(q.updatedAt)}</Text>}
                  />
                );
              })}
            </AsyncState>
          )}
        </Panel>
      </div>
    </div>
  );
}

/** 审计 action（`METHOD /api/path`）→ 人话。未知路径原样展示，不猜 */
const PATH_LABELS: Array<[string, string]> = [
  ['/api/orders', '接单'],
  ['/api/quotes', '报价'],
  ['/api/plans', '方案'],
  ['/api/products', '产品库'],
  ['/api/media', 'AI 生成'],
  ['/api/canvas', 'AI 画布'],
  ['/api/knowledge', '知识库'],
  ['/api/team', '团队'],
  ['/api/agent', '接入配置'],
  ['/api/tenants', '工作台设置'],
  ['/api/content', '内容提取'],
  ['/api/lighting', '智能灯光'],
  ['/api/layout', '点位布局'],
  ['/api/agents', '智能体'],
  ['/api/benchmark', '对标情报'],
  ['/api/feedback', '反馈工单'],
  ['/api/admin', '数据备份'],
  ['/api/desktop', '桌面设置'],
];

/**
 * 不按 HTTP 方法拼前缀的动作。
 *
 * 报价试算 `POST /api/quotes/preview` 只做预览、不落库，
 * 按通用规则会显示成「新建报价」，与审计里的真实动作不符。
 */
const EXACT_LABELS: Array<[string, string]> = [
  ['/api/quotes/preview', '预览报价'],
];

/**
 * 客户侧公开动作（回执、确认）本身就是「一件事」，不再拼「新建 / 更新」——
 * 否则会出现「新建客户确认报价」这种读不通的文案。
 */
const PUBLIC_LABELS: Array<[string, string]> = [
  ['/api/public/quotes', '客户查看或确认报价'],
  ['/api/public/plans', '客户查看方案'],
];

const METHOD_LABELS: Record<string, string> = { POST: '新建', PUT: '保存', PATCH: '更新', DELETE: '删除' };

function activityLabel(a: DashboardActivityItem): string {
  const path = a.path ?? '';
  const exact = EXACT_LABELS.find(([prefix]) => path.startsWith(prefix));
  if (exact) return exact[1];
  const publicHit = PUBLIC_LABELS.find(([prefix]) => path.startsWith(prefix));
  if (publicHit) return publicHit[1];
  const hit = PATH_LABELS.find(([prefix]) => path.startsWith(prefix));
  if (!hit) return a.action;
  return `${METHOD_LABELS[a.method ?? ''] ?? (a.method ?? '')}${hit[1]}`;
}

/**
 * 今日动态 + 待处理事项。
 *
 * 今日动态优先复用审计接口：销售等没有 platform:audit:view 的角色，
 * 后端返回 `activities: null`，整块**直接不渲染** —— 以前的做法是照常请求再弹 403，
 * 每次进首页都收到一条与自己无关的报错，看起来像系统坏了。
 */
export function ActivityAndPending({
  summary,
  loading,
}: {
  summary: DashboardSummary | null;
  loading: boolean;
}): ReactNode {
  const navigate = useNavigate();
  const { token } = useToken();

  if (!summary) {
    if (!loading) return null;
    return (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14, marginBottom: 20 }}>
        {[0, 1].map((i) => (
          <Panel key={i} title={i === 0 ? '今日动态' : '待处理事项'}>
            <Skeleton active paragraph={{ rows: 4 }} title={false} />
          </Panel>
        ))}
      </div>
    );
  }

  /**
   * 待处理的三个落地地址必须带**同样的多状态参数**（1.6.1）：
   * 卡片显示的是 new+qualified / failed+unknown+interrupted 的合计，
   * 链接只带其中一种状态的话，点进去的条数只有卡片的一半。
   */
  const pendingRows = [
    { key: 'leads', label: '待跟进线索', hint: '还没确认需求', count: summary.pending.leads, route: '/order?status=new,qualified' },
    { key: 'quotes', label: '待确认报价', hint: '已定稿，等客户回话', count: summary.pending.quotes, route: '/quote?status=issued' },
    { key: 'tasks', label: '失败 / 中断任务', hint: '需要重发或补跑', count: summary.pending.tasks, route: '/tasks?status=failed,unknown,interrupted' },
  ].filter((r) => r.count !== null);

  const totalPending = pendingRows.reduce((sum, r) => sum + (r.count ?? 0), 0);

  // 两个区块都无权限时整段不渲染（不留下两块空白卡片）
  if (summary.activities === null && pendingRows.length === 0) return null;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14, marginBottom: 20 }}>
      {summary.activities !== null ? (
        <Panel title="今日动态" extra={<Text type="secondary" style={{ fontSize: 12 }}>按操作时间倒序</Text>}>
          {summary.activities.length === 0 ? (
            <EmptyLine text="今天还没有操作记录" />
          ) : (
            <Timeline
              style={{ marginTop: 4 }}
              items={summary.activities.map((a) => ({
                key: a.id,
                color: a.ok ? token.colorPrimary : token.colorError,
                icon: a.ok ? undefined : <CloseCircleFilled style={{ color: token.colorError }} />,
                content: (
                  <div style={{ marginBottom: 2 }}>
                    <Text style={{ fontSize: 13 }}>{activityLabel(a)}</Text>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                      <Text type="secondary" style={{ fontSize: 12 }}>{a.actorName ?? '系统'}</Text>
                      <Text type="secondary" style={{ fontSize: 12 }}>{whenText(a.createdAt)}</Text>
                      {a.ok ? null : <Tag color="red" style={{ marginInlineEnd: 0 }}>未成功</Tag>}
                    </div>
                  </div>
                ),
              }))}
            />
          )}
        </Panel>
      ) : null}

      {pendingRows.length > 0 ? (
        <Panel title="待处理事项" extra={<Text type="secondary" style={{ fontSize: 12 }}>按真实待办聚合</Text>}>
          {totalPending === 0 ? (
            <EmptyLine text="今天没有待处理" />
          ) : (
            pendingRows.map((r) => (
              <RecentRow
                key={r.key}
                onClick={() => navigate(r.route)}
                title={(
                  <>
                    <span style={{ fontWeight: 600, marginRight: 6 }}>{r.count}</span>
                    {r.label}
                  </>
                )}
                meta={<Text type="secondary" style={{ fontSize: 12 }}>{r.hint}</Text>}
                right={<ArrowRightOutlined style={{ color: token.colorTextTertiary }} />}
              />
            ))
          )}
        </Panel>
      ) : null}
    </div>
  );
}

/** 对话入口旁的「试试这样问」：原来三张快捷卡保留能力，改成一行小标签，不再占一整排卡片 */
export const PROMPT_SUGGESTIONS = [
  { key: 'video', label: '出一条视频', prompt: '把客厅观影场景图做成一条 10 秒动态视频' },
  { key: 'copy', label: '文案仿写', prompt: '帮我写一条今天水电交底工地的朋友圈文案' },
  { key: 'agent', label: '找个智能体', prompt: '推荐一个适合短视频脚本创作的智能体' },
] as const;

export function PromptSuggestions({ onPick }: { onPick: (prompt: string) => void }): ReactNode {
  const { token } = useToken();
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'center', marginBottom: 24 }}>
      <Text type="secondary" style={{ fontSize: 12 }}>
        <ClockCircleOutlined style={{ marginInlineEnd: 4 }} />
        试试这样问
      </Text>
      {PROMPT_SUGGESTIONS.map((s) => (
        <span
          key={s.key}
          role="button"
          tabIndex={0}
          onClick={() => onPick(s.prompt)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onPick(s.prompt);
            }
          }}
          style={{
            fontSize: 12,
            padding: '3px 12px',
            borderRadius: 9999,
            border: `1px solid ${token.colorBorderSecondary}`,
            background: token.colorBgContainer,
            color: token.colorTextSecondary,
            cursor: 'pointer',
            userSelect: 'none',
          }}
        >
          {s.label}
        </span>
      ))}
    </div>
  );
}
