import {
  ConflictException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  ForbiddenException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { withRetry } from '../common/retry.js';
import { isUniqueViolation } from '../common/prisma-error.js';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { probeImageSize, type ImageSize } from '../common/image-size.js';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.module.js';
import { TokenService } from '../billing/token.service.js';
import { LlmService } from '../llm/llm.service.js';
import { ModelConfigService } from '../llm/model-config.service.js';
import { generateViaComfyui, generateViaMinimax, generateViaOpenai } from '../media/image-provider.js';
import { resolveStoredPath, uploadRoot } from '../media/upload-paths.js';
import type { CreatePlanDto, PlanListQueryDto } from './plans.schemas.js';
import { shanghaiDayEnd, shanghaiDayStart } from '../common/day-range.js';
import { buildQuoteSummary, quotePointsOf, type QuoteSummary } from './plan-quote.js';
import { demoAssetIds, parsePlanDemo, shareDemoOf, type PlanDemo } from './plan-demo.js';

/**
 * 方案页结构（9 页标准方案模板）：
 * - type 决定幻灯片版式：cover 封面 / brand 品牌实力 / layout 空间动线 / needs 需求洞察 /
 *   ecosystem 生态规划 / scene 场景拆解 / budget 预算 / delivery 交付闭环
 * - narration 为"本页讲解稿"（客户阅读模式不显示，仅编辑/导出讲稿可见）
 */
export interface PlanPage {
  type: 'cover' | 'brand' | 'layout' | 'needs' | 'ecosystem' | 'scene' | 'budget' | 'delivery';
  heading: string;
  subtitle: string;
  body: string;
  bullets: string[];
  narration: string;
  /** 底部引言块（一页一句价值收束语） */
  quote?: string;
}

export interface PlanInput {
  tenantId: string;
  userId: string;
  title: string;
  customer: string;
  area: string;
  budget: string;
  ecosystem: string;
  store: string;
  highlights: string;
  keySpaces: string;
  needs: string;
  // 「补充需求与服务资料」9 项
  priorityNeeds: string;
  excludedItems: string;
  renovationStage: string;
  existingDevices: string;
  serviceEvidence: string;
  serviceScope: string;
  serviceContact: string;
  budgetItems: string;
  budgetSource: string;
  /** 预算分配建议（万元，键为生态中文名）；门店改过的金额与建议金额都在这里 */
  budgetSplit: Record<string, number>;
  style: string;
  edition: 'standard' | 'presale' | 'private';
  floorplanTemplate: 'annotated' | 'compare' | 'render';
  markerTemplate: 'numbered' | 'icon' | 'dot';
  pageCount: number;
  floorplanAssetId?: string | null;
  /** createPlanSchema 给了默认值 []，这里声明为必填数组，服务层不必再判空 */
  extraFloorplanAssetIds: string[];
  floorplanFloors: string[];
  renderAssetIds: string[];
  renderAssetMeta: { clientId: string; room: string; roomConfirmed: boolean; useMode: 'generate' | 'provided'; sceneName: string; representative: boolean; fileName: string }[];
  /** 设备点位：x/y 为 0~1 归一化坐标（缩略图与原图通用） */
  layoutPoints?: { productId: string; name: string; category: string; x: number; y: number }[] | null;
  /** 提交幂等键：命中已有方案直接返回，避免重复调 LLM + 重复扣费 */
  clientRequestId?: string;
  /** 关联项目（1.7.9，可空）：项目详情据此列出「这个项目出过哪些方案」 */
  projectId?: string;
  /** 需求单→方案草稿（1.7.24）：true = DRAFT（未发布、未冻结；分享链接 404） */
  draft?: boolean;
}

const STYLE_NAMES: Record<string, string> = {
  A: '暖咖家装咨询', B: '极简莫兰迪', C: '轻奢暗金色', D: '原木自然侘寂', E: '都市黑白高对比',
  F: '新中式雅韵', G: '奶油法式', H: '意式灰调', I: '深空科技', J: '祖母绿', K: '手绘水彩',
};

// 标准完整方案 9 页骨架；超出部分按空间页扩展
const BASE_SKELETON: { type: PlanPage['type']; name: string }[] = [
  { type: 'cover', name: '封面页' },
  { type: 'brand', name: '品牌与服务实力' },
  { type: 'layout', name: '空间动线与智能规划' },
  { type: 'needs', name: '家庭需求洞察' },
  { type: 'ecosystem', name: '全屋智能生态规划' },
  { type: 'scene', name: '核心场景拆解｜归家与客厅模式' },
  { type: 'scene', name: '核心场景拆解｜卧室与卫生间体验' },
  { type: 'budget', name: '预算规划与性价比方案' },
  { type: 'delivery', name: '落地交付与售后闭环' },
];

// 每页扣费额度 env 可配（演示默认：标准/售前 100 token/页，私宅 160 token/页）
const TOKENS_PER_PAGE: Record<string, number> = {
  standard: Number(process.env.BILLING_PLAN_TOKENS ?? 100),
  presale: Number(process.env.BILLING_PLAN_TOKENS ?? 100),
  private: Number(process.env.BILLING_PLAN_PRIVATE_TOKENS ?? 160),
};

/** 效果图上限 */
const RENDER_MAX = 5;

/**
 * 效果图提交前校验。
 *
 * 为什么放在服务端而不是只在前端拦：前端校验能被绕过（改个 body 就行），
 * 而分组信息直接决定「哪张是方案主视觉」——漏了空间名，出图阶段才知道，
 * 那时 LLM 已经跑完、额度已经扣了。
 */
function assertRenderAssetsReady(
  ids: string[],
  meta: { room: string; roomConfirmed: boolean; useMode: string; sceneName: string; representative: boolean }[],
): void {
  if (!ids.length) return;
  if (ids.length > RENDER_MAX) throw new BadRequestException(`本方案已选择 ${RENDER_MAX} 张渲染图，请先移除一张`);
  const bad = meta.findIndex((m) => !m.room?.trim() || !m.roomConfirmed);
  if (bad >= 0) {
    throw new BadRequestException('请为每张渲染图指定它对应的空间并确认，同名即视为同一空间；跨楼层请注明属于几层。');
  }
  const noScene = meta.findIndex((m) => m.useMode === 'provided' && !m.sceneName?.trim());
  if (noScene >= 0) throw new BadRequestException('选择「按当前状态原样呈现」时，请填写该图对应的场景名称。');
  // 代表图互斥兜底：同一空间**被勾为代表图的**只能一张。
  // 只看房间是否重复是错的：同空间本来就允许放多张图，只是不允许都当主视觉。
  const repSeen = new Set<string>();
  meta.forEach((m) => {
    if (!m.representative) return;
    const room = m.room.trim();
    if (repSeen.has(room)) throw new BadRequestException(`空间「${room}」只能有一张代表图`);
    repSeen.add(room);
  });
}

/** 户型图上限 */
const FLOORPLAN_MAX_FILES = 3;
/** 单文件与总体积上限：户型图不压缩，超限直接拒而不是偷偷降质 */
const FLOORPLAN_FILE_MAX = 20 * 1024 * 1024;

/**
 * 按原图宽高比挑最接近的出图档位。
 *
 * provider 只有 16:9 / 1:1 / 9:16 三档，做不到逐像素一致；但竖版户型出成横版时，
 * 交付册里「原图 vs 效果图」并排会明显不像同一套房。
 *
 * 用**对数比例**比较而不是差值：1:2 到 1:1、1:1 到 2:1 在对数尺度上对称，
 * 用差值比较会系统性偏向横版（1.5 的绝对差最大），竖版户型永远选不到 9:16。
 * 读不到尺寸时维持原来的 16:9，不猜。
 */
export function pickImageSize(source: ImageSize | null): {
  size: '1536x1024' | '1024x1024' | '1024x1536';
  aspect: '16:9' | '1:1' | '9:16';
  width: number;
  height: number;
} {
  const candidates = [
    { size: '1536x1024', aspect: '16:9', width: 1536, height: 1024 },
    { size: '1024x1024', aspect: '1:1', width: 1024, height: 1024 },
    { size: '1024x1536', aspect: '9:16', width: 1024, height: 1536 },
  ] as const;
  if (!source || source.width <= 0 || source.height <= 0) {
    return { ...candidates[0] };
  }
  const ratio = source.width / source.height;
  let best: (typeof candidates)[number] = candidates[0];
  let bestCost = Math.abs(Math.log(ratio / (best.width / best.height)));
  for (const c of candidates.slice(1)) {
    const cost = Math.abs(Math.log(ratio / (c.width / c.height)));
    if (cost < bestCost) {
      best = c;
      bestCost = cost;
    }
  }
  return { ...best };
}
/**
 * 按目标页数拼出页序骨架。
 *
 * 抽成纯函数是为了能被直接断言：页序错了（场景页编号倒序），
 * 客户拿到手的交付物里就是乱的，而这种缺陷在接口返回里完全看不出来。
 */
export function buildSkeleton(pageCount: number): { type: PlanPage['type']; name: string }[] {
  const skeleton = [...BASE_SKELETON];
  const extra = Math.max(0, pageCount - BASE_SKELETON.length);
  for (let i = 0; i < extra; i += 1) {
    // 插入位置随 i 递增（7、8、9…），不能固定在 7。
    //
    // 固定位置的后果：每次都插到同一处，后一次把前一次挤到后面 ——
    // 15 页方案的场景页就变成「补充场景 6、5、4、3、2、1」倒序，
    // 客户拿到手的交付物里场景编号是反的。
    // 递增插入才能保证编号与页序一致。
    skeleton.splice(7 + i, 0, { type: 'scene', name: `核心场景拆解｜补充场景 ${i + 1}` });
  }
  return skeleton;
}

const FLOORPLAN_TOTAL_MAX = 35 * 1024 * 1024;

/** 体积校验：返回可读报错，通过则返回 null */
export function checkFloorplanSizes(sizes: number[]): string | null {
  const over = sizes.findIndex((b) => b > FLOORPLAN_FILE_MAX);
  if (over >= 0) return `户型图第 ${over + 1} 张超过 20MB，请先压小体积再上传`;
  const total = sizes.reduce((a, b) => a + b, 0);
  if (total > FLOORPLAN_TOTAL_MAX) return '户型图总大小不能超过 35MB，请减掉几个文件或压小后重传';
  return null;
}

/** 额外户型图：去重 + 剔除主图 + 卡上限 */
function dedupeFloorplanExtras(mainId: string | null | undefined, extra?: string[] | null): string[] {
  const ids = [...new Set(extra ?? [])].filter((x) => x && x !== mainId);
  return ids.slice(0, Math.max(0, FLOORPLAN_MAX_FILES - 1));
}

/** 楼层名与图片数对齐：缺失补空串，避免「二层」贴到「一层」的图上 */
function alignFloorplanFloors(mainId: string | null | undefined, extra: string[] | null | undefined, floors?: string[] | null): string[] {
  const total = (mainId ? 1 : 0) + dedupeFloorplanExtras(mainId, extra).length;
  const list = [...(floors ?? [])].slice(0, total);
  while (list.length < total) list.push('');
  return list;
}

/** 「补充需求与服务资料」9 项 → 提示词行。只输出填写过的，空项不占篇幅 */
function salesBriefLines(input: CreatePlanDto): string[] {
  const rows: [string, string][] = [
    ['最看重的需求（按重要度排序）', input.priorityNeeds],
    ['明确不做的项目', input.excludedItems],
    ['装修阶段', input.renovationStage],
    ['现有设备与生态', input.existingDevices],
    ['过往案例或交付凭证', input.serviceEvidence],
    ['已确认服务范围', input.serviceScope],
    ['对接人与联系方式', input.serviceContact],
    ['已确认参考费用', input.budgetItems],
    ['费用来源与日期', input.budgetSource],
  ];
  const filled = rows.filter(([, v]) => v && v.trim());
  if (!filled.length) return [];
  const lines = filled.map(([label, v]) => `- ${label}：${v.trim()}`);
  const excluded = input.excludedItems.trim();
  return [
    '',
    '门店补充的事实（写方案时必须遵守，不要改写成推测，也不要臆造未提供的细节）：',
    ...lines,
    // 「明确不做的项目」是**约束**不是事实，混在事实堆里模型会当成背景信息带过。
    // 实测：不单独强调时，模型照样会在正文里提到客户明确排除的设备。
    ...(excluded
      ? ['', `硬性排除：方案正文、要点清单与讲解稿中都不得出现或推荐以下项目（客户已明确不做）：${excluded}`]
      : []),
    ...(input.budgetItems.trim() && !input.budgetSource.trim()
      ? ['注意：门店填了参考费用但没填来源与日期，请在方案里标明费用为参考、未最终确认。']
      : []),
  ];
}

@Injectable()
export class PlansService {
  private readonly logger = new Logger(PlansService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly llm: LlmService,
    private readonly modelConfig: ModelConfigService,
    private readonly config: ConfigService,
  ) {}

  private uploadDir(): string {
    // 绝对值：产物路径只相对 UPLOAD_DIR 根（1.3.8），不能再看进程 CWD
    return uploadRoot(this.config.get<string>('UPLOAD_DIR', 'uploads'));
  }

  /**
   * 只读文件头拿宽高。
   *
   * 读 64KB 就够三种格式的头部（JPEG 的 SOF 段在最前面几 KB 内）；
   * 整文件读进来会把一张 10MB 户型图白占一遍内存 —— 这个接口每次渲染都要走一遍。
   * 任何异常都当「不知道尺寸」返回 null，绝不因为读不到就拒绝渲染。
   */
  private async readImageHead(absPath: string): Promise<ImageSize | null> {
    try {
      const fh = await open(absPath, 'r');
      try {
        const buf = Buffer.alloc(65536);
        const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
        return probeImageSize(buf.subarray(0, bytesRead));
      } finally {
        await fh.close();
      }
    } catch {
      return null;
    }
  }

  private dayDir(): string {    const d = new Date();
    const p = (n: number): string => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  }

  /** LLM 生成多页方案（9 页标准骨架，pageCount 超出部分追加空间场景页） */
  async create(input: PlanInput) {
    // 幂等查询放在**最前面**：方案要先调 LLM 出页、再按页数扣费，
    // 是全项目最贵的一次提交，重放的代价远高于生图/生视频。
    if (input.clientRequestId) {
      const existing = await this.prisma.planProject.findFirst({
        where: { tenantId: input.tenantId, clientRequestId: input.clientRequestId },
      });
      if (existing) return { ...existing, deduped: true };
    }
    // 效果图校验放在**调 LLM 之前**：分组没填就重跑一次生成，代价是白扣一次额度。
    assertRenderAssetsReady(input.renderAssetIds, input.renderAssetMeta);
    // 效果图也要校验归属：户型图校验了、效果图没校验，
    // 于是 A 租户可以把 B 租户的素材 id 填进 renderAssetIds，那张图就进了 A 的交付包。
    await this.assertAssetsOwned(input.tenantId, input.renderAssetIds);
    // 户型图同样要在调 LLM 之前校（归属 + 体积）：过了这关才值得花额度生成
    await this.assertFloorplanAssets(
      input.tenantId,
      input.floorplanAssetId,
      dedupeFloorplanExtras(input.floorplanAssetId, input.extraFloorplanAssetIds),
    );
    // 项目归属校验也放在调 LLM 之前（1.7.9）：传错 id 不该先花一笔额度再报 404
    if (input.projectId) {
      const project = await this.prisma.project.findFirst({
        where: { id: input.projectId, tenantId: input.tenantId },
        select: { id: true },
      });
      if (!project) throw new NotFoundException('PROJECT_NOT_FOUND');
    }
    const styleName = STYLE_NAMES[input.style] ?? input.style;
    const pages = await this.generatePages(input, styleName);
    const cost = pages.length * (TOKENS_PER_PAGE[input.edition] ?? 100);
    /**
     * 页面已生成，开始「扣费 + 落库」这一段（1.7.13）。
     * 走 `chargeAndRun`：落库失败自动退款，不会出现「扣了钱但没有方案」。
     */
    return this.tokens.chargeAndRun({
      tenantId: input.tenantId,
      userId: input.userId,
      amount: cost,
      meta: { kind: 'plan', title: input.title, pageCount: pages.length, edition: input.edition },
      run: async () => {
        try {
      return await this.prisma.planProject.create({
        data: {
          tenantId: input.tenantId,
          userId: input.userId,
          title: input.title,
          customer: input.customer,
          area: input.area,
          budget: input.budget,
          ecosystem: input.ecosystem,
          store: input.store,
          highlights: input.highlights,
          keySpaces: input.keySpaces,
          needs: input.needs,
          extraFloorplanAssetIds: dedupeFloorplanExtras(input.floorplanAssetId, input.extraFloorplanAssetIds),
          floorplanFloors: alignFloorplanFloors(input.floorplanAssetId, input.extraFloorplanAssetIds, input.floorplanFloors),
          renderAssetIds: input.renderAssetIds,
          renderAssetMeta: input.renderAssetMeta as never,
          priorityNeeds: input.priorityNeeds,
          excludedItems: input.excludedItems,
          renovationStage: input.renovationStage,
          existingDevices: input.existingDevices,
          serviceEvidence: input.serviceEvidence,
          serviceScope: input.serviceScope,
          serviceContact: input.serviceContact,
          budgetItems: input.budgetItems,
          budgetSource: input.budgetSource,
          budgetSplit: input.budgetSplit as never,
          style: input.style,
          edition: input.edition,
          floorplanTemplate: input.floorplanTemplate,
          markerTemplate: input.markerTemplate,
          pageCount: pages.length,
          pages: pages as unknown as never,
          versionNo: 1,
          floorplanAssetId: input.floorplanAssetId ?? null,
          layoutPoints: (input.layoutPoints ?? null) as never,
          clientRequestId: input.clientRequestId ?? null,
          projectId: input.projectId ?? null,
          draft: input.draft === true,
        },
      });
        } catch (error) {
          // 并发重放：两个请求都先查到「没有同幂等键的方案」，双双调完 LLM、双双扣费，
          // 后落库的那个撞上 clientRequestId 的唯一约束。
          // DB 唯一约束才是最后一道防线，这里把它翻译成「取回先落库的那份」，
          // 而不是让前端收到一个查不出原因的 500。
          if (isUniqueViolation(error) && input.clientRequestId) {
            const existing = await this.prisma.planProject.findFirst({
              where: { tenantId: input.tenantId, clientRequestId: input.clientRequestId },
            });
            if (existing) return { ...existing, deduped: true };
          }
          throw error;
        }
      },
    });
  }

  /**
   * 绑定场景视频（分享页内联播放）。最多 2 条，逐条校验归属与类型 ——
   * 分享页是免鉴权端点，写错 id 会把别人的视频挂到公开页上。
   */
  async bindVideos(tenantId: string, userId: string, id: string, videoAssetIds: string[]): Promise<{ videoAssetIds: string[] }> {
    await this.detail(tenantId, id);
    const ids = [...new Set(videoAssetIds)].slice(0, 2);
    for (const vid of ids) {
      const asset = await this.prisma.mediaAsset.findFirst({ where: { id: vid, tenantId, deletedAt: null } });
      if (!asset) throw new BadRequestException('VIDEO_ASSET_NOT_FOUND');
      if (asset.kind !== 'video') throw new BadRequestException('VIDEO_ASSET_KIND_INVALID');
      if (asset.status !== 'ready') throw new BadRequestException('VIDEO_ASSET_NOT_READY');
    }
    const titles = await Promise.all(
      ids.map((vid) => this.prisma.mediaAsset.findUnique({ where: { id: vid }, select: { title: true } })),
    );
    await this.prisma.planProject.update({
      where: { id },
      data: { videoAssetIds: ids, videoTitles: titles.map((t) => t?.title ?? '') },
    });
    return { videoAssetIds: ids };
  }

  /**
   * 把一件工具产物挂到工程（方案）上。
   *
   * 这是「百宝箱的工具与项目关联起来」的落点：任何工具页出的图/视频/点位图，
   * 都能挂到正在做的那个方案上，方案的 PPT 与分享页随后就能用上它们。
   *
   * 按 slot 分派到方案上已有的字段，不新增字段、不改表结构：
   * - render   → renderAssetIds（与 renderAssetMeta 同序追加）
   * - video    → videoAssetIds（与 videoTitles 同序追加）
   * - floorplan→ floorplanAssetId（可同时带 layoutPoints）
   *
   * 归属校验与 bindVideos 同一套：素材必须属于本租户且状态 ready。
   */
  async attachAsset(
    tenantId: string,
    id: string,
    dto: { assetId: string; slot: 'render' | 'video' | 'floorplan'; layoutPoints?: unknown[] | null; room?: string },
  ): Promise<{ slot: string; assetId: string }> {
    const plan = await this.detail(tenantId, id);
    const asset = await this.prisma.mediaAsset.findFirst({ where: { id: dto.assetId, tenantId, deletedAt: null } });
    if (!asset) throw new NotFoundException('ASSET_NOT_FOUND');
    if (asset.status !== 'ready') throw new BadRequestException('ASSET_NOT_READY');

    if (dto.slot === 'floorplan') {
      // 户型图：替换主图。点位一并写入，点位编辑器改完一次提交即可。
      await this.attachFloorplan(tenantId, id, {
        floorplanAssetId: dto.assetId,
        extraFloorplanAssetIds: [],
        floorplanFloors: [],
        layoutPoints: dto.layoutPoints ?? null,
      });
      return { slot: dto.slot, assetId: dto.assetId };
    }

    if (dto.slot === 'video') {
      if (asset.kind !== 'video') throw new BadRequestException('VIDEO_ASSET_KIND_INVALID');
      const ids = [...(plan.videoAssetIds ?? []), dto.assetId].slice(0, 2);
      const titles = await Promise.all(
        ids.map((vid) => this.prisma.mediaAsset.findUnique({ where: { id: vid }, select: { title: true } })),
      );
      await this.prisma.planProject.update({
        where: { id },
        data: { videoAssetIds: ids, videoTitles: titles.map((t) => t?.title ?? '') },
      });
      return { slot: dto.slot, assetId: dto.assetId };
    }

    // render：追加到渲染图列表，元数据同序追加
    if (asset.kind !== 'image') throw new BadRequestException('RENDER_ASSET_KIND_INVALID');
    const meta = (plan.renderAssetMeta ?? []) as { clientId?: string; room?: string; roomConfirmed?: boolean; useMode?: string; sceneName?: string; representative?: boolean; fileName?: string }[];
    const nextMeta = [...meta];
    if (nextMeta.length < RENDER_MAX) {
      nextMeta.push({
        clientId: `attach-${dto.assetId}`,
        room: dto.room ?? '',
        roomConfirmed: false,
        useMode: 'provided',
        sceneName: asset.title ?? '',
        representative: false,
        fileName: asset.title ?? '',
      });
    }
    const ids = [...(plan.renderAssetIds ?? [])];
    if (ids.length < RENDER_MAX && !ids.includes(dto.assetId)) ids.push(dto.assetId);
    await this.prisma.planProject.update({
      where: { id },
      data: { renderAssetIds: ids, renderAssetMeta: nextMeta },
    });
    return { slot: dto.slot, assetId: dto.assetId };
  }

  /**
   * 户型图的归属与体积校验（建方案与挂接户型图共用一条路径）。
   *
   * 体积上限**必须由后端守**：前端的 20MB/35MB 只是体验层，
   * 绕过界面直接打接口就能塞超大文件进来。
   */
  private async assertFloorplanAssets(
    tenantId: string,
    mainId: string | null | undefined,
    extraIds: string[],
  ): Promise<void> {
    const all = [mainId, ...extraIds].filter((x): x is string => !!x);
    const assets = await this.prisma.mediaAsset.findMany({
      where: { id: { in: all }, tenantId, deletedAt: null },
      select: { id: true, sizeBytes: true },
    });
    const byId = new Map(assets.map((a) => [a.id, a.sizeBytes]));
    // 混入他人租户或已删的资源要挡住，不能只看主图
    if (all.some((id) => !byId.has(id))) throw new NotFoundException('ASSET_NOT_FOUND');
    // 报错按用户看到的顺序报「第 N 张」，所以要按 all 的顺序取大小
    const tooBig = checkFloorplanSizes(all.map((id) => byId.get(id) as number));
    if (tooBig) throw new BadRequestException(tooBig);
  }

  /** 效果图归属校验：只接受本租户的素材 */
  private async assertAssetsOwned(tenantId: string, ids: string[]): Promise<void> {
    const all = [...new Set(ids)].filter(Boolean);
    if (!all.length) return;
    const found = await this.prisma.mediaAsset.findMany({
      where: { id: { in: all }, tenantId, deletedAt: null },
      select: { id: true },
    });
    if (found.length !== all.length) throw new NotFoundException('ASSET_NOT_FOUND');
  }

  /**
   * 报价取产品的租户条件（与产品列表同口径：公共库 + 本租户）。
   *
   * 报价结果会进**免鉴权的公开分享页** —— 产品查询一旦不带租户条件，
   * 别的租户的产品与价格就会出现在本页面上。ids 来自客户端传的 layoutPoints，
   * 未经归属校验，只能靠这个 where 圈死范围。
   * 所有需要「按 id 取产品」的地方都走这里，避免各处手写同一段条件。
   */
  private productScopeWhere(tenantId: string, ids: string[]): { id: { in: string[] }; OR: { tenantId: null | string }[] } {
    return { id: { in: ids }, OR: [{ tenantId: null }, { tenantId }] };
  }

  /**
   * 点位里的产品 id 必须属于本租户或公共库。
   *
   * layoutPoints 是客户端直接传上来的数组，不校验就等于允许把别人的产品 id 写进方案 ——
   * 报价会按那个产品算钱，交付件里也会出现别人的产品。
   */
  private async assertPointProductsOwned(tenantId: string, layoutPoints: unknown): Promise<void> {
    const ids = [...new Set(quotePointsOf(layoutPoints).map((p) => p.productId).filter((v): v is string => Boolean(v)))];
    if (!ids.length) return;
    const found = await this.prisma.product.findMany({
      where: this.productScopeWhere(tenantId, ids),
      select: { id: true },
    });
    if (found.length !== ids.length) throw new NotFoundException('PRODUCT_NOT_FOUND');
  }

  /** 挂接户型图与设备点位（点位编辑器产物 → 空间动线页配图） */
  async attachFloorplan(
    tenantId: string,
    id: string,
    dto: { floorplanAssetId: string; extraFloorplanAssetIds?: string[] | null; floorplanFloors?: string[] | null; layoutPoints?: unknown[] | null },
  ) {
    const plan = await this.detail(tenantId, id);
    // 额外户型图：调用方没给就**沿用方案上已有的**（点位板只改点位，不该顺手清掉别的楼层）；
    // 给了才按新列表替换。主图被换掉时，原列表里等于新主图的那一项要去掉，避免重复。
    const extraIds = (dto.extraFloorplanAssetIds === undefined || dto.extraFloorplanAssetIds === null
      ? (plan.extraFloorplanAssetIds ?? [])
      : [...new Set(dto.extraFloorplanAssetIds)]
    ).filter((x) => x && x !== dto.floorplanAssetId);
    // 额外户型图逐个校验归属；混入他人租户的资源要在这里挡住，不能只看主图
    await this.assertFloorplanAssets(tenantId, dto.floorplanAssetId, extraIds);
    // 点位里的产品 id 同样要校验归属（含公共库产品）
    await this.assertPointProductsOwned(tenantId, dto.layoutPoints);
    // 楼层名与图片一一对应；调用方没给就沿用原楼层名，缺失补空串 ——
    // 数组错位会让「二层」贴到「一层」的图上
    const total = 1 + extraIds.length;
    if (total > FLOORPLAN_MAX_FILES) {
      throw new BadRequestException(`户型图最多 ${FLOORPLAN_MAX_FILES} 张，多余的那几张没有加进来`);
    }
    const sourceFloors = dto.floorplanFloors === undefined || dto.floorplanFloors === null
      ? (plan.floorplanFloors ?? [])
      : dto.floorplanFloors;
    const floors = [...sourceFloors].slice(0, total);
    while (floors.length < total) floors.push('');
    return this.prisma.planProject.update({
      where: { id },
      data: {
        floorplanAssetId: dto.floorplanAssetId,
        extraFloorplanAssetIds: extraIds,
        floorplanFloors: floors,
        layoutPoints: (dto.layoutPoints ?? null) as never,
      },
    });
  }

  /**
   * AI 渲染精装修效果图：基于已挂接的客户户型平面图，按方案风格+生态生成智能家居精装版位图，
   * 落盘到 MediaAsset 并自动写回 PlanProject.renderedFloorplanAssetId。
   * ponytail: 复用 MediaService 的生图 provider（minimax/openai/comfyui）+ upload 落盘逻辑，
   * 不另开新轮子（避免重复维护 provider 适配）。代价：因服务依赖单向注入限制，
   * 这里直接拉取 cfg 与落盘 helper；如未来 MediaService 拆为更细粒度模块可接入。
   */
  async renderFloorplan(
    tenantId: string,
    userId: string,
    id: string,
  ): Promise<{
    assetId: string;
    floorplanAssetId: string | null;
    /** 实际使用的出图档位（排查「为什么这次是竖版」时不用翻日志） */
    renderSize: string;
    /** 原图宽高比；读不到尺寸时为 null（说明走了默认档） */
    sourceRatio: number | null;
  }> {
    const plan = await this.detail(tenantId, id);
    if (!plan.floorplanAssetId) throw new BadRequestException('PLAN_FLOORPLAN_REQUIRED');
    const original = await this.prisma.mediaAsset.findFirst({ where: { id: plan.floorplanAssetId, tenantId, deletedAt: null } });
    if (!original) throw new NotFoundException('FLOORPLAN_ASSET_NOT_FOUND');

    // 在扣费前校验：image-01 key 缺失直接拒绝，不白扣额度
    const cfg = await this.modelConfig.imageConfig();
    const apiKey = cfg.apiKey ?? '';
    if (cfg.provider !== 'comfyui' && !apiKey) {
      throw new ServiceUnavailableException({
        code: 'IMAGE_KEY_MISSING',
        message: cfg.provider === 'openai' ? '生图 API Key 未配置（provider=openai），请在「模型配置」页填写' : '生图 API Key 未配置，请在「模型配置」页填写 MiniMax Key',
      });
    }

    // 费用按精装修 = 1 倍生图（300 token），与单张效果图持平。
    //
    // 这里只**预检余额**，实际扣费移到生成成功之后。此前是「先扣后生成」：
    // 渲染一次要 20~30 秒、链路长失败率高，生成失败用户就白扣了额度。
    const RENDER_COST = 300;
    const bal = await this.tokens.balance(tenantId);
    if (bal.tokenBalance < RENDER_COST) throw new ForbiddenException('TOKEN_INSUFFICIENT');

    const styleName = STYLE_NAMES[plan.style] ?? plan.style;
    const ecosystem = plan.ecosystem || '主流智能家居';
    /**
     * 出图档位按**原图宽高比**选，不再一律 16:9。
     *
     * 生图 provider 只有 16:9 / 1:1 / 9:16 三档，做不到逐像素一致；但竖版户型
     * 出成横版时，交付册里「原图 vs 效果图」并排会明显不像同一套房。
     * 读不到尺寸（格式不认识）就维持原来的 16:9，不猜。
     */
    const sourceSize = await this.readImageHead(resolveStoredPath(this.uploadDir(), original.filePath));
    const target = pickImageSize(sourceSize);
    const prompt = [
      `${styleName}风格的高端精装修顶视平面图（top-down floorplan render）`,
      // 措辞如实：文生图 provider 没有结构控制能力，写「必须保持一致」只会拿到一张
      // 和无条件约束差不多的图，却让人误以为结构被锁住了。
      `空间布局与朝向参考原图（房间分隔、门窗位置尽量贴近，作为风格示意而非结构还原），`,
      `融合${ecosystem}智能家居生态，`,
      `所有窗户加智能窗帘、卧室床头加床头灯与起夜灯带、客厅加灯带与天花筒灯、玄关加感应灯、`,
      `标注主要智能设备图标（网关/音箱/摄像头/传感器/智能开关），`,
      `4K 渲染、暖色灯光氛围、写实质感、真实样板房摄影视角。`,
    ].join('');

    // 生成走这里，失败会重试：只重试「再试一次有可能成功」的错误
    // （超时 / 连接重置 / 5xx / 429）；参数错与 key 无效（4xx）立刻抛出，
    // 重试多少次都一样，只会白让用户等。渲染类长耗时任务
    // 用「重试上限 6 次」是同一量级的思路。
    let img: { buffer: Buffer; mimeType: string; ext: string };
    img = await withRetry(async () => {
      if (cfg.provider === 'comfyui') {
        return generateViaComfyui({
          baseUrl: cfg.comfyBaseUrl,
          apiKey: cfg.comfyApiKey,
          workflow: await this.loadComfyWorkflow(cfg.workflowPath),
          prompt,
          width: target.width,
          height: target.height,
          promptNode: cfg.promptNode,
          negativeNode: cfg.negativeNode,
          latentNode: cfg.latentNode,
          seedNode: cfg.seedNode,
        });
      } else if (cfg.provider === 'openai') {
        return generateViaOpenai({
          baseUrl: cfg.baseUrl,
          apiKey,
          model: cfg.model || 'gpt-image-1',
          prompt,
          size: target.size,
        });
      } else {
        return generateViaMinimax({
          baseUrl: cfg.baseUrl,
          apiKey,
          model: cfg.model || 'image-01',
          prompt,
          aspect: target.aspect,
        });
      }
    }, { attempts: 3, baseDelayMs: 1500, timeoutMs: 180_000 });
    if (!img.buffer.length) throw new ServiceUnavailableException('ASSET_EMPTY');

    const rel = `uploads/${this.dayDir()}/${randomUUID()}.${img.ext}`;
    const abs = join(this.uploadDir(), rel);
    await mkdir(join(abs, '..'), { recursive: true });
    await writeFile(abs, img.buffer);
    // 走到这里说明图真的出来了，现在才扣费
    await this.tokens.consume(
      tenantId,
      RENDER_COST,
      'CONSUME',
      { kind: 'plan-render-floorplan', planId: id },
      userId,
    );

    const asset = await this.prisma.mediaAsset.create({
      data: {
        tenantId,
        userId,
        kind: 'image',
        title: `${plan.title} · 精装修效果图`,
        prompt,
        filePath: rel,
        mimeType: img.mimeType,
        sizeBytes: img.buffer.length,
        status: 'ready',
      },
    });
    await this.prisma.planProject.update({
      where: { id },
      data: { renderedFloorplanAssetId: asset.id },
    });
    return {
      assetId: asset.id,
      floorplanAssetId: plan.floorplanAssetId,
      renderSize: target.size,
      sourceRatio: sourceSize ? Math.round((sourceSize.width / sourceSize.height) * 1000) / 1000 : null,
    };
  }

  /** 与 MediaService 同样读取 comfyui 工作流：失败抛 COMFYUI_WORKFLOW_MISSING */
  private async loadComfyWorkflow(path: string): Promise<Record<string, unknown>> {
    const fs = await import('node:fs/promises');
    const tryPaths = [path, join(this.uploadDir(), '..', 'comfyui-workflow.json')];
    for (const p of tryPaths) {
      try {
        const raw = await fs.readFile(p, 'utf8');
        return JSON.parse(raw) as Record<string, unknown>;
      } catch {
        // 继续尝试下一个候选
      }
    }
    throw new ServiceUnavailableException({
      code: 'COMFYUI_WORKFLOW_MISSING',
      message: `未找到 ComfyUI 工作流文件（COMFYUI_WORKFLOW_PATH=${path}）。内置模板位于 apps/api/comfyui-workflow.json，或在 ComfyUI 中「Workflow → Export(API)」导出后放到该路径`,
    });
  }

  private async generatePages(input: PlanInput, styleName: string): Promise<PlanPage[]> {
    // 9 页骨架 + 超出部分追加 scene 页（按重点空间拆分）
    const skeleton = buildSkeleton(input.pageCount);

    const outline = skeleton.map((s, i) => `${i + 1}. ${s.name}（type=${s.type}）`).join('\n');
    const prompt = [
      `请为以下客户生成一份可直接交付浏览的全屋智能方案文案（按页输出）。`,
      `项目名称：${input.title}`,
      `客户称呼：${input.customer || '（未提供，用"您"）'}`,
      `面积：${input.area || '未提供'}`,
      `预算：${input.budget || '未提供（给出常见区间）'}`,
      // 预算分配：门店在「预算分配建议」条上确认的金额。写进提示词，
      // 预算页的分项才会按这份分配来写 —— 否则门店改过的数字与客户看到的对不上。
      ...(Object.keys(input.budgetSplit).length
        ? [
          `门店已确认的预算分配（万元）：${Object.entries(input.budgetSplit)
            .map(([name, amount]) => `${name} ${amount}`)
            .join('、')}；预算页各分项必须按这份分配写，下限-上限区间的中值取该金额`,
        ]
        : []),
      `智能生态：${input.ecosystem || '主流生态 / 可扩展全屋智能'}`,
      `门店品牌：${input.store || ''}`,
      `服务亮点：${input.highlights || ''}`,
      `重点空间：${input.keySpaces || '客餐厅、主卧、玄关、全屋网络'}`,
      `客户需求：${input.needs || '（未提供，按常见三口之家假设）'}`,
      // 补充资料：只在门店真填了才进提示词。九项全空时输出的是噪音，
      // 还会挤占预算区里真正有客户诉求的输入。
      ...salesBriefLines(input),
      `方案视觉风格：${styleName}（文案语气与页面主题匹配该风格）`,
      '',
      `方案共 ${skeleton.length} 页，页序与类型固定如下：`,
      outline,
      '',
      '输出 JSON 数组，每个元素是一页：{type, heading, subtitle, body, bullets, narration, quote}。',
      '字段要求：',
      '- heading：该页大标题（封面页为"项目名｜面积 + 全屋智能生活方案"式主张句）；',
      '- subtitle：一句话副标题/引言行（20 字内，封面页为客户价值主张）；',
      '- body：该页核心说明（60-140 字，面向终端客户可读）；',
      '- bullets：3-6 条要点；封面页为 3 条价值卡（格式"标题：一句话"）；空间/场景页每条格式"要点名：说明"；预算页每条格式"分项名：下限-上限"（纯数字区间，单位元，如"智能灯光系统：6000-12000"，不要写"元"字）；交付页每条格式"阶段名｜一句话说明"（如"复测对接｜现场确认点位与预留"）；'
        + (Object.keys(input.budgetSplit).length
          // 分项名必须跟门店确认的生态名一致：PPT 预算页与报价单要能对上
          ? '预算页的分项名必须用上面「门店已确认的预算分配」里给出的生态名；'
          : ''),
      '- narration：本页讲解稿（销售当面讲解用，80-150 字口语化，客户阅读模式不显示）；',
      '- quote：该页底部一句话引言（25 字内，价值收束语，如"把钱花在每天用得上的地方"）。',
      '',
      '硬性合规要求：不得出现未经确认的时效、质保、包入住承诺；价格一律用区间；预算页 body 末尾注明"以上为建议区间，实际报价以门店方案师现场确认为准"；文案专业克制、面向终端客户可直接阅读。',
    ].join('\n');

    // 模型偶尔会把 JSON 说到一半就停（输出长度撞上限或中途断流），
    // 直接抛错等于让门店反复手动重试。实测同一份提示重试一次即可通过，
    // 所以这里做一次重试再判定失败。
    // 显式给 null：strict 模式不允许「声明后未赋值就读取」
    let pages: PlanPage[] | null = null;
    let lastError: Error | null = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const raw = await this.llm.chatJson<unknown>({
          systemPrompt: '你是资深全屋智能方案设计师，为智能家居服务商撰写交付客户的方案文案。',
          prompt,
          // 输出预算按页数给，不能写死。
          //
          // 写死 12000 时 15 页会失败：实测 M3.1-Flash 的**思考 token 也占 max_tokens 预算**
          // （思考占 55%），而 15 页正文+讲稿本身就要约 9000 token ——
          // 两者相加撞上限 → JSON 说到一半被截 → 括号不配平 → 解析失败。
          // 9 页刚好够（实测通过），15 页必败，客户看到的却是「模型返回格式异常」。
          //
          // 每页给 1800 token 是按「正文 60-140 字 + 讲稿 80-150 字 + 要点 + JSON 结构开销」
          // 估的，思考再占一半也有余量。下限保持 12000 —— 9 页以下用不着更少。
          maxTokens: Math.max(12000, skeleton.length * 1800),
          rag: { tenantId: input.tenantId, userId: input.userId, scene: 'plan', query: `${input.title} ${input.customer} ${input.needs} ${input.keySpaces}` },
        });
        pages = this.sanitizePages(raw, skeleton);
        lastError = null;
        break;
      } catch (e) {
        lastError = e as Error;
        // 超时不再重试：一次就要等满上限，重试等于让门店白等两倍时间，
        // 而同一个慢响应第二次几乎还是慢。快速失败（格式异常等）才值得再试一次。
        const code = (e as { getResponse?: () => { code?: string } }).getResponse?.()?.code;
        if (typeof code === 'string' && code.endsWith('_TIMEOUT')) {
          this.logger.warn(`方案生成超时（不再重试）: ${lastError.message}`);
          break;
        }
        this.logger.warn(`方案生成失败（第 ${attempt} 次尝试）: ${lastError.message}`);
      }
    }
    if (!pages) {
      // 失败原因要如实反映：网络不通、超时、返回格式异常是三件不同的事。
      // 统一报「格式异常，请调整描述」会把人引到错误的操作上 ——
      // 网络不通时该做的是检查网络，重试或改描述都没用。
      const resp = (lastError as { getResponse?: () => unknown } | null)?.getResponse?.() as
        | { code?: string; message?: string }
        | undefined;
      if (resp?.code) {
        throw new ServiceUnavailableException({ code: resp.code, message: resp.message ?? '方案生成失败，请重试' });
      }
      // 输出被截断：不是「描述写得不好」，而是**输出预算不够**。
      // 客户该做的是减少页数或换一个输出上限更高的模型 —— 说「调整描述」等于把人引向死路。
      if ((lastError as Error | null)?.message?.includes('LLM_JSON_TRUNCATED')) {
        throw new ServiceUnavailableException({
          code: 'PLAN_OUTPUT_TRUNCATED',
          message: `方案共 ${skeleton.length} 页，模型输出被长度限制截断了。请减少页数，或在「系统管理 → 模型配置」里换一个输出上限更高的对话模型。`,
        });
      }
      throw new ServiceUnavailableException({
        code: 'PLAN_GEN_FAILED',
        message: '方案生成失败（模型返回格式异常），请重试或调整描述',
      });
    }
    if (pages.length < skeleton.length) {
      throw new ServiceUnavailableException({
        code: 'PLAN_INCOMPLETE',
        message: `方案页数不足（${pages.length}/${skeleton.length}），请重试`,
      });
    }
    return pages;
  }

  /** 校验并收敛模型输出：按骨架顺序对齐 type，丢弃非法页 */
  private sanitizePages(raw: unknown, skeleton: { type: PlanPage['type']; name: string }[]): PlanPage[] {
    const list = Array.isArray(raw) ? raw : (raw as { pages?: unknown[] })?.pages;
    if (!Array.isArray(list)) throw new Error('LLM_JSON_PARSE_FAILED');
    const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    return list
      .filter((p): p is Record<string, unknown> => typeof p === 'object' && p !== null)
      .map((p, i) => ({
        type: (skeleton[i]?.type ?? 'scene') as PlanPage['type'],
        heading: str(p.heading, 200),
        subtitle: str(p.subtitle, 100),
        body: str(p.body, 8000),
        bullets: Array.isArray(p.bullets)
          ? p.bullets.filter((b) => b != null).map((b) => str(b, 500)).filter(Boolean).slice(0, 8)
          : [],
        narration: str(p.narration, 8000),
        quote: str(p.quote, 60),
      }))
      .filter((p) => p.heading.length > 0);
  }

  /**
   * 方案列表（1.5.6 起支持分页与筛选）。
   *
   * **两种返回形状**，按有没有 `page` / `pageSize` 判定：
   * - 不带分页参数 → 旧数组（最多 50 条）。侧栏历史、方案选择器、接单页的下拉
   *   都按数组读，这条路径必须保持原样 —— 侧栏每切一次页面就打一次，
   *   形状一变就是「侧栏永远空着」，而且不会报错，最难发现。
   * - 带分页参数 → `{ items, total, page, pageSize }`。历史抽屉走这条，
   *   因此不再受「只有最近 50 条」的限制，第 51 条也翻得到。
   *
   * 为什么按 `updatedAt` 而不是 `createdAt` 筛日期：抽屉里显示的就是「更新时间」，
   * 用户按自己看到的那一列筛才符合直觉；列表排序同样是 `updatedAt desc`。
   */
  async list(tenantId: string, q: PlanListQueryDto = {}) {
    const paged = q.page !== undefined || q.pageSize !== undefined;
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;

    // 日期按 Asia/Shanghai 整天闭区间：23:59:59.999 含，次日 00:00:00.000 不含
    const from = q.from ? shanghaiDayStart(q.from) : null;
    const to = q.to ? shanghaiDayEnd(q.to) : null;
    if (q.from && !from) throw new BadRequestException('INVALID_FROM_DATE: from 必须是 YYYY-MM-DD');
    if (q.to && !to) throw new BadRequestException('INVALID_TO_DATE: to 必须是 YYYY-MM-DD');
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException('INVALID_DATE_RANGE: from 不能晚于 to');
    }

    const userIds = (Array.isArray(q.userId) ? q.userId : (q.userId ?? '').split(','))
      .map((s) => s.trim())
      .filter(Boolean);
    const keyword = (q.q ?? '').trim();

    const where: Prisma.PlanProjectWhereInput = {
      // 租户隔离是查询条件本身：传别家的 userId 只会得到 0 行，而不是 403
      tenantId,
      ...(userIds.length > 0 ? { userId: { in: userIds } } : {}),
      ...(from || to
        ? { updatedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
        : {}),
      ...(keyword
        ? {
          OR: [
            { title: { contains: keyword, mode: 'insensitive' as const } },
            { customer: { contains: keyword, mode: 'insensitive' as const } },
            { store: { contains: keyword, mode: 'insensitive' as const } },
          ],
        }
        : {}),
    };

    const select = {
      id: true, title: true, customer: true, area: true, style: true, edition: true,
      floorplanTemplate: true, markerTemplate: true,
      pageCount: true, versionNo: true, shareToken: true, updatedAt: true,
      // 1.5.6：按成员筛选与「谁建的」展示都要用；不带手机号等敏感字段
      userId: true,
    } as const;

    if (!paged) {
      return this.prisma.planProject.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 50,
        select,
      });
    }

    const [total, items] = await Promise.all([
      this.prisma.planProject.count({ where }),
      this.prisma.planProject.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select,
      }),
    ]);
    return { items, total, page, pageSize };
  }

  async detail(tenantId: string, id: string) {
    const plan = await this.prisma.planProject.findFirst({ where: { id, tenantId } });
    if (!plan) throw new NotFoundException('PLAN_NOT_FOUND');
    // reviewedRevision 与 versionNo 相等 = 当前这版已逐页校对过。
    // 附一份给前端直接用的判定结果，省得每个调用点各写一遍比较逻辑。
    return {
      ...plan,
      reviewed: plan.reviewedRevision !== null && plan.reviewedRevision === plan.versionNo,
      quoteSummary: await this.quoteSummaryOf(tenantId, plan.layoutPoints),
    };
  }

  /**
   * 设备清单与报价：由「真实点位 + 产品库参考零售价」算出。
   *
   * 为什么在这算而不是各端各算：PPTX、讲稿、分享页三处都要这份清单，
   * 放前端会出现「分享页有价格、PPT 没价格」这类静默错位。
   * 点位为空就没有清单（不返回空表页）。
   *
   * 安装调试费率取当前租户的设置（默认 20%），
   * 门店的施工与调试成本不同，费率由门店自己定。
   */
  private async quoteSummaryOf(tenantId: string, layoutPoints: unknown): Promise<QuoteSummary | null> {
    const points = quotePointsOf(layoutPoints);
    if (!points.length) return null;
    const ids = [...new Set(points.map((p) => p.productId).filter((v): v is string => Boolean(v)))];
    const [products, tenant] = await Promise.all([
      ids.length
        ? this.prisma.product.findMany({
            // 必须带租户条件：这份报价会进**免鉴权**的公开分享页，
            // 不按租户过滤等于把别的租户的产品与价格公开出去。
            where: this.productScopeWhere(tenantId, ids),
            select: { id: true, name: true, category: true, priceRetail: true, priceMax: true },
          })
        : Promise.resolve([]),
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { installRate: true } }),
    ]);
    return buildQuoteSummary(points, products, tenant?.installRate ?? 20);
  }

  /**
   * 逐页校对确认：把 reviewedRevision 盖到当前版本号上。
   *
   * 之后任何一次保存文案（versionNo +1）都会让两者不等，确认自动失效——
   * 不需要在前端手动取消勾选，也不会出现「勾完之后又改了内容、确认却还生效」。
   */
  async review(tenantId: string, id: string) {
    const plan = await this.prisma.planProject.findFirst({ where: { id, tenantId } });
    if (!plan) throw new NotFoundException('PLAN_NOT_FOUND');
    const updated = await this.prisma.planProject.update({
      where: { id },
      data: { reviewedRevision: plan.versionNo },
    });
    return { ...updated, reviewed: true, versionNo: plan.versionNo };
  }

  /**
   * 发布方案（1.7.24）：解除 DRAFT 状态，客户分享链接从此可访问。
   *
   * 需求单自动生成的方案草稿是 `draft=true`（未发布、未冻结）——
   * 只有人工确认完善后调用本接口，才能把分享链接交到客户手里。
   * 非草稿重复调用是幂等的（alreadyPublished=true），不会改任何内容。
   */
  async publish(tenantId: string, id: string) {
    const plan = await this.prisma.planProject.findFirst({
      where: { id, tenantId },
      select: { id: true, draft: true, shareToken: true },
    });
    if (!plan) throw new NotFoundException('PLAN_NOT_FOUND');
    if (!plan.draft) return { id: plan.id, draft: false, shareToken: plan.shareToken, alreadyPublished: true };
    await this.prisma.planProject.update({ where: { id }, data: { draft: false } });
    return { id: plan.id, draft: false, shareToken: plan.shareToken, alreadyPublished: false };
  }

  /** 逐页审稿编辑：更新单页并版本 +1 */
  async updatePage(
    tenantId: string,
    id: string,
    dto: {
      index: number;
      /** 乐观锁：客户端打开方案时看到的版本号。不一致说明期间有人改过 */
      versionNo?: number;
      heading?: string;
      subtitle?: string;
      body?: string;
      narration?: string;
      bullets?: string[];
      quote?: string;
    },
  ) {
    const plan = await this.detail(tenantId, id);
    const pages = plan.pages as unknown as PlanPage[];
    if (!Array.isArray(pages) || dto.index < 0 || dto.index >= pages.length) {
      throw new BadRequestException('PAGE_INDEX_OUT_OF_RANGE');
    }
    /**
     * 乐观锁：pages 是**整份 JSON 覆盖**，不比对版本的话，
     * A 改第 3 页保存后，B 基于旧版改第 5 页再保存，会把 A 的修改整份抹掉，
     * 而 versionNo 照常递增、界面一切正常 —— 静默丢数据，最难查的一种。
     *
     * 常见做法是存双份草稿快照让用户手动合并（409 冲突时把冲突副本落到
     * localStorage 的 `draft_conflict:{proj}:{ts}` 键）。
     * 这里不加草稿快照：409 里带回**服务端当前版本**，前端提示用户重新载入再改，
     * 至少保证「丢得明明白白」而不是「不知不觉没了」。
     */
    if (dto.versionNo !== undefined && dto.versionNo !== plan.versionNo) {
      throw new ConflictException({
        code: 'PLAN_VERSION_CONFLICT',
        message: `方案已被他人更新到 V${plan.versionNo}（你基于 V${dto.versionNo} 编辑），本次修改未保存`,
        currentVersionNo: plan.versionNo,
      });
    }
    pages[dto.index] = {
      ...pages[dto.index],
      ...(dto.heading !== undefined ? { heading: dto.heading.slice(0, 200) } : {}),
      ...(dto.subtitle !== undefined ? { subtitle: dto.subtitle.slice(0, 200) } : {}),
      ...(dto.body !== undefined ? { body: dto.body.slice(0, 8000) } : {}),
      ...(dto.narration !== undefined ? { narration: dto.narration.slice(0, 8000) } : {}),
      // 空行直接丢掉：TextArea 里多敲一个回车不该存成一条空要点
      ...(dto.bullets !== undefined ? { bullets: dto.bullets.map((b) => b.trim().slice(0, 300)).filter(Boolean) } : {}),
      ...(dto.quote !== undefined ? { quote: dto.quote.slice(0, 300) } : {}),
    };
    return this.prisma.planProject.update({
      where: { id },
      data: { pages: pages as unknown as never, versionNo: { increment: 1 } },
    });
  }

  /**
   * 改交付模版（户型图设计 / 产品放置）。
   *
   * 为什么单独一个端点而不是塞进 updatePage：模版不改正案页文字，
   * 但**会改变客户看到的东西**（户型页版式、点位标注样式、清单是否分页）。
   * 所以它必须像改页一样 bump versionNo 并让 reviewedRevision 失效 ——
   * 否则打完包改了模版，旧的交付链接还能下，客户端拿到的是旧模版，
   * 而门店以为已经更新了。
   *
   * 乐观锁与 updatePage 同理：期间有人改过案就直接 409，不做静默覆盖。
   */
  async updateTemplates(
    tenantId: string,
    id: string,
    dto: {
      floorplanTemplate?: 'annotated' | 'compare' | 'render';
      markerTemplate?: 'numbered' | 'icon' | 'dot';
      versionNo?: number;
    },
  ) {
    const plan = await this.detail(tenantId, id);
    if (dto.versionNo !== undefined && dto.versionNo !== plan.versionNo) {
      throw new ConflictException({
        code: 'PLAN_VERSION_CONFLICT',
        message: `方案已被他人更新到 V${plan.versionNo}（你基于 V${dto.versionNo} 操作），本次修改未保存`,
        currentVersionNo: plan.versionNo,
      });
    }
    const changed =
      (dto.floorplanTemplate !== undefined && dto.floorplanTemplate !== plan.floorplanTemplate) ||
      (dto.markerTemplate !== undefined && dto.markerTemplate !== plan.markerTemplate);
    if (!changed) return { ...plan, versionNo: plan.versionNo };
    return this.prisma.planProject.update({
      where: { id },
      data: {
        ...(dto.floorplanTemplate !== undefined ? { floorplanTemplate: dto.floorplanTemplate } : {}),
        ...(dto.markerTemplate !== undefined ? { markerTemplate: dto.markerTemplate } : {}),
        versionNo: { increment: 1 },
        // 改模版等于改交付内容，校对结论必须重新确认
        reviewedRevision: null,
      },
    });
  }

  async remove(tenantId: string, id: string): Promise<void> {
    await this.detail(tenantId, id);
    await this.prisma.planProject.delete({ where: { id } });
  }

  /**
   * 写交互演示（1.5.0）：区域（归一化矩形）+ 每区域一组模式。
   *
   * 与改模版同一口径：**客户看到的东西变了**，就 bump versionNo 并让校对失效 ——
   * 打完包补一段演示，旧的交付链接必须失效，否则客户点开的是「已校对」的旧内容。
   *
   * 素材归属必须在这里校验：不校验的话，A 租户能把自己演示里的图片指向 B 租户的素材，
   * 分享页是免鉴权页面，等于把别家的照片公开出去。
   */
  async updateDemo(
    tenantId: string,
    id: string,
    dto: { versionNo?: number; demo: PlanDemo | null },
  ): Promise<{ versionNo: number; interactiveDemo: PlanDemo | null; reviewed: boolean }> {
    const plan = await this.detail(tenantId, id);
    if (dto.versionNo !== undefined && dto.versionNo !== plan.versionNo) {
      throw new ConflictException({
        code: 'PLAN_VERSION_CONFLICT',
        message: `方案已被他人更新到 V${plan.versionNo}（你基于 V${dto.versionNo} 操作），本次修改未保存`,
        currentVersionNo: plan.versionNo,
      });
    }
    const ids = demoAssetIds(dto.demo);
    if (ids.length) {
      const found = await this.prisma.mediaAsset.findMany({
        where: { id: { in: ids }, tenantId, deletedAt: null },
        select: { id: true },
      });
      const have = new Set(found.map((f) => f.id));
      const missing = ids.filter((x) => !have.has(x));
      if (missing.length) throw new BadRequestException('PLAN_DEMO_ASSET_NOT_FOUND');
    }
    // 归一化后再比：前端每次提交都带完整 demo，内容没变就不该白白 +1 版本。
    // 「清空」要单独判原始值是否为 NULL —— 库里是一份解析失败的脏数据时，
    // 解析结果同样是 null，按解析结果比会以为「已经空了」，脏数据永远清不掉。
    const before = parsePlanDemo(plan.interactiveDemo);
    const storedNull = plan.interactiveDemo === null || plan.interactiveDemo === undefined;
    const unchanged = dto.demo === null
      ? storedNull
      : !storedNull && JSON.stringify(before) === JSON.stringify(dto.demo);
    if (unchanged) {
      return { versionNo: plan.versionNo, interactiveDemo: before, reviewed: Boolean(plan.reviewed) };
    }
    const updated = await this.prisma.planProject.update({
      where: { id },
      data: {
        // 清空要写 DbNull（SQL NULL），不能写 JsonNull —— 后者是 JSON 的 null 字面量，
        // 读回来不是 null，分享页会以为「有演示」。
        interactiveDemo: dto.demo === null ? Prisma.DbNull : (dto.demo as unknown as Prisma.InputJsonValue),
        versionNo: { increment: 1 },
        reviewedRevision: null,
      },
    });
    return { versionNo: updated.versionNo, interactiveDemo: parsePlanDemo(updated.interactiveDemo), reviewed: false };
  }

  /**
   * 分享页演示图片的素材归属：**只按 shareToken 解析**，请求里不出现素材 id。
   *
   * 为什么不让前端直接用 assetId：分享页免鉴权，素材 id 一旦下发就成了公开标识，
   * 拿到 id 就能去撞 `/api/media/assets/<id>/file`，而那个口径本来是给登录后的门店用的。
   * 这里按下标回查，只能取到这份方案自己引用过的图。
   *
   * `modeIndex` 省略 = 取底图。
   */
  async demoAssetOfShareToken(
    token: string,
    zoneIndex?: number,
    modeIndex?: number,
  ): Promise<{ assetId: string; tenantId: string } | null> {
    const row = await this.prisma.planProject.findUnique({
      where: { shareToken: token },
      select: { tenantId: true, draft: true, interactiveDemo: true },
    });
    if (!row || row.draft) return null;
    const demo = parsePlanDemo(row.interactiveDemo);
    if (!demo) return null;
    if (zoneIndex === undefined) {
      return demo.baseImageAssetId ? { assetId: demo.baseImageAssetId, tenantId: row.tenantId } : null;
    }
    const mode = demo.zones[zoneIndex]?.modes[modeIndex ?? -1];
    return mode?.imageAssetId ? { assetId: mode.imageAssetId, tenantId: row.tenantId } : null;
  }

  /** 客户分享：按 token 公开只读 */
  /**
   * 客户分享（免鉴权）响应：**显式白名单 DTO**（1.5.1）。
   *
   * 以前直接把 `plan.pages` 原样返回，页结构里的 `narration`（门店内部话术）跟着一起
   * 出现在公开响应里 —— 9 页方案的内部话术原文谁都能读。
   * 只删那一处字段还不够：以后 `PlanPage` 再加内部字段照样会漏。
   * 所以这里改成**逐字段构造**：只输出分享页真正渲染的东西，
   * 并且不含任何素材 id（id 可枚举，拼 `/api/media/assets/<id>/file` 就能撞别人的素材）。
   * 登录态阅读器走 `detail()`，讲解稿不受影响。
   */
  async byShareToken(token: string) {
    const plan = await this.prisma.planProject.findUnique({ where: { shareToken: token } });
    if (!plan) throw new NotFoundException('PLAN_NOT_FOUND');
    // DRAFT 草稿（1.7.24）：未发布，客户分享链接一律按不存在处理（不能靠枚举 token 看到草稿）
    if (plan.draft) throw new NotFoundException('PLAN_NOT_FOUND');
    const pages = Array.isArray(plan.pages) ? (plan.pages as unknown as SharePageSource[]) : [];
    return {
      title: plan.title,
      customer: plan.customer,
      area: plan.area,
      store: plan.store,
      style: plan.style,
      edition: plan.edition,
      floorplanTemplate: plan.floorplanTemplate,
      markerTemplate: plan.markerTemplate,
      versionNo: plan.versionNo,
      updatedAt: plan.updatedAt,
      // 页：按白名单逐字段取。`narration` 是内部话术，绝不进入公开响应。
      pages: pages.map((p) => ({
        type: p.type,
        heading: p.heading ?? '',
        subtitle: p.subtitle ?? '',
        body: p.body ?? '',
        bullets: Array.isArray(p.bullets) ? p.bullets : [],
        quote: p.quote ?? '',
      })),
      // 素材只给按 token 的流地址，不给 id
      floorplanUrl: plan.floorplanAssetId ? `/api/public/plans/${token}/floorplan` : null,
      renderedFloorplanUrl: plan.renderedFloorplanAssetId ? `/api/public/plans/${token}/rendered-floorplan` : null,
      // 点位只保留分享页渲染用的字段（productId 属于内部数据，不下发）
      layoutPoints: Array.isArray(plan.layoutPoints)
        ? (plan.layoutPoints as unknown as SharePointSource[]).map((p) => ({
          name: p.name ?? '',
          category: p.category ?? '',
          room: p.room ?? '',
          x: Number(p.x) || 0,
          y: Number(p.y) || 0,
        }))
        : null,
      // 交互演示：脏数据降级为 null（分享页退回静态长图），且只下发按 token 的流地址。
      interactiveDemo: shareDemoOf(parsePlanDemo(plan.interactiveDemo), plan.shareToken),
      // 设备清单与报价：分享页是免鉴权公开页，客户端拿不到产品库价格，
      // 所以在这里算好随方案一起下发，PPTX 与分享页看到的是同一份清单。
      quoteSummary: await this.quoteSummaryOf(plan.tenantId, plan.layoutPoints),
      // 视频：只给标题与按序号取流的地址，素材 id 不出接口
      videos: plan.videoAssetIds
        .slice(0, 2)
        .map((_, i) => ({
          title: plan.videoTitles[i] ?? '',
          url: `/api/public/plans/${token}/video/${i}`,
        })),
    };
  }

  /**
   * 公开流端点内部用的素材引用（floorplan / 渲染图 / 视频）。
   *
   * 与 `byShareToken` 分开：白名单响应里不能再出现素材 id，
   * 但服务端自己要按 id 去取文件 —— 这份「内部引用」只给控制器用，不进响应体。
   */
  async shareAssetRefs(token: string): Promise<{
    tenantId: string;
    floorplanAssetId: string | null;
    renderedFloorplanAssetId: string | null;
    videoAssetIds: string[];
  }> {
    const row = await this.prisma.planProject.findUnique({
      where: { shareToken: token },
      select: { tenantId: true, draft: true, floorplanAssetId: true, renderedFloorplanAssetId: true, videoAssetIds: true },
    });
    if (!row || row.draft) throw new NotFoundException('PLAN_NOT_FOUND');
    const { draft: _draft, ...refs } = row;
    return refs;
  }
}

/** 公开响应里页字段的读取形状（只用来挑字段，不做校验） */
interface SharePageSource {
  type: PlanPage['type'];
  heading?: string;
  subtitle?: string;
  body?: string;
  bullets?: string[];
  quote?: string;
}

interface SharePointSource {
  name?: string;
  category?: string;
  room?: string;
  x?: number;
  y?: number;
}
