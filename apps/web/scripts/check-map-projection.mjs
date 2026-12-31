/**
 * 地图投影纯逻辑回归（1.7.18，零新增依赖，Node 原生类型剥离）。
 *
 * 为什么单独写：1.7.18 修的是「城市视图首屏只剩 1 个标记」，根因是相机被固定在
 * 门店中心 z15.1，而 `mapProjection.ts` 的 `cameraForBounds` 本来就够用 ——
 * 也就是说**纯函数没错，错在调用点没被用上**。这类缺陷在浏览器里只能看到
 * 「标记少了一个」，看不出是相机算错还是数据丢了；把固定样例钉死，才能挡住回归。
 *
 * 覆盖：
 *   - 墨卡托正反算往返（上海 / 台北 / 三亚）
 *   - 屏幕 ↔ 经纬度往返
 *   - 1.7.18 的核心样例：上海三家客户在 1088×440 下，旧的固定相机必须框不住、
 *     `cameraForBounds` 必须全部框住（这条断言在修复前会红）
 *   - 单点 / 重合点不得无限放大（zoom 上限）
 *   - 以光标为锚点的缩放：锚点下的经纬度不能跑
 *   - 平移与像素位移一一对应
 *
 * 跑法：node apps/web/scripts/check-map-projection.mjs
 */
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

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

const {
  cameraForBounds,
  clampZoom,
  panCamera,
  projectPoint,
  unprojectPoint,
  unitOf,
  lngLatOfUnit,
  worldSizeOf,
  zoomCameraAt,
} = await import(join(WEB_SRC, 'lib', 'mapProjection.ts'));

const { COUNTRY_BOUNDS } = await import(join(WEB_SRC, 'lib', 'mapProviders.ts'));

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`✓ ${name}`);
  } else {
    failed += 1;
    console.error(`✗ ${name}${detail ? ' —— ' + detail : ''}`);
  }
}

/** 上海三家客户（部署侧实测数据：王建国 / 李秀兰 / 张伟） */
const SHANGHAI = [
  { name: '王建国', lng: 121.4737, lat: 31.2304 },
  { name: '李秀兰', lng: 121.4812, lat: 31.2249 },
  { name: '张伟', lng: 121.4623, lat: 31.2371 },
];
const CITY_CENTER = { lng: 121.4737, lat: 31.2304 };
const CARD = { width: 1088, height: 440 };

// ---------------------------------------------------------------- 1. 墨卡托往返
{
  const samples = [
    { name: '上海', lng: 121.4737, lat: 31.2304 },
    { name: '台北', lng: 121.5654, lat: 25.033 },
    { name: '三亚', lng: 109.5082, lat: 18.2479 },
    { name: '漠河', lng: 122.5388, lat: 52.9704 },
  ];
  const worst = Math.max(
    ...samples.map((s) => {
      const [u, v] = unitOf(s.lng, s.lat);
      const back = lngLatOfUnit(u, v);
      return Math.max(Math.abs(back.lng - s.lng), Math.abs(back.lat - s.lat));
    }),
  );
  check('墨卡托正反算往返误差 < 1e-9（上海/台北/三亚/漠河）', worst < 1e-9, `最大误差 ${worst}`);
  const north = unitOf(120, 50)[1];
  const south = unitOf(120, 20)[1];
  check('纬度越大 y 越小（墨卡托方向正确）', north < south, `y50=${north} y20=${south}`);
  const clamped = unitOf(120, 89);
  check(
    '纬度按 ±85.051129° 截断，不产生 Infinity / NaN（浮点残差允许 1e-6）',
    Number.isFinite(clamped[1]) && Math.abs(clamped[1]) < 1e-6,
    JSON.stringify(clamped),
  );
}

