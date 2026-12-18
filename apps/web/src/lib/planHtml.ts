import { PAGE_TYPE_LABEL, planTheme, resolvePageImage, type PlanPage, type PlanTheme } from '../data/planThemes';
import { COMPARE_LEFT_LABEL } from '../data/planTemplates';
import { POINT_ROWS_PER_PAGE, QUOTE_ROWS_PER_PAGE, floorplanListPageNo, quoteListPageNo, type QuoteSummary } from './planPages';
import { demoLightingFilter, demoStageIndex, type PlanDemoLighting } from './planDemo';
import { escapeHtml } from './htmlEscape';
import { customerPage } from './planSanitize';

// 转义实现放在 lib/htmlEscape.ts（与 Word 导出共用一份），
// 这里保留同名导出：check-plan-html 的回归脚本直接从 planHtml 取用。
export { escapeHtml } from './htmlEscape';

/**
 * 单文件离线 HTML 方案（1.5.0）。
 *
 * 目标：发给客户的文件**双击就能看** —— 不联网、不依赖任何外部资源、`file://` 直接打开。
 * 因此这里只做一件事：把方案文字与图片拼成一份自包含 HTML，
 * 所有图片必须是 `data:`（调用方负责压缩到长边 1600 / WebP q80），
 * 任何外链一律丢掉并给出明确提示，不静默变成裂图。
 *
 * 两条硬约束：
 * 1. **不导出 narration**：讲解稿是门店内部的销售话术，不是给客户看的
 * 2. 体积预算（默认 8MB）：超了就按优先级丢图，但**页面一条都不删**，
 *    并在文件里写明丢了什么 —— 静默少页比明确难看严重得多
 */

/** 默认体积预算（8MB） */
export const PLAN_HTML_BUDGET_BYTES = 8 * 1024 * 1024;

export interface PlanHtmlDemoMode {
  name: string;
  /** 已内联的模式图（data URL）；没有则只按灯光参数演示 */
  imageDataUrl?: string | null;
  lighting?: PlanDemoLighting | null;
}

export interface PlanHtmlDemoZone {
  name: string;
  rect: { x: number; y: number; w: number; h: number };
  modes: PlanHtmlDemoMode[];
}

export interface PlanHtmlDemo {
  baseDataUrl?: string | null;
  zones: PlanHtmlDemoZone[];
}

export interface PlanHtmlVideo {
  title: string;
  /** 视频封面（data URL）；没有就只留说明 */
  coverDataUrl?: string | null;
}

export interface PlanHtmlInput {
  title: string;
  store?: string;
  customer?: string;
  /** 交付页序（调用方走 planPages.deliverPages 拿到） */
  pages: PlanPage[];
  /** 页面配图：原始地址 → 已内联的 data URL（未命中的页就不配图） */
  images?: Record<string, string>;
  demo?: PlanHtmlDemo | null;
  videos?: PlanHtmlVideo[];
  /**
   * 方案视觉风格（A~K）。
   *
   * 1.7.15 之前离线件写死了一套暖咖色，11 套主题导出结果**完全相同** ——
   * 客户在工作台/分享页看到的风格与拿到的离线件不是一个东西。
   * 现在页面底色/文字/强调色全部由 `planTheme(style)` 注入 CSS 变量。
   */
  style?: string | null;
  /**
   * 户型页画面：合成好的 data URL（合成在浏览器里做，Node 里没有 canvas）。
   *
   * 为什么由调用方给图而不是这里自己合成：`compositePoints` 要 canvas，
   * 而这份构建逻辑要能在 Node（门禁）里跑出与浏览器相同的 HTML 结构。
   */
  floorplan?: PlanHtmlFloorplan | null;
  /** 设备清单与报价（与 PPTX / 分享页同一份数据） */
  quote?: QuoteSummary | null;
  /** 品类 key → 中文名（浏览器端传 catMeta；纯 Node 环境默认原样显示 key） */
  categoryLabel?: (key: string) => string;
  /** 体积预算，默认 8MB（门禁会用更小的预算验证降级路径） */
  budgetBytes?: number;
}

/**
 * 户型页在离线件里的画面。
 *
 * `annotated` 用 mainDataUrl（底图 + 点位已经合成在一张图里，与预览/PPTX 同一张）；
 * `compare` 用左右两张（左客户原图 / 右 AI 精装修效果图，都不叠点位）。
 */
export interface PlanHtmlFloorplan {
  mainDataUrl?: string | null;
  mainLabel?: string;
  compareLeftDataUrl?: string | null;
  compareLeftLabel?: string;
  compareRightDataUrl?: string | null;
  compareRightLabel?: string;
  /** 真实点位（与图上徽章同序：编号 = 下标 + 1） */
  points?: { name: string; category: string; room?: string }[] | null;
  /** 图上有没有编号徽章（决定是否列编号清单，口径同 deliverPointCount） */
  numbered?: boolean;
}

export interface PlanHtmlResult {
  html: string;
  bytes: number;
  /** 给门店看的提示（丢了哪些图、视频没内联等） */
  notices: string[];
  /** 内联的图片张数（调研用，门禁也会断言） */
  imageCount: number;
}

/** 只接受内联图片；外链、相对路径一律视为没有（离线件不能有外部请求） */
function safeDataUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(raw) ? raw : null;
}

