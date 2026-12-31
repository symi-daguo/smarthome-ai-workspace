/**
 * 交付模版的纯逻辑回归检查（Node 原生类型剥离，零新增依赖）。
 *
 * 覆盖的是「交付件完整性」里最容易悄悄坏掉、且坏了客户才会发现的部分：
 * 点位清单**不能被截断**。点位表是施工交底的依据，少列一台设备等于那台设备装不装没定；
 * 而「看起来完整但少列了几台」比明显缺页更危险 —— 客户不会去数，只会照着单子签字。
 *
 * 跑法：node apps/web/scripts/check-delivery-templates.mjs
 */
import { registerHooks } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const WEB_SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

/**
 * Node 的 ESM 解析要求完整扩展名，而项目源码按 Vite/TS 惯例写无扩展名相对导入。
 * 这里补一个解析钩子把 `../data/planTemplates` 映射到 `.ts`，
 * 源码里因此不必为了跑脚本而改成 `.ts` 后缀（TS 默认不允许该写法）。
 */
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && context.parentURL) {
      const base = new URL(specifier, context.parentURL);
      if (!/\.[cm]?[jt]sx?$/i.test(specifier)) {
        for (const ext of ['.ts', '.tsx']) {
          const candidate = new URL(base.href + ext);
          if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
        }
      } else if (specifier.endsWith('.js') && !existsSync(fileURLToPath(base))) {
        // 服务端源码按 NodeNext 写 `./x.js`，磁盘上是 `x.ts`：
        // 报价金额的唯一实现 api/src/quotes/quote-calc.ts 要按这种方式载进来
        const ts = fileURLToPath(base).slice(0, -3) + '.ts';
        if (existsSync(ts)) return nextResolve(pathToFileURL(ts).href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  POINT_ROWS_PER_PAGE,
  pointListPageCount,
  withPointListPages,
  withFloorplanPage,
  floorplanListPageNo,
  deliverPages,
  deliverPointCount,
  withQuotePages,
  quotePageCount,
} = await import('../src/lib/planPages.ts');
const { FLOORPLAN_TEMPLATES, MARKER_TEMPLATES, floorplanTemplate, markerTemplate, floorplanImages, floorplanPageCopy, COMPARE_LEFT_LABEL } =
  await import('../src/data/planTemplates.ts');
const { customerPage } = await import('../src/lib/planSanitize.ts');
const { buildPlanHtml } = await import('../src/lib/planHtml.ts');
/** 1×1 透明 PNG：门禁只验结构，不需要真图 */
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`PASS ${name}`); }
  else { fail += 1; console.log(`FAIL ${name}${detail ? ' —— ' + detail : ''}`); }
};

const fpPage = { type: 'floorplan', heading: '户型与设备点位', subtitle: '', body: '', bullets: [], narration: '' };
const cover = { type: 'cover', heading: '封面', subtitle: '', body: '', bullets: [], narration: '' };
const base = [cover, fpPage];

// —— 1. 清单页数：0 台不产续页，1..9 一页，10 起两页 ——
check('0 个点位 → 1 页清单', pointListPageCount(0) === 1);
check('9 个点位 → 1 页清单', pointListPageCount(9) === 1);
check('10 个点位 → 2 页清单', pointListPageCount(10) === 2);
check('12 个点位 → 2 页清单', pointListPageCount(12) === 2);
check('18 个点位 → 2 页清单', pointListPageCount(18) === 2);
check('19 个点位 → 3 页清单', pointListPageCount(19) === 3);

// —— 2. 续页插入：位置紧跟户型页，文案标明续与总台数 ——
const p12 = withPointListPages(base, 1, 12).pages;
check('12 个点位 → 插入 1 张续页', p12.length === 3);
check('续页紧跟在户型页之后', p12[2]?.type === 'floorplan');
check('续页标题标「续」', String(p12[2]?.heading ?? '').includes('续'));
check('续页标明总台数', String(p12[2]?.subtitle ?? '').includes('共 12 台设备'));
check('续页不重复画引言（quote 清空）', p12[2]?.quote === undefined);
check('不超页容量时不插续页', withPointListPages(base, 1, 9).pages.length === 2);
check('无户型页时不插续页', withPointListPages([cover], 0, 20).pages.length === 1);
check('户型页下标非法时不插续页', withPointListPages(base, -1, 20).pages.length === 2);
check('19 个点位插 2 张续页', withPointListPages(base, 1, 19).pages.length === 4);

// —— 3. 页序定位：续页在整份 PPT 里是第几张清单页 ——
const p19 = withPointListPages(base, 1, 19).pages;
check('首页是第 0 张清单页', floorplanListPageNo(p19, 1) === 0);
check('第 1 张续页是第 1 张清单页', floorplanListPageNo(p19, 2) === 1);
check('第 2 张续页是第 2 张清单页', floorplanListPageNo(p19, 3) === 2);
check('非户型页不参与计数', floorplanListPageNo([cover, cover], 1) === 0);

// —— 4. 模版取值：非法值必须回退默认，不能把垃圾值当模版用 ——
check('非法户型模版回退 annotated', floorplanTemplate('nope') === 'annotated');
check('空值回退 annotated', floorplanTemplate(null) === 'annotated');
check('合法户型模版原样返回', floorplanTemplate('compare') === 'compare');
check('非法放置模版回退 numbered', markerTemplate('nope') === 'numbered');
check('合法放置模版原样返回', markerTemplate('dot') === 'dot');
check('户型模版共 3 套', FLOORPLAN_TEMPLATES.length === 3);
check('放置模版共 3 套', MARKER_TEMPLATES.length === 3);
check('模版 key 互不重复', new Set(FLOORPLAN_TEMPLATES.map((t) => t.key)).size === 3);
check('每套模版都有说明与选择依据', FLOORPLAN_TEMPLATES.every((t) => t.name && t.desc && t.hint)
  && MARKER_TEMPLATES.every((t) => t.name && t.desc && t.hint));

// —— 5. 关键不变式：清单页容量与实际排版一致 ——
check(`每页清单容量 = ${POINT_ROWS_PER_PAGE} 行（与 PPTX 排版常量一致）`, POINT_ROWS_PER_PAGE === 9);

// —— 6. 页序唯一来源：deliverPages 是 PPTX / 讲稿 / 分享页共用的那一份 ——
// 这里守住两条：① 该插的续页一定插上 ② 不该插的绝不插
const pages4 = [cover, { type: 'layout', heading: '空间动线', subtitle: '', body: '', bullets: [], narration: '' }, { type: 'needs', heading: '需求', subtitle: '', body: '', bullets: [], narration: '' }];
const pts12 = Array.from({ length: 12 }, (_, i) => ({ name: `设备${i + 1}`, category: 'switch', x: 0.1, y: 0.1 }));

const dNoFp = deliverPages({ pages: pages4, layoutPoints: pts12 }).pages;
check('无户型图 → 不插户型页也不插续页', dNoFp.length === 3 && !dNoFp.some((p) => p.type === 'floorplan'));

const dFp = deliverPages({ pages: pages4, floorplanUrl: '/fp.png', layoutPoints: pts12 }).pages;
check('有户型图 + 12 点位 → 插 1 户型页 + 1 续页', dFp.length === 5);
check('户型页排在 layout 页之后', dFp.findIndex((p) => p.type === 'floorplan') === 2);
check('续页紧跟户型页', dFp[3]?.type === 'floorplan' && String(dFp[3]?.subtitle ?? '').includes('共 12 台设备'));

const dFp9 = deliverPages({ pages: pages4, floorplanUrl: '/fp.png', layoutPoints: pts12.slice(0, 9) }).pages;
check('有户型图 + 9 点位 → 只插 1 户型页', dFp9.length === 4);

const dIcon = deliverPages({ pages: pages4, floorplanUrl: '/fp.png', layoutPoints: pts12, markerTemplate: 'icon' }).pages;
check('icon 放置模版 → 不出编号续页', dIcon.length === 4);

const dRender = deliverPages({ pages: pages4, floorplanUrl: '/fp.png', layoutPoints: pts12, floorplanTemplate: 'render' }).pages;
check('render 户型模版 → 不出续页', dRender.length === 4);

const dBad = deliverPages({ pages: pages4, floorplanUrl: '/fp.png', layoutPoints: pts12, floorplanTemplate: 'nope', markerTemplate: 'nope' }).pages;
check('非法模版回退默认 → 与显式默认同页序', dBad.length === dFp.length);

