import { AppstoreOutlined, CloudUploadOutlined, CopyOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, FileTextOutlined, PlusOutlined, RobotOutlined, ShopOutlined } from '@ant-design/icons';
import { newRequestId } from '../lib/request-id';
import { App as AntApp, AutoComplete, Button, Card, Checkbox, Col, ColorPicker, Divider, Form, Image, Input, InputNumber, Modal, Popconfirm, Row, Segmented, Select, Space, Table, Tag, Tooltip, Typography, Upload, theme } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, fileUrl, tokenStore } from '../lib/api';
import { PageHeader } from '../components/PageHeader';
import { AsyncState } from '../components/AsyncState';
import { ListFilterBar, useListFilters } from '../components/ListFilterBar';
import { catMeta, categoryList, categoryOptions, loadCategoryDict, refreshCategoryDict, type CategoryDef } from '../lib/categoryStore';
import { compressImage } from '../lib/compress';
import { downloadBlob } from '../lib/download';
import { iconSvgByKey, productIconSvg, ICON_SIZE, PRODUCT_ICON_KEYS } from '../lib/product-icons';
import { pageContainerStyle } from '../theme/tokens';
import { PAGE_TITLES } from '../data/pageTitles';

const { Text } = Typography;

interface ProductRow {  iconKey?: string;
  id: string;
  tenantId: string | null;
  name: string;
  category: string;
  brand: string;
  model: string;
  unit: string;
  imageUrl: string;
  priceMin: number;
  priceMax: number;
  perRoom: string;
  sku: string;
  barcode: string;
  snRule: string;
  spec: string;
  warranty: number;
  priceRetail: number;
  priceDealer: number;
  priceProject: number;
  rebateL1: number;
  rebateL2: number;
  rebateDesigner: number;
  /** per_unit 按数量计价（默认）| per_order 按本单总价 */
  pricingMode: string;
}

interface ProductForm {
  name: string;
  category: string;
  brand?: string;
  model?: string;
  unit?: string;
  perRoom?: string;
  imageUrl?: string;
  sku?: string;
  barcode?: string;
  snRule?: string;
  spec?: string;
  warranty?: number;
  priceRetail?: number;
  priceDealer?: number;
  priceProject?: number;
  rebateL1?: number;
  rebateL2?: number;
  rebateDesigner?: number;
  pricingMode?: 'per_unit' | 'per_order';
}

/**
 * 导入格式契约（服务端给出）。
 *
 * 客户自己的 Agent 要照着它去品牌官网取数、按格式填好再导进来 ——
 * 所以这份契约必须由服务端给：品类字典是租户可自定义的，客户端猜不到。
 */
interface ImportFormat {
  version: number;
  fields: {
    name: string;
    required: boolean;
    type: string;
    desc: string;
    default?: string | number;
    range?: string;
    example?: string | number;
  }[];
  categories: { key: string; label: string }[];
  csvHeader: string;
  csvTemplate: string;
  jsonExample: unknown;
  rules: string[];
}

const COLOR_CHOICES = ['#4FA8E0', '#5BA86B', '#D9A036', '#8E7CC3', '#D06A5A', '#5AA8A0', '#C37FB0', '#7A8CA8', '#B07A4A', '#4A90A8'];

/** 产品列表信封（1.5.9）：只有带 page/pageSize 时服务端才返回这个形状 */
interface ProductListResponse {
  items: ProductRow[];
  total: number;
  page: number;
  pageSize: number;
  /** 当前关键字/分类/品牌条件下的两个库各有多少条（用于标签上的计数） */
  counts: { public: number; mine: number };
  /** 品牌下拉候选（不受关键字影响） */
  brands: string[];
}

/**
 * 产品中心（公共库与我的库）：
 * 公共库=平台种子（示例产品 + 39 预置品类），可复制到我的库、可直接传产品图；
 * 我的库=本租户 CRUD（含产品图上传、知识库产品资料自动同步）。
 * 联动规则：点位编辑器与智能报价的产品来源 = 公共库 + 我的库；
 * 产品图即点位图标（编辑器优先用产品照片，无图回退品类 lucide 图标）。
 */