const clamp01 = (n: number): number => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));
const pct = (n: number): string => `${(clamp01(n) * 100).toFixed(3)}%`;

const encoder = new TextEncoder();
const byteLen = (s: string): number => encoder.encode(s).length;

/** 页内配图：门店配过的页型图优先（与预览/PPT 同一口径） */
function pageImageUrl(page: PlanPage): string | null {
  const url = resolvePageImage(page);
  return url ? url : null;
}

interface DemoTemplate {
  html: string;
  used: string[];
}

function demoSlideHtml(demo: PlanHtmlDemo, indexNo: number, allow: Set<string>): DemoTemplate {
  const used: string[] = [];
  const base = safeDataUrl(demo.baseDataUrl);
  const baseOk = Boolean(base) && allow.has('base');
  if (baseOk && base) used.push(base);

  const layers: string[] = [];
  const rows: string[] = [];

  demo.zones.forEach((z, zi) => {
    const rect = {
      x: clamp01(z.rect.x),
      y: clamp01(z.rect.y),
      w: clamp01(z.rect.w),
      h: clamp01(z.rect.h),
    };
    const buttons: string[] = [];
    z.modes.forEach((m, mi) => {
      const key = `${zi}-${mi}`;
      const img = safeDataUrl(m.imageDataUrl);
      const keepImg = Boolean(img) && allow.has(key);
      if (keepImg && img) used.push(img);
      const filter = escapeHtml(demoLightingFilter(m.lighting));
      if (keepImg && img) {
        layers.push(`<img class="demo-layer" data-demo-layer="${key}" alt="" src="${img}" style="left:${pct(rect.x)};top:${pct(rect.y)};width:${pct(rect.w)};height:${pct(rect.h)};object-fit:cover;filter:${filter}">`);
      } else if (baseOk && base) {
        // 没有替身图：把底图同一位置复制一份、按区域裁切后加滤镜（与在线查看器同一做法）
        const clip = `inset(${pct(rect.y)} ${pct(1 - rect.x - rect.w)} ${pct(1 - rect.y - rect.h)} ${pct(rect.x)})`;
        layers.push(`<div class="demo-layer" data-demo-layer="${key}" style="inset:0;clip-path:${clip};filter:${filter}"><img alt="" src="${base}" style="width:100%;height:100%;object-fit:contain"></div>`);
      }
      buttons.push(`<button type="button" class="mode-btn" data-demo-btn="${key}" aria-pressed="false" style="min-width:44px;min-height:44px">${escapeHtml(m.name)}</button>`);
    });
    layers.push([
      `<button type="button" class="hotspot" data-demo-zone="${zi}" aria-pressed="false" `,
      `aria-label="${escapeHtml(z.name)}区域" `,
      `style="left:${pct(rect.x)};top:${pct(rect.y)};width:${pct(rect.w)};height:${pct(rect.h)}">`,
      `<span>${escapeHtml(z.name)}</span></button>`,
    ].join(''));
    rows.push(`<div class="zone-row"><span class="zone-name">${escapeHtml(z.name)}</span>${buttons.join('')}</div>`);
  });

  const html = [
    '<section class="slide demo-slide" data-demo-slide="1" aria-label="互动演示">',
    `<header><span class="no">${String(indexNo + 1).padStart(2, '0')}</span><span class="type">互动演示</span></header>`,
    '<h2>点区域，看看不同模式</h2>',
    `<p class="sub">${escapeHtml(`${demo.zones.length} 个区域 · 点区域或下方模式即可切换`)}</p>`,
    '<div class="demo-stage">',
    baseOk && base ? `<img class="demo-base" data-demo-base alt="演示底图" src="${base}">` : '<div class="demo-empty">演示底图未内联，模式按灯光参数生效</div>',
    layers.join(''),
    '</div>',
    '<div class="demo-modes">',
    rows.join(''),
    '<p class="hint">再点一次同一个模式可回到原始画面。</p>',
    '</div>',
    '</section>',
  ].join('');
  return { html, used };
}

/** 金额写法与预览 / PPTX 同一套（¥ + 千分位，四舍五入到元） */
const yuan = (n: number): string => `¥${Math.round(n).toLocaleString('zh-CN')}`;

/**
 * 户型页：与 PlanSlide 的 FloorplanSlide / PPTX 的 floorplanSlide 同一画面。
 *
 * 1.7.15 之前离线件的户型页**一张图都没有** —— 客户单独收到这份文件时，
 * 「每一台设备装在哪」那个页面只剩一段文字。合成图（底图 + 点位）由调用方在
 * 浏览器里做好传进来，这里只负责版式与转义。
 */
