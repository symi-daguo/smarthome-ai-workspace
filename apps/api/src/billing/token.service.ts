import { BadRequestException, ForbiddenException, HttpException, Injectable, Logger } from '@nestjs/common';
import type { Prisma, TokenReason } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.module.js';

export interface TokenBalance {
  tenantId: string;
  tokenBalance: number;
}

/** token 计量与账本：全部写操作在数据库事务内完成 */

// tokenBalance 列为 int4；余额恒不超过该上限，故请求额超过上限时等价于余额不足，
// 提前挡掉以避免数据库范围错误（ponytail: 单租户余额突破 21.5 亿 token 时再迁移 BigInt）
const MAX_TOKEN_BALANCE = 2_147_483_647;

@Injectable()
export class TokenService {
  private readonly logger = new Logger(TokenService.name);

  constructor(private readonly prisma: PrismaService) {}

  async balance(tenantId: string): Promise<TokenBalance> {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { tokenBalance: true },
    });
    if (!tenant) throw new ForbiddenException('TENANT_NOT_FOUND');
    return { tenantId, tokenBalance: tenant.tokenBalance };
  }

  /** 事务内扣减；余额不足抛 TOKEN_INSUFFICIENT 并回滚 */
  async consume(
    tenantId: string,
    amount: number,
    reason: TokenReason = 'CONSUME',
    meta?: Prisma.InputJsonValue,
    userId?: string,
  ): Promise<TokenBalance> {
    this.assertPositive(amount);
    if (amount > MAX_TOKEN_BALANCE) throw new ForbiddenException('TOKEN_INSUFFICIENT');
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.tenant.updateMany({
        where: { id: tenantId, tokenBalance: { gte: amount } },
        data: { tokenBalance: { decrement: amount } },
      });
      if (result.count === 0) throw new ForbiddenException('TOKEN_INSUFFICIENT');
      await tx.tokenLedger.create({ data: { tenantId, userId, delta: -amount, reason, meta } });
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { tokenBalance: true },
      });
      return { tenantId, tokenBalance: tenant.tokenBalance };
    });
  }

  async grant(tenantId: string, amount: number, note?: string, userId?: string): Promise<TokenBalance> {
    this.assertPositive(amount);
    return this.prisma.$transaction(async (tx) => {
      await tx.tenant.update({ where: { id: tenantId }, data: { tokenBalance: { increment: amount } } });
      await tx.tokenLedger.create({
        data: { tenantId, userId, delta: amount, reason: 'GRANT', meta: note ? { note } : undefined },
      });
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { tokenBalance: true },
      });
      return { tenantId, tokenBalance: tenant.tokenBalance };
    });
  }

  async ledger(tenantId: string, take = 50) {
    return this.prisma.tokenLedger.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      take,
    });
  }

  /**
   * 「先确认前置条件 → 扣费 → 执行 → 失败退款」的统一入口（1.7.13）。
   *
   * 之前每条 LLM 路径各写一套，顺序还不一样：灯光问诊与聊天是「先扣费再调上游」，
   * 模型 Key 没配时上游直接 503，钱已经扣了却没有退款流水（终验 B-1：余额 100000 →
   * 99940，只有一条 -60 CONSUME）。这里把顺序固定下来：
   *   1. `precheck` 先跑（例如确认模型 Key 存在）——抛错即返回，**一分不扣**；
   *   2. 扣费（事务内扣减 + 写 CONSUME 流水）；
   *   3. 执行；
   *   4. 执行抛错就退款（写 REFUND 正向流水 + 加回余额），再把原始错误抛出去。
   *
   * 结果：失败不扣（或净额为 0），成功只扣一次，且账本能看出「扣了又退」。
   */
  async chargeAndRun<T>(opts: {
    tenantId: string;
    userId?: string;
    amount: number;
    meta?: Prisma.InputJsonValue;
    /** 扣费前的前置检查：模型 Key、配置、参数等；抛错即不扣费 */
    precheck?: () => Promise<void> | void;
    /** 真正要做的事（LLM 调用、落库等）；抛错自动退款 */
    run: () => Promise<T>;
  }): Promise<T> {
    await opts.precheck?.();
    await this.consume(opts.tenantId, opts.amount, 'CONSUME', opts.meta, opts.userId);
    try {
      return await opts.run();
    } catch (error) {
      await this.refund(opts.tenantId, opts.amount, opts.meta, opts.userId, error);
      throw error;
    }
  }

  /**
   * 退款：写一条 REFUND 正向流水并加回余额。
   *
   * 退款自身失败只记日志，**不覆盖原始错误** —— 用户至少要看到真正失败的原因；
   * 退款失败会留下一条对不上的账，日志里带 tenantId / amount 便于人工对账。
   */
  async refund(
    tenantId: string,
    amount: number,
    meta?: Prisma.InputJsonValue,
    userId?: string,
    cause?: unknown,
  ): Promise<void> {
    this.assertPositive(amount);
    const refundMeta: Prisma.InputJsonObject = {
      ...(meta && typeof meta === 'object' && !Array.isArray(meta) ? (meta as Prisma.InputJsonObject) : {}),
      refundOf: 'CONSUME',
      error: errorCodeOf(cause),
    };
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.tenant.update({ where: { id: tenantId }, data: { tokenBalance: { increment: amount } } });
        await tx.tokenLedger.create({
          data: { tenantId, userId, delta: amount, reason: 'REFUND', meta: refundMeta },
        });
      });
    } catch (e) {
      this.logger.error(
        `退款失败（需人工对账）：tenant=${tenantId} amount=${amount} cause=${errorCodeOf(cause)} err=${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  private assertPositive(amount: number): void {
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new BadRequestException('AMOUNT_MUST_BE_POSITIVE_INTEGER');
    }
  }
}

/** 从异常里取一个可读的错误码，写进退款流水的 meta（不写堆栈、不写请求体） */
function errorCodeOf(error: unknown): string {
  if (error instanceof HttpException) {
    const res = error.getResponse();
    if (res && typeof res === 'object' && 'code' in res) {
      return String((res as { code?: unknown }).code).slice(0, 80);
    }
  }
  return error instanceof Error ? error.name.slice(0, 80) : 'UNKNOWN';
}
