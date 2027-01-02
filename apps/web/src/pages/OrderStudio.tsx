import {
  CheckCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  HistoryOutlined,
  PlusOutlined,
  RobotOutlined,
} from '@ant-design/icons';
import {
  App as AntApp,
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Descriptions,
  Divider,
  Form,
  Grid,
  Input,
  InputNumber,
  Modal,
  Pagination,
  Popconfirm,
  Row,
  Select,
  Space,
  Spin,
  Steps,
  Tag,
  Timeline,
  Tooltip,
  Typography,
  theme,
} from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { newRequestId } from '../lib/request-id';
import { PageHeader } from '../components/PageHeader';
import { ListFilterBar, useListFilters, useMemberOptions } from '../components/ListFilterBar';
import { ProjectStageBar } from '../components/ProjectStageBar';
import { SceneChips, SystemMatrix } from '../components/TriStateMatrix';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { humanizeError } from '../lib/humanizeError';
import { JOURNEY_LABELS, journeyIndex, normalizeJourneyStage, stageNavPath, type JourneyStageKey } from '../lib/journey';
import { useAuth } from '../store/AuthContext';
import {
  NEED_OPTIONS, RENO_STAGES, SYSTEMS,
  RENO_STAGE_LABEL, areaText, normalizeArea, sceneLabels, systemSummary,
  type SystemsMap,
} from '../lib/orderIntake';
import { pageContainerStyle } from '../theme/tokens';
import { PAGE_TITLES } from '../data/pageTitles';
import { formatTime } from '../lib/format';

const { Text, Title } = Typography;
const { TextArea } = Input;

/** 线索状态机（与后端 TRANSITIONS 对齐） */
const STATUS_FLOW: string[] = ['new', 'qualified', 'proposed', 'quoted', 'won'];
/** 状态对应的步骤索引（lost 等不在主流程内的状态归到 0） */
function flowIndexOf(status: string): number {
  const i = STATUS_FLOW.indexOf(status);
  return i === -1 ? 0 : Math.min(i, 4);
}
const STATUS_LABELS: Record<string, string> = {
  new: '了解客户',
  qualified: '需求确认',
  proposed: '方案匹配',
  quoted: '报价',
  won: '成单',
  lost: '失单',
};
const STATUS_COLORS: Record<string, string> = {
  new: 'default',
  qualified: 'blue',
  proposed: 'purple',
  quoted: 'gold',
  won: 'green',
  lost: 'red',
};

/**
 * 八段交付旅程（1.2.2）：与上面的销售漏斗是两条线，不合并。
 * 词表与阶段条的唯一来源在 lib/journey.ts，这里不再手写第二份。
 */

interface OrderNote {
  id: string;
  content: string;
  createdAt: string;
}

interface Order {
  id: string;
  customer: string;
  phone: string;
  community: string;
  area: string;
  layout: string;
  needs: string;
  rawInput: string;
  budget: string;
  ecosystem: string;
  // —— 结构化采集（2026-10-13 补齐）——
  renoStage: string;
  moveInDate: string;
  city: string;
  district: string;
  address: string;
  store: string;
  residents: string;
  priority1: string;
  priority2: string;
  priority3: string;
  exclusions: string;
  habits: string;
  nightHabits: string;
  devicePrefs: string;
  scenes: string[];
  systems: SystemsMap;
  budgetMin: number;
  budgetMax: number;
  budgetScope: string;
  status: string;
  /** 八段交付旅程；后端 1.2.2 新增，旧数据默认 intake */
  journeyStage?: string;
  journeyHistory?: unknown[];
  /** 最近一次 AI 跟进建议（1.2.3 落库），刷新页面后仍在 */
  coachAdvice?: string;
  coachAdviceAt?: string | null;
  /** 采集端入站来源与方案草稿状态（1.7.24） */
  source?: string;
  sourceRef?: string;
  draftPlanStatus?: string;
  draftPlanError?: string;
  planId: string | null;
  lostReason: string;
  createdAt: string;
  updatedAt: string;
  /** 自动建档写回的客户（1.7.9）；null = 下单时没带手机号，只落了单 */
  customerId?: string | null;
  /** 仅在下单响应里返回（1.7.9）：建出来的项目 id，前端建完可直接跳项目工作区 */
  projectId?: string | null;
  notes?: OrderNote[];
  _count?: { notes: number };
}

interface IntakeResult {
  customer: string;
  phone: string;
  community: string;
  area: string;
  layout: string;
  budget: string;
  ecosystem: string;
  needs: string;
  renoStage: string;
  moveInDate: string;
  city: string;
  district: string;
  address: string;
  store: string;
  residents: string;
  priority1: string;
  priority2: string;
  priority3: string;
  exclusions: string;
  habits: string;
  nightHabits: string;
  devicePrefs: string;
  scenes: string[];
  systems: SystemsMap;
  budgetMin: number;
  budgetMax: number;
  budgetScope: string;
  categories: string[];
  products: { id: string; name: string; category: string; priceMin: number; priceMax: number; perRoom: string }[];
}

interface PlanBrief {
  id: string;
  title: string;
  pageCount: number;
}

/**
 * 幂等键：同一次操作重试（弱网超时、手抖连点）不该重复扣额度。
 * intakeIdRef 为空表示当前没有「进行中」的一次解析；成功后置空，下次是新操作。
 * followupKeys 按线索 id 分开存，避免两条线索互相顶掉对方的键。
 */
let intakeIdRef: string | null = null;
const followupKeys = new Map<string, string>();

const CATEGORY_NAMES: Record<string, string> = {
  gateway: '网关', switch: '开关', sensor: '传感器', light: '照明', curtain: '窗帘',
  security: '安防', appliance: '家电', audio: '影音', hvac: '暖通',
};