function floorplanSlideHtml(
  page: PlanPage,
  indexNo: number,
  fp: PlanHtmlFloorplan | null,
  listNo: number,
  catLabel: (key: string) => string,
): string {
  const main = safeDataUrl(fp?.mainDataUrl);
  const left = safeDataUrl(fp?.compareLeftDataUrl);
  const right = safeDataUrl(fp?.compareRightDataUrl);
  const points = fp?.points ?? [];
  const numbered = Boolean(fp?.numbered);
  const start = listNo * POINT_ROWS_PER_PAGE;
  const rows = numbered ? points.slice(start, start + POINT_ROWS_PER_PAGE) : [];
  const more = numbered ? Math.max(0, points.length - start - rows.length) : 0;

  const figures = left
    ? [
      `<figure class="fp-fig"><img data-floorplan-img alt="" src="${left}"><figcaption>${escapeHtml(fp?.compareLeftLabel || COMPARE_LEFT_LABEL)}</figcaption></figure>`,
      right || left
        ? `<figure class="fp-fig"><img data-floorplan-img alt="" src="${right || left}"><figcaption>${escapeHtml(fp?.compareRightLabel || '暂无 AI 精装修效果图')}</figcaption></figure>`
        : '',
    ].join('')
    : main
      ? `<figure class="fp-fig"><img data-floorplan-img alt="" src="${main}"><figcaption>${escapeHtml(fp?.mainLabel || '客户户型图')}</figcaption></figure>`
      : '';

  // 品类汇总：图上没有编号徽章时（render / compare / icon 模版）靠它给设备信息
  const summary = new Map<string, number>();
  for (const pt of points) summary.set(pt.category, (summary.get(pt.category) ?? 0) + 1);
  const summaryHtml = [...summary.entries()]
    .map(([c, n]) => `<span class="fp-cat">${escapeHtml(catLabel(c))} ${n}</span>`)
    .join('');

  const rowsHtml = rows.length
    ? `<ol class="fp-list" start="${start + 1}">${rows.map((pt) => (
      `<li><b>${escapeHtml(pt.name)}</b>${pt.room ? `<span>${escapeHtml(pt.room)}</span>` : ''}<em>${escapeHtml(catLabel(pt.category))}</em></li>`
    )).join('')}</ol>`
    : '';

  return [
    `<section class="slide" data-page-index="${indexNo}" data-page-type="floorplan">`,
    '<header>',
    `<span class="no">${String(indexNo + 1).padStart(2, '0')}</span>`,
    `<span class="type">${escapeHtml(PAGE_TYPE_LABEL[page.type] ?? '户型与设备点位')}</span>`,
    '</header>',
    `<h2>${escapeHtml(page.heading)}</h2>`,
    page.subtitle ? `<p class="sub">${escapeHtml(page.subtitle)}</p>` : '',
    figures ? `<div class="fp-stage">${figures}</div>` : '<div class="fp-empty">户型图未能内联（离线件不含外链图片）</div>',
    page.body ? `<p class="text">${escapeHtml(page.body)}</p>` : '',
    summaryHtml ? `<div class="fp-cats">${summaryHtml}</div>` : '',
    rowsHtml,
    more > 0 ? `<p class="hint">续下页 · 还有 ${more} 台</p>` : '',
    page.quote ? `<blockquote>${escapeHtml(page.quote)}</blockquote>` : '',
    '</section>',
  ].join('');
}

/**
 * 报价页：与 PlanSlide 的 QuoteSlide / PPTX 的 quoteSlide 同一份数据、同一套分页。
 *
 * 1.7.15 之前离线件的报价页只有标题和一张餐桌照 —— 客户拿到的文件里
 * 没有「买了哪几台、各多少钱」。这张表的数据本来就随 `quoteSummary` 传过来了。
 */
function quoteSlideHtml(
  page: PlanPage,
  indexNo: number,
  sum: QuoteSummary | null,
  quoteNo: number,
  catLabel: (key: string) => string,
): string {
  const all = sum?.items ?? [];
  const start = quoteNo * QUOTE_ROWS_PER_PAGE;
  const rows = all.slice(start, start + QUOTE_ROWS_PER_PAGE);
  const isLast = !sum || start + rows.length >= all.length;
  const pageSubtotal = rows.reduce((s, it) => s + it.subtotal, 0);
  const body = rows.length
    ? [
      '<div class="quote-wrap">',
      '<table class="quote"><thead><tr>',
      '<th>序号</th><th>设备名称</th><th>品类</th><th class="num">数量</th><th class="num">参考单价</th><th class="num">小计</th>',
      '</tr></thead><tbody>',
      rows.map((it, ri) => [
        '<tr>',
        `<td class="no-cell">${start + ri + 1}</td>`,
        `<td class="name-cell">${escapeHtml(it.name)}</td>`,
        `<td>${escapeHtml(catLabel(it.category))}</td>`,
        `<td class="num">${it.qty}</td>`,
        `<td class="num">${yuan(it.unitPrice)}</td>`,
        `<td class="num strong">${yuan(it.subtotal)}</td>`,
        '</tr>',
      ].join('')).join(''),
      '</tbody></table>',
      '</div>',
      '<div class="quote-total">',
      isLast
        ? `<span>设备 ${yuan(sum?.total ?? 0)}</span><span>安装调试 ${sum?.installRate ?? 0}% ${yuan(sum?.installFee ?? 0)}</span><b>整包合计 ${yuan(sum?.grandTotal ?? 0)}</b>`
        : `<span>本页小计</span><b>${yuan(pageSubtotal)}</b>`,
      '</div>',
    ].join('')
    : '<p class="hint">本套方案未产生设备报价。</p>';

  return [
    `<section class="slide" data-page-index="${indexNo}" data-page-type="quote">`,
    '<header>',
    `<span class="no">${String(indexNo + 1).padStart(2, '0')}</span>`,
    `<span class="type">${escapeHtml(PAGE_TYPE_LABEL[page.type] ?? '设备清单与报价')}</span>`,
    rows.length ? `<span class="meta">共 ${sum?.kindCount ?? 0} 种设备 · ${sum?.deviceCount ?? 0} 台</span>` : '',
    '</header>',
    `<h2>${escapeHtml(page.heading)}</h2>`,
    page.subtitle ? `<p class="sub">${escapeHtml(page.subtitle)}</p>` : '',
    body,
    '<p class="hint">说明：设备价为参考零售价；安装调试费按设备价比例计取（比例在工作台设置里定）。辅材与特殊施工费用按现场实际情况另计。</p>',
    page.quote ? `<blockquote>${escapeHtml(page.quote)}</blockquote>` : '',
    '</section>',
  ].join('');
}

