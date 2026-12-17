import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.module.js';
import { type ModelConfigWriter, redactModelProfileRow, redactModelSettingRow, restoreModelConfigRow } from '../llm/model-config-secrets.js';

/**
 * Agent 机器接入（0.1.53）
 *
 * 解决三件事：
 *   ① Agent 用什么身份进来 —— 独立服务账号 + 可撤销 API Key，不碰人的登录密码
 *   ② 动数据前先留底 —— 快照 + 整租户还原
 *   ③ 出事能查 —— 审计在 audit.interceptor.ts，这里只提供查询
 *
 * 能力边界（每次返回快照都会带上这段，别当万能后悔药用）：
 *   快照能还原**数据库里的行**；
 *   撤不回**已经花掉的模型调用费**、**已经由外部 API 生成出来的图片/视频**、**已经发出的通知**。
 */

/** 快照/还原覆盖的表。
 *
 *  scope=direct：行上有 tenantId，直接按租户过滤
 *  scope=child ：没有 tenantId，靠父行的 id 集合圈定（否则会把别的租户的数据一起卷进来）
 *  scope=global：部署级表（无 tenantId）。1.3.2 起纳入快照：它们的删除动作
 *                （删模型配置档 / 清某类模型配置）都标了 destructive，
 *                不进快照就等于「删了没底」。还原只 upsert 快照里的行，
 *                **不删快照之后新增的全局行** —— 那会波及别的租户，不做。
 *
 * 刻意**不含**的表，以及原因：
 *   - AuditLog  审计只追加。还原它等于改写历史，「谁动过」必须永远是真的
 *   - Tenant/User  身份骨架：用户是全局账号、租户行删了会级联清掉成员关系与额度流水
 *
 * 1.3.2 补齐的五张表：planPageImage（页型配图）、role（本租户自定义角色）、
 * rolePermission（自定义角色的授权）、modelProfile / modelSetting（部署级模型配置）。
 * 依据是「有 destructive 删除却不在快照里」—— 删掉之后没有任何还原手段。
 */
export interface SnapshotTable {
  table: string;
  scope: 'direct' | 'child' | 'global';
  /** scope=child 时的父表名，用于从父表结果取 id 集合 */
  parent?: string;
  /** scope=child 时本表的外键字段 */
  fk?: string;
  /** 还原时的写入顺序：父表必须先于子表（子表有外键约束） */
  upsertAfter?: string[];
  /** 还原时的删除顺序：子表必须先于父表 */
  deleteAfter?: string[];
}

export const SNAPSHOT_TABLES: SnapshotTable[] = [
  { table: 'categoryDef', scope: 'direct' },
  { table: 'customAgent', scope: 'direct' },
  { table: 'mediaAsset', scope: 'direct' },
  { table: 'product', scope: 'direct' },
  { table: 'planProject', scope: 'direct' },
  // 知识库资料：Agent 能删资料（DELETE /api/knowledge/docs/{id}），
  // 删了却没进快照就还原不回来 —— 本表有 tenantId，符合 direct 条件
  { table: 'knowledgeDoc', scope: 'direct' },
  { table: 'floorplanLayout', scope: 'direct' },
  { table: 'lightingScene', scope: 'direct' },
  { table: 'feedbackTicket', scope: 'direct' },
  { table: 'tokenLedger', scope: 'direct' },
  { table: 'membership', scope: 'direct' },
  { table: 'generationJob', scope: 'direct' },
  // 对标账号情报：内容与分析结果声明在账号**前面**——
  // 快照还原的删除顺序按本列表倒着来（子表先删，否则父表删不掉）。
  { table: 'benchmarkContent', scope: 'direct' },
  { table: 'benchmarkInsight', scope: 'direct' },
  { table: 'benchmarkAccount', scope: 'direct' },

  { table: 'imageConversation', scope: 'direct' },
  { table: 'imageTurn', scope: 'direct' },
  { table: 'extractionJob', scope: 'direct' },
  { table: 'extractedDocument', scope: 'direct' },
  { table: 'orderRequest', scope: 'direct' },
  // 报价单（1.3.9）：有删除端点（阶段 2 开放）且是客户的成交凭证，
  // 删了必须能还原；行/费用/版本随主表一起进快照。
  { table: 'quote', scope: 'direct' },

  { table: 'extractedField', scope: 'child', parent: 'extractedDocument', fk: 'documentId', upsertAfter: ['extractedDocument'], deleteAfter: ['extractedDocument'] },
  { table: 'extractionDeficiency', scope: 'child', parent: 'extractionJob', fk: 'jobId', upsertAfter: ['extractionJob'], deleteAfter: ['extractionJob'] },
  { table: 'reviewConfirmation', scope: 'child', parent: 'extractionJob', fk: 'jobId', upsertAfter: ['extractionJob'], deleteAfter: ['extractionJob'] },
  { table: 'orderNote', scope: 'child', parent: 'orderRequest', fk: 'orderId', upsertAfter: ['orderRequest'], deleteAfter: ['orderRequest'] },
  { table: 'quoteItem', scope: 'child', parent: 'quote', fk: 'quoteId', upsertAfter: ['quote'], deleteAfter: ['quote'] },
  { table: 'quoteFee', scope: 'child', parent: 'quote', fk: 'quoteId', upsertAfter: ['quote'], deleteAfter: ['quote'] },
  { table: 'quoteVersion', scope: 'child', parent: 'quote', fk: 'quoteId', upsertAfter: ['quote'], deleteAfter: ['quote'] },

  // —— 1.3.2 补齐 ——
  { table: 'planPageImage', scope: 'direct' },
  // 自定义角色（tenantId 非空）；系统模板 tenantId=null，按租户过滤天然取不到
  { table: 'role', scope: 'direct' },
  { table: 'rolePermission', scope: 'child', parent: 'role', fk: 'roleId', upsertAfter: ['role'], deleteAfter: ['role'] },
  { table: 'modelSetting', scope: 'global' },
  { table: 'modelProfile', scope: 'global' },
];

