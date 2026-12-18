import { catMeta } from '../lib/pointOverlay';
import { PAGE_TYPE_LABEL, resolvePageImage, imgFilter, imgPosition, imgSize, CARD_SHADOW, CARD_SHADOW_SOFT, type PlanPage, type PlanTheme } from '../data/planThemes';
import type { CSSProperties, ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { compositePoints, COMPOSITE_WIDTH, type PointLike } from '../lib/pointOverlay';
import { customerText } from '../lib/planSanitize';
import { floorplanTemplate, markerTemplate, floorplanImages, floorplanPageCopy, COMPARE_LEFT_LABEL } from '../data/planTemplates';
import { POINT_ROWS_PER_PAGE, QUOTE_ROWS_PER_PAGE, deliverPointCount, type QuoteSummary } from '../lib/planPages';
import { parseBudget, parseStages, fmt } from '../lib/planText';

export interface SlidePlan {
  store: string;
  /** 客户户型平面图（点位编辑器挂接；空间动线页优先用它+点位叠加） */
  floorplanUrl?: string | null;
  /** AI 渲染的精装修效果图（与原始户型图共存时优先用此图，覆盖点位叠加） */
  renderedFloorplanUrl?: string | null;
  layoutPoints?: PointLike[] | null;
  /** 交付模版（与 PPTX 同源，见 data/planTemplates.ts） */
  floorplanTemplate?: string | null;
  markerTemplate?: string | null;
  /** 设备清单与报价（与 PPTX 同源，见 lib/planPages.ts） */
  quoteSummary?: QuoteSummary | null;
}

/**
 * 幻灯片预览组件（16:9 画布）。设计系统分层（jingmei-ppt skill 方法论）：
 * - tokens：planThemes 的角色色 + 阴影 + 页型配图映射
 * - primitives：Folio 页眉 / Claim 主张 / PointCard 阴影要点卡 / ImagePanel 配图 / QuoteBar 结论 / Footer
 * - compositions：8 类页型各自独立轮廓（沉浸式图页与分析卡页交替，避免整册同一网格）
 * cqw 容器查询单位让同一组件在缩略图/大图/分享页自动缩放。
 */
const containerStyle: CSSProperties = { containerType: 'inline-size' };

/**
 * 各页型实际渲染的要点条数（与下面各 Slide 组件里的 slice 上限一一对应）。
 *
 * 放在渲染文件里而不是编辑弹窗里：这是**渲染的真实约束**，编辑提示与它同源，
 * 以后调整某个页型的 slice 时只改一处，不会出现"提示说 5 条、实际只显示 4 条"。
 */
export const PAGE_BULLET_LIMIT: Record<PlanPage['type'], number> = {
  // 户型与点位页是图示页：只有整页大图 + 品类汇总，没有可编辑的要点条
  floorplan: 0,
  // 报价页是表页：内容由点位与产品库价格推出，不接受人工改要点
  quote: 0,
  cover: 3,
  brand: 4,
  needs: 5,
  ecosystem: 5,
  scene: 5,
  layout: 6,
  budget: 6,
  delivery: 5,
};

/** 页型→配图（门店配了页型图就用门店的，没配则用写死的兜底图/场景图） */
function pageImage(page: PlanPage): string {
  // 与 PPTX 导出共用 resolvePageImage 一处口径 —— 预览看到什么，导出的就是什么
  // floorplan 不在 PAGE_IMAGE 里（户型页主体图就是客户自己的户型图），
  // resolvePageImage 对它返回空串 —— 那是正常情况，不是异常。
  return resolvePageImage(page);
}

/**
 * 方案户型图的最终画面（主图）。
 *
 * 抽出来是因为空间动线页与户型点位页都要这张图，两处各写一遍合成逻辑
 * 迟早只改一处，客户看到的两个页面就对不上。
 *
 * 口径全部来自 `floorplanImages`（data/planTemplates.ts）——
 * 与 PPTX 导出共用同一份，模版三选一不再各写一遍。
 */
export function useFloorplanVisual(plan: SlidePlan): { src: string; label: string; fit: 'cover' | 'contain' } {
  /**
   * 底图是**客户原图**。
   *
   * 为什么点位要叠在原始户型图上：点位坐标是门店在**客户上传的那张户型图**上标的，
   * 换成 AI 渲染图当底图，两张图的构图只要有出入（模型改了布局、加了边距、
   * 改了开口位置），点位就与实际位置对不上 —— 而点位图是施工交底的依据，
   * 位置错了比没有图更糟。AI 精装修效果图只出现在「该出现的地方」
   * （compare 的右栏、render 模版），绝不拿去当叠点位的底图。
   */
  const images = floorplanImages(plan);
  const mkTpl = markerTemplate(plan.markerTemplate);
  // render / compare 模版图上没有徽章，不叠点位（见 floorplanImages 的对照表）
  const needCompose = Boolean(images.main && images.overlayPoints && plan.layoutPoints?.length);
  const [composite, setComposite] = useState<string | null>(null);
  useEffect(() => {
    if (!needCompose || !images.main) {
      setComposite(null);
      return;
    }
    let alive = true;
    void compositePoints(images.main, plan.layoutPoints ?? [], COMPOSITE_WIDTH, mkTpl)
      .then((url) => { if (alive) setComposite(url); })
      .catch(() => { if (alive) setComposite(null); });
    return () => { alive = false; };
  }, [needCompose, images.main, plan.layoutPoints, mkTpl]);

  // 户型图用 cover 铺满：contain 会在卡片内留出上下白边，PPT 里非常难看。
  // 点位图标是合成进图里的，裁剪时会跟着一起裁，不会与点位错位。
  //
  // compare 模版的**对照页**另说：那张页的两张图要完整看到，
  // 那边用 contain（见 FloorplanSlide），与 PPTX 的对照页同一口径。
  if (images.main) {
    return {
      src: needCompose ? (composite ?? images.main) : images.main,
      label: images.mainLabel,
      fit: 'cover',
    };
  }
  return { src: '', label: '空间动线实景', fit: 'cover' };
}

export function PlanSlide({ page: raw, index, plan, t, listNo = 0, quoteNo = 0 }: { page: PlanPage; index: number; plan: SlidePlan; t: PlanTheme; listNo?: number; quoteNo?: number }): ReactNode {
  // 客户可见的出口在这里统一净化一次。
  //
  // 为什么放在组件里而不是 4 个调用点各自处理：PlanSlide 被编辑预览、客户放映、
  // 分享页（PlanShareView）三处复用，逐个调用点净化必然漏一处，而漏掉的那处
  // 就是客户直接看到的页面。改名成 page 后，下面所有子组件拿到的都是净化后的值，
  // 无需改动它们内部任何一行。
  const page = useMemo<PlanPage>(() => ({
    ...raw,
    // 净化后为空则退回原文：宁可多显示一句，也不要标题凭空消失
    heading: customerText(raw.heading) || raw.heading,
    // 正文与副标题同样要净化：模型最常把「待确认」「暂无资料」写进正文，
    // 只净 heading/bullets 的话，客户在分享页照样看得见待办语句。
    body: customerText(raw.body) || raw.body,
    subtitle: customerText(raw.subtitle) || raw.subtitle,
    quote: customerText(raw.quote) || raw.quote,
    bullets: raw.bullets.map(customerText).filter(Boolean),
  }), [raw]);
  switch (page.type) {
    case 'cover': return <CoverSlide page={page} plan={plan} t={t} />;
    case 'brand': return <BrandSlide page={page} index={index} plan={plan} t={t} />;
    case 'layout': return <LayoutSlide page={page} index={index} plan={plan} t={t} />;
    case 'needs': return <NeedsSlide page={page} plan={plan} t={t} />;
    case 'ecosystem': return <EcosystemSlide page={page} index={index} plan={plan} t={t} />;
    case 'scene': return <SceneSlide page={page} index={index} plan={plan} t={t} />;
    case 'budget': return <BudgetSlide page={page} index={index} plan={plan} t={t} />;
    case 'delivery': return <DeliverySlide page={page} index={index} plan={plan} t={t} />;
    case 'floorplan': return <FloorplanSlide page={page} index={index} plan={plan} t={t} listNo={listNo} />;
    case 'quote': return <QuoteSlide page={page} index={index} plan={plan} t={t} quoteNo={quoteNo} />;
  }
}

/* ---------- primitives ---------- */

/**
 * 配图：**真正的 `<img>` 元素**，不是 CSS 背景图。
 *
 * 为什么不用背景图：背景图不在 `document.images` 里 —— 打印视图的
 * 「等图加载完再打印」拿到的是空数组，`Promise.all([])` 立刻 resolve，
 * 于是网络慢或图大的方案导出的 PDF 里配图位置是空白（代码注释自己写了
 * 「提前 print 会打出半张空页」，但那段逻辑恰好什么都没等）。
 * 改成 `<img>` 后 `document.images` 自然收得到，`onload` 也会触发。
 *
 * 视觉与原来的 background 写法一一对应：
 * - `background: url(x) center/cover` → `object-fit: cover` + `object-position: center`
 * - `background: url(x) <pos>/cover`  → `object-fit: cover` + `object-position: <pos>`
 * - `background-size: auto 170%`     → `zoom`（图高 170%、宽按比例、右下锚定）
 */
function SlideImg({ src, fit = 'cover', position = 'center', filter, zoom }: { src: string; fit?: 'cover' | 'contain'; position?: string; filter?: string; zoom?: string }): ReactNode {
  // 图没取到时不画（不是错误：floorplan 页没有配图落位）
  if (!src) return null;
  if (zoom) {
    // 原来的 background-size: auto 170%：图比容器高 170%、右下角锚定。
    // 背景图不画到盒子外，所以这里用一个 overflow:hidden 的壳把它裁住。
    return (
      <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
        <img src={src} alt="" style={{ position: 'absolute', right: 0, bottom: 0, width: 'auto', height: zoom, display: 'block', filter }} />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt=""
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: fit, objectPosition: position, display: 'block', filter }}
    />
  );
}