/** 单页 HTML：文字全部转义，配图只在有 data URL 时出现 */
function pageSlideHtml(page: PlanPage, indexNo: number, img: string | null): string {
  const bullets = page.bullets
    .filter((b) => b && b.trim())
    .map((b) => `<li>${escapeHtml(b)}</li>`)
    .join('');
  return [
    `<section class="slide" data-page-index="${indexNo}" data-page-type="${escapeHtml(page.type)}">`,
    '<header>',
    `<span class="no">${String(indexNo + 1).padStart(2, '0')}</span>`,
    `<span class="type">${escapeHtml(PAGE_TYPE_LABEL[page.type] ?? '方案页')}</span>`,
    '</header>',
    `<h2>${escapeHtml(page.heading)}</h2>`,
    page.subtitle ? `<p class="sub">${escapeHtml(page.subtitle)}</p>` : '',
    img ? `<div class="art"><img data-page-img alt="" src="${img}"></div>` : '',
    page.body ? `<p class="text">${escapeHtml(page.body)}</p>` : '',
    bullets ? `<ul class="points">${bullets}</ul>` : '',
    page.quote ? `<blockquote>${escapeHtml(page.quote)}</blockquote>` : '',
    '</section>',
  ].join('');
}

const STYLE = `
:root{color-scheme:light}
*{box-sizing:border-box}
/* 主题色不写在这里：由 themeStyle(planTheme(style)) 注入到 :root 的变量上。
   1.7.15 之前页面底色/正文/强调/次要文字等 6 个色值直接写死在样式里，
   于是 11 套主题导出的离线件**完全相同** —— 客户在工作台看到的风格与文件里不是一个东西。
   body 背景是「舞台外的桌面」，固定深色（与分享页的深色留边同一观感），不跟主题走。 */
body{margin:0;background:#0b0c0e;color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}
/* 演示台与在线分享页同一套比例规则（1.5.4）：
   宽度先由「可用高度 × 16:9」反推、再与可用宽度取小，宽屏随之放大；
   原来固定 max-width:1120，2560 上只占 44%，两边全是黑边。
   第一行 width 是给不支持 min()/dvh 的旧浏览器的退路（退化成整宽）。
   字号跟着画布走（cqw = 画布宽度的百分比）：只放大画布不放大字号，
   2560 上就是「一张大海报配 15px 小字」，和分享页（PlanSlide 用 cqw）对不上。 */
.deck{container-type:inline-size;width:calc(100% - 32px);width:min(calc(100% - 32px),calc((100dvh - 96px) * 16 / 9));margin:0 auto;padding:20px 0 96px}
.slide{display:none;background:var(--bg);color:var(--text);border-radius:16px;padding:2.1cqw 2.4cqw;box-shadow:0 8px 28px rgba(0,0,0,.28)}
.slide.active{display:block}
header{display:flex;align-items:center;gap:10px;margin-bottom:.7cqw}
.no{font-weight:800;color:var(--accent);letter-spacing:.08em;font-size:clamp(13px,1.05cqw,24px)}
.type{font-size:clamp(12px,1cqw,22px);font-weight:700;color:var(--sub)}
.meta{margin-left:auto;font-size:clamp(11px,.95cqw,20px);color:var(--sub);font-variant-numeric:tabular-nums}
h2{margin:.5cqw 0 .6cqw;font-size:clamp(20px,2.3cqw,52px);line-height:1.3;color:var(--text)}
.sub{margin:0 0 1cqw;color:var(--sub);font-size:clamp(13px,1.1cqw,24px)}
.art{margin:1.1cqw 0;border-radius:12px;overflow:hidden;background:var(--surface)}
.art img{display:block;width:100%;max-height:52vh;object-fit:contain;margin:0 auto}
.text{white-space:pre-line;line-height:1.85;color:var(--text);opacity:.88;font-size:clamp(14px,1.1cqw,24px)}
.points{margin:1.1cqw 0 0;padding-left:20px;line-height:1.9;font-size:clamp(13px,1.05cqw,23px)}
blockquote{margin:1.2cqw 0 0;padding:.8cqw 1.2cqw;border-left:4px solid var(--accent);background:var(--surface);color:var(--text);opacity:.9;font-style:italic;font-size:clamp(13px,1.05cqw,23px)}
/* 户型页：合成图（底图 + 点位）与编号清单 */
.fp-stage{display:flex;gap:1.2cqw;margin:1.1cqw 0}
.fp-fig{position:relative;flex:1;margin:0;border-radius:12px;overflow:hidden;background:var(--surface);border:1px solid var(--accent-soft)}
.fp-fig img{display:block;width:100%;max-height:56vh;object-fit:contain;margin:0 auto}
.fp-fig figcaption{position:absolute;left:0;right:0;bottom:0;padding:.5cqw 1cqw;background:rgba(15,10,5,.58);color:#fff;font-size:clamp(11px,1cqw,20px);font-weight:700}
.fp-empty{margin:1.1cqw 0;padding:2cqw;border-radius:12px;background:var(--surface);color:var(--sub);font-size:clamp(12px,1cqw,20px)}
.fp-cats{display:flex;flex-wrap:wrap;gap:8px;margin:.6cqw 0 0}
.fp-cat{padding:4px 10px;border-radius:999px;background:var(--accent-soft);color:var(--text);font-size:clamp(11px,1cqw,20px);font-weight:700}
.fp-list{columns:2;column-gap:2cqw;margin:1cqw 0 0;padding-left:1.2cqw;font-size:clamp(12px,1.02cqw,21px);line-height:1.8}
.fp-list li{break-inside:avoid;margin-bottom:.3cqw}
.fp-list li b{color:var(--text)}
.fp-list li span{margin-left:8px;color:var(--accent);font-size:.92em}
.fp-list li em{margin-left:8px;color:var(--sub);font-style:normal;font-size:.92em}
/* 报价页：与 PPTX 同列次序、同分页（每页 14 行） */
.quote-wrap{margin:1.1cqw 0 0;overflow-x:auto;border-radius:10px}
table.quote{width:100%;border-collapse:collapse;font-size:clamp(12px,1.02cqw,21px);font-variant-numeric:tabular-nums}
table.quote th{background:var(--accent);color:var(--on-accent);text-align:left;font-weight:800;padding:.55cqw .8cqw;white-space:nowrap}
table.quote td{padding:.5cqw .8cqw;border-bottom:1px solid var(--accent-soft);color:var(--text)}
table.quote tr:nth-child(even) td{background:var(--surface)}
table.quote .num{text-align:right;white-space:nowrap}
table.quote .no-cell{color:var(--accent);font-weight:800}
table.quote .name-cell{font-weight:700}
table.quote .strong{font-weight:800}
.quote-total{display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:baseline;gap:12px;margin-top:.8cqw;font-size:clamp(12px,1.02cqw,21px);color:var(--sub)}
.quote-total b{color:var(--accent);font-size:1.18em}
.demo-stage{position:relative;width:100%;aspect-ratio:16/9;background:#14161a;border-radius:12px;overflow:hidden;margin:8px 0 14px}
.demo-base{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
.demo-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#c9c2b8;font-size:13px}
.demo-layer{position:absolute;opacity:0;transition:opacity .32s ease}
.hotspot{position:absolute;min-width:44px;min-height:44px;padding:0;border:2px dashed #ffffffaa;border-radius:8px;background:transparent;cursor:pointer}
.hotspot span{position:absolute;left:4px;top:4px;padding:2px 8px;border-radius:999px;background:rgba(15,10,5,.6);color:#fff;font-size:11px;white-space:nowrap}
.hotspot[aria-pressed="true"]{border:2px solid var(--accent);background:var(--accent-soft)}
.demo-modes{display:flex;flex-direction:column;gap:8px}
.zone-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.zone-name{font-size:12px;color:var(--sub);min-width:48px}
.mode-btn{min-width:44px;min-height:44px;padding:8px 16px;border-radius:999px;border:1px solid var(--accent-soft);background:transparent;color:var(--text);font-size:13px;font-weight:700;cursor:pointer}
.mode-btn[aria-pressed="true"]{background:var(--accent);border-color:transparent;color:var(--on-accent)}
.hint{margin:4px 0 0;font-size:11px;color:var(--sub)}
.nav{position:fixed;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;gap:12px;padding:12px;background:rgba(11,12,14,.9)}
.nav button{min-width:44px;min-height:44px;padding:0 18px;border-radius:999px;border:1px solid #ffffff2e;background:#1b1d22;color:#fff;font-size:13px;font-weight:700;cursor:pointer}
.nav button:disabled{opacity:.4;cursor:not-allowed}
#counter{color:#ffffffb0;font-size:13px;font-variant-numeric:tabular-nums}
.notice{white-space:normal;background:#fff8e6;border:1px solid #f0d9a8;color:#7a5a12;border-radius:12px;padding:12px 16px;margin:0 0 16px;font-size:13px;line-height:1.7}
.notice ul{margin:6px 0 0;padding-left:20px}
footer{margin-top:18px;color:var(--sub);font-size:clamp(11px,.9cqw,18px)}
.video-card{border:1px solid var(--accent-soft);border-radius:12px;padding:12px;margin:10px 0}
.video-card img{display:block;width:100%;max-height:38vh;object-fit:cover;border-radius:8px}
.video-card p{margin:8px 0 0;font-size:clamp(12px,1cqw,20px);color:var(--sub)}
@media (prefers-reduced-motion: reduce){.demo-layer{transition:none!important}}
@media print{.nav{display:none}.slide{display:block!important;break-after:page;box-shadow:none}}
`;

