# 智能家居 AI 工作台

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](./LICENSE)
[![Version](https://img.shields.io/badge/version-1.8.5-informational.svg)](./CHANGELOG.md)

> 当前版本：**1.8.5** · 许可：[GNU AGPL-3.0](./LICENSE)（自由软件：商用免费，二次开发须同样开源）
> · 文档索引：[docs/README.md](./docs/README.md) · 设计契约：[DESIGN.md](./DESIGN.md)

**在线界面预览**：[https://www.cnsymi.cn/smarthome-ai-workspace/](https://www.cnsymi.cn/smarthome-ai-workspace/)（展示页源码在 [`docs/showcase/index.html`](./docs/showcase/index.html)，纯静态页面，无外部脚本与第三方统计）

给智能家居门店用的一套 AI 工作台：把客户的需求变成**可交付的方案、效果图、视频和报价单**，
交到客户手上，方案还能在 PPT 里继续改。门店的活是碎的（聊天记录 → 表格 → PPT → 网盘 → Excel），
这套系统把「需求 → 方案 → 效果图/视频 → 点位 → 报价 → 交付」接成一条，各环节引用同一份需求与产品库，
不会出现「报价单上的产品跟方案里对不上」；**生成类动作**（建档、方案、出图、出视频、提取）
走 HTTP API 由你的 Agent 调用，界面负责管理与查看。逐页说明见 [使用指南](./docs/usage/使用指南.md)。

不收费、无充值 / 套餐 / 会员；模型用你自己的账号，数据存在你自己的机器上。部署两条路径：
**下载桌面版安装使用**，或**用自己的服务器跑 Docker** —— 源码公开、可自部署，不是别人托管的云服务。

---

## 快速开始

平台支持：**macOS arm64**（`.dmg`/`.zip`）与 **Windows x64**（`.exe`/`.zip`）；Linux 暂无预构建包，请用 Docker 自部署。
**macOS 包已做 Developer ID 签名、Apple 公证并装订**（v1.8.0 起，可直接打开）；
**Windows 包当前为 unsigned（未签名）构建**：首次运行有 SmartScreen 提示（点「更多信息 → 仍要运行」），功能不受影响。
发布流水线在仓库 secrets 未配置签名凭据时会自动降级输出 `-unsigned` 包（见[桌面打包方案](./docs/deployment/桌面打包方案.md)）。

### 一、桌面版

安装包在 [Releases](https://github.com/symi-daguo/smarthome-ai-workspace/releases) 下载，文件名形如
`smarthome-ai-workspace-<版本>-<平台>.<扩展名>`，未签名的包在文件名中带 `-unsigned`（已签名的 macOS 包不带此后缀）
（`<版本>` 与根 [VERSION](./VERSION) 一致；v1.6.6 / v1.6.7 的资产不可用）。默认账号 `13800000000` / `Admin@123456`，登录后进
「系统管理 → 模型配置」填模型接口并点「连通性测试」。数据在 macOS `~/Library/Application Support/智能家居AI工作台/`、
Windows `%APPDATA%\智能家居AI工作台\`；换机用「个人中心 → 令牌与备份」导出全库 JSON。

### 二、Docker 部署（自己的服务器）

```bash
git clone https://github.com/symi-daguo/smarthome-ai-workspace.git
cd smarthome-ai-workspace
cp .env.example .env      # 至少改下面四项
docker compose up -d --build
```

起来后访问 `http://<你的域名>:5173`。容器启动时自动跑迁移与种子；数据库与 API 端口只绑回环地址，外部访问一律走前端同源 `/api`。

```bash
# 四项必填（留空则容器拒绝启动）
JWT_SECRET=$(openssl rand -hex 32)          # 公开默认值 = 人人可伪造登录
POSTGRES_PASSWORD=$(openssl rand -hex 24)   # 公开默认值 + 公网 IP = 别人的数据库
SEED_ADMIN_PHONE=<你的手机号>；SEED_ADMIN_PASSWORD=$(openssl rand -base64 18)
LLM_API_KEY=<你的模型 key>                   # 对话模型至少填一个
SECRETS_KEY=$(openssl rand -hex 32)         # 模型 Key 静态加密，不配会明文落库
REGISTRATION_MODE=closed                    # 默认关闭注册，账号由管理员创建
```

- `SECRETS_KEY` 当长效密钥保管（改了它已加密的 Key 就解不开，只能重填）；旧库改 `.env` 里的口令
  **不生效**，需 `ALTER USER smarthome PASSWORD '<新口令>';`。
- 可选品牌 `BRAND_NAME` / `BRAND_LOGO_URL`（留空=内置默认）。
- **只支持部署在根路径**：不支持挂在 `https://<你的域名>/smarthome/` 这类子路径下，
  需要区分入口请用独立域名或端口（细节见[运维手册](./docs/deployment/运维手册.md#跨域csp-与访问路径1719)）。

### 三、本地开发

```bash
cp .env.example .env && pnpm install && docker compose up -d db
pnpm db:migrate && pnpm db:seed && pnpm dev    # web 5173 + api 3080
```

## 架构与目录

| 目录 | 内容 |
|---|---|
| `apps/api` | NestJS 12 + Prisma 7 + PostgreSQL 18，25 个业务域模块（共 29 个 Nest 模块）；`prisma/schema.prisma` 是数据模型唯一事实源 |
| `apps/web` | React 19 + Ant Design 6 + Vite 8，35 个页面组件（React.lazy 按路由拆包）；`lib/planPages.ts` 是交付页序唯一来源；`src/tokens.css` 是设计 token 单一来源（见 [DESIGN.md](./DESIGN.md)） |
| `apps/desktop` | Electron 桌面壳，内嵌 PostgreSQL 与本地 API |
| `deploy` / `scripts` | 升级回滚脚本（`upgrade.sh`）；门禁、备份、恢复与运维脚本 |
| `docs` | 使用 / 开发 / 部署 / 合规 / 历史文档（[索引](./docs/README.md)）；审查记录（`docs/reviews/`）与历史归档 |

对外只有一套 HTTP API；能力清单以 `apps/api/src/agent/manifest.ts` 为唯一事实源，
「清单 ↔ 真实路由」有双向漂移断言守着。数据模型与实现取舍见
[架构与实现说明](./docs/development/架构与实现说明.md)。

---

## 常用命令

```bash
pnpm dev            # web 5173 + api 3080（端口固定：5174 / 3081 禁用）
pnpm build          # api + web + desktop 编译；pnpm typecheck 三个包类型检查

# 提交前跑与 CI 完全一致的门禁（顺序不要改，跑完不再改文件）
pnpm typecheck && pnpm check:docs && pnpm check:brand && pnpm check:design \
  && pnpm check:templates && pnpm check:pptx && pnpm check:plan-html && pnpm check:release-signing \
  && pnpm check:map && pnpm build && pnpm smoke && pnpm check:backup

pnpm ops:backup          # 备份数据库与 uploads 卷（manifest + SHA256）
bash deploy/upgrade.sh   # 备份 → 构建 → 迁移 → 重启 → 健康检查（失败自动回滚）
```

门禁口径与踩过的坑见 [AGENTS.md](./AGENTS.md)。

---

## Agent / MCP 接入

系统对外是一套完整 HTTP API（**21 个分组、240 条操作**，以
`apps/api/src/agent/manifest.ts` 为唯一事实源），每条操作都声明所需权限、标注会不会删数据；
Agent 读一次能力清单就能上手。采集端入站（1.8.0）：内容提取 `transcript` 支持 `X-Idempotency-Key` 幂等；
接单 `POST /api/orders/intake` 带 `source=digital-human` 自动建档并返回 `orderId`
（设 `AUTO_DRAFT_PLAN=1` 时异步生成未发布的 DRAFT 方案草稿，可经 `POST /api/orders/:id/draft-plan` 手动重试）。

```bash
# 1) 建机器账号（只能 Key 登录，权限走现有 RBAC）
curl -X POST http://127.0.0.1:3080/api/agent/service-accounts \
  -H "Authorization: Bearer <登录 token>" -H 'Content-Type: application/json' \
  -d '{"name":"数据分析 Agent","roleKey":"viewer"}'
# 2) 签发 Key（只返回一次，库里只留可吊销记录）
curl -X POST http://127.0.0.1:3080/api/agent/keys \
  -H "Authorization: Bearer <登录 token>" -H 'Content-Type: application/json' \
  -d '{"name":"ci-runner","ttlDays":90,"serviceAccountId":"<服务账号 id>"}'
# 3) 读能力清单（effective=1：按权限过滤，只列真正调得动的）
curl -H "Authorization: Bearer <API Key>" 'http://127.0.0.1:3080/api/agent/manifest?effective=1'
```

技能包：登录后「系统管理 → 模型配置」底部可复制 Markdown（或
`GET /api/admin/model-config/agent-skillpack`），与 [Agent 接入指南](./docs/usage/Agent接入指南.md) 同源。
两道安全网：**全量审计**（写操作记谁 / 何时 / 接口 / 状态码 / 耗时 / 请求体摘要，不存明文）
与**操作前快照**（破坏性操作可还原数据库行；已消耗算力撤不回）。

---

## 升级与备份

```bash
git pull                 # 或解压新版本源码到同一目录
bash deploy/upgrade.sh   # 顺序固定：备份 → 构建 → 迁移 → 重启 → 健康检查
```

退出码 `0` 成功 / `1` 已回滚 / `2` 需人工介入。回滚是「回到升级前那一刻」，
升级**期间**写入的数据会一起回退（挑没人用的时段做）；迁移都是「只加不改」，旧代码仍能跑。
宿主直装 PostgreSQL 的部署用同一脚本，加 `BACKUP_DB_MODE=host` 等变量；备份 / 恢复 / 清理口径见
[使用指南 §10](./docs/usage/使用指南.md#10-备份恢复与版本升级1714) 与[运维手册](./docs/deployment/运维手册.md)。

---

## 文档索引

| 分类 | 入口 |
|---|---|
| 使用 / 开发 | [使用指南](./docs/usage/使用指南.md) · [Agent 接入指南](./docs/usage/Agent接入指南.md) · [架构与实现说明](./docs/development/架构与实现说明.md) · [协作与发布流程](./docs/development/协作与发布流程.md) · [迭代路线图](./docs/development/迭代路线图.md) |
| 设计规范 | [DESIGN.md](./DESIGN.md)（唯一设计契约：token、组件、页面模板、无障碍、例外登记为零） · [UI 规范化审查与遗留闭环记录](./docs/reviews/1.8.4-UI规范化审查.md) |
| 部署 | [运维手册](./docs/deployment/运维手册.md) · [桌面打包方案](./docs/deployment/桌面打包方案.md) |
| 合规 / 历史 | [COMPLIANCE.md](./COMPLIANCE.md) · [NOTICE.md](./NOTICE.md) · [迭代与走查记录](./docs/history/README.md) · [CHANGELOG](./CHANGELOG.md) |

发布由 `.github/workflows/release.yml` 一条流水线产出（镜像 + 三平台安装包），
只允许 `main` 上的提交发布，版本只认根 [VERSION](./VERSION)；
macOS arm64 安装包在 v1.8.0 起已签名并公证（资产名不带 `-unsigned`，v1.8.1 同口径）；Windows 安装包为 `-unsigned`；
仓库 secrets 未配置签名凭据时，流水线自动降级输出 `-unsigned` 包；
签名、公证与 unsigned 降级的细节见 [桌面打包方案](./docs/deployment/桌面打包方案.md)。

---

## 许可证

[GNU AGPL-3.0](./LICENSE)（`AGPL-3.0-only`）—— **自由软件：商用免费，二次开发须同样开源**。

- 个人、门店、企业都可免费使用、修改、分发，**包括商业使用**；修改后**对外提供网络服务**
  必须向使用者提供修改后的完整源码，只有闭源分发才需另行取得商业许可。按「现状」提供，不提供担保；
  界面与资产均为自研，不含第三方 logo / 商标；第三方依赖各自适用其宽松许可，
  见 [COMPLIANCE.md](./COMPLIANCE.md) 与 [NOTICE.md](./NOTICE.md)。

欢迎试用、提 Issue、提 PR：觉得别扭的地方、想要的功能、踩到的坑都可以说，
每一版改了什么写在 [CHANGELOG](./CHANGELOG.md) 与 [历史记录索引](./docs/history/README.md)。
