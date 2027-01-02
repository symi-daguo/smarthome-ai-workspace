#!/usr/bin/env node
/**
 * 设计规范门禁（1.8.4，DESIGN.md §2 / §15）。
 *
 * 只做静态校验，不连数据库、不发网络请求：
 *   1. DESIGN.md 存在、已实例化（没有 {{占位符}}）、包含 §0–§17 全部章节；
 *   2. tokens.css 存在，语义层 token 齐全，styles.css 只引用不重定义；
 *   3. tokens.css ↔ theme/tokens.ts 的关键色值一致（单一来源不漂移）；
 *   4. 展示页内联的 token 副本与 tokens.css 同值，且满足结构要求
 *      （lang / viewport / 唯一 h1 / 图片 alt / 跳过导航 / reduced-motion / 44px 触控 token）；
 *   5. 数字对账：README 与展示页里的操作数、页面数、分组数、版本号与代码一致，
 *      防止再出现「页面写 236 条 / 34 个、代码已是 240 条 / 35 个」这种过期数字。
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const norm = (v) => String(v).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** 解析一段 CSS 里的自定义属性声明 */
function parseVars(block) {
  const out = {};
  for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    out[m[1]] = m[2].replace(/\/\*[\s\S]*?\*\//g, '').trim();
  }
  return out;
}
/** 在同一个变量表内递归解析 var(--x)（最多 6 层，避免循环） */
function resolveVars(vars, name) {
  let value = vars[name];
  for (let i = 0; i < 6 && typeof value === 'string'; i += 1) {
    const m = value.match(/^var\((--[a-z0-9-]+)\)$/i);
    if (!m) break;
    value = vars[m[1]];
  }
  return typeof value === 'string' ? norm(value) : '';
}
function cssBlockAfter(source, startMarker) {
  const i = source.indexOf(startMarker);
  if (i < 0) return '';
  const open = source.indexOf('{', i);
  let depth = 0;
  for (let j = open; j < source.length; j += 1) {
    if (source[j] === '{') depth += 1;
    else if (source[j] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, j);
    }
  }
  return '';
}

console.log('\n[1] DESIGN.md 契约');
const designPath = join(ROOT, 'DESIGN.md');
check('根目录存在 DESIGN.md', existsSync(designPath));
if (existsSync(designPath)) {
  const design = read('DESIGN.md');
  check('DESIGN.md 已实例化（无 {{占位符}}）', !/\{\{|\}\}/.test(design));
  const sections = [
    '## 0. 文档信息', '## 1. 设计原则', '## 2. 设计 Token', '## 3. 布局与栅格',
    '## 4. 响应式与设备矩阵', '## 5. 组件规范', '## 6. 页面模板', '## 7. 状态与数据',
    '## 8. 文案与术语', '## 9. 可访问性', '## 10. 动效', '## 11. 主题',
    '## 12. 图标与图片', '## 13. 工程质量', '## 14. 审查与验收', '## 15. 交付与文档',
    '## 16. 例外登记', '## 17. 变更记录',
  ];
  const missing = sections.filter((s) => !design.includes(s));
  check(`DESIGN.md 覆盖 §0–§17 全部章节（${sections.length} 节）`, missing.length === 0, missing.join(' / '));
  check('DESIGN.md 声明 token 单一来源为 apps/web/src/tokens.css', design.includes('apps/web/src/tokens.css'));
}

