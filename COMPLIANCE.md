# 源码公开与合规说明

这份文档回答一个问题：**这个仓库里有没有别人的东西？**

结论（截至 1.7.13 的核对范围）：**代码、界面素材与随包资产均为独立实现**，仓库内不含第三方源代码、
界面截图、成段文案、品牌 logo 或商标素材。本轮已处理的具体项：2 处源码注释与
1 个示例工作流模型文件名的中性化、5 张工具卡封面换成程序生成的纯几何 PNG、
历史文档里具名的第三方项目标识与品牌名改为中性行业描述、地图数据与底图的来源署名如实登记。

> 「已核对」不等于「已穷举证明」：品牌痕迹靠两道手段约束 ——
> 机器闸门（第四节，逐次提交自动跑）与人工抽读（改公开文档后的四步自查）。
> 两者都覆盖到「当前这一份内容」，但都不能替代对未来的穷举保证。

> 免责说明：本文是**工程侧**的自查与留档，不构成法律意见。
> 若涉及大额商业化、收到权利主张或特定法域的争议，请另找专业律师。

---

## 一、仓库里有什么、没有什么

| 维度 | 状态 |
|---|---|
| 产品名、Logo、配色、文案 | 全部自有 |
| 界面图片（`apps/web/public/images/`，38 张；全仓图片文件合计 42 个） | 全部为自行生成的示意图或渲染图 |
| 面向用户的文案 | 全部自写；无逐字重合 |
| 源码 | 全部自行编写 |
| 第三方依赖 | 35 个生产依赖，许可全部宽松（见下） |
| 过程材料 | 不入库，仅本地留存 |

项目自有品牌：**智能家居 AI 工作台**（产品）、**智居助手**（本项目自己的智能体名）。

## 二、第三方素材逐项审查

审查范围覆盖图片、字体、图标、示例数据与公开文档。结论分为
**通过 / 需替换 / 待确认** 三档：

| 类别 | 路径 | 数量 | 结论 | 依据与说明 |
|---|---|---|---|---|
| 方案配图 | `apps/web/public/images/cases/c1-c5.jpg` | 5 | 通过 | 自行生成；无 EXIF 作者/版权字段、无水印；抽样目视无文字与 logo |
| 生成工具署名元数据 | 4 张配图（`agents/a12.jpg`、`cases/c3.jpg`、`tools/tool-ai-canvas.jpg`、`tools/tool-geo.jpg`） | 4 | 通过 | 1.7.5 已移除 EXIF / XMP / IPTC 段（含 `photoshop:Credit`），图像像素未改动；`check:brand` 会复查 JPEG 元数据 |
| 智能体封面 | `apps/web/public/images/agents/a1-a13.jpg` | 13 | 通过 | 同上；设备为通用造型，无真实产品型号 |
| 工具卡封面 | `apps/web/public/images/tools/tool-*.jpg`、`tool-*.png` | 20 | 通过 | 自制抽象示意图；其中 10 张（问题反馈、定制智能体、设备点位、灯光点位、WiFi 热力图、彩平图、产品库、图文生图、区域出图、节日海报）已换成程序生成的纯几何 PNG，画面无可读界面文字，文件只有 `IHDR`/`IDAT`/`IEND` 段 |
| 品牌图形 | `apps/web/public/brand/app-mark.svg`、`app-logo.svg`、`favicon.ico`、`apps/desktop/build/icon.png` | 4 | 通过 | 自有矢量图形（S 字标 + 墨黑圆角底）；`favicon.ico`（32×32）与 `icon.png`（512×512）在 1.7.12 按 `app-mark.svg` 的几何重导，不再是另一套图形 |
| 字体 | 仓库内无 woff/ttf/otf 文件 | 0 | 通过 | 仅按名称引用系统字体与 SIL OFL 1.1 开源字体，不构成字体再分发 |
| 图标 | `@ant-design/icons`、`lucide` | — | 通过 | MIT / ISC 许可的通用图标，未使用任何品牌图标 |
| 示例工作流 | `apps/api/comfyui-workflow.json` | 1 | 通过 | 模型文件名已改为通用占位名 `your-model.safetensors`，未随包分发模型文件 |
| 源码注释 | `apps/api/prisma/migrations/20261019170000_plan_delivery_templates/migration.sql:9` | 1 | 通过 | 已改为「行业通行的弱电点位图规范」等中性表述，不含第三方课程/品牌名 |
| 源码注释 | `apps/web/src/data/planTemplates.ts:10` | 1 | 通过 | 与迁移注释统一为「通行的弱电点位图规范」中性表述 |
| 生态名称 | `apps/api/prisma/schema.prisma`、`seed.ts`、`smoke.ts`、`orders.service.ts` 等 | 若干 | 通过 | 示例数据里的厂商生态名改为通用描述（如「主流生态」）；**开放标准名保留**（Zigbee / Matter / Thread / KNX / Modbus），它们是公开标准，不属于任何一家厂商的品牌 |
| 本地材料 | `.ref-site/`、`replica/`、`.claude/skills/`、`.workbuddy/` | — | 通过 | 已被 `.gitignore` 排除且未跟踪，不进入交付物、不随包分发 |
| 地图轮廓与界线数据 | `apps/web/src/data/chinaOutline.ts`、`apps/web/src/data/boundary/tenDashLine.ts` | 2 | 通过（有条件） | 中国轮廓取自 Natural Earth 1:50m（公有领域），台湾与大陆合为同一个多边形；十段线取自 OpenStreetMap relation 3939323（ODbL），已拆为独立数据文件并附 `LICENSE-ODbL`，**不在仓库 AGPL 范围内**，已按 ODbL 要求署名。**不含审图号**，属开源占位数据，公开商用前必须替换为标准地图，见 [资产来源](docs/development/资产来源.md) 第八节 |
| 城市底图瓦片 | 运行时 `tiles.openfreemap.org` | — | 通过 | OpenStreetMap 数据（ODbL）+ OpenFreeMap 开源样式（BSD-3-Clause）；不入库、不随包分发，界面常驻「© OpenFreeMap · © OpenStreetMap 贡献者」署名 |

