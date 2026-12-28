import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '@nestjs/passport';
import type { AuthProfile } from '../auth/auth.service.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import { decodeUploadName } from '../common/upload-name.js';
import { ZodValidationPipe } from '../common/zod.pipe.js';
import { PermissionsGuard } from '../rbac/permissions.guard.js';
import { RequirePermissions } from '../rbac/require-permissions.decorator.js';
import { TenantGuard } from '../tenants/tenant.guard.js';
import { ContentService } from './content.service.js';
import {
  confirmExtractionSchema,
  documentsListQuerySchema,
  transcriptExtractSchema,
  urlExtractSchema,
  type ConfirmExtractionDto,
  type DocumentsListQueryDto,
  type TranscriptExtractDto,
  type UrlExtractDto,
} from './content.schemas.js';

@UseGuards(AuthGuard('jwt'), TenantGuard, PermissionsGuard)
@RequirePermissions('content:extract')
@Controller('content/extractions')
export class ContentController {
  constructor(private readonly content: ContentService) {}

  // P1 上传资料：20MB 内存缓冲（本地单机形态，不落盘）
  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024 } }))
  upload(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @UploadedFile() file: Express.Multer.File,
    @Body('docType') rawDocType?: string,
  ) {
    this.content.assertFile(file);
    const docType = rawDocType === 'meeting' || rawDocType === 'generic' ? rawDocType : 'product';
    return this.content.run({
      tenantId: user.activeTenantId as string,
      userId: user.id,
      source: 'UPLOAD',
      sourceRef: decodeUploadName(file.originalname),
      docType,
      file,
    });
  }

  // P2 网页抓取
  @Post('url')
  fromUrl(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Body(new ZodValidationPipe(urlExtractSchema)) dto: UrlExtractDto,
  ) {
    return this.content.run({
      tenantId: user.activeTenantId as string,
      userId: user.id,
      source: 'URL',
      sourceRef: dto.url,
      docType: dto.docType,
    });
  }

  // P3 对话纪要抽取（LLM 结构化，未配置 key 时降级规则）
  // 可选请求头 X-Idempotency-Key：同一租户同一 key 重复请求返回上次的作业/文档摘要，
  // 不重复创建 ExtractedDocument、不重复同步产品；不带该头保持原行为（每次都新建作业）。
  @Post('transcript')
  fromTranscript(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Body(new ZodValidationPipe(transcriptExtractSchema)) dto: TranscriptExtractDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    return this.content.run({
      tenantId: user.activeTenantId as string,
      userId: user.id,
      source: 'TRANSCRIPT',
      sourceRef: dto.title ?? '对话纪要',
      docType: dto.docType,
      text: dto.text,
      idempotencyKey,
    });
  }

  @Get()
  list(@CurrentUser() user: AuthProfile & { activeTenantId?: string }) {
    return this.content.list(user.activeTenantId as string);
  }

  @Get('documents')
  documents(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Query(new ZodValidationPipe(documentsListQuerySchema)) q: DocumentsListQueryDto,
  ) {
    return this.content.listDocuments(user.activeTenantId as string, q);
  }

  @Get(':id')
  detail(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
  ) {
    return this.content.detail(user.activeTenantId as string, id);
  }

  /** 删文档及字段：提取档 + 删除档都要有（handler 覆盖类级声明，两项必须显式写全） */
  @RequirePermissions('content:extract', 'content:delete')
  @Delete('documents/:id')
  removeDocument(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
  ) {
    return this.content.removeDocument(user.activeTenantId as string, id);
  }

  @Post(':id/confirm')
  confirm(
    @CurrentUser() user: AuthProfile & { activeTenantId?: string },
    @Param('id') id: string,
    @Body(new ZodValidationPipe(confirmExtractionSchema)) dto: ConfirmExtractionDto,
  ) {
    return this.content.confirm(user.activeTenantId as string, id, user.id, dto);
  }
}