/** 快照行在失败明细里的可读键（还原报错要能定位到是哪一条） */
function failureKey(table: string, row: Record<string, unknown>): string {
  if (table === 'rolePermission') return `${String(row.roleId)}:${String(row.permissionId)}`;
  if (table === 'modelSetting') return `scope=${String(row.scope)}`;
  if (table === 'modelProfile') return `name=${String(row.name)}`;
  return `id=${String(row.id)}`;
}

/** 部署级表的脱敏投影（与备份导出共用 model-config-secrets 里的同一份规则） */
function redactGlobalRow(table: string, row: Record<string, unknown>): Record<string, unknown> {
  if (table === 'modelSetting') return redactModelSettingRow(row);
  if (table === 'modelProfile') return redactModelProfileRow(row);
  return row;
}

// ---------- 保留期（长期运行的磁盘边界） ----------

/**
 * AUTO 快照保留窗口（份/租户）。
 *
 * 为什么必须有窗口：自动快照是「破坏性操作前的整租户底」，全部快照表（含 1.3.2 补齐的 5 张）全量 JSON，
 * 实测平均每份 10.7KB。破坏性操作越多、租户数据越大，快照总量呈**平方级**增长
 * （实测备份里 changeSnapshot 占 76.6%、80MB/7525 份），而自动底几乎从不被读 ——
 * 误删之后人来还原，用的都是最近那一份，更早的自动底是纯占位。
 *
 * 为什么是 20：够覆盖「Agent 一串操作里连续误删多次」的常见场景（20 份 ≈ 214KB，可控），
 * 又不会无限长。手动打的底（MANUAL）**不在窗口内** —— 那是用户自己留的，
 * 系统无权替他决定过期（可能存的是「上线前」这种要长期保留的版本）。
 */
export const AUTO_SNAPSHOT_KEEP = 20;

/**
 * 审计日志保留期（天）。
 *
 * 审计是只增的流水：每个写请求一行，实测单行约 513 字节。
 * 保留 90 天够回溯一个季度的事故（出险时第一动作就是查「谁动过」），
 * 再往前的价值急剧下降，而磁盘占用是线性增长的。
 */
export const AUDIT_LOG_RETENTION_DAYS = 90;

/** 单批删除条数上限：IN 列表不能无限长（PG 参数上限），一批一批删 */
const PURGE_BATCH = 500;

/** 单次清理最多跑几轮：历史积压（如首次修复前的 7000+ 份）要摊到多次请求里，别把单个请求拖死 */
const MAX_PURGE_ROUNDS = 20;

/**
 * lastUsedAt 的写入去重窗口（毫秒）。
 *
 * 取 5 分钟：lastUsedAt 只是观测数据（「这枚 Key 最近还在用吗」），
 * 5 分钟的精度完全够用；写入量从「每请求一次」降到「每 Key 每 5 分钟一次」。
 */
const APIKEY_LAST_USED_INTERVAL_MS = 5 * 60_000;

/**
 * 纯函数：从一批快照行里挑出**超出保留窗口、应当删除**的 AUTO 快照 id。
 *
 * 语义（测试就按这三条断言）：
 *   1. 只认 AUTO —— MANUAL 是用户手动留的底，**永不自动删**
 *   2. 窗口 = 最近 keep 份 AUTO；超出的最旧的先走
 *   3. 只看传入的这些行（调用方负责只取「最新的若干份」，别把整表拉进内存）
 *
 * 抽成纯函数是为了能单独证伪：窗口边界、MANUAL 保护、乱序输入都要能测。
 */
export function selectExpiredAutoSnapshotIds(
  rows: ReadonlyArray<{ id: string; trigger: string; createdAt: Date | string }>,
  keep: number,
): string[] {
  if (keep < 0) return [];
  const auto = rows
    .filter((r) => r.trigger === 'AUTO')
    // 按创建时间倒序；同刻保持入参顺序 —— 调用方是按 (createdAt desc, id desc) 取的，
    // 稳定排序会把同刻的 id 倒序也带过来，与 DB 的窗口判定保持一致
    .map((r) => ({ id: r.id, t: new Date(r.createdAt).getTime() }))
    .sort((a, b) => b.t - a.t)
    .slice(keep);
  return auto.map((r) => r.id);
}

