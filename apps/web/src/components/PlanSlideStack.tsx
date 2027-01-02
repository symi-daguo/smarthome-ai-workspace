import { useMemo, type ReactNode } from 'react';
import { catMeta } from '../lib/pointOverlay';
import { PAGE_TYPE_LABEL, imgFilter, imgPosition, resolvePageImage, type PlanPage, type PlanTheme } from '../data/planThemes';
import { floorplanImages, floorplanPageCopy, floorplanTemplate, COMPARE_LEFT_LABEL } from '../data/planTemplates';
import { POINT_ROWS_PER_PAGE, QUOTE_ROWS_PER_PAGE, deliverPointCount } from '../lib/planPages';
import { customerPage } from '../lib/planSanitize';
import { useFloorplanVisual, type SlidePlan } from './PlanSlide';

import { FIXED_COLOR, blackAlpha } from '../theme/tokens';
/**
 * 手机竖屏用的「纵向卡片」方案页（1.7.15）。
 *
 * 为什么需要它：16:9 画布是给桌面/投影看的。390 宽的屏上画布只有 358×201，
 * `clamp(8px,2.2cqw,17px)` 落到下限 **8px**、要点约 6.5px —— 客户在微信里
 * 根本读不了（1.7.14 实测）。同一套版式在手机上无法既保持 16:9 又可读，
 * 所以窄屏换成「图在上、文在下」的长卡片：字号用固定 px（14~22），
 * 页面高度随内容增长，不裁切、不横向溢出。
 *
 * 三个约束：
 * 1. **不改数据结构**：仍然吃 `PlanPage` + 同一个 `SlidePlan`，页序来自 deliverPages；
 * 2. **口径与 16:9 版本一致**：户型图走 `useFloorplanVisual`（合成图 + 模版），
 *    报价页与编号清单的切片规则来自 planPages 的常量；
 * 3. **不引入新依赖**：纯 React 内联样式，颜色全部取自 `PlanTheme`。
 */
