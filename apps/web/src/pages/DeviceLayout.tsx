import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { App as AntApp, Button, Card, Empty, Grid, Input, InputNumber, Modal, Segmented, Slider, Space, Spin, Switch, Tag, Tooltip, Typography, Upload, theme } from 'antd';
import { api, fileUrl } from '../lib/api';
import { loadCategoryDict } from '../lib/categoryStore';
import { compressImage } from '../lib/compress';
import { downloadBlob } from '../lib/download';
import { catMeta, compositePoints, compositeHeatmap, compositeLightPlan, enhanceFloorplan, loadImage, COMPOSITE_WIDTH } from '../lib/pointOverlay';
import {
  compositeWifiPlan,
  computeSignalField,
  coverageRadiusMeters,
  detectWalls,
  distanceToSeg,
  drawHeatmap,
  drawMeterGrid,
  drawSignalRings,
  drawWalls,
  fieldGrid,
  freeAttenPerMeter,
  measureCoverageStats,
  pixelsPerMeter,
  rasterizeWalls,
  toGray,
} from '../lib/signalHeatmap';
import type { SignalSource, WallSeg } from '../lib/signalHeatmap';
import { productIconSvg, ICON_SIZE } from '../lib/product-icons';
import { PageHeader } from '../components/PageHeader';
import { ProjectContextTag } from '../components/ProjectContextTag';
import { ProjectStageBar } from '../components/ProjectStageBar';
import { FIXED_COLOR, WIFI_TIER_COLORS, blackAlpha, pageContainerStyle, whiteAlpha } from '../theme/tokens';
import { PAGE_TITLES } from '../data/pageTitles';

const { Text } = Typography;

/** 编辑器模式：设备点位（全量）/ 灯光点位 / WiFi 信号源 */
type Mode = 'device' | 'light' | 'wifi';
const MODE_CATS: Record<Mode, string[] | null> = {
  device: null,
  light: ['light'],
  wifi: ['gateway', 'network'],
};
const MODE_LABEL: Record<Mode, string> = { device: '设备点位布局', light: '灯光点位效果图', wifi: 'WiFi 信号热力图' };

/** WiFi 热力模型常量：每格自由空间衰减（<1，越远越弱）、墙厚（米，仅影响栅格化宽度与线宽） */
const WIFI_FREE_ATTEN = 0.996;
const WIFI_WALL_M = 0.12;

/**
 * 设备点位布置编辑器（百宝箱核心工具 + 方案空间动线页数据源）：
 * 上传户型图 → 产品库点选布点 → 拖拽微调 → 导出标注图纸 PNG + 设备清单 CSV → 可挂接到方案。
 * 点位坐标归一化 0-1，跨分辨率稳定；导出用 canvas 合成（与预览同一份数据）。
 */

interface Product {
  /** 产品级图标 key（同品类下不同产品用不同图标） */
  iconKey?: string;
  id: string;
  name: string;
  category: string;
  priceMin: number;
  priceMax: number;
  perRoom: string;
  brand?: string;
  model?: string;
  unit?: string;
  imageUrl?: string;
  tenantId?: string | null;
}

interface LayoutPoint {
  id: string;
  productId: string;
  name: string;
  category: string;
  /** 产品主图相对路径（有图点位显示产品照片） */
  iconUrl?: string;
  iconKey?: string;
  /** 所属房间名：点位清单与交付页按它与图上的编号对应 */
  room?: string;
  x: number;
  y: number;
}

/** 户型图里识别出的房间（归一化矩形，原点左上） */
interface DetectRoom {
  name: string;
  box: [number, number, number, number];
}

let pointSeq = 0;
const nextPointId = (): string => `p${Date.now().toString(36)}${(pointSeq += 1)}`;

/** 导出标注图纸：按模式选择合成函数 */
async function exportAnnotatedPng(baseSrc: string, points: LayoutPoint[], title: string, mode: Mode): Promise<void> {
  const fn = mode === 'wifi' ? compositeHeatmap : mode === 'light' ? compositeLightPlan : compositePoints;
  const suffix = mode === 'wifi' ? 'WiFi热力图' : mode === 'light' ? '灯光点位图' : '点位图';
  const dataUrl = await fn(baseSrc, points, COMPOSITE_WIDTH);
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  downloadBlob(blob, `${title || '设备点位图'}-${suffix}.png`);
}

