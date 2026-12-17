import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { AuthProfile } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { PermissionsGuard } from '../rbac/permissions.guard.js';
import { RequirePermissions } from '../rbac/require-permissions.decorator.js';
import { TenantGuard } from '../tenants/tenant.guard.js';
import { QuotesService, QuoteCreateInFlightException, canWriteQuotes } from './quotes.service.js';
import {
  quoteContentSchema,
  quoteConfirmSchema,
  quoteCreateSchema,
  quoteDeleteSchema,
  quoteExportQuerySchema,
  quoteListQuerySchema,
  quotePatchSchema,
  quotePreviewSchema,
  quoteShareSchema,
  quoteVoidSchema,
  type QuoteContentDto,
  type QuoteConfirmDto,
  type QuoteCreateDto,
  type QuoteDeleteDto,
  type QuoteExportQueryDto,
  type QuoteListQueryDto,
  type QuotePatchDto,
  type QuotePreviewDto,
  type QuoteShareDto,
  type QuoteVoidDto,
} from './quotes.schemas.js';

/**
 * 门店报价单（阶段 1：保存/历史/导出；阶段 2：定稿/撤回/作废/分享/删除）。
 *
 * 权限三档分离：看用 quote:read（财务只看不改价）、改用 quote:write、
 * 删用 quote:delete（只有 tenant_admin 默认具备）。
 * 数据按租户隔离，跨租户一律 404。
 *
 * 计价口径只能通过 `PUT /{id}/content` 改（整单替换时连带重算）；
 * `PATCH /{id}` 只改抬头，传 priceMode 会被 400 拒绝（1.3.10）。
 * 定稿后内容不可改，要改先 reopen（1.3.11）。
 */
@UseGuards(AuthGuard('jwt'), TenantGuard, PermissionsGuard)
@Controller('quotes')
export class QuotesController {
  constructor(private readonly quotes: QuotesService) {}

  @RequirePermissions('quote:read')
  @Get()
  list(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Query(new ZodValidationPipe(quoteListQuerySchema)) q: QuoteListQueryDto,
  ) {
    return this.quotes.list(user.activeTenantId as string, q);
  }

  /**
   * 新建报价单。只带 orderId 时会从订单带出客户名与电话；
   * 重试请复用 clientRequestId，否则会建出两张不同单号的单。
   *
   * 同一个 clientRequestId 的首次请求还在写时返回 409 + Retry-After（1.3.10）：
   * Nest 的异常对象带不出响应头，只能在这里补一次。
   */
  @RequirePermissions('quote:write')
  @Post()
  async create(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Body(new ZodValidationPipe(quoteCreateSchema)) dto: QuoteCreateDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    try {
      return await this.quotes.create(user.activeTenantId as string, user.id, dto);
    } catch (e) {
      if (e instanceof QuoteCreateInFlightException) res.setHeader('Retry-After', String(e.retryAfterSeconds));
      throw e;
    }
  }

  /**
   * 试算合计（1.3.13）：只算不写。
   *
   * 前端编辑时每个改动都问它要数字，屏幕上的金额与费用因此始终来自
   * `quote-calc.ts` 这一份实现 —— 页面不再自己算一遍（阶段 3 的收口点）。
   * 用 `quote:read`：它不改任何数据，只读岗位（财务）也能用同一份口径核对报价。
   */
  @RequirePermissions('quote:read')
  @Post('preview')
  preview(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Body(new ZodValidationPipe(quotePreviewSchema)) dto: QuotePreviewDto,
  ) {
    return this.quotes.preview(user.activeTenantId as string, dto);
  }

  /**
   * 导出放在 :id 之前声明：路径更具体，避免以后加嵌套路由时被抢匹配
   */
  @RequirePermissions('quote:read')
  @Get(':id/export')
  async exportFile(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Query(new ZodValidationPipe(quoteExportQuerySchema)) q: QuoteExportQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const format = q.format ?? 'csv';
    const out = await this.quotes.export(user.activeTenantId as string, id, format);
    const buf = Buffer.from(out.body, 'utf8');
    res.setHeader('Content-Type', out.contentType);
    // 中文文件名走 RFC 5987，避免响应头乱码
    res.setHeader('Content-Disposition', `attachment; filename="quote.${format}"; filename*=UTF-8''${encodeURIComponent(out.fileName)}`);
    res.setHeader('Content-Length', String(buf.length));
    res.end(buf);
  }

  /**
   * 详情。分享凭证按**写权限**投影（1.3.12）：只读岗位（财务 quote:read）拿到的
   * `shareToken` / `sharePath` / `shareExpiresAt` 一律 null —— 那是客户只读链接的凭证，
   * 只读账号不该凭它把整单内容抄到租户之外。
   */
  @RequirePermissions('quote:read')
  @Get(':id')
  detail(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Param('id') id: string) {
    return this.quotes.detail(user.activeTenantId as string, id, canWriteQuotes(user));
  }