/** 纯函数：审计保留期的截止时刻 —— 比它早的审计记录算过期。 */
export function auditRetentionCutoff(
  now: Date | number = Date.now(),
  retentionDays: number = AUDIT_LOG_RETENTION_DAYS,
): Date {
  return new Date(new Date(now).getTime() - retentionDays * 86_400_000);
}

/** 纯函数：这条审计记录是否已过保留期。 */
export function isAuditLogExpired(
  createdAt: Date | string,
  now: Date | number = Date.now(),
  retentionDays: number = AUDIT_LOG_RETENTION_DAYS,
): boolean {
  return new Date(createdAt).getTime() < auditRetentionCutoff(now, retentionDays).getTime();
}

const CAPABILITY_NOTE = [
  '快照与还原只作用于**数据库行**。',
  '已经扣掉的额度（模型调用费）、已由外部 API 生成的图片/视频、已发出的通知**撤不回**。',
  '产物删除已改为软删（行打标、文件保留），快照还原能连同文件一起恢复；'
    + '真正不可回滚的是 POST /api/admin/storage/cleanup —— 它物理删除文件。',
  '破坏性操作前系统会自动打 auto 快照，误删可以用 POST /api/agent/snapshots/{id}/restore 还原到操作前。',
].join('\n');

/**
 * 「已读到内存、但还没落库」的一份整租户快照（1.3.12，见 collectSnapshot）。
 * 存在的意义：破坏性请求要先读数据、后判成败，失败就不该在库里留副本。
 */