/**
 * 页眉区横幅（预算页 / 报价页）。
 *
 * 几何与 PPTX 侧对齐（planPptx.ts 的 `BANNER_Y=0.5` / `BANNER_H=1.0` / `BANNER_W=12.013` 英寸）。
 *
 * **cqw 的基准分两种，用错一处版式就会随窗口宽度漂**：
 *   - Frame **内部**元素的 cqw 相对 Frame 的版心宽（= 幻灯片宽的 90%）→ 1cqw = 0.12 英寸；
 *   - Frame **自己**的 padding 不能用 cqw（容器不能引用自己，会退回视口宽），
 *     所以幻灯片的外边距一律用**百分比**（相对幻灯片宽）。
 *
 * 取值（浏览器实测：起点 0.50in / 高 1.00in / 宽 12.00in，与 PPTX 一致）：
 *   Frame padding-top 3.75% → 0.50 英寸（PPTX BANNER_Y = 0.5）
 *   横幅高          8.33cqw → 1.00 英寸（PPTX BANNER_H = 1.0）
 *   横幅下间距      1.00cqw → 0.12 英寸（PPTX CONTENT_TOP − BANNER_Y − BANNER_H = 0.12）
 *   横幅宽          100%    → 12.00 英寸（PPTX BANNER_W = 12.013，版心宽一致）
 *
 * 图没取到时**只留版位不画图**：版式不随「图取到了没有」变化，
 * 同一份方案预览两次与导出两次必须长得一样。
 */
function Banner({ src, t, label }: { src: string; t: PlanTheme; label?: string }): ReactNode {
  return (
    <div style={{ position: 'relative', width: '100%', height: '8.33cqw', flex: 'none', marginBottom: '1cqw', borderRadius: '1.2cqw', overflow: 'hidden', boxShadow: CARD_SHADOW, background: t.surface }}>
      <SlideImg src={src} fit="cover" position="center" />
      {src && label ? (
        <div style={{ position: 'absolute', right: 0, bottom: 0, padding: '0.5cqw 1.2cqw', background: 'linear-gradient(transparent, rgba(15,10,5,.62))' }}>
          <span style={{ fontSize: 'clamp(5px,1.1cqw,9.5px)', fontWeight: 800, color: '#fff', letterSpacing: '0.05em' }}>{label}</span>
        </div>
      ) : null}
      <div style={{ position: 'absolute', inset: 0, border: `1px solid ${t.accent}33`, borderRadius: '1.2cqw' }} />
    </div>
  );
}

function Frame({ t, children, style }: { t: PlanTheme; children: ReactNode; style?: CSSProperties }): ReactNode {
  return (
    <div style={{ ...containerStyle, width: '100%', aspectRatio: '16 / 9', background: t.bg, borderRadius: 10, overflow: 'hidden', position: 'relative', ...style }}>
      {children}
    </div>
  );
}

/**
 * 页眉：页码 + 页型标签 + 副标题。
 *
 * `label` 用于覆盖页型标签：户型页的页型标签随模版变
 * （compare 是「户型改造前后对照」，不是「户型与设备点位」），
 * 与 PPTX 的 folio 同一口径。
 */
function Folio({ page, index, t, label }: { page: PlanPage; index: number; t: PlanTheme; label?: string }): ReactNode {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: '1.6cqw' }}>
      <span style={{ fontSize: 'clamp(6px,1.3cqw,11px)', fontWeight: 800, color: t.accent, letterSpacing: '0.1em', whiteSpace: 'nowrap', flex: 'none' }}>
        {String(index + 1).padStart(2, '0')}
      </span>
      <span style={{ width: 2, height: '1.6cqw', minHeight: 8, background: t.accent, alignSelf: 'center', flex: 'none' }} />
      <span style={{ fontSize: 'clamp(6px,1.3cqw,11px)', fontWeight: 700, color: t.text, whiteSpace: 'nowrap', flex: 'none' }}>{label ?? PAGE_TYPE_LABEL[page.type]}</span>
      {page.subtitle ? <span style={{ fontSize: 'clamp(5px,1.15cqw,10px)', color: t.sub, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 }}>{page.subtitle}</span> : null}
    </div>
  );
}

function Claim({ page, t, size = 'clamp(9px,2.9cqw,22px)' }: { page: PlanPage; t: PlanTheme; size?: string }): ReactNode {
  return (
    <div style={{ fontSize: size, fontWeight: 800, color: t.text, lineHeight: 1.28, marginTop: '1.4cqw' }}>
      {page.heading.includes('｜') ? page.heading.split('｜').map((seg, i) => (
        i === 0 ? <span key={i}>{seg}<span style={{ color: t.accent }}>｜</span></span> : <span key={i}>{seg}</span>
      )) : page.heading}
    </div>
  );
}

