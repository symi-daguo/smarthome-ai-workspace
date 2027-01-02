import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { App as AntApp, Button, Card, Collapse, Empty, Grid, Input, InputNumber, Modal, Popconfirm, Segmented, Select, Space, Switch, Table, Tag, Tooltip, Typography, theme } from 'antd';
import type { TableColumnType, TableColumnsType } from 'antd';
import {
  ArrowDownOutlined, ArrowUpOutlined, CheckCircleOutlined, DeleteOutlined, DownOutlined, DownloadOutlined, EditOutlined,
  FileExcelOutlined, FileTextOutlined, FolderAddOutlined, HolderOutlined, HistoryOutlined, LinkOutlined, PictureOutlined, PlusOutlined,
  RightOutlined, SaveOutlined, StopOutlined, SwapOutlined, UndoOutlined,
} from '@ant-design/icons';
import { api, tokenStore } from '../lib/api';
import { ProjectContextTag, useProjectContext } from '../components/ProjectContextTag';
import { compressImage } from '../lib/compress';
import { downloadBlob } from '../lib/download';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { ProjectStageBar } from '../components/ProjectStageBar';
import { QuoteDocument, printQuoteDocument, type QuoteDocData } from '../components/QuoteDocument';
import { ListFilterBar, useListFilters, useMemberOptions } from '../components/ListFilterBar';
import { catMeta } from '../lib/pointOverlay';
import { pageContainerStyle, FIXED_COLOR, whiteAlpha } from '../theme/tokens';
import { variantFamily, variantGroups, variantMeta, variantSiblings } from '../data/quoteVariants';
import { FEE_TEMPLATES, type FeeItem } from '../lib/quoteFees';
import { useAuth } from '../store/AuthContext';
import { effectivePermissions } from '../lib/permissions';
import { QUOTE_RECEIPT_COLOR, QUOTE_RECEIPT_TEXT, quoteTime } from '../lib/quoteReceipt';
import { PAGE_TITLES } from '../data/pageTitles';
import { formatTime, formatYuan } from '../lib/format';

const { Text, Link } = Typography;

interface Product {
  id: string;
  name: string;
  category: string;
  unit: string;
  spec: string;
  sku: string;
  barcode: string;
  snRule: string;
  warranty: number;
  priceMin: number;
  priceMax: number;
  perRoom: string;
  priceRetail: number;
  priceDealer: number;
  priceProject: number;
  rebateL1: number;
  rebateL2: number;
  rebateDesigner: number;
  /** per_unit 按数量计价（默认）| per_order 按本单总价（数量恒 1，避免与费用区重复计费） */
  pricingMode?: string;
  /**
   * 服务端产品 id。undefined = 产品库里的产品（用 id）；
   * null = 产品已被删除、本行只剩快照（保存时按临时项提交，不再带 productId）。
   */
  productId?: string | null;
}

interface Line {
  product: Product;
  qty: number;
  /** 本次单价覆盖（元）：只存在于本页草稿，不写入产品库；undefined 表示按口径取标准价 */
  unitPrice?: number;
  /** 房间（导出报价单用） */
  room: string;
  /** 行备注（导出报价单用） */
  note: string;
}

/** 计价口径：对外报价按官方指导价或工程价；成本一律取经销价（兼容旧数据回退参考价下限） */
type PriceMode = 'retail' | 'project';

/** 报价单状态 → 中文（与后端 status 字符串一一对应，不做第二套枚举） */
const QUOTE_STATUS_TEXT: Record<string, string> = {
  draft: '草稿', issued: '已定稿', accepted: '客户已接受', rejected: '客户已拒绝', void: '已作废',
};
const QUOTE_STATUS_COLOR: Record<string, string> = {
  draft: 'default', issued: 'default', accepted: 'default', rejected: 'default', void: 'red',
};

/** 服务端详情（金额字段一律 *Cents；展示时只做 ÷100 的格式化，不再参与任何取整） */
interface QuoteItemRow {
  id: string;
  productId: string | null;
  name: string;
  sku: string;
  barcode: string;
  snRule: string;
  spec: string;
  category: string;
  unit: string;
  warranty: number;
  pricingMode: string;
  qty: number;
  listUnitPriceCents: number;
  unitPriceCents: number;
  priceOverridden: boolean;
  costUnitPriceCents: number;
  rebateL1Bp: number;
  rebateL2Bp: number;
  rebateDesignerBp: number;
  subtotalCents: number;
  costSubtotalCents: number;
  room: string;
  note: string;
  sortOrder: number;
}

interface QuoteFeeRow {
  id: string;
  name: string;
  mode: string;
  fixedAmountCents: number;
  rateBp: number;
  amountCents: number;
  sortOrder: number;
}

interface QuoteTotals {
  deviceSubtotalCents: number;
  feeTotalCents: number;
  grandTotalCents: number;
  costTotalCents: number;
  profitCents: number;
  rebateL1Cents: number;
  rebateL2Cents: number;
  rebateDesignerCents: number;
  deviceCount: number;
}

interface QuoteVersionRow {
  revision: number;
  grandTotalCents: number;
  createdAt: string;
  sharedAt: string | null;
  shareToken: string | null;
  sharePath: string | null;
  shareExpiresAt: string | null;
  /** 客户回执（1.5.2） */
  firstViewedAt: string | null;
  confirmationStatus: 'pending' | 'confirmed' | 'needs_adjustment';
  confirmedAt: string | null;
  customerNote: string;
}

interface QuoteDetail {
  id: string;
  quoteNo: string;
  title: string;
  customerName: string;
  customerPhone: string;
  status: string;
  revision: number;
  priceMode: string;
  currency: string;
  /** 关联的接单线索；null = 独立报价单 */
  orderId: string | null;
  /** 关联项目（1.7.9）：从项目工作区建单时写入，项目详情据此列出报价 */
  projectId?: string | null;
  items: QuoteItemRow[];
  fees: QuoteFeeRow[];
  totals: QuoteTotals;
  versions: QuoteVersionRow[];
  planLabels: { room: string; x: number; y: number }[];
  roomOrder: string[];
  updatedAt: string;
  issuedAt: string | null;
  voidReason: string;
}

interface QuoteListRow {
  id: string;
  quoteNo: string;
  title: string;
  customerName: string;
  status: string;
  revision: number;
  grandTotalCents: number;
  deviceCount: number;
  updatedAt: string;
  /** 创建人（1.5.6）：历史弹窗按成员筛选与「谁建的」展示都要用 */
  createdById?: string | null;
}

interface QuotePreview {
  priceMode: string;
  items: {
    productId: string | null;
    name: string;
    unit: string;
    pricingMode: string;
    qty: number;
    listUnitPriceCents: number;
    unitPriceCents: number;
    priceOverridden: boolean;
    subtotalCents: number;
    costUnitPriceCents: number;
    costSubtotalCents: number;
    room: string;
    note: string;
  }[];
  fees: { name: string; mode: string; fixedAmountCents: number; rateBp: number; amountCents: number; sortOrder: number }[];
  totals: QuoteTotals;
}

/** 分 → 元。**只用于显示**：金额的计算与取整全部在服务端 quote-calc.ts，页面不做第二套 */
function centsToYuan(cents: number): number {
  return Math.trunc(Number(cents || 0)) / 100;
}

function money(n: number): string {
  return n >= 10000 ? `${(n / 10000).toFixed(n % 10000 === 0 ? 0 : 1)}万` : n.toLocaleString('zh-CN');
}

/** 对外成交单价（口径切换）；旧产品缺三级价时回退区间值。仅用于产品库/参考价展示 */
function sellPrice(p: Product, mode: PriceMode): number {
  return mode === 'retail' ? p.priceRetail || p.priceMax || 0 : p.priceProject || p.priceMin || 0;
}

/** 门店进货成本（经销价）；旧数据回退参考价下限。仅用于产品库/参考价展示 */
function costPrice(p: Product): number {
  return p.priceDealer || p.priceMin || 0;
}

/** 是否「按本单总价」计价：数量恒 1、单价即本单总价，不再乘数量 */
function isPerOrder(p: Product): boolean {
  return p.pricingMode === 'per_order';
}

/** 计件单位：按本单总价的产品不存在「台/套」件数，写成「项」，否则 CSV/Excel 交付给客户会自相矛盾 */
function unitLabel(p: Product): string {
  return isPerOrder(p) ? '项' : p.unit || '台';
}

/** File → dataURL：户型图只在本页做标注，不上传服务端，省一次上传与清理 */
function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(new Error('IMAGE_READ_FAILED'));
    fr.readAsDataURL(file);
  });
}

/** 页面内唯一 id：户型图标签需要一个稳定 key，计数器比随机串更省心 */
let seq = 0;
function nextId(): string {
  seq += 1;
  return `qs${seq}`;
}

/** 户型图上的房间标签：坐标归一化到 0~1，图缩放或换设备都不跑位 */
interface PlanLabel {
  id: string;
  /** 与报价行「房间」同名，靠这个字段把图上标签和报价行绑在一起 */
  room: string;
  x: number;
  y: number;
}

/**
 * 分组视图 + 户型图标注的视图状态，全部收进一个 reducer：
 * 房间顺序、折叠、快速筛选、联动高亮、底图、标签、标注弹窗开关。
 * 这几件事互相牵连（改房间名要同时动顺序表、标签、报价行），散成多个 useState 只会互相覆盖。
 */
interface ViewState {
  /** 按房间分组视图 */
  grouped: boolean;
  /** 房间分组顺序（含用户新建但还没有行的空房分组） */
  roomOrder: string[];
  /** 已折叠的房间名 */
  collapsed: string[];
  /** 快速筛选：只看某房间，空串表示全部 */
  filter: string;
  /** 联动高亮的房间名：点图上标签、点组头、点行内房间都会写这里 */
  activeRoom: string;
  /** 户型图 dataURL */
  planImage: string;
  /** 图上房间标签 */
  labels: PlanLabel[];
  /** 户型图标注弹窗是否打开 */
  planOpen: boolean;
}

type ViewAction =
  | { type: 'grouped' }
  | { type: 'roomOrder'; order: string[] }
  | { type: 'addRoom'; room: string }
  | { type: 'dropRoom'; room: string }
  | { type: 'renameRoom'; from: string; to: string }
  | { type: 'collapse'; room: string }
  | { type: 'filter'; room: string }
  | { type: 'active'; room: string }
  | { type: 'planImage'; url: string }
  | { type: 'planOpen'; open: boolean }
  | { type: 'hydrate'; roomOrder: string[]; labels: PlanLabel[] }
  | { type: 'addLabel'; label: PlanLabel }
  | { type: 'patchLabel'; id: string; patch: Partial<Omit<PlanLabel, 'id'>> }
  | { type: 'dropLabel'; id: string };

const INITIAL_VIEW: ViewState = {
  grouped: false,
  roomOrder: [],
  collapsed: [],
  filter: '',
  activeRoom: '',
  planImage: '',
  labels: [],
  planOpen: false,
};

function viewReducer(s: ViewState, a: ViewAction): ViewState {
  switch (a.type) {
    case 'grouped':
      return { ...s, grouped: !s.grouped };
    case 'roomOrder':
      return { ...s, roomOrder: a.order.filter((r) => !!r) };
    case 'addRoom':
      // 同名不重复建组
      return s.roomOrder.includes(a.room) ? s : { ...s, roomOrder: [...s.roomOrder, a.room] };
    case 'dropRoom':
      // 只在组内无行时调用（UI 才会给出删除入口）；顺手清掉这个房间的标签与筛选/高亮，不留死引用
      return {
        ...s,
        roomOrder: s.roomOrder.filter((r) => r !== a.room),
        labels: s.labels.filter((l) => l.room !== a.room),
        filter: s.filter === a.room ? '' : s.filter,
        activeRoom: s.activeRoom === a.room ? '' : s.activeRoom,
        collapsed: s.collapsed.filter((r) => r !== a.room),
      };
    case 'renameRoom':
      // 房间改名是三方联动：顺序表 + 图上标签一起改，报价行由调用方同步
      if (!a.to || a.from === a.to) return s;
      return {
        ...s,
        roomOrder: s.roomOrder.map((r) => (r === a.from ? a.to : r)),
        labels: s.labels.map((l) => (l.room === a.from ? { ...l, room: a.to } : l)),
        filter: s.filter === a.from ? a.to : s.filter,
        activeRoom: s.activeRoom === a.from ? a.to : s.activeRoom,
      };
    case 'collapse':
      return {
        ...s,
        collapsed: s.collapsed.includes(a.room) ? s.collapsed.filter((r) => r !== a.room) : [...s.collapsed, a.room],
      };
    case 'filter':
      return { ...s, filter: a.room };
    case 'active':
      return { ...s, activeRoom: a.room };
    case 'planImage':
      // 换底图后旧坐标不再指向新图，清掉标签重来，避免标注错位
      return { ...s, planImage: a.url, labels: [], planOpen: true };
    case 'planOpen':
      return { ...s, planOpen: a.open };
    case 'hydrate':
      // 从服务端载入一张已有的单：房间顺序与图上标签都以服务端为准，底图仍留在本页（不落库）
      return { ...s, roomOrder: a.roomOrder.filter((r) => !!r), labels: a.labels, filter: '', activeRoom: '' };
    case 'addLabel':
      // 放了标签的房间必然要出现在分组视图里，顺序表补一笔
      return {
        ...s,
        labels: [...s.labels, a.label],
        roomOrder: s.roomOrder.includes(a.label.room) ? s.roomOrder : [...s.roomOrder, a.label.room],
      };
    case 'patchLabel':
      return { ...s, labels: s.labels.map((l) => (l.id === a.id ? { ...l, ...a.patch } : l)) };
    case 'dropLabel':
      return { ...s, labels: s.labels.filter((l) => l.id !== a.id) };
    default:
      return s;
  }
}