> 图片素材的制作约束与口径见 [apps/web/public/images/README.md](./apps/web/public/images/README.md)。
> `check:brand` 只扫文本文件，扫不到图片里的文字，因此图片侧另有「生成时禁止出现文字/logo/水印」的硬约束。

## 二·补、依赖漏洞审计

- 复审日期 **2026-12-31**（v1.8.3）：`pnpm audit --registry=https://registry.npmjs.org` 结果为 **0 条已知漏洞**。
- 修复方式遵守「不新增直接依赖」：全部在 `pnpm-workspace.yaml` 的 `overrides` 里用**精确版本选择器**把传递依赖顶到已修复版本（minimatch 11.0.31、@isaacs/nonrecursive-glob-match 1.1.14、semver 5.7.3 / 6.3.2 / 7.8.6、parse5 8.1.1、mysql2 3.27.0、js-yaml 4.3.3、es-toolkit 1.54.0、tar 8.2.3），所有目标版本发布均已超过 24 小时供应链窗口。
- 跨大版本顶版只有 tar（7.5.22 → 8.2.3，修复版只在 8.x）：仅 electron-builder 与 node-gyp 在**打包期**使用，tar 8 仍提供 CJS 入口且 `extract/create/c/x` 签名不变；已在 `electron-builder --mac --dir` 实跑打包通过。
- 上游无修复的 `sprintf-js`（最新版 1.1.3）以现存最新版登记，见 `pnpm-workspace.yaml` 注释。

## 三、依赖许可

35 个生产依赖逐个核对许可证：

| 许可证 | 数量 |
|---|---|
| MIT | 24 |
| Apache-2.0 | 7 |
| ISC | 1 |
| BSD-2-Clause | 1 |
| BSD-3-Clause | 1（maplibre-gl） |
| MIT **或** GPL-3.0-or-later（双许可，取 MIT） | 1（jszip） |

**没有任何 GPL / AGPL / SSPL 依赖被实际采用**。本项目自身以
**GNU AGPL-3.0**（`AGPL-3.0-only`）发布：商用免费、二次开发对外提供服务时须同样开源，
见 [LICENSE](./LICENSE)；第三方依赖**不因本项目许可变更而重新授权**，
仍适用其各自的原始许可。

## 四、机器闸门

「有没有漏进第三方品牌痕迹」不靠人记得检查，而是每次提交与 CI 自动跑：

