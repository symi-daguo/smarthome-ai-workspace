import type { QuoteTotals } from './quote-calc.js';

/**
 * 报价单文件导出（CSV / HTML 表格 .xls）。
 *
 * 原则是**按页面导出逐列对齐**：同样的列顺序与行序、同样的「改单价打 *」、
 * 同样的三级价格写法、同样的返利小数位、同样的 XLS 抬头。1.3.9 首版有四处
 * 与页面对不上（行序、第二行价格个数、返利小数位、XLS 副标题），1.3.10 逐处改齐，
 * 每一处都在 smoke 里有独立断言。
 *
 * 仍存的一处差异（写清楚，免得再被当成「一致」）：页面切到「按房间分组」视图时，
 * 页面导出会先按房间重排；接口没有「当前是哪个视图」这个上下文，一律按已保存的
 * **行序（sortOrder）**输出 —— 那正是页面默认（未分组）视图的顺序，也是用户
 * 在分组视图里拖动房间后被页面写回的顺序。
 *
 * 不引入 xlsx 依赖：现在 Excel/WPS 能直接打开 .xls(HTML)，换成二进制格式只会
 * 增加依赖与中文编码风险，属于「为看不出差别的事引入风险」。
 *
 * 输入是「行 + 费用 + totals + 品类名表 + 三级价格表」，不直接读库 ——
 * 便于用固定样例做对账。
 */

export interface ExportItem {
  /** 产品 id：查三级价格用；产品已删（外键置空）时为 null */
  productId: string | null;
  name: string;
  sku: string;
  barcode: string;
  snRule: string;
  spec: string;
  category: string;
  unit: string;
  warranty: number;
  pricingMode: string;
  qty: number;
  listUnitPriceCents: number;
  unitPriceCents: number;
  priceOverridden: boolean;
  costUnitPriceCents: number;
  rebateL1Bp: number;
  rebateL2Bp: number;
  rebateDesignerBp: number;
  subtotalCents: number;
  room: string;
  note: string;
  sortOrder: number;
}

/** 产品的三级价格（分）：指导 / 工程 / 经销 */
export interface ExportProductPrices {
  retailCents: number;
  projectCents: number;
  dealerCents: number;
}

export interface ExportFee {
  name: string;
  mode: string;
  fixedAmountCents: number;
  rateBp: number;
  amountCents: number;
  sortOrder: number;
}

export interface ExportLabel {
  room: string;
  x: number;
  y: number;
}

export interface QuoteExportInput {
  title: string;
  customerName: string;
  priceMode: string;
  currency: string;
  totals: QuoteTotals;
  items: ExportItem[];
  fees: ExportFee[];
  roomOrder: string[];
  planLabels: ExportLabel[];
  /** 品类 key → 中文名（品类字典是租户可自定义的，不能在前端写死） */
  categoryLabels: Record<string, string>;
  /** 产品 id → 三级价格（页面导出用的是产品对象上的三档；接口按 id 现查） */
  productPrices: Record<string, ExportProductPrices>;
}

/**
 * 导出单元格内容的中和处理：以 `= + - @`、制表符、回车开头的文本
 * 会被 Excel/WPS 当成公式（CSV 注入）。
 *
 * 只对**文本**加单引号前缀：金额是数字（或数字形态的字符串），
 * 负号后面跟数字的（如毛利为负的 `-120.00`）必须原样保留，
 * 加了前缀反而变成文本、求和全废。
 */
function neutralize(v: string): string {
  if (!v) return v;
  if (/^[=+@\t\r]/.test(v)) return `'${v}`;
  if (/^-(?!\d)/.test(v)) return `'${v}`;
  return v;
}

/** 分 → 导出单元格里的数字：整数元不带小数，否则两位；不带货币符号与千分位，方便 Excel 求和 */
function plainCents(cents: number): string {
  const n = Math.trunc(Number(cents || 0));
  return n % 100 === 0 ? String(n / 100) : (n / 100).toFixed(2);
}

/** 分 → 带千分位的元（合计行用，与前端 toLocaleString('zh-CN') 一致） */
function moneyCents(cents: number): string {
  return (Math.trunc(Number(cents || 0)) / 100).toLocaleString('zh-CN');
}

