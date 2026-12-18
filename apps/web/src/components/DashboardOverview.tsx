import { ArrowRightOutlined, CloseCircleFilled, ReloadOutlined } from '@ant-design/icons';
import { Button, Empty, Skeleton, Tag, Timeline, Typography, theme } from 'antd';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../store/AuthContext';

const { Text, Title } = Typography;
const { useToken } = theme;

/**
 * 工作台首页的数据面板。
 *
 * 1.7.13 起首页升级为「门店作战台」：KPI、3D 客户地图、8 段 pipeline 由
 * `components/warroom/*` 负责，这个文件只保留仍被首页复用的三块：
 * 摘要数据、欢迎头、今日动态与待处理事项。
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
    return () => {
      alive.current = false;
    };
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
        marginBottom: 16,
      }}
    >
      <div style={{ minWidth: 0 }}>
        <Title level={1} style={{ margin: 0, fontSize: 'clamp(24px, 1.8vw, 26px)', lineHeight: 1.35 }}>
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

function EmptyLine({ text }: { text: string }): ReactNode {
  return (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description={<Text type="secondary" style={{ fontSize: 12 }}>{text}</Text>}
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
        <Text style={{ display: 'block', fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {title}
        </Text>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2, minWidth: 0 }}>{meta}</div>
      </div>
      {right}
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
  ['/api/map', '客户地图'],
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
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14 }}>
        {[0, 1].map((i) => (
          <Panel key={i} title={i === 0 ? '今日动态' : '待处理事项'}>
            <Skeleton active paragraph={{ rows: 4 }} title={false} />
          </Panel>
        ))}
      </div>
    );
  }

  /**
   * 待处理的三个落地地址必须带**同样的多状态参数**：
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
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14 }}>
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
