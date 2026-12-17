# 1.7.6 报价单 A4 打印复验

本目录保存 1.7.7 前端改动后对 **1.7.6 报价单 A4 打印口径**的复打产物，用于复核
[CHANGELOG](../../../CHANGELOG.md) 与
[使用指南](../../usage/使用指南.md#3-报价单-a4-文档) 里的分页承诺：

- 只输出 A4 纵向纸面，应用外壳 / 侧栏 / 弹窗遮罩 / 打印工具条都不进入 PDF；
- 表头每页重复、行内不拆分，长单不缺行。

## 产物

| 文件 | 内容 | 实测页数 | 每页行数 | 纸张尺寸 | 文本层 |
|---|---|---|---|---|---|
| [quote-short-a4.pdf](quote-short-a4.pdf) | 3 行设备 + 1 项服务费 | 1 | 3（01–03） | 594.96 × 841.92 pt（210 × 297 mm，A4 纵向） | 无「打印 / 导出 PDF / 关闭」工具条文字 |
| [quote-30rows-a4.pdf](quote-30rows-a4.pdf) | 30 行设备 + 1 项服务费 | 2 | 第 1 页 01–18、第 2 页 19–30 | 594.96 × 841.92 pt（A4 纵向） | 行号 01–30 全部存在、无缺失 |

长单第 2 页开头重复表头（房间 / 产品 / 规格 / 单位 / 数量 / 单价 / 小计），
随后是第 19–30 行设备，再往下是费用、合计、付款方式、质保、有效期与签章位。

## 生成方式（可复现）

本机没有数据库与 Docker，PDF 不是从线上单据导出的，而是用**同一份打印结构和打印样式**复打：

1. 按 `apps/web/src/components/QuoteDocument.tsx` 的输出结构排 A4 文档
   （`.quote-doc-sheet` 表格、费用、合计、条款、签章位）；
2. 套用 `apps/web/src/styles.css` 里 `@page A4 portrait`、`.quote-doc-sheet` 与
   `@media print` 的规则（宽 190mm、表头 `table-header-group`、行内 `break-inside: avoid`）；
3. 用本机 Chromium 打印：
   `chrome --headless=new --no-pdf-header-footer --print-to-pdf=out.pdf file://quote-30.html`。

样例数据为固定虚构值（示例客户 / 示例门店），不含任何真实客户信息。

## 复核方法

```bash
# 页数与纸张尺寸（仓库已带 pdfjs-dist）
cd apps/api && node --input-type=module -e "
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import fs from 'node:fs';
const d = new Uint8Array(fs.readFileSync('../../docs/history/evidence-1.7.6/quote-30rows-a4.pdf'));
const doc = await getDocument({ data: d }).promise;
const vp = (await doc.getPage(1)).getViewport({ scale: 1 });
console.log('pages', doc.numPages, 'size', vp.width.toFixed(2), 'x', vp.height.toFixed(2));
"
```

期望输出 `pages 2 size 594.96 x 841.92`。
