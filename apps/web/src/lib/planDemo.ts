import type { PlanPage } from '../data/planThemes';

/**
 * HTML 交互演示的前端类型与纯函数（1.5.0）。
 *
 * 两个来源共用同一套视图结构：
 * - 客户分享页：服务端只下发按 token 的流地址（不含素材 id）
 * - 门店编辑器：库里的原始结构带素材 id，前端自己拼登录态文件地址
 */

/** 归一化矩形（0~1，相对底图） */
export interface PlanDemoRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlanDemoLighting {
  /** 亮度百分比：100 = 原图，越小越暗，可大于 100 表示更亮 */
  brightness?: number;
  /** 色温（K） */
  colorTemp?: number;
}

/** 渲染层用的一个模式：图片地址已解析好 */
export interface PlanDemoModeView {
  name: string;
  imageUrl: string | null;
  lighting: PlanDemoLighting | null;
}

export interface PlanDemoZoneView {
  name: string;
  rect: PlanDemoRect;
  modes: PlanDemoModeView[];
}

/** 渲染层的一份演示 */
export interface PlanDemoView {
  baseImageUrl: string | null;
  zones: PlanDemoZoneView[];
}

/** 服务端分享接口下发的形状（`interactiveDemo` 字段） */
export interface ShareDemo {
  baseImage: string | null;
  zones: { name: string; rect: PlanDemoRect; modes: { name: string; image: string | null; lighting: PlanDemoLighting | null }[] }[];
}

/** 库里的原始形状（编辑用，带素材 id） */
export interface PlanDemoRawMode {
  name: string;
  imageAssetId?: string | null;
  lighting?: PlanDemoLighting | null;
}

export interface PlanDemoRawZone {
  name: string;
  rect: PlanDemoRect;
  modes: PlanDemoRawMode[];
}

export interface PlanDemoRaw {
  baseImageAssetId?: string | null;
  zones: PlanDemoRawZone[];
}

/** 服务端 → 渲染层：没数据或形状不对都返回 null（分享页退回静态长图） */
export function shareDemoToView(demo: ShareDemo | null | undefined): PlanDemoView | null {
  if (!demo || !Array.isArray(demo.zones) || demo.zones.length === 0) return null;
  const zones: PlanDemoZoneView[] = demo.zones
    .filter((z) => z && Array.isArray(z.modes) && z.modes.length > 0 && isRect(z.rect))
    .map((z) => ({
      name: String(z.name || '区域'),
      rect: { x: z.rect.x, y: z.rect.y, w: z.rect.w, h: z.rect.h },
      modes: z.modes
        .filter((m) => m && (m.image || m.lighting))
        .map((m) => ({ name: String(m.name || '模式'), imageUrl: m.image || null, lighting: m.lighting ?? null })),
    }))
    .filter((z) => z.modes.length > 0);
  if (!zones.length) return null;
  return { baseImageUrl: demo.baseImage || null, zones };
}

function isRect(raw: unknown): raw is PlanDemoRect {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Record<string, unknown>;
  return ['x', 'y', 'w', 'h'].every((k) => typeof r[k] === 'number' && Number.isFinite(r[k] as number));
}

/**
 * 库里读回的原始演示数据：**结构不对就当没有**。
 *
 * 服务端读回时已经降级过一次，但门店端拿到的是方案详情里的原始 JSON ——
 * 历史脏数据照样可能出现在这里，编辑器不能因为一份坏配置白屏。
 */
export function parsePlanDemoRaw(raw: unknown): PlanDemoRaw | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.zones) || o.zones.length === 0) return null;
  const zones: PlanDemoRawZone[] = [];
  for (const z of o.zones) {
    if (!z || typeof z !== 'object') return null;
    const zz = z as Record<string, unknown>;
    if (!isRect(zz.rect) || !Array.isArray(zz.modes) || zz.modes.length === 0) return null;
    const modes: PlanDemoRawMode[] = [];
    for (const m of zz.modes) {
      if (!m || typeof m !== 'object') continue;
      const mm = m as Record<string, unknown>;
      const lighting = mm.lighting && typeof mm.lighting === 'object' ? (mm.lighting as PlanDemoLighting) : null;
      const imageAssetId = typeof mm.imageAssetId === 'string' ? mm.imageAssetId : null;
      if (!imageAssetId && !lighting) continue;
      modes.push({ name: String(mm.name ?? '模式').slice(0, 24), imageAssetId, lighting });
    }
    if (!modes.length) continue;
    zones.push({
      name: String(zz.name ?? '区域').slice(0, 24),
      rect: { x: zz.rect.x, y: zz.rect.y, w: zz.rect.w, h: zz.rect.h },
      modes,
    });
  }
  if (!zones.length) return null;
  return {
    baseImageAssetId: typeof o.baseImageAssetId === 'string' ? o.baseImageAssetId : null,
    zones,
  };
}

/** 门店侧：库里结构 + 登录态文件地址 → 渲染层 */
export function demoRawToView(raw: PlanDemoRaw | null, assetUrl: (assetId: string) => string): PlanDemoView | null {
  if (!raw) return null;
  return {
    baseImageUrl: raw.baseImageAssetId ? assetUrl(raw.baseImageAssetId) : null,
    zones: raw.zones.map((z) => ({
      name: z.name,
      rect: z.rect,
      modes: z.modes
        .filter((m) => m.imageAssetId || m.lighting)
        .map((m) => ({
          name: m.name,
          imageUrl: m.imageAssetId ? assetUrl(m.imageAssetId) : null,
          lighting: m.lighting ?? null,
        })),
    })),
  };
}

/**
 * 灯光参数 → CSS filter。
 *
 * 没有替身图的模式靠它演示「变暗 / 变亮」：亮度按百分比直接映射，
 * 0 也不会真的全黑（留 5% 让人还看得见房间轮廓，否则客户以为图挂了）。
 * 色温只做观感：暖光加一点 sepia，冷光往蓝里偏。
 */
export function demoLightingFilter(lighting: PlanDemoLighting | null | undefined): string {
  if (!lighting) return 'none';
  const parts: string[] = [];
  if (typeof lighting.brightness === 'number' && Number.isFinite(lighting.brightness)) {
    const b = Math.max(5, Math.min(200, lighting.brightness));
    parts.push(`brightness(${(b / 100).toFixed(3)})`);
  }
  if (typeof lighting.colorTemp === 'number' && Number.isFinite(lighting.colorTemp)) {
    if (lighting.colorTemp < 4000) parts.push('sepia(0.25)', 'saturate(1.1)');
    else if (lighting.colorTemp > 5500) parts.push('saturate(0.92)', 'hue-rotate(8deg)');
  }
  return parts.length ? parts.join(' ') : 'none';
}

/**
 * 交互演示页插在交付页序的哪里。
 *
 * 为什么不是「追加到末尾」：演示讲的是空间与场景，紧接在「空间动线与智能规划」
 * （没有 layout 页时退到户型页、再退到封面之后）客户才看得懂图里是哪间房；
 * 放在最后的交付闭环后面，它就成了一个没人点的附件。
 */
export function demoStageIndex(pages: PlanPage[]): number {
  const lastOf = (type: PlanPage['type']): number => {
    let at = -1;
    pages.forEach((p, i) => { if (p.type === type) at = i; });
    return at;
  };
  const layout = lastOf('layout');
  if (layout >= 0) return layout + 1;
  const floorplan = lastOf('floorplan');
  if (floorplan >= 0) return floorplan + 1;
  return pages.length > 1 ? 1 : pages.length;
}