export function OrderStudio(): ReactNode {
  const { message } = AntApp.useApp();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const screens = Grid.useBreakpoint();
  const isWide = screens.lg ?? false;

  const [orders, setOrders] = useState<Order[]>([]);
  /** 当前筛选条件下的服务端总数（不是本页条数）：分页与「共 N 条」都用它 */
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  // 筛选与分页写进 URL（可复制分享），页面不另存一份
  const { filters, patch, reset, activeCount } = useListFilters(20);
  const { members } = useMemberOptions();
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  /** 状态筛选：服务端过滤，写进 URL（status），与任务中心/历史报价同一套参数名 */
  const statusFilter = searchParams.get('status') ?? '';
  const setStatusFilter = (v: string): void => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (v) next.set('status', v); else next.delete('status');
      // 换状态回到第 1 页：停在第 3 页的「成单」很可能一条都没有
      next.delete('page');
      return next;
    }, { replace: true });
  };
  /**
   * 创建时间口径（1.7.13）：首页「本月客资」点进来带的是 `createdFrom` / `createdTo`，
   * 与 KPI 同口径（按创建时间算新客资）。它和筛选栏的 `from` / `to`
   * （按最近跟进时间）是两件事，所以单独展示、单独清除。
   */
  const createdFrom = searchParams.get('createdFrom') ?? '';
  const createdTo = searchParams.get('createdTo') ?? '';
  const clearCreatedRange = (): void => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('createdFrom');
      next.delete('createdTo');
      next.delete('page');
      return next;
    }, { replace: true });
  };
  const [current, setCurrent] = useState<Order | null>(null);
  /** 列表加载失败的原因（中文）；有值时左栏显示「原因 + 重试」而不是一句 toast 后空着 */
  const [listError, setListError] = useState<string | null>(null);
  /**
   * 状态下拉的选项（1.6.1）。
   *
   * URL 里可能是多状态（`status=new,qualified`，工作台「待跟进」点进来就是这个），
   * Select 找不到对应 option 会直接把原始串显示出来。这里补一条合成选项，
   * 让筛选条显示「新线索 / 已确认需求」这样能读的文案；单值完全走原路径。
   */
  const statusOptions = useMemo(() => {
    const base = [...STATUS_FLOW, 'lost'].map((s) => ({ value: s, label: STATUS_LABELS[s] }));
    if (!statusFilter.includes(',')) return base;
    const label = statusFilter.split(',').map((s) => STATUS_LABELS[s] ?? s).join(' / ');
    return [...base, { value: statusFilter, label }];
  }, [statusFilter]);
  /**
   * 保存/推进后新记录不在当前筛选范围（1.5.9）。
   *
   * 服务端筛选后，新建的线索可能因为关键字/状态/日期不匹配而不出现在列表里：
   * 提示写着「已创建」，屏幕上却看不到，用户会以为没保存成功又建一遍。
   */
  const [outOfFilter, setOutOfFilter] = useState(false);
  const [step, setStep] = useState(0);
  const [newOpen, setNewOpen] = useState(false);
  /** 非空 = 弹窗在编辑这条线索（PATCH），空 = 新建（POST） */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [intakeText, setIntakeText] = useState('');
  const [intakeLoading, setIntakeLoading] = useState(false);
  const [intake, setIntake] = useState<IntakeResult | null>(null);
  const [form] = Form.useForm<Omit<Order, 'id' | 'status' | 'planId' | 'lostReason' | 'createdAt' | 'updatedAt' | 'notes' | '_count' | 'rawInput'> & { rawInput?: string }>();
  const [noteText, setNoteText] = useState('');
  const [noteSaving, setNoteSaving] = useState(false);
  const [advice, setAdvice] = useState<string | null>(null);
  const [adviceLoading, setAdviceLoading] = useState(false);
  const [draftPlanLoading, setDraftPlanLoading] = useState(false);
  const [plans, setPlans] = useState<PlanBrief[]>([]);
  const [pickedPlan, setPickedPlan] = useState<string | undefined>();
  /**
   * 客户页「去接单建档」带来的预填（1.7.10）：姓名 / 手机 / 小区 / 地址。
   * 只预填、不自动保存 —— 接单仍要人工核对，避免把搜索条件当成客户档案。
   */
  const prefillName = searchParams.get('name') ?? '';
  const prefillPhone = searchParams.get('phone') ?? '';
  const prefillCommunity = searchParams.get('community') ?? '';
  const prefillAddress = searchParams.get('address') ?? '';
  const prefilledRef = useRef('');
  const [prefillHint, setPrefillHint] = useState(false);
  /**
   * 本次会话的客户 / 项目关联：后端只在下单响应里给 projectId（订单行本身没有这一列），
   * 打开已有订单时只能拿到 customerId。两者都为空就什么都不显示。
   */
  const [linked, setLinked] = useState<{ customerId: string | null; projectId: string | null; customerName: string } | null>(null);

  const reload = useCallback(async (): Promise<Order[]> => {
    const qs = new URLSearchParams({ page: String(filters.page), pageSize: String(filters.pageSize) });
    if (filters.q.trim()) qs.set('q', filters.q.trim());
    if (filters.member.length > 0) qs.set('userId', filters.member.join(','));
    if (filters.from) qs.set('from', filters.from);
    if (filters.to) qs.set('to', filters.to);
    if (createdFrom) qs.set('createdFrom', createdFrom);
    if (createdTo) qs.set('createdTo', createdTo);
    if (statusFilter) qs.set('status', statusFilter);
    // 带 page/pageSize 时接口返回信封（不带则仍是旧数组，其他调用方不受影响）
    const r = await api<{ items: Order[]; total: number }>(`/api/orders?${qs.toString()}`);
    const items = r.items ?? [];
    setOrders(items);
    setTotal(r.total ?? 0);
    return items;
  }, [filters, statusFilter, createdFrom, createdTo]);

  // 筛选条件一变就收起「不在当前筛选范围」的提示：那条提示只对刚保存的那一次成立
  useEffect(() => {
    setOutOfFilter(false);
  }, [filters, statusFilter]);

  /**
   * 新记录是否可见：有筛选条件却不在当前页 → 不可见。
   * 只在**有筛选**时判（单纯翻页不算「不符合筛选」，提示语会不准确）。
   */
  const notVisible = (items: Order[], id: string): boolean => {
    const filtered = activeCount > 0 || Boolean(statusFilter) || Boolean(createdFrom || createdTo);
    return filtered && !items.some((o) => o.id === id);
  };

  useEffect(() => {
    setListError(null);
    reload()
      .catch((e) => setListError(humanizeError(e)))
      .finally(() => setLoading(false));
  }, [reload]);

  const openOrder = async (id: string): Promise<void> => {
    try {
      const o = await api<Order>(`/api/orders/${id}`);
      setCurrent(o);
      setStep(flowIndexOf(o.status));
      // 建议已落库：打开订单就显示上次生成的，不再一刷新就空白
      setAdvice(o.coachAdvice || null);
      setPickedPlan(o.planId ?? undefined);
      setIntake(null);
      setIntakeText(o.rawInput ?? '');
      // 打开已有订单：只可能拿到 customerId（projectId 只在下单响应里）
      setLinked({ customerId: o.customerId ?? null, projectId: null, customerName: o.customer });
    } catch (e) {
      message.error(humanizeError(e));
    }
  };

  /** 预填只做一次：同一组参数不会因为重渲染反复弹窗，也不覆盖用户已填的内容 */
  useEffect(() => {
    const key = [prefillName, prefillPhone, prefillCommunity, prefillAddress].join('|');
    if (key === '|||') return;
    if (prefilledRef.current === key) return;
    prefilledRef.current = key;
    form.resetFields();
    const systems: SystemsMap = {};
    for (const s of SYSTEMS) systems[s.value] = { need: 'maybe', area: '', detail: '' };
    form.setFieldsValue({
      customer: prefillName,
      phone: prefillPhone,
      community: prefillCommunity,
      address: prefillAddress,
      renoStage: 'undecided',
      scenes: [],
      systems,
    });
    setIntake(null);
    setEditingId(null);
    setPrefillHint(true);
    setNewOpen(true);
    // form 是 antd 的稳定实例；预填值用 key 判重，不再把整组依赖塞进来
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillName, prefillPhone, prefillCommunity, prefillAddress]);

  /** 从项目工作区 / 阶段条带 ?id= 进来：直接打开这条接单记录 */
  const linkedOrderId = searchParams.get('id');
  const linkedOpened = useRef<string | null>(null);
  useEffect(() => {
    if (!linkedOrderId || linkedOpened.current === linkedOrderId) return;
    linkedOpened.current = linkedOrderId;
    void openOrder(linkedOrderId);
    // openOrder 只读接口，不放进依赖，避免每次渲染重复打开同一条
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedOrderId]);

  /** 第一步：AI 解析原始描述 */
  const runIntake = async (): Promise<void> => {
    if (intakeText.trim().length < 10) {
      message.warning('请先粘贴至少 10 个字的客户原始描述');
      return;
    }
    setIntakeLoading(true);
    try {
      // 幂等键：重复点「AI 解析」不该重复扣额度
      const r = await api<IntakeResult>('/api/orders/intake', {
        method: 'POST',
        body: JSON.stringify({ rawInput: intakeText, clientRequestId: (intakeIdRef ??= newRequestId()) }),
      });
      intakeIdRef = null;
      setIntake(r);
      // 结构化字段一并回填：AI 解析出的场景/系统三态/预算上下限直接落到表单，
      // 销售在此基础上核对修改，而不是解析完还得手敲一遍。
      form.setFieldsValue({
        customer: r.customer, phone: r.phone, community: r.community, area: normalizeArea(r.area),
        layout: r.layout, budget: r.budget, ecosystem: r.ecosystem, needs: r.needs,
        renoStage: r.renoStage, moveInDate: r.moveInDate, city: r.city, district: r.district,
        address: r.address, store: r.store, residents: r.residents,
        priority1: r.priority1, priority2: r.priority2, priority3: r.priority3,
        exclusions: r.exclusions, habits: r.habits, nightHabits: r.nightHabits, devicePrefs: r.devicePrefs,
        scenes: r.scenes, systems: r.systems,
        budgetMin: r.budgetMin || undefined, budgetMax: r.budgetMax || undefined, budgetScope: r.budgetScope,
      });
      message.success('AI 已解析，请核对补全后保存');
    } catch (e) {
      message.error(humanizeError(e));
    } finally {
      setIntakeLoading(false);
    }
  };

  /** 第一步：创建线索 */
  /** 打开「开始新接待」：给系统矩阵预置完整初值（9 类 × maybe/空/空），
      否则用户没碰过的行会是 undefined，提交时被后端 zod 判为缺 area/detail。 */
  const openNew = (): void => {
    form.resetFields();
    const systems: SystemsMap = {};
    for (const s of SYSTEMS) systems[s.value] = { need: 'maybe', area: '', detail: '' };
    form.setFieldsValue({ renoStage: 'undecided', scenes: [], systems });
    setIntake(null);
    setEditingId(null);
    setPrefillHint(false);
    setNewOpen(true);
  };

  /** 编辑客户档案：把库里这一条完整回填进同一个表单，保存走 PATCH /api/orders/:id */
  const openEdit = (): void => {
    if (!current) return;
    form.resetFields();
    const systems: SystemsMap = {};
    for (const s of SYSTEMS) {
      const e = current.systems?.[s.value];
      systems[s.value] = { need: e?.need ?? 'maybe', area: e?.area ?? '', detail: e?.detail ?? '' };
    }
    form.setFieldsValue({
      customer: current.customer,
      phone: current.phone,
      community: current.community,
      area: normalizeArea(current.area),
      layout: current.layout,
      renoStage: current.renoStage || 'undecided',
      moveInDate: current.moveInDate,
      city: current.city,
      district: current.district,
      address: current.address,
      store: current.store,
      ecosystem: current.ecosystem,
      residents: current.residents,
      priority1: current.priority1,
      priority2: current.priority2,
      priority3: current.priority3,
      exclusions: current.exclusions,
      habits: current.habits,
      nightHabits: current.nightHabits,
      devicePrefs: current.devicePrefs,
      scenes: current.scenes ?? [],
      systems,
      budgetMin: current.budgetMin || undefined,
      budgetMax: current.budgetMax || undefined,
      budgetScope: current.budgetScope,
      budget: current.budget,
      needs: current.needs,
    });
    setIntakeText(current.rawInput ?? '');
    setIntake(null);
    setPrefillHint(false);
    setEditingId(current.id);
    setNewOpen(true);
  };

  const saveOrder = async (): Promise<void> => {
    let values: Record<string, unknown>;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    // InputNumber 清空时给 undefined、初始系统矩阵可能有空行，统一归一化再提交
    const systems: SystemsMap = {};
    const raw = (values.systems ?? {}) as Record<string, { need?: string; area?: string; detail?: string }>;
    for (const s of SYSTEMS) {
      const e = raw[s.value];
      if (!e) continue;
      systems[s.value] = {
        need: (e.need === 'yes' || e.need === 'no' || e.need === 'maybe' ? e.need : 'maybe'),
        area: e.area ?? '',
        detail: e.detail ?? '',
      };
    }
    const payload = {
      ...values,
      area: normalizeArea(values.area),
      systems,
      budgetMin: values.budgetMin || 0,
      budgetMax: values.budgetMax || 0,
      rawInput: intakeText,
    };
    try {
      const o = await api<Order>(editingId ? `/api/orders/${editingId}` : '/api/orders', {
        method: editingId ? 'PATCH' : 'POST',
        body: JSON.stringify(payload),
      });
      setNewOpen(false);
      setEditingId(null);
      setPrefillHint(false);
      form.resetFields();
      setIntake(null);
      setIntakeText('');
      const items = await reload();
      setOutOfFilter(notVisible(items, o.id));
      await openOrder(o.id);
      // 后端在下单响应里回写 customerId / projectId：直接拿来用，不再猜「刚建的是哪一条」
      setLinked({
        customerId: o.customerId ?? null,
        projectId: o.projectId ?? null,
        customerName: o.customer,
      });
      message.success(editingId ? '客户档案已更新' : '接待线索已创建');
    } catch (e) {
      const err = e as { status?: number; code?: string };
      if (err.status === 409) {
        // 手机号冲突：就地给「打开已有客户」这条路，而不是让人对着英文错误码发愣
        await openExistingCustomer(String(values.phone ?? ''));
        return;
      }
      message.error(humanizeError(e));
    }
  };

  /** 409 引导：按手机号查已有客户，唯一命中就直接打开客户详情 */
  const openExistingCustomer = async (phone: string): Promise<void> => {
    const trimmed = phone.trim();
    if (!trimmed) {
      message.warning('这个手机号已有客户档案，请在客户页按号码搜索');
      return;
    }
    try {
      const r = await api<{ items: { id: string; name: string }[]; total: number }>(
        `/api/customers?q=${encodeURIComponent(trimmed)}&limit=5`,
      );
      setNewOpen(false);
      if (r.items.length === 1) {
        navigate(`/customers?open=${r.items[0].id}`);
        message.info('这个手机号已有客户档案，已为你打开');
      } else if (r.total > 0) {
        navigate(`/customers?q=${encodeURIComponent(trimmed)}`);
        message.info(`找到 ${r.total} 位客户，已按手机号筛选`);
      } else {
        message.warning('没有按这个号码搜到客户，请确认号码是否完整');
      }
    } catch {
      message.warning('这个手机号已有客户档案，请在客户页按号码搜索');
    }
  };

  /** 推进/回退状态 */
  const moveTo = async (status: string): Promise<void> => {
    if (!current) return;
    try {
      const updated = await api<Order>(`/api/orders/${current.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, ...(status === 'proposed' && pickedPlan ? { planId: pickedPlan } : {}) }),
      });
      setCurrent({ ...current, ...updated });
      const items = await reload();
      setOutOfFilter(notVisible(items, current.id));
      message.success(`已推进到「${STATUS_LABELS[status]}」`);
    } catch (e) {
      message.error(humanizeError(e));
    }
  };

  /** 八段交付旅程推进/回退：只允许相邻一段，后端会再校验 */
  const moveJourney = async (stage: JourneyStageKey): Promise<void> => {
    if (!current) return;
    try {
      const updated = await api<Partial<Order>>(`/api/orders/${current.id}/journey`, {
        method: 'PATCH',
        body: JSON.stringify({ stage }),
      });
      setCurrent({ ...current, ...updated });
      const items = await reload();
      setOutOfFilter(notVisible(items, current.id));
      message.success(`交付进度：${JOURNEY_LABELS[stage]}`);
    } catch (e) {
      message.error(humanizeError(e));
    }
  };

  const markLost = (): void => {
    if (!current) return;
    let reason = '';
    Modal.confirm({
      title: '标记为失单？',
      content: (
        <TextArea
          placeholder="失单原因（可选：价格、竞品、暂缓装修…）"
          onChange={(e) => { reason = e.target.value; }}
          maxLength={200}
        />
      ),
      okText: '确认失单',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        await api(`/api/orders/${current.id}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'lost', lostReason: reason }) });
        await reload();
        setCurrent(null);
        message.success('已标记失单');
      },
    });
  };

  const addNote = async (): Promise<void> => {
    if (!current || !noteText.trim()) return;
    setNoteSaving(true);
    try {
      await api(`/api/orders/${current.id}/notes`, { method: 'POST', body: JSON.stringify({ content: noteText }) });
      setNoteText('');
      const fresh = await api<Order>(`/api/orders/${current.id}`);
      setCurrent(fresh);
      message.success('跟进已记录');
    } catch (e) {
      message.error(humanizeError(e));
    } finally {
      setNoteSaving(false);
    }
  };

  const askAdvice = async (): Promise<void> => {
    if (!current) return;
    setAdviceLoading(true);
    try {
      // 同一条线索的跟进建议：连点两次只算一次
      const r = await api<{ advice: string; adviceAt?: string; deduped?: boolean }>(`/api/orders/${current.id}/followup`, {
        method: 'POST',
        body: JSON.stringify({ clientRequestId: followupKeys.get(current.id) ?? newRequestId() }),
      });
      followupKeys.set(current.id, '');
      setAdvice(r.advice);
      // 同步回 current，切换订单再切回来时 openOrder 会从库里读到同一份
      setCurrent({ ...current, coachAdvice: r.advice, coachAdviceAt: r.adviceAt });
    } catch (e) {
      message.error(humanizeError(e));
    } finally {
      setAdviceLoading(false);
    }
  };

  /** 需求单 → 方案草稿（DRAFT）：人工可手动生成 / 失败后重试 */
  const makeDraftPlan = async (): Promise<void> => {
    if (!current) return;
    setDraftPlanLoading(true);
    try {
      const r = await api<{ planId?: string; status: string; deduped?: boolean }>(`/api/orders/${current.id}/draft-plan`, { method: 'POST' });
      const fresh = await api<Order>(`/api/orders/${current.id}`);
      setCurrent(fresh);
      if (r.planId) message.success(r.deduped ? '已存在方案草稿，已定位到该方案' : '方案草稿已生成，可在工作台继续完善');
      else if (r.status === 'generating') message.info('方案草稿生成中，稍后刷新查看');
      else message.warning(`方案草稿状态：${r.status}`);
      await reload();
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setDraftPlanLoading(false);
    }
  };

  const removeOrder = async (id: string): Promise<void> => {
    await api(`/api/orders/${id}`, { method: 'DELETE' });
    if (current?.id === id) setCurrent(null);
    await reload();
    message.success('已删除');
  };

  const loadPlans = useCallback(async (): Promise<void> => {
    try {
      setPlans(await api<PlanBrief[]>('/api/plans'));
    } catch {
      setPlans([]);
    }
  }, []);

  const stepIndex = useMemo(() => (current ? flowIndexOf(current.status) : step), [current, step]);

  /**
   * 阶段条点击：相邻段直接推进/回退；方案/成交/工程/验收这类「别的模块」带过去看。
   * 不静默无响应 —— 要么动数据，要么换页面，要么明确说清为什么不动。
   */
  const handleStageSelect = (next: JourneyStageKey): void => {
    if (!current) return;
    const cur = normalizeJourneyStage(current.journeyStage);
    const ci = journeyIndex(cur);
    const ni = journeyIndex(next);
    if (Math.abs(ni - ci) === 1) {
      void moveJourney(next);
      return;
    }
    if (next === 'design' || next === 'deal' || next === 'engineering' || next === 'acceptance') {
      navigate(stageNavPath(next, { orderId: current.id }));
      return;
    }
    message.info(`交付旅程一次只能推进或回退一段，当前在「${JOURNEY_LABELS[cur]}」`);
  };

  const grouped = useMemo(() => {
    const g: Record<string, Order[]> = {};
    for (const o of orders) (g[o.status] ??= []).push(o);
    return g;
  }, [orders]);

  return (
    <div style={pageContainerStyle}>
      <PageHeader
        title={PAGE_TITLES['/order']}
        description="销售接待工作台：粘贴客户原始描述由 AI 解析建档，按「了解客户 → 需求确认 → 方案匹配 → 报价 → 成单」状态机推进，全程跟进记录与 AI 跟进建议。"
      />

      {current ? (
        <ProjectStageBar
          stage={current.journeyStage ?? 'intake'}
          orderId={current.id}
          onSelect={handleStageSelect}
        />
      ) : null}

      {/* 筛选栏（1.5.7）：成员 / 日期 / 关键字 + 状态；条件写进 URL，可复制分享 */}
      <div style={{ marginBottom: 14 }}>
        <ListFilterBar
          filters={filters}
          onPatch={patch}
          onReset={reset}
          total={total}
          members={members}
          me={user ? { id: user.id, displayName: user.displayName } : null}
          searchPlaceholder="搜索客户 / 电话 / 小区 / 地址 / 需求"
          loading={loading}
          extra={(
            <>
              <Select
                allowClear
                placeholder="全部状态"
                style={{ width: 140 }}
                value={statusFilter || undefined}
                onChange={(v) => setStatusFilter(v ?? '')}
                options={statusOptions}
              />
              {createdFrom || createdTo ? (
                <Tooltip title="从首页 KPI 带过来的口径：按创建时间统计新进客资，与「最近跟进」日期不是同一列">
                  <Tag closable onClose={clearCreatedRange} style={{ marginInlineEnd: 0 }}>
                    本月新进（{createdFrom || '最早'} ~ {createdTo || '今天'}）
                  </Tag>
                </Tooltip>
              ) : null}
            </>
          )}
        />
      </div>

      {/*
        原来用 AntD 栅格 lg={7} / lg={17}：lg 是**断点固定比例**，在 1920px 下左栏直接占
        29%（约 472px），比窄栏宽出一倍，右边又被详情内容挤窄，视觉上就是
        「左边空一块、右边挤一堆」。改为 flex：左侧固定窄栏上限，右侧 flex:1 吃满剩余，
        这样视口从 1280 拉到 2560 时新增的宽度全部给真正需要空间的右侧详情。
      */}
      <div
        style={{
          display: 'flex',
          gap: 16,
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          flex: 1,
          minWidth: 0,
        }}
      >
        {/* 左：接待列表（固定窄栏：客户名+状态+时间一行排得下，再窄会断字） */}
        <div style={{ flex: '0 1 300px', minWidth: 260, maxWidth: 340 }}>
          <Card
            title="接待列表"
            extra={
              <Button type="primary" size="small" icon={<PlusOutlined />} onClick={openNew}>
                开始新接待
              </Button>
            }
            styles={{ body: { maxHeight: 560, overflowY: 'auto' } }}
          >
            {outOfFilter ? (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 10 }}
                title="已保存，但不在当前筛选范围"
                action={(
                  <Button size="small" onClick={() => { reset(); setStatusFilter(''); setOutOfFilter(false); }}>
                    清除筛选
                  </Button>
                )}
              />
            ) : null}
            {loading ? <Spin /> : listError ? (
              <ErrorState
                reason={listError}
                onRetry={() => {
                  setListError(null);
                  void reload()
                    .catch((e) => setListError(humanizeError(e)))
                    .finally(() => setLoading(false));
                }}
              />
            ) : orders.length === 0 ? (
              <EmptyState
                compact
                title={activeCount > 0 || statusFilter ? '没有符合筛选条件的接待线索' : '暂无接待线索'}
                description={activeCount > 0 || statusFilter
                  ? '换一个关键字或清除筛选再看看。'
                  : '点右上角「开始新接待」，把客户原话粘进来就能建档。'}
                primaryAction={activeCount > 0 || statusFilter
                  ? <Button size="small" onClick={() => { reset(); setStatusFilter(''); }}>清除筛选</Button>
                  : <Button size="small" type="primary" onClick={openNew}>开始新接待</Button>}
              />
            ) : (
              <Space orientation="vertical" size={10} style={{ width: '100%' }}>
                {/*
                  1.5.7：状态分组**全部列出**，不再只显示有数据的那几组。
                  只显示非空组时，「成单 0 条」这种事实在界面上根本不存在 ——
                  用户会以为成单被筛掉了或页面没加载全。0 条的组保留标题并写明
                  「当前筛选下 0 条」，一眼能分清「本来没有」与「筛完没有」。
                */}
                {[...STATUS_FLOW, 'lost'].map((s) => {
                  const list = grouped[s] ?? [];
                  return (
                    <div key={s}>
                      <Badge
                        status={s === 'lost' ? 'error' : s === 'won' ? 'success' : 'processing'}
                        text={(
                          <Text type={list.length ? undefined : 'secondary'} style={{ fontSize: 12 }}>
                            {STATUS_LABELS[s]}（{list.length}）
                          </Text>
                        )}
                      />
                      {list.length === 0 ? (
                        <Text type="secondary" style={{ display: 'block', fontSize: 12, marginTop: 2 }}>
                          当前筛选下 0 条
                        </Text>
                      ) : list.map((o) => (
                        <div
                          key={o.id}
                          onClick={() => void openOrder(o.id)}
                          style={{
                            padding: '8px 10px', borderRadius: 8, cursor: 'pointer', marginTop: 4,
                            background: current?.id === o.id ? token.colorPrimaryBg : token.colorFillQuaternary,
                            border: `1px solid ${current?.id === o.id ? token.colorPrimaryBorder : 'transparent'}`,
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                            <Text strong style={{ fontSize: 12 }}>{o.customer}</Text>
                            <Text type="secondary" style={{ fontSize: 12 }}>{formatTime(o.updatedAt, 'slash-md-hm')}</Text>
                          </div>
                          <Text type="secondary" style={{ fontSize: 12 }} ellipsis>
                            {[o.community, areaText(o.area), o.budget].filter(Boolean).join(' · ') || o.needs.slice(0, 20) || '待补充需求'}
                          </Text>
                        </div>
                      ))}
                    </div>
                  );
                })}
                {/* 服务端分页：筛选与分页并存，翻页只取当前条件下的这一页 */}
                <Pagination
                  size="small"
                  current={filters.page}
                  pageSize={filters.pageSize}
                  total={total}
                  showSizeChanger={false}
                  onChange={(p) => patch({ page: p }, { keepPage: true })}
                />
              </Space>
            )}
          </Card>
        </div>

        {/* 右：接待详情向导（吃掉全部剩余宽度） */}
        <div style={{ flex: '1 1 560px', minWidth: 0 }}>
          {!current ? (
            <Card style={{ minHeight: 420, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <EmptyState
                title="从左侧选择接待线索，或开始新接待"
                description="选中后会显示客户档案、体验场景、系统三态与推进操作。"
                primaryAction={<Button type="primary" onClick={openNew}>开始新接待</Button>}
              />
            </Card>
          ) : (
            <Space orientation="vertical" size={16} style={{ width: '100%' }}>
              {linked && (linked.customerId || linked.projectId) ? (
                <Alert
                  type="success"
                  showIcon
                  title={linked.projectId ? '已自动建档并关联项目' : '已关联客户档案'}
                  description={
                    linked.projectId
                      ? `客户「${linked.customerName || current.customer}」与本次接单已写入客户目录，并建好对应的交付项目；报价 / 方案 / 点位图都可以挂到这个项目下。`
                      : `客户「${linked.customerName || current.customer}」已写入客户目录；本次没有建出项目（可在客户页「建项目」补一个）。`
                  }
                  action={
                    <Space wrap size={6}>
                      {linked.customerId ? (
                        <Button size="small" onClick={() => navigate(`/customers?open=${linked.customerId}`)}>打开客户</Button>
                      ) : null}
                      {linked.projectId ? (
                        <Button size="small" type="primary" onClick={() => navigate(`/projects/${linked.projectId}`)}>
                          进入项目工作区
                        </Button>
                      ) : null}
                    </Space>
                  }
                />
              ) : null}
              <Card styles={{ body: { padding: 16 } }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <Space>
                    <Title level={5} style={{ margin: 0 }}>{current.customer}</Title>
                    <Tag color={STATUS_COLORS[current.status]}>{STATUS_LABELS[current.status]}</Tag>
                    {current.planId ? <Tag color="purple" icon={<CheckCircleOutlined />}>已挂方案</Tag> : null}
                    {current.draftPlanStatus === 'generating' ? <Tag color="processing">方案草稿生成中</Tag> : null}
                    {current.draftPlanStatus === 'failed' ? <Tag color="error">方案草稿失败</Tag> : null}
                  </Space>
                  <Space size={4}>
                    <Button type="text" size="small" icon={<EditOutlined />} onClick={openEdit}>编辑档案</Button>
                    <Popconfirm title="删除该接待线索？" onConfirm={() => void removeOrder(current.id)}>
                      <Button danger type="text" size="small" icon={<DeleteOutlined />}>删除</Button>
                    </Popconfirm>
                  </Space>
                </div>
                <Steps
                  size="small"
                  current={stepIndex}
                  style={{ marginTop: 16 }}
                  items={STATUS_FLOW.map((s) => ({ title: STATUS_LABELS[s] }))}
                />
                {/* 八段交付旅程已提升为页面顶部的 ProjectStageBar（跨页常驻）；
                    这里不再重复画一条迷你进度条，避免同一页出现两套阶段表达。 */}
                {current.status === 'lost' ? <Alert type="error" showIcon style={{ marginTop: 12 }} title={`已失单${current.lostReason ? `：${current.lostReason}` : ''}（可重新激活回「了解客户」）`} /> : null}
              </Card>

              {/* 客户与需求 */}
              <Card title="客户与需求" styles={{ body: { padding: 16 } }}>
                <Descriptions size="small" column={isWide ? 3 : 1} items={[
                  {
                    key: '0',
                    label: '客户档案',
                    children: current.customerId
                      ? (
                        <Button size="small" type="link" style={{ paddingInline: 0 }} onClick={() => navigate(`/customers?open=${current.customerId}`)}>
                          已建档 · 查看
                        </Button>
                      )
                      : <Text type="secondary">未建档（下单时没带手机号）</Text>,
                  },
                  { key: '1', label: '电话', children: current.phone || '-' },
                  { key: '2', label: '小区', children: current.community || '-' },
                  { key: '3', label: '面积/户型', children: `${areaText(current.area) || '-'} ${current.layout}` },
                  { key: '4', label: '装修阶段', children: RENO_STAGE_LABEL[current.renoStage] ?? '-' },
                  { key: '5', label: '预计入住', children: current.moveInDate || '-' },
                  { key: '6', label: '城市/区县', children: [current.city, current.district].filter(Boolean).join(' ') || '-' },
                  { key: '7', label: '门店', children: current.store || '-' },
                  { key: '8', label: '预算', children: current.budget || '-' },
                  { key: '9', label: '预算区间', children: current.budgetMax ? `¥${current.budgetMin.toLocaleString('zh-CN')} ~ ¥${current.budgetMax.toLocaleString('zh-CN')}` : '-' },
                  { key: '10', label: '预算包含', children: current.budgetScope || '-' },
                  { key: '11', label: '生态', children: current.ecosystem || '-' },
                  { key: '12', label: '常住成员', children: current.residents || '-' },
                  { key: '13', label: '优先需求', children: [current.priority1, current.priority2, current.priority3].filter(Boolean).join(' / ') || '-' },
                  { key: '14', label: '明确不做', children: current.exclusions || '-' },
                  { key: '15', label: '控制习惯', children: current.habits || '-' },
                  { key: '16', label: '睡前夜间', children: current.nightHabits || '-' },
                  { key: '17', label: '已有设备', children: current.devicePrefs || '-' },
                  { key: '18', label: '需求', children: current.needs || '-' },
                ]} />

                {/* 体验场景与系统范围：下游方案与报价的结构化输入，必须让人一眼看到采到了什么 */}
                <Divider style={{ margin: '14px 0 10px' }}>体验场景与系统范围</Divider>
                <div style={{ marginBottom: 10 }}>
                  <Text type="secondary" style={{ fontSize: 12 }}>想体验的场景　</Text>
                  {sceneLabels(current.scenes).length ? (
                    <Space wrap size={4}>
                      {sceneLabels(current.scenes).map((s) => <Tag key={s} color="purple">{s}</Tag>)}
                    </Space>
                  ) : <Text type="secondary" style={{ fontSize: 12 }}>未记录</Text>}
                </div>
                {(() => {
                  const sum = systemSummary(current.systems);
                  const rows = SYSTEMS.map((s) => {
                    const e = current.systems?.[s.value];
                    if (!e) return null;
                    const opt = NEED_OPTIONS.find((o) => o.value === e.need);
                    return {
                      key: s.value,
                      label: s.label,
                      children: (
                        <Space size={4} wrap>
                          <Tag color={opt?.color}>{opt?.label ?? e.need}</Tag>
                          {e.area ? <Text style={{ fontSize: 12 }}>{e.area}</Text> : null}
                          {e.detail ? <Text type="secondary" style={{ fontSize: 12 }}>· {e.detail}</Text> : null}
                        </Space>
                      ),
                    };
                  }).filter((x): x is NonNullable<typeof x> => x !== null);
                  if (!rows.length) return <Text type="secondary" style={{ fontSize: 12 }}>未记录系统范围</Text>;
                  return (
                    <>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        需要 {sum.yes.length} 项{sum.maybe.length ? `、待定 ${sum.maybe.length} 项` : ''}
                      </Text>
                      <Descriptions size="small" column={isWide ? 3 : 1} style={{ marginTop: 6 }} items={rows} />
                    </>
                  );
                })()}

                {current.rawInput ? (
                  <>
                    <Divider style={{ margin: '10px 0' }} />
                    <Text type="secondary" style={{ fontSize: 12 }}>原始描述：{current.rawInput}</Text>
                  </>
                ) : null}
              </Card>

              {/* 操作区：推进状态 */}
              <Card title="推进接待" styles={{ body: { padding: 16 } }}>
                <Space orientation="vertical" size={12} style={{ width: '100%' }}>
                  {current.status === 'qualified' ? (
                    <Space.Compact block onFocusCapture={() => void loadPlans()}>
                      <Select
                        placeholder="选择已生成的智能方案挂接（可留空）"
                        allowClear
                        style={{ flex: 1 }}
                        value={pickedPlan}
                        onChange={setPickedPlan}
                        options={plans.map((p) => ({ value: p.id, label: `${p.title} · ${p.pageCount}页` }))}
                        onFocus={() => void loadPlans()}
                      />
                      <Button type="primary" onClick={() => void moveTo('proposed')}>进入方案匹配</Button>
                    </Space.Compact>
                  ) : null}
                  <Space wrap>
                    {current.status === 'new' ? <Button type="primary" onClick={() => void moveTo('qualified')}>需求已确认</Button> : null}
                    {current.status === 'proposed' ? <Button type="primary" onClick={() => void moveTo('quoted')}>已发出报价</Button> : null}
                    {current.status === 'quoted' ? <Button type="primary" onClick={() => void moveTo('won')}>成单</Button> : null}
                    {current.status !== 'lost' && current.status !== 'won' ? <Button danger onClick={markLost}>失单</Button> : null}
                    {current.status === 'lost' ? <Button onClick={() => void moveTo('new')}>重新激活</Button> : null}
                    {current.planId ? <Button onClick={() => navigate(`/plan?id=${current.planId}&orderId=${current.id}`)}>查看挂接方案</Button> : null}
                    {!current.planId && current.draftPlanStatus !== 'generating'
                      ? <Button loading={draftPlanLoading} onClick={() => void makeDraftPlan()}>{current.draftPlanStatus === 'failed' ? '重试生成方案草稿' : '生成方案草稿'}</Button>
                      : null}
                    <Button onClick={() => navigate(`/quote?orderId=${encodeURIComponent(current.id)}`)}>进入报价</Button>
                  </Space>
                </Space>
              </Card>

              {/* 跟进记录 + AI 建议 */}
              <Card
                title={<Space><HistoryOutlined />跟进记录</Space>}
                extra={(
                  <>
                    <Button icon={<RobotOutlined />} loading={adviceLoading} onClick={() => void askAdvice()}>AI 跟进建议</Button>

                  </>
                )}
                styles={{ body: { padding: 16 } }}
              >
                {advice ? (
                  <Alert
                    type="info"
                    showIcon
                    icon={<RobotOutlined />}
                    title={<Space size={8}><span>AI 建议</span>{current.coachAdviceAt ? <Text type="secondary" style={{ fontSize: 12 }}>{new Date(current.coachAdviceAt).toLocaleString('zh-CN')}</Text> : null}</Space>}
                    description={advice}
                    style={{ marginBottom: 14 }}
                  />
                ) : null}
                {current.notes && current.notes.length > 0 ? (
                  <Timeline
                    items={current.notes.map((n) => ({
                      children: (
                        <div>
                          <Text style={{ fontSize: 12 }}>{n.content}</Text>
                          <div><Text type="secondary" style={{ fontSize: 12 }}>{formatTime(n.createdAt, 'slash-md-hm')}</Text></div>
                        </div>
                      ),
                    }))}
                  />
                ) : (
                  <Text type="secondary" style={{ fontSize: 12 }}>暂无跟进记录</Text>
                )}
                <Space.Compact block style={{ marginTop: 8 }}>
                  <Input placeholder="记录一次跟进（电话/到店/微信沟通纪要）" value={noteText} onChange={(e) => setNoteText(e.target.value)} onPressEnter={() => void addNote()} maxLength={2000} />
                  <Button type="primary" loading={noteSaving} onClick={() => void addNote()}>记录</Button>
                </Space.Compact>
              </Card>
            </Space>
          )}
        </div>
      </div>

      {/* 新接待弹窗：AI 解析 + 结构化建档
          分区顺序按接待表单：客户与房屋 → 生活需求 → 体验场景 → 系统范围与预算。 */}
      <Modal
        title={editingId ? '编辑客户档案' : '开始新接待'}
        open={newOpen}
        onCancel={() => { setNewOpen(false); setEditingId(null); }}
        width={isWide ? 1000 : '92vw'}
        okText={editingId ? '保存修改' : intake ? '保存线索' : '直接保存'}
        onOk={() => void saveOrder()}
      >
        {!editingId && prefillHint ? (
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            title="已按客户档案预填姓名 / 手机 / 小区 / 地址"
            description="核对补全后点「直接保存」即可建档；带手机号保存会自动关联（或新建）客户与项目。"
          />
        ) : null}
        {!editingId ? (
          <>
            <Alert type="info" showIcon style={{ marginBottom: 12 }} title="把客户微信原话、电话纪要等原始描述粘贴进来，AI 自动解析成结构化档案（含体验场景、系统范围、预算上下限）并推荐关注品类。" />
            <TextArea rows={3} value={intakeText} onChange={(e) => setIntakeText(e.target.value)} placeholder="例：王先生，东湖玖章 128㎡ 四室两厅，预算 3 万左右，想做全屋智能，重点客厅灯光+主卧窗帘+全屋 WiFi 覆盖，下月开工…" maxLength={4000} />
            <Space style={{ margin: '10px 0' }}>
              <Button icon={<RobotOutlined />} loading={intakeLoading} onClick={() => void runIntake()}>AI 解析建档</Button>

              {intakeLoading ? <Text type="secondary">正在解析…</Text> : null}
            </Space>
            {intake ? (
              <Alert
                type="success"
                showIcon
                style={{ marginBottom: 12 }}
                title={`推荐关注：${intake.categories.map((c) => CATEGORY_NAMES[c] ?? c).join('、') || '未识别'}`}
                description={intake.products.length ? <Space wrap size={4} style={{ marginTop: 4 }}>{intake.products.slice(0, 8).map((p) => <Tag key={p.id}>{p.name} ¥{p.priceMin}-{p.priceMax}</Tag>)}</Space> : null}
              />
            ) : null}
          </>
        ) : null}
        <Form form={form} layout="vertical">
          {/* —— 客户与房屋 —— */}
          <Divider titlePlacement="start" plain style={{ margin: '4px 0 12px' }}>客户与房屋</Divider>
          <Row gutter={12}>
            <Col xs={24} sm={12} md={8}><Form.Item name="customer" label="客户称呼" rules={[{ required: true, message: '必填' }]}><Input placeholder="王先生" /></Form.Item></Col>
            <Col xs={24} sm={12} md={8}><Form.Item name="phone" label="电话"><Input placeholder="选填" /></Form.Item></Col>
            <Col xs={24} sm={12} md={8}><Form.Item name="community" label="项目 / 小区名称"><Input placeholder="东湖玖章" /></Form.Item></Col>
            <Col xs={12} sm={8} md={6}><Form.Item name="area" label="房屋面积"><Input placeholder="128㎡" /></Form.Item></Col>
            <Col xs={12} sm={8} md={6}><Form.Item name="layout" label="户型"><Input placeholder="四室两厅" /></Form.Item></Col>
            <Col xs={24} md={12}>
              <Form.Item name="renoStage" label="装修阶段" initialValue="undecided">
                <Select options={RENO_STAGES.map((s) => ({ value: s.value, label: s.label }))} />
              </Form.Item>
            </Col>
            <Col xs={12} sm={8} md={6}><Form.Item name="moveInDate" label="预计入住时间"><Input placeholder="明年春节前" /></Form.Item></Col>
            <Col xs={12} sm={8} md={6}><Form.Item name="city" label="城市"><Input /></Form.Item></Col>
            <Col xs={12} sm={8} md={6}><Form.Item name="district" label="区县"><Input /></Form.Item></Col>
            <Col xs={24} md={12}><Form.Item name="address" label="项目地址"><Input placeholder="选填" /></Form.Item></Col>
            <Col xs={12} sm={8} md={6}><Form.Item name="store" label="门店 / 服务商"><Input placeholder="选填" /></Form.Item></Col>
            <Col xs={12} sm={8} md={6}><Form.Item name="ecosystem" label="生态偏好"><Input placeholder="主流生态 / 不限" /></Form.Item></Col>
          </Row>

          {/* —— 生活需求 —— */}
          <Divider titlePlacement="start" plain style={{ margin: '12px 0' }}>生活需求</Divider>
          <Row gutter={12}>
            <Col span={24}><Form.Item name="residents" label="谁会经常住在这里"><Input placeholder="例：夫妻、两个孩子、父母" /></Form.Item></Col>
            <Col xs={24} sm={12} md={8}><Form.Item name="priority1" label="优先需求 1"><Input placeholder="例：老人起夜不用摸黑" /></Form.Item></Col>
            <Col xs={24} sm={12} md={8}><Form.Item name="priority2" label="优先需求 2"><Input placeholder="例：客厅灯光一键控制" /></Form.Item></Col>
            <Col xs={24} sm={12} md={8}><Form.Item name="priority3" label="优先需求 3"><Input placeholder="例：卧室 WiFi 稳定覆盖" /></Form.Item></Col>
            <Col span={24}><Form.Item name="exclusions" label="明确不做的内容"><TextArea rows={2} placeholder="不想装的设备、不希望改变的习惯等" /></Form.Item></Col>
            <Col xs={24} md={12}><Form.Item name="habits" label="控制习惯"><TextArea rows={2} placeholder="例：保留实体开关，不希望自动关灯" /></Form.Item></Col>
            <Col xs={24} md={12}><Form.Item name="nightHabits" label="睡前与夜间习惯"><TextArea rows={2} placeholder="例：睡前要开床头灯确认门锁" /></Form.Item></Col>
            <Col span={24}><Form.Item name="needs" label="需求要点"><TextArea rows={2} placeholder="客厅灯光、主卧窗帘、全屋 WiFi…" /></Form.Item></Col>
          </Row>

          {/* —— 体验场景 —— */}
          <Divider titlePlacement="start" plain style={{ margin: '12px 0' }}>客户想体验哪些场景</Divider>
          <Form.Item name="scenes" style={{ marginBottom: 12 }}>
            <SceneChips />
          </Form.Item>

          {/* —— 系统范围与预算 —— */}
          <Divider titlePlacement="start" plain style={{ margin: '12px 0' }}>系统范围与预算</Divider>
          <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>
            9 类系统一屏扫完：点「要 / 不要 / 没聊」记录需求，区域与配置点「展开填写」。这是下游「智能方案」与「智能报价」唯一的结构化输入。
          </Text>
          <Form.Item name="systems" style={{ marginBottom: 12 }}>
            <SystemMatrix />
          </Form.Item>
          <Row gutter={12} style={{ marginTop: 12 }}>
            <Col xs={12} sm={8} md={6}>
              <Form.Item name="budgetMin" label="理想预算起点（元）">
                <InputNumber style={{ width: '100%' }} min={0} step={1000} controls={false} placeholder="如 30000" />
              </Form.Item>
            </Col>
            <Col xs={12} sm={8} md={6}>
              <Form.Item
                name="budgetMax"
                label="客户预算上限（元）"
                dependencies={['budgetMin']}
                rules={[({ getFieldValue }) => ({
                  validator(_, value) {
                    const min = getFieldValue('budgetMin') as number | undefined;
                    if (!min || !value || value >= min) return Promise.resolve();
                    return Promise.reject(new Error('上限不能小于理想起点'));
                  },
                })]}
              >
                <InputNumber style={{ width: '100%' }} min={0} step={1000} controls={false} placeholder="如 60000" />
              </Form.Item>
            </Col>
            <Col xs={12} sm={8} md={6}><Form.Item name="budgetScope" label="预算包含范围"><Input placeholder="含施工 / 仅设备" /></Form.Item></Col>
            <Col xs={12} sm={8} md={6}><Form.Item name="budget" label="预算备注"><Input placeholder="3 万左右" /></Form.Item></Col>
          </Row>
        </Form>
      </Modal>
    </div>
  );
}
