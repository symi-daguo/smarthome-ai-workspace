import { Body, Controller, Get, Param, Patch, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Response } from 'express';
import type { AuthProfile } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { PermissionsGuard } from '../rbac/permissions.guard.js';
import { RequirePermissions } from '../rbac/require-permissions.decorator.js';
import { TenantGuard } from '../tenants/tenant.guard.js';
import { QuotesService, QuoteCreateInFlightException } from './quotes.service.js';
import {
  quoteContentSchema,
  quoteCreateSchema,
  quoteExportQuerySchema,
  quoteListQuerySchema,
  quotePatchSchema,
  type QuoteContentDto,
  type QuoteCreateDto,
  type QuoteExportQueryDto,
  type QuoteListQueryDto,
  type QuotePatchDto,
} from './quotes.schemas.js';

/**
 * 门店报价单（阶段 1：保存 + 按订单/客户查历史 + 导出）。
 *
 * 权限三档分离：看用 quote:read（财务只看不改价）、改用 quote:write、
 * 删用 quote:delete（阶段 2 才开删除端点，权限点已在 1.3.2 就位）。
 * 数据按租户隔离，跨租户一律 404。
 *
 * 计价口径只能通过 `PUT /{id}/content` 改（整单替换时连带重算）；
 * `PATCH /{id}` 只改抬头，传 priceMode 会被 400 拒绝（1.3.10）。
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

  /** 导出放在 :id 之前声明：路径更具体，避免以后加嵌套路由时被抢匹配 */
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

  @RequirePermissions('quote:read')
  @Get(':id')
  detail(@CurrentUser() user: AuthProfile & { activeTenantId?: string }, @Param('id') id: string) {
    return this.quotes.detail(user.activeTenantId as string, id);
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
}