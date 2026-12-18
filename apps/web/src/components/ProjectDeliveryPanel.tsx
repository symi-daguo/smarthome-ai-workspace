import {
  CheckCircleFilled,
  ClockCircleOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import {
  App as AntApp,
  Button,
  Card,
  Col,
  DatePicker,
  Drawer,
  Form,
  Input,
  InputNumber,
  Pagination,
  Row,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  theme,
} from 'antd';
import type { TableColumnsType } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { api } from '../lib/api';
import { formatTime, formatYuan } from '../lib/format';
import { humanizeError } from '../lib/humanizeError';

const { Text } = Typography;

/** 交付链五类资源（与后端 `/api/projects/{id}/...` 的路径一一对应） */
type ResourceKey = 'coordination' | 'purchase' | 'execution' | 'acceptance' | 'aftersale';

interface ResourceMeta {
  key: ResourceKey;
  path: string;
  label: string;
  /** 列表空态与新建按钮的用词 */
  noun: string;
  description: string;
}

const RESOURCES: ResourceMeta[] = [
  {
    key: 'coordination',
    path: 'coordination-points',
    label: '水电点位',
    noun: '水电点位',
    description: '交底时逐点核对；至少 1 个点位标记为已确认，水电交底节点才算通过。',
  },
  {
    key: 'purchase',
    path: 'purchase-lines',
    label: '采购',
    noun: '采购行',
    description: '按设备逐行登记数量与单价（单价存整数分）；全部到货或取消后采购节点才算通过。',
  },
  {
    key: 'execution',
    path: 'execution-tasks',
    label: '安装调试',
    noun: '执行任务',
    description: '安装与调试分开建任务；同类任务全部完成后对应节点才算通过。',
  },
  {
    key: 'acceptance',
    path: 'acceptances',
    label: '验收',
    noun: '验收记录',
    description: '以最新一条验收结论为准；结论为「通过」时验收节点才算通过。',
  },
  {
    key: 'aftersale',
    path: 'aftersale-tickets',
    label: '售后',
    noun: '售后工单',
    description: '工单关闭即视为处理完；有未关闭工单时售后节点不通过。',
  },
];

interface CoordinationPoint {
  id: string;
  name: string;
  area: string;
  status: string;
  photoAssetId: string | null;
  note: string;
  createdAt: string;
  updatedAt: string;
}

interface PurchaseLine {
  id: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  supplier: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

interface ExecutionTask {
  id: string;
  title: string;
  kind: string;
  owner: string;
  plannedAt: string | null;
  completedAt: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

interface AcceptanceRecord {
  id: string;
  inspector: string;
  acceptedAt: string;
  result: string;
  issues: string;
  basisHash: string;
  createdAt: string;
  updatedAt: string;
}

interface AftersaleRecord {
  at?: string;
  by?: string;
  note: string;
}

interface AftersaleTicket {
  id: string;
  type: string;
  priority: string;
  status: string;
  records: AftersaleRecord[];
  createdAt: string;
  updatedAt: string;
}

type DeliveryRecord =
  | CoordinationPoint
  | PurchaseLine
  | ExecutionTask
  | AcceptanceRecord
  | AftersaleTicket;

interface PageResult {
  items: DeliveryRecord[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

interface ListState {
  items: DeliveryRecord[];
  total: number;
  loading: boolean;
  error: string | null;
  /** 1 起算的页码：后端用 limit + offset，这里保留页码给分页控件 */
  page: number;
}

/** 一页 10 条：交付记录通常按现场逐条核对，一屏看全比无限滚动更好定位 */
const PAGE_SIZE = 10;

const STATUS_TEXT: Record<ResourceKey, Record<string, string>> = {
  coordination: { pending: '待确认', confirmed: '已确认' },
  purchase: { pending: '待下单', ordered: '已下单', received: '已到货', canceled: '已取消' },
  execution: { pending: '待开始', in_progress: '进行中', done: '已完成', blocked: '阻塞' },
  acceptance: { passed: '通过', failed: '不通过' },
  aftersale: { open: '打开', processing: '处理中', closed: '已关闭' },
};

const STATUS_OPTIONS: Record<ResourceKey, { value: string; label: string }[]> = {
  coordination: [
    { value: 'pending', label: '待确认' },
    { value: 'confirmed', label: '已确认' },
  ],
  purchase: [
    { value: 'pending', label: '待下单' },
    { value: 'ordered', label: '已下单' },
    { value: 'received', label: '已到货' },
    { value: 'canceled', label: '已取消' },
  ],
  execution: [
    { value: 'pending', label: '待开始' },
    { value: 'in_progress', label: '进行中' },
    { value: 'done', label: '已完成' },
    { value: 'blocked', label: '阻塞' },
  ],
  acceptance: [
    { value: 'passed', label: '通过' },
    { value: 'failed', label: '不通过' },
  ],
  aftersale: [
    { value: 'open', label: '打开' },
    { value: 'processing', label: '处理中' },
    { value: 'closed', label: '已关闭' },
  ],
};

const KIND_TEXT: Record<string, string> = { install: '安装', commission: '调试' };
const PRIORITY_TEXT: Record<string, string> = { low: '低', normal: '普通', high: '高', urgent: '紧急' };

/** 记录当前的「状态」字段：验收没有 status，用结论 */
function recordStatus(key: ResourceKey, row: DeliveryRecord): string {
  if (key === 'acceptance') return (row as AcceptanceRecord).result;
  return (row as { status: string }).status;
}

function statusTag(key: ResourceKey, value: string): ReactNode {
  // 中性 Tag：状态只表达「走到哪一步」，不用成功 / 警告 / 错误语义色
  return <Tag style={{ marginInlineEnd: 0 }}>{STATUS_TEXT[key][value] ?? value}</Tag>;
}

function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  return formatTime(String(iso), 'ymd-hm');
}

function shortHash(hash: string): string {
  return hash ? `${hash.slice(0, 8)}…${hash.slice(-4)}` : '—';
}

export interface GateNodeView {
  key: string;
  label: string;
  valid: boolean;
  reason: string;
}

export interface ProjectDeliveryPanelProps {
  projectId: string;
  /** completion-status 的 11 个节点；null = 还没加载出来 */
  nodes: GateNodeView[] | null;
  completed: number;
  total: number;
  next: { key: string; label: string; reason: string } | null;
  /** order:write：没有写权限时只读，不渲染新建 / 编辑入口 */
  canWrite: boolean;
  /** 写成功后刷新项目详情与 11 个节点（阶段准入由后端按真实记录算） */
  onChanged: () => void;
}

/**
 * 项目「交付」工作区（1.7.7 前端）。
 *
 * 两件事分开表达，不混在一起：
 * 1. **交付进度**：completion-status 的 11 个节点（valid / reason / 下一步）逐条列出。
 *    它和页面上方 8 段「项目阶段条」不是同一套枚举 —— 阶段条是交付旅程（OrderRequest），
 *    节点是交付链准入（有真实记录才算通过），硬把 11 个塞回 8 段只会两边都不准。
 * 2. **五类记录**：水电点位 / 采购 / 安装调试 / 验收 / 售后，各自列表 + 新建 / 编辑抽屉。
 *    列表是 limit + offset 分页；窄屏用卡片，宽屏用表格，表格只在容器内横滑。
 *
 * 状态一律用中性 Tag：成功 / 警告 / 错误语义色只留给真正的「失败」提示，
 * 不用颜色表达业务进展（这是 1.7.6 黑白体系的口径）。
 */
export function ProjectDeliveryPanel({
  projectId,
  nodes,
  completed,
  total,
  next,
  canWrite,
  onChanged,
}: ProjectDeliveryPanelProps): ReactNode {
  const { token } = theme.useToken();
  const { message } = AntApp.useApp();
  const [activeKey, setActiveKey] = useState<ResourceKey>('coordination');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [kindFilter, setKindFilter] = useState<string>('');
  const [lists, setLists] = useState<Record<ResourceKey, ListState>>(() => ({
    coordination: { items: [], total: 0, loading: false, error: null, page: 1 },
    purchase: { items: [], total: 0, loading: false, error: null, page: 1 },
    execution: { items: [], total: 0, loading: false, error: null, page: 1 },
    acceptance: { items: [], total: 0, loading: false, error: null, page: 1 },
    aftersale: { items: [], total: 0, loading: false, error: null, page: 1 },
  }));
  const [editor, setEditor] = useState<{ open: boolean; key: ResourceKey; record: DeliveryRecord | null }>({
    open: false,
    key: 'coordination',
    record: null,
  });
  const [submitting, setSubmitting] = useState(false);
  const [form] = Form.useForm<Record<string, unknown>>();

  const meta = RESOURCES.find((r) => r.key === activeKey) as ResourceMeta;
  const list = lists[activeKey];

  const load = useCallback(
    async (key: ResourceKey, page: number): Promise<void> => {
      const target = RESOURCES.find((r) => r.key === key) as ResourceMeta;
      setLists((prev) => ({ ...prev, [key]: { ...prev[key], loading: true, error: null } }));
      try {
        const params = new URLSearchParams({
          limit: String(PAGE_SIZE),
          offset: String((page - 1) * PAGE_SIZE),
        });
        if (statusFilter) params.set(key === 'acceptance' ? 'result' : 'status', statusFilter);
        if (key === 'execution' && kindFilter) params.set('kind', kindFilter);
        const res = await api<PageResult>(`/api/projects/${projectId}/${target.path}?${params.toString()}`);
        setLists((prev) => ({
          ...prev,
          [key]: { items: res.items, total: res.total, loading: false, error: null, page },
        }));
      } catch (e) {
        setLists((prev) => ({
          ...prev,
          [key]: { ...prev[key], loading: false, error: humanizeError(e) },
        }));
      }
    },
    [projectId, statusFilter, kindFilter],
  );

  // 切分区 / 改筛选时回到第 1 页重新取；筛选属于「换一个问题」，不是「翻页」
  useEffect(() => {
    void load(activeKey, 1);
  }, [activeKey, statusFilter, kindFilter, load]);

  const switchResource = (key: ResourceKey): void => {
    setActiveKey(key);
    setStatusFilter('');
    setKindFilter('');
  };

  const openCreate = (key: ResourceKey): void => {
    form.resetFields();
    // 默认值按资源分别给：售后没有 pending 状态，验收的「状态」字段叫 result
    const defaults: Record<ResourceKey, Record<string, unknown>> = {
      coordination: { status: 'pending' },
      purchase: { status: 'pending', quantity: 1, unitPrice: 0 },
      execution: { status: 'pending' },
      acceptance: { result: 'passed', acceptedAt: dayjs() },
      aftersale: { status: 'open', priority: 'normal' },
    };
    form.setFieldsValue(defaults[key]);
    setEditor({ open: true, key, record: null });
  };

  const openEdit = (key: ResourceKey, record: DeliveryRecord): void => {
    form.resetFields();
    if (key === 'coordination') {
      const r = record as CoordinationPoint;
      form.setFieldsValue({
        name: r.name,
        area: r.area || '',
        status: r.status,
        photoAssetId: r.photoAssetId ?? '',
        note: r.note || '',
      });
    } else if (key === 'purchase') {
      const r = record as PurchaseLine;
      form.setFieldsValue({
        name: r.name,
        quantity: r.quantity,
        unitPrice: Number((r.unitPriceCents / 100).toFixed(2)),
        supplier: r.supplier || '',
        status: r.status,
      });
    } else if (key === 'execution') {
      const r = record as ExecutionTask;
      form.setFieldsValue({
        title: r.title,
        kind: r.kind,
        owner: r.owner || '',
        plannedAt: r.plannedAt ? dayjs(r.plannedAt) : undefined,
        completedAt: r.completedAt ? dayjs(r.completedAt) : undefined,
        status: r.status,
      });
    } else if (key === 'acceptance') {
      const r = record as AcceptanceRecord;
      form.setFieldsValue({
        inspector: r.inspector,
        acceptedAt: r.acceptedAt ? dayjs(r.acceptedAt) : dayjs(),
        result: r.result,
        issues: r.issues || '',
        basisHash: r.basisHash || '',
      });
    } else {
      const r = record as AftersaleTicket;
      form.setFieldsValue({
        type: r.type,
        priority: r.priority,
        status: r.status,
        recordBy: '',
        recordNote: '',
      });
    }
    setEditor({ open: true, key, record });
  };

  const closeEditor = (): void => setEditor((prev) => ({ ...prev, open: false }));

  const submit = async (): Promise<void> => {
    const key = editor.key;
    const values = await form.validateFields();
    const isEdit = Boolean(editor.record);
    const base = `/api/projects/${projectId}/${(RESOURCES.find((r) => r.key === key) as ResourceMeta).path}`;
    const url = isEdit ? `${base}/${(editor.record as { id: string }).id}` : base;

    let body: Record<string, unknown>;
    if (key === 'coordination') {
      body = {
        name: values.name,
        area: values.area || '',
        status: values.status,
        photoAssetId: values.photoAssetId || '',
        note: values.note || '',
      };
    } else if (key === 'purchase') {
      body = {
        name: values.name,
        quantity: Number(values.quantity ?? 1),
        // 界面按元输入，提交一律换算成整数分：浮点直接乘 100 会出现 19.99 → 1998.9999
        unitPriceCents: Math.round(Number(values.unitPrice ?? 0) * 100),
        supplier: values.supplier || '',
        status: values.status,
      };
    } else if (key === 'execution') {
      const plannedAt = values.plannedAt as Dayjs | undefined;
      const completedAt = values.completedAt as Dayjs | undefined;
      body = {
        title: values.title,
        kind: values.kind,
        owner: values.owner || '',
        ...(plannedAt ? { plannedAt: plannedAt.toISOString() } : {}),
        ...(completedAt ? { completedAt: completedAt.toISOString() } : {}),
        status: values.status,
      };
    } else if (key === 'acceptance') {
      const acceptedAt = values.acceptedAt as Dayjs | undefined;
      body = {
        inspector: values.inspector,
        ...(acceptedAt ? { acceptedAt: acceptedAt.toISOString() } : {}),
        result: values.result,
        issues: values.issues || '',
        basisHash: values.basisHash || '',
      };
    } else {
      const previous = isEdit ? (editor.record as AftersaleTicket).records ?? [] : [];
      const note = String(values.recordNote ?? '').trim();
      const nextRecords: AftersaleRecord[] = note
        ? [...previous, { at: dayjs().format('YYYY-MM-DD HH:mm'), by: String(values.recordBy ?? '').trim(), note }]
        : previous;
      body = {
        type: values.type,
        priority: values.priority,
        status: values.status,
        records: nextRecords,
      };
    }

    setSubmitting(true);
    try {
      await api(url, { method: isEdit ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      message.success(isEdit ? '已保存' : '已新建');
      closeEditor();
      await load(key, list.page);
      onChanged();
    } catch (e) {
      message.error(humanizeError(e));
    } finally {
      setSubmitting(false);
    }
  };

  const columns: TableColumnsType<DeliveryRecord> = useMemo(() => {
    const action: TableColumnsType<DeliveryRecord>[number] = {
      title: '操作',
      key: 'action',
      width: canWrite ? 84 : 88,
      render: (_: unknown, row) => (
        <Space size={4}>
          {canWrite ? (
            <Button size="small" type="text" icon={<EditOutlined />} aria-label="编辑" onClick={() => openEdit(activeKey, row)}>
              编辑
            </Button>
          ) : (
            <Text type="secondary" style={{ fontSize: 12 }}>只读</Text>
          )}
        </Space>
      ),
    };

    if (activeKey === 'coordination') {
      return [
        {
          title: '点位',
          dataIndex: 'name',
          width: 220,
          render: (_: unknown, row) => {
            const r = row as CoordinationPoint;
            return (
              <div style={{ minWidth: 0 }}>
                <Text strong style={{ fontSize: 13 }}>{r.name}</Text>
                <div><Text type="secondary" style={{ fontSize: 11 }}>{r.area || '未填区域'}</Text></div>
              </div>
            );
          },
        },
        { title: '状态', dataIndex: 'status', width: 96, render: (v: string) => statusTag('coordination', v) },
        {
          title: '照片',
          dataIndex: 'photoAssetId',
          width: 88,
          render: (v: string | null) => <Text type="secondary" style={{ fontSize: 12 }}>{v ? '已关联' : '—'}</Text>,
        },
        {
          title: '备注',
          dataIndex: 'note',
          ellipsis: true,
          render: (v: string) => <Text type="secondary" style={{ fontSize: 12 }}>{v || '—'}</Text>,
        },
        { title: '更新', dataIndex: 'updatedAt', width: 130, render: (v: string) => <Text type="secondary" style={{ fontSize: 12 }}>{fmtDate(v)}</Text> },
        action,
      ];
    }
    if (activeKey === 'purchase') {
      return [
        {
          title: '采购项',
          dataIndex: 'name',
          width: 200,
          render: (_: unknown, row) => {
            const r = row as PurchaseLine;
            return (
              <div style={{ minWidth: 0 }}>
                <Text strong style={{ fontSize: 13 }}>{r.name}</Text>
                <div><Text type="secondary" style={{ fontSize: 11 }}>{r.supplier || '未填供应商'}</Text></div>
              </div>
            );
          },
        },
        { title: '数量', dataIndex: 'quantity', width: 72, align: 'right', className: 'app-num' },
        { title: '单价（元）', dataIndex: 'unitPriceCents', width: 110, align: 'right', className: 'app-num', render: (v: number) => formatYuan(v) },
        {
          title: '小计（元）',
          key: 'subtotal',
          width: 110,
          align: 'right',
          className: 'app-num',
          render: (_: unknown, row) => {
            const r = row as PurchaseLine;
            return formatYuan(r.quantity * r.unitPriceCents);
          },
        },
        { title: '状态', dataIndex: 'status', width: 96, render: (v: string) => statusTag('purchase', v) },
        action,
      ];
    }
    if (activeKey === 'execution') {
      return [
        {
          title: '任务',
          dataIndex: 'title',
          width: 220,
          render: (_: unknown, row) => {
            const r = row as ExecutionTask;
            return (
              <div style={{ minWidth: 0 }}>
                <Text strong style={{ fontSize: 13 }}>{r.title}</Text>
                <div><Text type="secondary" style={{ fontSize: 11 }}>{r.owner || '未指定负责人'}</Text></div>
              </div>
            );
          },
        },
        { title: '类型', dataIndex: 'kind', width: 80, render: (v: string) => <Tag style={{ marginInlineEnd: 0 }}>{KIND_TEXT[v] ?? v}</Tag> },
        { title: '状态', dataIndex: 'status', width: 96, render: (v: string) => statusTag('execution', v) },
        { title: '计划', dataIndex: 'plannedAt', width: 130, render: (v: string | null) => <Text type="secondary" style={{ fontSize: 12 }}>{fmtDate(v)}</Text> },
        { title: '完成', dataIndex: 'completedAt', width: 130, render: (v: string | null) => <Text type="secondary" style={{ fontSize: 12 }}>{fmtDate(v)}</Text> },
        action,
      ];
    }
    if (activeKey === 'acceptance') {
      return [
        { title: '验收人', dataIndex: 'inspector', width: 120, render: (v: string) => <Text strong style={{ fontSize: 13 }}>{v}</Text> },
        { title: '验收时间', dataIndex: 'acceptedAt', width: 130, render: (v: string) => <Text type="secondary" style={{ fontSize: 12 }}>{fmtDate(v)}</Text> },
        { title: '结论', dataIndex: 'result', width: 88, render: (v: string) => statusTag('acceptance', v) },
        { title: '问题项', dataIndex: 'issues', ellipsis: true, render: (v: string) => <Text type="secondary" style={{ fontSize: 12 }}>{v || '—'}</Text> },
        { title: '依据 hash', dataIndex: 'basisHash', width: 130, render: (v: string) => <Text type="secondary" style={{ fontSize: 12 }}>{shortHash(v)}</Text> },
        action,
      ];
    }
    return [
      { title: '类型', dataIndex: 'type', width: 120, render: (v: string) => <Text strong style={{ fontSize: 13 }}>{v}</Text> },
      { title: '优先级', dataIndex: 'priority', width: 84, render: (v: string) => <Tag style={{ marginInlineEnd: 0 }}>{PRIORITY_TEXT[v] ?? v}</Tag> },
      { title: '状态', dataIndex: 'status', width: 96, render: (v: string) => statusTag('aftersale', v) },
      {
        title: '处理记录',
        dataIndex: 'records',
        ellipsis: true,
        render: (v: AftersaleRecord[]) => {
          if (!v.length) return <Text type="secondary" style={{ fontSize: 12 }}>—</Text>;
          const last = v[v.length - 1];
          return <Text type="secondary" style={{ fontSize: 12 }}>{v.length} 条 · {last.note}</Text>;
        },
      },
      action,
    ];
  }, [activeKey, canWrite]);

  const cardMeta = (key: ResourceKey, row: DeliveryRecord): { title: string; lines: string[] } => {
    if (key === 'coordination') {
      const r = row as CoordinationPoint;
      return { title: r.name, lines: [r.area || '未填区域', r.photoAssetId ? '已关联照片' : '无照片', r.note || '无备注'] };
    }
    if (key === 'purchase') {
      const r = row as PurchaseLine;
      return {
        title: r.name,
        lines: [
          `${r.quantity} × ¥${formatYuan(r.unitPriceCents)} = ¥${formatYuan(r.quantity * r.unitPriceCents)}`,
          r.supplier || '未填供应商',
        ],
      };
    }
    if (key === 'execution') {
      const r = row as ExecutionTask;
      return {
        title: r.title,
        lines: [KIND_TEXT[r.kind] ?? r.kind, r.owner || '未指定负责人', `计划 ${fmtDate(r.plannedAt)} · 完成 ${fmtDate(r.completedAt)}`],
      };
    }
    if (key === 'acceptance') {
      const r = row as AcceptanceRecord;
      return { title: `${r.inspector} · ${STATUS_TEXT.acceptance[r.result] ?? r.result}`, lines: [fmtDate(r.acceptedAt), r.issues || '无问题项'] };
    }
    const r = row as AftersaleTicket;
    return {
      title: `${r.type} · ${PRIORITY_TEXT[r.priority] ?? r.priority}`,
      lines: [`${r.records?.length ?? 0} 条处理记录`, r.records?.length ? r.records[r.records.length - 1].note : '暂无处理记录'],
    };
  };

  const canWriteCurrent = canWrite;

  return (
    <Space orientation="vertical" size={14} style={{ width: '100%' }}>
      {/* ---------- 交付进度：11 个节点，不塞回 8 段阶段条 ---------- */}
      <Card
        title={`交付进度 · ${completed}/${total}`}
        extra={next ? <Tag style={{ marginInlineEnd: 0 }}>下一步：{next.label}</Tag> : <Tag style={{ marginInlineEnd: 0 }}>全部通过</Tag>}
        styles={{ body: { padding: 16 } }}
      >
        {!nodes ? (
          <Card loading />
        ) : (
          <div className="gate-list">
            {nodes.map((node, index) => (
              <div key={node.key} className={`gate-row${node.valid ? ' is-valid' : ''}${next?.key === node.key ? ' is-next' : ''}`}>
                <span className="gate-row__index">{String(index + 1).padStart(2, '0')}</span>
                {node.valid
                  ? <CheckCircleFilled style={{ color: token.colorText, marginTop: 3 }} />
                  : <ClockCircleOutlined style={{ color: token.colorTextTertiary, marginTop: 3 }} />}
                <div className="gate-row__body">
                  <Space size={6} wrap>
                    <Text strong={!node.valid} style={{ fontSize: 13 }}>{node.label}</Text>
                    {next?.key === node.key ? <Tag style={{ marginInlineEnd: 0 }}>下一步</Tag> : null}
                  </Space>
                  <Text type="secondary" style={{ fontSize: 12, display: 'block' }}>{node.reason}</Text>
                </div>
              </div>
            ))}
          </div>
        )}
        {next ? (
          <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 10 }}>
            下一步是「{next.label}」：{next.reason}
          </Text>
        ) : null}
      </Card>

      {/* ---------- 五类交付记录 ---------- */}
      <Card styles={{ body: { padding: 16 } }}>
        <Space orientation="vertical" size={12} style={{ width: '100%' }}>
          <Segmented
            block
            value={activeKey}
            onChange={(v) => switchResource(v as ResourceKey)}
            options={RESOURCES.map((r) => ({ value: r.key, label: r.label }))}
          />
          <Text type="secondary" style={{ fontSize: 12 }}>{meta.description}</Text>

          <Space wrap size={8}>
            <Select
              style={{ width: 150 }}
              value={statusFilter}
              onChange={setStatusFilter}
              aria-label={`${meta.noun}状态筛选`}
              options={[{ value: '', label: '全部状态' }, ...STATUS_OPTIONS[activeKey]]}
            />
            {activeKey === 'execution' ? (
              <Select
                style={{ width: 130 }}
                value={kindFilter}
                onChange={setKindFilter}
                aria-label="任务类型筛选"
                options={[
                  { value: '', label: '全部类型' },
                  { value: 'install', label: '安装' },
                  { value: 'commission', label: '调试' },
                ]}
              />
            ) : null}
            <Button icon={<ReloadOutlined />} loading={list.loading} onClick={() => void load(activeKey, list.page)}>
              刷新
            </Button>
            {canWriteCurrent ? (
              <Button type="primary" icon={<PlusOutlined />} onClick={() => openCreate(activeKey)}>
                新建{meta.noun}
              </Button>
            ) : (
              <Text type="secondary" style={{ fontSize: 12 }}>只读账号：可以查看，不能新建或修改</Text>
            )}
          </Space>

          {list.error && list.items.length === 0 ? (
            <ErrorState reason={list.error} onRetry={() => void load(activeKey, 1)} />
          ) : list.loading && list.items.length === 0 ? (
            <Card loading />
          ) : list.items.length === 0 ? (
            <EmptyState
              compact
              title={`还没有${meta.noun}`}
              description={meta.description}
              primaryAction={canWriteCurrent ? <Button onClick={() => openCreate(activeKey)}>新建{meta.noun}</Button> : undefined}
            />
          ) : (
            <>
              {list.error ? (
                <Text type="secondary" style={{ fontSize: 12 }}>本次刷新失败：{list.error}（下面是上一次成功取到的数据）</Text>
              ) : null}
              {/* 宽屏表格只在容器内横滑；窄屏改为卡片，避免把页面撑出横向滚动条 */}
              <div className="delivery-table-wrap">
                <Table<DeliveryRecord>
                  rowKey="id"
                  size="middle"
                  loading={list.loading}
                  dataSource={list.items}
                  columns={columns}
                  pagination={false}
                  scroll={{ x: 860 }}
                />
              </div>
              <div className="delivery-cards">
                {list.items.map((row) => {
                  const view = cardMeta(activeKey, row);
                  return (
                    <Card key={row.id} size="small" styles={{ body: { padding: 12 } }}>
                      <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                        <Space align="start" style={{ width: '100%', justifyContent: 'space-between' }}>
                          <Text strong style={{ fontSize: 13 }}>{view.title}</Text>
                          {statusTag(activeKey, recordStatus(activeKey, row))}
                        </Space>
                        {view.lines.map((line, i) => (
                          <Text key={`${row.id}-${i}`} type="secondary" style={{ fontSize: 12, display: 'block' }}>{line}</Text>
                        ))}
                        {canWriteCurrent ? (
                          <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(activeKey, row)}>编辑</Button>
                        ) : null}
                      </Space>
                    </Card>
                  );
                })}
              </div>
              <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
                <Text type="secondary" style={{ fontSize: 12 }}>共 {list.total} 条</Text>
                <Pagination
                  size="small"
                  current={list.page}
                  pageSize={PAGE_SIZE}
                  total={list.total}
                  showSizeChanger={false}
                  onChange={(p) => void load(activeKey, p)}
                />
              </Space>
            </>
          )}
        </Space>
      </Card>

      {/* ---------- 新建 / 编辑抽屉 ---------- */}
      <Drawer
        title={`${editor.record ? '编辑' : '新建'}${(RESOURCES.find((r) => r.key === editor.key) as ResourceMeta).noun}`}
        open={editor.open}
        onClose={closeEditor}
        size={480}
        destroyOnHidden
        extra={
          <Space>
            <Button onClick={closeEditor}>取消</Button>
            <Button type="primary" loading={submitting} onClick={() => void submit()}>保存</Button>
          </Space>
        }
      >
        <Form form={form} layout="vertical" requiredMark={false}>
          {editor.key === 'coordination' ? (
            <>
              <Form.Item name="name" label="点位名称" rules={[{ required: true, message: '请填写点位名称' }, { max: 80, message: '最多 80 字' }]}>
                <Input placeholder="如：客厅主灯线盒" />
              </Form.Item>
              <Form.Item name="area" label="区域" rules={[{ max: 80, message: '最多 80 字' }]}>
                <Input placeholder="如：客厅" />
              </Form.Item>
              <Form.Item name="status" label="状态">
                <Select options={STATUS_OPTIONS.coordination} />
              </Form.Item>
              <Form.Item name="photoAssetId" label="照片素材 ID（可选）" rules={[{ max: 64, message: '最多 64 字' }]} extra="留空表示未关联；由上传流程写入素材 id">
                <Input placeholder="MediaAsset id" />
              </Form.Item>
              <Form.Item name="note" label="备注" rules={[{ max: 500, message: '最多 500 字' }]}>
                <Input.TextArea rows={3} placeholder="现场情况、线径、特殊要求…" />
              </Form.Item>
            </>
          ) : null}

          {editor.key === 'purchase' ? (
            <>
              <Form.Item name="name" label="采购名称" rules={[{ required: true, message: '请填写采购名称' }, { max: 120, message: '最多 120 字' }]}>
                <Input placeholder="如：智能开关（三开）" />
              </Form.Item>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="quantity" label="数量" rules={[{ required: true, message: '请填写数量' }]}>
                    <InputNumber min={1} max={100000} precision={0} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="unitPrice" label="单价（元）" rules={[{ required: true, message: '请填写单价' }]}>
                    <InputNumber min={0} precision={2} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item name="supplier" label="供应商" rules={[{ max: 120, message: '最多 120 字' }]}>
                <Input placeholder="如：华南仓" />
              </Form.Item>
              <Form.Item name="status" label="状态">
                <Select options={STATUS_OPTIONS.purchase} />
              </Form.Item>
            </>
          ) : null}

          {editor.key === 'execution' ? (
            <>
              <Form.Item name="title" label="任务名称" rules={[{ required: true, message: '请填写任务名称' }, { max: 120, message: '最多 120 字' }]}>
                <Input placeholder="如：客厅面板安装" />
              </Form.Item>
              <Form.Item name="kind" label="类型" rules={[{ required: true, message: '请选择类型' }]}>
                <Select options={[{ value: 'install', label: '安装' }, { value: 'commission', label: '调试' }]} />
              </Form.Item>
              <Form.Item name="owner" label="负责人" rules={[{ max: 64, message: '最多 64 字' }]}>
                <Input placeholder="如：张师傅" />
              </Form.Item>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="plannedAt" label="计划时间">
                    <DatePicker style={{ width: '100%' }} placeholder="未定" />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="completedAt" label="完成时间" extra="状态改为「已完成」时会自动补当下">
                    <DatePicker style={{ width: '100%' }} placeholder="未完成" />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item name="status" label="状态">
                <Select options={STATUS_OPTIONS.execution} />
              </Form.Item>
            </>
          ) : null}

          {editor.key === 'acceptance' ? (
            <>
              <Form.Item name="inspector" label="验收人" rules={[{ required: true, message: '请填写验收人' }, { max: 64, message: '最多 64 字' }]}>
                <Input placeholder="如：李工" />
              </Form.Item>
              <Form.Item name="acceptedAt" label="验收时间">
                <DatePicker style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item name="result" label="结论" rules={[{ required: true, message: '请选择结论' }]}>
                <Select options={STATUS_OPTIONS.acceptance} />
              </Form.Item>
              <Form.Item name="issues" label="问题项" rules={[{ max: 2000, message: '最多 2000 字' }]}>
                <Input.TextArea rows={3} placeholder="不通过时逐条写清整改项" />
              </Form.Item>
              <Form.Item
                name="basisHash"
                label="验收依据 hash（可选）"
                rules={[{ pattern: /^[a-f0-9]{64}$/i, message: '需为 64 位十六进制' }]}
                extra="记录验收时冻结内容的 SHA-256，留空表示未记录"
              >
                <Input placeholder="64 位十六进制" />
              </Form.Item>
            </>
          ) : null}

          {editor.key === 'aftersale' ? (
            <>
              <Form.Item name="type" label="工单类型" rules={[{ required: true, message: '请填写工单类型' }, { max: 32, message: '最多 32 字' }]}>
                <Input placeholder="如：维修 / 更换 / 咨询" />
              </Form.Item>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="priority" label="优先级">
                    <Select options={Object.entries(PRIORITY_TEXT).map(([value, label]) => ({ value, label }))} />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="status" label="状态">
                    <Select options={STATUS_OPTIONS.aftersale} />
                  </Form.Item>
                </Col>
              </Row>
              {editor.record ? (
                <Form.Item label="已有处理记录">
                  <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                    {((editor.record as AftersaleTicket).records ?? []).length === 0 ? (
                      <Text type="secondary" style={{ fontSize: 12 }}>暂无</Text>
                    ) : ((editor.record as AftersaleTicket).records ?? []).map((r, i) => (
                      <Text key={`${r.at ?? ''}-${i}`} type="secondary" style={{ fontSize: 12 }}>
                        {[r.at, r.by].filter(Boolean).join(' · ') || '未记录时间'}：{r.note}
                      </Text>
                    ))}
                  </Space>
                </Form.Item>
              ) : null}
              <Row gutter={12}>
                <Col span={10}>
                  <Form.Item name="recordBy" label="处理人（可选）" rules={[{ max: 64, message: '最多 64 字' }]}>
                    <Input placeholder="如：王师傅" />
                  </Form.Item>
                </Col>
                <Col span={14}>
                  <Form.Item name="recordNote" label="新增处理记录（可选）" rules={[{ max: 500, message: '最多 500 字' }]}>
                    <Input placeholder="本次处理内容" />
                  </Form.Item>
                </Col>
              </Row>
            </>
          ) : null}
        </Form>
      </Drawer>
    </Space>
  );
}