/** 导出设备清单 CSV（BOM 兼容 Excel） */
function exportBomCsv(points: LayoutPoint[], products: Product[], title: string): void {
  const byId = new Map(products.map((p) => [p.id, p]));
  const agg = new Map<string, { name: string; category: string; qty: number; min: number; max: number }>();
  for (const p of points) {
    const prod = byId.get(p.productId);
    const key = p.productId;
    const cur = agg.get(key) ?? { name: p.name, category: catMeta(p.category).label, qty: 0, min: prod?.priceMin ?? 0, max: prod?.priceMax ?? 0 };
    cur.qty += 1;
    agg.set(key, cur);
  }
  const rows = [...agg.values()].sort((a, b) => a.category.localeCompare(b.category, 'zh') || b.qty - a.qty);
  const total = rows.reduce((s, r) => s + r.qty, 0);
  const esc = (v: string | number): string => `"${String(v).replace(/"/g, '""')}"`;
  const csv = [
    [esc('设备清单'), esc(title || ''), esc(''), esc('')],
    [esc('品类'), esc('产品名称'), esc('数量'), esc('参考价区间(元)')],
    ...rows.map((r) => [esc(r.category), esc(r.name), r.qty, esc(`${r.min}-${r.max}`)]),
    [esc('合计'), esc(''), total, esc('')],
    [esc('说明'), esc('参考价仅为演示口径，实际报价以门店方案师现场确认为准'), esc(''), esc('')],
  ].join('\n');
  downloadBlob(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' }), `${title || '设备清单'}-清单.csv`);
}

export function DeviceLayout(): ReactNode {
  const { message } = AntApp.useApp();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const planId = params.get('planId') ?? '';
  /** 关联接单 id：从方案/项目工作区带过来，用于顶部阶段条跨页常驻 */
  const orderId = params.get('orderId') ?? undefined;
  /** 关联项目（1.7.10）：从项目工作区「点位布局」带过来，保存图纸时透传给后端 */
  const projectId = params.get('projectId') ?? undefined;
  const screens = Grid.useBreakpoint();
  const isWide = screens.xl ?? false;

  const [products, setProducts] = useState<Product[]>([]);
  const [mode, setMode] = useState<Mode>((params.get('mode') as Mode) || 'device');
  const [assetId, setAssetId] = useState('');
  const [imgSrc, setImgSrc] = useState('');
  const [points, setPoints] = useState<LayoutPoint[]>([]);
  /** AI 识别出的房间矩形（画在底图上，便于核对点位是否落在正确房间） */
  const [rooms, setRooms] = useState<DetectRoom[]>([]);
  /** AI 识别布点进行中（与墙体识别分开，两个是不同任务） */
  const [aiDetecting, setAiDetecting] = useState(false);
  const [pending, setPending] = useState<Product | null>(null);
  const [selected, setSelected] = useState('');
  const [title, setTitle] = useState(planId ? '方案户型点位图' : '未命名点位图');
  const [uploading, setUploading] = useState(false);
  // 等轴测预览：只读的演示视角。编辑态永远是平面视角 ——
  // 倾斜/透视之后屏幕坐标与图坐标不再线性对应，在那种视角下拖点位必然错位。
  const [isoView, setIsoView] = useState(false);
  // 本次会话已保存的图纸：同一张底图再保存时走 PATCH，避免每点一次就多一条重复记录
  const layoutRef = useRef<{ id: string; assetId: string } | null>(null);
  const [beautifying, setBeautifying] = useState(false);
  const [saving, setSaving] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: string } | null>(null);
  /** WiFi 叠加层画布（热力 + 墙线 + 网格 + 等值环），仅 wifi 模式挂载 */
  const wifiCanvasRef = useRef<HTMLCanvasElement>(null);
  const wallDragRef = useRef<{ kind: 'end'; index: number; end: 1 | 2 } | { kind: 'new'; x1: number; y1: number } | null>(null);

  /* ---------- WiFi 模式专属状态（device / light 模式完全不读这些字段） ---------- */
  const [walls, setWalls] = useState<WallSeg[]>([]);
  const [draftWall, setDraftWall] = useState<WallSeg | null>(null);
  const [wallTool, setWallTool] = useState<'select' | 'add'>('select');
  const [selWall, setSelWall] = useState<number | null>(null);
  const [planW, setPlanW] = useState(10);
  const [planH, setPlanH] = useState(8);
  /** 用户是否手动改过图纸尺寸：改过后不再按底图长宽比自动推算（用 ref，避免在 setState 更新函数里做副作用） */
  const sizeManualRef = useRef(false);
  const [wallAtten, setWallAtten] = useState(0.62);
  const [sigThreshold, setSigThreshold] = useState(0.18);
  const [showGrid, setShowGrid] = useState(false);
  const [showRings, setShowRings] = useState(false);
  /** 热力叠加透明度；值越低越能看清底图 */
  const [heatAlpha, setHeatAlpha] = useState(0.62);
  const [guideOpen, setGuideOpen] = useState(false);
  const [powers, setPowers] = useState<Record<string, number>>({});
  const [detecting, setDetecting] = useState(false);
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);

  const [dictReady, setDictReady] = useState(false);

  useEffect(() => {
    void loadCategoryDict().then(() => setDictReady(true));
    api<Product[]>('/api/products').then(setProducts).catch((e) => message.error((e as Error).message));
  }, [message]);

  /**
   * 从方案进入时回载已有点位与底图（点位要反复改，这是「改完能接着改」的前提）。
   *
   * 之前的缺口：带着 planId 进来是**空白画布** —— 底图不加载、已有点位不加载，
   * 改点位只能从零重画一遍。点位是会反复改的（施工完挪个位置、换个型号），
   * 所以这里必须把方案的现状读回来。
   *
   * 只回载，不覆盖用户刚做的操作：planLoadedRef 保证同一 planId 只载入一次。
   */
  const planLoadedRef = useRef('');
  useEffect(() => {
    if (!planId || planLoadedRef.current === planId) return;
    planLoadedRef.current = planId;
    let cancelled = false;
    (async () => {
      try {
        const p = await api<{
          title?: string;
          floorplanAssetId?: string | null;
          layoutPoints?: (Partial<LayoutPoint> & { x: number; y: number })[] | null;
        }>(`/api/plans/${planId}`);
        if (cancelled) return;
        if (p.layoutPoints?.length) {
          setPoints(p.layoutPoints.map((pt, i) => ({
            id: `loaded-${i}`,
            productId: pt.productId ?? '',
            name: pt.name ?? '设备',
            category: pt.category ?? '',
            iconUrl: pt.iconUrl,
            iconKey: pt.iconKey,
            room: pt.room,
            x: pt.x,
            y: pt.y,
          })));
        }
        if (p.floorplanAssetId) {
          setAssetId(p.floorplanAssetId);
          const url = fileUrl(`/api/media/assets/${p.floorplanAssetId}/file`);
          loadImage(url)
            .then((img) => {
              if (cancelled) return;
              setImgSrc(url);
              setImgSize({ w: img.width, h: img.height });
            })
            .catch(() => {
              if (!cancelled) message.warning('方案的户型图读取失败，请重新上传');
            });
        }
        if (p.title) setTitle(`${p.title} 户型点位图`);
        const n = p.layoutPoints?.length ?? 0;
        if (n) message.info(`已载入方案的 ${n} 个点位，可直接拖拽修改`);
      } catch (e) {
        if (!cancelled) message.error((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [planId, message]);

  const grouped = useMemo(() => {
    const cats = MODE_CATS[mode];
    const map = new Map<string, Product[]>();
    for (const p of products) {
      if (cats && !cats.includes(p.category)) continue;
      const list = map.get(p.category) ?? [];
      list.push(p);
      map.set(p.category, list);
    }
    return [...map.entries()];
  }, [products, mode, dictReady]);

  const onUpload = useCallback(async (file: File) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      message.warning('仅支持 JPG / PNG / WebP 户型图');
      return false;
    }
    setUploading(true);
    try {
      const compressed = await compressImage(file);
      const fd = new FormData();
      fd.append('file', compressed);
      fd.append('title', file.name.replace(/\.[^.]+$/, '').slice(0, 60));
      const res = await api<{ id: string; url: string }>('/api/media/uploads', { method: 'POST', body: fd });
      setAssetId(res.id);
      setImgSrc(fileUrl(res.url));
      setPoints([]);
      setRooms([]);
      setWalls([]);
      setSelWall(null);
      message.success('户型图已上传，点击右侧产品后在图上布点');
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setUploading(false);
    }
    return false;
  }, [message]);

  /** 美化当前底图：确定性增强（白底/对比度，户型不变）后重新入库替换，归一化点位不受影响 */
  const beautify = useCallback(async () => {
    if (!imgSrc) return;
    setBeautifying(true);
    try {
      const dataUrl = await enhanceFloorplan(imgSrc);
      const blob = await (await fetch(dataUrl)).blob();
      const fd = new FormData();
      fd.append('file', new File([blob], 'beautified-floorplan.png', { type: 'image/png' }));
      fd.append('title', `${title.slice(0, 50)}（美化版）`);
      const res = await api<{ id: string; url: string }>('/api/media/uploads', { method: 'POST', body: fd });
      setAssetId(res.id);
      setImgSrc(fileUrl(res.url));
      message.success('图纸已美化（白底增强，户型保持不变）');
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBeautifying(false);
    }
  }, [imgSrc, title, message]);

  /**
   * AI 识别并布点：读户型图 → 房间矩形 + 设备选型 → 服务端算好落位坐标。
   *
   * 为什么不让模型直接给 24 个点位坐标：相邻房间（主卫/客卫、四个阳台）极易串位，
   * 客户一眼就能看出「这个开关画到隔壁房间去了」。改成「模型只给房间框、
   * 点位由品类规则算」之后，落位是确定性的，且**必然落在正确房间**。
   * 人工仍可拖拽微调——AI 出的是建议稿，不是终稿。
   */
  const runDetect = useCallback(async () => {
    if (!assetId) {
      message.warning('请先上传户型图');
      return;
    }
    setAiDetecting(true);
    try {
      const res = await api<{
        rooms: DetectRoom[];
        points: { productId: string; name: string; category: string; room: string; x: number; y: number }[];
      }>('/api/floorplan/detect', { method: 'POST', body: JSON.stringify({ floorplanAssetId: assetId }) });
      const byId = new Map(products.map((p) => [p.id, p]));
      setRooms(res.rooms ?? []);
      setPoints((res.points ?? []).map((p) => {
        const prod = byId.get(p.productId);
        return {
          id: nextPointId(),
          productId: p.productId,
          name: p.name,
          category: p.category,
          iconUrl: prod?.imageUrl || undefined,
          iconKey: prod?.iconKey || undefined,
          room: p.room,
          x: p.x,
          y: p.y,
        };
      }));
      message.success(`识别到 ${res.rooms?.length ?? 0} 个房间，已布 ${res.points?.length ?? 0} 个点位，可拖拽微调`);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setAiDetecting(false);
    }
  }, [assetId, products, message]);

  const stagePos = useCallback((clientX: number, clientY: number): { x: number; y: number } | null => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return null;
    return {
      x: Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)),
    };
  }, []);

  const onStageClick = useCallback((e: ReactMouseEvent) => {
    if (dragRef.current || wallDragRef.current) return;
    const pos = stagePos(e.clientX, e.clientY);
    if (!pos) return;
    if (pending) {
      setPoints((prev) => [...prev, { id: nextPointId(), productId: pending.id, name: pending.name, category: pending.category, iconUrl: pending.imageUrl || undefined, iconKey: pending.iconKey || undefined, ...pos }]);
      setSelected('');
      return;
    }
    setSelected('');
  }, [pending, stagePos]);

  const onPointerDownPoint = useCallback((e: ReactPointerEvent, id: string) => {
    e.stopPropagation();
    setSelected(id);
    dragRef.current = { id };
    const move = (ev: PointerEvent) => {
      const pos = stagePos(ev.clientX, ev.clientY);
      if (!pos) return;
      setPoints((prev) => prev.map((p) => (p.id === id ? { ...p, ...pos } : p)));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setTimeout(() => { dragRef.current = null; }, 0);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }, [stagePos]);

  /* ================= WiFi 模式：墙体 / 信号场 / 覆盖率 ================= */

  // 底图原始像素尺寸：比例尺与信号网格规模都由它推导
  useEffect(() => {
    if (!imgSrc) {
      setImgSize(null);
      return;
    }
    let alive = true;
    void loadImage(imgSrc)
      .then((img) => {
        if (!alive) return;
        setImgSize({ w: img.naturalWidth, h: img.naturalHeight });
        // 用户没手动改过尺寸时，按底图长宽比推一个图纸高度，避免比例尺与等值环被拉成椭圆
        if (!sizeManualRef.current) {
          const ratio = img.naturalHeight / Math.max(1, img.naturalWidth);
          setPlanH(Math.max(0.5, Math.round(10 * ratio * 100) / 100));
        }
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [imgSrc]);

  const wifiSources = useMemo<SignalSource[]>(
    () => points.map((p) => ({ x: p.x, y: p.y, power: powers[p.id] ?? 1 })),
    [points, powers],
  );

  // 首次进入 WiFi 模式且还没底图时弹一次引导；同一会话不重复打扰
  useEffect(() => {
    if (mode === 'wifi' && !imgSrc) setGuideOpen(true);
  }, [mode, imgSrc]);

  /**
   * 热力图工作台状态持久化（此前缺，刷新页面 = 几分钟的画墙与布点全部白做）。
   *
   * 只存**编辑中的草稿**（墙、设备坐标与功率、尺寸、衰减参数），
   * 不存底图二进制 —— 底图来自用户上传的文件，刷新后重新选即可，
   * 把 base64 塞进 localStorage 很快会撑爆 5MB 配额。
   */
  const WIFI_DRAFT_KEY = 'workspace_wifi_draft_v1';
  useEffect(() => {
    if (mode !== 'wifi') return;
    const t = setTimeout(() => {
      try {
        localStorage.setItem(WIFI_DRAFT_KEY, JSON.stringify({
          walls, points, powers, planW, planH, wallAtten, sigThreshold, heatAlpha, title,
        }));
      } catch {
        // 配额满或隐私模式禁写：不影响主流程，静默跳过
      }
    }, 600);
    return () => clearTimeout(t);
  }, [mode, walls, points, powers, planW, planH, wallAtten, sigThreshold, heatAlpha, title]);

  /** 进入 WiFi 模式时恢复一次草稿；「重新开始」按钮会清掉它 */
  const [wifiRestored, setWifiRestored] = useState(false);
  useEffect(() => {
    if (mode !== 'wifi' || wifiRestored) return;
    setWifiRestored(true);
    try {
      const raw = localStorage.getItem(WIFI_DRAFT_KEY);
      if (!raw) return;
      const d = JSON.parse(raw) as {
        walls?: WallSeg[]; points?: typeof points; powers?: Record<string, number>;
        planW?: number; planH?: number; wallAtten?: number; sigThreshold?: number;
        heatAlpha?: number; title?: string;
      };
      const w = d.walls?.length ?? 0;
      const p = d.points?.length ?? 0;
      if (!w && !p) return;
      if (d.walls) setWalls(d.walls);
      if (d.points) setPoints(d.points);
      if (d.powers) setPowers(d.powers);
      if (d.planW) setPlanW(d.planW);
      if (d.planH) setPlanH(d.planH);
      if (d.wallAtten) setWallAtten(d.wallAtten);
      if (d.sigThreshold) setSigThreshold(d.sigThreshold);
      if (d.heatAlpha) setHeatAlpha(d.heatAlpha);
      if (d.title) setTitle(d.title);
      message.info(`已恢复上次保存的墙体、设备和参数（${w} 段墙 / ${p} 个设备）`);
    } catch {
      // 草稿损坏就直接丢弃，不让坏数据卡住工具
    }
  }, [mode, wifiRestored]);

  /** 信号网格规模：限制总格数，保证拖墙/拖设备时能实时重算 */
  const grid = useMemo(() => (imgSize ? fieldGrid(imgSize.w, imgSize.h) : null), [imgSize]);

  /** 墙衰减信号场：网格洪水填充，遇墙按 wallAtten 逐道衰减 */
  const field = useMemo(() => {
    if (mode !== 'wifi' || !grid || !wifiSources.length) return null;
    return computeSignalField({
      cols: grid.cols,
      rows: grid.rows,
      walls,
      sources: wifiSources,
      wallAtten,
      freeAtten: WIFI_FREE_ATTEN,
      threshold: sigThreshold,
      wallThicknessM: WIFI_WALL_M,
      planWidthM: planW,
    });
  }, [mode, grid, wifiSources, walls, wallAtten, sigThreshold, planW]);

  /** 覆盖率统计：强度 ≥ 阈值的格子占比，墙格不计入图纸面积 */
  const stats = useMemo(() => {
    if (!field || !grid) return null;
    const raster = rasterizeWalls(grid.cols, grid.rows, walls, Math.round((WIFI_WALL_M / Math.max(0.01, planW)) * (grid.cols - 1)));
    return measureCoverageStats(field, grid.cols, grid.rows, {
      threshold: sigThreshold,
      planWidthM: planW,
      planHeightM: planH,
      wallMask: raster.cells,
    });
  }, [field, grid, walls, sigThreshold, planW, planH]);

  /** 理论覆盖半径（米）：空场 / 穿一墙 */
  const radii = useMemo(() => {
    if (!grid) return { free: 0, wall: 0 };
    const perMeter = freeAttenPerMeter(WIFI_FREE_ATTEN, grid.cols, planW);
    return {
      free: coverageRadiusMeters(1, wallAtten, sigThreshold, perMeter, 0),
      wall: coverageRadiusMeters(1, wallAtten, sigThreshold, perMeter, 1),
    };
  }, [grid, planW, wallAtten, sigThreshold]);

  /** 叠加层重绘（rAF 节流：拖墙/拖设备每帧最多画一次） */
  const drawWifiOverlay = useCallback(() => {
    const canvas = wifiCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    const pxPerM = pixelsPerMeter(W, planW);
    if (showGrid) drawMeterGrid(ctx, W, H, pxPerM);
    if (field && grid) drawHeatmap(ctx, field, grid.cols, grid.rows, W, H, 0.6);
    if (showRings) drawSignalRings(ctx, wifiSources, W, H, pxPerM, radii.free, radii.wall);
    drawWalls(ctx, draftWall ? [...walls, draftWall] : walls, W, H, {
      thicknessM: WIFI_WALL_M,
      planWidthM: planW,
      handles: selWall != null ? [selWall] : undefined,
      selected: selWall ?? undefined,
    });
  }, [planW, showGrid, field, grid, showRings, wifiSources, radii, walls, draftWall, selWall]);

  useEffect(() => {
    if (mode !== 'wifi' || !imgSize) return;
    const canvas = wifiCanvasRef.current;
    if (!canvas) return;
    const w = Math.min(1600, imgSize.w);
    const h = Math.max(1, Math.round(w * imgSize.h / imgSize.w));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const raf = requestAnimationFrame(drawWifiOverlay);
    return () => cancelAnimationFrame(raf);
  }, [mode, imgSize, drawWifiOverlay]);

  /** 墙体识别：确定性纯前端 CV（Otsu + 距离变换 + 连通域 + 游程 + 双线合并），不调任何 AI 接口 */
  const runWallDetection = useCallback(async () => {
    if (!imgSrc) return;
    setDetecting(true);
    try {
      await new Promise((r) => { setTimeout(r, 0); });
      const img = await loadImage(imgSrc);
      const aw = 1000;
      const ah = Math.max(1, Math.round(aw * img.naturalHeight / img.naturalWidth));
      const c = document.createElement('canvas');
      c.width = aw;
      c.height = ah;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('当前浏览器不支持画布像素读取');
      ctx.drawImage(img, 0, 0, aw, ah);
      const gray = toGray(ctx.getImageData(0, 0, aw, ah).data, aw, ah);
      const res = detectWalls(gray);
      setWalls(res.segments);
      setSelWall(null);
      if (res.segments.length) {
        message.success(`识别到 ${res.segments.length} 道墙（Otsu 阈值 ${res.threshold}，分离度 ${(res.separation * 100).toFixed(0)}%）。可拖端点改方向、点墙身选中后删除，或用「新增墙」补画`);
      } else {
        message.warning('未识别到墙体：请确认图纸是清晰的深线白底图，或用「新增墙」手动画线');
      }
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setDetecting(false);
    }
  }, [imgSrc, message]);

  /** 叠加层上的墙交互：端点拖拽 / 墙身选中 / 拉出新墙；未命中时不拦截冒泡，交给 stage 正常布点 */
  const onCanvasPointerDown = useCallback((e: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return;
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;

    if (wallTool === 'add') {
      wallDragRef.current = { kind: 'new', x1: px, y1: py };
      setSelWall(null);
      setDraftWall({ x1: px, y1: py, x2: px, y2: py });
      const move = (ev: PointerEvent) => {
        const p = stagePos(ev.clientX, ev.clientY);
        if (p) setDraftWall({ x1: px, y1: py, x2: p.x, y2: p.y });
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        setDraftWall((cur) => {
          if (cur && Math.hypot(cur.x2 - cur.x1, cur.y2 - cur.y1) > 0.01) setWalls((prev) => [...prev, cur]);
          return null;
        });
        setTimeout(() => { wallDragRef.current = null; }, 0);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      return;
    }

    // 端点优先（12px 命中半径），命中即拖拽改方向
    const ep = 12 / rect.width;
    let best: { index: number; end: 1 | 2; d: number } | undefined;
    for (let i = 0; i < walls.length; i += 1) {
      const w = walls[i];
      const d1 = Math.hypot(w.x1 - px, w.y1 - py);
      const d2 = Math.hypot(w.x2 - px, w.y2 - py);
      const d = Math.min(d1, d2);
      if (d < ep && (best === undefined || d < best.d)) best = { index: i, end: d1 <= d2 ? 1 : 2, d };
    }
    const hit = best;
    if (hit) {
      setSelWall(hit.index);
      wallDragRef.current = { kind: 'end', index: hit.index, end: hit.end };
      const move = (ev: PointerEvent) => {
        const p = stagePos(ev.clientX, ev.clientY);
        if (!p) return;
        setWalls((prev) => prev.map((w, i) => (i === hit.index ? (hit.end === 1 ? { ...w, x1: p.x, y1: p.y } : { ...w, x2: p.x, y2: p.y }) : w)));
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        setTimeout(() => { wallDragRef.current = null; }, 0);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      return;
    }

    // 墙身：只选中不拖拽
    const hitSeg = 8 / rect.width;
    const idx = walls.findIndex((w) => distanceToSeg(w, px, py) < hitSeg);
    if (idx >= 0) {
      setSelWall(idx);
      wallDragRef.current = { kind: 'end', index: idx, end: 1 };
      setTimeout(() => { wallDragRef.current = null; }, 0);
      return;
    }
    setSelWall(null);
  }, [wallTool, walls, stagePos]);

  /** 导出带墙体与摘要的热力图 PNG */
  const exportWifiPng = useCallback(async () => {
    if (!imgSrc) return;
    // 保存/导出前的三道校验：
    // 画墙与放网关都是分钟级工作，条件不满足还导出会得到一张空图，
    // 用户只会以为是工具坏了，不会想到是前置条件没满足。
    if (!wifiSources.length) {
      message.warning('请至少添加一个 WiFi 设备（网关 / AP）再导出');
      return;
    }
    if (!walls.length) {
      message.warning('还没识别或补画墙体，墙体直接影响穿墙衰减，建议先画墙再导出');
      return;
    }
    if (!points.some((p) => p.category === 'gateway')) {
      message.warning('尚未放置网关，无法计算信号来源；请从产品库点选网关后再导出');
      return;
    }
    try {
      const dataUrl = await compositeWifiPlan({
        baseSrc: imgSrc,
        title: title || 'WiFi 信号热力图',
        walls,
        sources: wifiSources,
        planWidthM: planW,
        planHeightM: planH,
        wallAtten,
        threshold: sigThreshold,
        freeAtten: WIFI_FREE_ATTEN,
        alpha: heatAlpha,
        showGrid,
        showRings,
        wallThicknessM: WIFI_WALL_M,
        targetW: 1600,
      });
      const blob = await (await fetch(dataUrl)).blob();
      downloadBlob(blob, `${title || 'WiFi热力图'}-WiFi热力图.png`);
      message.success('已导出含墙体、覆盖率摘要与图例的热力图');
    } catch (e) {
      message.error((e as Error).message);
    }
  }, [imgSrc, title, walls, wifiSources, planW, planH, wallAtten, sigThreshold, heatAlpha, showGrid, showRings, message]);

  const saveAndAttach = useCallback(async () => {
    if (!assetId) {
      message.warning('请先上传户型图');
      return;
    }
    if (!points.length) {
      message.warning('还没有任何点位');
      return;
    }
    setSaving(true);
    try {
      const dto = {
        title,
        mediaAssetId: assetId,
        points: points.map(({ productId, name, category, iconUrl, iconKey, room, x, y }) => ({
          productId,
          name,
          category,
          ...(iconUrl ? { iconUrl } : {}),
          ...(iconKey ? { iconKey } : {}),
          ...(room ? { room } : {}),
          x: +x.toFixed(4),
          y: +y.toFixed(4),
        })),
        // 从项目工作区进来时把图纸挂到该项目下；没有 projectId 的旧路径完全不变
        ...(projectId ? { projectId } : {}),
      };
      // 同一张底图重复保存时更新同一条图纸。
      // 原来这里永远 POST：点两次「保存图纸」就多一条重复记录，
      // 之后既分不清哪条是最终版，也没法删干净。
      // 会话内的 id 存在 ref 里；刷新过页面就先去列表里按底图找一遍 ——
      // 否则「跨会话」仍会每次新建一条。
      let reuse = layoutRef.current;
      if (!reuse) {
        try {
          const list = await api<{ id: string; mediaAssetId: string }[]>('/api/layouts');
          const hit = list.find((l) => l.mediaAssetId === assetId);
          if (hit) reuse = { id: hit.id, assetId };
        } catch {
          // 列表拉不到就当没有，退化成新建（不能因为这一步失败挡住保存）
        }
      }
      const saved = reuse && reuse.assetId === assetId
        ? await api<{ id: string }>(`/api/layouts/${reuse.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ title: dto.title, points: dto.points, ...(projectId ? { projectId } : {}) }),
          })
        : await api<{ id: string }>('/api/layouts', { method: 'POST', body: JSON.stringify(dto) });
      if (saved?.id) layoutRef.current = { id: saved.id, assetId };
      if (planId) {
        // 点位是会反复改的：保存后**留在点位板**继续改，而不是跳回方案页 ——
        // 跳回去就断了「改→存→再改」的循环。方案页随时能通过「返回方案」按钮回去。
        await api(`/api/plans/${planId}/floorplan`, { method: 'PATCH', body: JSON.stringify({ floorplanAssetId: assetId, layoutPoints: dto.points }) });
        message.success(`点位已更新到方案（${dto.points.length} 个）· 再点一次「导出 PPT」即可拿到新点位`);
      } else {
        message.success('点位图已保存');
      }
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }, [assetId, points, planId, title, message, navigate]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of points) m.set(p.category, (m.get(p.category) ?? 0) + 1);
    return m;
  }, [points]);

  return (
    <div style={pageContainerStyle}>
      <PageHeader
        // 1.4.4：本页提升为侧栏一级入口后，H1 必须与菜单名一致（原来跟着模式变，
        // 菜单叫「设备布局」而标题叫「灯光点位效果图」，用户会以为点错了）。
        // 当前视图仍写在说明里，切换用的 Segmented 就在右上角。
        title={PAGE_TITLES['/device-layout']}
        description={`当前视图：${MODE_LABEL[mode]}。上传户型平面图，从产品库点选设备布点，拖拽微调位置，导出标注图纸与设备清单${planId ? '，并挂接到当前方案的空间动线页' : ''}。`}
        extra={(
          <Space wrap>
            <ProjectContextTag projectId={projectId} />
            <Segmented
              value={mode}
              onChange={(v) => { setMode(v as Mode); setPending(null); }}
              options={[
                { label: '设备点位', value: 'device' },
                { label: '灯光点位', value: 'light' },
                { label: 'WiFi 热力', value: 'wifi' },
              ]}
            />
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} style={{ width: 220, maxWidth: '100%' }} prefix={<Text type="secondary" style={{ fontSize: 12 }}>图纸名</Text>} />
            {mode === 'wifi' && <Button onClick={() => setGuideOpen(true)}>使用引导</Button>}
            {planId && <Button onClick={() => navigate(`/plan?id=${planId}${orderId ? `&orderId=${orderId}` : ''}`)}>返回方案</Button>}
          </Space>
        )}
      />

      {orderId ? <ProjectStageBar orderId={orderId} /> : null}

      {/* flex:1 + minWidth:0：否则这个 flex 行会退化成内容宽度，宽屏右侧整片留白 */}
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap', flex: 1, minWidth: 0 }}>
        {/* 画布 */}
        <Card
          style={{ flex: '1 1 560px', minWidth: 240 }}
          styles={{ body: { padding: 16 } }}
          title={
            <Space>
              <Upload accept="image/jpeg,image/png,image/webp" showUploadList={false} beforeUpload={onUpload}>
                <Button type="primary" ghost loading={uploading} size="small">上传户型图</Button>
              </Upload>
              {imgSrc && (
                <>
                  <Button size="small" loading={beautifying} onClick={() => void beautify()}>美化图纸</Button>
                  {mode === 'device' && (
                    <Button size="small" type="primary" ghost loading={aiDetecting} onClick={() => void runDetect()}>AI 识别布点</Button>
                  )}
                  {mode === 'wifi' ? (
                    <Button size="small" onClick={() => void exportWifiPng()}>导出热力图 PNG</Button>
                  ) : (
                    <Button size="small" onClick={() => void exportAnnotatedPng(imgSrc, points, title, mode)}>导出标注图纸 PNG</Button>
                  )}
                  {mode === 'device' && <Button size="small" onClick={() => exportBomCsv(points, products, title)}>导出设备清单 CSV</Button>}
                  {mode === 'device' && <Button size="small" onClick={() => setIsoView(true)}>等轴测预览</Button>}
                  {mode === 'device' && <Button size="small" type="primary" loading={saving} onClick={() => void saveAndAttach()}>{planId ? '保存并挂接方案' : '保存图纸'}</Button>}
                </>
              )}
            </Space>
          }
          extra={<Text type="secondary" style={{ fontSize: 12 }}>{pending ? `布点中：${pending.name}（点击画布放置，Esc 取消）` : `已布 ${points.length} 个点位`}</Text>}
        >
          {!imgSrc ? (
            <Spin spinning={uploading}>
              <Empty description={<span>上传客户户型平面图开始布点<br /><Text type="secondary" style={{ fontSize: 12 }}>支持 JPG / PNG / WebP，10MB 内</Text></span>} style={{ padding: '64px 0' }} />
            </Spin>
          ) : (
            <div
              ref={stageRef}
              onClick={onStageClick}
              onKeyDown={(e) => { if (e.key === 'Escape') setPending(null); }}
              tabIndex={0}
              style={{ position: 'relative', cursor: pending ? 'crosshair' : 'default', userSelect: 'none', outline: 'none', borderRadius: 8, overflow: 'hidden' }}
            >
              <img src={imgSrc} alt="户型平面图" draggable={false} style={{ display: 'block', width: '100%' }} />
              {/* 房间框：AI 识别出的房间区域，画出来让方案师一眼核对点位有没有落错房间 */}
              {rooms.map((r) => (
                <div
                  key={r.name}
                  style={{
                    position: 'absolute',
                    left: `${r.box[0] * 100}%`,
                    top: `${r.box[1] * 100}%`,
                    width: `${(r.box[2] - r.box[0]) * 100}%`,
                    height: `${(r.box[3] - r.box[1]) * 100}%`,
                    border: `1px dashed ${token.colorPrimary}`,
                    background: token.colorPrimaryBg,
                    boxSizing: 'border-box',
                    pointerEvents: 'none',
                    zIndex: 1,
                  }}
                >
                  <span style={{ position: 'absolute', left: 2, top: 2, fontSize: 12, lineHeight: '15px', color: token.colorPrimary, background: token.colorBgContainer, padding: '0 3px', borderRadius: 3 }}>{r.name}</span>
                </div>
              ))}
              {/* WiFi 叠加层：热力 + 墙线 + 每米网格 + 等值环；压在底图之上、点位之下，故点位拖拽不受影响 */}
              {mode === 'wifi' && (
                <canvas
                  ref={wifiCanvasRef}
                  onPointerDown={onCanvasPointerDown}
                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', zIndex: 1, cursor: wallTool === 'add' ? 'crosshair' : 'default', touchAction: 'none' }}
                />
              )}
              {points.map((p) => {
                const m = catMeta(p.category);
                const isSel = selected === p.id;
                return (
                  <div
                    key={p.id}
                    onPointerDown={(e) => onPointerDownPoint(e, p.id)}
                    style={{ position: 'absolute', left: `${p.x * 100}%`, top: `${p.y * 100}%`, transform: 'translate(-50%,-50%)', cursor: 'grab', zIndex: isSel ? 3 : 2 }}
                  >
                    <Tooltip title={`${p.room ? `${p.room} · ` : ''}${p.name}（拖动调整位置，选中后按 Delete 或点右侧删除）`}>
                      {p.iconUrl ? (
                        <img
                          src={fileUrl(p.iconUrl)}
                          alt={p.name}
                          draggable={false}
                          style={{ width: isSel ? 32 : 26, height: isSel ? 32 : 26, borderRadius: '50%', objectFit: 'cover', background: token.colorBgContainer, border: `2px solid ${m.color}`, boxShadow: `0 2px 6px ${blackAlpha(0.35)}`, display: 'block' }}
                        />
                      ) : (
                        <div style={{ width: isSel ? 32 : 26, height: isSel ? 32 : 26, borderRadius: '50%', background: m.color, border: `2px solid ${FIXED_COLOR.onDark}`, boxShadow: `0 2px 6px ${blackAlpha(0.35)}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <span style={{ display: 'inline-flex', color: FIXED_COLOR.onDark, lineHeight: 0 }} dangerouslySetInnerHTML={{ __html: productIconSvg(p.category, p.iconKey, isSel ? ICON_SIZE.markerActive : ICON_SIZE.marker, FIXED_COLOR.onDark) }} />
                        </div>
                      )}
                    </Tooltip>
                  </div>
                );
              })}
              {/* 等轴测预览层：只读覆盖在舞台之上，编辑逻辑一行都不动。
                  CSS 3D 而不是引入 three.js —— 这里要的是「斜视 + 地板有厚度」的观感，
                  同一个 DOM 改一个 transform 就够；three.js 的增量是自由转视角与真实光影，
                  代价是 600KB 包体 + 另起一套场景，等真有客户要「转圈看」再上。 */}
              {isoView && (
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    zIndex: 20,
                    background: `radial-gradient(ellipse at 50% 28%, ${FIXED_COLOR.surfaceMapDark} 0%, ${FIXED_COLOR.surfacePanelDark} 72%)`,
                    display: 'grid',
                    placeItems: 'center',
                    overflow: 'hidden',
                  }}
                >
                  <div style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', perspective: '2400px' }}>
                    <div
                      style={{
                        position: 'relative',
                        width: '78%',
                        transform: 'rotateX(52deg) rotateZ(-38deg)',
                        transformStyle: 'preserve-3d',
                        transition: 'transform .5s cubic-bezier(.22,.61,.36,1)',
                      }}
                    >
                      <img
                        src={imgSrc}
                        alt="户型等轴测预览"
                        draggable={false}
                        style={{ display: 'block', width: '100%', borderRadius: 4, boxShadow: `0 40px 80px ${blackAlpha(0.55)}`, filter: 'saturate(1.06) brightness(1.03)' }}
                      />
                      {points.map((p) => {
                        const m = catMeta(p.category);
                        return (
                          <div
                            key={p.id}
                            style={{
                              position: 'absolute',
                              left: `${p.x * 100}%`,
                              top: `${p.y * 100}%`,
                              // 反向变换抵消父级的倾斜：顺序相反、角度取负，标记才不会被压成椭圆
                              transform: 'translate(-50%,-50%) rotateZ(38deg) rotateX(-52deg)',
                              transformStyle: 'preserve-3d',
                            }}
                          >
                            {p.iconUrl ? (
                              <img
                                src={fileUrl(p.iconUrl)}
                                alt={p.name}
                                draggable={false}
                                style={{ width: 30, height: 30, borderRadius: '50%', objectFit: 'cover', background: FIXED_COLOR.onDark, border: `2px solid ${m.color}`, boxShadow: `0 4px 12px ${blackAlpha(0.5)}`, display: 'block' }}
                              />
                            ) : (
                              <div style={{ width: 30, height: 30, borderRadius: '50%', background: m.color, border: `2px solid ${FIXED_COLOR.onDark}`, boxShadow: `0 4px 12px ${blackAlpha(0.5)}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                <span style={{ display: 'inline-flex', color: FIXED_COLOR.onDark, lineHeight: 0 }} dangerouslySetInnerHTML={{ __html: productIconSvg(p.category, p.iconKey, ICON_SIZE.marker, FIXED_COLOR.onDark) }} />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div style={{ position: 'absolute', left: 12, bottom: 12, padding: '4px 10px', borderRadius: 999, background: whiteAlpha(0.1), border: `1px solid ${whiteAlpha(0.16)}`, color: whiteAlpha(0.72), fontSize: 12 }}>
                    等轴测预览 · 仅用于演示，编辑请切回平面
                  </div>
                  <Button size="small" style={{ position: 'absolute', right: 12, top: 12 }} onClick={() => setIsoView(false)}>退出预览</Button>
                </div>
              )}
            </div>
          )}
        </Card>

        {/* 右侧栏：WiFi 参数面板 + 产品库（窄屏时整列落到画布下方） */}
        <div style={{ width: isWide ? 320 : '100%', flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
        {mode === 'wifi' && (
          <Card size="small" title={<Text strong style={{ fontSize: 12 }}>WiFi 热力参数</Text>} styles={{ body: { padding: 12 } }}>
            <Space orientation="vertical" size={10} style={{ width: '100%' }}>
              <div>
                <Text type="secondary" style={{ fontSize: 12 }}>图纸实际尺寸（米，决定比例尺与覆盖面积）</Text>
                <Space size={8} style={{ marginTop: 4 }}>
                  {/* 1.5.3：addonBefore 弃用 → Space.Compact（宽/高作为 Addon） */}
                  <Space.Compact size="small">
                    <Space.Addon>宽</Space.Addon>
                    <InputNumber value={planW} min={0.5} max={500} step={0.5} onChange={(v) => { sizeManualRef.current = true; setPlanW(Number(v) > 0 ? Number(v) : 10); }} style={{ width: 96 }} />
                  </Space.Compact>
                  <Space.Compact size="small">
                    <Space.Addon>高</Space.Addon>
                    <InputNumber value={planH} min={0.5} max={500} step={0.5} onChange={(v) => { sizeManualRef.current = true; setPlanH(Number(v) > 0 ? Number(v) : 8); }} style={{ width: 96 }} />
                  </Space.Compact>
                </Space>
              </div>

              <div>
                <Space size={8} wrap>
                  <Button size="small" type="primary" ghost loading={detecting} onClick={() => void runWallDetection()}>识别墙体</Button>
                  <Button size="small" disabled={!walls.length} onClick={() => { setWalls([]); setSelWall(null); }}>清空墙体</Button>
                </Space>
                <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 4 }}>
                  已识别 {walls.length} 道墙。拖墙端点可改方向，点墙身选中后可删除；识别不准就用「新增墙」补画。
                </Text>
              </div>

              <Segmented
                size="small"
                block
                value={wallTool}
                onChange={(v) => setWallTool(v as 'select' | 'add')}
                options={[{ label: '选择 / 拖端点', value: 'select' }, { label: '新增墙', value: 'add' }]}
              />

              {selWall != null && (
                <Button size="small" danger block onClick={() => { setWalls((prev) => prev.filter((_, i) => i !== selWall)); setSelWall(null); }}>
                  删除选中的墙（第 {selWall + 1} 道）
                </Button>
              )}

              <div>
                <Text style={{ fontSize: 12 }}>每墙衰减系数 <b>{wallAtten.toFixed(2)}</b></Text>
                <Slider min={0.1} max={0.95} step={0.01} value={wallAtten} onChange={setWallAtten} />
              </div>

              <div>
                <Text style={{ fontSize: 12 }}>有效信号阈值 <b>{sigThreshold.toFixed(2)}</b></Text>
                <Slider min={0.05} max={0.9} step={0.01} value={sigThreshold} onChange={setSigThreshold} />
              </div>

              <div>
                <Text style={{ fontSize: 12 }}>热力透明度 <b>{Math.round(heatAlpha * 100)}%</b></Text>
                <Slider min={0.15} max={0.95} step={0.01} value={heatAlpha} onChange={setHeatAlpha} />
              </div>

              <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                <Space size={8}><Switch size="small" checked={showRings} onChange={setShowRings} /><Text style={{ fontSize: 12 }}>显示覆盖半径等值环</Text></Space>
                <Space size={8}><Switch size="small" checked={showGrid} onChange={setShowGrid} /><Text style={{ fontSize: 12 }}>叠加每米网格（比例尺）</Text></Space>
              </Space>

              <div style={{ borderTop: `1px solid ${token.colorBorderSecondary}`, paddingTop: 8 }}>
                <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 2 }}>覆盖率统计</Text>
                {stats ? (
                  <div style={{ fontSize: 12, lineHeight: 1.8 }}>
                    {/* 三档分布：只看总覆盖率看不出布点是否均匀 */}
                    <div style={{ display: 'flex', gap: 6, marginBottom: 4 }}>
                      {([
                        ['信号好', stats.tierGood, WIFI_TIER_COLORS.good],
                        ['信号一般', stats.tierFair, WIFI_TIER_COLORS.fair],
                        ['信号弱', stats.tierWeak, WIFI_TIER_COLORS.weak],
                      ] as const).map(([label, v, color]) => (
                        <div key={label} style={{ flex: 1, textAlign: 'center', background: `${color}1a`, borderRadius: 6, padding: '4px 2px' }}>
                          <div style={{ fontSize: 12, color, opacity: 0.9 }}>{label}</div>
                          <div style={{ fontSize: 12, fontWeight: 600, color }}>{(v * 100).toFixed(0)}%</div>
                        </div>
                      ))}
                    </div>
                    <div>图纸尺寸：{planW} × {planH} m（{stats.planAreaM2.toFixed(1)} ㎡）</div>
                    <div>覆盖面积：{stats.coveredAreaM2.toFixed(1)} ㎡</div>
                    <div>
                      覆盖率：
                      <b style={{ color: stats.ratio > 0.7 ? 'var(--color-success)' : stats.ratio > 0.4 ? 'var(--color-warning)' : 'var(--color-danger)' }}>
                        {(stats.ratio * 100).toFixed(1)}%
                      </b>
                    </div>
                    <div>弱信号区：{stats.weakAreaM2.toFixed(1)} ㎡</div>
                    {wifiSources.length > 0 && (
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        理论覆盖半径：空场 {radii.free.toFixed(1)} m，穿一墙 {radii.wall.toFixed(1)} m
                      </Text>
                    )}
                  </div>
                ) : (
                  <Text type="secondary" style={{ fontSize: 12 }}>放置网关 / AP 后自动统计</Text>
                )}
              </div>

              {selected && (
                <div>
                  <Text style={{ fontSize: 12 }}>选中设备发射功率 <b>{(powers[selected] ?? 1).toFixed(2)}</b></Text>
                  <Slider min={0.2} max={2} step={0.05} value={powers[selected] ?? 1} onChange={(v) => setPowers((prev) => ({ ...prev, [selected]: v }))} />
                </div>
              )}
            </Space>
          </Card>
        )}

        {/* 已布点位清单：编号与图上标记一致，房间名让「编号 ↔ 位置」当场可核对 */}
        {points.length > 0 && (
          <Card
            size="small"
            title={<Text strong style={{ fontSize: 12 }}>本图点位（{points.length}）</Text>}
            styles={{ body: { padding: 12, maxHeight: 200, overflowY: 'auto' } }}
            extra={
              <Text type="secondary" style={{ fontSize: 12 }}>拖动图上标记可改位置，也可在这里输入坐标精确到 0.1%</Text>
            }
          >
            {points.map((p, i) => (
              <div
                key={p.id}
                onClick={() => setSelected(p.id)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, padding: '2px 0',
                  cursor: 'pointer',
                  background: selected === p.id ? 'var(--color-info-bg)' : 'transparent',
                  borderRadius: 6,
                  paddingInline: 4,
                }}
              >
                <span style={{ width: 18, height: 18, minWidth: 18, borderRadius: '50%', background: catMeta(p.category).color, color: FIXED_COLOR.onDark, fontSize: 12, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{i + 1}</span>
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap' }}>{p.name}</span>
                {p.room ? <span style={{ color: token.colorTextTertiary, flex: 'none' }}>{p.room}</span> : null}
                {/*
                  坐标微调：拖拽只能到「大概位置」，
                  而点位图是要交给施工的 —— 差一点就装错地方。
                  这里给到 0.1% 的精确输入（百分比），不靠手抖。
                */}
                <Space size={4} style={{ flex: 'none' }} onClick={(e) => e.stopPropagation()}>
                  <InputNumber
                    size="small"
                    value={Number((p.x * 100).toFixed(1))}
                    min={0}
                    max={100}
                    step={0.1}
                    suffix="%"
                    style={{ width: 88 }}
                    onChange={(v) => {
                      const n = typeof v === 'number' ? v : 0;
                      setPoints((prev) => prev.map((q) => (q.id === p.id ? { ...q, x: Math.min(1, Math.max(0, n / 100)) } : q)));
                    }}
                  />
                  <InputNumber
                    size="small"
                    value={Number((p.y * 100).toFixed(1))}
                    min={0}
                    max={100}
                    step={0.1}
                    suffix="%"
                    style={{ width: 88 }}
                    onChange={(v) => {
                      const n = typeof v === 'number' ? v : 0;
                      setPoints((prev) => prev.map((q) => (q.id === p.id ? { ...q, y: Math.min(1, Math.max(0, n / 100)) } : q)));
                    }}
                  />
                </Space>
              </div>
            ))}
          </Card>
        )}

        {/* 产品面板 */}
        <Card style={{ width: '100%' }} styles={{ body: { padding: '12px 16px', maxHeight: 'calc(100vh - 260px)', overflowY: 'auto' } }}>
          <Text strong style={{ fontSize: 14 }}>产品库</Text>
          <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>点击产品进入布点模式，再点画布放置</Text>
          {grouped.map(([cat, list]) => (
            <div key={cat} style={{ marginBottom: 12 }}>
              <Tag style={{ marginBottom: 6 }}>{catMeta(cat).label} · {counts.get(cat) ?? 0} 已布</Tag>
              <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                {list.map((p) => (
                  <Button
                    key={p.id}
                    block
                    size="small"
                    type={pending?.id === p.id ? 'primary' : 'default'}
                    style={{ textAlign: 'left', height: 'auto', padding: '4px 10px', whiteSpace: 'normal' }}
                    onClick={() => setPending((cur) => (cur?.id === p.id ? null : p))}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ display: 'inline-flex', color: catMeta(p.category).color, lineHeight: 0, flex: 'none' }} dangerouslySetInnerHTML={{ __html: productIconSvg(p.category, p.iconKey, ICON_SIZE.inline, catMeta(p.category).color) }} />
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 12 }}>{p.name}</div>
                        <div style={{ fontSize: 12, opacity: 0.65 }}>{p.perRoom || '按需布置'} · 参考 ¥{p.priceMin}-{p.priceMax}</div>
                      </div>
                    </div>
                  </Button>
                ))}
              </Space>
            </div>
          ))}
          {selected && (
            <Space style={{ marginTop: 4 }}>
              <Button danger size="small" onClick={() => { setPoints((prev) => prev.filter((x) => x.id !== selected)); setSelected(''); }}>删除选中的点位</Button>
            </Space>
          )}
          {points.length > 0 && (
            <Button size="small" style={{ marginTop: 8 }} onClick={() => { setPoints([]); setSelected(''); }}>清空全部点位</Button>
          )}
        </Card>
        </div>
      </div>

      {/* WiFi 热力图 5 步使用引导。第 2 步多一个「自动识别 + 人工补画」的
          往返动作——识别会漏墙，必须允许补画，否则用户会
          拿着错的墙体去算覆盖率。引导里如实写出来，不粉饰成一步到位。 */}
      <Modal title="WiFi 覆盖模拟 · 首次使用流程" open={guideOpen} onCancel={() => setGuideOpen(false)} footer={<Button type="primary" onClick={() => setGuideOpen(false)}>知道了</Button>}>
        <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
          按 5 步完成墙体确认、设备布点与图片导出。全程在本地计算，图纸不会上传到第三方。
        </Text>
        <Space orientation="vertical" size={10} style={{ width: '100%' }}>
          {[
            ['上传户型图', '点「上传户型图」选客户户型平面图，支持 JPG / PNG / WebP，10MB 内。'],
            ['识别并补画墙体', '系统会自动识别墙体；识别不准就用「新增墙」补画，拖墙端点改方向、点墙身选中后可删除。墙体直接影响穿墙衰减，算错会让覆盖率失真。'],
            ['填写图纸实际尺寸', '在右侧填图纸的宽与高（米）。这一步决定比例尺与覆盖面积的真实换算，填错则所有覆盖数字都错。'],
            ['选择并放置设备', '从产品库选吸顶 AP / 面板 AP / 路由器 / 室外 AP，点画布放置，再拖到合适的安装位置。'],
            ['看统计并导出', '实时观察「信号好 / 一般 / 弱」三档占比与覆盖率；确认后点「导出图片」得到带墙体、图例与统计的热力图 PNG。'],
          ].map(([t, d], i) => (
            <div key={t} style={{ display: 'flex', gap: 10 }}>
              <Tag color={token.colorPrimary}>{i + 1}</Tag>
              <div>
                <Text strong style={{ display: 'block' }}>{t}</Text>
                <Text type="secondary" style={{ fontSize: 12 }}>{d}</Text>
              </div>
            </div>
          ))}
        </Space>
      </Modal>
    </div>
  );
}