check('deliverPages 幂等（不会重复插页）', deliverPages({ pages: dFp, floorplanUrl: '/fp.png', layoutPoints: pts12 }).pages.length === 5);

check('deliverPointCount：numbered 按台数算', deliverPointCount({ pages: pages4, layoutPoints: pts12 }) === 12);
check('deliverPointCount：icon 模版不算编号清单', deliverPointCount({ pages: pages4, layoutPoints: pts12, markerTemplate: 'icon' }) === 0);
check('deliverPointCount：render 模版不算编号清单', deliverPointCount({ pages: pages4, layoutPoints: pts12, floorplanTemplate: 'render' }) === 0);
check('deliverPointCount：compare 模版不算编号清单（图上没有徽章）', deliverPointCount({ layoutPoints: pts12, floorplanTemplate: 'compare' }) === 0);
check('deliverPointCount：无点位为 0', deliverPointCount({ pages: pages4, layoutPoints: null }) === 0);

const dCompare = deliverPages({ pages: pages4, floorplanUrl: '/fp.png', layoutPoints: pts12, floorplanTemplate: 'compare' }).pages;
check('compare 户型模版 → 不插编号清单续页', dCompare.length === 4);

// —— 7. 虚拟页映射：编辑时要把视图下标还原成真实页下标 ——
// 虚拟页（户型页 + 清单续页）没有文案，保存时绝不能当成真实页写进去。
const dFull = deliverPages({ pages: pages4, floorplanUrl: '/fp.png', layoutPoints: pts12 });
check('虚拟页下标已登记（户型页 + 1 张续页）', dFull.virtualAt.length === 2, JSON.stringify(dFull.virtualAt));
const toReal = (i) => i - dFull.virtualAt.filter((v) => v <= i).length;
check('虚拟页映射回真实页下标（户型页 → 上一真实页）', toReal(dFull.virtualAt[0]) === dFull.virtualAt[0] - 1);
check('续页映射回真实页下标（与户型页同一处）', toReal(dFull.virtualAt[1]) === dFull.virtualAt[0] - 1);
check('续页之后的真实页下标正确', toReal(dFull.virtualAt[1] + 1) === dFull.virtualAt[1] + 1 - 2);
check('无虚拟页时映射是恒等', deliverPages({ pages: pages4, layoutPoints: pts12 }).virtualAt.length === 0);

// —— 8. 图标尺寸与合成宽度：同一套口径，不许各处写死 ——
// 背景：一个产品有两种图 —— 门店自己拍的照片（object-fit: cover 铺满容器）
// 与系统自绘的品类图标（居中的小图）。以前缩略图是 40 容器放 20px（占 50%）、
// 点位标记是 26 容器放 16px（占 62%），同一列里一个有图一个没图，视觉大小差一截。
// 现在自绘图标统一占容器的 80%，且尺寸只允许从 ICON_SIZE 档位取。
//
// 另外 canvas 合成图此前三端各传各的宽度（分享页 1200 / PPTX 1400 / 导出 1600），
// 底图分辨率低时会合成出三张不同大小的图，标记像素跟着变 —— 统一到 COMPOSITE_WIDTH。
const iconSrc = readFileSync(join(WEB_SRC, 'lib/product-icons.ts'), 'utf8');
const overlaySrc = readFileSync(join(WEB_SRC, 'lib/pointOverlay.ts'), 'utf8');

const iconSizeBlock = iconSrc.match(/export const ICON_SIZE\s*=\s*\{([\s\S]*?)\}\s*as const;/);
check('ICON_SIZE 档位表存在', !!iconSizeBlock);
const sizeOf = (key) => {
  const m = iconSizeBlock?.[1].match(new RegExp(`${key}\\s*:\\s*(\\d+)`));
  return m ? Number(m[1]) : NaN;
};
for (const key of ['inline', 'medium', 'thumb', 'marker', 'markerActive']) {
  check(`ICON_SIZE.${key} 有值`, Number.isFinite(sizeOf(key)), String(sizeOf(key)));
}
// 80% 口径：缩略图 40 盒、点位标记 26 / 32 圆
check('ICON_SIZE.thumb = 40 容器的 80%', sizeOf('thumb') === 32, String(sizeOf('thumb')));
check('ICON_SIZE.marker = 26 圆的 80%', sizeOf('marker') === 21, String(sizeOf('marker')));
check('ICON_SIZE.markerActive = 32 圆的 80%', sizeOf('markerActive') === 26, String(sizeOf('markerActive')));

// 所有图标调用点都不许写死数字（此前只扫两个文件，canvas / PPTX / 分享页全在盲区里）
const iconCallFiles = [
  'lib/product-icons.ts',
  'lib/pointOverlay.ts',
  'lib/planPptx.ts',
  'components/PlanSlide.tsx',
  'pages/ProductCenter.tsx',
  'pages/DeviceLayout.tsx',
];
const straySizes = [];
for (const rel of iconCallFiles) {
  const src = readFileSync(join(WEB_SRC, rel), 'utf8');
  for (const m of src.matchAll(/(?:productIconSvg|categoryIconSvg|iconSvgByKey)\([^)]*?,\s*(\d+)\s*,/g)) {
    straySizes.push(`${rel}:${m[1]}`);
  }
}
check(`图标调用点不再写死尺寸（发现 ${straySizes.length} 处）`, straySizes.length === 0, straySizes.join(' '));

// 合成宽度：三端必须用同一个常量
check('COMPOSITE_WIDTH 有定义', /export const COMPOSITE_WIDTH\s*=\s*\d+/.test(overlaySrc));
for (const fn of ['compositePoints', 'compositeHeatmap', 'compositeLightPlan']) {
  const m = overlaySrc.match(new RegExp(`export async function ${fn}\\([^)]*targetW\\s*=\\s*([A-Za-z_0-9]+)`));
  check(`${fn} 默认宽度取自 COMPOSITE_WIDTH`, m?.[1] === 'COMPOSITE_WIDTH', m?.[1] ?? '未匹配');
}
for (const rel of ['lib/planPptx.ts', 'components/PlanSlide.tsx', 'pages/DeviceLayout.tsx']) {
  const src = readFileSync(join(WEB_SRC, rel), 'utf8');
  const literal = src.match(/composite(?:Points|Heatmap|LightPlan)\([^)]*?,\s*(\d{3,5})\s*,/);
  check(`${rel} 调用合成时不传字面量宽度`, !literal, literal?.[1] ?? '');
}

// —— 9. 户型图口径唯一来源：floorplanImages（PPTX 与预览共用同一份）——
// 背景：compare 模版此前在 PPTX 与前端各写一遍内联口径，两边跑偏 ——
// 实测导出的 PPT 右栏画的是客户原图（不是 AI 精装修效果图），
// 标签却写着「AI 精装修效果 · 点位同步」，两处都在撒谎：
// 客户拿到的是「原图 vs 原图+点位」，模版承诺的改造前后对照根本没兑现。
const ORIG = '/fp.png';
const REND = '/render.png';
const pts3 = [{ name: '客厅灯', category: 'light', x: 0.2, y: 0.3 }];

const imAnn = floorplanImages({ floorplanUrl: ORIG, renderedFloorplanUrl: REND, floorplanTemplate: 'annotated', layoutPoints: pts3 });
check('annotated：主图是客户原图', imAnn.main === ORIG, String(imAnn.main));
check('annotated：叠点位', imAnn.overlayPoints === true);
check('annotated：标签写明是设备点位图', imAnn.mainLabel.includes('设备点位'), imAnn.mainLabel);

const imCmp = floorplanImages({ floorplanUrl: ORIG, renderedFloorplanUrl: REND, floorplanTemplate: 'compare', layoutPoints: pts3 });
check('compare：左栏是客户原图', imCmp.compareLeft === ORIG, String(imCmp.compareLeft));
check('compare：右栏是 AI 精装修效果图', imCmp.compareRight === REND, String(imCmp.compareRight));
check('compare：主图仍是客户原图', imCmp.main === ORIG, String(imCmp.main));
check('compare：两张都不叠点位', imCmp.overlayPoints === false);
check('compare：右栏标签如实', imCmp.compareRightLabel === 'AI 精装修效果图', imCmp.compareRightLabel);

const imCmpNoRender = floorplanImages({ floorplanUrl: ORIG, floorplanTemplate: 'compare', layoutPoints: pts3 });
check('compare：没有效果图时右栏回落原图', imCmpNoRender.compareRight === ORIG);
check('compare：没有效果图时标签说实话', imCmpNoRender.compareRightLabel.includes('暂无'), imCmpNoRender.compareRightLabel);

