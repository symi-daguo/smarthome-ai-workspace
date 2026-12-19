import {
  ArrowRightOutlined,
  DollarOutlined,
  EnvironmentOutlined,
  FilePptOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Col,
  Descriptions,
  Divider,
  Empty,
  Form,
  Input,
  Progress,
  Row,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import type { TableColumnsType } from 'antd';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { PageHeader } from '../components/PageHeader';
import { ProjectStageBar } from '../components/ProjectStageBar';
import { ProjectDeliveryPanel } from '../components/ProjectDeliveryPanel';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { LocationDialog } from '../components/warroom/LocationDialog';
import { humanizeError } from '../lib/humanizeError';
import { effectivePermissions } from '../lib/permissions';
import { useAuth } from '../store/AuthContext';
import { setPageTitle } from '../lib/pageTitle';
import { NEED_OPTIONS, SYSTEMS, type SystemsMap } from '../lib/orderIntake';
import { pageContainerStyle } from '../theme/tokens';
import { formatTime, formatYuan } from '../lib/format';

const { Text, Title } = Typography;

interface ProjectDetail {
  id: string;
  name: string;
  /** 项目类型（1.7.9 自由文本：住宅 / 别墅 / 商业…） */
  type: string;
  stage: number;
  stageLabel: string;
  nextStep: { key: string; label: string; reason: string } | null;
  nextAction: string;
  nextDate: string | null;
  deliveryOwner: string;
  remark: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  /**
   * 项目位置（1.7.16）：挂了房屋时就是那套房屋的坐标，否则是项目级坐标。
   * null 表示还没标注。
   */
  location: { longitude: number; latitude: number; source: string; updatedAt: string | null } | null;
  customer: { id: string; name: string; phone: string; wechat: string; city: string; community: string; intentLevel: string; needs: string } | null;
  house: { id: string; name: string; community: string; address: string; area: string; houseType: string; layout: unknown } | null;
  order: { id: string; customer: string; status: string; journeyStage: string } | null;
  counts: { plans: number; quotes: number; layouts: number };
  plans: { id: string; title: string; versionNo: number; pageCount: number; pointCount: number; updatedAt: string }[];
  quotes: { id: string; quoteNo: string; status: string; revision: number; grandTotalCents: number; updatedAt: string }[];
  layouts: { id: string; title: string; pointCount: number; updatedAt: string }[];
}

interface GateNode {
  key: string;
  label: string;
  valid: boolean;
  reason: string;
}

interface CompletionStatus {
  projectId: string;
  stage: number;
  completed: number;
  total: number;
  next: { key: string; label: string; reason: string } | null;
  nodes: GateNode[];
}

interface QuoteVersionBrief {
  id: string;
  revision: number;
  grandTotalCents: number;
  createdAt: string;
  firstViewedAt: string | null;
  confirmationStatus: string;
  confirmedAt: string | null;
}

interface ProjectQuoteRow {
  id: string;
  quoteNo: string;
  title: string;
  status: string;
  revision: number;
  priceMode: string;
  grandTotalCents: number;
  deviceCount: number;
  createdAt: string;
  updatedAt: string;
  issuedAt: string | null;
  acceptedAt: string | null;
  voidAt: string | null;
  versions: QuoteVersionBrief[];
}

interface ProjectQuotes {
  projectId: string;
  projectName: string;
  current: {
    quoteId: string;
    quoteNo: string;
    title: string;
    status: string;
    revision: number;
    priceMode: string;
    grandTotalCents: number;
    deviceCount: number;
    updatedAt: string;
    frozenRevision: number | null;
    frozenGrandTotalCents: number | null;
  } | null;
  latest: (QuoteVersionBrief & { quoteId: string; quoteNo: string }) | null;
  consistency: string;
  consistencyReason: string;
  totals: { quoteCount: number; versionCount: number; issuedCents: number; acceptedCents: number; voidCount: number };
  quotes: ProjectQuoteRow[];
}

interface CustomerDetail {
  id: string;
  name: string;
  needs: string;
  renovationStage: string;
  profileDetails: Record<string, unknown>;
  systemRequirements: Record<string, { need?: string; area?: string; detail?: string }>;
  customerBudget: { min?: number; max?: number; scope?: string; confirmed?: boolean } & Record<string, unknown>;
  houses: { id: string; name: string; community: string; address: string; area: string; houseType: string }[];
}

const QUOTE_STATUS_TEXT: Record<string, string> = {
  draft: '草稿', issued: '已定稿', accepted: '客户已接受', rejected: '客户已拒绝', void: '已作废',
};
const QUOTE_STATUS_COLOR: Record<string, string> = {
  draft: 'default', issued: 'blue', accepted: 'green', rejected: 'orange', void: 'red',
};
const CONSISTENCY_COLOR: Record<string, 'success' | 'warning' | 'error' | 'info'> = {
  synced: 'success', draft_ahead: 'warning', no_version: 'info', empty: 'info', void: 'error',
};

const PROFILE_LABELS: Record<string, string> = {
  salutation: '称呼',
  occupation: '职业',
  family: '家庭结构',
  decisionMaker: '决策人',
  concerns: '顾虑',
  layout: '户型结构',
};

function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  return formatTime(String(iso), 'ymd-hm');
}

