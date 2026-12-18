import { EditOutlined, PlusOutlined, RightOutlined } from '@ant-design/icons';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Divider,
  Drawer,
  Form,
  Grid,
  Input,
  Pagination,
  Row,
  Col,
  Select,
  Skeleton,
  Space,
  Table,
  Tag,
  Typography,
  theme,
} from 'antd';
import type { TableColumnsType } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { humanizeError } from '../lib/humanizeError';
import { effectivePermissions } from '../lib/permissions';
import { useAuth } from '../store/AuthContext';
import { formatTime } from '../lib/format';
import { pageContainerStyle, SPACE } from '../theme/tokens';
import { PAGE_TITLES } from '../data/pageTitles';

const { Text } = Typography;
const { TextArea } = Input;

interface CustomerHouseBrief {
  id: string;
  name: string;
  community: string;
  area: string;
  houseType: string;
}

interface CustomerProjectBrief {
  id: string;
  name: string;
  nextAction: string;
  nextDate: string | null;
  updatedAt: string;
}

interface CustomerItem {
  id: string;
  name: string;
  phone: string;
  wechat: string;
  city: string;
  community: string;
  area: string;
  houseType: string;
  intentLevel: string;
  source: string;
  houseCount: number;
  projectCount: number;
  houses: CustomerHouseBrief[];
  projects: CustomerProjectBrief[];
  updatedAt: string;
}

