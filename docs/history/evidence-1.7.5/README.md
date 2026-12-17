# 1.7.5 打印验收证据

本目录保存 A4 报价单打印 / 导出 PDF 的实测产物，用于复核
[CHANGELOG](../../../CHANGELOG.md) 里 1.7.5 的打印修复。

## 产物

| 文件 | 内容 | 实测页数 | 每页行数 | 纸张尺寸 |
|---|---|---|---|---|
| [quote-short-a4.pdf](quote-short-a4.pdf) | 3 行设备 + 1 项费用 | 1 | 3 | 594.96 × 841.92 pt（A4） |
| [quote-30rows-a4.pdf](quote-30rows-a4.pdf) | 30 行设备 + 1 项费用 | 3 | 16 / 14 / 0 | 594.96 × 841.92 pt（A4） |

长单第 3 页只有付款方式、质保与签章位，没有设备行；30 行设备全部出现在第 1–2 页，
逐行编号 01–30 无缺失。两份 PDF 的文本层都不含「打印 / 导出 PDF」工具条文字。

## 复现方法

1. 用真实数据启动 API 与前端（本仓库 `pnpm dev` 即可）。
2. 打开 `/quote?id=<报价单 id>` → 点「报价单预览」→ 浏览器打印并选择「另存为 PDF」。
3. 页面尺寸取 A4、边距默认；打印样式会把 `@page` 固定为 A4 纵向，
   只输出 body 下的打印 portal。

命令行复核（本机无 `pdftotext` 时可用仓库已有的 `pdfjs-dist`）：

```bash
(cd apps/api && node -e "import('pdfjs-dist/legacy/build/pdf.mjs').then(async ({getDocument})=>{const fs=await import('node:fs');const doc=await getDocument({data:new Uint8Array(fs.readFileSync('../../docs/history/evidence-1.7.5/quote-30rows-a4.pdf'))}).promise;console.log('pages',doc.numPages);})")
```
