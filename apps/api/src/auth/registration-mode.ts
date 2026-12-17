/**
 * 注册开关（`REGISTRATION_MODE`）。
 *
 * 为什么默认必须是 closed：这是一套**自部署**系统，装完只有种子管理员一个账号，
 * 正常用法是「管理员在团队页给员工建号」。而 `/api/auth/register` 是公开端点，
 * 一旦部署在公网且保持开启，任何人都能自助开一个租户、拿走一份默认额度，
 * 并往你的库里写数据。默认放开等于默认把门开着。
 *
 * 三种模式：
 *   - closed（默认）：注册接口一律 403，只保留管理员建号（`POST /api/team/members`）与种子管理员
 *   - invite：必须带邀请码（`REGISTRATION_INVITE_CODE`），码不对 403；
 *             用于「给客户发一个码让他自己注册」这种临时放行
 *   - open：谁都能注册（老行为，适合本地开发或内部试用）
 *
 * 邀请码比对用**定长摘要 + timingSafeEqual**：直接 `===` 会在第一个不同字符处返回，
 * 响应时间的差异可以被用来逐位猜码。虽然这里限流已经兜底，但没必要留这个口子。
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';

export type RegistrationMode = 'closed' | 'invite' | 'open';

/** 当前生效的注册模式；非法/缺省一律按 closed 处理（宁严不宽） */
export function registrationMode(): RegistrationMode {
  const raw = (process.env.REGISTRATION_MODE ?? '').trim().toLowerCase();
  return raw === 'open' || raw === 'invite' ? raw : 'closed';
}

/** 邀请码是否匹配（未配置邀请码时视为「不存在可用邀请码」，一律不匹配） */
export function inviteCodeMatches(input: string | undefined): boolean {
  const expected = (process.env.REGISTRATION_INVITE_CODE ?? '').trim();
  const given = (input ?? '').trim();
  if (!expected || !given) return false;
  // 先各自摘要成 32 字节再比：长度不同也不会让 timingSafeEqual 抛错，也不泄漏长度
  const a = createHash('sha256').update(given, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b);
}

/**
 * 注册前置闸门：不通过直接 403。
 *
 * 错误码分开给（REGISTRATION_CLOSED / REGISTRATION_INVITE_CODE_INVALID）：
 * 前端要据此决定是「提示联系管理员」还是「提示邀请码填错」，
 * 两者混成一个 403 等于让用户自己猜。
 */
export function assertRegistrationAllowed(inviteCode?: string): void {
  const mode = registrationMode();
  if (mode === 'open') return;
  if (mode === 'closed') throw new ForbiddenException('REGISTRATION_CLOSED');
  if (!inviteCodeMatches(inviteCode)) throw new ForbiddenException('REGISTRATION_INVITE_CODE_INVALID');
}