function PointCard({ n, text, t }: { n: number; text: string; t: PlanTheme }): ReactNode {
  const [h, ...r] = text.split(/[：|｜]/);
  return (
    // flex:1 + minHeight:0 让要点卡在列内均分高度：条数越多卡越扁，但绝不溢出画布。
    // 原来按内容取自然高度，6 条时总高超过 16:9 画布，底部卡片和页脚被裁掉。
    <div style={{ display: 'flex', alignItems: 'center', gap: '1.6cqw', background: t.surface, borderRadius: '1.4cqw', padding: '1.1cqw 1.8cqw', boxShadow: CARD_SHADOW, border: `1px solid ${t.accent}1a`, flex: '1 1 0', minHeight: 0 }}>
      <span style={{ width: '3.4cqw', height: '3.4cqw', minWidth: 13, minHeight: 13, borderRadius: '50%', background: `linear-gradient(135deg, ${t.accent}, ${t.accent}bb)`, color: '#fff', fontSize: '1.5cqw', fontWeight: 800, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none', boxShadow: `0 2px 5px ${t.accent}66` }}>
        {String(n).padStart(2, '0')}
      </span>
      <span style={{ fontSize: 'clamp(6px,1.45cqw,12px)', color: t.text, lineHeight: 1.5, minWidth: 0, overflow: 'hidden' }}>
        {r.length ? <><b style={{ color: t.text }}>{h}</b><span style={{ color: t.accent, margin: '0 0.4cqw' }}>·</span><span style={{ color: t.sub }}>{r.join(' ')}</span></> : text}
      </span>
    </div>
  );
}

function ImagePanel({ src, t, caption, style, label, overlay, fit }: { src: string; t: PlanTheme; caption?: string; style?: CSSProperties; label?: string; overlay?: ReactNode; fit?: 'cover' | 'contain' }): ReactNode {
  return (
    <div style={{ position: 'relative', borderRadius: '1.6cqw', overflow: 'hidden', boxShadow: CARD_SHADOW, background: fit === 'contain' ? '#fff' : undefined, ...style }}>
      <SlideImg src={src} fit={fit === 'contain' ? 'contain' : 'cover'} position="center" />
      {overlay}
      {label ? (
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: '2.2cqw 2cqw 1.4cqw', background: 'linear-gradient(transparent, rgba(15,10,5,.72))' }}>
          <span style={{ fontSize: 'clamp(6px,1.5cqw,13px)', fontWeight: 800, color: '#fff', letterSpacing: '0.05em' }}>{label}</span>
        </div>
      ) : null}
      {caption ? (
        <div style={{ position: 'absolute', top: '1.2cqw', left: '1.2cqw', background: 'rgba(15,10,5,.55)', backdropFilter: 'blur(2px)', borderRadius: 999, padding: '0.5cqw 1.4cqw' }}>
          <span style={{ fontSize: 'clamp(5px,1.1cqw,10px)', color: '#fff' }}>{caption}</span>
        </div>
      ) : null}
      <div style={{ position: 'absolute', inset: 0, border: `1px solid ${t.accent}33`, borderRadius: '1.6cqw' }} />
    </div>
  );
}

/**
 * 户型点位舞台（客户侧可点热区，1.7.15）。
 *
 * 为什么另做一个而不是直接给 ImagePanel 加 onClick：
 * 点位坐标是归一化的（0~1），而 `object-fit: cover` 会把图裁掉一部分 ——
 * 直接把百分比铺在容器上，点位就会偏离实际位置（点位图错位比没有图更糟）。
 * 这里用 `contain` 摆放并**实测**图片的自然尺寸与容器尺寸，
 * 把归一化坐标换到图片实际占的那块矩形上：图不被裁，坐标也不会漂。
 *
 * 热区是透明的（不画圈）：图上已经有合成好的编号徽章，
 * 再画一层可见标记会与徽章错位，反而让人以为是两套点位。
 * 点中后弹出名称 / 房间 / 品类的浮层 —— 客户能看清「这一台到底是什么」。
 */
function PlanPointStage({ src, label, t, points }: { src: string; label: string; t: PlanTheme; points: NonNullable<SlidePlan['layoutPoints']> }): ReactNode {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const sync = (): void => setSize({ w: el.clientWidth, h: el.clientHeight });
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /** contain 摆放后图片实际占的矩形（相对容器左上角） */
  const rect = useMemo(() => {
    if (!natural || !size.w || !size.h) return null;
    const scale = Math.min(size.w / natural.w, size.h / natural.h);
    const w = natural.w * scale;
    const h = natural.h * scale;
    return { x0: (size.w - w) / 2, y0: (size.h - h) / 2, w, h };
  }, [natural, size]);

  const tip = rect && active !== null ? { ...rect, pt: points[active], index: active } : null;
  const pinStyle = { fontSize: 'clamp(6px,1.1cqw,10px)' };

  return (
    <div ref={boxRef} style={{ position: 'relative', flex: 1, minWidth: 0, borderRadius: '1.6cqw', overflow: 'hidden', background: '#fff', boxShadow: CARD_SHADOW }}>
      {src ? (
        <img
          src={src}
          alt=""
          data-point-stage
          onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
          style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain' }}
        />
      ) : null}
      {rect ? points.map((pt, i) => (
        <button
          key={`${pt.name}-${i}`}
          type="button"
          data-point-hotspot={i + 1}
          aria-label={`${pt.name}，${catMeta(pt.category).label}`}
          aria-pressed={active === i}
          onClick={() => setActive(active === i ? null : i)}
          style={{
            position: 'absolute',
            left: rect.x0 + Math.max(0, Math.min(1, pt.x)) * rect.w,
            top: rect.y0 + Math.max(0, Math.min(1, pt.y)) * rect.h,
            transform: 'translate(-50%,-50%)',
            width: '3.4cqw',
            height: '3.4cqw',
            minWidth: 22,
            minHeight: 22,
            padding: 0,
            border: 'none',
            borderRadius: '50%',
            background: 'transparent',
            cursor: 'pointer',
          }}
        />
      )) : null}
      {tip ? (
        <div
          role="tooltip"
          style={{
            position: 'absolute',
            left: tip.x0 + tip.pt.x * tip.w,
            top: tip.y0 + tip.pt.y * tip.h,
            transform: `translate(${tip.x0 + tip.pt.x * tip.w > size.w * 0.62 ? 'calc(-100% - 12px)' : '12px'}, -50%)`,
            maxWidth: '30cqw',
            background: t.surface,
            color: t.text,
            borderRadius: '1cqw',
            padding: '0.9cqw 1.3cqw',
            boxShadow: CARD_SHADOW,
            border: `1px solid ${t.accent}44`,
            zIndex: 3,
          }}
        >
          <div style={{ ...pinStyle, fontWeight: 800 }}>{`${tip.index + 1}. ${tip.pt.name}`}</div>
          <div style={{ ...pinStyle, color: t.sub, marginTop: '0.35cqw' }}>
            {[tip.pt.room, catMeta(tip.pt.category).label].filter(Boolean).join(' · ')}
          </div>
        </div>
      ) : null}
      {label ? (
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: '2.2cqw 2cqw 1.4cqw', background: 'linear-gradient(transparent, rgba(15,10,5,.72))', display: 'flex', justifyContent: 'space-between', gap: '1cqw' }}>
          <span style={{ fontSize: 'clamp(6px,1.5cqw,13px)', fontWeight: 800, color: '#fff', letterSpacing: '0.05em' }}>{label}</span>
          <span style={{ fontSize: 'clamp(5px,1.1cqw,10px)', color: '#ffffffcc' }}>点图上标记看设备</span>
        </div>
      ) : null}
      <div style={{ position: 'absolute', inset: 0, border: `1px solid ${t.accent}33`, borderRadius: '1.6cqw', pointerEvents: 'none' }} />
    </div>
  );
}

function QuoteBar({ quote, t }: { quote?: string; t: PlanTheme }): ReactNode {
  if (!quote) return null;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '1.4cqw', background: t.surface, borderRadius: '0 1.2cqw 1.2cqw 0', boxShadow: CARD_SHADOW_SOFT, padding: '1.2cqw 2cqw', borderLeft: `0.55cqw solid ${t.accent}` }}>
      <span style={{ fontSize: '2.8cqw', lineHeight: 1, color: t.accent, fontWeight: 800 }}>&ldquo;</span>
      <span style={{ fontSize: 'clamp(6px,1.6cqw,13px)', color: t.text, fontStyle: 'italic', fontWeight: 600 }}>{quote}</span>
    </div>
  );
}

