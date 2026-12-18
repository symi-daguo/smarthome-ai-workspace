/**
 * 单文件离线 HTML 的门禁（零新增依赖，Node 24 原生类型剥离）。
 *
 * 用**生产代码**（lib/planHtml.ts）生成导出件，逐条断言：
 * - 零外链（除 data:/blob: 外不允许任何请求）—— 客户 `file://` 双击就要能看
 * - 所有 `src` 都是 data:
 * - 区域 × 模式与按钮 / 图片层一一对应（少一个按钮，客户就少一个能点的模式）
 * - 恶意标题被转义（模型输出不能当标签执行）
 * - 不导出内部讲解稿 narration
 * - 体积 ≤ 8MB；超预算时按优先级丢图并留下说明，**页序一条不少**
 * - 视频不内联：保留封面与明确提示，不静默丢页
 *
 * 跑法：node apps/web/scripts/check-plan-html.mjs
 */
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

// 与 check-delivery-templates.mjs 同一套解析钩子：源码按 Vite 惯例写无扩展名相对导入
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && context.parentURL) {
      const base = new URL(specifier, context.parentURL);
      if (!/\.[cm]?[jt]sx?$/i.test(specifier)) {
        for (const ext of ['.ts', '.tsx']) {
          const candidate = new URL(base.href + ext);
          if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const { buildPlanHtml, escapeHtml, PLAN_HTML_BUDGET_BYTES } = await import('../src/lib/planHtml.ts');
const { PAGE_IMAGE, PLAN_THEMES, planTheme, resolvePageImage } = await import('../src/data/planThemes.ts');

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`PASS ${name}`); }
  else { fail += 1; console.log(`FAIL ${name}${detail ? ' —— ' + detail : ''}`); }
};

/** 1×1 PNG（合法 data URL；离线件只校验前缀与体积，不渲染） */
const TINY = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const page = (type, extra = {}) => ({
  type, heading: `${type} 页`, subtitle: '', body: '正文', bullets: [], narration: '', ...extra,
});

const pages = [
  page('cover', { heading: '<img src=x onerror=alert(1)>' }),
  page('layout'),
  page('scene', { subtitle: '客厅', heading: '<script>alert(1)</script>' }),
  page('budget'),
];

const imageMap = (value) => {
  const out = {};
  for (const p of pages) {
    const src = resolvePageImage(p);
    if (src) out[src] = value;
  }
  return out;
};

const demo = {
  baseDataUrl: TINY,
  zones: [
    {
      name: '主卧',
      rect: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 },
      modes: [
        { name: '睡眠模式', imageDataUrl: TINY, lighting: { brightness: 12, colorTemp: 2700 } },
        { name: '明亮模式', lighting: { brightness: 120 } },
      ],
    },
    {
      name: '客厅',
      rect: { x: 0.5, y: 0.1, w: 0.4, h: 0.4 },
      modes: [{ name: '观影模式', imageDataUrl: TINY, lighting: { brightness: 25 } }],
    },
  ],
};

const NARRATION_MARK = '内部讲解稿唯一标记-不要出现在离线件里';
const pagesWithNarration = pages.map((p) => ({ ...p, narration: NARRATION_MARK }));

const result = buildPlanHtml({
  title: '主卧互动演示方案',
  store: '示例门店',
  customer: '张先生',
  pages: pagesWithNarration,
  images: imageMap(TINY),
  demo,
});
const html = result.html;