/** 坐标来源的界面文案（与地图卡「已定位」同一套说法） */
function locationSourceText(source: string): string {
  if (source === 'manual') return '手工标注';
  if (source === 'import') return '批量导入';
  return '已标注';
}

function jsonText(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value, null, 0);
  } catch {
    return '—';
  }
}

interface CustomerOptionRow {
  id: string;
  name: string;
  phone: string;
  community: string;
  houses: { id: string; name: string; community: string; area: string; houseType: string }[];
}

interface CreateProjectValues {
  customerId: string;
  customerHouseId?: string;
  name: string;
  type?: string;
  remark?: string;
}

/**
 * 新建项目（1.7.10）：`/projects/new` 与「没有项目时」的落地页。
 *
 * 客户必选、房屋可选；从客户页「建项目」进来时带 `?customerId=` 预选。
 * 项目是报价 / 方案 / 点位图的归属，建完直接进项目工作区，不再让人回列表找一遍。
 */
function CreateProjectPanel({ presetCustomerId }: { presetCustomerId?: string }): ReactNode {
  const { message } = AntApp.useApp();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canWrite = effectivePermissions(user).has('order:write');
  const [form] = Form.useForm<CreateProjectValues>();
  const [customers, setCustomers] = useState<CustomerOptionRow[]>([]);
  const [houses, setHouses] = useState<CustomerOptionRow['houses']>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api<{ items: CustomerOptionRow[] }>('/api/customers?limit=100')
      .then((r) => {
        if (!alive) return;
        setCustomers(r.items ?? []);
        setError(null);
      })
      .catch((e) => {
        if (alive) setError(humanizeError(e));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const loadHouses = useCallback(async (customerId: string): Promise<void> => {
    form.setFieldsValue({ customerHouseId: undefined });
    setHouses([]);
    if (!customerId) return;
    try {
      const d = await api<{ houses: CustomerOptionRow['houses'] }>(`/api/customers/${customerId}`);
      const list = d.houses ?? [];
      setHouses(list);
      // 只有一套房时默认选上（与客户页「建项目」同一口径）
      if (list.length === 1) form.setFieldsValue({ customerHouseId: list[0].id });
    } catch {
      // 房屋拉不到不挡建项目：房屋是可选关联
      setHouses([]);
    }
  }, [form]);

  useEffect(() => {
    if (!presetCustomerId) return;
    form.setFieldsValue({ customerId: presetCustomerId });
    void loadHouses(presetCustomerId);
  }, [presetCustomerId, form, loadHouses]);

  const submit = async (): Promise<void> => {
    let values: CreateProjectValues;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    setSaving(true);
    setConflict('');
    try {
      const created = await api<{ id: string }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          customerId: values.customerId,
          ...(values.customerHouseId ? { customerHouseId: values.customerHouseId } : {}),
          name: values.name.trim(),
          type: values.type ?? '',
          remark: values.remark ?? '',
        }),
      });
      message.success('项目已创建，正在打开项目工作区');
      navigate(`/projects/${created.id}`);
    } catch (e) {
      const err = e as { status?: number };
      if (err.status === 409) {
        setConflict(humanizeError(e));
        return;
      }
      message.error(humanizeError(e));
    } finally {
      setSaving(false);
    }
  };

  if (!canWrite) {
    return (
      <Card>
        <Alert
          type="info"
          showIcon
          title="当前账号是只读成员，不能新建项目"
          description="项目属于接单主数据，需要「接单与项目」的写权限（order:write）。可以联系管理员开通，或先查看已有项目。"
          action={<Button size="small" onClick={() => navigate('/customers')}>回客户列表</Button>}
        />
      </Card>
    );
  }

  if (error) {
    return <ErrorState reason={error} onRetry={() => window.location.reload()} onBack={() => navigate('/customers')} backText="回客户列表" />;
  }

  return (
    <Card loading={loading} styles={{ body: { padding: 20 } }}>
      {conflict ? <Alert type="warning" showIcon style={{ marginBottom: 14 }} title="项目名称重复" description={conflict} /> : null}
      <Form form={form} layout="vertical" style={{ maxWidth: 560 }}>
        <Form.Item
          name="customerId"
          label="客户"
          rules={[{ required: true, message: '请选择客户' }]}
          extra="列表只显示最近 100 位；找不到时先到客户页搜索并建档"
        >
          <Select
            showSearch
            placeholder="选择客户"
            optionFilterProp="label"
            onChange={(v: string) => void loadHouses(v)}
            options={customers.map((c) => ({
              value: c.id,
              label: [c.name, c.phone, c.community].filter(Boolean).join(' · '),
            }))}
          />
        </Form.Item>
        <Form.Item name="customerHouseId" label="关联房屋（可选）">
          <Select
            allowClear
            placeholder={houses.length ? '选择客户的一套房屋' : '这位客户还没有登记房屋'}
            disabled={houses.length === 0}
            options={houses.map((h) => ({
              value: h.id,
              label: [h.community || h.name || '未命名房屋', h.area ? `${h.area}㎡` : '', h.houseType].filter(Boolean).join(' · '),
            }))}
          />
        </Form.Item>
        <Form.Item
          name="name"
          label="项目名称"
          rules={[{ required: true, message: '请填写项目名称' }, { max: 80, message: '项目名称最多 80 字' }]}
        >
          <Input placeholder="例：东湖玖章全屋智能" maxLength={80} />
        </Form.Item>
        <Form.Item name="type" label="项目类型" rules={[{ max: 40, message: '项目类型最多 40 字' }]}>
          <Input placeholder="例：住宅 / 别墅 / 大平层 / 商业" maxLength={40} />
        </Form.Item>
        <Form.Item name="remark" label="备注" rules={[{ max: 500, message: '备注最多 500 字' }]}>
          <Input.TextArea rows={2} maxLength={500} showCount />
        </Form.Item>
        <Space wrap>
          <Button type="primary" loading={saving} onClick={() => void submit()}>创建项目</Button>
          <Button onClick={() => navigate('/customers')}>回客户列表</Button>
        </Space>
      </Form>
    </Card>
  );
}