// ---------------------------------------------------------------- 2. 屏幕 ↔ 经纬度
{
  const camera = { lng: CITY_CENTER.lng, lat: CITY_CENTER.lat, zoom: 15.1 };
  const center = projectPoint(camera.lng, camera.lat, camera, CARD);
  check(
    '相机中心投影到画布正中心',
    Math.abs(center.x - CARD.width / 2) < 1e-6 && Math.abs(center.y - CARD.height / 2) < 1e-6,
    JSON.stringify(center),
  );
  const east = projectPoint(camera.lng + 0.01, camera.lat, camera, CARD);
  const expected = CARD.width / 2 + (0.01 / 360) * worldSizeOf(15.1);
  check('东经 0.01° 的像素位移 = 0.01/360 × 世界宽', Math.abs(east.x - expected) < 1e-6, `实际 ${east.x}，期望 ${expected}`);

  const back = unprojectPoint(projectPoint(121.4812, 31.2249, camera, CARD).x, projectPoint(121.4812, 31.2249, camera, CARD).y, camera, CARD);
  check(
    '屏幕→经纬度与投影互为逆运算',
    Math.abs(back.lng - 121.4812) < 1e-9 && Math.abs(back.lat - 31.2249) < 1e-9,
    JSON.stringify(back),
  );
}

// ---------------------------------------------------------------- 3. 1.7.18 核心样例：首屏必须框住三家客户
{
  const inside = (camera, padding = 0) =>
    SHANGHAI.map((p) => {
      const s = projectPoint(p.lng, p.lat, camera, CARD);
      return s.x >= padding && s.x <= CARD.width - padding && s.y >= padding && s.y <= CARD.height - padding;
    });

  // 旧行为：门店中心 + 固定 z15.1（修复前的相机）
  const legacy = inside({ lng: CITY_CENTER.lng, lat: CITY_CENTER.lat, zoom: 15.1 });
  check(
    '回归样例：旧的固定相机（门店中心 z15.1）确实框不住三家客户（否则这条样例失去意义）',
    legacy.filter(Boolean).length < SHANGHAI.length,
    `可见 ${legacy.filter(Boolean).length}/3`,
  );

  const bounds = [
    [Math.min(...SHANGHAI.map((p) => p.lng)), Math.min(...SHANGHAI.map((p) => p.lat))],
    [Math.max(...SHANGHAI.map((p) => p.lng)), Math.max(...SHANGHAI.map((p) => p.lat))],
  ];
  const fit = cameraForBounds(bounds, CARD, 44, 14);
  const fitted = inside(fit, 0);
  check(
    'cameraForBounds(44px padding, maxZoom 14) 把三家客户全部框进 1088×440',
    fitted.every(Boolean),
    `可见 ${fitted.filter(Boolean).length}/3，camera=${JSON.stringify(fit)}`,
  );
  check('fit 后 zoom 不超过上限 14', fit.zoom <= 14 + 1e-9, `zoom=${fit.zoom}`);
  check('fit 后 zoom 在合理区间（> 10，否则等于没放大）', fit.zoom > 10, `zoom=${fit.zoom}`);
}

// ---------------------------------------------------------------- 4. 单点 / 重合点：不得无限放大
{
  const single = cameraForBounds(
    [
      [121.4737, 31.2304],
      [121.4737, 31.2304],
    ],
    CARD,
    44,
    14,
  );
  check(
    '单点：zoom 被压到上限 14，且坐标有限',
    single.zoom === 14 && Number.isFinite(single.lng) && Number.isFinite(single.lat),
    JSON.stringify(single),
  );
  const merged = cameraForBounds(
    [
      [121.47, 31.23],
      [121.47, 31.23],
    ],
    { width: 326, height: 300 },
    44,
    14,
  );
  check('390 画布上的重合点同样被 14 压住', merged.zoom <= 14 && merged.zoom > 10, JSON.stringify(merged));
  check('clampZoom 上限 17 / 下限 1.2', clampZoom(99) === 17 && clampZoom(-5) === 1.2, `${clampZoom(99)} / ${clampZoom(-5)}`);
}

