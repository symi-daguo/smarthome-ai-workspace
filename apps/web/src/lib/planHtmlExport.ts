import type { PlanPage } from '../data/planThemes';
import { COMPARE_LEFT_LABEL, floorplanImages, floorplanTemplate, markerTemplate } from '../data/planTemplates';
import { deliverPointCount, type QuoteSummary } from './planPages';
import { COMPOSITE_WIDTH, catMeta, compositePoints } from './pointOverlay';
import { downloadBlob } from './download';
import { buildPlanHtml, type PlanHtmlDemo, type PlanHtmlFloorplan } from './planHtml';
import type { PlanDemoLighting, PlanDemoView } from './planDemo';

/**
 * 浏览器端「导出单文件离线 HTML」。
 *
 * 纯构建逻辑在 lib/planHtml.ts（Node 里也能跑，门禁直接断言它）；
 * 这里只做浏览器才能做的事：取图 → 压缩 → base64 → 下载。
 *
 * 压缩口径：长边 1600、WebP q80（浏览器不支持时回落 JPEG q80）。
 * 为什么不是原图：一张 4K 实拍就 3~5MB，几页图直接顶爆 8MB 预算，
 * 而离线件是给客户在手机/电脑上翻的，1600 长边已经足够清晰。
 */

const MAX_EDGE = 1600;
const QUALITY = 0.8;

export interface OfflineDemoInput {
  baseUrl: string | null;
  zones: {
    name: string;
    rect: { x: number; y: number; w: number; h: number };
    modes: { name: string; imageUrl: string | null; lighting: PlanDemoLighting | null }[];
  }[];
}

export interface ExportPlanHtmlOptions {
  title: string;
  store?: string;
  customer?: string;
  pages: PlanPage[];
  /** 页面配图地址（与 planSlide 同源：resolvePageImage）；没有图返回 null */
  pageImageSrc: (page: PlanPage) => string | null;
  demo?: OfflineDemoInput | null;
  videos?: { title: string; coverUrl?: string | null }[];
  /**
   * 户型与点位：与预览 / 分享页 / PPTX 同一份来源。
   *
   * 合成（底图 + 点位）必须在这里做 —— `compositePoints` 要 canvas，
   * 纯构建逻辑 lib/planHtml.ts 要能在 Node（门禁）里跑。
   */
  floorplan?: {
    floorplanUrl?: string | null;
    renderedFloorplanUrl?: string | null;
    layoutPoints?: { name: string; category: string; room?: string; x: number; y: number }[] | null;
    floorplanTemplate?: string | null;
    markerTemplate?: string | null;
  } | null;
  /** 设备清单与报价（服务端按真实点位 + 产品库参考价算好，与 PPTX 同一份） */
  quote?: QuoteSummary | null;
  /** 方案视觉风格（A~K）：离线件的颜色随主题走 */
  style?: string | null;
  fileName: string;
}

/** 在线查看器的演示视图 → 离线导出输入（两处共用同一份区域/模式数据） */
export function offlineDemoOf(view: PlanDemoView | null): OfflineDemoInput | null {
  if (!view) return null;
  return {
    baseUrl: view.baseImageUrl,
    zones: view.zones.map((z) => ({
      name: z.name,
      rect: z.rect,
      modes: z.modes.map((m) => ({ name: m.name, imageUrl: m.imageUrl, lighting: m.lighting })),
    })),
  };
}

/** 取图并转成内联 data URL；任何失败都返回 null（离线件宁可缺这一张，也不能整份导不出） */
async function fetchAsDataUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/') || blob.size === 0) return null;
    const bitmap = await loadBitmap(blob);
    if (!bitmap) return null;
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap as CanvasImageSource, 0, 0, w, h);
    if ('close' in bitmap && typeof bitmap.close === 'function') bitmap.close();
    let out = canvas.toDataURL('image/webp', QUALITY);
    // 老浏览器不认 WebP 时会静默回 PNG（体积暴涨），这里换成 JPEG
    if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', QUALITY);
    return out.startsWith('data:image/') ? out : null;
  } catch {
    return null;
  }
}