/** 基点 → 百分比文案：350 → "3.5"，1200 → "12"（前端费用百分比与返点都按这个口径显示） */
function percentText(bp: number): string {
  const n = Math.trunc(Number(bp || 0)) / 100;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

/** 本条实际采用的计价口径文案 */
function modeLabel(priceMode: string): string {
  return priceMode === 'project' ? '工程价' : '官方指导价';
}

function isPerOrder(it: { pricingMode: string }): boolean {
  return it.pricingMode === 'per_order';
}

/** 计件单位：按本单总价的产品写成「项」，否则用产品单位 */
function unitLabel(it: { pricingMode: string; unit: string }): string {
  return isPerOrder(it) ? '项' : it.unit || '台';
}

/** 质保：整年写「N年」，否则「N月」 */
function warrantyLabel(months: number): string {
  return months >= 12 && months % 12 === 0 ? `${months / 12}年` : `${months}月`;
}

/**
 * 导出行序：**已保存的行序**（sortOrder）。
 *
 * 1.3.9 曾在这里按房间重新分桶（roomOrder 优先），于是「客厅/卧室/客厅」这种交错行
 * 会被拆成「客厅/客厅/卧室」；而页面导出走的是页面自己的行数组，默认（未分组）
 * 视图就是原始行序 —— 同一张单导两次行序不一样。
 * 现在只按 sortOrder 输出：用户在分组视图里拖动房间时，页面已经顺手把新顺序
 * 写回行数组，所以「按房间排过序」这件事本来就已经落在 sortOrder 里。
 */
export function orderItems(items: ExportItem[]): ExportItem[] {
  return [...items].sort((a, b) => a.sortOrder - b.sortOrder);
}

/** 返利金额文案：与页面导出一致，固定一位小数（1800 分 → "18.0"） */
function rebateText(cents: number): string {
  return (Math.trunc(Number(cents || 0)) / 100).toFixed(1);
}

/** XLS 抬头的时间戳：沿用页面同一个写法（zh-CN 本地化串），保证两边抬头逐字一致 */
function exportTimeText(now: Date): string {
  return now.toLocaleString('zh-CN');
}

/**
 * 第二行的三级价格：`指导/工程/经销`（与页面导出同标签、同顺序、同个数）。
 *
 * 数据源是产品库当前的三档价（页面导出的也是产品对象上的三档）。
 * 产品行被删掉（外键置空）时只剩报价行快照里的两档：
 * 本单口径那一档用标准价，另一档无从得知 —— 如实用 `—` 表示，不编造数字。
 */
function priceTrio(item: ExportItem, input: QuoteExportInput): string {
  const p = item.productId ? input.productPrices[item.productId] : undefined;
  let retail: number | null = p ? p.retailCents : null;
  let project: number | null = p ? p.projectCents : null;
  if (!p) {
    if (input.priceMode === 'project') project = item.listUnitPriceCents;
    else retail = item.listUnitPriceCents;
  }
  const dealer = p ? p.dealerCents : item.costUnitPriceCents;
  const text = (v: number | null): string => (v === null ? '—' : plainCents(v));
  return `${text(retail)}/${text(project)}/${text(dealer)}`;
}

/** 房间展示序列：roomOrder 去重后，再把只在行里出现过的房间按首次出现顺序补上 */
export function roomSequence(items: ExportItem[], roomOrder: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const room of roomOrder) {
    if (room && !seen.has(room)) { seen.add(room); out.push(room); }
  }
  for (const it of [...items].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const room = it.room.trim();
    if (room && !seen.has(room)) { seen.add(room); out.push(room); }
  }
  return out;
}

interface LabelRow { room: string; x: number; y: number; count: number; subtotalCents: number }

/** 图上标签附表：坐标 + 该房间件数与小计（按展示顺序） */
function labelRows(input: QuoteExportInput): LabelRow[] {
  const stats = new Map<string, { count: number; subtotalCents: number }>();
  for (const it of input.items) {
    const room = it.room.trim();
    if (!room) continue;
    const cur = stats.get(room) ?? { count: 0, subtotalCents: 0 };
    cur.count += it.qty;
    cur.subtotalCents += it.subtotalCents;
    stats.set(room, cur);
  }
  const seq = roomSequence(input.items, input.roomOrder);
  return input.planLabels
    .filter((l) => seq.includes(l.room))
    .sort((a, b) => seq.indexOf(a.room) - seq.indexOf(b.room))
    .map((l) => ({ room: l.room, x: l.x, y: l.y, ...(stats.get(l.room) ?? { count: 0, subtotalCents: 0 }) }));
}