// ---------------------------------------------------------------- 5. 锚点缩放与平移
{
  const camera = { lng: CITY_CENTER.lng, lat: CITY_CENTER.lat, zoom: 14 };
  const anchor = { x: 820, y: 120 };
  const before = unprojectPoint(anchor.x, anchor.y, camera, CARD);
  const zoomed = zoomCameraAt(camera, 15.4, anchor, CARD);
  const after = projectPoint(before.lng, before.lat, zoomed, CARD);
  check(
    '以光标为锚点缩放：锚点下的经纬度停在原像素（误差 < 1e-6）',
    Math.abs(after.x - anchor.x) < 1e-6 && Math.abs(after.y - anchor.y) < 1e-6,
    `before=${JSON.stringify(before)} after=${after.x},${after.y}`,
  );

  const moved = panCamera(camera, 100, -40);
  const centerAfter = projectPoint(camera.lng, camera.lat, moved, CARD);
  check(
    '平移 (100,-40) 后原中心点正好右移 100px、上移 40px',
    Math.abs(centerAfter.x - (CARD.width / 2 + 100)) < 1e-6 && Math.abs(centerAfter.y - (CARD.height / 2 - 40)) < 1e-6,
    JSON.stringify(centerAfter),
  );
}

// ---------------------------------------------------------------- 6. 同城点散开（1.7.19）
{
  const { spreadOverlaps, spreadRespectsGap, SPREAD_MIN_GAP } = await import(join(WEB_SRC, 'lib', 'mapSpread.ts'));

  // 全国视图下三家上海客户的实际像素位置：先按国家视图相机投影，量出「重合到什么程度」
  const countryCamera = cameraForBounds(COUNTRY_BOUNDS, CARD, 28, 14);
  const projected = SHANGHAI.map((p, i) => {
    const s = projectPoint(p.lng, p.lat, countryCamera, CARD);
    return { id: `house:${i}`, x: s.x, y: s.y };
  });
  const maxPixelGap = Math.max(
    ...projected.flatMap((a, i) => projected.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.y - b.y))),
  );
  check(
    '回归样例：全国视图下三家同城客户的像素距离 ≤ 1px（否则这条样例失去意义）',
    maxPixelGap <= 1,
    `最大像素距离 ${maxPixelGap.toFixed(3)}`,
  );

  const spread = spreadOverlaps(projected);
  check('散开不改变点数（3 个点进、3 个点出）', spread.length === 3, `实际 ${spread.length}`);
  check(
    '散开后每两点都 ≥ 最小间距 30px（每个点都有独立的命中区）',
    spreadRespectsGap(spread),
    spread.map((s) => `${s.x.toFixed(1)},${s.y.toFixed(1)}`).join(' | '),
  );
  check(
    '三个点被标记为同一重叠组（groupSize=3、spread=true）',
    spread.every((s) => s.groupSize === 3 && s.spread === true),
    JSON.stringify(spread.map((s) => s.groupSize)),
  );
  const centroid = (list) => ({
    x: list.reduce((sum, p) => sum + p.x, 0) / list.length,
    y: list.reduce((sum, p) => sum + p.y, 0) / list.length,
  });
  const before = centroid(projected);
  const after = centroid(spread);
  check(
    '散开以组中心为圆心（组中心位移 < 0.01px，不会整体漂走）',
    Math.abs(before.x - after.x) < 0.01 && Math.abs(before.y - after.y) < 0.01,
    `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`,
  );

  // 390 画布：散开后仍要留在画布内，否则「看得到」不成立
  const NARROW = { width: 326, height: 300 };
  const narrowCamera = cameraForBounds(COUNTRY_BOUNDS, NARROW, 28, 14);
  const narrow = spreadOverlaps(
    SHANGHAI.map((p, i) => {
      const s = projectPoint(p.lng, p.lat, narrowCamera, NARROW);
      return { id: `house:${i}`, x: s.x, y: s.y };
    }),
  );
  check(
    '390 画布上散开后的三个点都在画布内',
    narrow.every((s) => s.x >= 0 && s.x <= NARROW.width && s.y >= 0 && s.y <= NARROW.height),
    narrow.map((s) => `${s.x.toFixed(1)},${s.y.toFixed(1)}`).join(' | '),
  );
  check('390 画布上散开后同样满足最小间距', spreadRespectsGap(narrow), `min=${SPREAD_MIN_GAP}`);

  // 名称标签要朝组外放：调用方按 offsetX / offsetY 的符号决定标签在上/左/右
  const above = narrow.filter((s) => s.offsetY < -4).length;
  const left = narrow.filter((s) => s.offsetY >= -4 && s.offsetX < 0).length;
  const right = narrow.filter((s) => s.offsetY >= -4 && s.offsetX >= 0).length;
  check(
    '390 上三点的朝外方向互不相同（上方 1 / 左 1 / 右 1，三个名称才排得下）',
    above === 1 && left === 1 && right === 1,
    `above=${above} left=${left} right=${right}`,
  );
  check(
    '组内位移的模等于散开半径（offsetX² + offsetY² 与组中心距离一致）',
    spread.every((s) => Math.abs(Math.hypot(s.offsetX, s.offsetY) - Math.hypot(s.x - before.x, s.y - before.y)) < 0.01),
    spread.map((s) => Math.hypot(s.offsetX, s.offsetY).toFixed(2)).join(','),
  );
  check('单点的组内位移为 0', spreadOverlaps([{ id: 'only', x: 42, y: 77 }])[0].offsetX === 0);

  // 城市视图（互不重叠）必须原样不动：城市视图的相机由 fitBounds 负责，不能错位
  const cityCamera = cameraForBounds(
    [
      [Math.min(...SHANGHAI.map((p) => p.lng)), Math.min(...SHANGHAI.map((p) => p.lat))],
      [Math.max(...SHANGHAI.map((p) => p.lng)), Math.max(...SHANGHAI.map((p) => p.lat))],
    ],
    CARD,
    44,
    14,
  );
  const citySpread = spreadOverlaps(
    SHANGHAI.map((p, i) => {
      const s = projectPoint(p.lng, p.lat, cityCamera, CARD);
      return { id: `house:${i}`, x: s.x, y: s.y };
    }),
  );
  check(
    '城市视图（点已被 fitBounds 拉开）不做任何错位',
    citySpread.every((s) => s.spread === false && s.groupSize === 1),
    citySpread.map((s) => s.spread).join(','),
  );

  // 传递闭包：A–B 20px、B–C 20px、A–C 40px，三个点必须同组（否则会出现「两两检查都过、整体仍重叠」）
  const chain = spreadOverlaps([
    { id: 'a', x: 100, y: 100 },
    { id: 'b', x: 120, y: 100 },
    { id: 'c', x: 140, y: 100 },
  ]);
  check(
    '链式相邻（A–B 20px、B–C 20px）也整体散开，且两两 ≥ 30px',
    chain.every((s) => s.groupSize === 3) && spreadRespectsGap(chain),
    chain.map((s) => `${s.x.toFixed(1)},${s.y.toFixed(1)}`).join(' | '),
  );

  // 单点不动：不能因为「附近没有别人」也挪位置
  const single = spreadOverlaps([{ id: 'only', x: 42, y: 77 }]);
  check('单点保持原位（不因散开逻辑被挪走）', single[0].x === 42 && single[0].y === 77 && single[0].spread === false);
}