export function ProductCenter(): ReactNode {
  /** 幂等键：批量处理进行中保持不变，成功后清空（下次是新操作） */
  const aiReqId = useRef<string | null>(null);
  const { message, modal } = AntApp.useApp();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  /** 筛选与分页写进 URL（可复制分享）；关键字 300ms 防抖由 ListFilterBar 负责 */
  const { filters, patch, reset } = useListFilters(20);
  /** 当前标签页：公共库 / 我的库，也写进 URL（scope），刷新与分享后停在同一个库 */
  const scope: 'public' | 'mine' = searchParams.get('scope') === 'mine' ? 'mine' : 'public';
  const catFilter = searchParams.get('category') || undefined;
  const brandFilter = searchParams.get('brand') || undefined;
  /** 换范围/分类/品牌都回到第 1 页：停在第 3 页的新条件下很可能一条都没有 */
  const setParam = useCallback((name: string, value?: string): void => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(name, value); else next.delete(name);
      next.delete('page');
      return next;
    }, { replace: true });
  }, [setSearchParams]);
  const setScope = (v: string): void => setParam('scope', v === 'mine' ? 'mine' : undefined);
  const setCatFilter = (v?: string): void => setParam('category', v);
  const setBrandFilter = (v?: string): void => setParam('brand', v);

  const [rows, setRows] = useState<ProductRow[]>([]);
  /** 当前筛选条件下的服务端总数（不是本页条数）：分页与「共 N 条」都用它 */
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<{ public: number; mine: number }>({ public: 0, mine: 0 });
  const [brands, setBrands] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  /** 列表加载失败：统一交给 AsyncState 呈现（不再只弹一条 toast 留张空表） */
  const [error, setError] = useState<string | null>(null);
  const [dictVersion, setDictVersion] = useState(0);
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<ProductRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [aiBusy, setAiBusy] = useState(false);
  const [catOpen, setCatOpen] = useState(false);
  const [catBusy, setCatBusy] = useState(false);
  const [catIconOpen, setCatIconOpen] = useState(false);
  /** 导入导出 / 格式说明 弹窗 */
  const [ioOpen, setIoOpen] = useState(false);
  const [ioBusy, setIoBusy] = useState(false);
  const [ioForm] = Form.useForm<{ updateExisting: boolean }>();
  /** 导入格式契约（字段定义 + 品类字典），由服务端给出 */
  const [fmt, setFmt] = useState<ImportFormat | null>(null);
  const [fmtBusy, setFmtBusy] = useState(false);
  /** 格式说明子弹窗 */
  const [fmtOpen, setFmtOpen] = useState(false);
  const [form] = Form.useForm<ProductForm>();
  const [catForm] = Form.useForm<{ label: string; icon: string; color: string | { toHexString?: () => string } }>();

  /**
   * 拉当前条件下的这一页。
   *
   * 改造前是一次拉全量再用 useMemo 过滤：产品上千条时首屏要把整表（含全部字段）
   * 传下来、在浏览器里再筛一遍，慢在「传」和「筛」两处。现在筛选与分页都在服务端，
   * 响应体只含当前页。**不带 page/pageSize 的旧数组调用仍然有效**（布点/报价选品），
   * 兼容性由接口按「有没有分页参数」判定。
   */
  const reload = useCallback(async (): Promise<void> => {
    const qs = new URLSearchParams({ page: String(filters.page), pageSize: String(filters.pageSize), scope });
    if (filters.q.trim()) qs.set('q', filters.q.trim());
    if (catFilter) qs.set('category', catFilter);
    if (brandFilter) qs.set('brand', brandFilter);
    const r = await api<ProductListResponse>(`/api/products?${qs.toString()}`);
    setRows(r.items ?? []);
    setTotal(r.total ?? 0);
    setCounts(r.counts ?? { public: 0, mine: 0 });
    setBrands(r.brands ?? []);
  }, [filters, scope, catFilter, brandFilter]);

  /**
   * 首次进入 / 筛选变化 / 错误态重试。
   * 与 `reload` 分开：保存、导入后的刷新走 `reload`（失败由各自 catch 提示），
   * 这里负责把失败落到列表区域，用户能看到原因并点「重试」。
   */
  const loadProducts = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      await reload();
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : '产品列表加载失败');
    } finally {
      setLoading(false);
    }
  }, [reload]);

  /**
   * 导入完成后跳到「我的库」并清掉筛选条件。
   *
   * 不切的话：导进来 115 个产品，页面还停在「公共产品库」标签上，
   * 列表里一个变化都看不到 —— 提示说「导入完成」，但屏幕上什么都没有，
   * 用户会以为导入没生效，又导入一遍。
   * 同时清掉品牌/品类/关键词筛选：导入的品牌可能正好被当前筛选挡着。
   */
  const jumpToMine = (): void => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('scope', 'mine');
      for (const k of ['category', 'brand', 'q', 'member', 'from', 'to', 'page', 'pageSize']) next.delete(k);
      return next;
    }, { replace: true });
  };

  // 品类字典只需要加载一次；筛选变化不该把字典再拉一遍
  useEffect(() => {
    void loadCategoryDict().then(() => setDictVersion((v) => v + 1));
  }, []);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  const catOptions = useMemo(() => categoryOptions(), [dictVersion]);
  const catList = useMemo(() => categoryList(), [dictVersion]);
  const brandOptions = useMemo(() => brands.map((b) => ({ value: b })), [brands]);

  /**
   * 空态文案要分清三种「没有」：一条产品都没有（该去导入/新增）、
   * 筛选后没有匹配（该去清条件）、翻过了最后一页。
   * 混成一句「无匹配产品」会让人以为数据丢了。
   */
  const hasFilter = Boolean(filters.q.trim() || catFilter || brandFilter);
  const emptyText = rows.length === 0 && total > 0
    ? '当前页没有数据，回到上一页看看'
    : hasFilter
      ? '没有匹配的产品：试试清空品牌、分类或搜索词'
      : (scope === 'mine'
        ? '我的库暂无产品：从公共库「复制到我的库」、点右上角新增，或在「内容提取」上传产品资料自动入库'
        : '公共产品库里还没有产品：点右上角「导入 / 导出」导入产品资料');

  const openEdit = (row?: ProductRow): void => {
    setEditing(row ?? null);
    form.setFieldsValue(
      row
        ? {
            name: row.name, category: row.category, brand: row.brand, model: row.model, unit: row.unit,
            perRoom: row.perRoom, imageUrl: row.imageUrl,
            sku: row.sku, barcode: row.barcode, snRule: row.snRule, spec: row.spec, warranty: row.warranty,
            priceRetail: row.priceRetail, priceDealer: row.priceDealer, priceProject: row.priceProject,
            rebateL1: row.rebateL1, rebateL2: row.rebateL2, rebateDesigner: row.rebateDesigner,
            // 旧数据没有 pricingMode 字段（列是后加的），未知值一律兜底 per_unit，
            // 不能直接把 string 塞进联合类型
            pricingMode: row.pricingMode === 'per_order' ? 'per_order' : 'per_unit',
          }
        : {
            category: 'gateway', unit: '台', imageUrl: '', warranty: 12,
            priceRetail: 0, priceDealer: 0, priceProject: 0, rebateL1: 0, rebateL2: 0, rebateDesigner: 0,
            pricingMode: 'per_unit',
          },
    );
    setEditOpen(true);
  };

  const saveProduct = async (): Promise<void> => {
    let values: ProductForm;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }
    const dealer = values.priceDealer ?? 0;
    const project = values.priceProject ?? 0;
    const retail = values.priceRetail ?? 0;
    if (dealer > project && project > 0) {
      message.warning('经销价不应高于工程价，请核对三级价格');
      return;
    }
    if (project > retail && retail > 0) {
      message.warning('工程价不应高于官方指导价，请核对三级价格');
      return;
    }
    setSaving(true);
    try {
      const body = JSON.stringify({ ...values, name: values.name.trim() });
      if (editing) await api(`/api/products/${editing.id}`, { method: 'PATCH', body });
      else await api('/api/products/mine', { method: 'POST', body });
      message.success(editing ? '已保存' : '已加入我的产品库');
      setEditOpen(false);
      await reload();
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const copyToMine = async (row: ProductRow): Promise<void> => {
    try {
      await api(`/api/products/${row.id}/copy-to-mine`, { method: 'POST' });
      message.success(`「${row.name}」已加入我的产品库`);
      await reload();
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  const removeMine = async (row: ProductRow): Promise<void> => {
    try {
      await api(`/api/products/${row.id}`, { method: 'DELETE' });
      message.success('已删除');
      await reload();
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  /** 上传产品图：先 canvas 压缩+中心裁切为正方形（1:1 点位图标口径），再传 /api/media/uploads */
  const uploadProductImage = async (file: File, title: string): Promise<{ id: string; url: string } | null> => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      message.warning('仅支持 JPG / PNG / WebP');
      return null;
    }
    try {
      const compressed = await compressImage(file, { square: true });
      const fd = new FormData();
      fd.append('file', compressed);
      fd.append('title', title.slice(0, 40));
      return await api<{ id: string; url: string }>('/api/media/uploads', { method: 'POST', body: fd });
    } catch (e) {
      message.error((e as Error).message);
      return null;
    }
  };

  /** 任意行（含公共库）快速更换产品图：只 PATCH imageUrl，产品图即点位图标 */
  const quickUploadImage = async (row: ProductRow, file: File): Promise<boolean> => {
    const res = await uploadProductImage(file, `产品图-${row.name}`);
    if (!res) return false;
    try {
      await api(`/api/products/${row.id}`, { method: 'PATCH', body: JSON.stringify({ imageUrl: res.url }) });
      message.success(`「${row.name}」产品图已更新`);
      await reload();
    } catch (e) {
      message.error((e as Error).message);    }
    return false;
  };

  /**
   * 导出产品库。
   *
   * 直接用浏览器下载（不走 fetch 再转 blob）：
   * 后端返回的是文件响应，fetch 拿回来再存也行，但直接给 <a download> 更简单，
   * 也不会把几百 MB 的内容读进内存。
   */
  const exportProducts = (format: 'csv' | 'json'): void => {
    const token = tokenStore.get();
    const url = `${import.meta.env.VITE_API_BASE_URL ?? ''}/api/products/export?scope=mine&format=${format}`;
    // 文件名用**本地日期**：`toISOString()` 取的是 UTC 日期，东八区每天 00:00~07:59
    // 会把今天的导出写成昨天。`toLocaleDateString('sv')` 就是 YYYY-MM-DD。
    const fileName = `products-${new Date().toLocaleDateString('sv')}.${format}`;
    if (!token) {
      message.warning('未登录，无法导出');
      return;
    }
    // 后端要 Authorization 头，<a download> 带不了头 —— 用 fetch 取回再存
    void (async () => {
      try {
        const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { message?: string } | null;
          message.error(body?.message ?? '导出失败');
          return;
        }
        const blob = await res.blob();
        // 走共用工具：它会先挂到 DOM 再点、并延后释放 objectURL。
        // 原来这里「createElement + click + 立即 revoke」且不挂 DOM：
        // Electron 内嵌浏览器会丢掉 a.download 的文件名，Firefox/Safari 则可能直接落 0 字节。
        downloadBlob(blob, fileName);
        message.success(`已导出 ${format.toUpperCase()}`);
      } catch (e) {
        message.error((e as Error).message);
      }
    })();
  };

  /** 导入：读本地 CSV/JSON 文件 → 调导入接口 */
  const doImport = async (file: File): Promise<void> => {
    setIoBusy(true);
    try {
      const text = await file.text();
      const isJson = file.name.toLowerCase().endsWith('.json');
      const updateExisting = ioForm.getFieldValue('updateExisting') ?? true;
      const body: Record<string, unknown> = { updateExisting };
      if (isJson) {
        const parsed = JSON.parse(text) as { products?: unknown[] } | unknown[];
        const products = Array.isArray(parsed) ? parsed : parsed.products;
        if (!Array.isArray(products)) throw new Error('JSON 文件格式不对：需要是数组或 {products:[...]}');
        body.rows = products;
      } else {
        body.csv = text;
      }
      const res = await api<{ created: number; updated: number; failed: number }>('/api/products/import', {
        method: 'POST',
        body: JSON.stringify(body),
        timeoutMs: 300_000,
      });
      message.success(`导入完成：新增 ${res.created}，更新 ${res.updated}${res.failed ? `，失败 ${res.failed}` : ''}`);
      setIoOpen(false);
      jumpToMine();
      await reload();
    } catch (e) {
      const err = e as Error & { details?: string[] };
      if (err.details?.length) {
        modal.error({
          title: '导入未执行',
          content: (
            <div style={{ maxHeight: 320, overflow: 'auto' }}>
              <p style={{ marginBottom: 8 }}>{err.message}</p>
              <ul style={{ paddingLeft: 18, margin: 0 }}>
                {err.details.map((d, i) => (<li key={i} style={{ fontSize: 12 }}>{d}</li>))}
              </ul>
            </div>
          ),
        });
        return;
      }
      message.error(err.message);
    } finally {
      setIoBusy(false);
    }
  };

  /**
   * 取导入格式契约（字段定义 + 品类字典 + 模板 + 规则）。
   *
   * 打开「导入 / 导出」弹窗时取一次。客户自己的 Agent 也可以直接调
   * `GET /api/products/import-format` 拿同一份契约，不必开界面。
   */
  const loadFormat = useCallback(async (): Promise<void> => {
    setFmtBusy(true);
    try {
      setFmt(await api<ImportFormat>('/api/products/import-format'));
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setFmtBusy(false);
    }
  }, [message]);

  /** 下载导入模板（只有表头，填好就能导） */
  const downloadTemplate = (): void => {
    if (!fmt) return;
    downloadText('products-import-template.csv', fmt.csvTemplate, 'text/csv;charset=utf-8');
    message.success('模板已下载：按列填好，再从上面「选择 CSV / JSON 文件导入」');
  };

  /** 下载格式说明（给客户自己的 Agent 用的机器可读契约） */
  const downloadFormatSpec = (): void => {
    if (!fmt) return;
    downloadText(
      'products-import-format.json',
      JSON.stringify(fmt, null, 2),
      'application/json;charset=utf-8',
    );
    message.success('格式说明已下载，可直接交给你的 Agent');
  };

  /** 浏览器里触发一次下载（统一走 lib/download：挂 DOM + 延后释放，见那里的说明） */
  const downloadText = (filename: string, text: string, mime: string): void => {
    downloadBlob(new Blob([text], { type: mime }), filename);
  };

  /** agent 批量处理：勾选行一次补全文案/品类归位 + 批量生成产品图（生图按张扣额度） */
  const aiProcess = (): void => {
    if (!selectedIds.length) {
      message.warning('请先勾选要处理的产品');
      return;
    }
    modal.confirm({
      title: `AI 批量处理 ${selectedIds.length} 个产品？`,
      content: '智能体将补全缺失的品牌/型号/布置提示、按品类字典归位分类，并生成白底产品主图（产品图即点位图标）。单个失败不影响其余。',
      okText: '开始处理',
      cancelText: '取消',
      onOk: async () => {
        setAiBusy(true);
        try {
          // 幂等键：这一步逐张生图（每张都扣额度），重试不该把整批图再生一遍
          const rid = aiReqId.current ?? newRequestId();
          aiReqId.current = rid;
          const r = await api<{ total: number; copyOk: number; imageOk: number; deduped?: boolean; errors: { name: string; error: string }[] }>('/api/products/ai-process', {
            method: 'POST',
            body: JSON.stringify({ ids: selectedIds, clientRequestId: rid }),
          });
          aiReqId.current = null;
          const failNote = r.errors.length ? `，${r.errors.length} 个生图失败（${r.errors[0]?.error?.slice(0, 40) ?? ''}）` : '';
          message.success(`处理完成：文案/分类修正 ${r.copyOk} 项、产品图生成 ${r.imageOk} 项${failNote}`);
          setSelectedIds([]);
          await reload();
        } catch (e) {
          message.error((e as Error).message);
        } finally {
          setAiBusy(false);
        }
      },
    });
  };

  const uploadImage = async (file: File): Promise<boolean> => {
    const res = await uploadProductImage(file, file.name.replace(/\.[^.]+$/, ''));
    if (!res) return false;
    form.setFieldValue('imageUrl', res.url);
    message.success('产品图已上传（已自动压缩）');
    return false;
  };

  /** 新增自定义分类（同名幂等；成功后刷新字典） */
  const addCategory = async (): Promise<void> => {
    let values: { label: string; icon: string; color: string | { toHexString?: () => string } };
    try {
      values = await catForm.validateFields();
    } catch {
      return;
    }
    setCatBusy(true);
    try {
      const color = typeof values.color === 'string' ? values.color : values.color?.toHexString?.() ?? '#888888';
      const created = await api<CategoryDef>('/api/categories/mine', {
        method: 'POST',
        body: JSON.stringify({ label: values.label.trim(), icon: values.icon, color }),
      });
      await refreshCategoryDict();
      setDictVersion((v) => v + 1);
      message.success(`分类「${created.label}」已添加`);
      catForm.resetFields();
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setCatBusy(false);
    }
  };

  const removeCategory = async (c: CategoryDef): Promise<void> => {
    try {
      await api(`/api/categories/${c.id}`, { method: 'DELETE' });
      await refreshCategoryDict();
      setDictVersion((v) => v + 1);
      message.success(`分类「${c.label}」已删除`);
    } catch (e) {
      message.error((e as Error).message);
    }
  };

  // 自绘品类图标：1.7.6 起列表内统一用中性墨色，不再按品类着色
  // （品类颜色只保留给点位图标记，见 DeviceLayout）
  const thumb = (r: ProductRow): ReactNode =>
    r.imageUrl ? (
      <Image src={fileUrl(r.imageUrl)} width={40} height={40} style={{ borderRadius: 8, objectFit: 'cover', border: `1px solid ${token.colorBorderSecondary}` }} />
    ) : (
      <span style={{ width: 40, height: 40, borderRadius: 8, background: token.colorFillQuaternary, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', lineHeight: 0 }} dangerouslySetInnerHTML={{ __html: productIconSvg(r.category, r.iconKey, ICON_SIZE.thumb, token.colorTextSecondary) }} />
    );

  return (
    <div style={pageContainerStyle}>
      <PageHeader
        title={PAGE_TITLES['/products']}
        description="标准产品主数据：SKU/条码/SN 规则/规格质保 + 三级价格（指导价/工程价/经销价）+ 多级返利（一级/二级/设计师），联动智能报价、设备点位与知识库产品资料"
        extra={
          <Space wrap>
            <Button onClick={() => navigate('/quote')}>智能报价</Button>
            <Button onClick={() => navigate('/device-layout')}>设备点位</Button>
            <Button icon={<AppstoreOutlined />} onClick={() => setCatOpen(true)}>分类管理</Button>
            <Button icon={<CloudUploadOutlined />} onClick={() => { setIoOpen(true); void loadFormat(); }}>导入 / 导出</Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit()}>
              新增我的产品
            </Button>
            <Button icon={<RobotOutlined />} loading={aiBusy} disabled={!selectedIds.length} onClick={aiProcess}>
              AI 批量处理{selectedIds.length ? `（${selectedIds.length}）` : ''}
            </Button>

          </Space>
        }
      />

      <Card styles={{ body: { padding: '16px 20px 20px' } }}>
        <Space wrap style={{ marginBottom: 14 }} size={12}>
          <Segmented
            value={scope}
            onChange={(v) => setScope(String(v))}
            options={[
              { label: `公共产品库 ${counts.public}`, value: 'public' },
              { label: `我的产品库 ${counts.mine}`, value: 'mine' },
            ]}
          />
        </Space>

        {/* 筛选栏（1.5.9）：关键字 300ms 防抖、条件写进 URL，<768 折叠成「筛选（N）」 */}
        <div style={{ marginBottom: 12 }}>
          <ListFilterBar
            filters={filters}
            onPatch={patch}
            onReset={() => { reset(); setCatFilter(undefined); setBrandFilter(undefined); }}
            total={total}
            members={[]}
            searchPlaceholder="搜索名称 / 品牌 / 型号 / SKU / 条码 / SN"
            showDates={false}
            loading={loading}
            extraActiveCount={(catFilter ? 1 : 0) + (brandFilter ? 1 : 0)}
            extra={(
              <Space wrap size={8}>
                <Select placeholder="全部分类" allowClear style={{ width: 150 }} value={catFilter} onChange={setCatFilter} options={catOptions} />
                <Select placeholder="全部品牌" allowClear showSearch style={{ width: 150 }} value={brandFilter} onChange={setBrandFilter} options={brandOptions} />
              </Space>
            )}
          />
        </div>

        <AsyncState
          loading={loading}
          error={error}
          empty={rows.length === 0}
          onRetry={() => void loadProducts()}
          emptyText={emptyText}
        >
          <Table<ProductRow>
            rowKey="id"
            loading={loading}
            dataSource={rows}
            rowSelection={{
              selectedRowKeys: selectedIds,
              onChange: (keys) => setSelectedIds(keys as string[]),
            }}
            // 服务端分页：Table 只负责展示当前页与翻页回调，不自己切片（dataSource 已是这一页）
            pagination={{
              current: filters.page,
              pageSize: filters.pageSize,
              total,
              showSizeChanger: false,
              showTotal: (t) => `共 ${t} 条`,
              onChange: (p) => patch({ page: p }, { keepPage: true }),
            }}
            /*
             * 1.7.12：窄屏藏掉低频列后不再需要 1548 的定宽。
             * 定宽 + 隐藏列会留一大段空白，max-content 让宽度跟着实际列走。
             */
            scroll={{ x: 'max-content' }}
          columns={[
            {
              title: '产品',
              width: 210,
              // 横向滑动时把产品名钉住，否则滑到价格区就不知道在看哪一行
              fixed: 'left',
              render: (_, r) => (
                <Space size={10}>
                  {thumb(r)}
                  <div style={{ minWidth: 0 }}>
                    <Space size={4}>
                      <Text strong ellipsis style={{ maxWidth: 140 }}>{r.name}</Text>
                      {r.tenantId ? <Tag style={{ marginInlineEnd: 0 }}>我的</Tag> : null}
                    </Space>
                    <div><Text type="secondary" style={{ fontSize: 11 }}>SKU {r.sku || '—'}</Text></div>
                  </div>
                </Space>
              ),
            },
            { title: '分类', dataIndex: 'category', width: 96, render: (v: string) => <Tag style={{ marginInlineEnd: 0 }}>{catMeta(v).label}</Tag> },
            // 长文本列一律 `ellipsis: { showTitle: true }`：悬停能看全，且不会把行撑高、把表格顶出容器
            { title: '品牌/型号', width: 140, ellipsis: { showTitle: true }, render: (_, r) => <Text type="secondary" style={{ fontSize: 12 }}>{[r.brand, r.model].filter(Boolean).join(' · ') || '-'}</Text> },
            { title: '商品条码', dataIndex: 'barcode', width: 132, responsive: ['md'], /* 窄屏隐藏：手机上滑 3 屏才看到操作列 */ ellipsis: { showTitle: true }, render: (v: string) => (v ? <Text copyable={{ text: v, tooltips: false }} style={{ fontSize: 12 }}>{v}</Text> : <Text type="secondary">—</Text>) },
            { title: 'SN 码规则', dataIndex: 'snRule', width: 110, responsive: ['md'], /* 窄屏隐藏：手机上滑 3 屏才看到操作列 */ ellipsis: { showTitle: true }, render: (v: string) => v ? <Text code style={{ fontSize: 11 }}>{v}****</Text> : <Text type="secondary">—</Text> },
            { title: '规格参数', dataIndex: 'spec', width: 200, responsive: ['md'], /* 窄屏隐藏：手机上滑 3 屏才看到操作列 */ ellipsis: { showTitle: true }, render: (v: string) => <Tooltip title={v}><Text type="secondary" style={{ fontSize: 12 }}>{v || '-'}</Text></Tooltip> },
            { title: '质保', dataIndex: 'warranty', width: 64, responsive: ['md'], /* 窄屏隐藏：手机上滑 3 屏才看到操作列 */ align: 'center', render: (m: number) => (m >= 12 && m % 12 === 0 ? `${m / 12} 年` : `${m} 月`) },
            {
              title: '指导价 / 工程价 / 经销价',
              width: 182,
              sorter: (a, b) => a.priceRetail - b.priceRetail,
              render: (_, r) => (
                <div style={{ fontSize: 12, lineHeight: 1.7 }}>
                  <div><Text type="secondary">指导</Text> <Text strong>¥{r.priceRetail || 0}</Text></div>
                  <div><Text type="secondary">工程</Text> <Text>¥{r.priceProject || r.priceMin || 0}</Text></div>
                  <div><Text type="secondary">经销</Text> <Text>¥{r.priceDealer || 0}</Text></div>
                </div>
              ),
            },
            {
              title: '多级返利（一级/二级/设计师）',
              responsive: ['md'], /* 窄屏隐藏：派生价，手机上优先级最低 */
              width: 168,
              render: (_, r) => (
                <Space size={3} wrap>
                  <Tag style={{ marginInlineEnd: 0 }}>一级 {r.rebateL1}%</Tag>
                  <Tag style={{ marginInlineEnd: 0 }}>二级 {r.rebateL2}%</Tag>
                  <Tag style={{ marginInlineEnd: 0 }}>设计 {r.rebateDesigner}%</Tag>
                </Space>
              ),
            },
            { title: '布置提示', dataIndex: 'perRoom', width: 150, responsive: ['md'], /* 窄屏隐藏：手机上滑 3 屏才看到操作列 */ ellipsis: { showTitle: true }, render: (v: string) => <Tooltip title={v}><Text type="secondary" style={{ fontSize: 12 }}>{v || '-'}</Text></Tooltip> },
            {
              title: '操作',
              width: 96,
              fixed: 'right' as const,
              // 逐页验收：文字按钮在 1024 档把这一列挤到截断（「复制到我的库」六个字放不下）。
              // 改为图标按钮 + Tooltip 说明，固定右侧，窄屏也读得全。
              render: (_, r) =>
                r.tenantId === null ? (
                  <Space size={2}>
                    <Tooltip title="传图">
                      <Upload accept="image/jpeg,image/png,image/webp" showUploadList={false} beforeUpload={(f) => void quickUploadImage(r, f)}>
                        <Button size="small" type="text" icon={<PlusOutlined />} aria-label="传图" />
                      </Upload>
                    </Tooltip>
                    <Tooltip title="复制到我的库">
                      <Button size="small" type="text" icon={<CopyOutlined />} aria-label="复制到我的库" onClick={() => void copyToMine(r)} />
                    </Tooltip>
                  </Space>
                ) : (
                  <Space size={2}>
                    <Tooltip title="编辑">
                      <Button size="small" type="text" icon={<EditOutlined />} aria-label="编辑" onClick={() => openEdit(r)} />
                    </Tooltip>
                    <Popconfirm title={`删除「${r.name}」？`} onConfirm={() => void removeMine(r)}>
                      <Tooltip title="删除">
                        <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label="删除" />
                      </Tooltip>
                    </Popconfirm>
                  </Space>
                ),
            },
          ]}
          />
        </AsyncState>
        <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 10 }}>
          <ShopOutlined /> 联动规则：设备/灯光点位与智能报价的选品来源 = 公共库 + 我的库；每个产品都可上传自己的 PNG/JPG 主图（自动压缩至 1024px，产品图即点位图标，无图回退品类图标）；「内容提取」确认的产品资料自动同步到我的库；产品文案、品类归位与批量出图可在产品列表里一键处理。
        </Text>
      </Card>

      <Modal title={editing ? `编辑「${editing.name}」` : '新增我的产品'} open={editOpen} onCancel={() => setEditOpen(false)} onOk={() => void saveProduct()} okText="保存" confirmLoading={saving} destroyOnHidden width={720}>
        <Form form={form} layout="vertical" style={{ marginTop: 8 }}>
          <Divider titlePlacement="left" style={{ fontSize: 13, margin: '4px 0 12px' }}>基本信息</Divider>
          <Row gutter={12}>
            <Col span={15}>
              <Form.Item name="name" label="产品名称" rules={[{ required: true, message: '必填' }, { max: 60 }]}>
                <Input placeholder="如：智能中控屏 Pro" />
              </Form.Item>
            </Col>
            <Col span={9}>
              <Form.Item name="category" label="分类" rules={[{ required: true }]}>
                <Select options={catOptions} showSearch optionFilterProp="label" />
              </Form.Item>
            </Col>
            <Col span={9}>
              <Form.Item name="brand" label="品牌">
                <AutoComplete options={brandOptions} placeholder="选择已有或输入新品牌" maxLength={40} filterOption={(i, o) => (o?.value ?? '').toLowerCase().includes(i.toLowerCase())} />
              </Form.Item>
            </Col>
            <Col span={9}>
              <Form.Item name="model" label="型号"><Input maxLength={40} placeholder="如 X1-Pro" /></Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="unit" label="计量单位"><Input maxLength={10} placeholder="台/套/个" /></Form.Item>
            </Col>
            <Col span={24}>
              <Form.Item name="spec" label="规格参数" extra="协议/尺寸/供电等一行摘要，报价单与点位清单引用">
                <Input maxLength={120} placeholder="如：Zigbee 3.0 · 86 型暗装 · 单路 600W" />
              </Form.Item>
            </Col>
            <Col span={15}>
              <Form.Item name="perRoom" label="布置提示"><Input maxLength={60} placeholder="如：每个窗帘位 1 台" /></Form.Item>
            </Col>
            <Col span={9}>
              <Form.Item name="warranty" label="质保期（月）">
                <InputNumber min={0} max={600} step={12} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>

          <Divider titlePlacement="left" style={{ fontSize: 13, margin: '4px 0 12px' }}>编码标识</Divider>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="sku" label="商品编码 SKU" extra="门店内部订货号">
                <Input maxLength={40} placeholder="如 GW-1001" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="barcode" label="商品条码" extra="EAN-13/UPC，无则留空">
                <Input maxLength={20} placeholder="13 位数字" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="snRule" label="SN 码规则" extra="交付设备序列号前缀">
                <Input maxLength={40} placeholder="如 SJ-GW-" />
              </Form.Item>
            </Col>
          </Row>

          <Divider titlePlacement="left" style={{ fontSize: 13, margin: '4px 0 12px' }}>价格体系与多级返利</Divider>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="priceRetail" label="官方指导价（元）" extra="零售挂牌价/对外报价">
                <InputNumber min={0} max={10_000_000} style={{ width: '100%' }} prefix="¥" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="priceProject" label="工程价（元）" extra="批量/渠道成交价">
                <InputNumber min={0} max={10_000_000} style={{ width: '100%' }} prefix="¥" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="priceDealer" label="经销价（元）" extra="门店进货成本">
                <InputNumber min={0} max={10_000_000} style={{ width: '100%' }} prefix="¥" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="rebateL1" label="一级经销返点" extra="总代/一级渠道返点比例">
                <InputNumber min={0} max={100} style={{ width: '100%' }} suffix="%" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="rebateL2" label="二级分销返点" extra="门店/分销层级返点比例">
                <InputNumber min={0} max={100} style={{ width: '100%' }} suffix="%" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="rebateDesigner" label="设计师返点" extra="设计师/介绍人返点比例">
                <InputNumber min={0} max={100} style={{ width: '100%' }} suffix="%" />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item
            name="pricingMode"
            label="计价方式"
            extra="「按本单总价」用于整体安装服务、系统对接这类一次性收取的项：报价里数量恒为 1、单价即本单总价，避免同一笔钱既按设备又按服务费算两遍。"
          >
            <Select
              options={[
                { value: 'per_unit', label: '按数量计价（单价 × 数量）' },
                { value: 'per_order', label: '按本单总价（数量恒 1）' },
              ]}
            />
          </Form.Item>

          <Divider titlePlacement="left" style={{ fontSize: 13, margin: '4px 0 12px' }}>产品图</Divider>
          <Form.Item name="imageUrl">
            <Space orientation="vertical" style={{ width: '100%' }}>
              <Upload accept="image/jpeg,image/png,image/webp" showUploadList={false} beforeUpload={(f) => void uploadImage(f)}>
                <Button icon={<PlusOutlined />}>上传产品图（自动压缩，1:1 方形）</Button>
              </Upload>
              <Form.Item noStyle shouldUpdate>
                {() => {
                  const u = form.getFieldValue('imageUrl');
                  return u ? <Text type="secondary" style={{ fontSize: 12 }}>已上传：{u.split('/').pop()}，重新上传可替换；产品图即点位图标</Text> : <Text type="secondary" style={{ fontSize: 12 }}>不上传则点位显示品类图标</Text>;
                }}
              </Form.Item>
            </Space>
          </Form.Item>
        </Form>
      </Modal>

      {/* 导入 / 导出 */}
      <Modal
        title="导入 / 导出产品库"
        open={ioOpen}
        onCancel={() => setIoOpen(false)}
        footer={null}
        destroyOnHidden
        width={600}
        // 内容再长也在弹窗里滚，不让字段表与品类字典被顶到屏幕外看不见
        styles={{ body: { maxHeight: '68vh', overflowY: 'auto' } }}
      >
        <Divider titlePlacement="left" style={{ fontSize: 13, margin: '4px 0 10px' }}>导出我的产品库</Divider>
        <Text type="secondary" style={{ fontSize: 12 }}>
          导出后可用 Excel 打开改价、改规格，再导入回来。CSV 带 BOM，Excel 打开中文不乱码。
        </Text>
        <Space style={{ marginTop: 10 }} wrap>
          <Button icon={<DownloadOutlined />} onClick={() => exportProducts('csv')}>导出 CSV（给 Excel）</Button>
          <Button icon={<DownloadOutlined />} onClick={() => exportProducts('json')}>导出 JSON（给程序）</Button>
        </Space>

        <Divider titlePlacement="left" style={{ fontSize: 13, margin: '16px 0 10px' }}>导入产品文件</Divider>
        <Text type="secondary" style={{ fontSize: 12 }}>
          从品牌官网拿到的产品清单，按下面的<b>格式</b>整理成 CSV 或 JSON 再导进来。
          你自己的 Agent 可以照着这份格式去官网取数后直接生成文件。
        </Text>
        <Space style={{ marginTop: 10 }} wrap>
          <Button icon={<DownloadOutlined />} onClick={downloadTemplate} disabled={!fmt}>下载导入模板（CSV）</Button>
          <Button icon={<DownloadOutlined />} onClick={downloadFormatSpec} disabled={!fmt}>下载格式说明（给 Agent）</Button>
          <Button icon={<FileTextOutlined />} onClick={() => setFmtOpen(true)} disabled={!fmt}>查看格式说明</Button>
        </Space>
        <Form form={ioForm} layout="vertical" style={{ marginTop: 12 }} initialValues={{ updateExisting: true }}>
          <Form.Item
            name="updateExisting"
            valuePropName="checked"
            extra="同名同品牌的产品：勾选=更新已有那条，不勾=跳过。导入采用整批校验，任何一行有问题就整批不落库。"
          >
            <Checkbox>同名同品牌时更新已有产品</Checkbox>
          </Form.Item>
        </Form>
        <Upload
          accept=".csv,.json,text/csv,application/json"
          showUploadList={false}
          disabled={ioBusy}
          beforeUpload={(f) => {
            void doImport(f);
            return false;
          }}
        >
          <Button icon={<CloudUploadOutlined />} loading={ioBusy}>选择 CSV / JSON 文件导入</Button>
        </Upload>
      </Modal>

      {/* 导入格式说明（单独一个弹窗：字段表与品类字典内容长，挤在导入弹窗里会被屏幕截掉） */}
      <Modal
        title="导入格式说明"
        open={fmtOpen}
        onCancel={() => setFmtOpen(false)}
        footer={null}
        destroyOnHidden
        width={880}
        styles={{ body: { maxHeight: '72vh', overflowY: 'auto' } }}
      >
        {fmt ? (
          <>
            <Text type="secondary" style={{ fontSize: 12 }}>
              这份说明与系统实际校验是同一份来源，不会出现「文档写的和实际要求对不上」。
              你的 Agent 照着填就行；也可以关掉这个弹窗，在「导入 / 导出」里点
              「下载格式说明（给 Agent）」直接拿走这份文件。
            </Text>
            <Divider titlePlacement="left" style={{ fontSize: 13, margin: '14px 0 8px' }}>导入规则</Divider>
            <ul style={{ fontSize: 12, color: token.colorTextSecondary, paddingLeft: 18, margin: '0 0 4px' }}>
              {fmt.rules.map((r, i) => (<li key={i} style={{ marginBottom: 3 }}>{r}</li>))}
            </ul>
            <Divider titlePlacement="left" style={{ fontSize: 13, margin: '14px 0 8px' }}>字段清单</Divider>
            <div style={{ border: `1px solid ${token.colorBorderSecondary}`, borderRadius: 8 }}>
              <Table
                size="small"
                rowKey={(r) => r.name}
                dataSource={fmt.fields}
                pagination={false}
                scroll={{ x: 'max-content' }}
                columns={[
                  {
                    title: '字段',
                    dataIndex: 'name',
                    width: 150,
                    render: (v: string, r: ImportFormat['fields'][number]) => (
                      <span>
                        <code style={{ fontSize: 12 }}>{v}</code>
                        {r.required ? <Tag color="red" style={{ marginLeft: 4, fontSize: 10 }}>必填</Tag> : null}
                      </span>
                    ),
                  },
                  { title: '说明', dataIndex: 'desc', width: 250 },
                  {
                    title: '取值',
                    dataIndex: 'range',
                    render: (v: string | undefined, r: ImportFormat['fields'][number]) => (
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {/* default 为空串表示「没填就空着」，别显示成「默认 」 */}
                        {v ?? (r.default !== undefined && r.default !== ''
                          ? `默认 ${r.default}`
                          : '留空即可')}
                        {r.example !== undefined ? `　例 ${r.example}` : ''}
                      </Text>
                    ),
                  },
                ]}
              />
            </div>
            <Divider titlePlacement="left" style={{ fontSize: 13, margin: '14px 0 8px' }}>
              品类字典（<code style={{ fontSize: 12 }}>category</code> 只能填这些值）
            </Divider>
            <Space wrap size={4}>
              {fmt.categories.map((c) => (
                <Tag key={c.key} style={{ marginInlineEnd: 4 }}>
                  <code style={{ fontSize: 11 }}>{c.key}</code>
                  {' '}
                  {c.label}
                </Tag>
              ))}
            </Space>
          </>
        ) : (
          <Text type="secondary" style={{ fontSize: 12 }}>{fmtBusy ? '正在读取格式说明…' : '格式说明读取失败，关闭后重新打开'}</Text>
        )}
      </Modal>

      <Modal title="分类管理" open={catOpen} onCancel={() => setCatOpen(false)} footer={null} destroyOnHidden width={560}>
        <Text type="secondary" style={{ fontSize: 12 }}>预置 {catList.filter((c) => c.tenantId === null).length} 类覆盖市面主流智能家居品类；可按你的业务补充自定义分类（点位图标复用预置图标库）。</Text>
        <Form form={catForm} layout="vertical" initialValues={{ icon: 'radar', color: '#888888' }} style={{ marginTop: 12 }}>
          <Space.Compact block>
            <Form.Item name="label" label="新增分类名称" rules={[{ required: true, message: '必填' }, { max: 20 }]} style={{ flex: 1, marginRight: 8 }}>
              <Input placeholder="如：适老照护" />
            </Form.Item>
            <Form.Item name="icon" label="图标（57 款）" style={{ width: 130, marginRight: 8 }}>
              <Select
                open={catIconOpen}
                // antd 6：onDropdownVisibleChange → onOpenChange（旧名会刷弃用告警）
                onOpenChange={setCatIconOpen}
                options={PRODUCT_ICON_KEYS.map((k) => ({ value: k, label: k }))}
                popupMatchSelectWidth={false}
                // antd 6：dropdownStyle → styles.popup.root
                styles={{ popup: { root: { width: 348, padding: 8 } } }}
                labelRender={({ value }) => (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span dangerouslySetInnerHTML={{ __html: iconSvgByKey(String(value), ICON_SIZE.medium, token.colorTextSecondary) }} />
                    <Text type="secondary" style={{ fontSize: 11 }}>{String(value)}</Text>
                  </span>
                )}
                // antd 6：dropdownRender → popupRender
                popupRender={() => (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, 1fr)', gap: 2, maxHeight: 248, overflowY: 'auto' }}>
                    {PRODUCT_ICON_KEYS.map((k) => {
                      const selected = catForm.getFieldValue('icon') === k;
                      return (
                        <span
                          key={k}
                          title={k}
                          onClick={() => { catForm.setFieldValue('icon', k); setCatIconOpen(false); }}
                          style={{
                            display: 'inline-flex', width: 32, height: 32, borderRadius: 8,
                            alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
                            background: selected ? token.colorPrimaryBg : 'transparent',
                            boxShadow: selected ? `inset 0 0 0 1px ${token.colorPrimary}` : 'none',
                          }}
                          dangerouslySetInnerHTML={{ __html: iconSvgByKey(k, ICON_SIZE.medium, selected ? token.colorPrimary : token.colorTextSecondary) }}
                        />
                      );
                    })}
                  </div>
                )}
              />
            </Form.Item>
            <Form.Item name="color" label="颜色" style={{ width: 100 }} extra="只用于点位图标记底色">
              <ColorPicker presets={[{ label: '推荐', colors: COLOR_CHOICES }]} showText format="hex" disabledAlpha />
            </Form.Item>
          </Space.Compact>
          <Button type="primary" loading={catBusy} onClick={() => void addCategory()} block>添加自定义分类</Button>
        </Form>
        <div style={{ maxHeight: 300, overflowY: 'auto', marginTop: 14 }}>
          <Table<CategoryDef>
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={catList}
            scroll={{ x: 'max-content' }}
            columns={[
              // 图标给固定 32×32 居中盒子：原来 span 只有 inline-flex，在 44px 列里靠左，与右侧文字列视觉不齐
              { title: '', width: 44, align: 'center', render: (_, c) => (
                <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, borderRadius: 8, background: token.colorFillQuaternary, color: token.colorTextSecondary, flex: 'none' }} dangerouslySetInnerHTML={{ __html: iconSvgByKey(c.icon, ICON_SIZE.medium, token.colorTextSecondary) }} />
              ) },
              { title: '分类', render: (_, c) => <Space size={6}><Text>{c.label}</Text>{c.tenantId ? <Tag>自定义</Tag> : null}</Space> },
              { title: 'key', dataIndex: 'key', width: 120, render: (v: string) => <Text type="secondary" style={{ fontSize: 12 }}>{v}</Text> },
              {
                title: '操作',
                width: 64,
                render: (_, c) =>
                  c.tenantId ? (
                    <Popconfirm title={`删除分类「${c.label}」？`} onConfirm={() => void removeCategory(c)}>
                      <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`删除分类「${c.label}」`} title="删除分类" />
                    </Popconfirm>
                  ) : null,
              },
            ]}
          />
        </div>
      </Modal>
    </div>
  );
}