function Footer({ plan, t }: { plan: SlidePlan; t: PlanTheme }): ReactNode {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '1.2cqw', fontSize: 'clamp(5px,1.05cqw,9px)', color: t.sub }}>
      <span style={{ fontWeight: 700, color: t.text }}>{plan.store || '全屋智能方案'}</span>
      <span style={{ width: 2, height: 2, borderRadius: 1, background: t.accent }} />
      <span>实际配置与报价以门店方案师现场确认为准</span>
    </div>
  );
}

/* ---------- compositions ---------- */

/** 封面：左主张+价值卡，右满高实景图 */
function CoverSlide({ page, plan, t }: { page: PlanPage; plan: SlidePlan; t: PlanTheme }): ReactNode {
  return (
    <Frame t={t}>
      <div style={{ position: 'absolute', right: 0, top: 0, width: '44%', height: '100%' }}>
        <SlideImg src={pageImage(page)} fit="cover" position="center" />
        <div style={{ position: 'absolute', inset: 0, background: t.dark ? 'linear-gradient(90deg, rgba(16,12,8,.55), transparent 45%)' : 'linear-gradient(90deg, rgba(255,255,255,.9), rgba(255,255,255,.25) 30%, transparent 60%)' }} />
      </div>
      <div style={{ position: 'absolute', left: 0, top: 0, width: '60%', height: '100%', padding: '7% 0 6% 6%', display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1.4cqw' }}>
          <span style={{ width: '5cqw', height: '5cqw', minWidth: 20, minHeight: 20, borderRadius: '1.6cqw', background: `linear-gradient(135deg, ${t.accent}, ${t.accent}99)`, boxShadow: `0 3px 8px ${t.accent}55`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 800, fontSize: '2.4cqw' }}>智</span>
          <span style={{ fontSize: 'clamp(6px,1.4cqw,12px)', fontWeight: 700, color: t.sub, letterSpacing: '0.12em' }}>{plan.store || '全屋智能方案'}</span>
        </div>
        <div style={{ fontSize: 'clamp(10px,3.6cqw,28px)', fontWeight: 800, color: t.text, lineHeight: 1.3, marginTop: 'auto' }}>
          {page.heading.split('｜').map((seg, i, arr) => (
            <span key={i}>{i === 0 && arr.length > 1 ? <>{seg}<span style={{ color: t.accent }}>｜</span></> : seg}</span>
          ))}
        </div>
        <div style={{ fontSize: 'clamp(6px,1.7cqw,14px)', color: t.sub, marginTop: '1.6cqw' }}>{page.subtitle}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2cqw', marginTop: 'auto' }}>
          {page.bullets.slice(0, 3).map((b, i) => {
            const [h, ...r] = b.split(/[：|｜]/);
            return (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '1.4cqw', background: `${t.surface}e6`, backdropFilter: 'blur(2px)', border: `1px solid ${t.accent}33`, borderRadius: '1.2cqw', padding: '1.1cqw 1.6cqw', boxShadow: CARD_SHADOW_SOFT }}>
                <span style={{ width: '1cqw', height: '1cqw', minWidth: 4, minHeight: 4, borderRadius: '50%', background: t.accent, flex: 'none' }} />
                <span style={{ fontSize: 'clamp(6px,1.4cqw,12px)', color: t.text }}><b style={{ color: t.accent }}>{h}</b>{r.length ? `：${r.join('：')}` : ''}</span>
              </div>
            );
          })}
        </div>
      </div>
    </Frame>
  );
}

/** 品牌实力：左文 + 2×2 数据卡 + 右竖图 */
function BrandSlide({ page, index, plan, t }: { page: PlanPage; index: number; plan: SlidePlan; t: PlanTheme }): ReactNode {
  return (
    <Frame t={t} style={{ padding: '4.5% 5% 5.5%' }}>
      <div style={{ display: 'flex', gap: '4%', height: '100%' }}>
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <Folio page={page} index={index} t={t} />
          <Claim page={page} t={t} />
          <div style={{ fontSize: 'clamp(6px,1.4cqw,12px)', color: t.sub, lineHeight: 1.8, marginTop: '1.6cqw' }}>{page.body}</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.4cqw', marginTop: '2.2cqw', flex: 1, minHeight: 0 }}>
            {page.bullets.slice(0, 4).map((b, i) => {
              const [h, ...r] = b.split(/[：|｜]/);
              return (
                <div key={i} style={{ position: 'relative', background: t.surface, borderRadius: '1.4cqw', padding: '1.8cqw 2cqw', boxShadow: CARD_SHADOW, border: `1px solid ${t.accent}1a`, display: 'flex', flexDirection: 'column', justifyContent: 'center', overflow: 'hidden' }}>
                  <span style={{ position: 'absolute', right: '1cqw', top: '0.4cqw', fontSize: 'clamp(16px,4.2cqw,34px)', fontWeight: 800, color: `${t.accent}14`, lineHeight: 1 }}>{String(i + 1).padStart(2, '0')}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '1cqw' }}>
                    <span style={{ width: '0.55cqw', minWidth: 2, height: '1.6cqw', minHeight: 8, background: t.accent, borderRadius: 2, flex: 'none' }} />
                    <span style={{ fontSize: 'clamp(7px,1.5cqw,13px)', fontWeight: 800, color: t.text }}>{h}</span>
                  </div>
                  <div style={{ fontSize: 'clamp(5.5px,1.2cqw,10.5px)', color: t.sub, marginTop: '0.8cqw', lineHeight: 1.6, paddingLeft: '1.55cqw' }}>{r.join(' ')}</div>
                </div>
              );
            })}
          </div>
          <div style={{ marginTop: '1.8cqw' }}><QuoteBar quote={page.quote} t={t} /></div>
          <div style={{ marginTop: '1.4cqw' }}><Footer plan={plan} t={t} /></div>
        </div>
        <ImagePanel src={pageImage(page)} t={t} label={page.subtitle || '门店实景'} style={{ width: '30%', flex: 'none' }} />
      </div>
    </Frame>
  );
}

/** 空间动线：左竖实景图 + 右编号要点卡列；优先用精装修渲染图，无则用"户型+点位"合成图，无则用场景实景图 */
function LayoutSlide({ page, index, plan, t }: { page: PlanPage; index: number; plan: SlidePlan; t: PlanTheme }): ReactNode {
  const { src: visual, label, fit } = useFloorplanVisual(plan);
  const src = visual || pageImage(page);
  return (
    <Frame t={t} style={{ padding: '4.5% 5% 5.5%' }}>
      <div style={{ display: 'flex', gap: '4%', height: '100%' }}>
        <ImagePanel
          src={src}
          t={t}
          label={label}
          fit={fit}
          style={{ width: '32%', flex: 'none' }}
        />
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <Folio page={page} index={index} t={t} />
          <Claim page={page} t={t} />
          <div style={{ fontSize: 'clamp(6px,1.35cqw,11.5px)', color: t.sub, lineHeight: 1.75, marginTop: '1.4cqw', marginBottom: '1.6cqw' }}>{page.body}</div>
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '1.25cqw' }}>
            {page.bullets.slice(0, 6).map((b, i) => <PointCard key={i} n={i + 1} text={b} t={t} />)}
          </div>
          <div style={{ marginTop: '1.4cqw', display: 'flex', alignItems: 'center', gap: '2cqw' }}>
            <QuoteBar quote={page.quote} t={t} />
          </div>
          <div style={{ marginTop: '1.6cqw' }}><Footer plan={plan} t={t} /></div>
        </div>
      </div>
    </Frame>
  );
}

