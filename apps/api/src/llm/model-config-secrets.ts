/**
 * 模型配置的脱敏投影（快照 / 备份共用）。
 *
 * 为什么必须有一处统一实现：`ModelSetting.config` 与 `ModelProfile.scopes` 里都有明文 `apiKey`，
 * 而快照（`ChangeSnapshot.data`）与备份导出都会整表落盘 —— 只要有一处漏了，
 * 密钥就会跟着 JSON 进数据库、进下载文件、进工单附件。
 * 所以这里的规则是「投影而不是整行」：只留判断配置状态必需的字段，`apiKey` 换成 `hasKey` 布尔。
 *
 * 还原时的取舍：快照里没有密钥，因此**还原不会把旧密钥写回去**（已删行恢复后需要重新填 Key）；
 * 行已存在时按字段合并，保留库里现有的密钥，绝不因为一次还原把线上 Key 抹成空。
 */

/** 写回运行时配置前去掉投影标记（hasKey 只属于快照/备份，不该落进真实 config） */
export function stripProjectionFields(config: unknown): Record<string, unknown> {
  const out = { ...((config ?? {}) as Record<string, unknown>) };
  delete out.hasKey;
  delete out.hasComfyKey;
  return out;
}

/**
 * 单个 scope 配置投影：去掉所有密钥，只标出「是否配过」。
 *
 * 必须同时处理 `comfyApiKey`：ComfyUI 的 Key 与对话模型 Key 是同一类凭据，
 * 只删 `apiKey` 等于「修了一半」，明文照样进快照与备份文件。
 */
export function redactScopeConfig(config: unknown): Record<string, unknown> {
  const rest = { ...((config ?? {}) as Record<string, unknown>) };
  const hadKey = Boolean(rest.apiKey);
  const hadComfyKey = Boolean(rest.comfyApiKey);
  delete rest.apiKey;
  delete rest.comfyApiKey;
  return { ...rest, hasKey: hadKey, hasComfyKey: hadComfyKey };
}

/** ModelSetting 行投影：scope 是唯一键，id 不参与业务语义，不落快照 */
export function redactModelSettingRow(row: Record<string, unknown>): Record<string, unknown> {
  return {
    scope: row.scope,
    config: redactScopeConfig(row.config),
    updated: row.updated,
  };
}

/** 还原模型配置需要的最小客户端（快照与备份共用） */
export interface ModelConfigWriter {
  modelSetting: {
    findUnique: (a: unknown) => Promise<Record<string, unknown> | null>;
    update: (a: unknown) => Promise<unknown>;
    create: (a: unknown) => Promise<unknown>;
  };
  modelProfile: {
    findUnique: (a: unknown) => Promise<Record<string, unknown> | null>;
    update: (a: unknown) => Promise<unknown>;
    updateMany: (a: unknown) => Promise<unknown>;
    create: (a: unknown) => Promise<unknown>;
  };
}

/**
 * 按业务唯一键（scope / name）写回一行模型配置。
 *
 * 与库里现有值**合并**而不是覆盖：投影里没有 apiKey，直接写回会把线上密钥抹成空。
 * 行不存在时按投影重建（Key 需重新填，快照/备份里本来就不该有密钥）。
 * 快照还原与备份恢复共用这一份，避免「修一处漏一处」。
 */
export async function restoreModelConfigRow(
  client: ModelConfigWriter,
  table: 'modelSetting' | 'modelProfile',
  row: Record<string, unknown>,
): Promise<void> {
  if (table === 'modelSetting') {
    const existing = await client.modelSetting.findUnique({ where: { scope: row.scope } });
    if (existing) {
      const merged = { ...((existing.config ?? {}) as Record<string, unknown>), ...stripProjectionFields(row.config) };
      await client.modelSetting.update({ where: { scope: row.scope }, data: { config: merged, updated: row.updated } });
    } else {
      await client.modelSetting.create({ data: { scope: row.scope, config: stripProjectionFields(row.config), updated: row.updated } });
    }
    return;
  }
  const existing = await client.modelProfile.findUnique({ where: { name: row.name } });
  const mergedScopes: Record<string, unknown> = { ...((existing?.scopes ?? {}) as Record<string, unknown>) };
  for (const [scope, cfg] of Object.entries((row.scopes ?? {}) as Record<string, unknown>)) {
    mergedScopes[scope] = { ...((mergedScopes[scope] ?? {}) as Record<string, unknown>), ...stripProjectionFields(cfg) };
  }
  // active 是全局单选：先关掉别人再写，避免还原出两个 active
  if (row.active) await client.modelProfile.updateMany({ where: { name: { not: row.name as string } }, data: { active: false } });
  if (existing) {
    await client.modelProfile.update({ where: { name: row.name }, data: { scopes: mergedScopes, active: Boolean(row.active), updated: row.updated } });
  } else {
    await client.modelProfile.create({ data: { name: row.name, scopes: mergedScopes, active: Boolean(row.active), updated: row.updated } });
  }
}

/** ModelProfile 行投影：name 是唯一键，按 scope 逐个脱敏 */
export function redactModelProfileRow(row: Record<string, unknown>): Record<string, unknown> {
  const scopes = (row.scopes ?? {}) as Record<string, unknown>;
  const redacted: Record<string, unknown> = {};
  for (const [scope, cfg] of Object.entries(scopes)) redacted[scope] = redactScopeConfig(cfg);
  return {
    name: row.name,
    scopes: redacted,
    active: row.active,
    updated: row.updated,
  };
}