/** 把 from 挪到 to 的前/后；同项或找不到目标时原样返回（调用方按引用比对即可知道没动） */
function moveKey(list: string[], from: string, to: string, after: boolean): string[] {
  if (from === to || !list.includes(from) || !list.includes(to)) return list;
  const next = list.filter((k) => k !== from);
  next.splice(after ? next.indexOf(to) + 1 : next.indexOf(to), 0, from);
  return next;
}

/** 把一行挪到另一行的前/后，返回新的 lines */
function moveLine(lines: Line[], fromId: string, toId: string, after: boolean): Line[] {
  const from = lines.findIndex((l) => l.product.id === fromId);
  if (from < 0 || fromId === toId) return lines;
  const next = lines.filter((_, i) => i !== from);
  const to = next.findIndex((l) => l.product.id === toId);
  if (to < 0) return lines;
  next.splice(after ? to + 1 : to, 0, lines[from]);
  return next;
}

/**
 * 按房间顺序重排 lines：同房间的行排到一起，房间内原有相对顺序不变。
 * 顺序表里没有的房间按首次出现顺序接在后面，没填房间的行整体留在末尾——
 * 这样「关掉分组视图」看到的行顺序也跟着分组顺序走，不打架。
 */
function orderLinesByRooms(lines: Line[], rooms: string[]): Line[] {
  const buckets = new Map<string, Line[]>();
  const nameless: Line[] = [];
  for (const l of lines) {
    const r = l.room.trim();
    if (!r) {
      nameless.push(l);
      continue;
    }
    const b = buckets.get(r) ?? [];
    b.push(l);
    buckets.set(r, b);
  }
  const out: Line[] = [];
  const done = new Set<string>();
  for (const r of rooms) {
    out.push(...(buckets.get(r) ?? []));
    done.add(r);
  }
  for (const [r, b] of buckets) if (!done.has(r)) out.push(...b);
  return [...out, ...nameless];
}

/** 拖拽落点提示：排在 over 之前还是之后 */
interface DropHint {
  key: string;
  after: boolean;
}

/**
 * 指针拖拽排序：鼠标与触屏走同一条 pointer 事件路径，不用 HTML5 DnD（手机上 DnD 根本不触发）。
 * 拖动中只画落点提示、松手才真正改顺序，避免每帧重排卡顿。
 * kind 决定读哪个 data 属性，组列表里还嵌着行列表，两者不能串味。
 */