/** 需求洞察：顶部沉浸图带 + 下方左文右卡 */
function NeedsSlide({ page, plan, t }: { page: PlanPage; plan: SlidePlan; t: PlanTheme }): ReactNode {
  return (
    <Frame t={t}>
      <div style={{ position: 'relative', height: '36%' }}>
        <SlideImg src={pageImage(page)} fit="cover" position={imgPosition(pageImage(page))} filter={imgFilter(pageImage(page))} />
        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(15,10,5,.1), rgba(15,10,5,.5))' }} />
        <div style={{ position: 'absolute', left: '5%', bottom: '12%', right: '5%' }}>
          <div style={{ fontSize: 'clamp(6px,1.25cqw,11px)', fontWeight: 700, color: '#ffffffb0', letterSpacing: '0.15em' }}>{page.subtitle || PAGE_TYPE_LABEL[page.type]}</div>
          <div style={{ fontSize: 'clamp(9px,2.7cqw,21px)', fontWeight: 800, color: '#fff', lineHeight: 1.3, marginTop: '0.6cqw' }}>{page.heading}</div>
        </div>
      </div>
      <div style={{ padding: '2.6cqw 5% 5%', display: 'flex', gap: '3.5%', height: '64%' }}>
        <div style={{ width: '34%', display: 'flex', flexDirection: 'column' }}>
          <div style={{ fontSize: 'clamp(6px,1.35cqw,11.5px)', color: t.sub, lineHeight: 1.8 }}>{page.body}</div>
          <div style={{ marginTop: 'auto' }}><QuoteBar quote={page.quote} t={t} /></div>
          <div style={{ marginTop: '1.6cqw' }}><Footer plan={plan} t={t} /></div>
        </div>
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '1.3cqw' }}>
          {page.bullets.slice(0, 5).map((b, i) => <PointCard key={i} n={i + 1} text={b} t={t} />)}
        </div>
      </div>
    </Frame>
  );
}

