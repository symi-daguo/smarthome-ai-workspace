import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Grid, Typography } from 'antd';
import { PlanSlide } from './PlanSlide';
import { PlanSlideStack } from './PlanSlideStack';
import { floorplanListPageNo, quoteListPageNo, type QuoteSummary } from '../lib/planPages';
import { demoLightingFilter, demoStageIndex, type PlanDemoView } from '../lib/planDemo';
import type { PlanPage, PlanTheme } from '../data/planThemes';

import { FIXED_COLOR, blackAlpha, warmOverlayAlpha } from '../theme/tokens';
const { Text } = Typography;

/** PlanSlide 的 plan 入参（镜像其内部类型，避免依赖未导出的声明） */
export interface ViewerSlidePlan {
  store: string;
  floorplanUrl?: string | null;
  renderedFloorplanUrl?: string | null;
  layoutPoints?: { name: string; category: string; room?: string; x: number; y: number }[] | null;
  floorplanTemplate?: string | null;
  markerTemplate?: string | null;
  quoteSummary?: QuoteSummary | null;
}

/** 跟随系统「减少动态效果」偏好（交叉淡化与翻页位移都要尊重它） */
function usePrefersReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = (): void => setReduce(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  return reduce;
}

interface Stage {
  kind: 'slide' | 'demo';
  /** slide 用：原始页下标（页眉页码按它算） */
  pageIndex: number;
  page?: PlanPage;
}

/**
 * 在线交互查看器（1.5.0）。
 *
 * 为什么单独一层、不改 PlanSlide：PlanSlide 同时喂 PPTX 与 PDF 两条**静态**出口，
 * 往里塞热区/模式状态会把这些静态件一起污染（导出件里出现点了没反应的按钮）。
 * 这里只做「舞台 + 翻页 + 交互层」，静态页仍然原样交给 PlanSlide 渲染。
 *
 * 页序仍来自 planPages.deliverPages（调用方传进来），演示页按 demoStageIndex 插在
 * 「空间动线」之后 —— 页码与交付 PPT 的对应关系不变。
 */
