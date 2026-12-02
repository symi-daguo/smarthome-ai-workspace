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
import { PageHeader } from '../components/PageHeader';
import { api } from '../lib/api';
import { effectivePermissions } from '../lib/permissions';
import { useAuth } from '../store/AuthContext';
import { pageContainerStyle } from '../theme/tokens';

const { Text } = Typography;
const { useToken } = theme;

interface AuditRow {
  id: string;
  createdAt: string;
  tenantId: string | null;
  actorId: string | null;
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
  // /api/auth/me 不经过 TenantGuard，profile 上的 activeTenantId 可能为空，需回落到首个成员关系
  const activeTenantId = user?.activeTenantId ?? user?.memberships[0]?.tenantId;
  const activeTenantName = user?.memberships.find((m) => m.tenantId === activeTenantId)?.tenantName
    ?? '当前租户';

  const [auditRows, setAuditRows] = useState<AuditRow[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [actorKind, setActorKind] = useState<AuditRow['actorKind'] | undefined>();
  const [requestId, setRequestId] = useState('');
  const [requestIdInput, setRequestIdInput] = useState('');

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
      const query = new URLSearchParams({ limit: '200' });
      if (actorKind) query.set('actorKind', actorKind);
      if (requestId) query.set('requestId', requestId);
      const res = await api<{ count: number; rows: AuditRow[] }>(`/api/agent/audit?${query.toString()}`);
      setAuditRows(res.rows ?? []);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setAuditError(msg);
      setAuditRows([]);
    } finally {
      setAuditLoading(false);
    }
  }, [actorKind, canViewAudit, requestId]);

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

  const tenantLabel = (row: AuditRow): ReactNode => {
    if (!row.tenantId) return <Tag>平台级（无租户）</Tag>;
    if (row.tenantId === activeTenantId) return <Tag color="blue">{activeTenantName}</Tag>;
    return <Text type="secondary" style={{ fontSize: 12 }}>{row.tenantId.slice(0, 8)}</Text>;
  };

  return (
    <div style={pageContainerStyle}>
      <PageHeader
        title="审计与快照"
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
        extra={(
          <Space wrap>
            <Select<AuditRow['actorKind']>
              allowClear
              placeholder="操作者类型"
              style={{ width: 140 }}
              value={actorKind}
              onChange={(v) => setActorKind(v)}
              options={[
                { value: 'USER', label: '人操作' },
                { value: 'AGENT', label: '机器调用' },
                { value: 'SYSTEM', label: '系统' },
              ]}
            />
            <Input.Search
              allowClear
              placeholder="按 requestId 串联一次动作"
              style={{ width: 240 }}
              value={requestIdInput}
              onChange={(e) => setRequestIdInput(e.target.value)}
              onSearch={(v) => setRequestId(v.trim())}
            />
          </Space>
        )}
      >
        {!canViewAudit ? (
          <Alert type="warning" showIcon title="当前角色没有查看审计的权限（platform:audit:view）" />
        ) : (
          <>
            {auditError ? <Alert type="error" showIcon title={auditError} style={{ marginBottom: 12 }} /> : null}
            <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 10 }}>
              只记写操作。平台管理员额外可见登录/注册等「还没有租户上下文」的部署级记录。
              请求体只存 SHA-256 前 128 位摘要，不存正文。
            </Text>
            <Table<AuditRow>
              rowKey="id"
              size="small"
              loading={auditLoading}
              dataSource={auditRows}
              scroll={{ x: 'max-content' }}
              pagination={{ pageSize: 20, showSizeChanger: false, hideOnSinglePage: true }}
              locale={{ emptyText: '暂无审计记录' }}
              columns={[
                {
                  title: '时间',
                  dataIndex: 'createdAt',
                  width: 170,
                  render: (v: string) => dayjs(v).format('YYYY-MM-DD HH:mm:ss'),
                },
                {
                  title: '操作者',
                  dataIndex: 'actorKind',
                  width: 110,
                  render: (v: AuditRow['actorKind']) => {
                    const meta = ACTOR_META[v] ?? ACTOR_META.SYSTEM;
                    return <Tag color={meta.color}>{meta.label}</Tag>;
                  },
                },
                { title: '动作', dataIndex: 'action', width: 280, ellipsis: true },
                {
                  title: '结果',
                  dataIndex: 'ok',
                  width: 90,
                  render: (ok: boolean, row) => (
                    <Tag color={ok ? 'success' : 'error'}>
                      {row.statusCode ?? (ok ? 200 : 500)}
                    </Tag>
                  ),
                },
                { title: '来源', dataIndex: 'tenantId', width: 150, render: (_v, row) => tenantLabel(row) },
                {
                  title: '请求 ID',
                  dataIndex: 'requestId',
                  width: 190,
                  ellipsis: true,
                  render: (v: string | null) => (
                    <Text code style={{ fontSize: 12 }}>{v ?? '-'}</Text>
                  ),
                },
                {
                  title: '摘要（SHA-256 前 128 位）',
                  dataIndex: 'payloadDigest',
                  width: 180,
                  render: (v: string | null) => (
                    v ? <Tooltip title={v}><Text code style={{ fontSize: 12 }}>{v.slice(0, 12)}…</Text></Tooltip> : <Text type="secondary">-</Text>
                  ),
                },
                {
                  title: '耗时',
                  dataIndex: 'durationMs',
                  width: 90,
                  render: (v: number | null) => (v === null ? '-' : `${v} ms`),
                },
              ]}
            />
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
                    <Tag color={v === 'MANUAL' ? 'blue' : 'default'}>{v === 'MANUAL' ? '手动' : '自动'}</Tag>
                  ),
                },
                {
                  title: '数据量',
                  dataIndex: 'counts',
                  width: 150,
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
        <Text type="secondary" style={{ fontSize: 12.5, display: 'block', marginBottom: 12 }}>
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
