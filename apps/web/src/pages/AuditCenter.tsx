import {
  CameraOutlined,
  ReloadOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Checkbox,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  theme,
} from 'antd';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/PageHeader';
import { AsyncState } from '../components/AsyncState';
import { ListFilterBar, useListFilters, useMemberOptions } from '../components/ListFilterBar';
import { api } from '../lib/api';
import { effectivePermissions } from '../lib/permissions';
import { useAuth } from '../store/AuthContext';
import { pageContainerStyle } from '../theme/tokens';
import { PAGE_TITLES } from '../data/pageTitles';

const { Text } = Typography;
const { useToken } = theme;

interface AuditRow {
  id: string;
  createdAt: string;
  tenantId: string | null;
  actorId: string | null;
  /** 发起人姓名（后端补全；账号已删或系统动作时为 null） */
  actorName: string | null;
  actorKind: 'USER' | 'AGENT' | 'SYSTEM';
  action: string;
  method: string | null;
  path: string | null;
  statusCode: number | null;
  ok: boolean;
  requestId: string | null;
  payloadDigest: string | null;
  durationMs: number | null;
  snapshotId: string | null;
}

interface AuditResponse {
  /** 本页条数（老字段） */
  count: number;
  /** 当前筛选条件下的总条数 */
  total: number;
  page: number;
  pageSize: number;
  /** true = 请求的起始日早于保留期，已被裁到 90 天前 */
  rangeClamped: boolean;
  rows: AuditRow[];
}

interface SnapshotRow {
  id: string;
  label: string;
  trigger: 'MANUAL' | 'AUTO';
  counts: Record<string, number>;
  sizeBytes: number;
  restoredAt: string | null;
  createdAt: string;
  prefix: string;
}

/**
 * 一次请求（同一个 X-Request-Id）下的若干审计动作。
 *
 * 拦截器给每个请求都写一条审计，客户端（含 Agent / MCP）带同一个 X-Request-Id
 * 连发多次时，这些行就是「同一次任务」的多个步骤。平铺展示时用户只能逐行扫
 * 「时间 / 动作 / requestId」，自己脑内拼顺序；按 requestId 归组后一次展开就能看全过程。
 * 没有 requestId 的历史行（理论上是空的，拦截器恒生成）各自成组，不与别人混。
 */
interface AuditGroup {
  key: string;
  requestId: string | null;
  /** 组内按时间正序：先发生的动作在上 */
  rows: AuditRow[];
}

/**
 * 外层分组：**成员 × 天**。
 *
 * 为什么要这一层：审计是只增的流水，一屏 50 条里同一个人同一上午能占掉大半个屏幕，
 * 「谁动得多、谁出过错」反而看不出来。按人按天折叠后，组头一行就说清
 * 「张三 · 12-15 · 12 次操作 / 失败 1」，点开再按 requestId 看一次请求的完整步骤。
 *
 * 日期用 **Asia/Shanghai** 切分（不是浏览器本地时区）：后端按东八区整天过滤，
 * 两边口径不一致的话，筛「12-15」会混进 12-14 的记录。
 */
interface MemberDayGroup {
  key: string;
  actorId: string | null;
  actorName: string;
  actorKind: AuditRow['actorKind'];
  tenantId: string | null;
  /** MM-DD */
  dayLabel: string;
  rows: AuditRow[];
  requests: AuditGroup[];
  failed: number;
}

/** 审计时间 → 东八区的日历日（YYYY-MM-DD）。不引时区插件：固定 +08:00 与后端同口径 */
function shanghaiDay(iso: string): string {
  return new Date(Date.parse(iso) + 8 * 3600_000).toISOString().slice(0, 10);
}

const ACTOR_META: Record<AuditRow['actorKind'], { label: string; color: string }> = {
  USER: { label: '人操作', color: 'blue' },
  AGENT: { label: '机器调用', color: 'purple' },
  SYSTEM: { label: '系统', color: 'default' },
};

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

/**
 * 审计与快照。
 *
 * 两个板块此前只有接口没有界面：
 * - 审计：写是全局拦截器兜底记的，但没有任何页面能查；登录/注册记录还没有租户上下文，
 *   平台侧原先按 tenantId 过滤后永远看不到。
 * - 快照：破坏性操作会自动打底，手动打点与还原也只有接口。
 *
 * 路由门槛是 platform:audit:view（租户管理员与平台管理员都有）；
 * 快照动作另外要求 tenant:member:manage，没权限时只读并以说明代替按钮。
 */