export function PlanInteractiveViewer({
  pages,
  slidePlan,
  t,
  demo,
  title,
  onClose,
}: {
  pages: PlanPage[];
  slidePlan: ViewerSlidePlan;
  t: PlanTheme;
  /** 交互演示数据；没有时退化成「纯放映器」（静态分享页的「全屏放映」走这条路） */
  demo?: PlanDemoView | null;
  title?: string;
  /** 放映模式：由调用方提供退出入口（覆盖层里的「退出放映」） */
  onClose?: () => void;
}): ReactNode {
  const screens = Grid.useBreakpoint();
  const isNarrow = screens.md === false;
  const dense = screens.sm === false;
  const reduce = usePrefersReducedMotion();
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [index, setIndex] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  /** 每个区域当前选中的模式下标；-1 = 显示底图原样 */
  const [active, setActive] = useState<number[]>(() => demo?.zones.map(() => -1) ?? []);
  const swipe = useRef<{ x: number; y: number } | null>(null);

  const stages = useMemo<Stage[]>(() => {
    const list: Stage[] = pages.map((p, i) => ({ kind: 'slide', page: p, pageIndex: i }));
    if (!demo) return list;
    const at = Math.min(demoStageIndex(pages), list.length);
    list.splice(at, 0, { kind: 'demo', pageIndex: at });
    return list;
  }, [pages, demo]);

  const total = stages.length;
  const stage = stages[Math.min(index, total - 1)];

  // 演示数据换了（换方案）就回到「原图」状态，别把上一份的活动模式带过去
  useEffect(() => { setActive(demo?.zones.map(() => -1) ?? []); }, [demo]);

  const go = useCallback((next: number): void => {
    setIndex(Math.max(0, Math.min(total - 1, next)));
  }, [total]);

  const toggleFullscreen = useCallback(async (): Promise<void> => {
    const el = shellRef.current;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (el?.requestFullscreen) await el.requestFullscreen();
    } catch {
      // 浏览器可能因缺少用户手势拒绝全屏：查看器本身已是整屏宽，忽略即可
    }
  }, []);

  useEffect(() => {
    const sync = (): void => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      switch (e.key) {
        case 'ArrowRight': e.preventDefault(); go(index + 1); break;
        case 'ArrowLeft': e.preventDefault(); go(index - 1); break;
        case 'Home': e.preventDefault(); go(0); break;
        case 'End': e.preventDefault(); go(total - 1); break;
        case 'f':
        case 'F': e.preventDefault(); void toggleFullscreen(); break;
        case 'Escape':
          if (document.fullscreenElement) { e.preventDefault(); void document.exitFullscreen().catch(() => undefined); }
          break;
        default: return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, total, go, toggleFullscreen]);

  const pickMode = (zone: number, mode: number): void => {
    setActive((prev) => prev.map((v, i) => (i === zone ? (v === mode ? -1 : mode) : v)));
  };

  const navBtn = (disabled: boolean): CSSProperties => ({
    minWidth: 44,
    minHeight: 44,
    padding: '0 16px',
    borderRadius: 999,
    border: `1px solid ${t.dark ? FIXED_COLOR.onDarkRing : FIXED_COLOR.ringOnLight}`,
    background: t.surface,
    color: t.text,
    fontSize: 13,
    fontWeight: 600,
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.45 : 1,
  });

  return (
    <div
      ref={shellRef}
      className="plan-interactive-viewer"
      style={{
        background: fullscreen ? FIXED_COLOR.surfaceDark : t.bg,
        borderRadius: fullscreen ? 0 : 14,
        padding: isNarrow ? 10 : 16,
        boxShadow: fullscreen ? 'none' : `0 2px 16px ${blackAlpha(0.08)}`,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        minHeight: fullscreen ? '100vh' : undefined,
        justifyContent: fullscreen ? 'center' : undefined,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        {title ? (
          <Text strong style={{ flex: 1, minWidth: 120, color: fullscreen ? FIXED_COLOR.onDark : t.text, fontSize: 14 }} ellipsis={{ tooltip: title }}>
            {title}
          </Text>
        ) : <div style={{ flex: 1 }} />}
        <Text
          aria-live="polite"
          style={{ color: fullscreen ? FIXED_COLOR.onDarkStrong : t.sub, fontSize: 12, fontVariantNumeric: 'tabular-nums' }}
        >
          {index + 1} / {total}
        </Text>
        {onClose ? (
          <button type="button" onClick={onClose} style={navBtn(false)} aria-label="退出放映">退出放映</button>
        ) : null}
        <button type="button" onClick={() => void toggleFullscreen()} style={navBtn(false)} aria-label={fullscreen ? '退出全屏' : '全屏查看'}>
          {fullscreen ? '退出全屏' : '全屏'}
        </button>
      </div>

      <div
        onPointerDown={(e) => {
          const el = e.target as HTMLElement;
          if (el.closest('button')) return;
          swipe.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerUp={(e) => {
          const start = swipe.current;
          swipe.current = null;
          if (!start) return;
          const dx = e.clientX - start.x;
          const dy = e.clientY - start.y;
          // 横向滑动超过 48px 且明显比纵向更横，才当翻页（避免误吃掉纵向滚动）
          if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) go(index + (dx < 0 ? 1 : -1));
        }}
        style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', touchAction: 'pan-y', minHeight: 0 }}
      >
        {stage.kind === 'slide' && stage.page ? (
          <div style={{ width: '100%' }}>
            {/* 手机竖屏（<576）不缩 16:9 画布：那会把标题压到 8px。改用可读的纵向卡片 */}
            {dense ? (
              <PlanSlideStack
                page={stage.page}
                index={stage.pageIndex}
                plan={slidePlan}
                t={t}
                listNo={floorplanListPageNo(pages, stage.pageIndex)}
                quoteNo={quoteListPageNo(pages, stage.pageIndex)}
              />
            ) : (
              <PlanSlide
                page={stage.page}
                index={stage.pageIndex}
                plan={slidePlan}
                t={t}
                listNo={floorplanListPageNo(pages, stage.pageIndex)}
                quoteNo={quoteListPageNo(pages, stage.pageIndex)}
              />
            )}
          </div>
        ) : demo ? (
          <PlanDemoStage demo={demo} t={t} active={active} onPick={pickMode} reduce={reduce} fullscreen={fullscreen} />
        ) : null}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, flexWrap: 'wrap' }}>
        <button type="button" style={navBtn(index === 0)} disabled={index === 0} onClick={() => go(index - 1)}>上一页</button>
        <button
          type="button"
          onClick={() => go(index + 1)}
          disabled={index >= total - 1}
          style={{ ...navBtn(index >= total - 1), background: index >= total - 1 ? t.surface : t.accent, border: 'none', color: FIXED_COLOR.onDark }}
        >
          下一页
        </button>
        <span style={{ width: '100%', textAlign: 'center', fontSize: 12, color: fullscreen ? FIXED_COLOR.onDarkSoft : t.sub }}>
          {demo
            ? (isNarrow ? '左右滑动翻页 · 点区域切换模式' : '← → 翻页 · Home / End 首尾 · F 全屏 · 点区域或下方模式切换')
            : (isNarrow ? '左右滑动翻页 · 点右上角全屏' : '← → 翻页 · Home / End 首尾 · F 全屏')}
        </span>
      </div>
    </div>
  );
}

/**
 * 演示舞台：底图 + 区域热区 + 模式层。
 *
 * 交叉淡化不用动画库：每个模式渲染成一整层，靠 `opacity` + transition 叠出来 ——
 * 状态只有「哪个模式是当前」，不必管理进出场时序，`prefers-reduced-motion` 时
 * 把过渡时长置 0 即可瞬时切换。
 */
export function PlanDemoStage({
  demo,
  t,
  active,
  onPick,
  reduce,
  fullscreen,
}: {
  demo: PlanDemoView;
  t: PlanTheme;
  active: number[];
  onPick: (zone: number, mode: number) => void;
  reduce: boolean;
  fullscreen: boolean;
}): ReactNode {
  const base = demo.baseImageUrl;
  const fade = reduce ? 'none' : 'opacity 320ms ease, filter 320ms ease';
  return (
    // 宽度交给父容器决定（分享页按 16:9 算出画布宽，编辑器预览在弹窗内铺满），
    // 这里不再写死 maxWidth —— 否则 1920/2560 上演示台仍只占一半。
    <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div
        role="group"
        aria-label="互动演示：点区域切换灯光或画面模式"
        className="plan-demo-stage"
        style={{
          position: 'relative',
          width: '100%',
          aspectRatio: '16 / 9',
          background: fullscreen ? FIXED_COLOR.surfaceInk : t.dark ? FIXED_COLOR.surfacePanelDark : FIXED_COLOR.surfaceLightWarm,
          borderRadius: fullscreen ? 0 : 12,
          overflow: 'hidden',
        }}
      >
        {base ? (
          <img src={base} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
        ) : (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: t.sub, fontSize: 13 }}>
            演示底图未提供，模式按灯光参数生效
          </div>
        )}

        {demo.zones.map((zone, zi) => zone.modes.map((mode, mi) => {
          const on = active[zi] === mi;
          const filter = demoLightingFilter(mode.lighting);
          const common: CSSProperties = {
            position: 'absolute',
            opacity: on ? 1 : 0,
            transition: fade,
            pointerEvents: 'none',
          };
          if (mode.imageUrl) {
            return (
              <img
                key={`${zi}-${mi}`}
                src={mode.imageUrl}
                alt=""
                data-demo-layer={`${zi}-${mi}`}
                style={{
                  ...common,
                  left: `${zone.rect.x * 100}%`,
                  top: `${zone.rect.y * 100}%`,
                  width: `${zone.rect.w * 100}%`,
                  height: `${zone.rect.h * 100}%`,
                  objectFit: 'cover',
                  filter,
                  display: 'block',
                }}
              />
            );
          }
          if (!base) return null;
          // 只有灯光参数：把底图**同一位置**复制一份、按区域裁切后加滤镜，
          // 观感与「只把这块调暗」完全一致，又不用去解码像素。
          const clip = `inset(${zone.rect.y * 100}% ${(1 - zone.rect.x - zone.rect.w) * 100}% ${(1 - zone.rect.y - zone.rect.h) * 100}% ${zone.rect.x * 100}%)`;
          return (
            <div key={`${zi}-${mi}`} data-demo-layer={`${zi}-${mi}`} style={{ ...common, inset: 0, clipPath: clip, filter }}>
              <img src={base} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
            </div>
          );
        }))}

        {demo.zones.map((zone, zi) => (
          <button
            key={`z-${zi}`}
            type="button"
            data-demo-zone={zi}
            aria-pressed={active[zi] >= 0}
            aria-label={`${zone.name}区域，${active[zi] >= 0 ? `当前${zone.modes[active[zi]]?.name ?? ''}` : '点一下切换模式'}`}
            onClick={() => onPick(zi, 0)}
            style={{
              position: 'absolute',
              left: `${zone.rect.x * 100}%`,
              top: `${zone.rect.y * 100}%`,
              width: `${zone.rect.w * 100}%`,
              height: `${zone.rect.h * 100}%`,
              // 触控目标下限 44px：手机上区域再小也要点得中
              minWidth: 44,
              minHeight: 44,
              padding: 0,
              cursor: 'pointer',
              borderRadius: 8,
              border: `2px ${active[zi] >= 0 ? 'solid' : 'dashed'} ${t.accent}${active[zi] >= 0 ? '' : '99'}`,
              background: active[zi] >= 0 ? `${t.accent}22` : 'transparent',
              boxShadow: active[zi] >= 0 ? `0 0 0 3px ${t.accent}33` : 'none',
              transition: reduce ? 'none' : 'background 200ms ease, box-shadow 200ms ease',
            }}
          >
            <span
              style={{
                position: 'absolute',
                left: 4,
                top: 4,
                padding: '2px 8px',
                borderRadius: 999,
                background: warmOverlayAlpha(0.55),
                color: FIXED_COLOR.onDark,
                fontSize: 11,
                lineHeight: 1.6,
                whiteSpace: 'nowrap',
              }}
            >
              {zone.name}
            </span>
          </button>
        ))}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {demo.zones.map((zone, zi) => (
          <div key={`m-${zi}`} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: t.sub, minWidth: 48 }}>{zone.name}</span>
            {zone.modes.map((mode, mi) => {
              const on = active[zi] === mi;
              return (
                <button
                  key={`${zi}-${mi}`}
                  type="button"
                  data-demo-mode={`${zi}-${mi}`}
                  aria-pressed={on}
                  onClick={() => onPick(zi, mi)}
                  style={{
                    minWidth: 44,
                    minHeight: 44,
                    padding: '8px 16px',
                    borderRadius: 999,
                    cursor: 'pointer',
                    fontSize: 13,
                    fontWeight: 700,
                    border: `1px solid ${on ? 'transparent' : `${t.accent}55`}`,
                    background: on ? t.accent : 'transparent',
                    color: on ? FIXED_COLOR.onDark : t.text,
                    transition: reduce ? 'none' : 'background 180ms ease, color 180ms ease',
                  }}
                >
                  {mode.name}
                </button>
              );
            })}
          </div>
        ))}
        <span style={{ fontSize: 11, color: t.sub }}>
          再点一次同一个模式可回到原始画面；没有替身图的模式按灯光参数给底图加滤镜。
        </span>
      </div>
    </div>
  );
}