/** 生成 CSV（BOM + 与页面导出相同的列序、行序与附表顺序） */
export function buildCsv(input: QuoteExportInput): string {
  const esc = (v: string | number): string => `"${neutralize(String(v)).replace(/"/g, '""')}"`;
  const blanks = (n: number): string[] => Array.from({ length: n }, () => esc(''));
  const label = modeLabel(input.priceMode);
  const ordered = orderItems(input.items);
  const fees = [...input.fees].sort((a, b) => a.sortOrder - b.sortOrder);
  const labels = labelRows(input);

  const rows: (string | number)[][] = [
    [esc('全屋智能方案报价单'), esc(input.title || '未命名项目'), esc('客户'), esc(input.customerName || ''), esc('计价口径'), esc(label), ...blanks(5)],
    [esc('序号'), esc('房间'), esc('SKU'), esc('条码'), esc('SN 规则'), esc('品类'), esc('产品名称'), esc('规格'), esc('单位'), esc('数量'), esc(`单价(${label})`)],
    ...ordered.flatMap((it, i) => [
      [
        esc(i + 1), esc(it.room), esc(it.sku), esc(it.barcode), esc(it.snRule ? `${it.snRule}****` : ''),
        esc(input.categoryLabels[it.category] ?? it.category), esc(it.name), esc(it.spec), esc(unitLabel(it)), it.qty,
        esc(`${plainCents(it.unitPriceCents)}${it.priceOverridden ? '*' : ''}`),
      ],
      [esc(''), esc(''), esc('经销成本单价'), esc(moneyCents(it.costUnitPriceCents)), esc('指导/工程/经销'), esc(priceTrio(it, input)),
        esc('返点%（一/二/设计师）'), esc(`${percentText(it.rebateL1Bp)}/${percentText(it.rebateL2Bp)}/${percentText(it.rebateDesignerBp)}`), esc('质保'), esc(warrantyLabel(it.warranty)), esc('')],
    ]),
  ];

  // 服务及其他费用：设备之外的必收项，必须随单导出，否则客户看到的报价单和屏幕对不上。
  // 位置与页面导出一致：排在合计行**之前**，客户先看到「设备 + 服务」再看到总计。
  if (fees.length) {
    rows.push([esc('附表'), esc('服务及其他费用'), esc('费用名称'), esc('计费方式'), esc('金额/比例'), esc('计费基数'), esc('本项金额'), ...blanks(4)]);
    for (const f of fees) {
      rows.push([
        esc(''), esc(''), esc(f.name),
        esc(f.mode === 'fixed' ? '固定金额' : f.mode === 'percent' ? '按百分比' : '不另收费'),
        esc(f.mode === 'percent' ? `${percentText(f.rateBp)}%` : f.mode === 'none' ? '0' : plainCents(f.fixedAmountCents)),
        esc(f.mode === 'percent' ? plainCents(input.totals.deviceSubtotalCents) : ''),
        plainCents(f.amountCents),
      ]);
    }
  }

  rows.push([esc(''), esc('对外报价合计'), esc(moneyCents(input.totals.deviceSubtotalCents)), esc('服务费合计'), esc(moneyCents(input.totals.feeTotalCents)), esc('报价总计'), esc(moneyCents(input.totals.grandTotalCents)), ...blanks(4)]);
  rows.push([esc(''), esc('经销成本合计'), esc(moneyCents(input.totals.costTotalCents)), esc('毛利合计'), esc(moneyCents(input.totals.profitCents)), esc(''), esc(''), ...blanks(4)]);
  rows.push([
    esc(''), esc('一级返利(按进货额)'), esc(rebateText(input.totals.rebateL1Cents)),
    esc('二级返利(按进货额)'), esc(rebateText(input.totals.rebateL2Cents)),
    esc('设计师返利(按成交额)'), esc(rebateText(input.totals.rebateDesignerCents)), ...blanks(4),
  ]);

  // 户型图附表：坐标是归一化比例（0~1，左上角为原点），图本身另存 PNG 一起发给客户
  if (labels.length) {
    rows.push([esc('附表'), esc('户型图房间标注'), esc('房间'), esc('X(0~1)'), esc('Y(0~1)'), esc('件数'), esc('小计'), ...blanks(4)]);
    for (const l of labels) {
      rows.push([esc(''), esc(''), esc(l.room), l.x.toFixed(3), l.y.toFixed(3), l.count, plainCents(l.subtotalCents), ...blanks(4)]);
    }
    rows.push([esc('说明'), esc('坐标为 0~1 归一化比例，左上角为原点；户型图（含标注）单独导出为 PNG 与本表一同交付。'), ...blanks(9)]);
  }

  rows.push([esc('说明'), esc('以上价格与返利比例由部署者在产品中心维护，不含安装辅材与人工；实际成交价以合同为准。标 * 的单价为本次谈定单价，仅本次报价生效。'), ...blanks(9)]);

  // BOM 必须在，否则 Windows 上的 Excel 打开是乱码
  return `\ufeff${rows.map((r) => r.join(',')).join('\n')}\n`;
}

