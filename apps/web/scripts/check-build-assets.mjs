#!/usr/bin/env node
/**
 * 生产构建守卫：maplibre Worker 必须在产物里（1.7.13 验收阻断 B1）。
 *
 * 背景：maplibre-gl 6.x 的 Worker 是独立文件，运行时用
 * `new URL('./maplibre-gl-worker.mjs', import.meta.url)` 拼地址。打包器看不见这种动态拼接，
 * 只在 dev server 里靠 `optimizeDeps.exclude` 恰好可用；生产构建不输出该文件时，
 * 主 chunk 仍会请求它 —— nginx 的 SPA 回退返回 index.html，浏览器报
 * 「Worker failed to load」，地图整块不可用，而构建与其它门禁全绿。
 *
 * 所以判据必须落在**产物**上：文件存在、体积正常、且有 chunk 真的按同一相对路径引用它。
 * 接到 `apps/web` 的 build 脚本末尾，`pnpm build`（含 CI）必然执行。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const ASSETS = join(DIST, 'assets');
const WORKER_NAME = 'maplibre-gl-worker.mjs';
const WORKER_PATH = join(ASSETS, WORKER_NAME);
/** 真实文件约 512KB；低于 100KB 基本可判定为被截断或占位 */
const MIN_WORKER_BYTES = 100 * 1024;

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok, detail });
}

if (!existsSync(ASSETS)) {
  check('dist/assets 存在', false, `没有找到 ${ASSETS}，先跑 vite build`);
} else {
  check('dist/assets 存在', true);

  const exists = existsSync(WORKER_PATH);
  const bytes = exists ? statSync(WORKER_PATH).size : 0;
  check(
    `dist/assets/${WORKER_NAME} 已输出且体积正常`,
    exists && bytes >= MIN_WORKER_BYTES,
    exists ? `${bytes} 字节` : `缺失：${WORKER_PATH}`,
  );

  // 主 chunk 会不会去请求它：只认相对解析到 assets/ 的同名引用
  const jsFiles = readdirSync(ASSETS).filter((f) => (f.endsWith('.js') || f.endsWith('.mjs')) && f !== WORKER_NAME);
  const referencing = jsFiles.filter((f) => {
    const src = readFileSync(join(ASSETS, f), 'utf8');
    return src.includes(WORKER_NAME);
  });
  check(
    '有 chunk 引用 maplibre-gl-worker.mjs（运行时相对路径可命中）',
    referencing.length > 0,
    referencing.length ? `引用方：${referencing.slice(0, 3).join(', ')}` : '没有任何 chunk 引用该文件名',
  );

  /**
   * 引用的必须是「同目录同名」。maplibre 的运行时三元里还带一个 `-dev.mjs` 变体
   * （只有 dev 构建才会走到，生产不会），它不算问题；带 hash 的变体才是问题 ——
   * 运行时只认包内原名，hash 名对不上。
   */
  const ALLOWED = new Set([WORKER_NAME, 'maplibre-gl-worker-dev.mjs']);
  const refs = new Set();
  for (const f of jsFiles) {
    const src = readFileSync(join(ASSETS, f), 'utf8');
    for (const m of src.matchAll(/[A-Za-z0-9._-]*maplibre-gl-worker[A-Za-z0-9._-]*\.mjs/g)) refs.add(m[0]);
  }
  const unexpected = [...refs].filter((r) => !ALLOWED.has(r));
  check(
    '引用名与产物名一致（不是带 hash 的变体）',
    unexpected.length === 0,
    unexpected.length ? `发现异常引用 ${unexpected.join(', ')}` : `仅引用 ${[...refs].join(' / ')}`,
  );

  // 首页地图是按需 chunk：确认它有被 index.html 或主入口间接带出（避免整块被摇掉）
  const indexHtml = readFileSync(join(DIST, 'index.html'), 'utf8');
  check('dist/index.html 存在且引用入口 chunk', /<script[^>]+src="[^"]+\.js"/.test(indexHtml), 'index.html 里没有入口 script');
}

let failed = 0;
for (const c of checks) {
  if (c.ok) {
    console.log(`PASS ${c.name}${c.detail ? `（${c.detail}）` : ''}`);
  } else {
    failed += 1;
    console.error(`FAIL ${c.name}${c.detail ? `（${c.detail}）` : ''}`);
  }
}
if (failed > 0) {
  console.error(`\n构建产物检查未通过：${failed} 项失败。地图 Worker 缺失会让线上首页地图整块不可用。`);
  process.exit(1);
}
console.log(`构建产物体检通过：${checks.length} 项（Worker ${statSync(WORKER_PATH).size} 字节）`);