interface CustomerListResponse {
  items: CustomerItem[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

/** 客户详情：比列表多出地址、备注与房屋全字段（改房屋时要用 address / remark） */
interface CustomerHouse extends CustomerHouseBrief {
  address: string;
  remark: string;
  revision: number;
}

interface CustomerProject {
  id: string;
  name: string;
  customerHouseId: string | null;
  nextAction: string;
  nextDate: string | null;
  deliveryOwner: string;
  quoteCount: number;
  planCount: number;
  updatedAt: string;
}

interface CustomerDetail {
  id: string;
  name: string;
  phone: string;
  city: string;
  community: string;
  address: string;
  remark: string;
  intentLevel: string;
  source: string;
  updatedAt: string;
  houses: CustomerHouse[];
  projects: CustomerProject[];
}

interface CustomerFormValues {
  name: string;
  phone: string;
  city?: string;
  community?: string;
  address?: string;
  remark?: string;
  withHouse?: boolean;
  houseCommunity?: string;
  houseAddress?: string;
  houseArea?: string;
  houseType?: string;
}

interface HouseFormValues {
  community?: string;
  address?: string;
  area?: string;
  houseType?: string;
  remark?: string;
}

interface ProjectFormValues {
  name: string;
  type?: string;
  remark?: string;
  customerHouseId?: string;
}

const PAGE_SIZE = 20;

function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  return formatTime(iso, 'ymd-hm');
}

const INTENT_TEXT: Record<string, string> = { high: '高意向', medium: '中意向', low: '低意向' };

/** 从客户行跳到接单页：只带非空字段，空值不进 URL（避免地址栏出现一堆 `=`） */
function orderPathOf(c: { name?: string; phone?: string; community?: string; address?: string }): string {
  const qs = new URLSearchParams();
  if (c.name?.trim()) qs.set('name', c.name.trim());
  if (c.phone?.trim()) qs.set('phone', c.phone.trim());
  if (c.community?.trim()) qs.set('community', c.community.trim());
  if (c.address?.trim()) qs.set('address', c.address.trim());
  const s = qs.toString();
  return s ? `/order?${s}` : '/order';
}

/**
 * 客户目录（1.7.4 读，1.7.10 补写入口）。
 *
 * 读：分页 + 关键字（姓名 / 手机 / 小区），展开行能看到房屋与项目摘要。
 * 写：新建 / 编辑客户、加 / 改房屋、从客户建项目 —— 全部挂在 `order:write` 下，
 * 只读账号（viewer）看不到任何写按钮，页面本身照常可读、不报错。
 *
 * 两条冲突口径与后端一致：
 * - 手机号重复 409：**不静默覆盖**，抽屉里给出「搜索已有客户」的就地引导；
 * - 项目重名 409：提示换名字，不自动加后缀（同客户同房屋下重名本来就该换称呼）。
 */
export function Customers(): ReactNode {
  const { message } = AntApp.useApp();
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const isNarrow = !(screens.md ?? false);
  const navigate = useNavigate();
  const { user } = useAuth();
  const canWrite = effectivePermissions(user).has('order:write');
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1);
  const [keyword, setKeyword] = useState(q);
  const [data, setData] = useState<CustomerListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editor, setEditor] = useState<{ open: boolean; mode: 'create' | 'edit'; id?: string }>({
    open: false,
    mode: 'create',
  });
  const [editorForm] = Form.useForm<CustomerFormValues>();
  const [editorSaving, setEditorSaving] = useState(false);
  /** 非空 = 这次提交撞了手机号唯一约束；值是用户填的号码，用来就地搜索 */
  const [phoneConflict, setPhoneConflict] = useState('');
  const withHouse = Form.useWatch('withHouse', editorForm);

  const [houseEditor, setHouseEditor] = useState<{ open: boolean; customerId: string; house?: CustomerHouse }>({
    open: false,
    customerId: '',
  });
  const [houseForm] = Form.useForm<HouseFormValues>();
  const [houseSaving, setHouseSaving] = useState(false);

  const [projectEditor, setProjectEditor] = useState<{
    open: boolean;
    customerId: string;
    customerName: string;
    houses: CustomerHouseBrief[];
  }>({ open: false, customerId: '', customerName: '', houses: [] });
  const [projectForm] = Form.useForm<ProjectFormValues>();
  const [projectSaving, setProjectSaving] = useState(false);
  const [projectConflict, setProjectConflict] = useState('');

  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // URL 是筛选的唯一来源：刷新、复制链接、前进后退都得到同一屏
  useEffect(() => {
    setKeyword(q);
  }, [q]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (keyword.trim() === q.trim()) return;
      setParams((prev) => {
        const next = new URLSearchParams(prev);
        if (keyword.trim()) next.set('q', keyword.trim());
        else next.delete('q');
        next.delete('page');
        return next;
      }, { replace: true });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [keyword, q, setParams]);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String((page - 1) * PAGE_SIZE) });
      if (q.trim()) qs.set('q', q.trim());
      const res = await api<CustomerListResponse>(`/api/customers?${qs.toString()}`);
      setData(res);
    } catch (e) {
      setError(humanizeError(e));
    } finally {
      setLoading(false);
    }
  }, [page, q]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = useCallback(async (id: string): Promise<void> => {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetailError(null);
    try {
      setDetail(await api<CustomerDetail>(`/api/customers/${id}`));
    } catch (e) {
      setDetail(null);
      setDetailError(humanizeError(e));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  /**
   * 接单页「打开已有客户」/ 客户页冲突引导会用 `?open=<id>` 直接打开详情；
   * 同一 id 只处理一次 —— 否则关闭抽屉时参数还没被移除的那一帧会把它重新打开。
   */
  const openParam = params.get('open');
  const openedParamRef = useRef('');
  useEffect(() => {
    if (!openParam || openedParamRef.current === openParam) return;
    openedParamRef.current = openParam;
    void openDetail(openParam);
  }, [openParam, openDetail]);

  const closeDetail = (): void => {
    setDetailOpen(false);
    openedParamRef.current = '';
    if (params.get('open')) {
      setParams((prev) => {
        const next = new URLSearchParams(prev);
        next.delete('open');
        return next;
      }, { replace: true });
    }
  };

  const openCreate = (): void => {
    editorForm.resetFields();
    editorForm.setFieldsValue({ withHouse: false });
    setPhoneConflict('');
    setEditor({ open: true, mode: 'create' });
  };

  const openEdit = async (id: string): Promise<void> => {
    setPhoneConflict('');
    setEditor({ open: true, mode: 'edit', id });
    // 列表行不带地址与备注，编辑必须读详情；读失败就关抽屉并说明原因
    try {
      const d = await api<CustomerDetail>(`/api/customers/${id}`);
      setDetail(d);
      editorForm.setFieldsValue({
        name: d.name,
        phone: d.phone,
        city: d.city,
        community: d.community,
        address: d.address,
        remark: d.remark,
      });
    } catch (e) {
      message.error(humanizeError(e));
      setEditor({ open: false, mode: 'create' });
    }
  };

  /**
   * 行内「去接单建档」：列表行只带小区、没有地址，先取一次详情再跳，
   * 参数与详情抽屉的入口完全一致；详情读不到就退回行内字段，地址留空由师傅补。
   */
  const goOrderFromRow = useCallback(async (row: CustomerItem): Promise<void> => {
    if (detail?.id === row.id) {
      navigate(orderPathOf(detail));
      return;
    }
    try {
      navigate(orderPathOf(await api<CustomerDetail>(`/api/customers/${row.id}`)));
    } catch {
      navigate(orderPathOf(row));
    }
  }, [detail, navigate]);

  /** 手机号冲突：关掉抽屉、按号码筛选，唯一命中时直接打开详情 */
  const searchExisting = async (phone: string): Promise<void> => {
    setEditor({ open: false, mode: 'create' });
    setPhoneConflict('');
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('q', phone);
      next.delete('page');
      return next;
    }, { replace: true });
    try {
      const r = await api<CustomerListResponse>(`/api/customers?q=${encodeURIComponent(phone)}&limit=20`);
      if (r.items.length === 1) {
        await openDetail(r.items[0].id);
        message.info('已打开该手机号对应的客户档案');
      } else if (r.total > 0) {
        message.info(`找到 ${r.total} 位客户，已按手机号筛选`);
      } else {
        message.warning('没有按这个号码搜到客户，请确认号码是否完整');
      }
    } catch {
      // 列表本身会显示错误态，这里不再叠一条 toast
    }
  };

  const saveCustomer = async (): Promise<void> => {
    let values: CustomerFormValues;
    try {
      values = await editorForm.validateFields();
    } catch {
      return;
    }
    setEditorSaving(true);
    setPhoneConflict('');
    try {
      const body: Record<string, unknown> = {
        name: values.name.trim(),
        phone: values.phone.trim(),
        city: values.city ?? '',
        community: values.community ?? '',
        address: values.address ?? '',
        remark: values.remark ?? '',
      };
      // 只有新建才允许顺带建第一套房：改档案时换房子有隐式副作用，房屋单独走「加房屋」
      if (editor.mode === 'create' && values.withHouse) {
        body.house = {
          community: values.houseCommunity ?? '',
          address: values.houseAddress ?? '',
          area: values.houseArea ?? '',
          houseType: values.houseType ?? '',
        };
      }
      const saved = editor.mode === 'create'
        ? await api<{ id: string }>('/api/customers', { method: 'POST', body: JSON.stringify(body) })
        : await api<{ id: string }>(`/api/customers/${editor.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      const editingId = editor.id;
      message.success(editor.mode === 'create' ? '客户已创建' : '客户档案已更新');
      setEditor({ open: false, mode: 'create' });
      await load();
      if (editor.mode === 'create' || detail?.id === editingId) await openDetail(saved.id);
    } catch (e) {
      const err = e as { status?: number; code?: string };
      if (err.status === 409) {
        // 号码重复是**预期内**的业务冲突：就地给下一步动作，而不是只弹一句英文
        setPhoneConflict(values.phone.trim());
        return;
      }
      message.error(humanizeError(e));
    } finally {
      setEditorSaving(false);
    }
  };

  const openHouseEditor = (customerId: string, house?: CustomerHouse): void => {
    houseForm.resetFields();
    if (house) {
      houseForm.setFieldsValue({
        community: house.community,
        address: house.address,
        area: house.area,
        houseType: house.houseType,
        remark: house.remark,
      });
    }
    setHouseEditor({ open: true, customerId, house });
  };

  const saveHouse = async (): Promise<void> => {
    let values: HouseFormValues;
    try {
      values = await houseForm.validateFields();
    } catch {
      return;
    }
    setHouseSaving(true);
    try {
      const body = JSON.stringify({
        community: values.community ?? '',
        address: values.address ?? '',
        area: values.area ?? '',
        houseType: values.houseType ?? '',
        remark: values.remark ?? '',
      });
      if (houseEditor.house) {
        await api(`/api/customers/${houseEditor.customerId}/houses/${houseEditor.house.id}`, { method: 'PATCH', body });
      } else {
        await api(`/api/customers/${houseEditor.customerId}/houses`, { method: 'POST', body });
      }
      message.success(houseEditor.house ? '房屋信息已更新' : '房屋已添加');
      setHouseEditor({ open: false, customerId: '', house: undefined });
      await load();
      await openDetail(houseEditor.customerId);
    } catch (e) {
      message.error(humanizeError(e));
    } finally {
      setHouseSaving(false);
    }
  };

  const openProjectEditor = (customerId: string, customerName: string, houses: CustomerHouseBrief[]): void => {
    projectForm.resetFields();
    // 只有一套房时默认选上：门店绝大多数情况就是给这套房建项目，少点一次是一次
    projectForm.setFieldsValue({ customerHouseId: houses.length === 1 ? houses[0].id : undefined });
    setProjectConflict('');
    setProjectEditor({ open: true, customerId, customerName, houses });
  };

  const saveProject = async (): Promise<void> => {
    let values: ProjectFormValues;
    try {
      values = await projectForm.validateFields();
    } catch {
      return;
    }
    setProjectSaving(true);
    setProjectConflict('');
    try {
      const created = await api<{ id: string }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          customerId: projectEditor.customerId,
          ...(values.customerHouseId ? { customerHouseId: values.customerHouseId } : {}),
          name: values.name.trim(),
          type: values.type ?? '',
          remark: values.remark ?? '',
        }),
      });
      message.success('项目已创建，正在打开项目工作区');
      setProjectEditor({ open: false, customerId: '', customerName: '', houses: [] });
      await load();
      navigate(`/projects/${created.id}`);
    } catch (e) {
      const err = e as { status?: number; code?: string };
      if (err.status === 409) {
        setProjectConflict(humanizeError(e));
        return;
      }
      message.error(humanizeError(e));
    } finally {
      setProjectSaving(false);
    }
  };

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const filtered = Boolean(q.trim());

  const columns: TableColumnsType<CustomerItem> = useMemo(() => [
    {
      title: '客户',
      dataIndex: 'name',
      width: isNarrow ? undefined : 180,
      render: (_: unknown, row: CustomerItem) => (
        <div>
          <Space size={6} wrap>
            <Button type="link" size="small" style={{ paddingInline: 0 }} onClick={() => void openDetail(row.id)}>
              <Text strong>{row.name || '未命名客户'}</Text>
            </Button>
            {row.intentLevel ? <Tag color={row.intentLevel === 'high' ? 'red' : row.intentLevel === 'medium' ? 'gold' : 'default'}>{INTENT_TEXT[row.intentLevel] ?? row.intentLevel}</Tag> : null}
          </Space>
          {row.source ? <div><Text type="secondary" style={{ fontSize: 11 }}>来源：{row.source}</Text></div> : null}
        </div>
      ),
    },
    {
      title: '联系方式',
      key: 'contact',
      width: 170,
      responsive: ['md' as const],
      render: (_: unknown, row: CustomerItem) => (
        <div style={{ fontSize: 13 }}>
          <div>{row.phone || '—'}</div>
          {row.wechat ? <Text type="secondary" style={{ fontSize: 11 }}>微信：{row.wechat}</Text> : null}
        </div>
      ),
    },
    {
      title: '小区 / 面积',
      key: 'house',
      width: 200,
      responsive: ['md' as const],
      render: (_: unknown, row: CustomerItem) => (
        <div style={{ fontSize: 13 }}>
          <div>{row.community || row.city || '—'}</div>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {[row.area ? `${row.area}㎡` : '', row.houseType].filter(Boolean).join(' · ') || '未记录户型'}
          </Text>
        </div>
      ),
    },
    {
      title: '房屋',
      dataIndex: 'houseCount',
      width: 72,
      align: 'right' as const,
      className: 'app-num',
      responsive: ['lg' as const],
    },
    {
      title: '项目',
      dataIndex: 'projectCount',
      width: 72,
      align: 'right' as const,
      className: 'app-num',
      responsive: ['lg' as const],
    },
    {
      title: '最近更新',
      dataIndex: 'updatedAt',
      width: 140,
      className: 'app-num',
      render: (v: string) => <Text type="secondary" style={{ fontSize: 12 }}>{fmtDate(v)}</Text>,
      responsive: ['md' as const],
    },
    {
      title: '项目工作区',
      key: 'workspace',
      width: isNarrow ? 100 : 140,
      render: (_: unknown, row: CustomerItem) => (
        row.projects[0] ? (
          <Button
            size="small"
            type="link"
            style={{ paddingInline: 0 }}
            onClick={() => navigate(`/projects/${row.projects[0].id}`)}
          >
            进入项目 <RightOutlined />
          </Button>
        ) : canWrite ? (
          <Button
            size="small"
            type="link"
            style={{ paddingInline: 0 }}
            onClick={() => openProjectEditor(row.id, row.name, row.houses)}
          >
            建项目
          </Button>
        ) : (
          <Text type="secondary" style={{ fontSize: 12 }}>暂无项目</Text>
        )
      ),
    },
    {
      title: '操作',
      key: 'actions',
      // 窄屏把操作列钉在右侧：之前它被 760px 的表格宽度推出屏幕，
      // 用户要横向划到底才看得到「详情 / 去接单建档」
      fixed: isNarrow ? 'right' : undefined,
      width: isNarrow ? 104 : 190,
      render: (_: unknown, row: CustomerItem) => (
        <Space size={2} wrap>
          <Button size="small" type="link" style={{ paddingInline: 0 }} onClick={() => void openDetail(row.id)}>
            详情
          </Button>
          <Button size="small" type="link" style={{ paddingInline: 0 }} onClick={() => void goOrderFromRow(row)}>
            去接单建档
          </Button>
          {canWrite ? (
            <Button
              size="small"
              type="link"
              icon={<EditOutlined />}
              style={{ paddingInline: 0 }}
              onClick={() => void openEdit(row.id)}
            >
              编辑
            </Button>
          ) : null}
        </Space>
      ),
    },
  ], [navigate, isNarrow, canWrite, openDetail, goOrderFromRow]);

  const detailProjects = detail?.projects ?? [];
  const detailHouses = detail?.houses ?? [];

  return (
    <div style={pageContainerStyle}>
      <PageHeader
        title={PAGE_TITLES['/customers'] ?? '客户与项目'}
        description={
          canWrite
            ? '客户档案与项目目录：可新建客户（可同时登记第一套房）、编辑档案、加改房屋并建项目；展开行可看到房屋与最近项目，点项目进入阶段工作区。'
            : '客户档案与项目目录（只读）：关键字同时匹配姓名 / 手机 / 小区，展开可看到房屋与最近项目，点项目进入阶段工作区。'
        }
        extra={
          <Space wrap>
            {canWrite ? (
              <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
                新建客户
              </Button>
            ) : null}
            <Button onClick={() => navigate('/order')}>去接单建档</Button>
          </Space>
        }
      />

      <Card
        styles={{ body: { padding: 16 } }}
        style={{ marginBottom: 14, borderColor: token.colorBorderSecondary }}
      >
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <Input.Search
            allowClear
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索客户姓名 / 手机 / 小区"
            style={{ flex: '1 1 260px', maxWidth: 420, minWidth: 0 }}
            aria-label="搜索客户"
          />
          <Text type="secondary" style={{ fontSize: 12 }}>
            共 <span className="app-num">{total}</span> 位客户{filtered ? '（当前筛选）' : ''}
          </Text>
          {!canWrite ? <Tag style={{ marginInlineEnd: 0 }}>只读账号</Tag> : null}
        </div>
      </Card>

      {error ? (
        <ErrorState
          reason={error}
          onRetry={() => void load()}
          onBack={() => navigate('/')}
          backText="回工作台"
        />
      ) : !loading && items.length === 0 ? (
        <Card>
          <EmptyState
            title={filtered ? '没有匹配的客户' : '还没有客户档案'}
            description={
              filtered
                ? '换一个关键字试试，或清除筛选查看全部客户。'
                : canWrite
                  ? '可以直接新建客户并登记第一套房，也可以从接单开始：把客户原话粘进来就能自动建档。'
                  : '从接单开始，把客户原话粘进来就能自动建档；建档后会在这里出现。'
            }
            primaryAction={
              canWrite
                ? <Button type="primary" onClick={openCreate}>新建客户</Button>
                : <Button type="primary" onClick={() => navigate('/order')}>去接单建档</Button>
            }
            secondaryAction={
              filtered
                ? <Button onClick={() => setParams({}, { replace: true })}>清除筛选</Button>
                : canWrite
                  ? <Button onClick={() => navigate('/order')}>去接单建档</Button>
                  : undefined
            }
          />
        </Card>
      ) : loading && items.length === 0 ? (
        // 首载用骨架：Table 的 loading 遮罩下面仍是空表，会先闪一下「暂无数据」
        <Card styles={{ body: { padding: 16 } }}>
          <Skeleton active paragraph={{ rows: 6 }} />
        </Card>
      ) : (
        <Card styles={{ body: { padding: 0 } }}>
          <Table<CustomerItem>
            rowKey="id"
            size="middle"
            loading={loading}
            dataSource={items}
            columns={columns}
            pagination={false}
            // 窄屏交给 max-content：760 是桌面量出来的总和，手机上只会把操作列挤出屏幕
            scroll={{ x: isNarrow ? 'max-content' : 760 }}
            expandable={{
              expandedRowRender: (row) => (
                <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', padding: '4px 0' }}>
                  <div style={{ minWidth: 220, flex: '1 1 220px' }}>
                    <Text strong style={{ fontSize: 12 }}>房屋（{row.houseCount}）</Text>
                    {row.houses.length === 0 ? (
                      <Text type="secondary" style={{ display: 'block', fontSize: 12, marginTop: 4 }}>
                        {canWrite ? '未登记房屋，可在详情里添加' : '未登记房屋'}
                      </Text>
                    ) : row.houses.map((h) => (
                      <div key={h.id} style={{ fontSize: 12, marginTop: 4 }}>
                        {h.name || h.community || '未命名房屋'}
                        <Text type="secondary" style={{ fontSize: 11 }}>
                          {[h.area ? ` · ${h.area}㎡` : '', h.houseType ? ` · ${h.houseType}` : ''].join('')}
                        </Text>
                      </div>
                    ))}
                  </div>
                  <div style={{ minWidth: 260, flex: '2 1 260px' }}>
                    <Text strong style={{ fontSize: 12 }}>最近项目（{row.projectCount}）</Text>
                    {row.projects.length === 0 ? (
                      <Text type="secondary" style={{ display: 'block', fontSize: 12, marginTop: 4 }}>还没有项目</Text>
                    ) : row.projects.map((p) => (
                      <div key={p.id} style={{ marginTop: 4 }}>
                        <Button type="link" size="small" style={{ paddingInline: 0 }} onClick={() => navigate(`/projects/${p.id}`)}>
                          {p.name || '未命名项目'}
                        </Button>
                        <Text type="secondary" style={{ fontSize: 11 }}>
                          {p.nextAction ? `下一步：${p.nextAction}` : '未记录下一步'}
                          {p.nextDate ? ` · ${String(p.nextDate).slice(0, 10)}` : ''}
                        </Text>
                      </div>
                    ))}
                  </div>
                </div>
              ),
            }}
          />
          {total > PAGE_SIZE ? (
            <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '12px 16px' }}>
              <Pagination
                current={page}
                pageSize={PAGE_SIZE}
                total={total}
                showSizeChanger={false}
                onChange={(p) => setParams((prev) => {
                  const next = new URLSearchParams(prev);
                  if (p > 1) next.set('page', String(p));
                  else next.delete('page');
                  return next;
                })}
              />
            </div>
          ) : null}
        </Card>
      )}

      {/* ---------- 客户详情 ---------- */}
      <Drawer
        title={detail?.name || '客户详情'}
        open={detailOpen}
        onClose={closeDetail}
        size={isNarrow ? '100%' : 620}
        destroyOnHidden
        extra={
          canWrite && detail ? (
            <Button size="small" icon={<EditOutlined />} onClick={() => void openEdit(detail.id)}>编辑</Button>
          ) : undefined
        }
      >
        {detailError ? (
          <ErrorState
            reason={detailError}
            onRetry={detail ? () => void openDetail(detail.id) : undefined}
            onBack={closeDetail}
            backText="关闭"
          />
        ) : detailLoading && !detail ? (
          <Card loading />
        ) : !detail ? (
          <EmptyState title="没有找到这位客户" description="它可能已被删除，或不属于当前团队。" />
        ) : (
          <Space orientation="vertical" size={SPACE.lg} style={{ width: '100%' }}>
            <Descriptions
              size="small"
              column={1}
              items={[
                { key: 'phone', label: '手机号', children: detail.phone || '—' },
                { key: 'city', label: '城市', children: detail.city || '—' },
                { key: 'community', label: '小区', children: detail.community || '—' },
                { key: 'address', label: '地址', children: detail.address || '—' },
                { key: 'intent', label: '意向', children: (INTENT_TEXT[detail.intentLevel] ?? detail.intentLevel) || '—' },
                { key: 'source', label: '来源', children: detail.source || '—' },
                { key: 'remark', label: '备注', children: detail.remark || '—' },
                { key: 'updated', label: '最近更新', children: fmtDate(detail.updatedAt) },
              ]}
            />

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Text strong style={{ fontSize: 13 }}>房屋（{detailHouses.length}）</Text>
                {canWrite ? (
                  <Button size="small" icon={<PlusOutlined />} onClick={() => openHouseEditor(detail.id)}>加房屋</Button>
                ) : null}
              </div>
              <Divider style={{ margin: '8px 0' }} />
              {detailHouses.length === 0 ? (
                <Text type="secondary" style={{ fontSize: 12 }}>还没有登记房屋</Text>
              ) : (
                <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                  {detailHouses.map((h) => (
                    <div key={h.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ minWidth: 0 }}>
                        <Text style={{ fontSize: 13 }}>{h.community || h.name || '未命名房屋'}</Text>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {[h.address, h.area ? `${h.area}㎡` : '', h.houseType].filter(Boolean).join(' · ') || '未记录楼栋 / 面积 / 户型'}
                        </Text>
                        {h.remark ? <div><Text type="secondary" style={{ fontSize: 11 }}>备注：{h.remark}</Text></div> : null}
                      </div>
                      {canWrite ? (
                        <Button size="small" type="link" style={{ paddingInline: 0 }} onClick={() => openHouseEditor(detail.id, h)}>
                          改房屋
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </Space>
              )}
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Text strong style={{ fontSize: 13 }}>项目（{detailProjects.length}）</Text>
                {canWrite ? (
                  <Button size="small" icon={<PlusOutlined />} onClick={() => openProjectEditor(detail.id, detail.name, detailHouses)}>
                    建项目
                  </Button>
                ) : null}
              </div>
              <Divider style={{ margin: '8px 0' }} />
              {detailProjects.length === 0 ? (
                <Text type="secondary" style={{ fontSize: 12 }}>还没有项目{canWrite ? '，点上方「建项目」开一个交付项目' : ''}</Text>
              ) : (
                <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                  {detailProjects.map((p) => (
                    <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ minWidth: 0 }}>
                        <Text style={{ fontSize: 13 }}>{p.name || '未命名项目'}</Text>
                        <div>
                          <Text type="secondary" style={{ fontSize: 11 }}>
                            报价 {p.quoteCount} · 方案 {p.planCount} · 更新 {fmtDate(p.updatedAt)}
                          </Text>
                        </div>
                      </div>
                      <Button size="small" type="link" style={{ paddingInline: 0 }} onClick={() => navigate(`/projects/${p.id}`)}>
                        进入项目 <RightOutlined />
                      </Button>
                    </div>
                  ))}
                </Space>
              )}
            </div>

            <Space wrap>
              <Button onClick={() => navigate(orderPathOf(detail))}>去接单建档</Button>
              {canWrite ? <Button icon={<PlusOutlined />} onClick={() => openHouseEditor(detail.id)}>加房屋</Button> : null}
              {canWrite ? (
                <Button type="primary" onClick={() => openProjectEditor(detail.id, detail.name, detailHouses)}>建项目</Button>
              ) : null}
            </Space>
          </Space>
        )}
      </Drawer>

      {/* ---------- 新建 / 编辑客户 ---------- */}
      <Drawer
        title={editor.mode === 'create' ? '新建客户' : '编辑客户档案'}
        open={editor.open}
        onClose={() => { setEditor({ open: false, mode: 'create' }); setPhoneConflict(''); }}
        size={isNarrow ? '100%' : 560}
        destroyOnHidden
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button onClick={() => { setEditor({ open: false, mode: 'create' }); setPhoneConflict(''); }}>取消</Button>
            <Button type="primary" loading={editorSaving} onClick={() => void saveCustomer()}>
              {editor.mode === 'create' ? '创建客户' : '保存修改'}
            </Button>
          </div>
        }
      >
        {phoneConflict ? (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 14 }}
            title="这个手机号已有客户档案"
            description={`同一位客户只保留一份档案，系统没有覆盖原档案（${phoneConflict}）。可以改为搜索并编辑已有客户。`}
            action={<Button size="small" onClick={() => void searchExisting(phoneConflict)}>搜索已有客户</Button>}
          />
        ) : null}
        <Form form={editorForm} layout="vertical" requiredMark="optional">
          <Form.Item
            name="name"
            label="客户姓名"
            rules={[{ required: true, message: '请填写客户姓名' }, { max: 64, message: '姓名最多 64 字' }]}
          >
            <Input placeholder="例：王先生" maxLength={64} />
          </Form.Item>
          <Form.Item
            name="phone"
            label="手机号"
            rules={[
              { required: true, message: '请填写手机号' },
              { min: 5, message: '手机号至少 5 位' },
              { max: 32, message: '手机号最多 32 字' },
            ]}
            extra="手机号是「同一位客户」的唯一判据，同团队内不能重复"
          >
            <Input placeholder="例：13800001234" maxLength={32} inputMode="tel" />
          </Form.Item>
          <Form.Item name="city" label="城市" rules={[{ max: 64, message: '城市最多 64 字' }]}>
            <Input placeholder="例：杭州" maxLength={64} />
          </Form.Item>
          <Form.Item name="community" label="小区" rules={[{ max: 64, message: '小区最多 64 字' }]}>
            <Input placeholder="例：东湖玖章" maxLength={64} />
          </Form.Item>
          <Form.Item name="address" label="地址" rules={[{ max: 240, message: '地址最多 240 字' }]}>
            <Input placeholder="例：杭州市上城区××路 88 号" maxLength={240} />
          </Form.Item>
          <Form.Item name="remark" label="备注" rules={[{ max: 500, message: '备注最多 500 字' }]}>
            <TextArea rows={2} placeholder="例：老客户转介绍，偏好简洁风格" maxLength={500} showCount />
          </Form.Item>

          {editor.mode === 'create' ? (
            <>
              <Divider style={{ margin: '4px 0 12px' }}>第一套房（可选）</Divider>
              <Form.Item name="withHouse" valuePropName="checked" style={{ marginBottom: 12 }}>
                <Checkbox>同时登记第一套房</Checkbox>
              </Form.Item>
              {withHouse ? (
                <>
                  <Form.Item name="houseCommunity" label="小区" rules={[{ max: 64, message: '小区最多 64 字' }]}>
                    <Input placeholder="例：东湖玖章" maxLength={64} />
                  </Form.Item>
                  <Form.Item name="houseAddress" label="楼栋 / 房号" rules={[{ max: 240, message: '楼栋房号最多 240 字' }]}>
                    <Input placeholder="例：3 栋 2 单元 1801" maxLength={240} />
                  </Form.Item>
                  <Row gutter={12}>
                    <Col xs={12}>
                      <Form.Item name="houseArea" label="面积" rules={[{ max: 32, message: '面积最多 32 字' }]}>
                        <Input placeholder="例：128" maxLength={32} suffix="㎡" />
                      </Form.Item>
                    </Col>
                    <Col xs={12}>
                      <Form.Item name="houseType" label="户型" rules={[{ max: 32, message: '户型最多 32 字' }]}>
                        <Input placeholder="例：四室两厅" maxLength={32} />
                      </Form.Item>
                    </Col>
                  </Row>                </>
              ) : null}
            </>
          ) : null}
        </Form>
      </Drawer>

      {/* ---------- 加 / 改房屋 ---------- */}
      <Drawer
        title={houseEditor.house ? '修改房屋' : '添加房屋'}
        open={houseEditor.open}
        onClose={() => setHouseEditor({ open: false, customerId: '', house: undefined })}
        size={isNarrow ? '100%' : 480}
        destroyOnHidden
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button onClick={() => setHouseEditor({ open: false, customerId: '', house: undefined })}>取消</Button>
            <Button type="primary" loading={houseSaving} onClick={() => void saveHouse()}>
              {houseEditor.house ? '保存修改' : '添加房屋'}
            </Button>
          </div>
        }
      >
        <Form form={houseForm} layout="vertical">
          <Form.Item name="community" label="小区" rules={[{ max: 64, message: '小区最多 64 字' }]}>
            <Input placeholder="例：东湖玖章" maxLength={64} />
          </Form.Item>
          <Form.Item name="address" label="楼栋 / 房号" rules={[{ max: 240, message: '楼栋房号最多 240 字' }]}>
            <Input placeholder="例：3 栋 2 单元 1801" maxLength={240} />
          </Form.Item>
          <Form.Item name="area" label="面积" rules={[{ max: 32, message: '面积最多 32 字' }]}>
            <Input placeholder="例：128" maxLength={32} suffix="㎡" />
          </Form.Item>
          <Form.Item name="houseType" label="户型" rules={[{ max: 32, message: '户型最多 32 字' }]}>
            <Input placeholder="例：四室两厅" maxLength={32} />
          </Form.Item>
          <Form.Item name="remark" label="备注" rules={[{ max: 500, message: '备注最多 500 字' }]}>
            <TextArea rows={2} placeholder="例：复式，二层待装修" maxLength={500} showCount />
          </Form.Item>
        </Form>
      </Drawer>

      {/* ---------- 建项目 ---------- */}
      <Drawer
        title="新建项目"
        open={projectEditor.open}
        onClose={() => { setProjectEditor({ open: false, customerId: '', customerName: '', houses: [] }); setProjectConflict(''); }}
        size={isNarrow ? '100%' : 480}
        destroyOnHidden
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button onClick={() => { setProjectEditor({ open: false, customerId: '', customerName: '', houses: [] }); setProjectConflict(''); }}>取消</Button>
            <Button type="primary" loading={projectSaving} onClick={() => void saveProject()}>创建项目</Button>
          </div>
        }
      >
        {projectConflict ? (
          <Alert type="warning" showIcon style={{ marginBottom: 14 }} title="项目名称重复" description={projectConflict} />
        ) : null}
        <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 12 }}>
          客户：{projectEditor.customerName || '—'}。项目是「报价 / 方案 / 点位图」的归属，创建后会自动打开项目工作区。
        </Text>
        <Form form={projectForm} layout="vertical">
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
          <Form.Item name="customerHouseId" label="关联房屋（可选）">
            <Select
              allowClear
              placeholder={projectEditor.houses.length ? '选择这位客户的一套房屋' : '这位客户还没有登记房屋'}
              disabled={projectEditor.houses.length === 0}
              options={projectEditor.houses.map((h) => ({
                value: h.id,
                label: [h.community || h.name || '未命名房屋', h.area ? `${h.area}㎡` : '', h.houseType].filter(Boolean).join(' · '),
              }))}
            />
          </Form.Item>
          <Form.Item name="remark" label="备注" rules={[{ max: 500, message: '备注最多 500 字' }]}>
            <TextArea rows={2} maxLength={500} showCount />
          </Form.Item>
        </Form>
      </Drawer>
    </div>
  );
}