  /**
   * 只改抬头（项目名 / 客户 / 电话），不动行与费用。
   * 计价口径**不在这里改**（1.3.10）：单改口径不重算，会得到「口径写工程价、金额是指导价」的单。
   */
  @RequirePermissions('quote:write')
  @Patch(':id')
  update(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(quotePatchSchema)) dto: QuotePatchDto,
  ) {
    return this.quotes.updateHeader(user.activeTenantId as string, user.id, id, dto);
  }

  /**
   * 整单替换内容（items + fees + 房间顺序 + 标注），也是唯一能改计价口径的入口。
   * revision 乐观锁：不匹配返回 409 并带上**当前** revision，调用方应重读后决定，不自动覆盖。
   */
  @RequirePermissions('quote:write')
  @Put(':id/content')
  replace(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(quoteContentSchema)) dto: QuoteContentDto,
  ) {
    return this.quotes.replaceContent(user.activeTenantId as string, user.id, id, dto);
  }

  /**
   * 定稿：冻结一个不可变版本，状态置 issued。
   * 之后内容只读 —— 客户手里那一版必须能原样重放，草稿态才允许改。
   */
  @RequirePermissions('quote:write')
  @Post(':id/issue')
  issue(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Param('id') id: string) {
    return this.quotes.issue(user.activeTenantId as string, user.id, id);
  }

  /** 撤回：已定稿 → 草稿，可继续改；旧版本快照与客户链接保留 */
  @RequirePermissions('quote:write')
  @Post(':id/reopen')
  reopen(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Param('id') id: string) {
    return this.quotes.reopen(user.activeTenantId as string, user.id, id);
  }

  /**
   * 作废：数据全留、状态置 void，并立即掐断全部分享链接。
   * 与删除的分工：作废可查可对账，删除是物理抹除。
   */
  @RequirePermissions('quote:write')
  @Post(':id/void')
  voidQuote(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(quoteVoidSchema)) dto: QuoteVoidDto,
  ) {
    return this.quotes.voidQuote(user.activeTenantId as string, user.id, id, dto.reason);
  }

  /**
   * 为最新定稿版本开通/复用客户只读链接（可带 ttlDays，默认 30 天）。
   *
   * 返回的 `sharePath`（`/share/quote/{token}`）是 1.3.13 起前端提供的客户只读页；
   * 同一条 token 也可以被 Agent 直接读 `GET /api/public/quotes/{token}` 拿 JSON。
   */
  @RequirePermissions('quote:write')
  @Post(':id/share')
  share(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(quoteShareSchema)) dto: QuoteShareDto,
  ) {
    return this.quotes.share(user.activeTenantId as string, user.id, id, dto);
  }

  /** 关闭该单全部分享链接：旧链接立即 404 */
  @RequirePermissions('quote:write')
  @Delete(':id/share')
  unshare(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Param('id') id: string) {
    return this.quotes.unshare(user.activeTenantId as string, id);
  }

  /**
   * 物理删除（连同行/费用/版本），不可恢复，需要 quote:delete。
   * confirm 必须是该单的报价单号：单号是人可读、界面上直接看得到的值，比随机 id 片段更能防手滑。
   */
  @RequirePermissions('quote:delete')
  @Delete(':id')
  remove(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(quoteDeleteSchema)) dto: QuoteDeleteDto,
  ) {
    return this.quotes.remove(user.activeTenantId as string, id, dto.confirm);
  }
}

/**
 * 客户只读分享页（免鉴权，凭版本上的 shareToken）。
 *
 * **必须是独立 controller**：写进主控制器会被 `@Get(':id')` 抢先匹配
 * （`manifest.ts` 里已为方案页踩过同一个坑）。
 *
 * 只返回冻结版本 + 白名单字段；作废/过期/未知 token 一律 404（正文 code 区分原因，
 * 供客户页显示「已过期 / 已作废 / 链接无效」三种话术），
 * 且 `no-store` —— 价格与作废状态会变，缓存会让客户看到过期价。
 *
 * **专用限流桶**（1.3.12）：这是全站唯一免鉴权的业务读端点，任何人拿一条 token
 * 就能一直刷。共用全局 300 次/分/IP 时，攻击者用一条链接就能把同一出口 IP 下
 * 所有店员和管理端一起挤掉（同一个 IP 分到同一个额度池）。这里单独给一条更紧的
 * `RATE_LIMIT_SHARE`（默认 60 次/分/IP）—— ThrottlerGuard 的 key 带控制器与 handler 名，
 * 所以这条额度**不占用**其它接口的 300 次/分。
 */
@Throttle({ default: { limit: Number(process.env.RATE_LIMIT_SHARE ?? 60), ttl: 60_000 } })
@Controller('public/quotes')
export class PublicQuotesController {
  constructor(private readonly quotes: QuotesService) {}

  @Get(':token')
  async view(@Param('token') token: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    return this.quotes.publicView(token, publicCtxOf(req));
  }

  /**
   * 客户在线确认 / 申请调整（1.5.2）。
   *
   * 与只读页共用同一个限流桶（控制器级 Throttle）：确认是写操作，
   * 更需要防连点与脚本刷；幂等在服务端做（重复提交返回当前状态，不重复落库）。
   */
  @Post(':token/confirm')
  confirm(
    @Param('token') token: string,
    @Body(new ZodValidationPipe(quoteConfirmSchema)) dto: QuoteConfirmDto,
    @Req() req: Request,
  ) {
    return this.quotes.publicConfirm(token, dto, publicCtxOf(req));
  }
}

/** 公开端点审计上下文：真实 IP（反代下取 x-forwarded-for 首段）与请求号 */
function publicCtxOf(req: Request): { ip: string | null; requestId: string | null } {
  const forwarded = req.headers['x-forwarded-for'];
  const first = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const ip = (typeof first === 'string' ? first.split(',')[0]?.trim() : '') || req.ip || null;
  const rid = req.headers['x-request-id'];
  return {
    ip,
    requestId: typeof rid === 'string' ? rid.slice(0, 64) : null,
  };
}