/**
 * 项目工作区（1.7.4，1.7.7 增加「交付」工作区）。
 *
 * 四块：概览（阶段 + 交付进度摘要 + 交付物）/ 需求（客户档案与系统三态）/
 * 报价（聚合与版本）/ 交付（11 节点进度 + 五类交付记录）。
 * 概览、需求、报价全部走只读接口；交付记录按 order:write 决定能不能新建与编辑。
 * 跨租户 404 由后端保证；编辑报价与方案仍回各自的专业页。
 */
export function ProjectWorkspace(): ReactNode {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  /** `/projects/new`（含直接访问 /projects）：渲染建项目表单，不请求项目详情 */
  const isNewProject = !id || id === 'new';
  const navigate = useNavigate();
  const { user } = useAuth();
  const perms = effectivePermissions(user);
  const canWriteDelivery = perms.has('order:write');
  const canWriteQuote = perms.has('quote:write');
  const canWritePlan = perms.has('content:generate');
  const canOpenLayout = perms.has('content:read');
  const [tab, setTab] = useState('overview');
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [gates, setGates] = useState<CompletionStatus | null>(null);
  const [quotes, setQuotes] = useState<ProjectQuotes | null>(null);
  const [customer, setCustomer] = useState<CustomerDetail | null>(null);
  const [quoteDenied, setQuoteDenied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** 标注项目位置（1.7.16）：复用客户地图的 LocationDialog */
  const [locOpen, setLocOpen] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    if (!id) return;
    setLoading(true);
    setError(null);
    setQuoteDenied(false);
    try {
      const p = await api<ProjectDetail>(`/api/projects/${id}`);
      setProject(p);

      const [g, q, c] = await Promise.all([
        api<CompletionStatus>(`/api/projects/${id}/completion-status`),
        api<ProjectQuotes>(`/api/projects/${id}/quotes`).catch((e: unknown) => {
          if ((e as { status?: number }).status === 403) {
            setQuoteDenied(true);
            return null;
          }
          throw e;
        }),
        p.customer ? api<CustomerDetail>(`/api/customers/${p.customer.id}`).catch(() => null) : Promise.resolve(null),
      ]);
      setGates(g);
      setQuotes(q);
      setCustomer(c);
    } catch (e) {
      setError(humanizeError(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  // 浏览器标签显示项目名（同一项目在多个标签页里也能分清）
  useEffect(() => {
    setPageTitle(project?.name ?? null);
    return () => setPageTitle(null);
  }, [project?.name]);

  const percent = gates && gates.total > 0 ? Math.round((gates.completed / gates.total) * 100) : 0;

  const quoteColumns: TableColumnsType<ProjectQuoteRow> = useMemo(() => [
    {
      title: '单号 / 标题',
      dataIndex: 'quoteNo',
      render: (_: unknown, row) => (
        <div>
          <Text style={{ fontSize: 13 }}>{row.quoteNo}</Text>
          <div><Text type="secondary" style={{ fontSize: 11 }}>{row.title || '未命名报价'}</Text></div>
        </div>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (v: string) => <Tag color={QUOTE_STATUS_COLOR[v] ?? 'default'}>{QUOTE_STATUS_TEXT[v] ?? v}</Tag>,
    },
    {
      title: '金额（元）',
      dataIndex: 'grandTotalCents',
      width: 130,
      align: 'right',
      className: 'app-num',
      render: (v: number) => formatYuan(v),
    },
    {
      title: '版本',
      dataIndex: 'versions',
      width: 260,
      responsive: ['md'],
      render: (versions: QuoteVersionBrief[]) => (
        versions.length === 0
          ? <Text type="secondary" style={{ fontSize: 12 }}>未定稿</Text>
          : (
            <Space size={4} wrap>
              {versions.map((v) => (
                <Tag key={v.id} color={v.confirmationStatus === 'confirmed' ? 'green' : 'default'} style={{ marginInlineEnd: 0 }}>
                  v{v.revision} · {formatYuan(v.grandTotalCents)}
                </Tag>
              ))}
            </Space>
          )
      ),
    },
    {
      title: '',
      key: 'open',
      width: 92,
      render: (_: unknown, row) => (
        <Button size="small" type="link" style={{ paddingInline: 0 }} onClick={() => navigate(`/quote?id=${row.id}`)}>
          打开 <ArrowRightOutlined />
        </Button>
      ),
    },
  ], [navigate]);

  if (isNewProject) {
    return (
      <div style={pageContainerStyle}>
        <PageHeader
          title="新建项目"
          description="给客户开一个交付项目：报价、方案与点位图都挂在这个项目下，交付进度也按项目汇总。"
        />
        <CreateProjectPanel presetCustomerId={searchParams.get('customerId') ?? undefined} />
      </div>
    );
  }

  if (error) {
    return (
      <div style={pageContainerStyle}>
        <PageHeader title="项目工作区" description="项目概览、需求与报价的只读视图。" />
        <ErrorState
          reason={error}
          onRetry={() => void load()}
          onBack={() => navigate('/customers')}
          backText="回客户列表"
        />
      </div>
    );
  }

  if (!loading && !project) {
    return (
      <div style={pageContainerStyle}>
        <PageHeader title="项目工作区" />
        <EmptyState
          title="没有找到这个项目"
          description="它可能已被删除，或不属于当前团队。也可以直接为一位客户新建项目。"
          primaryAction={<Button type="primary" onClick={() => navigate('/projects/new')}>创建项目</Button>}
          secondaryAction={<Button onClick={() => navigate('/customers')}>回客户列表</Button>}
        />
      </div>
    );
  }

  return (
    <div style={pageContainerStyle}>
      <PageHeader
        title={project?.name || '项目工作区'}
        description={project ? `${project.customer?.name ?? '未关联客户'} · ${project.house?.community || project.house?.name || '未登记房屋'} · ${project.stageLabel}` : '项目概览、需求与报价的只读视图。'}
        extra={
          <Space wrap>
            {canWriteQuote ? (
              <Button onClick={() => navigate(`/quote?projectId=${project?.id ?? id}${project?.order ? `&orderId=${project.order.id}` : ''}`)}>
                新建报价
              </Button>
            ) : null}
            {canWritePlan ? (
              <Button onClick={() => navigate(`/plan?projectId=${project?.id ?? id}${project?.order ? `&orderId=${project.order.id}` : ''}`)}>
                生成方案
              </Button>
            ) : null}
            {canOpenLayout ? (
              <Button onClick={() => navigate(`/device-layout?projectId=${project?.id ?? id}${project?.order ? `&orderId=${project.order.id}` : ''}`)}>
                点位布局
              </Button>
            ) : null}
            {canWriteDelivery ? (
              <Button icon={<EnvironmentOutlined />} onClick={() => setLocOpen(true)}>
                标注位置
              </Button>
            ) : null}
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>刷新</Button>
            <Button onClick={() => navigate('/customers')}>回客户列表</Button>
          </Space>
        }
      />

      {project?.order ? (
        <ProjectStageBar stage={project.order.journeyStage} orderId={project.order.id} projectId={project.id} />
      ) : null}

      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'overview',
            label: '概览',
            children: !project ? <Card loading /> : (
              <Space orientation="vertical" size={14} style={{ width: '100%' }}>
                <Card styles={{ body: { padding: 16 } }}>
                  <Row gutter={[16, 16]} align="middle">
                    <Col xs={24} md={10}>
                      <Text strong style={{ fontSize: 13 }}>交付阶段</Text>
                      <Title level={3} style={{ margin: '4px 0 0', fontSize: 22 }}>{project.stageLabel}</Title>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        11 个节点已通过 {gates?.completed ?? 0}/{gates?.total ?? 11}
                      </Text>
                    </Col>
                    <Col xs={24} md={14}>
                      <Progress percent={percent} status={percent === 100 ? 'success' : 'active'} />
                      {gates?.next ? (
                        <Alert
                          type="info"
                          showIcon
                          className="app-alert-quiet"
                          style={{ marginTop: 8 }}
                          title={`下一步：${gates.next.label}`}
                          description={gates.next.reason}
                        />
                      ) : (
                        <Alert type="success" showIcon style={{ marginTop: 8 }} title="全部节点已通过" />
                      )}
                    </Col>
                  </Row>
                </Card>

                <Card title="项目信息" styles={{ body: { padding: 16 } }}>
                  <Descriptions
                    size="small"
                    column={{ xs: 1, sm: 2, lg: 3 }}
                    items={[
                      { key: 'customer', label: '客户', children: project.customer?.name || '—' },
                      { key: 'type', label: '项目类型', children: project.type || '未填写' },
                      { key: 'phone', label: '电话', children: project.customer?.phone || '—' },
                      { key: 'house', label: '房屋', children: [project.house?.community, project.house?.name].filter(Boolean).join(' · ') || '—' },
                      { key: 'area', label: '面积 / 户型', children: [project.house?.area ? `${project.house.area}㎡` : '', project.house?.houseType].filter(Boolean).join(' · ') || '—' },
                      { key: 'owner', label: '交付负责人', children: project.deliveryOwner || '—' },
                      { key: 'next', label: '下一步动作', children: project.nextAction || '—' },
                      { key: 'date', label: '计划日期', children: fmtDate(project.nextDate) },
                      {
                        key: 'location',
                        label: '项目位置',
                        children: project.location
                          ? `${project.location.longitude.toFixed(5)}, ${project.location.latitude.toFixed(5)}（${locationSourceText(project.location.source)}）`
                          : '未标注',
                      },
                      { key: 'updated', label: '最近更新', children: fmtDate(project.updatedAt) },
                      { key: 'remark', label: '备注', children: project.remark || '—' },
                    ]}
                  />
                </Card>

                <Card
                  title="交付进度"
                  extra={<Button size="small" type="link" onClick={() => setTab('delivery')}>查看交付工作区</Button>}
                  styles={{ body: { padding: 16 } }}
                >
                  <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      11 个交付节点已通过 {gates?.completed ?? 0}/{gates?.total ?? 11}；
                      节点与上方 8 段阶段条是两套口径（阶段条走交付旅程，节点看真实记录）。
                    </Text>
                    {gates?.next ? (
                      <Space size={8} wrap>
                        <Tag style={{ marginInlineEnd: 0 }}>下一步：{gates.next.label}</Tag>
                        <Text type="secondary" style={{ fontSize: 12 }}>{gates.next.reason}</Text>
                      </Space>
                    ) : (
                      <Text style={{ fontSize: 12 }}>全部节点已通过</Text>
                    )}
                  </Space>
                </Card>

                <Card title="交付物" styles={{ body: { padding: 16 } }}>
                  <Row gutter={[16, 16]}>
                    <Col xs={24} lg={8}>
                      <Text strong style={{ fontSize: 13 }}><FilePptOutlined /> 方案（{project.counts.plans}）</Text>
                      {project.plans.length === 0 ? (
                        <Text type="secondary" style={{ display: 'block', fontSize: 12, marginTop: 6 }}>还没有方案</Text>
                      ) : project.plans.map((p) => (
                        <div key={p.id} style={{ marginTop: 6 }}>
                          <Button
                            type="link"
                            size="small"
                            style={{ paddingInline: 0 }}
                            onClick={() => navigate(`/plan?id=${p.id}&projectId=${project.id}${project.order ? `&orderId=${project.order.id}` : ''}`)}
                          >
                            {p.title || '未命名方案'}
                          </Button>
                          <Text type="secondary" style={{ fontSize: 11 }}> {p.pageCount} 页 · {p.pointCount} 点位</Text>
                        </div>
                      ))}
                    </Col>
                    <Col xs={24} lg={8}>
                      <Text strong style={{ fontSize: 13 }}><DollarOutlined /> 报价（{project.counts.quotes}）</Text>
                      {project.quotes.length === 0 ? (
                        <Text type="secondary" style={{ display: 'block', fontSize: 12, marginTop: 6 }}>还没有报价</Text>
                      ) : project.quotes.map((q) => (
                        <div key={q.id} style={{ marginTop: 6 }}>
                          <Button type="link" size="small" style={{ paddingInline: 0 }} onClick={() => navigate(`/quote?id=${q.id}`)}>
                            {q.quoteNo}
                          </Button>
                          <Text type="secondary" className="app-num" style={{ fontSize: 11 }}> ¥{formatYuan(q.grandTotalCents)}</Text>
                        </div>
                      ))}
                    </Col>
                    <Col xs={24} lg={8}>
                      <Text strong style={{ fontSize: 13 }}>点位图纸（{project.counts.layouts}）</Text>
                      {project.layouts.length === 0 ? (
                        <Text type="secondary" style={{ display: 'block', fontSize: 12, marginTop: 6 }}>还没有点位图纸</Text>
                      ) : project.layouts.map((l) => (
                        <div key={l.id} style={{ marginTop: 6 }}>
                          <Text style={{ fontSize: 13 }}>{l.title || '未命名图纸'}</Text>
                          <Text type="secondary" style={{ fontSize: 11 }}> {l.pointCount} 点位</Text>
                        </div>
                      ))}
                    </Col>
                  </Row>
                </Card>
              </Space>
            ),
          },
          {
            key: 'requirements',
            label: '需求',
            children: !project ? <Card loading /> : (
              <Space orientation="vertical" size={14} style={{ width: '100%' }}>
                <Card title="客户需求" styles={{ body: { padding: 16 } }}>
                  <Descriptions
                    size="small"
                    column={1}
                    items={[
                      { key: 'needs', label: '需求要点', children: project.customer?.needs || customer?.needs || '—' },
                      { key: 'stage', label: '装修进度', children: customer?.renovationStage || '—' },
                      { key: 'source', label: '意向', children: project.customer?.intentLevel || '—' },
                    ]}
                  />
                  {customer?.profileDetails && Object.keys(customer.profileDetails).length > 0 ? (
                    <>
                      <Divider style={{ margin: '12px 0' }} />
                      <Text strong style={{ fontSize: 12 }}>档案细节</Text>
                      <Descriptions
                        size="small"
                        column={{ xs: 1, sm: 2 }}
                        style={{ marginTop: 6 }}
                        items={Object.entries(customer.profileDetails).map(([key, value]) => ({
                          key,
                          label: PROFILE_LABELS[key] ?? key,
                          children: jsonText(value),
                        }))}
                      />
                    </>
                  ) : null}
                </Card>

                <Card title="系统需求（要 / 不要 / 没聊）" styles={{ body: { padding: 16 } }}>
                  <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                    {SYSTEMS.map((sys) => {
                      const entry = (customer?.systemRequirements as SystemsMap | undefined)?.[sys.value];
                      const opt = NEED_OPTIONS.find((o) => o.value === entry?.need);
                      return (
                        <div key={sys.value} style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
                          <Text style={{ fontSize: 13, minWidth: 88 }}>{sys.label}</Text>
                          <Tag color={opt?.color}>{opt?.label ?? '没聊'}</Tag>
                          {entry?.area ? <Text style={{ fontSize: 12 }}>{entry.area}</Text> : null}
                          {entry?.detail ? <Text type="secondary" style={{ fontSize: 12 }}>· {entry.detail}</Text> : null}
                        </div>
                      );
                    })}
                  </Space>
                </Card>

                <Card title="预算与房屋" styles={{ body: { padding: 16 } }}>
                  <Descriptions
                    size="small"
                    column={{ xs: 1, sm: 2 }}
                    items={[
                      {
                        key: 'budget',
                        label: '预算区间',
                        children: customer?.customerBudget?.min || customer?.customerBudget?.max
                          ? `¥${Number(customer.customerBudget.min ?? 0).toLocaleString('zh-CN')} ~ ¥${Number(customer.customerBudget.max ?? 0).toLocaleString('zh-CN')}`
                          : '—',
                      },
                      { key: 'scope', label: '预算范围', children: String(customer?.customerBudget?.scope ?? '—') },
                      { key: 'confirmed', label: '预算已确认', children: customer?.customerBudget?.confirmed ? '是' : '否' },
                      { key: 'houses', label: '房屋数', children: String(customer?.houses.length ?? 0) },
                    ]}
                  />
                  {(customer?.houses ?? []).map((h) => (
                    <div key={h.id} style={{ marginTop: 6, fontSize: 12 }}>
                      <Text strong>{h.name || h.community || '未命名房屋'}</Text>
                      <Text type="secondary"> {[h.area ? `· ${h.area}㎡` : '', h.houseType ? `· ${h.houseType}` : ''].join('')}</Text>
                    </div>
                  ))}
                </Card>
              </Space>
            ),
          },
          {
            key: 'quotes',
            label: '报价',
            children: quoteDenied ? (
              <Alert type="warning" showIcon title="没有查看项目报价的权限" description="报价聚合需要 quote:read；可以联系管理员开通，或直接在智能报价页查看。" />
            ) : !quotes ? <Card loading /> : quotes.consistency === 'empty' ? (
              <Card>
                <EmptyState
                  title="项目下还没有报价单"
                  description="在智能报价页建单后，这里会显示当前报价、最近冻结版本与一致性状态。"
                  primaryAction={<Button type="primary" onClick={() => navigate(`/quote?projectId=${project?.id ?? id}${project?.order ? `&orderId=${project.order.id}` : ''}`)}>去建报价单</Button>}
                />
              </Card>
            ) : (
              <Space orientation="vertical" size={14} style={{ width: '100%' }}>
                <Alert
                  type={CONSISTENCY_COLOR[quotes.consistency] ?? 'info'}
                  showIcon
                  title={`报价一致性：${quotes.consistencyReason}`}
                  description={quotes.consistency === 'synced'
                    ? '项目上看到的数字与客户手里最近一版一致，可以直接发送。'
                    : '客户手里的冻结版本可能与当前草稿不同，发送前请先定稿或核对。'}
                />
                <Row gutter={[14, 14]}>
                  <Col xs={24} lg={12}>
                    <Card title="当前报价" size="small" styles={{ body: { padding: 16 } }}>
                      {quotes.current ? (
                        <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                          <Space wrap>
                            <Text strong>{quotes.current.quoteNo}</Text>
                            <Tag color={QUOTE_STATUS_COLOR[quotes.current.status]}>{QUOTE_STATUS_TEXT[quotes.current.status] ?? quotes.current.status}</Tag>
                          </Space>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            {quotes.current.title || '未命名报价'} · 修订 {quotes.current.revision} 次 · {quotes.current.deviceCount} 件设备
                          </Text>
                          <Text strong className="app-num" style={{ fontSize: 22 }}>¥{formatYuan(quotes.current.grandTotalCents)}</Text>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            客户可见冻结版：{quotes.current.frozenRevision ? `第 ${quotes.current.frozenRevision} 版 · ¥${formatYuan(quotes.current.frozenGrandTotalCents ?? 0)}` : '尚未定稿'}
                          </Text>
                          <Button type="primary" onClick={() => navigate(`/quote?id=${quotes.current?.quoteId}`)}>打开当前报价</Button>
                        </Space>
                      ) : (
                        <Text type="secondary">所有报价单都已作废</Text>
                      )}
                    </Card>
                  </Col>
                  <Col xs={24} lg={12}>
                    <Card title="项目合计" size="small" styles={{ body: { padding: 16 } }}>
                      <Descriptions
                        size="small"
                        column={1}
                        items={[
                          { key: 'count', label: '报价单 / 版本', children: `${quotes.totals.quoteCount} / ${quotes.totals.versionCount}` },
                          { key: 'issued', label: '已定稿金额', children: `¥${formatYuan(quotes.totals.issuedCents)}` },
                          { key: 'accepted', label: '已接受金额', children: `¥${formatYuan(quotes.totals.acceptedCents)}` },
                          { key: 'void', label: '已作废', children: String(quotes.totals.voidCount) },
                          { key: 'latest', label: '最近冻结版本', children: quotes.latest ? `v${quotes.latest.revision} · ¥${formatYuan(quotes.latest.grandTotalCents)}` : '—' },
                        ]}
                      />
                    </Card>
                  </Col>
                </Row>
                <Card title="报价单列表" styles={{ body: { padding: 0 } }}>
                  <Table<ProjectQuoteRow>
                    rowKey="id"
                    size="middle"
                    dataSource={quotes.quotes}
                    columns={quoteColumns}
                    pagination={false}
                    scroll={{ x: 640 }}
                    locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有报价单" /> }}
                  />
                </Card>
              </Space>
            ),
          },
          {
            key: 'delivery',
            label: '交付',
            children: !project ? <Card loading /> : (
              <ProjectDeliveryPanel
                projectId={project.id}
                nodes={gates?.nodes ?? null}
                completed={gates?.completed ?? 0}
                total={gates?.total ?? 11}
                next={gates?.next ?? null}
                canWrite={canWriteDelivery}
                onChanged={() => void load()}
              />
            ),
          },
        ]}
      />

      <LocationDialog
        open={locOpen}
        onClose={() => setLocOpen(false)}
        onSaved={() => void load()}
        located={[]}
        picked={null}
        initialPoint={project?.location
          ? { longitude: project.location.longitude, latitude: project.location.latitude }
          : null}
        project={project ? {
          id: project.id,
          name: project.name,
          customerId: project.customer?.id ?? '',
          customerName: project.customer?.name ?? '未关联客户',
          houseId: project.house?.id ?? null,
          houseName: [project.house?.name, project.house?.community].filter(Boolean).join(' · '),
        } : null}
      />
    </div>
  );
}