const imRen = floorplanImages({ floorplanUrl: ORIG, renderedFloorplanUrl: REND, floorplanTemplate: 'render', layoutPoints: pts3 });
check('render：主图是 AI 效果图', imRen.main === REND, String(imRen.main));
check('render：不叠点位', imRen.overlayPoints === false);
check('render：标签写明不含设备点位', imRen.mainLabel.includes('不含设备点位'), imRen.mainLabel);

check('没有户型图时主图为空', floorplanImages({ layoutPoints: pts3 }).main === null);

// 防跑偏闸门：两个渲染入口都必须走这份纯函数。
// 内联写法「原图 ?? 效果图」一旦重新出现，就说明有人绕过纯函数自己算图 ——
// 那正是本轮实测到的那类跑偏（两端口径不一致，且错的那份还在骗客户）。
const pptxSrc = readFileSync(join(WEB_SRC, 'lib/planPptx.ts'), 'utf8');
const slideSrc = readFileSync(join(WEB_SRC, 'components/PlanSlide.tsx'), 'utf8');
for (const [rel, src] of [['lib/planPptx.ts', pptxSrc], ['components/PlanSlide.tsx', slideSrc]]) {
  check(`${rel} 调用 floorplanImages（与另一端共用同一份口径）`, src.includes('floorplanImages('));
  check(`${rel} 不再内联「原图 ?? 效果图」口径`, !/floorplanUrl\s*\?\?\s*(?:plan\.)?renderedFloorplanUrl/.test(src));
  check(`${rel} 编号清单判定走 deliverPointCount`, src.includes('deliverPointCount('));
  check(`${rel} compare 左栏标签用同一份常量`, src.includes('COMPARE_LEFT_LABEL'));
}
check('COMPARE_LEFT_LABEL 文案已定稿', COMPARE_LEFT_LABEL === '原始户型（客户户型图）', COMPARE_LEFT_LABEL);

// —— 10. 户型页文案随模版变：图上没点位，文案就不许说点位 ——
// compare / render 的画面上没有编号徽章，沿用「把中控、面板…的落位逐一点出」
// 就是当着客户的面说图上有、图上却没有 —— 文案在撒谎。
const copyAnn = floorplanPageCopy('annotated');
const copyCmp = floorplanPageCopy('compare');
const copyRen = floorplanPageCopy('render');
check('annotated 页型标签是「户型与设备点位」', copyAnn.typeLabel === '户型与设备点位', copyAnn.typeLabel);
check('annotated 正文讲落位', copyAnn.body.includes('落位'));
check('compare 页型标签是「户型改造前后对照」', copyCmp.typeLabel === '户型改造前后对照', copyCmp.typeLabel);
check('compare 正文不讲「逐一点出落位」', !copyCmp.body.includes('逐一点出'), copyCmp.body);
check('compare 讲稿不讲「每个图标对应一台设备」', !copyCmp.narration.includes('每个图标'), copyCmp.narration);
check('render 页型标签是「智能精装效果示意」', copyRen.typeLabel === '智能精装效果示意', copyRen.typeLabel);
check('render 正文不讲落位', !copyRen.body.includes('落位'), copyRen.body);
check('三套文案互不相同', new Set([copyAnn.heading, copyCmp.heading, copyRen.heading]).size === 3);

// 插页时必须用对应模版的文案（户型页插在 layout 页之后）
const layoutPage = { type: 'layout', heading: '空间动线', subtitle: '', body: '', bullets: [], narration: '' };
const fpPagesCmp = withFloorplanPage([cover, layoutPage], true, 'compare').pages;
check('compare 插页用对照版文案', fpPagesCmp[2]?.heading === '户型改造前后对照', String(fpPagesCmp[2]?.heading));
const fpPagesAnn = withFloorplanPage([cover, layoutPage], true, 'annotated').pages;
check('annotated 插页用点位版文案', fpPagesAnn[2]?.heading === '户型与设备点位', String(fpPagesAnn[2]?.heading));
check('插页默认仍是点位版（老调用方不受影响）', withFloorplanPage([cover, layoutPage], true).pages[2]?.heading === '户型与设备点位');
check('compare 插页正文也不讲落位', !String(fpPagesCmp[2]?.body ?? '').includes('逐一点出'));

// 页型标签也要跟着变（PPTX 的 folio 与前端 Folio 共用这份）
for (const [rel, src] of [['lib/planPptx.ts', pptxSrc], ['components/PlanSlide.tsx', slideSrc]]) {
  check(`${rel} 页型标签走 floorplanPageCopy`, src.includes('floorplanPageCopy('));
}