/** 生态规划：右图 + 左文 + 底部生态卡横排 */
function EcosystemSlide({ page, index, plan, t }: { page: PlanPage; index: number; plan: SlidePlan; t: PlanTheme }): ReactNode {
  return (
    <Frame t={t} style={{ padding: '4.5% 5% 5.5%' }}>
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <div style={{ display: 'flex', gap: '4%', flex: 1, minHeight: 0 }}>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 0 }}>
            <Folio page={page} index={index} t={t} />
            <Claim page={page} t={t} />
            <div style={{ fontSize: 'clamp(6px,1.35cqw,11.5px)', color: t.sub, lineHeight: 1.75, marginTop: '1.4cqw' }}>{page.body}</div>
          </div>
          <ImagePanel src={pageImage(page)} t={t} label="智能中枢实景" style={{ width: '34%', flex: 'none' }} />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(page.bullets.length, 5)}, 1fr)`, gap: '1.3cqw', marginTop: '2.2cqw', height: '24%' }}>
          {page.bullets.slice(0, 5).map((b, i) => {
            const [h, ...r] = b.split(/[：|｜]/);
            return (
              <div key={i} style={{ background: t.surface, borderRadius: '1.4cqw', padding: '1.2cqw 1.5cqw', boxShadow: CARD_SHADOW, borderTop: `0.4cqw solid ${t.accent}`, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                <div style={{ fontSize: 'clamp(6px,1.3cqw,11px)', fontWeight: 800, color: t.text }}>{h}</div>
                <div style={{ fontSize: 'clamp(5px,1.1cqw,9.5px)', color: t.sub, marginTop: '0.7cqw', lineHeight: 1.55, overflow: 'hidden' }}>{r.join(' ')}</div>
              </div>
            );
          })}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '2cqw', marginTop: '1.8cqw' }}>
          <div style={{ flex: 1 }}><QuoteBar quote={page.quote} t={t} /></div>
          <Footer plan={plan} t={t} />
        </div>
      </div>
    </Frame>
  );
}

/** 场景拆解：左满高沉浸图+场景标签，右要点卡列 */
function SceneSlide({ page, index, plan, t }: { page: PlanPage; index: number; plan: SlidePlan; t: PlanTheme }): ReactNode {
  const src = pageImage(page);
  /**
   * c4 是夜间极暗图，竖幅面板里按原来的 `background-size: auto 170%` 放大取右下灯光区。
   * 换成 `<img>` 后用 zoom 复刻（右下锚定 + 高度 170%），背景图写法画不出这个裁切。
   */
  const size = imgSize(src, true);
  const zoom = size === 'cover' ? undefined : size.replace('auto ', '');
  return (
    <Frame t={t}>
      <div style={{ position: 'absolute', left: 0, top: 0, width: '36%', height: '100%' }}>
        <SlideImg src={src} fit="cover" position={imgPosition(src)} filter={imgFilter(src)} zoom={zoom} />
        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(90deg, rgba(15,10,5,.15), rgba(15,10,5,.62))' }} />
        <div style={{ position: 'absolute', left: '11%', bottom: '9%', right: '8%' }}>
          <div style={{ display: 'inline-block', background: t.accent, color: '#fff', borderRadius: 999, padding: '0.7cqw 2cqw', fontSize: 'clamp(5px,1.15cqw,10px)', fontWeight: 700, letterSpacing: '0.1em', boxShadow: `0 3px 8px ${t.accent}66` }}>
            {PAGE_TYPE_LABEL[page.type]}
          </div>
          <div style={{ fontSize: 'clamp(8px,2.3cqw,18px)', fontWeight: 800, color: '#fff', lineHeight: 1.35, marginTop: '1.4cqw' }}>{page.heading}</div>
        </div>
      </div>
      <div style={{ position: 'absolute', left: '36%', top: 0, right: 0, bottom: 0, padding: '5% 5% 3.5%', display: 'flex', flexDirection: 'column' }}>
        <Folio page={page} index={index} t={t} />
        <div style={{ fontSize: 'clamp(6px,1.3cqw,11px)', color: t.sub, lineHeight: 1.75, marginTop: '1.4cqw', marginBottom: '1.8cqw' }}>{page.body}</div>
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '1.25cqw' }}>
          {page.bullets.slice(0, 5).map((b, i) => <PointCard key={i} n={i + 1} text={b} t={t} />)}
        </div>
        <div style={{ marginTop: '1.6cqw' }}><QuoteBar quote={page.quote} t={t} /></div>
        <div style={{ marginTop: '1.6cqw' }}><Footer plan={plan} t={t} /></div>
      </div>
    </Frame>
  );
}

/** 预算规划：左文+合规，右阴影面板内条形图 */
/**
 * 设备清单与报价页（React 版，与 PPTX 的 quoteSlide 同口径）。
 *
 * 数据来自产品库与真实点位：数量 = 该款设备在平面图上的点位个数，
 * 单价 = 参考零售价。**不含**辅材、布线、安装与调试 —— 口径写在页脚，
 * 否则客户会把设备价当整包价。
 */
function QuoteSlide({ page, index, plan, t, quoteNo }: { page: PlanPage; index: number; plan: SlidePlan; t: PlanTheme; quoteNo: number }): ReactNode {
  const sum = plan.quoteSummary;
  const rows = sum ? sum.items.slice(quoteNo * QUOTE_ROWS_PER_PAGE, (quoteNo + 1) * QUOTE_ROWS_PER_PAGE) : [];
  const pageSubtotal = rows.reduce((s, it) => s + it.subtotal, 0);
  const isLast = !sum || quoteNo * QUOTE_ROWS_PER_PAGE + rows.length >= sum.items.length;
  const cols = ['5%', '44%', '12%', '9%', '15%', '15%'];
  const heads = ['序号', '设备名称', '品类', '数量', '参考单价', '小计'];
  return (
    <Frame t={t} style={{ padding: '3.75% 5% 2.25%' }}>
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        {/* 页眉区横幅：与 PPTX 侧 bannerPanel 同一位置语义（0.5→1.5 英寸）。图取不到时只留版位，版式不变。 */}
        <Banner src={pageImage(page)} t={t} label="门店实景" />
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div style={{ width: '62%' }}>
            <Folio page={page} index={index} t={t} />
            <Claim page={page} t={t} />
            <div style={{ fontSize: 'clamp(6px,1.2cqw,10.5px)', color: t.sub, lineHeight: 1.6, marginTop: '1cqw', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{page.body}</div>
          </div>
          <div style={{ width: '30%', height: '12.5cqw', background: t.surface, borderRadius: '1.4cqw', boxShadow: CARD_SHADOW, border: `1px solid ${t.accent}1a`, padding: '1.6cqw 2cqw', overflow: 'hidden' }}>
            {/*
             * 合计卡按 PPTX 的比例做，**不设 px 下限**（PPTX 卡片高 1.5 英寸）。
             * 之前用 clamp(16px,…) 时，缩略图里这张卡被撑到 1.98 英寸 ——
             * 挤掉的是下方报价表的空间，合计行会压到「说明」那行上。
             * 比例化之后卡片占位与 PPTX 一致，表格也放得下。
             */}
            <div style={{ fontSize: '1.1cqw', lineHeight: 1.2, fontWeight: 800, color: t.sub }}>整包合计（含安装调试）</div>
            <div style={{ fontSize: '3.13cqw', lineHeight: 1.2, fontWeight: 800, color: t.accent, marginTop: '0.5cqw' }}>
              {sum ? `¥${sum.grandTotal.toLocaleString('zh-CN')}` : '—'}
            </div>
            <div style={{ fontSize: '0.98cqw', lineHeight: 1.3, color: t.sub, marginTop: '0.4cqw' }}>
              {sum ? `设备 ¥${sum.total.toLocaleString('zh-CN')} · 安装调试 ${sum.installRate}% ¥${sum.installFee.toLocaleString('zh-CN')}` : ''}
            </div>
            <div style={{ fontSize: '0.98cqw', lineHeight: 1.3, color: t.sub, marginTop: '0.2cqw' }}>
              {sum ? `共 ${sum.kindCount} 种设备 · ${sum.deviceCount} 台` : ''}
            </div>
          </div>
        </div>

        <div style={{ flex: 1, marginTop: '1.6cqw', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          {/*
           * 表头与数据行的高度、字号**都用比例单位（cqw），不设 px 下限**。
           *
           * 为什么不能留 px 下限：行高有下限、字号没有下限时，
           * 行数一多 flex 就会把行**压扁**（实测缩略图里 12 行被压到 1.3px，
           * 文字互相叠在一起，看着像坏了）。
           * 行高与字号同比例缩放，才与 PPTX 一致（PPTX rowH 0.17in / 字号 9.5pt）。
           *
           * 取值换算（内容宽 = 幻灯片宽的 90%）：
           *   行高 1.42cqw → 0.17 英寸（PPTX rowH）
           *   表头 2.5cqw → 0.30 英寸（PPTX headH）
           *   字号 1.1cqw  → 9.5pt  （PPTX 数据行字号）
           * 打印视图（幻灯片 766px 宽）下行高约 9.8px，与改动前的 9.6px 几乎一样。
           */}
          <div style={{ display: 'flex', flex: 'none', alignItems: 'center', height: '2.5cqw', background: t.accent, color: '#FFFFFF', borderRadius: '0.6cqw 0.6cqw 0 0' }}>
            {heads.map((h, i) => (
              <div key={h} style={{ width: cols[i], fontSize: '1.1cqw', lineHeight: 1, fontWeight: 800, textAlign: i >= 3 ? 'right' : 'left', paddingRight: i >= 3 ? '1cqw' : 0, paddingLeft: i < 3 ? '0.9cqw' : 0 }}>{h}</div>
            ))}
          </div>
          {/*
           * 行高随行数自适应：报价页最多 14 行（QUOTE_ROWS_PER_PAGE），
           * 页眉加横幅后仍不能溢出画布。
           * **绝不裁掉行**（报价单少列几项，客户会以为那几项不用买）。
           */}
          {rows.map((it, ri) => (
            <div key={it.name} style={{ display: 'flex', alignItems: 'center', flex: 'none', height: '1.42cqw', overflow: 'hidden', background: ri % 2 ? `${t.surface}` : 'transparent', borderBottom: `1px solid ${t.accent}18` }}>
              <div style={{ width: cols[0], fontSize: '1.1cqw', lineHeight: 1, fontWeight: 800, color: t.accent, paddingLeft: '0.9cqw' }}>{quoteNo * QUOTE_ROWS_PER_PAGE + ri + 1}</div>
              <div style={{ width: cols[1], fontSize: '1.1cqw', lineHeight: 1, fontWeight: 700, color: t.text, paddingLeft: '0.9cqw', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.name}</div>
              <div style={{ width: cols[2], fontSize: '1.1cqw', lineHeight: 1, color: t.sub, paddingLeft: '0.9cqw' }}>{catMeta(it.category).label}</div>
              <div style={{ width: cols[3], fontSize: '1.1cqw', lineHeight: 1, color: t.text, textAlign: 'right', paddingRight: '1cqw' }}>{it.qty}</div>
              <div style={{ width: cols[4], fontSize: '1.1cqw', lineHeight: 1, color: t.sub, textAlign: 'right', paddingRight: '1cqw' }}>¥{it.unitPrice.toLocaleString('zh-CN')}</div>
              <div style={{ width: cols[5], fontSize: '1.1cqw', lineHeight: 1, fontWeight: 700, color: t.text, textAlign: 'right', paddingRight: '1cqw' }}>¥{it.subtotal.toLocaleString('zh-CN')}</div>
            </div>
          ))}
          <div style={{ display: 'flex', flex: 'none', alignItems: 'center', paddingTop: '0.6cqw' }}>
            <div style={{ flex: 1 }} />
            {isLast ? (
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '1cqw' }}>
                <span style={{ fontSize: 'clamp(6px,1.1cqw,9.5px)', color: t.sub }}>设备 ¥{(sum?.total ?? 0).toLocaleString('zh-CN')}</span>
                <span style={{ fontSize: 'clamp(6px,1.1cqw,9.5px)', color: t.sub }}>安装调试 {sum?.installRate ?? 0}% ¥{(sum?.installFee ?? 0).toLocaleString('zh-CN')}</span>
                <span style={{ fontSize: 'clamp(6px,1.1cqw,9.5px)', fontWeight: 700, color: t.sub }}>整包合计</span>
                <span style={{ fontSize: 'clamp(7px,1.4cqw,12px)', fontWeight: 800, color: t.accent }}>¥{(sum?.grandTotal ?? 0).toLocaleString('zh-CN')}</span>
              </div>
            ) : (
              <>
                <div style={{ fontSize: 'clamp(6px,1.1cqw,9.5px)', fontWeight: 700, color: t.sub }}>本页小计</div>
                <div style={{ width: '15%', textAlign: 'right', fontSize: 'clamp(6px,1.1cqw,9.5px)', fontWeight: 800, color: t.text, paddingRight: '1cqw' }}>
                  ¥{pageSubtotal.toLocaleString('zh-CN')}
                </div>
              </>
            )}
          </div>
        </div>

        <div style={{ fontSize: 'clamp(5px,1cqw,9px)', color: t.sub, marginTop: '0.8cqw' }}>
          说明：设备价为参考零售价；安装调试费按设备价比例计取（比例在工作台设置里定）。辅材与特殊施工费用按现场实际情况另计。
        </div>
        <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <QuoteBar quote={page.quote} t={t} />
          <Footer plan={plan} t={t} />
        </div>
      </div>
    </Frame>
  );
}

function BudgetSlide({ page, index, plan, t }: { page: PlanPage; index: number; plan: SlidePlan; t: PlanTheme }): ReactNode {
  const items = parseBudget(page.bullets)?.slice(0, 6);
  const maxVal = items ? Math.max(...items.map((it) => it.max)) : 0;
  return (
    <Frame t={t} style={{ padding: '3.75% 5% 5.5%' }}>
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        {/* 页眉区横幅：与 PPTX 侧 bannerPanel 同一位置语义（0.5→1.5 英寸）。图取不到时只留版位，版式不变。 */}
        <Banner src={pageImage(page)} t={t} label="门店实景" />
        <div style={{ display: 'flex', gap: '4%', flex: 1, minHeight: 0 }}>
          <div style={{ width: '32%', display: 'flex', flexDirection: 'column' }}>
            <Folio page={page} index={index} t={t} />
            <Claim page={page} t={t} />
            <div style={{ fontSize: 'clamp(6px,1.3cqw,11px)', color: t.sub, lineHeight: 1.75, marginTop: '1.4cqw' }}>{page.body}</div>
            <div style={{ marginTop: 'auto' }}>
              <QuoteBar quote={page.quote} t={t} />
              <div style={{ marginTop: '1.6cqw' }}><Footer plan={plan} t={t} /></div>
            </div>
          </div>
          <div style={{ flex: 1, background: t.surface, borderRadius: '1.8cqw', boxShadow: CARD_SHADOW, border: `1px solid ${t.accent}1a`, padding: '2.6cqw 3cqw', display: 'flex', flexDirection: 'column' }}>
            {items ? (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.8cqw' }}>
                  <span style={{ fontSize: 'clamp(6px,1.3cqw,11px)', fontWeight: 800, color: t.text }}>分项预算区间（元）</span>
                  <span style={{ fontSize: 'clamp(5px,1.05cqw,9px)', color: t.sub }}>实际报价以现场确认为准</span>
                </div>
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-around', gap: '1cqw' }}>
                  {items.map((it, i) => (
                    <div key={i}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'clamp(6px,1.35cqw,11.5px)', color: t.text, marginBottom: '0.6cqw' }}>
                        <span style={{ fontWeight: 600 }}>{it.name}</span>
                        <span style={{ color: t.accent, fontWeight: 800 }}>{fmt(it.min)}–{fmt(it.max)}</span>
                      </div>
                      <div style={{ height: '1.7cqw', minHeight: 5, background: `${t.accent}14`, borderRadius: '1cqw', overflow: 'hidden' }}>
                        <div style={{ width: `${(it.max / maxVal) * 100}%`, height: '100%', background: `linear-gradient(90deg, ${t.accent}bb, ${t.accent})`, borderRadius: '1cqw', boxShadow: `0 1px 3px ${t.accent}55` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '1.25cqw', justifyContent: 'center' }}>
                {page.bullets.slice(0, 6).map((b, i) => <PointCard key={i} n={i + 1} text={b} t={t} />)}
              </div>
            )}
          </div>
        </div>
      </div>
    </Frame>
  );
}

/** 落地交付：顶部文 + 中部时间轴卡列 + 底部引言 */
function DeliverySlide({ page, index, plan, t }: { page: PlanPage; index: number; plan: SlidePlan; t: PlanTheme }): ReactNode {
  const stages = parseStages(page.bullets);
  return (
    <Frame t={t} style={{ padding: '4.5% 5% 5.5%' }}>
      <div style={{ display: 'flex', height: '100%', flexDirection: 'column' }}>
        <div style={{ display: 'flex', gap: '3%', alignItems: 'flex-start' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Folio page={page} index={index} t={t} />
            <Claim page={page} t={t} />
            <div style={{ fontSize: 'clamp(6px,1.3cqw,11px)', color: t.sub, lineHeight: 1.7, marginTop: '1.2cqw' }}>{page.body}</div>
          </div>
          <ImagePanel src={pageImage(page)} t={t} style={{ width: '24%', height: '13cqw', flex: 'none' }} />
        </div>
        {stages ? (
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${stages.length}, 1fr)`, gap: '1.3cqw', marginTop: '2.4cqw', flex: 1, minHeight: 0, position: 'relative', alignItems: 'center' }}>
            <div style={{ position: 'absolute', top: 'calc(50% - 6.9cqw)', left: '6%', right: '6%', height: 2, background: `linear-gradient(90deg, ${t.accent}22, ${t.accent}, ${t.accent}22)` }} />
            {stages.map((s, i) => (
              <div key={i} style={{ background: t.surface, borderRadius: '1.4cqw', boxShadow: CARD_SHADOW, border: `1px solid ${t.accent}1a`, padding: '1.6cqw 1.2cqw', height: '22cqw', minHeight: 96, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', position: 'relative', overflow: 'hidden' }}>
                <span style={{ position: 'absolute', left: '50%', bottom: '0.6cqw', transform: 'translateX(-50%)', fontSize: 'clamp(24px,6.5cqw,52px)', fontWeight: 800, color: `${t.accent}10`, lineHeight: 1, pointerEvents: 'none' }}>{String(i + 1).padStart(2, '0')}</span>
                <span style={{ position: 'relative', width: '5cqw', height: '5cqw', minWidth: 18, minHeight: 18, borderRadius: '50%', background: `linear-gradient(135deg, ${t.accent}, ${t.accent}bb)`, color: '#fff', fontSize: '1.9cqw', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: `0 3px 7px ${t.accent}66`, border: '2px solid #fff' }}>
                  {String(i + 1).padStart(2, '0')}
                </span>
                <div style={{ position: 'relative', fontSize: 'clamp(6px,1.4cqw,11.5px)', fontWeight: 800, color: t.text, marginTop: '1.4cqw' }}>{s.name}</div>
                <div style={{ position: 'relative', fontSize: 'clamp(5px,1.05cqw,9px)', color: t.sub, marginTop: '0.7cqw', lineHeight: 1.5 }}>{s.desc}</div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '1.25cqw', marginTop: '2cqw' }}>
            {page.bullets.slice(0, 5).map((b, i) => <PointCard key={i} n={i + 1} text={b} t={t} />)}
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: '2cqw', marginTop: '2cqw' }}>
          <div style={{ flex: 1 }}><QuoteBar quote={page.quote} t={t} /></div>
          <Footer plan={plan} t={t} />
        </div>
      </div>
    </Frame>
  );
}