// ---------------------------------------------------------------- 7. 城市清单 / 城市轮廓 / 小区几何（1.8.1）
{
  const {
    CITY_PRESETS,
    CITY_DATA_AS_OF,
    cityByAdcode,
    cityByKey,
    nearestCity,
    cityOfPoint,
  } = await import(join(WEB_SRC, 'lib', 'mapProviders.ts'));
  const { geoBounds, polygonsOf, searchBboxOf, polygonCenter } = await import(join(WEB_SRC, 'lib', 'geoPolygons.ts'));

  check('城市清单覆盖全国 370 个城市（363 地级 + 4 直辖市 + 港澳台）', CITY_PRESETS.length === 370, `实际 ${CITY_PRESETS.length}`);
  check('城市 key / adcode 全局唯一', new Set(CITY_PRESETS.map((c) => c.key)).size === 370 && new Set(CITY_PRESETS.map((c) => c.adcode)).size === 370);
  check('城市坐标全部落在合理经纬度范围（73–136E，3–54N）', CITY_PRESETS.every((c) => c.lng >= 73 && c.lng <= 136 && c.lat >= 3 && c.lat <= 54));
  check('城市数据日期标注为 2026-12-31', CITY_DATA_AS_OF === '2026-12-31', CITY_DATA_AS_OF);

  // 之前只有 40 个预设：抽查几个原先不在清单里的城市
  for (const [name, adcode] of [['北京', '110000'], ['上海', '310000'], ['唐山', '130200'], ['东莞', '441900'], ['苏州', '320500'], ['琼海', '469002'], ['香港', '810000']]) {
    const c = cityByAdcode(adcode);
    check(`城市清单包含 ${name}（${adcode}）`, Boolean(c && c.name === name), c ? c.name : 'missing');
  }
  check('1.7.x 拼音 key 可迁移到 adcode（hangzhou → 330100）', cityByKey('hangzhou')?.adcode === '330100');
  check('adcode 直接当 key 可用（330100 → 杭州）', cityByKey('330100')?.name === '杭州');

  // 定位我的城市：按真实坐标找最近城市
  check('nearestCity(杭州中心) → 杭州', nearestCity(120.16, 30.28)?.adcode === '330100');
  check('nearestCity(上海中心) → 上海', nearestCity(121.48, 31.23)?.adcode === '310000');
  check('cityOfPoint(杭州中心) 命中杭州（60km 半径口径）', cityOfPoint(120.16, 30.28)?.adcode === '330100');

  // 小区检索范围：±0.8° 且面积 ≤ 服务端上限 6 平方度
  const bbox = searchBboxOf({ lng: 120.1551, lat: 30.2741 }).split(',').map(Number);
  check('小区检索 bbox 为 w,s,e,n 且面积 ≤ 6 平方度', bbox.length === 4 && (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]) <= 6, bbox.join(','));

  // 城市轮廓几何：MultiPolygon 与 Polygon 都能取包围盒 / 展开成多边形
  const multi = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [[[[119.0, 29.0], [121.0, 29.0], [121.0, 31.0], [119.0, 31.0], [119.0, 29.0]]]] }, properties: { name: '杭州市' } },
      { type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [[[[121.5, 30.0], [122.0, 30.0], [122.0, 30.5], [121.5, 30.5], [121.5, 30.0]]]] }, properties: { name: '岛屿' } },
    ],
  };
  const b = geoBounds(multi);
  check('geoBounds 合并 MultiPolygon 外接矩形', Boolean(b) && b[0][0] === 119 && b[0][1] === 29 && b[1][0] === 122 && b[1][1] === 31, JSON.stringify(b));
  check('polygonsOf 把 MultiPolygon 展开成 2 个多边形', polygonsOf(multi).length === 2);
  check('geoBounds 对空集合返回 null', geoBounds({ type: 'FeatureCollection', features: [] }) === null);
  const center = polygonCenter(polygonsOf(multi)[0]);
  check('polygonCenter 返回环的经纬度均值', Boolean(center) && Math.abs(center.lng - 120) < 1e-9 && Math.abs(center.lat - 30) < 1e-9);

  // 城市轮廓取景：fitBounds 后整个城市边界都在画布内（以杭州约 1.2°×1.4° 的市域框为例）
  const hzBounds = [[118.35, 29.18], [120.72, 30.56]];
  const fitCity = cameraForBounds(hzBounds, CARD, 44, 11.5);
  const corners = [
    projectPoint(hzBounds[0][0], hzBounds[0][1], fitCity, CARD),
    projectPoint(hzBounds[1][0], hzBounds[1][1], fitCity, CARD),
  ];
  check(
    '城市轮廓取景：fitBounds(杭州全域, maxZoom 11.5) 四角都在画布内',
    corners.every((p) => p.x >= 0 && p.x <= CARD.width && p.y >= 0 && p.y <= CARD.height),
    JSON.stringify(corners),
  );
}


