import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { isUniqueViolation } from '../common/prisma-error.js';
import { PrismaService } from '../prisma/prisma.module.js';
import type { CreateCustomerDto, CreateHouseDto, UpdateCustomerDto, UpdateHouseDto } from './customers.schemas.js';

/**
 * 写接口统一返回**整行**：客户带房屋数组、房屋带全部字段。
 * 前端建完就地渲染，不必再发一次详情请求；房屋按创建时间升序，与读接口同序。
 */
const customerInclude = {
  houses: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.CustomerInclude;

/** 接单自动建档的落点：三项 id 回写给订单与后续的报价 / 方案 / 点位图 */
export interface OrderLink {
  customerId: string;
  customerHouseId: string;
  projectId: string;
}

/** 从接单里取建档所需的字段（只读快照，订单自己的客户名不会被档案覆盖） */
export interface OrderSnapshot {
  /** 下单时还没有订单行，所以只有「订单已落库」的调用点才带上 */
  id?: string;
  customer: string;
  phone: string;
  community: string;
  address: string;
  area: string;
  layout: string;
  city: string;
}

/**
 * 客户 / 房屋写入口（1.7.9）。
 *
 * 三条口径：
 * - **租户隔离**：所有读写都带 `tenantId`；跨租户拿 id 一律 404（与不存在的 id 同结果）；
 * - **手机号唯一**：库里 `@@unique([tenantId, phone])` 是唯一判据，
 *   这里不靠「先查后插」判断能否写 —— 并发下两个请求会同时查到空（AGENTS 第 33 条）。
 *   预查只为给出「更早、更便宜」的 409，真正的兜底是唯一冲突（P2002）转同一个 409；
 * - **不静默覆盖**：重复手机号要么 409，要么复用已有客户，绝不改写别人的姓名与地址。
 */
@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  /** 新建客户（可顺带建一套房屋）；手机号同租户内重复返回 409 CUSTOMER_PHONE_EXISTS */
  async create(tenantId: string, userId: string, dto: CreateCustomerDto) {
    const phone = dto.phone;
    await this.assertPhoneFree(tenantId, phone);
    try {
      // 客户与房屋一起写：只建出客户却没建出房屋，等于让人再点一次
      return await this.prisma.$transaction((tx) =>
        tx.customer.create({
          data: {
            tenantId,
            name: dto.name,
            phone,
            community: dto.community ?? '',
            address: dto.address ?? '',
            city: dto.city ?? '',
            remark: dto.remark ?? '',
            createdById: userId,
            ...(dto.house ? { houses: { create: this.houseData(tenantId, dto.house) } } : {}),
          },
          include: customerInclude,
        }),
      );
    } catch (error) {
      // 两个人同时提交同一手机号：预查都查空，最终由唯一索引拦下 —— 转成同一个 409
      if (isUniqueViolation(error)) throw new ConflictException('CUSTOMER_PHONE_EXISTS');
      throw error;
    }
  }

  /** 改客户档案；改成已存在的手机号同样 409 */
  async update(tenantId: string, id: string, dto: UpdateCustomerDto) {
    const existing = await this.mustOwnCustomer(tenantId, id);
    if (dto.phone !== undefined && dto.phone !== existing.phone) {
      await this.assertPhoneFree(tenantId, dto.phone);
    }
    try {
      return await this.prisma.customer.update({
        where: { id },
        data: {
          name: dto.name,
          phone: dto.phone,
          community: dto.community,
          address: dto.address,
          city: dto.city,
          remark: dto.remark,
          // 档案内容变了就 +1：读-改-写冲突检测靠这一列（模型注释里的乐观锁）
          revision: { increment: 1 },
        },
        include: customerInclude,
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException('CUSTOMER_PHONE_EXISTS');
      throw error;
    }
  }

  /** 给已有客户加一套房屋 */
  async addHouse(tenantId: string, customerId: string, dto: CreateHouseDto) {
    await this.mustOwnCustomer(tenantId, customerId);
    return this.prisma.customerHouse.create({
      data: { ...this.houseData(tenantId, dto), customerId },
    });
  }

  /** 改房屋；`houseId` 必须属于该客户，否则 404（不泄漏别的客户有没有这套房） */
  async updateHouse(tenantId: string, customerId: string, houseId: string, dto: UpdateHouseDto) {
    const house = await this.prisma.customerHouse.findFirst({
      where: { id: houseId, tenantId, customerId },
      select: { id: true },
    });
    if (!house) throw new NotFoundException('CUSTOMER_HOUSE_NOT_FOUND');
    return this.prisma.customerHouse.update({
      where: { id: houseId },
      data: {
        name: dto.name,
        community: dto.community,
        address: dto.address,
        area: dto.area,
        houseType: dto.houseType,
        remark: dto.remark,
        layout: dto.layout === undefined ? undefined : (dto.layout as Prisma.InputJsonValue),
        revision: { increment: 1 },
      },
    });
  }

  /**
   * 接单自动建档第一步：按 `tenantId + phone` 取客户，没有就建。
   *
   * 刻意**放在订单事务之外**：唯一索引冲突会让整条 Postgres 事务进入 aborted 状态，
   * 在事务里「撞了再查一次」必然继续报错（`current transaction is aborted`）。
   * 客户建档本身幂等 —— 多建一次客户无副作用，订单/房屋/项目仍在一个事务里。
   *
   * 已存在的客户**一个字段都不改**：档案以门店维护的为准，订单自己保留姓名电话快照。
   */
  async ensureCustomerByPhone(
    tenantId: string,
    userId: string,
    order: OrderSnapshot,
  ): Promise<{ id: string; created: boolean }> {
    const phone = order.phone.trim();
    const existing = await this.prisma.customer.findFirst({ where: { tenantId, phone }, select: { id: true } });
    if (existing) return { id: existing.id, created: false };
    try {
      const created = await this.prisma.customer.create({
        data: {
          tenantId,
          name: order.customer.trim(),
          phone,
          community: order.community,
          address: order.address,
          city: order.city,
          area: order.area,
          houseType: order.layout,
          createdById: userId,
        },
        select: { id: true },
      });
      return { id: created.id, created: true };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // 同一手机号的并发接单：另一个请求刚建完，直接复用它
      const raced = await this.prisma.customer.findFirst({ where: { tenantId, phone }, select: { id: true } });
      if (raced) return { id: raced.id, created: false };
      throw error;
    }
  }

  /**
   * 接单自动建档第二步（在订单事务里）：复用/新建房屋与项目。
   *
   * 复用判据刻意用「业务标识」而不是随机 id：
   * - 房屋：同一客户 + 同一小区（订单没填小区时退化为「这位客户唯一的那套房」）；
   * - 项目：同一客户 + 同一房屋下**由接单建出来的那个**（`orderId` 非空）。
   * 同一位客户反复为同一套房接单，进的是同一个交付项目，不会堆出一串同房不同 id 的项目；
   * 而手工建的项目（`orderId` 为空）不会被接单悄悄接管。
   * 名称不参与判据 —— 第二次接单换个称呼（「张先生」→「张先生家」）不该另起一个项目。
   */
  async ensureProjectForOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    userId: string,
    order: OrderSnapshot & { id: string },
    customerId: string,
  ): Promise<OrderLink> {
    const community = order.community.trim();
    const existingHouse = community
      ? await tx.customerHouse.findFirst({
          where: { tenantId, customerId, community },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true },
        })
      : await tx.customerHouse.findFirst({
          where: { tenantId, customerId },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true },
        });
    const house =
      existingHouse ??
      (await tx.customerHouse.create({
        data: {
          tenantId,
          customerId,
          community,
          address: order.address,
          area: order.area,
          houseType: order.layout,
        },
        select: { id: true },
      }));

    const name = [order.customer.trim(), community].filter(Boolean).join(' · ') || '未命名项目';
    const existingProject = await tx.project.findFirst({
      where: { tenantId, customerId, customerHouseId: house.id, orderId: { not: null } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    if (existingProject) {
      return { customerId, customerHouseId: house.id, projectId: existingProject.id };
    }
    const project = await tx.project.create({
      data: {
        tenantId,
        customerId,
        customerHouseId: house.id,
        orderId: order.id,
        name,
        createdById: userId,
      },
      select: { id: true },
    });    return { customerId, customerHouseId: house.id, projectId: project.id };
  }

  /** 手机号占用检查：只报「能不能写」，真正的并发兜底是唯一索引 */
  private async assertPhoneFree(tenantId: string, phone: string): Promise<void> {
    const taken = await this.prisma.customer.findFirst({ where: { tenantId, phone }, select: { id: true } });
    if (taken) throw new ConflictException('CUSTOMER_PHONE_EXISTS');
  }

  /** 断言客户归属（跨租户与不存在同结果：404，不泄漏资源是否存在） */
  private async mustOwnCustomer(tenantId: string, id: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, tenantId },
      select: { id: true, phone: true },
    });
    if (!customer) throw new NotFoundException('CUSTOMER_NOT_FOUND');
    return customer;
  }

  /** DTO -> 房屋行数据（tenantId 显式带上：嵌套 create 时 Prisma 只补 customerId） */
  private houseData(tenantId: string, dto: CreateHouseDto): Prisma.CustomerHouseCreateWithoutCustomerInput {
    return {
      tenantId,
      name: dto.name ?? '',
      community: dto.community ?? '',
      address: dto.address ?? '',
      area: dto.area ?? '',
      houseType: dto.houseType ?? '',
      remark: dto.remark ?? '',
      layout: (dto.layout ?? {}) as Prisma.InputJsonValue,
    };
  }
}