/**
 * 户型与设备点位页。
 *
 * 为什么单独一页：空间动线页里的户型图要和文案并排，只占三成宽，
 * 客户现场根本看不清点位。门店真正要给客户看的是「哪台装在哪」，
 * 得一张整页大图 —— 页数公式同样把户型图算成独立页
 * （`app.js:3427`：`核心模块 + 额外户型图 + 素材展示页`）。
 *
 * 图用 contain 而不是 cover：户型图被裁掉一半比看不清楚更严重。
 */
function FloorplanSlide({ page, index, plan, t, listNo = 0 }: { page: PlanPage; index: number; plan: SlidePlan; t: PlanTheme; listNo?: number }): ReactNode {
  const images = floorplanImages(plan);
  const { src: visual, label, fit } = useFloorplanVisual(plan);
  /**
   * 主体图只认「客户自己的户型图 / AI 精修图 / 方案上传的户型图」。
   *
   * 为什么不再兜底 pageImage(page)：户型页没有配图落点 ——
   * 门店配的页型图画上去也是错的图（页面里根本不是那个场景），
   * 而 resolvePageImage 对 floorplan 本来就返回空串，兜底等于兜了个空。
   */
  const src = visual || plan.floorplanUrl || '';
  const points = plan.layoutPoints ?? [];
  const fpTpl = floorplanTemplate(plan.floorplanTemplate);
  /**
   * 与 PPTX **同口径**（planPptx.floorplanSlide）：
   * 编号清单的判定直接用 `deliverPointCount` —— 页序与画不画清单是同一份口径。
   * - render / compare 模版图上没有徽章，不列编号清单（否则客户按编号回图里找，找不到）
   * - icon 模版标记上是产品图，编号无意义，只列品类汇总
   *
   * 之前这里只做品类汇总，编号清单与图例都只在 PPTX 里 —— 门店在页面上看到的
   * 和客户收到的 PPT 不是同一份东西。
   */
  const numbered = deliverPointCount(plan) > 0;
  /**
   * compare（原图对照）模版：左客户原图、右 AI 精装修效果图，并排对照。
   *
   * 以前前端**完全没有**这个分支 —— 门店在页面上预览看到的是单图，
   * 客户在 PPT 里收到的是左右对照，两边对不上。
   * 两张都不叠点位（AI 图是模型重画的，叠上去必然错位），编号清单因此也不出。
   */
  const isCompare = fpTpl === 'compare' && Boolean(images.compareLeft && images.compareRight);
  const start = listNo * POINT_ROWS_PER_PAGE;
  const rows = numbered ? points.slice(start, start + POINT_ROWS_PER_PAGE) : [];
  const remaining = numbered ? Math.max(0, points.length - start - rows.length) : 0;
  // 品类汇总：全量不截断（截断会让客户看不到自己买的那几类）
  const summary = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of points) m.set(p.category, (m.get(p.category) ?? 0) + 1);
    return [...m.entries()].map(([category, count]) => ({ label: catMeta(category).label, color: catMeta(category).color, count }));
  }, [points]);
  // 图例：品类色块 + 名称 + 数量。行业规范要求「每张规范的图纸都有符号说明」，
  // 这里不按数量截断 —— 图上有 7 种颜色的点，图例只写 5 种，客户会对不上。
  const legend = summary;

  return (
    <Frame t={t} style={{ padding: '4.5% 5% 5.5%' }}>
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <div style={{ display: 'flex', gap: '4%', flex: 1, minHeight: 0 }}>
          {isCompare ? (
            <>
              <ImagePanel
                src={images.compareLeft as string}
                t={t}
                label={COMPARE_LEFT_LABEL}
                fit="contain"
                style={{ flex: 1, minWidth: 0 }}
              />
              <ImagePanel
                src={images.compareRight as string}
                t={t}
                label={images.compareRightLabel}
                fit="contain"
                style={{ flex: 1, minWidth: 0 }}
              />
            </>
          ) : (
            numbered && points.length > 0 ? (
              <PlanPointStage src={src} label={label} t={t} points={points} />
            ) : (
              <ImagePanel
                src={src}
                t={t}
                label={label}
                fit={fit}
                style={{ flex: 1, minWidth: 0 }}
              />
            )
          )}
          <div style={{ width: '30%', flex: 'none', display: 'flex', flexDirection: 'column' }}>
            <Folio page={page} index={index} t={t} label={floorplanPageCopy(fpTpl).typeLabel} />
            <Claim page={page} t={t} size="clamp(8px,2.2cqw,17px)" />
            <div style={{ fontSize: 'clamp(6px,1.3cqw,11px)', color: t.sub, lineHeight: 1.75, marginTop: '1.4cqw' }}>{page.body}</div>
            <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '0.8cqw', marginTop: '1.8cqw' }}>
              {numbered
                ? rows.map((pt, ri) => {
                  const no = start + ri + 1;
                  const meta = catMeta(pt.category);
                  return (
                    <div key={`${pt.name}-${no}`} style={{ display: 'flex', alignItems: 'center', gap: '0.8cqw', padding: '0.35cqw 0.7cqw', background: t.surface, borderRadius: '0.6cqw', border: `1px solid ${t.accent}1a`, flex: '1 1 0', minHeight: 0 }}>
                      <span style={{ width: '1.6cqw', height: '1.6cqw', minWidth: '1.6cqw', borderRadius: '50%', background: meta.color, color: '#fff', fontSize: 'clamp(5px,0.85cqw,8px)', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>{no}</span>
                      <span style={{ fontSize: 'clamp(5px,1.05cqw,9.5px)', color: t.text, fontWeight: 700, flex: 1, minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap' }}>{pt.name}</span>
                      {/* 房间列：与 PPTX 同口径。没有房间名时不渲染（不写占位符） */}
                      {pt.room ? (
                        <span style={{ fontSize: 'clamp(5px,0.9cqw,8px)', color: t.accent, flex: 'none', maxWidth: '5.6cqw', overflow: 'hidden', whiteSpace: 'nowrap' }}>{pt.room}</span>
                      ) : null}
                      <span style={{ fontSize: 'clamp(5px,0.95cqw,8.5px)', color: t.sub, flex: 'none' }}>{meta.label}</span>
                    </div>
                  );
                })
                : summary.map((s) => (
                  <div key={s.label} style={{ display: 'flex', alignItems: 'center', gap: '1.2cqw', padding: '0.7cqw 1.2cqw', background: t.surface, borderRadius: '1cqw', border: `1px solid ${t.accent}1a`, flex: '1 1 0', minHeight: 0 }}>
                    <span style={{ fontSize: 'clamp(6px,1.25cqw,10.5px)', color: t.text, fontWeight: 700, flex: 1, minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap' }}>{s.label}</span>
                    <span style={{ fontSize: 'clamp(6px,1.5cqw,12px)', color: t.accent, fontWeight: 800 }}>{s.count}</span>
                  </div>
                ))}
            </div>
            {remaining > 0 ? (
              <div style={{ fontSize: 'clamp(5px,0.95cqw,8.5px)', color: t.accent, textAlign: 'right', marginTop: '0.5cqw' }}>
                续下页 · 还有 {remaining} 台
              </div>
            ) : null}
          </div>
        </div>
        {/* 图例：与 PPTX 同款（全量不截断），多行自动换行 */}
        {legend.length ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.4cqw 1.1cqw', marginTop: '1.2cqw' }}>
            <span style={{ fontSize: 'clamp(5px,0.95cqw,8.5px)', color: t.sub, fontWeight: 700, flex: 'none' }}>图例</span>
            {legend.map((l) => (
              <span key={l.label} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4cqw', fontSize: 'clamp(5px,0.95cqw,8.5px)', flex: 'none' }}>
                <span style={{ width: '0.8cqw', height: '0.8cqw', minWidth: '0.8cqw', borderRadius: '50%', background: l.color, display: 'inline-block' }} />
                <span style={{ color: t.sub }}>{l.label}</span>
                <span style={{ color: t.accent, fontWeight: 800 }}>{l.count}</span>
              </span>
            ))}
          </div>
        ) : null}
        <div style={{ display: 'flex', alignItems: 'center', gap: '2cqw', marginTop: '1.8cqw' }}>
          <div style={{ flex: 1 }}><QuoteBar quote={page.quote} t={t} /></div>
          <Footer plan={plan} t={t} />
        </div>
      </div>
    </Frame>
  );
}