// —— 1. 零外部请求 ——
const externalUrls = html.match(/https?:\/\//gi) ?? [];
check('离线件不含任何 http(s) 地址（外链计数 0）', externalUrls.length === 0, `发现 ${externalUrls.length} 处`);
check('CSS 里没有 url(http…) 外链', !/url\(\s*['"]?https?:/i.test(html));
const srcs = [...html.matchAll(/\ssrc="([^"]*)"/g)].map((m) => m[1]);
check('所有 src 都是 data:（没有相对路径与外链图）', srcs.length > 0 && srcs.every((s) => s.startsWith('data:')), `${srcs.length} 个 src`);
check('带 CSP 元信息（default-src none，兜底禁止外部资源）', /Content-Security-Policy" content="default-src 'none'/.test(html));

// —— 2. 区域 × 模式与按钮 / 图片层一一对应 ——
// 计数只数**标记本身**（class），不数脚本里的选择器字符串 —— 否则提取口径会把
// 「JS 里提到 data-demo-btn=」也算成按钮，闸门就永远对不上（正是它要防的那类错）。
const zoneCount = (html.match(/class="hotspot"/g) ?? []).length;
const btnCount = (html.match(/class="mode-btn"/g) ?? []).length;
const imgLayerCount = (html.match(/<img class="demo-layer"/g) ?? []).length;
const divLayerCount = (html.match(/<div class="demo-layer"/g) ?? []).length;
const layerCount = imgLayerCount + divLayerCount;
const expectZones = demo.zones.length;
const expectModes = demo.zones.reduce((n, z) => n + z.modes.length, 0);
const expectImgModes = demo.zones.reduce((n, z) => n + z.modes.filter((m) => m.imageDataUrl).length, 0);
check(`区域热区数 = 配置的区域数（${expectZones}）`, zoneCount === expectZones, `实测 ${zoneCount}`);
check(`模式按钮数 = 区域 × 模式的条目数（${expectModes}）`, btnCount === expectModes, `实测 ${btnCount}`);
check(`模式图片层数 = 模式条目数（${expectModes}，无图的模式用底图裁切层）`, layerCount === expectModes, `实测 ${layerCount}`);
check(`带替身图的模式渲染成图片层（${expectImgModes} 个）`, imgLayerCount === expectImgModes, `实测 ${imgLayerCount}`);
check('没有替身图的模式用底图裁切层（不会点了没反应）', divLayerCount === expectModes - expectImgModes, `实测 ${divLayerCount}`);
check('模式按钮都带 aria-pressed', (html.match(/data-demo-btn="[^"]+" aria-pressed=/g) ?? []).length === expectModes);
check('触控目标 ≥44px（按钮内联 min-width/min-height）', (html.match(/min-width:44px;min-height:44px/g) ?? []).length >= expectModes + expectZones);

// —— 3. 转义与讲解稿 ——
check('恶意标题被转义（&lt;img 而不是真标签）', html.includes('&lt;img src=x onerror=alert(1)&gt;') && !html.includes('<img src=x'));
check('脚本标题被转义（不出现可执行 <script>alert）', !html.includes('<script>alert(1)</script>') && html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
check('不导出内部讲解稿 narration', !html.includes(NARRATION_MARK));
check('escapeHtml 自身可证伪', escapeHtml('<script>alert(1)</script>') === '&lt;script&gt;alert(1)&lt;/script&gt;');

// —— 4. 体积预算 ——
const bytes = Buffer.byteLength(html, 'utf8');
check('返回的字节数与真实 UTF-8 长度一致', result.bytes === bytes, `${result.bytes} vs ${bytes}`);
check('默认预算 8MB 且未超限', PLAN_HTML_BUDGET_BYTES === 8 * 1024 * 1024 && bytes <= PLAN_HTML_BUDGET_BYTES, `${(bytes / 1024).toFixed(1)}KB`);
check('页序完整（4 页都在，演示页另算）', (html.match(/data-page-index="/g) ?? []).length === pages.length);
check('演示页插在 layout 之后（可与交付页序对齐）', html.indexOf('data-demo-slide') > html.indexOf('data-page-index="1"') && html.indexOf('data-demo-slide') < html.indexOf('data-page-index="2"'));

// —— 5. 超预算降级：丢图但不丢页，并且说清楚 ——
const BIG = 'data:image/jpeg;base64,' + 'A'.repeat(200 * 1024);
const tight = buildPlanHtml({
  title: '超预算验证',
  pages,
  images: imageMap(BIG),
  demo: {
    baseDataUrl: BIG,
    zones: [{ name: '主卧', rect: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 }, modes: [{ name: '睡眠模式', imageDataUrl: BIG, lighting: { brightness: 12 } }] }],
  },
  videos: [{ title: '客厅实拍', coverDataUrl: BIG }],
  budgetBytes: 300 * 1024,
});
check('超预算时体积被压回预算附近（≤ 预算 + 提示文案余量）', tight.bytes <= 340 * 1024, `${(tight.bytes / 1024).toFixed(1)}KB`);
check('超预算时明确提示省略了哪些图（不静默）', tight.notices.some((n) => n.includes('体积超过')), tight.notices.join(' / '));
check('超预算时页数一条不少', (tight.html.match(/data-page-index="/g) ?? []).length === pages.length);
check('超预算时文字仍在（标题/要点没被裁掉）', tight.html.includes('layout 页') && tight.html.includes('budget 页'));

// —— 6. 视频不内联：封面 + 说明 ——
const withVideo = buildPlanHtml({
  title: '视频验证',
  pages,
  images: imageMap(TINY),
  videos: [{ title: '客厅实拍', coverDataUrl: TINY }],
});
check('视频不内联（不出现 <video 标签）', !/<video\b/i.test(withVideo.html));
check('视频保留封面与标题', withVideo.html.includes('data-video-slide="1"') && withVideo.html.includes('客厅实拍'));
check('视频给出了「未内联」的明确说明', withVideo.html.includes('视频未内联'));

// —— 7. 无演示数据时退回普通页序（分享页静态行为） ——
const noDemo = buildPlanHtml({ title: '无演示', pages, images: imageMap(TINY) });
check('没有演示数据时不生成演示页', !noDemo.html.includes('data-demo-slide'));
check('没有演示数据时页数完整', (noDemo.html.match(/data-page-index="/g) ?? []).length === pages.length);

// 页型配图占位常量存在（保证 imageMap 真的取到了 URL，而不是空跑）
check('页型配图常量可被离线件使用（cover 有兜底图）', Boolean(PAGE_IMAGE.cover) && Object.keys(imageMap(TINY)).length > 0);

// —— 8. 户型页：合成图 + 编号清单（1.7.15） ——
// 改前离线件的户型页一张图都没有：客户单独收到这份文件时，
// 「每一台设备装在哪」那页只剩一段文字，等于交付件缺了最关键的一张图。
const fpPage = { type: 'floorplan', heading: '户型与设备点位', subtitle: '', body: '以您家的实际户型为底图。', bullets: [], narration: '' };
const qPage = { type: 'quote', heading: '设备清单与报价', subtitle: '第 1 / 1 页 · 共 2 种设备 · 3 台', body: '下表是本方案实际选用的设备。', bullets: [], narration: '', quote: '每一台设备都对得上号' };
const qsum = {
  items: [
    { name: '智能门锁', category: 'lock', qty: 1, unitPrice: 2980, subtotal: 2980 },
    { name: '筒灯', category: 'light', qty: 2, unitPrice: 180, subtotal: 360 },
  ],
  total: 3340, deviceCount: 3, kindCount: 2, installRate: 20, installFee: 668, grandTotal: 4008,
};
const catLabel = (k) => (k === 'lock' ? '智能门锁' : k === 'light' ? '灯光' : k);
const fpInput = {
  mainDataUrl: TINY,
  mainLabel: '客户户型 · 设备点位图',
  points: [
    { name: '客厅筒灯一', category: 'light', room: '客厅' },
    { name: '入户门锁', category: 'lock' },
  ],
  numbered: true,
};
const rich = buildPlanHtml({
  title: '户型与报价验证',
  pages: [...pages, fpPage, qPage],
  images: imageMap(TINY),
  style: 'C',
  floorplan: fpInput,
  quote: qsum,
  categoryLabel: catLabel,
});
const richHtml = rich.html;
check('户型页内联了合成图（data URL，不是外链）', (richHtml.match(/data-floorplan-img/g) ?? []).length === 1);
check('户型页图注与图上内容一致', richHtml.includes('客户户型 · 设备点位图'));
check('户型页列编号清单（2 台设备 2 条）', (richHtml.match(/<li><b>/g) ?? []).length === 2, String((richHtml.match(/<li><b>/g) ?? []).length));
check('户型页编号清单带房间与品类', richHtml.includes('客厅') && richHtml.includes('智能门锁'));
check('户型页清单不丢设备（按点位全量转页，最多 9 条/页）', !richHtml.includes('续下页 · 还有'));

// —— 9. 报价页：明细表 + 合计（1.7.15） ——
// 改前报价页只有标题 + 一张餐桌照 —— 客户拿到的文件里没有「买了哪几台、各多少钱」。
const bodyRows = richHtml.slice(richHtml.indexOf('<table class="quote">'), richHtml.indexOf('</table>'));
check('报价页有明细表（2 行数据 + 1 行表头）', (bodyRows.match(/<tr>/g) ?? []).length === 3, String((bodyRows.match(/<tr>/g) ?? []).length));
check('报价表头与预览/PPTX 同列次序', ['序号', '设备名称', '品类', '数量', '参考单价', '小计'].every((h) => bodyRows.includes(h)));
check('报价明细合计正确（2,980 + 360）', bodyRows.includes('¥2,980') && bodyRows.includes('¥360'));
check('报价页给整包合计与安装调试（¥4,008 / 20%）', richHtml.includes('¥4,008') && richHtml.includes('安装调试 20%'));
check('没有报价数据时给出明确说明（不是空表）', buildPlanHtml({ title: '无报价', pages: [qPage], quote: null }).html.includes('本套方案未产生设备报价'));

// 户型图没内联时要说清楚（客户拿到的是「没有户型图」的文件，不能静默）
const noFpImg = buildPlanHtml({ title: '缺图', pages: [fpPage], floorplan: { ...fpInput, mainDataUrl: null } });
check('户型图缺失时写入交付说明', noFpImg.notices.some((n) => n.includes('户型页配图未能内联')), noFpImg.notices.join(' / '));
check('户型图缺失时页面仍在（页数不少）', (noFpImg.html.match(/data-page-index="/g) ?? []).length === 1);

// —— 10. 主题：11 套风格的导出色必须互不相同（1.7.15） ——
// 改前 6 个色值写死在样式里，A~K 导出的文件逐字相同。
const accentOf = (style) => {
  const html = buildPlanHtml({ title: 't', pages: [page('cover')], style }).html;
  return (/--accent:([^;]+);/.exec(html) ?? [])[1] ?? '';
};
const accents = PLAN_THEMES.map((t) => accentOf(t.key));
check('11 套主题都注入了强调色', accents.every(Boolean), accents.join(','));
check('11 套主题的强调色互不相同', new Set(accents).size === PLAN_THEMES.length, `${new Set(accents).size} / ${PLAN_THEMES.length}`);
check('离线件不再写死暖咖色（#B07A4A 只出现在主题变量里）',
  (buildPlanHtml({ title: 't', pages: [page('cover')], style: 'E' }).html.match(/#B07A4A/gi) ?? []).length === 0);
const darkHtml = buildPlanHtml({ title: 't', pages: [page('cover')], style: 'I' }).html;
const lightHtml = buildPlanHtml({ title: 't', pages: [page('cover')], style: 'A' }).html;
check('深色主题页面底色与浅色主题不同（不是白底压深字）', planTheme('I').dark && darkHtml.includes(`--bg:${planTheme('I').bg};`) && lightHtml.includes(`--bg:${planTheme('A').bg};`));
check('强调色上的文字色按主题明暗翻转', darkHtml.includes(`--on-accent:${planTheme('I').bg}`) && lightHtml.includes('--on-accent:#ffffff'));
check('未传 style 时回落 A 套主题（老调用方行为不变）', accentOf(null) === planTheme('A').accent, accentOf(null));

console.log(`\n小计: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