/** hex → rgba 字符串（主题里的强调色要按透明度派生，写成 rgba 才能在旧浏览器上也生效） */
function rgba(hexColor: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hexColor.trim());
  if (!m) return hexColor;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/**
 * 主题变量：离线件的颜色全部来自 `planTheme(style)`。
 *
 * 只注入「页面用得到的」6 个角色色 + 两个派生色；
 * 强调色上的文字色按主题明暗选（深色主题强调色偏亮，压白字会看不清）。
 */
function themeStyle(t: PlanTheme): string {
  return `:root{--bg:${t.bg};--surface:${t.surface};--text:${t.text};--sub:${t.sub};--accent:${t.accent};`
    + `--accent-soft:${rgba(t.accent, 0.16)};--accent-line:${rgba(t.accent, 0.36)};`
    + `--on-accent:${t.dark ? t.bg : '#ffffff'}}`;
}

/**
 * 演示层与页面层拼装前的「图片预算」：按优先级保留。
 *
 * 丢弃顺序：视频封面 → 演示模式图 → 页面配图（从后往前）→ 演示底图。
 * 底图最后丢：没有底图，灯光模式就演示不了，那是整套交互演示的根。
 */
function buildOnce(input: PlanHtmlInput, allow: Set<string>, notices: string[]): { html: string; imageCount: number } {
  const pages = input.pages;
  const demoIndex = input.demo ? demoStageIndex(pages) : -1;
  const catLabel = input.categoryLabel ?? ((k: string) => k);
  const slides: string[] = [];
  let imageCount = 0;
  /**
   * 户型页的两张图（compare）与主图各自独立预算：
   * 图被丢掉时不画图，但页与清单一条不少 —— 与页面配图的降级口径一致。
   */
  const fpImage = (key: string, raw: string | null | undefined): string | null => {
    const data = safeDataUrl(raw);
    if (!data || !allow.has(key)) return null;
    imageCount += 1;
    return data;
  };
  pages.forEach((rawPage, i) => {
    // 客户可见出口净化：离线件是**单独发给客户**的文件，比页面更要紧。
    // 页序来自 deliverPages 时这里已是净化后的值（幂等），直接调 buildPlanHtml
    // 的调用方（门禁 / 单页调试）也不会把「待客户确认」带出去。
    const page = customerPage(rawPage);
    if (i === demoIndex && input.demo) {
      const d = demoSlideHtml(input.demo, i, allow);
      imageCount += d.used.length;
      slides.push(d.html);
    }
    if (page.type === 'floorplan') {
      const fp = input.floorplan;
      slides.push(floorplanSlideHtml(page, i, fp ? {
        ...fp,
        mainDataUrl: fpImage('fp-main', fp.mainDataUrl),
        compareLeftDataUrl: fpImage('fp-left', fp.compareLeftDataUrl),
        compareRightDataUrl: fpImage('fp-right', fp.compareRightDataUrl),
      } : null, floorplanListPageNo(pages, i), catLabel));
      return;
    }
    if (page.type === 'quote') {
      slides.push(quoteSlideHtml(page, i, input.quote ?? null, quoteListPageNo(pages, i), catLabel));
      return;
    }
    const raw = pageImageUrl(page);
    const data = raw ? safeDataUrl(input.images?.[raw]) : null;
    const keep = data && allow.has(`page-${i}`);
    if (keep) imageCount += 1;
    slides.push(pageSlideHtml(page, i, keep ? (data as string) : null));
  });
  if (input.demo && demoIndex >= pages.length) {
    const d = demoSlideHtml(input.demo, pages.length, allow);
    imageCount += d.used.length;
    slides.push(d.html);
  }
  // 视频：不内联，保留封面与说明（「不能静默丢」）
  if (input.videos?.length) {
    const cards = input.videos.map((v, vi) => {
      const cover = safeDataUrl(v.coverDataUrl);
      const keep = cover && allow.has(`video-${vi}`);
      if (keep) imageCount += 1;
      return [
        '<div class="video-card">',
        keep ? `<img alt="" src="${cover}">` : '',
        `<p>${escapeHtml(v.title || `场景视频 ${vi + 1}`)}</p>`,
        '</div>',
      ].join('');
    }).join('');
    slides.push([
      '<section class="slide" data-video-slide="1" aria-label="场景视频">',
      `<header><span class="no">${String(pages.length + 1).padStart(2, '0')}</span><span class="type">场景视频</span></header>`,
      '<h2>场景视频</h2>',
      '<p class="sub">离线件不内联视频（文件会超出体积上限），下方保留封面与标题。</p>',
      cards,
      '<p class="hint">要观看视频，请打开门店发来的在线方案链接。</p>',
      '</section>',
    ].join(''));
  }

  const noticeHtml = notices.length
    ? `<div class="notice"><strong>交付说明</strong><ul>${notices.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul></div>`
    : '';

  const title = input.title || '智能家居方案';
  const html = [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data: blob:; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'">',
    `<title>${escapeHtml(title)} · 离线方案</title>`,
    // 主题变量在前、样式表在后：11 套主题的导出色由这一行决定
    `<style>${themeStyle(planTheme(input.style ?? 'A'))}${STYLE}</style>`,
    '</head>',
    '<body>',
    '<div class="deck">',
    noticeHtml,
    slides.join(''),
    `<footer>${escapeHtml(input.store || '智能家居服务商')}${input.customer ? ` · ${escapeHtml(input.customer)}` : ''} · 实际配置与报价以门店方案师现场确认为准</footer>`,
    '</div>',
    '<nav class="nav" aria-label="翻页">',
    '<button type="button" id="prev">上一页</button>',
    '<span id="counter" aria-live="polite"></span>',
    '<button type="button" id="next">下一页</button>',
    '</nav>',
    '<pre id="plan-probe" hidden></pre>',
    `<script>${CLIENT_SCRIPT}</script>`,
    '</body>',
    '</html>',
  ].join('');
  return { html, imageCount };
}

