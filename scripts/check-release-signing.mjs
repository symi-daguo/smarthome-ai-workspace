#!/usr/bin/env node
/**
 * 发布签名判断的本地回归（零依赖）。
 *
 * 被测对象是 `scripts/release-signing.mjs` —— 与 release.yml 里跑的是**同一个文件**，
 * 不是抄一份逻辑到测试里（抄副本的话，改坏了被测文件这个测试照样绿）。
 *
 * 覆盖：
 *   1. 五个变量的全部 32 种「有值 / 空串」组合，逐组断言 signed / notarize 与预期一致、exit 0
 *   2. 五个变量在 env 里**完全不存在**（GitHub Actions 里 secrets 缺失的真实形态）
 *
 * 判据：
 *   signed   = LINK && KEY_PASSWORD
 *   notarize = signed && APPLE_ID && APPLE_APP_SPECIFIC_PASSWORD && APPLE_TEAM_ID
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const VARS = [
  'MAC_CSC_LINK',
  'MAC_CSC_KEY_PASSWORD',
  'APPLE_ID',
  'APPLE_APP_SPECIFIC_PASSWORD',
  'APPLE_TEAM_ID',
];
const SCRIPT = fileURLToPath(new URL('./release-signing.mjs', import.meta.url));
const YML = fileURLToPath(new URL('../.github/workflows/release.yml', import.meta.url));

// 防止「两套实现」：流水线必须直接调这个脚本，不能再写一段 bash 判断
const ymlText = readFileSync(YML, 'utf8');
const wired = ymlText.includes('run: node scripts/release-signing.mjs');
const bashLeft = ymlText.includes('if [ -n "$MAC_CSC_LINK" ]');
if (!wired || bashLeft) {
  console.log('FAIL release.yml 没有（或不止）接线到 scripts/release-signing.mjs');
  if (!wired) console.log('     缺 `run: node scripts/release-signing.mjs`');
  if (bashLeft) console.log('     仍残留旧的 bash 判断（if [ -n "$MAC_CSC_LINK" ]）');
  process.exit(1);
}

// 1.6.9：没有证书时不能让 electron-builder 自己去发现签名身份。
// 判据落在「构建步骤确实读了这个开关」上，而不是「某处写过这四个字母」。
/** 取某个 step 的文本块（从 `- name: X` 到下一个 `- name:` 或 job 结尾） */
function stepBlock(name) {
  const lines = ymlText.split('\n');
  const start = lines.findIndex((ln) => ln.trim() === `- name: ${name}`);
  if (start < 0) return '';
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\s*- name: /.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

/**
 * 只保留可执行代码行（去掉 `#` 注释行）。
 *
 * 1.7.1：`|| rc=$?` 这类断言以前直接扫整段文本，注释里解释「不要靠 PIPESTATUS」
 * 也会被当成代码；反过来，谁在注释里写一句 `rc=0` 就能让闸门变绿。
 * 判据必须落在真正会执行的行上 —— 与「门禁要落在被校验的内容上」同一条纪律。
 */
function codeOnly(block) {
  return block
    .split('\n')
    .filter((ln) => !/^\s*#/.test(ln))
    .join('\n');
}

const buildStep = stepBlock('构建 macOS 安装包');
const diagStep = stepBlock('构建前诊断（身份 / 环境 / 产物）');
const buildCode = codeOnly(buildStep);

const guardChecks = [
  {
    ok: ymlText.includes('CSC_IDENTITY_AUTO_DISCOVERY: ${{ steps.signing.outputs.csc_identity_auto_discovery }}'),
    msg: 'mac 构建步骤的 CSC_IDENTITY_AUTO_DISCOVERY 没有接 steps.signing.outputs.csc_identity_auto_discovery',
  },
  {
    ok: ymlText.includes('MAC_EXTRA_ARGS: ${{ steps.signing.outputs.mac_extra_args }}'),
    msg: 'mac 构建步骤没有接 steps.signing.outputs.mac_extra_args（unsigned 时要显式 identity=null）',
  },
  {
    ok: /electron-builder --mac[^\n]*\$\{MAC_EXTRA_ARGS\}/.test(ymlText),
    msg: 'mac 构建命令没有把 ${MAC_EXTRA_ARGS} 传给 electron-builder',
  },
  {
    // GitHub 的 bash 默认带 -e：管道失败会直接退出，靠 PIPESTATUS 取不到码，
    // 后面的 ::error:: / tail / builder-debug.yml 就成了死代码。
    ok: buildCode.includes('rc=0') && buildCode.includes('|| rc=$?'),
    msg: 'mac 构建步骤没有用 `rc=0` + `|| rc=$?` 自己接住退出码（-e 会吞掉诊断分支）',
  },
  {
    // 去掉注释后再查，避免被注释里那句「不要靠 PIPESTATUS」误伤
    ok: !/rc=\$\{PIPESTATUS\[0\]\}/.test(buildCode),
    msg: 'mac 构建步骤仍在用 PIPESTATUS（-e 下拿不到真实退出码）',
  },
  {
    // 诊断打印的必须是 electron-builder 实际拿到的开关，否则「诊断说 false、打包是默认值」
    ok:
      diagStep.includes('CSC_IDENTITY_AUTO_DISCOVERY: ${{ steps.signing.outputs.csc_identity_auto_discovery }}') &&
      diagStep.includes("CSC_LINK: ${{ steps.signing.outputs.signed == 'true' && secrets.MAC_CSC_LINK || '' }}"),
    msg: '构建前诊断步骤缺 CSC_IDENTITY_AUTO_DISCOVERY / CSC_LINK 的 env（打印的值会失真）',
  },
];
let guardFailed = 0;
for (const g of guardChecks) {
  if (!g.ok) {
    guardFailed += 1;
    console.log('FAIL ' + g.msg);
  }
}
if (guardFailed === 0) console.log('PASS electron-builder 的签名开关来自同一处结论（自动发现 + identity=null）');

const dir = mkdtempSync(join(tmpdir(), 'release-signing-'));

/** 跑一次脚本；values 里值为 null 表示该变量在 env 里完全不存在 */
function runCase(values) {
  const base = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !VARS.includes(k)),
  );
  const env = { ...base };
  for (const [k, v] of Object.entries(values)) {
    if (v !== null) env[k] = v;
  }
  const outPath = join(dir, 'github_output.txt');
  writeFileSync(outPath, '');
  env.GITHUB_OUTPUT = outPath;
  const r = spawnSync(process.execPath, [SCRIPT], { env, encoding: 'utf8' });
  const output = readFileSync(outPath, 'utf8');
  const got = Object.fromEntries(
    output
      .split('\n')
      .filter(Boolean)
      // 只按**第一个** = 切：mac_extra_args=--config.mac.identity=null 值里自带 =
      .map((ln) => {
        const i = ln.indexOf('=');
        return [ln.slice(0, i), ln.slice(i + 1)];
      }),
  );
  return {
    status: r.status,
    signed: got.signed,
    notarize: got.notarize,
    auto: got.csc_identity_auto_discovery,
    args: got.mac_extra_args,
    stderr: r.stderr,
  };
}