console.log('\n[2] tokens.css 单一来源');
const tokensPath = join(ROOT, 'apps/web/src/tokens.css');
check('存在 apps/web/src/tokens.css', existsSync(tokensPath));
if (existsSync(tokensPath)) {
  const tokensCss = read('apps/web/src/tokens.css');
  const darkRule = /\nhtml\[data-theme='dark'\]\s*\{/.exec(tokensCss);
  const darkAt = darkRule ? darkRule.index : -1;
  const lightVars = parseVars(darkAt > 0 ? tokensCss.slice(0, darkAt) : tokensCss);
  const darkVars = { ...lightVars, ...parseVars(darkAt > 0 ? tokensCss.slice(darkAt) : '') };
  const required = [
    '--color-bg', '--color-surface', '--color-surface-2', '--color-text', '--color-text-secondary',
    '--color-text-muted', '--color-border', '--color-border-strong', '--color-primary',
    '--color-primary-hover', '--color-primary-foreground', '--color-focus-ring', '--color-success',
    '--color-warning', '--color-danger', '--color-info',
    '--font-sans', '--text-xs', '--text-base', '--text-lg', '--text-2xl',
    '--leading-tight', '--leading-normal', '--font-weight-regular', '--font-weight-medium', '--font-weight-semibold',
    '--space-1', '--space-2', '--space-3', '--space-4', '--space-5', '--space-6', '--space-8', '--space-10', '--space-12', '--space-16',
    '--radius-sm', '--radius-md', '--radius-lg', '--radius-full', '--border-width',
    '--shadow-1', '--shadow-2', '--shadow-3', '--duration-fast', '--duration-base', '--duration-slow', '--ease-standard',
    '--z-base', '--z-sticky', '--z-dropdown', '--z-overlay', '--z-modal', '--z-toast', '--z-tooltip',
    '--touch-target',
  ];
  const missing = required.filter((t) => !(t in lightVars));
  check(`tokens.css 语义层 token 齐全（${required.length} 个）`, missing.length === 0, missing.join(' '));
  const darkOverrideCount = darkAt > 0 ? Object.keys(parseVars(tokensCss.slice(darkAt))).length : 0;
  check('tokens.css 提供深色主题映射（html[data-theme=dark] 覆盖 ≥10 个语义值）', darkAt > 0 && darkOverrideCount >= 10, `override=${darkOverrideCount}`);

  const stylesCss = read('apps/web/src/styles.css');
  check('styles.css 通过 @import 引用 tokens.css', /^@import\s+'\.\/tokens\.css';/m.test(stylesCss));
  check(
    'styles.css 不再重复定义颜色常量（--color-* / --app-bg 等只在 tokens.css）',
    !/^\s*--(?:color|app)-(?:bg|surface|ink|line|focus|brand)\s*:/m.test(stylesCss),
  );

  console.log('\n[3] tokens.css ↔ theme/tokens.ts 值一致');
  const ts = read('apps/web/src/theme/tokens.ts');
  const grab = (re) => (ts.match(re) ?? [, ''])[1];
  const brand = grab(/export const BRAND_PRIMARY = '([^']+)'/);
  const brandDark = grab(/export const BRAND_PRIMARY_DARK = '([^']+)'/);
  const lightBg = grab(/\blight: \{\s*\n\s*layout: '([^']+)'/);
  const darkBg = grab(/\bdark: \{\s*\n\s*layout: '([^']+)'/);
  const pairs = [
    ['浅色主色', brand, resolveVars(lightVars, '--color-primary')],
    ['深色主色', brandDark, resolveVars(darkVars, '--color-primary')],
    ['浅色页面底', lightBg, resolveVars(lightVars, '--color-bg')],
    ['深色页面底', darkBg, resolveVars(darkVars, '--color-bg')],
    ['浅色正文', grab(/text: '(#[0-9a-fA-F]{6})'/), resolveVars(lightVars, '--color-text')],
    ['浅色描边', grab(/border: '(rgba\(18, 18, 20, 0\.12\))'/), resolveVars(lightVars, '--color-border')],
    ['深色描边', grab(/border: '(rgba\(255, 255, 255, 0\.16\))'/), resolveVars(darkVars, '--color-border')],
  ];
  for (const [label, tsVal, cssVal] of pairs) {
    check(`${label}：tokens.ts 与 tokens.css 同值`, Boolean(tsVal) && norm(tsVal) === cssVal, `ts=${tsVal} css=${cssVal}`);
  }
  const fontsTs = read('apps/web/src/theme/fonts.ts');
  check('theme/fonts.ts 从 tokens.css 提取 --font-sans', /from '\.\.\/tokens\.css\?raw'/.test(fontsTs) && /--font-sans/.test(fontsTs));

  console.log('\n[4] 展示页结构、token 同步与触控');
  const html = read('docs/showcase/index.html');
  check('展示页 lang="zh-CN" 且含 viewport meta', /<html lang="zh-CN">/.test(html) && /name="viewport" content="width=device-width, initial-scale=1/.test(html));
  const h1 = html.match(/<h1[\s>]/g) ?? [];
  check('展示页只有唯一 <h1>', h1.length === 1, `实际 ${h1.length}`);
  check('展示页含跳过导航链接（.skip → #main）', /class="skip" href="#main"/.test(html) && /<main id="main">/.test(html));
  const imgs = html.match(/<img\b[^>]*>/g) ?? [];
  const noAlt = imgs.filter((tag) => !/\balt="[^"]+"/.test(tag));
  check(`展示页全部 <img> 带非空 alt（${imgs.length} 张）`, imgs.length > 0 && noAlt.length === 0, noAlt.join(' | ').slice(0, 120));
  check('展示页含 prefers-reduced-motion 降级', /@media\s*\(prefers-reduced-motion:\s*reduce\)/.test(html));
  check('展示页焦点环使用语义 token（--color-focus-ring）', /outline[^;]*var\(--color-focus-ring\)/.test(html));
  const showcaseRoot = cssBlockAfter(html, ':root{') || cssBlockAfter(html, ':root {');
  const scVars = parseVars(showcaseRoot);
  const scPairs = [
    ['--color-bg', '--color-bg'],
    ['--color-surface', '--color-surface'],
    ['--color-text', '--color-text'],
    ['--color-primary', '--color-primary'],
    ['--color-focus-ring', '--color-focus-ring'],
  ];
  for (const [sc, app] of scPairs) {
    const a = resolveVars(scVars, sc);
    const b = resolveVars(lightVars, app);
    check(`展示页 ${sc} 与 tokens.css 同值（${b}）`, Boolean(a) && a === b, `showcase=${a} app=${b}`);
  }
  check('展示页声明 44px 触控目标 token 并在控件中使用', /--touch-target:\s*44px/.test(showcaseRoot) && /min-height:\s*var\(--touch-target\)/.test(html));
  check('展示页主按钮触控高度引用 --touch-target', /\.btn\{[^}]*min-height:\s*var\(--touch-target\)/.test(html.replace(/\s*\n\s*/g, '')));

  console.log('\n[5] 数字对账（README / 展示页 ↔ 代码）');
  const version = read('VERSION').trim();
  const manifest = read('apps/api/src/agent/manifest.ts');
  const ops = (manifest.match(/\{\s*m:\s*'(?:GET|POST|PUT|PATCH|DELETE)',/g) ?? []).length;
  const groups = (manifest.match(/^\s{4}id:\s*'[^']+'/gm) ?? []).length;
  const pages = readdirSync(join(ROOT, 'apps/web/src/pages')).filter((f) => f.endsWith('.tsx')).length;
  const readme = read('README.md');
  check(`README 版本号 = VERSION（${version}）`, readme.includes(`当前版本：**${version}**`));
  check(`README 页面数 = apps/web/src/pages（${pages} 个）`, readme.includes(`${pages} 个页面组件`), 'README 页面组件数过期');
  check(`README 操作数 = 清单（${ops} 条 / ${groups} 组）`, readme.includes(`${groups} 个分组、${ops} 条操作`), 'README 操作数过期');
  check(`展示页版本 v${version}`, html.includes(`v${version}`), '展示页版本号过期');
  check(`展示页操作数 = ${ops} 条`, html.includes(`${ops} 条`) && !/>\s*236\s*条/.test(html), '展示页操作数过期');
  check(`展示页页面数 = ${pages} 个`, html.includes(`${pages} 个`) && !/>\s*34\s*个/.test(html), '展示页页面数过期');
  check(`展示页分组数 = ${groups} 组`, html.includes(`${groups} 组`), '展示页分组数过期');
  const docsIndex = read('docs/README.md');
  check(`docs/README.md 版本 = ${version}`, docsIndex.includes(`当前版本：**${version}**`));
}


console.log('\n[6] 页面与组件无裸色值、无散落字号、单一界面图标族（1.8.5）');
{
  const srcRoot = join(ROOT, 'apps/web/src');
  const deliverable = new Set([
    'PlanSlide.tsx', 'PlanSlideStack.tsx', 'QuoteDocument.tsx', 'PlanShareView.tsx',
    'QuoteShareView.tsx', 'PlanPrintView.tsx', 'PlanInteractiveViewer.tsx', 'PlanDemoEditor.tsx',
  ]);
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p) : (e.name.endsWith('.tsx') ? [p] : []);
  });
  const uiFiles = [...walk(join(srcRoot, 'pages')), ...walk(join(srcRoot, 'components'))];
  const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  const withColor = [];
  for (const f of uiFiles) {
    const code = stripComments(readFileSync(f, 'utf8'));
    if (/#[0-9a-fA-F]{3,8}\b/.test(code) || /rgba\(/.test(code)) withColor.push(f.replace(ROOT + '/', ''));
  }
  check(`页面与组件（${uiFiles.length} 个）无 hex / rgba 字面颜色（全部引用 token）`, withColor.length === 0, withColor.join(' | '));

  const badFont = [];
  for (const f of uiFiles) {
    if (deliverable.has(f.split('/').pop())) continue;
    const lines = stripComments(readFileSync(f, 'utf8')).split('\n');
    lines.forEach((line, idx) => {
      if (/Outlined|Filled|\.icon\b|Icon\b/.test(line)) return;
      for (const m of line.matchAll(/fontSize:\s*(\d+(?:\.\d+)?)/g)) {
        if (!['12', '14', '16', '24'].includes(m[1])) badFont.push(`${f.split('/').pop()}:${idx + 1}=${m[1]}`);
      }
    });
  }
  check('非交付模板组件的文字字号全部落在 12/14/16/24 四档', badFont.length === 0, badFont.slice(0, 8).join(' '));

  const lucideInUi = uiFiles.filter((f) => /from\s+['"]lucide['"]/.test(readFileSync(f, 'utf8')));
  check('页面与组件不从 lucide 引图标（界面图标统一 @ant-design/icons）', lucideInUi.length === 0, lucideInUi.join(' '));

  if (existsSync(designPath)) {
    const design = read('DESIGN.md');
    const sec16 = design.slice(design.indexOf('## 16. 例外登记'), design.indexOf('## 17. 变更记录'));
    check('DESIGN.md §16 无未闭环的例外项', !/\|\s*EX-\d+/.test(sec16) && sec16.includes('当前无登记的例外'));
  }
}

console.log(`\n通过 ${passed} 项，失败 ${failed} 项`);
process.exit(failed > 0 ? 1 : 0);
