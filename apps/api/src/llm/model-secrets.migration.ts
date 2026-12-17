/**
 * 一次性启动迁移：把库里历史遗留的**明文**模型密钥加密成 `enc:v1:` 密文。
 *
 * 为什么放在启动时而不是单独的运维命令：
 * 升级动作越少越不容易漏。部署方升级的做法是「拉新镜像 → docker compose up -d」，
 * 多一步「记得跑迁移脚本」就多一次漏掉的机会，而漏掉的后果是库里继续躺着明文 Key。
 * 这个迁移是**幂等**的（已加密的行直接跳过），每次启动跑一遍的代价是两次全表扫描，
 * 表只有几行，可以忽略。
 *
 * 没有配置 SECRETS_KEY 时**什么都不做**并告警：老部署不该因为少一个变量就起不来，
 * 但也不能让人误以为「已经加密了」。
 */
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.module.js';
import { SECRET_FIELDS, encryptSecret, isEncryptedSecret, secretsKeyConfigured } from '../common/secrets.js';

export interface SecretsMigrationCount {
  /** 被加密的 ModelSetting 行数 */
  settings: number;
  /** 被加密的 ModelProfile 行数 */
  profiles: number;
}

/** 把一条配置对象里的明文密钥加密；返回 [新对象, 是否有改动] */
function encryptRowConfig(config: unknown): [Record<string, unknown>, boolean] {
  const out: Record<string, unknown> = { ...((config ?? {}) as Record<string, unknown>) };
  let changed = false;
  for (const field of SECRET_FIELDS) {
    const value = out[field];
    if (typeof value === 'string' && value && !isEncryptedSecret(value)) {
      out[field] = encryptSecret(value);
      changed = true;
    }
  }
  return [out, changed];
}

/**
 * 全量扫描两张表并就地加密。
 * 导出成纯函数形式是为了让 smoke 门禁能直接调用它验证幂等性，不必真去重启服务。
 */
export async function encryptStoredModelSecrets(prisma: PrismaService): Promise<SecretsMigrationCount> {
  let settings = 0;
  let profiles = 0;

  const settingRows = await prisma.modelSetting.findMany();
  for (const row of settingRows) {
    const [config, changed] = encryptRowConfig(row.config);
    if (!changed) continue;
    await prisma.modelSetting.update({ where: { scope: row.scope }, data: { config: config as object } });
    settings += 1;
  }

  const profileRows = await prisma.modelProfile.findMany();
  for (const row of profileRows) {
    const scopes = (row.scopes ?? {}) as Record<string, unknown>;
    const next: Record<string, unknown> = {};
    let changed = false;
    for (const [scope, cfg] of Object.entries(scopes)) {
      const [encrypted, touched] = encryptRowConfig(cfg);
      next[scope] = encrypted;
      if (touched) changed = true;
    }
    if (!changed) continue;
    await prisma.modelProfile.update({ where: { id: row.id }, data: { scopes: next as object } });
    profiles += 1;
  }

  return { settings, profiles };
}

@Injectable()
export class ModelSecretsMigrationService implements OnModuleInit {
  private readonly logger = new Logger('ModelSecrets');

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    if (!secretsKeyConfigured()) {
      this.logger.warn('未配置 SECRETS_KEY：跳过模型密钥加密迁移（密钥仍为明文存储）。生产部署请设置 SECRETS_KEY 后重启。');
      return;
    }
    try {
      const { settings, profiles } = await encryptStoredModelSecrets(this.prisma);
      // 只打条数，绝不打密钥本身
      if (settings || profiles) {
        this.logger.log(`模型密钥加密迁移完成：ModelSetting ${settings} 行 / ModelProfile ${profiles} 行已转密文`);
      }
    } catch (e) {
      // 迁移失败不该让服务起不来（登录、方案、报价都不依赖它）；
      // 但要留一条明确的错误，别让它悄悄停在「一半明文一半密文」的状态上没人知道
      this.logger.error(`模型密钥加密迁移失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