export function PlanSlideStack({
  page: raw,
  index,
  plan,
  t,
  listNo = 0,
  quoteNo = 0,
}: {
  page: PlanPage;
  index: number;
  plan: SlidePlan;
  t: PlanTheme;
  listNo?: number;
  quoteNo?: number;
}): ReactNode {
  // 与 16:9 版本**同一个函数**（lib/planSanitize.customerPage）：五个可见字段一起净化。
  // 此前这里只净了 heading / body，subtitle / quote / bullets 里的
  // 「待客户确认：…」会照样显示在客户手机上 —— 同一页在两个出口两份口径。
  const page = useMemo<PlanPage>(() => customerPage(raw), [raw]);

  const images = floorplanImages(plan);
  const visual = useFloorplanVisual(plan);
  const fpTpl = floorplanTemplate(plan.floorplanTemplate);
  const copy = floorplanPageCopy(fpTpl, Boolean(plan.renderedFloorplanUrl));
  const points = plan.layoutPoints ?? [];
  const numbered = deliverPointCount(plan) > 0;

  const bullets = page.bullets.filter((b) => b && b.trim());
  const isQuote = page.type === 'quote';
  const sum = plan.quoteSummary;
  const quoteRows = isQuote && sum
    ? sum.items.slice(quoteNo * QUOTE_ROWS_PER_PAGE, (quoteNo + 1) * QUOTE_ROWS_PER_PAGE)
    : [];
  const pointRows = numbered ? points.slice(listNo * POINT_ROWS_PER_PAGE, (listNo + 1) * POINT_ROWS_PER_PAGE) : [];
  const pointStart = listNo * POINT_ROWS_PER_PAGE;

  // 配图：户型页用户型图（合成点位），其余页用页型配图。报价页是表页，不放配图。
  const hero = page.type === 'floorplan' ? visual.src : isQuote ? '' : resolvePageImage(page);
  const heroLabel = page.type === 'floorplan' ? visual.label : '';

  return (
    <section
      data-stack-page={index}
      style={{ background: t.bg, color: t.text, borderRadius: 14, padding: '18px 16px 20px', boxShadow: `0 2px 16px ${blackAlpha(0.08)}`, textAlign: 'left' }}
    >
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 800, color: t.accent, letterSpacing: '0.08em' }}>{String(index + 1).padStart(2, '0')}</span>
        <span style={{ fontSize: 12, fontWeight: 700, color: t.text }}>
          {page.type === 'floorplan' ? copy.typeLabel : PAGE_TYPE_LABEL[page.type]}
        </span>
        {page.subtitle ? <span style={{ fontSize: 11, color: t.sub, marginLeft: 'auto', textAlign: 'right' }}>{page.subtitle}</span> : null}
      </div>

      <h2 style={{ margin: '0 0 10px', fontSize: 21, lineHeight: 1.35, fontWeight: 800, color: t.text }}>{page.heading}</h2>

      {page.type === 'floorplan' && fpTpl === 'compare' && images.compareLeft ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
          {[
            { src: images.compareLeft as string, label: COMPARE_LEFT_LABEL },
            { src: (images.compareRight ?? images.compareLeft) as string, label: images.compareRightLabel },
          ].map((it, i) => (
            <figure key={i} style={{ margin: 0, borderRadius: 10, overflow: 'hidden', background: t.surface }}>
              {/* eslint-disable-next-line jsx-a11y/img-redundant-alt */}
              <img src={it.src} alt={it.label} style={{ display: 'block', width: '100%', height: 'auto', objectFit: 'contain' }} />
              <figcaption style={{ padding: '8px 10px', fontSize: 12, fontWeight: 700, color: t.sub }}>{it.label}</figcaption>
            </figure>
          ))}
        </div>
      ) : hero ? (
        <figure style={{ margin: '0 0 12px', borderRadius: 10, overflow: 'hidden', background: t.surface }}>
          {/* eslint-disable-next-line jsx-a11y/img-redundant-alt */}
          <img
            src={hero}
            alt={heroLabel || '方案配图'}
            style={{ display: 'block', width: '100%', height: 'auto', objectFit: 'contain', filter: page.type === 'floorplan' ? undefined : imgFilter(hero), objectPosition: imgPosition(hero) }}
          />
          {heroLabel ? <figcaption style={{ padding: '8px 10px', fontSize: 12, fontWeight: 700, color: t.sub }}>{heroLabel}</figcaption> : null}
        </figure>
      ) : null}

      {page.body ? (
        <p style={{ margin: '0 0 10px', fontSize: 15, lineHeight: 1.85, color: t.text, whiteSpace: 'pre-line' }}>{page.body}</p>
      ) : null}

      {bullets.length ? (
        <ul style={{ margin: '0 0 4px', padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {bullets.map((b, i) => (
            <li key={i} style={{ display: 'flex', gap: 10, background: t.surface, borderRadius: 10, padding: '10px 12px', fontSize: 14, lineHeight: 1.7, color: t.text }}>
              <span style={{ flex: 'none', width: 22, height: 22, borderRadius: '50%', background: t.accent, color: FIXED_COLOR.onDark, fontSize: 11, fontWeight: 800, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                {i + 1}
              </span>
              <span>{b}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {/* 点位清单：编号与图上徽章严格同序（切页规则与 16:9 版、PPTX 一致） */}
      {page.type === 'floorplan' && pointRows.length ? (
        <ol start={pointStart + 1} style={{ margin: '10px 0 0', paddingLeft: 18, fontSize: 14, lineHeight: 1.9, color: t.text }}>
          {pointRows.map((pt, i) => (
            <li key={i}>
              <b>{pt.name}</b>
              {pt.room ? <span style={{ color: t.accent, marginLeft: 6 }}>{pt.room}</span> : null}
              <span style={{ color: t.sub, marginLeft: 6 }}>{catMeta(pt.category).label}</span>
            </li>
          ))}
        </ol>
      ) : null}

      {isQuote ? (
        quoteRows.length ? (
          <div style={{ marginTop: 6 }}>
            <div style={{ display: 'flex', fontSize: 12, fontWeight: 800, color: FIXED_COLOR.onDark, background: t.accent, borderRadius: '8px 8px 0 0', padding: '8px 10px' }}>
              <span style={{ width: '48%' }}>设备</span>
              <span style={{ width: '18%', textAlign: 'right' }}>数量</span>
              <span style={{ width: '34%', textAlign: 'right' }}>小计</span>
            </div>
            {quoteRows.map((it, i) => (
              <div key={i} style={{ display: 'flex', fontSize: 13, padding: '8px 10px', background: i % 2 ? t.surface : 'transparent', borderBottom: `1px solid ${t.accent}22` }}>
                <span style={{ width: '48%', fontWeight: 700 }}>{it.name}</span>
                <span style={{ width: '18%', textAlign: 'right', color: t.sub }}>{it.qty}</span>
                <span style={{ width: '34%', textAlign: 'right', fontWeight: 700 }}>¥{it.subtotal.toLocaleString('zh-CN')}</span>
              </div>
            ))}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, alignItems: 'baseline', marginTop: 8, fontSize: 13, color: t.sub }}>
              <span>设备 ¥{(sum?.total ?? 0).toLocaleString('zh-CN')}</span>
              <span>安装调试 {sum?.installRate ?? 0}%</span>
              <b style={{ color: t.accent, fontSize: 17 }}>¥{(sum?.grandTotal ?? 0).toLocaleString('zh-CN')}</b>
            </div>
          </div>
        ) : (
          <p style={{ margin: '8px 0 0', fontSize: 13, color: t.sub }}>本套方案未产生设备报价。</p>
        )
      ) : null}

      {page.quote ? (
        <blockquote style={{ margin: '12px 0 0', padding: '10px 12px', borderLeft: `4px solid ${t.accent}`, background: t.surface, color: t.text, fontSize: 13, fontStyle: 'italic', borderRadius: '0 8px 8px 0' }}>
          {page.quote}
        </blockquote>
      ) : null}

      <div style={{ marginTop: 12, fontSize: 11, color: t.sub }}>{plan.store || '智能家居服务商'} · 实际配置与报价以门店方案师现场确认为准</div>
    </section>
  );
}