| 闸门 | 管什么 |
|---|---|
| `pnpm check:brand` | 第三方商标标记、第三方公司名（含「公司名 + 动作」组合）、**第三方品牌词**（受控词表，字面量级拦截）、**第三方组织的代码托管路径**、本机绝对路径链接、**未登记的外链域名**（含裸域名）、**公开文档里的过程自述措辞**、**借鉴动词 + 专有名词**、**「学 / 学习 / 吸收 / 取自」+ 品牌词**、**图片与 PDF 元数据里的作者/版权/署名/GPS**（JPEG / PNG / ICO / PDF）、**文件名里的品牌词**、**二进制正文里的英文品牌词与本机路径** |
| `pnpm check:docs` | 相对链接失效、表格列数不齐、代码块未闭合、标题跳级 |
| `pnpm smoke` | 功能与越权行为（500+ 条断言） |

`check:brand` 的域名白名单只放**公开服务**（模型厂商 API、包镜像仓库、官方文档站、
许可正文站点）。新增外链域名必须人工确认后显式加白名单 —— 也就是说
**每引入一个新域名，都是一次有记录的审查**，而不是「反正没人看」。

闸门还拦一类容易被忽略的痕迹：**自曝借鉴来源的措辞**（如「照搬某项目」）。
域名只能证明访问过某个站点，而这句话直接证明「代码是从谁那儿拿的」。
判据取「借鉴动词 + 专有名词」同时成立，避免把「照抄上一轮的结论」
这类正常工程用语误判成问题 —— 闸门天天误报就等于没有闸门。

同一原则还体现在三处边界上：

- **开放标准放行**：Zigbee / Matter / Thread / KNX / Modbus / BACnet / MQTT / ONVIF
  是公开标准名，代码与文档必须能正常写，绝不进品牌词表。
- **模型服务商放行**：它们是部署者自填 Key 的 API 提供方（与域名白名单同一口径），
  不写清楚就配不了模型；**部署平台**（macOS / Windows / 代码托管）同理。
- **有正常词义的中文词按组合拦**：「涂鸦」在本项目里是「客户在图上涂鸦选区」这个功能动作，
  只有跟「生态 / 云 / 平台 / IoT / 智能」组合时才按厂商名拦截。

每条规则都做了反向测试（往受跟踪文件里写入命中样例，确认精确报错，撤掉后恢复全绿），
避免出现「规则写了但从不生效」的假绿。

## 五、残余风险与边界

说清楚「哪里还有不确定性」，比说「完全没有风险」有用：

1. **界面整体外观的争议空间。** 著作权保护「表达」不保护「想法 / 方法 / 功能」，
   但个别法域对 GUI 作品有更宽的保护。本项目已做实质差异化：产品名、Logo、
   配色体系、文案、数据库模型、代码结构全部自有，界面也是重新设计的。
2. **商业混淆（不正当竞争）而非著作权。** 真正的残余风险不是「代码像」，
   而是「消费者误以为两者有股权 / 代理关系」。应对方式是产品名、Logo、署名全部自有。
3. **本项目不做的事。** 不使用第三方商标与 logo 素材、不暗示合作关系、
   不转售第三方资产；文档与示例中的平台名称仅作描述性引用。
4. **本仓库的生成物。** 桌面安装包内含的 PostgreSQL、Prisma、Electron 等
   均为各自上游的开源许可组件，许可声明随包分发。
5. **地图边界与审图号。** 随包的中国轮廓（Natural Earth，公有领域）与十段线
   （OSM relation 3939323，ODbL；独立数据文件 + `LICENSE-ODbL`，不在仓库 AGPL 范围内）
   是**开源占位数据，没有审图号**，不能作为行政边界依据，也不具备公开商用资质；
   口径统一为「开源占位、无审图号、公开商用前替换标准地图」。
   城市底图瓦片从境外域名运行时加载（不入包），内网部署未放行该域名时自动降级为内置示意底图。

## 六、相关文件

| 文件 | 作用 |
|---|---|
| [LICENSE](./LICENSE) | 本项目许可（GNU AGPL-3.0） |
| [NOTICE.md](./NOTICE.md) | 许可说明、免责声明与第三方依赖声明 |
| [资产来源清单](./docs/development/资产来源.md) | 图片 / PDF 与地图数据的逐项来源、许可与署名 |
| [scripts/check-brand.mjs](./scripts/check-brand.mjs) | 品牌与合规闸门脚本 |
| [scripts/check-docs.mjs](./scripts/check-docs.mjs) | Markdown 渲染闸门脚本 |
| [COPYRIGHT-PostgreSQL.txt](./COPYRIGHT-PostgreSQL.txt) | 内嵌 / 外置 PostgreSQL 的版权与许可声明 |
| [CHANGELOG.md](./CHANGELOG.md) | 版本变更记录 |