/** 生成 HTML 表格套 .xls（Excel/WPS 可直接打开，但不是原生 xls 二进制格式） */
export function buildXls(input: QuoteExportInput, now: Date = new Date()): string {
  const esc = (v: string | number): string => neutralize(String(v)).replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));
  const cell = (v: string | number, tag: 'td' | 'th'): string => `<${tag}>${esc(v)}</${tag}>`;
  const row = (cells: (string | number)[], tag: 'td' | 'th' = 'td'): string => `<tr>${cells.map((c) => cell(c, tag)).join('')}</tr>`;
  const head = (cells: (string | number)[], span: number): string => `<tr><th colspan="${span}">${esc(cells.join('　　'))}</th></tr>`;
  const label = modeLabel(input.priceMode);
  const ordered = orderItems(input.items);
  const fees = [...input.fees].sort((a, b) => a.sortOrder - b.sortOrder);
  const labels = labelRows(input);
  const title = input.title || '全屋智能';

  const html = [
    '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8">',
    `<title>${esc(title)}-报价单</title></head><body>`,
    '<table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse;font-family:sans-serif;font-size:12px">',
    head([`${title} 方案报价单`], 9),
    // 抬头四格按页面导出：客户 / 计价口径 / 设备合计 / 导出时间。
    // 1.3.9 这里写的是「报价单号」，与页面那份对不上 —— 同一张单两种抬头。
    head([`客户：${input.customerName || '未填写'}`, `计价口径：${label}`, `设备合计：${input.totals.deviceCount} 件`, `导出时间：${exportTimeText(now)}`], 9),
    row(['序号', '房间', '产品名称', '规格', '数量', '单位', '单价', '小计', '备注'], 'th'),
    ...ordered.map((it, i) => row([
      i + 1,
      it.room,
      it.name,
      it.spec,
      it.qty,
      unitLabel(it),
      plainCents(it.unitPriceCents),
      plainCents(it.subtotalCents),
      it.note || (it.priceOverridden ? `本次单价（标准价 ${plainCents(it.listUnitPriceCents)}）` : ''),
    ])),
    row(['', '', '', '', '', '设备合计', plainCents(input.totals.deviceSubtotalCents), '', ''], 'th'),
    ...(fees.length
      ? [
          head(['服务及其他费用'], 9),
          row(['', '费用名称', '计费方式', '金额/比例', '计费基数', '本项金额', '', '', ''], 'th'),
          ...fees.map((f) => row([
            '',
            f.name,
            f.mode === 'fixed' ? '固定金额' : f.mode === 'percent' ? '按百分比' : '不另收费',
            f.mode === 'percent' ? `${percentText(f.rateBp)}%` : f.mode === 'none' ? '—' : plainCents(f.fixedAmountCents),
            f.mode === 'percent' ? plainCents(input.totals.deviceSubtotalCents) : '—',
            plainCents(f.amountCents),
            '', '',
          ])),
        ]
      : []),
    row(['', '', '', '', '', '报价总计', plainCents(input.totals.grandTotalCents), '', ''], 'th'),
    ...(labels.length
      ? [
          head(['户型图房间标注（坐标为 0~1 归一化比例，左上角为原点；户型图含标注另存为 PNG）'], 9),
          row(['', '房间', 'X(0~1)', 'Y(0~1)', '件数', '小计', '', '', ''], 'th'),
          ...labels.map((l) => row(['', l.room, l.x.toFixed(3), l.y.toFixed(3), `${l.count} 件`, plainCents(l.subtotalCents), '', '', ''])),
        ]
      : []),
    head([
      fees.length
        ? '以上报价含上表列出的服务及其他费用；表外未列明的安装辅材与人工需另行约定，实际成交价以合同为准；标注「本次单价」的行为逐项谈定价，仅本次报价生效。'
        : '以上价格不含安装辅材与人工，实际成交价以合同为准；标注「本次单价」的行为逐项谈定价，仅本次报价生效。',
    ], 9),
    '</table></body></html>',
  ].join('');

  return `\ufeff${html}`;
}

/** 导出文件名（中文名走 RFC 5987，避免响应头乱码） */
export function exportFileName(input: QuoteExportInput, format: 'csv' | 'xls'): string {
  const base = `${input.title || '全屋智能'}-报价单`;
  return `${base}.${format}`;
}