// ---------------------------------------------------------------- 8. 城市覆盖圈与首页卡片排序（1.8.2）
{
  const { coverageRadiusKm, circlePolygon, groundDistanceKm, DEFAULT_COVERAGE_KM, geoBounds, polygonsOf } = await import(join(WEB_SRC, 'lib', 'geoPolygons.ts'));
  const { moveWidget, DEFAULT_LAYOUT_ORDER } = await import(join(WEB_SRC, 'lib', 'widgetOrder.ts'));

  const hz = { lng: 120.1551, lat: 30.2741 };
  // 杭州市域轮廓的简化样例：东（约 113km）、西南（约 140km）两个远点，用来验证「覆盖半径 = 最远顶点距离」
  const far = [
    [121.2, 30.27],
    [119.0, 29.3],
  ];
  const sampleBoundary = {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [[far] ] }, properties: {} }],
  };
  const expectedMax = Math.max(...far.map(([lng, lat]) => groundDistanceKm(hz.lng, hz.lat, lng, lat)));
  const r = coverageRadiusKm(hz, sampleBoundary);
  check('coverageRadiusKm = 边界最远顶点距离向上取整', r === Math.ceil(expectedMax), `r=${r} expected≈${expectedMax.toFixed(2)}`);
  check('无轮廓时覆盖半径回退默认 60km', coverageRadiusKm(hz, null) === DEFAULT_COVERAGE_KM);

  const circle = circlePolygon(hz, r);
  const cb = geoBounds(circle);
  check('circlePolygon 生成单个多边形且闭合', polygonsOf(circle).length === 1 && polygonsOf(circle)[0][0].length === 65);
  check(
    '覆盖圆包住城市中心与边界上所有顶点（含取整边界 1km 容差）',
    far.every(([lng, lat]) => groundDistanceKm(hz.lng, hz.lat, lng, lat) <= r) && cb[0][0] < hz.lng && cb[1][0] > hz.lng,
    `bounds=${JSON.stringify(cb)}`,
  );
  const circleTop = groundDistanceKm(hz.lng, hz.lat, hz.lng, cb[1][1]);
  check('覆盖圆南北方向半径与设定半径一致（±2km）', Math.abs(circleTop - r) <= 2, `top=${circleTop.toFixed(1)} r=${r}`);

  // 首页卡片排序：上移/下移只在可见卡片之间交换；边界不动；隐藏项留在原槽位
  const order = [...DEFAULT_LAYOUT_ORDER];
  const moved = moveWidget(order, 'map', -1, []);
  check('moveWidget 上移：map 与 kpi 交换，顺序长度不变', moved[0] === 'map' && moved[1] === 'kpi' && moved.length === order.length);
  check('moveWidget 移到顶后不再上移（返回原顺序）', moveWidget(moved, 'map', -1, []).join(',') === moved.join(','));
  check('moveWidget 移到底后不再下移', moveWidget(order, 'activity', 1, []).join(',') === order.join(','));
  const withHidden = moveWidget(order, 'activity', -1, ['pending']);
  check(
    'moveWidget 跳过隐藏卡片：pending 隐藏时 activity 上移到 trend 前面、pending 槽位不动',
    withHidden[3] === 'activity' && withHidden[4] === 'pending' && withHidden[5] === 'trend' && withHidden.indexOf('pending') === order.indexOf('pending'),
    withHidden.join(','),
  );
}


console.log(`\n通过 ${passed} 项，失败 ${failed} 项`);
process.exit(failed === 0 ? 0 : 1);
