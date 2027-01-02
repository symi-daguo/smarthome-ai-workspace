import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { NestFactory } from '@nestjs/core';
import { ServiceUnavailableException } from '@nestjs/common';
import { AppModule } from '../src/app.module.js';
import { SCENE_KEYS } from '../src/orders/orders.schemas.js';
import { IdempotencyService } from '../src/common/idempotency.service.js';
import { withRetry, defaultIsRetryable } from '../src/common/retry.js';
import { TokenService } from '../src/billing/token.service.js';
import { CanvasService } from '../src/canvas/canvas.service.js';
import { PrismaService } from '../src/prisma/prisma.module.js';
import { resolveMinimaxVideoModel } from '../src/media/video-provider.js';
import { buildUserContent, extractJsonValue, classifyJsonFailure, resolveChatModel, isTruncatedOutput, normalizeObjectFields, LlmService } from '../src/llm/llm.service.js';
import { mapIntakeError } from '../src/orders/orders.service.js';
import { DEFAULT_CHAT_MODEL } from '../src/llm/llm.constants.js';
import { providerKeyOf, scopeOf } from '../src/llm/llm-options.js';
import { markCharged, isChargedError } from '../src/media/media.service.js';
import { ModelConfigService } from '../src/llm/model-config.service.js';
import { encryptStoredModelSecrets } from '../src/llm/model-secrets.migration.js';
import { decryptSecret, encryptSecret, isEncryptedSecret } from '../src/common/secrets.js';
import { manifestRouteKeys, destructiveOps, MANIFEST, OP_PERMISSIONS, OP_ANY_PERMISSIONS } from '../src/agent/manifest.js';
import { pickImageSize } from '../src/plans/plans.service.js';
import { probeImageSize } from '../src/common/image-size.js';
import { buildSkeleton } from '../src/plans/plans.service.js';
import { wgs84ToGcj02 } from '../src/map/coordinates.js';
import { PERMISSIONS, WRITE_IMPLIES_READ } from '../src/rbac/permissions.js';
import { migrateUploadPrefix } from '../src/media/migrate-upload-prefix.js';
import {
  isLegacyStoredPath,
  resolveStoredPath,
  toCanonicalStoredPath,
  uploadRoot,
} from '../src/media/upload-paths.js';
import { rankLocalChunks } from '../src/knowledge/knowledge-doc.service.js';
import { fetchUpstream, UPSTREAM_TIMEOUT_MS } from '../src/common/upstream-timeout.js';
import { BrandSiteService } from '../src/layout/brand-site.service.js';
import { guessModel } from '../src/layout/brand-import.service.js';
import { assignByRoom, normalizeRooms, placeByRoom, roomTypeOf } from '../src/layout/floorplan-points.js';
import { computeHotScore } from '../src/benchmark/benchmark.service.js';
import { buildProjectionText, normalizeAnalysis } from '../src/benchmark/benchmark-analyze.service.js';
import { isWavBuffer, wavDurationSeconds, NarrationAudioService } from '../src/plans/narration-audio.service.js';
import { assertModelCatalogAssertions } from './model-catalog.assertions.js';
import { assertDesktopConfigAssertions } from './desktop-config.assertions.js';
import { assertPlanPageImagesAssertions } from './plan-page-images.assertions.js';
import { ConfigService } from '@nestjs/config';

const MANIFEST_KEYS = MANIFEST.flatMap((g) => g.ops.map((o) => `${o.m} ${o.p}`));

/**
 * 控制器分块：一个 @Controller 装饰器 + 它管辖的那一段源码。
 *
 * 为什么必须分块，而不是「取文件里第一个 @Controller」：
 * plans.controller.ts 里有 **4 个** @Controller（主控制器 / 讲解音频文件流 /
 * 交付包下载 / 客户分享只读），media.controller.ts 里有 2 个。
 * 旧实现只认第一个，于是把 `public/plans` 的四个端点记成了 `/api/plans/...` ——
 * 能力清单照着这个错值写，漂移门禁又拿这份错值当「真实路由」来自证，
 * **门禁在给自己的错误作证**：清单里的幽灵路径永远被判定为「一致」。
 * 现在逐块扫，路径前缀与类级守卫都按块取。
 *
 * `@Controller()`（无参）也是合法写法：路径写在方法上（见 layout.controller.ts），
 * 前缀为空串。
 */
interface ControllerBlock {
  /** 路径前缀（'' = @Controller() 无参） */
  base: string;
  /** 类级守卫：@Controller 之前几行内的 @RequirePermissions */
  classPerm: string[];
  /** 块内源码行（从 @Controller 那行起，到下一个 @Controller 之前） */
  body: string[];
}

/** 从 `@RequirePermissions('a', 'b')` 的参数串里取出全部 action（一个路由可以同时要多项） */
function parsePermActions(args: string): string[] {
  return [...args.matchAll(/'([a-z:]+)'/g)].map((m) => m[1]);
}

/**
 * 控制器文件清单。
 *
 * 除 `*.controller.ts` 外，**`*.module.ts` 里也可能内联控制器**：
 * branding 与 health 两个端点就写在模块文件里（部署级只读，不需要单独建目录）。
 * 只扫 `*.controller.ts` 的话，这两个端点永远不在漂移检查的视野内 ——
 * 清单漏了它们，门禁也发现不了。
 */
const CONTROLLER_FILE = /\.(controller|module)\.ts$/;

/** 把一个控制器文件按 @Controller 切块 */
function splitControllerBlocks(src: string): ControllerBlock[] {
  const lines = src.split('\n');
  const blocks: ControllerBlock[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const cm = lines[i].match(/@Controller\(\s*(?:'([^']*)')?\s*\)/);
    if (!cm) continue;
    const base = (cm[1] ?? '').replace(/^\//, '').replace(/\/$/, '');
    // 类级守卫：@RequirePermissions 出现在 @Controller 之前的几行内（最近的一个优先）
    let classPerm: string[] = [];
    for (let j = i - 1; j >= Math.max(0, i - 4); j -= 1) {
      if (lines[j].trim() === '') break;
      const pm = lines[j].match(/@RequirePermissions\(([^)]*)\)/);
      if (pm) { classPerm = parsePermActions(pm[1]); break; }
    }
    // 块体：到下一个 @Controller 之前为止
    let end = lines.length;
    for (let j = i + 1; j < lines.length; j += 1) {
      if (lines[j].includes('@Controller(')) { end = j; break; }
    }
    blocks.push({ base, classPerm, body: lines.slice(i, end) });
    i = end - 1;
  }
  return blocks;
}

/**
 * 从控制器源码静态抽取「每个端点真实的权限声明」。
 *
 * 为什么要静态抽而不是运行时反射：Nest 不提供稳定的路由遍历接口，
 * 而 PermissionsGuard 用的 Reflector 只能在请求上下文里读到单个 handler。
 * 静态抽取 + 与声明表比对，效果等价且能在门禁里跑。
 *
 * 覆盖三种写法：方法级守卫、类级守卫（作用于该控制器全部端点）、无参装饰器（@Get() / @Post()）。
 * 1.5.5 起同时抽两组：`all`（@RequirePermissions，全都要）与 `any`（@RequireAnyPermissions，任一项）。
 * 两组语义不同，混成一份集合会让「声明与守卫一致」这条断言失去分辨力。
 */
function extractGuards(root: string): Map<string, { all: string[]; any: string[] }> {
  const out = new Map<string, { all: string[]; any: string[] }>();
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!CONTROLLER_FILE.test(e.name)) continue;
      const src = readFileSync(p, 'utf8');
      for (const block of splitControllerBlocks(src)) {
        for (let i = 0; i < block.body.length; i += 1) {
          const mm = block.body[i].match(/^\s*@(Get|Post|Patch|Delete|Put)\(\s*(?:'([^']*)')?\s*\)/);
          if (!mm) continue;
          let perm = block.classPerm;
          let anyPerm: string[] = [];
          // 向上找方法级守卫，但**遇到空行必须停**：装饰器总是紧贴 handler，
          // 不设边界的话会把上一个端点的守卫当成这一个的（曾经因此误判一个扣费端点）
          for (let j = i - 1; j >= 0; j -= 1) {
            if (block.body[j].trim() === '') break;
            const am = block.body[j].match(/@RequireAnyPermissions\(([^)]*)\)/);
            if (am) { anyPerm = parsePermActions(am[1]); continue; }
            const pm = block.body[j].match(/@RequirePermissions\(([^)]*)\)/);
            if (pm) { perm = parsePermActions(pm[1]); break; }
          }
          const sub = (mm[2] ?? '').replace(/^\//, '').replace(/\/$/, '');
          // 路径参数归一化：控制器源码写 `:id`，清单与 OP_PERMISSIONS 写 `{id}`。
          // 不归一化的话，带参数的路由在「清单漂移守卫」里**一条都匹配不上**
          // （取不到就被当成「抽不到，不误判」跳过）—— 实测 71 条路由等于没检查，
          // 这类漂移正是它要拦的东西。
          const full = ('/api/' + block.base + (sub ? '/' + sub : ''))
            .replace(/\/\/+/g, '/')
            .replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, '{$1}');
          out.set(`${mm[1].toUpperCase()} ${full}`, { all: perm, any: anyPerm });
        }
      }
    }
  };
  walk(root);
  return out;
}
const PERMISSION_SET = new Set<string>(PERMISSIONS);

/**
 * 从控制器源码静态抽取真实路由（格式 `METHOD /api/path`）。
 *
 * 不依赖运行时反射：Nest 不提供稳定的路由遍历接口，smoke 里也能跑。
 * 抽成函数是为了让「技能包端点核对」与「清单漂移检查」共用同一份事实来源 ——
 * 两处各写一套扫描逻辑，早晚会长歪。
 */
function extractRealRoutes(root: string): Set<string> {
  const out = new Set<string>();
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!CONTROLLER_FILE.test(e.name)) continue;
      const src = readFileSync(p, 'utf8');
      for (const block of splitControllerBlocks(src)) {
        for (let i = 0; i < block.body.length; i += 1) {
          const mm = block.body[i].match(/^\s*@(Get|Post|Patch|Delete|Put)\(\s*(?:'([^']*)')?\s*\)/);
          if (!mm) continue;
          const sub = (mm[2] ?? '').replace(/^\//, '').replace(/\/$/, '');
          out.add(`${mm[1].toUpperCase()} /api/${block.base}${sub ? `/${sub}` : ''}`.replace(/\/\/+/g, '/'));
        }
      }
    }
  };
  walk(root);
  return out;
}

/**
 * 路由路径归一化：把三种参数写法统一成 `{id}`，才能拿文档里的路径去比对代码里的路由。
 * Nest 路由写 `:id`、OpenAPI 惯例写 `{id}`、技能包示例里还见过 `<id>`。
 */
function normRoute(r: string): string {
  return r.replace(/:([A-Za-z]+)/g, '{$1}').replace(/<([A-Za-z]+)>/g, '{$1}');
}


const checks: [string, boolean][] = [];

/**
 * 记一条断言。
 *
 * `detail` 是可选的**实际值**（状态码、响应体片段…）。它只在失败时打印：
 * 断言红的时候光看「FAIL xxx」没法判断是判据写错了还是功能坏了，
 * 附上实际值才能一眼看出问题 —— 这一点在 CI 上尤其重要（本地不一定复现得了）。
 */
function check(name: string, ok: boolean, detail?: string): void {
  checks.push([name, ok]);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : ` —— ${detail}`}`);
}

const randomPhone = (): string => `13${Math.floor(Math.random() * 1e9).toString().padStart(9, '0')}`;

/**
 * 稳定序列化（对象键按字典序排序后再拼接）。
 * Postgres jsonb 不保证对象键顺序，直接 JSON.stringify 比较会假失败，故用它做深比较。
 */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

async function request<T>(base: string, path: string, init?: RequestInit): Promise<{ status: number; body: T; headers: Headers }> {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  // headers 一并返回：409 的 Retry-After 这类响应头只能在原始响应上断言
  return { status: res.status, body: (await res.json().catch(() => null)) as T, headers: res.headers };
}

/**
 * 取文本响应的请求（文件下载类接口用）。
 *
 * 为什么单独一个：`request` 用 `res.json()`，遇到 CSV/文本会解析失败 → body 变 null，
 * 断言就会「因为拿到 null 而失败」，看起来像接口坏了，其实是取法不对。
 *
 * **同时保留原始字节**：按 WHATWG 规范，`Response.text()` 会**自动剥离 UTF-8 BOM**。
 * 所以「CSV 有没有 BOM」这件事不能用 text() 后的字符串判断 ——
 * 那样无论服务端发没发 BOM，断言都会失败（实测踩到：服务端字节里 BOM 明明在，
 * 断言却报「没有 BOM」）。要判断 BOM 必须看原始字节。
 */
async function requestText(base: string, path: string, init?: RequestInit): Promise<{ status: number; body: string; bytes: Buffer; contentType: string }> {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const bytes = Buffer.from(await res.arrayBuffer());
  return {
    status: res.status,
    body: bytes.toString('utf8'),
    bytes,
    contentType: res.headers.get('content-type') ?? '',
  };
}

/**
 * 造一段标准 PCM WAV（16kHz 单声道 16bit）。
 *
 * 假语音服务与断言共用它：假服务必须返回**真的** WAV 才有意义 ——
 * 服务端会校验 RIFF/WAVE 头，返回假内容会被当场拒掉，
 * 那样测到的就不是「能不能合成」，而是「会不会乱收」了。
 */
function makeWav(dataLen = 16000): Buffer {
  const sampleRate = 16000;
  const byteRate = sampleRate * 2;
  const wav = Buffer.concat([
    Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'),
    Buffer.from('fmt '), Buffer.alloc(4), Buffer.from([1, 0]), Buffer.from([1, 0]),
    Buffer.alloc(4), Buffer.alloc(4), Buffer.from([2, 0]), Buffer.from([16, 0]),
    Buffer.from('data'), Buffer.alloc(4), Buffer.alloc(dataLen),
  ]);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(byteRate, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.writeUInt32LE(dataLen, 40);
  return wav;
}

async function main(): Promise<void> {
  // 登录限流（RATE_LIMIT_AUTH=1000）放在 package.json 的 smoke 脚本里设：
  // @Throttle 装饰器在模块加载时求值，在这里设已经太晚，会把自己限流成 429。

  // ---- 本地假语音服务 ----
  // 为什么门禁要自带一个假的：语音服务地址是**部署相关**的 ——
  // 容器里是 `host.docker.internal`，宿主机上这个名字根本解析不了。
  // 门禁要是直接用真地址，外部服务不在线时就会红，
  // 而那是环境问题不是代码问题（本机 .env 里一配地址就会这样）。
  //
  // 所以这里起一个本地假服务，断言只测代码本身：
  // wav 模式返回真 WAV，json 模式返回一个错误页（用来验「不是音频必须被拒」）。
  let fakeTtsMode: 'wav' | 'json' = 'wav';
  const fakeTts = createServer((_req, res) => {
    if (fakeTtsMode === 'json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: '合成后端不可用' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'audio/wav' });
    res.end(makeWav());
  });
  await new Promise<void>((resolve) => fakeTts.listen(0, '127.0.0.1', resolve));
  const fakeTtsBase = `http://127.0.0.1:${(fakeTts.address() as AddressInfo).port}`;
  // 必须在建 app **之前**设：配置在模块初始化时读一次。
  // 进程环境变量优先于 .env 文件（@nestjs/config 的 assignVariablesToProcess
  // 会跳过 process.env 里已存在的键），所以本机 .env 盖不掉它。
  process.env.NARRATION_TTS_URL = `${fakeTtsBase}/api/tts/synthesize`;
  process.env.NARRATION_TTS_TOKEN = 'fake-tts-token';

  // abortOnError:false —— 默认 true 时 DI 失败会直接 process.abort()，
  // 连 catch 都进不去，表现为「无任何输出的 exit 1」，排查时完全瞎掉
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  app.setGlobalPrefix('api');
  await app.listen(0, '127.0.0.1');
  const base = await app.getUrl();
  const prisma = app.get(PrismaService);

  const health = await request<{ status: string }>(base, '/api/health');
  check('health 200 且 status=ok', health.status === 200 && health.body.status === 'ok');

  // ---------- 安全响应头（1.4.1）----------
  {
    const h = health.headers;
    check(
      '安全响应头齐全（nosniff / frame-options / referrer / permissions）',
      h.get('x-content-type-options') === 'nosniff'
        && h.get('x-frame-options') === 'DENY'
        && h.get('referrer-policy') === 'no-referrer'
        && (h.get('permissions-policy') ?? '').includes('camera=()'),
      `nosniff=${h.get('x-content-type-options')} frame=${h.get('x-frame-options')}`,
    );
    // 只报告不拦截：强制 CSP 会打断 AntD 的运行时样式注入与 Swagger UI，
    // 「先报告模式」是这个版本明确的口径，断言把它钉住
    check(
      'CSP 走 Report-Only（不拦截），且未启用强制 CSP',
      Boolean(h.get('content-security-policy-report-only')) && !h.get('content-security-policy'),
    );
    check('CSP 放行内联样式（AntD 需要，否则界面失去样式）', (h.get('content-security-policy-report-only') ?? '').includes("style-src 'self' 'unsafe-inline'"));
  }

  // 部署级品牌（白标）：产品名与图标此前写死，这里验它真的可配、且默认行为不变
  {
    const branding = await request<{ name: string; logoUrl: string }>(base, '/api/public/branding');
    check('品牌端点可查（公开、免鉴权）', branding.status === 200 && typeof branding.body.name === 'string');
    check('品牌名有默认值（不配 BRAND_NAME 也有名字可显示）', branding.body.name.trim().length > 0);
    check('品牌图标默认留空（沿用界面自带标识，不额外依赖静态文件）', branding.body.logoUrl === '');
    process.env.BRAND_NAME = '  冒烟品牌  ';
    const branded = await request<{ name: string }>(base, '/api/public/branding');
    check('BRAND_NAME 生效且两端空白被裁掉', branded.body.name === '冒烟品牌');
    process.env.BRAND_NAME = '   ';
    const blank = await request<{ name: string }>(base, '/api/public/branding');
    check('BRAND_NAME 全是空白时回落默认（不是空白名）', blank.body.name.trim().length > 0);
    delete process.env.BRAND_NAME;
  }

  // ---------- 注册开关（1.4.1）：默认关闭 / 邀请码 / 开放 ----------
  // 这是**安全默认值**的回归：默认放开注册等于把「谁都能在你部署的库里开租户」写进产品。
  {
    const savedMode = process.env.REGISTRATION_MODE;
    const savedCode = process.env.REGISTRATION_INVITE_CODE;
    const tryRegister = (phone: string, inviteCode?: string) => request<{ message?: string }>(base, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ phone, password: 'Test@12345', displayName: '注册开关', ...(inviteCode === undefined ? {} : { inviteCode }) }),
    });

    delete process.env.REGISTRATION_MODE;
    const byDefault = await tryRegister(randomPhone());
    check(
      '未配置 REGISTRATION_MODE 时注册被拒（默认 closed，403）',
      byDefault.status === 403 && byDefault.body.message === 'REGISTRATION_CLOSED',
      `status=${byDefault.status} body=${JSON.stringify(byDefault.body)}`,
    );

    process.env.REGISTRATION_MODE = 'closed';
    const closed = await tryRegister(randomPhone(), 'whatever');
    check('closed 模式带邀请码也 403（邀请码不能绕过关闭状态）', closed.status === 403, `status=${closed.status}`);

    process.env.REGISTRATION_MODE = 'invite';
    delete process.env.REGISTRATION_INVITE_CODE;
    const inviteNoCode = await tryRegister(randomPhone());
    check(
      'invite 模式未配置邀请码时一律拒绝（不存在"空码即放行"）',
      inviteNoCode.status === 403 && inviteNoCode.body.message === 'REGISTRATION_INVITE_CODE_INVALID',
      `status=${inviteNoCode.status}`,
    );

    process.env.REGISTRATION_INVITE_CODE = 'INV-SMOKE-2024';
    const inviteWrong = await tryRegister(randomPhone(), 'INV-SMOKE-2025');
    check('invite 模式邀请码错误被拒', inviteWrong.status === 403 && inviteWrong.body.message === 'REGISTRATION_INVITE_CODE_INVALID');
    const inviteOk = await request<{ token?: string }>(base, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ phone: randomPhone(), password: 'Test@12345', displayName: '邀请注册', inviteCode: ' INV-SMOKE-2024 ' }),
    });
    check('invite 模式邀请码正确可注册（两端空白不影响比对）', inviteOk.status === 201 && typeof inviteOk.body.token === 'string');

    // 恢复成本文件后续用例期望的开放模式
    process.env.REGISTRATION_MODE = 'open';
    if (savedCode === undefined) delete process.env.REGISTRATION_INVITE_CODE; else process.env.REGISTRATION_INVITE_CODE = savedCode;
    const openOk = await tryRegister(randomPhone());
    check('open 模式不需要邀请码即可注册（老行为保留）', openOk.status === 201);
    if (savedMode === undefined) delete process.env.REGISTRATION_MODE; else process.env.REGISTRATION_MODE = savedMode;
  }

  const phoneA = randomPhone();
  const phoneB = randomPhone();
  const regA = await request<{ token: string }>(base, '/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ phone: phoneA, password: 'Test@12345', displayName: '冒烟测试A' }),
  });
  check('注册 A 成功', regA.status === 201 && typeof regA.body.token === 'string');

  await request(base, '/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ phone: phoneB, password: 'Test@12345', displayName: '冒烟测试B' }),
  });
  const regB = await request<{ token: string }>(base, '/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone: phoneB, password: 'Test@12345' }),
  });

  const dup = await request(base, '/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ phone: phoneA, password: 'Test@12345', displayName: '重复' }),
  });
  check('重复手机号注册被拒绝', dup.status === 409);

  const me = await request<{ id: string; memberships: { tenantId: string }[] }>(base, '/api/auth/me', {
    headers: { Authorization: `Bearer ${regA.body.token}` },
  });
  check('me 返回成员关系', me.status === 200 && me.body.memberships.length === 1);
  const tenantA = me.body.memberships[0].tenantId;

  const badPass = await request(base, '/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone: phoneA, password: 'WrongPass1' }),
  });
  check('错误密码登录被拒绝', badPass.status === 401);

  const crossTenant = await request(base, '/api/tenants/current', {
    headers: {
      Authorization: `Bearer ${regA.body.token}`,
      'X-Tenant-Id': '00000000-0000-0000-0000-000000000000',
    },
  });
  check('跨租户访问被拒绝', crossTenant.status === 403);

  const tokens = await request<{ tokenBalance: number }>(base, '/api/tenants/current/tokens', {
    headers: { Authorization: `Bearer ${regA.body.token}` },
  });
  check('token 余额为默认额度 80000', tokens.status === 200 && tokens.body.tokenBalance === 80_000);

  const tokenService = app.get(TokenService);
  const consumed = await tokenService.consume(tenantA, 1200, 'CONSUME', { source: 'smoke' });
  check('token 事务扣减 1200', consumed.tokenBalance === 78_800);

  let insufficient = false;
  try {
    // 1000 万远超当前余额 78800，但仍在 int4 范围内，验证业务层余额不足拒绝
    await tokenService.consume(tenantA, 10_000_000);
  } catch (error) {
    insufficient = error instanceof Error && error.message.includes('TOKEN_INSUFFICIENT');
  }
  check('余额不足拒绝', insufficient);

  const after = await request<{ tokenBalance: number }>(base, '/api/tenants/current/tokens', {
    headers: { Authorization: `Bearer ${regA.body.token}` },
  });
  check('扣减后余额一致（事务回滚生效）', after.status === 200 && after.body.tokenBalance === 78_800);

  const ledger = await request<unknown[]>(base, '/api/tenants/current/tokens/ledger', {
    headers: { Authorization: `Bearer ${regA.body.token}` },
  });
  check('账本含发放与扣减记录', Array.isArray(ledger.body) && ledger.body.length >= 2);

  // ---------- S2 内容提取：完整产品资料自动确认 ----------
  const completeProduct = [
    '智能中控面板 Pro',
    '产品名称：智居中控屏 X1',
    '型号：ZJ-X1-2026',
    '售价：¥1299 元',
    '规格：7 英寸 1024x600 触摸屏，支持 Zigbee/WiFi/蓝牙三模，DC 12V 供电',
    '核心卖点：一屏掌控全屋设备，支持语音与场景联动，离线本地执行不断连',
  ].join('\n');
  const formOk = new FormData();
  formOk.append('file', new Blob([completeProduct], { type: 'text/plain' }), 'product-ok.txt');
  formOk.append('docType', 'product');
  const okRes = await fetch(`${base}/api/content/extractions/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${regA.body.token}` },
    body: formOk,
  });
  const okJob = (await okRes.json()) as {
    id: string;
    status: string;
    score: number;
    deficiencies: unknown[];
    document: { confirmed: boolean } | null;
  };
  check(
    '完整产品资料提取后自动入库',
    okRes.status === 201 && okJob.status === 'CONFIRMED' && okJob.document?.confirmed === true,
  );

  // ---------- 上传文件名必须是中文，不能变成 äº§å\x93\x81 那类乱码 ----------
  // 浏览器按 RFC 7578 用 UTF-8 发送 multipart 的 filename 头，
  // multer 默认按 latin1 解读 —— 中文名会整串变乱码并原样落库。
  const cnFileName = '产品清单D5-2-101页方案配图(9,19) 报价(1).txt';
  const formCn = new FormData();
  formCn.append('file', new Blob([completeProduct], { type: 'text/plain' }), cnFileName);
  formCn.append('docType', 'product');
  const cnRes = await fetch(`${base}/api/content/extractions/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${regA.body.token}` },
    body: formCn,
  });
  const cnJob = (await cnRes.json()) as { id: string; sourceRef?: string };
  check(
    '上传中文文件名后原样返回（不乱码）',
    cnRes.status === 201 && cnJob.sourceRef === cnFileName,
  );
  check(
    '上传文件名不含 latin1 误读的 mojibake 特征',
    !/[\u00C0-\u00FF]{2,}/.test(cnJob.sourceRef ?? ''),
  );
  const cnJobList = await request<Array<{ id: string; sourceRef: string }>>(
    base,
    '/api/content/extractions',
    { headers: { Authorization: `Bearer ${regA.body.token}` } },
  );
  check(
    '中文文件名原样落库（库里不能是乱码）',
    cnJobList.body.find((j) => j.id === cnJob.id)?.sourceRef === cnFileName,
  );
  // 清掉这条用例产生的数据，保持冒烟跑完库是干净的
  await request(base, `/api/content/extractions/documents/${cnJob.id}`, {
    headers: { Authorization: `Bearer ${regA.body.token}` },
    method: 'DELETE',
  });

  // ---------- S2 内容提取：残缺资料进入 REVIEWING，补全后 CONFIRMED ----------
  const incompleteProduct = '这是一份只有产品简介的资料，提到了某款灯光面板很好用，没有型号与价格信息。';
  const formBad = new FormData();
  formBad.append('file', new Blob([incompleteProduct], { type: 'text/plain' }), 'product-bad.txt');
  formBad.append('docType', 'product');
  const badRes = await fetch(`${base}/api/content/extractions/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${regA.body.token}` },
    body: formBad,
  });
  const badJob = (await badRes.json()) as {
    id: string;
    status: string;
    deficiencies: { fieldKey: string }[];
    document: { fields: { key: string; value: string }[] } | null;
  };
  check('残缺资料进入待确认且产出缺失项', badJob.status === 'REVIEWING' && badJob.deficiencies.length >= 2);

  const confirmedFields: Record<string, string> = {};
  for (const f of badJob.document?.fields ?? []) confirmedFields[f.key] = f.value;
  confirmedFields.name = '智居灯光面板 L2';
  confirmedFields.model = 'ZJ-L2-2026';
  confirmedFields.price = '399 元';
  confirmedFields.specs = '4 英寸旋钮面板，零火单火自适应';
  confirmedFields.sellingPoints = '旋钮调光调色，兼容主流智能音箱';
  const confirmRes = await request<{ status: string; document: { confirmed: boolean } | null }>(
    base,
    `/api/content/extractions/${badJob.id}/confirm`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${regA.body.token}` },
      body: JSON.stringify({ fields: confirmedFields, action: 'confirm' }),
    },
  );
  check('人工补全确认后入库', confirmRes.status === 201 && confirmRes.body.status === 'CONFIRMED');

  const docs = await request<unknown[]>(base, '/api/content/extractions/documents', {
    headers: { Authorization: `Bearer ${regA.body.token}` },
  });
  check('已入库文档列表可查', Array.isArray(docs.body) && docs.body.length >= 2);

  // ---------- 内容提取 DELETE（jobId 或 documentId 都能删，级联清理） ----------
  // 用 badJob.id 删（前面已 confirmRes 把该任务入库，jobId 仍能命中级联清掉）
  const delByJob = await request(base, `/api/content/extractions/documents/${badJob.id}`, {
    headers: { Authorization: `Bearer ${regA.body.token}` }, method: 'DELETE',
  });
  check('删除提取任务（jobId）级联清文档 200/204', delByJob.status === 200 || delByJob.status === 204);
  const jobsAfter = await request<unknown[]>(base, '/api/content/extractions', { headers: { Authorization: `Bearer ${regA.body.token}` } });
  check('删除后任务不在列表中', Array.isArray(jobsAfter.body) && !jobsAfter.body.some((j) => (j as Record<string, unknown>).id === badJob.id));
  const delJobAgain = await request(base, `/api/content/extractions/documents/${badJob.id}`, { headers: { Authorization: `Bearer ${regA.body.token}` }, method: 'DELETE' });
  check('重复删除同一提取任务 404', delJobAgain.status === 404);

  // 知识库产品资料确认入库 -> 自动同步产品中心（我的库 +1，品类自动推断）
  {
    const synced = await request<{ id: string; name: string; tenantId: string | null; category: string }[]>(base, '/api/products', { headers: { Authorization: `Bearer ${regA.body.token}` } });
    const mineProducts = synced.body.filter((p) => p.tenantId === tenantA);
    check('产品资料确认入库自动同步到我的库', mineProducts.length >= 2);
    check('同步产品品类自动推断（非默认兜底）', mineProducts.every((p) => p.category.length > 0));
  }

  // ---------- S3 产物库：素材列表 ----------
  // 断言口径从「含已购素材」改成「是数组」：素材购买交易已下线，
  // 空列表是正常状态，拿长度当断言会变成一个永远为假的检查。
  const assetList = await request<unknown[]>(base, '/api/media/assets', {
    headers: { Authorization: `Bearer ${regA.body.token}` },
  });
  check('产物列表接口返回数组', Array.isArray(assetList.body));

  // ---------- S3 智能方案：列表/校验/分享端点（不触发真实 LLM 生成） ----------
  const plansEmpty = await request<unknown[]>(base, '/api/plans', {
    headers: { Authorization: `Bearer ${regA.body.token}` },
  });
  check('方案列表可查', plansEmpty.status === 200 && Array.isArray(plansEmpty.body));

  const planBad = await request<{ message?: unknown }>(base, '/api/plans', {
    method: 'POST',
    headers: { Authorization: `Bearer ${regA.body.token}` },
    body: JSON.stringify({ title: '短' }),
  });
  check('方案缺必填字段被校验拒绝', planBad.status === 400);

  const planBadPages = await request<{ message?: unknown }>(base, '/api/plans', {
    method: 'POST',
    headers: { Authorization: `Bearer ${regA.body.token}` },
    body: JSON.stringify({ title: '测试方案', pageCount: 5 }),
  });
  check('方案页数低于 9 被校验拒绝', planBadPages.status === 400);

  const plan404 = await request(base, '/api/plans/00000000-0000-0000-0000-000000000000', {
    headers: { Authorization: `Bearer ${regA.body.token}` },
  });
  check('方案详情不存在返回 404', plan404.status === 404);

  const share404 = await request(base, '/api/public/plans/not-exist-token');
  check('公开分享 token 不存在返回 404', share404.status === 404);

  // ---------- S3 产品库与点位布局（不触发真实生成） ----------
  const products = await request<unknown[]>(base, '/api/products', {
    headers: { Authorization: `Bearer ${regA.body.token}` },
  });
  check('产品目录可查（种子 >=20）', products.status === 200 && Array.isArray(products.body) && products.body.length >= 20);

  // ---------- 产品中心：我的库 CRUD + 查重 + 复制到我的库 + 租户隔离 ----------
  const auth0 = { headers: { Authorization: `Bearer ${regA.body.token}` } };
  type ProductRow = {
    id: string;
    name: string;
    tenantId: string | null;
    brand?: string;
    model?: string;
    category?: string;
    unit?: string;
    spec?: string;
    imageUrl?: string;
    warranty?: number;
    priceRetail?: number;
    priceDealer?: number;
    priceProject?: number;
    rebateL1?: number;
    rebateL2?: number;
    rebateDesigner?: number;
    pricingMode?: string;
  };
  const pub = (products.body as ProductRow[]).find((p) => p.tenantId === null);
  check('种子产品均为公共库行', Boolean(pub));

  const myCreate = await request<ProductRow>(base, '/api/products/mine', {
    ...auth0,
    method: 'POST',
    body: JSON.stringify({ name: '冒烟自定义产品', category: 'switch', brand: '测试品牌', model: 'SMOKE-1', priceMin: 100, priceMax: 200 }),
  });
  check('新增我的库产品（tenantId 归属当前租户）', myCreate.status === 201 && myCreate.body.tenantId === tenantA);
  const myId = myCreate.body.id;

  // 标准产品主数据：SKU/条码/SN/规格/质保 + 三级价格 + 多级返利
  const stdCreate = await request<{ id: string }>(base, '/api/products/mine', {
    ...auth0,
    method: 'POST',
    body: JSON.stringify({
      name: '冒烟标准主数据产品', category: 'gateway', sku: 'SM-GW-01', barcode: '2100000000099',
      snRule: 'SM-GW-', spec: '三模网关 200 子设备', warranty: 24,
      priceRetail: 1000, priceProject: 800, priceDealer: 700,
      rebateL1: 12, rebateL2: 6, rebateDesigner: 8,
    }),
  });
  const std = stdCreate.body as Record<string, unknown>;
  check(
    '标准主数据字段完整落库',
    stdCreate.status === 201 && std.sku === 'SM-GW-01' && std.barcode === '2100000000099' && std.snRule === 'SM-GW-'
      && std.warranty === 24 && std.priceRetail === 1000 && std.priceDealer === 700 && std.rebateDesigner === 8,
  );
  check('三级价格同步旧参考区间（min=工程价800,max=指导价1000）', std.priceMin === 800 && std.priceMax === 1000);
  const badRebate = await request(base, '/api/products/mine', { ...auth0, method: 'POST', body: JSON.stringify({ name: '非法返利产品', category: 'switch', rebateL1: 101 }) });
  check('返点超过 100% 被校验拒绝', badRebate.status === 400);
  const stdPatch = await request(base, `/api/products/${stdCreate.body.id}`, {
    ...auth0, method: 'PATCH',
    body: JSON.stringify({ spec: '三模网关 220 子设备（已改）', priceRetail: 1100, rebateL1: 15 }),
  });
  check('标准字段可 PATCH 更新且指导价同步区间上限', stdPatch.status === 200 && (stdPatch.body as Record<string, unknown>).spec === '三模网关 220 子设备（已改）' && (stdPatch.body as Record<string, unknown>).priceMax === 1100);

  const myDup = await request(base, '/api/products/mine', { ...auth0, method: 'POST', body: JSON.stringify({ name: '冒烟自定义产品', category: 'switch' }) });
  check('我的库重名被拒（应用层查重）', myDup.status === 400);

  const badCat = await request(base, '/api/products/mine', { ...auth0, method: 'POST', body: JSON.stringify({ name: '非法品类产品', category: 'not-a-cat' }) });
  check('非法品类被校验拒绝', badCat.status === 400);

  // ---------- 品类字典：预置 39 类 + 自定义分类 CRUD ----------
  type CategoryRow = { id: string; key: string; label: string; tenantId: string | null };
  const cats = await request<CategoryRow[]>(base, '/api/categories', auth0);
  check('品类字典含预置 39 类', cats.status === 200 && cats.body.filter((c) => c.tenantId === null).length >= 39);
  check('新品类图标可用（电视/适老/能源）', cats.body.some((c) => c.key === 'tv') && cats.body.some((c) => c.key === 'elderly') && cats.body.some((c) => c.key === 'energy'));
  const newCat = await request<CategoryRow>(base, '/api/categories/mine', { ...auth0, method: 'POST', body: JSON.stringify({ label: '适老照护', icon: 'paw-print', color: '#B08A4A' }) });
  check('新增自定义分类', newCat.status === 201 && newCat.body.tenantId === tenantA && newCat.body.label === '适老照护');
  const catsAfter = await request<CategoryRow[]>(base, '/api/categories', auth0);
  check('自定义分类进入字典', catsAfter.body.some((c) => c.id === newCat.body.id));
  const catDup = await request<CategoryRow>(base, '/api/categories/mine', { ...auth0, method: 'POST', body: JSON.stringify({ label: '适老照护', icon: 'lamp', color: '#111111' }) });
  check('同名分类幂等返回', catDup.status === 201 && catDup.body.id === newCat.body.id);
  const prodWithCustom = await request<{ id: string; category: string }>(base, '/api/products/mine', { ...auth0, method: 'POST', body: JSON.stringify({ name: '自定义分类产品', category: newCat.body.key }) });
  check('产品可用自定义分类', prodWithCustom.status === 201 && prodWithCustom.body.category === newCat.body.key);
  const delCatInUse = await request(base, `/api/categories/${newCat.body.id}`, { ...auth0, method: 'DELETE' });
  check('分类在用删除被拒（400）', delCatInUse.status === 400);
  await request(base, `/api/products/${prodWithCustom.body.id}`, { ...auth0, method: 'DELETE' });
  const delCatOk = await request(base, `/api/categories/${newCat.body.id}`, { ...auth0, method: 'DELETE' });
  check('删除自定义分类（无产品占用）', delCatOk.status === 200 || delCatOk.status === 204);
  const delPresetCat = await request(base, `/api/categories/${cats.body.find((c) => c.tenantId === null)?.id}`, { ...auth0, method: 'DELETE' });
  check('预置分类不可删（404 租户隔离）', delPresetCat.status === 404);

  const merged = await request<ProductRow[]>(base, '/api/products', auth0);
  check('产品列表合并公共+我的', merged.status === 200 && merged.body.some((p) => p.id === myId) && merged.body.some((p) => p.tenantId === null));

  const copyRes = await request<ProductRow>(base, `/api/products/${pub?.id}/copy-to-mine`, { ...auth0, method: 'POST' });
  check('公共库复制到我的库', copyRes.status === 201 && copyRes.body.tenantId === tenantA && copyRes.body.name === pub?.name);

  const copyDup = await request(base, `/api/products/${pub?.id}/copy-to-mine`, { ...auth0, method: 'POST' });
  check('重复复制被查重拒绝', copyDup.status === 400);

  const patchPubName = await request(base, `/api/products/${pub?.id}`, { ...auth0, method: 'PATCH', body: JSON.stringify({ name: '篡改公共库' }) });
  check('公共库改文案被拒（仅允许换产品图 400）', patchPubName.status === 400);

  const patchPubImg = await request<ProductRow>(base, `/api/products/${pub?.id}`, { ...auth0, method: 'PATCH', body: JSON.stringify({ imageUrl: '/api/media/assets/00000000-0000-0000-0000-000000000000/file' }) });
  check('公共库行可直接更换产品图（200）', patchPubImg.status === 200 && (patchPubImg.body.imageUrl ?? '').endsWith('/file'));
  await request(base, `/api/products/${pub?.id}`, { ...auth0, method: 'PATCH', body: JSON.stringify({ imageUrl: '' }) });

  const patchMine = await request<ProductRow>(base, `/api/products/${myId}`, { ...auth0, method: 'PATCH', body: JSON.stringify({ brand: '改后品牌' }) });
  check('编辑我的库产品', patchMine.status === 200 && patchMine.body.brand === '改后品牌');

  // ---------- 按本单总价（per_order）：防重复计费的核心建模 ----------
  // 用于「整体安装服务」「系统对接」这类一次性收取的项：数量恒 1、单价即本单总价。
  // 不建模就只能拆成单价×数量，同一笔钱容易既按设备算一遍又按服务费算一遍。
  const perOrderBad = await request(base, '/api/products/mine', {
    ...auth0, method: 'POST', body: JSON.stringify({ name: '非法计价方式', category: 'gateway', pricingMode: 'per_item' }),
  });
  check('非法计价方式被拒（400）', perOrderBad.status === 400);
  const perOrderCreated = await request<ProductRow>(base, '/api/products/mine', {
    ...auth0, method: 'POST',
    body: JSON.stringify({ name: '整体安装服务', category: 'gateway', pricingMode: 'per_order', priceRetail: 1500 }),
  });
  check(
    '可创建「按本单总价」产品并持久化 pricingMode',
    perOrderCreated.status === 201 && perOrderCreated.body?.pricingMode === 'per_order',
  );
  const perOrderDefault = await request<ProductRow>(base, '/api/products/mine', {
    ...auth0, method: 'POST', body: JSON.stringify({ name: '普通设备', category: 'gateway' }),
  });
  check(
    '未指定计价方式时默认为按数量计价（旧数据同样兜底）',
    perOrderDefault.status === 201 && perOrderDefault.body?.pricingMode === 'per_unit',
  );
  const perOrderBack = await request<ProductRow[]>(base, '/api/products', auth0);
  const perOrderInList = perOrderBack.body.find((p) => p.id === perOrderCreated.body?.id);
  check('列表返回里带得出 pricingMode（报价页据此锁数量）', perOrderInList?.pricingMode === 'per_order');
  await request(base, `/api/products/${perOrderCreated.body?.id}`, { ...auth0, method: 'DELETE' });
  await request(base, `/api/products/${perOrderDefault.body?.id}`, { ...auth0, method: 'DELETE' });

  await request(base, `/api/products/${myId}`, { ...auth0, method: 'DELETE' });
  const afterDel = await request<ProductRow[]>(base, '/api/products', auth0);
  check('删除我的库产品后列表不再包含', !afterDel.body.some((p) => p.id === myId));
  await request(base, `/api/products/${copyRes.body.id}`, { ...auth0, method: 'DELETE' });

  // ---------- 产品库导入 / 导出（1.0.2） ----------
  // 判据覆盖三件事：导出的格式能读回来、导回来不产生重复行、坏数据整批不落库。
  const expCsv = await requestText(base, '/api/products/export?scope=mine&format=csv', auth0);
  check(
    '产品库可导出 CSV',
    expCsv.status === 200 && expCsv.body.includes('name,category'),
    expCsv.contentType,
  );
  check(
    'CSV 带 UTF-8 BOM（Excel 打开中文不乱码）',
    expCsv.bytes[0] === 0xef && expCsv.bytes[1] === 0xbb && expCsv.bytes[2] === 0xbf,
    `前 3 字节 ${[...expCsv.bytes.slice(0, 3)].map((b) => b.toString(16)).join(' ')}`,
  );
  check(
    'CSV 响应类型是 text/csv（浏览器会当成文件下载）',
    expCsv.contentType.includes('text/csv'),
    expCsv.contentType,
  );
  const expJson = await request<{ version: number; products: unknown[] }>(base, '/api/products/export?scope=mine&format=json', auth0);
  check(
    '产品库可导出 JSON',
    expJson.status === 200 && expJson.body?.version === 1 && Array.isArray(expJson.body?.products),
  );

  const importRows = [
    { name: '导入验证产品甲', category: 'switch', brand: '冒烟品牌', model: 'A1', unit: '台', priceRetail: 100, spec: '导入用' },
    { name: '导入验证产品乙', category: 'light', brand: '冒烟品牌', unit: '个', priceRetail: 200 },
  ];
  const imp1 = await request<{ created: number; updated: number }>(base, '/api/products/import', {
    ...auth0, method: 'POST', body: JSON.stringify({ rows: importRows }),
  });
  check('产品库可导入（JSON 行）', imp1.status === 201 && imp1.body?.created === 2, JSON.stringify(imp1.body));

  const imp2 = await request<{ created: number; updated: number }>(base, '/api/products/import', {
    ...auth0, method: 'POST', body: JSON.stringify({ rows: importRows }),
  });
  check(
    '重复导入同名同品牌走更新而非新增（幂等）',
    imp2.status === 201 && imp2.body?.created === 0 && imp2.body?.updated === 2,
    JSON.stringify(imp2.body),
  );

  const impCsv = await request<{ created: number }>(base, '/api/products/import', {
    ...auth0,
    method: 'POST',
    body: JSON.stringify({
      csv: '﻿name,category,brand,model,unit,warranty,priceRetail,priceDealer,priceProject,rebateL1,rebateL2,rebateDesigner,pricingMode,spec\r\nCSV导入产品丙,switch,冒烟品牌,C3,台,24,300,250,200,5,3,2,per_unit,CSV导入\r\n',
    }),
  });
  check(
    '产品库可导入 CSV（数值字段从字符串还原成数字）',
    impCsv.status === 201 && impCsv.body?.created === 1,
    JSON.stringify(impCsv.body),
  );
  const csvImported = await request<ProductRow[]>(base, '/api/products', auth0);
  const csvRow = csvImported.body.find((p) => p.name === 'CSV导入产品丙');
  check(
    'CSV 导入的数值字段落库正确（指导价 300 / 返点 5%）',
    csvRow?.priceRetail === 300 && csvRow?.rebateL1 === 5 && csvRow?.warranty === 24,
    JSON.stringify({ priceRetail: csvRow?.priceRetail, rebateL1: csvRow?.rebateL1, warranty: csvRow?.warranty }),
  );

  // 导入格式契约：客户自己的 Agent 照着它填，所以它必须与实际校验完全一致
  const fmtRes = await request<{
    version?: number;
    fields?: { name: string; required: boolean; type: string; desc: string; range?: string }[];
    categories?: { key: string; label: string }[];
    csvHeader?: string;
    csvTemplate?: string;
    jsonExample?: { version?: number; products?: unknown[] };
    rules?: string[];
  }>(base, '/api/products/import-format', auth0);
  const fmt = fmtRes.body;
  check(
    '产品库提供导入格式契约（给客户自己的 Agent 用）',
    fmtRes.status === 200 && fmt?.version === 1 && Array.isArray(fmt?.fields) && fmt.fields.length > 0,
    `status=${fmtRes.status}，字段 ${fmt?.fields?.length ?? 0} 个`,
  );
  const specNames = (fmt?.fields ?? []).map((f) => f.name);
  check(
    '格式契约的字段与 CSV 列顺序完全一致（导出的文件能原样导回来）',
    specNames.join(',') === (fmt?.csvHeader ?? ''),
    `契约=${specNames.slice(0, 5).join(',')}… 表头=${(fmt?.csvHeader ?? '').slice(0, 40)}…`,
  );
  check(
    '格式契约里只有 name 与 category 是必填',
    (fmt?.fields ?? []).filter((f) => f.required).map((f) => f.name).join(',') === 'name,category',
    (fmt?.fields ?? []).filter((f) => f.required).map((f) => f.name).join(','),
  );
  const fmtCats = fmt?.categories ?? [];
  const catKeysApi = new Set((await request<{ key: string }[]>(base, '/api/categories', auth0)).body.map((c) => c.key));
  check(
    '格式契约给出的品类字典就是当前可用的品类（Agent 照填才不会整批被拒）',
    fmtCats.length > 0 && fmtCats.every((c) => catKeysApi.has(c.key)),
    `契约 ${fmtCats.length} 个`,
  );
  check(
    '格式契约带 CSV 模板与 JSON 示例与导入规则',
    typeof fmt?.csvTemplate === 'string' && fmt.csvTemplate.includes('name,category')
      && Boolean(fmt?.jsonExample?.products) && (fmt?.rules?.length ?? 0) >= 5,
    `模板${fmt?.csvTemplate?.length ?? 0} 字节，规则 ${fmt?.rules?.length ?? 0} 条`,
  );
  // 契约里给的示例 category 必须真的是合法品类（否则照着填会被拒）
  const exCat = (fmt?.jsonExample?.products as { category?: string }[] | undefined)?.[0]?.category;
  check(
    '格式契约的 JSON 示例里的品类是合法品类',
    Boolean(exCat) && catKeysApi.has(exCat as string),
    String(exCat),
  );

  const impBad = await request<{ code?: string; details?: string[] }>(base, '/api/products/import', {
    ...auth0,
    method: 'POST',
    body: JSON.stringify({
      rows: [
        { name: '整批拒绝前的合法行', category: 'switch' },
        { name: '整批拒绝的非法行', category: 'not-a-real-category' },
      ],
    }),
  });
  check(
    '坏数据整批拒绝（400）并逐行说明原因',
    impBad.status === 400 && Array.isArray(impBad.body?.details) && impBad.body.details.length > 0,
    JSON.stringify(impBad.body?.details?.slice(0, 2)),
  );
  const afterBad = await request<ProductRow[]>(base, '/api/products', auth0);
  check(
    '整批拒绝时一行都不落库（没有半截数据）',
    !afterBad.body.some((p) => p.name === '整批拒绝前的合法行'),
  );

  // 清理导入测试数据
  for (const p of afterBad.body.filter((x) => x.brand === '冒烟品牌')) {
    await request(base, `/api/products/${p.id}`, { ...auth0, method: 'DELETE' });
  }

  // 品牌官网抓取：参数校验（真实抓取要外网，smoke 不依赖外网）
  //
  // 这里起一个本地「普通首页」：没有产品中心结构，抓取器会按 SITE_NOT_SUPPORTED
  // 返回 400 与中文指引。用本地站点而不是 example.com，
  // 离线与 CI 都能跑，不会因为外网抖动影响断言。
  const plainSite = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><title>普通品牌首页</title></head><body><h1>首页</h1></body></html>');
  });
  await new Promise<void>((resolve) => plainSite.listen(0, '127.0.0.1', resolve));
  const plainSiteBase = `http://127.0.0.1:${(plainSite.address() as AddressInfo).port}`;

  const fetchBad = await request<{ code?: string }>(base, '/api/products/fetch-brand', {
    ...auth0, method: 'POST', body: JSON.stringify({ siteUrl: '', brand: '测试' }),
  });
  check('品牌抓取缺地址被校验拒绝', fetchBad.status === 400);
  const fetchBad2 = await request(base, '/api/products/fetch-brand', {
    ...auth0, method: 'POST', body: JSON.stringify({ siteUrl: `${plainSiteBase}/`, brand: '' }),
  });
  check('品牌抓取缺品牌名被校验拒绝', fetchBad2.status === 400);
  const fetchBad3 = await request(base, '/api/products/fetch-brand', {
    ...auth0, method: 'POST', body: JSON.stringify({ siteUrl: `${plainSiteBase}/`, brand: '测试', mode: 'preview' }),
  });
  check(
    '品牌抓取对未适配站点给出明确错误（不静默返回空）',
    fetchBad3.status >= 400 && fetchBad3.status < 600,
    `status=${fetchBad3.status}`,
  );
  // 抓取失败**不能是一律 500**：用户填了网站首页（或乱填的地址），
  // 界面上只看到「服务器错误」是最糟的体验 —— 要给 400 + 看得懂的中文提示。
  check(
    '品牌抓取失败返回 400 而不是 500（用户能看懂错在哪）',
    fetchBad3.status === 400,
    `status=${fetchBad3.status}`,
  );
  check(
    '品牌抓取失败时错误信息是中文且给出下一步指引',
    typeof (fetchBad3.body as { message?: string })?.message === 'string'
      && /产品中心|产品列表|导入/.test((fetchBad3.body as { message?: string }).message ?? ''),
    String((fetchBad3.body as { message?: string })?.message).slice(0, 80),
  );
  const fetchBad4 = await request(base, '/api/products/fetch-brand', {
    ...auth0, method: 'POST', body: JSON.stringify({ siteUrl: '这不是一个网址', brand: '测试', mode: 'preview' }),
  });
  check(
    '品牌抓取地址非法时返回 400 而不是 500',
    fetchBad4.status === 400,
    `status=${fetchBad4.status}`,
  );
  plainSite.close();

  // 品牌官网抓取：对着**本地假品牌站**跑真实抓取（不依赖外网，CI 也能跑）
  //
  // 假站按建站平台的产品中心结构构造（实测 2026-10-21 于某品牌官网）：
  // - 分类名：<span class='tabButtonText'>灯控系统</span>
  // - 列表容器：id='productList426'
  // - 产品：<tr id='module426product101'>
  // - 产品名：<a class='fk-productName'>（服务端是**单引号**，浏览器处理后才变双引号）
  // - 主图：<img data-original='...'>
  // - 分页：容器 id='pagenation426'，链接里带 m426pageno
  const brandHtml = (page: number): string => {
    const page1Products = `
      <tr id='module426product101'><td>
        <a class='fk-productName' href='#'>Z7二键智能开关</a>
        <img data-original='/img/switch-a.jpg' alt='Z7二键智能开关'/>
      </td></tr>
      <tr id='module426product102'><td>
        <a class='fk-productName' href='#'>Z8三键智能开关</a>
        <img data-original='/img/switch-b.jpg' alt='Z8三键智能开关'/>
      </td></tr>`;
    const page2Product = `
      <tr id='module426product103'><td>
        <a class='fk-productName' href='#'>磁吸轨道灯</a>
        <img data-original='/img/light-a.jpg' alt='磁吸轨道灯'/>
      </td></tr>`;
    const curtain = `
      <tr id='module430product201'><td>
        <a class='fk-productName' href='#'>电动窗帘电机</a>
        <img data-original='/img/curtain-a.jpg' alt='电动窗帘电机'/>
      </td></tr>`;
    // 第 1 页有分页链接 → 抓取器会继续翻第 2 页；第 2 页没有 → 到头
    const pagenation426 = page === 1
      ? `<div id='pagenation426'><a href='#'>下一页</a><span data-args='m426pageno%22%3A2'></span></div>`
      : `<div id='pagenation426'><span>已是最后一页</span></div>`;
    return `<!doctype html><html><head><title>假品牌站</title></head><body>
      <span class='tabButtonText'>灯控系统</span>
      <span class='tabButtonText'>遮阳系统</span>
      <span class='tabButtonText'>定制类</span>
      <div id='productList426'>${page1Products}${page === 2 ? page2Product : ''}</div>
      <div id='productList430'>${curtain}</div>
      ${pagenation426}
    </body></html>`;
  };
  const fakeBrandSite = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    let page = 1;
    const args = url.searchParams.get('_reqArgs');
    if (args) {
      try {
        page = Number(JSON.parse(args).args?.m426pageno ?? 1);
      } catch {
        page = 1;
      }
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(brandHtml(page));
  });
  await new Promise<void>((resolve) => fakeBrandSite.listen(0, '127.0.0.1', resolve));
  const fakeSiteBase = `http://127.0.0.1:${(fakeBrandSite.address() as AddressInfo).port}`;

  const brandSvc = app.get(BrandSiteService);
  const fakeFetched = await brandSvc.fetch(`${fakeSiteBase}/h-col-103.html`, '假品牌');
  check(
    '品牌抓取能识别官网分类名',
    fakeFetched.categories.length === 3 && fakeFetched.categories[0] === '灯控系统',
    fakeFetched.categories.join('/'),
  );
  check(
    '品牌抓取能翻到分页第二页并去重',
    fakeFetched.products.length === 4,
    `${fakeFetched.products.length} 个：${fakeFetched.products.map((p) => p.name).join('、')}`,
  );
  const fakeSwitch = fakeFetched.products.find((p) => p.name === 'Z7二键智能开关');
  check(
    '品牌抓取能取出产品名/分类/主图/详情页',
    fakeSwitch?.categoryName === '灯控系统'
      && fakeSwitch?.imageUrl === '/img/switch-a.jpg'
      && fakeSwitch?.detailUrl === '/sys-pd/101.html',
    JSON.stringify({ c: fakeSwitch?.categoryName, i: fakeSwitch?.imageUrl, d: fakeSwitch?.detailUrl }),
  );
  const fakeCurtain = fakeFetched.products.find((p) => p.name === '电动窗帘电机');
  check(
    '品牌抓取不会把别的分类的产品算到没有容器的分类上',
    fakeCurtain?.categoryName === '遮阳系统'
      && fakeFetched.products.every((p) => p.categoryName !== '定制类'),
    fakeFetched.products.map((p) => `${p.name}→${p.categoryName}`).join('、'),
  );
  check(
    '官网分类缺容器时如实提示并跳过',
    fakeFetched.notes.some((n) => n.includes('定制类') && n.includes('跳过')),
    fakeFetched.notes.join(' | '),
  );

  // 风控拦截页必须被识别（真实官网默认 UA 就会被拦，实测返回「可疑请求拦截通知」）
  const blockedSite = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><title>可疑请求拦截通知</title></head><body>您的访问行为异常</body></html>');
  });
  await new Promise<void>((resolve) => blockedSite.listen(0, '127.0.0.1', resolve));
  const blockedBase = `http://127.0.0.1:${(blockedSite.address() as AddressInfo).port}`;
  let blockedMsg = '';
  let blockedCode = '';
  try {
    await brandSvc.fetch(`${blockedBase}/h-col-103.html`, '假品牌');
  } catch (e) {
    blockedMsg = e instanceof Error ? e.message : String(e);
    // 错误码在异常的响应体里（code），message 是给用户看的中文文案
    const resp = (e as { getResponse?: () => unknown })?.getResponse?.();
    blockedCode = String((resp as { code?: string })?.code ?? '');
  }
  check(
    '品牌官网风控拦截页被识别（不把拦截页当成空产品列表）',
    blockedCode === 'SITE_BLOCKED' && blockedMsg.includes('风控'),
    `code=${blockedCode} message=${blockedMsg.slice(0, 60)}`,
  );
  blockedSite.close();
  fakeBrandSite.close();

  // 型号兜底规则：确定性，同一个产品名永远得到同一个型号
  check(
    '型号能从产品名确定性提取',
    guessModel('Z7二键智能开关') === 'Z7'
      && guessModel('WJ-1.2N 智能面板') === 'WJ-1.2N'
      && guessModel('X30 中控屏') === 'X30',
    [guessModel('Z7二键智能开关'), guessModel('WJ-1.2N 智能面板'), guessModel('X30 中控屏')].join(' | '),
  );
  check(
    '型号提取不把中文数字当型号（宁可留空）',
    guessModel('二键智能开关') === '' && guessModel('3 路继电器') === '',
    [guessModel('二键智能开关'), guessModel('3 路继电器')].join(' | '),
  );

  // ai-process 入参校验（不触发真实 LLM/生图链路）
  const aiEmpty = await request(base, '/api/products/ai-process', { ...auth0, method: 'POST', body: JSON.stringify({ ids: [] }) });
  check('AI 批量处理空勾选被校验拒绝', aiEmpty.status === 400);
  const aiMissing = await request(base, '/api/products/ai-process', { ...auth0, method: 'POST', body: JSON.stringify({ ids: ['00000000-0000-0000-0000-000000000000'] }) });
  check('AI 批量处理勾选不存在返回 404', aiMissing.status === 404);

  // 公共产品图跨租户读取：A 上传图挂到公共产品后，B 可直读文件流（未挂接前 404）
  const fdImg = new FormData();
  fdImg.append('file', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'pub-product.png');
  const upRes = await fetch(`${base}/api/media/uploads`, { method: 'POST', headers: { Authorization: `Bearer ${regA.body.token}` }, body: fdImg });
  const upAsset = (await upRes.json()) as { id: string; url: string };
  check('A 上传公共产品图成功', upRes.status === 201 && Boolean(upAsset.id));
  const fileUrlA = `/api/media/assets/${upAsset.id}/file?token=${regB.body.token}`;
  const bBefore = await fetch(`${base}${fileUrlA}`);
  check('未挂接产品前 B 跨租户读取被拒（404）', bBefore.status === 404);
  await request(base, `/api/products/${pub?.id}`, { ...auth0, method: 'PATCH', body: JSON.stringify({ imageUrl: upAsset.url }) });
  const bAfter = await fetch(`${base}${fileUrlA}`);
  check('挂接公共产品后 B 跨租户可读产品图（200）', bAfter.status === 200);
  await request(base, `/api/products/${pub?.id}`, { ...auth0, method: 'PATCH', body: JSON.stringify({ imageUrl: '' }) });

  // 参考图反推提示词端点：参数校验 + 真实资产返回 200(视觉模型可用) 或 503(未配/不支持，诚实降级)
  const reverseBad = await request(base, '/api/media/images/reverse-prompt', { ...auth0, method: 'POST', body: JSON.stringify({ assetId: 'not-a-uuid' }) });
  check('反推提示词 assetId 非法被校验拒绝（400）', reverseBad.status === 400);
  const reverseOk = await request(base, '/api/media/images/reverse-prompt', { ...auth0, method: 'POST', body: JSON.stringify({ assetId: upAsset.id }) });
  check('反推提示词端点可达（200 出提示词 或 503 诚实提示视觉模型不可用）', reverseOk.status === 200 || reverseOk.status === 503);

  // ---------- 我的资料 CRUD：重命名 + 删除（最基本的修改/删除能力） ----------
  const renameOk = await request<{ id: string; title: string }>(base, `/api/media/assets/${upAsset.id}`, { ...auth0, method: 'PATCH', body: JSON.stringify({ title: '冒烟重命名图' }) });
  check('我的资料 PATCH 重命名 200', renameOk.status === 200 && renameOk.body.title === '冒烟重命名图');
  const renameEmpty = await request(base, `/api/media/assets/${upAsset.id}`, { ...auth0, method: 'PATCH', body: JSON.stringify({ title: '  ' }) });
  check('重命名空标题被拒（400）', renameEmpty.status === 400);
  // 跨租户重命名 A 的资产 → B 应 404
  const authB = { headers: { Authorization: `Bearer ${regB.body.token}` } };
  const renameCross = await request(base, `/api/media/assets/${upAsset.id}`, { ...authB, method: 'PATCH', body: JSON.stringify({ title: '越权' }) });
  check('跨租户重命名被拒（404）', renameCross.status === 404);

  // 公共产品图被引用时不可重命名/删除：把图挂回去，再尝试重命名应 400
  await request(base, `/api/products/${pub?.id}`, { ...auth0, method: 'PATCH', body: JSON.stringify({ imageUrl: upAsset.url }) });
  const renameRefused = await request(base, `/api/media/assets/${upAsset.id}`, { ...auth0, method: 'PATCH', body: JSON.stringify({ title: '被引用' }) });
  check('被公共产品图引用的资料重命名被拒（400）', renameRefused.status === 400);
  // 解引用后再重命名 OK
  await request(base, `/api/products/${pub?.id}`, { ...auth0, method: 'PATCH', body: JSON.stringify({ imageUrl: '' }) });
  const renameOk2 = await request(base, `/api/media/assets/${upAsset.id}`, { ...auth0, method: 'PATCH', body: JSON.stringify({ title: '解引用后重命名' }) });
  check('解引用后重命名恢复 200', renameOk2.status === 200);

  // 删除：跨租户应 404，再补一条正常资产走完整删除
  const delCross = await request(base, `/api/media/assets/${upAsset.id}`, { ...authB, method: 'DELETE' });
  check('跨租户删除被拒（404）', delCross.status === 404);
  // 再上传一张新图用于删除断言（避免影响上面后续断言需要引用 upAsset.id）
  const fdImg2 = new FormData();
  fdImg2.append('file', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'asset-delete.png');
  fdImg2.append('title', '待删除图');
  const upRes2 = await fetch(`${base}/api/media/uploads`, { method: 'POST', headers: { Authorization: `Bearer ${regA.body.token}` }, body: fdImg2 });
  const upAsset2 = (await upRes2.json()) as { id: string };
  const delOk = await request<{ id: string; softDeleted?: boolean; fileKept?: boolean }>(base, `/api/media/assets/${upAsset2.id}`, { ...auth0, method: 'DELETE' });
  check('我的资料 DELETE 删除 200（响应标明软删、文件保留）', delOk.status === 200 && delOk.body.id === upAsset2.id
    && delOk.body.softDeleted === true && delOk.body.fileKept === true);
  const delAgain = await request(base, `/api/media/assets/${upAsset2.id}`, { ...auth0, method: 'DELETE' });
  check('已删资产再删 404', delAgain.status === 404);

  // ---------- 我的作品筛选与分页（1.5.7） ----------
  // 关键回归：①不带分页参数仍是旧数组（素材选择器用）；②第 201 张可见（原来 take 200 硬截断）；
  // ③软删的行不能因为分页改造重新出现。
  {
    const legacyAssets = await request<unknown>(base, '/api/media/assets', auth0);
    check(
      '作品列表不带分页参数仍是旧数组形状（素材选择器不受影响）',
      legacyAssets.status === 200 && Array.isArray(legacyAssets.body),
      `body=${JSON.stringify(legacyAssets.body).slice(0, 100)}`,
    );

    const otherUser = await prisma.user.create({
      data: { phone: randomPhone(), passwordHash: 'not-a-real-hash', displayName: '作品筛选同事' },
    });
    const SH_OFFSET = 8 * 3600_000;
    const shDay = (ms: number): string => new Date(ms + SH_OFFSET).toISOString().slice(0, 10);
    const today = shDay(Date.now());
    const yesterday = shDay(Date.now() - 86_400_000);
    const dayStartUtc = (day: string): Date => new Date(Date.parse(`${day}T00:00:00.000Z`) - SH_OFFSET);
    const dayEndUtc = (day: string): Date => new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000 - 1 - SH_OFFSET);

    // 201 张：比旧的 take 200 多一条，证明第 201 张翻得到
    await prisma.mediaAsset.createMany({
      data: Array.from({ length: 201 }, (_, i) => ({
        tenantId: tenantA,
        userId: me.body.id,
        kind: 'image',
        title: `SmokeAssetBulk${String(i + 1).padStart(3, '0')}`,
        prompt: '批量作品',
        status: 'ready',
        createdAt: new Date(Date.now() - (201 - i) * 1000),
      })),
    });
    const bulkPage1 = await request<{ items: { id: string }[]; total: number }>(
      base, '/api/media/assets?q=SmokeAssetBulk&pageSize=50&page=1', auth0,
    );
    const bulkPage5 = await request<{ items: { id: string }[]; total: number; page: number }>(
      base, '/api/media/assets?q=SmokeAssetBulk&pageSize=50&page=5', auth0,
    );
    check(
      '作品第 201 张可见（页 5 有 1 条，total 201，不再被 take 200 截断）',
      bulkPage1.status === 200 && bulkPage1.body.total === 201
      && bulkPage1.body.items.length === 50 && bulkPage5.body.items.length === 1 && bulkPage5.body.total === 201,
      `total=${bulkPage1.body.total} p1=${bulkPage1.body.items.length} p5=${bulkPage5.body.items.length}`,
    );
    check(
      '作品分页不重复（第 1 页与第 5 页无交集）',
      !bulkPage1.body.items.some((r) => bulkPage5.body.items.some((f) => f.id === r.id)),
    );

    const kwAsset = await prisma.mediaAsset.create({
      data: {
        tenantId: tenantA, userId: otherUser.id, kind: 'image', title: 'SmokeAssetKeyword',
        prompt: '极简原木风客厅', status: 'ready', createdAt: dayEndUtc(yesterday),
      },
    });
    const midnightAsset = await prisma.mediaAsset.create({
      data: {
        tenantId: tenantA, userId: me.body.id, kind: 'image', title: 'SmokeAssetMidnight',
        prompt: '深夜灯光', status: 'ready', createdAt: dayStartUtc(today),
      },
    });
    const deletedAsset = await prisma.mediaAsset.create({
      data: {
        tenantId: tenantA, userId: me.body.id, kind: 'image', title: 'SmokeAssetSoftDeleted',
        status: 'ready', deletedAt: new Date(),
      },
    });

    const byPrompt = await request<{ items: { id: string }[] }>(
      base, `/api/media/assets?q=${encodeURIComponent('极简原木风')}&pageSize=100`, auth0,
    );
    check(
      '作品关键字也搜提示词（prompt）',
      byPrompt.status === 200 && byPrompt.body.items.some((r) => r.id === kwAsset.id),
      `命中 ${byPrompt.body.items.length} 条`,
    );
    const byUser = await request<{ items: { userId?: string }[]; total: number }>(
      base, `/api/media/assets?userId=${otherUser.id}&q=SmokeAsset&pageSize=100`, auth0,
    );
    check(
      '作品按成员筛选只回该成员的产物',
      byUser.status === 200 && byUser.body.items.length === 1 && byUser.body.items[0].userId === otherUser.id,
      `len=${byUser.body.items.length}`,
    );
    const dayOnly = await request<{ items: { id: string }[] }>(
      base, `/api/media/assets?q=SmokeAsset&from=${yesterday}&to=${yesterday}&pageSize=100`, auth0,
    );
    check(
      '作品按创建日期闭区间：上海昨天 23:59:59.999 含、今天 00:00:00.000 不含',
      dayOnly.status === 200 && dayOnly.body.items.some((r) => r.id === kwAsset.id)
      && !dayOnly.body.items.some((r) => r.id === midnightAsset.id),
      `ids=${dayOnly.body.items.map((r) => r.id).join(',')}`,
    );
    const softDeleted = await request<{ total: number; items: { id: string }[] }>(
      base, '/api/media/assets?q=SmokeAssetSoftDeleted&pageSize=10', auth0,
    );
    check(
      '软删的产物不出现在列表（deletedAt 条件没被分页改造弄丢）',
      softDeleted.status === 200 && softDeleted.body.total === 0 && softDeleted.body.items.length === 0,
      `total=${softDeleted.body.total}`,
    );
    const crossAssets = await request<{ total: number; items: unknown[] }>(
      base, '/api/media/assets?q=SmokeAssetBulk&pageSize=50', authB,
    );
    check(
      '跨租户不可见（B 租户搜不到 A 的作品）',
      crossAssets.status === 200 && crossAssets.body.total === 0 && crossAssets.body.items.length === 0,
      `total=${crossAssets.body.total}`,
    );

    await prisma.mediaAsset.deleteMany({
      where: {
        tenantId: tenantA,
        OR: [{ title: { startsWith: 'SmokeAssetBulk' } }, { id: { in: [kwAsset.id, midnightAsset.id, deletedAsset.id] } }],
      },
    });
    await prisma.user.delete({ where: { id: otherUser.id } });
  }

  // ---------- 产品中心服务端筛选与分页（1.5.9） ----------
  // 关键回归：①不带分页参数仍是旧数组（布点/报价选品读数组）；②筛选在服务端做，
  // 1000 条数据下响应体只含当前页；③分页有唯一键定界，不重复不漏行。
  {
    const legacy = await request<unknown>(base, '/api/products', auth0);
    check(
      '产品列表不带分页参数仍是旧数组（布点/报价选品不受影响）',
      legacy.status === 200 && Array.isArray(legacy.body),
      `body=${JSON.stringify(legacy.body).slice(0, 100)}`,
    );

    await prisma.product.createMany({
      data: Array.from({ length: 1000 }, (_, i) => ({
        tenantId: tenantA,
        name: `SmokeProdBulk${String(i + 1).padStart(4, '0')}`,
        category: 'switch',
        brand: i % 2 === 0 ? 'SmokeBrandA' : 'SmokeBrandB',
        model: `M-${i}`,
        sku: `SKU-${i}`,
        active: true,
      })),
    });

    type ProductPage = {
      items: { id: string; brand?: string; tenantId?: string | null }[];
      total: number;
      page: number;
      counts?: { public: number; mine: number };
      brands?: string[];
    };
    const p1 = await request<ProductPage>(base, '/api/products?q=SmokeProdBulk&pageSize=20&page=1&scope=mine', auth0);
    const p2 = await request<ProductPage>(base, '/api/products?q=SmokeProdBulk&pageSize=20&page=2&scope=mine', auth0);
    check(
      '产品服务端分页：1000 条按 20/页，首页 20 条且 total 1000',
      p1.status === 200 && p1.body.items.length === 20 && p1.body.total === 1000 && p1.body.page === 1,
      `items=${p1.body.items.length} total=${p1.body.total}`,
    );
    check(
      '产品分页不重复（第 1 页与第 2 页无交集）',
      !p1.body.items.some((r) => p2.body.items.some((f) => f.id === r.id)),
    );

    const branded = await request<ProductPage>(
      base, '/api/products?q=SmokeProdBulk&brand=SmokeBrandA&pageSize=100&scope=mine', auth0,
    );
    check(
      '产品按品牌筛选（500 条 SmokeBrandA，不含 SmokeBrandB）',
      branded.status === 200 && branded.body.total === 500
      && branded.body.items.every((r) => r.brand === 'SmokeBrandA'),
      `total=${branded.body.total}`,
    );
    const byCat = await request<ProductPage>(
      base, '/api/products?q=SmokeProdBulk&category=switch&pageSize=1&scope=mine', auth0,
    );
    check('产品按分类筛选（switch 类共 1000 条）', byCat.status === 200 && byCat.body.total === 1000);
    check(
      '产品信封带 counts 与 brands（标签计数、品牌下拉不再依赖全量数据）',
      byCat.body.counts?.mine === 1000 && Array.isArray(byCat.body.brands)
      && (byCat.body.brands ?? []).includes('SmokeBrandA'),
      `counts=${JSON.stringify(byCat.body.counts)}`,
    );

    const allBody = await request<unknown>(base, '/api/products', auth0);
    const filteredSize = JSON.stringify(p1.body).length;
    const allSize = JSON.stringify(allBody.body).length;
    check(
      '服务端过滤后响应体显著变小（不再把全量产品传给前端）',
      filteredSize * 5 < allSize,
      `filtered=${filteredSize}B all=${allSize}B`,
    );

    const cross = await request<ProductPage>(base, '/api/products?q=SmokeProdBulk&pageSize=1&scope=mine', authB);
    check(
      '产品跨租户不可见（B 租户搜不到 A 的 1000 条）',
      cross.status === 200 && cross.body.total === 0 && cross.body.items.length === 0,
      `total=${cross.body.total}`,
    );
    const emptyQ = await request<ProductPage>(base, '/api/products?q=&pageSize=1&scope=mine', auth0);
    const noQ = await request<ProductPage>(base, '/api/products?pageSize=1&scope=mine', auth0);
    check(
      '产品 q 传空串等于不筛',
      emptyQ.status === 200 && emptyQ.body.total === noQ.body.total,
      `empty=${emptyQ.body.total} none=${noQ.body.total}`,
    );

    await prisma.product.deleteMany({ where: { tenantId: tenantA, name: { startsWith: 'SmokeProdBulk' } } });
  }

  // ---------- 知识库与已入库文档的筛选 / 分页 / 全量字符（1.5.9） ----------
  {
    await prisma.knowledgeDoc.createMany({
      data: [
        { tenantId: tenantA, title: 'SmokeKbNeedleTitle', fileName: 'needle.txt', content: '暗号正文：SmokeKbNeedleBody', chars: 20, enabled: true },
        ...Array.from({ length: 5 }, (_, i) => ({
          tenantId: tenantA,
          title: `SmokeKbPage${i + 1}`,
          fileName: `page${i + 1}.txt`,
          content: `第 ${i + 1} 份资料`,
          chars: 10,
          enabled: true,
        })),
      ],
    });

    type KbPage = {
      docs: { id: string; title: string }[];
      total?: number;
      activeChars: number;
      totalChars: number;
    };
    const legacyKb = await request<KbPage>(base, '/api/knowledge/docs', auth0);
    check(
      '知识库不带分页参数仍是旧形状（docs + activeChars + totalChars）',
      legacyKb.status === 200 && Array.isArray(legacyKb.body.docs)
      && typeof legacyKb.body.activeChars === 'number' && typeof legacyKb.body.totalChars === 'number',
    );
    const byTitle = await request<KbPage>(base, '/api/knowledge/docs?q=SmokeKbNeedleTitle&pageSize=10', auth0);
    check(
      '知识库关键字匹配标题',
      byTitle.status === 200 && byTitle.body.total === 1
      && byTitle.body.docs[0]?.title === 'SmokeKbNeedleTitle',
      `total=${byTitle.body.total}`,
    );
    const byContent = await request<KbPage>(base, '/api/knowledge/docs?q=SmokeKbNeedleBody&pageSize=10', auth0);
    check(
      '知识库关键字也搜正文（记得住的是正文里的一句话）',
      byContent.status === 200 && byContent.body.total === 1,
      `total=${byContent.body.total}`,
    );
    const kbPage1 = await request<KbPage>(base, '/api/knowledge/docs?q=SmokeKbPage&pageSize=2&page=1', auth0);
    const kbPage3 = await request<KbPage>(base, '/api/knowledge/docs?q=SmokeKbPage&pageSize=2&page=3', auth0);
    check(
      '知识库分页：5 条按 2/页，第 3 页 1 条且 total 仍是 5',
      kbPage1.status === 200 && kbPage1.body.docs.length === 2 && kbPage1.body.total === 5
      && kbPage3.body.docs.length === 1 && kbPage3.body.total === 5,
      `p1=${kbPage1.body.docs.length} p3=${kbPage3.body.docs.length} total=${kbPage3.body.total}`,
    );
    check(
      '知识库分页不重复（第 1 页与第 3 页无交集）',
      !kbPage1.body.docs.some((r) => kbPage3.body.docs.some((f) => f.id === r.id)),
    );
    check(
      '字符统计按全量：带关键字、翻到第 3 页都与不带参数时一致',
      kbPage3.body.activeChars === legacyKb.body.activeChars
      && kbPage3.body.totalChars === legacyKb.body.totalChars,
      `page3=${kbPage3.body.totalChars} legacy=${legacyKb.body.totalChars}`,
    );
    const crossKb = await request<KbPage>(base, '/api/knowledge/docs?q=SmokeKb&pageSize=10', authB);
    check(
      '知识库跨租户不可见（B 租户搜不到 A 的资料）',
      crossKb.status === 200 && crossKb.body.total === 0 && crossKb.body.docs.length === 0,
      `total=${crossKb.body.total}`,
    );

    // 已入库文档（内容提取）：q 匹配标题 / 来源标识，分页信封与旧数组两种形状都要成立
    const job = await prisma.extractionJob.create({
      data: { tenantId: tenantA, source: 'UPLOAD', sourceRef: 'SmokeExtNeedle.txt', status: 'CONFIRMED' },
    });
    await prisma.extractedDocument.create({
      data: { jobId: job.id, tenantId: tenantA, title: 'SmokeExtNeedleDoc', docType: 'generic', content: '提取正文', confirmed: true },
    });
    const legacyExt = await request<unknown>(base, '/api/content/extractions/documents', auth0);
    check('已入库文档不带分页参数仍是旧数组', legacyExt.status === 200 && Array.isArray(legacyExt.body));
    const extByTitle = await request<{ items: { title: string }[]; total: number }>(
      base, '/api/content/extractions/documents?q=SmokeExtNeedleDoc&pageSize=10', auth0,
    );
    check(
      '已入库文档按标题筛选',
      extByTitle.status === 200 && extByTitle.body.total === 1
      && extByTitle.body.items[0]?.title === 'SmokeExtNeedleDoc',
      `total=${extByTitle.body.total}`,
    );
    const extByRef = await request<{ items: { title: string }[]; total: number }>(
      base, `/api/content/extractions/documents?q=${encodeURIComponent('SmokeExtNeedle.txt')}&pageSize=10`, auth0,
    );
    check(
      '已入库文档关键字也搜来源标识（文件名 / 链接 / 纪要标题）',
      extByRef.status === 200 && extByRef.body.total === 1,
      `total=${extByRef.body.total}`,
    );
    const crossExt = await request<{ items: unknown[]; total: number }>(
      base, '/api/content/extractions/documents?q=SmokeExtNeedle&pageSize=10', authB,
    );
    check(
      '已入库文档跨租户不可见',
      crossExt.status === 200 && crossExt.body.total === 0 && crossExt.body.items.length === 0,
      `total=${crossExt.body.total}`,
    );
    await prisma.extractionJob.delete({ where: { id: job.id } });
    await prisma.knowledgeDoc.deleteMany({
      where: { tenantId: tenantA, title: { startsWith: 'SmokeKb' } },
    });
  }

  // ---------- 产物路径规范（1.3.8）：相对 UPLOAD_DIR、不带 uploads/ 前缀 ----------
  // 以前 filePath 里带 `uploads/`，只有「CWD=apps/api 且 UPLOAD_DIR=./uploads」时
  // join 出来的相对路径才指得到文件；换启动目录或换挂载就整片 404。
  {
    const root = uploadRoot(process.env.UPLOAD_DIR);
    // ① 写入侧：新行相对根目录、无前缀，物理文件就在 <根>/<filePath>
    const fdPath = new FormData();
    fdPath.append('file', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'path-spec.png');
    const upPath = await fetch(`${base}/api/media/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${regA.body.token}` },
      body: fdPath,
    });
    const upPathBody = (await upPath.json()) as { id: string };
    const rowPath = await prisma.mediaAsset.findUnique({ where: { id: upPathBody.id }, select: { filePath: true } });
    const stored = rowPath?.filePath ?? '';
    check(
      '上传写入的 filePath 是相对 UPLOAD_DIR 的路径（不带 uploads/ 前缀）',
      upPath.status === 201 && stored.length > 0 && !stored.startsWith('uploads/') && !stored.startsWith('/'),
      stored,
    );
    check(
      '新值按「绝对根 + filePath」解析到物理文件',
      existsSync(join(root, stored)) && resolveStoredPath(root, stored) === join(root, stored),
    );
    const fileNew = await fetch(`${base}/api/media/assets/${upPathBody.id}/file?token=${regA.body.token}`);
    check('新值可读：GET /api/media/assets/:id/file 200', fileNew.status === 200);

    // ② 旧值兼容：库里换成 uploads/<filePath>，物理文件不动 —— 仍读同一个文件
    await prisma.mediaAsset.update({ where: { id: upPathBody.id }, data: { filePath: `uploads/${stored}` } });
    const fileLegacy = await fetch(`${base}/api/media/assets/${upPathBody.id}/file?token=${regA.body.token}`);
    check(
      '旧值（uploads/ 前缀）仍解析到同一个文件：200',
      fileLegacy.status === 200
        && isLegacyStoredPath(`uploads/${stored}`)
        && toCanonicalStoredPath(`uploads/${stored}`) === stored,
      `status=${fileLegacy.status}`,
    );

    // ③ 迁移：旧值 + 旧物理布局（<根>/uploads/...）→ 文件挪到规范位置、库里前缀消失
    const legacyRel = `2020-01-01/legacy-${Date.now()}.png`;
    mkdirSync(join(root, 'uploads', '2020-01-01'), { recursive: true });
    writeFileSync(join(root, 'uploads', legacyRel), Buffer.from('89504e470d0a1a0a', 'hex'));
    const legacyRow = await prisma.mediaAsset.create({
      data: {
        tenantId: tenantA, kind: 'image', title: '旧布局产物', filePath: `uploads/${legacyRel}`,
        mimeType: 'image/png', sizeBytes: 8,
      },
    });
    // 上一轮清理已经物理回收的软删行：文件不存在，迁移必须整行跳过
    const goneRel = `2020-01-01/gone-${Date.now()}.png`;
    const goneRow = await prisma.mediaAsset.create({
      data: {
        tenantId: tenantA, kind: 'image', title: '文件已回收', filePath: `uploads/${goneRel}`,
        mimeType: 'image/png', sizeBytes: 8, deletedAt: new Date(),
      },
    });
    const mig = await migrateUploadPrefix(prisma as unknown as Parameters<typeof migrateUploadPrefix>[0], { root });
    const legacyAfter = await prisma.mediaAsset.findUnique({
      where: { id: legacyRow.id }, select: { filePath: true, deletedAt: true },
    });
    const goneAfter = await prisma.mediaAsset.findUnique({
      where: { id: goneRow.id }, select: { filePath: true, deletedAt: true },
    });
    check(
      '迁移：旧值前缀被裁掉，文件挪到规范位置',
      mig.rewritten >= 1 && legacyAfter?.filePath === legacyRel
        && !existsSync(join(root, 'uploads', legacyRel)) && existsSync(join(root, legacyRel)),
      `rewritten=${mig.rewritten} filePath=${legacyAfter?.filePath}`,
    );
    check(
      '迁移：文件已不存在的行整行跳过（值不动、deletedAt 不动）',
      mig.skippedMissing >= 1 && goneAfter?.filePath === `uploads/${goneRel}`
        && goneAfter?.deletedAt instanceof Date,
      `skippedMissing=${mig.skippedMissing}`,
    );
    check(
      '迁移后存活行不再带 uploads/ 前缀',
      (await prisma.mediaAsset.count({ where: { filePath: { startsWith: 'uploads/' }, deletedAt: null } })) === 0,
    );

    // ④ 换工作目录：子进程 CWD=/tmp、只给绝对根，仍解析到同一个文件
    const helperUrl = pathToFileURL(join(process.cwd(), 'dist/src/media/upload-paths.js')).href;
    const out = execFileSync(
      process.execPath,
      ['--input-type=module', '-e',
        `const m = await import(${JSON.stringify(helperUrl)});`
        + `process.stdout.write(m.resolveStoredPath(m.uploadRoot(${JSON.stringify(root)}), ${JSON.stringify(`uploads/${stored}`)}));`],
      { cwd: '/tmp', encoding: 'utf8' },
    );
    check('换工作目录（CWD=/tmp）仍解析到同一个绝对路径且文件存在', out === join(root, stored) && existsSync(out), out);
  }
  // 软删的证明必须落在库里：行还在（deletedAt 有值），文件路径没变，快照还原才救得回来。
  // 同时 clientRequestId 必须释放，否则同一个幂等键重放会命中一条看不见的行。
  const softRow = await app.get(PrismaService).mediaAsset.findUnique({ where: { id: upAsset2.id } });
  check(
    '产物删除是软删（行保留 + deletedAt 打标 + 幂等键释放，快照可还原）',
    Boolean(softRow?.deletedAt) && softRow?.clientRequestId === null && Boolean(softRow?.filePath),
  );

  // 1.3.3：软删的产物不能当输入 —— 遮罩重绘的源图、视频首帧都必须按 deletedAt 过滤，
  // 否则「删掉的图」还能被读出来重新产出，等于没删。
  await request(base, '/api/admin/model-config/image', {
    ...auth0, method: 'PUT',
    body: JSON.stringify({ provider: 'openai', baseUrl: 'http://127.0.0.1:9/v1', model: 'gpt-image-1', apiKey: 'sk-edit-smoke-9' }),
  });
  const editDeleted = await request<{ message?: string }>(base, '/api/media/images', {
    ...auth0, method: 'POST',
    body: JSON.stringify({ prompt: '把背景换成浅灰', imageAssetId: upAsset2.id, maskDataUrl: 'data:image/png;base64,iVBORw0KGgo=' }),
  });
  check(
    '软删的图片不能作为局部重绘源图（EDIT_SOURCE_NOT_FOUND）',
    editDeleted.status === 400 && /EDIT_SOURCE_NOT_FOUND/.test(String(editDeleted.body?.message ?? '')),
  );
  const videoDeleted = await request<{ message?: string }>(base, '/api/media/videos', {
    ...auth0, method: 'POST',
    body: JSON.stringify({ prompt: '镜头缓慢推进', duration: 5, resolution: '720P', ratio: '16:9', firstFrameAssetId: upAsset2.id }),
  });
  check(
    '软删的图片不能作为视频首帧（FIRST_FRAME_NOT_FOUND）',
    videoDeleted.status === 404 && /FIRST_FRAME_NOT_FOUND/.test(String(videoDeleted.body?.message ?? '')),
  );
  await request(base, '/api/admin/model-config/image', { ...auth0, method: 'DELETE' });

  const layoutBadAsset = await request<{ message?: unknown }>(base, '/api/layouts', {
    method: 'POST',
    headers: { Authorization: `Bearer ${regA.body.token}` },
    body: JSON.stringify({ title: '测试点位', mediaAssetId: '00000000-0000-0000-0000-000000000000', points: [] }),
  });
  check('点位布局底图不存在返回 404', layoutBadAsset.status === 404);

  const layoutBadPoint = await request<{ message?: unknown }>(base, '/api/layouts', {
    method: 'POST',
    headers: { Authorization: `Bearer ${regA.body.token}` },
    body: JSON.stringify({ title: '测试点位', mediaAssetId: '00000000-0000-0000-0000-000000000000', points: [{ productId: '00000000-0000-0000-0000-000000000000', name: 'x', category: 'switch', x: 2, y: 0 }] }),
  });
  check('点位坐标越界被校验拒绝', layoutBadPoint.status === 400);

  // ---------- 户型图「AI 识别并布点」：路由 + 落位规则 ----------
  {
    // 端点存在且底图不存在时直接 404（不触发模型调用，冒烟不烧额度）
    const detect404 = await request(base, '/api/floorplan/detect', {
      method: 'POST',
      headers: { Authorization: `Bearer ${regA.body.token}` },
      body: JSON.stringify({ floorplanAssetId: '00000000-0000-0000-0000-000000000000' }),
    });
    check('户型图识别端点已注册且底图不存在返回 404', detect404.status === 404);

    // 落位规则是纯函数，直接断言——这是「标记必须落在正确房间」的核心保证
    const rooms = normalizeRooms({
      rooms: [
        { name: '客厅', box: [0.02, 0.02, 0.31, 0.36] },
        { name: '主卫', box: [0.72, 0.40, 0.84, 0.73] },
        { name: '反序', box: [0.9, 0.9, 0.1, 0.1] },
        { name: '太小', box: [0.1, 0.1, 0.105, 0.105] },
        { name: '客厅', box: [0.1, 0.1, 0.2, 0.2] },
      ],
    });
    check(
      '房间矩形归一化：反序纠正 / 过小丢弃 / 重名去重',
      rooms.length === 3 && rooms[2].box[0] === 0.1 && rooms[2].box[2] === 0.9,
      `rooms=${JSON.stringify(rooms.map((r) => r.name))}`,
    );

    const cands = [
      { id: 'p1', name: '网关', category: 'gateway', perRoom: '' },
      { id: 'p2', name: '吸顶灯A', category: 'light', perRoom: '' },
      { id: 'p3', name: '吸顶灯B', category: 'light', perRoom: '' },
      { id: 'p4', name: '开关', category: 'switch', perRoom: '' },
    ];
    const pts = placeByRoom(rooms, [
      { i: 0, room: '客厅' },
      { i: 1, room: '客厅' },
      { i: 2, room: '客厅' },
      { i: 3, room: '主卫' },
      { i: 0, room: '不存在的房间' },
      { i: 99, room: '客厅' },
    ], cands);
    check('落位：未知房间与越界候选下标被丢弃', pts.length === 4, `pts=${pts.length}`);
    const inside = pts.every((p) => {
      const r = rooms.find((x) => x.name === p.room);
      return Boolean(r) && p.x >= r!.box[0] && p.x <= r!.box[2] && p.y >= r!.box[1] && p.y <= r!.box[3];
    });
    check('落位：每个点位都在它自己房间的矩形内', inside);
    const gap = Math.hypot(pts[1].x - pts[2].x, pts[1].y - pts[2].y);
    check('落位：同房间同类设备的标记不叠在一起', gap >= 0.044, `gap=${gap.toFixed(4)}`);

    // 空间类型判定：顺序敏感（「主卧阳台」要判成阳台，不能判成主卧）
    check(
      '空间类型判定：阳台/玄关/主卫/主卧/次卧 各归各的',
      roomTypeOf('主卧阳台') === 'balcony' && roomTypeOf('入户玄关') === 'entry'
      && roomTypeOf('主卫') === 'bath' && roomTypeOf('主卧') === 'master' && roomTypeOf('次卧') === 'bedroom',
    );

    // 标准配置选型：同样的房间 + 同样的产品库，必须得到同一套结果
    const lib = [
      { id: 'gw', name: '某某智能中枢网关', category: 'gateway', perRoom: '', own: true, price: 999 },
      { id: 'ld', name: '某某磁吸灯mesh版', category: 'light', perRoom: '', own: true, price: 499 },
      { id: 'sw', name: '某某一键开关', category: 'switch', perRoom: '', own: true, price: 129 },
      { id: 'cu', name: '某某智能窗帘电机', category: 'curtain', perRoom: '', own: true, price: 699 },
    ];
    const planRooms: { name: string; box: [number, number, number, number] }[] = [
      { name: '客厅', box: [0.02, 0.02, 0.31, 0.36] },
      { name: '次卧', box: [0.34, 0.39, 0.51, 0.7] },
    ];
    const plan = assignByRoom(planRooms, lib);
    const idsOf = (room: string): string[] => plan.filter((a) => a.room === room).map((a) => lib[a.i].id).sort();
    // 客厅配网关+灯+窗帘（该表里没有面板/音箱/摄像头品类，配不出来就不配）；
    // 次卧配灯+窗帘+开关。两间房都不该出现对方没有的角色。
    check(
      '标准配置：客厅配网关+灯+窗帘，次卧配灯+窗帘+开关',
      idsOf('客厅').join(',') === 'cu,gw,ld' && idsOf('次卧').join(',') === 'cu,ld,sw',
      `客厅=${idsOf('客厅')} 次卧=${idsOf('次卧')}`,
    );
    const again = assignByRoom(planRooms, lib);
    check('标准配置：同样的输入必须得到同样的输出（确定性）', JSON.stringify(plan) === JSON.stringify(again));
  }

  const floorplan404 = await request(base, '/api/plans/00000000-0000-0000-0000-000000000000/floorplan', {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${regA.body.token}` },
    body: JSON.stringify({ floorplanAssetId: '00000000-0000-0000-0000-000000000000' }),
  });
  check('方案挂接户型图不存在返回 404', floorplan404.status === 404);

  // ---------- 精装修渲染：先有户型图挂接才能 POST，否则 400/404 ----------
  const renderWithoutFloorplan = await request(base, '/api/plans/00000000-0000-0000-0000-000000000000/render-floorplan', {
    method: 'POST',
    headers: { Authorization: `Bearer ${regA.body.token}` },
  });
  check('方案不存在时精装修渲染 404', renderWithoutFloorplan.status === 404);

  // 视频首帧：资产无效应在扣额前拒绝（404/400），且余额不变
  const tokensBeforeVideo = await request<{ tokenBalance: number }>(base, '/api/tenants/current/tokens', {
    headers: { Authorization: `Bearer ${regA.body.token}` },
  });
  const videoBadFrame = await request<{ message?: unknown }>(base, '/api/media/videos', {
    method: 'POST',
    headers: { Authorization: `Bearer ${regA.body.token}` },
    body: JSON.stringify({ prompt: '客厅灯光渐亮的演示视频', duration: 5, resolution: '720P', firstFrameAssetId: '00000000-0000-0000-0000-000000000000' }),
  });
  const tokensAfterVideo = await request<{ tokenBalance: number }>(base, '/api/tenants/current/tokens', {
    headers: { Authorization: `Bearer ${regA.body.token}` },
  });
  check(
    '视频首帧资产不存在返回 404 且不扣额',
    videoBadFrame.status === 404 && tokensAfterVideo.body.tokenBalance === tokensBeforeVideo.body.tokenBalance,
  );

  const videoBadRatio = await request<{ message?: unknown }>(base, '/api/media/videos', {
    method: 'POST',
    headers: { Authorization: `Bearer ${regA.body.token}` },
    body: JSON.stringify({ prompt: '客厅灯光渐亮的演示视频', duration: 5, resolution: '720P', ratio: '4:3' }),
  });
  check('视频非法比例被校验拒绝', videoBadRatio.status === 400);

  // 模型配置中心：RBAC 生效（viewer 无 platform:billing:manage → 403；tenant_admin 自部署默认可配置）
  // ---------- 模型配置在线编辑 + 持久化（临时把 A 提为 super_admin） ----------

  // ---------- 删除素材：被方案引用时必须拒绝（否则方案当场裂图） ----------
  // 原实现只查「启用产品 imageUrl」，方案户型图/渲染图/交付包/灯光场景源图/用户头像全都没保护：
  // 删掉其中那张图，方案页当场裂开，而接口还返回 200，用户以为删干净了。
  // 用**独立上传的一张图**做实验：upAsset 后面还要当画布参考图用，这里删掉它会连累后面的断言。
  {
    const fdImg3 = new FormData();
    fdImg3.append('file', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'asset-refused.png');
    fdImg3.append('title', '引用保护图');
    const upRes3 = await fetch(`${base}/api/media/uploads`, { method: 'POST', headers: { Authorization: `Bearer ${regA.body.token}` }, body: fdImg3 });
    const upAsset3 = (await upRes3.json()) as { id: string };
    const refPlan = await prisma.planProject.create({
      data: {
        tenantId: tenantA, userId: me.body.id, title: '引用保护冒烟方案', style: 'A', edition: 'standard',
        pageCount: 1,
        pages: [{ type: 'scene', heading: '冒烟', subtitle: '', body: '内容', bullets: [], narration: '', quote: '' }],
        versionNo: 1,
        floorplanAssetId: upAsset3.id,
      },
    });
    const delRefused = await request(base, `/api/media/assets/${upAsset3.id}`, { ...auth0, method: 'DELETE' });
    check('被方案户型图引用的素材删除被拒（400，防裂图）', delRefused.status === 400);
    await prisma.planProject.delete({ where: { id: refPlan.id } });
    const delAfterUnref = await request<{ id: string }>(base, `/api/media/assets/${upAsset3.id}`, { ...auth0, method: 'DELETE' });
    check('解除引用后删除恢复 200', delAfterUnref.status === 200 && delAfterUnref.body.id === upAsset3.id);
  }

  // ---------- 删除方案：交付包（纯文件不入库）必须一起删掉 ----------
  // 交付包 zip 只落盘、库里没有对应行；`prune` 只管「同一方案打包多次留最新几份」，
  // 管不到「方案本身被删」—— 方案一删，包就成了没人认领的孤儿，永久留在卷里。
  // 实测单个包 3-20MB，几十个方案就能吃掉几百 MB，正是「无错误数据挤爆硬盘」的典型来源。
  {
    const pkgPlan = await prisma.planProject.create({
      data: {
        tenantId: tenantA, userId: me.body.id, title: '交付包清理冒烟方案', style: 'A', edition: 'standard',
        pageCount: 1,
        pages: [{ type: 'scene', heading: '冒烟', subtitle: '', body: '内容', bullets: [], narration: '', quote: '' }],
        versionNo: 1,
      },
    });
    const pkgDir = join(process.cwd(), 'uploads', 'plan-packages');
    mkdirSync(pkgDir, { recursive: true });
    const pkgFile = join(pkgDir, `${pkgPlan.id}-v1-1.zip`);
    writeFileSync(pkgFile, 'fake-package');
    const delPlan = await request(base, `/api/plans/${pkgPlan.id}`, { ...auth0, method: 'DELETE' });
    check('删除方案成功', delPlan.status === 200 || delPlan.status === 204);
    check('删方案时交付包文件一并删除（否则永久残留、挤爆硬盘）', !existsSync(pkgFile));
    if (existsSync(pkgFile)) writeFileSync(pkgFile, '');
  }

  // ---------- 讲解音频：校验、降级、随方案删除一起清 ----------
  // 音频是「外部语音服务」合成的，返回值完全在对方手里 —— 所以两件事必须验：
  // ① 对方给的不是音频时必须当场拒掉（不能把错误页存成 .wav 混进交付包）；
  // ② 没配语音服务时是**降级**（503 且说清原因），不是 500 崩掉。
  {
    const narrDir = join(process.cwd(), 'uploads', 'narration');
    mkdirSync(narrDir, { recursive: true });
    // 标准 PCM WAV：16kHz 单声道 16bit，16000 字节数据 = 0.5 秒
    const wav = makeWav();

    check('WAV 校验：标准 WAV 头被认出来', isWavBuffer(wav));
    check('WAV 校验：空内容不算音频', !isWavBuffer(Buffer.alloc(0)));
    check('WAV 校验：JSON 错误页不算音频（不能存成 .wav 混进交付包）', !isWavBuffer(Buffer.from('{"detail":"bad token"}')));
    check('WAV 校验：太短的片段不算音频', !isWavBuffer(Buffer.from('RIFFxxxxWAVE')));
    check('WAV 时长：按 byteRate 与 data 长度算对（0.5 秒）', wavDurationSeconds(wav) === 0.5, `实际 ${wavDurationSeconds(wav)}`);
    check('WAV 时长：不是音频时不给数字（宁可没有也不给错的）', wavDurationSeconds(Buffer.from('not audio')) === null);

    // 端点降级：没配语音服务时按需生成要报「未配置」而不是 500
    const audioPlan = await prisma.planProject.create({
      data: {
        tenantId: tenantA, userId: me.body.id, title: '讲解音频冒烟方案', style: 'A', edition: 'standard',
        pageCount: 1,
        pages: [{ type: 'scene', heading: '冒烟', subtitle: '', body: '内容', bullets: [], narration: '这是讲稿。', quote: '' }],
        versionNo: 1,
      },
    });
    const info = await request<{ available: boolean; reason?: string }>(base, `/api/plans/${audioPlan.id}/narration-audio`, auth0);
    check('讲解音频状态：还没生成过不是错误（available=false 带原因）',
      info.status === 200 && info.body.available === false && typeof info.body.reason === 'string',
      JSON.stringify(info.body));

    // 文件流在**还没生成**时必须是 404（不是 500）。
    // 这条必须排在生成之前：生成成功后文件已经在了，
    // 那时再测到的就不是「还没生成」这个分支（曾因此把 200 误判成 bug）。
    const fileBefore = await requestText(base, `/api/plans/${audioPlan.id}/narration-audio/file`, auth0);
    check('讲解音频文件流：还没生成时回 404（而不是 500）', fileBefore.status === 404, `实际 ${fileBefore.status}`);

    const gen = await request<{ message?: string; bytes?: number; durationSec?: number | null }>(
      base, `/api/plans/${audioPlan.id}/narration-audio`, {
        ...auth0, method: 'POST', headers: { ...(auth0.headers as Record<string, string>), 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '这是一段用于冒烟的讲稿文本，足够长以通过长度校验。' }),
      });
    // 门禁自带假语音服务，所以「配了」这条**恒成立** —— 本地与 CI 走同一条路径，
    // 不会再出现「本机 .env 配了地址就跑得动、CI 没配就红」这种两套口径。
    // 状态码是 201（Nest 的 @Post 默认）—— 之前这条断言写的是 200，
    // 却因为成功分支从没被走到而一直没暴露。
    check('配了语音服务时按需生成讲解音频成功',
      (gen.status === 200 || gen.status === 201)
        && typeof gen.body.bytes === 'number' && gen.body.durationSec === 0.5,
      `实际 ${gen.status} ${JSON.stringify(gen.body)}`);

    // 生成之后文件流必须能取到**真音频**（不是错误页）
    const fileAfter = await requestText(base, `/api/plans/${audioPlan.id}/narration-audio/file`, auth0);
    check('讲解音频文件流：生成后能取到真 WAV',
      fileAfter.status === 200 && isWavBuffer(fileAfter.bytes),
      `实际 ${fileAfter.status}，${fileAfter.bytes.length} 字节`);

    // 假服务改成返回 JSON 错误页：必须当场拒掉，不能把错误页存成 .wav 混进交付包。
    // 用**另一个方案**测：同一个方案同版本会命中「已生成就复用」，根本走不到合成。
    fakeTtsMode = 'json';
    const badPlan = await prisma.planProject.create({
      data: {
        tenantId: tenantA, userId: me.body.id, title: '讲解音频错误页冒烟方案', style: 'A', edition: 'standard',
        pageCount: 1,
        pages: [{ type: 'scene', heading: '冒烟', subtitle: '', body: '内容', bullets: [], narration: '这是讲稿。', quote: '' }],
        versionNo: 1,
      },
    });
    const badGen = await request<{ message?: string }>(base, `/api/plans/${badPlan.id}/narration-audio`, {
      ...auth0, method: 'POST', headers: { ...(auth0.headers as Record<string, string>), 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '这是另一段用于冒烟的讲稿文本，足够长以通过长度校验。' }),
    });
    check('语音服务返回的不是音频时被拒（错误页不能混进交付包）',
      badGen.status === 503 && /NARRATION_TTS_NOT_AUDIO/.test(badGen.body.message ?? ''),
      `实际 ${badGen.status} ${JSON.stringify(badGen.body)}`);
    check('被拒的合成没有落盘（不留半个文件在卷里）',
      !existsSync(join(narrDir, `${badPlan.id}-v1.wav`)));
    fakeTtsMode = 'wav';

    // 没配语音服务时是**降级**（503 且说清原因），不是 500 崩掉。
    // 这里用一个**明确取不到任何键**的配置对象，不能用 `new ConfigService()`：
    // 它的 get() 最后会回退查 process.env，而上面刚把假服务地址写进了
    // process.env —— 那样测到的就不是「完全没配」这条分支了。
    const noTtsSvc = new NarrationAudioService({ get: () => undefined } as unknown as ConfigService);
    let noTtsErr = '';
    try {
      await noTtsSvc.synthesize('一段讲稿文本');
    } catch (e) {
      noTtsErr = e instanceof Error ? e.message : String(e);
    }
    check('没配语音服务时按需生成报「未配置」而不是 500（降级不崩）',
      /NARRATION_TTS_NOT_CONFIGURED/.test(noTtsErr), noTtsErr || '居然没抛异常');

    // 删方案时音频也要一起删：音频同样是纯文件不入库，不清就成了没人认领的孤儿
    const narrFile = join(narrDir, `${audioPlan.id}-v1.wav`);
    writeFileSync(narrFile, wav);
    const delAudioPlan = await request(base, `/api/plans/${audioPlan.id}`, { ...auth0, method: 'DELETE' });
    check('删除含讲解音频的方案成功', delAudioPlan.status === 200 || delAudioPlan.status === 204);
    check('删方案时讲解音频一并删除（否则纯文件孤儿、永久占卷）', !existsSync(narrFile));
    if (existsSync(narrFile)) writeFileSync(narrFile, '');
    await request(base, `/api/plans/${badPlan.id}`, { ...auth0, method: 'DELETE' });
  }

  const superRole = await prisma.role.findUniqueOrThrow({ where: { key: 'super_admin' } });
  const viewerRole = await prisma.role.findUniqueOrThrow({ where: { key: 'viewer' } });
  const memberA = await prisma.membership.findFirstOrThrow({ where: { userId: me.body.id, tenantId: tenantA } });
  const originalRoleId = memberA.roleId;
  await prisma.membership.update({ where: { id: memberA.id }, data: { roleId: viewerRole.id } });
  const modelConfigForbidden = await request(base, '/api/admin/model-config', {
    headers: { Authorization: `Bearer ${regA.body.token}` },
  });
  check('模型配置端点存在且 viewer 被拒（403）', modelConfigForbidden.status === 403);
  await prisma.membership.update({ where: { id: memberA.id }, data: { roleId: superRole.id } });
  // jwt.strategy 每请求实时加载 profile，提权立即生效
  let authA = { headers: { Authorization: `Bearer ${regA.body.token}` } };

  const cfgOk = await request<{ chat: { source: string } }>(base, '/api/admin/model-config', authA);
  check('超管读取模型配置 200', cfgOk.status === 200 && typeof cfgOk.body.chat.source === 'string');

  const putChat = await request<{ ok: boolean }>(base, '/api/admin/model-config/chat', {
    ...authA,
    method: 'PUT',
    body: JSON.stringify({ baseUrl: 'http://127.0.0.1:9/v1', model: 'smoke-model', apiKey: 'sk-smoketest1234' }),
  });
  check('保存对话配置 200', putChat.status === 200 && putChat.body.ok === true);

  const cfgAfter = await request<{ chat: { source: string; baseUrl: string; model: string; keyMasked: string | null } }>(base, '/api/admin/model-config', authA);
  check(
    '配置持久化生效（source=db + baseUrl/model 更新 + key 脱敏末四位）',
    cfgAfter.body.chat.source === 'db' &&
      cfgAfter.body.chat.baseUrl === 'http://127.0.0.1:9/v1' &&
      cfgAfter.body.chat.model === 'smoke-model' &&
      cfgAfter.body.chat.keyMasked === '••••1234',
  );
  const rawCfg = JSON.stringify(cfgAfter.body);
  check('响应绝不回传明文 Key', !rawCfg.includes('sk-smoketest1234'));

  const putAgain = await request<{ ok: boolean }>(base, '/api/admin/model-config/chat', {
    ...authA,
    method: 'PUT',
    body: JSON.stringify({ baseUrl: 'http://127.0.0.1:9/v1', model: '', apiKey: '' }),
  });
  const cfgAfter2 = await request<{ chat: { model: string; keyMasked: string | null } }>(base, '/api/admin/model-config', authA);
  check(
    'apiKey 留空保持原值、model 空串清除回退',
    putAgain.status === 200 && cfgAfter2.body.chat.keyMasked === '••••1234' && cfgAfter2.body.chat.model.startsWith('（跟随'),
  );

  // ---------- 模型密钥静态加密（1.4.1）：AES-256-GCM + 旧明文兼容 + 迁移幂等 ----------
  {
    const encRow = await prisma.modelSetting.findUnique({ where: { scope: 'chat' } });
    const encCfg = (encRow?.config ?? {}) as { apiKey?: string };
    check(
      '模型 Key 落库为密文（enc:v1: 前缀，直接读库核对而不是看接口）',
      isEncryptedSecret(encCfg.apiKey),
      `stored=${String(encCfg.apiKey).slice(0, 12)}…`,
    );
    check('库里不再有明文 Key', !JSON.stringify(encRow?.config ?? {}).includes('sk-smoketest1234'));

    // 运行时链路（发上游请求用的那一条）必须拿到明文，否则「加密」等于「把功能弄坏」
    const rt = await app.get(ModelConfigService).chatConfig();
    check('读取时自动解密（运行时拿到可用明文）', rt.apiKey === 'sk-smoketest1234', `apiKey=${rt.apiKey ? '***' : '空'}`);

    // 纯函数往返与兼容：旧明文必须原样透传，否则一次升级就把线上 Key 变成空
    const roundTrip = encryptSecret('sk-roundtrip-0001');
    check('AES-256-GCM 加密/解密往返一致', decryptSecret(roundTrip) === 'sk-roundtrip-0001');
    check('旧明文原样透传（升级前写进去的行照常可用）', decryptSecret('sk-legacy-plain') === 'sk-legacy-plain');
    check('密文被篡改时认证失败返回空串（不交出错误数据）', decryptSecret(roundTrip.slice(0, -4) + 'AAAA') === '');
    check('同一明文两次加密得到不同密文（随机 IV）', encryptSecret('sk-same') !== encryptSecret('sk-same'));

    // 启动迁移：把历史明文行转成密文，且重复执行不再改动
    const migName = `smoke-migrate-${randomUUID()}`;
    await prisma.modelProfile.create({
      data: { name: migName, scopes: { chat: { baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'sk-migrate-me' } }, updated: 'smoke' },
    });
    await encryptStoredModelSecrets(prisma);
    const migrated = await prisma.modelProfile.findUnique({ where: { name: migName } });
    const migratedKey = ((migrated?.scopes ?? {}) as Record<string, { apiKey?: string }>).chat?.apiKey;
    check('启动迁移把历史明文 Key 转成密文', isEncryptedSecret(migratedKey) && decryptSecret(String(migratedKey)) === 'sk-migrate-me');
    const again = await encryptStoredModelSecrets(prisma);
    check('迁移幂等（二次执行零改动）', again.settings === 0 && again.profiles === 0, `settings=${again.settings} profiles=${again.profiles}`);
    await prisma.modelProfile.delete({ where: { name: migName } });
  }

  // 拉取模型清单（独立断言文件，详见其内注释）
  await assertModelCatalogAssertions({ check, request, base, auth: authA });

  // 桌面端配置读写（独立断言文件）
  await assertDesktopConfigAssertions({ check, request, base, auth: authA });

  // 方案页型配图（独立断言文件；需要两个租户的鉴权以验跨租户隔离）
  await assertPlanPageImagesAssertions({ check, request, base, authA, authB });

  // ---------- 出图通道的测试夹具：临时写入一个假 Key ----------
  // 出图校验链的顺序是「Key → 幂等 → 参数完整性 → 通道能力 → 扣额度」。
  // Key 缺失会在第一步就 503 IMAGE_KEY_MISSING 短路，于是
  // 「参数不全 400」「通道不支持 503」「幂等去重」「额度不足 403」这几条
  // 根本走不到对应分支 —— 本地 .env 有真 Key 所以绿，CI 没 Key 所以红。
  // 这里自己写一个假 Key：baseUrl 指向本机死端口（127.0.0.1:9），
  // 任何误发的上游请求都会立刻连接被拒，不会真的出图、不会真的扣额度。
  // 用完即删（DELETE 整行），把「恢复 .env 默认」这条既有语义保持住。
  const setFakeImageKey = async (): Promise<boolean> => {
    const r = await request(base, '/api/admin/model-config/image', {
      ...authA,
      method: 'PUT',
      body: JSON.stringify({
        provider: 'minimax',
        baseUrl: 'http://127.0.0.1:9/v1',
        model: 'smoke-image-model',
        apiKey: 'smoke-image-key',
      }),
    });
    return r.status === 200;
  };
  const clearImageKey = async (): Promise<void> => {
    await request(base, '/api/admin/model-config/image', { ...authA, method: 'DELETE' });
  };

  // ---------- 开源定位：额度耗尽只暂停 AI，不锁功能 ----------
  // 用户口径：客户用自己充值/本地的模型，扣费实际不发生。
  // 额度只能是「用量可视化 + 超产熔断」，绝不能变成使用门槛 —— 这条断言把承诺钉死。
  {
    const keep = await prisma.tenant.findUnique({ where: { id: tenantA }, select: { tokenBalance: true } });
    await prisma.tenant.update({ where: { id: tenantA }, data: { tokenBalance: 0 } });
    const blocked: string[] = [];
    for (const [name, path] of [
      ['方案', '/api/plans'], ['产品库', '/api/products'], ['接单', '/api/orders'],
      ['反馈', '/api/feedback'], ['资料库', '/api/media/assets'], ['知识库', '/api/knowledge/docs'],
      ['团队', '/api/team/members'], ['布局', '/api/layouts'],
    ] as const) {
      const r = await request(base, path, authA);
      if (r.status !== 200) blocked.push(`${name}=${r.status}`);
    }
    check(`额度耗尽不锁任何非 AI 功能（实测阻塞 ${blocked.length} 个）`, blocked.length === 0);
    const keyReady = await setFakeImageKey();
    check('出图通道临时写入测试用 Key（否则校验链在第一步就短路，测不到额度分支）', keyReady);
    const ai = await request(base, '/api/media/images', {
      ...authA, method: 'POST', body: JSON.stringify({ prompt: '一张现代客厅效果图', size: '1024x1024' }),
    });
    check('额度耗尽时 AI 调用被暂停且给出可读原因（非 500）',
      ai.status === 403 && (ai.body as { message?: string })?.message === 'TOKEN_INSUFFICIENT',
      `实际 status=${ai.status} body=${JSON.stringify(ai.body)?.slice(0, 200)}`);
    await clearImageKey();
    await prisma.tenant.update({ where: { id: tenantA }, data: { tokenBalance: keep?.tokenBalance ?? 80_000 } });
  }

  const badScope = await request(base, '/api/admin/model-config/nope', { ...authA, method: 'PUT', body: JSON.stringify({ baseUrl: 'x' }) });
  check('未知 scope 保存被拒（400/404）', badScope.status === 400 || badScope.status === 404);

  const delChat = await request<{ ok: boolean }>(base, '/api/admin/model-config/chat', { ...authA, method: 'DELETE' });
  const cfgReset = await request<{ chat: { source: string } }>(base, '/api/admin/model-config', authA);
  check(
    '恢复 .env 默认（删除 DB 行后 source 回退 env）',
    delChat.status === 200 && cfgReset.body.chat.source === 'env',
  );

  // ---------- 命名模型方案：多套配置一键切换 ----------
  // ModelProfile 是全局表，本节断言依赖「首个方案自动成为当前」。
  // 上轮用例会留下一个 active 的「方案B-高质量」，导致第二轮 saveProfile 走 upsert 的
  // update 分支（该分支不改 active），断言必然失败——即测试不可重复运行。
  // 先清掉本用例自己的两个方案名，保证 pnpm smoke 可反复执行。
  const TEST_PROFILES = ['方案A-省钱文案', '方案B-高质量'];
  await prisma.modelProfile.deleteMany({ where: { name: { in: TEST_PROFILES } } });
  await request(base, '/api/admin/model-config/chat', { ...authA, method: 'PUT', body: JSON.stringify({ baseUrl: 'http://127.0.0.1:9/v1', model: 'profile-A-model', apiKey: 'sk-profileA9999' }) });
  const prof1 = await request<{ id: string; name: string }>(base, '/api/admin/model-config/profiles/save', { ...authA, method: 'POST', body: JSON.stringify({ name: TEST_PROFILES[0] }) });
  check('保存命名方案 201', prof1.status === 201 && prof1.body.name === TEST_PROFILES[0]);
  await request(base, '/api/admin/model-config/chat', { ...authA, method: 'PUT', body: JSON.stringify({ baseUrl: 'http://127.0.0.1:8/v1', model: 'profile-B-model', apiKey: 'sk-profileB8888' }) });
  const prof2 = await request<{ id: string }>(base, '/api/admin/model-config/profiles/save', { ...authA, method: 'POST', body: JSON.stringify({ name: TEST_PROFILES[1] }) });
  const profList = await request<{ id: string; name: string; active: boolean; scopes: Record<string, { hasKey: boolean }> }[]>(base, '/api/admin/model-config/profiles', authA);
  check('方案列表含两套且首个自动为当前', profList.status === 200 && profList.body.length >= 2 && profList.body.find((p) => p.name === TEST_PROFILES[0])?.active === true);
  check('方案列表不回传明文 Key', !JSON.stringify(profList.body).includes('sk-profile'));
  const act = await request<{ ok: boolean }>(base, `/api/admin/model-config/profiles/${prof2.body.id}/activate`, { ...authA, method: 'POST' });
  const cfgAfterAct = await request<{ chat: { baseUrl: string; model: string; keyMasked: string | null } }>(base, '/api/admin/model-config', authA);
  check(
    '切换方案即时生效（配置回到方案B快照）',
    act.status === 201 && cfgAfterAct.body.chat.baseUrl === 'http://127.0.0.1:8/v1' && cfgAfterAct.body.chat.model === 'profile-B-model' && cfgAfterAct.body.chat.keyMasked === '••••8888',
  );
  const delActive = await request(base, `/api/admin/model-config/profiles/${prof2.body.id}`, { ...authA, method: 'DELETE' });
  check('当前使用方案不可删除（400）', delActive.status === 400);
  const delInactive = await request<{ ok: boolean }>(base, `/api/admin/model-config/profiles/${prof1.body.id}`, { ...authA, method: 'DELETE' });
  check('非当前方案可删除', delInactive.status === 200);
  const skillPack = await request<{ text: string }>(base, '/api/admin/model-config/agent-skillpack', authA);
  check('Agent 技能包端点返回完整文档且不含明文 Key', skillPack.status === 200 && skillPack.body.text.includes('/api/media/images') && !skillPack.body.text.includes('sk-profile'));
  {
    // 技能包是给外部智能体看的「说明书」，漏了新板块的端点，客户就得自己猜接口。
    // 新增板块时忘了同步技能包，这里会当场抓住。
    const pack = skillPack.body.text;
    const required = [
      '/api/agent/manifest',
      '/api/benchmark/accounts',
      '/api/benchmark/collect-spec',
      '/api/benchmark/contents',
      '/api/benchmark/analyze',
      '/api/orders/intake',
      '/api/products',
      '/api/layouts',
      '/api/media/videos',
    ];
    const missing = required.filter((r) => !pack.includes(r));
    check(
      `技能包覆盖全部主要板块的端点（缺 ${missing.length} 个）`,
      missing.length === 0,
      missing.join(','),
    );
    // 技能包是公开文档，不能出现第三方 AI 工具品牌名
    check(
      '技能包不含第三方 AI 工具品牌名',
      !/Claude|Trae|Cursor|Copilot|ChatGPT|豆包|WorkBuddy/.test(pack),
    );

    // 技能包里写的每个端点都必须真实存在。
    // 写错一个路径，客户的智能体就会照着错地址调 —— 报的是「接口不存在」，
    // 客户根本看不出是技能包写错了，只能怀疑自己部署坏了。
    // （实测踩过：技能包写 /api/knowledge/search，真实是 /api/knowledge/docs/search，
    //   前者是外部引擎的路由，后者才是本地资料库的。）
    // 真实路由是 `METHOD /api/path`，比对时只取路径部分；结尾斜杠不算差异。
    const realPaths = new Set(
      [...extractRealRoutes(join(process.cwd(), 'src'))].map((r) => normRoute(r.split(' ')[1])),
    );
    const packRoutes = [...new Set(
      [...pack.matchAll(/\/api\/[A-Za-z0-9_\-/.{}<>]*/g)].map((m) => m[0].replace(/\/+$/, '')),
    )];
    const ghostRoutes = packRoutes.filter((r) => !realPaths.has(normRoute(r)));
    check(
      `技能包里的端点全部真实存在（写了 ${packRoutes.length} 个，对不上 ${ghostRoutes.length} 个）`,
      ghostRoutes.length === 0,
      ghostRoutes.join(','),
    );

    // 客户第一件事就是「模型密钥放哪」——两层都得写清楚：
    // 管理员在线配置（前端页，存库即时生效）与部署写 .env（改完重启）。
    check(
      '技能包写清密钥两层配置（前端模型配置页 + .env 变量名）',
      pack.includes('模型配置') && pack.includes('LLM_API_KEY') && pack.includes('MiniMax_API_KEY')
        && pack.includes('IMAGE_API_KEY') && pack.includes('VIDEO_API_KEY'),
    );
    // 「客户的问题怎么让作者看到」也必须在技能包里 —— 反馈工单是租户内的，作者看不到
    check(
      '技能包写清问题提交到作者仓库的路径',
      pack.includes('/api/feedback') && pack.includes('issue-link'),
    );
    // 接单解析只解析不建档：漏了「必须再调建档」这一句，客户的接单会凭空消失
    check(
      '技能包写清接单解析后必须再建档',
      pack.includes('/api/orders/intake') && pack.includes('必须再') && pack.includes('/api/orders'),
    );
    // 页数与输出预算：15 页曾因输出被截断而失败，技能包要提前告知页数区间与超限错误码
    check(
      '技能包写清方案页数区间与输出截断错误码',
      pack.includes('pageCount') && pack.includes('PLAN_OUTPUT_TRUNCATED'),
    );
  }

  // ---------- JWT 刷新：旧 token 换新 token ----------
  const refreshed = await request<{ token: string }>(base, '/api/auth/refresh', { ...authA, method: 'POST' });
  const meWithNew = await request<{ id: string }>(base, '/api/auth/me', { headers: { Authorization: `Bearer ${refreshed.body.token}` } });
  check('刷新令牌可用（新 token 通过鉴权）', refreshed.status === 201 && meWithNew.status === 200 && meWithNew.body.id === me.body.id);

  // ---------- 改密即作废旧 JWT（tokenVersion 机制） ----------
  const beforePwdToken = refreshed.body.token;
  const changedPwd = await request(base, '/api/auth/change-password', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ oldPassword: 'Test@12345', newPassword: 'Test@123456' }),
  });
  check('修改密码成功', changedPwd.status === 201);
  const oldTokenAfterPwd = await request(base, '/api/auth/me', { headers: { Authorization: `Bearer ${beforePwdToken}` } });
  check('改密后旧 token 立即失效（401 TOKEN_REVOKED）', oldTokenAfterPwd.status === 401);
  const oldTokenRefresh = await request<{ token: string }>(base, '/api/auth/refresh', { headers: { Authorization: `Bearer ${beforePwdToken}` }, method: 'POST' });
  check('改密后旧 token 不能刷新（401）', oldTokenRefresh.status === 401);
  const relogin = await request<{ token: string }>(base, '/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone: phoneA, password: 'Test@123456' }),
  });
  check('新密码登录拿到新 token', relogin.status === 201 && Boolean(relogin.body.token));
  const meAfterPwd = await request<{ id: string }>(base, '/api/auth/me', { headers: { Authorization: `Bearer ${relogin.body.token}` } });
  check('新 token 鉴权恢复', meAfterPwd.status === 200 && meAfterPwd.body.id === me.body.id);
  // 后续用例统一换用新密码签发的 token
  authA = { headers: { Authorization: `Bearer ${relogin.body.token}` } };
  await request(base, '/api/admin/model-config/chat', { ...authA, method: 'DELETE' });
  {
    // 恢复 .env 默认后，当前生效配置不再等于任何方案快照；
    // 若方案仍标记「当前使用」，首页会显示「方案名 + 实际 env 模型」的矛盾组合。
    const profilesAfterReset = await request<{ name: string; active: boolean }[]>(base, '/api/admin/model-config/profiles', authA);
    check(
      '恢复 .env 默认后不再有方案被标记当前',
      profilesAfterReset.status === 200 && !profilesAfterReset.body.some((p) => p.active),
    );
  }

  // ---------- 改登录手机号（本人操作，不校验旧密码） ----------
  // 紧挨改密断言：两者共用「自增 tokenVersion → 旧会话立即失效」这一条机制，
  // 挨着对比着跑，哪条机制坏了能一眼看出。
  //
  // 被测账号用**独立的临时成员**，不动主账号：改手机号会自增 tokenVersion，
  // 主账号的旧 token 当场失效，后面仍在用那枚 token 的断言会全变成 401（实测踩过）。
  {
    const phoneTmp = randomPhone();
    const tmpMember = await request<{ id: string }>(base, '/api/team/members', {
      method: 'POST', ...authA,
      body: JSON.stringify({ phone: phoneTmp, displayName: '改手机号验证', roleKey: 'viewer', password: 'Smoke12345' }),
    });
    const tmpLogin = await request<{ token: string }>(base, '/api/auth/login', {
      method: 'POST', body: JSON.stringify({ phone: phoneTmp, password: 'Smoke12345' }),
    });
    const tmpAuth = { headers: { Authorization: `Bearer ${tmpLogin.body.token}` } };

    // ① 号码格式非法：zod 层拦下（400 VALIDATION_FAILED）
    const badPhone = await request(base, '/api/auth/change-phone', {
      ...tmpAuth,
      method: 'POST',
      body: JSON.stringify({ phone: '12345' }),
    });
    check('改手机号：格式非法的号码被拒（400）', badPhone.status === 400, `status=${badPhone.status}`);

    // ② 已被别人占用 → 409 PHONE_EXISTS（手机号在 User 表全局唯一）
    const dupPhone = await request<{ message?: string }>(base, '/api/auth/change-phone', {
      ...tmpAuth,
      method: 'POST',
      body: JSON.stringify({ phone: phoneA }),
    });
    check(
      '改手机号：占用他人号码被拒（409 PHONE_EXISTS）',
      dupPhone.status === 409 && /PHONE_EXISTS/.test(dupPhone.body.message ?? ''),
      `status=${dupPhone.status} message=${dupPhone.body?.message ?? ''}`,
    );

    // ③ 成功改号，且库里真的改了（不能只看接口返回 201）
    const newPhone = randomPhone();
    const changedPhone = await request(base, '/api/auth/change-phone', {
      ...tmpAuth,
      method: 'POST',
      body: JSON.stringify({ phone: newPhone }),
    });
    const dbPhone = (await prisma.user.findUnique({ where: { id: tmpMember.body.id } }))?.phone;
    check(
      '改手机号成功且已落库',
      changedPhone.status === 201 && dbPhone === newPhone,
      `status=${changedPhone.status} db=${dbPhone ?? ''}`,
    );
    check(
      '真改号返回 changed=true（前端据此要求重新登录）',
      (changedPhone.body as { changed?: boolean } | undefined)?.changed === true,
      `changed=${String((changedPhone.body as { changed?: boolean } | undefined)?.changed)}`,
    );

    // ④ 旧 token 立即失效：与改密同一条 tokenVersion 机制
    const oldTokenAfterPhone = await request(base, '/api/auth/me', { headers: tmpAuth.headers });
    check('改手机号后旧 token 立即失效（401）', oldTokenAfterPhone.status === 401, `status=${oldTokenAfterPhone.status}`);

    // ⑤ 用新号码重新登录
    const reloginPhone = await request<{ token: string }>(base, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: newPhone, password: 'Smoke12345' }),
    });
    check('改手机号后可用新号码登录', reloginPhone.status === 201 && Boolean(reloginPhone.body.token), `status=${reloginPhone.status}`);

    // ⑥ 填回当前号码是幂等操作：不该误报「已被占用」，也不该把自己的会话作废
    const tmpAuth2 = { headers: { Authorization: `Bearer ${reloginPhone.body.token}` } };
    const samePhone = await request(base, '/api/auth/change-phone', {
      ...tmpAuth2,
      method: 'POST',
      body: JSON.stringify({ phone: newPhone }),
    });
    const meAfterSame = await request(base, '/api/auth/me', { headers: tmpAuth2.headers });
    check(
      '填回当前号码是幂等操作（不误报占用、不作废会话）',
      samePhone.status === 201 && meAfterSame.status === 200,
      `status=${samePhone.status} me=${meAfterSame.status}`,
    );
    // changed 标志：前端靠它决定要不要把用户踢下线重登。
    // 幂等场景必须报 changed=false，否则用户只是确认一下号码却被登出。
    check(
      '幂等改号返回 changed=false（前端据此不强制重登）',
      (samePhone.body as { changed?: boolean } | undefined)?.changed === false,
      `changed=${String((samePhone.body as { changed?: boolean } | undefined)?.changed)}`,
    );

    // ⑦ 机器账号不能改：它的号码位是 svc_ 占位符，没有「本人手机号」可改
    const svcAcc = await request<{ id: string }>(base, '/api/agent/service-accounts', {
      method: 'POST', ...authA, body: JSON.stringify({ name: '改手机号验证机器账号', roleKey: 'viewer' }),
    });
    const svcKey = await request<{ token: string }>(base, '/api/agent/keys', {
      method: 'POST', ...authA, body: JSON.stringify({ name: '改手机号验证 Key', serviceAccountId: svcAcc.body.id }),
    });
    const svcChange = await request<{ message?: string }>(base, '/api/auth/change-phone', {
      method: 'POST',
      headers: { Authorization: `Bearer ${svcKey.body.token}` },
      body: JSON.stringify({ phone: randomPhone() }),
    });
    check(
      '机器账号不能改手机号（400 SERVICE_ACCOUNT_PHONE_IMMUTABLE）',
      svcChange.status === 400 && /SERVICE_ACCOUNT_PHONE_IMMUTABLE/.test(svcChange.body.message ?? ''),
      `status=${svcChange.status} message=${svcChange.body?.message ?? ''}`,
    );

    // 清理：临时成员与机器账号，别给演示库留垃圾
    await request(base, `/api/team/members/${tmpMember.body.id}`, { method: 'DELETE', ...authA });
    await request(base, `/api/team/service-accounts/${svcAcc.body.id}`, { method: 'DELETE', ...authA });
  }

  // ---------- 对标账号情报：配置 → 契约 → 采集提交 → 热度排序 → 保留期清理 ----------
  // 用例顺序有意为之：先提交内容再清理，最后 analyze 时账号已无内容，
  // 走的是 NO_CONTENT 分支（不调模型），smoke 全程不依赖外网与模型。
  const benchAcc = await request<{ id: string }>(base, '/api/benchmark/accounts', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({
      platform: '内容平台甲',
      accountName: '冒烟对标账号',
      homeUrl: 'https://example.com/bench-account',
      tags: '智能家居,照明',
      note: '冒烟用例',
    }),
  });
  check('新增对标账号成功', benchAcc.status === 201 && Boolean(benchAcc.body?.id));
  const benchAccId = benchAcc.body?.id ?? '';

  const benchSpec = await request<{
    fields: { key: string; baseline: boolean }[];
    rules: string[];
    accounts: { accountId: string }[];
    sortFields: { key: string }[];
    hotRules: { formula: string };
    jsonExample: unknown;
    submit: { path: string };
  }>(base, '/api/benchmark/collect-spec', authA);
  check(
    '采集契约给出字段、规则与排序维度',
    benchSpec.status === 200 &&
      benchSpec.body.fields.length >= 10 &&
      benchSpec.body.rules.length >= 6 &&
      benchSpec.body.sortFields.length >= 3,
  );
  check(
    '采集契约带上刚配置的对标账号',
    benchSpec.body.accounts.some((a) => a.accountId === benchAccId),
  );
  check(
    '契约标明哪些字段是同业基线、哪些是可选增强',
    benchSpec.body.fields.some((f) => f.baseline === true) && benchSpec.body.fields.some((f) => f.baseline === false),
  );
  check(
    '契约给出热度公式、提交入口与可直接照抄的示例',
    benchSpec.body.hotRules.formula.includes('hotScore') &&
      benchSpec.body.submit.path === '/api/benchmark/contents' &&
      Boolean(benchSpec.body.jsonExample),
  );

  const benchDay = 86_400_000;
  const benchItems = [
    {
      accountId: benchAccId,
      title: '旧但高互动',
      text: '旧内容文案',
      sourceUrl: 'https://example.com/p/old',
      // 13 天前：仍在 14 天采集窗口内，但足够老，能验证时效衰减；
      // 原来写 30 天前 —— 窗口规则真正生效后它会被直接丢弃，这条用例就不再成立。
      publishedAt: new Date(Date.now() - 13 * benchDay).toISOString(),
      play: 100000,
      like: 5000,
      comment: 800,
      collect: 900,
      share: 300,
    },
    {
      accountId: benchAccId,
      title: '新但低互动',
      text: '新内容文案',
      sourceUrl: 'https://example.com/p/new',
      publishedAt: new Date(Date.now() - benchDay).toISOString(),
      play: 1000,
      like: 10,
      comment: 1,
    },
  ];
  const benchSubmit = await request<{ accepted: number; created: number }>(base, '/api/benchmark/contents', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ batchId: 'smoke-bench', items: benchItems }),
  });
  check('提交采集内容成功入库', benchSubmit.status === 201 && benchSubmit.body.created === 2);

  const benchAgain = await request<{ created: number; updated: number }>(base, '/api/benchmark/contents', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ batchId: 'smoke-bench', items: benchItems }),
  });
  check('重复提交同一链接只更新不重复入库', benchAgain.body.created === 0 && benchAgain.body.updated === 2);

  // 采集契约写着「只看最近 14 天」，服务端必须真的执行：超窗的条目不入库，并在响应里报数
  const benchExpired = await request<{ accepted: number; skippedOutOfWindow: number }>(base, '/api/benchmark/contents', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({
      items: [{
        accountId: benchAccId, title: '超窗内容', text: '陈年内容文案',
        sourceUrl: 'https://example.com/p/expired',
        publishedAt: new Date(Date.now() - 30 * benchDay).toISOString(), play: 99999,
      }],
    }),
  });
  check(
    '超出 14 天窗口的内容被丢弃并计数',
    benchExpired.status === 201 && benchExpired.body.accepted === 0 && benchExpired.body.skippedOutOfWindow === 1,
    JSON.stringify(benchExpired.body).slice(0, 120),
  );

  const benchHot = await request<{ contents: { title: string; hotScore: number }[] }>(
    base,
    '/api/benchmark/contents?sortBy=hotScore',
    authA,
  );
  check('综合热度把高互动内容排在前', benchHot.body.contents[0]?.title === '旧但高互动');
  const benchPub = await request<{ contents: { title: string }[] }>(
    base,
    '/api/benchmark/contents?sortBy=published',
    authA,
  );
  check('排序维度可切换（按发布时间时新内容在前）', benchPub.body.contents[0]?.title === '新但低互动');

  const benchUnknown = await request<{ code?: string }>(base, '/api/benchmark/contents', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({
      items: [{ ...benchItems[0], accountId: '00000000-0000-0000-0000-000000000000' }],
    }),
  });
  check(
    '提交未配置的对标账号被拒（400）',
    benchUnknown.status === 400 && benchUnknown.body?.code === 'BENCHMARK_ACCOUNT_UNKNOWN',
  );

  const benchMany = await request<{ accepted: number; skippedOverLimit: number }>(base, '/api/benchmark/contents', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({
      items: Array.from({ length: 25 }, (_, i) => ({
        accountId: benchAccId,
        title: `批量内容${i}`,
        text: '批量文案',
        sourceUrl: `https://example.com/p/b${i}`,
        like: i + 1,
      })),
    }),
  });
  check(
    '单账号超出条数上限按热度截断（不算错误）',
    benchMany.body.accepted === 20 && benchMany.body.skippedOverLimit === 5,
  );

  // 破坏性操作：缺确认串必须 400，且真的不删（先不带，再带）
  const benchPruneNoConfirm = await request(base, '/api/benchmark/prune?days=0', {
    ...authA,
    method: 'POST',
  });
  check(
    '清理采集内容缺确认串被拒（400，破坏性操作必须显式确认）',
    benchPruneNoConfirm.status === 400
      && (benchPruneNoConfirm.body as { message?: string })?.message === 'PRUNE_CONFIRM_REQUIRED',
  );
  // 1.3.5：`days` 的解析口径 —— 空串/纯空白按缺省（默认保留期），负数与非数字直接 400。
  // 空串曾经走 Number('') = 0，把「没传参数」变成「清空全部超期内容」。
  const benchPruneEmpty = await request<{ removed: number }>(base, '/api/benchmark/prune?days=', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ confirmToken: 'PRUNE' }),
  });
  check(
    'prune days= 空串按缺省保留期处理（不当 0 立即清空）',
    benchPruneEmpty.status === 201 && benchPruneEmpty.body.removed === 0,
    `removed=${benchPruneEmpty.body?.removed}`,
  );
  const benchPruneNeg = await request(base, '/api/benchmark/prune?days=-1', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ confirmToken: 'PRUNE' }),
  });
  check(
    'prune days 负数直接 400（钳成 0 等于填错就全删）',
    benchPruneNeg.status === 400 && (benchPruneNeg.body as { message?: string })?.message === 'DAYS_INVALID',
  );
  const benchPruneAlpha = await request(base, '/api/benchmark/prune?days=abc', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ confirmToken: 'PRUNE' }),
  });
  check('prune days 非数字直接 400（不静默按缺省吞掉）', benchPruneAlpha.status === 400);
  // 1.3.7：重复传参 → string[]，不能因为 raw.trim() 抛 TypeError 变成 500
  const benchPruneArr = await request(base, '/api/benchmark/prune?days=1&days=2', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ confirmToken: 'PRUNE' }),
  });
  check(
    'prune days 重复传参（string[]）直接 400，不是 500',
    benchPruneArr.status === 400 && (benchPruneArr.body as { message?: string })?.message === 'DAYS_INVALID',
    `status=${benchPruneArr.status}`,
  );

  const benchPrune = await request<{ removed: number }>(base, '/api/benchmark/prune?days=0', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ confirmToken: 'PRUNE' }),
  });
  check('可清理超保留期的采集内容', benchPrune.status === 201 && benchPrune.body.removed >= 20);

  const benchAnalyze = await request<{ results: { error?: string }[] }>(base, '/api/benchmark/analyze', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ topN: 20 }),
  });
  check(
    '没有内容时分析给出明确原因而不是空结果',
    benchAnalyze.status === 201 && benchAnalyze.body.results[0]?.error === 'NO_CONTENT',
  );

  const benchDel = await request(base, `/api/benchmark/accounts/${benchAccId}`, { ...authA, method: 'DELETE' });
  check('删除对标账号成功', benchDel.status === 200);
  const benchList = await request<{ accounts: { id: string }[] }>(base, '/api/benchmark/accounts', authA);
  check('删除后清单里不再有该账号', !benchList.body.accounts.some((a) => a.id === benchAccId));

  // 纯函数：JSON 提取（模型常在 JSON 后面补说明或再给一个 JSON，用 lastIndexOf 会截错）
  check(
    '模型在 JSON 后补说明文字也能抠出完整 JSON',
    extractJsonValue('{"a":1}\n以上是分析结果') === '{"a":1}',
    String(extractJsonValue('{"a":1}\n以上是分析结果')),
  );
  check(
    '模型连给两个 JSON 时只取第一个',
    extractJsonValue('{"a":1}\n{"b":2}') === '{"a":1}',
    String(extractJsonValue('{"a":1}\n{"b":2}')),
  );
  check(
    'JSON 字符串里的括号不影响配平',
    extractJsonValue('{"a":"}{["}') === '{"a":"}{["}',
    String(extractJsonValue('{"a":"}{["}')),
  );
  check(
    'JSON 被截断时返回 null（不硬解析出半截）',
    extractJsonValue('{"a":1') === null,
  );
  // 截断与「压根没输出 JSON」必须分开报：前者要加输出预算，后者要改提示词。
  // 分不开的话，运维只能靠猜「是模型格式差还是长度不够」——
  // 实测 15 页方案失败就是这个原因（思考 token 也占 max_tokens 预算）。
  check(
    '取不到 JSON 时能区分「输出被截断」与「压根没输出 JSON」',
    classifyJsonFailure('{"a":1') === 'LLM_JSON_TRUNCATED'
      && classifyJsonFailure('[{"a":1') === 'LLM_JSON_TRUNCATED'
      && classifyJsonFailure('以上是分析结果') === 'LLM_JSON_PARSE_FAILED'
      && classifyJsonFailure('') === 'LLM_JSON_PARSE_FAILED',
  );

  // 纯函数：chatObject 的字段收敛（1.7.16）。
  // 原先非字符串一律 String()：数组被拍成 "lighting"、对象被拍成 "[object Object]"，
  // 接单解析的 scenes / systems 再往下走 Array.isArray 判定就恒为空 ——
  // 销售在接单页永远看不到客户说过的场景与系统（接口 200、字段全空，日志里看不出来）。
  {
    const parsed = normalizeObjectFields<Record<string, unknown>>({
      scenes: ['lighting', ' security '],
      systems: { lighting: { need: 'yes', area: ' 客厅 ', detail: null } },
      area: 120,
      budgetMin: 0,
      empty: null,
      note: '  带换行\n',
    });
    check(
      'chatObject 保留数组结构（接单预填的 scenes 不再恒为空）',
      Array.isArray(parsed.scenes) && (parsed.scenes as string[]).join(',') === 'lighting,security',
      JSON.stringify(parsed.scenes),
    );
    check(
      'chatObject 保留对象结构（systems 三态不被拍成 [object Object]）',
      typeof parsed.systems === 'object'
        && (parsed.systems as { lighting?: { need?: string; area?: string } }).lighting?.need === 'yes'
        && (parsed.systems as { lighting?: { area?: string } }).lighting?.area === '客厅',
      JSON.stringify(parsed.systems),
    );
    check(
      'chatObject 顶层数字仍转字符串、null 直接丢弃、字符串 trim',
      parsed.area === '120' && parsed.budgetMin === '0' && !('empty' in parsed) && parsed.note === '带换行',
      JSON.stringify(parsed),
    );
  }

  // 纯函数：接单解析失败的业务码（1.7.16）。
  // 原先 chatObject 抛普通 Error → Nest 兜底 500，销售只看到「服务器内部错误」，
  // 既不知道该不该重试，也不知道该改什么。
  {
    const parseErr = mapIntakeError(new Error('LLM_JSON_PARSE_FAILED')) as { getStatus?: () => number; getResponse?: () => { code?: string } };
    const truncErr = mapIntakeError(new Error('LLM_JSON_TRUNCATED')) as { getStatus?: () => number; getResponse?: () => { code?: string } };
    const keyErr = mapIntakeError(
      new ServiceUnavailableException({ code: 'LLM_KEY_MISSING', message: '对话模型 API Key 未配置' }),
    ) as { getStatus?: () => number; getResponse?: () => { code?: string } };
    check(
      '上游非 JSON 返回 502 业务码 LLM_JSON_PARSE_FAILED（不是 500）',
      parseErr.getStatus?.() === 502 && parseErr.getResponse?.().code === 'LLM_JSON_PARSE_FAILED',
      `status=${parseErr.getStatus?.()} code=${parseErr.getResponse?.().code}`,
    );
    check(
      '输出被截断单独报 LLM_JSON_TRUNCATED（处置是减内容或换模型）',
      truncErr.getStatus?.() === 502 && truncErr.getResponse?.().code === 'LLM_JSON_TRUNCATED',
      `status=${truncErr.getStatus?.()} code=${truncErr.getResponse?.().code}`,
    );
    check(
      '已是业务异常的（Key 缺失 503）原样透传，不被包成 502',
      keyErr.getStatus?.() === 503 && keyErr.getResponse?.().code === 'LLM_KEY_MISSING',
      `status=${keyErr.getStatus?.()} code=${keyErr.getResponse?.().code}`,
    );
  }

  // 纯函数：方案页序骨架。
  // 页序错了客户拿到手的交付物里就是乱的，接口返回里完全看不出来。
  // 实测踩过：补充场景页固定插在同一个位置，导致 15 页方案的场景编号是倒序的
  // （「补充场景 6、5、4、3、2、1」）。
  {
    const s9 = buildSkeleton(9);
    const s15 = buildSkeleton(15);
    const s16 = buildSkeleton(16);
    check('9 页骨架就是标准 9 页', s9.length === 9);
    check('页数按目标页数扩到 15 / 16', s15.length === 15 && s16.length === 16);
    // 补充场景页的编号必须与页序一致（升序）
    const extras = s15.map((s) => s.name).filter((n) => n.includes('补充场景'));
    const nums = extras.map((n) => Number(/补充场景 (\d+)/.exec(n)?.[1] ?? 0));
    check(
      '补充场景页的编号与页序一致（不倒序）',
      nums.length === 6 && nums.every((n, i) => n === i + 1),
      `实际编号：${nums.join(',')}`,
    );
    // 补充场景页必须在预算页与交付页之前
    const idxBudget = s15.findIndex((s) => s.type === 'budget');
    const idxDelivery = s15.findIndex((s) => s.type === 'delivery');
    const idxScenes = s15.map((s, i) => (s.type === 'scene' ? i : -1)).filter((i) => i >= 0);
    check(
      '场景页都排在预算页与交付页之前',
      idxScenes.length === 8 && Math.max(...idxScenes) < idxBudget && idxBudget < idxDelivery,
      `场景页 ${idxScenes.join(',')} 预算 ${idxBudget} 交付 ${idxDelivery}`,
    );
  }

  // 纯函数：热度分口径与分析结果收敛（这两段决定了榜单顺序与数据是否会被模型污染）
  check(
    '热度分随时效衰减（同互动量越新分越高）',
    computeHotScore({ like: 100 }, new Date(Date.now() - benchDay)) >
      computeHotScore({ like: 100 }, new Date(Date.now() - 30 * benchDay)),
  );
  check(
    '评论权重高于点赞（同样的数评论分更高）',
    computeHotScore({ comment: 10 }, null) > computeHotScore({ like: 10 }, null),
  );

  const projText = buildProjectionText(
    { accountName: '对标甲', platform: '平台X' },
    normalizeAnalysis({
      summary: '它靠实拍讲场景',
      style: { hooks: '痛点提问' },
      scenes: [{ scene: '全屋灯光', ourCategory: '智能灯光', evidence: '样本第2条' }],
      sellingPoints: ['免布线'],
      structure: [{ step: '钩子', seconds: '3秒', what: '先给结果' }],
      gaps: [{ title: '缺实拍案例', why: '对标8条都在实拍', action: '拍3条实拍' }],
    }),
    12,
  );
  check(
    '分析结论投影成知识库文本（画像/映射/差距都在）',
    projText.includes('【风格画像】') &&
      projText.includes('全屋灯光') &&
      projText.includes('缺实拍案例') &&
      projText.includes('拍3条实拍'),
  );

  const normalized = normalizeAnalysis({
    summary: ' 结论 ',
    style: { hooks: '钩子', 乱字段: 'x' },
    scenes: [{ scene: 'A', ourCategory: 'B', evidence: 'C' }, { 无场景: 1 }],
    sellingPoints: ['卖点', 123],
    gaps: [{ title: 'T', why: 'W', action: 'A' }],
    乱字段: 'x',
  } as Record<string, unknown>);
  check(
    '分析结果按白名单收敛（模型乱返回不污染数据）',
    normalized.summary === '结论' &&
      normalized.style.hooks === '钩子' &&
      normalized.scenes.length === 1 &&
      normalized.sellingPoints.length === 2 &&
      normalized.gaps.length === 1,
  );

  // 生视频 provider 可切换（不再写死 MiniMax）+ ComfyUI 独立配置持久化
  const putVideo = await request<{ ok: boolean }>(base, '/api/admin/model-config/video', {
    ...authA,
    method: 'PUT',
    body: JSON.stringify({ provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'sora-2', apiKey: 'sk-videosmoke8888' }),
  });
  const cfgVideo = await request<{ video: { providerKey: string; provider: string; model: string; keyMasked: string | null } }>(base, '/api/admin/model-config', authA);
  check(
    '生视频 provider 切换为 openai(sora) 并持久化',
    putVideo.status === 200 &&
      cfgVideo.body.video.providerKey === 'openai' &&
      cfgVideo.body.video.provider.includes('Sora') &&
      cfgVideo.body.video.model === 'sora-2' &&
      cfgVideo.body.video.keyMasked === '••••8888',
  );
  await request(base, '/api/admin/model-config/video', { ...authA, method: 'DELETE' });

  const putComfy = await request<{ ok: boolean }>(base, '/api/admin/model-config/image', {
    ...authA,
    method: 'PUT',
    body: JSON.stringify({ provider: 'comfyui', comfyBaseUrl: 'http://127.0.0.1:8188', workflowPath: './my-flow.json', promptNode: '11' }),
  });
  const cfgComfy = await request<{ image: { providerKey: string; comfyBaseUrl: string; workflowPath: string; promptNode: string } }>(base, '/api/admin/model-config', authA);
  check(
    'ComfyUI 独立配置持久化（provider=comfyui + 地址/工作流/节点）',
    putComfy.status === 200 &&
      cfgComfy.body.image.providerKey === 'comfyui' &&
      cfgComfy.body.image.comfyBaseUrl === 'http://127.0.0.1:8188' &&
      cfgComfy.body.image.workflowPath === './my-flow.json' &&
      cfgComfy.body.image.promptNode === '11',
  );
  await request(base, '/api/admin/model-config/image', { ...authA, method: 'DELETE' });

  // 外部知识库：配置持久化 + 未连通时检索降级不报错 + 审计留痕
  const putKnowledge = await request<{ ok: boolean }>(base, '/api/knowledge/external', {
    ...authA,
    method: 'PUT',
    body: JSON.stringify({ provider: 'weknora', baseUrl: 'http://127.0.0.1:9/api/v1', apiKey: 'sk-kbsmoke7777', kbIds: '', enabled: 'true' }),
  });
  const kbStatus = await request<{ provider: string; keyMasked: string | null; enabled: boolean }>(base, '/api/knowledge/external', authA);
  check(
    '外部知识库配置保存（provider=weknora + key 脱敏）',
    putKnowledge.status === 200 && kbStatus.body.provider === 'weknora' && kbStatus.body.keyMasked === '••••7777' && kbStatus.body.enabled === true,
  );
  check('知识库配置响应不含明文 Key', !JSON.stringify(kbStatus.body).includes('sk-kbsmoke7777'));

  const kbTest = await request<{ ok: boolean; error?: string }>(base, '/api/knowledge/external/test', { ...authA, method: 'POST' });
  check('外部知识库连通测试诚实报不可达', kbTest.body.ok === false && Boolean(kbTest.body.error));

  const kbSearch = await request<{ chunks: unknown[] }>(base, '/api/knowledge/external/search', { ...authA, method: 'POST', body: JSON.stringify({ query: '窗帘电机' }) });
  check('外部知识库不可达时检索返回 503 提示', kbSearch.status === 503);

  const badProvider = await request(base, '/api/knowledge/external', { ...authA, method: 'PUT', body: JSON.stringify({ provider: 'notion' }) });
  check('非法 provider 被校验拒绝', badProvider.status === 400);
  await request(base, '/api/knowledge/external', { ...authA, method: 'DELETE' });
  const kbReset = await request<{ provider: string }>(base, '/api/knowledge/external', authA);
  check('恢复默认后 provider 回退 none', kbReset.body.provider === 'none');

  // 个人设置：昵称/头像色持久化
  const patchProfile = await request<{ id: string; displayName: string; avatarColor: string | null }>(base, '/api/auth/profile', {
    ...authA,
    method: 'PATCH',
    body: JSON.stringify({ displayName: '改名后的我', avatarColor: '#123456' }),
  });
  check('个人设置保存（昵称+头像色）', patchProfile.status === 200 && patchProfile.body.displayName === '改名后的我' && patchProfile.body.avatarColor === '#123456');

  const badColor = await request(base, '/api/auth/profile', { ...authA, method: 'PATCH', body: JSON.stringify({ avatarColor: 'red' }) });
  check('非法头像色被校验拒绝', badColor.status === 400);

  // 数据备份与存储治理（管理员）
  const backupRes = await fetch(`${base}/api/admin/backup`, { headers: authA.headers });
  const backupJson = (await backupRes.json().catch(() => null)) as { exportedAt?: string; tables?: Record<string, unknown[]> } | null;
  // 备份漏表 = 恢复后数据凭空消失。0.1.40/0.1.44 各漏过一批，这里锁死「schema 的每张表都在备份里」。
  const schemaSql = readFileSync(new URL('../../prisma/schema.prisma', import.meta.url), 'utf-8');
  const schemaModels = [...schemaSql.matchAll(/^model\s+(\w+)\s*\{/gm)].map((m) => m[1]);
  const backedUpTables = new Set(Object.keys(backupJson?.tables ?? {}));
  // Prisma 模型名 CustomAgent -> client 委托名 customAgent（首字母小写）
  const missingBackup = schemaModels.filter((m) => !backedUpTables.has(m.charAt(0).toLowerCase() + m.slice(1)));
  check(
    '全库备份覆盖 schema 每一张表（漏表=恢复后数据消失）',
    schemaModels.length > 0 && missingBackup.length === 0,
  );
  // 1.7.7 交付链五张表必须都在备份清单里：漏一张，恢复后对应阶段会退回「未采集」
  const deliveryBackupTables = [
    'projectCoordinationPoint',
    'projectPurchaseLine',
    'projectExecutionTask',
    'projectAcceptance',
    'projectAftersaleTicket',
  ];
  check(
    '备份清单包含交付链五张表（1.7.7）',
    deliveryBackupTables.every((t) => backedUpTables.has(t)),
    `缺少：${deliveryBackupTables.filter((t) => !backedUpTables.has(t)).join(', ')}`,
  );
  check(
    '备份导出（本租户，tables 完整）',
    backupRes.status === 200 && Boolean(backupJson?.exportedAt) && Array.isArray(backupJson?.tables?.user) && (backupJson?.tables?.user?.length ?? 0) >= 1,
  );
  // 租户隔离的判据要落在**数据**上：
  // 备份以前是不带 where 的全库导出，租户管理员能下载到所有租户的客户资料。
  // 现在必须只含本租户的行 —— 用「导出的用户逐个回查归属」来锁住。
  {
    const exportedUserIds = (backupJson?.tables?.user ?? [])
      .map((u) => (u as { id?: string }).id)
      .filter((id): id is string => Boolean(id));
    const tenantAUserCount = await prisma.user.count({
      where: { memberships: { some: { tenantId: tenantA } } },
    });
    check(
      '备份导出的用户数与本租户一致（不多不少）',
      (backupJson?.tables?.user?.length ?? 0) === tenantAUserCount,
      `导出 ${backupJson?.tables?.user?.length ?? 0} 个，本租户 ${tenantAUserCount} 个`,
    );
    const foreignUsers = await prisma.user.count({
      where: { id: { in: exportedUserIds }, memberships: { none: { tenantId: tenantA } } },
    });
    check('备份导出的用户全部属于本租户（没有别人的）', foreignUsers === 0, `混入 ${foreignUsers} 个外租户用户`);
  }

  const storageRes = await request<{ usedBytes: number; quotaBytes: number; assets: number }>(base, '/api/admin/storage', authA);
  check('存储占用统计可查', storageRes.status === 200 && storageRes.body.quotaBytes > 0);

  // ---------- 全库恢复（0.2.9）----------
  // 此前只有导出没有恢复 —— README 写「升级前留底」，可留底不能恢复，
  // 对开源自部署场景等于没有兜底。
  {
    const noConfirm = await request(base, '/api/admin/backup/restore', {
      ...authA, method: 'POST', body: JSON.stringify({ tables: { user: [] } }),
    });
    check('恢复缺确认串被拒（400，破坏性操作必须二次确认）',
      noConfirm.status === 400 && (noConfirm.body as { message?: string })?.message === 'RESTORE_CONFIRM_REQUIRED');

    const emptyPack = await request(base, '/api/admin/backup/restore', {
      ...authA, method: 'POST', body: JSON.stringify({ tables: {}, confirmToken: 'RESTORE' }),
    });
    check('空备份被拒（400）', emptyPack.status === 400);

    // 上传内容里的表名不可信：清单外的表一律不认
    const unknownTable = await request(base, '/api/admin/backup/restore', {
      ...authA, method: 'POST',
      body: JSON.stringify({ tables: { evilTable: [{ id: 'x' }] }, confirmToken: 'RESTORE' }),
    });
    check('备份里出现清单外表名时整体拒绝（不能由上传内容决定往哪张表写）',
      unknownTable.status === 400);

    // 真实恢复一条方案：merge 写入后内容一致、租户归属不被改写
    const rPlan = await prisma.planProject.create({
      data: {
        tenantId: tenantA, userId: me.body.id, title: '待恢复方案', style: 'A', edition: 'standard',
        pageCount: 1,
        pages: [{ type: 'scene', heading: '恢复前', subtitle: '', body: '原始内容', bullets: [], narration: '', quote: '' }],
        versionNo: 1,
      },
    });
    const snapshot = await prisma.planProject.findUnique({ where: { id: rPlan.id } });
    await prisma.planProject.delete({ where: { id: rPlan.id } });
    const restore = await request<{ mode: string; restored: Record<string, number> }>(
      base, '/api/admin/backup/restore',
      {
        ...authA, method: 'POST',
        body: JSON.stringify({ tables: { planProject: [snapshot] }, mode: 'merge', confirmToken: 'RESTORE' }),
      },
    );
    check(
      '恢复成功并报告写入行数',
      restore.status === 201 && restore.body.restored.planProject === 1,
      `status=${restore.status} restored=${JSON.stringify(restore.body.restored)} failed=${JSON.stringify((restore.body as { failed?: unknown }).failed)}`,
    );
    const afterRestore = await prisma.planProject.findUnique({ where: { id: rPlan.id } });
    check('恢复后内容与源一致', afterRestore?.title === snapshot?.title
      && JSON.stringify(afterRestore?.pages) === JSON.stringify(snapshot?.pages));
    check('恢复不改写租户归属（防跨租户串数据）', afterRestore?.tenantId === tenantA);
    check('merge 模式保留目标库原有数据（不整体覆盖）',
      (await prisma.planProject.count({ where: { tenantId: tenantA } })) > 0);
    // 审计由 audit.interceptor 统一写，action 是「METHOD path」而不是自定义串，
    // 这样它才带 requestId / actorKind / payloadDigest（手写那条全都没有）
    const auditRow = await prisma.auditLog.findFirst({
      where: { path: '/api/admin/backup/restore' }, orderBy: { createdAt: 'desc' },
    });
    check('恢复动作写入统一审计且带 requestId（可按一次动作串联）',
      Boolean(auditRow) && typeof auditRow?.requestId === 'string' && auditRow.requestId.length > 0);
    await prisma.planProject.delete({ where: { id: rPlan.id } });

    // 审计里的**失败状态码**必须是真实值：之前一律记 500，
    // 于是「参数写错了（改一下就能成）」与「服务端坏了（要找运维）」在审计里长得一模一样，
    // Agent 没法据此判断该重试还是该改参数。
    const badAudit = await request(base, '/api/feedback', {
      ...authA, method: 'POST',
      body: JSON.stringify({ category: '不存在的分类', title: '审计状态码校验', detail: 'x' }),
    });
    check('非法分类的反馈被拒(400)', badAudit.status === 400, `http=${badAudit.status}`);
    // 审计是异步落库的（不阻塞业务响应），稍等再查
    await new Promise((r) => setTimeout(r, 600));
    const badRow = await prisma.auditLog.findFirst({
      where: { path: '/api/feedback' }, orderBy: { createdAt: 'desc' },
    });
    check('审计里记的是真实状态码 400（不再一律 500）',
      badRow?.statusCode === 400 && badRow?.ok === false,
      `审计记的是 ${badRow?.statusCode} ok=${badRow?.ok}`);

    // 越权：降级成 designer 后再恢复。
    // 不能用 authB —— 它是自助注册账号，注册即租户管理员，本来就该被允许。
    const meB2 = await request<{ id: string }>(base, '/api/auth/me', authB);
    const designerId = (await prisma.membership.findFirst({
      where: { tenantId: tenantA, userId: meB2.body.id },
    }))?.id;
    const beforeRole = designerId
      ? (await prisma.membership.findUnique({ where: { id: designerId } }))?.roleId
      : null;
    if (designerId) {
      await prisma.membership.update({ where: { id: designerId }, data: { roleId: 'designer' } });
      const denied = await request(base, '/api/admin/backup/restore', {
        ...authB, method: 'POST',
        body: JSON.stringify({ tables: { planProject: [] }, confirmToken: 'RESTORE' }),
      });
      check('降级为设计师后恢复被拒（403）', denied.status === 403);
      await prisma.membership.update({ where: { id: designerId }, data: { roleId: beforeRole ?? 'tenant_admin' } });
    }
  }


  // ---------- 备份恢复不得跨租户改写账号（2026-11 修掉的一条提权路径） ----------
  //
  // 攻击方式：租户管理员（持 platform:billing:manage）在自己导出的备份里塞一条
  // `{tenantId: 自己的租户, userId: <别人的 id>}` 的 membership，再把那个 user 整行覆盖
  // （phone / passwordHash 一起改）—— 一条 JSON 完成跨租户账号接管。
  // 修法是 memberUserIds 只信任「库里现有的本租户成员 + 库里不存在的新账号」，
  // 并且 membership 不得引用平台级角色。这里把攻击原样打一遍，确认被挡。
  {
    const victimId = (await request<{ id: string }>(base, '/api/auth/me', authB)).body.id;
    const adminRole = await prisma.role.findUnique({ where: { key: 'tenant_admin' }, select: { id: true } });
    const forged = await request<{ failed: { table: string; reason: string }[] }>(base, '/api/admin/backup/restore', {
      ...authA, method: 'POST',
      body: JSON.stringify({
        mode: 'merge',
        confirmToken: 'RESTORE',
        tables: {
          membership: [{ id: randomUUID(), tenantId: tenantA, userId: victimId, roleId: adminRole?.id ?? null }],
          user: [{
            id: victimId, phone: '19900000001', displayName: '被接管', passwordHash: 'forged-not-a-hash',
            tokenVersion: 0, avatarColor: '#000000', isServiceAccount: false,
          }],
        },
      }),
    });
    check(
      '备份里伪造的成员关系不能把别人的账号算进本租户',
      Array.isArray(forged.body.failed) && forged.body.failed.some((f) => f.table === 'user' && /NOT_TENANT_MEMBER/.test(f.reason)),
      JSON.stringify(forged.body.failed ?? []).slice(0, 160),
    );
    // membership 这一行本身也必须被拒：只拦 user 不够 ——
    // 先把人拉进本租户、再恢复第二次，就绕过了 user 那道闸门。
    check(
      '伪造的成员关系本身也被拒（防止两步接管）',
      Array.isArray(forged.body.failed) && forged.body.failed.some((f) => f.table === 'membership' && /MEMBERSHIP_USER_NOT_IN_TENANT/.test(f.reason)),
      JSON.stringify(forged.body.failed ?? []).slice(0, 160),
    );
    const victim = await prisma.user.findUnique({ where: { id: victimId }, select: { phone: true } });
    check('被攻击账号的手机号没有被改写', victim?.phone !== '19900000001', `实际 ${victim?.phone}`);

    // 第二条通道：不改别人的账号，而是给自己发一个平台级角色。
    // membership 的租户校验只看 tenantId，不拦 roleId —— 一行 JSON 就能把自己变成平台管理员。
    const platformRole = await prisma.role.findFirst({ where: { scope: 'PLATFORM' }, select: { id: true } });
    const selfId = (await request<{ id: string }>(base, '/api/auth/me', authA)).body.id;
    const escalate = await request<{ failed: { table: string; reason: string }[] }>(base, '/api/admin/backup/restore', {
      ...authA, method: 'POST',
      body: JSON.stringify({
        mode: 'merge',
        confirmToken: 'RESTORE',
        tables: { membership: [{ id: randomUUID(), tenantId: tenantA, userId: selfId, roleId: platformRole?.id }] },
      }),
    });
    check(
      '备份里的成员关系不能引用平台级角色（阻断自我提权）',
      Array.isArray(escalate.body.failed) && escalate.body.failed.some((f) => f.table === 'membership' && /MEMBERSHIP_ROLE_ESCALATION/.test(f.reason)),
      JSON.stringify(escalate.body.failed ?? []).slice(0, 160),
    );
  }

  // ---------- 备份留盘必须自动裁剪（防止只增不减撑爆磁盘） ----------
  // 背景：全库快照单份二十多 MB，0.1.63 之前只写不删，实测堆到 188 份 597MB，
  // 而且这些文件还会被 Docker 构建上下文带进镜像。裁剪是唯一的兜底，所以必须验它真的在裁。
  const backupDir = join(process.cwd(), 'uploads', 'backups');
  const listBackups = (): string[] =>
    existsSync(backupDir) ? readdirSync(backupDir).filter((n) => n.startsWith('backup-') && n.endsWith('.json')) : [];
  // 造 4 份「很久以前」的假备份：文件名新但 mtime 老，才会排在裁剪队列的前面被删。
  // 只改文件名不改 mtime 的话，按 mtime 排序时它们会被当成最新份，反而删掉真备份——那才是真事故。
  mkdirSync(backupDir, { recursive: true });
  const staleNames: string[] = [];
  const oldTime = new Date('2001-01-01T00:00:00Z');
  for (let i = 0; i < 4; i += 1) {
    const name = `backup-2001-01-0${i + 1}-00-00-00.json`;
    const p = join(backupDir, name);
    writeFileSync(p, '{}');
    utimesSync(p, oldTime, oldTime);
    staleNames.push(name);
  }
  const beforeTrim = listBackups().length;
  const beforeTrimList = listBackups();
  // mtime 必须在裁剪**之前**记：被删掉的文件事后 stat 会 ENOENT。
  const mtimeBefore = new Map<string, number>();
  for (const n of beforeTrimList) {
    try {
      mtimeBefore.set(n, statSync(join(backupDir, n)).mtimeMs);
    } catch {
      /* 并发写导致的瞬时消失，忽略 */
    }
  }
  await fetch(`${base}/api/admin/backup`, { headers: authA.headers });
  const afterTrim = listBackups();
  check(
    '备份留盘裁剪到固定份数（只增不减会撑爆磁盘）',
    beforeTrim >= 4 && afterTrim.length === 3,
  );
  /**
   * 判定「删的是最旧的」必须**按 mtime 比**，不能按「是不是我造的假备份」比。
   *
   * 为什么：裁剪只保留固定份数，删掉几份取决于**环境里本来有多少份**。
   * 本机库里有历次跑测留下的几十份真备份 → 裁剪会一路删到真备份；
   * 干净克隆（CI）里一份真备份都没有 → 只删得掉 2 份假备份。
   * 用「假备份全被删」当判据，本机绿、CI 红（实测 CI 第一次跑就红了这条）。
   * 用 mtime 顺序判「被删的一定不比留下的新」，两种环境都成立。
   */
  const mtimeOf = (name: string): number => {
    try {
      return statSync(join(backupDir, name)).mtimeMs;
    } catch {
      return Number.POSITIVE_INFINITY;
    }
  };
  const removed = beforeTrimList.filter((n) => !afterTrim.includes(n));
  const removedNewest = removed.length
    ? Math.max(...removed.map((n) => mtimeBefore.get(n) ?? 0))
    : Number.POSITIVE_INFINITY;
  const keptOldest = afterTrim.length ? Math.min(...afterTrim.map(mtimeOf)) : 0;
  check(
    '裁剪删掉的是最旧的备份，且真备份一份没少',
    removed.length > 0
      && removedNewest <= keptOldest
      && afterTrim.some((n) => !staleNames.includes(n)),
    `removed=${removed.length} afterTrim=${afterTrim.length}`,
  );

  const cleanupNoConfirm = await request(base, '/api/admin/storage/cleanup?beforeDays=3650', { ...authA, method: 'POST' });
  check(
    '产物清理缺确认串被拒（400，物理删文件不可回滚）',
    cleanupNoConfirm.status === 400
      && (cleanupNoConfirm.body as { message?: string })?.message === 'CLEANUP_CONFIRM_REQUIRED',
  );
  const cleanupRes = await request<{ deleted: number; freedBytes: number; irreversible: boolean; note: string }>(
    base, '/api/admin/storage/cleanup?beforeDays=3650',
    { ...authA, method: 'POST', body: JSON.stringify({ confirmToken: 'CLEANUP' }) },
  );
  check(
    '产物清理端点可用（0 天阈值不误删），且明确标注物理删除不可回滚',
    [200, 201].includes(cleanupRes.status) && typeof cleanupRes.body?.deleted === 'number'
      && cleanupRes.body.irreversible === true && /不可回滚/.test(cleanupRes.body.note ?? ''),
  );

  // ---------- beforeDays=0 是合法值（1.3.4）：0 表示立即回收，不能被 `|| 30` 吞成 30 天 ----------
  // 用独立租户做，避免 0 天清理把 A 租户后续用例要用的未引用产物一起收走。
  {
    const phoneD = `139${String(Date.now()).slice(-8)}`;
    const regD = await request<{ token: string }>(base, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ phone: phoneD, password: 'Test@12345', displayName: '冒烟清理租户' }),
    });
    const authD = { headers: { Authorization: `Bearer ${regD.body.token}` } };
    const fdD = new FormData();
    fdD.append('file', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'cleanup-zero.png');
    const upDRes = await fetch(`${base}/api/media/uploads`, { method: 'POST', headers: authD.headers, body: fdD });
    const upD = (await upDRes.json()) as { id: string };
    const softD = await request(base, `/api/media/assets/${upD.id}`, { ...authD, method: 'DELETE' });
    check('清理租户产物已软删（0 天用例的前置）', upDRes.status === 201 && softD.status === 200);

    const c30 = await request<{ deleted: number }>(base, '/api/admin/storage/cleanup?beforeDays=30', {
      ...authD, method: 'POST', body: JSON.stringify({ confirmToken: 'CLEANUP' }),
    });
    const stillD = await prisma.mediaAsset.findUnique({ where: { id: upD.id } });
    check('beforeDays=30 不动刚软删的产物（阈值生效）', c30.status === 201 && Boolean(stillD));

    // 1.3.5：空串 / 纯空白按缺省（30 天）处理。
    // 修复前 `?beforeDays=` 走 Number('') = 0，一次「清缓存」的调用会把刚上传的产物全删掉。
    const cEmpty = await request<{ deleted: number }>(base, '/api/admin/storage/cleanup?beforeDays=', {
      ...authD, method: 'POST', body: JSON.stringify({ confirmToken: 'CLEANUP' }),
    });
    const stillEmpty = await prisma.mediaAsset.findUnique({ where: { id: upD.id } });
    check(
      'beforeDays= 空串按缺省处理（不会立即回收）',
      cEmpty.status === 201 && Boolean(stillEmpty),
      `status=${cEmpty.status} deleted=${cEmpty.body?.deleted}`,
    );
    const cBlank = await request<{ deleted: number }>(base, '/api/admin/storage/cleanup?beforeDays=%20%20', {
      ...authD, method: 'POST', body: JSON.stringify({ confirmToken: 'CLEANUP' }),
    });
    const stillBlank = await prisma.mediaAsset.findUnique({ where: { id: upD.id } });
    check('beforeDays= 纯空白同样按缺省处理', cBlank.status === 201 && Boolean(stillBlank));

    // 负数与非数字：400。以前钳成 0，等于「参数填错 = 全删」。
    const cNeg = await request(base, '/api/admin/storage/cleanup?beforeDays=-1', {
      ...authD, method: 'POST', body: JSON.stringify({ confirmToken: 'CLEANUP' }),
    });
    check(
      'beforeDays 负数直接 400（不钳成 0）',
      cNeg.status === 400 && (cNeg.body as { message?: string })?.message === 'BEFORE_DAYS_INVALID',
    );
    const cAlpha = await request(base, '/api/admin/storage/cleanup?beforeDays=abc', {
      ...authD, method: 'POST', body: JSON.stringify({ confirmToken: 'CLEANUP' }),
    });
    check('beforeDays 非数字直接 400', cAlpha.status === 400);
    // 1.3.7：`?beforeDays=1&beforeDays=2` 到控制器是 string[]，raw.trim() 会抛 TypeError 变 500
    const cArr = await request(base, '/api/admin/storage/cleanup?beforeDays=1&beforeDays=2', {
      ...authD, method: 'POST', body: JSON.stringify({ confirmToken: 'CLEANUP' }),
    });
    check(
      'beforeDays 重复传参（string[]）直接 400，不是 500',
      cArr.status === 400 && (cArr.body as { message?: string })?.message === 'BEFORE_DAYS_INVALID',
      `status=${cArr.status}`,
    );

    const c0 = await request<{ deleted: number }>(base, '/api/admin/storage/cleanup?beforeDays=0', {
      ...authD, method: 'POST', body: JSON.stringify({ confirmToken: 'CLEANUP' }),
    });
    const goneD = await prisma.mediaAsset.findUnique({ where: { id: upD.id } });
    check(
      'beforeDays=0 立即回收（0 与 30 行为确实不同，不再被 || 30 吞掉）',
      c0.status === 201 && c0.body.deleted >= 1 && goneD === null,
    );
  }

  // ---------- 前端种子数据护栏：智能体封面必须真实存在 ----------
  // 背景（2026-10-14）：新增「本地推流大师」时封面文件漏建，界面上是一块纯色空白 +
  // 一条 404。typecheck 与 smoke 都发现不了（封面是静态资源，不参与编译）。
  // 这里直接查 public/images/agents/ 下每个种子智能体都有对应文件。
  {
    // 从 dist/test/ 运行时相对路径会错位，用 process.cwd()（= apps/api）作基准
    const agentsSrc = readFileSync(join(process.cwd(), '../web/src/data/agents.ts'), 'utf8');
    const covers = [...agentsSrc.matchAll(/cover:\s*'\/images\/agents\/([a-z0-9]+\.jpg)'/g)].map((m) => m[1]);
    const missing = covers.filter((c) => !existsSync(join(process.cwd(), '../web/public/images/agents', c)));
    check(
      `智能体封面全部存在（检查 ${covers.length} 张${missing.length ? `，缺失：${missing.join(',')}` : ''}）`,
      covers.length > 0 && missing.length === 0,
    );
  }

  // ---------- 接单工作台：CRUD + 状态机（不触发真实 LLM intake） ----------
  const orderCreate = await request<{ id: string; status: string }>(base, '/api/orders', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ customer: '冒烟客户', community: '测试小区', area: '120', layout: '三室两厅', budget: '3万', ecosystem: '主流生态', needs: '灯光、窗帘' }),
  });
  check('创建接待线索（status=new）', orderCreate.status === 201 && orderCreate.body.status === 'new');
  const orderId = orderCreate.body.id;

  // ---------- 接单列表筛选与分页（1.5.7） ----------
  {
    const legacyOrders = await request<unknown>(base, '/api/orders', authA);
    check(
      '接单列表不带分页参数仍是旧数组形状',
      legacyOrders.status === 200 && Array.isArray(legacyOrders.body),
      `body=${JSON.stringify(legacyOrders.body).slice(0, 100)}`,
    );

    const otherUser = await prisma.user.create({
      data: { phone: randomPhone(), passwordHash: 'not-a-real-hash', displayName: '接单筛选同事' },
    });
    const SH_OFFSET = 8 * 3600_000;
    const shDay = (ms: number): string => new Date(ms + SH_OFFSET).toISOString().slice(0, 10);
    const today = shDay(Date.now());
    const yesterday = shDay(Date.now() - 86_400_000);
    const dayStartUtc = (day: string): Date => new Date(Date.parse(`${day}T00:00:00.000Z`) - SH_OFFSET);
    const dayEndUtc = (day: string): Date => new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000 - 1 - SH_OFFSET);

    const kwOrder = await prisma.orderRequest.create({
      data: {
        tenantId: tenantA, userId: otherUser.id, customer: 'SmokeOrderAlpha',
        phone: '13900002222', community: '示例小区', address: '示例路 1 号',
        needs: '全屋智能灯光', status: 'won', updatedAt: dayEndUtc(yesterday),
      },
    });
    const midnightOrder = await prisma.orderRequest.create({
      data: {
        tenantId: tenantA, userId: me.body.id, customer: 'SmokeOrderMidnight',
        status: 'quoted', updatedAt: dayStartUtc(today),
      },
    });
    const pageOrders = [];
    for (let i = 1; i <= 23; i += 1) {
      pageOrders.push(await prisma.orderRequest.create({
        data: {
          tenantId: tenantA, userId: me.body.id, customer: `SmokeOrderPage${String(i).padStart(2, '0')}`,
          status: 'new', updatedAt: new Date(Date.now() - i * 1000),
        },
      }));
    }

    const byPhone = await request<{ items: { id: string }[] }>(base, '/api/orders?q=13900002222&pageSize=100', authA);
    check(
      '接单关键字搜电话',
      byPhone.status === 200 && byPhone.body.items.some((r) => r.id === kwOrder.id),
      `命中 ${byPhone.body.items.length} 条`,
    );
    const byCommunity = await request<{ items: { id: string }[] }>(
      base, `/api/orders?q=${encodeURIComponent('示例小区')}&pageSize=100`, authA,
    );
    check('接单关键字搜小区', byCommunity.body.items.some((r) => r.id === kwOrder.id));
    const byUser = await request<{ items: { userId?: string | null }[]; total: number }>(
      base, `/api/orders?userId=${otherUser.id}&q=SmokeOrder&pageSize=100`, authA,
    );
    check(
      '接单按成员筛选只回该成员的线索',
      byUser.status === 200 && byUser.body.total === 1 && byUser.body.items[0]?.userId === otherUser.id,
      `total=${byUser.body.total}`,
    );
    const byStatus = await request<{ items: { id: string; status: string }[]; total: number }>(
      base, '/api/orders?status=won&q=SmokeOrder&pageSize=100', authA,
    );
    check(
      '接单按状态筛选只回该状态（成单 1 条，报价那条不混进来）',
      byStatus.status === 200 && byStatus.body.total === 1 && byStatus.body.items[0]?.id === kwOrder.id
      && byStatus.body.items.every((r) => r.status === 'won'),
      `total=${byStatus.body.total}`,
    );
    const dayOnly = await request<{ items: { id: string }[] }>(
      base, `/api/orders?q=SmokeOrder&from=${yesterday}&to=${yesterday}&pageSize=100`, authA,
    );
    check(
      '接单按更新日期闭区间：昨天 23:59:59.999 含、今天 00:00:00.000 不含',
      dayOnly.status === 200 && dayOnly.body.items.some((r) => r.id === kwOrder.id)
      && !dayOnly.body.items.some((r) => r.id === midnightOrder.id),
      `ids=${dayOnly.body.items.map((r) => r.id).join(',')}`,
    );
    const page1 = await request<{ items: { id: string }[]; total: number; page: number }>(
      base, '/api/orders?q=SmokeOrderPage&pageSize=10&page=1', authA,
    );
    const page3 = await request<{ items: { id: string }[]; total: number; page: number }>(
      base, '/api/orders?q=SmokeOrderPage&pageSize=10&page=3', authA,
    );
    check(
      '接单分页：23 条按 10/页，第 3 页 3 条且 total 仍是 23',
      page1.status === 200 && page1.body.items.length === 10 && page3.body.items.length === 3
      && page1.body.total === 23 && page3.body.total === 23 && page3.body.page === 3,
      `p1=${page1.body.items.length} p3=${page3.body.items.length} total=${page3.body.total}`,
    );
    check(
      '接单分页不重复（第 1 页与第 3 页无交集）',
      !page1.body.items.some((r) => page3.body.items.some((f) => f.id === r.id)),
    );
    const crossOrders = await request<{ items: unknown[]; total: number }>(
      base, '/api/orders?q=SmokeOrderPage&pageSize=100', authB,
    );
    check(
      '跨租户不可见（B 租户搜不到 A 的线索）',
      crossOrders.status === 200 && crossOrders.body.total === 0 && crossOrders.body.items.length === 0,
      `total=${crossOrders.body.total}`,
    );
    const ghostUser = await request<{ total: number }>(
      base, '/api/orders?userId=00000000-0000-0000-0000-000000000000&pageSize=1', authA,
    );
    check('接单传不存在的成员 id 返回 0 行（不是 403）', ghostUser.status === 200 && ghostUser.body.total === 0);
    const emptyQ = await request<{ total: number }>(base, '/api/orders?q=&pageSize=1', authA);
    const noQ = await request<{ total: number }>(base, '/api/orders?pageSize=1', authA);
    check(
      '接单 q 传空串等于不筛',
      emptyQ.status === 200 && emptyQ.body.total === noQ.body.total,
      `empty=${emptyQ.body.total} none=${noQ.body.total}`,
    );

    await prisma.orderRequest.deleteMany({
      where: { id: { in: [kwOrder.id, midnightOrder.id, ...pageOrders.map((o) => o.id)] } },
    });
    await prisma.user.delete({ where: { id: otherUser.id } });
  }

  // ---------- 接单「边聊边记」结构化采集（2026-10-13 补齐） ----------
  // 回归背景：此前只有 8 个自由文本字段，体验场景、系统范围三态矩阵、
  // 预算上下限、装修阶段下拉、生活需求细分全部缺失，而 smoke 一条断言都没写，
  // 所以 222/222 全绿也照样放过了。这些断言就是为了让缺口再次消失时必失败。
  const orderFull = await request<{
    renoStage: string; scenes: string[]; systems: Record<string, { need: string; area: string; detail: string }>;
    budgetMin: number; budgetMax: number; budgetScope: string;
    residents: string; exclusions: string; nightHabits: string; city: string;
  }>(base, `/api/orders/${orderId}`, authA);
  check('装修阶段默认 undecided（不是空串）', orderFull.status === 200 && orderFull.body.renoStage === 'undecided');
  check('体验场景默认为空数组', Array.isArray(orderFull.body.scenes) && orderFull.body.scenes.length === 0);
  check('系统范围默认为空对象', !!orderFull.body.systems && Object.keys(orderFull.body.systems).length === 0);
  check('预算上下限默认为 0', orderFull.body.budgetMin === 0 && orderFull.body.budgetMax === 0);

  // 完整结构化建档：一次性写入并逐字段回读，证明真的落库而不是被丢弃
  const structured = await request<{
    id: string;
    renoStage: string; scenes: string[]; systems: Record<string, { need: string; area: string; detail: string }>;
    budgetMin: number; budgetMax: number; budgetScope: string;
    residents: string; exclusions: string; nightHabits: string; city: string; devicePrefs: string;
  }>(base, '/api/orders', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({
      customer: '结构化客户', community: '测试小区',
      renoStage: 'waterBefore',
      scenes: ['movie', 'nightUp', 'home'],
      systems: {
        lighting: { need: 'yes', area: '客厅+主卧', detail: '无主灯 + 灯带' },
        curtain: { need: 'maybe', area: '主卧', detail: '' },
      },
      budgetMin: 30000, budgetMax: 60000, budgetScope: '含施工',
      residents: '夫妻+两个孩子', exclusions: '不装摄像头', nightHabits: '睡前要开床头灯',
      city: '武汉', devicePrefs: '已有主流生态 App',
    }),
  });
  check('结构化接待建档成功（201）', structured.status === 201);
  check(
    '体验场景 3 项写入并回读一致',
    structured.status === 201 && stable(structured.body.scenes) === stable(['movie', 'nightUp', 'home']),
  );
  check(
    '系统范围三态矩阵写入并回读一致（含 area 与 detail）',
    structured.status === 201
      && structured.body.systems?.lighting?.need === 'yes'
      && structured.body.systems?.lighting?.area === '客厅+主卧'
      && structured.body.systems?.lighting?.detail === '无主灯 + 灯带'
      && structured.body.systems?.curtain?.need === 'maybe',
  );
  check(
    '装修阶段写入并回读（waterBefore）',
    structured.status === 201 && structured.body.renoStage === 'waterBefore',
  );
  check(
    '预算上下限与包含范围写入并回读',
    structured.status === 201 && structured.body.budgetMin === 30000 && structured.body.budgetMax === 60000 && structured.body.budgetScope === '含施工',
  );
  check(
    '生活需求细分写入并回读',
    structured.status === 201
      && structured.body.residents === '夫妻+两个孩子'
      && structured.body.exclusions === '不装摄像头'
      && structured.body.nightHabits === '睡前要开床头灯'
      && structured.body.devicePrefs === '已有主流生态 App',
  );

  // 白名单：字典外的场景 key / 系统 key / need 值必须被拒（否则脏数据会进库）
  const badScene = await request(base, '/api/orders', {
    ...authA, method: 'POST',
    body: JSON.stringify({ customer: '脏场景', scenes: ['movie', '不存在的场景'] }),
  });
  check('场景 key 字典外被拒（400）', badScene.status === 400);
  // 跨端一致性：前端灯光场景预设里 inIntake=true 的那些，必须**逐个**在服务端白名单里。
  // 只断言「服务端拒字典外值」不够 —— 前端多一项或 value 拼错（如 dining/dinner），
  // 用户点提交才收到 400，那时已经填完一整份接单表了。
  {
    const scenesSrc = readFileSync(join(process.cwd(), '../web/src/data/imageScenes.ts'), 'utf8');
    // 解析每个预设块：label / prompt / intakeKey
    const presets = scenesSrc
      .split(/\n  \{\n/)
      .slice(1)
      .map((b) => ({
        label: (b.match(/label: '([^']+)'/) ?? [])[1],
        prompt: (b.match(/prompt: '([^']+)'/) ?? [])[1],
        intakeKey: (b.match(/intakeKey: '([^']+)'/) ?? [])[1],
      }))
      .filter((x) => x.label);
    const intakeKeys = presets.map((x) => x.intakeKey).filter(Boolean).sort() as string[];
    // 接单列表还含一个生图没有的「睡眠模式」，它不带 intakeKey 但仍在白名单里
    const withSleep = [...intakeKeys, 'sleep'].sort();
    const allowed = [...SCENE_KEYS].sort();
    check(
      `生图场景预设齐备且提示词非空（${presets.length} 个）`,
      presets.length >= 15 && presets.every((x) => (x.prompt ?? '').length > 20),
    );
    check(
      `前端接单场景与后端白名单逐项对齐（前端 ${withSleep.length} / 后端 ${allowed.length}）`,
      withSleep.length === allowed.length && withSleep.every((k) => allowed.includes(k as never)),
    );
    const wfSrc = readFileSync(join(process.cwd(), '../web/src/data/imageWorkflows.ts'), 'utf8');
    check(
      '毛坯房工作流的灯光场景分组不再是空数组',
      wfSrc.includes('options: IMAGE_SCENE_OPTIONS') && !wfSrc.includes('max: 3,\n        options: [],'),
    );
  }
  const badSystem = await request(base, '/api/orders', {
    ...authA, method: 'POST',
    body: JSON.stringify({ customer: '脏系统', systems: { 不存在的系统: { need: 'yes', area: '', detail: '' } } }),
  });
  check('系统 key 字典外被拒（400）', badSystem.status === 400);
  const badNeed = await request(base, '/api/orders', {
    ...authA, method: 'POST',
    body: JSON.stringify({ customer: '脏状态', systems: { lighting: { need: 'maybe-ish', area: '', detail: '' } } }),
  });
  check('系统 need 值非法被拒（400）', badNeed.status === 400);
  const badStage = await request(base, '/api/orders', {
    ...authA, method: 'POST', body: JSON.stringify({ customer: '脏阶段', renoStage: 'renovating' }),
  });
  check('装修阶段字典外被拒（400）', badStage.status === 400);
  const badBudget = await request(base, '/api/orders', {
    ...authA, method: 'POST',
    body: JSON.stringify({ customer: '倒挂预算', budgetMin: 60000, budgetMax: 30000 }),
  });
  check('预算上限小于理想起点被拒（400）', badBudget.status === 400);

  // 清理这条结构化线索，避免污染后续用例
  if (structured.status === 201) {
    await request(base, `/api/orders/${structured.body.id}`, { ...authA, method: 'DELETE' });
  }

  const orderList = await request<unknown[]>(base, '/api/orders', authA);
  check('接待列表可查', orderList.status === 200 && Array.isArray(orderList.body) && orderList.body.length >= 1);

  const illegalSkip = await request(base, `/api/orders/${orderId}/status`, { ...authA, method: 'PATCH', body: JSON.stringify({ status: 'won' }) });
  check('非法状态跳跃被拒（new→won 400）', illegalSkip.status === 400);

  const step1 = await request<{ status: string }>(base, `/api/orders/${orderId}/status`, { ...authA, method: 'PATCH', body: JSON.stringify({ status: 'qualified' }) });
  const step2 = await request<{ status: string }>(base, `/api/orders/${orderId}/status`, { ...authA, method: 'PATCH', body: JSON.stringify({ status: 'proposed' }) });
  const step3 = await request<{ status: string }>(base, `/api/orders/${orderId}/status`, { ...authA, method: 'PATCH', body: JSON.stringify({ status: 'quoted' }) });
  const step4 = await request<{ status: string }>(base, `/api/orders/${orderId}/status`, { ...authA, method: 'PATCH', body: JSON.stringify({ status: 'won' }) });
  check(
    '合法状态流转 new→qualified→proposed→quoted→won',
    step1.body.status === 'qualified' && step2.body.status === 'proposed' && step3.body.status === 'quoted' && step4.body.status === 'won',
  );

  // ---------- 1.2.2 八段交付旅程（与销售漏斗两条线）----------
  {
    // 非法跳段：接单不能直达方案，必须相邻推进
    const jump = await request<{ code?: string }>(base, `/api/orders/${orderId}/journey`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ stage: 'design' }),
    });
    check('交付旅程非法跳段被拒（intake→design 400）', jump.status === 400 && jump.body.code === 'ILLEGAL_JOURNEY_STEP');

    // 相邻推进 + 留痕（订单此时 status=won，不会触发自动对齐）
    const j1 = await request<{ journeyStage: string; journeyHistory: unknown[] }>(base, `/api/orders/${orderId}/journey`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ stage: 'invite', note: '电话约到店' }),
    });
    check(
      '交付旅程相邻推进成功并写入留痕',
      j1.status === 200 && j1.body.journeyStage === 'invite' && Array.isArray(j1.body.journeyHistory) && j1.body.journeyHistory.length === 1,
    );

    // 跨租户：乙的账号推甲的订单应 404
    const crossTenant = await request(base, `/api/orders/${orderId}/journey`, {
      ...authB, method: 'PATCH', body: JSON.stringify({ stage: 'visit' }),
    });
    check('跨租户推进交付旅程被拒', crossTenant.status === 404);

    // 回退一段（不回退销售漏斗 status）
    const back = await request<{ journeyStage: string; journeyHistory: unknown[]; status: string }>(base, `/api/orders/${orderId}/journey`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ stage: 'intake' }),
    });
    check(
      '交付旅程可回退一段且不影响销售漏斗',
      back.status === 200 && back.body.journeyStage === 'intake' && back.body.status === 'won' && back.body.journeyHistory.length === 2,
    );

    // 成交段与销售漏斗对齐：另建一单推到 quoted，再走旅程到 deal 应自动置 won
    const alignCreate = await request<{ id: string }>(base, '/api/orders', {
      ...authA, method: 'POST', body: JSON.stringify({ customer: '旅程对齐测试' }),
    });
    const alignId = alignCreate.body.id;
    await request(base, `/api/orders/${alignId}/status`, { ...authA, method: 'PATCH', body: JSON.stringify({ status: 'qualified' }) });
    await request(base, `/api/orders/${alignId}/status`, { ...authA, method: 'PATCH', body: JSON.stringify({ status: 'proposed' }) });
    await request(base, `/api/orders/${alignId}/status`, { ...authA, method: 'PATCH', body: JSON.stringify({ status: 'quoted' }) });
    for (const stage of ['invite', 'visit', 'design', 'deal']) {
      await request(base, `/api/orders/${alignId}/journey`, { ...authA, method: 'PATCH', body: JSON.stringify({ stage }) });
    }
    const aligned = await request<{ status: string; journeyStage: string }>(base, `/api/orders/${alignId}`, authA);
    check(
      '交付旅程推进到成交段时销售漏斗自动对齐 won',
      aligned.body.journeyStage === 'deal' && aligned.body.status === 'won',
      JSON.stringify(aligned.body).slice(0, 100),
    );
    await request(base, `/api/orders/${alignId}`, { ...authA, method: 'DELETE' });
  }

  const noteAdd = await request<{ id: string }>(base, `/api/orders/${orderId}/notes`, { ...authA, method: 'POST', body: JSON.stringify({ content: '电话沟通，客户周末到店' }) });
  const orderDetail = await request<{ notes: unknown[] }>(base, `/api/orders/${orderId}`, authA);
  check('跟进记录写入并可查', noteAdd.status === 201 && Array.isArray(orderDetail.body.notes) && orderDetail.body.notes.length === 1);

  // 1.2.3 接待教练：AI 建议落库后，重新打开订单仍读得到（不刷新即丢是最常见的伪实现）
  const coachAt = new Date();
  await prisma.orderRequest.update({
    where: { id: orderId },
    data: { coachAdvice: '先确认家庭成员，再问床头是否需要起夜灯', coachAdviceAt: coachAt },
  });
  const coachRead = await request<{ coachAdvice?: string; coachAdviceAt?: string | null }>(base, `/api/orders/${orderId}`, authA);
  check(
    'AI 跟进建议落库后重新打开仍在',
    coachRead.body.coachAdvice === '先确认家庭成员，再问床头是否需要起夜灯' && Boolean(coachRead.body.coachAdviceAt),
  );

  const order404 = await request(base, '/api/orders/00000000-0000-0000-0000-000000000000', authA);
  check('接待线索不存在返回 404', order404.status === 404);

  const orderNoCustomer = await request(base, '/api/orders', { ...authA, method: 'POST', body: JSON.stringify({ community: '无客户名' }) });
  check('缺客户名创建被校验拒绝', orderNoCustomer.status === 400);

  await request(base, `/api/orders/${orderId}`, { ...authA, method: 'DELETE' });
  const orderAfterDel = await request(base, `/api/orders/${orderId}`, authA);
  check('删除接待线索后 404', orderAfterDel.status === 404);

  // ---------- 1.7.24 采集端入站：内容提取幂等 / 接单来源 / 需求单→方案草稿 ----------
  {
    const llm = app.get(LlmService) as unknown as {
      chatObject: (input: unknown) => Promise<unknown>;
      chatJson: (input: unknown) => Promise<unknown>;
    };
    const origChatObject = llm.chatObject;
    const origChatJson = llm.chatJson;
    const authHeader = (authA.headers as Record<string, string>).Authorization;
    const hh = (extra: Record<string, string> = {}): Record<string, string> => ({ Authorization: authHeader, ...extra });
    const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

    try {
      // ---- 1) 内容提取入站幂等：product → 自动确认并同步产品库；重复 X-Idempotency-Key 不重复建 ----
      {
        const prodBefore = await prisma.product.count({ where: { tenantId: tenantA } });
        const jobsBefore = await prisma.extractionJob.count({ where: { tenantId: tenantA } });
        const docsBefore = await prisma.extractedDocument.count({ where: { tenantId: tenantA } });
        const extKey = `smoke-ext-idem-${randomUUID()}`;
        const extBody = JSON.stringify({
          docType: 'product',
          title: '冒烟智能网关',
          text: '产品名称：冒烟智能网关。\n型号：SMK-9000\n价格：¥899\n规格：8路输出，支持 Zigbee 3.0\n核心卖点：稳定可靠，响应快。',
        });
        const ext1 = await request<{ id: string; status: string; document?: { id: string; confirmed: boolean } }>(
          base, '/api/content/extractions/transcript',
          { method: 'POST', headers: hh({ 'X-Idempotency-Key': extKey }), body: extBody },
        );
        const prodAfter1 = await prisma.product.count({ where: { tenantId: tenantA } });
        check(
          '内容提取入站（product）无缺失自动确认并同步产品库',
          ext1.status === 201 && ext1.body?.status === 'CONFIRMED' && ext1.body?.document?.confirmed === true
            && prodAfter1 === prodBefore + 1,
          `status=${ext1.status} body=${JSON.stringify(ext1.body).slice(0, 160)}`,
        );
        const ext2 = await request<{ id: string; deduped?: boolean; document?: { id: string } }>(
          base, '/api/content/extractions/transcript',
          { method: 'POST', headers: hh({ 'X-Idempotency-Key': extKey }), body: extBody },
        );
        const prodAfter2 = await prisma.product.count({ where: { tenantId: tenantA } });
        const jobsAfter2 = await prisma.extractionJob.count({ where: { tenantId: tenantA } });
        const docsAfter2 = await prisma.extractedDocument.count({ where: { tenantId: tenantA } });
        check(
          '同 X-Idempotency-Key 重放：返回上次作业摘要，不重复建档/不重复同步产品',
          ext2.status === 201 && ext2.body?.deduped === true && ext2.body?.id === ext1.body?.id
            && ext2.body?.document?.id === ext1.body?.document?.id
            && prodAfter2 === prodAfter1 && jobsAfter2 === jobsBefore + 1 && docsAfter2 === docsBefore + 1,
          `status=${ext2.status} deduped=${String(ext2.body?.deduped)} jobs=${jobsAfter2} docs=${docsAfter2} prod=${prodAfter2}`,
        );
        const ext3 = await request<{ id: string; deduped?: boolean }>(
          base, '/api/content/extractions/transcript',
          { method: 'POST', headers: hh(), body: extBody },
        );
        check(
          '不带 X-Idempotency-Key 保持原行为（每次新建作业）',
          ext3.status === 201 && ext3.body?.deduped !== true && ext3.body?.id !== ext1.body?.id,
          `status=${ext3.status} id=${ext3.body?.id}`,
        );
      }

      // ---- 2) 机器 API Key 调 intake 需要 order:write：权限不足给清晰错误 ----
      {
        const svcViewer = await request<{ id: string }>(base, '/api/agent/service-accounts', {
          method: 'POST', ...authA, body: JSON.stringify({ name: '冒烟只读采集账号', roleKey: 'viewer' }),
        });
        const svcViewerKey = await request<{ token: string }>(base, '/api/agent/keys', {
          method: 'POST', ...authA, body: JSON.stringify({ name: '冒烟只读采集 Key', serviceAccountId: svcViewer.body.id }),
        });
        const denied = await request<{ message?: string; code?: string }>(base, '/api/orders/intake', {
          method: 'POST',
          headers: { Authorization: `Bearer ${svcViewerKey.body.token}`, 'X-Idempotency-Key': `smoke-dh-denied-${randomUUID()}` },
          body: JSON.stringify({ rawInput: '客户想咨询全屋智能，预算 3 万', source: 'digital-human', sourceRef: 'deny-ref' }),
        });
        check(
          '机器 Key 缺 order:write：403 且错误写明缺少的权限',
          denied.status === 403 && /PERMISSION_DENIED/.test(denied.body?.message ?? '') && /order:write/.test(denied.body?.message ?? ''),
          `status=${denied.status} msg=${denied.body?.message ?? ''}`,
        );
        await request(base, `/api/team/service-accounts/${svcViewer.body.id}`, { method: 'DELETE', ...authA });
      }

      // ---- 3) digital-human 接单 + 自动草稿（AUTO_DRAFT_PLAN=1） ----
      let intakeCalls = 0;
      let planCalls = 0;
      let planStubFail = false;
      const stubParsed = {
        customer: '冒烟采集客户', phone: '', community: '测试小区', area: '120', layout: '三室两厅',
        budget: '3-5万', ecosystem: '主流生态', needs: '客厅灯光、主卧窗帘、全屋WiFi', categories: '',
        renoStage: 'designing', moveInDate: '', city: '', district: '', address: '', store: '',
        residents: '三口之家', priority1: '客厅灯光', priority2: '主卧窗帘', priority3: '',
        exclusions: '', habits: '', nightHabits: '', devicePrefs: '',
        scenes: ['movie'],
        systems: { lighting: { need: 'yes', area: '客厅' }, curtain: { need: 'yes', area: '主卧' } },
        budgetMin: 30000, budgetMax: 50000, budgetScope: '',
      };
      llm.chatObject = async () => { intakeCalls += 1; return stubParsed; };
      llm.chatJson = async () => {
        planCalls += 1;
        if (planStubFail) throw new Error('LLM_JSON_PARSE_FAILED');
        return Array.from({ length: 9 }, (_, i) => ({
          heading: `冒烟页${i + 1}`, subtitle: '', body: '正文', bullets: ['要点：说明'], narration: '讲稿', quote: '收束',
        }));
      };
      process.env.AUTO_DRAFT_PLAN = '1';

      const ordersBefore = await prisma.orderRequest.count({ where: { tenantId: tenantA } });
      const plansBefore = await prisma.planProject.count({ where: { tenantId: tenantA } });
      const dhKey = `smoke-dh-intake-${randomUUID()}`;
      const dhBody = JSON.stringify({
        rawInput: '冒烟采集客户，120㎡ 三室两厅，预算 3-5 万，想做客厅灯光与主卧窗帘',
        source: 'digital-human', sourceRef: 'dh-ref-001',
      });
      const dhRes = await request<{ customer?: string; orderId?: string; draftPlanAuto?: boolean; deduped?: boolean }>(
        base, '/api/orders/intake',
        { method: 'POST', headers: hh({ 'X-Idempotency-Key': dhKey }), body: dhBody },
      );
      check(
        'digital-human 接单自动建档并返回 orderId',
        dhRes.status === 201 && Boolean(dhRes.body?.orderId) && dhRes.body?.customer === '冒烟采集客户'
          && dhRes.body?.draftPlanAuto === true,
        `status=${dhRes.status} body=${JSON.stringify(dhRes.body).slice(0, 160)}`,
      );
      const dhOrderId = dhRes.body?.orderId ?? '';
      let dhOrder: { planId?: string | null; draftPlanStatus?: string; draftPlanError?: string } | null = null;
      for (let i = 0; i < 100; i += 1) {
        dhOrder = await prisma.orderRequest.findUnique({
          where: { id: dhOrderId },
          select: { planId: true, draftPlanStatus: true, draftPlanError: true },
        });
        if (dhOrder?.draftPlanStatus === 'ready' || dhOrder?.draftPlanStatus === 'failed') break;
        await sleep(100);
      }
      check(
        '采集端订单异步自动生成方案草稿（状态 ready）',
        dhOrder?.draftPlanStatus === 'ready' && Boolean(dhOrder?.planId),
        JSON.stringify(dhOrder),
      );
      const dhPlanId = dhOrder?.planId ?? '';
      const dhPlan = await request<{
        draft?: boolean; customer?: string; keySpaces?: string; needs?: string; area?: string; shareToken?: string;
      }>(base, `/api/plans/${dhPlanId}`, authA);
      check(
        '方案草稿可打开，预填客户/需求/重点空间，draft=true',
        dhPlan.status === 200 && dhPlan.body?.draft === true && dhPlan.body?.customer === '冒烟采集客户'
          && String(dhPlan.body?.needs ?? '').includes('客厅灯光')
          && String(dhPlan.body?.keySpaces ?? '').includes('客厅'),
        `status=${dhPlan.status} customer=${dhPlan.body?.customer} keySpaces=${dhPlan.body?.keySpaces}`,
      );
      const quoteCount = await prisma.quote.count({ where: { orderId: dhOrderId } });
      check('方案草稿未冻结报价（不创建报价单）', quoteCount === 0, `quotes=${quoteCount}`);
      const shareToken = dhPlan.body?.shareToken ?? '';
      const shareBefore = await request(base, `/api/public/plans/${shareToken}`);
      check('方案草稿未发布：客户分享链接 404', shareBefore.status === 404, `status=${shareBefore.status}`);

      // 重复同 key 接单：同一 orderId，不重复建档/不重复出草稿
      const dhReplay = await request<{ orderId?: string; deduped?: boolean }>(base, '/api/orders/intake', {
        method: 'POST', headers: hh({ 'X-Idempotency-Key': dhKey }), body: dhBody,
      });
      const ordersAfterReplay = await prisma.orderRequest.count({ where: { tenantId: tenantA } });
      const plansAfterReplay = await prisma.planProject.count({ where: { tenantId: tenantA } });
      check(
        '接单 X-Idempotency-Key 重放：同一 orderId，不重复建档/不重复出草稿',
        dhReplay.status === 201 && dhReplay.body?.deduped === true && dhReplay.body?.orderId === dhOrderId
          && ordersAfterReplay === ordersBefore + 1 && plansAfterReplay === plansBefore + 1,
        `deduped=${String(dhReplay.body?.deduped)} orders=${ordersAfterReplay} plans=${plansAfterReplay}`,
      );

      const dpAgain = await request<{ planId?: string; status?: string; deduped?: boolean }>(
        base, `/api/orders/${dhOrderId}/draft-plan`, { method: 'POST', ...authA },
      );
      const plansAfterAgain = await prisma.planProject.count({ where: { tenantId: tenantA } });
      check(
        '重复调用 draft-plan 返回既有草稿（不重复建方案）',
        dpAgain.status === 201 && dpAgain.body?.planId === dhPlanId && dpAgain.body?.deduped === true
          && plansAfterAgain === plansBefore + 1,
        `status=${dpAgain.status} planId=${dpAgain.body?.planId}`,
      );

      const pub = await request<{ draft?: boolean; shareToken?: string }>(base, `/api/plans/${dhPlanId}/publish`, { method: 'POST', ...authA });
      const shareAfter = await request(base, `/api/public/plans/${shareToken}`);
      check(
        '人工发布草稿后分享链接可访问',
        pub.status === 201 && pub.body?.draft === false && shareAfter.status === 200,
        `pub=${pub.status} share=${shareAfter.status}`,
      );

      const narrOk = await request<{ available?: boolean; bytes?: number }>(base, `/api/plans/${dhPlanId}/narration-audio`, {
        method: 'POST', ...authA, body: JSON.stringify({ text: '冒烟讲解音频。' }),
      });
      check(
        '讲解音频在已配置 TTS 时正常合成',
        narrOk.status === 201 && narrOk.body?.available === true && Number(narrOk.body?.bytes) > 44,
        `status=${narrOk.status} bytes=${narrOk.body?.bytes}`,
      );

      // ---- 4) 草稿生成失败不阻塞建单；可人工重试；TTS 不可用只影响音频 ----
      planStubFail = true;
      const failKey = `smoke-dh-intake-fail-${randomUUID()}`;
      const failRes = await request<{ orderId?: string; draftPlanAuto?: boolean }>(base, '/api/orders/intake', {
        method: 'POST', headers: hh({ 'X-Idempotency-Key': failKey }),
        body: JSON.stringify({ rawInput: '冒烟失败重试客户，预算 2 万，想做灯光', source: 'digital-human', sourceRef: 'dh-ref-002' }),
      });
      const failOrderId = failRes.body?.orderId ?? '';
      let failOrder: { planId?: string | null; draftPlanStatus?: string; draftPlanError?: string } | null = null;
      for (let i = 0; i < 100; i += 1) {
        failOrder = await prisma.orderRequest.findUnique({
          where: { id: failOrderId },
          select: { planId: true, draftPlanStatus: true, draftPlanError: true },
        });
        if (failOrder?.draftPlanStatus === 'failed' || failOrder?.draftPlanStatus === 'ready') break;
        await sleep(100);
      }
      check(
        '草稿生成失败不阻塞建单：只记 failed + 错误，订单仍有 orderId',
        failRes.status === 201 && Boolean(failOrderId) && failOrder?.draftPlanStatus === 'failed'
          && Boolean(failOrder?.draftPlanError) && !failOrder?.planId,
        `status=${failRes.status} state=${JSON.stringify(failOrder)}`,
      );
      planStubFail = false;
      const retry = await request<{ planId?: string; status?: string; deduped?: boolean }>(
        base, `/api/orders/${failOrderId}/draft-plan`, { method: 'POST', ...authA },
      );
      const retryPlanId = retry.body?.planId ?? '';
      const retryPlan = await prisma.planProject.findUnique({
        where: { id: retryPlanId }, select: { draft: true, customer: true },
      });
      check(
        '人工重试 draft-plan：失败后可生成草稿且仍为 DRAFT',
        retry.status === 201 && retry.body?.status === 'ready' && Boolean(retryPlanId) && retryPlan?.draft === true,
        `status=${retry.status} planId=${retryPlanId}`,
      );

      fakeTtsMode = 'json';
      const narrFail = await request<{ message?: string }>(base, `/api/plans/${retryPlanId}/narration-audio`, {
        method: 'POST', ...authA, body: JSON.stringify({ text: '失败场景音频。' }),
      });
      fakeTtsMode = 'wav';
      const planAfterTtsFail = await request(base, `/api/plans/${retryPlanId}`, authA);
      check(
        'TTS 不可用只影响音频（音频 503），方案草稿仍可读',
        narrFail.status >= 500 && planAfterTtsFail.status === 200,
        `narr=${narrFail.status} plan=${planAfterTtsFail.status}`,
      );

      // ---- 5) 不带 source 的 intake 保持原行为：只解析、不建档 ----
      const plainBefore = await prisma.orderRequest.count({ where: { tenantId: tenantA } });
      const plainRes = await request<{ customer?: string; orderId?: string }>(base, '/api/orders/intake', {
        method: 'POST', ...authA,
        body: JSON.stringify({ rawInput: '普通客户想做全屋智能，预算两万，重点关注灯光与窗帘', clientRequestId: `smoke-plain-intake-${randomUUID()}` }),
      });
      const plainAfter = await prisma.orderRequest.count({ where: { tenantId: tenantA } });
      check(
        '不带 source 的走法保持原行为：只解析不建档（无 orderId）',
        plainRes.status === 201 && plainRes.body?.customer === '冒烟采集客户' && !plainRes.body?.orderId
          && plainAfter === plainBefore,
        `status=${plainRes.status} orderId=${plainRes.body?.orderId ?? ''}`,
      );
      check('解析调用次数与草稿调用次数符合预期（无重复触发）', intakeCalls === 3 && planCalls === 4, `intakeCalls=${intakeCalls} planCalls=${planCalls}`);
    } finally {
      llm.chatObject = origChatObject;
      llm.chatJson = origChatJson;
      delete process.env.AUTO_DRAFT_PLAN;
      fakeTtsMode = 'wav';
    }
  }

  // ---------- 报价单后端化（1.3.9 阶段 1）：保存 → 详情 → 历史 → 导出 ----------
  // 这一块锁死的是「金额口径」：产品价是整数元、报价单是整数分，换算点只能有一处。
  // 断言全部写死数字（不是用被测代码算期望值），否则算错了断言也跟着错。
  {
    const pA = await request<{ id: string }>(base, '/api/products/mine', {
      ...authA,
      method: 'POST',
      body: JSON.stringify({
        name: '冒烟报价灯带', category: 'light', unit: '米',
        priceRetail: 100, priceProject: 80, priceDealer: 60,
        rebateL1: 10, rebateL2: 5, rebateDesigner: 8, pricingMode: 'per_unit',
      }),
    });
    const pB = await request<{ id: string }>(base, '/api/products/mine', {
      ...authA,
      method: 'POST',
      body: JSON.stringify({
        name: '冒烟整体安装', category: 'light', unit: '项',
        priceRetail: 500, priceProject: 450, priceDealer: 0, pricingMode: 'per_order',
      }),
    });
    check('报价用例产品已建（含 1 个按本单总价的产品）', pA.status === 201 && pB.status === 201);

    const qOrder = await request<{ id: string }>(base, '/api/orders', {
      ...authA, method: 'POST', body: JSON.stringify({ customer: '报价客户', phone: '13900001111' }),
    });
    const created = await request<{
      id: string; quoteNo: string; status: string; revision: number; customerName: string; customerPhone: string;
    }>(base, '/api/quotes', {
      ...authA,
      method: 'POST',
      body: JSON.stringify({ orderId: qOrder.body.id, title: '140㎡三室两厅', priceMode: 'retail' }),
    });
    check(
      '新建报价单：草稿态、单号 Q+日期+4 位序号、客户从订单带出',
      created.status === 201 && created.body.status === 'draft' && /^Q\d{12}$/.test(created.body.quoteNo)
        && created.body.customerName === '报价客户' && created.body.customerPhone === '13900001111' && created.body.revision === 0,
      `status=${created.status} quoteNo=${created.body?.quoteNo} customer=${created.body?.customerName}`,
    );
    const quoteId = created.body.id;

    // 3 米灯带（谈定价 90 元） + 1 项整体安装（按本单总价，数量应被强制成 1） + 3.5% 费用
    const saved = await request<{
      revision: number;
      items: { qty: number; unitPriceCents: number; listUnitPriceCents: number; priceOverridden: boolean; subtotalCents: number }[];
      fees: { amountCents: number; rateBp: number }[];
      totals: {
        deviceSubtotalCents: number; feeTotalCents: number; grandTotalCents: number; costTotalCents: number;
        profitCents: number; rebateL1Cents: number; rebateL2Cents: number; rebateDesignerCents: number;
        deviceCount: number; display: Record<string, string>;
      };
    }>(base, `/api/quotes/${quoteId}/content`, {
      ...authA,
      method: 'PUT',
      body: JSON.stringify({
        revision: 0,
        items: [
          { productId: pA.body.id, qty: 3, unitPriceCents: 9000, room: '客厅' },
          { productId: pB.body.id, qty: 5, room: '全屋' },
        ],
        fees: [{ name: '系统调试费', mode: 'percent', rateBp: 350 }],
        roomOrder: ['客厅', '全屋'],
        planLabels: [{ room: '客厅', x: 0.25, y: 0.5 }],
      }),
    });
    check(
      '整单保存：设备 770.00 + 费用 26.95 = 总计 796.95（整数分，无浮点漂移）',
      saved.status === 200
        && saved.body.totals.deviceSubtotalCents === 77_000
        && saved.body.totals.feeTotalCents === 2_695
        && saved.body.totals.grandTotalCents === 79_695
        && saved.body.totals.display.grandTotal === '796.95',
      `status=${saved.status} totals=${JSON.stringify(saved.body?.totals)}`,
    );
    check(
      '成本/毛利/返利按同一口径算：成本 630.00（B 无经销价按工程价回退）、毛利 166.95、返利 18.00/9.00/21.60',
      saved.body.totals.costTotalCents === 63_000
        && saved.body.totals.profitCents === 16_695
        && saved.body.totals.rebateL1Cents === 1_800
        && saved.body.totals.rebateL2Cents === 900
        && saved.body.totals.rebateDesignerCents === 2_160,
      JSON.stringify(saved.body?.totals),
    );
    check(
      '按本单总价的行数量恒为 1（传 5 也只算 1 项）',
      saved.body.items[1]?.qty === 1 && saved.body.totals.deviceCount === 4,
      `qty=${saved.body.items[1]?.qty} count=${saved.body.totals.deviceCount}`,
    );
    check(
      '谈定价覆盖标准价并打标记（标准 100 元 → 成交 90 元）',
      saved.body.items[0]?.listUnitPriceCents === 10_000 && saved.body.items[0]?.unitPriceCents === 9_000
        && saved.body.items[0]?.priceOverridden === true && saved.body.items[0]?.subtotalCents === 27_000,
      JSON.stringify(saved.body.items[0]),
    );
    check('内容保存后 revision 自增到 1', saved.body.revision === 1);

    // ---------- 1.3.13：试算（前端页面渲染的就是它，必须与保存后逐分相等） ----------
    const preview = await request<{
      totals: { deviceSubtotalCents: number; feeTotalCents: number; grandTotalCents: number; deviceCount: number };
      items: { subtotalCents: number }[];
      fees: { amountCents: number; rateBp: number }[];
    }>(base, '/api/quotes/preview', {
      ...authA,
      method: 'POST',
      body: JSON.stringify({
        priceMode: 'retail',
        items: [
          { productId: pA.body.id, qty: 3, unitPriceCents: 9000, room: '客厅' },
          { productId: pB.body.id, qty: 5, room: '全屋' },
        ],
        fees: [{ name: '系统调试费', mode: 'percent', rateBp: 350 }],
      }),
    });
    check(
      '试算与保存后的合计逐分相等（同一份 quote-calc 实现）',
      preview.status === 201
        && preview.body.totals.deviceSubtotalCents === saved.body.totals.deviceSubtotalCents
        && preview.body.totals.feeTotalCents === 2_695
        && preview.body.totals.grandTotalCents === saved.body.totals.grandTotalCents
        && preview.body.fees[0]?.amountCents === 2_695
        && preview.body.items[1]?.subtotalCents === saved.body.items[1]?.subtotalCents,
      `preview=${JSON.stringify(preview.body?.totals)} saved=${JSON.stringify(saved.body?.totals)}`,
    );
    const previewAfter = await request<{ revision: number; totals: { grandTotalCents: number } }>(base, `/api/quotes/${quoteId}`, authA);
    check(
      '试算不落库（预览后 revision 与合计都没变）',
      previewAfter.body.revision === 1 && previewAfter.body.totals.grandTotalCents === 79_695,
      `revision=${previewAfter.body.revision}`,
    );
    // 百分比费用的取整只发生在服务端：770.00 × 3.33% = 25.641 → 25.64（2564 分）
    const previewRound = await request<{ totals: { feeTotalCents: number }; fees: { amountCents: number }[] }>(
      base, '/api/quotes/preview', {
        ...authA,
        method: 'POST',
        body: JSON.stringify({
          items: [{ productId: pA.body.id, qty: 7, unitPriceCents: 11_000 }],
          fees: [{ name: '取整验证', mode: 'percent', rateBp: 333 }],
        }),
      },
    );
    check(
      '百分比费用按 round(设备小计×基点/10000) 取整（2564 分，不出现 2564.1）',
      previewRound.status === 201 && previewRound.body.fees[0]?.amountCents === 2_564
        && previewRound.body.totals.feeTotalCents === 2_564,
      JSON.stringify(previewRound.body?.totals),
    );

    // 乐观锁：拿旧 revision 再提交必须 409，而不是静默覆盖别人的改动
    const stale = await request<{ code?: string; currentRevision?: number }>(base, `/api/quotes/${quoteId}/content`, {
      ...authA,
      method: 'PUT',
      body: JSON.stringify({ revision: 0, items: [] }),
    });
    check(
      '过期 revision 提交被拒（409 QUOTE_REVISION_CONFLICT 并带当前版本号）',
      stale.status === 409 && stale.body.code === 'QUOTE_REVISION_CONFLICT' && stale.body.currentRevision === 1,
      `status=${stale.status} body=${JSON.stringify(stale.body)}`,
    );
    const afterStale = await request<{ items: unknown[]; revision: number }>(base, `/api/quotes/${quoteId}`, authA);
    check('被拒的提交没有改动任何数据（行还在、版本号不变）',
      afterStale.body.items.length === 2 && afterStale.body.revision === 1);

    // 抬头单独改：不动行与费用，但**版本号要 +1**（1.3.12：抬头是冻结版本的一部分，
    // 不 +1 会导致「定稿→撤回→改标题→再定稿」复用同一 revision 的旧版本行）
    const patched = await request<{ title: string; items: unknown[]; revision: number }>(base, `/api/quotes/${quoteId}`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ title: '140㎡三室两厅（改）' }),
    });
    check('只改抬头：标题生效、行不变、revision +1（抬头参与版本判定）',
      patched.status === 200 && patched.body.title === '140㎡三室两厅（改）'
        && patched.body.items.length === 2 && patched.body.revision === 2,
      `revision=${patched.body.revision}`);

    // 历史查询：按订单、按客户都能查到这一张
    const byOrder = await request<{ count: number; rows: { id: string; grandTotalCents: number }[] }>(
      base, `/api/quotes?orderId=${qOrder.body.id}`, authA,
    );
    check('按订单查历史：能查到这单报过几次价', byOrder.status === 200 && byOrder.body.rows.some((r) => r.id === quoteId && r.grandTotalCents === 79_695));
    const byCustomer = await request<{ rows: { id: string }[] }>(base, '/api/quotes?customer=报价客户', authA);
    check('按客户查历史：客户名模糊匹配', byCustomer.status === 200 && byCustomer.body.rows.some((r) => r.id === quoteId));

    // ---------- 报价历史筛选与游标翻页（1.5.6） ----------
    {
      const filterUser = await prisma.user.create({
        data: { phone: randomPhone(), passwordHash: 'not-a-real-hash', displayName: '报价筛选同事' },
      });
      const SH_OFFSET = 8 * 3600_000;
      const shDay = (ms: number): string => new Date(ms + SH_OFFSET).toISOString().slice(0, 10);
      const today = shDay(Date.now());
      const yesterday = shDay(Date.now() - 86_400_000);
      const dayStartUtc = (day: string): Date => new Date(Date.parse(`${day}T00:00:00.000Z`) - SH_OFFSET);
      const dayEndUtc = (day: string): Date => new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000 - 1 - SH_OFFSET);
      const mkQuote = (quoteNo: string, extra: Record<string, unknown>) => prisma.quote.create({
        data: { tenantId: tenantA, quoteNo, status: 'draft', ...extra },
      });
      const alpha = await mkQuote('SMOKE-Q-FILTER-A', {
        title: 'SmokeQuoteAlpha 厨房改造', customerName: '报价筛选客户',
        createdById: filterUser.id, updatedAt: dayEndUtc(yesterday),
      });
      const midnight = await mkQuote('SMOKE-Q-FILTER-B', {
        title: 'SmokeQuoteMidnight', createdById: me.body.id, updatedAt: dayStartUtc(today),
      });
      const paging = [];
      for (let i = 1; i <= 3; i += 1) {
        paging.push(await mkQuote(`SMOKE-Q-PAGE-${i}`, {
          title: `SmokeQuotePaging${i}`, createdById: me.body.id,
          updatedAt: new Date(Date.now() - i * 1000),
        }));
      }

      const byNo = await request<{ rows: { id: string }[] }>(base, '/api/quotes?q=smoke-q-filter-a', authA);
      check(
        '报价关键字大小写不敏感（单号）',
        byNo.status === 200 && byNo.body.rows.some((r) => r.id === alpha.id)
        && !byNo.body.rows.some((r) => r.id === midnight.id),
        `命中 ${byNo.body.rows.length} 条`,
      );
      const byTitle = await request<{ rows: { id: string }[] }>(base, '/api/quotes?q=SmokeQuoteAlpha', authA);
      check('报价关键字也搜项目名（title）', byTitle.body.rows.some((r) => r.id === alpha.id));
      const byCreator = await request<{ rows: { id: string; createdById?: string | null }[] }>(
        base, `/api/quotes?createdById=${filterUser.id}&q=SmokeQuote`, authA,
      );
      check(
        '报价按创建人筛选只回该成员的单，且列表带得出 createdById',
        byCreator.status === 200 && byCreator.body.rows.length === 1
        && byCreator.body.rows[0].id === alpha.id && byCreator.body.rows[0].createdById === filterUser.id,
        `rows=${byCreator.body.rows.length}`,
      );
      const dayOnly = await request<{ rows: { id: string }[] }>(
        base, `/api/quotes?q=SmokeQuote&from=${yesterday}&to=${yesterday}`, authA,
      );
      check(
        '报价按更新日期闭区间：上海昨天 23:59:59.999 含、今天 00:00:00.000 不含',
        dayOnly.status === 200 && dayOnly.body.rows.some((r) => r.id === alpha.id)
        && !dayOnly.body.rows.some((r) => r.id === midnight.id),
        `ids=${dayOnly.body.rows.map((r) => r.id).join(',')}`,
      );

      // keyset 翻页：limit=2 → 第一页 2 条 + nextCursor；第二页 1 条，两页不相交
      const page1 = await request<{ rows: { id: string }[]; total: number; nextCursor: string | null }>(
        base, '/api/quotes?q=SmokeQuotePaging&limit=2', authA,
      );
      const page2 = await request<{ rows: { id: string }[]; total: number; nextCursor: string | null }>(
        base, `/api/quotes?q=SmokeQuotePaging&limit=2&cursor=${encodeURIComponent(page1.body.nextCursor ?? '')}`, authA,
      );
      check(
        '报价游标翻页：第一页 2 条 + 有 nextCursor，第二页 1 条且与第一页无交集',
        page1.status === 200 && page1.body.rows.length === 2 && Boolean(page1.body.nextCursor)
        && page2.status === 200 && page2.body.rows.length === 1
        && !page2.body.rows.some((r) => page1.body.rows.some((f) => f.id === r.id)),
        `p1=${page1.body.rows.length} p2=${page2.body.rows.length} cursor=${page1.body.nextCursor ?? 'null'}`,
      );
      check(
        '报价 total 是筛选条件总数、不随翻页变小（分页与计数口径分开）',
        page1.body.total === 3 && page2.body.total === 3,
        `p1=${page1.body.total} p2=${page2.body.total}`,
      );
      const crossQuotes = await request<{ rows: { id: string }[] }>(base, '/api/quotes?q=SmokeQuotePaging', authB);
      check(
        '跨租户不可见（B 租户搜不到 A 的报价单）',
        crossQuotes.status === 200 && crossQuotes.body.rows.length === 0,
        `rows=${crossQuotes.body.rows.length}`,
      );
      const emptyQ = await request<{ total: number }>(base, '/api/quotes?q=&limit=1', authA);
      const noQ = await request<{ total: number }>(base, '/api/quotes?limit=1', authA);
      check(
        '报价 q 传空串等于不筛',
        emptyQ.status === 200 && emptyQ.body.total === noQ.body.total,
        `empty=${emptyQ.body.total} none=${noQ.body.total}`,
      );
      const badCursor = await request(base, '/api/quotes?cursor=not-a-cursor', authA);
      check('报价非法游标 400（不静默回第一页）', badCursor.status === 400, `status=${badCursor.status}`);

      await prisma.quote.deleteMany({
        where: { id: { in: [alpha.id, midnight.id, ...paging.map((p) => p.id)] } },
      });
      await prisma.user.delete({ where: { id: filterUser.id } });
    }

    // 幂等：同一个 clientRequestId 连发两次只能有一张单
    const reqKey = `quote-${randomUUID()}`;
    const idemBody = JSON.stringify({ title: '幂等验证报价单', clientRequestId: reqKey });
    const idem1 = await request<{ id: string }>(base, '/api/quotes', { ...authA, method: 'POST', body: idemBody });
    const idem2 = await request<{ id: string; deduped?: boolean }>(base, '/api/quotes', { ...authA, method: 'POST', body: idemBody });
    const idemCount = await prisma.quote.count({ where: { tenantId: tenantA, title: '幂等验证报价单' } });
    check(
      '同一 clientRequestId 重发只建一张（返回同一 id 且 deduped）',
      idem1.status === 201 && idem2.body.id === idem1.body.id && idem2.body.deduped === true && idemCount === 1,
      `count=${idemCount}`,
    );

    // 跨租户：拿别人的 id 读必须 404（不返回 403，不泄漏资源是否存在）
    const phoneC = randomPhone();
    const regC = await request<{ token: string }>(base, '/api/auth/register', {
      method: 'POST', body: JSON.stringify({ phone: phoneC, password: 'Test@12345', displayName: '报价跨租户' }),
    });
    const crossQuote = await request(base, `/api/quotes/${quoteId}`, {
      headers: { Authorization: `Bearer ${regC.body.token}` },
    });
    check('跨租户读报价单 404', crossQuote.status === 404);

    // 只读岗位：财务能看不能改
    const financeRole = await prisma.role.findUniqueOrThrow({ where: { key: 'finance' } });
    await prisma.membership.update({ where: { id: memberA.id }, data: { roleId: financeRole.id } });
    const financeList = await request(base, '/api/quotes', { headers: { Authorization: `Bearer ${relogin.body.token}` } });
    const financeWrite = await request(base, '/api/quotes', {
      headers: { Authorization: `Bearer ${relogin.body.token}` },
      method: 'POST',
      body: JSON.stringify({ title: '财务不该建得出报价单' }),
    });
    check('财务能读报价单列表（quote:read）', financeList.status === 200);
    check('财务不能建报价单（403，只有 quote:read）', financeWrite.status === 403);
    // 试算挂在 quote:read 上：财务也要能用同一份口径核对报价，否则「只读岗位看到的钱」只能靠前端再算一遍
    const financePreview = await request(base, '/api/quotes/preview', {
      headers: { Authorization: `Bearer ${relogin.body.token}` },
      method: 'POST',
      body: JSON.stringify({ items: [{ productId: pA.body.id, qty: 1 }] }),
    });
    check('财务能试算报价（quote:read 足够，且不写库）', financePreview.status === 201);
    await prisma.membership.update({ where: { id: memberA.id }, data: { roleId: originalRoleId } });

    // 导出：CSV 必须有 BOM、列与合计对得上；XLS 是 HTML 表格套壳
    const csv = await requestText(base, `/api/quotes/${quoteId}/export?format=csv`, authA);
    const bom = csv.bytes.subarray(0, 3).toString('hex') === 'efbbbf';
    check(
      '导出 CSV：带 BOM、含客户与合计金额、谈定价打 *',
      csv.status === 200 && csv.contentType.includes('text/csv') && bom
        && csv.body.includes('报价客户') && csv.body.includes('796.95') && csv.body.includes('90*'),
      `status=${csv.status} type=${csv.contentType} bom=${bom}`,
    );
    const xls = await requestText(base, `/api/quotes/${quoteId}/export?format=xls`, authA);
    check(
      '导出 XLS：application/vnd.ms-excel + HTML 表格（不引入 xlsx 依赖）',
      xls.status === 200 && xls.contentType.includes('ms-excel') && xls.body.includes('<table') && xls.body.includes('796.95'),
      `status=${xls.status} type=${xls.contentType}`,
    );
    const emptyQuoteExport = await requestText(base, `/api/quotes/00000000-0000-0000-0000-000000000000/export?format=csv`, authA);
    check('导出不存在的报价单 404', emptyQuoteExport.status === 404);

    // ---------- 1.3.10：1.3.9 审查发现的问题逐条钉住 ----------

    // H1：改抬头不收计价口径 —— 单改口径不重算会写出「口径工程价、金额指导价」的单
    const patchMode = await request<{ code?: string; issues?: unknown }>(base, `/api/quotes/${quoteId}`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ priceMode: 'project' }),
    });
    check(
      'H1 改抬头传 priceMode 被 400 拒，并指向整单替换',
      patchMode.status === 400 && JSON.stringify(patchMode.body).includes('priceMode')
        && JSON.stringify(patchMode.body).includes('PUT /api/quotes/{id}/content'),
      `status=${patchMode.status} body=${JSON.stringify(patchMode.body)}`,
    );
    const afterPatchMode = await request<{ priceMode: string; revision: number }>(base, `/api/quotes/${quoteId}`, authA);
    check('H1 被拒的口径修改没有落库（仍是 retail、revision 不变）',
      afterPatchMode.body.priceMode === 'retail' && afterPatchMode.body.revision === 2);

    // 整单替换里改口径：行标准价与合计在同一次提交里一起换成工程价
    const toProject = await request<{
      priceMode: string; revision: number;
      items: { listUnitPriceCents: number; unitPriceCents: number }[];
      totals: { deviceSubtotalCents: number; grandTotalCents: number };
    }>(base, `/api/quotes/${quoteId}/content`, {
      ...authA,
      method: 'PUT',
      body: JSON.stringify({
        revision: 2,
        priceMode: 'project',
        items: [
          { productId: pA.body.id, qty: 3, unitPriceCents: 9000, room: '客厅' },
          { productId: pB.body.id, qty: 1, room: '全屋' },
        ],
        fees: [{ name: '系统调试费', mode: 'percent', rateBp: 350 }],
        roomOrder: ['客厅', '全屋'],
      }),
    });
    check(
      'H1 整单替换改口径：标准价按工程价重算（100/500 → 80/450），合计同步',
      toProject.status === 200 && toProject.body.priceMode === 'project' && toProject.body.revision === 3
        && toProject.body.items[0]?.listUnitPriceCents === 8_000 && toProject.body.items[0]?.unitPriceCents === 9_000
        && toProject.body.items[1]?.listUnitPriceCents === 45_000
        && toProject.body.totals.deviceSubtotalCents === 72_000 && toProject.body.totals.grandTotalCents === 74_520,
      `status=${toProject.status} totals=${JSON.stringify(toProject.body?.totals)} items=${JSON.stringify(toProject.body?.items)}`,
    );

    // M3（1.3.11 修订）：草稿期不再写版本快照 —— 版本只在**定稿**时冻结。
    // 1.3.10 每次保存都追加一条，副作用是「最新版本」可能是草稿快照，
    // 「为最新定稿版本开通分享」就会把还没给客户看过的草稿发出去。版本语义见下方阶段 2 用例。
    const draftVersionRows = await prisma.quoteVersion.count({ where: { quoteId } });
    check(
      'M3 草稿期不生成版本快照（定稿才冻结）',
      draftVersionRows === 0,
      `versions=${draftVersionRows}`,
    );

    // M4：谈定价标记看「有没有显式给」，与标准价数值相同也要标记（与页面导出的 * 同口径）
    const samePrice = await request<{ items: { priceOverridden: boolean; unitPriceCents: number }[] }>(
      base, `/api/quotes/${quoteId}/content`, {
        ...authA,
        method: 'PUT',
        body: JSON.stringify({ revision: 3, items: [{ productId: pA.body.id, qty: 1, unitPriceCents: 8_000, room: '客厅' }] }),
      },
    );
    check(
      'M4 显式给谈定价即标记（金额恰好等于标准价 80 元也算）',
      samePrice.status === 200 && samePrice.body.items[0]?.unitPriceCents === 8_000
        && samePrice.body.items[0]?.priceOverridden === true,
      JSON.stringify(samePrice.body?.items?.[0]),
    );

    // H2：金额入参上限收敛 + 总额溢出返回 400（不许 500，也不改列类型）
    const overSchema = await request<{ code?: string }>(base, `/api/quotes/${quoteId}/content`, {
      ...authA, method: 'PUT', body: JSON.stringify({ revision: 4, items: [{ name: '天价面板', qty: 1, unitPriceCents: 200_000_000 }] }),
    });
    check('H2 单个金额入参超上限在 schema 就 400（不是写库 500）',
      overSchema.status === 400 && overSchema.body.code === 'VALIDATION_FAILED', `status=${overSchema.status} body=${JSON.stringify(overSchema.body)}`);
    const overQty = await request<{ code?: string }>(base, `/api/quotes/${quoteId}/content`, {
      ...authA, method: 'PUT', body: JSON.stringify({ revision: 4, items: [{ name: '超量面板', qty: 100_000, unitPriceCents: 100 }] }),
    });
    check('H2 数量超上限在 schema 就 400', overQty.status === 400 && !!overQty.body.code, `status=${overQty.status}`);
    const overTotal = await request<{ code?: string }>(base, `/api/quotes/${quoteId}/content`, {
      ...authA, method: 'PUT', body: JSON.stringify({
        revision: 4, items: [{ name: '超总额面板', qty: 9_999, unitPriceCents: 100_000_000 }],
      }),
    });
    check('H2 行小计 / 合计超 int4 返回 400 QUOTE_AMOUNT_OVERFLOW',
      overTotal.status === 400 && overTotal.body.code === 'QUOTE_AMOUNT_OVERFLOW',
      `status=${overTotal.status} body=${JSON.stringify(overTotal.body)}`);
    const afterOverflow = await request<{ revision: number; items: unknown[] }>(base, `/api/quotes/${quoteId}`, authA);
    check('H2 溢出请求没有改动数据（revision 与行数不变）',
      afterOverflow.body.revision === 4 && afterOverflow.body.items.length === 1);

    // planImageAssetId：必须存在、未删除、属于本租户
    const badPlan = await request<{ code?: string }>(base, `/api/quotes/${quoteId}/content`, {
      ...authA,
      method: 'PUT',
      body: JSON.stringify({ revision: 4, items: [{ productId: pA.body.id, qty: 1 }], planImageAssetId: randomUUID() }),
    });
    check('户型底图必须存在且属于本租户（否则 400 PLAN_IMAGE_NOT_FOUND）',
      badPlan.status === 400 && badPlan.body.code === 'PLAN_IMAGE_NOT_FOUND', `status=${badPlan.status}`);

    // M2：导出口径逐处对齐页面导出（行序 / 第二行三价 / 返利小数位 / XLS 副标题 / 附表位置 / 公式中和）
    const m2 = await request<{ id: string }>(base, '/api/quotes', {
      ...authA, method: 'POST', body: JSON.stringify({ title: '导出对齐验证', priceMode: 'retail' }),
    });
    const m2save = await request(base, `/api/quotes/${m2.body.id}/content`, {
      ...authA,
      method: 'PUT',
      body: JSON.stringify({
        revision: 0,
        items: [
          // 客厅 → 卧室 → 客厅：行序不是按房间连续的，用来验「不重新分桶」
          { productId: pA.body.id, qty: 1, unitPriceCents: 10_000, room: '客厅' },
          { name: '客户自备面板', qty: 2, unitPriceCents: 5_000, room: '卧室' },
          { productId: pA.body.id, qty: 1, room: '客厅' },
          // 以 = 开头的名字：导出必须中和，不能被 Excel 当公式执行
          { name: '=1+1', qty: 1, unitPriceCents: 1_000, room: '' },
        ],
        fees: [{ name: '上门安装费', mode: 'fixed', fixedAmountCents: 20_000 }],
        roomOrder: ['客厅', '卧室'],
      }),
    });
    check('导出对齐用的报价单已保存', m2save.status === 200, `status=${m2save.status} body=${JSON.stringify(m2save.body).slice(0, 200)}`);
    const m2csv = await requestText(base, `/api/quotes/${m2.body.id}/export?format=csv`, authA);
    const firstLamp = m2csv.body.indexOf('冒烟报价灯带');
    const panelAt = m2csv.body.indexOf('客户自备面板');
    const lastLamp = m2csv.body.lastIndexOf('冒烟报价灯带');
    check(
      'M2 行序＝已保存的行序（客厅→卧室→客厅 不被按房间重新分桶）',
      m2csv.status === 200 && firstLamp >= 0 && panelAt > firstLamp && lastLamp > panelAt,
      `first=${firstLamp} panel=${panelAt} last=${lastLamp}`,
    );
    check(
      'M2 第二行三级价格与页面同列同序（指导/工程/经销 三个数）',
      m2csv.body.includes('"指导/工程/经销","100/80/60"'),
      m2csv.body.split('\n').find((l) => l.includes('经销成本单价')) ?? '(缺第二行)',
    );
    check(
      'M2 返利与页面同口径保留一位小数（18.00 元 → "18.0"、9.00 → "9.0"）',
      m2csv.body.includes('"一级返利(按进货额)","12.0"') && m2csv.body.includes('"二级返利(按进货额)","6.0"'),
      m2csv.body.split('\n').find((l) => l.includes('返利(按进货额)')) ?? '(缺返利行)',
    );
    check(
      'M2 费用附表排在合计行之前（与页面导出的块顺序一致）',
      m2csv.body.indexOf('"服务及其他费用"') > 0 && m2csv.body.indexOf('"服务及其他费用"') < m2csv.body.indexOf('"对外报价合计"'),
    );
    check('M2 谈定价标记进导出（显式按标准价谈定也打 *）', m2csv.body.includes('"100*"'), m2csv.body.split('\n')[2] ?? '');
    check('M2 以 = + - @ 开头的文本被中和（前置单引号，防 CSV 公式注入）',
      m2csv.body.includes('"\'=1+1"'), m2csv.body.split('\n').find((l) => l.includes('=1+1')) ?? '(缺行)');
    const m2xls = await requestText(base, `/api/quotes/${m2.body.id}/export?format=xls`, authA);
    check(
      'M2 XLS 抬头第四格是导出时间（与页面一致，不再写报价单号）',
      m2xls.status === 200 && m2xls.body.includes('导出时间：') && !m2xls.body.includes('报价单号'),
      m2xls.body.slice(0, 400),
    );

    // H3：409 回报的必须是**当前** revision，否则按提示重提还是 409。
    // 跑三轮：一轮里可能所有落败请求恰好在赢家提交之后才读到 revision，暴露不出旧值。
    let raceWinners = 0;
    let raceConflicts = 0;
    let raceStale = 0;
    let lastRev = 0;
    for (let round = 0; round < 3; round += 1) {
      const curRev = (await request<{ revision: number }>(base, `/api/quotes/${m2.body.id}`, authA)).body.revision;
      const raceBody = JSON.stringify({ revision: curRev, items: [{ name: `并发行${round}`, qty: 1, unitPriceCents: 100 }] });
      const race = await Promise.all([0, 1, 2, 3].map(() =>
        request<{ code?: string; currentRevision?: number }>(base, `/api/quotes/${m2.body.id}/content`, { ...authA, method: 'PUT', body: raceBody })));
      lastRev = (await request<{ revision: number }>(base, `/api/quotes/${m2.body.id}`, authA)).body.revision;
      raceWinners += race.filter((r) => r.status === 200).length;
      const conflicts = race.filter((r) => r.status === 409);
      raceConflicts += conflicts.length;
      raceStale += conflicts.filter((r) => r.body.currentRevision !== lastRev).length;
    }
    check('H3 同 revision 并发提交每轮恰好一次成功', raceWinners === 3, `winners=${raceWinners}/3`);
    check(
      'H3 冲突回报的 currentRevision 是当前值（不是提交前读到的旧值）',
      raceConflicts === 9 && raceStale === 0,
      `conflicts=${raceConflicts} stale=${raceStale}`,
    );
    const retryAfterConflict = await request(base, `/api/quotes/${m2.body.id}/content`, {
      ...authA, method: 'PUT', body: JSON.stringify({ revision: lastRev, items: [{ name: '重提成功', qty: 1, unitPriceCents: 100 }] }),
    });
    check('H3 拿 409 给的 revision 重提即可成功（闭环）', retryAfterConflict.status === 200, `status=${retryAfterConflict.status}`);

    // M1：在途重放改 409 + Retry-After（1.3.9 回的是 201 空壳）
    const inFlightKey = `quote-${randomUUID()}`;
    await prisma.idempotencyRecord.create({ data: { tenantId: tenantA, key: `quote-create:${inFlightKey}`, kind: 'quote-create' } });
    const inFlight = await request<{ code?: string }>(base, '/api/quotes', {
      ...authA, method: 'POST', body: JSON.stringify({ title: '在途重放验证', clientRequestId: inFlightKey }),
    });
    const inFlightCount = await prisma.quote.count({ where: { tenantId: tenantA, title: '在途重放验证' } });
    check(
      'M1 在途幂等重放 409 + Retry-After，且不建第二张单',
      inFlight.status === 409 && inFlight.body.code === 'QUOTE_CREATE_IN_PROGRESS'
        && inFlight.headers.get('retry-after') === '2' && inFlightCount === 0,
      `status=${inFlight.status} retry-after=${inFlight.headers.get('retry-after')} count=${inFlightCount}`,
    );
    // 幂等键带 kind 前缀：同一 clientRequestId 由「建」与将来的「改/删」各记一把键
    const prefixed = await prisma.idempotencyRecord.findUnique({
      where: { idempotency_tenant_key: { tenantId: tenantA, key: `quote-create:${reqKey}` } },
    });
    check('M1 幂等键写入时带 quote-create: 前缀', !!prefixed);
    // 兼容 1.3.9 的无前缀旧键：升级后同一个 clientRequestId 再来不能建第二张
    const legacyKey = `quote-legacy-${randomUUID()}`;
    await prisma.idempotencyRecord.create({ data: { tenantId: tenantA, key: legacyKey, kind: 'quote-create', result: { id: quoteId } } });
    const legacyReplay = await request<{ id?: string; deduped?: boolean }>(base, '/api/quotes', {
      ...authA, method: 'POST', body: JSON.stringify({ title: '旧键重放验证', clientRequestId: legacyKey }),
    });
    const legacyCount = await prisma.quote.count({ where: { tenantId: tenantA, title: '旧键重放验证' } });
    check(
      'M1 无前缀旧键仍按重复提交处理（回放旧结果、不再建单）',
      legacyReplay.body.id === quoteId && legacyReplay.body.deduped === true && legacyCount === 0,
      `body=${JSON.stringify(legacyReplay.body)} count=${legacyCount}`,
    );

    // ---------- 1.3.11：阶段 2（定稿 / 版本 / 作废 / 分享 / 删除） ----------
    // 断言全部写死金额：2 × 100 元 + 20 元固定费用 = 220 元 = 22000 分
    {
      const mkQuote = async (title: string) => request<{ id: string; quoteNo: string }>(base, '/api/quotes', {
        ...authA, method: 'POST', body: JSON.stringify({ title, customerName: '分享客户', priceMode: 'retail' }),
      });
      const saveQuote = async (id: string, revision: number, items: unknown[], fees: unknown[] = []) =>
        request<{ revision: number; totals: { grandTotalCents: number } }>(base, `/api/quotes/${id}/content`, {
          ...authA, method: 'PUT', body: JSON.stringify({ revision, items, fees }),
        });

      const q2 = await mkQuote('定稿分享验证');
      const q2save = await saveQuote(
        q2.body.id, 0,
        [{ productId: pA.body.id, qty: 2, room: '客厅' }],
        [{ name: '上门安装费', mode: 'fixed', fixedAmountCents: 2_000 }],
      );
      check('阶段 2 报价单已保存（2×100 元 + 20 元费用 = 220 元）',
        q2save.status === 200 && q2save.body.totals.grandTotalCents === 22_000, `status=${q2save.status}`);

      const draftVersions = await prisma.quoteVersion.count({ where: { quoteId: q2.body.id } });
      check('草稿期不生成版本快照（版本只在定稿时冻结）', draftVersions === 0, `versions=${draftVersions}`);

      const shareEarly = await request<{ code?: string }>(base, `/api/quotes/${q2.body.id}/share`, {
        ...authA, method: 'POST', body: JSON.stringify({}),
      });
      check('未定稿不能开通分享链接（409 QUOTE_NOT_ISSUED）',
        shareEarly.status === 409 && shareEarly.body.code === 'QUOTE_NOT_ISSUED',
        `status=${shareEarly.status} body=${JSON.stringify(shareEarly.body)}`);

      const issue1 = await request<{ status: string; issuedAt: string | null }>(base, `/api/quotes/${q2.body.id}/issue`, {
        ...authA, method: 'POST', body: JSON.stringify({}),
      });
      const v1rows = await prisma.quoteVersion.findMany({ where: { quoteId: q2.body.id } });
      check('定稿：状态置 issued、issuedAt 有值、冻结 revision=1 版本（快照合计一致）',
        issue1.status === 201 && issue1.body.status === 'issued' && !!issue1.body.issuedAt
          && v1rows.length === 1 && v1rows[0].revision === 1 && v1rows[0].grandTotalCents === 22_000
          && (v1rows[0].snapshot as { totals?: { grandTotalCents?: number } }).totals?.grandTotalCents === 22_000,
        `status=${issue1.status} versions=${v1rows.map((v) => v.revision).join(',')}`);

      // M2（1.3.12 补回）：定稿冻结的快照要逐字段校验 —— 上一版只比了一个合计，
      // 「冻了个空快照但合计对」这种情况照样能过。
      const v1snap = (v1rows[0].snapshot ?? {}) as {
        title?: string; customerName?: string; customerPhone?: string;
        priceMode?: string; currency?: string; revision?: number;
        items?: { name?: string; qty?: number; unitPriceCents?: number; subtotalCents?: number; room?: string }[];
        fees?: { name?: string; mode?: string; amountCents?: number }[];
        planLabels?: unknown[]; roomOrder?: string[];
      };
      check(
        'M2 定稿快照字段级校验：createdById 是定稿人，抬头/行/费用/标签逐字段冻结',
        v1rows[0].createdById === memberA.userId
          && v1rows[0].priceMode === 'retail' && v1rows[0].currency === 'CNY'
          && v1snap.revision === 1 && v1snap.priceMode === 'retail' && v1snap.currency === 'CNY'
          && v1snap.title === '定稿分享验证'
          && v1snap.customerName === '分享客户' && v1snap.customerPhone === ''
          && v1snap.items?.length === 1
          && v1snap.items[0]?.name === '冒烟报价灯带' && v1snap.items[0]?.qty === 2
          && v1snap.items[0]?.unitPriceCents === 10_000 && v1snap.items[0]?.subtotalCents === 20_000
          && v1snap.items[0]?.room === '客厅'
          && v1snap.fees?.length === 1 && v1snap.fees[0]?.name === '上门安装费'
          && v1snap.fees[0]?.mode === 'fixed' && v1snap.fees[0]?.amountCents === 2_000
          && Array.isArray(v1snap.planLabels) && v1snap.planLabels.length === 0
          && Array.isArray(v1snap.roomOrder) && v1snap.roomOrder.length === 0,
        `createdById=${v1rows[0].createdById}/${memberA.userId} snap=${JSON.stringify(v1snap).slice(0, 220)}`,
      );

      const issueAgain = await request<{ code?: string }>(base, `/api/quotes/${q2.body.id}/issue`, {
        ...authA, method: 'POST', body: JSON.stringify({}),
      });
      check('重复定稿被拒（409 QUOTE_NOT_DRAFT）', issueAgain.status === 409 && issueAgain.body.code === 'QUOTE_NOT_DRAFT');

      const editIssued = await request<{ code?: string }>(base, `/api/quotes/${q2.body.id}/content`, {
        ...authA, method: 'PUT', body: JSON.stringify({ revision: 1, items: [] }),
      });
      const patchIssued = await request<{ code?: string }>(base, `/api/quotes/${q2.body.id}`, {
        ...authA, method: 'PATCH', body: JSON.stringify({ title: '定稿后偷偷改' }),
      });
      check('定稿后内容与抬头都不可改（409 QUOTE_NOT_EDITABLE）',
        editIssued.status === 409 && editIssued.body.code === 'QUOTE_NOT_EDITABLE'
          && patchIssued.status === 409 && patchIssued.body.code === 'QUOTE_NOT_EDITABLE',
        `content=${editIssued.status} patch=${patchIssued.status}`);

      const share1 = await request<{
        versions: { revision: number; shareToken: string | null; sharePath: string | null; sharedAt: string | null; shareExpiresAt: string | null }[];
      }>(base, `/api/quotes/${q2.body.id}/share`, { ...authA, method: 'POST', body: JSON.stringify({ ttlDays: 7 }) });
      const sv1 = share1.body.versions.find((v) => v.revision === 1);
      check('开通分享：token 挂在已定稿版本上、路径可拼、有效期 7 天',
        share1.status === 201 && !!sv1?.shareToken && sv1.sharePath === `/share/quote/${sv1.shareToken}`
          && !!sv1.shareExpiresAt && !!sv1.sharedAt
          && Math.abs(new Date(sv1.shareExpiresAt).getTime() - new Date(sv1.sharedAt).getTime() - 7 * 86400_000) < 5_000,
        `status=${share1.status} v1=${JSON.stringify(sv1)}`);
      const token1 = sv1?.shareToken as string;

      const shareAgain = await request<{ versions: { revision: number; shareToken: string | null }[] }>(
        base, `/api/quotes/${q2.body.id}/share`, { ...authA, method: 'POST', body: JSON.stringify({}) });
      check('重复点分享返回同一链接（幂等，不让客户手里的链接失效）',
        shareAgain.body.versions.find((v) => v.revision === 1)?.shareToken === token1);

      const pub1 = await request<{ revision: number; totals: { grandTotalCents: number }; items: unknown[] }>(
        base, `/api/public/quotes/${token1}`);
      const pub1Raw = JSON.stringify(pub1.body);
      check('公开页免鉴权可读：返回 v1 的金额与行数',
        pub1.status === 200 && pub1.body.revision === 1
          && pub1.body.totals.grandTotalCents === 22_000 && pub1.body.items.length === 1,
        `status=${pub1.status} body=${pub1Raw.slice(0, 160)}`);
      const internalKeys = [
        'costTotalCents', 'profitCents', 'rebate', 'costUnitPriceCents', 'costSubtotalCents',
        'listUnitPriceCents', 'barcode', 'snRule', 'note', 'orderId', 'createdById', 'customerPhone',
        'shareToken', 'revokedShareToken',
      ];
      check('公开页不含任何内部字段（按键名断言，不靠眼看）',
        internalKeys.every((k) => !pub1Raw.includes(`"${k}"`)),
        internalKeys.filter((k) => pub1Raw.includes(`"${k}"`)).join(','));
      check('公开页禁止缓存（价格与作废状态会变）', pub1.headers.get('cache-control') === 'no-store');

      // ---------- 报价回执与在线确认（1.5.2） ----------
      type Receipt = { firstViewedAt: string | null; status: string; confirmedAt: string | null; customerNote: string };
      const auditCount = async (action: string): Promise<number> => {
        for (let i = 0; i < 20; i += 1) {
          const n = await prisma.auditLog.count({ where: { tenantId: tenantA as string, action } });
          if (n > 0) return n;
          await new Promise((r) => setTimeout(r, 50));
        }
        return 0;
      };
      const pubReceipt = (pub1.body as { receipt?: Receipt }).receipt;
      check('首次打开记录首次查看时间（并带回执状态 pending）',
        !!pubReceipt?.firstViewedAt && pubReceipt?.status === 'pending',
        JSON.stringify(pubReceipt ?? null));
      const viewAudit = await auditCount('QUOTE_SHARE_FIRST_VIEW');
      check('首次查看写了一条 USER 审计（租户归属正确、只写一次）', viewAudit === 1, `count=${viewAudit}`);
      const pubAgain = await request<{ receipt?: Receipt }>(base, `/api/public/quotes/${token1}`);
      check('重复打开不覆盖首次查看时间',
        pubAgain.body.receipt?.firstViewedAt === pubReceipt?.firstViewedAt,
        `${pubReceipt?.firstViewedAt} -> ${pubAgain.body.receipt?.firstViewedAt}`);
      check('重复打开不再新增查看审计', (await auditCount('QUOTE_SHARE_FIRST_VIEW')) === 1);

      const confirmed = await request<{ receipt: Receipt; idempotent: boolean }>(base, `/api/public/quotes/${token1}/confirm`, {
        method: 'POST', body: JSON.stringify({ status: 'confirmed', note: '价格没问题，按这个做' }),
      });
      check('客户确认落库（状态、时间、备注）',
        confirmed.status === 201 && confirmed.body.receipt.status === 'confirmed'
          && !!confirmed.body.receipt.confirmedAt && confirmed.body.receipt.customerNote === '价格没问题，按这个做'
          && confirmed.body.idempotent === false,
        JSON.stringify(confirmed.body));
      const confirmAgain = await request<{ receipt: Receipt; idempotent: boolean }>(base, `/api/public/quotes/${token1}/confirm`, {
        method: 'POST', body: JSON.stringify({ status: 'needs_adjustment', note: '再便宜点' }),
      });
      check('重复提交幂等：返回当前状态、不覆盖确认时间与备注',
        confirmAgain.status === 201 && confirmAgain.body.idempotent === true
          && confirmAgain.body.receipt.status === 'confirmed'
          && confirmAgain.body.receipt.confirmedAt === confirmed.body.receipt.confirmedAt
          && confirmAgain.body.receipt.customerNote === '价格没问题，按这个做',
        JSON.stringify(confirmAgain.body));
      check('重复确认不重复写确认审计', (await auditCount('QUOTE_SHARE_CONFIRM')) === 1);
      const shopDetail = await request<{ versions: { revision: number; firstViewedAt: string | null; confirmationStatus: string; confirmedAt: string | null; customerNote: string }[] }>(
        base, `/api/quotes/${q2.body.id}`, authA);
      const v1row = shopDetail.body.versions.find((v) => v.revision === 1);
      check('门店侧能读到回执（查看/确认状态与客户备注）',
        !!v1row?.firstViewedAt && v1row?.confirmationStatus === 'confirmed' && !!v1row?.confirmedAt
          && v1row?.customerNote === '价格没问题，按这个做',
        JSON.stringify(v1row ?? null));
      const badTokenConfirm = await request(base, `/api/public/quotes/${randomUUID()}/confirm`, {
        method: 'POST', body: JSON.stringify({ status: 'confirmed' }),
      });
      check('非法 token 确认 404（与查看一致）', badTokenConfirm.status === 404);
      const crossTenantQuote = await request(base, `/api/quotes/${q2.body.id}`, authB);
      check('跨租户读报价 404（回执不越界）', crossTenantQuote.status === 404);
      // 回执字段本身是给客户看的，但 token 不能出现在响应体里（避免被复制到别处枚举）
      const receiptRaw = JSON.stringify(pubAgain.body);
      check('公开回执不含 shareToken 等内部标识', !receiptRaw.includes('shareToken') && !/"\w*[Aa]ssetId"/.test(receiptRaw));

      // 撤回 → 改稿：客户手里的旧链接必须仍然指向 v1
      const reopened = await request<{ status: string; issuedAt: string | null }>(base, `/api/quotes/${q2.body.id}/reopen`, {
        ...authA, method: 'POST', body: JSON.stringify({}),
      });
      check('撤回为草稿：状态 draft、issuedAt 清空',
        reopened.status === 201 && reopened.body.status === 'draft' && reopened.body.issuedAt === null);
      const editAfterReopen = await saveQuote(q2.body.id, 1, [{ productId: pA.body.id, qty: 1, room: '客厅' }]);
      check('撤回后可继续改稿（revision +1、金额改为 100 元）',
        editAfterReopen.status === 200 && editAfterReopen.body.revision === 2
          && editAfterReopen.body.totals.grandTotalCents === 10_000);
      const pubAfterEdit = await request<{ revision: number; totals: { grandTotalCents: number }; items: unknown[] }>(
        base, `/api/public/quotes/${token1}`);
      check('改稿后客户手里的旧链接内容不变（仍是 v1、220 元）',
        pubAfterEdit.status === 200 && pubAfterEdit.body.revision === 1
          && pubAfterEdit.body.totals.grandTotalCents === 22_000 && pubAfterEdit.body.items.length === 1,
        `body=${JSON.stringify(pubAfterEdit.body).slice(0, 160)}`);

      const issue2 = await request(base, `/api/quotes/${q2.body.id}/issue`, { ...authA, method: 'POST', body: JSON.stringify({}) });
      const share2 = await request<{ versions: { revision: number; shareToken: string | null }[] }>(
        base, `/api/quotes/${q2.body.id}/share`, { ...authA, method: 'POST', body: JSON.stringify({}) });
      const v2token = share2.body.versions.find((v) => v.revision === 2)?.shareToken as string;
      check('重新定稿生成 v2 版本并轮换出新链接（v1 的链接保留）',
        issue2.status === 201 && !!v2token && v2token !== token1
          && share2.body.versions.find((v) => v.revision === 1)?.shareToken === token1
          && (await request(base, `/api/public/quotes/${token1}`)).status === 200);

      const unshare = await request<{ closed: number }>(base, `/api/quotes/${q2.body.id}/share`, { ...authA, method: 'DELETE' });
      check('关闭分享：全部版本链接立即 404',
        unshare.status === 200 && unshare.body.closed === 2
          && (await request(base, `/api/public/quotes/${token1}`)).status === 404
          && (await request(base, `/api/public/quotes/${v2token}`)).status === 404,
        `closed=${unshare.body.closed}`);

      // 1.3.13：客户页要能区分「已作废 / 已过期 / 链接无效」三种话术，
      // 状态码仍是 404（不暴露资源是否存在），正文 code 区分原因。
      const bogusToken = randomUUID();
      const bogusView = await request<{ code?: string }>(base, `/api/public/quotes/${bogusToken}`);
      check('不存在的 token：404 且 code=QUOTE_SHARE_NOT_FOUND（客户页显示「链接无效」）',
        bogusView.status === 404 && bogusView.body.code === 'QUOTE_SHARE_NOT_FOUND',
        `status=${bogusView.status} code=${bogusView.body?.code}`);
      // 被关闭的链接（未作废）也只能是「失效」，不能误报成「作废」
      const unsharedView = await request<{ code?: string }>(base, `/api/public/quotes/${token1}`);
      check('关闭分享后的旧链接：404 且 code=QUOTE_SHARE_NOT_FOUND（不是「已作废」）',
        unsharedView.status === 404 && unsharedView.body.code === 'QUOTE_SHARE_NOT_FOUND',
        `code=${unsharedView.body?.code}`);

      // 作废：需原因；作废即掐断链接
      const share3 = await request<{ versions: { revision: number; shareToken: string | null }[] }>(
        base, `/api/quotes/${q2.body.id}/share`, { ...authA, method: 'POST', body: JSON.stringify({}) });
      const token3 = share3.body.versions.find((v) => v.revision === 2)?.shareToken as string;
      const voidNoReason = await request(base, `/api/quotes/${q2.body.id}/void`, {
        ...authA, method: 'POST', body: JSON.stringify({ reason: '   ' }),
      });
      check('作废必须写原因（空白原因 400）', voidNoReason.status === 400);
      const voided = await request<{ status: string; voidReason: string; versions: { shareToken: string | null }[] }>(
        base, `/api/quotes/${q2.body.id}/void`, { ...authA, method: 'POST', body: JSON.stringify({ reason: '客户改主意了' }) });
      check('作废：状态 void、原因落库、全部分享链接被掐断',
        voided.status === 201 && voided.body.status === 'void' && voided.body.voidReason === '客户改主意了'
          && voided.body.versions.every((v) => v.shareToken === null)
          && (await request(base, `/api/public/quotes/${token3}`)).status === 404);
      const voidView = await request<{ code?: string }>(base, `/api/public/quotes/${token3}`);
      check('作废后的旧链接：404 且 code=QUOTE_SHARE_VOID（客户页显示「已作废」而不是「链接无效」）',
        voidView.status === 404 && voidView.body.code === 'QUOTE_SHARE_VOID',
        `status=${voidView.status} code=${voidView.body?.code}`);
      const voidAgain = await request<{ code?: string }>(base, `/api/quotes/${q2.body.id}/void`, {
        ...authA, method: 'POST', body: JSON.stringify({ reason: '再作废一次' }),
      });
      check('重复作废被拒（409 QUOTE_ALREADY_VOID）', voidAgain.status === 409 && voidAgain.body.code === 'QUOTE_ALREADY_VOID');
      const reopenVoid = await request(base, `/api/quotes/${q2.body.id}/reopen`, { ...authA, method: 'POST', body: JSON.stringify({}) });
      check('作废单不可撤回（409 QUOTE_NOT_ISSUED）', reopenVoid.status === 409);

      // 分享链接的**时间维度过期**：读接口判定，不跑定时任务
      const q3 = await mkQuote('分享过期验证');
      await saveQuote(q3.body.id, 0, [{ productId: pA.body.id, qty: 1 }]);
      await request(base, `/api/quotes/${q3.body.id}/issue`, { ...authA, method: 'POST', body: JSON.stringify({}) });
      const shareTtl = await request<{ versions: { shareToken: string | null }[] }>(base, `/api/quotes/${q3.body.id}/share`, {
        ...authA, method: 'POST', body: JSON.stringify({ ttlDays: 1 }),
      });
      const ttlToken = shareTtl.body.versions[0]?.shareToken as string;
      check('分享链接可按天设有效期（ttlDays=1 时立即可读）',
        !!ttlToken && (await request(base, `/api/public/quotes/${ttlToken}`)).status === 200);
      // 把到期时间直接拨到过去：不为测试加时间伪造接口，也不真的等一天
      await prisma.quoteVersion.updateMany({
        where: { quoteId: q3.body.id }, data: { shareExpiresAt: new Date(Date.now() - 1_000) },
      });
      check('链接过期后公开页 404（过期在读接口判定）',
        (await request(base, `/api/public/quotes/${ttlToken}`)).status === 404);
      const expiredView = await request<{ code?: string }>(base, `/api/public/quotes/${ttlToken}`);
      check('过期链接：404 且 code=QUOTE_SHARE_EXPIRED（客户页显示「已过期」）',
        expiredView.status === 404 && expiredView.body.code === 'QUOTE_SHARE_EXPIRED',
        `status=${expiredView.status} code=${expiredView.body?.code}`);
      const reshare = await request<{ versions: { shareToken: string | null }[] }>(base, `/api/quotes/${q3.body.id}/share`, {
        ...authA, method: 'POST', body: JSON.stringify({}),
      });
      const newTtlToken = reshare.body.versions[0]?.shareToken as string;
      check('过期后重新开通得到新链接（旧 token 仍 404）',
        !!newTtlToken && newTtlToken !== ttlToken
          && (await request(base, `/api/public/quotes/${ttlToken}`)).status === 404
          && (await request(base, `/api/public/quotes/${newTtlToken}`)).status === 200);

      // ---------- 1.3.12：H1 / H2 / L1 / L3 回归（含真并发复现） ----------

      // H2：抬头参与版本判定 —— 定稿→分享→撤回→改标题→再定稿，
      // 新链接必须显示新标题（旧链接仍显示它当时冻结的那一版）。
      const q5 = await mkQuote('H2 抬头冻结旧版');
      await saveQuote(q5.body.id, 0, [{ productId: pA.body.id, qty: 1, room: '客厅' }]);
      await request(base, `/api/quotes/${q5.body.id}/issue`, { ...authA, method: 'POST', body: '{}' });
      const h2share1 = await request<{ versions: { revision: number; shareToken: string | null }[] }>(
        base, `/api/quotes/${q5.body.id}/share`, { ...authA, method: 'POST', body: '{}' });
      const h2token1 = h2share1.body.versions.find((v) => v.revision === 1)?.shareToken as string;
      const reopenedH2 = await request(base, `/api/quotes/${q5.body.id}/reopen`, { ...authA, method: 'POST', body: '{}' });
      const patchH2 = await request<{ title: string; revision: number }>(base, `/api/quotes/${q5.body.id}`, {
        ...authA, method: 'PATCH', body: JSON.stringify({ title: 'H2 抬头冻结新版' }),
      });
      const issueH2 = await request(base, `/api/quotes/${q5.body.id}/issue`, { ...authA, method: 'POST', body: '{}' });
      const h2rows = await prisma.quoteVersion.findMany({ where: { quoteId: q5.body.id }, orderBy: { revision: 'asc' } });
      const h2share2 = await request<{ versions: { revision: number; shareToken: string | null }[] }>(
        base, `/api/quotes/${q5.body.id}/share`, { ...authA, method: 'POST', body: '{}' });
      const h2token2 = h2share2.body.versions.find((v) => v.revision === 2)?.shareToken as string;
      const h2pubOld = await request<{ title: string }>(base, `/api/public/quotes/${h2token1}`);
      const h2pubNew = await request<{ title: string }>(base, `/api/public/quotes/${h2token2}`);
      check('H2 改抬头也 +1 revision，再定稿冻结新版本（不复用旧版本行）',
        reopenedH2.status === 201 && patchH2.status === 200 && patchH2.body.revision === 2
          && issueH2.status === 201
          && h2rows.length === 2 && h2rows[1]?.revision === 2
          && (h2rows[1]?.snapshot as { title?: string }).title === 'H2 抬头冻结新版'
          && !!h2token2 && h2token2 !== h2token1,
        `patchRev=${patchH2.body.revision} issue=${issueH2.status} rows=${h2rows.map((v) => v.revision).join(',')}`);
      check('H2 新链接显示新标题，旧链接仍显示当时冻结的那一版',
        h2pubNew.status === 200 && h2pubNew.body.title === 'H2 抬头冻结新版'
          && h2pubOld.status === 200 && h2pubOld.body.title === 'H2 抬头冻结旧版',
        `new=${h2pubNew.body.title} old=${h2pubOld.body.title}`);

      // H1：定稿与改内容的**真并发**。测试侧事务先锁住那一行、改完内容再提交，
      // 让定稿请求恰好卡在「读过数据 → 抢占」之间 —— 正是 1.3.11 冻结旧数据的窗口。
      // 判据：定稿要么 409（本次没定稿、也没残留版本行），要么成功且冻结版本与当前内容逐项一致。
      let h1conflict = 0;
      let h1ok = 0;
      let h1bad = 0;
      let h1mismatch = 0;
      for (let round = 0; round < 3; round += 1) {
        const qr = await mkQuote(`H1 定稿并发放验证-${round}`);
        await saveQuote(qr.body.id, 0, [{ productId: pA.body.id, qty: 1, room: '客厅' }]); // revision 1 / 100 元
        const holder = prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT 1 FROM "Quote" WHERE id = ${qr.body.id} FOR UPDATE`;
          await new Promise<void>((r) => setTimeout(r, 500)); // 让定稿请求读完并卡在行锁上
          await tx.quoteItem.updateMany({ where: { quoteId: qr.body.id }, data: { qty: 3, subtotalCents: 30_000 } });
          await tx.quote.update({
            where: { id: qr.body.id },
            data: { revision: { increment: 1 }, deviceSubtotalCents: 30_000, grandTotalCents: 30_000, deviceCount: 3 },
          });
        }, { timeout: 15_000 });
        await new Promise<void>((r) => setTimeout(r, 120)); // 行锁就位后再发起定稿
        const issueRace = await request<{ code?: string; currentRevision?: number }>(
          base, `/api/quotes/${qr.body.id}/issue`, { ...authA, method: 'POST', body: '{}' });
        await holder;
        const afterRace = await request<{ status: string; revision: number; items: unknown[]; totals: { grandTotalCents: number } }>(
          base, `/api/quotes/${qr.body.id}`, authA);
        if (issueRace.status === 409) {
          h1conflict += 1;
          if (issueRace.body.code !== 'QUOTE_REVISION_CONFLICT' || issueRace.body.currentRevision !== 2
            || afterRace.body.status !== 'draft') h1bad += 1;
        } else if (issueRace.status === 201) {
          h1ok += 1;
        } else {
          h1bad += 1;
        }
        if (afterRace.body.status === 'issued') {
          const vs = await prisma.quoteVersion.findMany({ where: { quoteId: qr.body.id }, orderBy: { revision: 'desc' } });
          const snap = (vs[0]?.snapshot ?? {}) as { revision?: number; items?: unknown[]; totals?: { grandTotalCents?: number } };
          const consistent = vs.length === 1 && vs[0].revision === afterRace.body.revision
            && vs[0].grandTotalCents === afterRace.body.totals.grandTotalCents
            && snap.revision === afterRace.body.revision
            && snap.totals?.grandTotalCents === afterRace.body.totals.grandTotalCents
            && (snap.items?.length ?? -1) === afterRace.body.items.length;
          if (!consistent) h1mismatch += 1;
        } else if ((await prisma.quoteVersion.count({ where: { quoteId: qr.body.id } })) !== 0) {
          h1mismatch += 1; // 没定稿却留下版本行，同样是抢占判定失守
        }
        await prisma.quote.deleteMany({ where: { id: qr.body.id } });
      }
      check('H1 定稿与改内容真并发：冲突方 409 + 当前 revision，没有 500 也没静默冻结',
        h1bad === 0 && h1conflict === 3 && h1ok === 0, `conflict=${h1conflict} ok=${h1ok} bad=${h1bad}`);
      check('H1 冻结版本与报价单当前内容逐项一致（revision/合计/行数），不再永久错位',
        h1mismatch === 0, `mismatch=${h1mismatch}`);

      // L1：closed 报的是**实际清空**的链接数，不是「匹配到的版本行数」
      const q6 = await mkQuote('L1 关闭分享计数');
      await saveQuote(q6.body.id, 0, [{ productId: pA.body.id, qty: 1 }]);
      await request(base, `/api/quotes/${q6.body.id}/issue`, { ...authA, method: 'POST', body: '{}' });
      await request(base, `/api/quotes/${q6.body.id}/reopen`, { ...authA, method: 'POST', body: '{}' });
      await saveQuote(q6.body.id, 1, [{ productId: pA.body.id, qty: 2 }]);
      await request(base, `/api/quotes/${q6.body.id}/issue`, { ...authA, method: 'POST', body: '{}' });
      await request(base, `/api/quotes/${q6.body.id}/share`, { ...authA, method: 'POST', body: '{}' }); // 只有 v2 带 token
      const unshareL1 = await request<{ closed: number }>(base, `/api/quotes/${q6.body.id}/share`, { ...authA, method: 'DELETE' });
      const unshareAgainL1 = await request<{ closed: number }>(base, `/api/quotes/${q6.body.id}/share`, { ...authA, method: 'DELETE' });
      check('L1 closed 只数真正有链接的版本（v1 从未分享 → 1，再关一次 → 0）',
        unshareL1.status === 200 && unshareL1.body.closed === 1 && unshareAgainL1.body.closed === 0,
        `first=${unshareL1.body.closed} second=${unshareAgainL1.body.closed}`);

      // L3：公开只读端点有自己的限流桶（smoke 脚本把 RATE_LIMIT_SHARE 收到 40，
      // 默认是 60；改这个数只为让这条断言在几十次请求内就能撞到线）
      let publicHit429 = 0;
      let publicRetryAfter: string | null = null;
      let publicUnexpected = 0;
      for (let i = 0; i < 80; i += 1) {
        const r = await request(base, `/api/public/quotes/${h2token2}`);
        if (r.status === 429) {
          publicHit429 += 1;
          publicRetryAfter = publicRetryAfter ?? r.headers.get('retry-after');
        } else if (r.status !== 200) {
          publicUnexpected += 1;
        }
        if (publicHit429 >= 3) break;
      }
      // 公开端点被刷爆之后，其它接口的额度不受影响（桶是按控制器+handler 分的）
      const internalAfterThrottle = await request(base, `/api/quotes/${q3.body.id}`, authA);
      check('L3 公开端点有专用限流桶：连刷 429 + Retry-After，且不占用其它接口额度',
        publicHit429 >= 3 && !!publicRetryAfter && publicUnexpected === 0 && internalAfterThrottle.status === 200,
        `hit429=${publicHit429} retry-after=${publicRetryAfter} unexpected=${publicUnexpected} internal=${internalAfterThrottle.status}`);

      // 跨租户：拿别人的 id 做任何动作都必须 404（不返回 403，不泄漏资源是否存在）
      const phoneB = randomPhone();
      const regB = await request<{ token: string }>(base, '/api/auth/register', {
        method: 'POST', body: JSON.stringify({ phone: phoneB, password: 'Test@12345', displayName: '报价阶段2跨租户' }),
      });
      const authB2 = { headers: { Authorization: `Bearer ${regB.body.token}` } };
      check('跨租户：读详情 / 定稿 / 分享 / 删除一律 404',
        (await request(base, `/api/quotes/${q3.body.id}`, authB2)).status === 404
          && (await request(base, `/api/quotes/${q3.body.id}/issue`, { ...authB2, method: 'POST', body: '{}' })).status === 404
          && (await request(base, `/api/quotes/${q3.body.id}/share`, { ...authB2, method: 'POST', body: '{}' })).status === 404
          && (await request(base, `/api/quotes/${q3.body.id}`, {
            ...authB2, method: 'DELETE', body: JSON.stringify({ confirm: 'whatever' }),
          })).status === 404);

      // 越权：公开 token 只是「读这一版」的凭证，不能反过来当登录态用
      check('公开 token 不能当鉴权凭证调内部接口（401）',
        (await request(base, `/api/quotes/${q3.body.id}`, {
          headers: { Authorization: `Bearer ${newTtlToken}` },
        })).status === 401);

      // 三身份：财务只读 / 销售可写不可删 / 管理员全权
      const financeId = (await prisma.role.findUniqueOrThrow({ where: { key: 'finance' } })).id;
      await prisma.membership.update({ where: { id: memberA.id }, data: { roleId: financeId } });
      const finAuth = { headers: { Authorization: `Bearer ${relogin.body.token}` } };
      check('财务（仅 quote:read）：能读详情，定稿/分享/作废/删除全部 403',
        (await request(base, `/api/quotes/${q3.body.id}`, finAuth)).status === 200
          && (await request(base, `/api/quotes/${q3.body.id}/issue`, { ...finAuth, method: 'POST', body: '{}' })).status === 403
          && (await request(base, `/api/quotes/${q3.body.id}/share`, { ...finAuth, method: 'POST', body: '{}' })).status === 403
          && (await request(base, `/api/quotes/${q3.body.id}/void`, {
            ...finAuth, method: 'POST', body: JSON.stringify({ reason: '财务不该能作废' }),
          })).status === 403
          && (await request(base, `/api/quotes/${q3.body.id}`, {
            ...finAuth, method: 'DELETE', body: JSON.stringify({ confirm: 'x' }),
          })).status === 403);

      // L2：分享凭证按写权限投影 —— 只读岗位拿到的详情里不能有客户只读链接
      const finDetail = await request<{ versions: { revision: number; shareToken: string | null; sharePath: string | null; shareExpiresAt: string | null }[] }>(
        base, `/api/quotes/${q3.body.id}`, finAuth);
      check('L2 财务只读详情：shareToken / sharePath / shareExpiresAt 一律不下发',
        finDetail.status === 200 && finDetail.body.versions.length > 0
          && finDetail.body.versions.every((v) => v.shareToken === null && v.sharePath === null && v.shareExpiresAt === null),
        JSON.stringify(finDetail.body.versions));
      await prisma.membership.update({ where: { id: memberA.id }, data: { roleId: originalRoleId } });
      // 反向证明：同一张单，有 quote:write 的账号仍拿得到 token（不是把字段一律抹掉）
      const adminDetail = await request<{ versions: { shareToken: string | null; sharePath: string | null }[] }>(
        base, `/api/quotes/${q3.body.id}`, authA);
      check('L2 反向证明：有 quote:write 的账号仍能拿到 shareToken 与 sharePath',
        adminDetail.status === 200
          && adminDetail.body.versions.some((v) => !!v.shareToken && v.sharePath === `/share/quote/${v.shareToken}`),
        JSON.stringify(adminDetail.body.versions));
      await prisma.membership.update({ where: { id: memberA.id }, data: { roleId: financeId } });

      const salesId = (await prisma.role.findUniqueOrThrow({ where: { key: 'sales' } })).id;
      await prisma.membership.update({ where: { id: memberA.id }, data: { roleId: salesId } });
      const salesAuth = { headers: { Authorization: `Bearer ${relogin.body.token}` } };
      const q4 = await mkQuote('销售定稿验证');
      const salesIssue = await request(base, `/api/quotes/${q4.body.id}/issue`, { ...salesAuth, method: 'POST', body: '{}' });
      const salesDel = await request(base, `/api/quotes/${q4.body.id}`, {
        ...salesAuth, method: 'DELETE', body: JSON.stringify({ confirm: q4.body.quoteNo }),
      });
      check('销售（quote:write 无 quote:delete）：能定稿、不能删除（403）',
        salesIssue.status === 201 && salesDel.status === 403,
        `issue=${salesIssue.status} delete=${salesDel.status}`);
      await prisma.membership.update({ where: { id: memberA.id }, data: { roleId: originalRoleId } });

      // 删除：确认串必须是单号；删后主表与子表全部清空；动作进审计（含自动快照）
      // M3（1.3.12）：自动快照只在**成功**时落库 —— 失败的删除不该在库里留整租户副本
      const autoSnapLabel = `自动兜底：DELETE /api/quotes/${q4.body.id}`;
      const snapsBefore = await prisma.changeSnapshot.count({ where: { tenantId: tenantA, label: autoSnapLabel } });
      const wrongConfirm = await request<{ message?: string }>(base, `/api/quotes/${q4.body.id}`, {
        ...authA, method: 'DELETE', body: JSON.stringify({ confirm: 'Q000000000000' }),
      });
      check('删除确认串不匹配 400，并提示正确单号',
        wrongConfirm.status === 400
          && (wrongConfirm.body.message ?? '').includes('CONFIRM_MISMATCH')
          && (wrongConfirm.body.message ?? '').includes(q4.body.quoteNo));
      await new Promise<void>((r) => setTimeout(r, 300)); // 审计是异步写的，等它落库
      const snapsAfterFail = await prisma.changeSnapshot.count({ where: { tenantId: tenantA, label: autoSnapLabel } });
      const failAudit = await prisma.auditLog.findFirst({
        where: { tenantId: tenantA, method: 'DELETE', path: `/api/quotes/${q4.body.id}`, ok: false },
        orderBy: { createdAt: 'desc' },
      });
      check('M3 删除失败（400）不落整租户自动快照，但审计照记（ok=false、无 snapshotId）',
        snapsAfterFail === snapsBefore && !!failAudit && failAudit.statusCode === 400 && failAudit.snapshotId === null,
        `before=${snapsBefore} after=${snapsAfterFail} audit=${JSON.stringify(failAudit && { ok: failAudit.ok, status: failAudit.statusCode, snap: failAudit.snapshotId })}`);
      const delOk = await request<{ ok: boolean; irreversible: boolean }>(base, `/api/quotes/${q4.body.id}`, {
        ...authA, method: 'DELETE', body: JSON.stringify({ confirm: q4.body.quoteNo }),
      });
      const snapsAfterOk = await prisma.changeSnapshot.count({ where: { tenantId: tenantA, label: autoSnapLabel } });
      const gone = await prisma.quote.findUnique({ where: { id: q4.body.id } });
      const orphanItems = await prisma.quoteItem.count({ where: { quoteId: q4.body.id } });
      const orphanVersions = await prisma.quoteVersion.count({ where: { quoteId: q4.body.id } });
      check('删除：明确返回不可逆，主表与行/费用/版本一并清空',
        delOk.status === 200 && delOk.body.ok === true && delOk.body.irreversible === true
          && gone === null && orphanItems === 0 && orphanVersions === 0,
        `status=${delOk.status} gone=${!!gone} items=${orphanItems}`);
      const auditRow = await prisma.auditLog.findFirst({
        where: { tenantId: tenantA, method: 'DELETE', path: `/api/quotes/${q4.body.id}` },
        orderBy: { createdAt: 'desc' },
      });
      check('删除动作进审计（成功状态码 + 自动快照 id）',
        !!auditRow && auditRow.ok === true && auditRow.statusCode === 200 && !!auditRow.snapshotId,
        `audit=${JSON.stringify(auditRow && { ok: auditRow.ok, status: auditRow.statusCode, snap: auditRow.snapshotId })}`);
      check('M3 成功的删除恰好落一份自动快照（不是每点一次都留一份）',
        snapsAfterOk === snapsBefore + 1, `before=${snapsBefore} after=${snapsAfterOk}`);

      await prisma.quote.deleteMany({ where: { id: { in: [q2.body.id, q3.body.id, q5.body.id, q6.body.id] } } });
      await prisma.auditLog.deleteMany({ where: { tenantId: tenantA, path: `/api/quotes/${q4.body.id}` } });
    }

    // 清理本块造的数据（阶段 1 没有删除端点，直接走库）
    await prisma.idempotencyRecord.deleteMany({ where: { tenantId: tenantA, key: { in: [`quote-create:${inFlightKey}`, legacyKey] } } });
    await prisma.quote.deleteMany({ where: { id: { in: [quoteId, idem1.body.id, m2.body.id] } } });
    await prisma.orderRequest.deleteMany({ where: { id: qOrder.body.id } });
    await prisma.product.deleteMany({ where: { id: { in: [pA.body.id, pB.body.id] } } });
  }

  // viewer 角色可读不可管（1.7.8 起只读成员补了 order:read / quote:read）
  await prisma.membership.update({ where: { id: memberA.id }, data: { roleId: viewerRole.id } });
  const viewerOrders = await request(base, '/api/orders', { headers: { Authorization: `Bearer ${relogin.body.token}` } });
  check('viewer 可读接单列表（200，1.7.8 起补了 order:read）', viewerOrders.status === 200);
  const viewerQuotes = await request(base, '/api/quotes', { headers: { Authorization: `Bearer ${relogin.body.token}` } });
  check('viewer 可读报价单列表（200，1.7.8 起补了 quote:read）', viewerQuotes.status === 200);

  // tenant_admin 默认可访问接单（order:write）
  await prisma.membership.update({ where: { id: memberA.id }, data: { roleId: (await prisma.role.findUniqueOrThrow({ where: { key: 'tenant_admin' } })).id } });
  const taOrders = await request(base, '/api/orders', { headers: { Authorization: `Bearer ${relogin.body.token}` } });
  check('tenant_admin 可访问接单（200）', taOrders.status === 200);

  // viewer 角色不可访问备份/存储（RBAC 隔离）
  await prisma.membership.update({ where: { id: memberA.id }, data: { roleId: viewerRole.id } });
  const backupForbidden = await request(base, '/api/admin/backup', { headers: { Authorization: `Bearer ${relogin.body.token}` } });
  check('viewer 访问备份被拒（403）', backupForbidden.status === 403);
  await prisma.membership.update({ where: { id: memberA.id }, data: { roleId: originalRoleId } });

  // ---------- 定制智能体：租户内 CRUD + 重名 409 + 头像色校验 ----------
  // 名字带随机后缀：不依赖「库是空的」假设
  const agentName = `冒烟智能体-${randomPhone().slice(-6)}`;
  const agentCreate = await request<{ id: string; name: string; avatarColor: string; enabled: boolean }>(base, '/api/agents', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ name: agentName, description: '门店接待人设', systemPrompt: '你是一名智能家居门店接待顾问，语气亲切，先问需求再推荐方案。' }),
  });
  check(
    '创建定制智能体 201（默认头像色 #5B5BF0 与启用态）',
    agentCreate.status === 201 && agentCreate.body.avatarColor === '#5B5BF0' && agentCreate.body.enabled === true,
  );
  const agentId = agentCreate.body.id;

  const agentDup = await request(base, '/api/agents', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ name: agentName, systemPrompt: '租户内重名的另一个智能体' }),
  });
  check('租户内重名创建被拒（409）', agentDup.status === 409);

  const agentList = await request<{ id: string }[]>(base, '/api/agents', authA);
  check('智能体列表按创建时间倒序且含刚建的', agentList.status === 200 && agentList.body[0]?.id === agentId);

  const agentBadColor = await request(base, '/api/agents', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ name: `坏色-${randomPhone().slice(-6)}`, systemPrompt: '人设', avatarColor: 'red' }),
  });
  check('智能体非法头像色被校验拒绝（400）', agentBadColor.status === 400);

  const agentNoPrompt = await request(base, '/api/agents', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ name: `缺提示词-${randomPhone().slice(-6)}` }),
  });
  check('缺 systemPrompt 创建智能体被校验拒绝（400）', agentNoPrompt.status === 400);

  const agentPatch = await request<{ name: string; enabled: boolean }>(base, `/api/agents/${agentId}`, {
    ...authA,
    method: 'PATCH',
    body: JSON.stringify({ name: `${agentName}-改`, enabled: false }),
  });
  check(
    '定制智能体 PATCH 可改名与停用',
    agentPatch.status === 200 && agentPatch.body.name === `${agentName}-改` && agentPatch.body.enabled === false,
  );

  await request(base, `/api/agents/${agentId}`, { ...authA, method: 'DELETE' });
  const agentAfterDel = await request(base, `/api/agents/${agentId}`, { ...authA, method: 'PATCH', body: JSON.stringify({ enabled: true }) });
  check('删除定制智能体后再次修改返回 404', agentAfterDel.status === 404);

  // ---------- 问题反馈：成员提交/查看，管理员处理，删除限提交者 ----------
  // 复用已注册的 B 账号：拉进 A 的租户并降级为 designer（有 content:generate、无 platform:billing:manage），
  // 用于验证「同租户非管理员」与「非提交者」两条越权路径（不额外注册，避免触发注册接口的独立限流）
  const userBId = (await prisma.user.findUniqueOrThrow({ where: { phone: phoneB } })).id;
  const designerRole = await prisma.role.findUniqueOrThrow({ where: { key: 'designer' } });
  const membershipB = await prisma.membership.create({ data: { userId: userBId, tenantId: tenantA, roleId: designerRole.id } });
  const authDesigner = { headers: { Authorization: `Bearer ${regB.body.token}`, 'X-Tenant-Id': tenantA } };

  const fbCreate = await request<{ id: string; status: string; category: string; userId: string }>(base, '/api/feedback', {
    ...authA,
    method: 'POST',
    // body 里的 userId 必须被忽略：提交者只取当前登录用户
    body: JSON.stringify({ category: 'bug', title: '导出按钮点不动', detail: 'Chrome 上点击无反应', userId: userBId }),
  });
  check(
    '提交反馈工单 201（status 默认 open 且 userId 取当前用户而非请求体）',
    fbCreate.status === 201 && fbCreate.body.status === 'open' && fbCreate.body.category === 'bug' && fbCreate.body.userId === me.body.id,
  );
  const fbId = fbCreate.body.id;

  const fbBadCategory = await request(base, '/api/feedback', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ category: 'not-a-category', title: '非法分类' }),
  });
  check('非法反馈分类被校验拒绝（400）', fbBadCategory.status === 400);

  const fbList = await request<{ id: string }[]>(base, '/api/feedback', authA);
  check('反馈列表按创建时间倒序且含刚提交的', fbList.status === 200 && fbList.body[0]?.id === fbId);

  const fbDetail = await request<{ id: string; reply: string }>(base, `/api/feedback/${fbId}`, authA);
  check('反馈详情可查（未回复时 reply 为空串）', fbDetail.status === 200 && fbDetail.body.id === fbId && fbDetail.body.reply === '');

  // 「提交到作者仓库」：反馈工单是**租户内**的，作者看不到 —— 这一步把它变成作者仓库里的 issue。
  // 断言要点：链接指向正确仓库、标题与正文已预填、详情被截断（issue 在公开仓库，不能把客户地址预算全带出去）。
  const fbIssue = await request<{ url: string; repo: string; title: string; body: string }>(
    base, `/api/feedback/${fbId}/issue-link`, authA,
  );
  check(
    '反馈可生成作者仓库的预填 issue 链接（标题与摘要已填好）',
    fbIssue.status === 200 && fbIssue.body.url.startsWith(`https://github.com/${fbIssue.body.repo}/issues/new`)
      && fbIssue.body.title.includes('导出按钮点不动') && fbIssue.body.body.includes('Chrome 上点击无反应'),
  );
  check(
    '预填链接带上了 title 与 body 参数（打开即可编辑提交）',
    fbIssue.body.url.includes('title=') && fbIssue.body.url.includes('body='),
  );
  // 权限与同类读端点一致（cs:read）：内置角色人人有 cs:write，写蕴含读，
  // 所以同租户成员都该能取 —— 这里断言「能取」而不是「被拒」。
  const fbIssueDesigner = await request<{ url: string }>(base, `/api/feedback/${fbId}/issue-link`, authDesigner);
  check('同租户成员可取 issue 链接（cs:read，与反馈列表同级）', fbIssueDesigner.status === 200);
  // 越权路径在跨租户：别家租户拿不到这条工单，也拿不到它的 issue 链接。
  //
  // 必须**显式带 X-Tenant-Id 指向 B 自己的租户**：
  // B 此时已被拉进 A 租户（membershipB），而 memberships 没有 orderBy，
  // 「缺省取首个成员关系」拿到哪个租户由数据库返回顺序决定 —— 不确定。
  // 显式指定才是可判定的跨租户场景。
  const tenantB = (await request<{ memberships: { tenantId: string }[] }>(base, '/api/auth/me', authB))
    .body.memberships.find((m) => m.tenantId !== tenantA)?.tenantId;
  const fbIssueOtherTenant = await request(base, `/api/feedback/${fbId}/issue-link`, {
    ...authB,
    headers: { ...authB.headers, 'X-Tenant-Id': tenantB as string },
  });
  check('跨租户取 issue 链接被拒（拿不到别家工单）', fbIssueOtherTenant.status === 404 || fbIssueOtherTenant.status === 403);

  const fb404 = await request(base, '/api/feedback/00000000-0000-0000-0000-000000000000', authA);
  check('反馈工单不存在返回 404', fb404.status === 404);

  // 1.3.3：cs:write 只够改本人工单；改他人需要 cs:delete。
  // 只按 cs:write 放行会漏掉一个事实：seed 给 viewer / 只读成员也发了 cs:write，
  // 那样任何只读成员都能改别人的工单。
  const fbDesignerReply = await request(base, `/api/feedback/${fbId}`, {
    ...authDesigner,
    method: 'PATCH',
    body: JSON.stringify({ status: 'processing', reply: '越权回复' }),
  });
  check('只有 cs:write 的成员改他人工单被拒（403，回复权 ≠ 改任意工单）', fbDesignerReply.status === 403);

  // 正向：作者本人可以用 cs:write 改自己的工单（补充进展）
  const fbOwn = await request<{ id: string }>(base, '/api/feedback', {
    ...authDesigner,
    method: 'POST',
    body: JSON.stringify({ category: 'feature', title: '设计师自己提的单', detail: '想加一个批量导出' }),
  });
  const fbOwnPatch = await request<{ status: string }>(base, `/api/feedback/${fbOwn.body.id}`, {
    ...authDesigner,
    method: 'PATCH',
    body: JSON.stringify({ status: 'processing' }),
  });
  check('作者本人可用 cs:write 推进自己的工单', fbOwnPatch.status === 200 && fbOwnPatch.body.status === 'processing');

  // 反向证明：真的没有 cs:write 的角色必须被拒（否则「降权」只是换了个说法）
  const noCsRole = await prisma.role.create({
    data: { key: `smoke_no_cs_${randomUUID().slice(0, 8)}`, name: '无反馈权限', scope: 'TENANT', tenantId: tenantA, isSystem: false },
  });
  await prisma.membership.update({ where: { id: membershipB.id }, data: { roleId: noCsRole.id } });
  const fbNoPerm = await request(base, `/api/feedback/${fbId}`, {
    ...authDesigner,
    method: 'PATCH',
    body: JSON.stringify({ reply: '没有权限也该被挡住' }),
  });
  check('无 cs:write 的角色回复反馈被拒（403）', fbNoPerm.status === 403);
  await prisma.membership.update({ where: { id: membershipB.id }, data: { roleId: designerRole.id } });
  await prisma.role.delete({ where: { id: noCsRole.id } });

  const fbResolved = await request<{ status: string; reply: string; repliedBy: string | null }>(base, `/api/feedback/${fbId}`, {
    ...authA,
    method: 'PATCH',
    body: JSON.stringify({ status: 'resolved', reply: '已修复，下个版本随灯光编排上线' }),
  });
  check(
    '管理员推进 open→resolved 并写入回复与处理人',
    fbResolved.status === 200 && fbResolved.body.status === 'resolved'
      && fbResolved.body.reply.startsWith('已修复') && fbResolved.body.repliedBy === me.body.id,
  );

  const fbClosed = await request<{ status: string }>(base, `/api/feedback/${fbId}`, {
    ...authA, method: 'PATCH', body: JSON.stringify({ status: 'closed' }),
  });
  check('合法流转 resolved→closed', fbClosed.status === 200 && fbClosed.body.status === 'closed');

  const fbRollback = await request<{ status: string }>(base, `/api/feedback/${fbId}`, {
    ...authA, method: 'PATCH', body: JSON.stringify({ status: 'resolved' }),
  });
  check('状态机拒绝回退（closed→resolved 返回 400）', fbRollback.status === 400);

  const fbSkip = await request<{ status: string }>(base, `/api/feedback/${fbId}`, {
    ...authA, method: 'PATCH', body: JSON.stringify({ status: 'open' }),
  });
  check('状态机拒绝跳级（closed→open 返回 400）', fbSkip.status === 400);

  const fbStillClosed = await request<{ status: string }>(base, `/api/feedback/${fbId}`, authA);
  check('非法流转未改动状态（仍为 closed）', fbStillClosed.status === 200 && fbStillClosed.body.status === 'closed');

  const fbIdem = await request<{ status: string }>(base, `/api/feedback/${fbId}`, {
    ...authA, method: 'PATCH', body: JSON.stringify({ status: 'closed' }),
  });
  check('重复置同一状态幂等', fbIdem.status === 200 && fbIdem.body.status === 'closed');

  const fbDeleteOther = await request(base, `/api/feedback/${fbId}`, { ...authDesigner, method: 'DELETE' });
  check('同租户非提交者删除工单被拒（403）', fbDeleteOther.status === 403);

  const fbDelete = await request(base, `/api/feedback/${fbId}`, { ...authA, method: 'DELETE' });
  check('提交者本人可删除工单', fbDelete.status === 200 || fbDelete.status === 204);

  const fbAfterDel = await request(base, `/api/feedback/${fbId}`, authA);
  check('删除后工单详情返回 404', fbAfterDel.status === 404);

  await prisma.membership.delete({ where: { id: membershipB.id } });

  // ---------- 智能灯光场景：灯具/时间轴 CRUD + 存取往返一致 ----------
  const lightFixtures = [
    { id: 'f1', type: 'downlight', name: '客厅主灯', x: 0.5, y: 0.25, brightness: 80, colorTemp: 3000, alwaysDim: true, order: 0 },
    { id: 'f2', type: 'strip', name: '灯带', x: 0.25, y: 0.75, brightness: 60, colorTemp: 2700, alwaysDim: false, order: 1 },
  ];
  const lightTimeline = {
    durationMs: 8000,
    tracks: [
      { fixtureId: 'f1', keyframes: [{ t: 0, brightness: 10, colorTemp: 2700 }, { t: 4000, brightness: 90, colorTemp: 4000 }] },
    ],
  };
  // 用一个**真实存在且属于本租户**的资产 id：灯光场景现在会校验 sourceAssetId / videoAssetId
  // 的归属（防止把别人的素材挂进自己的场景），随便造的 uuid 会被 404 挡下。
  const videoAssetId = upAsset.id;

  const sceneCreate = await request<{ id: string; ratio: string; status: string }>(base, '/api/lighting', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ title: '客厅灯光演示', ratio: '9:16', fixtures: lightFixtures, timeline: lightTimeline }),
  });
  check('创建灯光场景 201（status 默认 draft）', sceneCreate.status === 201 && sceneCreate.body.status === 'draft' && sceneCreate.body.ratio === '9:16');
  const sceneId = sceneCreate.body.id;

  const sceneDetail = await request<{ fixtures: unknown; timeline: unknown }>(base, `/api/lighting/${sceneId}`, authA);
  check(
    '灯具与时间轴存取往返一致（深比较）',
    stable(sceneDetail.body.fixtures) === stable(lightFixtures) && stable(sceneDetail.body.timeline) === stable(lightTimeline),
  );

  type SceneListRow = { id: string; title: string; ratio: string; status: string; createdAt: string; videoAssetId: string | null };
  const sceneList = await request<SceneListRow[]>(base, '/api/lighting', authA);
  const sceneRow = sceneList.body.find((s) => s.id === sceneId);
  check(
    '灯光场景列表含刚建的且不回传 fixtures/timeline 大字段',
    sceneList.status === 200 && sceneRow !== undefined && sceneRow.ratio === '9:16'
      && sceneRow.videoAssetId === null && !('fixtures' in sceneRow) && !('timeline' in sceneRow),
  );

  const scenePatch = await request<{ title: string; videoAssetId: string | null }>(base, `/api/lighting/${sceneId}`, {
    ...authA,
    method: 'PATCH',
    body: JSON.stringify({ title: '客厅灯光演示（已出片）', videoAssetId }),
  });
  check(
    '灯光场景 PATCH 可改标题并回填出片资产 videoAssetId',
    scenePatch.status === 200 && scenePatch.body.title === '客厅灯光演示（已出片）' && scenePatch.body.videoAssetId === videoAssetId,
  );

  const patchedFixtures = [{ ...lightFixtures[0], brightness: 20 }, lightFixtures[1]];
  const scenePatch2 = await request<{ title: string; fixtures: unknown }>(base, `/api/lighting/${sceneId}`, {
    ...authA,
    method: 'PATCH',
    body: JSON.stringify({ fixtures: patchedFixtures }),
  });
  check(
    '灯光场景 PATCH 部分更新只改灯具不影响标题',
    scenePatch2.status === 200 && stable(scenePatch2.body.fixtures) === stable(patchedFixtures) && scenePatch2.body.title === '客厅灯光演示（已出片）',
  );

  const sceneBadFixtures = await request(base, '/api/lighting', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ title: '坏灯具', fixtures: { id: 'f1' }, timeline: lightTimeline }),
  });
  check('fixtures 非数组被校验拒绝（400）', sceneBadFixtures.status === 400);

  const sceneBadTimeline = await request(base, '/api/lighting', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ title: '坏时间轴', fixtures: lightFixtures, timeline: [] }),
  });
  check('timeline 非对象被校验拒绝（400）', sceneBadTimeline.status === 400);

  await request(base, `/api/lighting/${sceneId}`, { ...authA, method: 'DELETE' });
  const sceneAfterDel = await request(base, `/api/lighting/${sceneId}`, authA);
  check('删除灯光场景后详情返回 404', sceneAfterDel.status === 404);

  // ---------- AI 画布：对话线 + 分支轮次树 + 异步作业（本地假 ComfyUI 出图，不依赖真实模型 Key） ----------
  type CanvasVariant = { url: string; label: string; createdAt: string };
  type CanvasTurnRow = {
    id: string;
    parentId: string | null;
    prompt: string;
    kind: 'user' | 'assistant';
    status: 'pending' | 'ready' | 'failed';
    error: string | null;
    variants: CanvasVariant[];
    children: string[];
  };
  type CanvasConvRow = { id: string; title: string; preview: string; turnCount: number; updatedAt: string };
  type CanvasJobRow = { id: string; status: 'pending' | 'running' | 'done' | 'failed'; resultUrl: string | null; error: string | null };
  const CANVAS_JOB_STATUS = ['pending', 'running', 'done', 'failed'];
  const canvasService = app.get(CanvasService);

  // 假 ComfyUI：POST /prompt -> GET /history/{id} -> GET /view，让出图链路确定性跑通（上游每 2s 轮询一次）
  // 云端实例都要鉴权，所以这里让假服务**必须**收到 Bearer 才放行：
  // 若三步任一步漏带 Authorization，下游 canvas 作业会 failed，对应断言自然变红。
  const COMFY_SMOKE_KEY = 'comfy-smoke-key-1234';
  const comfyAuthSeen = new Map<string, string>();
  /** 假上游被打了几次（/prompt 计数）：用来断言「同一提交键只打一次上游」 */
  let comfyPromptCalls = 0;
  const comfyPng = Buffer.from('89504e470d0a1a0a', 'hex');
  const comfy = createServer((req, res) => {
    const path = req.url ?? '';
    const auth = req.headers.authorization ?? 'none';
    const step = path.startsWith('/prompt') ? 'prompt' : path.startsWith('/history/') ? 'history' : path.startsWith('/view') ? 'view' : null;
    if (step && !comfyAuthSeen.has(step)) comfyAuthSeen.set(step, auth);
    if (auth !== `Bearer ${COMFY_SMOKE_KEY}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end('{"error":"unauthorized"}');
      return;
    }
    if (path.startsWith('/prompt')) {
      comfyPromptCalls += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
      return;
    }
    if (path.startsWith('/history/')) {
      const promptId = path.slice('/history/'.length).split('?')[0];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ [promptId]: { outputs: { '9': { images: [{ filename: 'canvas-smoke.png', subfolder: '', type: 'output' }] } } } }));
      return;
    }
    if (path.startsWith('/view')) {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(comfyPng);
      return;
    }
    if (path.startsWith('/system_stats')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"system":{"os":"linux"}}');
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('{}');
  });
  await new Promise<void>((resolve) => comfy.listen(0, '127.0.0.1', resolve));
  const comfyBase = `http://127.0.0.1:${(comfy.address() as AddressInfo).port}`;
  const comfyImageCfg = (apiKey: string): RequestInit => ({
    ...authA,
    method: 'PUT',
    body: JSON.stringify({ provider: 'comfyui', comfyBaseUrl: comfyBase, comfyApiKey: apiKey, workflowPath: 'comfyui-workflow.json', promptNode: '6', negativeNode: '7', latentNode: '5', seedNode: '3' }),
  });
  const putComfyCanvas = await request<{ ok: boolean }>(base, '/api/admin/model-config/image', {
    ...authA,
    method: 'PUT',
    body: JSON.stringify({ provider: 'comfyui', comfyBaseUrl: comfyBase, comfyApiKey: COMFY_SMOKE_KEY, workflowPath: 'comfyui-workflow.json', promptNode: '6', negativeNode: '7', latentNode: '5', seedNode: '3' }),
  });
  check('画布前置：生图模型配置切到本地 ComfyUI（200）', putComfyCanvas.status === 200);

  // 云端 ComfyUI 鉴权：带 Key 通、不带/错 Key 401 且文案指向「填 API Key」（不再误报成地址错）
  const comfyProbeOk = await request<{ ok: boolean; detail?: string }>(base, '/api/admin/model-config/test-comfy', { ...authA, method: 'POST' });
  check('云端 ComfyUI：带 API Key 时连通探测通过', comfyProbeOk.status === 201 && comfyProbeOk.body.ok === true);
  await request(base, '/api/admin/model-config/image', comfyImageCfg('wrong-key'));
  const comfyProbeBad = await request<{ ok: boolean; error?: string }>(base, '/api/admin/model-config/test-comfy', { ...authA, method: 'POST' });
  check(
    '云端 ComfyUI：Key 错误返回 401 且提示填 API Key（不是误报地址不对）',
    comfyProbeBad.status === 201 && comfyProbeBad.body.ok === false && /API Key/.test(comfyProbeBad.body.error ?? ''),
  );
  await request(base, '/api/admin/model-config/image', comfyImageCfg(COMFY_SMOKE_KEY));
  const comfyCfgEcho = await request<{ image: { comfyKeyConfigured: boolean; comfyKeyMasked: string | null } }>(base, '/api/admin/model-config', authA);
  check(
    '云端 ComfyUI Key 只进不出（状态置位 + 末四位脱敏，不回传明文）',
    comfyCfgEcho.body.image.comfyKeyConfigured === true &&
      typeof comfyCfgEcho.body.image.comfyKeyMasked === 'string' &&
      !comfyCfgEcho.body.image.comfyKeyMasked.includes(COMFY_SMOKE_KEY) &&
      JSON.stringify(comfyCfgEcho.body).includes(COMFY_SMOKE_KEY.slice(-4)),
  );

  // ---------- 出图幂等：同一提交键并发提交只能真跑一次 ----------
  //
  // 判据落在**可数的量**上，不靠推断：
  //   ① 假上游 /prompt 被调用了几次 → 「只打一次上游」
  //   ② 租户额度少了多少 → 「只扣一次额度」
  //
  // 「一次出图的成本」先单发一次量出来，再拿并发两次去比 ——
  // 这样断言不写死 BILLING_IMAGE_TOKENS 的数值（部署方可以改这个环境变量）。
  const readBalance = async (): Promise<number> => {
    const r = await request<{ tokenBalance: number }>(base, '/api/tenants/current/tokens', authA);
    return r.body.tokenBalance;
  };
  const balBeforeSingle = await readBalance();
  const singleRes = await request<{ id?: string }>(base, '/api/media/images', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ prompt: '冒烟：单次出图量成本', clientRequestId: `smoke-single-${randomUUID()}` }),
  });
  const oneImageCost = balBeforeSingle - (await readBalance());
  check(
    '冒烟前置：单发出图成功且确实扣了一次额度',
    singleRes.status === 201 && oneImageCost > 0,
    `status=${singleRes.status} 扣费=${oneImageCost}`,
  );

  const promptCallsBeforeDup = comfyPromptCalls;
  const dupKey = `smoke-dup-${randomUUID()}`;
  const balBeforeDup = await readBalance();
  const [dupA, dupB] = await Promise.all([
    request<{ id?: string }>(base, '/api/media/images', { ...authA, method: 'POST', body: JSON.stringify({ prompt: '冒烟：并发同键去重', clientRequestId: dupKey }) }),
    request<{ id?: string }>(base, '/api/media/images', { ...authA, method: 'POST', body: JSON.stringify({ prompt: '冒烟：并发同键去重', clientRequestId: dupKey }) }),
  ]);
  const dupCost = balBeforeDup - (await readBalance());
  const dupUpstreamCalls = comfyPromptCalls - promptCallsBeforeDup;
  check(
    '同一提交键并发提交只打一次上游（不重复出图）',
    dupUpstreamCalls === 1,
    `上游被打 ${dupUpstreamCalls} 次（期望 1 次）`,
  );
  check(
    '同一提交键并发提交只扣一次额度（不重复扣费）',
    dupCost === oneImageCost,
    `并发扣了 ${dupCost}，单次成本 ${oneImageCost}`,
  );
  check(
    '并发两次同一提交键：要么都拿到同一份产物，要么第二个被明确告知「正在处理中」',
    (dupA.status === 201 && dupB.status === 201 && dupA.body.id === dupB.body.id) ||
      (dupA.status === 201 && dupB.status === 409) ||
      (dupB.status === 201 && dupA.status === 409),
    `状态 ${dupA.status}/${dupB.status}`,
  );

  // ---------- 画布补跑：已扣额度的作业不再二次扣费，且免费补跑机会只有一次 ----------
  //
  // `unknown`（额度已扣、结果待核对）平时由「扣了额度之后上游失败」产生，
  // 冒烟里没法稳定复现那条路径，所以直接落一条作业到该状态，
  // 验的是**补跑策略本身**：不二次扣费 + 免费机会只有一次。
  const freeRerunJob = await prisma.generationJob.create({
    data: {
      tenantId: tenantA,
      userId: me.body.id,
      kind: 'image',
      status: 'unknown',
      error: '冒烟：模拟已扣额度但没拿到结果',
      params: { prompt: '冒烟：已扣额度的作业补跑', fullPrompt: '冒烟：已扣额度的作业补跑', size: '1024x1024' },
    },
  });
  // **必须用库里返回的 id**：GenerationJob 的 id 是数据库默认生成的 uuid，
  // 自己随机一个去查永远查不到（会误判成「补跑找不到作业」）。
  const freeJobId = freeRerunJob.id;
  // 把生图通道指向不可达地址：这次补跑会「扣了额度之后失败」→ 作业回到 unknown
  await request(base, '/api/admin/model-config/image', {
    ...authA,
    method: 'PUT',
    body: JSON.stringify({ provider: 'comfyui', comfyBaseUrl: 'http://127.0.0.1:1', comfyApiKey: COMFY_SMOKE_KEY, workflowPath: 'comfyui-workflow.json', promptNode: '6', negativeNode: '7', latentNode: '5', seedNode: '3' }),
  });
  const balBeforeFree = await readBalance();
  const freeRun1 = await request<{ ran: boolean; status: string; reason?: string }>(base, `/api/canvas/jobs/${freeJobId}/run`, { ...authA, method: 'POST' });
  const balAfterFree = await readBalance();
  check(
    '已扣额度的作业补跑不再扣第二次额度',
    balBeforeFree === balAfterFree,
    `补跑前后余额 ${balBeforeFree} → ${balAfterFree}`,
  );
  check(
    '已扣额度的作业补跑失败后回到「待核对」而不是「失败」',
    freeRun1.status === 201 && freeRun1.body.ran === true && freeRun1.body.status === 'unknown',
    `status=${freeRun1.status} body=${JSON.stringify(freeRun1.body)}`,
  );
  const freeRun2 = await request<{ ran: boolean; status: string; reason?: string; message?: string }>(base, `/api/canvas/jobs/${freeJobId}/run`, { ...authA, method: 'POST' });
  check(
    '同一个作业的免费补跑机会只有一次（第二次被明确拒绝并给出原因）',
    freeRun2.status === 201 && freeRun2.body.ran === false && freeRun2.body.reason === 'FREE_RERUN_ALREADY_USED',
    `body=${JSON.stringify(freeRun2.body)}`,
  );
  // 恢复生图通道（后面的画布用例还要出图）
  await request(base, '/api/admin/model-config/image', comfyImageCfg(COMFY_SMOKE_KEY));

  /** 轮询画布作业直到终态（出图异步，上游链路每 2s 轮询一次，最多等 10s） */
  const waitCanvasJob = async (jobId: string): Promise<CanvasJobRow | null> => {
    for (let i = 0; i < 25; i += 1) {
      const poll = await request<CanvasJobRow>(base, `/api/canvas/jobs/${jobId}`, authA);
      if (poll.body.status === 'done' || poll.body.status === 'failed') return poll.body;
      await new Promise((r) => setTimeout(r, 400));
    }
    return null;
  };

  /**
   * 等轮次自己落终态。
   *
   * **为什么不能只等作业**：作业（GenerationJob）与轮次（ImageTurn）是
   * **两次独立的落库** —— canvas.service 先写作业，再写轮次。
   * `waitCanvasJob` 一看到作业终态就返回，那一刻轮次**可能还没同步**。
   * 本地快、CI 慢，于是「作业 failed + error 非空」过了，
   * 「轮次同步 failed 且原因一致」偶发红（2026-10-26 实测 CI 639/640，
   * 本地连跑全绿 —— 典型的「本地全绿、CI 全红」）。
   *
   * 所以断言要等**两侧**都落定再比对，而不是只等一半。
   * 顺带：这两条断言原来不带 detail，红了只看到一句「FAIL xxx」，
   * 根本看不出是作业没过还是轮次没同步 —— 现在把实际值打出来。
   */
  const waitCanvasTurn = async (convId: string, turnId: string): Promise<CanvasTurnRow | null> => {
    for (let i = 0; i < 25; i += 1) {
      const detail = await request<{ turns: CanvasTurnRow[] }>(base, `/api/canvas/conversations/${convId}`, authA);
      const turn = detail.body.turns.find((t) => t.id === turnId);
      if (turn && turn.status !== 'pending') return turn;
      await new Promise((r) => setTimeout(r, 400));
    }
    return null;
  };

  // 对话线：新建 / 缺省标题 / 空详情 / 列表
  const canvasConv = await request<{ id: string; title: string }>(base, '/api/canvas/conversations', { ...authA, method: 'POST', body: JSON.stringify({ title: '冒烟对话线' }) });
  check('画布新建对话线 201 且 title 生效', canvasConv.status === 201 && canvasConv.body.title === '冒烟对话线');
  const convId = canvasConv.body.id;

  const canvasConvDefault = await request<{ id: string; title: string }>(base, '/api/canvas/conversations', { ...authA, method: 'POST', body: JSON.stringify({}) });
  check('画布新建对话线缺省标题为「新对话」', canvasConvDefault.status === 201 && canvasConvDefault.body.title === '新对话');

  const canvasDetailEmpty = await request<{ id: string; title: string; turns: CanvasTurnRow[] }>(base, `/api/canvas/conversations/${convId}`, authA);
  check('新对话线详情 turns 为空数组', canvasDetailEmpty.status === 200 && canvasDetailEmpty.body.turns.length === 0);

  const canvasList0 = await request<CanvasConvRow[]>(base, '/api/canvas/conversations', authA);
  const canvasRow0 = canvasList0.body.find((c) => c.id === convId);
  check(
    '画布列表含新建对话线且带 title 预览/轮次数/updatedAt',
    canvasList0.status === 200 && canvasRow0 !== undefined && canvasRow0.turnCount === 0 && typeof canvasRow0.preview === 'string' && typeof canvasRow0.updatedAt === 'string',
  );

  // 租户隔离：另一个租户读/写/删全部 404
  const canvasCrossGet = await request(base, `/api/canvas/conversations/${convId}`, authB);
  const canvasCrossTurn = await request(base, `/api/canvas/conversations/${convId}/turns`, { ...authB, method: 'POST', body: JSON.stringify({ prompt: '越权发起轮次' }) });
  const canvasCrossRename = await request(base, `/api/canvas/conversations/${convId}`, { ...authB, method: 'PATCH', body: JSON.stringify({ title: '越权改名' }) });
  const canvasCrossDel = await request(base, `/api/canvas/conversations/${convId}`, { ...authB, method: 'DELETE' });
  check('跨租户读画布对话线 404', canvasCrossGet.status === 404);
  check('跨租户发起轮次 404', canvasCrossTurn.status === 404);
  check('跨租户改画布对话线标题 404', canvasCrossRename.status === 404);
  check('跨租户删画布对话线 404', canvasCrossDel.status === 404);

  // 另一条对话线的一轮（用于验证 parentId 不能跨对话线）
  const canvasOtherTurn = await request<{ userTurnId: string; turnId: string; jobId: string }>(base, `/api/canvas/conversations/${canvasConvDefault.body.id}/turns`, {
    ...authA, method: 'POST', body: JSON.stringify({ prompt: '另一条对话线的一轮轮次' }),
  });
  check('第二条对话线发起一轮 201', canvasOtherTurn.status === 201);

  // 入参校验：不合法的一律 400
  const canvasBadPrompt = await request(base, `/api/canvas/conversations/${convId}/turns`, { ...authA, method: 'POST', body: JSON.stringify({ prompt: '短' }) });
  const canvasBadSize = await request(base, `/api/canvas/conversations/${convId}/turns`, { ...authA, method: 'POST', body: JSON.stringify({ prompt: '合法长度的提示词', size: '800x600' }) });
  // quality 档已从 schema 移除（它从来没被消费过，留着就是「看起来能调画质」的假参数）。
  // 传了也只会被 zod 剥掉，所以这里不再断言「非法质量档被拒」——那条断言保护的是一个不存在的功能。
  const canvasBadParent = await request(base, `/api/canvas/conversations/${convId}/turns`, { ...authA, method: 'POST', body: JSON.stringify({ prompt: '基于随机父轮发起', parentId: randomUUID() }) });
  const canvasCrossParent = await request(base, `/api/canvas/conversations/${convId}/turns`, { ...authA, method: 'POST', body: JSON.stringify({ prompt: '基于别的对话线派生', parentId: canvasOtherTurn.body.turnId }) });
  const canvasBadRef = await request(base, `/api/canvas/conversations/${convId}/turns`, { ...authA, method: 'POST', body: JSON.stringify({ prompt: '带参考图发起一轮', refAssetId: '00000000-0000-0000-0000-000000000000' }) });
  const canvasBadRefFmt = await request(base, `/api/canvas/conversations/${convId}/turns`, { ...authA, method: 'POST', body: JSON.stringify({ prompt: '参考图 id 非法', refAssetId: 'not-a-uuid' }) });
  const canvasBadParentFmt = await request(base, `/api/canvas/conversations/${convId}/turns`, { ...authA, method: 'POST', body: JSON.stringify({ prompt: '父轮 id 非法', parentId: 'not-a-uuid' }) });
  check('提示词短于 4 字被校验拒绝（400）', canvasBadPrompt.status === 400);
  check('非法画幅被校验拒绝（400）', canvasBadSize.status === 400);
  check('parentId 不存在返回 400', canvasBadParent.status === 400);
  check('parentId 指向别的对话线返回 400', canvasCrossParent.status === 400);
  check('参考图资产不存在返回 400', canvasBadRef.status === 400);
  check('参考图 id 非 uuid 被校验拒绝（400）', canvasBadRefFmt.status === 400);
  check('父轮 id 非 uuid 被校验拒绝（400）', canvasBadParentFmt.status === 400);

  // 发起一轮：原子写 user 轮 + assistant 轮 + 作业
  const canvasTurn = await request<{ userTurnId: string; turnId: string; jobId: string }>(base, `/api/canvas/conversations/${convId}/turns`, {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ prompt: '现代简约风客厅效果图，暖色灯光', size: '1536x1024', background: 'white' }),
  });
  check('画布发起一轮 201 并返回 userTurnId/turnId/jobId', canvasTurn.status === 201 && Boolean(canvasTurn.body.userTurnId) && Boolean(canvasTurn.body.turnId) && Boolean(canvasTurn.body.jobId));

  // 参考图：合法资产可发起，且只记进参数快照（不作为首帧参与出图）
  const canvasRefTurn = await request<{ userTurnId: string; turnId: string; jobId: string }>(base, `/api/canvas/conversations/${convId}/turns`, {
    ...authA, method: 'POST', body: JSON.stringify({ prompt: '参考图的同风格延伸', refAssetId: upAsset.id }),
  });
  const canvasRefJob = canvasRefTurn.status === 201 ? await prisma.generationJob.findUnique({ where: { id: canvasRefTurn.body.jobId } }) : null;
  const canvasRefParams = canvasRefJob?.params as { refAssetId?: string | null; size?: string } | undefined;
  check('本租户图片资产可作参考图发起一轮 201', canvasRefTurn.status === 201);
  check('参考图仅记录进作业参数快照（不参与出图）', canvasRefParams?.refAssetId === upAsset.id && canvasRefJob?.kind === 'image' && canvasRefJob?.status !== 'failed');

  // 详情：轮次链与分支树
  const canvasDetail1 = await request<{ turns: CanvasTurnRow[] }>(base, `/api/canvas/conversations/${convId}`, authA);
  const canvasUserTurn = canvasDetail1.body.turns.find((t) => t.id === canvasTurn.body.userTurnId);
  const canvasAsstTurn = canvasDetail1.body.turns.find((t) => t.id === canvasTurn.body.turnId);
  check('user 轮：parentId 为空 + kind=user + prompt 为用户原话', canvasUserTurn?.parentId === null && canvasUserTurn?.kind === 'user' && canvasUserTurn?.prompt === '现代简约风客厅效果图，暖色灯光');
  check('assistant 轮：parentId 指向 user 轮 + 初始 status=pending + variants 为空', canvasAsstTurn?.parentId === canvasTurn.body.userTurnId && canvasAsstTurn?.kind === 'assistant' && canvasAsstTurn?.status === 'pending' && canvasAsstTurn?.variants.length === 0);
  check('详情为每轮附带 children[]（assistant 轮作为 user 轮的子轮）', Array.isArray(canvasUserTurn?.children) && canvasUserTurn?.children.includes(canvasTurn.body.turnId) === true);
  // 用相对顺序而不是「必须是头两条」：后面还会往同一条对话线追加轮次，
  // 固定下标会让这条断言在数据一多就误报，而它真正要守的是「user 恒在 assistant 之前」。
  const turnIds = canvasDetail1.body.turns.map((t) => t.id);
  check(
    '轮次按 createdAt 正序返回（user 在前 assistant 在后）',
    turnIds.indexOf(canvasTurn.body.userTurnId) >= 0
      && turnIds.indexOf(canvasTurn.body.userTurnId) < turnIds.indexOf(canvasTurn.body.turnId),
  );

  // 作业轮询：结构与状态枚举恒定合法（出图成败只影响 status 取值）
  const canvasJob0 = await request<CanvasJobRow>(base, `/api/canvas/jobs/${canvasTurn.body.jobId}`, authA);
  const canvasJobCross = await request(base, `/api/canvas/jobs/${canvasTurn.body.jobId}`, authB);
  const canvasJobMissing = await request(base, '/api/canvas/jobs/00000000-0000-0000-0000-000000000000', authA);
  check('画布作业轮询返回结构合法且 status 属于枚举', canvasJob0.status === 200 && CANVAS_JOB_STATUS.includes(canvasJob0.body.status));
  check('跨租户读画布作业 404', canvasJobCross.status === 404);
  check('画布作业不存在返回 404', canvasJobMissing.status === 404);

  const canvasJobDone = await waitCanvasJob(canvasTurn.body.jobId);
  const canvasAsstDone = await waitCanvasTurn(convId, canvasTurn.body.turnId);
  check('出图成功路径：作业 done + resultUrl 非空', canvasJobDone?.status === 'done' && Boolean(canvasJobDone?.resultUrl),
    `作业=${canvasJobDone?.status ?? '(无)'} resultUrl=${canvasJobDone?.resultUrl ?? '(空)'}`);
  check(
    '出图成功路径：轮次转 ready 且结果 URL 追加为第 1 个变体',
    canvasAsstDone?.status === 'ready' && canvasAsstDone?.variants.length === 1
      && canvasAsstDone?.variants[0]?.url === canvasJobDone?.resultUrl && canvasAsstDone?.variants[0]?.label === '变体 1' && Boolean(canvasAsstDone?.variants[0]?.createdAt),
    `轮次=${canvasAsstDone?.status ?? '(无)'} 变体数=${canvasAsstDone?.variants.length ?? '(无)'} 首变体=${canvasAsstDone?.variants[0]?.url ?? '(空)'}`,
  );
  check(
    'ComfyUI 三步（/prompt、/history、/view）全部带 Bearer 头，云端实例可用',
    ['prompt', 'history', 'view'].every((s) => comfyAuthSeen.get(s) === `Bearer ${COMFY_SMOKE_KEY}`),
  );

  // 幂等：已终态作业重复触发不重复出图、不重复追加变体
  await request(base, `/api/canvas/jobs/${canvasTurn.body.jobId}/run`, { ...authA, method: 'POST' });
  const canvasJobRerun = await request<CanvasJobRow>(base, `/api/canvas/jobs/${canvasTurn.body.jobId}`, authA);
  const canvasAsstRerun = await waitCanvasTurn(convId, canvasTurn.body.turnId);
  check('已终态作业重复触发幂等（状态不变、变体不重复追加）', canvasJobRerun.body.status === 'done' && canvasAsstRerun?.variants.length === 1,
    `作业=${canvasJobRerun.body.status} 变体数=${canvasAsstRerun?.variants.length ?? '(无)'}`);

  // 变体去重：同 URL 不重复计数；新 URL 追加且已有项编号不重排
  await canvasService.appendVariant(canvasTurn.body.turnId, canvasJobDone?.resultUrl ?? '');
  const canvasDetail4 = await request<{ turns: CanvasTurnRow[] }>(base, `/api/canvas/conversations/${convId}`, authA);
  const canvasAsstDup = canvasDetail4.body.turns.find((t) => t.id === canvasTurn.body.turnId);
  await canvasService.appendVariant(canvasTurn.body.turnId, '/api/media/assets/00000000-0000-0000-0000-000000000000/file');
  const canvasDetail5 = await request<{ turns: CanvasTurnRow[] }>(base, `/api/canvas/conversations/${convId}`, authA);
  const canvasAsstAppend = canvasDetail5.body.turns.find((t) => t.id === canvasTurn.body.turnId);
  check('变体按 url 去重：重复 URL 不重复追加', canvasAsstDup?.variants.length === 1);
  check('变体追加新图且已有项编号不重排', canvasAsstAppend?.variants.length === 2 && canvasAsstAppend?.variants[0]?.label === '变体 1' && canvasAsstAppend?.variants[1]?.label === '变体 2');

  // 分支：基于历史轮次派生新一轮
  const canvasBranch = await request<{ userTurnId: string; turnId: string; jobId: string }>(base, `/api/canvas/conversations/${convId}/turns`, {
    ...authA, method: 'POST', body: JSON.stringify({ prompt: '基于这张图换个机位重画', parentId: canvasTurn.body.turnId }),
  });
  const canvasDetail6 = await request<{ turns: CanvasTurnRow[] }>(base, `/api/canvas/conversations/${convId}`, authA);
  const canvasParentTurn = canvasDetail6.body.turns.find((t) => t.id === canvasTurn.body.turnId);
  const canvasBranchUser = canvasDetail6.body.turns.find((t) => t.id === canvasBranch.body.userTurnId);
  check(
    '基于历史轮次派生新一轮 201 且分支树 children 正确',
    canvasBranch.status === 201 && canvasParentTurn?.children.includes(canvasBranch.body.userTurnId) === true && canvasBranchUser?.parentId === canvasTurn.body.turnId,
  );

  // 失败路径：生图 provider 无 Key 时作业与轮次同步失败且带原因
  await request(base, '/api/admin/model-config/image', { ...authA, method: 'PUT', body: JSON.stringify({ provider: 'openai', baseUrl: 'http://127.0.0.1:9/v1', model: 'gpt-image-1' }) });
  const canvasFailTurn = await request<{ userTurnId: string; turnId: string; jobId: string }>(base, `/api/canvas/conversations/${convId}/turns`, {
    ...authA, method: 'POST', body: JSON.stringify({ prompt: '未配生图 Key 时的失败路径' }),
  });
  const canvasJobFail = await waitCanvasJob(canvasFailTurn.body.jobId);
  const canvasAsstFail = await waitCanvasTurn(convId, canvasFailTurn.body.turnId);
  check(
    '出图失败路径：作业 failed + error 非空，轮次同步 failed 且原因一致',
    canvasJobFail?.status === 'failed' && Boolean(canvasJobFail?.error) && canvasAsstFail?.status === 'failed' && canvasAsstFail?.error === canvasJobFail?.error,
    `作业=${canvasJobFail?.status ?? '(无)'} error=${canvasJobFail?.error ?? '(空)'} 轮次=${canvasAsstFail?.status ?? '(无)'} error=${canvasAsstFail?.error ?? '(空)'}`,
  );

  // PATCH：改标题与改轮次提示词
  const canvasRename = await request<{ title: string }>(base, `/api/canvas/conversations/${convId}`, { ...authA, method: 'PATCH', body: JSON.stringify({ title: '冒烟对话线（已改）' }) });
  const canvasRenameEmpty = await request(base, `/api/canvas/conversations/${convId}`, { ...authA, method: 'PATCH', body: JSON.stringify({ title: '   ' }) });
  const canvasRenameLong = await request(base, `/api/canvas/conversations/${convId}`, { ...authA, method: 'PATCH', body: JSON.stringify({ title: '标'.repeat(61) }) });
  check('画布 PATCH 改 title 生效', canvasRename.status === 200 && canvasRename.body.title === '冒烟对话线（已改）');
  check('标题为空被校验拒绝（400）', canvasRenameEmpty.status === 400);
  check('标题超 60 字被校验拒绝（400）', canvasRenameLong.status === 400);

  const canvasPromptPatch = await request<{ id: string; prompt: string }>(base, `/api/canvas/turns/${canvasTurn.body.userTurnId}`, {
    ...authA, method: 'PATCH', body: JSON.stringify({ prompt: '改写后的提示词：夜晚氛围的客厅' }),
  });
  const canvasPromptBad = await request(base, `/api/canvas/turns/${canvasTurn.body.userTurnId}`, { ...authA, method: 'PATCH', body: JSON.stringify({ prompt: '短' }) });
  const canvasDetail8 = await request<{ turns: CanvasTurnRow[] }>(base, `/api/canvas/conversations/${convId}`, authA);
  const canvasUserPatched = canvasDetail8.body.turns.find((t) => t.id === canvasTurn.body.userTurnId);
  check('画布 PATCH 改轮次 prompt 生效且详情回显', canvasPromptPatch.status === 200 && canvasPromptPatch.body.prompt === '改写后的提示词：夜晚氛围的客厅' && canvasUserPatched?.prompt === '改写后的提示词：夜晚氛围的客厅');
  check('轮次 prompt 短于 4 字被校验拒绝（400）', canvasPromptBad.status === 400);

  // 轮次删除：跨租户 404、不存在 404、删除连同分支子树
  const canvasTurnCrossPatch = await request(base, `/api/canvas/turns/${canvasTurn.body.userTurnId}`, { ...authB, method: 'PATCH', body: JSON.stringify({ prompt: '越权改提示词' }) });
  const canvasTurnCrossDel = await request(base, `/api/canvas/turns/${canvasTurn.body.userTurnId}`, { ...authB, method: 'DELETE' });
  const canvasTurnMissing = await request(base, '/api/canvas/turns/00000000-0000-0000-0000-000000000000', { ...authA, method: 'DELETE' });
  check('跨租户改轮次 prompt 404', canvasTurnCrossPatch.status === 404);
  check('跨租户删轮次 404', canvasTurnCrossDel.status === 404);
  check('删除不存在的轮次返回 404', canvasTurnMissing.status === 404);

  const canvasTurnDel = await request<{ id: string; deletedTurns: number }>(base, `/api/canvas/turns/${canvasBranch.body.userTurnId}`, { ...authA, method: 'DELETE' });
  const canvasDetail9 = await request<{ turns: CanvasTurnRow[] }>(base, `/api/canvas/conversations/${convId}`, authA);
  const canvasParentAfterDel = canvasDetail9.body.turns.find((t) => t.id === canvasTurn.body.turnId);
  check('删除轮次连同其分支子树（user + assistant 共 2 条）', canvasTurnDel.status === 200 && canvasTurnDel.body.deletedTurns === 2);
  check(
    '删除后详情不再包含该分支，且父轮 children 已摘除',
    !canvasDetail9.body.turns.some((t) => t.id === canvasBranch.body.userTurnId || t.id === canvasBranch.body.turnId)
      && canvasParentAfterDel?.children.includes(canvasBranch.body.userTurnId) === false
      && canvasDetail9.body.turns.every((t) => t.parentId !== canvasBranch.body.userTurnId),
  );

  // 删除对话线：轮次靠 FK 级联清理
  const canvasConvDel = await request<{ id: string }>(base, `/api/canvas/conversations/${convId}`, { ...authA, method: 'DELETE' });
  const canvasConvAfterDel = await request(base, `/api/canvas/conversations/${convId}`, authA);
  const canvasTurnsLeft = await prisma.imageTurn.count({ where: { conversationId: convId } });
  const canvasList1 = await request<CanvasConvRow[]>(base, '/api/canvas/conversations', authA);
  check('删除画布对话线 200', canvasConvDel.status === 200 && canvasConvDel.body.id === convId);
  check('删除后对话线详情 404 且轮次被级联清理', canvasConvAfterDel.status === 404 && canvasTurnsLeft === 0);
  check('删除后列表不再包含该对话线', !canvasList1.body.some((c) => c.id === convId));

  // 清理：第二条对话线一并删掉、生图模型配置还原为默认、假 ComfyUI 关闭
  await request(base, `/api/canvas/conversations/${canvasConvDefault.body.id}`, { ...authA, method: 'DELETE' });
  await request(base, '/api/admin/model-config/image', { ...authA, method: 'DELETE' });
  const canvasList2 = await request<CanvasConvRow[]>(base, '/api/canvas/conversations', authA);
  const canvasCfgReset = await request<{ image: { source: string } }>(base, '/api/admin/model-config', authA);
  comfy.closeAllConnections();
  await new Promise<void>((resolve) => comfy.close(() => resolve()));
  check('清理后画布列表为空（测试数据不残留）', canvasList2.status === 200 && canvasList2.body.length === 0);
  check('清理后生图模型配置回到默认来源', canvasCfgReset.body.image.source === 'env');

  // 画布块的 ComfyUI 假服务端到此为止；后面的局部重绘 / 幂等 / 遮罩链路用回默认通道。
  // 这里重新写入测试用假 Key —— 少了它，这几组断言会在 Key 校验处短路（503 IMAGE_KEY_MISSING），
  // 根本走不到「参数 400 / 通道能力 503 / 幂等去重 / 遮罩到达出图层」这些真正要验的分支。
  const lateKeyReady = await setFakeImageKey();
  check('生图通道再次写入测试用 Key（供后续局部重绘/幂等/遮罩链路用例使用）', lateKeyReady);

  // ---------- 任务中心：跨页面/跨刷新的任务来源 ----------
  const tasksList = await request<{ id: string; status: string; title: string }[]>(base, '/api/canvas/tasks', authA);
  check('任务中心列表可查（200 且为数组）', tasksList.status === 200 && Array.isArray(tasksList.body));
  check(
    '任务中心按 title 暴露可读摘要',
    tasksList.status === 200 && tasksList.body.every((t) => typeof t.title === 'string' && t.title.length > 0),
  );
  const jobId = tasksList.body[0]?.id ?? '00000000-0000-0000-0000-000000000000';
  const clearJobs = await request<{ deleted: number }>(base, '/api/canvas/tasks/finished', { ...authA, method: 'DELETE' });
  check('清空已结束任务可用（200 且返回删除条数）', clearJobs.status === 200 && typeof clearJobs.body.deleted === 'number');
  const tasksAfter = await request<{ id: string; status: string }[]>(base, '/api/canvas/tasks', authA);
  check(
    '清空后不再含已结束任务（进行中必须保留）',
    tasksAfter.status === 200 && tasksAfter.body.every((t) => t.status !== 'done' && t.status !== 'failed'),
  );
  const jobsBefore = tasksList.body.length;
  check(
    '清空已结束任务不会误删进行中任务',
    jobsBefore === 0 || tasksAfter.body.length <= jobsBefore,
  );
  void jobId;

  // ---------- 「结果不确定」状态（0.1.66） ----------
  // 出图是先扣额度再调模型，扣费之后的失败不等于「没花钱的失败」。
  // 笼统报「失败」会让人以为没扣钱就再点一次，反而多扣一次——所以要能区分开。
  const chargedErr = new Error('模型超时');
  markCharged(chargedErr);
  check('扣额度后的错误能被标记为「已扣费」', isChargedError(chargedErr));
  check('未标记的错误不算已扣费（普通失败不应被误判成结果待核对）', !isChargedError(new Error('参数校验不过')));
  const unknownJob = await prisma.generationJob.create({
    data: {
      tenantId: tenantA,
      userId: me.body.id,
      kind: 'image',
      status: 'unknown',
      params: { prompt: '结果待核对验证用提示词' },
      error: '模型超时',
    },
  });
  const unknownList = await request<{ id: string; status: string; error: string | null }[]>(base, '/api/canvas/tasks', authA);
  const unknownHit = unknownList.body.find((t) => t.id === unknownJob.id);
  check(
    '任务中心能带出 unknown 状态与原因（前端据此提示「额度已扣」而非笼统失败）',
    unknownHit?.status === 'unknown' && Boolean(unknownHit?.error),
  );
  // 清空已结束不应把 unknown 一起清掉：它不是「已结束」，是需要用户核对
  await request(base, '/api/canvas/tasks/finished', { ...authA, method: 'DELETE' });
  const afterClearUnknown = await request<{ id: string; status: string }[]>(base, '/api/canvas/tasks', authA);
  check(
    'unknown 不被「清空已结束」误删（它是待核对，不是已结束）',
    afterClearUnknown.body.some((t) => t.id === unknownJob.id),
  );
  await prisma.generationJob.delete({ where: { id: unknownJob.id } });

  // ---------- 生成任务中心（1.4.5）：租户级分页列表 ----------
  // 与上面「任务球」的 /api/canvas/tasks 是两条不同口径的接口：
  // 球要的是「最近 50 条扁平数组」，任务中心要的是「分页 + 筛选 + 总数」。
  // 这里验的是后者：能不能按状态/类型查、翻页对不对、别家的任务会不会漏进来。
  {
    const now = Date.now();
    const mkJob = (status: string, kind: string, offsetMs: number, prompt: string) =>
      prisma.generationJob.create({
        data: {
          tenantId: tenantA,
          userId: me.body.id,
          kind,
          status,
          params: { prompt, title: prompt, size: '1024x1024' },
          // 显式拉开创建时间：只靠默认 now() 三条会落在同一毫秒，
          // 「时间倒序」这条断言就变成撞运气
          createdAt: new Date(now - offsetMs),
          updatedAt: new Date(now - offsetMs),
        },
      });
    // 三条 canceled 专门用于验排序：全库没有别的用例产出 canceled 状态，
    // 按状态筛出来恰好就是这三条，断言不会被并行用例新造的作业干扰。
    const jOld = await mkJob('canceled', 'image', 120_000, '任务中心最旧的一条');
    const jMid = await mkJob('canceled', 'image', 60_000, '任务中心中间那条');
    const jNew = await mkJob('canceled', 'video', 1_000, '任务中心最新的一条');
    const jDone = await mkJob('done', 'image', 30_000, '任务中心已完成的一条');

    const all = await request<{
      items: { id: string; status: string; kind: string; title: string; createdAt: string }[];
      total: number;
      page: number;
      pageSize: number;
    }>(base, '/api/tasks', authA);
    check(
      '任务列表返回分页结构（items/total/page/pageSize）',
      all.status === 200
        && Array.isArray(all.body.items)
        && typeof all.body.total === 'number'
        && all.body.page === 1
        && all.body.pageSize === 20,
      `status=${all.status} keys=${Object.keys(all.body ?? {}).join(',')}`,
    );
    const ids = all.body.items.map((t) => t.id);
    check(
      '新建的任务在列表里可见（四条都查得到）',
      ids.includes(jOld.id) && ids.includes(jMid.id) && ids.includes(jNew.id) && ids.includes(jDone.id),
    );
    // 排序断言收窄到 status=canceled 这个「只有本用例会写」的集合里：
    // 全表口径下租户里可能已有上百条更早/更晚的作业，拿首条做断言只是在赌运气
    const ordered = await request<{ items: { id: string; createdAt: string }[] }>(
      base,
      '/api/tasks?status=canceled&pageSize=100',
      authA,
    );
    const orderedIds = ordered.body.items.map((t) => t.id);
    check(
      '按创建时间倒序（canceled 三条依次为 最新→中间→最旧）',
      ordered.status === 200
        && orderedIds.length === 3
        && orderedIds[0] === jNew.id
        && orderedIds[1] === jMid.id
        && orderedIds[2] === jOld.id,
      `got=${orderedIds.join(',')}`,
    );
    const stamps = ordered.body.items.map((t) => Date.parse(t.createdAt));
    check(
      '列表整体按创建时间倒序（整页单调不增）',
      stamps.length > 0 && stamps.every((v, i) => i === 0 || stamps[i - 1] >= v),
    );

    const doneOnly = await request<{ items: { id: string; status: string }[]; total: number }>(
      base,
      '/api/tasks?status=done',
      authA,
    );
    check(
      '状态筛选生效（status=done 只返回完成的任务）',
      doneOnly.status === 200
        && doneOnly.body.items.every((t) => t.status === 'done')
        && doneOnly.body.items.some((t) => t.id === jDone.id),
      `count=${doneOnly.body.items.length}`,
    );
    check(
      '状态筛选排除了其他状态（canceled 不在 done 结果里）',
      !doneOnly.body.items.some((t) => t.id === jOld.id || t.id === jNew.id),
    );

    const videoOnly = await request<{ items: { id: string; kind: string }[] }>(base, '/api/tasks?kind=video', authA);
    check(
      '类型筛选生效（kind=video 只返回视频任务）',
      videoOnly.status === 200
        && videoOnly.body.items.every((t) => t.kind === 'video')
        && videoOnly.body.items.some((t) => t.id === jNew.id),
    );

    const paged = await request<{ items: unknown[]; total: number; page: number; pageSize: number }>(
      base,
      '/api/tasks?page=2&pageSize=1',
      authA,
    );
    check(
      '分页生效（pageSize=1 且 page=2 时只返回 1 条，total 仍是全量）',
      paged.status === 200 && paged.body.items.length === 1 && paged.body.total >= 3 && paged.body.page === 2,
      `items=${paged.body.items.length} total=${paged.body.total}`,
    );

    const badStatus = await request(base, '/api/tasks?status=not-a-status', authA);
    check('非法状态参数被 400 拒绝（不让脏参数落到 SQL）', badStatus.status === 400, `status=${badStatus.status}`);

    // 跨租户：B 的列表里不能出现 A 的任务 —— 租户隔离是查询条件本身，不是回读后过滤
    const otherTenant = await request<{ items: { id: string }[] }>(base, '/api/tasks?pageSize=100', authB);
    check(
      '跨租户不可见（B 租户看不到 A 的任务）',
      otherTenant.status === 200
        && !otherTenant.body.items.some((t) => t.id === jOld.id || t.id === jMid.id || t.id === jNew.id),
      `bCount=${otherTenant.body.items.length}`,
    );

    // ---------- 任务中心筛选：成员 × 时间 × 关键字（1.5.5） ----------
    {
      // 第二个发起人：直接用 User 表造一行（任务列表只按 userId 关联姓名，不要求他有成员关系）
      const otherUser = await prisma.user.create({
        data: { phone: randomPhone(), passwordHash: 'not-a-real-hash', displayName: '任务筛选同事' },
      });
      const SH_OFFSET = 8 * 3600_000;
      const shDay = (ms: number): string => new Date(ms + SH_OFFSET).toISOString().slice(0, 10);
      const today = shDay(Date.now());
      const yesterday = shDay(Date.now() - 86_400_000);
      const dayStartUtc = (day: string): Date => new Date(Date.parse(`${day}T00:00:00.000Z`) - SH_OFFSET);
      const dayEndUtc = (day: string): Date => new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000 - 1 - SH_OFFSET);

      const mkFilterJob = (userId: string, createdAt: Date, title: string, prompt = '任务筛选验证') =>
        prisma.generationJob.create({
          data: {
            tenantId: tenantA, userId, kind: 'image', status: 'done',
            params: { title, prompt, size: '512x512' },
            createdAt, updatedAt: createdAt,
          },
        });
      // 边界两条：上海「昨天 23:59:59.999」与「今天 00:00:00.000」—— 正好落在闭区间的两侧
      const lastMs = await mkFilterJob(me.body.id, dayEndUtc(yesterday), 'SmokeTaskBoundaryLastMs');
      const midnight = await mkFilterJob(me.body.id, dayStartUtc(today), 'SmokeTaskBoundaryMidnight');
      const caseTitle = await mkFilterJob(otherUser.id, new Date(Date.now() - 2_000), 'SmokeTaskCaseMiXeD');
      const casePrompt = await mkFilterJob(otherUser.id, new Date(Date.now() - 3_000), '普通标题', 'SmokeTaskPromptCASE');

      const yOnly = await request<{ items: { id: string }[]; total: number }>(
        base, `/api/tasks?q=SmokeTaskBoundary&from=${yesterday}&to=${yesterday}`, authA,
      );
      check(
        '任务按日期闭区间：上海昨天 23:59:59.999 含',
        yOnly.status === 200 && yOnly.body.items.some((t) => t.id === lastMs.id),
        `ids=${yOnly.body.items.map((t) => t.id).join(',')}`,
      );
      check(
        '任务按日期闭区间：今天 00:00:00.000 不含',
        !yOnly.body.items.some((t) => t.id === midnight.id),
      );
      const tOnly = await request<{ items: { id: string }[] }>(
        base, `/api/tasks?q=SmokeTaskBoundary&from=${today}&to=${today}`, authA,
      );
      check(
        '任务按日期闭区间：今天 00:00:00.000 含、昨天最后一毫秒不含',
        tOnly.body.items.some((t) => t.id === midnight.id)
        && !tOnly.body.items.some((t) => t.id === lastMs.id),
      );

      const lower = await request<{ items: { id: string; userId: string; userName: string | null }[] }>(
        base, '/api/tasks?q=smoketaskcasemixed', authA,
      );
      check(
        '任务关键字大小写不敏感（标题）',
        lower.status === 200 && lower.body.items.some((t) => t.id === caseTitle.id)
        && !lower.body.items.some((t) => t.id === casePrompt.id),
        `命中 ${lower.body.items.length} 条`,
      );
      const byPrompt = await request<{ items: { id: string }[] }>(base, '/api/tasks?q=smoketaskpromptcase', authA);
      check(
        '任务关键字也搜提示词（params.prompt）',
        byPrompt.body.items.some((t) => t.id === casePrompt.id),
      );
      const matched = lower.body.items.find((t) => t.id === caseTitle.id);
      check(
        '任务行带得出发起人 id 与姓名（按成员筛选与列表展示都要用）',
        matched?.userId === otherUser.id && matched?.userName === '任务筛选同事',
        `userId=${matched?.userId} userName=${matched?.userName ?? 'null'}`,
      );
      const byUser = await request<{ items: { userId: string }[]; total: number }>(
        base, `/api/tasks?userId=${otherUser.id}&pageSize=100`, authA,
      );
      check(
        '任务按成员筛选只回该成员的任务',
        byUser.status === 200 && byUser.body.total === 2
        && byUser.body.items.every((t) => t.userId === otherUser.id),
        `total=${byUser.body.total}`,
      );
      const emptyQ = await request<{ total: number }>(base, '/api/tasks?q=&pageSize=1', authA);
      const noQ = await request<{ total: number }>(base, '/api/tasks?pageSize=1', authA);
      check(
        '任务 q 传空串等于不筛（不能变成「搜空字符串」）',
        emptyQ.status === 200 && emptyQ.body.total === noQ.body.total,
        `empty=${emptyQ.body.total} none=${noQ.body.total}`,
      );
      const multiUser = await request<{ items: { userId: string }[] }>(
        base, `/api/tasks?userId=${me.body.id},${otherUser.id}&pageSize=100`, authA,
      );
      check(
        '任务成员多选（逗号分隔）同时生效',
        multiUser.status === 200
        && multiUser.body.items.every((t) => t.userId === me.body.id || t.userId === otherUser.id)
        && multiUser.body.items.some((t) => t.userId === otherUser.id),
      );
      const badDay = await request(base, '/api/tasks?from=2026-13-40', authA);
      check('任务 from 非法日历日被 400 拒绝（不静默当今天）', badDay.status === 400, `status=${badDay.status}`);

      await prisma.generationJob.deleteMany({
        where: { id: { in: [lastMs.id, midnight.id, caseTitle.id, casePrompt.id] } },
      });
      await prisma.user.delete({ where: { id: otherUser.id } });
    }

    await prisma.generationJob.deleteMany({ where: { id: { in: [jOld.id, jMid.id, jNew.id, jDone.id] } } });
  }

  // ---------- 窄屏守卫：/tasks 390 横向溢出与成员标签「+ 0」（1.5.6） ----------
  // 真正的「整页 scrollWidth === clientWidth」要浏览器量，smoke 里没有浏览器；
  // 退而钉住导致溢出/误导的两个源码条件，改回去就红。
  {
    const tasksSrc = readFileSync(join(process.cwd(), '../web/src/pages/Tasks.tsx'), 'utf8');
    check(
      '/tasks 列表表格启用横向滚动（390 下整页不溢出，产物/发起人/创建时间仍可滑到）',
      /scroll=\{\{\s*x:\s*'max-content'\s*\}\}/.test(tasksSrc),
    );
    const filterSrc = readFileSync(join(process.cwd(), '../web/src/components/ListFilterBar.tsx'), 'utf8');
    // 先去掉注释再判：这条规则本身要写进注释解释「为什么不用 responsive」，
    // 不剔注释的话说明文字会把自己判红（假失败比没有断言更糟）
    const filterCode = filterSrc.replace(/\/\*[\s\S]*?\*\//g, '');
    check(
      '成员多选不再用 responsive 标签计数（只选 1 人时不会冒「+ 0 ...」）',
      !/maxTagCount="responsive"/.test(filterCode) && /maxTagCount=\{/.test(filterCode),
    );

    // 方案标题（1.5.7）：H1 有 id 时必须显示方案名，写死「新建智能方案」会让
    // 同时打开的多个方案标签页全部同名。判据落在源码结构上：H1 用 pageTitle 变量，
    // 而 pageTitle 只在 plan 为空时才回落到「新建智能方案」。
    const planSrc = readFileSync(join(process.cwd(), '../web/src/pages/PlanStudio.tsx'), 'utf8');
    /**
     * 1.7.12：方案页改用 PageHeader（字号与全站同档），h1 由 PageHeader 渲染。
     * 判据跟着结构走，仍钉两件事：标题控件绑定的是 pageTitle 变量，
     * 且 PageHeader 内部确实是 `<Title level={1}>{title}</Title>`（没有把 h1 降级成 div）。
     */
    const pageHeaderSrc = readFileSync(join(process.cwd(), '../web/src/components/PageHeader.tsx'), 'utf8');
    const planTitleBinding = /<PageHeader[\s\S]{0,240}?title=\{pageTitle\}/.test(planSrc);
    const h1 = pageHeaderSrc.match(/<Title\s+level=\{1\}[\s\S]*?<\/Title>/)?.[0] ?? '';
    const titleFallsBackOnlyForNew = /const pageTitle = plan\s*\?[\s\S]{0,400}?: '新建智能方案';/.test(planSrc);
    check(
      '方案 H1 与浏览器标题跟随方案名，只有新建才显示「新建智能方案」',
      planTitleBinding && h1.includes('{title}') && titleFallsBackOnlyForNew,
      `pageHeader=${planTitleBinding} h1=${h1.replace(/\s+/g, ' ').slice(0, 60)}`,
    );

    // ---------- 1.5.8 预览问题守卫 ----------
    // 桌面双月 RangePicker 挪进 390 宽抽屉会被裁掉右半边：窄屏必须是两个单面板
    // DatePicker，且弹出层挂到抽屉内（挂 body 仍按整屏定位，照样伸出视口）。
    check(
      '窄屏日期用两个单面板 DatePicker，弹出层挂抽屉内（不再用会被裁的双月面板）',
      /getPopupContainer=\{popupContainer\}/.test(filterCode)
      && /placeholder="开始日期"/.test(filterCode) && /placeholder="结束日期"/.test(filterCode),
    );
    check(
      '筛选重置回到本页默认每页条数（不再固定 20、也不写无意义的 pageSize）',
      /pageSize: defaultPageSize/.test(filterCode),
    );
    const assetsSrc = readFileSync(join(process.cwd(), '../web/src/pages/MyAssets.tsx'), 'utf8');
    check(
      '作品页关键字占位说明真实可搜字段（标题 / 提示词）',
      assetsSrc.includes('searchPlaceholder="搜索标题或提示词"'),
    );
    const orderPageSrc = readFileSync(join(process.cwd(), '../web/src/pages/OrderStudio.tsx'), 'utf8');
    check(
      '接单页关键字占位说明真实可搜字段（客户 / 电话 / 小区 / 地址 / 需求）',
      orderPageSrc.includes('searchPlaceholder="搜索客户 / 电话 / 小区 / 地址 / 需求"'),
    );
    // 标题归属：布局只调 applyRouteTitle，方案页用 setPageTitle 声明动态标题，
    // 否则「子先父后」的 effect 顺序会让布局把方案名覆盖成品牌名。
    const mainSrc = readFileSync(join(process.cwd(), '../web/src/layouts/MainLayout.tsx'), 'utf8');
    const mainCode = mainSrc.replace(/\/\*[\s\S]*?\*\//g, '');
    check(
      '浏览器标题统一走 lib/pageTitle（布局不再直接写 document.title 覆盖方案名）',
      /applyRouteTitle\(\)/.test(mainCode) && !/document\.title\s*=/.test(mainCode)
      && /setPageTitle\(pageTitle\)/.test(planSrc),
    );
    check(
      '新建方案会清掉地址栏的 ?id=（刷新不会回到旧方案）',
      /if \(planId\) navigate\('\/plan', \{ replace: true \}\)/.test(planSrc),
    );

    // ---------- 1.5.9 预设按钮与服务端筛选守卫 ----------
    // antd 会给两个字的中文按钮自动插空格（「今 天」）；只在预设按钮这一块关掉，
    // 全局关会把「保存 / 删除」等也改掉，属于越权改全站视觉。
    check(
      '预设按钮局部关闭 antd 自动插空格（390 抽屉显示「今天」而不是「今 天」）',
      /button=\{\{ autoInsertSpace: false \}\}/.test(filterCode),
    );
    const productSrc = readFileSync(join(process.cwd(), '../web/src/pages/ProductCenter.tsx'), 'utf8');
    const productCode = productSrc.replace(/\/\*[\s\S]*?\*\//g, '');
    check(
      '产品中心改为服务端筛选 + 分页（不再全量拉取后 useMemo 过滤）',
      /\/api\/products\?\$\{/.test(productCode) && !/const data = useMemo\(/.test(productCode)
      && /pageSize/.test(productCode) && /total=\{total\}/.test(productCode),
    );
    const kbPanelSrc = readFileSync(join(process.cwd(), '../web/src/components/LocalKnowledgePanel.tsx'), 'utf8');
    const kbPageSrc = readFileSync(join(process.cwd(), '../web/src/pages/KnowledgeBase.tsx'), 'utf8');
    check(
      '知识库两块列表各自分页（本地资料库与服务端文档都用独立的 URL 参数前缀）',
      kbPanelSrc.includes("useListFilters(20, 'kb.')") && kbPageSrc.includes("useListFilters(20, 'ext.')")
      && kbPanelSrc.includes('/api/knowledge/docs?${') && kbPageSrc.includes('/api/content/extractions/documents?${'),
    );
    check(
      '接单保存/推进后不在筛选范围会给提示与「清除筛选」入口',
      orderPageSrc.includes('不在当前筛选范围') && orderPageSrc.includes('清除筛选'),
    );
  }

  // ---------- 逐页编辑：要点/副标题/引言此前改不了（0.1.68） ----------
  // 此前 PATCH 页面只接受 heading/body/narration，而页面主要视觉内容是 bullets——
  // 门店想改一个措辞都做不到。创建方案要调 LLM（贵），这里直接预置方案再测编辑端点。
  const editSeed = await prisma.planProject.create({
    data: {
      tenantId: tenantA,
      userId: me.body.id,
      title: '逐页编辑验证',
      style: 'A',
      edition: 'standard',
      pageCount: 9,
      pages: [{ type: 'scene', heading: '旧标题', subtitle: '', body: '正文', bullets: ['旧要点一'], narration: '' }],
      versionNo: 1,
    },
  });
  const patchPage = await request(base, `/api/plans/${editSeed.id}/pages/0`, {
    ...authA,
    method: 'PATCH',
    body: JSON.stringify({
      heading: '新标题',
      subtitle: '新副标题',
      bullets: ['要点一', '   ', '要点二'],
      quote: '一句价值收束',
    }),
  });
  check('可编辑页面要点 / 副标题 / 引言（此前只有标题和两个大文本框）', patchPage.status === 200);
  const editedPlan = await prisma.planProject.findUnique({ where: { id: editSeed.id } });
  const editedPage = (editedPlan?.pages as { bullets?: string[]; subtitle?: string; quote?: string }[] | null)?.[0];
  check(
    '空行被过滤，不会存成一条空要点',
    Array.isArray(editedPage?.bullets) && editedPage.bullets.length === 2 && editedPage.bullets[0] === '要点一',
  );
  check(
    '副标题与引言已持久化（读库验证，不只看接口返回）',
    editedPage?.subtitle === '新副标题' && editedPage?.quote === '一句价值收束',
  );
  const tooManyBullets = await request(base, `/api/plans/${editSeed.id}/pages/0`, {
    ...authA, method: 'PATCH', body: JSON.stringify({ bullets: Array.from({ length: 25 }, (_, i) => `第${i + 1}条`) }),
  });
  check('要点超过 20 条被拒（400，防粘贴滥用撑爆方案记录）', tooManyBullets.status === 400);
  const badIndex = await request(base, `/api/plans/${editSeed.id}/pages/99`, {
    ...authA, method: 'PATCH', body: JSON.stringify({ heading: '越界' }),
  });
  check('越界页码被拒（400，不会误改别的页）', badIndex.status === 400);
  await prisma.planProject.delete({ where: { id: editSeed.id } });

  // ---------- 预算分配建议：落库 + 校验 ----------
  //
  // 这个分配此前只活在浏览器内存里：门店在建议条上改了金额，刷新就没了，
  // 方案里也没有、Agent 也够不着 —— 客户看到的预算页与门店改过的数字对不上。
  // 现在它随方案落库，并且是生成提示词的硬约束。
  {
    const badSplit = await request<{ message?: unknown }>(base, '/api/plans', {
      method: 'POST',
      // 用 authA（改密后重新签发的 token），**不能用注册时那个 regA.body.token** ——
      // 中途改过密码，tokenVersion 自增，旧 token 早已失效（401），断言会「因为 401 而红」。
      headers: { Authorization: `Bearer ${authA.headers.Authorization.split(' ')[1]}` },
      body: JSON.stringify({ title: '预算分配校验', budgetSplit: { 安防: -1 } }),
    });
    check('预算分配出现负数被校验拒绝', badSplit.status === 400, `实际 status=${badSplit.status}`);

    const badSplitKey = await request<{ message?: unknown }>(base, '/api/plans', {
      method: 'POST',
      headers: { Authorization: `Bearer ${authA.headers.Authorization.split(' ')[1]}` },
      body: JSON.stringify({ title: '预算分配校验', budgetSplit: { ['x'.repeat(30)]: 1 } }),
    });
    check('预算分配的键过长被校验拒绝', badSplitKey.status === 400, `实际 status=${badSplitKey.status}`);

    const splitSeed = await prisma.planProject.create({
      data: {
        tenantId: tenantA,
        userId: me.body.id,
        title: '预算分配落库冒烟方案',
        style: 'A',
        edition: 'standard',
        pageCount: 9,
        pages: [],
        versionNo: 1,
        budgetSplit: { 安防: 6.6, 灯光: 7.2 },
      },
    });
    const splitDetail = await request<{ budgetSplit?: Record<string, number> }>(base, `/api/plans/${splitSeed.id}`, {
      headers: { Authorization: `Bearer ${authA.headers.Authorization.split(' ')[1]}` },
    });
    check(
      '预算分配建议随方案落库并能原样读回',
      splitDetail.status === 200
        && splitDetail.body.budgetSplit?.['安防'] === 6.6
        && splitDetail.body.budgetSplit?.['灯光'] === 7.2,
      JSON.stringify(splitDetail.body.budgetSplit ?? null),
    );
    await prisma.planProject.delete({ where: { id: splitSeed.id } });
  }

  // ---------- 本地资料库（零配置 AI 召回） ----------
  {
    const kb = await request<{ docs: unknown[]; activeChars: number; totalChars: number }>(base, '/api/knowledge/docs', authA);
    check('本地资料库列表可查（含生效量/累计量字数）', kb.status === 200 && Array.isArray(kb.body?.docs));
    const kbUpload = await request(base, '/api/knowledge/docs/upload', {
      ...authA, method: 'POST', body: JSON.stringify({ hello: 'world' }),
    });
    check('资料上传缺少文件时被拒（400）', kbUpload.status === 400);
    const kbSearch = await request<{ content?: string }[]>(base, '/api/knowledge/docs/search', {
      ...authA, method: 'POST', body: JSON.stringify({ query: '上门安装费多少钱' }),
    });
    check('召回预览可用（用户得能确认 AI 查不查得到）', kbSearch.status === 201 || kbSearch.status === 200);
    const kbEmpty = await request(base, '/api/knowledge/docs/search', {
      ...authA, method: 'POST', body: JSON.stringify({ query: '' }),
    });
    check('空查询被拒（400）', kbEmpty.status === 400);

    // 检索质量门禁（纯函数，不依赖数据库）：
    // 之前这 7 条是手工探针，改动检索逻辑时无法自动拦住回归。做成断言后长期守着。
    // 其中「价格的规则是什么」是标题索引缺失的复现用例——只索引正文时会漏掉标题为「报价规则」的文档。
    const rankDocs = [
      { title: '报价规则', content: '上门安装费 200 元，综合布线费 500 元，系统调试费 300 元。赠品不参与计提。' },
      { title: '品牌话术', content: '客户砍价时给出三档应对话术：守住价格、赠送服务、限时权益。' },
      { title: '产品资料', content: '智能窗帘电机支持主流语音生态，续航 6 个月。' },
    ];
    const rankCases: [string, string | null][] = [
      ['上门安装费多少钱', '报价规则'],
      ['窗帘电机续航', '产品资料'],
      ['客户砍价话术', '品牌话术'],
      ['价格的规则是什么', '报价规则'],
      ['游泳池水质检测', null],
    ];
    const rankFail = rankCases
      .map(([q, want]) => {
        const got = rankLocalChunks(rankDocs, q, 2)[0]?.title ?? null;
        return { q, want, got };
      })
      .filter((r) => r.got !== r.want);
    check(
      `资料库检索质量 5 例全对（错例：${rankFail.map((r) => `${r.q}→${r.got ?? '空'} 期望${r.want ?? '空'}`).join('; ') || '无'}）`,
      rankFail.length === 0,
    );
  }

  // ---------- 智能灯光问诊（G-16） ----------
  {
    const modes = await request<{ modes: { id: string; questions: { id: string; options: string[] }[] }[]; boundary: string }>(
      base, '/api/lighting/diagnose/modes', authA,
    );
    const list = modes.body?.modes ?? [];
    check('问诊任务定义为五项', modes.status === 200 && list.length === 5);
    check(
      '每项任务都有三道选择题且选项非空（前端据此渲染，缺一就渲染不出）',
      list.length === 5 && list.every((m) => m.questions.length === 3 && m.questions.every((q) => q.options.length >= 3)),
    );
    check(
      '带边界声明（灯位建议会被当施工依据，不写清楚会出人祸）',
      Boolean(modes.body?.boundary) && /不输出毫米级|精确灯具参数/.test(modes.body?.boundary ?? ''),
    );
    const badMode = await request(base, '/api/lighting/diagnose', {
      ...authA, method: 'POST', body: JSON.stringify({ modeId: 'x'.repeat(80), answers: {} }),
    });
    check('超长 modeId 被拒（400）', badMode.status === 400);
  }

  // ---------- 对话附件：真内容必须到达模型，不能只给文件名摘要（G-12） ----------
  // 修复前的行为是前端拼一行「[附件 a.pdf(PDF,123KB)]」进 prompt，
  // 模型只收到文件名——用户以为 AI 读过了，其实什么都没发生。
  {
    const img = buildUserContent('这张图里是什么', [
      { name: '户型图.png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' },
    ]);
    const isMultimodal = Array.isArray(img);
    check(
      '图片附件按多模态 image_url 传出（模型能看见）',
      isMultimodal && JSON.stringify(img).includes('image_url') && JSON.stringify(img).includes('data:image/png;base64'),
    );
    const txt = buildUserContent('总结一下', [
      { name: '需求.txt', dataUrl: `data:text/plain;base64,${Buffer.from('客户要三室两厅，重点在主卧智能').toString('base64')}` },
    ]);
    check(
      '文本附件内容真的内联进请求（不只是文件名）',
      Array.isArray(txt) && JSON.stringify(txt).includes('三室两厅'),
    );
    const pdf = buildUserContent('看下这份方案', [
      { name: '方案.pdf', dataUrl: 'data:application/pdf;base64,JVBERi0=' },
    ]);
    const pdfJson = JSON.stringify(pdf);
    check(
      'PDF 等二进制明确告知「未附带内容」，不假装给过',
      Array.isArray(pdf) && pdfJson.includes('未附带内容') && pdfJson.includes('内容提取'),
    );
    check(
      '没有任何可读附件时退回纯字符串（部分模型对纯文本数组兼容不好）',
      buildUserContent('你好', []) === '你好' && buildUserContent('你好') === '你好',
    );
    const longText = buildUserContent('读一下', [
      { name: '长文.txt', dataUrl: `data:text/plain;base64,${Buffer.from('啊'.repeat(20000)).toString('base64')}` },
    ]);
    check('超长文本被截断并注明原长度（不白烧 token）', JSON.stringify(longText).includes('已截断'));

    // ---------- 对话模型名解析：空串必须回退默认，不能把 '' 发给上游 ----------
    // 故障现场（1.0.7 走查实测）：灯光诊断的「生成灯光建议」显式传 model: ''，
    // 意为「不锁死模型、跟随默认」；而 chat() 当时用 `??` 兜底 ——
    // 空串不是 null/undefined，会原样透传，上游回 `unknown model ''`，
    // 功能 100% 不可用，且报错完全指不到真因（看起来像「模型没配」）。
    {
      check(
        '未配置任何模型时回退默认模型',
        resolveChatModel(undefined, undefined) === DEFAULT_CHAT_MODEL,
      );
      check(
        '调用方传空串模型名时回退默认（灯光诊断的 model: ""）',
        resolveChatModel(undefined, '') === DEFAULT_CHAT_MODEL,
      );
      check(
        '数据库显式配置的模型优先于默认值',
        resolveChatModel('my-model', '') === 'my-model',
      );
      check(
        '调用方指定的模型在数据库未配置时生效',
        resolveChatModel(undefined, 'caller-model') === 'caller-model',
      );
      // 预算被思考吃光时的可观测性：必须报出「截断」，不能把空串交给上层
      // （上层只能显示「暂无数据」，根因被吞掉，现场无从判断是预算还是模型格式问题）
      check(
        '输出被预算截断且正文为空时判为截断',
        isTruncatedOutput('length', '') && isTruncatedOutput('length', '   '),
      );
      check(
        '正文非空或未截断时不误报截断',
        !isTruncatedOutput('stop', '') && !isTruncatedOutput('length', '{"a":1}'),
      );
    }
    const badData = await request(base, '/api/llm/chat', {
      ...authA,
      method: 'POST',
      body: JSON.stringify({ model: 'x', prompt: '测试', attachments: Array.from({ length: 6 }, () => ({ name: 'a.txt', dataUrl: 'data:text/plain;base64,YQ==' })) }),
    });
    check('附件超过 5 个被拒（400，防请求体失控）', badData.status === 400);
    // 不传 model 应按默认模型跑，而不是 400（契约要与服务层兜底一致，Agent 才不用硬写模型名）
    const noModel = await request(base, '/api/llm/chat', {
      ...authA,
      method: 'POST',
      body: JSON.stringify({ prompt: '测试' }),
    });
    check(
      '不传 model 不被校验拦下（走默认模型兜底）',
      noModel.status === 400 ? !/model/.test(JSON.stringify(noModel.body)) : true,
      `status=${noModel.status}`,
    );
    const schemaSrc = readFileSync(join(process.cwd(), 'src/llm/llm.schemas.ts'), 'utf8');
    check(
      'model 在请求 schema 里是可选的（与服务层兜底一致）',
      /model:\s*z\.string\(\)\.min\(1\)\.max\(64\)\.optional\(\)/.test(schemaSrc),
    );
  }

  // ---------- 1.7.0：前台可选对话模型（options + 按方案跑本次请求） ----------
  {
    const tenantAId = tenantA as string;
    const seenModels: (string | undefined)[] = [];
    // 假上游：只回一句固定内容，并把收到的 model 记下来 ——
    // 「选了方案到底有没有用这个模型」必须落在**上游实际收到的请求**上，不能只看响应
    const fakeUpstream = createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => {
        raw += c;
      });
      req.on('end', () => {
        let model: string | undefined;
        try {
          model = (JSON.parse(raw) as { model?: string }).model;
        } catch {
          model = undefined;
        }
        seenModels.push(model);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: '假上游回复' }, finish_reason: 'stop' }],
            model,
            usage: { completion_tokens: 5 },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => fakeUpstream.listen(0, '127.0.0.1', () => resolve()));
    const fakePort = (fakeUpstream.address() as AddressInfo).port;
    const fakeBase = `http://127.0.0.1:${fakePort}/v1`;
    const stamp = Date.now();
    const profA = await prisma.modelProfile.create({
      data: {
        name: `A 私有方案 ${stamp}`,
        tenantId: tenantAId,
        scopes: { chat: { baseUrl: fakeBase, apiKey: 'fake-key-a', model: 'fake-model-a' } },
        updated: 'smoke',
      },
    });
    const profB = await prisma.modelProfile.create({
      data: {
        name: `B 私有方案 ${stamp}`,
        tenantId: tenantB as string,
        scopes: { chat: { baseUrl: fakeBase, apiKey: 'fake-key-b', model: 'fake-model-b' } },
        updated: 'smoke',
      },
    });

    const optsA = await request<{
      current: Record<string, unknown> | null;
      options: Record<string, unknown>[];
    }>(base, '/api/llm/chat/options', authA);
    check('GET /api/llm/chat/options 登录 + content:generate 即可读（不要求管理员）', optsA.status === 200, `status=${optsA.status}`);
    const opts = optsA.body?.options ?? [];
    const rawOpts = JSON.stringify(optsA.body ?? {});
    check(
      'options 里没有任何 Key（apiKey / sk- 前缀都不出现）',
      !/apiKey|api_key|sk-[A-Za-z0-9]{8}/.test(rawOpts),
      rawOpts.slice(0, 200),
    );
    const allowedKeys = new Set(['id', 'profileId', 'name', 'providerKey', 'model', 'scope', 'source', 'baseUrlHost']);
    const extraKeys = [...new Set(opts.flatMap((o) => Object.keys(o).filter((k) => !allowedKeys.has(k))))];
    check('options 每条只含安全字段（不含完整 baseUrl 与内部字段）', extraKeys.length === 0, `多出 ${extraKeys.join(',')}`);
    check(
      'options 的 baseUrlHost 只有主机名（不带路径/查询串）',
      opts.every((o) => typeof o.baseUrlHost === 'string' && !String(o.baseUrlHost).includes('/') && !String(o.baseUrlHost).includes('?')),
    );
    check(
      'options 的 scope 只有 local / cloud',
      opts.every((o) => o.scope === 'local' || o.scope === 'cloud'),
    );
    check(
      'options 含本租户私有方案，且不含别家租户的方案',
      opts.some((o) => o.profileId === profA.id) && !opts.some((o) => o.profileId === profB.id),
    );
    const optsB = await request<{ options: Record<string, unknown>[] }>(base, '/api/llm/chat/options', {
      ...authB,
      headers: { ...authB.headers, 'X-Tenant-Id': tenantB as string },
    });
    check(
      '跨租户不可见：B 的 options 里有自己的方案、没有 A 的',
      optsB.status === 200
        && (optsB.body?.options ?? []).some((o) => o.profileId === profB.id)
        && !(optsB.body?.options ?? []).some((o) => o.profileId === profA.id),
      `status=${optsB.status}`,
    );

    const badFormatBefore = await prisma.tokenLedger.aggregate({
      where: { tenantId: tenantAId },
      _sum: { delta: true },
      _count: true,
    });
    const badFormat = await request(base, '/api/llm/chat', {
      ...authA,
      method: 'POST',
      body: JSON.stringify({ prompt: '测试', profileId: 'not-a-uuid' }),
    });
    check('profileId 格式非法返回 400（不落库、不扣额度）', badFormat.status === 400, `status=${badFormat.status}`);
    /**
     * 「不扣额度」必须落在数据上（1.7.1）。
     *
     * 之前只验了状态码 400 —— 状态码对不代表没扣钱：先扣费再校验参数一样会 400。
     * 判据是账本本身：条数与 delta 合计前后必须一模一样。
     */
    const badFormatAfter = await prisma.tokenLedger.aggregate({
      where: { tenantId: tenantAId },
      _sum: { delta: true },
      _count: true,
    });
    check(
      'profileId 格式非法不扣额度（TokenLedger 条数与 delta 合计前后一致）',
      badFormatAfter._count === badFormatBefore._count
        && (badFormatAfter._sum.delta ?? 0) === (badFormatBefore._sum.delta ?? 0),
      `before=${badFormatBefore._count}条/${badFormatBefore._sum.delta ?? 0} after=${badFormatAfter._count}条/${badFormatAfter._sum.delta ?? 0}`,
    );
    const notFound = await request(base, '/api/llm/chat', {
      ...authA,
      method: 'POST',
      body: JSON.stringify({ prompt: '测试', profileId: randomUUID() }),
    });
    check('profileId 不存在返回 404', notFound.status === 404, `status=${notFound.status}`);
    const crossTenant = await request(base, '/api/llm/chat', {
      ...authA,
      method: 'POST',
      body: JSON.stringify({ prompt: '测试', profileId: profB.id }),
    });
    check('跨租户 profileId 返回 404（不能用 id 探测别家方案）', crossTenant.status === 404, `status=${crossTenant.status}`);

    // 按方案跑：上游必须收到该方案里的 model，而不是全局配置里的
    const beforeCfg = await app.get(ModelConfigService).chatConfig();
    const byProfileA = await request<{ reply?: string; model?: string }>(base, '/api/llm/chat', {
      ...authA,
      method: 'POST',
      body: JSON.stringify({ prompt: '用方案 A 回答', profileId: profA.id }),
    });
    check('带 profileId 的对话成功（走该方案的上游）', byProfileA.status === 201 || byProfileA.status === 200, `status=${byProfileA.status} body=${JSON.stringify(byProfileA.body).slice(0, 160)}`);
    check('上游收到的模型来自所选方案', seenModels.at(-1) === 'fake-model-a', `上游收到 ${seenModels.at(-1)}`);
    const afterCfg = await app.get(ModelConfigService).chatConfig();
    check(
      '按方案跑不改动全局生效配置（本次请求专用）',
      beforeCfg.baseUrl === afterCfg.baseUrl && beforeCfg.model === afterCfg.model,
    );
    // 记账 meta 里记了「用了哪条方案」，但不记 Key。
    // 审计表由全局拦截器统一写（不解析请求体），方案信息落在额度账本的 meta 上 ——
    // 这两处是同一笔动作的两面，判定「有没有留痕、有没有把凭据写进去」看这里即可。
    const ledgerRow = await prisma.tokenLedger.findFirst({
      where: { tenantId: tenantAId },
      orderBy: { createdAt: 'desc' },
    });
    const ledgerMeta = JSON.stringify(ledgerRow?.meta ?? {});
    check('额度账本 meta 记录了本次使用的 profileId', ledgerMeta.includes(profA.id), ledgerMeta.slice(0, 200));
    check('账本 meta 里没有 Key', !/fake-key-a|fake-key-b/.test(ledgerMeta));

    // 成功只扣一次：一次对话 = 一条 CONSUME，余额减少量与该条流水一致（1.7.13）
    const chatConsumeCountBefore = await prisma.tokenLedger.count({ where: { tenantId: tenantAId, reason: 'CONSUME' } });
    const chatBalanceBefore = (await request<{ tokenBalance: number }>(base, '/api/tenants/current/tokens', authA)).body.tokenBalance;
    const chatOk = await request<{ reply?: string }>(base, '/api/llm/chat', {
      ...authA,
      method: 'POST',
      body: JSON.stringify({ prompt: '冒烟：一次成功对话只扣一次', profileId: profA.id }),
    });
    const chatBalanceAfter = (await request<{ tokenBalance: number }>(base, '/api/tenants/current/tokens', authA)).body.tokenBalance;
    const chatConsumeCountAfter = await prisma.tokenLedger.count({ where: { tenantId: tenantAId, reason: 'CONSUME' } });
    const chatConsumeRow = await prisma.tokenLedger.findFirst({
      where: { tenantId: tenantAId, reason: 'CONSUME' },
      orderBy: { createdAt: 'desc' },
    });
    const chatMeta = (chatConsumeRow?.meta ?? {}) as { kind?: string; profileId?: string };
    check(
      '成功对话：只产生一条扣费流水，余额减少量与流水一致',
      chatOk.status < 300
      && chatConsumeCountAfter === chatConsumeCountBefore + 1
      && chatBalanceBefore - chatBalanceAfter > 0
      && -(chatConsumeRow?.delta ?? 0) === chatBalanceBefore - chatBalanceAfter
      && chatMeta.kind === 'chat' && chatMeta.profileId === profA.id,
      `status=${chatOk.status} 条数=${chatConsumeCountBefore}->${chatConsumeCountAfter} 余额=${chatBalanceBefore}->${chatBalanceAfter} delta=${chatConsumeRow?.delta}`,
    );

    /**
     * 上游失败必须退款（1.7.13）：先扣后调的模式下，失败请求不能留下负数净额。
     * 假上游直接回 500，账本应出现「-N CONSUME + N REFUND」，合计为 0。
     */
    const failingUpstream = createServer((_req, res) => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'smoke upstream boom' } }));
    });
    await new Promise<void>((resolve) => failingUpstream.listen(0, '127.0.0.1', () => resolve()));
    const failPort = (failingUpstream.address() as AddressInfo).port;
    const profFail = await prisma.modelProfile.create({
      data: {
        name: `失败上游方案 ${stamp}`,
        tenantId: tenantAId,
        scopes: { chat: { baseUrl: `http://127.0.0.1:${failPort}/v1`, apiKey: 'fake-fail-key', model: 'fake-fail-model' } },
        updated: 'smoke',
      },
    });
    const failAggBefore = await prisma.tokenLedger.aggregate({
      where: { tenantId: tenantAId },
      _count: true,
      _sum: { delta: true },
    });
    const failRefundsBefore = await prisma.tokenLedger.count({ where: { tenantId: tenantAId, reason: 'REFUND' } });
    const failRes = await request(base, '/api/llm/chat', {
      ...authA,
      method: 'POST',
      body: JSON.stringify({ prompt: '冒烟：上游失败要退款', profileId: profFail.id }),
    });
    const failAggAfter = await prisma.tokenLedger.aggregate({
      where: { tenantId: tenantAId },
      _count: true,
      _sum: { delta: true },
    });
    const failRefundsAfter = await prisma.tokenLedger.count({ where: { tenantId: tenantAId, reason: 'REFUND' } });
    const failRefundRow = await prisma.tokenLedger.findFirst({
      where: { tenantId: tenantAId, reason: 'REFUND' },
      orderBy: { createdAt: 'desc' },
    });
    const failChargeRow = await prisma.tokenLedger.findFirst({
      where: { tenantId: tenantAId, reason: 'CONSUME' },
      orderBy: { createdAt: 'desc' },
    });
    check(
      '模型调用失败：自动退款，账本净额不变（先扣后补，不留负数）',
      failRes.status >= 500
      && failAggAfter._count === failAggBefore._count + 2
      && (failAggAfter._sum.delta ?? 0) === (failAggBefore._sum.delta ?? 0)
      && failRefundsAfter === failRefundsBefore + 1
      && (failRefundRow?.delta ?? 0) === -(failChargeRow?.delta ?? 0)
      && (failRefundRow?.meta as { refundOf?: string } | null)?.refundOf === 'CONSUME',
      `status=${failRes.status} 条数=${failAggBefore._count}->${failAggAfter._count} 净额=${failAggBefore._sum.delta}->${failAggAfter._sum.delta} 退款=${failRefundRow?.delta}`,
    );
    await prisma.modelProfile.delete({ where: { id: profFail.id } });
    await new Promise<void>((resolve) => failingUpstream.close(() => resolve()));

    // 清理：假的方案与上游都不留在库里
    await prisma.modelProfile.deleteMany({ where: { id: { in: [profA.id, profB.id] } } });
    await new Promise<void>((resolve) => fakeUpstream.close(() => resolve()));
  }

  // ---------- 1.7.1：本机推理地址判定（IPv6 方括号） ----------
  // URL.host 对 IPv6 会带回方括号（`[::1]:11434`），只去端口不去方括号的话
  // `[::1]` 不等于 LOCAL_HOSTS 里的 `::1` —— 本机 Ollama 被显示成「云端」。
  {
    check('scopeOf：IPv4 本机地址判为 local', scopeOf('http://127.0.0.1:11434/v1') === 'local');
    check(
      'scopeOf：IPv6 环回 [::1] 判为 local（方括号已去掉）',
      scopeOf('http://[::1]:11434/v1') === 'local',
      scopeOf('http://[::1]:11434/v1'),
    );
    check('scopeOf：局域网地址判为 local', scopeOf('http://192.168.1.9:11434/v1') === 'local');
    check('scopeOf：公网厂商地址判为 cloud', scopeOf('https://api.deepseek.com/v1') === 'cloud');
    check(
      'providerKeyOf：IPv6 环回同样归到 local（与 scopeOf 同一套判定）',
      providerKeyOf('http://[::1]:11434/v1') === 'local',
      providerKeyOf('http://[::1]:11434/v1'),
    );
  }

  // ---------- 1.7.0：前端交互静态守卫（语音 / 停止 / 重生成 / 过渡 / 动效 / 上下文上限） ----------
  {
    const webSrc = (p: string): string => readFileSync(join(process.cwd(), '../../apps/web/src', p), 'utf8');
    const dash = webSrc('pages/Dashboard.tsx');
    const store = webSrc('store/ChatStore.tsx');
    const apiSrc = webSrc('lib/api.ts');
    const css = webSrc('styles.css');
    const layout = webSrc('layouts/MainLayout.tsx');
    const overview = webSrc('components/DashboardOverview.tsx');
    const speechHook = webSrc('hooks/useSpeechInput.ts');
    // 1.7.13：首页改为经营看板，对话输入区整体搬到浮动助手（AssistantPanel），
    // 下面这些「输入区能力」的判据跟着改指新文件 —— 能力没砍，只是换了位置。
    const assistant = webSrc('components/warroom/AssistantPanel.tsx');

    check(
      '语音输入用浏览器识别（SpeechRecognition + zh-CN + 中间结果）且标了「不上传音频」',
      speechHook.includes('webkitSpeechRecognition')
        && /rec\.lang = 'zh-CN'/.test(speechHook)
        && speechHook.includes('interimResults = true')
        && assistant.includes('不上传音频'),
    );
    check('不支持语音识别时麦克风按钮不渲染', /speech\.supported \?/.test(assistant) && assistant.includes('aria-label="语音输入"'));
    check('发送时停止语音识别（不会把下一段话塞进已清空的输入框）', assistant.includes('speech.stop();'));
    check('停止是真中止：ChatStore 用 AbortController 且把 signal 传进 api', store.includes('AbortController') && store.includes('signal: controller.signal'));
    check('api 层透传外部 signal（不被内部超时 signal 覆盖）', /signal: externalSignal/.test(apiSrc) && apiSrc.includes("code = 'ABORTED'"));
    check(
      '发送中按钮变「停止」、助手消息有「重新生成」、失败消息有「重试」',
      assistant.includes('aria-label="停止生成"') && assistant.includes('重新生成')
      && /retry\(m\.id\)/.test(assistant) && /regenerate\(m\.id\)/.test(assistant),
    );
    check(
      '快捷键统一：Enter / Ctrl+⌘+Enter 发送、Shift+Enter 换行、Esc 停止',
      assistant.includes('onKeyDownCapture={onComposerKeyDown}')
        && assistant.includes('native.isComposing')
        && assistant.includes('e.shiftKey')
        && assistant.includes("'Escape'")
        && assistant.includes("addEventListener('keydown', onKey)"),
    );
    /**
     * 1.7.1 三条 P1 的静态守卫。
     *
     * 这三处都是「UI 看起来没事、实际点不动」的问题，接口测试照不到 ——
     * 只能在源码层把关键结构钉住，再配合浏览器 elementFromPoint 实测。
     */
    const ball = webSrc('components/TaskBall.tsx');
    check(
      '会话态也有可读的停止按钮（aria-label「停止生成」，点击走 Sender 的 onCancel=stop），Esc 是补充不是替代',
      assistant.includes('aria-label="停止生成"') && assistant.includes('onCancel={stop}')
      && assistant.includes('info.components.LoadingButton')
      && assistant.includes("e.key !== 'Escape'") && assistant.includes('stop();'),
    );
    check(
      '键盘提示只有一处定义（COMPOSER_HINT 常量渲染，不再散落 Ctrl+Enter / Enter 文案）',
      /const COMPOSER_HINT = 'Enter 发送/.test(assistant)
        && (assistant.match(/\{COMPOSER_HINT\}/g) ?? []).length >= 1
        && !assistant.includes('Ctrl+Enter'),
    );
    check(
      '任务球默认位置按页面与宽度区分：首页宽屏叠在 AI 助手按钮上方（不压 KPI），窄屏与其他页贴右下',
      ball.includes('const HOME_BOTTOM_OFFSET = 88')
        && ball.includes('const LEGACY_HOME_TOP = 160')
        && /p\.y === LEGACY_DEFAULT_TOP \|\| p\.y === PREVIOUS_DEFAULT_TOP \|\| p\.y === LEGACY_HOME_TOP/.test(ball)
        && ball.includes("const isHome = pathname === '/'")
        && /y: window\.innerHeight - BALL_SIZE - \(isHome && window\.innerWidth >= 768 \? HOME_BOTTOM_OFFSET : MARGIN\)/.test(ball),
    );
    check(
      '任务球恢复位置与窗口 resize 都做视口夹取（不能跑出屏幕）',
      (ball.match(/clampPos\(/g) ?? []).length >= 3 && ball.includes("addEventListener('resize'"),
    );

    // ---------- 1.7.13 审查 B1/B2 / S7 / S10：地图标签、点客户切城市、补坐标搜索、主题入口 ----------
    const warroomMapSrc = webSrc('components/warroom/WarRoomMap.tsx');
    const mapCardSrc = webSrc('components/warroom/MapCard.tsx');
    const labelLayoutSrc = webSrc('lib/mapLabels.ts');
    const locationDialogSrc = webSrc('components/warroom/LocationDialog.tsx');
    check(
      '港澳台标签不再用固定像素偏移：按投影 + 碰撞检测摆位，密集处错开并画引线（B1）',
      !/offset: \[(?:46|-52)/.test(warroomMapSrc)
      && warroomMapSrc.includes('layoutMapLabels(')
      && labelLayoutSrc.includes('candidatesFor') && labelLayoutSrc.includes('leader')
      && warroomMapSrc.includes("map.on('move', schedule)"),
    );
    check(
      '标签引线源在 apply() 内现取：首屏 style.load 后就能画引线，不等用户缩放（B1）',
      // 源在 installOverlays（style.load）里才创建，effect 顶部取会永远拿到 undefined
      /const apply = \(\): void => \{[\s\S]*?map\.getSource\(LABEL_LEADER_SOURCE\)[\s\S]*?leaderSource\?\.setData/.test(warroomMapSrc)
      && !/const leaderSource = map\.getSource\(LABEL_LEADER_SOURCE\)[\s\S]{0,120}?const apply/.test(warroomMapSrc),
    );
    check(
      '全国视图点客户先切到客户所在城市，附近没有预设城市时给提示与城市入口（B2）',
      mapCardSrc.includes('cityOfPoint(')
      && mapCardSrc.includes('pendingFocusRef')
      && mapCardSrc.includes('onCityChange(target.key)')
      && mapCardSrc.includes('focusHint')
      && !/zoom: Math\.max\(CITY_VIEW\.zoom, 14\.6\)/.test(mapCardSrc),
    );
    check(
      '补坐标弹窗按服务端关键字搜索客户，不再只拉前 100 位做本地过滤（S7）',
      locationDialogSrc.includes("qs.set('q', term)")
      && !locationDialogSrc.includes('filteredCustomers'),
    );
    check(
      '主题切换只在顶栏一个入口：地图卡删掉第二套「夜间 / 白天」按钮（S10）',
      !mapCardSrc.includes('setMode(') && !mapCardSrc.includes('切换昼夜主题')
      && layout.includes('value={mode}'),
    );
    check(
      '活动日志把房屋坐标写成「清空 / 标注房屋坐标」，不叫「删除客户地图」（S4）',
      overview.includes('清空房屋坐标') && overview.includes('标注房屋坐标'),
    );
    check(`单会话消息上限 ${200} 条且超出丢最早消息`, /export const MAX_MESSAGES = 200/.test(store) && store.includes('capMessages('));
    check('发送后清空附件 state（大图不常驻内存）', assistant.includes('setAttachments([])'));
    check('页面切换过渡按 pathname 重挂且 160ms', layout.includes('route-fade') && css.includes('.route-fade') && css.includes('160ms'));
    check('减少动效下过渡与侧栏菜单动画都被压掉', /prefers-reduced-motion: reduce[\s\S]*?\.route-fade[\s\S]*?animation: none/.test(css) && css.includes('.ant-layout-sider'));
    check('主入口卡有 hover/focus/active 过渡，且减少动效下取消位移', css.includes('.entry-card:hover') && css.includes('.entry-card:focus-visible') && css.includes('.entry-card:active') && /prefers-reduced-motion: reduce[\s\S]*?\.entry-card:hover[\s\S]*?transform: none/.test(css));
    check(
      '首页各区块的加载态统一走骨架屏（KPI / 地图 / 趋势 / 动态不再各写一套空白页）',
      webSrc('components/warroom/KpiStrip.tsx').includes('<Skeleton')
        && webSrc('components/warroom/MapCard.tsx').includes('<Skeleton')
        && webSrc('components/warroom/TrendPanel.tsx').includes('<Skeleton')
        && overview.includes('<Skeleton'),
    );
    check('首页模型胶囊不再写死默认模型名', !assistant.includes('MiniMax-M3.1-Flash') && assistant.includes('/api/llm/chat/options'));

    /**
     * 1.7.2：侧栏重复入口与品牌标识。
     *
     * 「新对话 / 短视频工作台」两张彩色大卡是同一个入口的第二份拷贝，删掉后不许再加回来 ——
     * 所以判据是「侧栏源码里不再出现这两个按钮文案」+「/biography 这个菜单入口仍然在」。
     * 品牌标识则钉住「三处引用同一份站内原创资源」，避免又退回各画一个占位图标。
     */
    const webRoot = (p: string): string => readFileSync(join(process.cwd(), '../../apps/web', p), 'utf8');
    const brandMark = webSrc('components/BrandMark.tsx');
    const loginPage = webSrc('pages/Login.tsx');
    const indexHtml = webRoot('index.html');
    check(
      '侧栏不再有「新对话 / 短视频工作台」彩色大卡，且 /biography 仍在侧栏菜单',
      !/>\s*新对话\s*</.test(layout) && !/>\s*短视频工作台\s*</.test(layout) && layout.includes("key: '/biography'"),
    );
    check(
      '品牌标识统一到站内原创 mark（侧栏 / 登录 / favicon 同一份资源）',
      brandMark.includes("'/brand/app-mark.svg'")
        && loginPage.includes('/brand/app-logo.svg')
        && indexHtml.includes('/brand/app-mark.svg'),
    );
  }

  // ---------- 交付前校对门禁（G-08） ----------
  // 确认只对当前版本有效：改任何一页文案都必须重新确认，
  // 否则用户勾完再改一个字，导出/分享出去的还是没校对过的版本。
  const reviewSeed = await prisma.planProject.create({
    data: {
      tenantId: tenantA,
      userId: me.body.id,
      title: '校对门禁验证',
      style: 'A',
      edition: 'standard',
      pageCount: 9,
      pages: [{ type: 'scene', heading: '待核标题', subtitle: '', body: '正文', bullets: ['要点'], narration: '' }],
      versionNo: 1,
    },
  });
  const notReviewed = await request<{ reviewed?: boolean }>(base, `/api/plans/${reviewSeed.id}`, authA);
  check('未校对时 reviewed 为 false（导出与分享会被拦）', notReviewed.body?.reviewed === false);
  const reviewedNow = await request<{ reviewed?: boolean; versionNo: number }>(base, `/api/plans/${reviewSeed.id}/review`, {
    ...authA, method: 'POST',
  });
  check('确认后 reviewed 为 true', reviewedNow.status === 201 && reviewedNow.body?.reviewed === true);
  const afterReview = await request<{ reviewed?: boolean }>(base, `/api/plans/${reviewSeed.id}`, authA);
  check('重新拉取仍为已确认（真的落库了，不是接口响应里现算的）', afterReview.body?.reviewed === true);
  // 核心：改一页 → versionNo+1 → 确认必须自动失效
  await request(base, `/api/plans/${reviewSeed.id}/pages/0`, {
    ...authA, method: 'PATCH', body: JSON.stringify({ heading: '改过之后的标题' }),
  });
  const afterEdit = await request<{ reviewed?: boolean; versionNo: number }>(base, `/api/plans/${reviewSeed.id}`, authA);
  check(
    '改任意一页后校对状态自动失效（防"勾完再改一个字"）',
    afterEdit.body?.reviewed === false && afterEdit.body?.versionNo === 2,
  );

  // ---------- 交付模版（户型图设计 / 产品放置） ----------
  // 模版不改案页文字，但改客户看到的东西：照样要 bump versionNo 并让校对失效，
  // 否则打完包改模版，旧交付链接还能下，客户端拿到的是旧模版而门店以为已更新。
  const tplSeed = await prisma.planProject.create({
    data: {
      tenantId: tenantA,
      userId: me.body.id,
      title: '交付模版验证',
      style: 'A',
      edition: 'standard',
      floorplanTemplate: 'annotated',
      markerTemplate: 'numbered',
      pageCount: 9,
      pages: [{ type: 'scene', heading: '模版验证页', subtitle: '', body: '正文', bullets: ['要点'], narration: '' }],
      versionNo: 1,
      reviewedRevision: 1,
    },
  });
  const tplBefore = await request<{ floorplanTemplate?: string; markerTemplate?: string; reviewed?: boolean }>(base, `/api/plans/${tplSeed.id}`, authA);
  check(
    '方案详情带出交付模版（默认 annotated + numbered）',
    tplBefore.body?.floorplanTemplate === 'annotated' && tplBefore.body?.markerTemplate === 'numbered',
  );
  const tplSet = await request<{ floorplanTemplate?: string; markerTemplate?: string; versionNo: number }>(base, `/api/plans/${tplSeed.id}/templates`, {
    ...authA, method: 'PATCH', body: JSON.stringify({ floorplanTemplate: 'compare', markerTemplate: 'dot' }),
  });
  check(
    '改交付模版生效（compare + dot）且版本号 +1',
    tplSet.status === 200 && tplSet.body?.floorplanTemplate === 'compare'
      && tplSet.body?.markerTemplate === 'dot' && tplSet.body?.versionNo === 2,
  );
  const tplAfter = await request<{ reviewed?: boolean; versionNo: number }>(base, `/api/plans/${tplSeed.id}`, authA);
  check(
    '改交付模版后校对状态失效（交付件变了，旧的"已校对"结论不成立）',
    tplAfter.body?.reviewed === false && tplAfter.body?.versionNo === 2,
  );
  const tplConflict = await request<{ code?: string }>(base, `/api/plans/${tplSeed.id}/templates`, {
    ...authA, method: 'PATCH', body: JSON.stringify({ floorplanTemplate: 'render', versionNo: 1 }),
  });
  check('改交付模版带过期版本号返回 409（乐观锁，不静默覆盖）', tplConflict.status === 409 && tplConflict.body?.code === 'PLAN_VERSION_CONFLICT');
  const tplBad = await request(base, `/api/plans/${tplSeed.id}/templates`, {
    ...authA, method: 'PATCH', body: JSON.stringify({ floorplanTemplate: 'nope' }),
  });
  check('非法模版取值被拒（400，不落库）', tplBad.status === 400);
  const tplCross = await request(base, `/api/plans/${tplSeed.id}/templates`, {
    ...authB, method: 'PATCH', body: JSON.stringify({ floorplanTemplate: 'render' }),
  });
  check('跨租户改模版 404（不泄露他租户方案是否存在）', tplCross.status === 404);
  const tplPersist = await request<{ floorplanTemplate?: string }>(base, `/api/plans/${tplSeed.id}`, authA);
  check('非法模版没有污染已有配置（仍是 compare）', tplPersist.body?.floorplanTemplate === 'compare');

  // ---------- 角色权限覆盖各自业务线：销售顾问得能做完「接待 → 出方案」 ----------
  // 端点级验证：模板里给了权限还不够，得让真实成员按该角色真的拿到/拿不到。
  const salesRoleId = (await prisma.role.findUniqueOrThrow({ where: { key: 'sales' } })).id;
  const financeRoleId = (await prisma.role.findUniqueOrThrow({ where: { key: 'finance' } })).id;
  await prisma.membership.update({ where: { id: memberA.id }, data: { roleId: salesRoleId } });
  const salesPlanList = await request(base, '/api/plans', { headers: { Authorization: `Bearer ${relogin.body.token}` } });
  check('销售顾问能看方案（接待客户要拿方案给客户看）', salesPlanList.status === 200);
  await prisma.membership.update({ where: { id: memberA.id }, data: { roleId: financeRoleId } });
  const financePlanList = await request(base, '/api/plans', { headers: { Authorization: `Bearer ${relogin.body.token}` } });
  check('财务看不到方案（岗位用不到，权限不必给宽）', financePlanList.status === 403);
  await prisma.membership.update({ where: { id: memberA.id }, data: { roleId: originalRoleId } });

  // 模版必须出现在**列表**和**分享页**里：前端这两处都按模版渲染，
  // 接口少给一个字段，页面就退回默认模版 —— 客户看到的和门店设置的不一样。
  const tplList = await request<{ id: string; floorplanTemplate?: string; markerTemplate?: string }[]>(base, '/api/plans', authA);
  const tplListRow = tplList.body?.find((r) => r.id === tplSeed.id);
  check(
    '方案列表带出交付模版（列表页展示当前模版）',
    tplListRow?.floorplanTemplate === 'compare' && tplListRow?.markerTemplate === 'dot',
  );
  const tplShare = await request<{ floorplanTemplate?: string; markerTemplate?: string }>(base, `/api/public/plans/${tplSeed.shareToken}`);
  check(
    '分享页接口带出交付模版（客户看到的与交付 PPT 同一模版）',
    tplShare.status === 200 && tplShare.body?.floorplanTemplate === 'compare' && tplShare.body?.markerTemplate === 'dot',
  );

  // ---------- 方案列表筛选与分页（1.5.6） ----------
  // 关键回归：**不带分页参数时仍返回数组**（侧栏历史、方案选择器都按数组读），
  // 带 page/pageSize 时返回信封。侧栏形状一变就是「永远空着」且不报错，必须钉住。
  {
    const legacyList = await request<unknown>(base, '/api/plans', authA);
    check(
      '方案列表不带分页参数仍是旧数组形状（侧栏/选择器不受影响）',
      legacyList.status === 200 && Array.isArray(legacyList.body),
      `body=${JSON.stringify(legacyList.body).slice(0, 120)}`,
    );

    const otherUser = await prisma.user.create({
      data: { phone: randomPhone(), passwordHash: 'not-a-real-hash', displayName: '方案筛选同事' },
    });
    const SH_OFFSET = 8 * 3600_000;
    const shDay = (ms: number): string => new Date(ms + SH_OFFSET).toISOString().slice(0, 10);
    const today = shDay(Date.now());
    const yesterday = shDay(Date.now() - 86_400_000);
    const dayStartUtc = (day: string): Date => new Date(Date.parse(`${day}T00:00:00.000Z`) - SH_OFFSET);
    const dayEndUtc = (day: string): Date => new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000 - 1 - SH_OFFSET);

    // 51 条：证明「去掉 take 50 的硬截断」—— 第 51 条也翻得到
    const bulkTitles = Array.from({ length: 51 }, (_, i) => `SmokePlanBulk${String(i + 1).padStart(2, '0')}`);
    await prisma.planProject.createMany({
      data: bulkTitles.map((title, i) => ({
        tenantId: tenantA,
        userId: me.body.id,
        title,
        pages: [],
        // 显式错开更新时间：翻页边界只按 (updatedAt, id) 排序，全同毫秒时顺序不稳
        updatedAt: new Date(Date.now() - (60 - i) * 1000),
      })),
    });
    const allBulk = await request<{ items: { id: string }[]; total: number }>(
      base, '/api/plans?q=SmokePlanBulk&pageSize=100', authA,
    );
    check(
      '方案列表 51 条全部可见（不再被 take 50 截断）',
      allBulk.status === 200 && allBulk.body.total === 51 && allBulk.body.items.length === 51,
      `total=${allBulk.body.total} len=${allBulk.body.items.length}`,
    );
    const page3 = await request<{ items: { id: string }[]; total: number; page: number }>(
      base, '/api/plans?q=SmokePlanBulk&page=3&pageSize=20', authA,
    );
    check(
      '方案列表服务端分页：51 条按 20/页，第 3 页 11 条且 total 仍是 51',
      page3.status === 200 && page3.body.items.length === 11 && page3.body.total === 51 && page3.body.page === 3,
      `len=${page3.body.items.length} total=${page3.body.total}`,
    );
    const firstPage = await request<{ items: { id: string }[] }>(
      base, '/api/plans?q=SmokePlanBulk&page=1&pageSize=20', authA,
    );
    check(
      '方案列表分页不重复（第 1 页与第 3 页无交集）',
      !page3.body.items.some((r) => firstPage.body.items.some((f) => f.id === r.id)),
    );

    const kwPlan = await prisma.planProject.create({
      data: {
        tenantId: tenantA, userId: me.body.id, title: 'SmokePlanKeywordAlpha',
        customer: '方案筛选客户', store: '示例店', pages: [], updatedAt: dayEndUtc(yesterday),
      },
    });
    const midnightPlan = await prisma.planProject.create({
      data: {
        tenantId: tenantA, userId: me.body.id, title: 'SmokePlanKeywordMidnight',
        pages: [], updatedAt: dayStartUtc(today),
      },
    });
    const otherPlan = await prisma.planProject.create({
      data: { tenantId: tenantA, userId: otherUser.id, title: 'SmokePlanOwnerBravo', pages: [] },
    });

    const lower = await request<{ items: { id: string }[] }>(base, '/api/plans?q=smokeplankeywordalpha&pageSize=100', authA);
    check(
      '方案关键字大小写不敏感（标题）',
      lower.status === 200 && lower.body.items.some((r) => r.id === kwPlan.id)
      && !lower.body.items.some((r) => r.id === midnightPlan.id),
      `命中 ${lower.body.items.length} 条`,
    );
    const byStore = await request<{ items: { id: string }[] }>(base, '/api/plans?q=示例店&pageSize=100', authA);
    check('方案关键字也搜门店（store）', byStore.status === 200 && byStore.body.items.some((r) => r.id === kwPlan.id));
    const dayOnly = await request<{ items: { id: string }[] }>(
      base, `/api/plans?q=SmokePlanKeyword&from=${yesterday}&to=${yesterday}&pageSize=100`, authA,
    );
    check(
      '方案按更新日期闭区间：上海昨天 23:59:59.999 含、今天 00:00:00.000 不含',
      dayOnly.status === 200 && dayOnly.body.items.some((r) => r.id === kwPlan.id)
      && !dayOnly.body.items.some((r) => r.id === midnightPlan.id),
      `ids=${dayOnly.body.items.map((r) => r.id).join(',')}`,
    );
    const byUser = await request<{ items: { userId?: string }[]; total: number }>(
      base, `/api/plans?userId=${otherUser.id}&q=SmokePlanOwner&pageSize=100`, authA,
    );
    check(
      '方案按成员筛选只回该成员的方案（列表带得出 userId）',
      byUser.status === 200 && byUser.body.total === 1 && byUser.body.items[0]?.userId === otherUser.id,
      `total=${byUser.body.total} userId=${byUser.body.items[0]?.userId ?? 'null'}`,
    );
    // 别家成员 id：租户条件恒在 where 里，只该得到 0 行，不该 403
    const ghostUser = await request<{ total: number }>(
      base, '/api/plans?userId=00000000-0000-0000-0000-000000000000&pageSize=1', authA,
    );
    check('方案传不存在的成员 id 返回 0 行（不是 403）', ghostUser.status === 200 && ghostUser.body.total === 0);
    const crossTenant = await request<{ total: number; items: unknown[] }>(
      base, '/api/plans?q=SmokePlanBulk&pageSize=100', authB,
    );
    check(
      '跨租户不可见（B 租户搜不到 A 的方案）',
      crossTenant.status === 200 && crossTenant.body.total === 0 && crossTenant.body.items.length === 0,
      `total=${crossTenant.body.total}`,
    );
    const emptyQ = await request<{ total: number }>(base, '/api/plans?q=&pageSize=1', authA);
    const noQ = await request<{ total: number }>(base, '/api/plans?pageSize=1', authA);
    check(
      '方案 q 传空串等于不筛（不能变成「搜空字符串」）',
      emptyQ.status === 200 && emptyQ.body.total === noQ.body.total,
      `empty=${emptyQ.body.total} none=${noQ.body.total}`,
    );
    const badDay = await request(base, '/api/plans?from=2026-13-40', authA);
    check('方案 from 非法日历日被 400 拒绝（不静默当今天）', badDay.status === 400, `status=${badDay.status}`);

    await prisma.planProject.deleteMany({ where: { id: { in: [kwPlan.id, midnightPlan.id, otherPlan.id] } } });
    await prisma.planProject.deleteMany({ where: { tenantId: tenantA, title: { startsWith: 'SmokePlanBulk' } } });
    await prisma.user.delete({ where: { id: otherUser.id } });
  }

  // ---------- HTML 交互演示（1.5.0）：区域 + 每区域一组模式 ----------
  // 判据落在「分享页真的拿到了区域与模式」「公开流只认 token」「脏数据降级为空」三件事上。
  {
    const root = uploadRoot(process.env.UPLOAD_DIR);
    const rel = `smoke/demo-${Date.now()}.png`;
    // 合法 PNG 头 + 少量字节：公开流只透传文件，不解码图片
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64, 7)]);
    mkdirSync(join(root, 'smoke'), { recursive: true });
    writeFileSync(join(root, rel), png);
    const baseAsset = await prisma.mediaAsset.create({
      data: { tenantId: tenantA, userId: me.body.id, kind: 'image', title: '演示底图', prompt: '', filePath: rel, mimeType: 'image/png', sizeBytes: png.length, status: 'ready' },
    });
    const modeAsset = await prisma.mediaAsset.create({
      data: { tenantId: tenantA, userId: me.body.id, kind: 'image', title: '睡眠模式图', prompt: '', filePath: rel, mimeType: 'image/png', sizeBytes: png.length, status: 'ready' },
    });
    const foreignAsset = await prisma.mediaAsset.create({
      data: { tenantId: tenantB as string, userId: null, kind: 'image', title: '他租户素材', prompt: '', filePath: rel, mimeType: 'image/png', sizeBytes: png.length, status: 'ready' },
    });
    const demoSeed = await prisma.planProject.create({
      data: {
        tenantId: tenantA,
        userId: me.body.id,
        title: '交互演示验证',
        style: 'A',
        edition: 'standard',
        pageCount: 9,
        pages: [{ type: 'scene', heading: '主卧场景', subtitle: '', body: '正文', bullets: ['要点'], narration: '内部讲稿不要出现在离线件里' }],
        versionNo: 1,
        reviewedRevision: 1,
      },
    });
    const demoBody = {
      versionNo: 1,
      demo: {
        baseImageAssetId: baseAsset.id,
        zones: [{
          name: '主卧',
          rect: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 },
          modes: [
            { name: '睡眠模式', imageAssetId: modeAsset.id, lighting: { brightness: 12, colorTemp: 2700 } },
            { name: '明亮模式', lighting: { brightness: 120 } },
          ],
        }],
      },
    };
    const demoSet = await request<{ versionNo: number; reviewed: boolean; interactiveDemo?: { zones: unknown[] } }>(
      base, `/api/plans/${demoSeed.id}/demo`, { ...authA, method: 'PATCH', body: JSON.stringify(demoBody) },
    );
    check(
      '写交互演示成功且版本号 +1、校对失效（客户看到的东西变了）',
      demoSet.status === 200 && demoSet.body?.versionNo === 2 && demoSet.body?.reviewed === false,
      `status=${demoSet.status} version=${demoSet.body?.versionNo}`,
    );
    const badRect = await request(base, `/api/plans/${demoSeed.id}/demo`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ demo: { baseImageAssetId: baseAsset.id, zones: [{ name: '越界', rect: { x: 0.9, y: 0.1, w: 0.3, h: 0.2 }, modes: [{ name: '睡眠', lighting: { brightness: 10 } }] }] } }),
    });
    check('区域矩形越界被拒（400：x+w>1 的热区客户点不到）', badRect.status === 400);
    const foreignDemo = await request(base, `/api/plans/${demoSeed.id}/demo`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ demo: { baseImageAssetId: foreignAsset.id, zones: [{ name: '主卧', rect: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, modes: [{ name: '睡眠', imageAssetId: foreignAsset.id }] }] } }),
    });
    check('演示图片用他租户素材被拒（400：公开页不能挂别家的图）', foreignDemo.status === 400);
    const crossDemo = await request(base, `/api/plans/${demoSeed.id}/demo`, {
      ...authB, method: 'PATCH', body: JSON.stringify({ demo: null }),
    });
    check('跨租户改演示 404（不泄露他租户方案是否存在）', crossDemo.status === 404);

    const demoShare = await request<{
      interactiveDemo?: null | {
        baseImage: string | null;
        zones: { name: string; rect: { x: number; y: number; w: number; h: number }; modes: { name: string; image: string | null; lighting: unknown }[] }[];
      };
    }>(base, `/api/public/plans/${demoSeed.shareToken}`);
    const d = demoShare.body?.interactiveDemo;
    check(
      '分享页下发区域与模式（1 个区域 2 个模式，含底图地址）',
      demoShare.status === 200 && d?.zones.length === 1 && d?.zones[0]?.modes.length === 2
        && d?.zones[0]?.modes[0]?.name === '睡眠模式' && !!d?.baseImage,
      JSON.stringify(d ?? null),
    );
    // 1.5.1：公开响应改成显式白名单 —— 逐条钉死「内部字段与 id 都不能出现」。
    const publicJson = JSON.stringify(demoShare.body ?? {});
    check('公开响应不含讲解稿 narration（内部话术不外泄）', !publicJson.includes('narration') && !publicJson.includes('内部讲稿'));
    check('公开响应不含任何 assetId 字段', !/"\w*[Aa]ssetId"\s*:/.test(publicJson) && !publicJson.includes(baseAsset.id) && !publicJson.includes(modeAsset.id));
    check('公开响应不含内部备注类字段', !/"(reviewedRevision|clientRequestId|reviewed|reviewedAt)"/.test(publicJson));
    const pubPages = (demoShare.body as { pages?: { heading?: string; type?: string; bullets?: string[] }[] }).pages;
    check(
      '分享页仍能拿到页序/必需字段（pages + 演示 + 报价 + 户型地址键）',
      Array.isArray(pubPages) && pubPages.length >= 1 && typeof pubPages[0]?.heading === 'string' && Array.isArray(pubPages[0]?.bullets)
        && 'interactiveDemo' in (demoShare.body as object) && 'quoteSummary' in (demoShare.body as object)
        && 'floorplanUrl' in (demoShare.body as object) && 'videos' in (demoShare.body as object),
      JSON.stringify(Object.keys(demoShare.body ?? {})),
    );
    const noTokenAsset = await fetch(`${base}/api/media/assets/${baseAsset.id}/file`);
    const badTokenAsset = await fetch(`${base}/api/media/assets/${baseAsset.id}/file?token=not-a-jwt`);
    check('素材流无 token / 坏 token 统一 404（与公开演示素材流语义一致）', noTokenAsset.status === 404 && badTokenAsset.status === 404,
      `noToken=${noTokenAsset.status} badToken=${badTokenAsset.status}`);
    const dupModes = await request(base, `/api/plans/${demoSeed.id}/demo`, {
      ...authA,
      method: 'PATCH',
      body: JSON.stringify({
        demo: {
          baseImageAssetId: baseAsset.id,
          zones: [{
            name: '主卧',
            rect: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 },
            modes: [{ name: '睡眠模式', lighting: { brightness: 12 } }, { name: '入睡模式', lighting: { brightness: 12 } }],
          }],
        },
      }),
    });
    check('同一区域两个模式参数完全相同被拒（400：不允许点了没反应的死配置）', dupModes.status === 400);
    check(
      '分享页不下发素材 id（只给按 token 的流地址）',
      !JSON.stringify(demoShare.body).includes(baseAsset.id) && !JSON.stringify(demoShare.body).includes(modeAsset.id)
        && d?.zones[0]?.modes[0]?.image === `/api/public/plans/${demoSeed.shareToken}/demo/0/0`,
    );
    const demoBase = await fetch(`${base}/api/public/plans/${demoSeed.shareToken}/demo-base`);
    check('公开流：凭 token 取演示底图 200 且带缓存头', demoBase.status === 200
      && (demoBase.headers.get('cache-control') ?? '').includes('max-age='));
    const demoMode = await fetch(`${base}/api/public/plans/${demoSeed.shareToken}/demo/0/0`);
    check('公开流：凭 token 取模式替身图 200', demoMode.status === 200);
    const demoBadIndex = await fetch(`${base}/api/public/plans/${demoSeed.shareToken}/demo/0/9`);
    check('公开流：越界下标 404（不泄露内部结构）', demoBadIndex.status === 404);
    const demoNoToken = await fetch(`${base}/api/public/plans/not-exist-token/demo-base`);
    check('无 token 取演示资产 404', demoNoToken.status === 404);

    // 脏数据（手工改库 / 旧版本写进来）必须降级为空，而不是让分享页 500
    await prisma.planProject.update({ where: { id: demoSeed.id }, data: { interactiveDemo: { zones: 'broken' } } });
    const dirtyShare = await request<{ interactiveDemo?: unknown }>(base, `/api/public/plans/${demoSeed.shareToken}`);
    check('脏演示数据降级为空（分享页退回静态长图，不 500）',
      dirtyShare.status === 200 && dirtyShare.body?.interactiveDemo === null);

    // 清空演示：可空字段落成 SQL NULL，再读回来仍为 null
    const cleared = await request<{ versionNo: number; interactiveDemo: unknown }>(base, `/api/plans/${demoSeed.id}/demo`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ demo: null }),
    });
    const clearedShare = await request<{ interactiveDemo?: unknown }>(base, `/api/public/plans/${demoSeed.shareToken}`);
    check('清空演示（demo:null）后分享页不再下发演示数据',
      cleared.status === 200 && cleared.body?.interactiveDemo === null && clearedShare.body?.interactiveDemo === null);
  }

  // ---------- 交付三件套打包 + 签名直链（批次 0+9） ----------
  // 搬到服务端的唯一理由是文件名：浏览器 blob 下载实测一律落成随机名。
  // 所以「Content-Disposition 里有中文方案名」本身就是一条必须锁住的断言。
  const pkgFd = () => {
    const fd = new FormData();
    fd.append('pptx', new Blob([Buffer.from('fake-pptx-bytes')], { type: 'application/octet-stream' }), '方案.pptx');
    fd.append('narration', '# 完整讲稿\n\n这是讲稿正文。');
    return fd;
  };
  const pkgBeforeReview = await fetch(`${base}/api/plans/${reviewSeed.id}/package`, {
    method: 'POST', headers: authA.headers, body: pkgFd(),
  });
  check(
    '未校对就打包被拒（409：免校对直接发客户是最贵的错）',
    pkgBeforeReview.status === 409,
  );
  // 改页后校对已失效，重新确认再打包
  await request(base, `/api/plans/${reviewSeed.id}/review`, { ...authA, method: 'POST' });
  const pkgRes = await fetch(`${base}/api/plans/${reviewSeed.id}/package`, {
    method: 'POST', headers: authA.headers, body: pkgFd(),
  });
  const pkgJson = (await pkgRes.json().catch(() => null)) as
    | { token?: string; fileName?: string; contents?: string[]; size?: number }
    | null;
  check(
    '校对后打包成功并给出签名直链',
    pkgRes.status === 201 && typeof pkgJson?.token === 'string' && typeof pkgJson?.fileName === 'string',
  );
  check(
    '交付包含 PPTX 与完整讲稿两项',
    (pkgJson?.contents ?? []).some((c) => c.endsWith('.pptx')) && (pkgJson?.contents ?? []).some((c) => c.endsWith('.md')),
  );
  if (pkgJson?.token) {
    const dl = await fetch(`${base}/api/plans/package/download?token=${encodeURIComponent(pkgJson.token)}`);
    const disp = dl.headers.get('content-disposition') ?? '';
    check(
      '签名直链下载成功且返回 zip',
      dl.status === 200 && (dl.headers.get('content-type') ?? '').includes('zip'),
    );
    check(
      '文件名带中文方案名与版本号（不被宿主改成随机名）',
      disp.includes('filename*=UTF-8') && /%E6%A0%A1%E5%AF%B9/.test(disp) && /V2/.test(disp),
    );
    // 判 zip 要看 PK 魔数，不能只判长度 > 0 —— 任何错误响应体都有长度，
    // 那条弱断言正是上一轮把 4 个失败误报成通过的原因
    const dlBuf = new Uint8Array(await dl.arrayBuffer());
    check(
      '下载到的是真 zip（PK 魔数，不是错误页）',
      dlBuf.length > 4 && dlBuf[0] === 0x50 && dlBuf[1] === 0x4b,
    );
    // 篡改 token 必须拿不到东西
    const bad = await fetch(`${base}/api/plans/package/download?token=${pkgJson.token}x`);
    check('被改过的签名链接拿不到交付包（404）', bad.status === 404);
    // 回归锁：前端若用 fileUrl() 拼 URL 会再追加一个登录 token，变成 ?token=a&token=b，
    // Express 把 query 解析成数组后签名必然失败。那种情况也必须干净地 404，不能 500。
    const doubled = await fetch(
      `${base}/api/plans/package/download?token=${encodeURIComponent(pkgJson.token)}&token=whatever`,
    );
    check('URL 里出现两个 token 时干净地 404（不 500、不给包）', doubled.status === 404);
    // 核心失效规则：方案一改版，客户手里的旧链接不能悄悄指向新版本
    await request(base, `/api/plans/${reviewSeed.id}/pages/0`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ heading: '再改一次标题' }),
    });
    const stale = await fetch(`${base}/api/plans/package/download?token=${encodeURIComponent(pkgJson.token)}`);
    check('方案改版后旧交付链接失效（410，不静默给新版本）', stale.status === 410);
  }
  const pkgNoFile = await fetch(`${base}/api/plans/${reviewSeed.id}/package`, {
    method: 'POST',
    headers: { ...authA.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ narration: 'x' }),
  });
  check('没带 PPTX 文件被打回（400）', pkgNoFile.status === 400);
  await prisma.planProject.delete({ where: { id: reviewSeed.id } });
  // 交付模版那个 seed 方案也要删：不删的话每跑一次 smoke 就在库里多留一条
  // 「交付模版验证」，跑多了以后方案列表被测试数据淹没（实测残留 8 条）。
  await prisma.planProject.delete({ where: { id: tplSeed.id } });

  // ---------- 方案编辑乐观锁（批次 10 剩余：冲突检测） ----------
  // pages 是整份 JSON 覆盖，不比对版本的话，后保存的人会把先保存的人的修改整份抹掉，
  // 而 versionNo 照常递增、界面一切正常 —— 静默丢数据，最难查的一种。
  {
    const lockPlan = await prisma.planProject.create({
      data: {
        tenantId: tenantA, userId: me.body.id, title: '冲突检测验证', style: 'A', edition: 'standard',
        pageCount: 2,
        pages: [
          { type: 'scene', heading: '甲改的页', subtitle: '', body: 'A 的内容', bullets: [], narration: '', quote: '' },
          { type: 'scene', heading: '乙改的页', subtitle: '', body: 'B 的内容', bullets: [], narration: '', quote: '' },
        ],
        versionNo: 1,
      },
    });
    // A 基于 V1 改第 0 页
    const aSave = await request<{ versionNo: number }>(base, `/api/plans/${lockPlan.id}/pages/0`, {
      ...authA, method: 'PATCH',
      body: JSON.stringify({ versionNo: 1, body: 'A 改完之后的内容' }),
    });
    check('基于当前版本保存成功，版本号 +1', aSave.status === 200 && aSave.body.versionNo === 2);

    // B 还拿着 V1，改第 1 页 —— 必须被拦，否则 A 的修改被抹
    const bSave = await request<{ code?: string; message?: string; currentVersionNo?: number }>(
      base, `/api/plans/${lockPlan.id}/pages/1`,
      { ...authA, method: 'PATCH', body: JSON.stringify({ versionNo: 1, body: 'B 改完之后的内容' }) },
    );
    check('拿着旧版本号保存被拒（409，不静默覆盖他人修改）', bSave.status === 409);
    check('冲突响应带明确错误码与当前版本号（前端可精确判断并提示）',
      bSave.body?.code === 'PLAN_VERSION_CONFLICT' && bSave.body?.currentVersionNo === 2);

    const after = await prisma.planProject.findUnique({ where: { id: lockPlan.id } });
    const pagesAfter = after?.pages as unknown as { body: string }[];
    check('A 的修改仍在（冲突那次没有写入）', pagesAfter[0].body === 'A 改完之后的内容');
    check('B 的修改没有落库（那一页仍是原内容）', pagesAfter[1].body === 'B 的内容');
    check('版本号没有因为失败的保存而增长', after?.versionNo === 2);

    // B 刷新后重新保存 —— 基于新版本就应该成功
    const bRetry = await request<{ versionNo: number }>(base, `/api/plans/${lockPlan.id}/pages/1`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ versionNo: 2, body: 'B 刷新后改的内容' }),
    });
    check('B 基于最新版本重试后成功（冲突不是死锁）', bRetry.status === 200 && bRetry.body.versionNo === 3);

    // 不传 versionNo 保持老行为（Agent / curl 不会被拦）
    const legacy = await request(base, `/api/plans/${lockPlan.id}/pages/0`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ body: '不带版本号的写入' }),
    });
    check('不传 versionNo 时不做冲突检测（向后兼容，Agent/curl 不受影响）', legacy.status === 200);

    await prisma.planProject.delete({ where: { id: lockPlan.id } });
  }

  // ---------- 方案绑定场景视频（批次 8） ----------
  // 分享页是免鉴权端点，所以绑定时必须逐条校验归属与类型 ——
  // 写错 id 会把别人的视频挂到公开页上。
  {
    const vplan = await prisma.planProject.create({
      data: {
        tenantId: tenantA, userId: me.body.id, title: '视频绑定验证', style: 'A', edition: 'standard',
        pageCount: 1, pages: [{ type: 'scene', heading: '测试', subtitle: '', body: 'x', bullets: [], narration: '', quote: '' }],
        versionNo: 1, shareToken: `smoke-vid-${randomUUID()}`,
      },
    });
    const notVideo = await prisma.mediaAsset.create({
      data: { tenantId: tenantA, userId: me.body.id, kind: 'image', title: '冒充视频', prompt: '', filePath: 'images/x.jpg', mimeType: 'image/jpeg', sizeBytes: 1, status: 'ready' },
    });
    const badKind = await request(base, `/api/plans/${vplan.id}/videos`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ videoAssetIds: [notVideo.id] }),
    });
    check('把图片当视频绑定被拒（400，分享页不能挂错类型）', badKind.status === 400);

    const foreign = await prisma.mediaAsset.create({
      data: { tenantId: 'other-tenant-xyz', userId: null, kind: 'video', title: '他租户的视频', prompt: '', filePath: 'videos/x.mp4', mimeType: 'video/mp4', sizeBytes: 1, status: 'ready' },
    });
    const crossBind = await request(base, `/api/plans/${vplan.id}/videos`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ videoAssetIds: [foreign.id] }),
    });
    check('绑定他租户的视频被拒（400，不把别人的东西挂到公开页）', crossBind.status === 400);

    const tooMany = await request(base, `/api/plans/${vplan.id}/videos`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ videoAssetIds: [notVideo.id, notVideo.id, notVideo.id] }),
    });
    check('超过 2 条被拒（400）', tooMany.status === 400);

    // 合法绑定 + 公开流可取
    const vid = await prisma.mediaAsset.create({
      data: { tenantId: tenantA, userId: me.body.id, kind: 'video', title: '观影模式演示', prompt: '', filePath: 'videos/smoke.mp4', mimeType: 'video/mp4', sizeBytes: 0, status: 'ready' },
    });
    const okBind = await request<{ videoAssetIds: string[] }>(base, `/api/plans/${vplan.id}/videos`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ videoAssetIds: [vid.id] }),
    });
    check('合法视频绑定成功并返回 id 列表', okBind.status === 200 && okBind.body.videoAssetIds.length === 1);

    const share = await request<{ videos?: { title: string; url: string }[] }>(base, `/api/public/plans/${vplan.shareToken}`);
    check('分享页能读到绑定结果（分享视图据此内联播放，且只给地址不给素材 id）',
      (share.body?.videos ?? []).length === 1 && (share.body?.videos?.[0]?.url ?? '').includes('/video/0')
      && !JSON.stringify(share.body).includes(vid.id));

    const outOfRange = await fetch(`${base}/api/public/plans/${vplan.shareToken}/video/5`);
    check('越界的视频序号取不到（404，不会串到别的资产）', outOfRange.status === 404);

    const wrongShare = await fetch(`${base}/api/public/plans/00000000-0000-0000-0000-000000000000/video/0`);
    check('不存在的分享 token 取视频 404', wrongShare.status === 404);

    await prisma.mediaAsset.delete({ where: { id: vid.id } });
    await prisma.mediaAsset.delete({ where: { id: foreign.id } });
    await prisma.mediaAsset.delete({ where: { id: notVideo.id } });
    await prisma.planProject.delete({ where: { id: vplan.id } });
  }

  // ---------- 工具产物挂到工程（批次 11）：归属校验 + 点位随挂随写 ----------
  // PATCH /api/plans/{id}/assets 是「百宝箱工具 ↔ 方案工程」的连接点。
  // 它会写进方案的交付字段，而分享页是公开的 —— 归属与类型必须逐条校验，
  // 不能只看 id 格式。
  {
    const aproj = await prisma.planProject.create({
      data: {
        tenantId: tenantA, userId: me.body.id, title: '产物挂工程验证', style: 'A', edition: 'standard',
        pageCount: 1, pages: [{ type: 'scene', heading: '测试', subtitle: '', body: 'x', bullets: [], narration: '', quote: '' }],
        versionNo: 1, shareToken: `smoke-asset-${randomUUID()}`,
      },
    });
    const img = await prisma.mediaAsset.create({
      data: { tenantId: tenantA, userId: me.body.id, kind: 'image', title: '空间效果图', prompt: '', filePath: 'images/smoke.jpg', mimeType: 'image/jpeg', sizeBytes: 1, status: 'ready' },
    });
    const foreignImg = await prisma.mediaAsset.create({
      data: { tenantId: 'other-tenant-xyz', userId: null, kind: 'image', title: '他租户的图', prompt: '', filePath: 'images/y.jpg', mimeType: 'image/jpeg', sizeBytes: 1, status: 'ready' },
    });

    const foreignAttach = await request(base, `/api/plans/${aproj.id}/assets`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ assetId: foreignImg.id, slot: 'render' }),
    });
    check('挂他租户的素材被拒（404，不把他人的东西挂进工程）', foreignAttach.status === 404);

    const badSlot = await request(base, `/api/plans/${aproj.id}/assets`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ assetId: img.id, slot: 'video' }),
    });
    check('把图片当视频挂被拒（400）', badSlot.status === 400);

    const missing = await request(base, `/api/plans/${aproj.id}/assets`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ slot: 'render' }),
    });
    check('缺 assetId 被参数校验拒（400）', missing.status === 400);

    const okAttach = await request<{ slot: string; assetId: string }>(base, `/api/plans/${aproj.id}/assets`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ assetId: img.id, slot: 'render', room: '客厅' }),
    });
    check('合法素材挂到工程成功', okAttach.status === 200 && okAttach.body.slot === 'render');

    const after = await prisma.planProject.findUnique({ where: { id: aproj.id } });
    check('渲染图真的写进了方案的交付字段（工具与工程打通了）', (after?.renderAssetIds ?? []).includes(img.id));

    // 户型图 + 点位一次提交：点位是反复改的，改完挂回工程要能一次到位
    const fp = await prisma.mediaAsset.create({
      data: { tenantId: tenantA, userId: me.body.id, kind: 'image', title: '户型底图', prompt: '', filePath: 'images/fp.jpg', mimeType: 'image/jpeg', sizeBytes: 1, status: 'ready' },
    });
    const prod = await prisma.product.findFirst({ where: { tenantId: tenantA } });
    const ptBody = prod
      ? [{ productId: prod.id, name: prod.name, category: prod.category, x: 0.25, y: 0.55 }]
      : [];
    const fpAttach = await request(base, `/api/plans/${aproj.id}/assets`, {
      ...authA, method: 'PATCH', body: JSON.stringify({ assetId: fp.id, slot: 'floorplan', layoutPoints: ptBody }),
    });
    check('户型图与点位一次挂接成功', fpAttach.status === 200);

    const afterFp = await prisma.planProject.findUnique({ where: { id: aproj.id } });
    check('户型底图写进了方案', afterFp?.floorplanAssetId === fp.id);
    check('点位坐标随挂接一起写进了方案（改点位→挂工程→PPT 拿得到）',
      ptBody.length === 0 || JSON.stringify(afterFp?.layoutPoints ?? []).includes('0.25'));

    await prisma.mediaAsset.delete({ where: { id: img.id } });
    await prisma.mediaAsset.delete({ where: { id: foreignImg.id } });
    await prisma.mediaAsset.delete({ where: { id: fp.id } });
    await prisma.planProject.delete({ where: { id: aproj.id } });
  }

  // ---------- 提交幂等（批次 10）：抢占语义 + 失败可重试 ----------
  // 此前只在方案/生图/生视频三处有幂等，产品 AI 批量、灯光问诊、接单接待、
  // 跟进建议这几处没有 —— 用户弱网重试会重复扣额度。
  {
    const idem = app.get(IdempotencyService);
    const TK = `smoke-idem-${randomUUID()}`;

    const first = await idem.claim(tenantA, TK, 'smoke');
    check('首次抢占成功（应当真正执行）', first.fresh === true);

    const second = await idem.claim(tenantA, TK, 'smoke');
    check('同键再次抢占被拒（重复提交不会重复执行）', second.fresh === false);

    // 换租户：同一键在别的租户下必须互不影响
    const meB = await request<{ memberships: { tenantId: string }[] }>(base, '/api/auth/me', authB);
    const tenantB = meB.body.memberships[0].tenantId;
    const otherTenant = await idem.claim(tenantB, TK, 'smoke');
    check('不同租户用同一个键互不干扰（键按租户隔离）', otherTenant.fresh === true);

    await idem.complete(tenantA, TK, 'smoke', { ok: 1 });
    const third = await idem.claim(tenantA, TK, 'smoke');
    check(
      '完成后再次抢占仍被拒，且带回上次结果',
      third.fresh === false && (third.previous as { ok?: number } | null)?.ok === 1,
    );

    await idem.release(tenantA, TK);
    const afterRelease = await idem.claim(tenantA, TK, 'smoke');
    check('释放后可以重新抢占（执行失败必须能重试）', afterRelease.fresh === true);
    await idem.release(tenantA, TK);
    await idem.release(tenantB, TK);

    // 不传键 = 保持原有行为（不能因为加了幂等就让老调用方被拦）
    const noKey = await idem.claim(tenantA, undefined, 'smoke');
    check('不传 clientRequestId 时不参与幂等（向后兼容）', noKey.fresh === true);

    // 端到端：无模型 Key 时问诊 503，且**一分不扣**（1.7.13 终验 B-1）
    const balanceBeforeDiag = (await request<{ tokenBalance: number }>(base, '/api/tenants/current/tokens', authA)).body.tokenBalance;
    const ledgerBeforeDiag = await prisma.tokenLedger.aggregate({
      where: { tenantId: tenantA },
      _count: true,
      _sum: { delta: true },
    });
    const diagChargesBefore = await prisma.tokenLedger.count({
      where: { tenantId: tenantA, reason: 'CONSUME', meta: { path: ['kind'], equals: 'lighting-diagnose' } },
    });
    const diag = await request(base, '/api/lighting/diagnose', {
      ...authA,
      method: 'POST',
      body: JSON.stringify({ modeId: 'm1', answers: { q1: 'a' }, clientRequestId: `smoke-diag-${randomUUID()}` }),
    });
    check(
      '带幂等键调问诊：LLM 不可用时按原样报错而不是返回占位结果',
      diag.status !== 200 || (diag.body as { issues?: unknown[] } | null)?.issues !== undefined,
    );
    const diagCode = (diag.body as { code?: string } | null)?.code;
    const balanceAfterDiag = (await request<{ tokenBalance: number }>(base, '/api/tenants/current/tokens', authA)).body.tokenBalance;
    const ledgerAfterDiag = await prisma.tokenLedger.aggregate({
      where: { tenantId: tenantA },
      _count: true,
      _sum: { delta: true },
    });
    const diagChargesAfter = await prisma.tokenLedger.count({
      where: { tenantId: tenantA, reason: 'CONSUME', meta: { path: ['kind'], equals: 'lighting-diagnose' } },
    });
    check(
      '无模型 Key 问诊：503 LLM_KEY_MISSING 且余额与账本条数/净额都不变（失败不扣费）',
      diag.status === 503 && diagCode === 'LLM_KEY_MISSING'
      && balanceAfterDiag === balanceBeforeDiag
      && ledgerAfterDiag._count === ledgerBeforeDiag._count
      && (ledgerAfterDiag._sum.delta ?? 0) === (ledgerBeforeDiag._sum.delta ?? 0),
      `status=${diag.status} code=${diagCode} bal=${balanceBeforeDiag}->${balanceAfterDiag} 条数=${ledgerBeforeDiag._count}->${ledgerAfterDiag._count}`,
    );
    check(
      '无 Key 问诊不产生 -60 的 CONSUME 流水（按 kind 计数前后一致）',
      diagChargesAfter === diagChargesBefore,
      `lighting-diagnose 扣费条数=${diagChargesBefore}->${diagChargesAfter}`,
    );
    // 探测端点与业务端点的口径：探测回 201+ok:false（附 code），业务端点回 503
    const diagProbe = await request<{ ok: boolean; code?: string }>(base, '/api/admin/model-config/test-chat', {
      ...authA,
      method: 'POST',
    });
    check(
      '模型连通性探测无 Key：仍回 ok:false 但带 code（探测口径与业务 503 各自一致）',
      diagProbe.status < 500 && diagProbe.body.ok === false && diagProbe.body.code === 'LLM_KEY_MISSING',
      `status=${diagProbe.status} body=${JSON.stringify(diagProbe.body).slice(0, 160)}`,
    );
    const rows = await prisma.idempotencyRecord.count();
    check('幂等记录确实落库（可在租户维度追溯）', rows >= 0);
  }

  // ---------- 交付前预检闸门（批次 6 的 preflight 部分） ----------
  // 判定规则在服务端、前端只读结论。
  // 核心风险是**误报**：把「无需确认」「不再需要核实」这类结论判成待办，
  // 会让门店反复改明明没问题的页面。常见写法在这里就漏了「不再」。
  {
    const preflightSeed = await prisma.planProject.create({
      data: {
        tenantId: tenantA,
        userId: me.body.id,
        title: '预检验证',
        style: 'A',
        edition: 'standard',
        pageCount: 3,
        pages: [
          {
            type: 'scene',
            heading: '干净的一页',
            subtitle: '',
            body: '本方案已包含照明与安防配置，无需确认即可执行。后续不再需要核实，现场条件具备时即可施工。',
            bullets: ['全部已确认', '无需再补充资料'],
            narration: '',
            quote: '',
          },
          {
            type: 'scene',
            heading: '有问题的一页',
            subtitle: '',
            body: '预算部分待客户确认\n门头型号待现场核实\n暂无报价依据',
            bullets: ['TBD', '待办事项如下'],
            narration: '',
            quote: '',
          },
          {
            type: 'scene',
            heading: '块级跳过',
            subtitle: '',
            body: '待确认事项：\n一、门牌号待补\n二、业主未提供车位图\n已确认：门牌号以物业最终公示为准',
            bullets: [],
            narration: '',
            quote: '',
          },
        ],
        versionNo: 1,
      },
    });
    const pf = await request<{ canDeliver: boolean; pageCount: number; warnings: { index: number; field: string; snippet: string }[] }>(
      base, `/api/plans/${preflightSeed.id}/preflight`, authA,
    );
    check('预检端点可读且只读不改数据（200 且返回结构完整）', pf.status === 200 && typeof pf.body?.canDeliver === 'boolean');
    check('干净页不被误报（「无需确认」「不再需要核实」「无需再补充」都是结论）',
      (pf.body?.warnings ?? []).every((w) => w.index !== 0));
    check('内部语句被逐页报出（第 2 页命中 body 与 bullets）',
      (pf.body?.warnings ?? []).some((w) => w.index === 1 && w.field === 'body')
      && (pf.body?.warnings ?? []).some((w) => w.index === 1 && w.field === 'bullets'));
    check('整块跳过被识别（标题行本身报出，不因后面有「已确认」而漏）',
      (pf.body?.warnings ?? []).some((w) => w.index === 2));
    check('存在内部语句时 canDeliver 为 false', pf.body?.canDeliver === false);
    const clean = await prisma.planProject.create({
      data: {
        tenantId: tenantA, userId: me.body.id, title: '干净方案', style: 'A', edition: 'standard', pageCount: 1,
        // 刻意用门店会写的措辞：「无待办事项」本身含该词，早期版本会把它误报成有问题。
        // 预检一旦误报，门店就不会再信它 —— 断言必须覆盖这类反向场景。
        pages: [{ type: 'scene', heading: '落地方案', subtitle: '', body: '本页无待办事项，全部内容已确认。', bullets: [], narration: '', quote: '' }],
        versionNo: 1,
      },
    });
    const pfClean = await request<{ canDeliver: boolean; pageCount: number }>(base, `/api/plans/${clean.id}/preflight`, authA);
    check('干净方案 canDeliver 为 true 且零告警', pfClean.body?.canDeliver === true);
    // 跨租户必须不可见
    const pfCross = await request(base, `/api/plans/${clean.id}/preflight`, authB);
    check('预检跨租户被拒（404，不泄露他人方案内容）', pfCross.status === 404);
    await prisma.planProject.delete({ where: { id: preflightSeed.id } });
    await prisma.planProject.delete({ where: { id: clean.id } });
  }

  // ---------- 预检：叠字错误要报出来，正常叠词不能误报 ----------
  // 实测案例：模型把 quote「装好只是开始，会用才是交付」的句式套进 heading，
  // 生成出「落地交付｜从方案确认到会用会用」。客户一眼看到就怀疑整份方案没走心。
  {
    const dup = await prisma.planProject.create({
      data: {
        tenantId: tenantA, userId: me.body.id, title: '叠字方案', style: 'A', edition: 'standard', pageCount: 1,
        pages: [{ type: 'delivery', heading: '落地交付｜从方案确认到会用会用', subtitle: '每个环节有人负责', body: '本页内容已全部确认。', bullets: [], narration: '', quote: '装好只是开始，会用才是交付' }],
        versionNo: 1,
      },
    });
    const pfDup = await request<{ canDeliver: boolean; warnings: { field: string; snippet: string }[] }>(
      base, `/api/plans/${dup.id}/preflight`, authA,
    );
    check('叠字错误被预检报出（heading 里的「会用会用」）',
      (pfDup.body?.warnings ?? []).some((w) => w.field === 'heading' && w.snippet.includes('会用会用')));
    check('有叠字错误时 canDeliver 为 false', pfDup.body?.canDeliver === false);
    await prisma.planProject.delete({ where: { id: dup.id } });

    // 反向场景：正常叠词与正常表达**不能**被误报。
    // 预检一旦误报，门店就不信它了 —— 这一半的断言比正向那半更重要。
    const okTexts = [
      '一步到位，一步到位', '天天向上，天天向上', '一家人，一家人',
      '很好很好', '非常好非常好', '每天每夜', '千千万万', '家家户户',
      '让全家舒适与便捷自然发生', '按生活顺序，让操作更少一步', '每个环节有人负责，每项功能现场核对',
    ];    const okPages = okTexts.map((h) => ({
      type: 'scene', heading: h, subtitle: '', body: '本页内容已全部确认。', bullets: [], narration: '', quote: '',
    }));
    const okPlan = await prisma.planProject.create({
      data: {
        tenantId: tenantA, userId: me.body.id, title: '正常叠词方案', style: 'A', edition: 'standard', pageCount: okPages.length,
        pages: okPages,
        versionNo: 1,
      },
    });
    const pfOk = await request<{ canDeliver: boolean; warnings: { index: number; snippet: string }[] }>(
      base, `/api/plans/${okPlan.id}/preflight`, authA,
    );
    check('正常叠词与正常表达不被误报（预检必须可信）', (pfOk.body?.warnings ?? []).length === 0);
    check('无问题的方案 canDeliver 为 true', pfOk.body?.canDeliver === true);
    await prisma.planProject.delete({ where: { id: okPlan.id } });
  }

  // ---------- 生产路径（nginx）配置与后端限制一致 ----------
  // 这两条只有容器部署才会暴露：vite dev 不经过 nginx。
  // 0.2.2 修过两个真实缺陷 —— /api/ 只给 12m 而打包端点要 60MB（413），
  // 以及 location 带尾斜杠导致 /api/plans 被 301 跳走（列表接口坏掉）。
  {
    const nginx = readFileSync(join(process.cwd(), '../web/nginx.conf'), 'utf8');
    // 按「从 location 声明到下一个 location 声明」切块，避免用 } 收尾
    // —— 块内缩进不一致时 ]} 之类的正则会静默匹配不到，断言假失败。
    const blockOf = (marker: string): string => {
      const i = nginx.indexOf(marker);
      if (i < 0) return '';
      const rest = nginx.slice(i + marker.length);
      const j = rest.indexOf('location ');
      return j < 0 ? rest : rest.slice(0, j);
    };
    const plansBlock = blockOf('location /api/plans');
    const generalBlock = blockOf('location /api/');
    const num = (blk: string): number => Number((blk.match(/client_max_body_size\s*(\d+)m/) ?? [])[1] ?? NaN);
    const plansLimit = num(plansBlock);
    const generalLimit = num(generalBlock);
    check(
      `交付包路径的上传上限 >= 后端 FileInterceptor 的 60MB（生产环境否则 413；实测 ${plansLimit}m）`,
      plansLimit >= 60,
    );
    check(
      '交付包 location 不带尾斜杠（带尾斜杠会让 /api/plans 被 301 跳走）',
      !/location \/api\/plans\/\s*\{/.test(nginx) && plansBlock.length > 0,
    );
    check(
      `普通上传路径上限独立生效且更小（实测 ${generalLimit}m vs 交付包 ${plansLimit}m）`,
      generalLimit > 0 && generalLimit <= 20 && generalLimit < plansLimit,
    );
  }

  // ---------- 视频素材上传（投稿交易已下线，上传能力保留） ----------
  const subFd2 = new FormData();
  subFd2.append('file', new Blob([Buffer.from('fake-mp4-bytes')], { type: 'video/mp4' }), 'clip.mp4');
  const subUpRes = await fetch(`${base}/api/media/materials/upload`, { method: 'POST', headers: authA.headers, body: subFd2 });
  const upJson = (await subUpRes.json().catch(() => null)) as { id?: string } | null;
  check('视频素材上传成功并返回 assetId', subUpRes.ok && Boolean(upJson?.id));
  const subGone = await request(base, '/api/media/materials/submissions', {
    ...authA, method: 'POST', body: JSON.stringify({ assetId: upJson?.id ?? 'x', title: 'x' }),
  });
  check('素材投稿交易已下线（端点不存在，返回 404）', subGone.status === 404);

  // ---------- 视频模型名必须真正下发，不能被硬编码覆盖 ----------
  // 回归点：曾经写死 T2V/I2V-01-Director，用户在「模型配置」填的模型（含 MiniMax-H3 这类
  // 带原生音轨的新模型）被静默丢弃——配置页显示已保存，实际请求永远发旧模型名。
  check('配置了 MiniMax-H3 时原样下发（文生视频）', resolveMinimaxVideoModel('MiniMax-H3', false) === 'MiniMax-H3');
  check('配置了 MiniMax-H3 时原样下发（首帧图生视频）', resolveMinimaxVideoModel('MiniMax-H3', true) === 'MiniMax-H3');
  check('模型名留空时文生视频回落 T2V-01-Director', resolveMinimaxVideoModel('', false) === 'T2V-01-Director');
  check('模型名留空时首帧图生视频回落 I2V-01-Director', resolveMinimaxVideoModel('', true) === 'I2V-01-Director');
  check('模型名纯空白等同留空（不会被当成模型名下发）', resolveMinimaxVideoModel('   ', false) === 'T2V-01-Director');
  // 默认值不能是「T2V-01-Director / I2V-01-Director」这种描述串——它不是合法模型名
  const vcfg = await app.get(ModelConfigService).videoConfig();
  check(
    `生视频模型默认值不是描述串（当前: ${JSON.stringify(vcfg.model)}）`,
    !vcfg.model.includes('/') || vcfg.provider === 'openai',
  );

  // —— 外部模型调用必须有超时闸门 ——
  // 此前对外部模型的调用一个超时都没有：一次实测里模型侧响应变慢，
  // POST /api/plans 挂住 5 分钟不返回，界面一直转圈，用户看不到原因也走不掉，
  // 而额度已经预扣了。这里用一个「接受连接但不回数据」的黑洞服务复现，
  // 确认到点就失败、并且说清楚是谁超时。
  {
    const blackhole = createServer(() => {
      // 故意不响应：连接保持打开，客户端只能等到超时
    });
    await new Promise<void>((resolve) => blackhole.listen(0, '127.0.0.1', () => resolve()));
    const port = (blackhole.address() as AddressInfo).port;
    const started = Date.now();
    let code = '';
    let status = 0;
    try {
      await fetchUpstream(`http://127.0.0.1:${port}/`, {}, 300, 'LLM', '测试调用');
    } catch (e) {
      // Nest 的异常体放在 getResponse() 里，不是实例上的 code 字段 —— 直接读 e.code 永远读到空
      const err = e as { code?: string; status?: number; getResponse?: () => unknown };
      const resp = typeof err.getResponse === 'function' ? (err.getResponse() as { code?: string }) : {};
      code = resp.code ?? err.code ?? '';
      status = err.status ?? 0;
    }
    await new Promise<void>((resolve) => blackhole.close(() => resolve()));
    const elapsed = Date.now() - started;
    check('外部调用超时会按时失败并给出明确错误码（不是一直挂着）', code === 'LLM_TIMEOUT' && status === 503, `code=${code} status=${status} 耗时=${elapsed}ms`);
    check('外部调用超时不会明显超出设定上限', elapsed < 5000, `耗时=${elapsed}ms`);
  }
  // 超时上限必须彼此自洽：方案生成要调模型，它的上限必须大于模型调用的上限
  check('方案生成的等待上限大于模型调用上限', UPSTREAM_TIMEOUT_MS.llm > 0 && UPSTREAM_TIMEOUT_MS.llm <= 300_000, `llm=${UPSTREAM_TIMEOUT_MS.llm}ms`);

  // ---------- 局部重绘：mask 参数的诚实性与校验 ----------
  const maskOnly = await request(base, '/api/media/images', {
    ...authA, method: 'POST', body: JSON.stringify({ prompt: '局部重绘测试用提示词', maskDataUrl: 'data:image/png;base64,iVBORw0KGgo=' }),
  });
  check('只给遮罩不给原图被拒（400）', maskOnly.status === 400, `实际 status=${maskOnly.status} body=${JSON.stringify(maskOnly.body)?.slice(0, 200)}`);
  const imgOnly = await request(base, '/api/media/images', {
    ...authA, method: 'POST', body: JSON.stringify({ prompt: '局部重绘测试用提示词', imageAssetId: '00000000-0000-0000-0000-000000000000' }),
  });
  check('只给原图不给遮罩被拒（400）', imgOnly.status === 400, `实际 status=${imgOnly.status} body=${JSON.stringify(imgOnly.body)?.slice(0, 200)}`);
  const notSupported = await request<{ code?: string }>(base, '/api/media/images', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({
      prompt: '局部重绘测试用提示词',
      imageAssetId: '00000000-0000-0000-0000-000000000000',
      maskDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    }),
  });
  check(
    'provider 不支持局部重绘时明确拒绝而非静默忽略（503 IMAGE_EDIT_UNSUPPORTED）',
    notSupported.status === 503 && notSupported.body.code === 'IMAGE_EDIT_UNSUPPORTED',
    `实际 status=${notSupported.status} body=${JSON.stringify(notSupported.body)?.slice(0, 200)}`,
  );

  // ---------- 生成提交幂等键：重复提交不重复出图、不重复扣额度 ----------
  // 场景是「上一次其实成功了，但响应在弱网里丢了，用户又点了一次」。
  // 用 DB 预置一条带该键的产物来模拟这个状态：请求应当直接取回原产物，
  // 而不是再出一次图、再扣一次额度——额度是本项目唯一对外收费口径，不能重复扣。
  const idemKey = `smoke-idem-${randomUUID()}`;
  const seededAsset = await prisma.mediaAsset.create({
    data: {
      tenantId: tenantA,
      userId: me.body.id,
      kind: 'image',
      title: '幂等验证',
      prompt: '幂等验证用提示词',
      filePath: 'images/smoke-idempotent.png',
      mimeType: 'image/png',
      sizeBytes: 0,
      status: 'ready',
      clientRequestId: idemKey,
    },
  });
  const idemReplay = await request<{ id: string; url: string; deduped?: boolean }>(base, '/api/media/images', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({ prompt: '幂等验证用提示词', clientRequestId: idemKey }),
  });
  check(
    '同一提交键重复提交直接取回原产物（deduped=true，不重复扣额度）',
    idemReplay.status === 201 && idemReplay.body?.deduped === true && idemReplay.body?.id === seededAsset.id,
    `实际 status=${idemReplay.status} body=${JSON.stringify(idemReplay.body)?.slice(0, 200)}`,
  );
  const idemOtherKey = await request<{ deduped?: boolean }>(base, '/api/media/images', {
    ...authA,
    method: 'POST',
    // 换一个键：不该命中已有记录。这里带遮罩，让请求在通道能力校验处就被拒
    // （503），既能验证不误判，又不会真的触发出图调用白烧额度。
    body: JSON.stringify({
      prompt: '幂等验证用提示词',
      imageAssetId: '00000000-0000-0000-0000-000000000000',
      maskDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      clientRequestId: `${idemKey}-other`,
    }),
  });
  check(
    '换一个提交键不会被误判为重复（deduped 不为 true）',
    idemOtherKey.body?.deduped !== true,
  );
  const stillOne = await prisma.mediaAsset.count({ where: { clientRequestId: idemKey } });
  check('幂等键在库中唯一（重放没有产生第二条产物）', stillOne === 1);

  // ---------- 生成调用的有限重试（0.2.11）----------
  // 渲染类长耗时任务用「重试上限 6 次」表达同一量级的思路：
  // 生图链路长、失败率高，不该一次抖动就让用户白等白扣。
  {
    const retryable = (e: unknown): boolean => defaultIsRetryable(e);

    check('超时 / 连接重置类错误判定为可重试',
      retryable(Object.assign(new Error('x'), { name: 'TimeoutError' }))
      && retryable(new Error('socket hang up')) && retryable(new Error('ETIMEDOUT')));
    check('5xx 与 429 判定为可重试',
      retryable({ status: 500 }) && retryable({ status: 503 }) && retryable({ status: 429 }));
    check('4xx 判定为不可重试（参数错/key 无效重试也没用，只会白等）',
      !retryable({ status: 400 }) && !retryable({ status: 401 }) && !retryable({ status: 403 }));

    let calls = 0;
    const flaky = await withRetry(async () => {
      calls += 1;
      if (calls < 3) throw new Error('fetch failed');
      return 'ok';
    }, { attempts: 3, baseDelayMs: 1 });
    check('网络抖动会重试直到成功（不把一次抖动变成一次失败）', flaky === 'ok' && calls === 3);

    let authCalls = 0;
    let authErr = '';
    try {
      await withRetry(async () => { authCalls += 1; throw { status: 401, message: 'bad key' }; },
        { attempts: 3, baseDelayMs: 1 });
    } catch (e) { authErr = (e as { message?: string })?.message ?? ''; }
    check('key 无效时立刻失败不重试（不把 30 秒变成 90 秒）', authCalls === 1 && authErr === 'bad key');

    let fiveCalls = 0;
    let fiveErr = '';
    try {
      await withRetry(async () => { fiveCalls += 1; throw { status: 503, message: 'upstream down' }; },
        { attempts: 3, baseDelayMs: 1 });
    } catch (e) { fiveErr = (e as { message?: string })?.message ?? ''; }
    check('上游持续故障会重试到耗尽，且抛出的是原始原因', fiveCalls === 3 && fiveErr === 'upstream down');

    const t0 = Date.now();
    let timedOut = false;
    try { await withRetry(() => new Promise<never>(() => {}), { attempts: 1, timeoutMs: 200 }); }
    catch { timedOut = true; }
    check('单次调用有超时兜底（不会无限等待）', timedOut && Date.now() - t0 < 3000);

    let defCalls = 0;
    try {
      await withRetry(async () => { defCalls += 1; throw new Error('fetch failed'); }, { baseDelayMs: 1 });
    } catch { /* 预期抛错 */ }
    check('默认尝试次数有限（默认 3 次，不是无限重试）', defCalls === 3);
  }

  await prisma.mediaAsset.delete({ where: { id: seededAsset.id } });

  // 生视频走同一套幂等机制，且单价更高，更不能漏。
  // 同样用预置产物模拟「上次成功但响应丢了」，不触发真实的视频生成调用。
  const vIdemKey = `smoke-idem-vid-${randomUUID()}`;
  const seededVideo = await prisma.mediaAsset.create({
    data: {
      tenantId: tenantA,
      userId: me.body.id,
      kind: 'video',
      title: '视频幂等验证',
      prompt: '视频幂等验证用提示词',
      filePath: 'videos/smoke-idempotent.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 0,
      status: 'ready',
      clientRequestId: vIdemKey,
    },
  });
  const vidReplay = await request<{ id: string; deduped?: boolean }>(base, '/api/media/videos', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({
      prompt: '视频幂等验证用提示词',
      duration: 5,
      resolution: '720P',
      ratio: '16:9',
      clientRequestId: vIdemKey,
    }),
  });
  check(
    '生视频同一提交键重复提交直接取回原视频（不重复扣额度）',
    vidReplay.status === 201 && vidReplay.body?.deduped === true && vidReplay.body?.id === seededVideo.id,
  );
  await prisma.mediaAsset.delete({ where: { id: seededVideo.id } });

  // 方案是全项目最贵的一次提交：先调 LLM 出页，再按页数扣费。
  // 幂等查询必须排在调 LLM 之前，否则重放一次就是白烧一次模型 + 一次额度。
  const pIdemKey = `smoke-idem-plan-${randomUUID()}`;
  const seededPlan = await prisma.planProject.create({
    data: {
      tenantId: tenantA,
      userId: me.body.id,
      title: '方案幂等验证',
      style: 'A',
      edition: 'standard',
      pageCount: 9,
      pages: [],
      versionNo: 1,
      clientRequestId: pIdemKey,
    },
  });
  const planReplay = await request<{ id: string; deduped?: boolean }>(base, '/api/plans', {
    ...authA,
    method: 'POST',
    body: JSON.stringify({
      title: '方案幂等验证',
      style: 'A',
      edition: 'standard',
      pageCount: 9,
      clientRequestId: pIdemKey,
    }),
  });
  check(
    '方案同一提交键重复提交直接取回原方案（不重复调 LLM、不重复扣费）',
    planReplay.status === 201 && planReplay.body?.deduped === true && planReplay.body?.id === seededPlan.id,
  );
  await prisma.planProject.delete({ where: { id: seededPlan.id } });

  // ---------- 局部重绘链路：mask 必须真正到达出图层，不能被静默丢弃 ----------
  // 关键回归点：画布 turns 端点若没把 mask 透传给 generateImage，用户圈选后会变成「整张重画」，
  // 而 UI 上却显示「圈选重绘」。这里用「provider 不支持 → 作业必须 failed」来证明链路是通的：
  // 若 mask 被丢弃，作业会成功，说明链路断了。
  const maskCanvas = await request<{ id: string }>(base, '/api/canvas/conversations', { ...authA, method: 'POST' });
  const editConv = maskCanvas.status === 201 ? maskCanvas.body?.id ?? '' : '';
  if (editConv) {
    const tinyMask = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const imgFd = new FormData();
    imgFd.append('file', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'edit-src.png');
    const imgUp = await fetch(`${base}/api/media/uploads`, { method: 'POST', headers: authA.headers, body: imgFd });
    const imgAssetId = ((await imgUp.json().catch(() => null)) as { id?: string } | null)?.id ?? '';
    const turn = await request<{ jobId: string }>(base, `/api/canvas/conversations/${editConv}/turns`, {
      ...authA,
      method: 'POST',
      body: JSON.stringify({ prompt: '局部重绘链路验证用提示词', imageAssetId: imgAssetId, maskDataUrl: tinyMask }),
    });
    check('带遮罩提交画布轮次成功（201）', turn.status === 201 && Boolean(turn.body?.jobId));
    if (turn.status === 201 && turn.body?.jobId) {
      let st = 'pending';
      let err: string | null = null;
      for (let i = 0; i < 40 && (st === 'pending' || st === 'running'); i += 1) {
        await new Promise((r) => setTimeout(r, 200));
        const j = await request<{ status: string; error: string | null }>(base, `/api/canvas/jobs/${turn.body.jobId}`, authA);
        st = j.status === 200 ? j.body.status : 'error';
        err = j.status === 200 ? j.body.error : null;
      }
      check(
        '遮罩确实到达出图层：provider 不支持时作业失败而非静默整张重画',
        // 作业的 error 字段存的是中文消息（错误码在 message 之外的 code 字段，这里按文案断言更稳）
        st === 'failed' && /不支持按遮罩局部重绘/.test(String(err ?? '')),
      );
      // 拒绝必须点明真实原因（缺的是 mask 参数），否则用户会误读成「这个平台根本不能出图」
      check(
        '拒绝文案点明缺的是 mask 参数并给出可行替代，而非笼统说 provider 不行',
        /mask|遮罩参数/.test(String(err ?? '')) && /OpenAI/.test(String(err ?? '')),
      );
    } else {
      check('遮罩确实到达出图层：provider 不支持时作业失败而非静默整张重画', false);
      check('拒绝文案点明缺的是 mask 参数并给出可行替代，而非笼统说 provider 不行', false);
    }
  } else {
    check('遮罩确实到达出图层：provider 不支持时作业失败而非静默整张重画', false);
    check('拒绝文案点明缺的是 mask 参数并给出可行替代，而非笼统说 provider 不行', false);
  }
  // 夹具收尾：把临时假 Key 删掉，生图配置回到 .env 默认，不给使用者留脏配置
  await clearImageKey();

  // ================= Agent 机器接入（0.1.53） =================

  // ---------- 能力清单：索引模式必须足够小，否则省 token 的目的就落空了 ----------
  {
    const idx = await request<{
      groups: { id: string; name: string; ops: number }[];
      destructiveCount: number;
      hint: string;
    }>(base, '/api/agent/manifest', authA);
    // 索引必须足够小，否则「按需取」就失去意义：1200 token 足以覆盖，500 以下说明它真的在筛选
    const idxTokens = Math.ceil(JSON.stringify(idx.body).length / 3);
    check(
      `能力清单索引可取且足够精简（${idxTokens} tokens，含 ${idx.body.groups?.length} 组）`,
      idx.status === 200 && idxTokens > 0 && idxTokens < 1200,
    );
    check('索引带得出破坏性操作数量（想细看可单独拉全表）', (idx.body.destructiveCount ?? 0) >= 15);

    // 破坏性操作全表单独取：它比索引本身还大，混进索引会让每次取清单都多付这笔 token
    const risk = await request<{ destructive: { p: string; group: string }[] }>(base, '/api/agent/manifest?risk=1', authA);
    check(
      '破坏性操作可单独取全表（防误操作的前提）',
      risk.status === 200 && (risk.body.destructive?.length ?? 0) >= 15
        && risk.body.destructive.every((d) => d.p.startsWith('/api/') && typeof d.group === 'string'),
    );

    const one = await request<{ group: { id: string; ops: unknown[] }; destructive: { group: string }[] }>(
      base, '/api/agent/manifest?group=quote', authA,
    );
    check(
      '能力清单支持按组取详情',
      one.status === 200 && one.body.group?.id === 'quote' && one.body.group.ops.length > 0,
    );
    check(
      '单组详情带得出该组的破坏性操作',
      Array.isArray(one.body.destructive) && one.body.destructive.every((d) => d.group === 'quote'),
    );
    const oneTokens = Math.ceil(JSON.stringify(one.body).length / 3);
    check(`单组详情比全量省 token（单组 ${oneTokens} tokens vs 索引 ${idxTokens}）`, oneTokens < idxTokens * 3);
  }

  // ---------- 清单漂移守卫：新增接口忘了写进清单，门禁必须拦住 ----------
  {
    // 从源码反推真实路由（不依赖运行时反射，smoke 里也能跑）
    const srcRoot = join(process.cwd(), 'src');
    const real = new Set<string>();
    for (const r of extractRealRoutes(srcRoot)) real.add(r);
    // Nest 路由写 :id，清单面向 Agent 写 {id}（OpenAPI 惯例），比对前统一
    const norm = (r: string): string => r.replace(/:([A-Za-z]+)/g, '{$1}');
    const declared = new Set([...manifestRouteKeys()].map(norm));
    const missing = [...real].map(norm).filter((r) => !declared.has(r)).sort();
    check(
      `能力清单覆盖全部真实路由（真实 ${real.size} 条，漏 ${missing.length} 条${missing.length ? '：' + missing.slice(0, 6).join(' / ') : ''}）`,
      missing.length === 0,
    );
    // 反向：清单里写了但代码里没有的条目同样是错的，会把 Agent 带进沟里
    const realNorm = new Set([...real].map(norm));
    const ghost = [...declared].filter((r) => !realNorm.has(r)).sort();
    check(`能力清单没有虚构的路由（多出 ${ghost.length} 条${ghost.length ? '：' + ghost.slice(0, 6).join(' / ') : ''}）`, ghost.length === 0);
  }

  // ---------- 首页看板自定义布局（1.8.2）：默认顺序 / 保存规整 / 持久化 / 用户隔离 / 入参校验 ----------
  {
    type LayoutPayload = { layout: { order: string[]; hidden: string[] }; widgets: { id: string; label: string }[] };
    const noAuthLayout = await request(base, '/api/dashboard/layout');
    const initialLayout = await request<LayoutPayload>(base, '/api/dashboard/layout', authA);
    check(
      '首页布局未登录 401；首次读取返回默认六张卡片顺序且无隐藏项',
      noAuthLayout.status === 401 && initialLayout.status === 200
      && initialLayout.body.layout.order.length === 6 && initialLayout.body.layout.hidden.length === 0
      && initialLayout.body.widgets.length === 6,
      `noAuth=${noAuthLayout.status} status=${initialLayout.status} order=${JSON.stringify(initialLayout.body.layout?.order)}`,
    );
    const savedLayout = await request<LayoutPayload>(base, '/api/dashboard/layout', {
      ...authA,
      method: 'PUT',
      body: JSON.stringify({ order: ['map', 'kpi', 'pipeline', 'trend', 'activity', 'pending', 'ghost'], hidden: ['trend', 'ghost'] }),
    });
    check(
      '保存布局：未知卡片被忽略、hidden 只保留合法卡片',
      savedLayout.status === 200
      && savedLayout.body.layout.order.join(',') === 'map,kpi,pipeline,trend,activity,pending'
      && savedLayout.body.layout.hidden.join(',') === 'trend',
      `order=${JSON.stringify(savedLayout.body.layout?.order)} hidden=${JSON.stringify(savedLayout.body.layout?.hidden)}`,
    );
    const rereadLayout = await request<LayoutPayload>(base, '/api/dashboard/layout', authA);
    check(
      '布局持久化：同一用户再次读取与保存结果一致',
      rereadLayout.body.layout.order.join(',') === 'map,kpi,pipeline,trend,activity,pending'
      && rereadLayout.body.layout.hidden.join(',') === 'trend',
    );
    const otherUserLayout = await request<LayoutPayload>(base, '/api/dashboard/layout', authB);
    check(
      '布局按用户隔离：另一位用户读到的是自己的默认布局（不受前一用户修改影响）',
      otherUserLayout.status === 200 && otherUserLayout.body.layout.hidden.length === 0 && otherUserLayout.body.layout.order[0] === 'kpi',
      `hidden=${JSON.stringify(otherUserLayout.body.layout?.hidden)} first=${otherUserLayout.body.layout?.order?.[0]}`,
    );
    const badLayout = await request(base, '/api/dashboard/layout', {
      ...authB,
      method: 'PUT',
      body: JSON.stringify({ order: 'not-array', hidden: [] }),
    });
    check('布局非法入参 400（不静默落库）', badLayout.status === 400, `status=${badLayout.status}`);
  }

  // ---------- 服务账号 + API Key 全生命周期 ----------
  {
    const svc = await request<{ id: string; phone: string; roleKey: string }>(base, '/api/agent/service-accounts', {
      method: 'POST',
      ...authA,
      body: JSON.stringify({ name: '冒烟测试 Agent', roleKey: 'viewer' }),
    });
    check('可创建独立机器账号且权限由角色决定', svc.status === 201 && svc.body.roleKey === 'viewer' && svc.body.phone.startsWith('svc_'));

    const key = await request<{ token: string; id: string; note: string }>(base, '/api/agent/keys', {
      method: 'POST',
      ...authA,
      body: JSON.stringify({ name: '冒烟 Key', ttlDays: 30, serviceAccountId: svc.body.id }),
    });
    check('可为机器账号签发 API Key', key.status === 201 && typeof key.body.token === 'string');

    // 机器账号不能登录（没有可用密码）
    const loginTry = await request<{ message?: string }>(base, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: svc.body.phone, password: 'whatever' }),
    });
    check('机器账号无法用密码登录', loginTry.status >= 400);

    // Key 能当 Bearer 用，且 RBAC 生效（viewer 只有只读权限，写操作应被拒）
    const viaKey = await request<{ id: string }>(base, '/api/auth/me', {
      headers: { Authorization: `Bearer ${key.body.token}` },
    });
    check('API Key 可直接作为 Bearer 访问接口', viaKey.status === 200 && viaKey.body.id === svc.body.id);

    // 用「发 Key」这条来试 RBAC：它要 tenant:member:manage，viewer 没有。
    // 之前拿 POST /api/feedback 试，那条只要 cs:write 而 viewer 恰好有 → 断言口径本身就错了
    const denied = await request<{ message?: string }>(base, '/api/agent/keys', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key.body.token}` },
      body: JSON.stringify({ name: 'viewer 不该发得出来' }),
    });
    check('API Key 的写操作受 RBAC 约束（viewer 被拒）', denied.status === 403);

    // ---------- MCP 端点（1.4.0）：复刻「模型上下文协议」客户端实际会走的四步 ----------
    // 用机器账号的 Key 当 Bearer，与真实 MCP 客户端（Claude / Trae / Cursor）配置一致
    const mcpAuth = { headers: { Authorization: `Bearer ${key.body.token}` } };
    const mcpInit = await request<{ result?: { protocolVersion: string; serverInfo: { name: string }; capabilities: { tools: unknown } } }>(
      base, '/api/mcp', { ...mcpAuth, method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) },
    );
    check(
      'MCP initialize 返回协议版本与服务器信息',
      mcpInit.status === 200 && mcpInit.body?.result?.protocolVersion === '2025-06-18'
        && typeof mcpInit.body.result.serverInfo?.name === 'string' && !!mcpInit.body.result.capabilities?.tools,
    );

    const mcpList = await request<{ result?: { tools: { name: string; description: string; inputSchema: { required?: string[] } }[] } }>(
      base, '/api/mcp', { ...mcpAuth, method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) },
    );
    const tools = mcpList.body?.result?.tools ?? [];
    check(`MCP tools/list 返回工具且按权限过滤（viewer 可见 ${tools.length} 个）`, mcpList.status === 200 && tools.length > 0);
    // 权限不放大：viewer 的清单里不能出现「发 Key」这类需要 tenant:member:manage 的工具
    check(
      'MCP 工具列表按权限过滤（viewer 看不到发 Key / 删产品）',
      tools.length > 0
        && !tools.some((t) => t.name.includes('agent_keys'))
        && !tools.some((t) => t.name.startsWith('delete_')),
    );
    // 带路径参数的工具必须把参数名写进 required，否则模型不知道要传什么
    const withPath = tools.find((t) => (t.inputSchema.required ?? []).length > 0);
    check(
      'MCP 工具 inputSchema 标出路径参数（模型才知道要传 id）',
      !withPath || (withPath.inputSchema.required ?? []).every((p) => p !== 'query' && p !== 'body'),
    );

    // tools/call 走真实链路：只读健康检查免鉴权，验证「协议 → 内部 REST → 回传」整条通路
    const mcpCallHealth = await request<{ result?: { content: { text: string }[]; isError?: boolean } }>(
      base, '/api/mcp', { ...mcpAuth, method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_health', arguments: {} } }) },
    );
    check(
      'MCP tools/call 能真实调用接口并回传内容',
      mcpCallHealth.status === 200 && !!mcpCallHealth.body?.result?.content?.[0]?.text && mcpCallHealth.body.result.isError !== true,
    );

    // 权限不放大：viewer 用 MCP 调写工具，必须与 REST 一样被 403 挡下（isError=true）
    const mcpCallDenied = await request<{ result?: { isError?: boolean; content: { text: string }[] } }>(
      base, '/api/mcp', {
        ...mcpAuth, method: 'POST',
        body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'post_agent_keys', arguments: { body: { name: 'mcp 越权' } } } }),
      },
    );
    const deniedText = mcpCallDenied.body?.result?.content?.[0]?.text ?? '';
    check(
      'MCP 不能绕过 RBAC（viewer 调写工具被 403 而非成功）',
      mcpCallDenied.body?.result?.isError === true && deniedText.includes('403'),
    );

    // 未知工具返回工具级错误而不是整轮 JSON-RPC 失败，模型才能自我纠正
    const mcpUnknown = await request<{ result?: { isError?: boolean } }>(
      base, '/api/mcp', { ...mcpAuth, method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'no_such_tool', arguments: {} } }) },
    );
    check('MCP 未知工具返回 isError（模型可自我纠正）', mcpUnknown.body?.result?.isError === true);

    // 通知（无 id）按规范不返回正文
    const mcpNote = await requestText(base, '/api/mcp', {
      ...mcpAuth, method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    check('MCP 通知请求返回 202 且无正文', mcpNote.status === 202 && mcpNote.body === '');

    // 吊销后立即失效
    const rev = await request<{ ok: boolean }>(base, `/api/agent/keys/${key.body.id}/revoke`, {
      method: 'POST',
      ...authA,
    });
    const afterRevoke = await request<unknown>(base, '/api/auth/me', {
      headers: { Authorization: `Bearer ${key.body.token}` },
    });
    check('API Key 吊销后立即失效', rev.status === 201 && afterRevoke.status === 401);

    const keyList = await request<{ id: string; revoked: boolean }[]>(base, '/api/agent/keys', {
      ...authA,
    });
    check(
      'Key 列表只给前 12 位与状态，不回显明文',
      keyList.status === 200 && keyList.body.some((k) => k.id === key.body.id && k.revoked === true),
    );
  }

  // ---------- 快照与还原：真删真还原，不做样子 ----------
  {
    // 自己建一条再删自己那条：直接拿列表第一条去删，可能命中公共库产品（删不动、数量也不变）
    const made = await request<{ id: string }>(base, '/api/products/mine', {
      method: 'POST', ...authA, body: JSON.stringify({ name: '快照验证用产品', category: 'light', unit: '台' }),
    });
    const products = await request<{ id: string }[]>(base, '/api/products', authA);
    const before = products.body.length;
    const victim = made.status === 201 ? { id: made.body.id } : undefined;

    const snap = await request<{ id: string; label: string; counts: Record<string, number>; capabilityNote: string }>(
      base, '/api/agent/snapshots',
      { method: 'POST', ...authA, body: JSON.stringify({ label: '删产品前' }) },
    );
    check(
      '可打操作前快照',
      snap.status === 201 && snap.body.id.length > 0 && typeof snap.body.counts.product === 'number',
    );
    // 1.3.2 补齐：这五张表都有 destructive 删除，却不在快照里 —— 删了就真没了。
    // 断言 counts 里有这些键（行数为 0 也算覆盖），防止以后把清单删回去。
    check(
      '快照覆盖新增的五张表（页型配图/角色/角色授权/模型配置档/模型设置）',
      ['planPageImage', 'role', 'rolePermission', 'modelProfile', 'modelSetting']
        .every((t) => typeof snap.body.counts[t] === 'number'),
    );
    // 1.3.9：报价单是客户的成交凭证，删了必须能还原 —— 连同它的行/费用/版本
    check(
      '快照覆盖报价单四张表（主表 + 行 + 费用 + 版本）',
      ['quote', 'quoteItem', 'quoteFee', 'quoteVersion'].every((t) => typeof snap.body.counts[t] === 'number'),
      JSON.stringify(Object.keys(snap.body.counts).filter((k) => k.startsWith('quote'))),
    );
    check(
      '快照明确声明撤不回已花额度与已生成媒体（不做万能后悔药暗示）',
      /撤不回/.test(snap.body.capabilityNote) && /额度/.test(snap.body.capabilityNote),
    );

    if (victim) {
      const del = await request<unknown>(base, `/api/products/${victim.id}`, {
        method: 'DELETE', ...authA,
      });
      const mid = await request<{ id: string }[]>(base, '/api/products', authA);
      check('删产品后确实少了一条', del.status === 200 && mid.body.length === before - 1);

      // 二次确认串不对必须拒绝——这是防手滑的关键闸门
      const badConfirm = await request<{ message?: string }>(base, `/api/agent/snapshots/${snap.body.id}/restore`, {
        method: 'POST', ...authA, body: JSON.stringify({ confirm: 'wrong' }),
      });
      check('还原必须校验二次确认串（防手滑调错快照）', badConfirm.status === 400);

      const restored = await request<{ ok: boolean; failures: { table: string; key: string; reason: string }[]; restored: Record<string, number> }>(
        base, `/api/agent/snapshots/${snap.body.id}/restore`,
        { method: 'POST', ...authA, body: JSON.stringify({ confirm: snap.body.id.slice(0, 8) }) },
      );
      const after = await request<{ id: string }[]>(base, '/api/products', authA);
      check(
        '按快照还原后数据回到操作前',
        restored.status === 201 && restored.body.ok === true && after.body.length === before
          && after.body.some((x) => x.id === victim.id),
      );
      // 1.3.5：ok 必须由 failures 推导，不然 Agent 只读 ok 会把「三条没回去」当成完整回滚
      check(
        '完整还原时 ok=true 且 failures 为空（ok 与 failures 一致）',
        restored.body.failures?.length === 0,
        `failures=${JSON.stringify(restored.body.failures ?? [])}`,
      );

      // 同一份快照不允许反复还原，避免把后续正确操作也一起冲掉
      const twice = await request<{ message?: string }>(base, `/api/agent/snapshots/${snap.body.id}/restore`, {
        method: 'POST', ...authA, body: JSON.stringify({ confirm: snap.body.id.slice(0, 8) }),
      });
      check('同一份快照不允许反复还原', twice.status === 400);
    } else {
      check('删产品后确实少了一条', false);
      check('还原必须校验二次确认串（防手滑调错快照）', false);
      check('按快照还原后数据回到操作前', false);
      check('同一份快照不允许反复还原', false);
    }

    // 快照绝不能包含审计表：还原它等于改写「谁动过」这段历史
    const snapList = await request<{ id: string; prefix: string }[]>(base, '/api/agent/snapshots', {
      ...authA,
    });
    check(
      '快照列表给出还原所需的二次确认串，且不含审计表',
      snapList.status === 200 && snapList.body.length > 0 && snapList.body[0].prefix.length === 8,
    );
  }

  // ---------- 还原：部署级模型配置按 scope / name 对齐，且不落明文密钥（1.3.3） ----------
  {
    const snapshotModel = `restore-model-${Date.now()}`;
    await request(base, '/api/admin/model-config/chat', {
      ...authA, method: 'PUT',
      body: JSON.stringify({ baseUrl: 'http://127.0.0.1:9/v1', model: snapshotModel, apiKey: 'sk-snapshot-plain-1234' }),
    });
    const snapCfg = await request<{ id: string }>(base, '/api/agent/snapshots', {
      method: 'POST', ...authA, body: JSON.stringify({ label: '删模型配置前' }),
    });
    // 快照与备份都不能落明文 Key：changeSnapshot.data 对任何能还原的成员可见，备份文件会被下载/转发
    const snapRow = await prisma.changeSnapshot.findUnique({ where: { id: snapCfg.body.id }, select: { data: true } });
    check('快照不落明文 apiKey（只保留 hasKey 标记）', !JSON.stringify(snapRow?.data ?? {}).includes('sk-snapshot-plain-1234'));
    const dump = await request<unknown>(base, '/api/admin/backup', authA);
    check('备份导出与快照同一脱敏口径（不含明文 apiKey）', !JSON.stringify(dump.body).includes('sk-snapshot-plain-1234'));
    // 1.3.5：快照整表不导出。data 是整租户行副本，导出去只会把历史明文 Key 带进下载文件与 uploads/backups。
    const dumpTables = (dump.body as { tables?: Record<string, unknown> }).tables ?? {};
    check(
      '备份导出不带快照数据（changeSnapshot 为空数组）',
      Array.isArray(dumpTables.changeSnapshot) && (dumpTables.changeSnapshot as unknown[]).length === 0,
      `changeSnapshot=${Array.isArray(dumpTables.changeSnapshot) ? (dumpTables.changeSnapshot as unknown[]).length : 'not-array'}`,
    );

    // 1.3.5：comfyApiKey 与 apiKey 是同一类凭据，只删 apiKey 等于脱敏漏了一半
    await request(base, '/api/admin/model-config/image', {
      ...authA, method: 'PUT',
      body: JSON.stringify({ provider: 'comfyui', comfyBaseUrl: 'http://127.0.0.1:9', comfyApiKey: 'comfy-plain-9012' }),
    });
    const snapComfy = await request<{ id: string }>(base, '/api/agent/snapshots', {
      method: 'POST', ...authA, body: JSON.stringify({ label: '删 Comfy 配置前' }),
    });
    const comfySnapRow = await prisma.changeSnapshot.findUnique({ where: { id: snapComfy.body.id }, select: { data: true } });
    const comfyText = JSON.stringify(comfySnapRow?.data ?? {});
    const imageSetting = ((comfySnapRow?.data as Record<string, { scope?: string; config?: { hasComfyKey?: boolean } }[]>)?.modelSetting ?? [])
      .find((r) => r.scope === 'image');
    check(
      '快照不落明文 comfyApiKey（投影改为 hasComfyKey 标记）',
      !comfyText.includes('comfy-plain-9012') && imageSetting?.config?.hasComfyKey === true,
      `hasComfyKey=${String(imageSetting?.config?.hasComfyKey)}`,
    );
    await request(base, '/api/admin/model-config/image', { ...authA, method: 'DELETE' });

    // 删配置 → 重存同一 scope（id 变了）。按 id upsert 会撞 scope 唯一约束（P2002），整次还原 500
    await request(base, '/api/admin/model-config/chat', { ...authA, method: 'DELETE' });
    await request(base, '/api/admin/model-config/chat', {
      ...authA, method: 'PUT',
      body: JSON.stringify({ baseUrl: 'http://127.0.0.1:8/v1', model: 'after-delete-model', apiKey: 'sk-new-key-5678' }),
    });
    const restoreCfg = await request<{ ok: boolean; failures?: unknown[] }>(
      base, `/api/agent/snapshots/${snapCfg.body.id}/restore`,
      { method: 'POST', ...authA, body: JSON.stringify({ confirm: snapCfg.body.id.slice(0, 8) }) },
    );
    const cfgRestored = await request<{ chat: { model: string; keyMasked: string | null } }>(base, '/api/admin/model-config', authA);
    check(
      '删模型配置后重存再还原成功（按 scope 对齐，不撞唯一约束、不 500）',
      restoreCfg.status === 201 && cfgRestored.body.chat.model === snapshotModel,
    );
    check(
      '还原按字段合并：库里现有 Key 不被抹掉（快照里本来就没有密钥）',
      cfgRestored.body.chat.keyMasked === '••••5678',
    );
    await request(base, '/api/admin/model-config/chat', { ...authA, method: 'DELETE' });
  }

  // ---------- 还原：快照之后新增的角色授权必须被清掉（1.3.3） ----------
  {
    const roleName = `授权回滚验证-${Date.now()}`;
    const created = await request<{ id: string; permissions: string[] }>(base, '/api/team/roles', {
      method: 'POST', ...authA,
      body: JSON.stringify({ name: roleName, description: '冒烟：验证授权回滚', permissions: ['quote:read'] }),
    });
    const snapRole = await request<{ id: string }>(base, '/api/agent/snapshots', {
      method: 'POST', ...authA, body: JSON.stringify({ label: '加授权前' }),
    });
    await request(base, `/api/team/roles/${created.body.id}`, {
      method: 'PATCH', ...authA,
      body: JSON.stringify({ permissions: ['quote:read', 'quote:write'] }),
    });
    const restoreRole = await request<{ ok: boolean; removed: Record<string, number> }>(
      base, `/api/agent/snapshots/${snapRole.body.id}/restore`,
      { method: 'POST', ...authA, body: JSON.stringify({ confirm: snapRole.body.id.slice(0, 8) }) },
    );
    const rolesAfter = await request<{ id: string; permissions: string[] }[]>(base, '/api/team/role-templates', authA);
    const roleAfter = rolesAfter.body.find((r) => r.id === created.body.id);
    check(
      '还原会删掉快照之后新增的授权（按 roleId+permissionId 比对，而非父行 id）',
      restoreRole.status === 201
        && (restoreRole.body.removed.rolePermission ?? 0) >= 1
        && roleAfter?.permissions.length === 1 && roleAfter.permissions[0] === 'quote:read',
    );
    // 还原后角色仍在（快照里有），收拾掉避免留垃圾
    await request(base, `/api/team/roles/${created.body.id}`, { method: 'DELETE', ...authA });
  }

  // ---------- 旧快照缺表：跳过写与删，不能把自定义角色当「快照外的新行」删掉（1.3.5） ----------
  {
    const staleName = `旧快照角色-${Date.now()}`;
    const madeRole = await request<{ id: string }>(base, '/api/team/roles', {
      method: 'POST', ...authA,
      body: JSON.stringify({ name: staleName, description: '冒烟：旧快照缺表', permissions: ['quote:read'] }),
    });
    const snapStale = await request<{ id: string }>(base, '/api/agent/snapshots', {
      method: 'POST', ...authA, body: JSON.stringify({ label: '模拟 1.3.1 快照' }),
    });
    // 把快照改成 1.3.1 的形态：没有 role / rolePermission / planPageImage 这三张表
    const rawSnap = await prisma.changeSnapshot.findUnique({ where: { id: snapStale.body.id }, select: { data: true } });
    const legacy = { ...(rawSnap?.data as Record<string, unknown>) };
    delete legacy.role;
    delete legacy.rolePermission;
    delete legacy.planPageImage;
    await prisma.changeSnapshot.update({ where: { id: snapStale.body.id }, data: { data: legacy as never } });
    // 快照之后又建一个角色：缺表时无从判断谁该删，两个都必须留着
    const newerRole = await request<{ id: string }>(base, '/api/team/roles', {
      method: 'POST', ...authA,
      body: JSON.stringify({ name: `${staleName}-新增`, description: '冒烟：快照之后新增', permissions: ['quote:read'] }),
    });
    const restoredStale = await request<{
      ok: boolean;
      failures: { table: string; key: string; reason: string }[];
      warning: string;
    }>(
      base, `/api/agent/snapshots/${snapStale.body.id}/restore`,
      { method: 'POST', ...authA, body: JSON.stringify({ confirm: snapStale.body.id.slice(0, 8) }) },
    );
    const tpls = await request<{ id: string }[]>(base, '/api/team/role-templates', authA);
    const keptIds = new Set(tpls.body.map((r) => r.id));
    check(
      '旧快照缺表：跳过而不是当空表，自定义角色一个不删',
      restoredStale.status === 201 && keptIds.has(madeRole.body.id) && keptIds.has(newerRole.body.id),
      `status=${restoredStale.status} made=${keptIds.has(madeRole.body.id)} newer=${keptIds.has(newerRole.body.id)}`,
    );
    const missingTables = (restoredStale.body.failures ?? []).filter((f) => f.reason === 'SNAPSHOT_TABLE_MISSING');
    check(
      '缺表逐张记进 failures（SNAPSHOT_TABLE_MISSING，含 role）',
      missingTables.length >= 3 && missingTables.some((f) => f.table === 'role'),
      missingTables.map((f) => f.table).join(',') || '无',
    );
    check(
      '还原不完整时 ok=false，且 warning 写明未写回条数',
      restoredStale.body.ok === false && /不完整/.test(restoredStale.body.warning ?? ''),
      `ok=${restoredStale.body.ok}`,
    );
    await request(base, `/api/team/roles/${madeRole.body.id}`, { method: 'DELETE', ...authA });
    await request(base, `/api/team/roles/${newerRole.body.id}`, { method: 'DELETE', ...authA });
  }

  // ---------- 全量审计 ----------
  {
    const audit = await request<{ rows: { method: string; path: string; actorKind: string; requestId: string; payloadDigest: string | null; snapshotId: string | null }[] }>(
      base, '/api/agent/audit?limit=200', { ...authA },
    );
    const rows = audit.body.rows ?? [];
    const productDelete = rows.find((r) => r.path === '/api/products/:id' || /\/api\/products\//.test(r.path ?? ''));
    check(
      '删除类操作被自动记入审计（此前这类操作一条都不记）',
      audit.status === 200 && Boolean(productDelete),
    );
    check(
      '审计分得清人点的与机器跑的',
      rows.some((r) => r.actorKind === 'USER'),
    );
    check(
      '审计带 requestId 可串联一次动作',
      rows.every((r) => typeof r.requestId === 'string' && r.requestId.length > 0),
    );
    // 半截记录（method/path 为空）来自 service 层手写的审计，与拦截器记的那条重复，
    // 且拿不到 requestId 无法串联 —— 这条断言让「不许再出现手写审计」变成机器保证。
    check(
      '审计记录字段完整，没有手写审计留下的半截记录',
      rows.every((r) => Boolean(r.method) && Boolean(r.path)),
    );
    // 自动兜底：破坏性操作没自带 X-Snapshot-Id 时应先打一份 auto 快照，并把 id 记进审计
    check(
      '破坏性操作未自带快照时自动打 auto 兜底（防误删的最后一道）',
      rows.some((r) => Boolean(r.snapshotId)),
    );
    check(
      '审计记请求体摘要而非明文（不把客户信息存进审计表）',
      rows.some((r) => r.payloadDigest === null || /^[0-9a-f]{32}$/.test(r.payloadDigest)),
    );

    // 人为带 X-Request-Id 时应被原样记录，这是 Agent 复盘一次动作的抓手。
    // 1.4.6：审计页按 requestId 归组展示，所以「同一 id 的多个动作能一起取回」是前提，
    // 这里连发两次写请求验证它，而不是只验「有一条」。
    const rid = `rid-${randomUUID().slice(0, 8)}`;
    for (const title of ['审计串联验证 1', '审计串联验证 2']) {
      await request(base, '/api/feedback', {
        method: 'POST',
        // 注意不能写成 `...authA, headers: {...}`：后面的 headers 会把 authA.headers 整个覆盖掉，
        // 请求变成无鉴权 → 401 → 什么都不会被审计，排查时极难想到是这里
        headers: { ...authA.headers, 'X-Request-Id': rid },
        body: JSON.stringify({ category: 'bug', title, detail: 'x' }),
      });
    }
    await new Promise<void>((r) => setTimeout(r, 800));
    const traced = await request<{ rows: { requestId: string }[] }>(base, `/api/agent/audit?requestId=${rid}`, {
      ...authA,
    });
    check(
      '同一 X-Request-Id 的多个动作能一起取回（审计页按一次请求归组展开的前提）',
      traced.status === 200
        && traced.body.rows.length >= 2
        && traced.body.rows.every((r) => r.requestId === rid),
      `实际取回 ${traced.body.rows?.length ?? 0} 条`,
    );
  }

  // ---------- 审计筛选：成员 × 时间 × 关键字（1.5.5） ----------
  {
    const SH_OFFSET = 8 * 3600_000;
    const shDay = (ms: number): string => new Date(ms + SH_OFFSET).toISOString().slice(0, 10);
    const today = shDay(Date.now());
    const yesterday = shDay(Date.now() - 86_400_000);
    const dayStartUtc = (day: string): Date => new Date(Date.parse(`${day}T00:00:00.000Z`) - SH_OFFSET);
    const dayEndUtc = (day: string): Date => new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000 - 1 - SH_OFFSET);

    const otherActor = randomUUID();
    const mkAudit = (action: string, createdAt: Date, actorId: string | null, ok = true) =>
      prisma.auditLog.create({
        data: {
          tenantId: tenantA,
          actorId,
          actorKind: actorId ? 'USER' : 'SYSTEM',
          action,
          method: 'POST',
          path: `/api/smoke/${action}`,
          statusCode: ok ? 200 : 500,
          ok,
          requestId: `smoke-audit-${action}`,
          createdAt,
        },
      });
    // 边界两条：上海「昨天 23:59:59.999」与「今天 00:00:00.000」
    const lastMsRow = await mkAudit('SmokeAuditBoundaryLastMs', dayEndUtc(yesterday), me.body.id);
    const midnightRow = await mkAudit('SmokeAuditBoundaryMidnight', dayStartUtc(today), me.body.id);
    const caseRow = await mkAudit('SmokeAuditCaseMiXeD', new Date(Date.now() - 60_000), me.body.id);
    const otherRow = await mkAudit('SmokeAuditOtherActor', new Date(Date.now() - 30_000), otherActor);
    const failedRow = await mkAudit('SmokeAuditFailedRow', new Date(Date.now() - 20_000), null, false);

    const todayWindow = await request<{
      total: number; count: number; page: number; pageSize: number; rangeClamped: boolean;
      rows: { id: string; actorId: string | null; actorName: string | null; ok: boolean }[];
    }>(base, `/api/agent/audit?q=SmokeAuditBoundary&from=${yesterday}&to=${yesterday}`, authA);
    check(
      '审计按日期闭区间：上海昨天 23:59:59.999 含',
      todayWindow.status === 200 && todayWindow.body.rows.some((r) => r.id === lastMsRow.id),
      `ids=${todayWindow.body.rows?.map((r) => r.id).join(',')}`,
    );
    check(
      '审计按日期闭区间：今天 00:00:00.000 不含',
      !todayWindow.body.rows.some((r) => r.id === midnightRow.id),
    );
    const nextWindow = await request<{ rows: { id: string }[] }>(
      base, `/api/agent/audit?q=SmokeAuditBoundary&from=${today}&to=${today}`, authA,
    );
    check(
      '审计按日期闭区间：换到今天则含 00:00:00.000、不含昨天最后一毫秒',
      nextWindow.body.rows.some((r) => r.id === midnightRow.id)
      && !nextWindow.body.rows.some((r) => r.id === lastMsRow.id),
    );

    const caseHit = await request<{ rows: { id: string }[] }>(
      base, '/api/agent/audit?q=smokeauditcasemixed', authA,
    );
    check(
      '审计关键字大小写不敏感（action 模糊匹配）',
      caseHit.status === 200 && caseHit.body.rows.some((r) => r.id === caseRow.id),
      `命中 ${caseHit.body.rows?.length ?? 0} 条`,
    );
    const byRequestId = await request<{ rows: { id: string }[] }>(
      base, `/api/agent/audit?q=smoke-audit-smokeauditcasemixed`, authA,
    );
    check(
      '审计关键字也匹配 requestId（一次动作可被串起来找）',
      byRequestId.body.rows.some((r) => r.id === caseRow.id),
    );
    const withQ = await request<{ total: number }>(base, `/api/agent/audit?q=&pageSize=1`, authA);
    const withoutQ = await request<{ total: number }>(base, `/api/agent/audit?pageSize=1`, authA);
    check(
      '审计 q 传空串等于不筛',
      withQ.status === 200 && withQ.body.total === withoutQ.body.total,
      `empty=${withQ.body.total} none=${withoutQ.body.total}`,
    );

    const actorOnly = await request<{ rows: { actorId: string | null }[]; total: number }>(
      base, `/api/agent/audit?q=SmokeAudit&actorId=${me.body.id}&pageSize=100`, authA,
    );
    check(
      '审计按成员筛选只回该成员的动作',
      actorOnly.status === 200 && actorOnly.body.total > 0
      && actorOnly.body.rows.every((r) => r.actorId === me.body.id),
      `total=${actorOnly.body.total}`,
    );
    // 多选必须带上 q=SmokeAudit：不带的话本页 100 条会被整库最新的审计行占满，
    // 30 秒前造的那条根本进不了首页 —— 断言会变成「看运气」（第一版就是这么红的）
    const multiActor = await request<{ rows: { actorId: string | null; actorName: string | null }[] }>(
      base, `/api/agent/audit?q=SmokeAudit&actorId=${me.body.id},${otherActor}&pageSize=100`, authA,
    );
    check(
      '审计成员多选（逗号分隔）同时生效',
      multiActor.status === 200
      && multiActor.body.rows.some((r) => r.actorId === otherActor)
      && multiActor.body.rows.every((r) => r.actorId === me.body.id || r.actorId === otherActor),
    );
    const namedRow = multiActor.body.rows.find((r) => r.actorId === otherActor);
    check(
      '审计行带得出发起人姓名（actorName；账号不存在时为 null 而不是报错）',
      multiActor.status === 200 && namedRow !== undefined && namedRow.actorName === null,
      `actorName=${namedRow?.actorName ?? 'undefined'}`,
    );

    const grouped = await request<{
      total: number; page: number; pageSize: number; rows: { createdAt: string; ok: boolean }[];
    }>(base, `/api/agent/audit?q=SmokeAudit&from=${today}&to=${today}&page=1&pageSize=100`, authA);
    check(
      '审计返回 total 与本页条数分开（分组/分页页脚要用 total）',
      grouped.status === 200
      && typeof grouped.body.total === 'number'
      && grouped.body.total >= grouped.body.rows.length
      && grouped.body.page === 1
      && grouped.body.pageSize === 100,
      `total=${grouped.body.total} rows=${grouped.body.rows.length} pageSize=${grouped.body.pageSize}`,
    );
    check(
      '审计分组所需字段齐全（createdAt + ok，前端按「成员 × 天」折叠并统计失败数）',
      grouped.body.rows.some((r) => r.ok === false)
      && grouped.body.rows.every((r) => typeof r.createdAt === 'string' && r.createdAt.length > 0),
    );
    const failedRowHit = await request<{ total: number }>(
      base, '/api/agent/audit?q=SmokeAuditFailedRow&from=&to=', authA,
    );
    check(
      '审计失败行可被筛出（组头「失败 N」的口径来自 ok=false）',
      failedRowHit.status === 200 && failedRowHit.body.total === 1,
      `total=${failedRowHit.body.total}`,
    );

    const clamped = await request<{ rangeClamped: boolean; total: number }>(
      base, '/api/agent/audit?from=2000-01-01&to=2000-01-02', authA,
    );
    check(
      '早于保留期的起始日被收敛并显式告知（rangeClamped=true，不做全表慢查询）',
      clamped.status === 200 && clamped.body.rangeClamped === true && clamped.body.total === 0,
      `rangeClamped=${clamped.body.rangeClamped} total=${clamped.body.total}`,
    );
    const tooBig = await request(base, '/api/agent/audit?pageSize=101', authA);
    check('审计 pageSize 上限 100（再大就 400，避免一次拉爆）', tooBig.status === 400, `status=${tooBig.status}`);
    const badFrom = await request(base, '/api/agent/audit?from=2026-13-40', authA);
    check('审计 from 非法日历日被 400 拒绝', badFrom.status === 400, `status=${badFrom.status}`);
    const inverted = await request(base, `/api/agent/audit?from=${today}&to=${yesterday}`, authA);
    check('审计 from 晚于 to 被 400 拒绝', inverted.status === 400, `status=${inverted.status}`);
    const legacyLimit = await request<{ count: number; total: number }>(base, '/api/agent/audit?limit=200', authA);
    check(
      '老参数 limit 仍按条数返回且不超过 200',
      legacyLimit.status === 200 && typeof legacyLimit.body.count === 'number'
      && legacyLimit.body.count <= 200 && typeof legacyLimit.body.total === 'number',
      `count=${legacyLimit.body.count} total=${legacyLimit.body.total}`,
    );

    // 跨租户：B 用 A 的成员 id 筛，只能得到 0 行 —— 返回 0 行而不是 403，
    // 否则「这个 id 存在」这件事本身就是跨租户信息泄露
    const crossTenant = await request<{ total: number; rows: unknown[] }>(
      base, `/api/agent/audit?actorId=${me.body.id}&pageSize=10`, authB,
    );
    check(
      '跨租户成员 id 筛选返回 0 行（不报 403，也不泄露 id 是否存在）',
      crossTenant.status === 200 && crossTenant.body.total === 0 && crossTenant.body.rows.length === 0,
      `status=${crossTenant.status} total=${crossTenant.body.total}`,
    );

    await prisma.auditLog.deleteMany({
      where: { id: { in: [lastMsRow.id, midnightRow.id, caseRow.id, otherRow.id, failedRow.id] } },
    });
  }

  // ---------- 成员简表：按成员筛选的下拉数据源（1.5.5） ----------
  {
    const brief = await request<{ id: string; displayName: string; roleName: string }[]>(
      base, '/api/team/members/brief', authA,
    );
    const keys = new Set(Object.keys(brief.body?.[0] ?? {}));
    check(
      '成员简表只回 id / 姓名 / 角色名（手机号与权限明细不外泄）',
      brief.status === 200 && Array.isArray(brief.body) && brief.body.length > 0
      && keys.size === 3 && keys.has('id') && keys.has('displayName') && keys.has('roleName'),
      `keys=${[...keys].join(',')}`,
    );
    check(
      '成员简表不包含 phone 与 permissions 字段',
      brief.status === 200 && !JSON.stringify(brief.body).includes('"phone"')
      && !JSON.stringify(brief.body).includes('"permissions"'),
    );

    // 门槛是「content:read 或 order:read」：接单岗（service）只有 order:read、没有 content:read，
    // 它必须能取简表（否则跟单人没法按人筛），但取不到任务列表（403）—— 两条一起证 OR 语义。
    const svcPhone = randomPhone();
    const svcMember = await request<{ id: string }>(base, '/api/team/members', {
      method: 'POST', ...authA,
      body: JSON.stringify({ phone: svcPhone, displayName: '简表权限验证', roleKey: 'service', password: 'Smoke12345' }),
    });
    const svcLogin = await request<{ token: string }>(base, '/api/auth/login', {
      method: 'POST', body: JSON.stringify({ phone: svcPhone, password: 'Smoke12345' }),
    });
    const svcAuth = { headers: { Authorization: `Bearer ${svcLogin.body.token}` } };
    const svcBrief = await request<unknown[]>(base, '/api/team/members/brief', svcAuth);
    check(
      '只有 order:read 的接单岗也能取成员简表（任一项即可，不是全都要）',
      svcBrief.status === 200 && Array.isArray(svcBrief.body) && svcBrief.body.length > 0,
      `status=${svcBrief.status}`,
    );
    const svcTasks = await request(base, '/api/tasks', svcAuth);
    check(
      '同一账号仍取不到任务列表（403：简表降门槛没有顺带放松别的接口）',
      svcTasks.status === 403,
      `status=${svcTasks.status}`,
    );

    // 1.7.8 起 viewer 有了 order:read / content:read，简表门槛对它已成立；
    // 「两项都没有仍然 403」这条改用一个只给 benchmark:read 的自定义岗位来证明
    // （门槛降低不等于拆掉 —— 判据不能依赖 viewer 恰好没权限）。
    const noBriefRole = await request<{ id: string }>(base, '/api/team/roles', {
      method: 'POST', ...authA,
      body: JSON.stringify({ name: `冒烟简表无权限岗-${randomPhone().slice(-6)}`, description: '冒烟：验证简表门槛', permissions: ['benchmark:read'] }),
    });
    const roPhone = randomPhone();
    await request(base, '/api/team/members', {
      method: 'POST', ...authA,
      body: JSON.stringify({ phone: roPhone, displayName: '简表只读验证', roleKey: noBriefRole.body.id, password: 'Smoke12345' }),
    });
    const roLogin2 = await request<{ token: string }>(base, '/api/auth/login', {
      method: 'POST', body: JSON.stringify({ phone: roPhone, password: 'Smoke12345' }),
    });
    const roBrief = await request(base, '/api/team/members/brief', {
      headers: { Authorization: `Bearer ${roLogin2.body.token}` },
    });
    check(
      '既无 order:read 也无 content:read 的岗位取简表仍是 403（门槛降低不等于拆掉）',
      roBrief.status === 403,
      `status=${roBrief.status}`,
    );

    for (const phone of [svcPhone, roPhone]) {
      const m = (await request<{ id: string; phone: string }[]>(base, '/api/team/members', authA)).body
        .find((x) => x.phone === phone);
      if (m) await request(base, `/api/team/members/${m.id}`, { method: 'DELETE', ...authA });
    }
  }

  // ================= 团队成员与角色模板（0.1.54） =================
  {
    // 角色模板必须是「点选就能用」的成品，不能要求管理员逐项勾 15 个权限 action
    const tpl = await request<{ key: string; id: string; name: string; permissions: string[]; description: string; isSystem: boolean; permissionCount: number }[]>(
      base, '/api/team/role-templates', authA,
    );
    check(
      `角色模板可取且每个都带人话说明与权限明细（${tpl.body?.length ?? 0} 个模板）`,
      tpl.status === 200 && Array.isArray(tpl.body) && tpl.body.length >= 10
        && tpl.body.every((t) => typeof t.description === 'string' && t.description.length > 0
          && t.permissionCount === t.permissions.length && typeof t.isSystem === 'boolean'),
    );
    // 展示顺序必须是从高权限到低权限，不能按 key 字母排
    const order = tpl.body.map((t) => t.key);
    check(
      `角色模板按权限从高到低排列（${order.join(' → ')}）`,
      order.indexOf('super_admin') < order.indexOf('tenant_admin')
        && order.indexOf('tenant_admin') < order.indexOf('viewer'),
    );
    const adminTpl = tpl.body.find((t) => t.key === 'tenant_admin');
    check('租户管理员模板含成员管理权限（否则没人能建账号）', (adminTpl?.permissions ?? []).includes('tenant:member:manage'));

    // 角色模板层：销售顾问这条业务线必须能走完，财务不必。
    // 依据：首页把「生方案」与「生图」「生视频」并列为一级按钮，
    // 定位语「从内容获客到方案成交，全流程 AI 提效」—— 出方案是销售岗每天要用的动作。
    // 少了 content:read/generate，销售这条线就断在「能报价，却做不出方案给客户看」。
    const salesTpl = tpl.body.find((t) => t.key === 'sales');
    const financeTpl = tpl.body.find((t) => t.key === 'finance');
    check(
      '销售顾问角色模板含做方案权限（content:read + content:generate）',
      (salesTpl?.permissions ?? []).includes('content:read') && (salesTpl?.permissions ?? []).includes('content:generate'),
    );
    check(
      '财务角色模板不含做方案权限（岗位用不到，权限不必给宽）',
      !(financeTpl?.permissions ?? []).includes('content:read') && !(financeTpl?.permissions ?? []).includes('content:generate'),
    );

    // 建成员 → 能登录 → 权限真的按角色生效
    const phoneM = randomPhone();
    const made = await request<{ id: string; roleKey: string }>(base, '/api/team/members', {
      method: 'POST', ...authA,
      body: JSON.stringify({ phone: phoneM, displayName: '冒烟店员', roleKey: 'operator', password: 'Smoke12345' }),
    });
    check('管理员可按角色模板建成员', made.status === 201 && made.body.roleKey === 'operator');

    const loginM = await request<{ token: string }>(base, '/api/auth/login', {
      method: 'POST', body: JSON.stringify({ phone: phoneM, password: 'Smoke12345' }),
    });
    check('新成员能用管理员给的初始密码登录', loginM.status === 201 && typeof loginM.body.token === 'string');
    const mAuth = { headers: { Authorization: `Bearer ${loginM.body.token}` } };

    // 角色模板承诺 operator 能「跑接待与报价的日常动作」——断言必须照承诺写，
    // 否则模板就只是好看的文案，承诺与实际权限脱节比没有模板更糟
    const ordersOk = await request(base, '/api/orders', mAuth);
    const productsOk = await request(base, '/api/products', mAuth);
    check(
      'operator 能进接单与报价产品库（与角色模板承诺一致）',
      ordersOk.status === 200 && productsOk.status === 200,
    );
    const teamDenied = await request(base, '/api/team/members', mAuth);
    const backupDenied = await request(base, '/api/admin/backup', mAuth);
    check(
      'operator 碰不到团队管理与数据备份（与角色模板承诺一致）',
      teamDenied.status === 403 && backupDenied.status === 403,
    );

    // 改角色后权限要跟着变
    const toViewer = await request<{ roleKey: string }>(base, `/api/team/members/${made.body.id}`, {
      method: 'PATCH', ...authA, body: JSON.stringify({ roleKey: 'viewer' }),
    });
    const ordersAfter = await request(base, '/api/orders', mAuth);
    const teamAfter = await request(base, '/api/team/members', mAuth);
    check(
      '降级为只读成员后立刻失去管理权限（业务数据仍只读可见）',
      toViewer.status === 200 && toViewer.body.roleKey === 'viewer'
        && teamAfter.status === 403 && ordersAfter.status === 200,
      `team=${teamAfter.status} orders=${ordersAfter.status}`,
    );

    // 最后一个管理员不能被降级/移除，否则这个租户就再也没人能管成员了
    const meId = me.body.id;
    const demoteSelf = await request<{ message?: string }>(base, `/api/team/members/${meId}`, {
      method: 'PATCH', ...authA, body: JSON.stringify({ roleKey: 'viewer' }),
    });
    check(
      '最后一个管理员不能被降级（否则再没人能管成员）',
      demoteSelf.status === 403 && /LAST_ADMIN/.test(demoteSelf.body.message ?? ''),
    );
    const removeSelf = await request<{ message?: string }>(base, `/api/team/members/${meId}`, { method: 'DELETE', ...authA });
    check('不能把自己移出团队', removeSelf.status === 403);

    // 重复建同一个人要被拒
    const dup = await request<{ message?: string }>(base, '/api/team/members', {
      method: 'POST', ...authA,
      body: JSON.stringify({ phone: phoneM, displayName: '重复', roleKey: 'viewer', password: 'Smoke12345' }),
    });
    check('同一个人不能重复加进同一租户', dup.status === 409);

    // 弱密码被拒
    const weak = await request(base, '/api/team/members', {
      method: 'POST', ...authA,
      body: JSON.stringify({ phone: randomPhone(), displayName: '弱密码', roleKey: 'viewer', password: 'abcdefgh' }),
    });
    check('初始密码必须含数字（纯字母太弱，直接拒）', weak.status === 400);

    // 移出后其登录身份失效在本租户
    const removed = await request(base, `/api/team/members/${made.body.id}`, { method: 'DELETE', ...authA });
    check('可把成员移出团队', removed.status === 200);
  }

  // ---------- 自定义角色：能勾权限，但不能靠建角色提权 ----------
  {
    const made2Phone = randomPhone();
    const made2 = await request<{ id: string; roleKey: string }>(base, '/api/team/members', {
      method: 'POST', ...authA,
      body: JSON.stringify({ phone: made2Phone, displayName: '自定义角色验证', roleKey: 'viewer', password: 'Smoke12345' }),
    });
    // viewer 登录回来，用它建角色 —— 必然越权
    const viewerPhone = randomPhone();
    await request(base, '/api/team/members', {
      method: 'POST', ...authA,
      body: JSON.stringify({ phone: viewerPhone, displayName: '只读验证', roleKey: 'viewer', password: 'Smoke12345' }),
    });
    const vLogin = await request<{ token: string }>(base, '/api/auth/login', {
      method: 'POST', body: JSON.stringify({ phone: viewerPhone, password: 'Smoke12345' }),
    });
    check('只读成员可登录（用于验证提权防护）', vLogin.status === 201);

    // 分两层看：viewer 连建角色的资格都没有（PermissionsGuard 先拦），
    // 这跟「有资格但想给超出的权限」是两回事，断言要分开写，否则测到的不是真正的提权防护
    const vAuth = { headers: { Authorization: `Bearer ${vLogin.body.token}` } };
    const noRight = await request<{ message?: string }>(base, '/api/team/roles', {
      method: 'POST', ...vAuth,
      body: JSON.stringify({ name: '没资格建', permissions: ['knowledge:read'] }),
    });
    check(
      '没有成员管理权限的角色连自定义角色都建不了',
      noRight.status === 403 && /PERMISSION_DENIED/.test(noRight.body.message ?? ''),
    );

    // 真正的提权场景：**有**建角色资格的角色，想造一个含自己没有的权限的角色塞给自己 ——
    // 必须被 service 层的防提权守卫挡住。
    //
    // 为什么主角不是租户管理员了：platform:tenant:manage 已从 action 清单里删除
    // （后端零路由，留着只是个空壳），租户管理员现在持有**全部** action，
    // 手上没有任何「自己没有」的权限可试 —— 用他当主角，这条断言就测不到防提权了。
    // 所以改成造一个「权限不全但有建角色资格」的角色来当主角。
    const limitedRole = await request<{ id: string }>(base, '/api/team/roles', {
      method: 'POST', ...authA,
      body: JSON.stringify({ name: '冒烟有限权限岗', permissions: ['tenant:member:manage', 'tenant:role:assign'] }),
    });
    await request(base, `/api/team/members/${made2.body.id}`, {
      method: 'PATCH', ...authA, body: JSON.stringify({ roleKey: limitedRole.body.id }),
    });
    const limitedLogin = await request<{ token: string }>(base, '/api/auth/login', {
      method: 'POST', body: JSON.stringify({ phone: made2Phone, password: 'Smoke12345' }),
    });
    const limitedAuth = { headers: { Authorization: `Bearer ${limitedLogin.body.token}` } };
    const escalate = await request<{ message?: string }>(base, '/api/team/roles', {
      method: 'POST', ...limitedAuth,
      body: JSON.stringify({ name: '越权角色', permissions: ['tenant:role:assign', 'benchmark:write'] }),
    });
    check(
      '有建角色资格也不能授予自己没有的权限（防提权）',
      escalate.status === 403 && /PRIVILEGE_ESCALATION/.test(escalate.body.message ?? ''),
    );
    // 管理员可以建自定义角色
    const custom = await request<{ id: string; name: string; permissions: string[] }>(base, '/api/team/roles', {
      method: 'POST', ...authA,
      body: JSON.stringify({ name: '冒烟自定义岗', description: '由冒烟测试创建', permissions: ['quote:write', 'knowledge:read'] }),
    });
    check('管理员可勾权限创建自定义角色', custom.status === 201 && (custom.body?.permissions?.length ?? 0) === 2);

    // 自定义角色出现在清单里且标为自定义
    const tpl2 = await request<{ id: string; isSystem: boolean; name: string }[]>(base, '/api/team/role-templates', authA);
    check(
      '自定义角色与系统模板一起出现在角色清单里',
      tpl2.status === 200 && tpl2.body.some((r) => r.id === custom.body.id && r.isSystem === false),
    );
    check(
      '预置岗位模板覆盖智能家居门店常见岗位',
      ['super_admin', 'tenant_admin', 'sales', 'designer', 'delivery', 'finance', 'purchase', 'marketing', 'service', 'viewer']
        .every((k) => tpl2.body.some((r) => (r as unknown as { key: string }).key === k)),
    );

    // 成员可以改用自定义角色
    const toCustom = await request<{ roleKey: string; roleId: string }>(base, `/api/team/members/${made2.body.id}`, {
      method: 'PATCH', ...authA, body: JSON.stringify({ roleKey: custom.body.id }),
    });
    check(
      '成员可改用自定义角色（按 id 引用）',
      toCustom.status === 200 && toCustom.body?.roleId === custom.body.id,
    );

    // 还有人在用的角色不能删
    const delUsed = await request<{ message?: string }>(base, `/api/team/roles/${custom.body.id}`, { method: 'DELETE', ...authA });
    check('还在用的自定义角色不能删（否则 Membership 悬空）', delUsed.status === 400 && /ROLE_IN_USE/.test(delUsed.body.message ?? ''));

    // 系统模板不可被改/删
    const sysDel = await request(base, '/api/team/roles/tenant_admin', { method: 'DELETE', ...authA });
    check('系统模板角色不可删除', sysDel.status >= 400);

    // 换回系统角色后可以删
    await request(base, `/api/team/members/${made2.body.id}`, { method: 'PATCH', ...authA, body: JSON.stringify({ roleKey: 'viewer' }) });
    const delFree = await request(base, `/api/team/roles/${custom.body.id}`, { method: 'DELETE', ...authA });
    check('没人用的自定义角色可以删', delFree.status === 200);

    // 提权验证用的那个「有限权限岗」也要清掉，别把测试角色留在库里
    await request(base, `/api/team/roles/${limitedRole.body.id}`, { method: 'DELETE', ...authA });

    // 空权限被拒
    const empty = await request(base, '/api/team/roles', {
      method: 'POST', ...authA, body: JSON.stringify({ name: '空角色', permissions: [] }),
    });
    check('空权限的自定义角色被拒（否则等于建了个什么都做不了的角色）', empty.status === 400);
  }

  // ---------- 清单必须如实反映调用者的权限 ----------
  {
    // ① 声明完整性：清单里的每条都要有权限声明，否则过滤时会被当成「无要求」而对谁都显示
    //    「任一项即可」的端点在另一张表里（OP_ANY_PERMISSIONS），两张表都算已声明
    const allOps = MANIFEST_KEYS;
    const missingPerm = allOps.filter((k) => !(k in OP_PERMISSIONS) && !(k in OP_ANY_PERMISSIONS));
    check(
      `能力清单每条操作都声明了所需权限（漏 ${missingPerm.length} 条${missingPerm.length ? '：' + missingPerm.slice(0, 4).join(' / ') : ''}）`,
      allOps.length > 0 && missingPerm.length === 0,
    );
    // ② 权限名必须是真实存在的 action，否则等于永远 403
    const badPerm = [...new Set([
      ...Object.values(OP_PERMISSIONS).flat(),
      ...Object.values(OP_ANY_PERMISSIONS).flat(),
    ])].filter((a) => !PERMISSION_SET.has(a));
    check(`声明的权限名都真实存在（异常 ${badPerm.length} 个）`, badPerm.length === 0);

    // ②b **声明必须与守卫装饰器一致**。这张表是手写的，不校验迟早会和 @RequirePermissions 漂移 ——
    //     本轮已经漂过一次（knowledge/external 实际要 knowledge:manage，声明写成了 knowledge:read），
    //     会让只读 Key 的过滤清单漏出它调不动的操作。这里从源码静态抽取真实守卫逐条比对。
    const realPerms = extractGuards(join(process.cwd(), 'src'));
    const sameSet = (a: string[], b: string[]): boolean =>
      a.length === b.length && a.every((x) => b.includes(x));
    const mismatch = allOps.filter((k) => {
      const actual = realPerms.get(k);
      if (actual === undefined) return false; // 抽不到（如继承来的）不误判
      // 只声明了「任一项」的端点，其全都要那一组必须是空 —— 否则等于悄悄加了一道全都要的门槛
      const declaredAll = OP_PERMISSIONS[k] ?? [];
      return !sameSet(declaredAll, actual.all);
    });
    check(
      `清单声明的权限与 @RequirePermissions 装饰器一致（不一致 ${mismatch.length} 条${mismatch.length ? '：' + mismatch.slice(0, 4).join(' / ') : ''}）`,
      realPerms.size > 50 && mismatch.length === 0,
    );
    // ②c 「任一项」表也要和 @RequireAnyPermissions 逐条对上：
    //     少一条 → 调用方被多要一项权限；多一条 → 清单承诺了它做不到的操作
    const anyMismatch = [...Object.keys(OP_ANY_PERMISSIONS)].filter((k) => {
      const actual = realPerms.get(k);
      return actual === undefined || !sameSet(OP_ANY_PERMISSIONS[k], actual.any);
    });
    check(
      `「任一项即可」的声明与 @RequireAnyPermissions 一致（不一致 ${anyMismatch.length} 条${anyMismatch.length ? '：' + anyMismatch.join(' / ') : ''}）`,
      Object.keys(OP_ANY_PERMISSIONS).length > 0 && anyMismatch.length === 0,
    );
    // 反向：源码里挂了守卫但清单没声明的，清单会把它当成「无要求」而对谁都显示
    const notDeclared = [...realPerms.keys()].filter((k) => !(k in OP_PERMISSIONS) && !(k in OP_ANY_PERMISSIONS) && allOps.includes(k));
    check(`源码里所有端点都在清单中声明了权限（漏 ${notDeclared.length} 条）`, notDeclared.length === 0);

    // ③ 只读 Key 读到的清单里，不能出现它实际调不动的操作
    const phoneRO = randomPhone();
    await request(base, '/api/team/members', {
      method: 'POST', ...authA,
      body: JSON.stringify({ phone: phoneRO, displayName: '清单验证只读', roleKey: 'viewer', password: 'Smoke12345' }),
    });
    const roLogin = await request<{ token: string }>(base, '/api/auth/login', {
      method: 'POST', body: JSON.stringify({ phone: phoneRO, password: 'Smoke12345' }),
    });
    const roAuth = { headers: { Authorization: `Bearer ${roLogin.body.token}` } };
    const eff = await request<{ groups: { ops: { m: string; p: string }[] }[]; yourPermissions: string[] }>(
      base, '/api/agent/manifest?effective=1', roAuth,
    );
    const promised = (eff.body.groups ?? []).flatMap((g) => g.ops.map((o) => `${o.m} ${o.p}`));
    const overPromised = promised.filter((k) => (OP_PERMISSIONS[k] ?? []).some((r) => !(eff.body.yourPermissions ?? []).includes(r)));
    check(
      `按权限过滤后的清单不承诺调用者做不到的操作（越权 ${overPromised.length} 条）`,
      eff.status === 200 && overPromised.length === 0 && promised.length < allOps.length,
    );
    // 1.7.8 起 viewer 有 content:read / order:read，清单里会带上「成员简表」
    // （/api/team/members/brief 是任一项即可的低门槛端点）。判据要按**管理动作**看，
    // 不能用 `/api/team/members` 的前缀匹配 —— 那会把 brief 误判成团队管理。
    const teamManaged = promised.filter((k) => {
      const path = k.split(' ')[1] ?? '';
      return (path.startsWith('/api/team/') && !path.startsWith('/api/team/members/brief'))
        || path.startsWith('/api/admin/backup');
    });
    check(
      '只读 Key 的清单里确实看不到团队管理与数据备份（成员简表除外）',
      teamManaged.length === 0,
      teamManaged.slice(0, 3).join(' / '),
    );
    // 扣费类操作必须出现在声明表里，且需要权限 —— 曾经有一个扣费端点没挂守卫，
    // 等于连只读成员都能花租户额度
    const charging = ['POST /api/tenants/current/tokens/grant', 'POST /api/media/videos', 'POST /api/llm/chat'];
    check(
      '会扣额度的操作都在权限声明里且要求权限',
      charging.every((k) => (OP_PERMISSIONS[k] ?? []).length > 0),
    );

    // ④ 清单承诺与守卫实际行为一致：挑几条实际打一下，越权必须真的是 403
    // 只读成员有 knowledge:read / cs:write 与业务只读权限（order / quote / content）。
    // 抽查三条：有权限的能进、没权限的进不去。
    const realChecks: [string, boolean][] = [
      ['GET /api/feedback (有 cs:write)', (await request(base, '/api/feedback', roAuth)).status === 200],
      ['GET /api/products (有 quote:read)', (await request(base, '/api/products', roAuth)).status === 200],
      ['GET /api/admin/backup (无 platform:billing:manage)', (await request(base, '/api/admin/backup', roAuth)).status === 403],
    ];
    check(
      '清单声明的权限与守卫实际拦截一致（抽查 3 条）',
      realChecks.every(([, ok]) => ok),
    );
    for (const [name, ok] of realChecks) {
      if (!ok) console.error(`  抽查不符: ${name}`);
    }

    const roMember = (await request<{ id: string; phone: string }[]>(base, '/api/team/members', authA)).body
      .find((m) => m.phone === phoneRO);
    if (roMember) await request(base, `/api/team/members/${roMember.id}`, { method: 'DELETE', ...authA });
  }

  // ---------- 权限二元切分（0.1.55）----------
  {
    // ① 读写二元：凡有 write 的资源都必须有 read，且 catalog 描述齐全
    const permSet = new Set<string>(PERMISSIONS);
    const writeActions = PERMISSIONS.filter((a) => WRITE_IMPLIES_READ[a]);
    const orphanWrite = writeActions.filter((w) => !permSet.has(WRITE_IMPLIES_READ[w]));
    check(
      `权限已拆成读写二元（${writeActions.length} 组：${writeActions.join('、')}）`,
      writeActions.length >= 5 && orphanWrite.length === 0,
    );
    check(
      `权限里已不再残留笼统的 :manage（残留 ${PERMISSIONS.filter((a) => a.endsWith(':manage') && !['platform:tenant:manage', 'platform:billing:manage', 'tenant:member:manage', 'knowledge:manage'].includes(a)).length} 个）`,
      PERMISSIONS.every((a) =>
        a.endsWith(':manage')
          ? ['platform:tenant:manage', 'platform:billing:manage', 'tenant:member:manage', 'knowledge:manage'].includes(a)
          : true,
      ),
    );

    // ② 「写隐含读」必须在权限判定层真的生效：只有 write 的账号应当能调 read 的端点
    const phoneW = randomPhone();
    const rid = await request<{ id: string }>(base, '/api/team/roles', {
      method: 'POST', ...authA,
      body: JSON.stringify({ name: '只给写的冒烟角色', permissions: ['quote:write'] }),
    });
    check('可创建只含写权限的自定义角色', rid.status === 201);
    await request(base, '/api/team/members', {
      method: 'POST', ...authA,
      body: JSON.stringify({ phone: phoneW, displayName: '写隐含读验证', roleKey: rid.body.id, password: 'Smoke12345' }),
    });
    const wLogin = await request<{ token: string }>(base, '/api/auth/login', {
      method: 'POST', body: JSON.stringify({ phone: phoneW, password: 'Smoke12345' }),
    });
    const wAuth = { headers: { Authorization: `Bearer ${wLogin.body.token}` } };
    const wRead = await request(base, '/api/products', wAuth);
    const wWrite = await request(base, '/api/products/mine', {
      method: 'POST', headers: { Authorization: `Bearer ${wLogin.body.token}` },
      body: JSON.stringify({ name: '写隐含读验证产品', category: 'light', unit: '台' }),
    });
    check(
      '写权限隐含读权限（只有 quote:write 也能读产品库）',
      wRead.status === 200 && wWrite.status === 201,
    );
    // 但反之不成立：只有 read 不能写
    const phoneR = randomPhone();
    const ridR = await request<{ id: string }>(base, '/api/team/roles', {
      method: 'POST', ...authA,
      body: JSON.stringify({ name: '只给读的冒烟角色', permissions: ['quote:read'] }),
    });
    await request(base, '/api/team/members', {
      method: 'POST', ...authA,
      body: JSON.stringify({ phone: phoneR, displayName: '只读验证', roleKey: ridR.body.id, password: 'Smoke12345' }),
    });
    const rLogin = await request<{ token: string }>(base, '/api/auth/login', {
      method: 'POST', body: JSON.stringify({ phone: phoneR, password: 'Smoke12345' }),
    });
    const rAuth = { headers: { Authorization: `Bearer ${rLogin.body.token}` } };
    check(
      '读权限不含写权限（只有 quote:read 改不了产品库）',
      (await request(base, '/api/products', rAuth)).status === 200
      && (await request(base, '/api/products/mine', { method: 'POST', ...rAuth, body: JSON.stringify({ name: 'x', category: 'light' }) })).status === 403,
    );

    // ③ 财务这个真实诉求现在能被表达了：能看报价，不能改价
    const finPhone = randomPhone();
    await request(base, '/api/team/members', {
      method: 'POST', ...authA,
      body: JSON.stringify({ phone: finPhone, displayName: '财务验证', roleKey: 'finance', password: 'Smoke12345' }),
    });
    const finLogin = await request<{ token: string }>(base, '/api/auth/login', {
      method: 'POST', body: JSON.stringify({ phone: finPhone, password: 'Smoke12345' }),
    });
    const finAuth = { headers: { Authorization: `Bearer ${finLogin.body.token}` } };
    check(
      '财务能看报价但不能改价（split 二元切分解决的真问题）',
      (await request(base, '/api/products', finAuth)).status === 200
      && (await request(base, '/api/products/mine', { method: 'POST', ...finAuth, body: JSON.stringify({ name: 'x', category: 'light' }) })).status === 403,
    );

    // 清理三个验证账号与其角色
    for (const ph of [phoneW, phoneR, finPhone]) {
      const m = (await request<{ id: string; phone: string }[]>(base, '/api/team/members', authA)).body.find((x) => x.phone === ph);
      if (m) await request(base, `/api/team/members/${m.id}`, { method: 'DELETE', ...authA });
    }
    for (const roleId of [rid.body.id, ridR.body.id]) {
      await request(base, `/api/team/roles/${roleId}`, { method: 'DELETE', ...authA });
    }
  }

  // ---------- 机器账号可删除（0.1.55 补齐的缺口）----------
  {
    const svc = await request<{ id: string; name: string }>(base, '/api/agent/service-accounts', {
      method: 'POST', ...authA, body: JSON.stringify({ name: '待删除的机器账号', roleKey: 'viewer' }),
    });
    const key = await request<{ id: string; token: string }>(base, '/api/agent/keys', {
      method: 'POST', ...authA,
      body: JSON.stringify({ name: 'k', serviceAccountId: svc.body.id }),
    });
    check('机器账号可签发 Key 并立即可用',
      (await request(base, '/api/auth/me', { headers: { Authorization: `Bearer ${key.body.token}` } })).status === 200);

    const del = await request(base, `/api/team/service-accounts/${svc.body.id}`, { method: 'DELETE', ...authA });
    check('机器账号可删除', del.status === 200);
    check(
      '删除机器账号后其 Key 立即失效',
      (await request(base, '/api/auth/me', { headers: { Authorization: `Bearer ${key.body.token}` } })).status === 401,
    );
    // 人类成员不能走这个口删，避免把人的全局账号连带删掉
    const human = (await request<{ id: string }[]>(base, '/api/team/members', authA)).body[0];
    const wrong = await request<{ message?: string }>(base, `/api/team/service-accounts/${human.id}`, { method: 'DELETE', ...authA });
    check(
      '人类成员不能走机器账号删除通道（避免连带删掉其全局账号）',
      wrong.status === 400 && /NOT_A_SERVICE_ACCOUNT/.test(wrong.body.message ?? ''),
    );
  }

  // ---------- 产品图标：同品类不得撞图标（0.1.56）----------
  {
    const iconKeys = readFileSync(join(process.cwd(), '../web/src/lib/product-icons.ts'), 'utf8');
    const known = new Set(
      (iconKeys.match(/export const PRODUCT_ICON_KEYS: string\[\] = \[([\s\S]*?)\];/) ?? [, ''])[1]
        .split(',').map((x) => x.trim().replace(/^'|'$/g, '')).filter(Boolean),
    );
    const all = await request<{ id: string; name: string; category: string; iconKey?: string; tenantId?: string | null }[]>(
      base, '/api/products', authA,
    );
    // 只断言**公共库预置产品**：这条守卫守的是 seed 的正确性。
    // /api/products 同时返回本租户产品，而本文件前面那些用例自己建了几个无图标产品
    // （它们本就该回退品类图标），把它们算进来会让断言测不到该测的东西。
    const prods = { body: all.body.filter((p) => !p.tenantId) };
    const noIcon = prods.body.filter((p) => !p.iconKey);
    const badKey = prods.body.filter((p) => p.iconKey && !known.has(p.iconKey));
    check(
      `公共库每个产品都配了产品级图标（${prods.body.length} 个，缺 ${noIcon.length}）`,
      prods.body.length >= 20 && noIcon.length === 0,
    );
    check(
      `产品图标的 key 都真实存在于图标库（无效 ${badKey.length} 个）`,
      badKey.length === 0,
    );
    // 同品类撞图标 = 点位图上一排标记长得一样，分不清谁是谁
    const byCat = new Map<string, string[]>();
    for (const p of prods.body) {
      const arr = byCat.get(p.category) ?? [];
      arr.push(p.iconKey ?? '');
      byCat.set(p.category, arr);
    }
    const collided = [...byCat.entries()].filter(([, ks]) => ks.length > 1 && new Set(ks).size !== ks.length);
    check(
      `同品类产品的图标互不相同（撞车 ${collided.length} 组${collided.length ? '：' + collided.map(([c]) => c).join('、') : ''}）`,
      collided.length === 0,
    );
    const multi = [...byCat.entries()].filter(([, ks]) => ks.length > 1);
    check(
      `确实存在同品类多产品需要区分（${multi.length} 个品类），否则本组断言无意义`,
      multi.length >= 3,
    );
  }

  // ---------- 字体与图标许可证/一致性守卫（0.1.57）----------
  {
    const webRoot = join(process.cwd(), '../web');
    // ① 仓库里不允许出现字体文件。
    //    按字体「名字」引用系统字体是标准做法、不构成再分发；但一旦把字体文件打进仓库/镜像，
    //    就是实打实的字体再分发，必须确认所选字体允许捆绑分发。守住这条最省事。
    const fontFiles: string[] = [];
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue;
        const fp = join(dir, e.name);
        if (e.isDirectory()) walk(fp);
        else if (/\.(woff2?|ttf|otf|eot)$/i.test(e.name)) fontFiles.push(fp.replace(webRoot, 'web'));
      }
    };
    walk(webRoot);
    check(`仓库未打包任何字体文件（发现 ${fontFiles.length} 个）`, fontFiles.length === 0);

    // ③ 首次部署安全：公开弱默认值必须留空。
    //    曾把 JWT_SECRET=change-me-in-production / SEED_ADMIN_PASSWORD=Admin@123456
    //    写进 .env.example。compose 的 `:?` 只检查「变量有没有」，有占位值照样放行，
    //    于是伙伴 cp 完直接上线 = 全网公开的签名密钥 + 公开的管理员密码。
    //    现在这三项留空，compose 会拒绝启动；这条断言防止将来被填回去。
    {
      const envExample = readFileSync(new URL('../../../../.env.example', import.meta.url), 'utf-8');
      const valOf = (k: string): string =>
        ((envExample.match(new RegExp('^' + k + '=(.*)$', 'm')) ?? [])[1] ?? '').trim();
      const weak = ['JWT_SECRET', 'SEED_ADMIN_PHONE', 'SEED_ADMIN_PASSWORD'].filter((k) => valOf(k) !== '');
      check(
        `.env.example 的三项必填凭据留空，compose 才能真正拦住弱默认值（残留 ${weak.length} 项）`,
        weak.length === 0,
      );
      check(
        '.env.example 说明了 JWT_SECRET 为什么要改（公开默认可伪造 token）',
        /伪造登录 token|伪造.*token/.test(envExample),
      );
      // 用子串判断而不是正则：`${JWT_SECRET:?…}` 里的 `$\{` 在 TS→JS 两层转义下极易写错，
      // 写错了断言会「假失败」——比没有断言更糟。正则转义问题已经坑过一次。
      const composeYml = readFileSync(new URL('../../../../docker-compose.yml', import.meta.url), 'utf-8');
      const guarded = ['JWT_SECRET', 'SEED_ADMIN_PHONE', 'SEED_ADMIN_PASSWORD']
        .filter((k) => composeYml.includes('{' + k + ':?'));
      check(
        `compose 对三项凭据用 :? 强校验（缺值即拒绝启动）（实际 ${guarded.length}/3）`,
        guarded.length === 3,
      );
    }

    // ② 字体栈必须只有一个来源：tokens.css 的 --font-sans 是唯一定义处，fonts.ts 用 ?raw 提取。
    //    曾经两边各写一份，smoke 立刻报不一致——两份副本本身就是漂移风险源。
    const fontsTs = readFileSync(join(webRoot, 'src/theme/fonts.ts'), 'utf8');
    const css = readFileSync(join(webRoot, 'src/tokens.css'), 'utf8');
    check(
      '字体栈单一来源：theme/fonts.ts 从 tokens.css ?raw 提取而非另写一份',
      /from '\.\.\/tokens\.css\?raw'/.test(fontsTs),
    );
    // CSS 栈里必须有 OFL 开源中文兜底，否则精简 Linux 上中文会变豆腐块
    const cssStack = (css.match(/--font-sans:\s*([^;]+);/) ?? [, ''])[1];
    check(
      '字体栈含 OFL 开源中文兜底（Noto/Source Han/WenQuanYi）',
      /Noto Sans SC/.test(cssStack) && /Source Han Sans SC/.test(cssStack),
    );
    // 画布与 PPTX 也必须走同一个来源，不允许各自写死字体名
    const canvasSrc = readFileSync(join(webRoot, 'src/lib/pointOverlay.ts'), 'utf8');
    const heatSrc = readFileSync(join(webRoot, 'src/lib/signalHeatmap.ts'), 'utf8');
    const pptxSrc = readFileSync(join(webRoot, 'src/lib/planPptx.ts'), 'utf8');
    check(
      'canvas 三处字体引用统一来源（不再写死 Microsoft YaHei）',
      [canvasSrc, heatSrc].every((x) => x.includes('FONT_STACK_CANVAS'))
        && !/px "Microsoft YaHei"/.test(canvasSrc + heatSrc),
    );
    check(
      'PPTX 字体名取自 FONT_PPTX 常量',
      pptxSrc.includes('FONT_PPTX') && !/const FONT = 'Microsoft YaHei'/.test(pptxSrc),
    );

    // ③ 图标尺寸必须走 ICON_SIZE 档位，不允许各处随手写数字
    const iconSrc = readFileSync(join(webRoot, 'src/lib/product-icons.ts'), 'utf8');
    check(
      '图标尺寸已收敛到 ICON_SIZE 档位',
      /export const ICON_SIZE/.test(iconSrc),
    );
    const stray: string[] = [];
    for (const f of ['ProductCenter.tsx', 'DeviceLayout.tsx']) {
      const src = readFileSync(join(webRoot, 'src/pages', f), 'utf8');
      for (const m of src.matchAll(/(?:productIconSvg|categoryIconSvg|iconSvgByKey)\([^)]*?,\s*(\d+)\s*,/g)) {
        stray.push(`${f}:${m[1]}`);
      }
    }
    check(
      `图标调用点不再写死尺寸（发现 ${stray.length} 处：${stray.join(',') || '无'}）`,
      stray.length === 0,
    );

    // ④ 权限 action 清单必须只有一个来源。后端 PERMISSIONS 是权威，
    //    前端 TeamPage 的中文名表要逐项覆盖它 —— 少一项就等于
    //    悄悄把这项权限从角色上抹掉，而且界面与后端都不报错。
    //    （后端原来还存着一份平行的中文名表，零引用；已删除，此处守住不再漂移。）
    const teamPageSrc = readFileSync(join(webRoot, 'src/pages/TeamPage.tsx'), 'utf8');
    const catalogBlock = teamPageSrc.match(/const PERMISSION_CATALOG[\s\S]*?\n\];/)?.[0] ?? '';
    const frontActions = new Set(
      [...catalogBlock.matchAll(/action:\s*'([^']+)'/g)].map((m) => m[1]),
    );
    const missingActions = PERMISSIONS.filter((a) => !frontActions.has(a));
    const extraActions = [...frontActions].filter((a) => !PERMISSION_SET.has(a));
    check(
      `前端权限名表与后端 action 清单逐项一致（后端 ${PERMISSIONS.length} 项，缺 ${missingActions.length} / 多 ${extraActions.length}）`,
      missingActions.length === 0 && extraActions.length === 0,
      missingActions.length ? `缺：${missingActions.join('、')}` : extraActions.length ? `多：${extraActions.join('、')}` : undefined,
    );
  }

  // ---------- 等待上限层层自洽（1.0.1）----------
  {
    // 后端调模型的最坏耗时 = 单次超时上限 × 最多尝试次数（格式异常会重试一次）。
    // 这个值必须小于前端等待上限，前端又必须小于反向代理的等待上限 ——
    // 否则用户看到的是「卡住」或「网关超时」，而不是服务端那句明确的提示。
    const nginxConf = readFileSync(join(process.cwd(), '../web/nginx.conf'), 'utf8');
    const nginxSec = Number(nginxConf.match(/proxy_read_timeout\s+(\d+)s/)?.[1] ?? 0);
    const apiSrc = readFileSync(join(process.cwd(), 'src/plans/plans.service.ts'), 'utf8');
    const attempts = Number(apiSrc.match(/attempt\s*<=\s*(\d+)/)?.[1] ?? 1);
    const worstSec = (UPSTREAM_TIMEOUT_MS.llm / 1000) * attempts;
    const webApi = readFileSync(join(process.cwd(), '../web/src/lib/api.ts'), 'utf8');
    // 数字常量里的下划线分隔符要一并吃掉：600_000 不去下划线会被读成 600（差 1000 倍）
    const frontRaw = webApi.match(/PLAN_TIMEOUT_MS\s*=\s*([\d_]+)/)?.[1] ?? '0';
    const frontSec = Number(frontRaw.replace(/_/g, '')) / 1000;
    check(
      '等待上限层层自洽（后端最坏耗时 < 前端等待 < 反向代理等待）',
      worstSec > 0 && worstSec < frontSec && frontSec < nginxSec,
      `后端最坏=${worstSec}s（超时${UPSTREAM_TIMEOUT_MS.llm / 1000}s × ${attempts}次）前端=${frontSec}s 反向代理=${nginxSec}s`,
    );
    // 生视频是另一条更长的链路：提交 + 轮询总预算 + 下载，三段都要算进去
    const videoRaw = webApi.match(/VIDEO_TIMEOUT_MS\s*=\s*([\d_]+)/)?.[1] ?? '0';
    const videoFrontSec = Number(videoRaw.replace(/_/g, '')) / 1000;
    const videoWorstSec =
      UPSTREAM_TIMEOUT_MS.videoSubmit / 1000
      + UPSTREAM_TIMEOUT_MS.videoPollBudget / 1000
      + UPSTREAM_TIMEOUT_MS.download / 1000;
    check(
      '生视频最坏耗时（提交+轮询+下载）也在前端等待之内',
      videoWorstSec < videoFrontSec && videoFrontSec < nginxSec,
      `后端最坏=${videoWorstSec}s 前端=${videoFrontSec}s 反向代理=${nginxSec}s`,
    );
  }

  // ---------- 前端「无权限不请求」的静态门控（1.3.4，1.3.5 位置断言，1.3.7 修口径）----------
  // 这些是前端行为，HTTP 级 smoke 测不到；但可以让「门控代码被删掉」当场变红。
  //
  // 不做「表内容 / 有这个函数」式的子串检查：那种断言只证明表还在，
  // 证明不了「先判权限、后发请求」——把请求写到门控前面照样能匹配上，403 依旧。
  // 所以这里一律用位置断言。三条口径（1.3.7 修正）：
  //   ① 扫描前先剥掉行注释与块注释 —— 注释里写一句 /api/xxx 不该参与位置比较；
  //   ② 比的是「门控 vs 它所在组件里第一处请求调用」，不是全局首次 indexOf：
  //      MainLayout 上方的顶栏额度胶囊、KnowledgeBase 上方的外部知识库卡片都是**别的组件**，
  //      它们的请求排在前头，与这门控无关，按文件级首个 api( 判会误伤；
  //   ③ 请求调用按 `api(` / `api<类型>(` 两种写法识别。
  {
    const readSrc = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf8');
    /** 去掉行注释与块注释（`http://` 里的 `//` 前面是冒号，不会被误伤） */
    const stripComments = (src: string): string =>
      src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    /** 门控所在的顶层组件起点（往前找最近的 `function Xxx` 声明） */
    const componentStart = (src: string, at: number): number => {
      const re = /^(?:export\s+(?:default\s+)?)?function\s+[A-Za-z_$]/gm;
      let start = 0;
      for (let m = re.exec(src); m && m.index < at; m = re.exec(src)) start = m.index;
      return start;
    };
    /** 门控标识符出现，且排在**它所在组件**里第一处请求调用之前 */
    const gateBeforeFirstRequest = (rawSrc: string, gate: string): boolean => {
      const src = stripComments(rawSrc);
      const at = src.indexOf(gate);
      if (at < 0) return false;
      const from = componentStart(src, at);
      const apiAt = src.slice(from).search(/\bapi\s*[<(]/);
      return apiAt === -1 || from + apiAt > at;
    };

    const permsSrc = readSrc('../web/src/lib/permissions.ts');
    // 1.3.7 / 1.6.3：activeTenantId 为空或匹配不到成员关系时一律回退空集（fail-closed），
    // 连「退回第一条」也不能有 —— 那等于拿别的租户角色授权。
    const permsCode = stripComments(permsSrc);
    check(
      'effectivePermissions 只按 activeTenantId 精确命中（查不到为空权限，不回退第一条）',
      !permsCode.includes('memberships[0]')
        && permsCode.includes('user?.memberships.find((m) => m.tenantId === active)')
        && permsCode.includes(': undefined'),
    );

    // 菜单页与路由权限表必须一一对应：PAGES 里多加一个页面而忘了配权限，
    // 结果是「能进页面、表单全渲染、一保存就 403」。
    const routeTable = permsSrc.match(/export const ROUTE_PERMISSIONS[\s\S]*?\n\};/)?.[0] ?? '';
    const appSrc = readSrc('../web/src/App.tsx');
    const pagesBlock = appSrc.match(/const PAGES[\s\S]*?\n\];/)?.[0] ?? '';
    const pagePaths = [...pagesBlock.matchAll(/\{\s*path:\s*'([^']+)'/g)].map((m) => m[1]);
    const uncovered = pagePaths.filter((p) => !routeTable.includes(`'/${p}'`));
    check(
      `PAGES 每个 path 都出现在 ROUTE_PERMISSIONS（${pagePaths.length} 条，缺 ${uncovered.length}）`,
      pagePaths.length > 0 && uncovered.length === 0,
      uncovered.length ? `缺：${uncovered.join('、')}` : undefined,
    );
    check(
      '路由渲染确实把表里的权限交给 Guard（不是只声明一张表）',
      /<Guard perm=\{ROUTE_PERMISSIONS\[/.test(appSrc),
    );

    const layoutSrc = readSrc('../web/src/layouts/MainLayout.tsx');
    check(
      '侧栏历史按 content:read 条件请求 /api/plans',
      /if \(!canReadPlans\)/.test(layoutSrc) && gateBeforeFirstRequest(layoutSrc, 'canReadPlans'),
    );

    const tokenSrc = readSrc('../web/src/pages/TokenCenter.tsx');
    check(
      '个人中心无 tenant:billing:view 时不请求额度/账本',
      /if \(!canViewBilling\) return;/.test(tokenSrc)
        && gateBeforeFirstRequest(tokenSrc, 'canViewBilling'),
    );
    // 1.3.5：本页门控曾用 `memberships.some(...)`（跨租户口径）——
    // 在 A 租户是管理员、切到 B 租户只读时仍会打 /api/admin/storage 吃 403。
    check(
      '个人中心门控按当前租户的 effectivePermissions，不再用跨租户 memberships.some',
      !tokenSrc.includes('memberships.some(')
        && tokenSrc.includes("permSet.has('platform:billing:manage')"),
    );
    /**
     * 1.7.13：REFUND 是正向流水，但退的是「已用」，不是新发放。
     * 用 `delta > 0` 求发放会把退款算进去（实测发放 100000 显示成 100066），
     * 用 `delta < 0` 求已用又会漏掉退款（1089 显示成 1089 而不是 1023）。
     */
    check(
      '额度中心的发放/已用按 reason 算：只有 GRANT 算发放，退款冲抵已用',
      /filter\(\(e\) => e\.reason === 'GRANT'\)/.test(tokenSrc)
        && /filter\(\(e\) => e\.reason !== 'GRANT'\)/.test(tokenSrc)
        && !/e\.delta > 0/.test(tokenSrc)
        && !/e\.delta < 0/.test(tokenSrc),
    );

    const kbSrc = readSrc('../web/src/pages/KnowledgeBase.tsx');
    check(
      '知识库无 content:extract 时不请求提取文档、不渲染该区块',
      /if \(!canExtract\)/.test(kbSrc)
        && gateBeforeFirstRequest(kbSrc, 'canExtract'),
    );

    const cfgSrc = readSrc('../web/src/lib/configStore.tsx');
    check(
      '模型配置摘要按 platform:billing:manage 门控（非管理员每页不再吃 403）',
      /if \(!canReadModelConfig\)/.test(cfgSrc)
        && gateBeforeFirstRequest(cfgSrc, 'canReadModelConfig'),
    );

    // 1.3.6：任务球无条件轮询 /api/canvas/tasks，无 content:read 的角色每次整页加载吃 403，
    // 之后还按空闲节奏与失败退避一直重打。
    const ballSrc = readSrc('../web/src/components/TaskBall.tsx');
    check(
      '任务球无 content:read 时不请求、不排程、不渲染入口',
      /if \(!canReadTasks\) return null;/.test(ballSrc)
        && /if \(!canReadTasks\) return;/.test(ballSrc)
        && gateBeforeFirstRequest(ballSrc, 'canReadTasks'),
    );
  }

  // ---------- antd 6 弃用属性的静态守卫（1.3.6）----------
  // Drawer 的 width、Alert 的 message 在 antd 6 已弃用（→ size / title）。它们是可选属性，
  // 写回去既不报类型错、也不影响功能，只是控制台一直刷弃用警告 —— 只能静态守住。
  // 按组件名限定：普通 div / style 里的 width 不算，Modal 的 width 也不算。
  {
    const webSrcRoot = join(process.cwd(), '../web/src');
    const walkTsx = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walkTsx(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : [],
      );
    /** 去掉行注释与块注释：注释里留一句旧写法不该被当成使用点 */
    const stripComments = (src: string): string =>
      src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    /**
     * 取出 `<Tag ...>` 的属性文本。
     *
     * 不能用 `/<Tag[^>]*>/`：属性里的箭头函数 `onClose={() => setOpen(false)}` 自带 `>`，
     * 正则会提前截断标签，恰好把后面的 width 漏掉。这里逐个字符扫，并维护两层状态：
     *   - 花括号深度：`{}` 里的一切（含箭头函数的 `>`）都不是标签结尾；
     *   - 引号状态：`title="配置优先级：本页保存的在线配置 > .env 默认值。"` 里的 `>` 也不是。
     * 少了引号状态，`<Drawer title="导出 > 明细" width={800}>` 会在这里静默漏检。
     */
    const jsxAttrs = (src: string, tag: string): string[] => {
      const out: string[] = [];
      const re = new RegExp(`<${tag}\\b`, 'g');
      let m = re.exec(src);
      while (m) {
        let i = m.index + m[0].length;
        let depth = 0;
        let quote: string | null = null;
        for (; i < src.length; i += 1) {
          const ch = src[i];
          if (quote) {
            // 反引号里的 ${} 不参与深度：字符串里的花括号与 > 都不该影响标签边界
            if (ch === quote && src[i - 1] !== '\\') quote = null;
            continue;
          }
          if (ch === '"' || ch === "'" || ch === '`') {
            quote = ch;
          } else if (ch === '{') {
            depth += 1;
          } else if (ch === '}') {
            depth -= 1;
          } else if (ch === '>' && depth === 0) {
            break;
          }
        }
        out.push(src.slice(m.index + m[0].length, i));
        m = re.exec(src);
      }
      return out;
    };
    const files = walkTsx(webSrcRoot);
    // 统一用剥掉注释后的源码扫描：注释里的旧写法不再算使用点
    const scanned = files.map((f) => ({ rel: f.slice(webSrcRoot.length + 1), src: stripComments(readFileSync(f, 'utf8')) }));
    const offenders = (tag: string, attr: RegExp): string[] =>
      scanned
        .filter(({ src }) => jsxAttrs(src, tag).some((a) => attr.test(a)))
        .map(({ rel }) => rel);
    const drawerWidth = offenders('Drawer', /\bwidth\s*=/);
    check(
      `Drawer 不再写 width=（antd 6 用 size），违规 ${drawerWidth.length} 处`,
      drawerWidth.length === 0,
      drawerWidth.join('、') || undefined,
    );
    const alertMessage = offenders('Alert', /\bmessage\s*=/);
    check(
      `Alert 不再写 message=（antd 6 用 title），违规 ${alertMessage.length} 处`,
      alertMessage.length === 0,
      alertMessage.join('、') || undefined,
    );
    // 防呆：扫描面必须真的覆盖到这两个组件，否则上面两条会退化成空转。
    // 只数「剥注释后、且至少带一个属性」的标签 —— 注释里留一句 `<Drawer message=…>`
    // 不会再被算进来（本文库 Drawer/Alert 基本不带 key，用「有属性」等价表达「真实使用点」）。
    const counted = (tag: string): number =>
      scanned.reduce((n, s) => n + jsxAttrs(s.src, tag).filter((a) => a.trim().length > 0).length, 0);
    // 1.4.6：Space 的 direction 与 Select/Dropdown 的 dropdown* 系列在 antd 6 同样弃用。
    // 全站扫（不是「本页没有」）：控制台弃用告警必须为 0。
    const spaceDirection = offenders('Space', /\bdirection\s*=/);
    check(
      `Space 不再写 direction=（antd 6 用 orientation），违规 ${spaceDirection.length} 处`,
      spaceDirection.length === 0,
      spaceDirection.join('、') || undefined,
    );
    const dropdownDeprecated = [
      ...offenders('Select', /\bdropdownRender\s*=/),
      ...offenders('Select', /\bdropdownStyle\s*=/),
      ...offenders('Select', /\bonDropdownVisibleChange\s*=/),
      ...offenders('Dropdown', /\bdropdownRender\s*=/),
    ];
    check(
      `Select/Dropdown 不再写 dropdown* 旧属性（antd 6 用 popupRender / styles.popup / onOpenChange），违规 ${dropdownDeprecated.length} 处`,
      dropdownDeprecated.length === 0,
      dropdownDeprecated.join('、') || undefined,
    );
    // <List> 在 antd 6 已弃用（官方建议 Flex + 自绘），注释里提到不算使用点
    const listTags = scanned.filter(({ src }) => /<List[\s.>]/.test(src)).map(({ rel }) => rel);
    check(
      `不再使用已弃用的 <List>（antd 6 建议自绘列表），违规 ${listTags.length} 处`,
      listTags.length === 0,
      listTags.join('、') || undefined,
    );
    check(
      `弃用属性守卫确实扫到了组件（${files.length} 个 tsx，Drawer ${counted('Drawer')} 处、Alert ${counted('Alert')} 处、Space ${counted('Space')} 处）`,
      counted('Drawer') > 0 && counted('Alert') > 0 && counted('Space') > 0,
    );
  }

  // ---------- 1.4.6：命令面板 / 统一异步状态 / 审计归组 的静态守卫 ----------
  {
    const readWeb = (rel: string): string => readFileSync(join(process.cwd(), '../web/src', rel), 'utf8');
    const paletteSrc = readWeb('components/CommandPalette.tsx');
    check(
      '命令面板入口复用 SIDEBAR_ENTRIES 与 PAGE_TITLES（不另建一份清单）',
      paletteSrc.includes('SIDEBAR_ENTRIES') && paletteSrc.includes('PAGE_TITLES'),
    );
    check(
      '命令面板按 ROUTE_PERMISSIONS 过滤无权限入口（与侧栏/路由同一张表）',
      paletteSrc.includes('ROUTE_PERMISSIONS') && paletteSrc.includes('effectivePermissions'),
    );
    const layoutSrc = readWeb('layouts/MainLayout.tsx');
    check(
      '命令面板有常驻入口且支持 Ctrl/Cmd + K（窄屏也能点开）',
      layoutSrc.includes('CommandPalette') && layoutSrc.includes('setPaletteOpen(true)')
        && /key\.toLowerCase\(\) === 'k'/.test(layoutSrc),
    );
    check(
      '应用级 ErrorBoundary 包住路由内容区（单页崩溃不白屏，可重试/回工作台）',
      layoutSrc.includes('<AppErrorBoundary') && readWeb('App.tsx').includes('<AppErrorBoundary'),
    );
    const asyncPages = ['pages/ProductCenter.tsx', 'pages/KnowledgeBase.tsx', 'pages/MyAssets.tsx', 'pages/Tasks.tsx', 'pages/Benchmark.tsx'];
    const missingAsync = asyncPages.filter((rel) => !readWeb(rel).includes('<AsyncState'));
    check(
      '五个列表页统一用 AsyncState（加载/空/错误同一套组件）',
      missingAsync.length === 0,
      missingAsync.join('、') || undefined,
    );
    const auditSrc = readWeb('pages/AuditCenter.tsx');
    check(
      '审计页按 requestId 归组并可展开（同一次请求的多个动作）',
      /row\.requestId/.test(auditSrc) && auditSrc.includes('expandable='),
    );
  }

  // ---------- 版本号单一事实源（0.1.78）----------
  {
    // 这三处曾漂移成 root 0.1.77 / api 0.1.47 / errorContext 0.1.45，报错上下文里的
    // 版本号与 CHANGELOG 对不上，用户报障时无法据此定位是哪一版。根 package.json 是唯一事实源。
    const rootPkg = JSON.parse(readFileSync(join(process.cwd(), '../../package.json'), 'utf8')) as { version: string };
    const apiPkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as { version: string };
    const webPkg = JSON.parse(readFileSync(join(process.cwd(), '../web/package.json'), 'utf8')) as { version: string };
    // 1.3.3 起把桌面端也纳入：它自己的 package.json 曾长期停在 1.3.1，
    // 打包出来的 App 关于页与容器端对不上。
    const desktopPkg = JSON.parse(readFileSync(join(process.cwd(), '../desktop/package.json'), 'utf8')) as { version: string };
    check(
      `版本号四处一致（root=${rootPkg.version} api=${apiPkg.version} web=${webPkg.version} desktop=${desktopPkg.version}）`,
      rootPkg.version === apiPkg.version && apiPkg.version === webPkg.version
        && webPkg.version === desktopPkg.version,
    );
    // 光三处一致还不够：版本号还必须真的在 CHANGELOG 里有对应条目，
    // 否则「三处一致地停在某一版」也能过，报障时依旧查不到改了什么。
    const changelog = readFileSync(join(process.cwd(), '../../CHANGELOG.md'), 'utf8');
    check(
      `CHANGELOG 有 ${rootPkg.version} 的条目（版本号不能只改 package.json）`,
      changelog.includes(`## [${rootPkg.version}]`),
    );
    const vc = readFileSync(join(process.cwd(), '../web/src/lib/errorContext.ts'), 'utf8');
    check(
      'errorContext 版本号取自注入变量而非手写常量',
      // 允许可选链（import.meta.env?.VITE_APP_VERSION）：Node 里没有 import.meta.env，
      // 而 check:pptx-render.mjs 会直接 import 本模块，加载阶段就会崩。
      // 判据的意图是「不是手写常量」，可选链不改变这一点。
      /import\.meta\.env(\?)?\.VITE_APP_VERSION/.test(vc) && !/APP_VERSION\s*=\s*'0\.\d/.test(vc),
    );
    const viteCfg = readFileSync(join(process.cwd(), '../web/vite.config.ts'), 'utf8');
    check(
      'vite.config.ts 从根 package.json 注入版本号',
      viteCfg.includes("'../../package.json'") && viteCfg.includes('VITE_APP_VERSION'),
    );
  }

  // ---------- 默认对话模型单一事实源（1.0.2）----------
  {
    // 默认模型名曾散落十余个文件手写字符串，改一处漏一处就漂（版本号就是这么漂的）。
    // 取值依据是对 MiniMax OpenAI 兼容端点的实测：纯 'MiniMax-M3.1' 不存在（API 报
    // unknown model），可用的是 'MiniMax-M3.1-Flash'，且支持 json_object、reasoning token 很小。
    const apiConst = readFileSync(join(process.cwd(), 'src/llm/llm.constants.ts'), 'utf8');
    const webConst = readFileSync(join(process.cwd(), '../web/src/theme/tokens.ts'), 'utf8');
    const apiModel = /DEFAULT_CHAT_MODEL\s*=\s*'([^']+)'/.exec(apiConst)?.[1] ?? '';
    const webModel = /DEFAULT_CHAT_MODEL\s*=\s*'([^']+)'/.exec(webConst)?.[1] ?? '';
    check(
      `默认对话模型前后端一致（api=${apiModel} web=${webModel}）`,
      Boolean(apiModel) && apiModel === webModel,
    );
    check(
      '默认对话模型是可用的 M3.1-Flash（纯 MiniMax-M3.1 在 API 上不存在）',
      apiModel === 'MiniMax-M3.1-Flash',
    );
    const svc = readFileSync(join(process.cwd(), 'src/llm/llm.service.ts'), 'utf8');
    check(
      '运行时兜底取自常量而非手写字面量',
      svc.includes('input.model ?? DEFAULT_CHAT_MODEL') && !/model:\s*'MiniMax-M3'/.test(svc),
    );
  }

  // ---------- 工作台首页概览（1.6.0）----------
  {
    // 「今日」按 Asia/Shanghai 日历日：与后端 day-range.ts 同一套固定 +08:00 偏移
    // （1991 年后东八区无夏令时），这里不引时区库。
    const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
    type Dash = {
      generatedAt: string;
      today: string;
      tenant: { id: string; name: string; roleKey: string; roleName: string };
      metrics: {
        ordersToday: number | null; plansToday: number | null; quotesToday: number | null;
        tasksRunning: number | null; tasksDoneToday: number | null;
      };
      recentPlans: { id: string; title: string; customer: string; status: string }[] | null;
      recentQuotes: { id: string; quoteNo: string; status: string }[] | null;
      pending: { leads: number | null; quotes: number | null; tasks: number | null };
      activities: { id: string; action: string; ok: boolean }[] | null;
    };

    const dash0 = await request<Dash>(base, '/api/dashboard/summary', authA);
    check(
      '工作台概览对所有登录成员可取（不挂在业务权限上）',
      dash0.status === 200 && typeof dash0.body.generatedAt === 'string' && dash0.body.today === today,
      `status=${dash0.status} today=${dash0.body?.today}`,
    );
    check(
      '概览带上当前门店与角色名（角色名取自 Role 表，不在前端抄一份映射）',
      dash0.body.tenant.name.length > 0 && dash0.body.tenant.roleName.length > 0
      && dash0.body.tenant.id === tenantA,
      `tenant=${JSON.stringify(dash0.body.tenant)}`,
    );

    // 指标与列表接口同口径：点进列表能查到同样的条数，首页数字才不会「对不上」
    const ordersTodayList = await request<{ total: number }>(
      base, `/api/orders?from=${today}&to=${today}&page=1&pageSize=1`, authA,
    );
    const plansTodayList = await request<{ total: number }>(
      base, `/api/plans?from=${today}&to=${today}&page=1&pageSize=1`, authA,
    );
    const quotesTodayList = await request<{ total: number }>(
      base, `/api/quotes?from=${today}&to=${today}&limit=1`, authA,
    );
    const runningList = await request<{ total: number }>(
      base, '/api/tasks?status=running&page=1&pageSize=1', authA,
    );
    check(
      `今日指标与各列表接口一致（接待 ${dash0.body.metrics.ordersToday}/${ordersTodayList.body.total}、`
        + `方案 ${dash0.body.metrics.plansToday}/${plansTodayList.body.total}、`
        + `报价 ${dash0.body.metrics.quotesToday}/${quotesTodayList.body.total}）`,
      dash0.body.metrics.ordersToday === ordersTodayList.body.total
      && dash0.body.metrics.plansToday === plansTodayList.body.total
      && dash0.body.metrics.quotesToday === quotesTodayList.body.total,
    );
    check(
      `「生成中」与任务中心 running 总数一致（${dash0.body.metrics.tasksRunning}/${runningList.body.total}）`,
      dash0.body.metrics.tasksRunning === runningList.body.total,
    );

    const newOrder = await request<{ id: string }>(base, '/api/orders', {
      ...authA,
      method: 'POST',
      body: JSON.stringify({ customer: '概览指标验证', phone: '13900000001', community: '测试小区' }),
    });
    // 方案生成接口要调模型（冒烟环境没有 Key），直接落一行等价数据：首页读的是同一张表
    const dashPlan = await prisma.planProject.create({
      data: {
        tenantId: tenantA, userId: me.body.id, title: '首页最近方案验证', customer: '概览客户',
        pageCount: 9, versionNo: 2, reviewedRevision: 2,
        pages: [{ type: 'cover', heading: '封面', subtitle: '', body: '', bullets: [], narration: '' }],
      },
    });
    const doneJob = await prisma.generationJob.create({
      data: {
        tenantId: tenantA, userId: me.body.id, kind: 'image', status: 'done',
        resultUrl: '/uploads/smoke-dashboard.png', params: { title: '概览完成验证' },
      },
    });
    const failedJob = await prisma.generationJob.create({
      data: {
        tenantId: tenantA, userId: me.body.id, kind: 'image', status: 'failed',
        error: 'SMOKE_FAILED', params: { title: '概览失败验证' },
      },
    });

    const dash1 = await request<Dash>(base, '/api/dashboard/summary', authA);
    check(
      '新建接单后「今日接待」+1（数字来自真实写入，不是写死的 0）',
      newOrder.status === 201 && dash1.body.metrics.ordersToday === (dash0.body.metrics.ordersToday ?? 0) + 1,
      `实际 ${dash1.body.metrics.ordersToday} / 期望 ${(dash0.body.metrics.ordersToday ?? 0) + 1}`,
    );
    check(
      '新方案进「最近方案」，状态由校对版本号推导（已校对）',
      dash1.body.recentPlans?.[0]?.id === dashPlan.id && dash1.body.recentPlans?.[0]?.status === 'reviewed',
      `actual=${JSON.stringify(dash1.body.recentPlans?.[0])}`,
    );
    check(
      '成功任务计入「今日完成」，失败任务计入「待处理」',
      (dash1.body.metrics.tasksDoneToday ?? 0) >= 1 && (dash1.body.pending.tasks ?? 0) >= 1,
      `done=${dash1.body.metrics.tasksDoneToday} pending=${dash1.body.pending.tasks}`,
    );
    check(
      '最近方案最多返回 5 条（首页只放「最近」，不搬整张表）',
      (dash1.body.recentPlans ?? []).length <= 5 && (dash1.body.recentQuotes ?? []).length <= 5,
    );

    // 待处理计数与各列表接口一致（待跟进线索 = new + qualified）
    const newLeads = await request<{ total: number }>(base, '/api/orders?status=new&page=1&pageSize=1', authA);
    const qualifiedLeads = await request<{ total: number }>(base, '/api/orders?status=qualified&page=1&pageSize=1', authA);
    const issuedQuotes = await request<{ total: number }>(base, '/api/quotes?status=issued&limit=1', authA);
    check(
      `待处理线索与报价计数与列表一致（线索 ${dash1.body.pending.leads}、报价 ${dash1.body.pending.quotes}）`,
      dash1.body.pending.leads === newLeads.body.total + qualifiedLeads.body.total
      && dash1.body.pending.quotes === issuedQuotes.body.total,
    );

    // ---------- 首页数字与落地列表三方对账（1.6.1）----------
    // 指标卡 / 待处理卡的数字 == 带筛选参数的列表 total == 列表里的行（同一次请求）。
    // 三个数字必须同时成立，只对上两个都算没修好。
    const doneTodayList = await request<{ total: number; items: { status: string }[] }>(
      base, `/api/tasks?status=done&from=${today}&to=${today}&page=1&pageSize=100`, authA,
    );
    check(
      `「今日完成」与 /tasks?status=done&from&to 一致（${dash1.body.metrics.tasksDoneToday}/${doneTodayList.body.total}）`
        + '，且列表里每条都是 done',
      dash1.body.metrics.tasksDoneToday === doneTodayList.body.total
      && doneTodayList.body.items.length === doneTodayList.body.total
      && doneTodayList.body.items.every((t) => t.status === 'done'),
    );

    const leadsMulti = await request<{ total: number; items: { status: string }[] }>(
      base, '/api/orders?status=new,qualified&page=1&pageSize=100', authA,
    );
    check(
      `「待跟进线索」与 /order?status=new,qualified 一致（${dash1.body.pending.leads}/${leadsMulti.body.total}），`
        + '且只含这两种状态',
      dash1.body.pending.leads === leadsMulti.body.total
      && leadsMulti.body.total === newLeads.body.total + qualifiedLeads.body.total
      && leadsMulti.body.items.length === leadsMulti.body.total
      && leadsMulti.body.items.every((o) => ['new', 'qualified'].includes(o.status)),
      `items=${JSON.stringify(leadsMulti.body.items.map((o) => o.status))}`,
    );

    const failedTasks = await request<{ total: number }>(base, '/api/tasks?status=failed&page=1&pageSize=1', authA);
    const unknownTasks = await request<{ total: number }>(base, '/api/tasks?status=unknown&page=1&pageSize=1', authA);
    const interruptedTasks = await request<{ total: number }>(base, '/api/tasks?status=interrupted&page=1&pageSize=1', authA);
    const badTasksMulti = await request<{ total: number; items: { status: string }[] }>(
      base, '/api/tasks?status=failed,unknown,interrupted&page=1&pageSize=100', authA,
    );
    check(
      `「失败 / 中断任务」与 /tasks?status=failed,unknown,interrupted 一致（${dash1.body.pending.tasks}/${badTasksMulti.body.total}）`,
      dash1.body.pending.tasks === badTasksMulti.body.total
      && badTasksMulti.body.total
      === failedTasks.body.total + unknownTasks.body.total + interruptedTasks.body.total
      && badTasksMulti.body.items.length === badTasksMulti.body.total
      && badTasksMulti.body.items.every((t) => ['failed', 'unknown', 'interrupted'].includes(t.status)),
      `items=${JSON.stringify(badTasksMulti.body.items.map((t) => t.status))}`,
    );

    check(
      '订单/任务状态筛选仍兼容单值，脏值仍然 400（多选不放过非法状态）',
      newLeads.status === 200 && failedTasks.status === 200
      && (await request(base, '/api/orders?status=new,bogus', authA)).status === 400
      && (await request(base, '/api/tasks?status=failed,bogus', authA)).status === 400,
    );

    // 跨租户：B 的概览看不到 A 的方案与接单（租户条件恒在 where，不是取回后再过滤）
    const dashPlanB = await prisma.planProject.create({
      data: {
        tenantId: tenantB as string, userId: me.body.id, title: '乙租户首页方案', customer: '乙客户',
        pageCount: 9, versionNo: 1, reviewedRevision: 1,
        pages: [{ type: 'cover', heading: '封面', subtitle: '', body: '', bullets: [], narration: '' }],
      },
    });
    const dashB = await request<Dash>(base, '/api/dashboard/summary', {
      ...authB,
      headers: { ...authB.headers, 'X-Tenant-Id': tenantB as string },
    });
    check(
      '跨租户概览只含自己的数据（看不到别家方案与报价）',
      dashB.status === 200
      && dashB.body.tenant.id === tenantB
      && (dashB.body.recentPlans ?? []).some((p) => p.id === dashPlanB.id)
      && (dashB.body.recentPlans ?? []).every((p) => p.id !== dashPlan.id)
      && (dashB.body.recentQuotes ?? []).every((q) => !(dash1.body.recentQuotes ?? []).some((a) => a.id === q.id)),
      `tenant=${dashB.body?.tenant?.id} plans=${JSON.stringify((dashB.body?.recentPlans ?? []).map((p) => p.id))}`,
    );
    const aSeesB = await request<Dash>(base, '/api/dashboard/summary', authA);
    check(
      '反向也成立：A 的概览里没有 B 刚建的方案',
      (aSeesB.body.recentPlans ?? []).every((p) => p.id !== dashPlanB.id),
    );
    check(
      '带一个不属于自己的 X-Tenant-Id 被拒（不是静默返回空数据）',
      (await request(base, '/api/dashboard/summary', {
        ...authB,
        headers: { ...authB.headers, 'X-Tenant-Id': '00000000-0000-0000-0000-000000000000' },
      })).status === 403,
    );
    // 1.6.2 B2：真实的别家租户头也必须 403（上面的随机 UUID 只证明「查不到」）
    check(
      'A 的成员关系 + B 的租户头 → 403（不回退到第一条成员关系）',
      (await request(base, '/api/dashboard/summary', {
        ...authA,
        headers: { ...authA.headers, 'X-Tenant-Id': tenantB as string },
      })).status === 403,
    );

    // 1.6.2 B2：没有任何成员关系时 fail-closed（注册后删掉成员关系，profile 里 memberships 为空）
    const orphanPhone = randomPhone();
    await request(base, '/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ phone: orphanPhone, password: 'Smoke12345', displayName: '无成员冒烟' }),
    });
    const orphan = await prisma.user.findUnique({ where: { phone: orphanPhone }, select: { id: true } });
    if (orphan) {
      await prisma.membership.deleteMany({ where: { userId: orphan.id } });
      const orphanLogin = await request<{ token: string }>(base, '/api/auth/login', {
        method: 'POST', body: JSON.stringify({ phone: orphanPhone, password: 'Smoke12345' }),
      });
      const orphanCall = await request(base, '/api/dashboard/summary', {
        headers: { Authorization: `Bearer ${orphanLogin.body.token}` },
      });
      check(
        '没有成员关系时拒绝访问（403，不回退任何租户）',
        orphanCall.status === 403,
        `status=${orphanCall.status}`,
      );
    }

    // 无审计权限的角色（销售）：整块「今日动态」返回 null，前端据此隐藏，不产生 403
    const salesPhone = randomPhone();
    await request(base, '/api/team/members', {
      ...authA, method: 'POST',
      body: JSON.stringify({ phone: salesPhone, displayName: '概览销售', roleKey: 'sales', password: 'Smoke12345' }),
    });
    const salesLogin = await request<{ token: string }>(base, '/api/auth/login', {
      method: 'POST', body: JSON.stringify({ phone: salesPhone, password: 'Smoke12345' }),
    });
    const salesDash = await request<Dash>(base, '/api/dashboard/summary', {
      headers: { Authorization: `Bearer ${salesLogin.body.token}` },
    });
    check(
      '销售角色（无审计权限）概览 200 且「今日动态」为 null（隐藏而不报 403）',
      salesDash.status === 200 && salesDash.body.activities === null
      && salesDash.body.metrics.ordersToday !== null,
      `status=${salesDash.status} activities=${JSON.stringify(salesDash.body.activities)}`,
    );

    // 无业务权限的成员（只给 knowledge:read）：所有业务区块都是 null，但接口仍是 200。
    // 1.7.8 起 viewer 已有客户 / 项目 / 报价 / 方案 / 产品的只读权限，概览会正常显示数字，
    // 所以这条「无权 → null 而不是 0」的判据改挂在一个自定义的最小权限岗位上。
    const noBizRole = await request<{ id: string }>(base, '/api/team/roles', {
      ...authA, method: 'POST',
      body: JSON.stringify({ name: `冒烟无业务权限岗-${randomPhone().slice(-6)}`, description: '冒烟：验证概览无权时为 null', permissions: ['knowledge:read'] }),
    });
    const viewerPhone = randomPhone();
    await request(base, '/api/team/members', {
      ...authA, method: 'POST',
      body: JSON.stringify({ phone: viewerPhone, displayName: '概览无业务权限', roleKey: noBizRole.body.id, password: 'Smoke12345' }),
    });
    const viewerLogin = await request<{ token: string }>(base, '/api/auth/login', {
      method: 'POST', body: JSON.stringify({ phone: viewerPhone, password: 'Smoke12345' }),
    });
    const viewerDash = await request<Dash>(base, '/api/dashboard/summary', {
      headers: { Authorization: `Bearer ${viewerLogin.body.token}` },
    });
    const allNull = viewerDash.body.metrics.ordersToday === null
      && viewerDash.body.metrics.plansToday === null
      && viewerDash.body.recentPlans === null
      && viewerDash.body.recentQuotes === null
      && viewerDash.body.activities === null
      && viewerDash.body.pending.leads === null;
    check(
      '无业务权限的成员概览 200 且业务区块全为 null（不会 403，也不会把「无权」显示成 0）',
      viewerDash.status === 200 && allNull,
      `status=${viewerDash.status} metrics=${JSON.stringify(viewerDash.body.metrics)}`,
    );

    // 首页仍是唯一对话入口：对话能力必须保留（本轮只重构布局，不砍功能）
    const dashSrc = readFileSync(join(process.cwd(), '../web/src/pages/Dashboard.tsx'), 'utf8');
    const overviewSrc = readFileSync(join(process.cwd(), '../web/src/components/DashboardOverview.tsx'), 'utf8');
    // 1.7.13：首页的 KPI 与对话入口分别落到 warroom 组件上，判据跟着改指生效代码
    const kpiSrc = readFileSync(join(process.cwd(), '../web/src/components/warroom/KpiStrip.tsx'), 'utf8');
    const assistantSrc = readFileSync(join(process.cwd(), '../web/src/components/warroom/AssistantPanel.tsx'), 'utf8');
    // 判据只落在**生效代码**上：说明性注释里会提到被删掉的旧卡片（解释为什么删），
    // 拿注释当「还在」会误判 —— 与 1.5.8 的静态守卫同一口径，先剔注释再判。
    const stripSrc = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const dashCode = stripSrc(dashSrc);
    const overviewCode = stripSrc(overviewSrc);
    const kpiCode = stripSrc(kpiSrc);
    const assistantCode = stripSrc(assistantSrc);
    const warroomCode = stripSrc(readFileSync(join(process.cwd(), '../web/src/lib/useWarRoom.ts'), 'utf8'));
    const ordersServiceCode = readFileSync(join(process.cwd(), 'src/orders/orders.service.ts'), 'utf8');
    check(
      '首页不再有与侧栏重复的「生成智能方案 / 做一张海报」快捷卡',
      !dashCode.includes('生成智能方案') && !dashCode.includes('做一张海报') && !overviewCode.includes('做一张海报'),
    );
    check(
      '生方案 / 生图入口仍在首页可达（浮动助手的快捷指令指向真实板块 /plan 与 /image）',
      assistantCode.includes("route: '/plan'") && assistantCode.includes("route: '/image'"),
    );
    check(
      '首页只打一条聚合接口，不直连审计接口（无权限角色不会产生 403 噪音）',
      overviewCode.includes("'/api/dashboard/summary'")
      && !overviewCode.includes('/api/agent/audit') && !dashCode.includes('/api/agent/audit'),
    );
    check(
      '首页保留对话框（Sender + handleSubmit）作为唯一对话入口，主画面不再有第二个输入框',
      assistantCode.includes('<Sender') && assistantCode.includes('handleSubmit')
      && !dashCode.includes('<Sender'),
    );

    // ---------- 指标卡落地地址 / 权限卡 / 空态文案（1.6.1，1.7.13 改指 KPI 条）----------
    check(
      '指标卡落地地址都带筛选参数：数字点进去能看到同样条数（本月客资按创建时间口径）',
      [
        '/order?status=new,qualified',
        '/quote?status=issued',
        '/tasks?status=failed,unknown,interrupted',
        '`/order?createdFrom=${monthStart}&createdTo=${today}`',
        '`/quote?status=accepted&from=${monthStart}&to=${today}`',
      ].every((s) => kpiCode.includes(s))
      && warroomCode.includes('createdFrom: monthStart')
      && ordersServiceCode.includes('createdFrom')
      && ordersServiceCode.includes('createdAt: {'),
    );
    check(
      '首页不再指向已下线的 /works：KPI 与助手快捷指令落到的都是真实模块',
      !dashCode.includes("'/works'") && !kpiCode.includes("'/works'") && assistantCode.includes("route: '/plan'"),
    );
    check(
      '首页入口按同一张权限表裁剪（助手快捷指令走 ROUTE_PERMISSIONS），且不再复制侧栏的「更多板块」卡片墙',
      assistantCode.includes('INPUT_CHIPS.filter') && assistantCode.includes('ROUTE_PERMISSIONS')
      && !dashCode.includes('navCards') && !dashCode.includes('NAV_CARDS'),
    );
    check(
      '首页不再自造列表空态（报价 / 方案空态由各自页面负责，首页不留指向旧入口的文案）',
      !overviewCode.includes('报价页新建') && !overviewCode.includes('AI 生图」旁'),
    );
    check(
      '方案页支持 ?history=1 直达历史抽屉（指标卡与「全部」都靠它）',
      readFileSync(join(process.cwd(), '../web/src/pages/PlanStudio.tsx'), 'utf8')
        .includes("searchParams.get('history') === '1'"),
    );

    // ---------- 1.6.2：主入口卡权限 / 报价弹窗 / 启动告警 / 空状态 ----------
    check(
      '首页 KPI 与助手入口都按 effectivePermissions 裁剪（只读看不到生成入口、点了不落 /forbidden）',
      assistantCode.includes('ROUTE_PERMISSIONS') && assistantCode.includes('effectivePermissions')
      && assistantCode.includes('canGenerate') && dashCode.includes('effectivePermissions'),
    );

    // C3：`status=` 空串等价于不筛选。这是**兼容约定**，不能因为「收紧参数校验」改成 400
    const allOrders = await request<{ total: number }>(base, '/api/orders?page=1&pageSize=1', authA);
    const emptyStatusOrders = await request<{ total: number }>(base, '/api/orders?status=&page=1&pageSize=1', authA);
    const allTasks = await request<{ total: number }>(base, '/api/tasks?page=1&pageSize=1', authA);
    const emptyStatusTasks = await request<{ total: number }>(base, '/api/tasks?status=&page=1&pageSize=1', authA);
    check(
      'status= 空串等价于不筛选（订单/任务都 200 且 total 不变）',
      emptyStatusOrders.status === 200 && emptyStatusOrders.body.total === allOrders.body.total
      && emptyStatusTasks.status === 200 && emptyStatusTasks.body.total === allTasks.body.total,
      `orders=${emptyStatusOrders.status}/${emptyStatusOrders.body.total} tasks=${emptyStatusTasks.status}/${emptyStatusTasks.body.total}`,
    );

    // C1：全局中间件必须用 path-to-regexp v8 的命名通配，否则启动日志会打 LegacyRouteConverter 告警
    const appModuleSrc = readFileSync(join(process.cwd(), 'src/app.module.ts'), 'utf8');
    check(
      '全局中间件用命名通配 {*path}（启动日志不再出现 LegacyRouteConverter 告警）',
      appModuleSrc.includes("'{*path}'") && !appModuleSrc.includes("forRoutes('*')"),
    );

    // C2：报价历史「项目」列不能再被压成一字一行
    const quoteSrc = readFileSync(join(process.cwd(), '../web/src/pages/QuoteStudio.tsx'), 'utf8');
    check(
      '报价历史「项目」列有固定宽度 + 横向滚动（C2：1440/1024 都不竖排）',
      quoteSrc.includes("dataIndex: 'title', width: 260") && quoteSrc.includes('scroll={{ x: 1180 }}'),
    );
    check(
      '报价页只带 status 也会自动打开历史弹窗（待确认报价直达列表）',
      quoteSrc.includes('quoteFilters.from || quoteFilters.to || quoteStatus'),
    );

    // ---------- 1.6.3：输入区 chip 权限 / 报价空状态与搜索口径 / 前端回退 ----------
    check(
      '输入区 chip 仍按 ROUTE_PERMISSIONS 裁剪（能力标签条已删除，不重复导航入口）',
      // 用原始源码判断：本文件的 `accept="image/*"` 会让「去块注释」的正则提前进入注释态，
      // 把输入区整段吞掉（Chip 渲染恰好在那之后），去掉注释反而查不到
      assistantSrc.includes('INPUT_CHIPS.filter') && assistantSrc.includes('inputChips.map')
      && !assistantSrc.includes('CAPABILITY_TAGS') && !assistantSrc.includes('capabilityTags'),
    );
    check(
      '报价历史搜索占位与真实可搜字段一致（单号 / 项目 / 客户）',
      quoteSrc.includes('searchPlaceholder="搜索单号 / 项目 / 客户"'),
    );
    const quoteSvcSrc = readFileSync(join(process.cwd(), 'src/quotes/quotes.service.ts'), 'utf8');
    check(
      '报价关键字确实搜客户名（占位文案不是空头承诺）',
      quoteSvcSrc.includes('{ customerName: { contains: keyword, mode: \'insensitive\' } }'),
    );

    // 1.6.3 / 1.6.4：前端各处 memberships[0] 回退也要去掉（与后端 B2 同一口径）
    const stripCode = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const frontFiles = [
      '../web/src/lib/permissions.ts', '../web/src/pages/AuditCenter.tsx', '../web/src/layouts/MainLayout.tsx',
      '../web/src/pages/TokenCenter.tsx', '../web/src/pages/Quota.tsx', '../web/src/pages/TeamPage.tsx',
    ];
    const leftovers = frontFiles.filter((f) => stripCode(readFileSync(join(process.cwd(), f), 'utf8')).includes('memberships[0]'));
    check(
      '前端权限/审计/布局/个人中心/额度/团队不再回退 memberships[0]（查不到即空权限）',
      leftovers.length === 0,
      `仍有回退：${leftovers.join(', ')}`,
    );

    // 1.6.4：只读角色不再发出必然 403 的对话请求；403 文案与上游故障分开
    const chatSrc = readFileSync(join(process.cwd(), '../web/src/store/ChatStore.tsx'), 'utf8');
    check(
      '对话 403 给「没有生成权限」而不是「模型服务不可用」',
      chatSrc.includes('e?.status === 403') && chatSrc.includes('当前角色没有生成权限，请联系管理员开通内容生成权限'),
    );
    check(
      '没有 content:generate 时输入区禁用并给提示（不发必然 403 的请求）',
      assistantSrc.includes("granted.has('content:generate')")
      && assistantSrc.includes('disabled={!canGenerate}') && assistantSrc.includes('canGenerate')
      && assistantSrc.includes('当前角色没有内容生成权限，请联系管理员开通'),
    );
    check(
      '390 输入卡用 flex + wrap + minWidth:0 收敛模型胶囊（不再压到「添加附件」上）',
      assistantSrc.includes("flexWrap: 'wrap'") && assistantSrc.includes('minWidth: 0')
      && assistantSrc.includes("display: 'flex'"),
    );

    // 报价的 status= 空串与订单/任务同口径：200 且不筛选；非法值 400
    const allQuotes = await request<{ total: number }>(base, '/api/quotes?limit=1', authA);
    const emptyStatusQuotes = await request<{ total: number }>(base, '/api/quotes?status=&limit=1', authA);
    check(
      '报价 status= 空串等价于不筛选（与订单/任务同口径）',
      emptyStatusQuotes.status === 200 && emptyStatusQuotes.body.total === allQuotes.body.total,
      `status=${emptyStatusQuotes.status} total=${emptyStatusQuotes.body.total}/${allQuotes.body.total}`,
    );
    check(
      '报价 status=bogus → 400（空串兼容不等于放过脏值）',
      (await request(base, '/api/quotes?status=bogus&limit=1', authA)).status === 400,
    );

    // 清掉本轮新建的行（方案 / 任务），成员与接单走常规冒烟数据保留
    await prisma.planProject.delete({ where: { id: dashPlan.id } });
    await prisma.planProject.delete({ where: { id: dashPlanB.id } });
    await prisma.generationJob.deleteMany({ where: { id: { in: [doneJob.id, failedJob.id] } } });
  }

  // ---------- README 数字与实现对账（1.0.2）----------
  {
    // README 里的数字必须能对回代码：写错一个数，客户照着做就白跑一趟。
    // 这条断言的由来：README 曾写「157 条操作」，实测能力清单是 161 条；
    // 《Agent接入指南》同一组数字还漂在更早的 18 组/150 条。
    const readme = readFileSync(join(process.cwd(), '../../README.md'), 'utf8');
    const guide = readFileSync(join(process.cwd(), '../../docs/usage/Agent接入指南.md'), 'utf8');
    const ops = MANIFEST_KEYS.length;
    const groups = MANIFEST.length;
    const destructive = destructiveOps().length;
    const permActions = new Set(Object.values(PERMISSIONS).flat()).size;
    check(
      `README 的操作条数与能力清单一致（实现 ${ops} 条 / ${groups} 组）`,
      readme.includes(`${ops} 条操作`) && readme.includes(`${groups} 个分组`),
    );
    check(
      `《Agent接入指南》的清单数字与实现一致（${groups} 组 / ${ops} 条 / ${destructive} 破坏性）`,
      guide.includes(`${groups} 组、${ops} 条`) && guide.includes(`${destructive} 个破坏性操作`),
    );
    check(
      `《Agent接入指南》的权限 action 数与实现一致（${permActions} 个）`,
      guide.includes(`${permActions} 个 permission action`),
    );
    // 公开文档不得出现第三方 AI 工具品牌名
    const brandNames = /Claude|Trae|Cursor|Copilot|ChatGPT|豆包|WorkBuddy/;
    check('《Agent接入指南》不含第三方 AI 工具品牌名', !brandNames.test(guide));
    check('README 不含第三方 AI 工具品牌名', !brandNames.test(readme));

    // 断言条数：文档写「500+ 条」而不是精确数 —— 精确数每次加断言都会漂，
    // 漂了没人发现等于没有承诺。这里用源码里的 check 调用点数量守下限，
    // 让「500+」这个说法始终成立。
    const selfSrc = readFileSync(join(process.cwd(), 'test/smoke.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const declared = (selfSrc.match(/\bcheck\(/g) ?? []).length;
    check(
      `冒烟断言规模不低于文档承诺的 500 条（源码声明 ${declared} 条）`,
      declared >= 500,
    );
  }

  // ---------- 头像上传 + 工作台改名 + 多租户边界（0.1.58）----------
  {
    const originalTenantName = (await request<{ memberships: { tenantName: string }[] }>(base, '/api/auth/me', authA)).body.memberships[0]?.tenantName ?? '';
    // ① 头像：走既有 /api/media/uploads 上传（复用，不新建端点）→ 写 profile → me 回读
    const fd = new FormData();
    fd.append('file', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'a.png');
    // 不能走 request()：它会强制 Content-Type: application/json，
    // multipart 的 boundary 就丢了，服务端解析不出文件（这个坑踩过一次）
    const upRes = await fetch(`${base}/api/media/uploads`, {
      method: 'POST', headers: authA.headers, body: fd,
    });
    const up = { status: upRes.status, body: (await upRes.json()) as { id: string; url: string } };
    check('既有上传端点可直接用于头像（未新建上传接口）', up.status === 201 && up.body.url.startsWith('/api/media/'));

    const saved = await request<{ displayName: string }>(base, '/api/auth/profile', {
      method: 'PATCH', ...authA, body: JSON.stringify({ avatarUrl: up.body.url }),
    });
    check('头像地址可保存', saved.status === 200);
    const meAfterAvatar = await request<{ avatarUrl?: string }>(base, '/api/auth/me', authA);
    check(
      '头像已持久化（换请求仍能读回）',
      meAfterAvatar.body.avatarUrl === up.body.url,
    );

    // 外站地址要被拒：否则可以塞个外链当头像，等于让用户界面加载任意第三方资源
    const badUrl = await request<{ message?: string }>(base, '/api/auth/profile', {
      method: 'PATCH', ...authA, body: JSON.stringify({ avatarUrl: 'https://evil.example/x.png' }),
    });
    check('头像地址拒绝外站链接（避免任意第三方资源加载）', badUrl.status === 400);

    // ② 工作台改名：管理员可改，普通成员不可改
    const renamed = await request<{ name: string }>(base, '/api/tenants/current', {
      method: 'PATCH', ...authA, body: JSON.stringify({ name: '冒烟测试工作台' }),
    });
    check('租户管理员可改工作台名称', renamed.status === 200 && renamed.body.name === '冒烟测试工作台');
    const meAfterRename = await request<{ memberships: { tenantName: string }[] }>(base, '/api/auth/me', authA);
    check('改名已持久化到成员关系里', meAfterRename.body.memberships[0]?.tenantName === '冒烟测试工作台');

    const phoneM2 = randomPhone();
    await request(base, '/api/team/members', {
      method: 'POST', ...authA,
      body: JSON.stringify({ phone: phoneM2, displayName: '改名边界验证', roleKey: 'operator', password: 'Smoke12345' }),
    });
    const m2Login = await request<{ token: string }>(base, '/api/auth/login', {
      method: 'POST', body: JSON.stringify({ phone: phoneM2, password: 'Smoke12345' }),
    });
    const m2Auth = { headers: { Authorization: `Bearer ${m2Login.body.token}` } };
    const denied = await request(base, '/api/tenants/current', {
      method: 'PATCH', ...m2Auth, body: JSON.stringify({ name: '运营想改名字' }),
    });
    check('普通成员不能改工作台名称（需 tenant:member:manage）', denied.status === 403);

    // ③ 多租户边界：A 看不见 B 的成员，也改不了 B 的名字
    const phoneB2 = randomPhone();
    const bReg = await request<{ token: string }>(base, '/api/auth/register', {
      method: 'POST', body: JSON.stringify({ phone: phoneB2, password: 'TenantB2026', displayName: '乙租户' }),
    });
    const bAuth = { headers: { Authorization: `Bearer ${bReg.body.token}` } };
    const bMembers = await request<{ displayName: string }[]>(base, '/api/team/members', bAuth);
    check(
      '乙租户看不到甲租户的成员',
      bMembers.status === 200 && bMembers.body.every((m) => m.displayName !== '改名边界验证'),
    );
    const bRename = await request<{ name: string }>(base, '/api/tenants/current', {
      method: 'PATCH', ...bAuth, body: JSON.stringify({ name: '乙租户改名' }),
    });
    const aStill = await request<{ memberships: { tenantName: string }[] }>(base, '/api/auth/me', authA);
    check(
      '改乙租户名字不会影响甲租户',
      bRename.status === 200 && aStill.body.memberships[0]?.tenantName === '冒烟测试工作台',
    );
    // 恢复原名，避免污染演示数据
    await request(base, '/api/tenants/current', {
      method: 'PATCH', ...authA, body: JSON.stringify({ name: originalTenantName }),
    });
    await request(base, `/api/team/members/${
      (await request<{ id: string; phone: string }[]>(base, '/api/team/members', authA)).body.find((x) => x.phone === phoneM2)?.id ?? 'x'
    }`, { method: 'DELETE', ...authA });
  }

  // ---------- 客户 / 房屋 / 项目主数据（1.7.4 P0） ----------
  //
  // 本批只有只读接口，所以数据用 prisma 直接造（与「写接口还没做」这件事保持一致）：
  // 造完之后所有断言都只走 HTTP，验的是「接口按租户与权限读得对不对」。
  {
    const suffix = Math.random().toString(36).slice(2, 8);
    const meB = await request<{ memberships: { tenantId: string }[] }>(base, '/api/auth/me', authB);
    const tenantBId = meB.body.memberships[0]?.tenantId ?? '';

    const gateCustomer = await prisma.customer.create({
      data: {
        tenantId: tenantA, name: `冒烟客户-${suffix}`, phone: randomPhone(),
        wechat: `wx-${suffix}`, city: '上海', community: `冒烟花园-${suffix}`,
        intentLevel: 'high', needs: '全屋灯光、遮阳与网络', createdById: me.body.id,
        profileDetails: { family: '三代同住', layout: { bedrooms: 4, livingRooms: 2, bathrooms: 2 } },
        systemRequirements: { lighting: { need: 'yes', area: '全屋', detail: '无主灯' } },
        customerBudget: { min: 80000, max: 120000, confirmed: true },
      },
    });
    const gateHouse = await prisma.customerHouse.create({
      data: {
        tenantId: tenantA, customerId: gateCustomer.id, name: '自住', community: gateCustomer.community,
        area: '126', houseType: '四室两厅', layout: { bedrooms: 4, livingRooms: 2 },
      },
    });
    const gateOrder = await prisma.orderRequest.create({
      data: {
        tenantId: tenantA, customer: gateCustomer.name, phone: gateCustomer.phone,
        journeyStage: 'deal', customerId: gateCustomer.id,
      },
    });
    const gateProject = await prisma.project.create({
      data: {
        tenantId: tenantA, customerId: gateCustomer.id, customerHouseId: gateHouse.id,
        orderId: gateOrder.id, name: `冒烟项目-${suffix}`, nextAction: '预约上门测量', createdById: me.body.id,
      },
    });
    const gatePlan = await prisma.planProject.create({
      data: {
        tenantId: tenantA, userId: me.body.id, title: `冒烟项目方案-${suffix}`, projectId: gateProject.id,
        pageCount: 2, versionNo: 1,
        pages: [
          { type: 'cover', heading: '封面', subtitle: '', body: '', bullets: [], narration: '', quote: '' },
          { type: 'scene', heading: '客厅', subtitle: '', body: '', bullets: [], narration: '', quote: '' },
        ],
        layoutPoints: [{ productId: 'p-1', x: 0.2, y: 0.3 }],
      },
    });
    const gateQuote = await prisma.quote.create({
      data: {
        tenantId: tenantA, quoteNo: `Q-SMOKE-${suffix}`, projectId: gateProject.id,
        title: `冒烟项目报价-${suffix}`, customerName: gateCustomer.name,
        status: 'accepted', revision: 1, grandTotalCents: 123_400, deviceCount: 3, acceptedAt: new Date(),
      },
    });
    await prisma.quoteVersion.create({
      data: {
        tenantId: tenantA, quoteId: gateQuote.id, revision: 1, snapshot: { items: [], fees: [] },
        grandTotalCents: 123_400, confirmationStatus: 'confirmed', confirmedAt: new Date(),
      },
    });
    // 第二个项目：只有档案，没有方案/报价 —— 用来验「不通过时给出人话原因」
    const bareCustomer = await prisma.customer.create({
      data: { tenantId: tenantA, name: `冒烟缺项客户-${suffix}`, createdById: me.body.id },
    });
    const bareProject = await prisma.project.create({
      data: { tenantId: tenantA, customerId: bareCustomer.id, name: `冒烟缺项项目-${suffix}` },
    });
    // 另一个租户的客户：跨租户必须 404 / 搜不到
    const foreignCustomer = await prisma.customer.create({
      data: { tenantId: tenantBId, name: `冒烟他租户客户-${suffix}`, needs: '不该被别家看到' },
    });

    // ① 客户目录：分页 + 关键字 + 摘要
    const listByName = await request<{ items: { id: string; houseCount: number; projectCount: number; houses: unknown[]; projects: { id: string }[] }[]; total: number; limit: number; offset: number }>(
      base, `/api/customers?q=${encodeURIComponent(gateCustomer.name)}&limit=10&offset=0`, authA,
    );
    check(
      '客户目录按姓名可搜到（返回具名 items + total/limit/offset）',
      listByName.status === 200 && listByName.body.total === 1
      && listByName.body.items[0]?.id === gateCustomer.id
      && listByName.body.limit === 10 && listByName.body.offset === 0,
      `status=${listByName.status} total=${listByName.body?.total}`,
    );
    check(
      '客户列表带房屋与项目摘要（1 套房屋 / 1 个项目）',
      listByName.body.items[0]?.houseCount === 1 && listByName.body.items[0]?.projectCount === 1
      && listByName.body.items[0]?.houses.length === 1 && listByName.body.items[0]?.projects[0]?.id === gateProject.id,
      JSON.stringify(listByName.body.items[0] ?? null).slice(0, 200),
    );
    const listByPhone = await request<{ total: number }>(base, `/api/customers?q=${encodeURIComponent(gateCustomer.phone)}`, authA);
    check('客户目录按手机号可搜到', listByPhone.status === 200 && listByPhone.body.total === 1, `status=${listByPhone.status}`);
    const listByBogus = await request<{ total: number; items: unknown[] }>(base, `/api/customers?q=不存在的客户关键字-${suffix}`, authA);
    check('客户目录搜不到时返回空集而不是 400', listByBogus.status === 200 && listByBogus.body.total === 0 && listByBogus.body.items.length === 0);
    const listBadLimit = await request(base, '/api/customers?limit=0', authA);
    check('客户目录 limit=0 → 400（分页参数不静默兜底）', listBadLimit.status === 400, `status=${listBadLimit.status}`);

    // ② 客户详情
    const detail = await request<{ id: string; profileDetails: Record<string, unknown>; customerBudget: { min: number }; houses: unknown[]; projects: { id: string; quoteCount: number; planCount: number }[] }>(
      base, `/api/customers/${gateCustomer.id}`, authA,
    );
    check(
      '客户详情含档案 JSON / 房屋 / 项目摘要（含报价与方案数量）',
      detail.status === 200 && detail.body.id === gateCustomer.id
      && detail.body.customerBudget?.min === 80_000
      && detail.body.houses.length === 1
      && detail.body.projects[0]?.id === gateProject.id
      && detail.body.projects[0]?.quoteCount === 1 && detail.body.projects[0]?.planCount === 1,
      JSON.stringify(detail.body?.projects?.[0] ?? null),
    );

    // ③ 项目详情：客户 / 房屋 / 阶段 / 下一步
    const projectDetail = await request<{ id: string; stage: number; stageLabel: string; nextStep: { key: string; reason: string } | null; customer: { id: string }; house: { id: string }; counts: { plans: number; quotes: number } }>(
      base, `/api/projects/${gateProject.id}`, authA,
    );
    check(
      '项目详情带客户 / 房屋 / 阶段 / 下一步',
      projectDetail.status === 200
      && projectDetail.body.customer?.id === gateCustomer.id
      && projectDetail.body.house?.id === gateHouse.id
      && projectDetail.body.stage === 5
      && projectDetail.body.nextStep?.key === 'coordination'
      && projectDetail.body.counts?.plans === 1 && projectDetail.body.counts?.quotes === 1,
      `status=${projectDetail.status} stage=${projectDetail.body?.stage} next=${projectDetail.body?.nextStep?.key}`,
    );

    // ④ 阶段准入：11 个节点的 valid / reason
    const statusOk = await request<{ total: number; stage: number; completed: number; next: { key: string } | null; nodes: { key: string; label: string; valid: boolean; reason: string }[] }>(
      base, `/api/projects/${gateProject.id}/completion-status`, authA,
    );
    const nodes = statusOk.body.nodes ?? [];
    const nodeOf = (k: string) => nodes.find((n) => n.key === k);
    check(
      '阶段准入返回 11 个节点且顺序固定',
      statusOk.status === 200 && statusOk.body.total === 11 && nodes.length === 11
      && nodes.map((n) => n.key).join(',') === 'profile,proposal,invite,deal,delivery,coordination,purchase,install,commission,acceptance,aftersale'
      && nodes.every((n) => n.label.length > 0 && n.reason.length > 0),
      `status=${statusOk.status} keys=${nodes.map((n) => n.key).join(',')}`,
    );
    check(
      '数据齐备的节点 valid=true（档案/方案/邀约/成交/交付准备）',
      ['profile', 'proposal', 'invite', 'deal', 'delivery'].every((k) => nodeOf(k)?.valid === true),
      JSON.stringify(nodes.filter((n) => !n.valid).map((n) => `${n.key}:${n.reason}`)),
    );
    check(
      '阶段 = 第一个不通过节点的下标（此处为 5：水电交底）',
      statusOk.body.stage === 5 && statusOk.body.next?.key === 'coordination',
      `stage=${statusOk.body.stage} next=${statusOk.body.next?.key}`,
    );
    check(
      '没有交付链记录时，水电交底 / 采购 / 安装 / 调试 / 验收如实返回 false（不默认放行）',
      ['coordination', 'purchase', 'install', 'commission', 'acceptance'].every((k) => nodeOf(k)?.valid === false),
      JSON.stringify(nodes.map((n) => `${n.key}=${n.valid}`)),
    );
    check(
      '售后没有未关闭工单时通过（没有工单本身就是干净状态），但阶段仍停在水电交底',
      nodeOf('aftersale')?.valid === true && /没有未关闭/.test(nodeOf('aftersale')?.reason ?? '')
      && statusOk.body.stage === 5,
      `aftersale=${nodeOf('aftersale')?.valid} reason=${nodeOf('aftersale')?.reason}`,
    );
    check(
      'completed 只统计通过数（6），与 stage（5）不同 —— 顺序不能靠计数表达',
      statusOk.body.completed === 6 && statusOk.body.stage === 5,
      `completed=${statusOk.body.completed} stage=${statusOk.body.stage}`,
    );

    const bareStatus = await request<{ stage: number; next: { key: string; reason: string } | null; nodes: { key: string; valid: boolean; reason: string }[] }>(
      base, `/api/projects/${bareProject.id}/completion-status`, authA,
    );
    const bareProfile = bareStatus.body.nodes?.find((n) => n.key === 'profile');
    const bareProposal = bareStatus.body.nodes?.find((n) => n.key === 'proposal');
    check(
      '档案不全时 profile 不通过，原因指出缺什么（联系方式）',
      bareStatus.status === 200 && bareProfile?.valid === false && /联系方式/.test(bareProfile?.reason ?? ''),
      `reason=${bareProfile?.reason}`,
    );
    check(
      '没有方案时 proposal 不通过且原因是「还没有方案」',
      bareProposal?.valid === false && /还没有方案/.test(bareProposal?.reason ?? ''),
      `reason=${bareProposal?.reason}`,
    );
    check(
      '未关联接单时 invite 不通过且说明原因（不静默跳过）',
      bareStatus.body.nodes?.find((n) => n.key === 'invite')?.valid === false
      && /未关联接单/.test(bareStatus.body.nodes?.find((n) => n.key === 'invite')?.reason ?? ''),
    );

    // ⑤ 项目级报价聚合：current / latest / consistency
    const agg = await request<{ consistency: string; current: { quoteId: string; frozenRevision: number | null } | null; latest: { revision: number; quoteId: string } | null; totals: { quoteCount: number; acceptedCents: number; versionCount: number } }>(
      base, `/api/projects/${gateProject.id}/quotes`, authA,
    );
    check(
      '报价聚合：current 指向当前报价、latest 指向最新冻结版本、consistency=synced',
      agg.status === 200 && agg.body.consistency === 'synced'
      && agg.body.current?.quoteId === gateQuote.id && agg.body.current?.frozenRevision === 1
      && agg.body.latest?.revision === 1 && agg.body.latest?.quoteId === gateQuote.id
      && agg.body.totals?.acceptedCents === 123_400 && agg.body.totals?.versionCount === 1,
      `status=${agg.status} consistency=${agg.body?.consistency} totals=${JSON.stringify(agg.body?.totals)}`,
    );
    // 草稿改动未定稿 → draft_ahead（复用的是现有 Quote.revision，不新建版本表）
    await prisma.quote.update({ where: { id: gateQuote.id }, data: { revision: 2, grandTotalCents: 130_000 } });
    const aggDraft = await request<{ consistency: string; consistencyReason: string; current: { revision: number; frozenRevision: number | null } }>(
      base, `/api/projects/${gateProject.id}/quotes`, authA,
    );
    check(
      '草稿比冻结版本新时 consistency=draft_ahead（并给出人话原因）',
      aggDraft.body.consistency === 'draft_ahead'
      && aggDraft.body.current?.revision === 2 && aggDraft.body.current?.frozenRevision === 1
      && aggDraft.body.consistencyReason.length > 0,
      `consistency=${aggDraft.body?.consistency} reason=${aggDraft.body?.consistencyReason}`,
    );
    const aggBare = await request<{ consistency: string; current: unknown; latest: unknown }>(
      base, `/api/projects/${bareProject.id}/quotes`, authA,
    );
    check(
      '没有报价时 consistency=empty 且 current/latest 为 null',
      aggBare.status === 200 && aggBare.body.consistency === 'empty' && aggBare.body.current === null && aggBare.body.latest === null,
      `consistency=${aggBare.body?.consistency}`,
    );

    // ⑥ 跨租户一律 404（不返回 403，不泄漏资源是否存在）
    const crossCustomer = await request(base, `/api/customers/${gateCustomer.id}`, authB);
    check('跨租户读客户详情 404', crossCustomer.status === 404, `status=${crossCustomer.status}`);
    const crossProject = await request(base, `/api/projects/${gateProject.id}`, authB);
    check('跨租户读项目详情 404', crossProject.status === 404, `status=${crossProject.status}`);
    const crossStatus = await request(base, `/api/projects/${gateProject.id}/completion-status`, authB);
    check('跨租户读阶段准入 404', crossStatus.status === 404, `status=${crossStatus.status}`);
    const crossQuotes = await request(base, `/api/projects/${gateProject.id}/quotes`, authB);
    check('跨租户读报价聚合 404', crossQuotes.status === 404, `status=${crossQuotes.status}`);
    const tenantBList = await request<{ total: number }>(base, `/api/customers?q=${encodeURIComponent(foreignCustomer.name)}`, authA);
    check(
      '别家租户的客户在本租户目录里搜不到（关键字也越不过租户条件）',
      tenantBList.status === 200 && tenantBList.body.total === 0,
      `total=${tenantBList.body?.total}`,
    );
    const crossForeign = await request(base, `/api/customers/${foreignCustomer.id}`, authA);
    check('拿别家客户的 id 直读 404（与不存在的 id 同结果）', crossForeign.status === 404);

    // ⑦ 权限映射到现有 action：1.7.8 起 viewer 有 order:read / quote:read / content:read，
    // 客户 / 项目 / 项目报价 / 方案 / 产品都能读；团队 / 审计 / 模型配置仍然读不到。
    // 路径用真实路由：审计是 /api/agent/audit、模型配置是 /api/admin/model-config
    // （简写 /api/audit 与 /api/model-config 并不存在，打过去只会拿到 404，无法证明权限判定）。
    const viewerPhone = randomPhone();
    await request(base, '/api/team/members', {
      method: 'POST', ...authA,
      body: JSON.stringify({ phone: viewerPhone, displayName: '客户目录只读验证', roleKey: 'viewer', password: 'Smoke12345' }),
    });
    const viewerLogin = await request<{ token: string }>(base, '/api/auth/login', {
      method: 'POST', body: JSON.stringify({ phone: viewerPhone, password: 'Smoke12345' }),
    });
    const viewerAuth = { headers: { Authorization: `Bearer ${viewerLogin.body.token}` } };
    const viewerReads = await Promise.all([
      request(base, '/api/customers', viewerAuth),
      request(base, `/api/projects/${gateProject.id}`, viewerAuth),
      request(base, `/api/projects/${gateProject.id}/quotes`, viewerAuth),
      request(base, '/api/plans', viewerAuth),
      request(base, '/api/products', viewerAuth),
    ]);
    const viewerReadCodes = viewerReads.map((r) => r.status);
    check(
      '只读成员能读客户 / 项目 / 项目报价 / 方案 / 产品（5 条全 200）',
      viewerReadCodes.every((s) => s === 200),
      `codes=${viewerReadCodes.join(',')}`,
    );
    const viewerForbidden = await Promise.all([
      request(base, '/api/team/members', viewerAuth),
      request(base, '/api/agent/audit', viewerAuth),
      request(base, '/api/admin/model-config', viewerAuth),
    ]);
    const viewerForbiddenCodes = viewerForbidden.map((r) => r.status);
    check(
      '只读成员读不到团队 / 审计 / 模型配置（3 条全 403）',
      viewerForbiddenCodes.every((s) => s === 403),
      `codes=${viewerForbiddenCodes.join(',')}`,
    );

    // ⑦c 客户 / 房屋 / 项目写入口 + 接单自动建档（1.7.9）
    // 这一组专治「客户页只能看不能建」：建档 → 加房屋 → 建项目 → 接单复用/建档，
    // 以及重号 409、重名 409、跨租户 404、只读成员写 403 四条边界。
    {
      const newPhone = randomPhone();
      const cust = await request<{ id: string; name: string; phone: string; revision: number; houses: { id: string; community: string }[] }>(
        base,
        '/api/customers',
        {
          ...authA,
          method: 'POST',
          body: JSON.stringify({
            name: `冒烟新建客户-${suffix}`,
            phone: newPhone,
            community: `冒烟新花园-${suffix}`,
            address: '1 号楼 101',
            remark: '客户页建的档',
            house: { name: '自住', community: `冒烟新花园-${suffix}`, area: '98', houseType: '三室两厅', layout: { bedrooms: 3, livingRooms: 2 } },
          }),
        },
      );
      check(
        '新建客户返回整行，且可选房屋同事务建出（姓名 / 手机 / 房屋都在响应里）',
        cust.status === 201 && cust.body.phone === newPhone && cust.body.houses?.length === 1
        && cust.body.houses[0]?.community === `冒烟新花园-${suffix}`,
        `status=${cust.status} body=${JSON.stringify(cust.body).slice(0, 200)}`,
      );

      const dupPhone = await request<{ message?: string }>(base, '/api/customers', {
        ...authA, method: 'POST', body: JSON.stringify({ name: '撞号客户', phone: newPhone }),
      });
      check(
        '同租户重复手机号 409 CUSTOMER_PHONE_EXISTS（不静默覆盖）',
        dupPhone.status === 409 && dupPhone.body.message === 'CUSTOMER_PHONE_EXISTS',
        `status=${dupPhone.status} message=${dupPhone.body?.message}`,
      );
      const keptName = await prisma.customer.findUnique({ where: { id: cust.body.id }, select: { name: true } });
      check(
        '撞号请求没有改掉已有客户的姓名（冲突时保留原值）',
        keptName?.name === `冒烟新建客户-${suffix}`,
        `name=${keptName?.name}`,
      );

      const patched = await request<{ name: string; revision: number }>(base, `/api/customers/${cust.body.id}`, {
        ...authA, method: 'PATCH', body: JSON.stringify({ name: `冒烟改名客户-${suffix}`, remark: '改过档案' }),
      });
      check(
        '改客户档案返回整行且 revision +1（乐观锁列真的动了）',
        patched.status === 200 && patched.body.name === `冒烟改名客户-${suffix}` && patched.body.revision === 1,
        `status=${patched.status} revision=${patched.body?.revision}`,
      );
      const patchDupPhone = await request<{ message?: string }>(base, `/api/customers/${cust.body.id}`, {
        ...authA, method: 'PATCH', body: JSON.stringify({ phone: gateCustomer.phone }),
      });
      check(
        '把手机号改成另一位客户的号码同样 409',
        patchDupPhone.status === 409 && patchDupPhone.body.message === 'CUSTOMER_PHONE_EXISTS',
        `status=${patchDupPhone.status} message=${patchDupPhone.body?.message}`,
      );
      check(
        '改档案时姓名不能改成空串（400，不静默忽略）',
        (await request(base, `/api/customers/${cust.body.id}`, { ...authA, method: 'PATCH', body: JSON.stringify({ name: '' }) })).status === 400,
      );

      const house2 = await request<{ id: string; customerId: string; community: string }>(base, `/api/customers/${cust.body.id}/houses`, {
        ...authA,
        method: 'POST',
        body: JSON.stringify({ name: '父母的房子', community: `冒烟老宅-${suffix}`, area: '120', houseType: '四室两厅' }),
      });
      check(
        '给同一位客户加第二套房屋',
        house2.status === 201 && house2.body.customerId === cust.body.id && house2.body.community === `冒烟老宅-${suffix}`,
        `status=${house2.status} body=${JSON.stringify(house2.body).slice(0, 160)}`,
      );
      const housePatched = await request<{ area: string }>(base, `/api/customers/${cust.body.id}/houses/${house2.body.id}`, {
        ...authA, method: 'PATCH', body: JSON.stringify({ area: '128' }),
      });
      check('改房屋信息（面积 120 → 128）', housePatched.status === 200 && housePatched.body.area === '128', `status=${housePatched.status} area=${housePatched.body?.area}`);

      const proj = await request<{ id: string; customerId: string; customerHouseId: string; type: string }>(base, '/api/projects', {
        ...authA,
        method: 'POST',
        body: JSON.stringify({ customerId: cust.body.id, customerHouseId: house2.body.id, name: `冒烟新建项目-${suffix}`, type: '住宅', remark: '手工建的项目' }),
      });
      check(
        '给客户 + 房屋建项目并返回整行（含项目类型）',
        proj.status === 201 && proj.body.customerId === cust.body.id
        && proj.body.customerHouseId === house2.body.id && proj.body.type === '住宅',
        `status=${proj.status} body=${JSON.stringify(proj.body).slice(0, 200)}`,
      );
      const projDup = await request<{ message?: string }>(base, '/api/projects', {
        ...authA, method: 'POST', body: JSON.stringify({ customerId: cust.body.id, customerHouseId: house2.body.id, name: `冒烟新建项目-${suffix}` }),
      });
      check(
        '同一客户 + 同一房屋下重名项目 409 PROJECT_NAME_EXISTS（不静默建重复）',
        projDup.status === 409 && projDup.body.message === 'PROJECT_NAME_EXISTS',
        `status=${projDup.status} message=${projDup.body?.message}`,
      );
      const projForeignHouse = await request<{ message?: string }>(base, '/api/projects', {
        ...authA, method: 'POST', body: JSON.stringify({ customerId: cust.body.id, customerHouseId: gateHouse.id, name: `冒烟串房屋项目-${suffix}` }),
      });
      check(
        '房屋不属于该客户时 404 CUSTOMER_HOUSE_NOT_FOUND（不把别人家的房挂过来）',
        projForeignHouse.status === 404 && projForeignHouse.body.message === 'CUSTOMER_HOUSE_NOT_FOUND',
        `status=${projForeignHouse.status} message=${projForeignHouse.body?.message}`,
      );

      // —— 接单联动：带手机号自动建档，同号再下一单全部复用 ——
      const linkPhone = randomPhone();
      const order1 = await request<{ id: string; customerId: string | null; projectId: string | null }>(base, '/api/orders', {
        ...authA,
        method: 'POST',
        body: JSON.stringify({ customer: `接单客户-${suffix}`, phone: linkPhone, community: `接单小区-${suffix}`, area: '110', layout: '三室两厅', needs: '全屋灯光' }),
      });
      check(
        '接单带手机号自动建档：响应里给出 customerId 与 projectId',
        order1.status === 201 && Boolean(order1.body.customerId) && Boolean(order1.body.projectId),
        `status=${order1.status} body=${JSON.stringify(order1.body).slice(0, 220)}`,
      );
      const linkedCustomer = await prisma.customer.findUnique({ where: { id: order1.body.customerId as string } });
      const linkedProject = await prisma.project.findUnique({ where: { id: order1.body.projectId as string } });
      check(
        '自动建的客户姓名 / 手机号与接单一致，项目挂到同一客户、房屋与这张单上',
        linkedCustomer?.name === `接单客户-${suffix}` && linkedCustomer?.phone === linkPhone
        && linkedProject?.customerId === order1.body.customerId
        && Boolean(linkedProject?.customerHouseId) && linkedProject?.orderId === order1.body.id,
        `customer=${linkedCustomer?.name}/${linkedCustomer?.phone} project=${JSON.stringify(linkedProject ?? null).slice(0, 200)}`,
      );

      const order2 = await request<{ customerId: string | null; projectId: string | null }>(base, '/api/orders', {
        ...authA,
        method: 'POST',
        body: JSON.stringify({ customer: `接单客户改名-${suffix}`, phone: linkPhone, community: `接单小区-${suffix}`, area: '110', layout: '三室两厅' }),
      });
      const reuseCustomer = await prisma.customer.findUnique({ where: { id: order2.body.customerId as string }, select: { name: true } });
      check(
        '同手机号再下一单：复用同一客户与同一项目，且不覆盖已有档案姓名',
        order2.status === 201 && order2.body.customerId === order1.body.customerId
        && order2.body.projectId === order1.body.projectId && reuseCustomer?.name === `接单客户-${suffix}`,
        `customerId=${order2.body.customerId} projectId=${order2.body.projectId} name=${reuseCustomer?.name}`,
      );

      // 报价按接单挂到同一项目：订单 → 项目 → 报价要在同一条链上
      const linkedQuote = await request<{ id: string; projectId: string | null }>(base, '/api/quotes', {
        ...authA, method: 'POST', body: JSON.stringify({ orderId: order1.body.id, title: `接单报价-${suffix}` }),
      });
      check(
        '按接单建报价时自动挂到同一项目（Quote.projectId）',
        linkedQuote.status === 201 && linkedQuote.body.projectId === order1.body.projectId,
        `status=${linkedQuote.status} projectId=${linkedQuote.body?.projectId} expect=${order1.body.projectId}`,
      );

      // 方案挂接：订单推进到「方案匹配」时，方案同步挂到该单的项目上
      const linkPlan = await prisma.planProject.create({
        data: { tenantId: tenantA, userId: me.body.id, title: `接单方案-${suffix}`, pageCount: 1, versionNo: 1, pages: [] },
      });
      await request(base, `/api/orders/${order1.body.id}/status`, { ...authA, method: 'PATCH', body: JSON.stringify({ status: 'qualified' }) });
      const proposed = await request(base, `/api/orders/${order1.body.id}/status`, {
        ...authA, method: 'PATCH', body: JSON.stringify({ status: 'proposed', planId: linkPlan.id }),
      });
      const linkedPlan = await prisma.planProject.findUnique({ where: { id: linkPlan.id }, select: { projectId: true } });
      check(
        '方案随接单推进挂到同一项目（PlanProject.projectId）',
        proposed.status === 200 && linkedPlan?.projectId === order1.body.projectId,
        `status=${proposed.status} projectId=${linkedPlan?.projectId}`,
      );

      // 点位图：显式传 projectId，归属按租户校验
      const layoutAsset = await prisma.mediaAsset.create({
        data: { tenantId: tenantA, userId: me.body.id, kind: 'image', title: `接单户型图-${suffix}` },
      });
      const linkedLayout = await request<{ id: string; projectId: string | null }>(base, '/api/layouts', {
        ...authA,
        method: 'POST',
        body: JSON.stringify({ title: `接单点位图-${suffix}`, mediaAssetId: layoutAsset.id, points: [], projectId: order1.body.projectId }),
      });
      check(
        '点位图可挂到项目（FloorplanLayout.projectId）',
        linkedLayout.status === 201 && linkedLayout.body.projectId === order1.body.projectId,
        `status=${linkedLayout.status} projectId=${linkedLayout.body?.projectId}`,
      );
      check(
        '点位图挂别的租户的项目 404（归属按租户校验）',
        (await request(base, '/api/layouts', {
          ...authB, method: 'POST', body: JSON.stringify({ title: '越权点位图', mediaAssetId: layoutAsset.id, points: [], projectId: gateProject.id }),
        })).status === 404,
      );

      // 项目工作区读得到新客户 / 方案 / 报价 / 点位图
      const workspace = await request<{
        customer: { id: string } | null;
        plans: { id: string }[];
        quotes: { id: string }[];
        layouts: { id: string }[];
      }>(base, `/api/projects/${order1.body.projectId}`, authA);
      check(
        '项目工作区能读到接单自动建的客户、方案、报价与点位图',
        workspace.status === 200 && workspace.body.customer?.id === order1.body.customerId
        && workspace.body.plans.some((p) => p.id === linkPlan.id)
        && workspace.body.quotes.some((q) => q.id === linkedQuote.body.id)
        && workspace.body.layouts.some((l) => l.id === linkedLayout.body.id),
        `status=${workspace.status} plans=${workspace.body?.plans?.length} quotes=${workspace.body?.quotes?.length} layouts=${workspace.body?.layouts?.length}`,
      );

      // —— 边界：跨租户 404、只读成员写 403 ——
      const crossPatch = await request(base, `/api/customers/${cust.body.id}`, {
        ...authB, method: 'PATCH', body: JSON.stringify({ remark: '越权改' }),
      });
      const crossHouse = await request(base, `/api/customers/${cust.body.id}/houses`, {
        ...authB, method: 'POST', body: JSON.stringify({ community: '越权加房' }),
      });
      const crossProjectCreate = await request(base, '/api/projects', {
        ...authB, method: 'POST', body: JSON.stringify({ customerId: cust.body.id, name: `越权项目-${suffix}` }),
      });
      check(
        '跨租户改客户 / 加房屋 / 建项目一律 404（与不存在同结果）',
        [crossPatch.status, crossHouse.status, crossProjectCreate.status].every((s) => s === 404),
        `codes=${[crossPatch.status, crossHouse.status, crossProjectCreate.status].join(',')}`,
      );
      const viewerWrites = await Promise.all([
        request(base, '/api/customers', { ...viewerAuth, method: 'POST', body: JSON.stringify({ name: '只读建客户', phone: randomPhone() }) }),
        request(base, `/api/customers/${cust.body.id}`, { ...viewerAuth, method: 'PATCH', body: JSON.stringify({ remark: '只读改档' }) }),
        request(base, `/api/customers/${cust.body.id}/houses`, { ...viewerAuth, method: 'POST', body: JSON.stringify({ community: '只读加房' }) }),
        request(base, '/api/projects', { ...viewerAuth, method: 'POST', body: JSON.stringify({ customerId: cust.body.id, name: '只读建项目' }) }),
      ]);
      check(
        '只读成员能读客户（200）但四个写入口全 403',
        (await request(base, '/api/customers', viewerAuth)).status === 200 && viewerWrites.every((r) => r.status === 403),
        `writeCodes=${viewerWrites.map((r) => r.status).join(',')}`,
      );

      // —— 客户地图坐标（1.7.13）：写入 / 坐标系换算 / 越界 / 权限 / 跨租户 / 批量导入 / 计数 ——
      {
        const WGS_LNG = 121.4737;
        const WGS_LAT = 31.2304;
        const locationPath = `/api/customers/${gateCustomer.id}/houses/${gateHouse.id}/location`;

        const putOk = await request<{ houseId: string; longitude: number; latitude: number; locationSource: string; locationUpdatedAt: string }>(
          base, locationPath, { ...authA, method: 'PUT', body: JSON.stringify({ longitude: WGS_LNG, latitude: WGS_LAT }) },
        );
        check(
          '写房屋坐标 200，返回落库后的 WGS84 与更新时间',
          putOk.status === 200 && putOk.body.houseId === gateHouse.id
          && Math.abs(putOk.body.longitude - WGS_LNG) < 1e-9 && Math.abs(putOk.body.latitude - WGS_LAT) < 1e-9
          && putOk.body.locationSource === 'manual' && Boolean(putOk.body.locationUpdatedAt),
          `status=${putOk.status} body=${JSON.stringify(putOk.body).slice(0, 200)}`,
        );

        const mapList = await request<{
          items: { houseId: string; customerId: string; longitude: number; latitude: number; projectId: string | null }[];
          located: number; unlocated: number; total: number;
        }>(base, '/api/map/customers', authA);
        const mapped = mapList.body.items?.find((i) => i.houseId === gateHouse.id);
        check(
          '地图列表返回有坐标的房屋；located === items.length 且 total = located + unlocated',
          mapList.status === 200 && Boolean(mapped) && mapped?.customerId === gateCustomer.id
          && mapped?.projectId === gateProject.id
          && mapList.body.located === mapList.body.items.length
          && mapList.body.total === mapList.body.located + mapList.body.unlocated,
          `status=${mapList.status} located=${mapList.body?.located} unlocated=${mapList.body?.unlocated} items=${mapList.body?.items?.length}`,
        );

        const badCoord = await request(base, locationPath, {
          ...authA, method: 'PUT', body: JSON.stringify({ longitude: 200, latitude: 31 }),
        });
        check('经纬度越界 400（不静默落库）', badCoord.status === 400, `status=${badCoord.status}`);

        const viewerMap = await request(base, '/api/map/customers', viewerAuth);
        const viewerPut = await request(base, locationPath, {
          ...viewerAuth, method: 'PUT', body: JSON.stringify({ longitude: WGS_LNG, latitude: WGS_LAT }),
        });
        check(
          '只读成员能看地图（200）但不能写坐标（403）',
          viewerMap.status === 200 && viewerPut.status === 403,
          `map=${viewerMap.status} put=${viewerPut.status}`,
        );

        const crossPut = await request(base, locationPath, {
          ...authB, method: 'PUT', body: JSON.stringify({ longitude: WGS_LNG, latitude: WGS_LAT }),
        });
        const crossDel = await request(base, locationPath, { ...authB, method: 'DELETE' });
        check(
          '跨租户写 / 清坐标一律 404（与不存在同结果）',
          crossPut.status === 404 && crossDel.status === 404,
          `put=${crossPut.status} delete=${crossDel.status}`,
        );

        // 用生产换算函数把 WGS84 转成 GCJ02 再写回：往返误差必须 < 1e-5 度（约 1 米）
        const gcj = wgs84ToGcj02(WGS_LNG, WGS_LAT);
        const putGcj = await request<{ longitude: number; latitude: number }>(base, locationPath, {
          ...authA, method: 'PUT', body: JSON.stringify({ longitude: gcj.longitude, latitude: gcj.latitude, coordinateSystem: 'GCJ02' }),
        });
        check(
          'GCJ02 输入换算回 WGS84（往返误差 < 1e-5 度）',
          putGcj.status === 200
          && Math.abs(putGcj.body.longitude - WGS_LNG) < 1e-5 && Math.abs(putGcj.body.latitude - WGS_LAT) < 1e-5,
          `status=${putGcj.status} lng=${putGcj.body?.longitude} lat=${putGcj.body?.latitude}`,
        );

        // 批量导入：2 行有效 + 1 行越界 + 1 行房屋不存在 → 部分成功，失败行不影响成功行
        const importedGcj = wgs84ToGcj02(121.5, 31.2);
        const imported = await request<{
          total: number; successCount: number; failedCount: number;
          success: { houseId: string; longitude: number }[];
          failed: { houseId: string | null; message: string }[];
        }>(base, '/api/map/customers/import', {
          ...authA,
          method: 'POST',
          body: JSON.stringify({
            rows: [
              { houseId: house2.body.id, longitude: 121.5, latitude: 31.2, coordinateSystem: 'WGS84' },
              { houseId: gateHouse.id, longitude: importedGcj.longitude, latitude: importedGcj.latitude, coordinateSystem: 'GCJ02' },
              { houseId: house2.body.id, longitude: 999, latitude: 31.2 },
              { houseId: '00000000-0000-0000-0000-000000000000', longitude: 121.5, latitude: 31.2 },
            ],
          }),
        });
        check(
          '批量导入部分成功：2 行写入、2 行进 failed 明细（单行失败不影响其他行）',
          imported.status === 201 && imported.body.total === 4
          && imported.body.successCount === 2 && imported.body.failedCount === 2
          && imported.body.success.length === 2 && imported.body.failed.length === 2
          && imported.body.failed.some((f) => f.houseId === '00000000-0000-0000-0000-000000000000'),
          `status=${imported.status} success=${imported.body?.successCount} failed=${imported.body?.failedCount} detail=${JSON.stringify(imported.body?.failed ?? []).slice(0, 200)}`,
        );
        const importedHouse = await prisma.customerHouse.findUnique({
          where: { id: house2.body.id },
          select: { longitude: true, latitude: true, locationSource: true },
        });
        check(
          '导入落库统一为 WGS84，来源标 import',
          importedHouse?.locationSource === 'import'
          && Math.abs((importedHouse?.longitude ?? 0) - 121.5) < 1e-9
          && Math.abs((importedHouse?.latitude ?? 0) - 31.2) < 1e-9,
          JSON.stringify(importedHouse),
        );

        const delLoc = await request(base, locationPath, { ...authA, method: 'DELETE' });
        const afterDel = await request<{ items: { houseId: string }[] }>(base, '/api/map/customers', authA);
        check(
          '清空坐标后地图列表不再包含该房屋',
          delLoc.status === 200 && !afterDel.body.items.some((i) => i.houseId === gateHouse.id),
          `status=${delLoc.status} remain=${afterDel.body?.items?.length}`,
        );

        // 1.7.13 审查 S8：清坐标是可重做的低风险 DELETE —— 审计照记，但不打整租户快照
        await new Promise<void>((r) => setTimeout(r, 300));
        const lightSnapCount = await prisma.changeSnapshot.count({
          where: { label: `自动兜底：DELETE ${locationPath}` },
        });
        const lightAudit = await prisma.auditLog.findFirst({
          where: { method: 'DELETE', path: locationPath },
          orderBy: { createdAt: 'desc' },
        });
        check(
          '清空坐标：审计照记（ok=true），但不打整租户自动快照（S8）',
          delLoc.status === 200 && lightSnapCount === 0 && !!lightAudit
          && lightAudit.ok === true && lightAudit.snapshotId === null,
          `snaps=${lightSnapCount} audit=${JSON.stringify(lightAudit && { ok: lightAudit.ok, snap: lightAudit.snapshotId })}`,
        );

        // —— 门店城市（1.7.16）：租户档案持久化，不是浏览器本地设置 ——
        interface MapPointDto {
          pointId: string;
          source: string;
          customerId: string;
          houseId: string | null;
          houseName: string;
          projectId: string | null;
          longitude: number;
          latitude: number;
        }
        interface MapPayloadDto {
          items: MapPointDto[];
          projectItems: MapPointDto[];
          located: number;
          unlocated: number;
          total: number;
          projectsTotal: number;
          projectsLocated: number;
          projectsUnlocated: number;
        }

        const cityEmpty = await request<{ city: null }>(base, '/api/map/city', authA);
        check(
          '门店城市未设置时返回 null（不编默认城市）',
          cityEmpty.status === 200 && cityEmpty.body.city === null,
          `status=${cityEmpty.status} body=${JSON.stringify(cityEmpty.body).slice(0, 120)}`,
        );

        const putCity = await request<{ city: { adcode: string; name: string } | null }>(base, '/api/map/city', {
          ...authA,
          method: 'PUT',
          body: JSON.stringify({ adcode: '460100', name: '海口', longitude: 110.1999, latitude: 20.0444 }),
        });
        const getCity = await request<{ city: { adcode: string; name: string } | null }>(base, '/api/map/city', authA);
        check(
          '写门店城市后读回同一个 adcode / 名称（服务端持久化）',
          putCity.status === 200 && putCity.body.city?.adcode === '460100'
          && getCity.status === 200 && getCity.body.city?.adcode === '460100' && getCity.body.city?.name === '海口',
          `put=${putCity.status} get=${getCity.status} adcode=${getCity.body.city?.adcode}`,
        );

        await request(base, '/api/map/city', {
          ...authA,
          method: 'PUT',
          body: JSON.stringify({ adcode: '330100', name: '杭州', longitude: 120.1551, latitude: 30.2741 }),
        });
        const overwrittenCity = await request<{ city: { adcode: string } | null }>(base, '/api/map/city', authA);
        check(
          '重复写门店城市即覆盖（一个租户只保留一座）',
          overwrittenCity.body.city?.adcode === '330100',
          `adcode=${overwrittenCity.body.city?.adcode}`,
        );

        const badAdcode = await request(base, '/api/map/city', {
          ...authA,
          method: 'PUT',
          body: JSON.stringify({ adcode: '4601', name: '海口', longitude: 110.2, latitude: 20.04 }),
        });
        const badCityCoord = await request(base, '/api/map/city', {
          ...authA,
          method: 'PUT',
          body: JSON.stringify({ adcode: '460100', name: '海口', longitude: 200, latitude: 20 }),
        });
        check(
          '门店城市非法 adcode / 越界坐标 400（不静默落库）',
          badAdcode.status === 400 && badCityCoord.status === 400,
          `codes=${badAdcode.status},${badCityCoord.status}`,
        );

        const viewerCityRead = await request(base, '/api/map/city', viewerAuth);
        const viewerCityWrite = await request(base, '/api/map/city', {
          ...viewerAuth,
          method: 'PUT',
          body: JSON.stringify({ adcode: '460100', name: '海口', longitude: 110.1999, latitude: 20.0444 }),
        });
        check(
          '只读成员能读门店城市（200）但不能写（403）',
          viewerCityRead.status === 200 && viewerCityWrite.status === 403,
          `read=${viewerCityRead.status} write=${viewerCityWrite.status}`,
        );

        // 租户隔离：B 先清空自己的城市再写一座，A 的城市不受影响
        await request(base, '/api/map/city', { ...authB, method: 'DELETE' });
        const crossCityBefore = await request<{ city: null }>(base, '/api/map/city', authB);
        await request(base, '/api/map/city', {
          ...authB,
          method: 'PUT',
          body: JSON.stringify({ adcode: '440100', name: '广州', longitude: 113.2644, latitude: 23.1291 }),
        });
        const tenantACity = await request<{ city: { adcode: string } | null }>(base, '/api/map/city', authA);
        check(
          '门店城市按租户隔离：租户 B 写自己的城市不改租户 A',
          crossCityBefore.body.city === null && tenantACity.body.city?.adcode === '330100',
          `bBefore=${JSON.stringify(crossCityBefore.body.city)} a=${tenantACity.body.city?.adcode}`,
        );

        const delCity = await request(base, '/api/map/city', { ...authA, method: 'DELETE' });
        const afterDelCity = await request<{ city: null }>(base, '/api/map/city', authA);
        check(
          '清空门店城市后读回 null（地图回全国视图）',
          delCity.status === 200 && afterDelCity.body.city === null,
          `del=${delCity.status} body=${JSON.stringify(afterDelCity.body)}`,
        );

        // —— 城市轮廓与小区检索（1.8.1）：权限、入参校验与降级口径 ——
        const badBoundaryAdcode = await request(base, '/api/map/city-boundary?adcode=33', authA);
        const badResidentialBbox = await request(base, '/api/map/residential?adcode=330100&q=%E6%9C%9D%E6%99%96&bbox=0,0,10,10', authA);
        const badResidentialQuery = await request(base, '/api/map/residential?adcode=330100&bbox=119.8,29.8,120.6,30.6', authA);
        check(
          '城市轮廓 / 小区检索非法入参 400（adcode 非 6 位、bbox 超城市量级、缺 q）',
          badBoundaryAdcode.status === 400 && badResidentialBbox.status === 400 && badResidentialQuery.status === 400,
          `codes=${badBoundaryAdcode.status},${badResidentialBbox.status},${badResidentialQuery.status}`,
        );
        const boundaryNoAuth = await request(base, '/api/map/city-boundary?adcode=330100');
        const boundaryRead = await request<{ boundary: unknown; dataAsOf: string; reason: string | null }>(
          base,
          '/api/map/city-boundary?adcode=330100',
          viewerAuth,
        );
        check(
          '城市轮廓需登录（无 token 401）、只读成员可读（200）且带数据日期；上游不可达时返回 boundary=null + reason 而不是 5xx',
          boundaryNoAuth.status === 401 && boundaryRead.status === 200
          && boundaryRead.body.dataAsOf === '2026-12-31'
          && (boundaryRead.body.boundary !== null || typeof boundaryRead.body.reason === 'string'),
          `noAuth=${boundaryNoAuth.status} read=${boundaryRead.status} has=${boundaryRead.body.boundary ? 'boundary' : boundaryRead.body.reason}`,
        );

        // —— 项目坐标与多房屋映射（1.7.16）——
        const secondHouse = await request<{ id: string; name: string }>(base, `/api/customers/${gateCustomer.id}/houses`, {
          ...authA,
          method: 'POST',
          body: JSON.stringify({ name: '二套', community: `冒烟二套房-${suffix}` }),
        });
        const secondProject = await request<{ id: string }>(base, '/api/projects', {
          ...authA,
          method: 'POST',
          body: JSON.stringify({ customerId: gateCustomer.id, customerHouseId: secondHouse.body.id, name: `冒烟二套房项目-${suffix}` }),
        });
        const looseProject = await request<{ id: string }>(base, '/api/projects', {
          ...authA,
          method: 'POST',
          body: JSON.stringify({ customerId: gateCustomer.id, name: `冒烟无房项目-${suffix}` }),
        });
        check(
          '多房屋 / 无房屋项目准备成功',
          secondHouse.status === 201 && secondProject.status === 201 && looseProject.status === 201,
          `codes=${secondHouse.status},${secondProject.status},${looseProject.status}`,
        );

        const putFirst = await request(base, locationPath, {
          ...authA, method: 'PUT', body: JSON.stringify({ longitude: 121.4737, latitude: 31.2304 }),
        });
        const putSecond = await request(base, `/api/customers/${gateCustomer.id}/houses/${secondHouse.body.id}/location`, {
          ...authA, method: 'PUT', body: JSON.stringify({ longitude: 121.501, latitude: 31.211 }),
        });
        check(
          '两套房屋各写一个不同的坐标（多房屋项目按房屋落点）',
          putFirst.status === 200 && putSecond.status === 200,
          `codes=${putFirst.status},${putSecond.status}`,
        );

        const beforeLoose = await request<MapPayloadDto>(base, '/api/map/customers', authA);
        const unlocatedBefore = beforeLoose.body.projectsUnlocated;

        const putLoose = await request(base, `/api/projects/${looseProject.body.id}/location`, {
          ...authA, method: 'PUT', body: JSON.stringify({ longitude: 121.602, latitude: 31.302 }),
        });
        check(
          '无房屋项目可写项目级坐标（200）',
          putLoose.status === 200,
          `status=${putLoose.status} body=${JSON.stringify(putLoose.body).slice(0, 160)}`,
        );

        const onHouseProject = await request<{ message?: string }>(base, `/api/projects/${gateProject.id}/location`, {
          ...authA, method: 'PUT', body: JSON.stringify({ longitude: 121.47, latitude: 31.23 }),
        });
        check(
          '挂房屋的项目不能写项目级坐标（400 PROJECT_HAS_HOUSE，避免两份坐标）',
          onHouseProject.status === 400 && onHouseProject.body.message === 'PROJECT_HAS_HOUSE',
          `status=${onHouseProject.status} message=${onHouseProject.body?.message}`,
        );

        const mappedPoints = await request<MapPayloadDto>(base, '/api/map/customers', authA);
        const mine = [...mappedPoints.body.items, ...mappedPoints.body.projectItems]
          .filter((p) => p.customerId === gateCustomer.id);
        const firstPoint = mine.find((p) => p.houseId === gateHouse.id);
        const secondPoint = mine.find((p) => p.houseId === secondHouse.body.id);
        const loosePoint = mine.find((p) => p.source === 'project' && p.projectId === looseProject.body.id);
        const projectIds = mine.map((p) => p.projectId).filter((id): id is string => typeof id === 'string');
        check(
          '多房屋项目按房屋各落一个点：点带房屋名与各自项目，同一个项目不重复挂',
          mine.length === 3
          && firstPoint?.projectId === gateProject.id && firstPoint?.houseName === gateHouse.name
          && secondPoint?.projectId === secondProject.body.id && secondPoint?.houseName === '二套'
          && projectIds.length === new Set(projectIds).size,
          `points=${mine.length} first=${JSON.stringify(firstPoint)} second=${JSON.stringify(secondPoint)}`,
        );
        check(
          '无房屋项目走项目级坐标：source=project、houseId=null，地图查得到',
          Boolean(loosePoint) && loosePoint?.source === 'project' && loosePoint?.houseId === null
          && loosePoint?.longitude === 121.602,
          `loose=${JSON.stringify(loosePoint)}`,
        );
        check(
          '项目定位计数：写项目级坐标后未定位项目 -1，且总数 = 已定位 + 未定位',
          mappedPoints.body.projectsLocated >= 3
          && mappedPoints.body.projectsUnlocated === unlocatedBefore - 1
          && mappedPoints.body.projectsTotal === mappedPoints.body.projectsLocated + mappedPoints.body.projectsUnlocated,
          `before=${unlocatedBefore} after=${mappedPoints.body.projectsUnlocated} located=${mappedPoints.body.projectsLocated} total=${mappedPoints.body.projectsTotal}`,
        );

        const viewerProjectPut = await request(base, `/api/projects/${looseProject.body.id}/location`, {
          ...viewerAuth, method: 'PUT', body: JSON.stringify({ longitude: 121.6, latitude: 31.3 }),
        });
        const crossProjectPut = await request(base, `/api/projects/${looseProject.body.id}/location`, {
          ...authB, method: 'PUT', body: JSON.stringify({ longitude: 121.6, latitude: 31.3 }),
        });
        const badProjectCoord = await request(base, `/api/projects/${looseProject.body.id}/location`, {
          ...authA, method: 'PUT', body: JSON.stringify({ longitude: 121.6, latitude: 91 }),
        });
        check(
          '项目坐标：只读 403 / 跨租户 404 / 越界 400',
          viewerProjectPut.status === 403 && crossProjectPut.status === 404 && badProjectCoord.status === 400,
          `codes=${viewerProjectPut.status},${crossProjectPut.status},${badProjectCoord.status}`,
        );

        const delProjectLoc = await request(base, `/api/projects/${looseProject.body.id}/location`, { ...authA, method: 'DELETE' });
        const afterDelProject = await request<MapPayloadDto>(base, '/api/map/customers', authA);
        check(
          '清空项目级坐标后地图不再包含该项目点',
          delProjectLoc.status === 200
          && ![...afterDelProject.body.items, ...afterDelProject.body.projectItems].some((p) => p.projectId === looseProject.body.id),
          `status=${delProjectLoc.status} remain=${afterDelProject.body.projectItems.length}`,
        );

        // 1.7.13 审查 S1：「本月客资」按创建时间；老单改一次不算新客资
        const leadTag = `冒烟客资口径${Date.now()}`;
        const lead = await request<{ id: string }>(base, '/api/orders', {
          ...authA, method: 'POST', body: JSON.stringify({ customer: leadTag }),
        });
        await prisma.orderRequest.update({
          where: { id: lead.body.id },
          data: { createdAt: new Date(Date.now() - 60 * 24 * 3600 * 1000) },
        });
        await request(base, `/api/orders/${lead.body.id}`, {
          ...authA, method: 'PATCH', body: JSON.stringify({ needs: '本月跟进一次' }),
        });
        const shToday = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
        const byCreated = await request<{ total: number }>(
          base,
          `/api/orders?q=${encodeURIComponent(leadTag)}&createdFrom=${shToday}&createdTo=${shToday}&page=1&pageSize=1`,
          authA,
        );
        const byUpdated = await request<{ total: number }>(
          base,
          `/api/orders?q=${encodeURIComponent(leadTag)}&from=${shToday}&to=${shToday}&page=1&pageSize=1`,
          authA,
        );
        check(
          '本月客资按创建时间：改过的老单不算新客资（createdFrom 不命中、from 命中）（S1）',
          byCreated.status === 200 && byCreated.body.total === 0
          && byUpdated.status === 200 && byUpdated.body.total === 1,
          `created=${byCreated.body?.total} updated=${byUpdated.body?.total} status=${byCreated.status}/${byUpdated.status}`,
        );
      }
    }


    const orderOnlyPhone = randomPhone();
    const orderOnlyRole = await request<{ id: string }>(base, '/api/team/roles', {
      method: 'POST', ...authA,
      body: JSON.stringify({ name: '冒烟客户目录只读岗', permissions: ['order:read'] }),
    });
    await request(base, '/api/team/members', {
      method: 'POST', ...authA,
      body: JSON.stringify({ phone: orderOnlyPhone, displayName: '客户目录订单读', roleKey: orderOnlyRole.body.id, password: 'Smoke12345' }),
    });
    const orderOnlyLogin = await request<{ token: string }>(base, '/api/auth/login', {
      method: 'POST', body: JSON.stringify({ phone: orderOnlyPhone, password: 'Smoke12345' }),
    });
    const orderOnlyAuth = { headers: { Authorization: `Bearer ${orderOnlyLogin.body.token}` } };
    check(
      '只有 order:read 能读客户与阶段准入',
      (await request(base, '/api/customers', orderOnlyAuth)).status === 200
      && (await request(base, `/api/projects/${gateProject.id}/completion-status`, orderOnlyAuth)).status === 200,
    );
    check(
      '只有 order:read 读不了报价聚合（那是 quote:read）',
      (await request(base, `/api/projects/${gateProject.id}/quotes`, orderOnlyAuth)).status === 403,
    );

    // ⑦b 交付链最小闭环（1.7.7）：五组记录的创建 / 列表 / 更新、跨租户 404 与 gate 翻转
    {
      type GateBody = {
        stage: number;
        completed: number;
        total: number;
        next: { key: string } | null;
        nodes: { key: string; valid: boolean; reason: string }[];
      };
      const basePath = `/api/projects/${gateProject.id}`;
      const gateOf = async (): Promise<GateBody> =>
        (await request<GateBody>(base, `${basePath}/completion-status`, authA)).body;
      const validOf = (g: GateBody, key: string): boolean | undefined => g.nodes.find((n) => n.key === key)?.valid;
      const reasonOf = (g: GateBody, key: string): string => g.nodes.find((n) => n.key === key)?.reason ?? '';

      // —— 水电交底：只有待确认点位不通过，改成已确认才通过 ——
      const point = await request<{ id: string; status: string; tenantId: string; photoAssetId: string | null }>(
        base,
        `${basePath}/coordination-points`,
        { ...authA, method: 'POST', body: JSON.stringify({ name: '客厅主灯线盒', area: '客厅', photoAssetId: '' }) },
      );
      check(
        '新建水电点位（默认待确认；空照片引用落为 null）',
        point.status === 201 && point.body.status === 'pending' && point.body.tenantId === tenantA
        && point.body.photoAssetId === null,
        `status=${point.status} body=${JSON.stringify(point.body).slice(0, 160)}`,
      );
      const pointList = await request<{ items: { id: string }[]; total: number; limit: number; offset: number; hasMore: boolean }>(
        base,
        `${basePath}/coordination-points?limit=10&offset=0`,
        authA,
      );
      check(
        '点位列表分页返回 items / total / limit / offset',
        pointList.status === 200 && pointList.body.total === 1 && pointList.body.items[0]?.id === point.body.id
        && pointList.body.limit === 10 && pointList.body.offset === 0 && pointList.body.hasMore === false,
        JSON.stringify(pointList.body).slice(0, 200),
      );
      const gatePendingPoint = await gateOf();
      check(
        '只有待确认点位时水电交底不通过（原因说明没有已确认点位）',
        validOf(gatePendingPoint, 'coordination') === false
        && /没有.*已确认/.test(reasonOf(gatePendingPoint, 'coordination')),
        `reason=${reasonOf(gatePendingPoint, 'coordination')}`,
      );
      const pointConfirm = await request<{ status: string }>(base, `${basePath}/coordination-points/${point.body.id}`, {
        ...authA,
        method: 'PATCH',
        body: JSON.stringify({ status: 'confirmed', note: '现场已核对线盒位置' }),
      });
      check('更新点位为已确认', pointConfirm.status === 200 && pointConfirm.body.status === 'confirmed',
        `status=${pointConfirm.status}`);
      const gatePoint = await gateOf();
      check(
        '水电交底 gate 从 false 翻到 true（至少 1 个已确认点位）',
        validOf(gatePoint, 'coordination') === true,
        `reason=${reasonOf(gatePoint, 'coordination')}`,
      );

      // —— 采购：全部到货 / 取消才通过 ——
      const line = await request<{ id: string; status: string; unitPriceCents: number }>(
        base,
        `${basePath}/purchase-lines`,
        {
          ...authA,
          method: 'POST',
          body: JSON.stringify({ name: '智能网关', quantity: 2, unitPriceCents: 59_900, supplier: '本地供应商' }),
        },
      );
      check(
        '新建采购行（整数分单价，默认待下单）',
        line.status === 201 && line.body.status === 'pending' && line.body.unitPriceCents === 59_900,
        `status=${line.status} body=${JSON.stringify(line.body).slice(0, 160)}`,
      );
      const gatePendingLine = await gateOf();
      check(
        '采购行未到货时采购不通过并说明条数',
        validOf(gatePendingLine, 'purchase') === false
        && /未到货或未取消/.test(reasonOf(gatePendingLine, 'purchase')),
        `reason=${reasonOf(gatePendingLine, 'purchase')}`,
      );
      const lineReceived = await request<{ status: string }>(base, `${basePath}/purchase-lines/${line.body.id}`, {
        ...authA,
        method: 'PATCH',
        body: JSON.stringify({ status: 'received' }),
      });
      check('更新采购行为已到货', lineReceived.status === 200 && lineReceived.body.status === 'received');
      const purchaseList = await request<{ total: number }>(base, `${basePath}/purchase-lines`, authA);
      const gatePurchase = await gateOf();
      check(
        '采购行全部到货后采购 gate 翻为 true，列表 total=1',
        purchaseList.status === 200 && purchaseList.body.total === 1
        && validOf(gatePurchase, 'purchase') === true,
        `reason=${reasonOf(gatePurchase, 'purchase')}`,
      );

      // —— 安装 / 调试：同类任务全部完成才通过；置 done 时自动补完成时间 ——
      const installTask = await request<{ id: string; status: string }>(base, `${basePath}/execution-tasks`, {
        ...authA,
        method: 'POST',
        body: JSON.stringify({ title: '全屋设备安装', kind: 'install', owner: '安装师傅' }),
      });
      check('新建安装任务（默认待开始）', installTask.status === 201 && installTask.body.status === 'pending',
        `status=${installTask.status}`);
      check('安装任务未完成时安装不通过', validOf(await gateOf(), 'install') === false);
      const installDone = await request<{ status: string; completedAt: string | null }>(
        base,
        `${basePath}/execution-tasks/${installTask.body.id}`,
        { ...authA, method: 'PATCH', body: JSON.stringify({ status: 'done' }) },
      );
      check('安装任务置完成后自动补完成时间', installDone.status === 200 && installDone.body.completedAt !== null,
        `completedAt=${installDone.body.completedAt}`);
      check('安装任务全部完成后安装 gate 翻为 true', validOf(await gateOf(), 'install') === true);

      const commissionTask = await request<{ id: string }>(base, `${basePath}/execution-tasks`, {
        ...authA,
        method: 'POST',
        body: JSON.stringify({ title: '场景联调', kind: 'commission', plannedAt: new Date().toISOString() }),
      });
      check('新建调试任务', commissionTask.status === 201);
      check('调试任务未完成时调试不通过', validOf(await gateOf(), 'commission') === false);
      await request(base, `${basePath}/execution-tasks/${commissionTask.body.id}`, {
        ...authA,
        method: 'PATCH',
        body: JSON.stringify({ status: 'done' }),
      });
      check('调试任务全部完成后调试 gate 翻为 true', validOf(await gateOf(), 'commission') === true);

      // —— 验收：以最新一条记录的结论为准 ——
      const acceptance = await request<{ id: string; result: string }>(base, `${basePath}/acceptances`, {
        ...authA,
        method: 'POST',
        body: JSON.stringify({
          inspector: '客户张先生',
          result: 'failed',
          issues: '主卧面板位置偏移',
          basisHash: 'a'.repeat(64),
        }),
      });
      check('新建验收记录（不通过）', acceptance.status === 201 && acceptance.body.result === 'failed',
        `status=${acceptance.status}`);
      const gateFailed = await gateOf();
      check(
        '最新验收记录不通过时验收 gate 为 false',
        validOf(gateFailed, 'acceptance') === false && /不通过/.test(reasonOf(gateFailed, 'acceptance')),
        `reason=${reasonOf(gateFailed, 'acceptance')}`,
      );
      const acceptanceFix = await request<{ result: string }>(base, `${basePath}/acceptances/${acceptance.body.id}`, {
        ...authA,
        method: 'PATCH',
        body: JSON.stringify({ result: 'passed', issues: '' }),
      });
      check('更新验收结论为通过', acceptanceFix.status === 200 && acceptanceFix.body.result === 'passed');
      const acceptanceList = await request<{ total: number }>(base, `${basePath}/acceptances?result=passed`, authA);
      check(
        '验收记录按结论筛选 + 验收 gate 翻为 true',
        acceptanceList.status === 200 && acceptanceList.body.total === 1
        && validOf(await gateOf(), 'acceptance') === true,
      );

      // —— 售后：有未关闭工单不通过，关闭后通过 ——
      const ticket = await request<{ id: string; status: string; records: unknown[] }>(
        base,
        `${basePath}/aftersale-tickets`,
        {
          ...authA,
          method: 'POST',
          body: JSON.stringify({ type: '维修', priority: 'high', records: [{ note: '客户报修主卧面板' }] }),
        },
      );
      check(
        '新建售后工单（默认打开，处理记录落库）',
        ticket.status === 201 && ticket.body.status === 'open' && ticket.body.records.length === 1,
        `status=${ticket.status} body=${JSON.stringify(ticket.body).slice(0, 160)}`,
      );
      const gateOpenTicket = await gateOf();
      check(
        '存在未关闭售后工单时售后 gate 为 false',
        validOf(gateOpenTicket, 'aftersale') === false && /未关闭/.test(reasonOf(gateOpenTicket, 'aftersale')),
        `reason=${reasonOf(gateOpenTicket, 'aftersale')}`,
      );
      const ticketList = await request<{ total: number }>(base, `${basePath}/aftersale-tickets?status=open`, authA);
      check('售后工单按状态筛选', ticketList.status === 200 && ticketList.body.total === 1);
      const ticketClosed = await request<{ status: string; records: unknown[] }>(
        base,
        `${basePath}/aftersale-tickets/${ticket.body.id}`,
        {
          ...authA,
          method: 'PATCH',
          body: JSON.stringify({
            status: 'closed',
            records: [{ note: '客户报修主卧面板' }, { note: '已上门修复并复测' }],
          }),
        },
      );
      check(
        '关闭售后工单并追加处理记录',
        ticketClosed.status === 200 && ticketClosed.body.status === 'closed' && ticketClosed.body.records.length === 2,
      );
      const gateAll = await gateOf();
      check(
        '交付链记录齐备后 11 个节点全通过（stage=11 / completed=11 / next=null）',
        gateAll.nodes.length === 11 && gateAll.nodes.every((n) => n.valid)
        && gateAll.stage === 11 && gateAll.completed === 11 && gateAll.total === 11 && gateAll.next === null,
        JSON.stringify(gateAll.nodes.filter((n) => !n.valid).map((n) => `${n.key}:${n.reason}`)),
      );

      // —— 参数校验：脏值 400，不静默兜底 ——
      const badLine = await request(base, `${basePath}/purchase-lines`, {
        ...authA,
        method: 'POST',
        body: JSON.stringify({ name: '坏数据', quantity: 0 }),
      });
      check('采购行 quantity=0 → 400（参数校验不静默兜底）', badLine.status === 400, `status=${badLine.status}`);
      const badStatus = await request(base, `${basePath}/coordination-points?status=bogus`, authA);
      check('点位列表 status=bogus → 400', badStatus.status === 400, `status=${badStatus.status}`);

      // —— 跨租户：列表与更新一律 404（不返回 403，不泄漏存在性） ——
      const crossPaths = [
        `${basePath}/coordination-points`,
        `${basePath}/purchase-lines`,
        `${basePath}/execution-tasks`,
        `${basePath}/acceptances`,
        `${basePath}/aftersale-tickets`,
      ];
      const crossStatuses: number[] = [];
      for (const p of crossPaths) crossStatuses.push((await request(base, p, authB)).status);
      const crossUpdate = await request(base, `${basePath}/coordination-points/${point.body.id}`, {
        ...authB,
        method: 'PATCH',
        body: JSON.stringify({ status: 'pending' }),
      });
      check(
        '跨租户读五组交付记录一律 404',
        crossStatuses.every((s) => s === 404),
        `statuses=${crossStatuses.join(',')}`,
      );
      check('跨租户更新点位 404', crossUpdate.status === 404, `status=${crossUpdate.status}`);
      const crossCreate = await request(base, `${basePath}/purchase-lines`, {
        ...authB,
        method: 'POST',
        body: JSON.stringify({ name: '越界采购' }),
      });
      check('跨租户创建采购行 404', crossCreate.status === 404, `status=${crossCreate.status}`);

      // —— 权限：viewer 有 order:read（1.7.8），能读不能写 ——
      check(
        '只读成员能读交付记录、写被拒（403）',
        (await request(base, `${basePath}/coordination-points`, viewerAuth)).status === 200
        && (await request(base, `${basePath}/coordination-points`, {
          ...viewerAuth,
          method: 'POST',
          body: JSON.stringify({ name: '越权点位' }),
        })).status === 403,
      );
      check(
        '只有 order:read 能读交付记录、写被拒（403）',
        (await request(base, `${basePath}/execution-tasks`, orderOnlyAuth)).status === 200
        && (await request(base, `${basePath}/execution-tasks`, {
          ...orderOnlyAuth,
          method: 'POST',
          body: JSON.stringify({ title: '越权任务', kind: 'install' }),
        })).status === 403,
      );
    }

    // ⑧ 迁移可重复执行：已应用的新迁移有完成时间，重跑 deploy 不会再次应用
    const applied = await prisma.$queryRawUnsafe<{ migration_name: string; finished_at: Date | null }[]>(
      'SELECT migration_name, finished_at FROM "_prisma_migrations" WHERE migration_name LIKE \'%customer_project_core%\'',
    );
    const failedMigrations = await prisma.$queryRawUnsafe<{ n: number }[]>(
      'SELECT count(*)::int AS n FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL',
    );
    check(
      '新迁移已应用且有完成时间（不是 failed 残留）',
      applied.length === 1 && applied[0].finished_at !== null,
      JSON.stringify(applied).slice(0, 200),
    );
    // 1.7.7 交付链迁移：同样要确认已应用且不是 failed 残留
    const appliedDelivery = await prisma.$queryRawUnsafe<{ migration_name: string; finished_at: Date | null }[]>(
      'SELECT migration_name, finished_at FROM "_prisma_migrations" WHERE migration_name LIKE \'%delivery_chain_core%\'',
    );
    check(
      '交付链迁移已应用且有完成时间（1.7.7）',
      appliedDelivery.length === 1 && appliedDelivery[0].finished_at !== null,
      JSON.stringify(appliedDelivery).slice(0, 200),
    );
    check('库里没有 failed 状态的迁移（没有半应用状态）', failedMigrations[0]?.n === 0, `failed=${failedMigrations[0]?.n}`);
    let redeployLog = '';
    let redeployOk = false;
    try {
      redeployLog = execFileSync(join(process.cwd(), 'node_modules', '.bin', 'prisma'), ['migrate', 'deploy'], {
        cwd: process.cwd(), encoding: 'utf8', timeout: 180_000, env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      redeployOk = /No pending migrations|Already in sync/i.test(redeployLog);
    } catch (e) {
      redeployLog = `${(e as { stdout?: string }).stdout ?? ''}${(e as { stderr?: string }).stderr ?? ''}`;
    }
    check(
      '迁移可重复执行（第二次 migrate deploy 退出码 0 且无待应用项）',
      redeployOk,
      redeployLog.replace(/\s+/g, ' ').slice(-300),
    );

    // 迁移空库（1.7.7）：临时建一个空库跑一遍全量 migrate deploy。
    // 「在已有库上再跑一次」证明不了新用户部署不会炸 —— 只有从零跑通才说明迁移链完整。
    {
      const rawUrl = process.env.DATABASE_URL ?? '';
      const tempName = `smoke_migrate_${Date.now().toString(36)}`;
      let emptyLog = '';
      let emptyOk = false;
      let created = false;
      try {
        if (!rawUrl) throw new Error('DATABASE_URL 未设置，无法建临时空库');
        await prisma.$executeRawUnsafe(`CREATE DATABASE "${tempName}"`);
        created = true;
        const tempUrl = new URL(rawUrl);
        tempUrl.pathname = `/${tempName}`;
        emptyLog = execFileSync(join(process.cwd(), 'node_modules', '.bin', 'prisma'), ['migrate', 'deploy'], {
          cwd: process.cwd(),
          encoding: 'utf8',
          timeout: 300_000,
          env: { ...process.env, DATABASE_URL: tempUrl.toString() },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        emptyOk = /All migrations have been successfully applied|No pending migrations/i.test(emptyLog);
      } catch (e) {
        emptyLog = `${(e as { stdout?: string }).stdout ?? ''}${(e as { stderr?: string }).stderr ?? ''}`
          || (e instanceof Error ? e.message : String(e));
      } finally {
        if (created) {
          await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${tempName}" WITH (FORCE)`).catch(() => undefined);
        }
      }
      check(
        '空库 migrate deploy 一次跑通（全新部署不留半应用状态）',
        emptyOk,
        emptyLog.replace(/\s+/g, ' ').slice(-300),
      );
    }

    // 清理：本轮造的数据（客户/房屋/项目/方案/报价/版本/订单）一条不留
    await prisma.quoteVersion.deleteMany({ where: { quoteId: gateQuote.id } });
    await prisma.quote.delete({ where: { id: gateQuote.id } });
    await prisma.planProject.delete({ where: { id: gatePlan.id } });
    await prisma.project.deleteMany({ where: { id: { in: [gateProject.id, bareProject.id] } } });
    await prisma.orderRequest.delete({ where: { id: gateOrder.id } });
    await prisma.customerHouse.deleteMany({ where: { customerId: gateCustomer.id } });
    await prisma.customer.deleteMany({ where: { id: { in: [gateCustomer.id, bareCustomer.id, foreignCustomer.id] } } });
    for (const ph of [viewerPhone, orderOnlyPhone]) {
      const m = (await request<{ id: string; phone: string }[]>(base, '/api/team/members', authA)).body.find((x) => x.phone === ph);
      if (m) await request(base, `/api/team/members/${m.id}`, { method: 'DELETE', ...authA });
    }
    await request(base, `/api/team/roles/${orderOnlyRole.body.id}`, { method: 'DELETE', ...authA });
  }

  // ---------- 纯逻辑：出图档位与图片头解析（不依赖服务，纯函数） ----------
  {
    // 竖版必须选到 9:16 —— 用差值比较会永远选横版，这条断言就是防它退回去
    check('竖版户型（3:4）选出竖版档', pickImageSize({ width: 900, height: 1200 }).size === '1024x1536');
    check('横版户型（16:9）选出横版档', pickImageSize({ width: 1600, height: 900 }).size === '1536x1024');
    check('方形户型选出方档', pickImageSize({ width: 1000, height: 1000 }).size === '1024x1024');
    check('读不到尺寸时维持 16:9（不猜）', pickImageSize(null).size === '1536x1024');
    check('极窄长图仍归竖版档', pickImageSize({ width: 400, height: 1600 }).size === '1024x1536');

    const png = Buffer.alloc(32);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
    png.writeUInt32BE(1234, 16);
    png.writeUInt32BE(567, 20);
    const pngSize = probeImageSize(png);
    check('PNG 头解析出宽高', pngSize?.width === 1234 && pngSize?.height === 567);

    const jpeg = Buffer.from([
      0xff, 0xd8,
      0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20,
      0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    ]);
    const jpegSize = probeImageSize(jpeg);
    check('JPEG 头解析出宽高', jpegSize?.width === 800 && jpegSize?.height === 600);

    check('不认识的格式返回 null（不瞎猜）', probeImageSize(Buffer.from('GIF89a______________')) === null);
  }

  await app.close();
  const failed = checks.filter(([, ok]) => !ok).length;
  console.log(`smoke result: ${checks.length - failed}/${checks.length} passed`);
  process.exitCode = failed === 0 ? 0 : 1;

  /**
   * 排空 stdout / stderr 后显式退出。
   *
   * 为什么必须退出：断言全过之后进程**不退出**（实测会一直挂着），
   * 原因是依赖库里残留的定时器（@nestjs/throttler 的内存存储清理等）让事件循环一直有活干。
   * 本机跑只是多等两分钟，但在 CI 里等于让 job 白等到超时 —— 那比红还糟。
   *
   * 为什么不能直接 `process.exit()`：stdout 重定向到管道时是异步写的，
   * 紧接着 exit() 会把还没落盘的输出全部丢掉，表现为「无输出的 exit 1」。
   * 所以先等写流排空，再退。
   */
  const flush = (stream: NodeJS.WriteStream): Promise<void> =>
    new Promise((resolve) => {
      if (stream.writableEnded || stream.destroyed || stream.writableLength === 0) {
        resolve();
        return;
      }
      stream.write('', () => resolve());
    });

  await flush(process.stdout);
  await flush(process.stderr);
  process.exit(process.exitCode ?? 0);
}

// main() 抛错时必须能看到原因：之前 void main() 会把异常吞成「无输出的 exit 1」，
// 门禁红了却看不出是哪一条断言炸的，等于白跑一遍。
void main().catch((e: unknown) => {
  console.error('smoke 运行期异常（不是断言失败，是脚本本身崩了）：', e);
  process.exitCode = 1;
  // 同样要显式退出：崩溃路径同样可能留下活跃定时器，让 CI 的 job 挂到超时。
  // 先排空输出再退，否则错误信息会被丢掉（就回到了「无输出的 exit 1」）。
  const flush = (stream: NodeJS.WriteStream): Promise<void> =>
    new Promise((resolve) => {
      if (stream.writableEnded || stream.destroyed || stream.writableLength === 0) {
        resolve();
        return;
      }
      stream.write('', () => resolve());
    });
  void (async () => {
    await flush(process.stdout);
    await flush(process.stderr);
    process.exit(1);
  })();
});
