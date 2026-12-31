import { z } from 'zod';
import { JOURNEY_STAGES } from '../orders/orders.schemas.js';
import { COORDINATE_SYSTEMS, LAT_MAX, LAT_MIN, LNG_MAX, LNG_MIN } from './coordinates.js';

/**
 * 地图接口入参（1.7.13）。
 *
 * 坐标系默认 WGS84；大小写与首尾空格在入口统一规整（`gcj02` 也认），
 * 但**只接受三套白名单值** —— 传 `CGCS2000` 这类没实现的坐标系必须 400，
 * 不能悄悄当成 WGS84 落库（差几百米的坐标比报错更难发现）。
 */
const coordinateSystemSchema = z.preprocess(
  (v) => (typeof v === 'string' ? v.trim().toUpperCase() : v),
  z.enum(COORDINATE_SYSTEMS).default('WGS84'),
);

const longitudeSchema = z
  .number()
  .finite()
  .min(LNG_MIN, `经度不能小于 ${LNG_MIN}`)
  .max(LNG_MAX, `经度不能大于 ${LNG_MAX}`);

const latitudeSchema = z
  .number()
  .finite()
  .min(LAT_MIN, `纬度不能小于 ${LAT_MIN}`)
  .max(LAT_MAX, `纬度不能大于 ${LAT_MAX}`);

/** 单个房屋位置写入（PUT） */
export const setLocationSchema = z.object({
  longitude: longitudeSchema,
  latitude: latitudeSchema,
  coordinateSystem: coordinateSystemSchema,
});
export type SetLocationDto = z.infer<typeof setLocationSchema>;

/**
 * 地图列表筛选。
 *
 * `stage` 用交付旅程词表（接单/邀约/到店/方案/成交/工程/验收/售后），空串等价于不筛选 ——
 * 与仓库其他列表的 `status=` 口径一致。
 */
export const mapCustomersQuerySchema = z.object({
  ownerId: z.string().trim().max(64).optional(),
  stage: z.union([z.enum(JOURNEY_STAGES), z.literal('')]).optional(),
});
export type MapCustomersQueryDto = z.infer<typeof mapCustomersQuerySchema>;

/**
 * 门店城市（1.7.16）。
 *
 * adcode 固定 6 位数字：它是城市清单与租户档案之间唯一的稳定标识，
 * 允许自由文本会让「杭州」和「杭州市」成为两座城市。
 * 坐标按 WGS84 落库；入口仍接受三套坐标系，换算与服务层同一套函数。
 */
export const setCitySchema = z.object({
  adcode: z.string().trim().regex(/^\d{6}$/, '行政区划代码应为 6 位数字'),
  name: z.string().trim().min(1, '城市名称不能为空').max(40, '城市名称最多 40 字'),
  longitude: longitudeSchema,
  latitude: latitudeSchema,
  coordinateSystem: coordinateSystemSchema,
});
export type SetCityDto = z.infer<typeof setCitySchema>;

/**
 * 批量导入的一行。
 *
 * `houseId` 必须是 uuid：导入数据来自表格，写错一列（把小区名填进 id）时要报在那一行上，
 * 而不是拿一个字符串去查库、最后报「房屋不存在」让人以为数据没同步。
 */
export const mapImportRowSchema = z.object({
  houseId: z.string().uuid('房屋 id 不合法'),
  longitude: longitudeSchema,
  latitude: latitudeSchema,
  coordinateSystem: coordinateSystemSchema,
});
export type MapImportRowDto = z.infer<typeof mapImportRowSchema>;

/**
 * 批量导入外层：只校验「rows 是非空数组」。
 *
 * 刻意**不在这里逐行校验**：逐行校验放在服务层，单行失败只进 failed 明细，
 * 其余行照常写入。如果整批 zod 失败，第一行写错就会让另外 499 行白传。
 * 上限 500 行：再多就不是「导入一批」而是迁移，应该走脚本。
 */
export const mapImportSchema = z.object({
  rows: z.array(z.unknown()).min(1, 'rows 至少 1 行').max(500, '单次最多导入 500 行'),
});
export type MapImportDto = z.infer<typeof mapImportSchema>;

/**
 * 城市轮廓与小区检索的入参（1.8.1）。
 *
 * bbox 用 `w,s,e,n` 逗号串（不让调用方传四个独立参数，省得四个都必填还容易漏）：
 * `119.8,29.8,120.6,30.6`。范围与面积限制在 GeoService 里校验，越界报 400。
 */
export const cityBoundaryQuerySchema = z.object({
  adcode: z.string().trim().regex(/^\d{6}$/, '行政区划代码应为 6 位数字'),
});
export type CityBoundaryQueryDto = z.infer<typeof cityBoundaryQuerySchema>;

export const residentialQuerySchema = z.object({
  adcode: z.string().trim().regex(/^\d{6}$/, '行政区划代码应为 6 位数字'),
  q: z.string().trim().min(1, '小区名称关键字不能为空').max(20, '小区名称关键字最多 20 字'),
  bbox: z.string().trim().regex(/^-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?$/, 'bbox 应为 w,s,e,n 四个数字'),
});
export type ResidentialQueryDto = z.infer<typeof residentialQuerySchema>;