async function loadBitmap(blob: Blob): Promise<ImageBitmap | HTMLImageElement | null> {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(blob); } catch { /* 回落 Image 解码 */ }
  }
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

/** 生成并下载离线件；返回真实字节数与提示（超预算丢图、视频未内联等） */
export async function downloadPlanHtml(opts: ExportPlanHtmlOptions): Promise<{ bytes: number; notices: string[] }> {
  const cache = new Map<string, string | null>();
  const load = async (url: string | null | undefined): Promise<string | null> => {
    if (!url) return null;
    if (cache.has(url)) return cache.get(url) ?? null;
    const data = await fetchAsDataUrl(url);
    cache.set(url, data);
    return data;
  };

  const images: Record<string, string> = {};
  for (const page of opts.pages) {
    const src = opts.pageImageSrc(page);
    if (!src || images[src]) continue;
    const data = await load(src);
    if (data) images[src] = data;
  }

  let demo: PlanHtmlDemo | null = null;
  if (opts.demo) {
    const zones = [] as PlanHtmlDemo['zones'];
    for (const zone of opts.demo.zones) {
      const modes = [] as PlanHtmlDemo['zones'][number]['modes'];
      for (const mode of zone.modes) {
        modes.push({ name: mode.name, imageDataUrl: await load(mode.imageUrl), lighting: mode.lighting });
      }
      zones.push({ name: zone.name, rect: zone.rect, modes });
    }
    demo = { baseDataUrl: await load(opts.demo.baseUrl), zones };
  }

  const videos = [] as { title: string; coverDataUrl: string | null }[];
  for (const v of opts.videos ?? []) {
    videos.push({ title: v.title, coverDataUrl: await load(v.coverUrl) });
  }

  // 户型页：合成图（annotated）或左右对照（compare）。图都走上面的 load 再压缩，
  // 拿到的 data URL 直接内联 —— 离线件不允许任何外链。
  let floorplan: PlanHtmlFloorplan | null = null;
  if (opts.floorplan) {
    const im = floorplanImages(opts.floorplan);
    const tpl = floorplanTemplate(opts.floorplan.floorplanTemplate);
    const points = opts.floorplan.layoutPoints ?? [];
    const numbered = deliverPointCount(opts.floorplan) > 0;
    if (tpl === 'compare') {
      floorplan = {
        compareLeftDataUrl: await load(im.compareLeft),
        compareLeftLabel: COMPARE_LEFT_LABEL,
        compareRightDataUrl: await load(im.compareRight),
        compareRightLabel: im.compareRightLabel,
        points,
        numbered,
      };
    } else if (im.main) {
      let src = im.main;
      if (im.overlayPoints && points.length) {
        try {
          src = await compositePoints(im.main, points, COMPOSITE_WIDTH, markerTemplate(opts.floorplan.markerTemplate));
        } catch {
          /* 合成失败就用底图：宁可没徽章，也不要整页缺图 */
        }
      }
      floorplan = {
        // compositePoints 的产物已经是 data URL（1600 宽），不必再走一遍压缩
        mainDataUrl: src.startsWith('data:') ? src : await load(src),
        mainLabel: im.mainLabel,
        points,
        numbered,
      };
    }
  }

  const result = buildPlanHtml({
    title: opts.title,
    store: opts.store,
    customer: opts.customer,
    pages: opts.pages,
    images,
    demo,
    videos,
    style: opts.style ?? null,
    floorplan,
    quote: opts.quote ?? null,
    categoryLabel: (key) => catMeta(key).label,
  });
  downloadBlob(new Blob([result.html], { type: 'text/html;charset=utf-8' }), opts.fileName);
  return { bytes: result.bytes, notices: result.notices };
}
