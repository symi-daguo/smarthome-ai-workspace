#!/usr/bin/env node
/**
 * 判断本次发布是否签名 / 公证，并把 electron-builder 需要的两个参数一起算出来。
 *
 * 为什么不是 bash（1.6.8）：同一段判断脚本本地 3/3 通过，但在 macOS runner 上
 * 连续两个版本（v1.6.6 / v1.6.7）都是 0 秒 exit 1 —— 不能再赌 shell 的
 * `set -u` / env 注入行为。判空改成 `typeof === 'string' && trim()`，
 * 不存在、空串、只有空格三种情况一律按「没有」处理。
 *
 * 为什么还要输出 electron-builder 的两个开关（1.6.9）：
 * 没有证书的 runner 上，electron-builder 仍可能去钥匙串里「自动发现」签名身份，
 * 找不到就退出 —— 这是 v1.6.8 干跑里 macOS 打包 12 秒 exit 1 的头号嫌疑。
 * 结论必须由**一处**算出来再注入：
 *   csc_identity_auto_discovery  关闭自动发现（electron-builder 认这个 env）
 *   mac_extra_args               unsigned 时额外传 --config.mac.identity=null
 *
 * 缺凭据是**正常路径**（开源仓库默认没有付费证书）：本脚本永远 exit 0，
 * 只把结论写进 outputs，由后续步骤决定「签不签」。
 */
import { appendFileSync } from 'node:fs';

/** env 里「有值」= 存在、是字符串、去掉空白后非空 */
const has = (k) => typeof process.env[k] === 'string' && process.env[k].trim() !== '';

const signed = has('MAC_CSC_LINK') && has('MAC_CSC_KEY_PASSWORD');
const notarize =
  signed && has('APPLE_ID') && has('APPLE_APP_SPECIFIC_PASSWORD') && has('APPLE_TEAM_ID');

const signedStr = signed ? 'true' : 'false';
const notarizeStr = notarize ? 'true' : 'false';
/** 已签名才允许 electron-builder 自己去钥匙串/证书里找身份 */
const autoDiscovery = signed ? 'true' : 'false';
/** unsigned 显式把 identity 置空，与关闭自动发现双保险 */
const macExtraArgs = signed ? '' : '--config.mac.identity=null';

console.log(`签名：${signedStr}；公证：${notarizeStr}`);
console.log(`CSC_IDENTITY_AUTO_DISCOVERY=${autoDiscovery}`);
console.log(`mac 额外参数：${macExtraArgs || '（无）'}`);

const out = process.env.GITHUB_OUTPUT;
if (out) {
  appendFileSync(
    out,
    [
      `signed=${signedStr}`,
      `notarize=${notarizeStr}`,
      `csc_identity_auto_discovery=${autoDiscovery}`,
      `mac_extra_args=${macExtraArgs}`,
      '',
    ].join('\n'),
  );
} else {
  console.log('（没有 GITHUB_OUTPUT，本地运行只打印结果）');
}
process.exit(0);