/**
 * 客户端脚本（原生 JS，零依赖）。
 *
 * 除了翻页与模式切换，还带一个**亮度探针**：headless Chrome 打开导出件后，
 * 用它读页面里真实的滤镜与图片像素，证明「睡眠模式确实明显比明亮模式暗」。
 * 探针结果写进 `#plan-probe`，不联网、不外传。
 */
const CLIENT_SCRIPT = `
(function(){
  var slides = [].slice.call(document.querySelectorAll('.slide'));
  var idx = 0;
  function show(n){
    if (!slides.length) return;
    idx = Math.max(0, Math.min(slides.length - 1, n));
    slides.forEach(function(s, i){ s.className = s.className.replace(/\\s*active/, '') + (i === idx ? ' active' : ''); });
    var prev = document.getElementById('prev'), next = document.getElementById('next'), c = document.getElementById('counter');
    if (prev) prev.disabled = idx === 0;
    if (next) next.disabled = idx >= slides.length - 1;
    if (c) c.textContent = (idx + 1) + ' / ' + slides.length;
  }
  var active = {};
  function paint(){
    [].slice.call(document.querySelectorAll('[data-demo-btn]')).forEach(function(b){
      var key = b.getAttribute('data-demo-btn');
      var z = key.split('-')[0];
      var on = active[z] === key;
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    [].slice.call(document.querySelectorAll('[data-demo-zone]')).forEach(function(h){
      var z = h.getAttribute('data-demo-zone');
      h.setAttribute('aria-pressed', active[z] ? 'true' : 'false');
    });
    [].slice.call(document.querySelectorAll('[data-demo-layer]')).forEach(function(l){
      l.style.opacity = active[l.getAttribute('data-demo-layer').split('-')[0]] === l.getAttribute('data-demo-layer') ? '1' : '0';
    });
  }
  function pick(zi, mi){
    var key = zi + '-' + mi;
    if (active[zi] === key) delete active[zi]; else active[zi] = key;
    paint();
  }
  [].slice.call(document.querySelectorAll('[data-demo-btn]')).forEach(function(b){
    b.addEventListener('click', function(){ var p = b.getAttribute('data-demo-btn').split('-'); pick(p[0], p[1]); });
  });
  [].slice.call(document.querySelectorAll('[data-demo-zone]')).forEach(function(h){
    h.addEventListener('click', function(){
      var z = h.getAttribute('data-demo-zone');
      var first = document.querySelector('[data-demo-btn^="' + z + '-"]');
      if (first) { var p = first.getAttribute('data-demo-btn').split('-'); pick(p[0], p[1]); }
    });
  });
  // 预览锚点：#mode=区域-模式（门禁用它分别打开「睡眠」「明亮」各测一次）
  var hash = location.hash.replace('#', '');
  var m = /(?:^|&)mode=([0-9]+)-([0-9]+)/.exec(hash);
  if (m) { active[m[1]] = m[1] + '-' + m[2]; paint(); }

  if (slides.length) show(0);
  var prev = document.getElementById('prev'), next = document.getElementById('next');
  if (prev) prev.addEventListener('click', function(){ show(idx - 1); });
  if (next) next.addEventListener('click', function(){ show(idx + 1); });
  window.addEventListener('keydown', function(e){
    if (e.key === 'ArrowRight') { e.preventDefault(); show(idx + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); show(idx - 1); }
    else if (e.key === 'Home') { e.preventDefault(); show(0); }
    else if (e.key === 'End') { e.preventDefault(); show(slides.length - 1); }
  });
  var sx = null, sy = null;
  document.addEventListener('pointerdown', function(e){ if (e.target.closest('button')) return; sx = e.clientX; sy = e.clientY; });
  document.addEventListener('pointerup', function(e){
    if (sx === null) return;
    var dx = e.clientX - sx, dy = e.clientY - sy;
    sx = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) show(idx + (dx < 0 ? 1 : -1));
  });

  function luma(){
    var keys = Object.keys(active);
    var target = keys.length ? document.querySelector('[data-demo-layer="' + active[keys[0]] + '"]') : null;
    if (!target) target = document.querySelector('[data-demo-base]');
    if (!target) return null;
    var img = target.tagName === 'IMG' ? target : target.querySelector('img');
    if (!img || !img.complete || !img.naturalWidth) return null;
    var c = document.createElement('canvas');
    c.width = 48; c.height = 48;
    var ctx = c.getContext('2d');
    if (!ctx) return null;
    var f = getComputedStyle(target).filter;
    ctx.filter = f && f !== 'none' ? f : 'none';
    try { ctx.drawImage(img, 0, 0, 48, 48); } catch (err) { return null; }
    var d = ctx.getImageData(0, 0, 48, 48).data, sum = 0;
    for (var i = 0; i < d.length; i += 4) sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    return Math.round((sum / (d.length / 4)) * 10) / 10;
  }
  function probe(){
    var keys = Object.keys(active);
    var modeName = '';
    if (keys.length) {
      var b = document.querySelector('[data-demo-btn="' + active[keys[0]] + '"]');
      modeName = b ? b.textContent : '';
    }
    var external = 0;
    try {
      performance.getEntriesByType('resource').forEach(function(r){
        if (!/^(data:|blob:)/.test(r.name)) external += 1;
      });
    } catch (err) { external = -1; }
    var out = {
      luma: luma(),
      mode: modeName,
      pages: document.querySelectorAll('[data-page-index]').length,
      zones: document.querySelectorAll('[data-demo-zone]').length,
      buttons: document.querySelectorAll('[data-demo-btn]').length,
      images: document.querySelectorAll('img[src^="data:"]').length,
      externalResources: external,
      totalSlides: slides.length
    };
    var el = document.getElementById('plan-probe');
    if (el) el.textContent = JSON.stringify(out);
    window.__planProbeResult = out;
    return out;
  }
  window.__planProbe = probe;
  window.addEventListener('load', function(){ setTimeout(probe, 0); });
})();
`;

