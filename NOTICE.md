# 许可与第三方说明

本项目是**自由软件（Free Software）**，采用 **[GNU AGPL-3.0](./LICENSE)**
（`AGPL-3.0-or-later`，OSI 认可的开源许可）：

- **商用免费**：个人、门店、企业都可免费使用、修改、分发，**包括商业使用**（如给客户交付项目）。
- **二次开发必须开源**：修改后若**对外提供网络服务**，必须按 AGPL-3.0 向使用者提供修改后的完整源码。
- **想闭源分发**才需要另行取得商业许可。

> 说明：AGPL-3.0 是 OSI 认可的开源许可（此前短暂使用过的 PolyForm Noncommercial 不是）。
> 「开源」在这里的含义是**源码可得 + 可商用 + 衍生作品同样开源**，
> 既允许伙伴自由使用，也避免有人拿去做闭源商业产品白嫖社区成果。

**版权**：Copyright (c) 2026 smarthome-ai-workspace contributors · `SPDX-License-Identifier: AGPL-3.0-or-later`

> 以下为便于理解的中文补充说明（原在 LICENSE 顶部；现已移至本文件，LICENSE 只保留 AGPL-3.0 逐字标准正文，
> 以便 GitHub 自动识别许可）。补充说明不改变许可正文。

- **这是 OSI 认可的自由软件许可**：任何个人与企业都可免费使用、修改、分发，**包括商业使用**
  （例如在自己的门店部署、为客户交付项目）。
- **二次开发必须同样开源**：你若修改本项目并**对外提供网络服务**，必须按 AGPL-3.0 把修改后的
  完整源码提供给使用者 —— 防止有人拿去做闭源商业产品白嫖社区成果。
- **可以商用，但不能闭源**：商业使用无需事先授权；只有想**闭源分发**时，才需联系著作权人另行取得商业许可。
- 本项目按「现状」提供，**不提供任何明示或默示的担保**；使用者自行承担部署与合规责任。
- 本项目不含任何第三方 logo、商标或品牌素材；文中提及的产品或平台名称仅用于描述兼容性。
- 第三方依赖仍适用各自的许可条款，详见 [COMPLIANCE.md](./COMPLIANCE.md)。

## 部署定位

源码公开、可自部署，**注册即租户管理员、默认最高权限**：模型配置、额度发放、成员管理均可自助操作。
本项目不设付费墙、不做功能锁定（不设会员分级，这是刻意的定位差异）。

## 免责声明

- 本项目按「现状」（AS IS）提供，**不提供任何明示或默示的担保**，包括但不限于适销性、
  特定用途适用性与不侵权担保。
- 使用者自行承担使用、部署、二次开发与合规责任；因使用本项目产生的任何直接或间接损失，
  著作权人不承担责任。
- 本项目**不含任何第三方 logo、商标或品牌素材**。文档、示例数据与界面中出现的产品或平台名称，
  仅用于描述兼容性或使用场景，不表示任何隶属、代理或合作关系。
- 涉及支付、医疗、金融等受监管场景时，使用者须自行确认并满足适用的法律法规与行业要求。

## 独立实现声明

本项目的**功能形态与交互模式**参考了行业通行做法，但：

- **未取用任何第三方源代码**；
- **未使用第三方图片、图标、文案、商标等素材**——`apps/web/public/images/` 下所有图片均为
  本项目自行 AI 生成或自行绘制，制作口径见该目录的 [README](./apps/web/public/images/README.md)；
- 全部实现为自有代码，自有视觉体系（靛蓝主色 + 自有阴影/转角体系），不含他人品牌标识与配色。

> 这一点不是口头承诺：仓库里跑得起来的
> **`pnpm check:brand`** 会扫每一个交付文件，查第三方商标标记、公司名、
> 本机绝对路径链接与未登记的外链域名；新增域名必须人工确认后才能加白名单。
> 完整证据与核查方法见 [COMPLIANCE.md](./COMPLIANCE.md)。