function useDragSort(
  container: RefObject<HTMLElement | null>,
  kind: 'room' | 'line',
  onDrop: (from: string, to: string, after: boolean) => void,
): { dragging: string | null; hint: DropHint | null; start: (key: string) => (e: ReactPointerEvent) => void } {
  const [dragging, setDragging] = useState<string | null>(null);
  const [hint, setHint] = useState<DropHint | null>(null);
  // 松手时要用最后一次算出的落点，state 那时还没提交，读 ref 才准
  const hintRef = useRef<DropHint | null>(null);
  const attr = kind === 'room' ? 'roomKey' : 'lineKey';

  const start = (key: string) => (e: ReactPointerEvent): void => {
    // 只吃主键；触屏 pointerType 为 touch，button 恒为 0
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setDragging(key);
    const move = (ev: PointerEvent): void => {
      const box = container.current;
      if (!box) return;
      let next: DropHint | null = null;
      for (const el of box.querySelectorAll<HTMLElement>(`[data-${attr.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}]`)) {
        const k = el.dataset[attr];
        if (!k || k === key) continue;
        const r = el.getBoundingClientRect();
        // 指针落在某项上半区就排它前面、下半区排它后面
        if (ev.clientY >= r.top && ev.clientY <= r.bottom) {
          next = { key: k, after: ev.clientY > r.top + r.height / 2 };
          break;
        }
      }
      hintRef.current = next;
      setHint(next);
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      const h = hintRef.current;
      hintRef.current = null;
      setDragging(null);
      setHint(null);
      if (h) onDrop(key, h.key, h.after);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  return { dragging, hint, start };
}

/**
 * 单个房间分组：组头可拖拽排序（窄屏另有上移/下移按钮等价替代），
 * 组内行也用同一套指针拖拽，行序就是 lines 数组顺序，关掉分组视图依然一致。
 */
interface RoomGroupProps {
  room: string;
  rows: Line[];
  /** 行小计（分）：来自服务端试算结果，页面不再自己算金额 */
  amountOf: (l: Line) => number;
  /** 与平铺视图共用的列定义，两边列完全一致 */
  columns: TableColumnsType<Line>;
  collapsed: boolean;
  active: boolean;
  narrow: boolean;
  /** 本组是否正在被拖 */
  dragging: boolean;
  /** 本组的落点提示（由父级组列表的拖拽给出） */
  hint: DropHint | null;
  /** 父级组列表的拖拽手柄绑定 */
  groupDrag: (e: ReactPointerEvent) => void;
  onToggle: () => void;
  onMove: (dir: -1 | 1) => void;
  onFilter: () => void;
  onDrop: () => void;
  onMoveLine: (from: string, to: string, after: boolean) => void;
}

function RoomGroup(p: RoomGroupProps): ReactNode {
  const { token } = theme.useToken();
  const { room, rows, amountOf, columns, collapsed, active, narrow, dragging, hint, groupDrag } = p;
  const box = useRef<HTMLDivElement>(null);
  const group = useRef<HTMLDivElement>(null);
  const rowDrag = useDragSort(box, 'line', p.onMoveLine);
  const title = room || '未分配房间';
  const subtotalCents = rows.reduce((s, l) => s + amountOf(l), 0);
  const count = rows.reduce((s, l) => s + l.qty, 0);

  // 被图上标签点名时把这一组滚进视野，关掉标注弹窗也能看到落点
  useEffect(() => {
    if (active) group.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [active]);

  const sortColumn: TableColumnType<Line> = {
    title: '排序',
    width: narrow ? 76 : 40,
    render: (_, l) => {
      const i = rows.findIndex((r) => r.product.id === l.product.id);
      const up = i > 0 ? rows[i - 1].product.id : '';
      const down = i >= 0 && i < rows.length - 1 ? rows[i + 1].product.id : '';
      return (
        <Space size={0}>
          <Tooltip title="按住拖拽排序（触屏同样可用）">
            <span
              data-line-key={l.product.id}
              onPointerDown={rowDrag.start(l.product.id)}
              style={{
                cursor: 'grab',
                touchAction: 'none',
                fontSize: 14,
                opacity: rowDrag.dragging === l.product.id ? 0.35 : 0.6,
              }}
            >
              <HolderOutlined />
            </span>
          </Tooltip>
          {narrow ? (
            <Space size={0}>
              <Button size="small" type="text" icon={<ArrowUpOutlined />} disabled={!up} style={{ padding: '0 2px' }}
                onClick={() => p.onMoveLine(up, l.product.id, true)} />
              <Button size="small" type="text" icon={<ArrowDownOutlined />} disabled={!down} style={{ padding: '0 2px' }}
                onClick={() => p.onMoveLine(down, l.product.id, false)} />
            </Space>
          ) : null}
        </Space>
      );
    },
  };

  return (
    <div
      ref={group}
      data-room-key={room}
      style={{
        marginBottom: 10,
        border: `1px solid ${active ? token.colorPrimary : token.colorBorderSecondary}`,
        borderRadius: 10,
        opacity: dragging ? 0.5 : 1,
        // 落点提示画在分组上下沿，不额外插占位元素，组高度不跳动
        boxShadow: hint && hint.key === room ? `inset 0 ${hint.after ? '-2px' : '2px'} 0 0 ${token.colorPrimary}` : undefined,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', flexWrap: 'wrap' }}>
        <span
          onPointerDown={groupDrag}
          style={{ cursor: 'grab', touchAction: 'none', color: token.colorTextQuaternary }}
        >
          <HolderOutlined />
        </span>
        <Link onClick={p.onToggle} style={{ fontSize: 14 }}>
          {collapsed ? <RightOutlined style={{ fontSize: 10, marginRight: 4 }} /> : <DownOutlined style={{ fontSize: 10, marginRight: 4 }} />}
          {title}
        </Link>
        <Text type="secondary" style={{ fontSize: 12 }}>
          {rows.length} 项 · {count} 件
        </Text>
        <Text strong style={{ fontSize: 12 }}>¥{money(centsToYuan(subtotalCents))}</Text>
        <Link onClick={p.onFilter} style={{ fontSize: 12 }}>只看此房间</Link>
        {narrow ? (
          <Space size={0}>
            <Button size="small" type="text" icon={<ArrowUpOutlined />} onClick={() => p.onMove(-1)} style={{ padding: '0 4px' }} />
            <Button size="small" type="text" icon={<ArrowDownOutlined />} onClick={() => p.onMove(1)} style={{ padding: '0 4px' }} />
          </Space>
        ) : null}
        {room && !rows.length ? (
          <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={p.onDrop}>删除空分组</Button>
        ) : null}
      </div>
      {collapsed ? null : (
        <div ref={box} style={{ padding: '0 6px 6px' }}>
          <Table<Line>
            rowKey={(l) => l.product.id}
            dataSource={rows}
            pagination={false}
            size="small"
            scroll={{ x: narrow ? 860 : 1120 }}
            columns={[sortColumn, ...columns]}
          />
        </div>
      )}
    </div>
  );
}

/** 产品已被删除时，用报价行快照拼一个只用于展示/回填的产品对象（保存时按临时项提交） */
function productFromItem(it: QuoteItemRow): Product {
  const list = it.listUnitPriceCents / 100;
  return {
    // 行 id 只当页面 key：产品已经不在库里，没有产品 id 可用
    id: it.id,
    productId: it.productId,
    name: it.name,
    category: it.category,
    unit: it.unit,
    spec: it.spec,
    sku: it.sku,
    barcode: it.barcode,
    snRule: it.snRule,
    warranty: it.warranty,
    priceMin: list,
    priceMax: list,
    perRoom: '',
    priceRetail: list,
    priceProject: list,
    priceDealer: it.costUnitPriceCents / 100,
    rebateL1: it.rebateL1Bp / 100,
    rebateL2: it.rebateL2Bp / 100,
    rebateDesigner: it.rebateDesignerBp / 100,
    pricingMode: it.pricingMode,
  };
}

/**
 * 服务端详情 → 与页面草稿同构的内容结构，用来判断「有没有未保存的改动」。
 *
 * 两边必须是同一套字段与同一套默认值（比如 percent 费用只比 rateBp、fixed 只比 fixedAmountCents），
 * 否则刚从服务端载入的单会立刻被判成「有改动」，保存按钮一直亮着。
 */
function contentFromDetail(d: QuoteDetail): Record<string, unknown> {
  return {
    priceMode: d.priceMode,
    items: d.items.map((it) => (it.productId
      ? {
          productId: it.productId,
          qty: it.qty,
          room: it.room,
          note: it.note,
          ...(it.priceOverridden ? { unitPriceCents: it.unitPriceCents } : {}),
        }
      : {
          qty: it.qty,
          room: it.room,
          note: it.note,
          ...(it.priceOverridden ? { unitPriceCents: it.unitPriceCents } : {}),
          name: it.name,
          sku: it.sku,
          barcode: it.barcode,
          snRule: it.snRule,
          spec: it.spec,
          category: it.category,
          unit: it.unit,
          warranty: it.warranty,
          pricingMode: it.pricingMode,
          listUnitPriceCents: it.listUnitPriceCents,
          costUnitPriceCents: it.costUnitPriceCents,
          rebateL1Bp: it.rebateL1Bp,
          rebateL2Bp: it.rebateL2Bp,
          rebateDesignerBp: it.rebateDesignerBp,
        })),
    fees: d.fees.map((f) => ({
      name: f.name,
      mode: f.mode,
      fixedAmountCents: f.mode === 'fixed' ? f.fixedAmountCents : 0,
      rateBp: f.mode === 'percent' ? f.rateBp : 0,
    })),
    roomOrder: d.roomOrder,
    planLabels: d.planLabels.map((l) => ({ room: l.room, x: l.x, y: l.y })),
  };
}

/** 智能报价：标准配单 + 换规格 + 逐项单价覆盖 + 计价口径切换 + 按房间分组排序 + 户型图房间标注 + 成本毛利与多级返利测算，服务端保存/定稿/分享/导出 */
export function QuoteStudio(): ReactNode {
  const { message, modal } = AntApp.useApp();
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  /** ≥1200 才并排两栏；更窄时产品库收进折叠面板（见 productLibraryCollapsed 的注释） */
  const wideQuoteLayout = !!screens.xl;
  // 窄屏只在首屏渲染前为 undefined，取 false 表示先按宽屏排版，避免列先出现再消失
  const isNarrow = screens.md === false;
  const [products, setProducts] = useState<Product[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [project, setProject] = useState('');
  const [customer, setCustomer] = useState('');
  const [mode, setMode] = useState<PriceMode>('retail');
  /** 附加费用（服务及其他费用）。与设备行分开存，因为它的计费基数与业务含义都不同。 */
  const [fees, setFees] = useState<FeeItem[]>([]);
  /** 正在换规格的行（以该行产品 id 表示）；null 表示弹窗关闭 */
  const [variantLineId, setVariantLineId] = useState<string | null>(null);
  /** 正在改单价的行（以该行产品 id 表示） */
  const [priceLineId, setPriceLineId] = useState<string | null>(null);
  /** 改单价弹窗里的输入值；null 表示不覆盖（走标准价） */
  const [priceDraft, setPriceDraft] = useState<number | null>(null);
  /** 新增自定义房间弹窗里的输入值 */
  const [newRoomDraft, setNewRoomDraft] = useState('');
  /** 房间分组视图 + 户型图标注的视图状态，收在一个 reducer 里 */
  const [view, dispatch] = useReducer(viewReducer, INITIAL_VIEW);
  /** 新增自定义房间弹窗是否打开 */
  const [roomModalOpen, setRoomModalOpen] = useState(false);
  /** 户型图是否正在压缩解码 */
  const [planBusy, setPlanBusy] = useState(false);
  /** 组列表容器：整组拖拽排序时在里面找落点 */
  const groupBox = useRef<HTMLDivElement>(null);
  /** 户型图画布容器：标签坐标按它的矩形归一化 */
  const stageBox = useRef<HTMLDivElement>(null);
  const planInput = useRef<HTMLInputElement>(null);
  /** 刚拖动过标签：用来让随后的 click 不误触发联动定位 */
  const labelDragged = useRef(false);

  // ---------- 服务端单据（1.3.13）：金额、费用与导出全部以服务端为唯一准 ----------
  const { user } = useAuth();
  const perms = useMemo(() => effectivePermissions(user), [user]);
  const canWrite = perms.has('quote:write');
  /** 当前打开的服务端单据；null = 还没有保存过（首次保存时才建单） */
  const [quote, setQuote] = useState<QuoteDetail | null>(null);
  /** 关联接单的交付旅程（用于跨页阶段条）；没有关联接单时为 null */
  const [journeyStage, setJourneyStage] = useState<string | null>(null);
  const [docOpen, setDocOpen] = useState(false);
  /** 服务端试算结果：页面所有金额都渲染它，不再本地算一遍 */
  const [preview, setPreview] = useState<QuotePreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyRows, setHistoryRows] = useState<QuoteListRow[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  /**
   * 历史弹窗的筛选（1.5.6）：q / member / from / to 写进 URL，可复制分享。
   * 分页不走 URL —— 后端是 keyset（游标），没有「第几页」这个概念，
   * 把游标放进地址栏会让分享出去的链接停在一段无法解释的位置。
   */
  const {
    filters: quoteFilters,
    patch: patchQuoteFilters,
    reset: resetQuoteFilters,
    activeCount: quoteFilterCount,
  } = useListFilters(20);
  const { members: quoteMembers } = useMemberOptions();
  /** 游标栈：index 0 恒为 undefined（第一页），往后每页存上一页返回的 nextCursor */
  const [cursorStack, setCursorStack] = useState<Array<string | undefined>>([undefined]);
  const [cursorIndex, setCursorIndex] = useState(0);
  /** 上一页返回的下一页游标：为 null 说明已经是最后一页 */
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [shareLink, setShareLink] = useState<string | null>(null);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');

  /** 从接单页「进入报价」带来：建单时带上 orderId，报价单与线索从此可互相反查 */
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const linkOrderId = searchParams.get('orderId') ?? undefined;
  /** 从项目工作区「新建报价」带来：建单时透传 projectId，报价与项目从此可互相反查（1.7.10） */
  const linkProjectId = searchParams.get('projectId') ?? undefined;
  /** 项目上下文（名称 / 客户 / 电话）：页面顶部要有「所属项目」，新建时还要能预填抬头 */
  const projectCtx = useProjectContext(linkProjectId);
  /** 历史弹窗的状态筛选：与任务中心一样写进 URL（status），可复制分享 */
  const quoteStatus = searchParams.get('status') ?? '';
  const setQuoteStatus = (v: string): void => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (v) next.set('status', v); else next.delete('status');
      return next;
    }, { replace: true });
  };

  /** 非草稿（已定稿/已作废）一律只读：定稿后客户手里已有一份，行价不能再悄悄变 */
  const readOnly = !!quote && quote.status !== 'draft';
  const editable = canWrite && !readOnly;

  useEffect(() => {
    api<Product[]>('/api/products').then(setProducts).catch((e) => message.error((e as Error).message));
  }, [message]);

  // 从接单进入：先把线索的客户与项目回填到抬头，只填空位，不覆盖用户已输入的内容
  useEffect(() => {
    if (!linkOrderId) return;
    let alive = true;
    api<{ customer: string; community: string; layout: string; journeyStage?: string }>(`/api/orders/${linkOrderId}`)
      .then((o) => {
        if (!alive) return;
        setCustomer((c) => c || o.customer || '');
        setProject((p) => p || [o.community, o.layout].filter(Boolean).join(' ') || o.customer || '');
        setJourneyStage(o.journeyStage ?? 'intake');
      })
      .catch((e) => message.error((e as Error).message));
    return () => { alive = false; };
  }, [linkOrderId, message]);

  /**
   * 从项目进入且还没有报价单时，用项目上的客户信息预填抬头（只补空位，不覆盖已输入）。
   *
   * 判据里带 `quote`：打开一张已有报价单时，抬头必须以那张单为准，
   * 不能被项目上的当前客户盖掉（项目换过客户时尤其明显）。
   */
  const prefilledFromProject = useRef(false);
  useEffect(() => {
    if (!projectCtx || quote || prefilledFromProject.current) return;
    prefilledFromProject.current = true;
    setCustomer((c) => c || projectCtx.customerName);
    setProject((p) => p || projectCtx.name);
  }, [projectCtx, quote]);

  // 打开已保存的报价单时，若它关联了接单，补一次旅程阶段给顶部阶段条
  useEffect(() => {
    const oid = quote?.orderId;
    if (!oid || journeyStage) return;
    let alive = true;
    api<{ journeyStage?: string }>(`/api/orders/${oid}`)
      .then((o) => {
        if (alive) setJourneyStage(o.journeyStage ?? 'intake');
      })
      .catch(() => {
        // 读不到旅程不影响报价单本身，阶段条只是不显示
      });
    return () => {
      alive = false;
    };
  }, [quote?.orderId, journeyStage]);

  const addProduct = (product: Product): void => {
    if (!editable) {
      message.info(readOnly ? '已定稿的报价单需先「撤回」才能修改' : '当前账号没有修改报价单的权限');
      return;
    }
    setLines((prev) => {
      const hit = prev.find((l) => l.product.id === product.id);
      // 按单总价（per_order）的项数量恒为 1：重复点击不再累加，否则同一笔服务费会被加好几次
      if (hit) {
        return isPerOrder(product)
          ? prev
          : prev.map((l) => (l.product.id === product.id ? { ...l, qty: l.qty + 1 } : l));
      }
      return [...prev, { product, qty: 1, room: '', note: '' }];
    });
  };

  const setQty = (id: string, qty: number): void => {
    setLines((prev) => prev.map((l) => (l.product.id === id ? { ...l, qty: Math.max(0, qty) } : l)).filter((l) => l.qty > 0));
  };

  const setLineText = (id: string, patch: Partial<Pick<Line, 'room' | 'note'>>): void => {
    setLines((prev) => prev.map((l) => (l.product.id === id ? { ...l, ...patch } : l)));
  };

  const resetUnitPrice = (id: string): void => {
    setLines((prev) => prev.map((l) => (l.product.id === id ? { ...l, unitPrice: undefined } : l)));
  };

  const openPrice = (l: Line): void => {
    setPriceLineId(l.product.id);
    setPriceDraft(l.unitPrice ?? null);
  };

  const savePrice = (): void => {
    if (!priceLineId) return;
    const id = priceLineId;
    // 一个 updater 里一次写完：填了数就是覆盖价，清空输入则回到标准价
    setLines((prev) => prev.map((l) => (l.product.id === id ? { ...l, unitPrice: priceDraft != null ? Math.max(0, priceDraft) : undefined } : l)));
    setPriceLineId(null);
    message.success(priceDraft != null ? '已应用本次单价，仅本次报价生效' : '已恢复标准价');
  };

  /**
   * 换规格：替换当前行的产品，不新增行。
   * 目标规格已被别行占用时合并数量；覆盖价是针对具体规格谈的，换规格后必须清掉，避免旧价串到新规格上。
   */
  const switchVariant = (next: Product): void => {
    if (!variantLineId) return;
    const id = variantLineId;
    // updater 要到渲染阶段才执行，这里从当前 lines 快照读，避免提示判断读到未赋值的 false
    const hadOverride = lines.some((l) => l.product.id === id && l.unitPrice != null);
    setLines((prev) => {
      const cur = prev.find((l) => l.product.id === id);
      if (!cur) return prev;
      const rest = prev.filter((l) => l.product.id !== id);
      const hit = rest.find((l) => l.product.id === next.id);
      if (hit) {
        return rest.map((l) => (l.product.id === next.id ? { ...l, qty: l.qty + cur.qty, room: l.room || cur.room, note: l.note || cur.note } : l));
      }
      return prev.map((l) => (l.product.id === id ? { ...l, product: next, unitPrice: undefined } : l));
    });
    setVariantLineId(null);
    if (hadOverride) message.info('规格已切换，本次单价已清空，请重新填写');
  };

  /**
   * 房间展示顺序：先按用户排好的 roomOrder，再把只在报价行里出现过的房间按首次出现顺序补在后面。
   * 不往 roomOrder 里塞行内的房间名，否则在房间输入框里逐字输入会造出一堆临时分组。
   */
  const roomSequence = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const r of view.roomOrder) {
      if (r && !seen.has(r)) {
        seen.add(r);
        out.push(r);
      }
    }
    for (const l of lines) {
      const r = l.room.trim();
      if (r && !seen.has(r)) {
        seen.add(r);
        out.push(r);
      }
    }
    return out;
  }, [view.roomOrder, lines]);

  /**
   * 一行 → 接口入参。
   *
   * 有产品 id 的只传 productId + 数量 + 覆盖价：名称、价格、成本、返利全由服务端按当前产品库取值，
   * 页面手里那份产品对象只用来显示。产品已删除的行没有 id 可传，才把快照整段带上。
   */
  const itemDto = (l: Line): Record<string, unknown> => {
    const p = l.product;
    const pid = p.productId === undefined ? p.id : p.productId;
    const base = {
      qty: l.qty,
      room: l.room,
      note: l.note,
      ...(l.unitPrice != null ? { unitPriceCents: Math.round(l.unitPrice * 100) } : {}),
    };
    if (pid) return { productId: pid, ...base };
    return {
      ...base,
      name: p.name,
      sku: p.sku,
      barcode: p.barcode,
      snRule: p.snRule,
      spec: p.spec,
      category: p.category,
      unit: p.unit,
      warranty: p.warranty,
      pricingMode: isPerOrder(p) ? 'per_order' : 'per_unit',
      listUnitPriceCents: Math.round((p.priceRetail || 0) * 100),
      costUnitPriceCents: Math.round((p.priceDealer || 0) * 100),
      rebateL1Bp: Math.round((p.rebateL1 || 0) * 100),
      rebateL2Bp: Math.round((p.rebateL2 || 0) * 100),
      rebateDesignerBp: Math.round((p.rebateDesigner || 0) * 100),
    };
  };

  /** 费用 → 接口入参：fixed 用分、percent 用基点，两种单位只在这里换算一次 */
  const feeDto = (f: FeeItem): Record<string, unknown> => ({
    name: f.name.trim(),
    mode: f.mode,
    fixedAmountCents: f.mode === 'fixed' ? Math.round(f.amount * 100) : 0,
    rateBp: f.mode === 'percent' ? Math.round(f.amount * 100) : 0,
  });

  /** 整单内容（保存与试算共用同一份构造，两边不可能出现「保存的和看的不一样」） */
  const contentDto = (): Record<string, unknown> => ({
    priceMode: mode,
    items: lines.map(itemDto),
    fees: fees.map(feeDto),
    roomOrder: roomSequence,
    planLabels: view.labels.map((l) => ({ room: l.room, x: l.x, y: l.y })),
  });

  const draftKey = useMemo(
    () => JSON.stringify({ title: project, customerName: customer, content: contentDto() }),
    // contentDto 是每次渲染新建的闭包：这里显式列出它读到的全部状态
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, customer, mode, lines, fees, roomSequence, view.labels],
  );
  const savedKey = useMemo(
    () => (quote ? JSON.stringify({ title: quote.title, customerName: quote.customerName, content: contentFromDetail(quote) }) : ''),
    [quote],
  );
  /** 有未保存改动：定稿/分享/导出前必须先存，否则客户拿到的和屏幕上看到的不是一份 */
  const dirty = draftKey !== savedKey;

  /**
   * 每行金额（分）按「本次请求的行顺序」映射回行对象。
   *
   * 服务端按收到的 items 顺序返回，所以按索引对齐；用行对象做 key 而不是产品 id，
   * 因为一张单里允许同一个产品出现在两行（Agent 建的单就可能这样）。
   */
  const previewByLine = useMemo(() => {
    const m = new Map<Line, QuotePreview['items'][number]>();
    if (preview) {
      lines.forEach((l, i) => {
        const it = preview.items[i];
        if (it) m.set(l, it);
      });
    }
    return m;
  }, [preview, lines]);
  const amountOf = (l: Line): number => previewByLine.get(l)?.subtotalCents ?? 0;

  // 试算：任何改动都问服务端要数字（防抖 350ms），屏幕上的金额因此不会被页面另算一份
  const calcKey = useMemo(
    () => JSON.stringify({ priceMode: mode, items: lines.map(itemDto), fees: fees.map(feeDto) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, lines, fees],
  );
  useEffect(() => {
    if (!lines.length && !fees.length) {
      setPreview(null);
      setPreviewError('');
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      setPreviewBusy(true);
      api<QuotePreview>('/api/quotes/preview', { method: 'POST', body: calcKey })
        .then((r) => {
          if (!alive) return;
          setPreview(r);
          setPreviewError('');
        })
        .catch((e) => {
          if (!alive) return;
          setPreview(null);
          setPreviewError((e as Error).message);
        })
        .finally(() => {
          if (alive) setPreviewBusy(false);
        });
    }, 350);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [calcKey]);

  /** 服务端详情 → 页面草稿。载入与每次保存后都走它，保证「本地看到的」就是「服务端存的」 */
  const applyDetail = (d: QuoteDetail): void => {
    const byId = new Map(products.map((p) => [p.id, p]));
    setQuote(d);
    setProject(d.title);
    // 刷新后也要能直接看到并复制当前客户链接（以前只在点「分享」的那一次才有）
    const sharePath = d.versions.find((v) => v.shareToken)?.sharePath ?? null;
    setShareLink(sharePath ? `${window.location.origin}${sharePath}` : null);
    setCustomer(d.customerName);
    setMode(d.priceMode === 'project' ? 'project' : 'retail');
    setLines(d.items.map((it) => ({
      product: (it.productId && byId.get(it.productId)) || productFromItem(it),
      qty: it.qty,
      unitPrice: it.priceOverridden ? it.unitPriceCents / 100 : undefined,
      room: it.room,
      note: it.note,
    })));
    setFees(d.fees.map((f) => ({
      name: f.name,
      mode: f.mode as FeeItem['mode'],
      amount: f.mode === 'percent' ? f.rateBp / 100 : f.fixedAmountCents / 100,
    })));
    dispatch({
      type: 'hydrate',
      roomOrder: Array.isArray(d.roomOrder) ? d.roomOrder : [],
      labels: (d.planLabels ?? []).map((l, i) => ({ id: `srv${i}`, room: l.room, x: l.x, y: l.y })),
    });
  };

  /** 新建入参：从接单进入时带上 orderId，并把页面上已回填的抬头一起落库 */
  const newQuoteBody = (): Record<string, unknown> => ({
    priceMode: mode,
    ...(linkProjectId ? { projectId: linkProjectId } : {}),
    ...(linkOrderId ? {
      orderId: linkOrderId,
      ...(project.trim() ? { title: project.trim() } : {}),
      ...(customer.trim() ? { customerName: customer.trim() } : {}),
    } : {}),
    // 从项目进入时，客户电话来自项目档案（报价页没有电话输入框，但它要进报价单抬头发给客户）
    ...(projectCtx?.customerPhone ? { customerPhone: projectCtx.customerPhone } : {}),
  });

  const createQuote = async (): Promise<void> => {
    if (!canWrite) {
      message.warning('当前账号没有新建报价单的权限（quote:write）');
      return;
    }
    setBusy(true);
    try {
      const d = await api<QuoteDetail>('/api/quotes', {
        method: 'POST',
        body: JSON.stringify(newQuoteBody()),
      });
      applyDetail(d);
      message.success(`已新建报价单 ${d.quoteNo}`);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const confirmNew = (): void => {
    if (!canWrite) {
      message.warning('当前账号没有新建报价单的权限（quote:write）');
      return;
    }
    // 已经存过、且没有未保存改动时直接建：否则先问一句，别把手上这一页悄悄清掉
    if (!dirty && !lines.length) {
      void createQuote();
      return;
    }
    modal.confirm({
      title: '新建报价单',
      content: '新建会清空当前页面（已保存的单仍在「历史报价单」里）。继续吗？',
      okText: '新建',
      cancelText: '取消',
      onOk: () => createQuote(),
    });
  };

  const loadQuote = async (id: string): Promise<void> => {
    setBusy(true);
    try {
      applyDetail(await api<QuoteDetail>(`/api/quotes/${id}`));
      setHistoryOpen(false);
      message.success('已载入报价单');
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /**
   * 工作台「最近报价」直达：`/quote?id=<单号>` 打开即载入该单（1.6.0）。
   *
   * 以前报价详情只能从历史弹窗点「载入」，首页的最近报价没有可落地的链接。
   * 用 ref 记住已载入的 id：不记的话同一次挂载里的重复渲染会把同一张单请求两遍。
   */
  const linkedQuoteId = searchParams.get('id');
  const loadedLinkRef = useRef<string | null>(null);
  useEffect(() => {
    if (!linkedQuoteId || loadedLinkRef.current === linkedQuoteId) return;
    loadedLinkRef.current = linkedQuoteId;
    void loadQuote(linkedQuoteId);
  }, [linkedQuoteId]);


  /**
   * 拉一页历史报价单（keyset）。
   *
   * 为什么是游标而不是 offset：报价单会被反复改，`updatedAt` 一直在变，
   * offset 分页在「翻页途中有人保存」时会重复或漏行；游标按
   * `(updatedAt, id)` 定界，翻过的位置不会因为新写入而错位。
   * 代价是只能「上一页 / 下一页」，不能跳页 —— 这里就按这个交互做，
   * 不做假的页码（做了也点不动）。
   */
  const fetchHistoryPage = async (index: number, stack: Array<string | undefined>): Promise<void> => {
    setHistoryLoading(true);
    try {
      const qs = new URLSearchParams({ limit: '20' });
      const cursor = stack[index];
      if (cursor) qs.set('cursor', cursor);
      if (quoteFilters.q.trim()) qs.set('q', quoteFilters.q.trim());
      if (quoteFilters.member.length > 0) qs.set('createdById', quoteFilters.member.join(','));
      if (quoteFilters.from) qs.set('from', quoteFilters.from);
      if (quoteFilters.to) qs.set('to', quoteFilters.to);
      if (quoteStatus) qs.set('status', quoteStatus);
      const r = await api<{ rows: QuoteListRow[]; total: number; nextCursor: string | null }>(
        `/api/quotes?${qs.toString()}`,
      );
      setHistoryRows(r.rows ?? []);
      setHistoryTotal(r.total ?? 0);
      setNextCursor(r.nextCursor ?? null);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setHistoryLoading(false);
    }
  };

  /** 回到第一页并重拉（打开弹窗、改筛选、改状态时都走它） */
  const resetHistoryPage = (): void => {
    setCursorStack([undefined]);
    setCursorIndex(0);
    void fetchHistoryPage(0, [undefined]);
  };

  const openHistory = (): void => {
    setHistoryOpen(true);
    resetHistoryPage();
  };

  /**
   * 工作台「今日报价 / 待确认报价」直达（1.6.1 / 1.6.2）：
   * `/quote?from=<今天>&to=<今天>` 或 `/quote?status=issued` 都打开历史报价单。
   *
   * 报价没有独立列表页，唯一的列表就是这个历史弹窗 —— 不带这一下的话，
   * 首页带过来的日期/状态参数是死的：点「待确认报价 3」进来看到的是空的新建单页，
   * 数字与列表对不上。用 ref 只处理一次：用户关掉弹窗后改表单，不该又被弹回来。
   */
  const historyLinkRequested = Boolean(quoteFilters.from || quoteFilters.to || quoteStatus);
  const historyLinkHandled = useRef(false);
  useEffect(() => {
    if (!historyLinkRequested || historyLinkHandled.current) return;
    historyLinkHandled.current = true;
    openHistory();
    // openHistory 是每次渲染新建的函数，故意只依赖「是否带了筛选参数」
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyLinkRequested]);

  const historyNext = (): void => {
    if (!nextCursor) return;
    const stack = [...cursorStack];
    stack[cursorIndex + 1] = nextCursor;
    setCursorStack(stack);
    setCursorIndex(cursorIndex + 1);
    void fetchHistoryPage(cursorIndex + 1, stack);
  };

  const historyPrev = (): void => {
    if (cursorIndex === 0) return;
    setCursorIndex(cursorIndex - 1);
    void fetchHistoryPage(cursorIndex - 1, cursorStack);
  };

  // 弹窗打开期间，筛选/状态一变就回到第一页重拉；关着的时候不发请求
  useEffect(() => {
    if (historyOpen) resetHistoryPage();
    // 只该由「筛选条件变化」触发：openHistory 自己会重置，这里不重复响应开关
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteFilters, quoteStatus]);

  /**
   * 保存：没有单就先建单，抬头变了先 PATCH，再整单替换内容。
   *
   * 草稿的金额只在服务端算（试算接口），保存返回的详情才带正式合计 —— 页面把它写回草稿，
   * 所以「保存后屏幕上的数」一定等于「导出的数」。
   */
  const save = async (): Promise<void> => {
    if (!editable) {
      message.warning(readOnly ? '已定稿的报价单不能直接改，请先撤回为草稿' : '当前账号没有修改报价单的权限（quote:write）');
      return;
    }
    if (fees.some((f) => !f.name.trim())) {
      message.warning('请先给附加费用填写名称，否则导出与客户页会出现一条无名费用');
      return;
    }
    setSaving(true);
    try {
      let q = quote;
      if (!q) {
        q = await api<QuoteDetail>('/api/quotes', { method: 'POST', body: JSON.stringify(newQuoteBody()) });
      }
      const title = project.trim();
      const customerName = customer.trim();
      if (q.title !== title || q.customerName !== customerName) {
        q = await api<QuoteDetail>(`/api/quotes/${q.id}`, { method: 'PATCH', body: JSON.stringify({ title, customerName }) });
      }
      const d = await api<QuoteDetail>(`/api/quotes/${q.id}/content`, {
        method: 'PUT',
        body: JSON.stringify({ revision: q.revision, ...contentDto() }),
      });
      applyDetail(d);
      message.success(`已保存到服务端（第 ${d.revision} 次修订）`);
    } catch (e) {
      const err = e as Error & { code?: string };
      if (err.code === 'QUOTE_REVISION_CONFLICT') {
        message.warning('这张单刚在别处被改过，请从「历史报价单」重新载入后再修改，避免覆盖别人的改动');
      } else {
        message.error(err.message);
      }
    } finally {
      setSaving(false);
    }
  };

  /** 定稿/撤回/作废等状态动作：调用后把服务端详情写回草稿，页面状态与库里一致 */
  const act = async (action: 'issue' | 'reopen' | 'void', body: Record<string, unknown>, okText: string): Promise<void> => {
    if (!quote) return;
    setBusy(true);
    try {
      const d = await api<QuoteDetail>(`/api/quotes/${quote.id}/${action}`, { method: 'POST', body: JSON.stringify(body) });
      applyDetail(d);
      message.success(okText);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const issue = (): void => {
    if (dirty) {
      message.warning('有未保存的修改，请先保存再定稿（定稿会冻结一个版本给客户）');
      return;
    }
    void act('issue', {}, '已定稿，版本已冻结；如需再改请先撤回');
  };

  const share = async (): Promise<void> => {
    if (!quote) return;
    if (dirty) {
      message.warning('有未保存的修改，请先保存并定稿后再分享');
      return;
    }
    setBusy(true);
    try {
      const d = await api<QuoteDetail>(`/api/quotes/${quote.id}/share`, { method: 'POST', body: JSON.stringify({}) });
      applyDetail(d);
      const path = d.versions.find((v) => v.shareToken)?.sharePath;
      if (path) setShareLink(`${window.location.origin}${path}`);
      message.success('客户只读链接已开通（无需登录即可打开）');
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /**
   * 撤销分享：让客户手里的旧链接**立即失效**（服务端把 shareToken 换成 revoked 记录）。
   * 链接发错人、价格报错时，这是唯一能当场止损的动作。
   */
  const revokeShare = async (): Promise<void> => {
    if (!quote) return;
    setBusy(true);
    try {
      const d = await api<QuoteDetail>(`/api/quotes/${quote.id}/share`, { method: 'DELETE' });
      applyDetail(d);
      setShareLink(null);
      message.success('已撤销分享：旧链接立即失效，客户再打开会看到「链接已失效」');
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /**
   * 导出：直接下载服务端生成的文件。
   *
   * 页面不再自己拼 CSV/Excel —— 本地一套、服务端一套，两边一旦分叉
   * 就会出现「屏幕上 79695、下载下来 79694」这种对着客户说不清的事。
   */
  const exportQuote = async (format: 'csv' | 'xls'): Promise<void> => {
    if (!quote) {
      message.warning('请先保存报价单再导出');
      return;
    }
    if (dirty) {
      message.warning('有未保存的修改，请先保存再导出');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`${import.meta.env.VITE_API_BASE_URL ?? ''}/api/quotes/${quote.id}/export?format=${format}`, {
        headers: tokenStore.get() ? { Authorization: `Bearer ${tokenStore.get()}` } : {},
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        message.error(body?.message ?? `导出失败（${res.status}）`);
        return;
      }
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') ?? '';
      const hit = /filename\*=UTF-8''([^;]+)/i.exec(cd);
      const fileName = hit ? decodeURIComponent(hit[1]) : `${project || '报价单'}.${format}`;
      downloadBlob(blob, fileName);
      message.success('报价单已导出');
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const copyShareLink = async (): Promise<void> => {
    if (!shareLink) return;
    try {
      await navigator.clipboard.writeText(shareLink);
      message.success('链接已复制');
    } catch {
      message.warning('浏览器不允许自动复制，请手动选中链接复制');
    }
  };

  /** 分组视图下的分组数据（含自定义空分组）；未填房间的行挂在末尾的「未分配房间」 */
  /** 当前对外分享的那一版（回执挂在版本上，不是挂在报价单上） */
  const receiptVersion = quote?.versions.find((v) => v.shareToken) ?? null;

  const roomGroups = useMemo(() => {
    const byRoom = new Map<string, Line[]>();
    for (const l of lines) {
      const r = l.room.trim();
      if (!r) continue;
      const b = byRoom.get(r) ?? [];
      b.push(l);
      byRoom.set(r, b);
    }
    const list = (view.filter ? roomSequence.filter((r) => r === view.filter) : roomSequence).map((room) => ({
      room,
      rows: byRoom.get(room) ?? [],
    }));
    const nameless = lines.filter((l) => !l.room.trim());
    if (nameless.length && !view.filter) list.push({ room: '', rows: nameless });
    return list;
  }, [lines, roomSequence, view.filter]);

  /** 每个房间的件数：房间筛选条显示，金额不在这儿算（服务端返回的每行小计才是准的） */
  const roomCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of lines) {
      const r = l.room.trim();
      if (!r) continue;
      map.set(r, (map.get(r) ?? 0) + l.qty);
    }
    return map;
  }, [lines]);

  /** 还没有标签的房间：图上以虚线占位提示 */
  const unannotated = useMemo(() => roomSequence.filter((r) => !view.labels.some((l) => l.room === r)), [roomSequence, view.labels]);

  /** 房间改名：报价行、图上标签、分组顺序表三方一起改 */
  const renameRoom = (from: string, raw: string): void => {
    if (!editable) return;
    const to = raw.trim();
    if (!to || to === from) return;
    setLines((prev) => prev.map((l) => (l.room.trim() === from ? { ...l, room: to } : l)));
    dispatch({ type: 'renameRoom', from, to });
  };

  /** 移动一个分组并同步重排 lines，让平铺视图的行序也跟着走 */
  const moveRoom = (next: string[]): void => {
    dispatch({ type: 'roomOrder', order: next });
    setLines((prev) => orderLinesByRooms(prev, next));
  };

  const moveGroup = (room: string, dir: -1 | 1): void => {
    const next = moveKey(roomSequence, room, roomSequence[roomSequence.indexOf(room) + dir], dir === 1);
    if (next !== roomSequence) moveRoom(next);
  };

  /** 整组拖拽落点：把 from 挪到 to 之前/之后 */
  const dropGroup = (from: string, to: string, after: boolean): void => {
    const next = moveKey(roomSequence, from, to, after);
    if (next !== roomSequence) moveRoom(next);
  };

  /** 组内行拖拽落点：直接改 lines 数组顺序 */
  const dropLine = (from: string, to: string, after: boolean): void => {
    setLines((prev) => moveLine(prev, from, to, after));
  };

  const groupDrag = useDragSort(groupBox, 'room', dropGroup);

  /** 联动定位：图上标签、行内房间、组头都写同一个 activeRoom */
  const pickRoom = (room: string): void => dispatch({ type: 'active', room });

  /** 图上已标注的房间才能从报价行跳过去看图 */
  const hasLabel = (room: string): boolean => view.labels.some((l) => l.room === room);

  const openPlan = (room: string): void => {
    dispatch({ type: 'active', room });
    dispatch({ type: 'planOpen', open: true });
  };

  /** 新增自定义房间分组：只是加一个空组头，后续把行填进来即可 */
  const saveRoom = (): void => {
    const room = newRoomDraft.trim();
    if (!room) {
      message.warning('请输入房间名');
      return;
    }
    if (roomSequence.includes(room)) {
      message.info('该房间分组已存在');
      setRoomModalOpen(false);
      setNewRoomDraft('');
      return;
    }
    moveRoom([...roomSequence, room]);
    dispatch({ type: 'filter', room: '' });
    setRoomModalOpen(false);
    setNewRoomDraft('');
    message.success(`已新增「${room}」分组`);
  };

  /** 上传户型图：压缩后直接进本页内存，标注完可导出 PNG */
  const pickPlanFile = async (file: File): Promise<void> => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      message.warning('仅支持 JPG / PNG / WebP 户型图');
      return;
    }
    setPlanBusy(true);
    try {
      const url = await readAsDataUrl(await compressImage(file));
      dispatch({ type: 'planImage', url });
      message.success('户型图已载入，点「新增标签」或直接在图上标注房间');
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setPlanBusy(false);
    }
  };

  /** 放一个房间标签：先按栅格铺开避让重叠，之后用户可随手拖 */
  const addLabelFor = (room: string): void => {
    const n = view.labels.length;
    dispatch({
      type: 'addLabel',
      label: { id: nextId(), room, x: Math.min(0.88, 0.12 + (n % 4) * 0.25), y: Math.min(0.9, 0.16 + Math.floor(n / 4) * 0.22) },
    });
  };

  const addLabel = (): void => addLabelFor(unannotated[0] ?? `房间${view.labels.length + 1}`);

  /** 拖标签：按画布矩形归一化，触屏与鼠标同一条路径 */
  const startLabelDrag = (e: ReactPointerEvent, id: string): void => {
    e.stopPropagation();
    const move = (ev: PointerEvent): void => {
      const rect = stageBox.current?.getBoundingClientRect();
      if (!rect || !rect.width || !rect.height) return;
      labelDragged.current = true;
      dispatch({
        type: 'patchLabel',
        id,
        patch: {
          x: Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width)),
          y: Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height)),
        },
      });
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      // 延后一拍清标志，让随后的 click 判断出「刚才是拖动」，不误触发联动定位
      setTimeout(() => { labelDragged.current = false; }, 0);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  /** 导出户型图 PNG：底图与标签一起画到 canvas 上再下载 */
  const exportPlanPng = async (): Promise<void> => {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('IMAGE_DECODE_FAILED'));
      img.src = view.planImage;
    });
    const w = img.naturalWidth || 1024;
    const h = img.naturalHeight || 768;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      message.error('当前浏览器不支持 canvas 导出');
      return;
    }
    ctx.drawImage(img, 0, 0, w, h);
    const fs = Math.max(14, Math.round(h / 40));
    ctx.font = `${fs}px sans-serif`;
    for (const l of view.labels) {
      const cx = l.x * w;
      const cy = l.y * h;
      const bw = ctx.measureText(l.room).width + fs * 0.9;
      const bh = fs * 1.9;
      ctx.fillStyle = FIXED_COLOR.modalScrimWarm;
      ctx.beginPath();
      ctx.roundRect(cx - bw / 2, cy - bh / 2, bw, bh, bh / 2);
      ctx.fill();
      ctx.fillStyle = FIXED_COLOR.onDark;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(l.room, cx, cy);
    }
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('IMAGE_ENCODE_FAILED'))), 'image/png');
    });
    downloadBlob(blob, `${project || '全屋智能'}-户型图标注.png`);
    message.success('户型图（含房间标注）已导出 PNG');
  };

  // ---------- 附加费用增删改 ----------

  const addFee = (tpl?: { name: string; amount: number | null }): void => {
    setFees((prev) => {
      // 同名不重复加：模板点两下不该凭空多出两条一模一样的费用
      if (tpl && prev.some((f) => f.name === tpl.name)) return prev;
      return [...prev, { name: tpl?.name ?? '', mode: 'fixed', amount: tpl?.amount ?? 0 }];
    });
  };

  const updateFee = (idx: number, patch: Partial<FeeItem>): void => {
    setFees((prev) => prev.map((f, i) => (i === idx ? { ...f, ...patch } : f)));
  };

  const removeFee = (idx: number): void => {
    setFees((prev) => prev.filter((_, i) => i !== idx));
  };

  const grouped = useMemo(() => {
    const map = new Map<string, Product[]>();
    for (const p of products) {
      const list = map.get(p.category) ?? [];
      list.push(p);
      map.set(p.category, list);
    }
    return [...map.entries()];
  }, [products]);

  /** 同 family 的多成员产品按 id 记下变体总数，选品区据此提示「N 个规格」 */
  const groups = useMemo(() => variantGroups(products), [products]);
  const variantCount = useMemo(() => {
    const count = new Map<string, number>();
    for (const list of groups.values()) for (const p of list) count.set(p.id, list.length);
    return count;
  }, [groups]);

  const variantLine = lines.find((l) => l.product.id === variantLineId) ?? null;
  const priceLine = lines.find((l) => l.product.id === priceLineId) ?? null;

  /** 报价行列定义：平铺视图与房间分组视图共用同一份，两边列完全一致 */
  const lineColumns: TableColumnsType<Line> = [
    { title: 'SKU', width: 92, render: (_, l) => <Text type="secondary" style={{ fontSize: 12 }}>{l.product.sku || '—'}</Text> },
    { title: '品类', width: 84, render: (_, l) => <Tag style={{ marginInlineEnd: 0 }}>{catMeta(l.product.category).label}</Tag> },
    {
      title: '产品 / 规格',
      render: (_, l) => (
        <div>
          <Text strong style={{ fontSize: 12 }}>{l.product.name}</Text>
          {l.product.spec ? <div><Text type="secondary" style={{ fontSize: 12 }}>{l.product.spec}</Text></div> : null}
        </div>
      ),
    },
    { title: '数量', width: 110, render: (_, l) => (
      <Space size={4}>
        {isPerOrder(l.product) ? (
          // 按单总价：数量锁死 1，输入框反而会让人以为能改数量
          <Tag style={{ marginInlineEnd: 0 }}>本单总价</Tag>
        ) : (
          <InputNumber min={1} max={999} value={l.qty} disabled={!editable} onChange={(v) => setQty(l.product.id, Number(v ?? 0))} size="small" style={{ width: 64 }} />
        )}
        <Text type="secondary" style={{ fontSize: 12 }}>{unitLabel(l.product)}</Text>
      </Space>
    ) },
    {
      title: mode === 'retail' ? '指导价单价' : '工程价单价',
      width: 132,
      align: 'right',
      render: (_, l) => {
        // 单价/标准价都取服务端试算结果：页面不再按口径另算一遍
        const it = previewByLine.get(l);
        return (
          <div style={{ fontSize: 12, lineHeight: 1.6 }}>
            <div>
              <Text strong style={it?.priceOverridden ? { color: token.colorPrimary } : undefined}>
                ¥{it ? money(centsToYuan(it.unitPriceCents)) : '—'}
              </Text>
            </div>
            {it?.priceOverridden || l.unitPrice != null ? (
              <div>
                <Tag style={{ marginInlineEnd: 6 }}>已改价</Tag>
                {editable ? <Link onClick={() => resetUnitPrice(l.product.id)} style={{ fontSize: 12 }}>恢复标准价</Link> : null}
              </div>
            ) : (
              <div><Text type="secondary" style={{ fontSize: 12 }}>标准价 {it ? `¥${money(centsToYuan(it.listUnitPriceCents))}` : '—'}</Text></div>
            )}
          </div>
        );
      },
    },
    { title: '经销成本', width: 92, align: 'right', render: (_, l) => {
      const it = previewByLine.get(l);
      return <Text type="success">{it ? `¥${money(centsToYuan(it.costUnitPriceCents))}` : '—'}</Text>;
    } },
    {
      title: '房间 / 备注',
      width: isNarrow ? 128 : 156,
      render: (_, l) => (
        <Space orientation="vertical" size={2} style={{ width: '100%' }}>
          <Space size={2} style={{ width: '100%' }}>
            <Input
              value={l.room}
              onChange={(e) => setLineText(l.product.id, { room: e.target.value })}
              placeholder="房间"
              size="small"
              maxLength={12}
              disabled={!editable}
              style={{ fontSize: 12 }}
            />
            {/* 图上已有该房间标签时给出跳转按钮：报价行 → 户型图标签的反向联动 */}
            {l.room.trim() && hasLabel(l.room) ? (
              <Tooltip title="在户型图上定位这个房间">
                <Button size="small" type="text" icon={<PictureOutlined />} onClick={() => openPlan(l.room)} style={{ paddingInline: 4 }} />
              </Tooltip>
            ) : null}
          </Space>
          <Input
            value={l.note}
            onChange={(e) => setLineText(l.product.id, { note: e.target.value })}
            placeholder="备注"
            size="small"
            maxLength={30}
            disabled={!editable}
            style={{ fontSize: 12 }}
          />
        </Space>
      ),
    },
    {
      title: '小计 / 毛利',
      width: 150,
      align: 'right',
      render: (_, l) => {
        const it = previewByLine.get(l);
        return (
          <div style={{ fontSize: 12, lineHeight: 1.6 }}>
            <div><Text strong>{it ? `¥${money(centsToYuan(it.subtotalCents))}` : '—'}</Text></div>
            <div>
              <Text type="secondary">
                {it ? `毛利 ¥${money(centsToYuan(it.subtotalCents - it.costSubtotalCents))}` : '毛利 —'}
              </Text>
            </div>
          </div>
        );
      },
    },
    {
      title: '操作',
      width: 124,
      render: (_, l) => (
        <Space size={4} wrap>
          <Button size="small" type="text" icon={<EditOutlined />} disabled={!editable} onClick={() => openPrice(l)} style={{ paddingInline: 4 }}>改单价</Button>
          {variantSiblings(groups, l.product).length ? (
            <Button size="small" type="text" icon={<SwapOutlined />} disabled={!editable} onClick={() => setVariantLineId(l.product.id)} style={{ paddingInline: 4 }}>换规格</Button>
          ) : null}
        </Space>
      ),
    },
  ];

  /**
   * A4 文档视图的数据：优先用服务端单据（与客户分享页同一份），
   * 还没保存时退回服务端试算结果 —— 屏幕上的数字与纸上的数字仍然同源。
   */
  const docData: QuoteDocData | null = useMemo(() => {
    const items = quote?.items ?? preview?.items ?? [];
    const docFees = quote?.fees ?? preview?.fees ?? [];
    const totals = quote?.totals ?? preview?.totals;
    if (!totals) return null;
    return {
      title: quote?.title || project || '智能家居方案报价单',
      quoteNo: quote?.quoteNo ?? '未保存草稿',
      revision: quote?.revision ?? 0,
      status: quote?.status ?? 'draft',
      issuedAt: quote?.issuedAt ?? null,
      customerName: quote?.customerName || customer || '—',
      customerPhone: quote?.customerPhone ?? '',
      projectName: project || quote?.title || '',
      priceMode: quote?.priceMode ?? mode,
      items: items.map((it) => ({
        room: it.room,
        name: it.name,
        spec: 'spec' in it ? String(it.spec ?? '') : '',
        unit: it.unit,
        qty: it.qty,
        unitPriceCents: it.unitPriceCents,
        subtotalCents: it.subtotalCents,
        note: it.note,
      })),
      fees: docFees.map((f) => ({
        name: f.name,
        mode: f.mode,
        rateBp: f.rateBp,
        fixedAmountCents: f.fixedAmountCents,
        amountCents: f.amountCents,
      })),
      totals: {
        deviceSubtotalCents: totals.deviceSubtotalCents,
        feeTotalCents: totals.feeTotalCents,
        grandTotalCents: totals.grandTotalCents,
      },
    };
  }, [quote, preview, project, customer, mode]);

  /**
   * 产品库两种形态（1.7.12）：
   * - ≥1200（xl）：与报价单并排的两栏，产品库保持 380 上下的窄列；
   * - <1200：产品库收进可折叠面板（默认展开），报价单独占主区 ——
   *   768 宽下并排时右栏被压到 240，用户要向下滚 1.5 屏才看得到报价单。
   */
  const productLibraryBody = (
    <>
        {grouped.map(([cat, list]) => (
          <div key={cat} style={{ marginBottom: 10 }}>
            <Tag style={{ marginBottom: 6 }}>{catMeta(cat).label}</Tag>
            <Space orientation="vertical" size={4} style={{ width: '100%' }}>
              {list.map((p) => (
                <Button key={p.id} block size="small" style={{ textAlign: 'left', height: 'auto', padding: '5px 10px', whiteSpace: 'normal' }} onClick={() => addProduct(p)}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontWeight: 600, fontSize: 12 }}>{p.name}</span>
                    <span style={{ fontSize: 12, opacity: 0.7, flexShrink: 0 }}>¥{sellPrice(p, mode)}/{unitLabel(p)}</span>
                  </div>
                  <div style={{ fontSize: 12, opacity: 0.6 }}>
                    {p.sku ? `SKU ${p.sku} · ` : ''}{p.perRoom || '按需布置'}
                    {variantCount.get(p.id) ? ` · ${variantCount.get(p.id)} 个规格` : ''}
                  </div>
                </Button>
              ))}
            </Space>
          </div>
        ))}
    </>
  );

  const productLibraryPanel = (
    // 产品库窄列：380 上下是「名称 + 单价 + SKU + 规格」一行排得下的最小宽度，
    // 再窄会出现「空调/伴侣」「智能摄/像头」这种断字；minWidth 只兜到 260，
    // 比 320px 手机可视区还宽的话会把整页顶出横向滚动条。
    <Card
      title="产品库（点击加入报价单）"
      size="small"
      style={{ flex: '0 1 380px', minWidth: 260, maxWidth: 420 }}
      styles={{ body: { padding: '10px 14px', maxHeight: 'calc(100dvh - 280px)', overflowY: 'auto' } }}
    >
      {productLibraryBody}
    </Card>
  );

  const productLibraryCollapsed = (
    <Collapse
      style={{ width: '100%' }}
      defaultActiveKey={['lib']}
      items={[{ key: 'lib', label: '产品库（点击加入报价单）', children: productLibraryBody }]}
    />
  );

  return (
    <div style={pageContainerStyle}>
      <PageHeader
        title={PAGE_TITLES['/quote']}
        description="从产品库选品配单，同一产品可换规格、可逐项谈定单价，按房间分组与排序、在户型图上标注房间，按官方指导价或工程价切换计价口径；金额与费用由服务端统一计算并保存，可定稿、发客户只读链接、导出报价单"
        extra={
          <Space wrap>
            <ProjectContextTag projectId={quote?.projectId ?? linkProjectId} />
            <Segmented
              value={mode}
              onChange={(v) => setMode(v as PriceMode)}
              disabled={!editable}
              options={[{ label: '按官方指导价', value: 'retail' }, { label: '按工程价', value: 'project' }]}
            />
            <Button icon={<FileTextOutlined />} disabled={!docData} onClick={() => setDocOpen(true)}>报价单预览</Button>
            <Button icon={<HistoryOutlined />} loading={historyLoading} onClick={openHistory}>历史报价单</Button>
            <Button icon={<FolderAddOutlined />} disabled={!canWrite} loading={busy} onClick={confirmNew}>新建</Button>
            <Button
              type="primary"
              icon={<SaveOutlined />}
              loading={saving}
              disabled={!editable || !dirty}
              onClick={() => void save()}
            >
              保存
            </Button>
            {quote?.status === 'issued' ? (
              <Button icon={<UndoOutlined />} loading={busy} onClick={() => void act('reopen', {}, '已撤回为草稿，可继续修改')}>撤回</Button>
            ) : (
              <Button icon={<CheckCircleOutlined />} disabled={!quote || dirty || readOnly || !canWrite} loading={busy} onClick={issue}>定稿</Button>
            )}
            <Button icon={<LinkOutlined />} disabled={!quote || dirty || quote.status !== 'issued'} loading={busy} onClick={() => void share()}>分享给客户</Button>
            <Button icon={<DownloadOutlined />} disabled={!quote || dirty} onClick={() => void exportQuote('csv')}>导出 CSV</Button>
            <Button icon={<FileExcelOutlined />} disabled={!quote || dirty} onClick={() => void exportQuote('xls')}>导出 Excel</Button>
            {quote && quote.status !== 'void' && canWrite ? (
              <Button danger icon={<StopOutlined />} onClick={() => setVoidOpen(true)}>作废</Button>
            ) : null}
          </Space>
        }
      />

      {(quote?.orderId || linkOrderId || journeyStage) ? (
        <ProjectStageBar
          stage={journeyStage}
          orderId={quote?.orderId ?? linkOrderId}
        />
      ) : null}

      {/* 单据状态条：哪一单、什么状态、有没有没保存的改动、客户链接在哪一层 */}
      {quote || lines.length ? (
        <Card size="small" style={{ marginBottom: 12 }} styles={{ body: { padding: '8px 14px' } }}>
          <Space size={12} wrap>
            <Text type="secondary" style={{ fontSize: 12 }}>单号</Text>
            <Text style={{ fontSize: 12 }}>{quote?.quoteNo ?? '尚未保存'}</Text>
            <Tag color={QUOTE_STATUS_COLOR[quote?.status ?? 'draft']} style={{ marginInlineEnd: 0 }}>
              {QUOTE_STATUS_TEXT[quote?.status ?? 'draft']}
            </Tag>
            {(quote ? quote.orderId : linkOrderId) ? <Tag style={{ marginInlineEnd: 0 }}>关联接单</Tag> : null}
            {(quote?.projectId || linkProjectId) ? (
              <Button
                size="small"
                type="link"
                style={{ paddingInline: 0 }}
                onClick={() => navigate(`/projects/${quote?.projectId ?? linkProjectId}`)}
              >
                关联项目
              </Button>
            ) : null}
            {quote ? <Text type="secondary" style={{ fontSize: 12 }}>修订 {quote.revision} 次 · 更新于 {formatTime(quote.updatedAt, 'ymd-hm')}</Text> : null}
            {dirty ? <Tag color="orange" style={{ marginInlineEnd: 0 }}>有未保存的修改</Tag> : <Text type="secondary" style={{ fontSize: 12 }}>已与服务端一致</Text>}
            {!canWrite ? <Tag style={{ marginInlineEnd: 0 }}>只读账号</Tag> : null}
            {shareLink ? (
              <Space size={6}>
                <Link href={shareLink} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>{shareLink}</Link>
                <Button size="small" onClick={() => void copyShareLink()}>复制链接</Button>
                {canWrite ? <Button size="small" danger onClick={() => void revokeShare()}>撤销分享</Button> : null}
              </Space>
            ) : quote?.status === 'issued' ? (
              <Text type="secondary" style={{ fontSize: 12 }}>已定稿，可「分享给客户」生成只读链接</Text>
            ) : null}
            {/* 客户回执：状态用文字 + 颜色标签，第一次看/确认的时间都写出来（不只放一个小圆点） */}
            {receiptVersion ? (
              <Space size={10} wrap>
                <Tag color={QUOTE_RECEIPT_COLOR[receiptVersion.confirmationStatus]} style={{ marginInlineEnd: 0 }}>
                  {QUOTE_RECEIPT_TEXT[receiptVersion.confirmationStatus]}
                </Tag>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {receiptVersion.firstViewedAt ? `首次查看 ${quoteTime(receiptVersion.firstViewedAt)}` : '客户还没打开链接'}
                </Text>
                {receiptVersion.confirmedAt ? (
                  <Text type="secondary" style={{ fontSize: 12 }}>回复于 {quoteTime(receiptVersion.confirmedAt)}</Text>
                ) : null}
              </Space>
            ) : null}
          </Space>
          {receiptVersion?.customerNote ? (
            <div style={{ marginTop: 6 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>客户备注：</Text>
              <Text style={{ fontSize: 12 }}>{receiptVersion.customerNote}</Text>
            </div>
          ) : null}
        </Card>
      ) : null}

      {/*
        主区两栏：产品库 + 报价单。
        宽屏留白的根因不是列宽数字，而是**外层 flex 容器自身没有 flex-grow**：
        它作为 block 级 div 默认 width=100%，但父级 pageContainerStyle 也没约束时，
        在 AntD Layout 的 flex 行里会退化成内容宽度，两栏加起来多宽就多宽，
        剩下的全部变成右侧空白。
        这里显式 flex:1 + minWidth:0（minWidth:0 是关键，否则 flex item 不会收缩到内容以下），
        再让右栏 flex:1 吃掉剩余宽度 —— 左侧产品库保持窄列（maxWidth 380），右侧铺满。
      */}
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap', flex: 1, minWidth: 0 }}>
        {wideQuoteLayout ? productLibraryPanel : productLibraryCollapsed}

        {/* 右：报价单 */}
        <Card
          style={{ flex: '3 1 560px', minWidth: 240 }}
          title={
            <Space wrap>
              <Input value={project} onChange={(e) => setProject(e.target.value)} maxLength={40} placeholder="项目名（如：140㎡三室两厅全屋智能）" style={{ width: 240 }} size="small" />
              <Input value={customer} onChange={(e) => setCustomer(e.target.value)} maxLength={20} placeholder="客户称呼" style={{ width: 140 }} size="small" />
            </Space>
          }
        >
          {lines.length === 0 ? (
            <EmptyState
              compact
              title="报价单为空"
              description="从左侧产品库点击产品加入报价行；加入后可改数量、换规格、按房间分组。"
            />
          ) : (
            <>
              {/* 工具条：分组视图开关、房间快速筛选、自定义房间、户型图标注 */}
              <Space wrap size={8} style={{ marginBottom: 10 }}>
                <Switch size="small" checked={view.grouped} onChange={() => dispatch({ type: 'grouped' })} />
                <Text style={{ fontSize: 12 }}>按房间分组视图</Text>
                {roomSequence.length ? (
                  <Space size={4} wrap>
                    {roomSequence.map((r) => (
                      <Tag
                        key={r}
                        color={view.filter === r ? 'blue' : undefined}
                        style={{ cursor: 'pointer' }}
                        onClick={() => dispatch({ type: 'filter', room: view.filter === r ? '' : r })}
                      >
                        {r} {roomCounts.get(r) ?? 0} 件
                      </Tag>
                    ))}
                  </Space>
                ) : null}
                {view.filter ? <Link onClick={() => dispatch({ type: 'filter', room: '' })} style={{ fontSize: 12 }}>清除筛选</Link> : null}
                <Button size="small" icon={<FolderAddOutlined />} onClick={() => setRoomModalOpen(true)}>新增自定义房间</Button>
                <Button size="small" icon={<PictureOutlined />} loading={planBusy} onClick={() => planInput.current?.click()}>
                  {view.planImage ? '更换户型图' : '上传户型图'}
                </Button>
                <Button size="small" disabled={!view.planImage} onClick={() => dispatch({ type: 'planOpen', open: true })}>
                  户型图房间标注
                </Button>
                <Button size="small" icon={<DownloadOutlined />} disabled={!view.labels.length} onClick={() => void exportPlanPng()}>
                  导出户型图 PNG
                </Button>
                <input
                  ref={planInput}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    // 清空后同一个文件再选一次也能触发 change
                    e.target.value = '';
                    if (f) void pickPlanFile(f);
                  }}
                />
              </Space>

              {view.grouped ? (
                <div ref={groupBox}>
                  {roomGroups.map((g) => (
                    <RoomGroup
                      key={g.room || '__none__'}
                      room={g.room}
                      rows={g.rows}
                      amountOf={amountOf}
                      columns={lineColumns}
                      collapsed={view.collapsed.includes(g.room)}
                      active={view.activeRoom === g.room && !!g.room}
                      narrow={isNarrow}
                      dragging={groupDrag.dragging === g.room}
                      hint={groupDrag.hint}
                      groupDrag={groupDrag.start(g.room)}
                      onToggle={() => dispatch({ type: 'collapse', room: g.room })}
                      onMove={(dir) => moveGroup(g.room, dir)}
                      onFilter={() => dispatch({ type: 'filter', room: view.filter === g.room ? '' : g.room })}
                      onDrop={() => dispatch({ type: 'dropRoom', room: g.room })}
                      onMoveLine={dropLine}
                    />
                  ))}
                </div>
              ) : (
                <Table<Line>
                  rowKey={(l) => l.product.id}
                  // 快速筛选在平铺视图同样生效，只是按行过滤
                  dataSource={view.filter ? lines.filter((l) => l.room.trim() === view.filter) : lines}
                  pagination={false}
                  size="small"
                  scroll={{ x: isNarrow ? 820 : 1080 }}
                  columns={lineColumns}
                />
              )}

              {/* 附加费用（服务及其他费用）：与设备行分开，因为计费基数和业务含义都不同 */}
              <div style={{ marginTop: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                  <Text strong style={{ fontSize: 12 }}>服务及其他费用</Text>
                  <Button size="small" icon={<PlusOutlined />} disabled={!editable} onClick={() => addFee()}>添加费用</Button>
                  {FEE_TEMPLATES.map((t) => (
                    <Button key={t.name} size="small" disabled={!editable || fees.some((f) => f.name === t.name)} onClick={() => addFee(t)}>
                      {t.name}{t.amount !== null && ` ¥${t.amount}`}
                    </Button>
                  ))}
                </div>
                {fees.length === 0 ? (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    未添加服务费。如需收费请添加；已约定免费的，可添加一条并选「不另收费」留痕，避免日后对账说不清。
                  </Text>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {fees.map((f, i) => (
                      <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <Input
                          size="small"
                          style={{ flex: '1 1 200px' }}
                          value={f.name}
                          maxLength={40}
                          disabled={!editable}
                          placeholder="费用名称（如：上门安装费）"
                          onChange={(e) => updateFee(i, { name: e.target.value })}
                        />
                        <Select<FeeItem['mode']>
                          size="small"
                          style={{ width: 128 }}
                          value={f.mode}
                          disabled={!editable}
                          options={[
                            { value: 'fixed', label: '固定金额' },
                            { value: 'percent', label: '按百分比' },
                            { value: 'none', label: '不另收费' },
                          ]}
                          onChange={(v) => updateFee(i, { mode: v, amount: v === 'none' ? 0 : f.amount })}
                        />
                        {/* 1.5.3：InputNumber 的 addonBefore 已弃用（控制台告警），改 Space.Compact；
                            百分比模式不要货币前缀，只留 suffix 的 %。 */}
                        <Space.Compact size="small" style={{ width: 132 }}>
                          {f.mode !== 'percent' ? <Space.Addon>¥</Space.Addon> : null}
                          <InputNumber
                            size="small"
                            style={{ width: '100%' }}
                            value={f.amount}
                            disabled={!editable || f.mode === 'none'}
                            min={0}
                            max={f.mode === 'percent' ? 100 : 99999999.99}
                            precision={2}
                            suffix={f.mode === 'percent' ? '%' : ''}
                            onChange={(v) => updateFee(i, { amount: Number(v) || 0 })}
                          />
                        </Space.Compact>
                        {f.mode === 'percent' ? (
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            计费基数 ¥{preview ? money(centsToYuan(preview.totals.deviceSubtotalCents)) : '—'}（设备小计）→ 本项 ¥
                            {preview?.fees[i] ? money(centsToYuan(preview.fees[i].amountCents)) : '—'}
                          </Text>
                        ) : null}
                        <Popconfirm title="删除这条费用？" onConfirm={() => removeFee(i)}>
                          <Button size="small" type="text" danger disabled={!editable} icon={<DeleteOutlined />} aria-label={`删除费用 ${f.name || '未命名'}`} />
                        </Popconfirm>
                      </div>
                    ))}
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      费用不参与返利计提（返点按进货额算，服务费没有进货额）；毛利已含费用。
                    </Text>
                  </div>
                )}
              </div>

              {/* 汇总卡：对外报价、成本、毛利、三级返利测算 */}
              <div
                style={{
                  marginTop: 14,
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                  gap: 10,
                }}
              >
                {[
                  { label: `对外报价合计（${mode === 'retail' ? '指导价' : '工程价'}）`, value: preview ? `¥${money(centsToYuan(preview.totals.deviceSubtotalCents))}` : '—', strong: true },
                  ...(preview && preview.totals.feeTotalCents > 0 ? [{ label: '服务及其他费用', value: `¥${money(centsToYuan(preview.totals.feeTotalCents))}` }] : []),
                  { label: '报价总计（含费用）', value: preview ? `¥${money(centsToYuan(preview.totals.grandTotalCents))}` : '—', strong: true },
                  { label: `设备 ${preview?.totals.deviceCount ?? 0} 件 · 经销成本`, value: preview ? `¥${money(centsToYuan(preview.totals.costTotalCents))}` : '—' },
                  { label: '预估毛利（含费用）', value: preview ? `¥${money(centsToYuan(preview.totals.profitCents))}` : '—' },
                  { label: '一级返利（进货额计提）', value: preview ? `¥${money(centsToYuan(preview.totals.rebateL1Cents))}` : '—' },
                  { label: '二级返利（进货额计提）', value: preview ? `¥${money(centsToYuan(preview.totals.rebateL2Cents))}` : '—' },
                  { label: '设计师返利（成交额计提）', value: preview ? `¥${money(centsToYuan(preview.totals.rebateDesignerCents))}` : '—' },
                ].map((c) => (
                  <div key={c.label} style={{ border: `1px solid ${token.colorBorderSecondary}`, borderRadius: 10, padding: '10px 12px' }}>
                    <div style={{ fontSize: 12, color: token.colorTextSecondary, marginBottom: 4 }}>
                      {c.label}{previewBusy ? '（计算中）' : ''}
                    </div>
                    <Text strong style={{ fontSize: c.strong ? 18 : 15 }}>{c.value}</Text>
                  </div>
                ))}
              </div>
              {previewError ? (
                <Text type="danger" style={{ fontSize: 12, display: 'block', marginTop: 10 }}>
                  试算失败：{previewError}
                </Text>
              ) : null}
              <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 10 }}>
                返利口径：一级/二级返点按经销进货额计提，设计师返点按对外成交额计提；比例在「产品中心 → 编辑产品」维护，单价由部署者配置，平台不预设商业定价。
              </Text>
              <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 4 }}>
                本页所有金额（含每行小计、费用金额、合计）都由服务端按分计算后返回，页面只做显示换算：保存、导出、客户分享页三处看到的是同一份口径。
              </Text>
              <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 4 }}>
                房间分组、排序、户型图标注与逐项单价保存在服务端单据上；按住 <HolderOutlined /> 拖动可排序（触屏同样可用，窄屏另有上移/下移按钮）。户型图（含标注）可在本页另存 PNG，报价单文件由服务端导出。
              </Text>
            </>
          )}
        </Card>
      </div>

      {/* 新增自定义房间：只是先建一个空分组，把行的房间填成同名即可归入 */}
      <Modal
        title="新增自定义房间分组"
        open={roomModalOpen}
        onCancel={() => { setRoomModalOpen(false); setNewRoomDraft(''); }}
        onOk={saveRoom}
        okText="新增"
        cancelText="取消"
        width={isNarrow ? '92vw' : 420}
        destroyOnHidden
      >
        <Input
          value={newRoomDraft}
          onChange={(e) => setNewRoomDraft(e.target.value)}
          onPressEnter={saveRoom}
          placeholder="房间名（如：主卧 / 客厅 / 阳台）"
          maxLength={12}
          autoFocus
        />
      </Modal>

      {/* 户型图房间标注：拖标签定位置，标签与报价行靠房间名联动 */}
      <Modal
        title="户型图房间标注"
        open={view.planOpen}
        onCancel={() => dispatch({ type: 'planOpen', open: false })}
        footer={null}
        width={isNarrow ? '96vw' : 960}
        destroyOnHidden
      >
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 460px', minWidth: 260 }}>
            <Space wrap size={8} style={{ marginBottom: 8 }}>
              <Button size="small" icon={<PictureOutlined />} loading={planBusy} onClick={() => planInput.current?.click()}>
                {view.planImage ? '更换户型图' : '上传户型图'}
              </Button>
              <Button size="small" icon={<PlusOutlined />} disabled={!view.planImage} onClick={addLabel}>新增标签</Button>
              <Button size="small" icon={<DownloadOutlined />} disabled={!view.labels.length} onClick={() => void exportPlanPng()}>
                导出 PNG
              </Button>
              <Text type="secondary" style={{ fontSize: 12 }}>按住标签拖动即可挪位置，坐标按图归一化，缩放不跑位</Text>
            </Space>
            {view.planImage ? (
              <div
                ref={stageBox}
                style={{
                  position: 'relative',
                  lineHeight: 0,
                  border: `1px solid ${token.colorBorderSecondary}`,
                  borderRadius: 8,
                  overflow: 'hidden',
                  touchAction: 'none',
                  userSelect: 'none',
                }}
              >
                <img src={view.planImage} alt="户型图" draggable={false} style={{ width: '100%', display: 'block' }} />
                {view.labels.map((l) => (
                  <div
                    key={l.id}
                    onPointerDown={(e) => startLabelDrag(e, l.id)}
                    onClick={() => { if (!labelDragged.current) pickRoom(l.room); }}
                    style={{
                      position: 'absolute',
                      left: `${l.x * 100}%`,
                      top: `${l.y * 100}%`,
                      transform: 'translate(-50%, -50%)',
                      padding: '2px 10px',
                      borderRadius: 999,
                      fontSize: 12,
                      lineHeight: 1.7,
                      whiteSpace: 'nowrap',
                      cursor: 'grab',
                      touchAction: 'none',
                      background: view.activeRoom === l.room ? token.colorPrimary : FIXED_COLOR.modalScrimWarm,
                      color: FIXED_COLOR.onDark,
                      border: `1px solid ${view.activeRoom === l.room ? token.colorPrimary : whiteAlpha(0.4)}`,
                    }}
                  >
                    {l.room}
                  </div>
                ))}
                {/* 还没落标签的房间：虚线占位，点一下就在图上补一个标签 */}
                {unannotated.length ? (
                  <div style={{ position: 'absolute', left: 6, right: 6, bottom: 6, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {unannotated.map((r) => (
                      <Tag
                        key={r}
                        style={{ marginInlineEnd: 0, cursor: 'pointer', borderStyle: 'dashed', background: whiteAlpha(0.85) }}
                        onClick={() => addLabelFor(r)}
                      >
                        ＋ {r}（该房间尚未在图上标注）
                      </Tag>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="先上传户型平面图，再把房间标签拖到对应位置" />
            )}
          </div>
          <div style={{ flex: '0 1 250px', minWidth: 200 }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              房间名在报价行、图上标签、导出附表三处同名联动：改这里会同步改掉该房间所有报价行与已有标签。
            </Text>
            <Space orientation="vertical" size={6} style={{ width: '100%', marginTop: 8, maxHeight: '54vh', overflowY: 'auto' }}>
              {roomSequence.length ? roomSequence.map((r) => {
                const label = view.labels.find((l) => l.room === r);
                return (
                  <div
                    key={r}
                    style={{
                      display: 'flex',
                      gap: 6,
                      alignItems: 'center',
                      padding: '4px 6px',
                      borderRadius: 8,
                      background: view.activeRoom === r ? token.colorPrimaryBg : undefined,
                    }}
                  >
                    <Input
                      key={`${r}-${label?.id ?? ''}`}
                      defaultValue={r}
                      size="small"
                      maxLength={12}
                      style={{ flex: 1, fontSize: 12 }}
                      onPressEnter={(e) => renameRoom(r, (e.target as HTMLInputElement).value)}
                      onBlur={(e) => renameRoom(r, e.target.value)}
                    />
                    {label ? (
                      <Tooltip title={`图上坐标 ${label.x.toFixed(2)}, ${label.y.toFixed(2)}`}>
                        <Tag style={{ marginInlineEnd: 0, cursor: 'pointer' }} onClick={() => pickRoom(r)}>已标注</Tag>
                      </Tooltip>
                    ) : (
                      <Tooltip title="该房间尚未在图上标注">
                        <Tag style={{ marginInlineEnd: 0, borderStyle: 'dashed' }}>未标注</Tag>
                      </Tooltip>
                    )}
                    <Button
                      size="small"
                      type="text"
                      icon={<DeleteOutlined />}
                      disabled={!label}
                      onClick={() => dispatch({ type: 'dropLabel', id: label?.id ?? '' })}
                    />
                  </div>
                );
              }) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="先在报价行填房间名" />}
            </Space>
          </div>
        </div>
      </Modal>

      {/* 换规格：列出同 family 全部变体，点击替换当前行的产品 */}
      <Modal
        title={`换规格 · ${variantLine ? variantMeta(variantLine.product.name).base : ''}`}
        open={!!variantLine}
        onCancel={() => setVariantLineId(null)}
        footer={null}
        width={isNarrow ? '92vw' : 520}
        destroyOnHidden
      >
        <Text type="secondary" style={{ fontSize: 12 }}>选择规格替换本行产品，数量与房间保持不变</Text>
        <Space orientation="vertical" size={6} style={{ width: '100%', marginTop: 8, maxHeight: '46vh', overflowY: 'auto' }}>
          {(variantLine ? variantFamily(groups, variantLine.product) : []).map((p) => {
            const current = variantLine?.product.id === p.id;
            return (
              <Button
                key={p.id}
                block
                onClick={() => switchVariant(p)}
                style={{
                  height: 'auto',
                  padding: '8px 10px',
                  whiteSpace: 'normal',
                  textAlign: 'left',
                  background: current ? token.colorPrimaryBg : undefined,
                  borderColor: current ? token.colorPrimary : undefined,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ fontWeight: 600, fontSize: 12 }}>{p.name}</span>
                  <span style={{ fontSize: 12, flexShrink: 0 }}>¥{sellPrice(p, mode)}/{unitLabel(p)}</span>
                </div>
                <div style={{ fontSize: 12, opacity: 0.65 }}>
                  {[p.spec, p.sku ? `SKU ${p.sku}` : '', current ? '当前规格' : ''].filter(Boolean).join(' · ')}
                </div>
              </Button>
            );
          })}
        </Space>
      </Modal>

      {/* 逐项单价覆盖：显示参考价区间，只填本次谈定价 */}
      <Modal
        title={`改单价 · ${priceLine?.product.name ?? ''}`}
        open={!!priceLine}
        onCancel={() => setPriceLineId(null)}
        onOk={savePrice}
        okText="应用"
        cancelText="取消"
        width={isNarrow ? '92vw' : 440}
        destroyOnHidden
      >
        {priceLine ? (
          <Space orientation="vertical" size={10} style={{ width: '100%' }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              参考价区间 ¥{priceLine.product.priceMin} ~ ¥{priceLine.product.priceMax}；当前
              {mode === 'retail' ? '指导价' : '工程价'} ¥
              {previewByLine.get(priceLine) ? money(centsToYuan(previewByLine.get(priceLine)!.listUnitPriceCents)) : sellPrice(priceLine.product, mode)}，
              经销成本 ¥{previewByLine.get(priceLine) ? money(centsToYuan(previewByLine.get(priceLine)!.costUnitPriceCents)) : costPrice(priceLine.product)}。
            </Text>
            {/* 1.5.3：addonBefore 弃用 → Space.Compact（货币前缀作为 Addon） */}
            <Space.Compact style={{ width: '100%' }}>
              <Space.Addon>¥</Space.Addon>
              <InputNumber
                value={priceDraft}
                onChange={(v) => setPriceDraft(v == null ? null : Number(v))}
                min={0}
                precision={2}
                step={10}
                placeholder={`本次单价，留空则按标准价 ¥${previewByLine.get(priceLine) ? money(centsToYuan(previewByLine.get(priceLine)!.listUnitPriceCents)) : sellPrice(priceLine.product, mode)}`}
                style={{ width: '100%' }}
              />
            </Space.Compact>
            <Text type="secondary" style={{ fontSize: 12 }}>逐项单价只写进这张报价单，不改产品库标准价。</Text>
          </Space>
        ) : null}
      </Modal>

      {/* 历史报价单：载入继续改、看状态；删除与作废在单据里单独操作（1.5.6：筛选栏 + 游标翻页） */}
      <Modal
        title="历史报价单"
        open={historyOpen}
        onCancel={() => setHistoryOpen(false)}
        footer={null}
        width={isNarrow ? '94vw' : 1180}
        destroyOnHidden
      >
        <Space orientation="vertical" size={12} style={{ width: '100%' }}>
          <ListFilterBar
            filters={quoteFilters}
            onPatch={patchQuoteFilters}
            onReset={resetQuoteFilters}
            total={historyTotal}
            // 与后端关键字口径一致：只搜单号 / 项目 / 客户名（1.6.3 补客户名）
            searchPlaceholder="搜索单号 / 项目 / 客户"
            // 成员选项不置顶「我」：历史弹窗可能被别人把链接打开，置顶的「我」会让人误选
            members={quoteMembers}
            loading={historyLoading}
            extra={(
              <Select
                allowClear
                placeholder="全部状态"
                style={{ width: 150 }}
                value={quoteStatus || undefined}
                onChange={(v) => setQuoteStatus(v ?? '')}
                options={Object.entries(QUOTE_STATUS_TEXT).map(([value, label]) => ({ value, label }))}
              />
            )}
          />
          <Table<QuoteListRow>
            size="small"
            rowKey="id"
            loading={historyLoading}
            dataSource={historyRows}
            // 分页交给下面的游标按钮：表格自带的页码会假装能跳页
            pagination={false}
            // 项目列给固定宽度 + 横向滚动（1.6.2）：980 宽时它被挤到只剩几十像素，
            // 中文按字换行变成「一 字 一 行」。加宽弹窗到 1180 并给「项目」260，
            // 1024 视口下走横向滚动，至少不会竖排。
            scroll={{ x: 1180 }}
            locale={{
              // 「本来没有」与「筛完没有」分开说，否则用户会以为报价单都丢了
              emptyText: quoteFilterCount > 0 || quoteStatus
                ? '没有符合筛选条件的报价单'
                : '还没有保存过报价单',
            }}
            columns={[
              { title: '单号', dataIndex: 'quoteNo', width: 150, render: (v: string) => <Text style={{ fontSize: 12 }}>{v}</Text> },
              { title: '项目', dataIndex: 'title', width: 260, ellipsis: true, render: (v: string) => v || <Text type="secondary">未命名</Text> },
              { title: '客户', dataIndex: 'customerName', width: 120, render: (v: string) => v || '—' },
              { title: '状态', dataIndex: 'status', width: 96, render: (v: string) => <Tag color={QUOTE_STATUS_COLOR[v] ?? 'default'}>{QUOTE_STATUS_TEXT[v] ?? v}</Tag> },
              {
                title: '报价总计', dataIndex: 'grandTotalCents', width: 120, align: 'right',
                render: (v: number) => <Text strong>¥{formatYuan(v)}</Text>,
              },
              { title: '设备', dataIndex: 'deviceCount', width: 72, align: 'right', render: (v: number) => `${v} 件` },
              {
                title: '创建人', dataIndex: 'createdById', width: 110,
                render: (v: string | null) => {
                  const name = v ? quoteMembers.find((m) => m.value === v)?.label : null;
                  return name ? <Text>{name}</Text> : <Text type="secondary">—</Text>;
                },
              },
              { title: '更新时间', dataIndex: 'updatedAt', width: 150, render: (v: string) => <Text type="secondary" style={{ fontSize: 12 }}>{formatTime(v, 'ymd-hm')}</Text> },
              {
                title: '操作', width: 84, fixed: 'right',
                render: (_, r) => <Button size="small" type="link" loading={busy} onClick={() => void loadQuote(r.id)}>载入</Button>,
              },
            ]}
          />
          <Space size={10} style={{ width: '100%', justifyContent: 'flex-end' }}>
            <Text type="secondary" style={{ fontSize: 12 }}>第 {cursorIndex + 1} 页</Text>
            <Button size="small" disabled={cursorIndex === 0 || historyLoading} onClick={historyPrev}>上一页</Button>
            <Button size="small" disabled={!nextCursor || historyLoading} onClick={historyNext}>下一页</Button>
          </Space>
        </Space>
      </Modal>

      {/* 作废：原因必填，作废后客户手里的链接立即失效 */}
      <Modal
        title="作废报价单"
        open={voidOpen}
        onCancel={() => setVoidOpen(false)}
        onOk={async () => {
          const reason = voidReason.trim();
          if (!reason) {
            message.warning('请填写作废原因，作废后要能对账说清楚');
            return;
          }
          setVoidOpen(false);
          setVoidReason('');
          await act('void', { reason }, '已作废，客户手里的链接已失效');
        }}
        okText="确认作废"
        okButtonProps={{ danger: true }}
        cancelText="取消"
        destroyOnHidden
      >
        <Space orientation="vertical" size={8} style={{ width: '100%' }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            作废后这张单不能再修改，已发出的客户链接会立即打不开（客户页显示「已作废」）。
          </Text>
          <Input.TextArea
            value={voidReason}
            onChange={(e) => setVoidReason(e.target.value)}
            rows={3}
            maxLength={200}
            showCount
            placeholder="例如：客户改选其他方案"
          />
        </Space>
      </Modal>

      {/* A4 报价单预览：所见即所印，打印时只输出这张纸 */}
      <Modal
        open={docOpen}
        onCancel={() => setDocOpen(false)}
        footer={null}
        width={900}
        wrapClassName="quote-doc-modal"
        title={null}
        styles={{ body: { padding: 12, background: token.colorFillQuaternary } }}
      >
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
          <Button icon={<DownloadOutlined />} onClick={() => printQuoteDocument()}>打印 / 导出 PDF</Button>
          <Button onClick={() => setDocOpen(false)}>关闭</Button>
        </div>
        {docData ? (
          <div className="quote-doc-viewport">
            <QuoteDocument data={docData} />
          </div>
        ) : null}
      </Modal>

      {/*
        A4 打印 portal：放在 body 下、脱离 position: fixed 的弹窗，
        打印时由 styles.css 只保留这一份并交给浏览器正常分页。
        仅预览态渲染，避免屏幕 DOM 里多一份重复内容。
      */}
      {docOpen && docData
        ? createPortal(
            <div className="quote-print-root">
              <QuoteDocument data={docData} flatRooms />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
