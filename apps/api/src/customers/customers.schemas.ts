import { z } from 'zod';

/**
 * 客户 / 房屋写入口入参（1.7.9）。
 *
 * 口径与现有读接口一致：字符串统一 trim、长度上限与数据库列宽对齐；
 * 手机号**必填**——它是「同一位客户」的唯一判据（库里 `@@unique([tenantId, phone])`），
 * 允许空串等于允许两位同名无号客户并存，接单自动建档时就会挑错人。
 */
const text = (max: number, message: string) => z.string().trim().max(max, message);

/** 房屋户型结构：{ bedrooms, livingRooms, bathrooms, kitchens, balconies, other } */
export const houseLayoutSchema = z.record(z.string().max(20), z.coerce.number().int().min(0).max(1000));

/** 房屋字段（小区 / 楼栋房号 / 面积 / 户型）；建客户时可嵌套一套，也可单独 POST */
export const createHouseSchema = z.object({
  name: text(32, '房屋别名最多 32 字').optional(),
  community: text(64, '小区最多 64 字').optional(),
  address: text(240, '地址最多 240 字').optional(),
  area: text(32, '面积最多 32 字').optional(),
  houseType: text(32, '户型最多 32 字').optional(),
  layout: houseLayoutSchema.optional(),
  remark: text(500, '备注最多 500 字').optional(),
});
export const updateHouseSchema = createHouseSchema.partial();
export type CreateHouseDto = z.infer<typeof createHouseSchema>;
export type UpdateHouseDto = z.infer<typeof updateHouseSchema>;

const customerTextFields = {
  community: text(64, '小区最多 64 字').optional(),
  address: text(240, '地址最多 240 字').optional(),
  city: text(64, '城市最多 64 字').optional(),
  remark: text(500, '备注最多 500 字').optional(),
};

/** 新建客户：姓名 + 手机号必填，其余选填；`house` 给一套房屋时在同一事务里一起建 */
export const createCustomerSchema = z.object({
  name: z.string().trim().min(1, '客户姓名不能为空').max(64, '客户姓名最多 64 字'),
  phone: z.string().trim().min(5, '手机号至少 5 位').max(32, '手机号最多 32 字'),
  ...customerTextFields,
  house: createHouseSchema.optional(),
});
export type CreateCustomerDto = z.infer<typeof createCustomerSchema>;

/**
 * 改客户档案。`phone` 改成**已存在**的号码同样 409（不静默覆盖另一位客户）。
 * 不接 `house`：房屋走 `/customers/{id}/houses`，避免「改档案顺手换房子」这种隐式副作用。
 */
export const updateCustomerSchema = z
  .object({
    name: z.string().trim().min(1, '客户姓名不能为空').max(64, '客户姓名最多 64 字'),
    phone: z.string().trim().min(5, '手机号至少 5 位').max(32, '手机号最多 32 字'),
    ...customerTextFields,
  })
  .partial();
export type UpdateCustomerDto = z.infer<typeof updateCustomerSchema>;