开发过程中的调研材料遵循 clean-room 原则**仅本地留存、不入库**，
`.gitignore` 已明确排除。

## 第三方依赖

本项目自身采用 GNU AGPL-3.0，**不改变第三方依赖的授权**：
各依赖仍适用其原始许可，授权来自其各自权利人。直接依赖（生产 35 个 + 构建期）许可全部为宽松许可：

| 许可 | 主要依赖 |
|---|---|
| MIT | NestJS、React、Ant Design、Vite（构建期）、zod、pg、argon2、exceljs、pptxgenjs、dayjs、react-router-dom |
| Apache-2.0 | pdfjs-dist、Prisma Client、Prisma CLI、reflect-metadata、rxjs、@mozilla/readability |
| BSD-2-Clause | mammoth |
| BSD-3-Clause | maplibre-gl（客户地图渲染） |
| ISC | lucide |
| MIT 或 GPL-3.0-or-later（双许可，本项目取 MIT 一支） | jszip |

无 GPL / AGPL / SSPL 依赖被实际采用。Apache-2.0 组件的 NOTICE 与许可声明随包保留。

### 地图数据与底图的来源署名

客户地图（1.7.13）用到三类外部数据，许可与署名如下（逐项来源见
[资产来源清单](./docs/development/资产来源.md) 第八节）：

| 数据 | 来源 | 许可 | 署名 |
|---|---|---|---|
| 中国轮廓（含台湾省、港澳、海南省） | Natural Earth 1:50m `admin-0 countries` | 公有领域（public domain） | Natural Earth |
| 南海诸岛十段线 | OpenStreetMap relation 3939323（数据文件独立存放） | ODbL 1.0（**不在本仓库 AGPL 范围内**） | © OpenStreetMap 贡献者 |
| 城市底图瓦片（运行时加载，不随包分发） | OpenStreetMap 数据 + OpenFreeMap 开源样式 | 数据 ODbL 1.0；样式 BSD-3-Clause | © OpenFreeMap · © OpenStreetMap 贡献者 |

- **没有审图号**：随包的中国轮廓是开源占位数据，不是标准地图，不能作为行政边界依据；
  口径统一为「开源占位、无审图号、公开商用前替换标准地图」，
  详见资产来源清单。
- ODbL 要求「署名 + 衍生数据同许可」。十段线数据已**单独放到**
  `apps/web/src/data/boundary/tenDashLine.ts`，并附同目录 `LICENSE-ODbL`；
  该数据文件**不在**本仓库 LICENSE（AGPL-3.0-or-later）的授权范围内，
  按 ODbL 1.0 单独提供，与主程序许可并存、互不改变对方许可。
- 十段线是**开源占位数据**，未与标准地图逐点核对，也没有审图号；
  口径统一为「开源占位、无审图号、公开商用前替换标准地图」，不声称是标准地图口径。

桌面安装包与容器镜像同时随附：

- [LICENSE](./LICENSE)：本项目 AGPL-3.0 许可正文
- [NOTICE.md](./NOTICE.md)：本文件
- [COPYRIGHT-PostgreSQL.txt](./COPYRIGHT-PostgreSQL.txt)：内嵌 / 外置 PostgreSQL 的版权与许可声明

## 数据与密钥

- 仓库内**不含任何密钥**：`.env` 已被 `.gitignore` 排除，`.env.example` 仅提供占位值。
- 部署前请务必修改 `JWT_SECRET` 与 `SEED_ADMIN_PASSWORD`（生产模式下未修改会**拒绝启动**）。
- 用户上传的图片、视频与导出文件落在 `uploads` 卷，**不在版本控制内**。

## 贡献

欢迎提交 Issue 与 PR。请在提交前确保门禁全绿：

```bash
pnpm typecheck && pnpm build && pnpm smoke
```