export function AuditCenter(): ReactNode {
  const { message } = AntApp.useApp();
  const { token } = useToken();
  const { user } = useAuth();
  const perms = useMemo(() => effectivePermissions(user), [user]);
  const canViewAudit = perms.has('platform:audit:view');
  const canManageSnapshots = perms.has('tenant:member:manage');
  // 只按 activeTenantId 精确命中（1.6.3，与后端 B2 同一口径）；查不到就不带租户，不回退第一条
  const activeTenantId = user?.activeTenantId;
  const activeTenantName = (activeTenantId
    ? user?.memberships.find((m) => m.tenantId === activeTenantId)?.tenantName
    : undefined) ?? '当前租户';

  const [auditRows, setAuditRows] = useState<AuditRow[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditClamped, setAuditClamped] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  // 筛选状态即 URL（可复制分享），页面自己不另存一份，避免两处真相
  const { filters, patch, reset, activeCount } = useListFilters(50);
  // 操作者类型不在统一筛选栏的 6 个参数里，但它是既有能力，保留并同样写进 URL（kind）
  const [searchParams, setSearchParams] = useSearchParams();
  const actorKind = (searchParams.get('kind') ?? '') as AuditRow['actorKind'] | '';
  const setActorKind = useCallback((v: string): void => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (v) next.set('kind', v); else next.delete('kind');
      return next;
    }, { replace: true });
  }, [setSearchParams]);
  const { members } = useMemberOptions(canViewAudit);

  const [snapshots, setSnapshots] = useState<SnapshotRow[]>([]);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);

  const [snapshotModalOpen, setSnapshotModalOpen] = useState(false);
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [snapshotSaving, setSnapshotSaving] = useState(false);

  const [restoreTarget, setRestoreTarget] = useState<SnapshotRow | null>(null);
  const [restoreConfirm, setRestoreConfirm] = useState('');
  const [dropNewer, setDropNewer] = useState(true);
  const [restoring, setRestoring] = useState(false);

  const loadAudit = useCallback(async (): Promise<void> => {
    if (!canViewAudit) return;
    setAuditLoading(true);
    setAuditError(null);
    try {
      const query = new URLSearchParams({ page: String(filters.page), pageSize: String(filters.pageSize) });
      if (filters.q.trim()) query.set('q', filters.q.trim());
      // 成员多选：后端接受重复参数或逗号分隔，这里用逗号（URL 更短）
      if (filters.member.length > 0) query.set('actorId', filters.member.join(','));
      if (filters.from) query.set('from', filters.from);
      if (filters.to) query.set('to', filters.to);
      if (actorKind) query.set('actorKind', actorKind);
      const res = await api<AuditResponse>(`/api/agent/audit?${query.toString()}`);
      setAuditRows(res.rows ?? []);
      setAuditTotal(res.total ?? 0);
      setAuditClamped(Boolean(res.rangeClamped));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setAuditError(msg);
      setAuditRows([]);
      setAuditTotal(0);
    } finally {
      setAuditLoading(false);
    }
  }, [actorKind, canViewAudit, filters]);

  const loadSnapshots = useCallback(async (): Promise<void> => {
    if (!canManageSnapshots) return;
    setSnapshotLoading(true);
    setSnapshotError(null);
    try {
      const rows = await api<SnapshotRow[]>('/api/agent/snapshots?limit=50');
      setSnapshots(rows ?? []);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setSnapshotError(msg);
      setSnapshots([]);
    } finally {
      setSnapshotLoading(false);
    }
  }, [canManageSnapshots]);

  /** 平铺行 → 成员 × 天 分组；组内再按 requestId 折叠（与之前的展开口径一致） */
  const memberDayGroups = useMemo<MemberDayGroup[]>(() => {
    const outer = new Map<string, MemberDayGroup>();
    for (const row of auditRows) {
      const day = shanghaiDay(row.createdAt);
      const key = `${row.actorId ?? 'system'}|${day}`;
      let group = outer.get(key);
      if (!group) {
        group = {
          key,
          actorId: row.actorId,
          actorName: row.actorName ?? (row.actorId ? row.actorId.slice(0, 8) : '系统'),
          actorKind: row.actorKind,
          tenantId: row.tenantId,
          dayLabel: day.slice(5),
          rows: [],
          requests: [],
          failed: 0,
        };
        outer.set(key, group);
      }
      group.rows.push(row);
      if (!row.ok) group.failed += 1;
    }
    for (const group of outer.values()) {
      // 组内先按 requestId 折叠，组内动作按时间正序（先发生的在上）
      const byRequest = new Map<string, AuditGroup>();
      for (const row of group.rows) {
        const key = row.requestId ?? `audit:${row.id}`;
        const rg = byRequest.get(key);
        if (rg) rg.rows.push(row);
        else byRequest.set(key, { key, requestId: row.requestId, rows: [row] });
      }
      const requests = [...byRequest.values()];
      for (const rg of requests) rg.rows.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
      requests.sort((a, b) =>
        Date.parse(b.rows[b.rows.length - 1].createdAt) - Date.parse(a.rows[a.rows.length - 1].createdAt));
      group.requests = requests;
      group.rows.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    }
    // 组间：日期新的在前；同一天按最后一次动作倒序
    const groups = [...outer.values()];
    groups.sort((a, b) => {
      if (a.dayLabel !== b.dayLabel) return a.dayLabel < b.dayLabel ? 1 : -1;
      const at = a.rows[a.rows.length - 1]?.createdAt ?? '';
      const bt = b.rows[b.rows.length - 1]?.createdAt ?? '';
      return Date.parse(bt) - Date.parse(at);
    });
    return groups;
  }, [auditRows]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  useEffect(() => {
    void loadSnapshots();
  }, [loadSnapshots]);

  const createSnapshot = async (): Promise<void> => {
    const label = snapshotLabel.trim();
    if (!label) {
      message.error('请填写快照标签，出事时要靠它认出是哪一步打的底');
      return;
    }
    setSnapshotSaving(true);
    try {
      await api('/api/agent/snapshots', {
        method: 'POST',
        body: JSON.stringify({ label, trigger: 'manual' }),
      });
      setSnapshotModalOpen(false);
      setSnapshotLabel('');
      message.success('快照已创建');
      await loadSnapshots();
      await loadAudit();
    } catch (err: unknown) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSnapshotSaving(false);
    }
  };

  const openRestore = (row: SnapshotRow): void => {
    setRestoreTarget(row);
    setRestoreConfirm('');
    setDropNewer(true);
  };

  const confirmRestore = async (): Promise<void> => {
    if (!restoreTarget) return;
    if (restoreConfirm.trim() !== restoreTarget.prefix) {
      message.error(`确认串应为快照 ID 前 8 位：${restoreTarget.prefix}`);
      return;
    }
    setRestoring(true);
    try {
      const res = await api<{
        ok: boolean;
        restored: Record<string, number>;
        removed: Record<string, number>;
        failures: { table: string; key: string; reason: string }[];
        warning: string;
      }>(`/api/agent/snapshots/${restoreTarget.id}/restore`, {
        method: 'POST',
        body: JSON.stringify({ confirm: restoreTarget.prefix, dropNewer }),
      });
      if (res.ok) {
        message.success(`已还原到快照 ${restoreTarget.prefix}`);
      } else {
        message.warning(res.warning || `还原不完整：${res.failures.length} 条未写回`);
      }
      setRestoreTarget(null);
      await loadSnapshots();
      await loadAudit();
    } catch (err: unknown) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setRestoring(false);
    }
  };

  const tenantLabel = (tenantId: string | null): ReactNode => {
    if (!tenantId) return <Tag>平台级（无租户）</Tag>;
    if (tenantId === activeTenantId) return <Tag>{activeTenantName}</Tag>;
    return <Text type="secondary" style={{ fontSize: 12 }}>{tenantId.slice(0, 8)}</Text>;
  };

  return (
    <div style={pageContainerStyle}>
      <PageHeader
        title={PAGE_TITLES['/audit']}
        description="谁在什么时候动了什么，以及出事前有没有可回滚的底"
        extra={(
          <Space>
            <Button icon={<ReloadOutlined />} loading={auditLoading || snapshotLoading} onClick={() => { void loadAudit(); void loadSnapshots(); }}>
              刷新
            </Button>
          </Space>
        )}
      />

      <Card
        title="操作审计"
        style={{ marginBottom: 16 }}
        styles={{ body: { padding: 16 } }}
      >
        {!canViewAudit ? (
          <Alert type="warning" showIcon title="当前角色没有查看审计的权限（platform:audit:view）" />
        ) : (
          <>
            <ListFilterBar
              filters={filters}
              onPatch={patch}
              onReset={reset}
              total={auditTotal}
              // 「共 N 条」是审计**行数**，表格按「成员 × 天」折叠后组数更少：
              // 不补这一句，用户会以为分页与表格行数对不上（1.5.6 反馈）
              totalHint={`本页归并为 ${memberDayGroups.length} 组`}
              members={members}
              me={user ? { id: user.id, displayName: user.displayName } : null}
              loading={auditLoading}
              extra={(
                <Select
                  allowClear
                  placeholder="操作者类型"
                  style={{ width: 140 }}
                  value={actorKind || undefined}
                  onChange={(v) => setActorKind(v ?? '')}
                  options={[
                    { value: 'USER', label: '人操作' },
                    { value: 'AGENT', label: '机器调用' },
                    { value: 'SYSTEM', label: '系统' },
                  ]}
                />
              )}
            />
            <Text type="secondary" style={{ fontSize: 12, display: 'block', margin: '10px 0' }}>
              只记写操作，保留 90 天。平台管理员额外可见登录/注册等「还没有租户上下文」的部署级记录。
              请求体只存 SHA-256 前 128 位摘要，不存正文。按「成员 · 日期」折叠，
              展开后按 X-Request-Id 拆成一次次请求，再展开看这一次的完整步骤。
            </Text>
            {auditClamped ? (
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 10 }}
                title="起始日期已被收敛到保留期内"
                description="审计只保留 90 天，更早的记录已清理，区间已按 90 天前起算。"
              />
            ) : null}
            <AsyncState
              loading={auditLoading}
              error={auditError}
              empty={memberDayGroups.length === 0}
              onRetry={() => void loadAudit()}
              emptyText={activeCount > 0 ? '没有符合筛选条件的记录' : '暂无审计记录'}
              emptyHint={activeCount > 0
                ? '当前条件下一条都没有 —— 试试放宽日期范围、清空关键字，或点筛选栏的「重置」。'
                : '有写操作发生时会自动记在这里（只记写操作，读请求不入库）。'}
            >
              <Table<MemberDayGroup>
                rowKey="key"
                size="small"
                dataSource={memberDayGroups}
                scroll={{ x: 'max-content' }}
                pagination={{
                  current: filters.page,
                  pageSize: filters.pageSize,
                  total: auditTotal,
                  showSizeChanger: true,
                  pageSizeOptions: [20, 50, 100],
                  onChange: (p, ps) => patch({ page: p, pageSize: ps }, { keepPage: true }),
                }}
                expandable={{
                  expandedRowRender: (group) => (
                    <Table<AuditGroup>
                      rowKey="key"
                      size="small"
                      pagination={false}
                      dataSource={group.requests}
                      expandable={{
                        // 只有一步的请求没有「展开」的意义，不显示展开箭头
                        rowExpandable: (rg) => rg.rows.length > 1,
                        expandedRowRender: (rg) => (
                          <Table<AuditRow>
                            rowKey="id"
                            size="small"
                            pagination={false}
                            dataSource={rg.rows}
                            columns={[
                              {
                                title: '时间',
                                dataIndex: 'createdAt',
                                width: 120,
                                render: (v: string) => dayjs(v).format('HH:mm:ss.SSS'),
                              },
                              { title: '动作', dataIndex: 'action', ellipsis: true },
                              {
                                title: '结果',
                                dataIndex: 'ok',
                                width: 80,
                                render: (ok: boolean, row) => (
                                  <Tag color={ok ? 'success' : 'error'}>{row.statusCode ?? (ok ? 200 : 500)}</Tag>
                                ),
                              },
                              {
                                title: '耗时',
                                dataIndex: 'durationMs',
                                width: 90,
                                render: (v: number | null) => (v === null ? '-' : `${v} ms`),
                              },
                              {
                                title: '摘要（SHA-256 前 128 位）',
                                dataIndex: 'payloadDigest',
                                width: 170,
                                render: (v: string | null) => (
                                  v ? <Tooltip title={v}><Text code style={{ fontSize: 12 }}>{v.slice(0, 12)}…</Text></Tooltip> : <Text type="secondary">-</Text>
                                ),
                              },
                            ]}
                          />
                        ),
                      }}
                      columns={[
                        {
                          title: '时间',
                          dataIndex: 'createdAt',
                          width: 110,
                          render: (_v: string, rg) => dayjs(rg.rows[0].createdAt).format('HH:mm:ss'),
                        },
                        {
                          title: '动作',
                          dataIndex: 'action',
                          ellipsis: true,
                          render: (_v: string, rg) => (
                            <Text ellipsis={{ tooltip: rg.rows[0].action }} style={{ maxWidth: 320 }}>
                              {rg.rows[0].action}
                            </Text>
                          ),
                        },
                        {
                          title: '步骤',
                          dataIndex: 'requestId',
                          width: 80,
                          render: (_v: string | null, rg) => (
                            <Text type={rg.rows.length > 1 ? undefined : 'secondary'}>{rg.rows.length} 步</Text>
                          ),
                        },
                        {
                          title: '结果',
                          dataIndex: 'ok',
                          width: 110,
                          render: (_v: boolean, rg) => {
                            const failed = rg.rows.filter((r) => !r.ok).length;
                            return failed > 0
                              ? <Tag color="error">{failed}/{rg.rows.length} 失败</Tag>
                              : <Tag color="success">{rg.rows.length > 1 ? '全部通过' : (rg.rows[0].statusCode ?? 200)}</Tag>;
                          },
                        },
                        {
                          title: '请求 ID',
                          dataIndex: 'requestId',
                          width: 200,
                          ellipsis: true,
                          render: (v: string | null) => <Text code style={{ fontSize: 12 }}>{v ?? '-'}</Text>,
                        },
                        {
                          title: '耗时',
                          dataIndex: 'durationMs',
                          width: 90,
                          render: (_v: number | null, rg) => `${rg.rows.reduce((sum, r) => sum + (r.durationMs ?? 0), 0)} ms`,
                        },
                      ]}
                    />
                  ),
                }}
                columns={[
                  {
                    // 组头一行说清「谁 · 哪天 · 做了几次 / 错了几次」，这就是折叠要解决的问题
                    title: '分组（成员 · 日期 · 次数）',
                    dataIndex: 'key',
                    ellipsis: true,
                    render: (_v: string, group) => (
                      <Space size={6}>
                        <Text strong>{group.actorName}</Text>
                        <Text type="secondary">·</Text>
                        <Text>{group.dayLabel}</Text>
                        <Text type="secondary">·</Text>
                        <Text>{group.rows.length} 次操作</Text>
                        {group.failed > 0 ? (
                          <Text type="danger">/ 失败 {group.failed}</Text>
                        ) : null}
                      </Space>
                    ),
                  },
                  {
                    title: '操作者',
                    dataIndex: 'actorKind',
                    width: 110,
                    render: (_v: string, group) => {
                      const meta = ACTOR_META[group.actorKind] ?? ACTOR_META.SYSTEM;
                      return <Tag>{meta.label}</Tag>;
                    },
                  },
                  {
                    title: '来源',
                    dataIndex: 'tenantId',
                    width: 150,
                    render: (_v: string | null, group) => tenantLabel(group.tenantId),
                  },
                  {
                    title: '最近一次动作',
                    dataIndex: 'key',
                    width: 280,
                    ellipsis: true,
                    render: (_v: string, group) => {
                      const last = group.rows[group.rows.length - 1];
                      return (
                        <Text type="secondary" ellipsis={{ tooltip: last?.action }}>
                          {dayjs(last?.createdAt).format('HH:mm:ss')} {last?.action}
                        </Text>
                      );
                    },
                  },
                ]}
              />
            </AsyncState>
          </>
        )}
      </Card>

      <Card
        title="数据快照"
        styles={{ body: { padding: 16 } }}
        extra={(
          <Space>
            <Button icon={<CameraOutlined />} disabled={!canManageSnapshots} onClick={() => setSnapshotModalOpen(true)}>
              手动打点
            </Button>
            <Button icon={<ReloadOutlined />} loading={snapshotLoading} onClick={() => void loadSnapshots()}>
              刷新
            </Button>
          </Space>
        )}
      >
        {!canManageSnapshots ? (
          <Alert
            type="info"
            showIcon
            title="查看与还原快照需要「成员管理」权限（tenant:member:manage）"
            description="快照是整租户级的回滚底，权限门槛与成员管理同级。"
          />
        ) : (
          <>
            {snapshotError ? <Alert type="error" showIcon title={snapshotError} style={{ marginBottom: 12 }} /> : null}
            <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 10 }}>
              破坏性操作（删除等）会自动打 AUTO 快照，只保留最近 20 份；手动打点的 MANUAL 快照不会自动清理。
              还原会覆盖数据库行，但无法恢复已经消耗的模型额度或已生成的文件。
            </Text>
            <Table<SnapshotRow>
              rowKey="id"
              size="small"
              loading={snapshotLoading}
              dataSource={snapshots}
              scroll={{ x: 'max-content' }}
              pagination={{ pageSize: 10, showSizeChanger: false, hideOnSinglePage: true }}
              locale={{ emptyText: '暂无快照' }}
              columns={[
                {
                  title: '创建时间',
                  dataIndex: 'createdAt',
                  width: 170,
                  render: (v: string) => dayjs(v).format('YYYY-MM-DD HH:mm:ss'),
                },
                { title: '标签', dataIndex: 'label', ellipsis: true },
                {
                  title: '类型',
                  dataIndex: 'trigger',
                  width: 100,
                  render: (v: SnapshotRow['trigger']) => (
                    <Tag>{v === 'MANUAL' ? '手动' : '自动'}</Tag>
                  ),
                },
                {
                  title: '数据量',
                  dataIndex: 'counts',
                  width: 150,
                  responsive: ['md'], /* 窄屏隐藏：还原点列表在手机上先看时间与操作 */

                  render: (counts: Record<string, number>, row) => (
                    <Space size={6}>
                      <Text>{Object.values(counts ?? {}).reduce((a, b) => a + b, 0)} 行</Text>
                      <Text type="secondary" style={{ fontSize: 12 }}>{formatBytes(row.sizeBytes)}</Text>
                    </Space>
                  ),
                },
                {
                  title: '还原记录',
                  dataIndex: 'restoredAt',
                  width: 170,
                  responsive: ['md'], /* 窄屏隐藏：同上 */

                  render: (v: string | null) => (v ? dayjs(v).format('YYYY-MM-DD HH:mm:ss') : <Text type="secondary">未还原</Text>),
                },
                {
                  title: '操作',
                  key: 'action',
                  width: 110,
                  fixed: 'right',
                  render: (_v, row) => (
                    <Button size="small" icon={<UndoOutlined />} onClick={() => openRestore(row)}>
                      还原
                    </Button>
                  ),
                },
              ]}
            />
          </>
        )}
      </Card>

      <Modal
        title="手动打快照"
        open={snapshotModalOpen}
        onCancel={() => setSnapshotModalOpen(false)}
        onOk={() => void createSnapshot()}
        okText="创建快照"
        confirmLoading={snapshotSaving}
        destroyOnHidden
      >
        <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 12 }}>
          把本租户当前的业务数据整份存成还原点。标签写清用途，例如「上线前」「改报价模板前」。
        </Text>
        <Input
          value={snapshotLabel}
          onChange={(e) => setSnapshotLabel(e.target.value)}
          maxLength={120}
          placeholder="快照标签，如：改报价模板前"
        />
      </Modal>

      <Modal
        title="还原到这份快照？"
        open={Boolean(restoreTarget)}
        onCancel={() => setRestoreTarget(null)}
        onOk={() => void confirmRestore()}
        okText="确认还原"
        okButtonProps={{ danger: true, disabled: restoreConfirm.trim() !== restoreTarget?.prefix }}
        confirmLoading={restoring}
        destroyOnHidden
      >
        {restoreTarget ? (
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="warning"
              showIcon
              title="还原是整租户级回滚"
              description="会覆盖数据库里的业务行；已消耗的模型额度与已生成的文件不会回来。"
            />
            <Text>
              快照：<Text strong>{restoreTarget.label}</Text>
              （{dayjs(restoreTarget.createdAt).format('YYYY-MM-DD HH:mm:ss')}）
            </Text>
            <div>
              <Text style={{ fontSize: 13 }}>输入快照 ID 前 8 位确认：</Text>
              <Text code style={{ marginLeft: 6 }}>{restoreTarget.prefix}</Text>
              <Input
                value={restoreConfirm}
                onChange={(e) => setRestoreConfirm(e.target.value)}
                placeholder={restoreTarget.prefix}
                style={{ marginTop: 8 }}
              />
            </div>
            <Checkbox checked={dropNewer} onChange={(e) => setDropNewer(e.target.checked)}>
              同时删除快照之后新增的数据（真正的「回到那一刻」）
            </Checkbox>
            <Text type="secondary" style={{ fontSize: 12, color: token.colorTextTertiary }}>
              ID：{restoreTarget.id}
            </Text>
          </Space>
        ) : null}
      </Modal>
    </div>
  );
}