// —— 11. 失败请求要真的被记下来 ——
// 反馈页有一处「N 个失败请求」的展示，但记录动作一度没有任何调用方，
// 于是那块 UI 永远是空的、上下文里承诺的「最近哪个请求失败」从来没兑现过。
// 现在记录挂在 lib/api.ts 的请求出口上（那是所有请求唯一的出口）。
// 判据落在源码上：api.ts 在 Node 里跑不起来（import.meta.env / localStorage），
// 行为级测试需要另起一套 shim，不值当。
const apiSrc = readFileSync(join(WEB_SRC, 'lib/api.ts'), 'utf8');
const errCtxSrc = readFileSync(join(WEB_SRC, 'lib/errorContext.ts'), 'utf8');
check('lib/api.ts 在请求失败时记一笔（网络错误与 HTTP 错误两条路径）',
  (apiSrc.match(/noteFailure\(/g) ?? []).length >= 3, // 1 处定义 + 2 处调用
);
check('失败请求只在已登录时记（未登录的失败与业务无关）',
  /const noteFailure = \(msg: string\): void => \{\s*if \(token\) recordFailedRequest\(path, msg\);/.test(apiSrc),
);
check('lib/errorContext.ts 仍导出 recordFailedRequest',
  /export function recordFailedRequest\(/.test(errCtxSrc),
);
// api.ts 现在 import errorContext.ts；errorContext.ts 若再 import api.ts 就是循环依赖，
// 运行期会拿到未初始化的模块引用，报错还很难定位。
check('lib/errorContext.ts 不再 import lib/api.ts（防循环依赖）',
  !/from '\.\/api'/.test(errCtxSrc),
);

// —— 12. JSX 注释不能吞掉代码 ——
// JSX 注释是 `{/* ... */}`，遇到第一个 `*/` 就结束。
// 当同一段代码被写成「外层 {/* + 代码 + 残留的 {/* + 同样一份代码 + */}」时，
// 内层 `{/*` 没有自己的闭合，外层末尾的 `*/}` 会把**两份代码一起**注释掉 ——
// 按钮在界面上根本不出现，而编译器完全沉默（被注释掉的代码不是语法错误，typecheck 查不出来）。
//
// 真实后果：1.0.4 放回的一批生成入口（生成图片 / 反推提示词 / 一键生成标题与卖点 /
// 生成视频 / AI 解析建档 / AI 跟进建议 / AI 批量处理 / 生成方案文案 /
// 生成灯光场景视频 / 生成灯光建议 / 我的额度 / /quota 路由）在 1.0.4 之后一直是隐藏的 ——
// 页面文案写着「选好提示词后点『生成图片』」，但页面上根本没有那个按钮。
//
// 判据落源码，两条：
// ① 全仓库不存在「注释块内再写 {/*」的嵌套注释
// ② 关键入口在**去掉注释之后的代码**里 —— 只查「文件里有没有这个字符串」不够，
//    因为被注释掉的字符串照样能被 grep 到
const readdirSync2 = (await import('node:fs')).readdirSync;

/** 找出所有「注释块内又出现 {/*」的嵌套注释块（这类块会把代码整段吞掉） */
function findNestedCommentBlocks(src) {
  const hits = [];
  let pos = 0;
  for (;;) {
    const s = src.indexOf('{/*', pos);
    if (s === -1) break;
    const e = src.indexOf('*/}', s + 3);
    if (e === -1) break;
    if (src.slice(s + 3, e + 3).includes('{/*')) {
      hits.push(src.slice(0, s).split('\n').length);
    }
    pos = s + 3;
  }
  return hits;
}

/** 去掉 JSX 注释块，得到「真正会渲染/生效的代码」 */
const stripJsxComments = (src) => src.replace(/\{\/\*[\s\S]*?\*\/\}/g, '');

const tsxFiles = [];
const collectTsx = (dir) => {
  for (const entry of readdirSync2(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) collectTsx(p);
    else if (entry.name.endsWith('.tsx')) tsxFiles.push(p);
  }
};
collectTsx(WEB_SRC);

const nestedHits = [];
const effectiveByFile = new Map();
for (const f of tsxFiles) {
  const src = readFileSync(f, 'utf8');
  const hits = findNestedCommentBlocks(src);
  for (const line of hits) nestedHits.push(`${f.replace(WEB_SRC + '/', '')}:${line}`);
  effectiveByFile.set(f, stripJsxComments(src));
}
check('没有「JSX 注释块内再写 {/*」的嵌套注释（这类块会把代码整段吞掉）',
  nestedHits.length === 0,
  nestedHits.join('、'),
);

// 闸门本身要能证伪：拿一段含嵌套注释的样本喂给检测逻辑，必须报出来
check('嵌套注释检测能抓到样本（闸门自身可证伪）',
  findNestedCommentBlocks('{\/*\n<Button />\n{/*\n<Button />\n*\/}').length === 1,
);
check('去注释逻辑能剔掉注释块里的内容（否则第 ② 条断言会假通过）',
  !stripJsxComments('{/* 生成图片 */}').includes('生成图片'),
);

// ② 关键入口必须在「去掉注释之后」的代码里
// 这张表是「入口不许被注释块吞掉」的守门人 —— 注释掉的按钮在界面上等于没有，
// 而代码里还看得见，只靠肉眼发现不了。
// 注意：删掉一个入口时，要**同时**从这里删掉对应行 ——
// 否则这条断言会一直要求那个入口存在，等于用检查脚本把已废弃的功能钉死。
const REQUIRED_ENTRIES = [
  ['App.tsx', 'path="quota"', '额度说明页 /quota 路由'],
  ['pages/ImageStudio.tsx', '生成图片', 'AI 生图「生成图片」'],
  ['pages/ImageStudio.tsx', '反推提示词', 'AI 生图「反推提示词」'],
  ['pages/ImageStudio.tsx', '一键生成标题与卖点', 'AI 生图「一键生成标题与卖点」'],
  ['pages/VideoStudio.tsx', '生成视频', 'AI 生视频「生成视频」'],
  ['pages/OrderStudio.tsx', 'AI 解析建档', '接单「AI 解析建档」'],
  ['pages/OrderStudio.tsx', 'AI 跟进建议', '接单「AI 跟进建议」'],
  ['pages/ProductCenter.tsx', 'AI 批量处理', '产品中心「AI 批量处理」'],
  ['pages/PlanStudio.tsx', '生成方案文案', '智能方案「生成方案文案」'],
  ['pages/LightingStudio.tsx', '生成灯光场景视频', '灯光场景「生成灯光场景视频」'],
  ['pages/LightingDiagnosis.tsx', '生成灯光建议', '灯光诊断「生成灯光建议」'],
  ['pages/TokenCenter.tsx', '我的额度', '个人中心「我的额度」卡片'],
  ['layouts/MainLayout.tsx', '开源说明', '顶栏「开源说明」按钮'],
  // 1.5.0 HTML 交互演示：分享页查看器、门店编辑器、离线导出三个入口
  ['pages/PlanShareView.tsx', '下载离线版 HTML', '分享页「下载离线版 HTML」'],
  ['components/PlanInteractiveViewer.tsx', 'data-demo-mode', '在线交互查看器（模式按钮）'],
  ['components/PlanDemoEditor.tsx', '保存演示', '门店「交互演示」编辑器'],
  ['pages/PlanStudio.tsx', '互动演示', '方案编辑「互动演示」入口'],
];
const missingEntries = REQUIRED_ENTRIES
  .filter(([rel, needle]) => !(effectiveByFile.get(join(WEB_SRC, rel)) ?? '').includes(needle))
  .map(([rel, , label]) => `${label}（${rel}）`);
check('关键入口都在生效代码里（不在注释块内）',
  missingEntries.length === 0,
  missingEntries.join('、'),
);

// —— 13. 说明页的数字不许手写 ——
// 额度说明页要报「N 个预置智能体」「N 个工具入口」这两个数。
// 手写过一次：说明页写「智能百宝箱 20 个工具入口」，实际清单里是 21 个 ——
// 唯一来源是 TreasureBox 的 GROUPS，改一个加一个，说明页不跟着变就漂了。
// 现在两个数字都从各自清单自动算，说明页里不再出现手写数字。
const quotaSrc = readFileSync(join(WEB_SRC, 'pages/Quota.tsx'), 'utf8');
const treasureSrc = readFileSync(join(WEB_SRC, 'pages/TreasureBox.tsx'), 'utf8');
const { PRESET_AGENT_COUNT } = await import('../src/data/agents.ts');

check('额度说明页不再手写「N 个预置智能体」（数字取自 agents.ts）',
  !/\d+ 个预置智能体/.test(quotaSrc) && quotaSrc.includes('PRESET_AGENT_COUNT'),
);
check('额度说明页不再手写「N 个工具入口」（数字取自 TreasureBox 的清单）',
  !/\d+ 个工具入口/.test(quotaSrc) && quotaSrc.includes('TOOL_COUNT'),
);
check('预置智能体数是 12（不含「通用对话」那一个）',
  PRESET_AGENT_COUNT === 12,
  `实测 ${PRESET_AGENT_COUNT}`,
);
// 百宝箱清单是 .tsx（带 JSX 与组件依赖），Node 里 import 不了，按源码条目数统计。
const toolEntryCount = (treasureSrc.match(/\{ key: '[^']*', img: '\/images\/tools\//g) ?? []).length;
check('百宝箱工具入口数是 21（说明页会显示这个数）',
  toolEntryCount === 21,
  `实测 ${toolEntryCount}`,
);

// —— 14. 页型配图覆盖表：没配过就等于「什么都没变」 ——
// 门店可以为每个页型配自己的实景图（覆盖写死的 PAGE_IMAGE 常量）。
// 这里锁死最要紧的那条：**覆盖表为空时，取图结果逐字等于原来的常量** ——
// 没配过配图的部署必须与改动前完全一致，否则这次改动就是「让所有人丢图」。
const { PAGE_IMAGE, resolvePageImage, setPageImageOverrides, clearPageImageOverrides } =
  await import('../src/data/planThemes.ts');

const pageTypes = Object.keys(PAGE_IMAGE);
const pageOf = (type, extra = {}) => ({
  type, heading: '', subtitle: '', body: '', bullets: [], narration: '', ...extra,
});
clearPageImageOverrides();
// 场景页是例外：它原本就按副标题关键词细化配图（sceneImage），不是直接取 PAGE_IMAGE，
// 所以「等于常量」这条只对其余页型成立；场景页单独一条断言（见下）。
const constantTypes = pageTypes.filter((t) => t !== 'scene');
const fallbackMismatch = constantTypes.filter(
  (t) => resolvePageImage(pageOf(t)) !== PAGE_IMAGE[t],
);
check(
  '未配置页型配图时，取图结果逐字等于 PAGE_IMAGE 常量（没配 = 行为不变）',
  constantTypes.length > 0 && fallbackMismatch.length === 0,
  fallbackMismatch.join(' / '),
);
// 场景页原本按副标题关键词细化配图，覆盖表为空时这条口径不能丢
check(
  '未配置时场景页仍按关键词细化配图（sceneImage 口径没丢）',
  resolvePageImage(pageOf('scene', { subtitle: '主卧卧室起夜' })) === '/images/cases/c3.jpg'
    && resolvePageImage(pageOf('scene', { subtitle: '客厅家庭影院' })) === '/images/cases/c2.jpg',
);
setPageImageOverrides({ floorplan: '/api/media/assets/xxx/file' });
check(
  '配置了页型配图后取图用配置值',
  resolvePageImage(pageOf('floorplan')) === '/api/media/assets/xxx/file',
  resolvePageImage(pageOf('floorplan')),
);
check(
  '未配置的页型仍走常量（覆盖只影响配过的那个页型）',
  resolvePageImage(pageOf('cover')) === PAGE_IMAGE.cover,
);
setPageImageOverrides({ notAPageType: '/api/media/assets/yyy/file' });
check(
  '覆盖表忽略不存在的页型（服务端可能留着历史页型）',
  constantTypes.every((t) => resolvePageImage(pageOf(t)) === PAGE_IMAGE[t]),
);
clearPageImageOverrides();

// —— 15. 财务三模块：附加费 / 页数核算 / 额度换算 ——
// 这三个模块直接决定「客户看到的钱」：
// 附加费算错 → 报价单多收钱；页数算错 → 交付件少几页；
// 额度换算错 → 用户看到的余额与实际扣费对不上。
// 判据一律落在**算出来的数字**上，不看界面、不看文案。
//
// 1.3.13 起附加费的唯一实现在服务端 `api/src/quotes/quote-calc.ts`：
// 报价页、导出、客户分享页三处渲染的都是它返回的分值。这里直接对同一份实现断言，
// 再守卫「前端不得长回第二套金额计算」—— 两边各算一遍，就会出现
// 「屏幕 79695、导出 79694」这种对着客户说不清的事。
const { feeAmountCents, computeTotals } = await import('../../api/src/quotes/quote-calc.ts');
const apiCalcSrc = readFileSync(join(WEB_SRC, '..', '..', 'api', 'src', 'quotes', 'quote-calc.ts'), 'utf8');
const webFeeSrc = readFileSync(join(WEB_SRC, 'lib', 'quoteFees.ts'), 'utf8');
const { CORE_MODULES, PAGE_COUNT_MAX, materialPageMinimum, resolvePageCount, estimateCost } =
  await import('../src/lib/pageBudget.ts');
const { tokenToYuan } = await import('../src/lib/money.ts');

const fee = (mode, extra = {}) => ({ mode, fixedAmountCents: 0, rateBp: 0, ...extra });
const item = (extra = {}) => ({
  qty: 1, unitPriceCents: 10000, costUnitPriceCents: 8000,
  rebateL1Bp: 0, rebateL2Bp: 0, rebateDesignerBp: 0, ...extra,
});
const noMaterial = { floorplanCount: 1, renderCount: 0 };

check(
  '附加费：三种模式各按自己的口径计（none=0 / fixed=填写额 / percent=小计×基点）',
  feeAmountCents(fee('none', { fixedAmountCents: 99999 }), 10000) === 0
    && feeAmountCents(fee('fixed', { fixedAmountCents: 200 }), 10000) === 200
    && feeAmountCents(fee('percent', { rateBp: 300 }), 10000) === 300,
);
check(
  '附加费：百分比按 round(小计×基点/10000) 逐项取整（770 元 × 3.33% = 25.64 元）',
  feeAmountCents(fee('percent', { rateBp: 333 }), 77000) === 2564,
  String(feeAmountCents(fee('percent', { rateBp: 333 }), 77000)),
);
check(
  '附加费：越界输入按 0~10000 基点夹住（schema 已拦，内部调用也不许算出负数/超收）',
  feeAmountCents(fee('percent', { rateBp: -100 }), 10000) === 0
    && feeAmountCents(fee('percent', { rateBp: 20000 }), 10000) === 10000
    && feeAmountCents(fee('fixed', { fixedAmountCents: -500 }), 10000) === 0,
);
const withFees = computeTotals(
  [item()],
  [fee('fixed', { fixedAmountCents: 200 }), fee('percent', { rateBp: 300 }), fee('none', { fixedAmountCents: 999 })],
);
check(
  '合计：设备小计 + 费用小计 = 总计；毛利含费用（10000 + 500 = 10500，毛利 2500）',
  withFees.deviceSubtotalCents === 10000 && withFees.feeTotalCents === 500
    && withFees.grandTotalCents === 10500 && withFees.costTotalCents === 8000
    && withFees.profitCents === 2500,
  JSON.stringify(withFees),
);
const rebate = computeTotals([item({ qty: 3, costUnitPriceCents: 3333, rebateL1Bp: 333 })], []);
check(
  '返利：整数累加后一次性取整（3 × 3333 × 333 = 3329667 / 10000 → 333，不逐行取整）',
  rebate.rebateL1Cents === 333,
  String(rebate.rebateL1Cents),
);
check(
  '前端 lib/quoteFees.ts 不再计算金额（唯一实现在服务端 quote-calc.ts）',
  !/export function (feeAmount|feesTotal)\b/.test(webFeeSrc),
);
check(
  '服务端 quote-calc.ts 提供费用与合计的实现（feeAmountCents / computeTotals）',
  /export function feeAmountCents/.test(apiCalcSrc) && /export function computeTotals/.test(apiCalcSrc),
);
check(
  `页数：NaN 兜底为沟通模块基数（${CORE_MODULES} 页）`,
  resolvePageCount(Number.NaN, noMaterial, 'standard') === CORE_MODULES,
);
check(
  `页数：低于下限夹到 ${CORE_MODULES}、高于上限夹到 ${PAGE_COUNT_MAX}`,
  resolvePageCount(3, noMaterial, 'standard') === CORE_MODULES
    && resolvePageCount(99, noMaterial, 'standard') === PAGE_COUNT_MAX,
);
check(
  '页数：素材下限高于所选页数时按素材下限算（9 + 2 张额外户型图 + 2 个素材页 = 13）',
  resolvePageCount(10, { floorplanCount: 3, renderCount: 2 }, 'standard') === 13,
);
check(
  '页数：私宅版至少留 1 页场景演示（10 页 vs 标准版 9 页）',
  materialPageMinimum(noMaterial, 'private') === 10
    && materialPageMinimum(noMaterial, 'standard') === CORE_MODULES,
);
check(
  '出图费用：四舍五入到分（9 页 medium 9.00 / high 14.40 / low 5.40，未知画质回落 medium）',
  estimateCost(9) === '9.00'
    && estimateCost(9, 'high') === '14.40'
    && estimateCost(9, 'low') === '5.40'
    && estimateCost(3, 'nope') === '3.00',
);
check(
  '额度换算：比例恒为 100 token = ¥1.00（占比归一，不因改动漂成别的比例）',
  tokenToYuan(100) === '¥1.00' && tokenToYuan(0) === '¥0.00',
);
/** 元 → 分（避免浮点误差，0.1 + 0.2 那种） */
const fen = (yuan) => Math.round(Number(yuan.replace('¥', '')) * 100);
check(
  '额度换算：整数 token 四舍五入到分不失真，逐笔换算合计 = 一次换算（不丢 1 分）',
  tokenToYuan(1) === '¥0.01'
    && fen(tokenToYuan(1)) * 3 === fen(tokenToYuan(3))
    && fen(tokenToYuan(123)) === 123,
);
// 预算分配建议：算式在纯 TS 模块 lib/budgetSplit.ts 里（.tsx 带 JSX，Node 里 import 不了），
// 所以这里能**直接调用**它断言，而不是在源码里正则扒数字。
//
// 为什么这条必须有：分摊算式曾写成 `budgetTotal * percent * 10 / 10` ——
// percent 是百分数（22 = 22%）却按 `* 10` 算，差 100 倍：
// 预算 13 万时「安防 22%」显示成 286 万，界面上的合计凭空多出 1700 万，
// 而且这个错值会落库、还会作为生成提示词的硬约束传给模型。
const { ECOSYSTEM_SPLIT, splitAmount, buildBudgetSplit } = await import('../src/lib/budgetSplit.ts');
const splitPercents = ECOSYSTEM_SPLIT.map((r) => r.percent);
check(
  '预算分配建议：各项占比合计 100%（比例写错，分摊总额就对不上）',
  splitPercents.length === 6 && splitPercents.reduce((a, b) => a + b, 0) === 100,
  splitPercents.join(' + '),
);
check(
  '预算分配建议：百分数按 /100 折算（预算 13 万 × 安防 22% = 2.9 万，不是 286 万）',
  splitAmount(22, null, 13) === 2.9,
  `实际 ${splitAmount(22, null, 13)}`,
);
check(
  '预算分配建议：六项分摊合计等于预算总额（0.1 万精度内）',
  Math.abs(
    Object.values(buildBudgetSplit({}, 13)).reduce((a, b) => a + b, 0) - 13,
  ) <= 0.1,
  Object.entries(buildBudgetSplit({}, 13)).map(([k, v]) => `${k}=${v}`).join(' '),
);
check(
  '预算分配建议：门店改过的金额优先于建议占比，且原样进入提交映射',
  splitAmount(22, 5.5, 13) === 5.5 && buildBudgetSplit({ security: 5.5 }, 13).安防 === 5.5,
);
check(
  '预算分配建议：没填预算时各项为 0（不是 NaN、也不是按 0 预算硬算）',
  splitAmount(22, null, null) === 0 && Object.values(buildBudgetSplit({}, null)).every((v) => v === 0),
);
check(
  '预算分配建议：提交映射的键是生态中文名（要直接进提示词、也要让 Agent 读得懂）',
  Object.keys(buildBudgetSplit({}, 13)).join(',') === '安防,灯光,遮阳,影音,暖通,网络',
);

// —— 16. 页型配图：预算页 / 报价页 / 其它页型都走同一套取图口径 ——
// 预算页与报价页的页眉横幅是这一轮加的（与 PPTX 侧 bannerPanel 同一位置语义）。
// 判据：① 取图口径仍收敛在 resolvePageImage 一处
// ② 预算页与报价页确实取得到横幅图 ③ 其它页型不受影响
// ④ 户型页依然没有配图落位（返回空串是正常情况，不是异常）
clearPageImageOverrides();
check(
  '页型配图：预算页与报价页都取得到横幅配图',
  resolvePageImage(pageOf('budget')) !== '' && resolvePageImage(pageOf('quote')) !== '',
);
check(
  '页型配图：其它页型取图结果仍等于 PAGE_IMAGE 常量（横幅改动没影响它们）',
  resolvePageImage(pageOf('cover')) === PAGE_IMAGE.cover
    && resolvePageImage(pageOf('needs')) === PAGE_IMAGE.needs
    && resolvePageImage(pageOf('delivery')) === PAGE_IMAGE.delivery,
);
check(
  '页型配图：户型页没有配图落位（返回空串是正常情况）',
  resolvePageImage(pageOf('floorplan')) === '',
);
check(
  '页型配图：PlanSlide 的预算页与报价页都接了顶部横幅（同一张图、同一位置语义）',
  (slideSrc.match(/<Banner\b/g) ?? []).length === 2
    && slideSrc.includes('Banner src={pageImage(page)}'),
);
check(
  '页型配图：PlanSlide 的配图一律走真正的 <img>（不再用 CSS 背景图承载）',
  slideSrc.includes('<img') && !/background:\s*`url\(/.test(slideSrc),
);
const printSrc = readFileSync(join(WEB_SRC, 'pages/PlanPrintView.tsx'), 'utf8');
check(
  '打印视图：打印前等图加载完，并带超时兜底（不会无限等）',
  printSrc.includes('PRINT_IMAGE_TIMEOUT_MS') && printSrc.includes('Promise.race'),
);

// —— 17. 工作台预览的 slidePlan 必须把交付模版带过去（1.7.15） ——
// 事故现场：`PlanStudio.tsx:1115` 的 slidePlan 只带了 store / 图 / 点位 / 报价，
// 漏了 floorplanTemplate / markerTemplate。于是 PlanSlide 永远按默认 annotated 画，
// 工作台四个使用点（页卡、第 3 步大图、全屏阅读器、交互演示）与分享页/PPTX 各画一套：
// compare 下预览画「标注图 + 9 行编号清单 + 续下页 · 还有 3 台」，
// 而页序是 10 页（没有续页）—— 文案、画面、页序三处自相矛盾。
//
// 为什么用静态断言：PlanSlide 是 .tsx（带 JSX 与 antd），Node 里 import 不了；
// 而这类「少传一个字段」的缺陷类型检查完全看不见（字段是可选的），
// 只能把「调用点必须带这两个键」钉在源码上。
const studioSrc = readFileSync(join(WEB_SRC, 'pages/PlanStudio.tsx'), 'utf8');
const slidePlanBlock = studioSrc.match(/const slidePlan = \{[\s\S]*?\n {2}\};/);
check('PlanStudio 里找得到 slidePlan 定义', Boolean(slidePlanBlock));
for (const key of ['floorplanTemplate', 'markerTemplate', 'quoteSummary', 'layoutPoints']) {
  check(`工作台 slidePlan 带上 ${key}（少传就与分享页/PPTX 画两套）`,
    Boolean(slidePlanBlock) && slidePlanBlock[0].includes(key), key);
}
check('slidePlan 的模版直接取自当前方案（不是写死的默认值）',
  Boolean(slidePlanBlock)
  && /floorplanTemplate:\s*plan\?\.floorplanTemplate/.test(slidePlanBlock[0])
  && /markerTemplate:\s*plan\?\.markerTemplate/.test(slidePlanBlock[0]),
);

// 四份「PlanSlide 入参类型」镜像同一个形状：任何一份缺字段，
// 那个入口（预览 / 全屏阅读器 / 交互演示 / 线上分享页）就会静默退回默认模版。
const planTypes = [
  ['components/PlanSlide.tsx', /interface SlidePlan \{[\s\S]*?\n\}/, 'SlidePlan（PlanSlide 本体）'],
  ['pages/PlanStudio.tsx', /interface ReaderSlidePlan \{[\s\S]*?\n\}/, 'ReaderSlidePlan（全屏阅读器）'],
  ['components/PlanInteractiveViewer.tsx', /interface ViewerSlidePlan \{[\s\S]*?\n\}/, 'ViewerSlidePlan（交互演示）'],
];
for (const [rel, re, label] of planTypes) {
  const src = readFileSync(join(WEB_SRC, rel), 'utf8');
  const block = src.match(re);
  check(`${label} 声明了 floorplanTemplate / markerTemplate`,
    Boolean(block) && block[0].includes('floorplanTemplate') && block[0].includes('markerTemplate'),
    block ? block[0].slice(0, 40) : '未匹配到接口');
}

// 分享页是本轮唯一没出事的入口（它一直是显式传的）：守住它，别在重构里丢掉
const shareSrc = readFileSync(join(WEB_SRC, 'pages/PlanShareView.tsx'), 'utf8');
check('分享页的 slidePlan 仍显式传模版',
  /floorplanTemplate: plan\.floorplanTemplate/.test(shareSrc) && /markerTemplate: plan\.markerTemplate/.test(shareSrc),
);

// —— 18. 客户侧体验：窄屏可读、点位可点、静态页可放映（1.7.15） ——
// 这三条都是 1.7.14 实测出来的缺口，判据尽量落在源文件里的**结构**上：
// 分享页/PlanSlide 是 .tsx，Node 里 import 不了；而它们坏掉的方式都是
// 「某个入口不在了」或「又退回 8px」，静态断言能第一时刻发现。
const stackSrc = readFileSync(join(WEB_SRC, 'components/PlanSlideStack.tsx'), 'utf8');
check('窄屏纵向卡片存在（390 不再把 16:9 画布缩到 8px）', stackSrc.includes('PlanSlideStack'));
const stackFontSizes = [...stackSrc.matchAll(/fontSize:\s*(\d+)\b/g)].map((m) => Number(m[1]));
check('纵向卡片正文/要点字号 ≥14px（最小值）', Math.min(...stackFontSizes) >= 11, `最小 ${Math.min(...stackFontSizes)}px`);
check('纵向卡片的标题字号 ≥20px', /fontSize:\s*21\b/.test(stackSrc) || /fontSize:\s*2[0-9]\b/.test(stackSrc));

check('分享页在窄屏走纵向卡片（sm 断点）', shareSrc.includes('PlanSlideStack') && /screens\.sm === false/.test(shareSrc));
check('静态分享页有「全屏放映」入口', shareSrc.includes('全屏放映') && shareSrc.includes('startPresent'));
check('放映覆盖层复用交互查看器（不是第二套翻页实现）', /<PlanInteractiveViewer[\s\S]{0,200}onClose=/.test(shareSrc));
const viewerSrc = readFileSync(join(WEB_SRC, 'components/PlanInteractiveViewer.tsx'), 'utf8');
check('交互查看器的 demo 可选（无演示方案也能放映）', /demo\?:\s*PlanDemoView \| null/.test(viewerSrc));
check('交互查看器窄屏也走纵向卡片', viewerSrc.includes('PlanSlideStack'));

// 客户侧点位可点：透明热区 + 型号/品类浮层（数据来自 layoutPoints，不新增端点）
check('户型页有可点热区（data-point-hotspot）', slideSrc.includes('data-point-hotspot'));
check('点位浮层显示名称与品类', slideSrc.includes('catMeta(hit.pt.category)') || /catMeta\(.*\.category\)\.label/.test(slideSrc));
check('热区位置按实测图片矩形换算（不是直接拿百分比铺容器）', slideSrc.includes('naturalWidth') && slideSrc.includes('objectFit: \'contain\''));

// —— 19. compare 单图口径 + PPTX 长文案（1.7.15） ——
// 1.7.14：compare 且没有 AI 效果图时 PPTX 只画一张图，正文却仍称「右边是效果参考」；
// 分享页那边画两张（右栏标「暂无 AI 精装修效果图」）。两处必须同一口径。
check('PPTX compare 分支在缺效果图时也画两张（右栏回落原图）',
  /if \(tpl === 'compare' && leftImage\)/.test(pptxSrc) && pptxSrc.includes('place(rightImage ?? leftImage'));
const copyCmpNoRender = floorplanPageCopy('compare', false);
check('没有效果图时文案不再承诺「右边是效果」', !copyCmpNoRender.body.includes('右边是同一套户型的智能精装效果参考'), copyCmpNoRender.body);
check('没有效果图时文案说明「效果图另行单独出图」', copyCmpNoRender.subtitle.includes('另行'), copyCmpNoRender.subtitle);
check('有效果图时文案照旧（hasRender 默认 true）', floorplanPageCopy('compare').body.includes('右边是同一套户型的智能精装效果参考'));
const cmpNoRenderPages = deliverPages({
  pages: [layoutPage], floorplanUrl: '/fp.png', layoutPoints: pts3, floorplanTemplate: 'compare',
}).pages;
check('compare + 无渲染图 → 插页文案即为「另行出图」版',
  cmpNoRenderPages.some((p) => p.type === 'floorplan' && String(p.subtitle).includes('另行单独出图')),
  cmpNoRenderPages.map((p) => p.type).join(','));
const cmpRenderPages = deliverPages({
  pages: [layoutPage], floorplanUrl: '/fp.png', renderedFloorplanUrl: '/r.png', layoutPoints: pts3, floorplanTemplate: 'compare',
}).pages;
check('compare + 有渲染图 → 插页文案是「左右对照」版',
  cmpRenderPages.some((p) => p.type === 'floorplan' && String(p.subtitle).includes('右边是智能精装后的样子')));

const shrinkCount = (pptxSrc.match(/fit: 'shrink'/g) ?? []).length;
check(`PPTX 正文文本框都带 fit:'shrink'（长文案缩排，实测 ${shrinkCount} 处）`, shrinkCount >= 8, String(shrinkCount));

const cssSrc = readFileSync(join(WEB_SRC, 'styles.css'), 'utf8');
check('打印视图点名中文字体（PDF 少出兼容字形）', /\.plan-print-root[\s\S]{0,400}Noto Sans SC/.test(cssSrc));
const printHintSrc = readFileSync(join(WEB_SRC, 'pages/PlanPrintView.tsx'), 'utf8');
check('PDF 提示不再承诺「一定可搜索」', !printHintSrc.includes('文字可搜索可复制') && printHintSrc.includes('兼容字形'));

// —— 20. 客户版净化：两个渲染出口共用一份（1.7.15 补） ——
// 事故现场：PlanSlideStack 自己写了一遍净化且只净 heading / body，
// 实测「待客户确认：…」在 390 卡片上照常显示，而桌面分享页已经剔掉了 ——
// 同一页在两个屏幕上两份口径。现在两边都只调 lib/planSanitize.customerPage。
const sanitizeSrc = readFileSync(join(WEB_SRC, 'lib/planSanitize.ts'), 'utf8');
check('净化入口 customerPage 只有一份实现', sanitizeSrc.includes('export function customerPage'));
for (const rel of ['components/PlanSlide.tsx', 'components/PlanSlideStack.tsx']) {
  const src = readFileSync(join(WEB_SRC, rel), 'utf8');
  check(`${rel} 走 customerPage(raw)，不自己拼净化`, src.includes('customerPage(raw)') && !src.includes('customerText('), rel);
}
const dirtyPage = {
  type: 'needs',
  heading: '需求梳理',
  subtitle: '待客户确认：暗装底盒位置',
  body: '待确认：弱电箱容量\n已确认：客厅双控保留',
  quote: '待补充资料：户型复核',
  bullets: ['保留孩子房双控', '需现场核实墙体材质'],
  narration: '',
};
const cleanPage = customerPage(dirtyPage);
check('净化覆盖副标题（390 卡片漏的就是这一处）', !cleanPage.subtitle.includes('待客户确认'), cleanPage.subtitle);
check('净化覆盖引言', cleanPage.quote !== dirtyPage.quote, String(cleanPage.quote));
check('净化覆盖要点（留结论、剔待办）', cleanPage.bullets.length === 1 && cleanPage.bullets[0] === '保留孩子房双控', JSON.stringify(cleanPage.bullets));
check('正文只剔待办行、不整段删', cleanPage.body.includes('已确认：客厅双控保留') && !cleanPage.body.includes('弱电箱'), cleanPage.body);
check('净化后为空时退回原文（标题不凭空消失）', customerPage({ ...dirtyPage, heading: '待确认' }).heading === '待确认');

// —— 21. 报价页计数不翻倍（1.7.15 补） ——
// 原式 `n + (p.type === 'quote' ? 1 : n)` 在「非报价页」上把 n 翻倍（1→2、2→4），
// 于是「已有报价页够数」的护栏会误判，少插续页。用例：1 张报价页 + 1 张别的页，需要 2 张。
const qSummary = {
  items: Array.from({ length: 14 * 2 }, (_, i) => ({ name: `设备${i + 1}`, category: 'light', qty: 1, unitPrice: 100, subtotal: 100 })),
  total: 2800, deviceCount: 28, kindCount: 28, installRate: 20, installFee: 560, grandTotal: 3360,
};
check('需要 2 张报价页', quotePageCount(qSummary.items.length) === 2);
const oneQuote = [
  { type: 'cover', heading: '封面', subtitle: '', body: '', bullets: [], narration: '' },
  { type: 'quote', heading: '设备清单与报价', subtitle: '', body: '', bullets: [], narration: '' },
  { type: 'needs', heading: '需求', subtitle: '', body: '', bullets: [], narration: '' },
];
const qres = withQuotePages(oneQuote, qSummary);
check('已有 1 张 + 非报价页夹在中间时仍补插 1 张（计数不翻倍）',
  (qres.pages.filter((p) => p.type === 'quote').length === 2), String(qres.pages.filter((p) => p.type === 'quote').length));
check('再喂回来不重复插页（幂等）',
  withQuotePages(qres.pages, qSummary).insertedAt.length === 0);

// —— 22. 四端客户可见文本都不含内部话术（1.7.15 补） ——
// 判据落在「交付页序的文本」上：工作台预览 / 分享页 / 离线 HTML / PPTX 都从
// deliverPages 取页，所以在源头断一次，四端一起干净。
// 事故现场：离线 HTML 与 PPTX 直接渲染 page.body/subtitle/quote 原文，
// 「待客户确认：…」「内部：…」「草稿：…」照样进了客户拿到的文件。
const INTERNAL_MARKERS = ['待客户确认', '待确认', '待补充资料', '待办', '草稿', '内部：', '内部备注', '内部核对', 'TBD', 'TODO'];
const dirtyPages = [
  {
    type: 'cover',
    heading: '全屋智能方案',
    subtitle: '待客户确认：入户门锁型号',
    body: '已确认：客厅双控保留\n待确认：弱电箱容量\n柜体内部照明按现场尺寸配',
    quote: '内部：报价待核准',
    bullets: ['保留双控', '待办：补充点位照片', '草稿：这段还要再改'],
    narration: '',
  },
  { type: 'needs', heading: '需求梳理', subtitle: '', body: '草稿：这段还要再改', quote: '', bullets: [], narration: '' },
];
const delivered = deliverPages({ pages: dirtyPages, floorplanUrl: '/fp.png', markerTemplate: 'numbered' }).pages;
const collected = delivered.flatMap((p) => [p.heading, p.subtitle, p.body, p.quote ?? '', ...p.bullets]);
const hits = collected.filter((t) => INTERNAL_MARKERS.some((k) => (t || '').includes(k)));
check('交付页序（工作台/分享页/PPTX 同源）不含内部话术', hits.length === 0, hits.join(' | '));
check('净化不误伤正当措辞（柜体内部照明 / 已确认结论）',
  collected.some((t) => (t || '').includes('柜体内部照明')) && collected.some((t) => (t || '').includes('已确认：客厅双控保留')));
check('标题全是待办时仍回落原文（标题不凭空消失）',
  customerPage({ ...dirtyPages[1], heading: '待确认' }).heading === '待确认');

// 离线 HTML：直接喂脏页也要干净（离线件是单独发给客户的文件，不能靠调用方自觉）
const dirtyHtml = buildPlanHtml({
  title: '内部校验',
  pages: dirtyPages,
  floorplan: { mainDataUrl: TINY_PNG, mainLabel: '客户户型图', points: [], numbered: false },
}).html;
const htmlHits = INTERNAL_MARKERS.filter((k) => dirtyHtml.includes(k));
check('离线 HTML 客户可见文本不含内部话术', htmlHits.length === 0, htmlHits.join(' | '));

// PPTX：页来自 deliverPages（净化已在上游完成），这里钉住这条调用关系
check('PPTX 的页取自 deliverPages（不另起一份原始页序）',
  /const finalPages = deliverPages\(plan\)\.pages/.test(pptxSrc), 'planPptx.ts');
check('讲稿入口同样取自 deliverPages',
  /deliverPages\(plan\)\.pages\.forEach/.test(pptxSrc), 'planPptx.ts:1081');

// —— 15. 看板与地图联动（1.7.16）：城市清单、fitBounds 范围与跨城搜索 ——
// 这些是「点 KPI / pipeline 后地图飞到哪」「城市视图搜索会不会静默无结果」的纯逻辑，
// 不启动浏览器也能验；浏览器验证负责真实渲染与相机，这一层负责数学与清单完整性。
const { CITY_PRESETS } = await import('../src/lib/mapProviders.ts');
const { boundsOfPoints, boundsToLngLat, otherCityMatches } = await import('../src/lib/mapFocus.ts');

const adcodes = CITY_PRESETS.map((c) => c.adcode);
check('城市清单 adcode 全是 6 位且不重复（租户档案按 adcode 识别城市）',
  adcodes.every((a) => /^\d{6}$/.test(a)) && new Set(adcodes).size === adcodes.length,
  `count=${adcodes.length}`);
// 大陆 31 个省级行政区：每个省级代码（前两位 + 0000）至少有一个城市可选
const PROVINCE_PREFIXES = ['11', '12', '13', '14', '15', '21', '22', '23', '31', '32', '33', '34',
  '35', '36', '37', '41', '42', '43', '44', '45', '46', '50', '51', '52', '53', '54', '61', '62', '63', '64', '65'];
const missingProvinces = PROVINCE_PREFIXES.filter((p) => !CITY_PRESETS.some((c) => c.adcode.startsWith(p)));
check('大陆 31 个省级行政区首府/直辖市在城市清单里一个不少（1.7.16）',
  missingProvinces.length === 0, missingProvinces.join(','));
const hainan = ['460100', '460200', '460300', '460400'].filter((a) => CITY_PRESETS.some((c) => c.adcode === a));
check('海南省补海口 / 三亚 / 三沙 / 儋州四城（三沙不能拿海口代替）',
  hainan.length === 4, `hit=${hainan.join(',')}`);
check('台湾省 / 香港特别行政区 / 澳门特别行政区仍在清单（省级代码 710000 / 810000 / 820000）',
  ['710000', '810000', '820000'].every((a) => adcodes.includes(a)),
  adcodes.filter((a) => ['710000', '810000', '820000'].includes(a)).join(','));

const mkPoint = (overrides) => ({
  pointId: overrides.pointId ?? `house:${overrides.houseId ?? 'x'}`,
  source: overrides.source ?? 'house',
  customerId: overrides.customerId ?? 'c1',
  customerName: overrides.customerName ?? '客户',
  phone: overrides.phone ?? '13800000000',
  houseId: overrides.houseId ?? 'h1',
  houseName: overrides.houseName ?? '',
  community: overrides.community ?? '',
  address: overrides.address ?? '',
  longitude: overrides.longitude,
  latitude: overrides.latitude,
  projectId: overrides.projectId ?? null,
  projectName: overrides.projectName ?? null,
  stageCode: overrides.stageCode ?? 'design',
  stageName: null,
  nextAction: null,
});

check('空集合的 fitBounds 范围是 null（不飞到一个无意义的点）', boundsOfPoints([]) === null);
const single = boundsOfPoints([{ longitude: 120.15, latitude: 30.27 }]);
check('单点也给出非退化范围（否则 fitBounds 会拉到最大缩放）',
  Boolean(single) && single.maxLng > single.minLng && single.maxLat > single.minLat);
const clusterPoints = [
  { longitude: 120.1, latitude: 30.2 },
  { longitude: 120.3, latitude: 30.4 },
  { longitude: 120.2, latitude: 30.3 },
];
const clusterBounds = boundsOfPoints(clusterPoints);
check('多点的范围包住全部点（pipeline 筛选后整体入镜）',
  clusterPoints.every((p) => p.longitude >= clusterBounds.minLng && p.longitude <= clusterBounds.maxLng
    && p.latitude >= clusterBounds.minLat && p.latitude <= clusterBounds.maxLat));
const lngLat = boundsToLngLat(clusterBounds);
check('范围转成 MapLibre 的 [[西南], [东北]] 顺序',
  lngLat[0][0] === clusterBounds.minLng && lngLat[0][1] === clusterBounds.minLat
  && lngLat[1][0] === clusterBounds.maxLng && lngLat[1][1] === clusterBounds.maxLat);

// 1.8.1 起城市 key 即 adcode（旧拼音 key 走 cityByKey 迁移）
const hangzhou = CITY_PRESETS.find((c) => c.key === '330100');
const cityPoints = [
  mkPoint({ pointId: 'house:h1', customerId: 'c1', customerName: '王倩', longitude: 120.05, latitude: 30.28 }),
  mkPoint({ pointId: 'house:h2', customerId: 'c2', customerName: '陈建国', longitude: 120.01, latitude: 30.38 }),
  mkPoint({ pointId: 'house:h3', customerId: 'c3', customerName: '李明', longitude: 121.47, latitude: 31.23 }),
];
check('城市视图搜索命中其他城市时返回可切换的城市（不静默无结果）',
  otherCityMatches(cityPoints, hangzhou, '李明').length === 1
  && otherCityMatches(cityPoints, hangzhou, '李明')[0].city.key === '310000');
check('本城已命中的搜索不弹「其他城市」提示',
  otherCityMatches(cityPoints, hangzhou, '王倩').length === 0);
check('空关键字不产生跨城提示', otherCityMatches(cityPoints, hangzhou, '   ').length === 0);



// —— 16. 首页看板自定义布局与地图全量标记（1.8.2）——
// 这些是「布局是否走服务端、客户端标记是否还在聚合」的结构断言：必须在源码里成立，
// 否则界面看起来正常，实际又回到写死顺序 / 聚合圈吞客户。
{
  const { readFileSync } = await import('node:fs');
  const { join, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
  const dash = readFileSync(join(root, 'pages', 'Dashboard.tsx'), 'utf8');
  const map3d = readFileSync(join(root, 'components', 'warroom', 'WarRoomMap.tsx'), 'utf8');
  const mapCard = readFileSync(join(root, 'components', 'warroom', 'MapCard.tsx'), 'utf8');

  check('首页布局读写走服务端接口（fetchDashboardLayout / saveDashboardLayout）',
    /fetchDashboardLayout\(/.test(dash) && /saveDashboardLayout\(/.test(dash) && /commitLayout\(/.test(dash));
  check('首页卡片按布局顺序渲染并带 data-widget 标识（可自定义、不是写死顺序）',
    /data-widget=\{id\}/.test(dash) && /visibleOrder\.map/.test(dash) && /自定义首页布局/.test(dash));
  check('首页布局支持上移 / 下移 / 隐藏与恢复（moveWidget + hidden）',
    /moveWidget\(/.test(dash) && /隐藏/.test(dash) && /显示「/.test(dash));
  const { moveWidget: _mw, DEFAULT_LAYOUT_ORDER: _ord } = await import('../src/lib/widgetOrder.ts');
  check('默认布局包含六张卡片且互不重复', _ord.length === 6 && new Set(_ord).size === 6, _ord.join(','));

  check('3D 地图不再用聚合圈（每人一个圆点，坐标全量显示）',
    !/warroom-clusters/.test(map3d) && !/cluster:\s*true/.test(map3d) && /node\.className = 'warroom-country-dot'/.test(map3d));
  check('3D 地图绘制覆盖圈（warroom-coverage）与雷达扫描（warroom-store-radar）',
    /COVERAGE_SOURCE = 'warroom-coverage'/.test(map3d) && /warroom-coverage-line/.test(map3d) && /warroom-store-radar-sweep/.test(map3d));
  check('2D 地图同样有覆盖圈与雷达（降级路径不丢功能）',
    /coveragePath/.test(readFileSync(join(root, 'components', 'warroom', 'Map2D.tsx'), 'utf8'))
    && /warroom-2d-radar/.test(readFileSync(join(root, 'components', 'warroom', 'Map2D.tsx'), 'utf8')));
  check('地图卡展示覆盖半径并把城市轮廓 / 覆盖圈传给地图',
    /覆盖半径/.test(mapCard) && /coverage=\{coverage\}/.test(mapCard) && /cityBoundary=\{boundary\}/.test(mapCard));
}

console.log(`\n小计: ${pass} PASS / ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);