/**
 * 生成单文件离线 HTML。
 *
 * 体积控制是「反复试算」而不是先估后拼：图片是 base64，字符串长度就是文件大小，
 * 只有真正拼出来才知道超没超。每次超限按优先级丢一张，直到压进预算或丢完为止；
 * 丢掉的每一类都会写进文件顶部的「交付说明」，客户不会拿到一份莫名缺图的文件。
 */
export function buildPlanHtml(input: PlanHtmlInput): PlanHtmlResult {
  const budget = Math.max(64 * 1024, input.budgetBytes ?? PLAN_HTML_BUDGET_BYTES);
  const notices: string[] = [];
  const allow = new Set<string>();
  let videoCoverCount = 0;

  input.pages.forEach((page, i) => {
    if (page.type === 'floorplan' || page.type === 'quote') return;
    const raw = pageImageUrl(page);
    if (!raw) return;
    if (safeDataUrl(input.images?.[raw])) allow.add(`page-${i}`);
    else notices.push(`第 ${i + 1} 页配图未能内联（离线件不含外链图片）`);
  });
  // 户型页的图：一张都没内联时要说清楚（客户拿到的是「没有户型图」的文件）
  const fp = input.floorplan;
  if (input.pages.some((p) => p.type === 'floorplan')) {
    if (safeDataUrl(fp?.mainDataUrl)) allow.add('fp-main');
    if (safeDataUrl(fp?.compareLeftDataUrl)) allow.add('fp-left');
    if (safeDataUrl(fp?.compareRightDataUrl)) allow.add('fp-right');
    if (!allow.has('fp-main') && !allow.has('fp-left')) {
      notices.push('户型页配图未能内联（离线件不含外链图片）');
    }
  }
  input.demo?.zones.forEach((z, zi) => {
    z.modes.forEach((m, mi) => {
      if (safeDataUrl(m.imageDataUrl)) allow.add(`${zi}-${mi}`);
    });
  });
  if (safeDataUrl(input.demo?.baseDataUrl)) allow.add('base');
  (input.videos ?? []).forEach((v, vi) => { if (safeDataUrl(v.coverDataUrl)) { allow.add(`video-${vi}`); videoCoverCount += 1; } });

  let result = buildOnce(input, allow, notices);
  let bytes = byteLen(result.html);

  // 丢弃队列：视频封面 → 演示模式图 → 页面配图（从后往前）→ 户型图 → 演示底图
  // 户型图排在最后几位：它是户型页的主体，比任何配图都重要。
  const dropQueue: { key: string; label: string }[] = [];
  for (let vi = videoCoverCount - 1; vi >= 0; vi -= 1) dropQueue.push({ key: `video-${vi}`, label: '视频封面' });
  for (let zi = (input.demo?.zones.length ?? 0) - 1; zi >= 0; zi -= 1) {
    const zone = input.demo?.zones[zi];
    for (let mi = (zone?.modes.length ?? 0) - 1; mi >= 0; mi -= 1) dropQueue.push({ key: `${zi}-${mi}`, label: `「${zone?.name ?? ''}」的模式图` });
  }
  for (let pi = input.pages.length - 1; pi >= 0; pi -= 1) dropQueue.push({ key: `page-${pi}`, label: `第 ${pi + 1} 页配图` });
  dropQueue.push({ key: 'fp-right', label: '户型对照页右栏图' });
  dropQueue.push({ key: 'fp-left', label: '户型对照页左栏图' });
  dropQueue.push({ key: 'fp-main', label: '户型图' });
  dropQueue.push({ key: 'base', label: '演示底图' });

  const dropped: string[] = [];
  while (bytes > budget && dropQueue.length) {
    const next = dropQueue.shift();
    if (!next || !allow.has(next.key)) continue;
    allow.delete(next.key);
    dropped.push(next.label);
    result = buildOnce(input, allow, notices);
    bytes = byteLen(result.html);
  }
  if (dropped.length) {
    notices.unshift(`文件体积超过 ${(budget / 1024 / 1024).toFixed(1)}MB 上限，已省略 ${dropped.length} 张图片：${dropped.join('、')}。文字与页序保持完整。`);
    result = buildOnce(input, allow, notices);
    bytes = byteLen(result.html);
  }
  if (input.videos?.length) {
    notices.push('视频未内联到离线件（体积过大），已保留封面与标题；在线方案链接可播放。');
    result = buildOnce(input, allow, notices);
    bytes = byteLen(result.html);
  }
  return { html: result.html, bytes, notices, imageCount: result.imageCount };
}