/** 开关与结论必须一致：未签名 = 关闭自动发现 + 显式 identity=null；已签名 = 默认行为 */
const switchesOk = (got, expectSigned) =>
  got.auto === String(expectSigned) &&
  (expectSigned ? got.args === '' : (got.args ?? '').includes('--config.mac.identity=null'));

let failed = 0;
let passed = 0;

// 1) 32 种「有值 / 空串」组合：位序号 0..4 对应 VARS，1 = 有值，0 = 空串
for (let mask = 0; mask < 32; mask += 1) {
  const values = {};
  VARS.forEach((k, i) => {
    values[k] = mask & (1 << i) ? `value-${k}` : '';
  });
  const expectSigned = Boolean(mask & 1) && Boolean(mask & 2);
  const expectNotarize =
    expectSigned && Boolean(mask & 4) && Boolean(mask & 8) && Boolean(mask & 16);
  const got = runCase(values);
  const ok =
    got.status === 0 &&
    got.signed === String(expectSigned) &&
    got.notarize === String(expectNotarize) &&
    switchesOk(got, expectSigned);
  if (ok) passed += 1;
  else failed += 1;
  const bits = mask.toString(2).padStart(5, '0');
  console.log(
    `${ok ? 'PASS' : 'FAIL'} #${String(mask + 1).padStart(2, '0')} [${bits}] ` +
      `signed=${got.signed ?? '(无)'} notarize=${got.notarize ?? '(无)'} ` +
      `auto=${got.auto ?? '(无)'} args=${got.args || '(空)'}` +
      (ok ? '' : ` —— 期望 ${String(expectSigned)}/${String(expectNotarize)}，rc=${got.status}`),
  );
}

// 2) 五个变量完全不存在（secrets 一个都没配时 env 的真实形态）
{
  const values = Object.fromEntries(VARS.map((k) => [k, null]));
  const got = runCase(values);
  const ok =
    got.status === 0 &&
    got.signed === 'false' &&
    got.notarize === 'false' &&
    switchesOk(got, false);
  if (ok) passed += 1;
  else failed += 1;
  console.log(
    `${ok ? 'PASS' : 'FAIL'} #33 [不存在] signed=${got.signed ?? '(无)'} notarize=${got.notarize ?? '(无)'} ` +
      `auto=${got.auto ?? '(无)'} args=${got.args || '(空)'}` +
      (ok ? '' : ` —— 期望 false/false，rc=${got.status}`),
  );
}

rmSync(dir, { recursive: true, force: true });
if (guardFailed > 0) failed += guardFailed;
console.log(
  failed === 0
    ? `\n签名判断：32 种组合 + 1 例全缺失 = 33/33 通过（含 electron-builder 开关一致性）`
    : `\n签名判断：${passed}/33 通过，${failed} 例失败`,
);
process.exit(failed === 0 ? 0 : 1);