export interface SnapshotPayload {
  data: Record<string, unknown[]>;
  counts: Record<string, number>;
  sizeBytes: number;
}

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  // ---------- 服务账号 ----------

  /** 建一个只能经 API Key 使用的机器账号：无可用密码，权限完全由所选角色的 RBAC 决定 */
  async createServiceAccount(
    tenantId: string,
    name: string,
    roleKey: string,
    actorId?: string,
  ): Promise<{
    id: string;
    name: string;
    roleKey: string;
    phone: string;
    note: string;
  }> {
    const role = await this.resolveRole(tenantId, roleKey);
    // 平台级角色（super_admin）只能由持平台级角色的人发出去。
    //
    // roleKey 可以填任意系统角色名，填 super_admin 就会建出一个平台级机器账号，
    // 它的 API Key 能调平台级接口 —— 持「成员管理」权限的角色不该有这个能力。
    // （与 team.service 建成员那道闸门同一件事。）
    if (actorId) await this.assertRoleAssignable(tenantId, role.id, actorId);

    // 手机号位用 svc_ 前缀的 uuid：登录接口只接受手机号格式，因此这个账号天然登不进来
    const phone = `svc_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const user = await this.prisma.user.create({
      data: {
        phone,
        // 存一个随机不可登录的哈希：argon2 校验永远失败，账号只能走 API Key
        passwordHash: `svc:${randomBytes(32).toString('hex')}`,
        displayName: name,
        isServiceAccount: true,
      },
    });
    await this.prisma.membership.create({ data: { userId: user.id, tenantId, roleId: role.id } });
    return {
      id: user.id,
      name,
      roleKey,
      phone,
      note: '该账号没有可用密码，只能通过 API Key 访问；请把 Key 存在安全的地方，平台不再二次展示。',
    };
  }

  /** 取这枚 Key 归属的租户，供 TenantGuard 做跨租户拦截 */
  async keyTenant(id: string): Promise<string | null> {
    const key = await this.prisma.apiKey.findUnique({ where: { id }, select: { tenantId: true } });
    return key?.tenantId ?? null;
  }

  /** 系统模板用可读 key、自定义角色用 uuid —— 与团队成员分配角色同一套解析规则 */
  /**
   * 平台级角色（Role.scope = PLATFORM）只能由持平台级角色的人分配。
   *
   * 租户级角色不看 scope：租户管理员手里的权限已经覆盖了全部 action，
   * 再按 action 比一遍只是重复判断。
   */
  private async assertRoleAssignable(tenantId: string, roleId: string, actorId: string): Promise<void> {
    const role = await this.prisma.role.findUnique({ where: { id: roleId }, select: { scope: true, key: true } });
    if (role?.scope !== 'PLATFORM') return;
    const memberships = await this.prisma.membership.findMany({
      where: { tenantId, userId: actorId },
      select: { role: { select: { scope: true } } },
    });
    if (!memberships.some((m) => m.role.scope === 'PLATFORM')) {
      throw new ForbiddenException(
        `PRIVILEGE_ESCALATION: 平台级角色（${role.key}）只能由平台级管理员分配`,
      );
    }
  }

  private async resolveRole(tenantId: string, keyOrId: string): Promise<{ id: string; key: string }> {
    const role = /^[0-9a-f-]{36}$/i.test(keyOrId)
      ? await this.prisma.role.findFirst({ where: { id: keyOrId, tenantId, isSystem: false } })
      : await this.prisma.role.findFirst({ where: { key: keyOrId, isSystem: true } });
    if (!role) throw new BadRequestException(`ROLE_NOT_FOUND: ${keyOrId}`);
    return role;
  }

  async listServiceAccounts(tenantId: string): Promise<{ id: string; name: string; roleKey: string; phone: string; keys: number }[]> {
    const users = await this.prisma.user.findMany({
      where: { isServiceAccount: true, memberships: { some: { tenantId } } },
      include: { memberships: { where: { tenantId }, include: { role: true } } },
    });
    return users.map((u) => ({
      id: u.id,
      name: u.displayName,
      roleKey: u.memberships[0]?.role.key ?? 'unknown',
      phone: u.phone,
      keys: 0,
    }));
  }

  // ---------- API Key ----------

  /**
   * 签发 API Key。
   *
   * 凭证本身就是一枚用 JWT_SECRET 签名的 JWT，payload 带 `ak`=本行 id。
   * 这样做的两个好处：① 库里**不存任何密钥材料**，即使数据库整体泄露也推不出可用凭证；
   * ② 复用现成的 JWT 校验链路，20 多个控制器一行都不用改。
   * 吊销 = 打 revokedAt，与「改密让旧 token 全失效」同一条机制。
   */
  async createApiKey(
    tenantId: string,
    userId: string,
    name: string,
    ttlDays: number,
  ): Promise<{ id: string; name: string; prefix: string; expiresAt: string; token: string; note: string }> {
    const id = randomUUID();
    const expiresAt = new Date(Date.now() + ttlDays * 86_400_000);
    const token = await this.jwt.signAsync({ sub: userId, ak: id, tv: 0, svc: true }, { expiresIn: `${ttlDays}d` });
    const prefix = `ak_${token.slice(0, 12)}`;
    await this.prisma.apiKey.create({ data: { id, tenantId, userId, name, prefix, expiresAt } });
    return {
      id,
      name,
      prefix,
      expiresAt: expiresAt.toISOString(),
      token,
      note: '这是唯一一次返回完整 Key 的机会，平台只保留可吊销的记录、不保存密钥材料。请立即保存。',
    };
  }

  async listApiKeys(tenantId: string): Promise<{
    id: string; name: string; prefix: string; revoked: boolean; lastUsedAt: string | null; expiresAt: string | null; createdAt: string;
  }[]> {
    const keys = await this.prisma.apiKey.findMany({
      where: { tenantId },
      select: { id: true, name: true, prefix: true, revokedAt: true, lastUsedAt: true, expiresAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
    return keys.map((k) => ({
      id: k.id,
      name: k.name,
      prefix: k.prefix,
      revoked: k.revokedAt !== null,
      lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
      expiresAt: k.expiresAt?.toISOString() ?? null,
      createdAt: k.createdAt.toISOString(),
    }));
  }

  async revokeApiKey(tenantId: string, id: string): Promise<{ ok: true; id: string }> {
    const key = await this.prisma.apiKey.findFirst({ where: { id, tenantId } });
    if (!key) throw new NotFoundException('API_KEY_NOT_FOUND');
    await this.prisma.apiKey.update({ where: { id }, data: { revokedAt: new Date() } });
    return { ok: true, id };
  }

  /** JWT 校验链路调用：确认这枚 Key 仍然有效，并顺手记 lastUsedAt。
   *  跨租户校验不在这里做 —— validate() 拿不到请求，交给 TenantGuard 用 apiKeyTenantId 判。 */
  async verifyApiKey(id: string): Promise<boolean> {
    const key = await this.prisma.apiKey.findUnique({ where: { id } });
    if (!key) return false;
    if (key.revokedAt) return false;
    if (key.expiresAt && key.expiresAt.getTime() < Date.now()) return false;
    // lastUsedAt 是观测数据，写失败不能影响鉴权结论。
    //
    // 为什么必须去重（这是「长期运行不持续擦写硬盘」的一条主线）：
    // 原来这里是**每个**带 Key 的请求都 UPDATE 同一行。Agent 每调一次接口就写一次，
    // PG 的 HOT 更新会在同一页不断累积死元组，只能靠 VACUUM 回收 ——
    // 一天几万次调用就是几万次纯写，还把 autovacuum 拖起来持续擦盘。
    //
    // 为什么用条件 UPDATE（updateMany + where）而不是「先读 lastUsedAt 再决定写不写」：
    // 并发请求会同时读到同一个旧值，然后一起写 —— 惊群。条件更新让数据库自己判：
    // 只有「距上次写入已超过窗口」的那一次会真的改到行，并发里最多成功一个。
    const staleBefore = new Date(Date.now() - APIKEY_LAST_USED_INTERVAL_MS);
    void this.prisma.apiKey
      .updateMany({
        where: { id, OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: staleBefore } }] },
        data: { lastUsedAt: new Date() },
      })
      .catch(() => undefined);
    return true;
  }

  // ---------- 快照 ----------

  async createSnapshot(
    tenantId: string,
    actorId: string,
    label: string,
    trigger: 'MANUAL' | 'AUTO',
  ): Promise<{ id: string; label: string; counts: Record<string, number>; sizeBytes: number; createdAt: string; capabilityNote: string }> {
    return this.saveSnapshot(tenantId, actorId, label, trigger, await this.collectSnapshot(tenantId));
  }

  /**
   * 只**读取**整租户数据，不落库（1.3.12）。
   *
   * 拆出来是为了审计拦截器的自动快照：破坏性请求必须在**执行前**把数据读到手
   * （删完就读不到了），但请求可能被 400/409 挡回来 —— 那时什么都不该写进库。
   * 于是「先收集、成功后再落库」，失败请求不再凭空留下一份 14KB 的整租户副本。
   */
  async collectSnapshot(tenantId: string): Promise<SnapshotPayload> {
    const data: Record<string, unknown[]> = {};
    const counts: Record<string, number> = {};
    const db = this.prisma as unknown as Record<string, { findMany: (a?: unknown) => Promise<unknown[]> }>;

    // 先取一遍父表，scope=child 的表要用父行 id 圈定范围
    for (const spec of SNAPSHOT_TABLES) {
      if (spec.scope !== 'direct') continue;
      const rows = (await db[spec.table].findMany({ where: { tenantId } })) as Record<string, unknown>[];
      data[spec.table] = rows;
      counts[spec.table] = rows.length;
    }
    // 部署级表：行上没有租户维度，全量取（量很小：模型配置几条、配置档几份）。
    // 模型配置必须走脱敏投影：整行落快照会把明文 apiKey 写进 ChangeSnapshot.data，
    // 快照又能被任何能还原的成员读出来 —— 这是密钥泄漏，不是「方便还原」。
    for (const spec of SNAPSHOT_TABLES) {
      if (spec.scope !== 'global') continue;
      const rows = (await db[spec.table].findMany()) as Record<string, unknown>[];
      data[spec.table] = rows.map((row) => redactGlobalRow(spec.table, row));
      counts[spec.table] = rows.length;
    }
    for (const spec of SNAPSHOT_TABLES) {
      if (spec.scope !== 'child' || !spec.parent || !spec.fk) continue;
      const parentRows = data[spec.parent] as Record<string, unknown>[] | undefined;
      const ids = (parentRows ?? []).map((r) => String(r.id));
      // 父表为空说明这批子行一条都不该存在；直接记空数组，
      // 不能用 notIn:[] 去查（Prisma 会当成无条件，全表扫）
      const rows = ids.length === 0 ? [] : ((await db[spec.table].findMany({ where: { [spec.fk!]: { in: ids } } })) as Record<string, unknown>[]);
      data[spec.table] = rows;
      counts[spec.table] = rows.length;
    }

    return { data, counts, sizeBytes: JSON.stringify(data).length };
  }

  /** 把 collectSnapshot 收集到的那一份落库（并清理超窗口的 AUTO 快照） */
  async saveSnapshot(
    tenantId: string,
    actorId: string,
    label: string,
    trigger: 'MANUAL' | 'AUTO',
    payload: SnapshotPayload,
  ): Promise<{ id: string; label: string; counts: Record<string, number>; sizeBytes: number; createdAt: string; capabilityNote: string }> {
    const row = await this.prisma.changeSnapshot.create({
      data: {
        tenantId, actorId, label, trigger,
        data: payload.data as never, counts: payload.counts as never, sizeBytes: payload.sizeBytes,
      },
      select: { id: true, label: true, counts: true, sizeBytes: true, createdAt: true },
    });
    // 建完再清：窗口才始终有界。反过来（先删后加）会在某次创建前把窗口删光，
    // 那一刻恰好没有底可回滚 —— 顺序不能反。
    // 清理失败**不影响**这次快照：它已经落库了，是回滚的底，必须保住；
    // 清理只是 housekeeping，失败下轮再来。
    try {
      const purged = await this.purgeExpiredAutoSnapshots(tenantId);
      if (purged > 0) {
        this.logger.log(`AUTO 快照超出保留窗口，已清理 ${purged} 份 tenant=${tenantId} 窗口=${AUTO_SNAPSHOT_KEEP}`);
      }
    } catch (e) {
      this.logger.warn(`AUTO 快照清理失败（不影响本次快照）tenant=${tenantId}: ${String(e)}`);
    }
    return {
      id: row.id,
      label: row.label,
      counts: row.counts as unknown as Record<string, number>,
      sizeBytes: row.sizeBytes,
      createdAt: row.createdAt.toISOString(),
      capabilityNote: CAPABILITY_NOTE,
    };
  }

  /**
   * 清掉该租户**超出保留窗口**的 AUTO 快照。
   *
   * 为什么挂在「创建快照之后」而不是定时器：
   *   - 定时器要额外的生命周期管理（进程重启就不跑了、多实例还得防重入），
   *     而快照本来就只在破坏性操作时产生 —— 创建点就是最自然、最可靠的触发点
   *   - 窗口是按租户算的，挂在创建路径上天然只清自己的租户，不存在跨租户误删
   *
   * 分批删：IN 列表不能无限长（PG 参数上限），一批 PURGE_BATCH 条，最多跑
   * MAX_PURGE_ROUNDS 轮。稳态下（每次只多出一份）就是「查 21 行 + 删 1 行」。
   */
  async purgeExpiredAutoSnapshots(tenantId: string): Promise<number> {
    let removed = 0;
    for (let round = 0; round < MAX_PURGE_ROUNDS; round += 1) {
      const rows = await this.prisma.changeSnapshot.findMany({
        where: { tenantId, trigger: 'AUTO' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: AUTO_SNAPSHOT_KEEP + PURGE_BATCH,
        // 只取三列：data 是整租户 JSON，拉进内存就是自己制造内存尖峰
        select: { id: true, trigger: true, createdAt: true },
      });
      const expired = selectExpiredAutoSnapshotIds(rows, AUTO_SNAPSHOT_KEEP);
      if (expired.length === 0) break;
      // where 里再带一次 tenantId + trigger：AUTO —— 就算上面的选择逻辑出 bug，
      // 也**删不到别的租户**、**删不到 MANUAL**（SQL 层的双保险）
      const res = await this.prisma.changeSnapshot.deleteMany({
        where: { id: { in: expired }, tenantId, trigger: 'AUTO' },
      });
      removed += res.count;
      // 这一批没删满 → 后面已经没有更多积压，不用再查
      if (expired.length < PURGE_BATCH) break;
    }
    return removed;
  }

  /**
   * 清掉过期的审计日志（保留期 AUDIT_LOG_RETENTION_DAYS 天）。
   *
   * 按租户隔离：只删**本租户**的过期审计，外加「不属于任何租户」的系统级审计
   * （tenantId 为空的那种：请求没带租户上下文时记的）。
   * 别的租户的审计一律不动 —— 租户 A 的请求不该顺手清掉租户 B 的记录。
   *
   * 触发频率不在这里定（见 audit.interceptor.ts 的 AUDIT_PURGE_EVERY）：
   * 每个写请求都跑一次全表 DELETE 才是新的写放大，治日志反而在制造日志。
   */
  async purgeExpiredAuditLogs(tenantId: string): Promise<number> {
    const cutoff = auditRetentionCutoff();
    const own = await this.prisma.auditLog.deleteMany({ where: { tenantId, createdAt: { lt: cutoff } } });
    const system = await this.prisma.auditLog.deleteMany({ where: { tenantId: null, createdAt: { lt: cutoff } } });
    return own.count + system.count;
  }

  async listSnapshots(tenantId: string, limit = 20): Promise<{
    id: string; label: string; trigger: string; counts: Record<string, number>; sizeBytes: number;
    restoredAt: string | null; createdAt: string; prefix: string;
  }[]> {
    const rows = await this.prisma.changeSnapshot.findMany({
      where: { tenantId },
      select: { id: true, label: true, trigger: true, counts: true, sizeBytes: true, restoredAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows.map((r) => ({
      id: r.id,
      label: r.label,
      trigger: r.trigger,
      counts: r.counts as unknown as Record<string, number>,
      sizeBytes: r.sizeBytes,
      restoredAt: r.restoredAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      // 还原时要用它做二次确认，省得 Agent 手滑调错快照
      prefix: r.id.slice(0, 8),
    }));
  }

  /**
   * 还原到指定快照。
   *
   * 采用「按 id upsert 回来 + 删掉快照里没有的行」，而不是「整表清空再插」：
   *   - 子表 upsert 时父行已存在，外键不会断
   *   - 只碰本租户的行，其他租户不受影响
   *
   * **整段在一个事务里**：逐行 upsert + 逐表 deleteMany 若中途失败，
   * 会留下「写了一半、删了一半」的混合态 —— 那比还原失败更难收拾。
   * 事务超时给足（默认 5s 对整租户还原远远不够）。
   */
  async restoreSnapshot(
    tenantId: string,
    id: string,
    confirm: string,
    dropNewer: boolean,
  ): Promise<{
    /** 只有 failures 为空才是完整回滚；有缺表/冲突时是 false，调用方别只看这个字段就以为成功了 */
    ok: boolean;
    restored: Record<string, number>;
    removed: Record<string, number>;
    /** 单行还原失败明细（唯一约束冲突等）：不让整次还原 500，但要如实说明哪条没回去 */
    failures: { table: string; key: string; reason: string }[];
    warning: string;
  }> {
    const snap = await this.prisma.changeSnapshot.findFirst({ where: { id, tenantId } });
    if (!snap) throw new NotFoundException('SNAPSHOT_NOT_FOUND');
    if (confirm !== id.slice(0, 8)) {
      throw new BadRequestException(
        `CONFIRM_MISMATCH：还原 ${snap.label} 需要 confirm="${id.slice(0, 8)}"（快照 id 前 8 位），收到的是 "${confirm}"`,
      );
    }
    if (snap.restoredAt) {
      throw new BadRequestException(`SNAPSHOT_ALREADY_RESTORED：该快照已于 ${snap.restoredAt.toISOString()} 还原过一次；同一份数据不要反复还原，改用新建快照 + 精确回滚`);
    }

    const data = snap.data as unknown as Record<string, Record<string, unknown>[]>;
    const restored: Record<string, number> = {};
    const removed: Record<string, number> = {};

    const direct = SNAPSHOT_TABLES.filter((t) => t.scope === 'direct');
    const children = SNAPSHOT_TABLES.filter((t) => t.scope === 'child');
    // 部署级表：只写回快照里的行，不参与「删掉快照之后新增的行」——
    // 那些行可能正被别的租户使用，一个租户的还原不该波及别人。
    const global = SNAPSHOT_TABLES.filter((t) => t.scope === 'global');
    /**
     * 快照行的唯一键。
     *
     * - rolePermission：复合主键（roleId + permissionId）
     * - modelSetting / modelProfile：`scope` / `name` 才是业务唯一键，id 不参与语义。
     *   按 id upsert 会漏掉「删掉 → 重存」后 id 变了但 scope 相同的行，
     *   直接撞 `scope` / `name` 唯一约束（P2002），整次还原 500。
     * - 其余：id
     */
    const rowKey = (table: string, row: Record<string, unknown>): Record<string, unknown> => {
      if (table === 'rolePermission') {
        return { roleId_permissionId: { roleId: row.roleId, permissionId: row.permissionId } };
      }
      if (table === 'modelSetting') return { scope: row.scope as string };
      if (table === 'modelProfile') return { name: row.name as string };
      return { id: row.id as string };
    };
    /** 逐行失败明细：单行冲突不该让整次还原 500，记下来让调用方知道哪条没回去 */
    const failures: { table: string; key: string; reason: string }[] = [];

    // 整段还原放进一个事务：要么全成，要么全不成
    await this.prisma.$transaction(
      async (tx) => {
        const db = tx as unknown as Record<string, {
          upsert: (a: unknown) => Promise<unknown>;
          deleteMany: (a: unknown) => Promise<{ count: number }>;
          findMany: (a: unknown) => Promise<Record<string, unknown>[]>;
          findUnique: (a: unknown) => Promise<Record<string, unknown> | null>;
          update: (a: unknown) => Promise<unknown>;
          updateMany: (a: unknown) => Promise<{ count: number }>;
          create: (a: unknown) => Promise<unknown>;
        }>;
        const raw = tx as unknown as { $executeRawUnsafe: (sql: string) => Promise<unknown> };

        // 部署级表的还原：按业务唯一键（scope / name）对齐并与库里现有值合并。
        // 实现在 model-config-secrets 里，与备份恢复共用一份 —— 避免「修一处漏一处」。
        const restoreGlobal = (table: string, row: Record<string, unknown>): Promise<void> =>
          restoreModelConfigRow(db as unknown as ModelConfigWriter, table as 'modelSetting' | 'modelProfile', row);

        // 先按「父表在前」写回，保证子表 upsert 时父行已经存在。
        // role 要提到成员关系之前：成员关系引用 roleId，自定义角色若在快照里、
        // 恢复时晚于成员关系写入，就会撞外键。
        const roleFirst = direct.filter((t) => t.table === 'role');
        const writeOrder = [...roleFirst, ...direct.filter((t) => t.table !== 'role'), ...children, ...global];
        for (const spec of writeOrder) {
          const rows = data[spec.table];
          // 「快照里没有这张表」≠「这张表是空的」：
          // 1.3.1 及更早的快照不含 role/rolePermission/planPageImage，
          // 当成空表处理会把本租户的自定义角色连授权一起删光（还可能撞 Membership 外键）。
          // 缺表就跳过 upsert 与 dropNewer，并在 failures 里留一条，让调用方知道这次不是完整回滚。
          if (!Array.isArray(rows)) {
            failures.push({ table: spec.table, key: '-', reason: 'SNAPSHOT_TABLE_MISSING' });
            restored[spec.table] = 0;
            continue;
          }
          const model = db[spec.table];
          let okRows = 0;
          for (let i = 0; i < rows.length; i += 1) {
            const row = rows[i] as Record<string, unknown>;
            const keyText = failureKey(spec.table, row);
            const sp = `sp_${spec.table}_${i}`;
            // 逐行 savepoint：某一行撞唯一约束只回滚这一行，记进 failures，
            // 不能让整次还原抛 500 —— 那样「五张表进快照」等于白加。
            await raw.$executeRawUnsafe(`SAVEPOINT ${sp}`);
            try {
              if (spec.table === 'modelSetting' || spec.table === 'modelProfile') {
                await restoreGlobal(spec.table, row);
              } else {
                await model.upsert({ where: rowKey(spec.table, row), create: row, update: row });
              }
              await raw.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
              okRows += 1;
            } catch (e) {
              await raw.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${sp}`);
              await raw.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
              failures.push({ table: spec.table, key: keyText, reason: String((e as Error).message ?? e).slice(0, 160) });
            }
          }
          restored[spec.table] = okRows;
        }

        // 再删掉「快照之后才出现」的行。子表先删，否则父表删除会被外键挡住。
        if (dropNewer) {
          // rolePermission 必须单独处理：它没有 id，且「父行 id 判删」在这里是错的 ——
          // 角色 R 在快照里也存在，R 会被 keep 排除，于是快照之后**新加的授权**永远删不掉，
          // 还原后权限比快照还多（等于还原没还原干净）。
          // 正确做法是按 (roleId, permissionId) 键集合比对，删掉快照里没有的组合。
          const tenantRoles = await db.role.findMany({ where: { tenantId }, select: { id: true } });
          const tenantRoleIds = tenantRoles.map((r) => String(r.id));
          // 旧快照没有 rolePermission 表：不能当成「一条授权都没有」去清空，
          // 那等于把自定义角色的权限删光。缺表就整块跳过（write 阶段已记 SNAPSHOT_TABLE_MISSING）。
          if (!Array.isArray(data.rolePermission) || tenantRoleIds.length === 0) {
            removed.rolePermission = 0;
          } else {
            const keepGrants = new Set(data.rolePermission.map((r) => `${String(r.roleId)}:${String(r.permissionId)}`));
            const currentGrants = await db.rolePermission.findMany({
              where: { roleId: { in: tenantRoleIds } },
              select: { roleId: true, permissionId: true },
            });
            const extra = currentGrants.filter((g) => !keepGrants.has(`${String(g.roleId)}:${String(g.permissionId)}`));
            if (extra.length === 0) {
              removed.rolePermission = 0;
            } else {
              const res = await db.rolePermission.deleteMany({
                where: { OR: extra.map((g) => ({ roleId: g.roleId, permissionId: g.permissionId })) },
              });
              removed.rolePermission = res.count;
            }
          }
          for (const spec of [...children, ...direct]) {
            // 已经在上面按复合键处理过，跳过通用的「按父行 id」分支
            if (spec.table === 'rolePermission') continue;
            if (spec.scope === 'direct') {
              // 快照里没有这张表就什么都不删（旧快照兼容）
              if (!Array.isArray(data[spec.table])) continue;
              const keep = data[spec.table].map((r) => String(r.id));
              const where = keep.length === 0 ? { tenantId } : { tenantId, id: { notIn: keep } };
              const res = await db[spec.table].deleteMany({ where });
              removed[spec.table] = res.count;
            } else if (spec.fk) {
              // 子表（extractedField / extractionDeficiency / reviewConfirmation / orderNote）
              // **行上没有 tenantId**，只有指向父行的外键。
              // 直接按 `notIn(快照里的父行)` 删 = 把**别的租户**挂在别的父行上的子行也删了。
              // 所以先把「本租户当前的父行 id」查出来，删除条件取交集：
              //   fk ∈ 本租户当前父行 且 fk ∉ 快照里的父行
              // 别的租户的父行 id 不在本租户集合里，永远匹配不上。
              // 子表或父表在快照里缺失时，无法判断「哪些是新增的」，跳过删除
              if (!Array.isArray(data[spec.table]) || !Array.isArray(data[spec.parent!])) continue;
              const parentModel = db[spec.parent!];
              const currentParents = await parentModel.findMany({ where: { tenantId }, select: { id: true } });
              const currentIds = currentParents.map((r) => String(r.id));
              if (currentIds.length === 0) {
                // 本租户当前没有父行 → 本租户不可能有子行（外键约束），一条都不用删
                removed[spec.table] = 0;
                continue;
              }
              const keep = data[spec.parent!].map((r) => String(r.id));
              // keep 为空 = 快照里根本没有这些父行 → 本租户现有的子行全是「快照之后才有的」，全删。
              // （原来的 `in: ['__none__']` 是条永远匹配不上的假条件，等于「新建父行的子行永远删不掉」）
              const where = keep.length === 0
                ? { [spec.fk!]: { in: currentIds } }
                : { [spec.fk!]: { notIn: keep, in: currentIds } };
              const res = await db[spec.table].deleteMany({ where });
              removed[spec.table] = res.count;
            }
          }
        }

        // 标记已还原也放在事务里：失败时不能留下「标记成已还原、内容却是半截」的快照
        await tx.changeSnapshot.update({ where: { id }, data: { restoredAt: new Date() } });
      },
      // 整租户还原要写很多行，默认 5s 的交互式事务超时远远不够
      { timeout: 300_000, maxWait: 15_000 },
    );

    this.logger.warn(`快照已还原 snapshot=${id} tenant=${tenantId} actor=${tenantId} removed=${JSON.stringify(removed)} failures=${failures.length}`);
    // failures 只加不改：老调用方忽略它即可；有失败行时由它说明「哪几条没回去、为什么」。
    // ok 必须由 failures 推导：否则 Agent 只读 ok 会把「三条没回去」当成完整回滚。
    const ok = failures.length === 0;
    const warning = ok
      ? CAPABILITY_NOTE
      : `${CAPABILITY_NOTE}\n本次还原不完整：${failures.length} 处未写回（见 failures，缺表为 SNAPSHOT_TABLE_MISSING）。`;
    return { ok, restored, removed, failures, warning };
  }
}