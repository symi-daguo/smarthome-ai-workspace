import { z } from 'zod';

/**
 * HTML 交互演示的数据模型（1.5.0）。
 *
 * 一份演示 = 一张底图 + 若干**归一化矩形**区域，每个区域一组模式；
 * 模式可以带一张替身图（睡眠/明亮等实拍或效果图），也可以只带灯光参数
 * （没有替身图时前端按亮度/色温给底图加滤镜，仍然能演示「变暗/变亮」）。
 *
 * 为什么矩形用归一化坐标（0~1）而不是像素：
 * 客户在手机、门店在 4K 屏、离线件在任意窗口宽度打开，同一份坐标都要能用；
 * 存像素就得在每台设备上重算，且底图一换分辨率全部作废。
 */

/** 归一化矩形（相对底图左上角，0~1） */
export const demoRectSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0.02).max(1),
  h: z.number().min(0.02).max(1),
});

/** 灯光参数：没有替身图时用它给底图加滤镜 */
export const demoLightingSchema = z.object({
  /** 亮度百分比：0 = 全黑，100 = 原图亮度 */
  brightness: z.number().int().min(0).max(200).optional(),
  /** 色温（K）：前端折算成暖/冷色调，只影响观感，不影响任何计费或设备下发 */
  colorTemp: z.number().int().min(1500).max(10000).optional(),
});

/** 一个模式：名称 + 替身图或灯光参数（二者至少一个，否则这个模式点了没反应） */
export const demoModeSchema = z.object({
  name: z.string().trim().min(1, '模式名称不能为空').max(24, '模式名称过长'),
  /** 替身图（MediaAsset id）；服务端会校验属于本租户 */
  imageAssetId: z.string().uuid('模式图片素材 id 不合法').optional().nullable(),
  lighting: demoLightingSchema.optional().nullable(),
});

/** 一个区域：名称 + 归一化矩形 + 一组模式 */
export const demoZoneSchema = z.object({
  name: z.string().trim().min(1, '区域名称不能为空').max(24, '区域名称过长'),
  rect: demoRectSchema,
  modes: z.array(demoModeSchema).min(1, '每个区域至少要有一个模式').max(6, '单个区域最多 6 个模式'),
});

/** 交互演示整体 */
export const planDemoSchema = z
  .object({
    /** 底图（客户户型图 / 精装修效果图 / 门店实拍）；为空时只能看区域高亮与灯光滤镜 */
    baseImageAssetId: z.string().uuid('底图素材 id 不合法').optional().nullable(),
    zones: z.array(demoZoneSchema).min(1, '至少要配置一个区域').max(12, '一张底图最多 12 个区域'),
  })
  .superRefine((demo, ctx) => {
    // 矩形必须落在底图内：x + w > 1 的热区会有一部分永远点不到（图被裁掉），
    // 门店在编辑器里看不出来，客户点上去像坏了。
    demo.zones.forEach((zone, i) => {
      if (zone.rect.x + zone.rect.w > 1.0001 || zone.rect.y + zone.rect.h > 1.0001) {
        ctx.addIssue({
          code: 'custom',
          path: ['zones', i, 'rect'],
          message: `第 ${i + 1} 个区域超出底图范围（x+w 与 y+h 不能大于 1）`,
        });
      }
      // 每个区域至少要有一个「点了会变」的模式，否则热区是个死按钮
      if (!zone.modes.some((m) => m.imageAssetId || m.lighting)) {
        ctx.addIssue({
          code: 'custom',
          path: ['zones', i, 'modes'],
          message: `第 ${i + 1} 个区域至少要有一个模式带图片或灯光参数`,
        });
      }
      // 模式之间必须有可见差异（1.5.1）：亮度/色温/图片完全相同的两个模式，
      // 客户点了画面一点变化都没有 —— 那就是一个点了没反应的死按钮。
      const seen = new Map<string, number>();
      zone.modes.forEach((m, mi) => {
        const signature = [
          m.imageAssetId ?? '',
          m.lighting?.brightness ?? '',
          m.lighting?.colorTemp ?? '',
        ].join('|');
        const first = seen.get(signature);
        if (first !== undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['zones', i, 'modes', mi],
            message: `区域「${zone.name}」的模式之间至少要有可见差异（第 ${first + 1} 与第 ${mi + 1} 个完全相同）`,
          });
        } else {
          seen.set(signature, mi);
        }
      });
    });
  });

export type PlanDemo = z.infer<typeof planDemoSchema>;

/**
 * 读回库里的演示数据 —— **任何异常都降级为空**。
 *
 * 分享页是免鉴权的客户页面，一份被手工改坏 / 旧版本写进去的 JSON
 * 不能让它 500。坏数据当作「没有演示」，退回静态长图。
 */
export function parsePlanDemo(raw: unknown): PlanDemo | null {
  if (raw === null || raw === undefined) return null;
  const parsed = planDemoSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** 演示数据引用到的全部素材 id（底图 + 每个模式的替身图），用于租户归属校验与「不许删」判定 */
export function demoAssetIds(demo: PlanDemo | null): string[] {
  if (!demo) return [];
  const out = new Set<string>();
  if (demo.baseImageAssetId) out.add(demo.baseImageAssetId);
  for (const zone of demo.zones) {
    for (const mode of zone.modes) if (mode.imageAssetId) out.add(mode.imageAssetId);
  }
  return [...out];
}

/**
 * 分享页用的演示视图：只下发**按 token 解析的流地址**，绝不出现素材 id。
 *
 * 为什么必须这样：分享页是免鉴权页面，素材 id 一旦下发就成了可枚举的公开标识 ——
 * 拿到 id 就能拼 `/api/media/assets/<id>/file` 去撞别的租户的素材。
 * 这里改成 `/api/public/plans/<token>/demo/<zone>/<mode>`，服务端按下标回查，
 * 只能取到**这份方案自己引用**的图。
 */
export interface ShareDemoMode {
  name: string;
  image: string | null;
  lighting: { brightness?: number; colorTemp?: number } | null;
}

export interface ShareDemoZone {
  name: string;
  rect: { x: number; y: number; w: number; h: number };
  modes: ShareDemoMode[];
}

export interface ShareDemo {
  baseImage: string | null;
  zones: ShareDemoZone[];
}

/** 按 token 生成公开流地址；下标就是区域/模式在数组里的位置 */
export function shareDemoOf(demo: PlanDemo | null, token: string): ShareDemo | null {
  if (!demo) return null;
  const zones: ShareDemoZone[] = demo.zones
    .map((zone, zi) => ({
      name: zone.name,
      rect: zone.rect,
      modes: zone.modes
        .map((mode, mi) => ({
          name: mode.name,
          image: mode.imageAssetId ? `/api/public/plans/${token}/demo/${zi}/${mi}` : null,
          lighting: mode.lighting ?? null,
        }))
        // 既没有图也没有灯光参数的模式，点了没有任何变化 —— 不发给客户
        .filter((m) => m.image || m.lighting),
    }))
    .filter((z) => z.modes.length > 0);
  if (!zones.length) return null;
  return {
    baseImage: demo.baseImageAssetId ? `/api/public/plans/${token}/demo-base` : null,
    zones,
  };
}
