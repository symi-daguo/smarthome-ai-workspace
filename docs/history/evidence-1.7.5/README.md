# 1.7.5 打印验收记录

本目录记录 A4 报价单打印 / 导出 PDF 的实测结论，用于复核
[CHANGELOG](../../../CHANGELOG.md) 里 1.7.5 的打印修复。

> **PDF 不随仓库分发（1.7.19 清出）**：这四份 / 两份 PDF 是浏览器打印的二进制产物，
> 与 `artifacts/`、截图、dump 同属「体积大且随环境变化」的一类，仓库的 `.gitignore` 本来就
> 把它们挡在版本库外 —— 只有这两个 evidence 目录是例外。结论与复现方法保留在这里，
> 需要复核时按下面的步骤现场重打一份即可。

## 实测结论（当时用仓库外留存的那两份 PDF 逐页核对）

| 产物 | 内容 | 实测页数 | 每页行数 | 纸张尺寸 |
|---|---|---|---|---|
| 短单 | 3 行设备 + 1 项费用 | 1 | 3 | 594.96 × 841.92 pt（A4） |
| 30 行长单 | 30 行设备 + 1 项费用 | 3 | 16 / 14 / 0 | 594.96 × 841.92 pt（A4） |

长单第 3 页只有付款方式、质保与签章位，没有设备行；30 行设备全部出现在第 1–2 页，
逐行编号 01–30 无缺失。两份 PDF 的文本层都不含「打印 / 导出 PDF」工具条文字。

## 复现方法

1. 用真实数据启动 API 与前端（本仓库 `pnpm dev` 即可）。
2. 打开 `/quote?id=<报价单 id>` → 点「报价单预览」→ 浏览器打印并选择「另存为 PDF」。
3. 页面尺寸取 A4、边距默认；打印样式会把 `@page` 固定为 A4 纵向，
   只输出 body 下的打印 portal。

复核页数与纸张尺寸（仓库已带 `pdfjs-dist`，把 `<PDF 路径>` 换成你刚导出的文件）：

```bash
cd apps/api && node --input-type=module -e "
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import fs from 'node:fs';
const doc = await getDocument({ data: new Uint8Array(fs.readFileSync('<PDF 路径>')) }).promise;
const vp = (await doc.getPage(1)).getViewport({ scale: 1 });
console.log('pages', doc.numPages, 'size', vp.width.toFixed(2), 'x', vp.height.toFixed(2));
"
```
