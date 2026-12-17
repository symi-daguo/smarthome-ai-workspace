/**
 * 模型密钥的静态加密（AES-256-GCM，Node 原生 crypto，零新增依赖）。
 *
 * 为什么要有它：`ModelSetting.config.apiKey` 与 `ModelProfile.scopes[scope].apiKey`
 * 原先以**明文**落库。一旦库被拿走（备份文件、误共享的 pg_dump、运维拷走的卷），
 * 模型 Key 就等于直接泄露 —— 而这把 Key 是客户自己付费的账号，泄露的代价不由我们承担。
 * 加密后同样的泄露只拿到密文，缺 `SECRETS_KEY` 解不开。
 *
 * 格式：`enc:v1:<iv b64>:<tag b64>:<密文 b64>`
 *   - 前缀是版本标记，将来换算法（v2）可以按行判断，不必整表迁移
 *   - 没有前缀的一律按**旧明文**处理（兼容升级前写进去的行）
 *
 * `SECRETS_KEY` 的用法：任意长随机串（建议 `openssl rand -hex 32`），
 * 经 SHA-256 派生成 32 字节密钥。**改了它，已加密的行就解不开了**（等于要求重新填 Key），
 * 所以它必须像 JWT_SECRET 一样稳定保存。
 *
 * 未配置 `SECRETS_KEY` 时**不加密也不报错**，只告警一次：老部署升级上来不能因为
 * 少一个变量就起不来。要真正落地加密，部署时必须显式设置它。
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/** 密文前缀（版本化，便于将来换算法） */
export const SECRET_PREFIX = 'enc:v1:';

/** 需要加密的配置字段：模型 Key 与 ComfyUI 的 Key 是同一类凭据，必须一起处理 */
export const SECRET_FIELDS = ['apiKey', 'comfyApiKey'] as const;

let warnedMissingKey = false;
let warnedUndecryptable = false;

/** 是否已配置 SECRETS_KEY（部署方据此判断加密是否真的生效） */
export function secretsKeyConfigured(): boolean {
  return Boolean((process.env.SECRETS_KEY ?? '').trim());
}

function deriveKey(): Buffer | null {
  const raw = (process.env.SECRETS_KEY ?? '').trim();
  if (!raw) return null;
  // SHA-256 派生成固定 32 字节：SECRETS_KEY 允许任意长度，不必要求用户自己凑够 32 字节
  return createHash('sha256').update(raw, 'utf8').digest();
}

/** 是否已是本模块产出的密文 */
export function isEncryptedSecret(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith(SECRET_PREFIX);
}

/**
 * 加密一个密钥。
 * 未配置 SECRETS_KEY 时原样返回（保持升级前的明文行为，并由告警提示部署方去配）。
 */
export function encryptSecret(plain: string): string {
  const key = deriveKey();
  if (!key) {
    if (!warnedMissingKey) {
      warnedMissingKey = true;
      console.warn('[secrets] 未配置 SECRETS_KEY：模型密钥将以明文写入数据库。建议设置 SECRETS_KEY（openssl rand -hex 32）后重启。');
    }
    return plain;
  }
  // 已是密文就不再套一层：重复加密会让同一个值在不同行里有不同密文，迁移时无法判断是否已处理
  if (isEncryptedSecret(plain)) return plain;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${SECRET_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${body.toString('base64')}`;
}

/**
 * 解密一个密钥。
 *
 * 三种情况都返回字符串而不是抛异常 —— 这条链路在「读模型配置」的热路径上，
 * 抛异常会让整个配置页 500，反而看不到「哪一条坏了」：
 *   1. 无前缀 = 旧明文，原样返回（兼容升级前数据）
 *   2. 有前缀但没配 SECRETS_KEY = 解不开，返回空串并告警（表现为 keyConfigured=false，可行动）
 *   3. 密文损坏 / 被换过密钥 = 认证失败，返回空串并告警
 *
 * 注意：**日志与返回值里都不出现明文**，告警只说「解不开」，不说内容。
 */
export function decryptSecret(stored: string): string {
  if (!isEncryptedSecret(stored)) return stored;
  const key = deriveKey();
  if (!key) {
    if (!warnedUndecryptable) {
      warnedUndecryptable = true;
      console.warn('[secrets] 库中的模型密钥是密文，但未配置 SECRETS_KEY，无法解密：请在部署环境补上原来的 SECRETS_KEY 后重启。');
    }
    return '';
  }
  const parts = stored.slice(SECRET_PREFIX.length).split(':');
  if (parts.length !== 3) {
    console.warn('[secrets] 发现无法解析的密文（格式不符），按未配置处理');
    return '';
  }
  try {
    const [ivB64, tagB64, bodyB64] = parts;
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(bodyB64, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    // GCM 认证失败：密钥换了，或密文被改过。两者都不该把明文交出去
    console.warn('[secrets] 模型密钥解密失败（SECRETS_KEY 与写入时不一致，或密文损坏），按未配置处理');
    return '';
  }
}

/** 读出后解密配置对象里的密钥字段（不修改入参）；旧明文原样透传 */
export function decodeSecretFields<T extends Record<string, unknown>>(config: T): T {
  const out: Record<string, unknown> = { ...config };
  for (const field of SECRET_FIELDS) {
    const value = out[field];
    if (typeof value === 'string' && value) out[field] = decryptSecret(value);
  }
  return out as T;
}
