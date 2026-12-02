# CHANGELOG

本项目遵循语义化版本（SemVer）。**1.0.0 起对 API 生效稳定性承诺。**

## [1.3.14] - 2026-12-02

**合规许可落地 + 六项功能修复 + 全站响应式**：许可从 MIT 切换为 PolyForm Noncommercial 1.0.0
（源码公开、免费非商业使用）；对审查发现的第三方课程/品牌注释与示例模型文件名做中性化；
补齐额度账本、审计与快照、客户档案编辑与接单转报价、交付打包超时、Agent/媒体/知识库、
模型配置六处缺口；窄屏下的表格与操作区统一换行。能力清单仍 **191 条 / 19 组 / 27 破坏性**
（本次不新增端点），README 与《Agent 接入指南》的数字保持同源。

### 合规与许可

- **LICENSE 改为 PolyForm Noncommercial 1.0.0**：源码公开、个人与非商业场景免费，
  **禁止任何商业用途**，商业使用须事先取得书面授权；NOTICE 同步补充免责声明与
  「不因本项目许可变更而重新授权第三方依赖」的说明。
- **COMPLIANCE / README / NOTICE 口径统一**：不再自称 MIT / 开源，统一为
  「源码公开、可自部署」；第三方依赖许可表补上 jszip 双许可（取 MIT）与 Apache-2.0 组件说明。
- **三处文案中性化**：迁移注释与 `planTemplates.ts` 中的第三方课程/品牌名改为
  「行业通行的弱电点位图规范」；`comfyui-workflow.json` 的模型文件名改为通用占位名
  `your-model.safetensors`，仅改注释与数据文案，不动逻辑。
- **`check:brand` 白名单**新增许可正文站点 `polyformproject.org`（LICENSE 需给出许可原文 URL）。

### 功能修复

- **额度账本守恒**：历史平台租户直接写余额、没有对应发放记录，导致「余额 / 已使用 / 总额度」
  三个数字互相矛盾。seed 增加幂等校准（按差额补一笔期初账本），个人中心补上
  `tenant:token:grant` 权限对应的「发放额度」入口，总额度改为按账本累计发放计算。
- **审计与快照可查可回滚**：新增「审计与快照」页面（`platform:audit:view`），
  平台管理员可看到登录/注册这类还没有租户上下文的部署级记录；恢复快照需输入 ID 前 8 位确认。
  审计摘要口径统一为 **SHA-256 前 128 位（32 位十六进制）**，schema、拦截器与页面三处一致。
- **客户档案编辑与接单转报价**：接单页支持回填并 PATCH 修改已有客户档案；
  面积统一去重单位后展示（避免「128㎡㎡」）；详情页「进入报价」带上 `orderId`，
  新建报价单时回填客户与项目抬头，并显示「关联接单」标记。
- **交付打包超时**：打包会先合成讲解音频，前端 120 秒默认超时会在音频阶段被掐断。
  交付打包单独使用 700 秒超时（与 nginx 800 秒留出余量）；超时文案明确「服务端可能仍在打包，请稍后重试」。
- **Agent / 媒体 / 知识库**：智能体重名返回可读的中文 409（不再是英文码原样弹窗）；
  已软删但方案/图纸仍引用的素材继续可读，交付包与 `/floorplan` 读取口径一致；
  知识库选择文件只入待上传列表、可逐个移除，上传中禁用重复提交，卡片标题补 Tooltip。
- **模型配置一致性**：恢复 `.env` 默认后清除所有命名方案的 active 标记，首页不再出现
  「方案名 + 实际 env 模型」的矛盾组合；对话默认 `max_tokens` 提到 4096，
  避免推理模型把预算耗在思考上导致正文为空。

### 响应式适配

- `PageHeader` 的操作区改为可换行；户型工具条、视频工作台两栏、知识库标签与个人中心存储按钮组
  在窄屏下自动换行；团队页三张表补横向滚动（`scroll.x`），不再挤压列宽。

### 验证

- `typecheck`、api build、web build 通过。
- 真 Postgres + 真 HTTP smoke：**817/817**（1.3.14 新增 1 条模型配置断言）。
- `check:docs`、`check:brand`（414 个已跟踪文件）、`check:templates`（146 项）、
  `check:pptx`（6 项）、`check:backup`（21 项）全绿。
- 桌面端 macOS arm64 dmg / zip 已用 Developer ID 构建并公证；Windows x64 exe / zip 由 CI 构建。

## [1.3.13] - 2026-12-01

**报价单后端化阶段 3**：页面不再自己算钱，金额、费用、导出、客户分享四处全部收敛到服务端
同一份实现；客户只读页落地，作废/过期/链接无效三种情形各有各的话术。
能力清单 **190 → 191 条**（新增试算端点，仍是 19 组 / 27 破坏性），
README 与《Agent 接入指南》的条数同步。

### 新增

- **`POST /api/quotes/preview`（`quote:read`）试算，不落库**：按给定口径与费用算出
  设备小计 / 费用小计 / 总计 / 成本 / 毛利 / 三级返利，并逐行返回单价与小计。
  与整单替换共用 `quote-calc.ts` 的同一份取整实现（百分比费用按设备小计逐项取整），
  写库前的 int4 越界判定也在试算里先做一遍 —— 不能等用户照着屏幕上的数字跟客户谈完，
  保存时才报「金额溢出」。只读岗位（财务）也能用同一份口径核对报价。
- **客户只读报价页 `/share/quote/{token}`**：无需登录，微信内直接打开；读的是定稿时
  **冻结的版本**（门店事后改稿不影响客户手里这一版），只含对外字段（无成本/毛利/返利/备注）。
- **`QuoteVersion.revokedShareToken`**（迁移 `20261201190000_quote_share_revoked_token`）：
  作废时 `shareToken` 照旧清空（库里不留可读凭证），另存一份只为回答「这条链接是被作废的」。
  公开读接口仍是 **404**（不暴露资源是否存在），正文 `code` 区分
  `QUOTE_SHARE_VOID` / `QUOTE_SHARE_EXPIRED` / `QUOTE_SHARE_NOT_FOUND`。

### 改动

- **报价页金额全部改问服务端**：每次改动 350ms 防抖调一次试算，屏幕上的行小计、费用金额、
  合计、成本、毛利、返利都来自服务端返回；`lib/quoteFees.ts` 删掉 `feeAmount` / `feesTotal`，
  页面不再存在第二套金额规则。「屏幕 79695、导出 79694」这类对自己人也说不清的事被从结构上消掉。
- **导出改调 `GET /api/quotes/{id}/export`**：与 Agent 拿到的文件是同一份实现，不再本地拼 CSV/XLS。
- **保存 / 定稿 / 撤回 / 作废 / 分享 / 删除 / 历史**接齐阶段 2 的后端能力：有未保存改动时
  定稿、分享、导出都会被拦下；非草稿状态整页只读，要改先撤回；分享给出客户页完整地址，
  可关闭、可重新开通；作废需填原因并二次确认。
- **产品已删除的行**按临时项提交快照（不再回传一个已不存在的 productId），历史单仍可保存。

### 验证

- 真 Postgres + 真 HTTP smoke：**816/816**（1.3.13 新增 8 条断言）。
- 真 HTTP 端到端（本机）：建单 → 试算 → 保存（试算与保存的合计、费用逐分相等）
  → 定稿 → 分享 → 公开 JSON 读取（无成本/毛利/返利泄漏）→ 不存在的 token 返回
  `404 QUOTE_SHARE_NOT_FOUND`。
- 真浏览器核验：客户页无登录渲染（设备清单、百分比费用 3.5%、总计 ¥3,379.28 三项与接口一致）；
  登录后报价页添加产品，行小计与总计卡片均由 `/api/quotes/preview` 返回值渲染。
- `typecheck` / api build / web build 通过。

## [1.3.12] - 2026-12-01

**1.3.11 报价单阶段 2 的审查收口**：两条高危 + 三条中危 + 三条低危逐条钉住，
只改报价域与审计拦截器的快照时机，不新增端点（能力清单仍 190 条 / 19 组 / 27 破坏性）。
每一处都有独立断言，且并发那条是**先复现再修** —— 同一份 smoke 在修复前为 **794/808**
（红在 H1/H2/L1/L2/L3/M3 六处，共 14 条），修复后 **808/808**。

### 高危

- **H1 定稿与改内容并发会让已定稿单的内容与冻结版本永久错位**：
  `POST /issue` 的抢占条件原来只有 `status='draft'`。「读 → 抢占」之间插进来的整单替换
  会让 revision +1、内容已变，而冻结用的仍是前一次读到的那份数据；定稿后内容只读，
  这条错位再也修不回来。现在抢占条件是 `status='draft' AND revision=<读到的那一份>`，
  冻结数据在**抢占成功之后**于同一事务内重读（冻结的那一份就是抢占到的那一份），
  冲突方 409 `QUOTE_REVISION_CONFLICT` 并回带 `currentRevision`。
- **H2 改抬头不参与版本判定**：抬头走 `PATCH /{id}`，原来不动 revision，而定稿按 revision
  复用版本行 ——「定稿 → 分享 → 撤回 → 改标题 → 再定稿」会命中同一 revision 的旧版本行，
  客户链接里恒为旧标题（改动在库里、在客户眼里没发生）。现在抬头变更同样 **+1 revision**，
  再定稿会冻结新版本；旧链接仍指向它当时冻结的那一版（冻结语义不变）。

### 中危

- **M1 分享页不可点却写成可点**：`sharePath` 指向的 `/share/quote/{token}` 前端页面属
  **阶段 3，当前仓库没有这条路由**，浏览器里点开会被 SPA 兜底到登录页。
  本版更正 1.3.11 的表述（见该版条目下的更正段）：当前可用的是
  `GET /api/public/quotes/{token}` 返回的 JSON，客户页面待阶段 3 落地后可点。
- **M2 定稿断言替换时丢了字段级校验**：补回 `createdById`，以及快照内
  `items` / `fees` / `customerPhone` / `planLabels` / `roomOrder` 的逐字段断言
  （原来只比一个 `totals.grandTotalCents`，「冻了个空快照但合计对」也能过）。
- **M3 失败的删除也打整租户自动快照**：审计拦截器原来「先落库再放行」，被 400/409 挡回的
  删除（例如 confirm 串写错）也会留下十几 KB 的整租户副本，连点三次就把保留窗口里
  真正有用的那份挤出去。现改为**执行前只读数据、成功后才落库**
  （`AgentService.collectSnapshot` / `saveSnapshot`）：失败请求照常写审计行
  （`ok=false`、无 `snapshotId`），成功请求恰好一份自动快照。

### 低危

- **L1** `DELETE /api/quotes/{id}/share` 的 `closed` 改为**实际清空**的链接数
  （只数本来带 token 的版本行），不再把「从未分享过」的版本也算进去。
- **L2** 详情里的 `shareToken` / `sharePath` / `shareExpiresAt` 按权限投影：
  没有 `quote:write`（财务只读）一律 `null` —— 那是客户只读链接的凭证，
  只读岗位不该凭它把整单内容转发到租户之外。有写权限的账号行为不变。
- **L3** `GET /api/public/quotes/{token}` 单独一条 `RATE_LIMIT_SHARE` 限流桶
  （默认 60 次/分/IP，`.env.example` 已登记），不与全局 300 次/分/IP 共用额度。
  它是全站唯一免鉴权的业务读端点：共用额度时，一条外发链接的流量能挤掉同一出口 IP 下
  店员与管理端的所有请求。

### 验证

- 真 Postgres + 真 HTTP smoke：**808/808**（新增 11 条断言）。
- **H1 的真并发复现**（不是只加断言）：测试侧事务先 `SELECT … FOR UPDATE` 锁住那一行、
  锁内把内容改掉再提交，让定稿请求恰好卡在「读过数据 → 抢占」之间 ——
  修复前 `conflict=0 / ok=3 / mismatch=3`（定稿成功，但冻结版本的 revision/合计/行数
  与报价单当前值对不上）；修复后三轮全部 409 `QUOTE_REVISION_CONFLICT`，
  且「已定稿」的单里冻结版本与当前内容逐项相等。
- 抬头参与版本判定后，`PATCH` 会让 revision +1，因此阶段 1 里几处写死的 revision 断言
  同步顺延（1→2→3→4）；`typecheck` 通过、`check:brand` 0 违规。
- 能力清单与 README /《Agent 接入指南》的条数不变（本版不新增端点）。

## [1.3.11] - 2026-12-01

**报价单后端化阶段 2（定稿 / 版本 / 作废 / 分享 / 删除）**：只改报价域与能力清单，
前端 `QuoteStudio` 本版**不动**（接服务端合计是阶段 3）。

### 新增端点

- `POST /api/quotes/{id}/issue`（`quote:write`）：草稿 → `issued`，并在**同一事务**里
  冻结一个不可变版本（`QuoteVersion`）。定稿后 `PUT content` / `PATCH` 一律
  **409 `QUOTE_NOT_EDITABLE`** —— 客户手里那份必须能原样重放，不能店员这边改一处、客户那边另一个数。
- `POST /api/quotes/{id}/reopen`（`quote:write`）：`issued` → `draft`，可继续改；
  已冻结的版本与客户旧链接都保留。作废单不可撤回（`void` 是终态）。
- `POST /api/quotes/{id}/void`（`quote:write`）：`reason` 必填（1-200 字），
  状态置 `void`、数据全留、**立即掐断全部分享链接**；重复作废 409 `QUOTE_ALREADY_VOID`。
- `POST /api/quotes/{id}/share`（`quote:write`）：为**最新定稿版本**开通客户只读链接。
  已存在且未过期时返回同一 token（幂等，不让客户手里的链接失效）；
  轮换 = 先 `DELETE /share` 再重新开通。
  > **更正（1.3.12）**：这里「客户只读链接」指的是 `GET /api/public/quotes/{token}` 这个
  > **JSON 端点**。响应里的 `sharePath`（`/share/quote/{token}`）是阶段 3 的客户页面路由，
  > 本版前端**还没有这条路由**，直接点开会落到登录页 —— 不要把它当成可点链接对外发。
- `DELETE /api/quotes/{id}/share`（`quote:write`）：清空该单全部版本的 token，旧链接立即 404。
- `DELETE /api/quotes/{id}`（**`quote:delete`**）：物理删除（行/费用/版本随外键级联），
  `confirm` 必须是该单的 `quoteNo`，不匹配返回 400 `CONFIRM_MISMATCH` 并回显正确值；
  返回体显式带 `irreversible: true`，避免调用方当成可撤销操作。
  留档场景一律走「作废」——这两件事的语义分工写进了 manifest 的说明。删除属破坏性操作，
  全局审计拦截器会先自动打快照，动作本身（含状态码与快照 id）照常进审计。
- `GET /api/public/quotes/{token}`（免鉴权）：按版本上的 `shareToken` 读**冻结版本**，
  白名单投影（无成本/毛利/返利/条码/SN 规则/备注/订单号/内部 id），
  `Cache-Control: no-store`；作废、过期、token 不存在一律 404（不区分「不存在」与「失效」）。
  独立 controller 注册，避免被主控制器的 `@Get(':id')` 抢先匹配。

### 版本语义修正（对 1.3.10 的回退）

1.3.10 为「有表无写入路径」补了「每次整单替换写一条版本」。副作用是**最新版本可能是草稿快照**，
于是「为最新定稿版本开通分享」会把还没给客户看过的草稿发出去。
本版改为：**版本只在定稿时冻结**，草稿期不写；同一 `revision` 只冻结一次
（`reopen` 后未改内容又定稿时复用原版本行，不重建 —— 那一行的 token 可能已经发出去了）。

### 分享链接有效期

- `QuoteVersion` 新增 `shareExpiresAt`（迁移 `20261201170000_quote_share_expiry`，可空）。
  `POST /share` 可带 `ttlDays`（1-365，默认 30 天）。
- 过期判定放在**读接口**（命中过期即 404），**不起定时任务**：定时任务要管进程生命周期、
  多实例还要防重入，而读时比一次时间戳是零成本。过期后重新 `POST /share` 会换发新 token，
  旧 token 保持 404。
- 相对于方案 §8.12「本期不加 expiresAt」：本次需求明确要求验证分享 token 过期，
  故以「可空 + 读时判定 + 默认 30 天」落地，不做定时扫描、不做续期接口。

### 权限与清单

- 权限档位不变（`quote:read` / `quote:write` / `quote:delete` 三档，1.3.2 已就位，
  存量 `tenant_admin` 的回填在 `20261201110000_delete_tier_and_media_soft_delete` 里）。
  本版把删除端点真正挂上 `quote:delete`：财务与销售调用删除一律 403。
- `TeamPage` 的 `quote:delete` 中文名由「删除产品与自定义品类」改为
  「删除产品、自定义品类与报价单」（动作覆盖面变了，名表要跟着说人话）。
- 能力清单 `quote` 分组新增 7 条（**183 → 190 条**，分组数仍 19），破坏性操作 **26 → 27**；
  README 与《Agent 接入指南》的数字同步。

### 数据与文档

- 备份清单（40 张）与操作前快照清单（33 张）自 1.3.9 起已含报价四张表，本版**无变化**；
  新增列 `shareExpiresAt` 随表导出/还原，不需要新增清单条目。
- 阶段 1 的「整单替换追加版本」smoke 断言改为「草稿期不生成版本」；
  新增 30 条阶段 2 断言，覆盖：定稿冻结与重复定稿、定稿后不可改、
  分享幂等与路径、公开页白名单与 `no-store`、改稿后旧链接内容不变、
  重新定稿轮换新链接、关闭分享/作废后 404、时间过期与重新开通、
  跨租户四类动作 404、财务/销售/管理员三身份、删除确认串与级联清空、删除审计与自动快照。

## [1.3.10] - 2026-12-01

**1.3.9 报价单后端化的审查收口**：只改报价域，不动其它模块；三条高危、四条中危逐条钉住，
每一处在 smoke 里都有独立断言（不是「改了就算」）。

### 高危

- **H1 计价口径不能单改**：`PATCH /api/quotes/{id}` 不再接受 `priceMode`（传了 400 并指向整单替换）；
  改口径改由 `PUT /{id}/content` 的 `priceMode` 完成 —— 口径、行标准价、合计在**同一事务**里一起换，
  不会出现「抬头写工程价、金额还是指导价」的单。
- **H2 金额溢出不许 500**：入参 schema 把单个金额收到 100 万元（`QUOTE_MAX_CENTS`）、数量收到 9999；
  「单价 × 数量 × 行数」仍可能顶出 int4 的，写库前统一判一次，越界返回
  **400 `QUOTE_AMOUNT_OVERFLOW` 并指出是哪个字段**。列类型不变（仍是 `INTEGER`），
  不再让 Postgres `22003` 冒成 500。
- **H3 409 回报的是陈旧 revision**：冲突时在事务内**重读**当前 `revision` 再返回，
  调用方按提示重提即可通过（1.3.9 回的是开事务前读到的旧值，照着提示重提还是 409）。

### 中危

- **M1 在途幂等重放**：同一个 `clientRequestId` 的首次请求还在写时，由 201 空壳改为
  **409 `QUOTE_CREATE_IN_PROGRESS` + `Retry-After`**（与 media 的 `GENERATION_IN_PROGRESS` 同状态）。
  幂等键同时加上 `quote-create:` 前缀，并保留对 1.3.9 无前缀旧键的只读兼容 ——
  升级后弱网重试不会为同一个请求再建一张单。
- **M2 导出与页面逐处对齐**（四处）：行序改为已保存的行序（不再按房间重新分桶）、
  每行第二格改回「指导/工程/经销」三个价、返利固定一位小数、XLS 抬头第四格改为导出时间
  （**报价单号随之不再出现在导出文件里** —— 页面那份本来就没有，要对齐只能如此，
  需要单号随单发给客户时再单独提一版口径）；
  顺带把费用附表挪到合计行之前、百分比计费基数去掉千分位。
  仍然只在一种情形下不同：页面开「按房间分组」视图时页面会先按房间重排 ——
  这条写进了 `quote-export.service.ts` 头注释，不再笼统宣称「一致」。
- **M3 版本快照真正落库**：整单替换成功即追加一条 `QuoteVersion`（内容快照 / `revision` /
  操作人 / 时间 / 合计），1.3.9 建了表却没有任何写入路径、详情里的版本摘要永远是空的。
  阶段 2 的定稿与分享链接**本版不做**。
- **M4 谈定价标记**：改为「显式给了 `unitPriceCents` 即标记」，与页面导出的 `*` 同判据 ——
  按标准价谈定也是一次逐项谈定，不因金额恰好相等而丢标记。

### 其它

- 导出单元格中和 `= + - @`、制表符、回车开头的文本（前置单引号），防 CSV/HTML 公式注入；
  负号后跟数字的金额原样保留，避免把毛利为负的行变成文本。
- `planImageAssetId` 校验存在性、软删与租户归属，跨租户与不存在同样返回 400（不泄漏资源存在性）。
- 文档更正：1.3.9 的 smoke 数字 **19 → 21 条**（实际新增条数）；
  《架构与实现说明》数据模型 **36 → 40 张**并补上报价四张表。
- 措辞收口：`quote-calc.ts` 头注释与能力清单不再宣称「唯一实现 / 完全一致」——
  前端 QuoteStudio 仍保留自己的 totals 与本地导出，**去重是阶段 3**，本版不做。

### smoke

新增 24 条断言，覆盖：口径不能单改（400 且不落库）、整单替换改口径后行价与合计同步、
409 重读当前 revision（并发 4 发恰好一次成功且冲突值等于当前值）、
在途重放 409 + `Retry-After`、旧键兼容、金额/数量上限与溢出 400、
版本行落库、谈定价显式标记、导出四处对齐与公式中和、底图越权 400。

## [1.3.9] - 2026-12-01

**报价单从「浏览器内存」搬进数据库（阶段 1）**：`/quote` 页面此前没有任何持久化，
刷新即失，Agent 既读不到历史报价、也没有结构化入口能生成一张报价单 ——
「接单 → 报价 → 方案 → 成交」唯一断链的一环。

本版只做**落得下来、读得出来**：建表 + 保存 + 按订单/客户查历史 + 导出。
前端 QuoteStudio 与它的本地导出**一行未改**（阶段 3 才切换），零回归风险。

### 数据模型（4 张新表，纯新增）

- `Quote` / `QuoteItem` / `QuoteFee` / `QuoteVersion`，迁移
  [20261201150000_quote_backend](apps/api/prisma/migrations/20261201150000_quote_backend/migration.sql)。
- 金额一律**整数分**、比率一律**整数万分比**：前端「改单价」允许两位小数（129.9 元），
  费用允许 `3.5%`，用浮点会让合计出现 `0.30000000000000004`。
  产品库仍是整数元，两者之间**只有一个换算点**（`quote-calc.ts` 的 `priceToCents`）。
- 客户不建主数据表：`customerName` + `customerPhone` 快照 + 可选 `orderId` 回溯来源订单。
- `status` 用 TEXT 不建 enum（与 `order.status` 一致），新增状态不必做 enum 迁移。
- 迁移对 `CREATE ... IF NOT EXISTS` 与 `DO $$ ... EXCEPTION WHEN duplicate_object` 双保险，
  重复执行不会让 `migrate deploy` 挂掉把整个 api 拖死。

### 接口（`/api/quotes`，6 条，全部租户隔离，跨租户 404）

| 方法与路径 | 用途 | 权限 |
| --- | --- | --- |
| `GET /api/quotes` | 列表：`?status&orderId&customer&from&to&limit&cursor` | `quote:read` |
| `POST /api/quotes` | 新建（可带 `orderId` 带出客户，`clientRequestId` 幂等） | `quote:write` |
| `GET /api/quotes/{id}` | 详情：抬头 + 行 + 费用 + 合计（含 `display`）+ 版本摘要 | `quote:read` |
| `PATCH /api/quotes/{id}` | 只改抬头 | `quote:write` |
| `PUT /api/quotes/{id}/content` | 整单替换内容，`revision` 乐观锁，过期 409 | `quote:write` |
| `GET /api/quotes/{id}/export` | 导出 `?format=csv\|xls`（与页面导出的四处差异已在 1.3.10 修齐） | `quote:read` |

- 不带 productId 的行是临时项（客户自带设备 / 一次性服务），`name` 必填；
  带 productId 的行由服务端从产品库（公共库 + 本租户）取快照，客户端只给 id、数量与谈定价。
- `pricingMode=per_order` 的行数量强制为 1，避免同一笔钱既按设备计一遍又按费用计一遍。
- 幂等复用既有 `IdempotencyRecord`（`kind=quote-create`）：Agent 超时重试不会建出两张不同单号的报价。
- 导出**不引入 `xlsx` 依赖**：继续用 HTML 表格套 `.xls`，现在 Excel/WPS 就能打开。

### 权限

`quote:read` / `quote:write` / `quote:delete` 三档在 1.3.2 已就位（含存量 `tenant_admin` 回填），
本版**不新增 action**，只把报价接口按档挂上去：财务（`quote:read`）能看不能改，
删除端点留到阶段 2 开放。

### 备份与快照

- 备份清单 36 → **40 张表**（`quote` + 三张子表）；漏掉子表会让恢复后「只剩抬头、行和费用凭空消失」。
- 操作前快照 29 → **33 张表**：报价单是客户的成交凭证，删了必须能还原。

### 能力清单

`quote` 分组新增 6 条（177 → **183 条**，分组数仍 19），README 与《Agent 接入指南》的数字同步。

### smoke

新增 21 条：金额口径逐分相等（设备 770.00 + 费用 26.95 = 796.95）、
成本/毛利/返利同口径、`per_order` 数量强制为 1、谈定价覆盖标记与 `*` 导出、
`revision` 过期 409 且不落半份内容、按订单/客户查历史、幂等只建一张、跨租户 404、
财务只读、viewer 403、CSV 带 BOM 与 XLS 类型、导出不存在 404、快照覆盖四张表。

## [1.3.8] - 2026-12-01

**产物路径形态**：库里还有 101 条存活记录的 `filePath` 带 `uploads/` 前缀，只有在
「CWD=`apps/api` 且 `UPLOAD_DIR=./uploads`」时才不 404，换启动目录或换挂载就整片失效。

### 规范

- 库里的 `filePath` 一律存**相对 UPLOAD_DIR 根目录**的路径：正斜杠、不带 `uploads/` 前缀，
  如 `2026-12-01/3f2a.png`；物理位置 = `join(绝对根, filePath)`。
- 根目录只在 `uploadRoot()`（[upload-paths.ts](apps/api/src/media/upload-paths.ts)）解析一次，
  `MediaService` / `plans` / `narration-audio` / `plan-package` / `backup` 全部改走它，
  不再各自 `config.get('UPLOAD_DIR')` 后拼相对路径。

### 迁移

`apps/api/prisma/migrate-upload-prefix.ts`（容器启动链里跟在 `prisma migrate deploy` 之后，
也可手动 `pnpm --filter @app/api prisma:migrate-uploads`）：

- 只处理确实以 `uploads/` 开头的行；
- **先挪文件、后改库**：旧代码把文件落在 `<根>/uploads/...`，只改库等于把能用的行改成 404；
- 目标已在规范位置（重复执行）→ 只改库；源与目标都不存在（上一轮清理已物理回收的软删行）
  → 整行跳过，`deletedAt` 一律不动。
- 本地库实跑：**命中 162 行 → 改写并挪动 139、文件缺失跳过 23**。

### 读取兼容

`resolveStoredPath()` 对旧值**显式裁掉前缀**再 join，不靠「试哪个路径存在」来猜：
迁移漏改一条时文件已被挪到规范位置，旧值照样读得到；判定只认前缀，读哪个文件可预期。

### 写入

上传接口（图片/视频）不再把 `uploads/` 写进 `filePath`，新行一律是规范值。

### smoke

新增 8 条：新值可读、文件落在 `<根>/<filePath>`、旧值（`uploads/` 前缀）仍读同一个文件、
迁移裁前缀并挪文件、迁移跳过文件缺失的行且不动 `deletedAt`、迁移后存活行无前缀、
子进程 `CWD=/tmp` 仍解析到同一绝对路径。

### 验证

typecheck / build / smoke（722/722）/ 五道 check 全跑。

## [1.3.7] - 2026-12-01

**1.3.5/1.3.6 复审剩下的四条。** 密钥脱敏、清洗迁移、缺表兼容、`ok` 语义、TokenCenter、
TaskBall 门控六项判定通过，不动。

### 1. 静态守卫本身不够硬（中）

上一版的守卫能被三处「合法写法」绕过，本轮把它做实：

- **引号状态**：`jsxAttrs` 的花括号配平遇到引号里的 `>` 会提前截断。库里已有实证
  `ModelConfig.tsx:465` 的 `title="配置优先级：本页保存的在线配置 > .env 默认值。"`，
  这次恰好没漏检，但 `<Drawer title="导出 > 明细" width={800}>` 就会静默漏检。
  现在逐字符扫描时同时维护引号状态（`"` `'` 反引号内不判 `>`，反引号里的 `${}` 不影响
  花括号深度），并在扫描前剥掉行注释与块注释。
- **防呆口径**：原来只数「标签个数」，注释里留一句旧写法就能凑数。现在只统计
  **剥注释后、且至少带一个属性**的标签（本文库 Drawer/Alert 基本不带 `key`，用「有属性」
  等价表达「真实使用点」），注释里的旧写法不再计入。
- **门控位置**：`gateBeforeRequest` 原来比的是全局首次 `indexOf` 匹配的请求路径字符串，
  注释里先出现该路径就会误判，且不知道比较的是哪一次请求。改为「门控必须出现在
  **它所在组件**里第一处 `api(` / `api<类型>(` 之前」，并先剥注释。
  （不能按「文件首个 api(」判：MainLayout 上方的顶栏额度胶囊、KnowledgeBase 上方的
  外部知识库卡片都是别的组件，它们的请求本来就在前面。）

### 2. `parseDaysQuery` 遇到重复参数会 500（低）

`?beforeDays=1&beforeDays=2` 传给控制器的是 `string[]`，`raw.trim()` 抛 TypeError 变成 500。
改为 `typeof raw !== 'string'` 时直接 400（`BEFORE_DAYS_INVALID` / `DAYS_INVALID`）。

### 3. 清洗迁移的验证口径可复现（中低）

「129 行 / 330 份 / 残留 0」标注为**命中行数**口径，并给出可复制查询：

```sql
SELECT count(*) FROM "ChangeSnapshot"
 WHERE data::text ~* '"(apiKey|comfyApiKey)"\s*:';
```

迁移只动数据库，**`uploads/backups` 旧文件不在范围内**；这一条与清理命令写进
《运维手册》的升级清单。

### 4. `effectivePermissions` 的 fail-open（低）

`activeTenantId` 有值却匹配不到成员关系时，原来 `?? memberships[0]` 会退回第一条成员关系——
等于给不属于当前租户的人发权限。改为回退空集；只有完全没有 `activeTenantId` 时才用第一条。

### 验证

typecheck / build / smoke / 五道 check 全跑。守卫有效性另做自证：临时插入
`<Drawer title="导出 > 明细" width={800}>` 后 smoke 当场变红（Drawer 违规 1 处），
删掉后恢复绿。

## [1.3.6] - 2026-12-01

**端到端重验剩下的四条。** 1.3.5 已通过的部分不动。

### 1. 任务球无条件轮询（`TaskBall.tsx`）

`/api/canvas/tasks` 要 `content:read`，但任务球对整个布局渲染、挂载即拉取：
没有该权限的角色每次整页加载先吃一次 403，之后还按 60 秒空闲节奏与失败退避（最长 5 分钟）
一直重打。现在按当前租户的 `effectivePermissions` 判断 —— 无权限不请求、不排程（并停掉
可能在跑的定时器）、连浮球入口都不渲染。

### 2–3. antd 6 弃用属性清零

- `Drawer width → size`：`PlanStudio.tsx`、`ImageCanvas.tsx`（1.3.5 已改）与移动端抽屉
  `MainLayout.tsx` 三处，复审只找到两处，第三处在主布局里。
- `Alert message → title`：`Quota.tsx`、`OrderStudio.tsx`、`ImageStudio.tsx` 各一处。

### 4. `/favicon.ico` 404

模板只声明了 `icon.svg`，浏览器/外链探测仍会请求 `/favicon.ico` 并拿到 404。补 32×32
`public/favicon.ico`（品牌紫圆角 + 白色房子，与 `icon.svg` 同一视觉），并在 `index.html`
里声明 `<link rel="icon" href="/favicon.ico" sizes="32x32" />`。

### 防回归

smoke 新增静态守卫：扫 `apps/web/src` 下全部 `.tsx`，`Drawer` 不得再出现 `width=`、
`Alert` 不得再出现 `message=`（按组件名限定，普通 div 与 Modal 的 `width` 不受影响）。
属性扫描按花括号配平，不会因为属性里的箭头函数 `=>` 提前截断；另有一条断言确认扫描面
真的覆盖到这两个组件，避免守卫退化成空转。

### 验证

typecheck / build / smoke / 五道 check 全跑。

## [1.3.5] - 2026-12-01

**1.3.3 + 1.3.4 复审不通过的八条。** 已经真闭环的（软删两处、唯一键冲突、rolePermission 主路径、
反馈授权收紧）不动，本版只修下面这些：

### 1. 脱敏漏了 `comfyApiKey`（高）

`redactScopeConfig` 只 `delete apiKey`，ComfyUI 的 `comfyApiKey` 是同一类凭据，仍然明文进
`ChangeSnapshot.data`、进备份文件、进 `uploads/backups`。现在两个 Key 一起删，投影分别给
`hasKey` 与 `hasComfyKey`，`stripProjectionFields` 同步清掉这两个标记。

### 2. 导出的快照整表原样带出（中高）

`GET /api/admin/backup` 把 `changeSnapshot` 整表导出，而脱敏只作用于 `modelSetting` / `modelProfile`
两行、管不到快照里的 `data` —— 1.3.3 之前的历史快照会连明文 Key 一起进下载文件与 `uploads/backups`。

- 导出时 `changeSnapshot` 一律输出空数组（`data` 只是本地还原点的副本，导出没有恢复价值）。
- 历史数据补一条一次性清洗迁移 `20261201120000_redact_snapshot_secrets`：递归删掉
  `data` 里**任意层级**的 `apiKey` / `comfyApiKey`。
  本地库执行前按下面的口径统计：**命中 129 行（全表共 330 行快照）**，这里说的 129 是
  「命中行数」，不是「含密钥的字段数」；执行后同一查询返回 `0`。

  可复现的判定与核对（在目标库上先查再迁，迁完再查一次）：

  ```sql
  -- 命中行数：data 里还有 "apiKey": / "comfyApiKey": 字段的行
  SELECT count(*) FROM "ChangeSnapshot"
   WHERE data::text ~* '"(apiKey|comfyApiKey)"\s*:';
  ```

  清洗不可逆，升级前请先导出备份。
  **`uploads/backups` 下的旧导出文件不在本迁移范围内**（迁移只动数据库），
  旧版本导出过备份的部署需手工清理这些文件 —— 已写进《运维手册》的部署清单。

### 3. `beforeDays=` 空串变成立即回收（中）

`Number('') = 0`，`?beforeDays=` 一次「清缓存」调用会把刚上传的未引用产物全删掉（修复前的
`|| 30` 恰好兜住了它）。改为共用 `parseDaysQuery()`：缺省 / 空串 / 纯空白按默认值，
负数与非数字直接 400（`BEFORE_DAYS_INVALID` / `DAYS_INVALID`），不再钳成 0。`benchmark/prune` 同改。

### 4. 旧快照缺表被当成空表（中）

`data[spec.table] ?? []` 把「快照里没有这张表」当成「这张表是空的」：1.3.1 及更早的快照不含
`role` / `rolePermission` / `planPageImage`，还原会删光本租户自定义角色，还可能因 `Membership.role`
无 `onDelete` 撞外键让整次还原 500。现在缺表时跳过 upsert 与 `dropNewer`，并在 `failures` 记
`SNAPSHOT_TABLE_MISSING`。

### 5. 还原恒返回 `ok: true`（中）

失败只进 `failures`，Agent 或前端只读 `ok` 会把「三条没回去」当成完整回滚。改为
`ok = failures.length === 0`，并在 `warning` 里写明未写回条数。

### 6. 个人中心门控仍是跨租户口径（中）

`TokenCenter.tsx` 的 `isAdmin` / `canSetRate` / `isTenantAdmin` 用的是 `memberships.some(...)`：
在 A 租户是管理员、切到 B 租户只读时仍会打 `/api/admin/storage` 吃 403。三处统一改成
当前租户的 `effectivePermissions(user)`。

### 7. smoke 的静态门控断言只查了「表本身」（中）

六条断言里的两条查的是权限表内容与 `App.tsx` 有没有 `function Guard`，证明不了「先判权限、后发请求」；
也没覆盖第 6 条那条旧口径。改成：

- `PAGES` 每个 path 都必须出现在 `ROUTE_PERMISSIONS`，且路由渲染确实把表里的权限交给 `Guard`；
- 门控断言改为**位置断言**：门控标识符必须出现在它守护的那次请求之前（`/api/plans`、
  `/api/tenants/current/tokens`、`/api/content/extractions/documents`、`/api/admin/model-config`）；
- 新增「`TokenCenter` 不再出现 `memberships.some(`」。

### 8. 零碎

`ImageCanvas.tsx`、`PlanStudio.tsx` 各剩一处 Drawer `width=` 改 `size`；
`feedback.controller.ts` 里「提交与删除要 cs:write」的注释改正（删除是 `cs:delete` 且仅作者本人）。

### 文档

`Agent接入指南.md` 写清两条语义：`beforeDays=0` 等于清空全部未引用产物（含刚上传的）、
「快照还原不回滚密钥」；`运维手册.md` 同步 `beforeDays` 传值表。

### 验证

typecheck / build / smoke / 五道 check 全跑。smoke 新增：`beforeDays` 空串与纯空白按缺省、
负数与非数字 400（cleanup / prune 各一组）、旧快照缺表跳过且角色一个不删、`ok` 与 `failures` 一致、
导出不含快照数据、快照不含明文 `comfyApiKey`。

## [1.3.4] - 2026-12-01

**端到端验证报出的七条。** 1.3.3 已通过的部分不动，本版只修下面这些：

### 1. `beforeDays=0` 被默认值吞掉

`storage/cleanup` 用 `Number(beforeDaysRaw ?? 30) || 30` 解析，`0` 是假值 → 变成 30 天：
调用方想立即回收，实际一条没删。改为显式判 `undefined` / `NaN`，`0` 是合法值；
`benchmark/prune` 同步成同一口径（只有缺省/非数字才用默认保留期）。

### 2–6. 前端按权限渲染，不再「进去再 403」

- 新增 `lib/permissions.ts`：权限映射只有一份，**菜单显隐、路由守卫、页面内请求**共用。
- **路由级守卫**（`App.tsx` 的 `Guard`）：没有权限直接落 403 页。viewer 打不开完整方案编辑器、
  designer 打不开 `/order`，不再出现「表单全渲染、一保存 403」。
- 个人中心：额度与账本要 `tenant:billing:view`，没权限就不发 `/api/tenants/current/tokens`
  与 `/api/tokens/ledger`，卡片显示权限说明而不是 `PERMISSION_DENIED`。
- 我的知识库：页面入口按 `knowledge:read`，其中「内容提取资料」要 `content:extract` ——
  没权限时不请求 `/api/content/extractions/documents` 也不渲染该区块。
- 侧栏历史：`GET /api/plans` 要 `content:read`，没权限就不请求，不再每翻一页弹「方案列表加载失败」。
- 模型配置：`ConfigProvider` 挂在主布局外层，原来对所有人无条件请求 `/api/admin/model-config`
  与 `/profiles`，非管理员每页两次 403。现在按 `platform:billing:manage` 门控，无权限直接用默认摘要。

### 7. antd 6 弃用告警

`Space direction→orientation`、`Space split→separator`、`Divider type→orientation`、
`Modal destroyOnClose→destroyOnHidden`、`Drawer width→size`、`Alert message→title`、
`InputNumber addonAfter→suffix` 全部替换。`List` 影响 3 个页面、改动面大，
本版只加 `TODO(antd6)` 记录不迁移，避免为消警告引入回归。

### 验证

typecheck / build / smoke / 五道 check 全跑。smoke 新增：`beforeDays=0` 与 `30` 行为不同的
实测（独立租户、软删产物）、前端六处「无权限不请求」的静态门控断言（被删掉会当场变红）。

## [1.3.3] - 2026-12-01

**1.3.2 复审不通过后的修正。** 1.3.2 里已通过的部分（确认串位置、18 条删除改判、隐含读对齐、
知识库检索统一 read）保持原样，本版只修下面几处：

### 1. 还原按业务唯一键 + 逐行 savepoint

- `modelSetting` / `modelProfile` 的还原键从 `id` 改为 `scope` / `name`。
  它们的 id 不参与业务语义：删掉配置再重存会生成新 id，按 id upsert 必然撞 `scope`/`name`
  唯一约束（P2002），整次还原 500 —— 而这正是「五张表进快照」要解决的场景。
- 还原循环改为**逐行 savepoint**：单行冲突只回滚该行，记进响应新增的 `failures`
  （`{table, key, reason}`），不再让整次还原失败。行已存在时按字段合并，保留库里现有 apiKey。
- `rolePermission` 的删除路径单独实现：原先按「父行 id」判删，角色在快照里也存在时会被排除，
  快照之后**新加的授权**反而删不掉，还原后权限比快照还多。现在按 `(roleId, permissionId)`
  键集合比对，删掉快照里没有的组合。

### 2. 快照与备份不落明文密钥

`createSnapshot` 对 `modelSetting` / `modelProfile` 只存投影（`scope`/`name`、`baseUrl`、`model`、
`hasKey` 等），`apiKey` 不写进 `ChangeSnapshot.data`；备份导出按同一份规则（`model-config-secrets.ts`），
避免「快照脱敏了、备份文件里还是明文」。还原不会写回旧密钥（快照里没有），已删配置恢复后需重新填 Key。

### 3. 软删补漏

局部重绘取源图、视频首帧取图两处查询补 `deletedAt: null` —— 否则已删除的产物还能被当输入读出来，
「删了还能用」等于没删。

### 4. 反馈修改权限按作者收紧

`PATCH /api/feedback/:id` 用 `cs:write` 只允许改**本人提交**的工单；改他人需要 `cs:delete`。
原因：seed 给 viewer / 只读成员也发了 `cs:write`（反馈入口不能关），只按 cs:write 放行「改任意工单」
等于让只读成员能改别人的单。1.3.2 的 smoke 用例把这个放宽固化成了「designer 可改他人单」，本版一并改正。

### 5. 文档与版本

CHANGELOG 1.3.2 的「22 条」改为实际的 18 个端点并补「团队/平台运维 4 类刻意不改」的理由；
`feedback.controller.ts` / `knowledge.controller.ts` 的过期权限注释改准；迁移注释改为
「②③ 可单独补跑，① 建列不可重入」；`apps/desktop/package.json` 一并跟到 1.3.3（四方版本统一）。

### 验证

typecheck / build / smoke / 五道 check 全跑。smoke 新增：删模型配置后重存再还原成功（不撞唯一约束、
不落明文 Key）、加角色授权后还原会删掉多出的授权、软删资产不能作为局部重绘源图或视频首帧、
备份导出不含明文 apiKey。

## [1.3.2] - 2026-12-01

**收掉权限与破坏性操作上的六个缺口。** 只有两处对外行为变化（两个清理端点新增必填确认串），
其余是权限档位与快照覆盖的收紧；没有改路由、没有改响应字段（只加不改）。

### 1. 清理类端点补确认串（行为变化）

`POST /api/admin/storage/cleanup` 与 `POST /api/benchmark/prune` 原来不带任何确认就能执行，
而同文件的备份还原要求 `confirmToken: "RESTORE"` —— 同样会删数据，一个要确认一个不用，说不通。
现在分别要求 body 里显式传 `{"confirmToken":"CLEANUP"}` / `{"confirmToken":"PRUNE"}`，
缺失直接 400（`CLEANUP_CONFIRM_REQUIRED` / `PRUNE_CONFIRM_REQUIRED`）。前端「个人中心」的清理按钮已同步。

### 2. 删除与写入分档

26 条 destructive 操作里，**18 个端点的删除**只要 write 级权限就能执行：能改方案的人顺手就能把方案删干净。
另外 8 条本来就要管理档，刻意不再叠第二层：团队 3 类（成员/角色/机器账号增删）、
平台运维 4 类（模型配置增删、备份恢复、存储清理）、快照还原 1 类 —— 这些域能进来的人本来就是管理员/运维，
再拆一层只会制造「能管人却删不掉人」的新不对称。
新增六个删除档 action（`PERMISSIONS` 19 → 25）：`quote:delete`、`order:delete`、`content:delete`、
`knowledge:delete`、`benchmark:delete`、`cs:delete`，对应删除端点改为要求 `:delete`（团队与平台运维本来就只要
`*:manage` 档，不重复再叠一层）。删除档同样隐含读权限，避免「能删却看不到列表」。

存量租户不会因为升级自动获得新 action，因此迁移里给 `super_admin` / `tenant_admin` 回填了这六个 action
（只回填管理员；普通岗位角色按最小权限保持不给，需要时由管理员在「团队与接入」里显式授予）。

### 3. 快照覆盖补齐 + 产物删除改软删

`SNAPSHOT_TABLES` 补齐 `planPageImage`、`role`、`rolePermission`、`modelProfile`、`modelSetting`
五张表（24 → 29）——它们的删除都标了 destructive，却不在快照里，删了没有任何还原手段。
新增 `scope: "global"`：部署级表还原时只 upsert 快照里的行，**不删快照之后新增的全局行**（那会波及别的租户）。
`rolePermission` 是复合主键，还原时按 `roleId + permissionId` upsert。

`MediaAsset` 增加 `deletedAt`：删除产物不再 unlink 文件 + 删行，改为打软删标记（文件留在原路径）。
快照还原能把行和文件一起恢复，「删错了」不再等于裂图。物理文件回收只发生在 `storage/cleanup`
（对软删超过阈值的行才真正 unlink + 删行），该接口在响应里明确返回 `irreversible: true` 与说明文案，
界面对应弹窗也写明不可恢复。配额按未删除的产物计算，磁盘真实占用仍按全量文件统计。

### 4. 菜单按真实权限点过滤

原来只有「团队与接入」「模型配置」两项做了权限判断，只读成员登录后满屏入口，点一个 403、点一个 403。
现在每个侧栏入口声明自己的权限点（与后端守卫同一份 action），没有权限直接不出现；分组内一个不剩时整组隐藏。
写/删隐含读的规则在菜单侧镜像了一份（只影响显隐，判定仍在服务端）。

### 5. 客服角色「能删不能回」的不对称

反馈 `PATCH`（回复 / 推进状态）原来要 `platform:billing:manage`，而 `DELETE` 只要 `cs:write` ——
客服能删掉一条反馈却回复不了它，正好反了。回复是客服本职，降到 `cs:write`；删除单独收紧到 `cs:delete` 且仍限提交者本人。

### 6. 知识库检索权限口径统一

外部源检索（`POST /api/knowledge/external/search`）原来要 `knowledge:manage`，本地检索只要 `knowledge:read` ——
同样是「查一下」，只有读权限的角色（财务、只读成员）用不了外部源。统一为 `knowledge:read`：
检索是只读动作，改配置（`PUT`）与连通性测试（`test`）仍要 `manage`。

### 验证

`typecheck`（root / api / web）、`build`、`smoke`、五道 `check` 全跑；smoke 新增了确认串缺失 400、
软删后可还原、快照覆盖五张表、客服可回复且无 `cs:write` 被拒、CHANGELOG 与 package.json 版本一致等断言。

## [1.3.1] - 2026-12-01

**本版只改 `pnpm-workspace.yaml` 的 `overrides`：把审计报出的间接依赖顶到已修复版本，
不动任何直接依赖，不改业务代码。** 直接依赖的版本与 1.3.0 完全一致。

### 为什么用 overrides 而不是升直接依赖

这 11 条漏洞全部落在**传递依赖**上（express > body-parser、prisma > effect 之类），
直接依赖本身没有新版本可用，或者新版本里依然钉着旧的下限。升直接依赖要么升不动，
要么为了一个补丁把整个大版本换掉 —— 都不划算。`overrides` 是精确到「包@版本」的选择器，
只把出问题的那一份顶上去，其余解析结果不动。

### 消掉的 11 条（1.3.0 复查是 10 条，收尾时 audit 又新报 1 条 minimatch）

| 严重度 | 包 | 原版本 | 顶到 | 链路 | 影响面 |
| --- | --- | --- | --- | --- | --- |
| high | body-parser | 2.3.0 | 2.4.0 | api > @nestjs/platform-express > express | 运行时 |
| high | effect | 3.20.0 | 3.22.1 | api > prisma > @prisma/config | 开发期（CLI） |
| moderate | qs | 6.16.0 | 6.16.1 | express / body-parser 两条链路 | 运行时 |
| moderate | fast-uri | 3.1.8 | 3.1.9 | api > prisma > @prisma/dev > ajv | 开发期（CLI） |
| moderate | minimatch | 9.0.9 / 10.2.6 | 11.0.9 | desktop > electron-builder > app-builder-lib / @electron/universal | 打包期 |
| low | dompurify | 3.4.15 / 3.4.16 | 3.4.17 | web > @ant-design/x > mermaid | 运行时 |

`dompurify` 原来就有一条 override（3.4.15 → 3.4.16），本版跟着上游把目标抬到 3.4.17。

### minimatch 跨大版本顶上去的兼容性核实

这条公告的修复版只发在 11.x，9.x / 10.x 没有补丁，所以必须跨大版本。升级前先确认了两个
消费者都只用 11.x 支持的 API：

- `@electron/universal`：`import { minimatch } from 'minimatch'` —— 命名导入，11.x 有。
- `app-builder-lib`：`new minimatch.Minimatch(pattern, { dot: true })` —— 类导出，11.x 有。

实测（对已安装的 11.0.9）：

```text
minimatch 版本: 11.0.9
@electron/universal 用法 { minimatch }(): true
app-builder-lib 用法 new Minimatch().match(): true
正向 dist/main.js: true | 反向 src/a.ts: false
filter 可用: true
app-builder-lib 可加载: true
```

**未覆盖**：真的跑一次 electron-builder 打包。minimatch 在打包里只用于文件匹配，
两条调用点都已按真实用法验证；`dist:mac` 需要证书，留给发版前真机执行。

### 验证

| 命令 | 结果 |
| --- | --- |
| `pnpm install --no-frozen-lockfile`（overrides 变了，需先重算 lockfile） | 通过 |
| `pnpm install --frozen-lockfile`（CI 口径复验） | 通过，`Already up to date` |
| `pnpm typecheck` | 全部通过 |
| `pnpm build` | api / web / desktop 三个包全部成功 |
| `pnpm --filter @app/api smoke` | 670 / 670 通过（版本号三处一致 root/api/web=1.3.1） |
| `pnpm check:docs` | 全部通过 |
| `pnpm check:brand` | 全部通过 |
| `pnpm check:templates` | 143 PASS / 0 FAIL |
| `pnpm check:pptx` | 全部通过（6 项） |
| `pnpm check:backup` | 通过 21 项，失败 0 项 |
| `pnpm audit`（官方 registry，含 dev） | **No known vulnerabilities found** |
| `pnpm audit --production` | **No known vulnerabilities found** |

### 必须记住的一件事：overrides 是临时措施，不是长期方案

这些 override 把传递依赖**钉死在今天这个版本**。代价是：上游后续再发安全修复时，
只要直接依赖没跟着抬下限，项目就永远停在今天这个值上 —— 钉死本身会变成新的风险源。

所以：**每次升级直接依赖时，都要回头逐条复查这些 override 是否还必要**，
`@nestjs/express` 自己把 body-parser 抬到 2.4+、prisma 自己把 effect 抬到 3.22+、
electron-builder 自己把 minimatch 抬到 11+ 之后，对应那一行必须删掉。
删不掉就等于长期放弃那一段的自动安全更新。

### 遗留项

- **exceljs 4.4.0 已停止维护，本版只登记、不动代码**：
  - 最后一次正式发布距今 **711 天**（最新只有一个 2024-12-20 的 prerelease，无正式版跟进）。
  - 它还拖进 **三个早已废弃的包**：`unzipper@0.10` → `fstream@1.0` → `rimraf@2.0`，
    以及同链路的 `inflight@1.0` / `glob@7`。这些包的废弃与已知问题不会有人修。
  - 本项目只用一个能力：读 XLSX 的首个工作表转文本（`p1-upload.ts` 的 `parseXlsx`）。
  - 候选替代：**`read-excel-file`（MIT、只读、体积小、无废弃传递依赖）**。
  - 替换属独立变更（要连带迁移既有 XLSX 解析用例），**不在本版做**，下一版单独评估。
- 1.3.0 遗留的 TypeScript 7 / pnpm 12 / Electron 打包公证三项，状态未变，仍在等上游或等专门一版。

## [1.3.0] - 2026-12-01

**本版只做技术栈核实与依赖升级：不改业务逻辑、不动 git 历史、不 push、不打 tag。**

核实基准是 2026-12-01 当天的 `npm view <包> dist-tags` 与 `nodejs.org/dist/index.json`，
不凭印象也不看二手文章。凡是「最新稳定版」，都以 registry 的 `latest` 标签为准 ——
预发布（`rc` / `next`）不计入。

### 版本核实：现状 / 最新稳定 / 动作

| 组件 | 项目现状 | 最新稳定版 | 本版动作 |
| --- | --- | --- | --- |
| Node.js | 本机 26.13.1；`engines` >=24.19.0；CI 用 node@24 | 26.14.0（LTS「Lithium」，2026-11-30 发布） | 不动，见遗留项 |
| pnpm | 11.28.6 | 12.25.1 | 不升，见遗留项 |
| TypeScript | 6.0.3（api / web / desktop 三处） | 7.0.2 | 不升，硬阻塞见下 |
| NestJS | core / common / platform-express 12.1.3，cli 12.0.12 | 12.6.3，cli 12.0.15 | 已升 |
| Prisma | client / adapter-pg / prisma 7.10.1 | 7.10.1（`latest` 标签当前指向 8.0.0-rc.36，属预发布） | 不动，已是最新稳定 |
| React | react / react-dom 19.3.1 | 19.3.1 | 已是最新 |
| Vite | 8.3.6 | 8.4.0 | 已升 |
| Electron | 44.9.0 | 45.5.0 | 已升 |
| jsdom | 30.1.2 | 31.0.1 | 已升 |
| lucide | 1.59.0 | 1.84.0 | 已升 |

### 补丁与次版本升级（22 项，逐批跑 typecheck）

| 包 | 原版本 | 新版本 | 落后类型 | 所属 |
| --- | --- | --- | --- | --- |
| @nestjs/core / common / platform-express | 12.1.3 | 12.6.3 | 次版本 | api |
| @nestjs/config | 12.0.1 | 12.1.1 | 次版本 | api |
| @nestjs/jwt | 12.0.4 | 12.0.5 | 补丁 | api |
| @nestjs/passport | 12.0.1 | 12.0.2 | 补丁 | api |
| @nestjs/swagger | 12.0.2 | 12.1.3 | 次版本 | api |
| @nestjs/throttler | 6.7.1 | 6.8.0 | 次版本 | api |
| @nestjs/cli | 12.0.12 | 12.0.15 | 补丁 | api |
| @casl/ability | 7.0.2 | 7.1.3 | 次版本 | api |
| argon2 | 0.45.1 | 0.45.2 | 补丁 | api |
| pdfjs-dist | 6.4.299 | 6.5.438 | 次版本 | api |
| @types/node | 26.6.6 | 26.6.11 | 补丁 | api / desktop |
| @types/passport-jwt | 4.0.1 | 4.0.2 | 补丁 | api |
| @types/multer | 2.2.0 | 2.3.0 | 次版本 | api |
| antd | 6.6.6 | 6.7.2 | 次版本 | web |
| @ant-design/x | 2.9.0 | 2.10.0 | 次版本 | web |
| react-router-dom | 7.18.5 | 7.18.7 | 补丁 | web |
| vite | 8.3.6 | 8.4.0 | 次版本 | web |
| @vitejs/plugin-react | 6.1.2 | 6.3.0 | 次版本 | web |
| @types/react | 19.3.0 | 19.3.3 | 补丁 | web |
| electron-builder | 26.17.0 | 26.18.0 | 次版本 | desktop |

NestJS 的 core / common / platform-express 三者共享同一个内部契约，按一组升级；
其余按包逐个升级，每批升完立刻跑一次 typecheck，不攒到最后一次性对账。

### 大版本评估

#### TypeScript 6.0.3 → 7.0.2：不升（硬阻塞）

`nest build` 不是去调 `tsc` 命令行，而是在进程内 `import * as ts from 'typescript'`，
用 `createProgram` / `createIncrementalProgram` / `getPreEmitDiagnostics` 这些程序化 API
完成编译（`@nestjs/cli/lib/compiler/compiler.js`）。TypeScript 7.0 是原生实现，
官方发布说明明确写了 **7.0 不提供 API，API 预计 7.1 才回来**。

实测（用 TypeScriptBinaryLoader 直接加载 7.0.2）：

```text
FATAL: The installed TypeScript version (7.0.2) does not expose the programmatic
compiler API that the Nest CLI requires. TypeScript 7.0 ships the "tsc" executable
only; the compiler API is expected to return in 7.1. Please install TypeScript 6
(e.g. "npm i -D typescript@^6") until then.
```

另实测 `require('typescript')`（7.0.2）只剩 2 个导出，`createProgram` 为 `undefined`。
**结论：升上去 `pnpm --filter @app/api build` 当场失败，不是风险而是必坏。**
建议时机：TS 7.1 提供 API 后再升；若抢先要用 7.0 的编译速度，得把 api 的编译改成
「swc / tsx 产出 + tsc 只做 `--noEmit` 类型检查」的两段式，那是一次独立改造，不在本版。

#### Electron 44.9.0 → 45.5.0：已升

官方 45 的三条破坏性变更逐条对照本项目：

- **沙箱 preload 不再带 `Buffer` / `setImmediate` / `events`·`timers`·`url` 垫片** ——
  本项目 `webPreferences` 是 `sandbox: true` 且**根本不加载 preload**（`main.ts` 注释写明
  渲染进程完全沙箱化、不给 Node 能力），不受影响。
- **屏幕捕获请求从 `media` 改为 `display-capture`** —— 本项目没有
  `setPermissionRequestHandler`、也没有 `getDisplayMedia` / `desktopCapturer`，不受影响。
- **`contentTracing` 录制格式改为 Perfetto** —— 本项目未使用 `contentTracing`，不受影响。

实测 `electron --version` 输出 `v45.5.0`，桌面端 `tsc -p tsconfig.json` 编译通过。
**未覆盖**：`dist:mac` 打包与公证需要 Developer ID 证书，本机无法在无人值守下完成，
安装包层面的验证留给发版前的真机执行（见遗留项）。

#### jsdom 30.1.2 → 31.0.1：已升

官方 31 的两条破坏性变更逐条对照：

- **可选 canvas 后端从 `canvas` 换成 `@napi-rs/canvas`（可选 peer）** —— 本项目只用
  `new JSDOM(html, { url })` 做 HTML 解析，从不渲染 canvas，未安装也没有 `canvas` 依赖。
- **`tabIndex` 对非法 / 越界值的处理变了**（`tabindex="1e5"` 现在返回 `1`，不再返回 `0`）——
  全仓检索无 `tabIndex` 读取。

实测两条真实代码路径（`p2-url.ts` 的 Readability 正文提取、`p1-upload.ts` 的
`textContent` 清洗）：

```text
jsdom version: 31.0.1
readability title: 智能家居方案 | content len: 424
baseURI: https://example.com/a?b=1
cleanText: "a&bx=1第二段"
tabIndex(1e5): 1 | tabIndex(-99999): -99999
ALL_OK
```

`@types/jsdom` 当前最新仍是 30.0.0（无 31 版本），类型面未变，typecheck 通过。

#### lucide 1.59.0 → 1.84.0：已升

严格按 SemVer 这是**次版本**（1.x 内），跨度大所以单独评估。风险点是图标改名或删除。
本项目只在一个文件里具名导入 57 个图标（`apps/web/src/lib/product-icons.ts`），
不是 `import * as`，改名会直接编译失败而不是静默变空白。实测 1.84.0 这 57 个全部存在：

```text
lucide version: 1.84.0
total exports: 2464
missing: (none)
```

同时确认图标数据结构未变（仍是 `[tag, attrs][]` 数组），`check:templates` 143 项全绿。

### 升级过程里踩到的一个坑：Prisma Client 的 peer 哈希

本仓库的 `@prisma/client` 在 pnpm 下按 peer 依赖哈希分目录生成。只要动到
`@types/node` 或依赖图里的其它 peer，生成目录的哈希就变，新目录里没有产物，
typecheck 立刻报 `Property 'mediaAsset' does not exist on type 'PrismaService'`
（`planProject` 同理）—— 看起来像业务代码坏了，其实是生成物没跟上。
处置：升级后先 `pnpm --filter @app/api prisma:generate`，再跑 typecheck。
本版踩了两次，已写进遗留项的升级清单。

### 验证

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck`（每批升级后各跑一次） | 全部通过 |
| `pnpm build` | api / web / desktop 三个包全部成功 |
| `pnpm --filter @app/api smoke` | 670 / 670 通过，其中「版本号三处一致（root=1.3.0 api=1.3.0 web=1.3.0）」通过 |
| `pnpm check:docs` | 全部通过 |
| `pnpm check:brand` | 全部通过（已扫 392 个已跟踪文件） |
| `pnpm check:templates` | 143 PASS / 0 FAIL |
| `pnpm check:pptx` | 全部通过（6 项） |
| `pnpm check:backup` | 通过 21 项，失败 0 项 |
| `electron --version` | v45.5.0 |

lockfile 无新依赖树冲突：`overrides` 全部生效，安装仅剩 8 个既有 deprecated 传递依赖告警，
没有新增冲突包，也没有触发 `ERR_PNPM_PEER_DEP_ISSUES`。

### 已知漏洞与停止维护的依赖（本版只登记，未擅自替换）

`pnpm audit`（官方 registry，`npmmirror` 没有 audit 端点）报 10 条，**全部是间接依赖**：

| 严重度 | 包 | 当前 | 修复版 | 链路 |
| --- | --- | --- | --- | --- |
| high | body-parser | 2.3.0 | >=2.4.0 | api > @nestjs/platform-express > express |
| high | effect | 3.20.0 | >=3.22.1 | api > prisma > @prisma/config |
| moderate | qs | 6.16.0 | >=6.16.1 | api > @nestjs/platform-express > express |
| moderate | fast-uri | 3.1.8 | >=3.1.9 | api > prisma > @prisma/dev |
| low | dompurify | 3.4.15 / 3.4.16 | >=3.4.17 | web > @ant-design/x > mermaid |

处置建议：沿用本仓库既有做法（`pnpm-workspace.yaml` 的 `overrides`）加四行精确选择器即可
全部消掉，不新增任何依赖、不改业务代码。**但这是超出「升级补丁/次版本」范围的改动，
按约定不在本版擅自动手**，留作 1.3.1 的第一件事。

停止维护的依赖：

- **exceljs 4.4.0**：距今 711 天无正式发布（最新只是 2024-12-20 的 prerelease），
  并且它把 `unzipper@0.10` → `fstream@1.0` → `rimraf@2.0` 三个废弃包一起拖进来。
  本项目只用它读 XLSX 首个工作表转文本（`p1-upload.ts`）。替代方案：
  `read-excel-file`（MIT、体积小、只读）或 SheetJS 生态（注意官方 npm 包已停止更新到
  0.18.5，社区镜像需自行核验来源）。**替换属独立任务，本版不做。**
- **sprintf-js 1.1.3**：上游自 2023-09 起无更新，审计建议的 1.1.4 并不存在，
  已在 `overrides` 里顶到现存最新版并留了说明。
- `inflight@1.0.6` / `glob@7.2.0`：来自 `@electron/asar`（electron-builder 链条，仅打包期用），
  上游未迁走，不影响运行时。

### 遗留项（留给后续版本）

- **pnpm 11.28.6 → 12.25.1**：跨大版本，会重写 lockfile 格式并影响 CI 的 `pnpm/setup`
  与 `packageManager` 字段，属独立变更；建议单独一版，先在本机与 CI 并行验证再切。
- **Node 26.13.1 → 26.14.0**：同主线只差补丁，本机升级即可；`engines` 与 CI 的 `node@24`
  是否一起抬到 26 是另一件事（CI 抬版本要连带验证 Prisma 引擎与内嵌 PostgreSQL）。
- **TypeScript 7**：等 7.1 提供程序化 API，或改两段式编译，二者择一。
- **Electron 45 打包与公证**：本机未跑 `dist:mac`，发版前需在带证书的机器上补一次，
  并复核 `electron-builder 26.18.0` 对 45 的产物命名与签名封印。
- **10 条审计项**：按上面表格加 `overrides` 消掉，同时补一次 `pnpm audit` 归零的证据。
- **exceljs 替换**：单独评估 `read-excel-file`，需覆盖 XLSX 解析的既有用例。
- 升级流程固化：动依赖后必须紧跟 `prisma:generate`，否则 typecheck 会报与业务无关的假红。

## [1.2.4] - 2026-12-01

**本版是发布前的一次收口：只做品牌脱敏、文档对齐与配置补齐，
不掺依赖升级、不动业务逻辑、不改 git 历史。**

### 品牌脱敏

- 清掉全仓的品牌痕迹：版权行、桌面端 `appId` / `author` / `copyright`、
  示例数据、代码注释、迭代记录、公证钥匙串目录（统一改为 `~/.smarthome-ai/`），
  统一改成中性名称（由项目名派生，不另造新品牌）。
- **品牌闸门补上真正能拦的那一条**：新增 `BRAND_WORDS` 字面量规则，品牌词出现即失败。
  此前闸门只认商标符号、公司名、外链域名与过程措辞 —— 品牌名当成普通英文单词写在
  版权行或 `appId` 里时，四条规则一条都不命中。这是本版最实质的改动：
  漏掉它，前面那些清理下个版本又会漏回来。
- 反向验证（两次）：规则加入、文件未清理时跑 `pnpm check:brand` 报 **48 项未通过**；
  清理后全绿。另用临时探针文件注入一个品牌词，闸门报 `1 项未通过`，删掉探针恢复全绿。

### 内部材料出索引

- `docs/同行产品拆解与迭代规划-…-20261130.md` 用 `git rm --cached` 移出跟踪，
  本地副本移到仓库外（`../aisaas-本地材料/`）保留，**未销毁**。
- `.ref-site/`（对方站点原文）与 `replica/`（拆解记录）本就未跟踪，本版确认状态并补进
  `.dockerignore`，避免它们作为构建上下文被送进 daemon。
- `.dockerignore` 补排 `apps/desktop/release/`（本机 447MB 安装包）与 `backups/`（17MB 库快照）：
  两者构建时一个字节都用不到，漏排等于每次 build 都把几百 MB 重新送进 daemon。
- 实测构建上下文（`FROM scratch` + `COPY . /ctx` 探针镜像）：527 个条目中，
  `.ref-site` / `replica` / 该文档 / `.workbuddy` / `.claude` 命中 **0 条**；
  `docs/` 只剩「百宝箱工具与工程关联」一份。
- 桌面端打包同样不会带上：`electron-builder.yml` 的 `files` 只有 `dist/**/*` 与 `package.json`，
  `extraResources` 只从 `runtime/` 取（`prepare-runtime` 产出）。

### 文档与配置对齐

- README 里写死的下载文件名 `智能家居AI工作台-1.0.2-arm64.dmg` 与 1.2.3 的实际产物不符，
  改为与实际命名规则一致的 `smarthome-ai-workspace-<版本>-arm64.dmg`，体积按实测改为约 224MB。
- `.env.example` 补上 `BRAND_NAME` / `BRAND_LOGO_URL` 与 `LLM_BASE_URL` / `LLM_API_KEY` /
  `LLM_MODEL` 的空值占位（空值 = 用内置默认 / 回退 `MiniMax_*`）；
  `.env` 删掉 5 个已失效的键（`REDIS_URL`、`LITELLM_BASE_URL`、`LITELLM_API_KEY`、
  `STORAGE_DRIVER`、`LOCAL_STORAGE_PATH`），补上代码真正读取的 `UPLOAD_DIR`，两边键名对齐。
- 根 `comfyui-workflow.json` 原来是个**空目录**，却被 compose 挂成只读文件 ——
  容器里必然读到目录而不是 JSON。现在只保留 `apps/api/comfyui-workflow.json` **一份**（删掉根部的重复副本），
  compose 的挂载改指向它，容器内路径仍是 `/repo/comfyui-workflow.json`（`COMFYUI_WORKFLOW_PATH` 默认值），
  两条默认值路径仍然对得上；节点 id（3/5/6/7）与 `COMFYUI_*_NODE` 默认值一致。
- **ComfyUI 模型预检**：模板依赖 `v1-5-pruned-emaonly.safetensors`。此前模型没装时 `/prompt` 照常受理、
  任务在队列里失败，用户等满 3 分钟只看到「生成超时」，看不出真正原因。现在提交前先查
  `/object_info/CheckpointLoaderSimple`，缺失时直接报 `COMFYUI_MODEL_MISSING`：
  写明缺哪个文件、该放进 ComfyUI 的 `models/checkpoints/`、以及当前已装了哪些。
  取不到清单时放行并记 warn —— 预检不该自己变成新的故障点。
- Swagger 版本不再写死 `0.1.0`，改为读 `apps/api/package.json`：版本号只留一个事实源。
  实测解析链路 `dist/src/main.js` → `apps/api/package.json` → `1.2.4`。
- 注释里「预置 24 类」按实际口径改为 39 类（`category-defs.ts` 实际 39 条），
  **只改注释、不动分类逻辑**；品类口径比注释少 15 类属功能缺陷，单独排期处理。

### 版本

- 根 / `apps/api` / `apps/desktop` / `apps/web` 的 `package.json`、本 CHANGELOG 与 Swagger
  统一到 **1.2.4**。

### 验证

- `pnpm -r typecheck`、`pnpm -r build` 全过。
- 5 条不写库的门禁全绿：`check:brand`（393 个已跟踪文件）、`check:docs`、
  `check:templates`（143 PASS / 0 FAIL）、`check:pptx`（6 项）、`check:backup`（21 项）。
- **未跑** `pnpm smoke`：它会写库且需要先起容器；本版不改业务逻辑，留到发布前随构建一起跑。
  也没有启动生产实例。

### 更正

- 1.2.3 条目自述「API 进程常驻内存约 299MB」与实测不符，API 单进程实测约 64MB，已在该条目改正。

## [1.2.3] - 2026-12-01

**先完成本地验证再构建发布。本版补上两个闭环：昨天八段旅程的浏览器实测，
以及接待教练的 AI 建议落库（刷新页面不再丢）。**

### 本版新增

- **AI 跟进建议落库**：`OrderRequest` 新增 `coachAdvice` / `coachAdviceAt` 两列。
  原先 AI 建议只存前端内存，销售关掉页面就没了；现在生成后写回订单，
  重新打开仍显示建议与时间。不新建表，备份/恢复清单的 36 张表保持不变。
- 接单页建议区显示生成时间，销售能判断这条建议是否还新鲜。

### 验证（全部在本地 docker 完成）

- 冒烟 **670/670**，新增 1 条：建议落库后重新打开订单仍读得到。
- 8 道门禁（typecheck / build / docs / brand / templates / pptx / backup / smoke）全绿。
- **Chrome MCP 完整登录实测**：手机号密码登录 → 关闭首次引导 → 进入接单页 →
  创建订单 → 点「推进到邀约」，UI 从 `1/8` 变 `2/8`，数据库 `journeyStage=invite`、
  `journeyHistory` 写入 from/to/at/userId；刷新后进度保持 `2/8`。
- **真实生成 AI 建议**：调模型 → 扣额度 → 落库 → 刷新页面 → 建议与时间
  `2026/12/1 09:08:59` 正常显示。
- 运行日志 237 行（路由清单 + 一次登录 + 一次建议生成），error/exception/warn **0 行**；
  API 进程常驻内存约 64MB（本版测试更正：原文写的 299MB 与实测不符）。

### 已知边界

- 本版只做「建议落库」，未做「说错纠正 + 下一句追问清单」的完整教练面板。
- 报价投屏、水电对接、客户进度共享仍在后续小版本。

## [1.2.2] - 2026-11-30

**按小版本号纪律迭代。同行拆解的 15 张截图指向一个核心缺口：客户从接单到售后的交付流程没有状态机。
本版先补这条线的骨架——八段交付旅程，它是后续接待教练与水电对接的共同基础。**

### 本版新增

- **八段交付旅程**：接单 → 邀约 → 到店 → 方案 → 成交 → 工程 → 验收 → 售后。
  与既有六段销售漏斗（了解客户→需求确认→方案匹配→报价→成单/失单）**并存不合并**：
  销售漏斗管成交前、会失单重开；交付旅程管全流程、只前进或回退一段。
  失单客户仍留在接单段继续跟进，不会被状态机抹掉。
- **相邻推进约束**：只能前进或回退一段，跨段跳（如接单直达方案）会被 400 拒绝，
  避免「没量房就直接验收」。
- **成交自动对齐**：交付旅程推进到「成交」段时，若销售漏斗还停在报价，自动置为成单 ——
  看板上不会出现「交付已在工程段、销售还显示报价中」的自相矛盾。
- **推进留痕**：`journeyHistory` JSON 列记录每次 from/to、操作人、时间与选填备注；
  只追加服务端生成的一条，不接收前端传来的整段历史。
- **接单页八段进度条**：销售漏斗下方显示当前交付段与 8 格进度，带前进一步/回退一段按钮；
  窄屏不塞 8 个节点，失单时按钮禁用。
- Agent 能力清单新增 `PATCH /api/orders/{id}/journey`，总操作数 176 → **177 条**。

### 实现取舍

- **不新建表**：在 `OrderRequest` 上加两列（`journeyStage` / `journeyHistory`）而不是新建 `CustomerJourney` 表 ——
  备份/恢复清单覆盖的表数保持 36 张不变，避免连带改备份断言与迁移对账。
- **不引入 three.js / 新依赖**：本版零新增依赖。

### 测试

- 冒烟 **669 条全绿**，新增 5 条断言：非法跳段被拒、相邻推进并留痕、跨租户推进 404、
  回退不影响销售漏斗、推进到成交段自动对齐 won。

## [1.2.1] - 2026-11-08

**这一版从本机另一套智能家居交付系统吸收了四条实测结论：落地一条（等轴测预览）、
改了一条措辞（AI 效果图不再声称结构保真）、两条写清为什么不抄；
顺带把落后的六个补丁版依赖补齐。**

### 本版新增

- **点位板支持等轴测预览**（零新增依赖）。CSS 3D 变换 `rotateX(52deg) rotateZ(-38deg)`，
  点位标记用反向变换抵消倾斜，圆点不会被压成椭圆。
  **只读**：编辑态始终是平面视角 —— 倾斜后屏幕坐标与图坐标不再线性对应，拖点位必然错位。
  没有引入 three.js：这一阶段要的是「斜视 + 地板有厚度」的观感，three.js 的增量只有
  自由转视角与真实光影，代价是约 600KB 包体加另起一套场景。
- **AI 精装修效果图按原图宽高比出图**。新增零依赖的图片头解析（PNG / JPEG / WebP，只读 64KB），
  再按**对数比例**挑最近档位。用差值比较会系统性偏向横版（1.5 的绝对差最大），
  竖版户型永远选不到 9:16。读不到尺寸就维持原来的 16:9，不猜。
  返回体带 `renderSize` 与 `sourceRatio`，排查「为什么这次是竖版」不用翻日志。

### 本版修复

- **提示词不再声称做不到的结构保真**。原文写「房间分隔/门窗位置必须保持一致」，
  但实测文生图 provider（MiniMax image-01）没有结构控制能力：`subject_reference` 报参数错、
  `image` 参数被静默忽略。改成「尽量贴近，作为风格示意而非结构还原」——
  写做不到的约束，只会让人误以为结构被锁住了。
- **依赖补到最新补丁版**：`@nestjs/cli` 12.0.12、`@nestjs/jwt` 12.0.4、`@nestjs/passport` 12.0.1、
  `@types/node` 26.6.6、`react-router-dom` 7.18.5、`vite` 8.3.6。升级后 `pnpm outdated` 归零。

### 测试

- 新增 8 条纯逻辑断言：出图档位 5 条（竖版 / 横版 / 方图 / 未知尺寸 / 极窄长图）+
  图片头解析 3 条（PNG / JPEG / 不认识的格式）。
- 其中「JPEG 头解析」第一次是红的：最小长度写死 24 字节，把小尺寸 JPEG 判成了 null。
  断言把这个问题挡在了提交前。

### 明确不做

- **three.js / 真 3D**：留到确有客户要求「转圈看」时。
- **墙体材质衰减表 + visibility polygon 光照**：本项目墙体只有几何没有材质，接这条要动数据录入与 UI。
- **分享页设备控制下发**：涉及鉴权与暴露面，能力缺口而非缺陷，单独立项。

## [1.2.0] - 2026-11-03

**这一版是安全与正确性加固：修掉两条 P0（备份恢复可跨租户接管账号、灯光出片链路断裂），
以及一批「界面上有、实际没生效」的开关。**

### 安全

- **备份恢复不再能接管别人的账号**（`POST /api/admin/backup/restore`）。
  原先「一个用户是否属于本租户」靠上传文件里的成员关系判断，而文件由调用方提供 ——
  伪造一条成员关系 + 一行用户数据就能覆盖对方的手机号与密码哈希。
  同一个洞的第二条出口是给自己发平台级角色。
  现在：只允许写入「本租户现有成员 + 库里不存在的新账号」；成员关系不得引用平台级角色或本租户外用户；
  恢复已有账号时不覆盖 `phone` / `passwordHash` / `tokenVersion`。
- **网页抓取不再能探内网**：拦内网/回环/链路本地地址，且不跟随跳转（跳转目标不经校验）。
- **破坏性操作的自动快照恢复生效**：路径模板转正则的顺序写反了，
  带 `{id}` 的操作永远匹配不上，自动打点静默失效。
- **存储统计改为本租户口径**：`assets` / `oldest` 此前是全库数字。

### 修复

- **灯光出片**：字段名 `durationSec`（后端要 `duration` 且只收 5/10）、画幅 `ratio` 从未提交、
  把视频 URL 当 `videoAssetId` 提交 —— 视频生成了、额度扣了，界面却报失败。三处已对齐，
  并补上素材归属校验与场景状态落库。
- **生图的「适配视频」与「背景」**：只有 ComfyUI 通道用上了加工后的参数，
  MiniMax / OpenAI 传的是原始入参。
- **AI 画布参考图**：原先只在提示词里声称「已附参考图」，图从未传给模型。
  改为先用视觉模型反推成画面描述再拼入提示词，失败降级并如实说明。
- **AI 画布质量档**：字段收下但从不生效，已移除。
- **点位图标**：`iconKey` / `iconUrl` 未被 schema 声明，被 zod 剥掉，重开退回品类图标。
- **点位板保存**：不再清空方案里的额外户型图与楼层名（不传 = 保留）。
- **方案页数上限**：界面写 20、后端收 16，17–20 页必失败；已统一为 16。
- **接单幂等**：重试时返回的是空对象，客户信息全丢；改为存真实解析结果。
- **订单回填方案**：`planId` 未校验归属，可挂上别的租户的方案。
- **模型配置**：当前是 ComfyUI 时保存生图配置，会把通道悄悄切回 MiniMax。
- **灯光回路**：灯具元素 `pointerEvents:none` 让拖拽/选中/选灯全部失效；回路清单不持久化。
- **灯光问诊**：现场图纸字段收了但从不使用，现改为反推描述注入提示词。
- **对标情报**：视频时长字段落库（新增列，需迁移）；时间窗与最低热度规则真正执行；
  「最新发布」排序改为 `NULLS LAST`；编辑账号的「启用」下拉不再空白。
- **覆盖统计**：「信号一般」档此前恒为 0%。
- **画布重启收尾**：中断的作业现在连轮次一起置为失败，不再永久显示「生成中」。
- **个人中心**：余额与账本改为独立加载，一个失败不再拖垮另一个。
- **团队菜面对无权限角色隐藏**（端点要求成员管理权，之前点进去全是空白）。
- **下载**：三处「立即 revoke + 不挂 DOM」改为共用工具（Electron 会丢文件名、Firefox/Safari 可能落 0 字节）。
- **成员创建的初始密码**：对方已有全局账号时不设置（行为本来就对，注释写反了）；
  同时不再白算一次密码哈希。

### 测试

- 冒烟 656 条全部通过，新增 5 条断言（伪造成员关系、被攻击账号手机号未变、
  成员关系本身被拒、平台级角色被拒；对标超窗内容被丢弃）。

## [1.1.1] - 2026-10-27

**这一版是「把它说清楚」的版本：预算分配到底能不能改、Agent 到底能不能管、页型配图到底有没有进 PPT，
以及 —— 上一版说「已经完整」的地方，有三处其实没生效。**

### 本版修复

#### 预算分配建议：以前改不动，现在存得住、Agent 管得了、还进了生成提示词

方案工作台里「预算分配建议」这一块，改完刷新就没了 —— 不落库、不进方案、
Agent 看不到、生成的 PPT 里也不是按你改的金额写。

现在这份分配会：

- **跟着方案存下来**（新建方案时写入，之后随时读回）；
- **直接进生成提示词** —— 提示词里会带上「门店已确认的预算分配（万元）」，
  并要求预算页按这份金额写、分项名用你给的生态名；
- **Agent 能管** —— `POST /api/plans` 新增 `budgetSplit` 字段，
  Agent 清单里也写清了这个字段是干什么的。

分配项的键用的是**生态中文名**（如「安防」「照明」），不是内部代号 ——
这份数据要直接进提示词，也要让 Agent 读得懂；
前后端各抄一份生态清单必然漂移，所以只有一份来源。

#### 页型配图：上一版说「每个页型都能配」，实际有三个页型配了不生效

上一版新增了「页型配图」这个板块，界面上能上传、能显示「已自定义」。
但审计发现：**预算页、报价页、户型页这三个页型的配图从来没有真正接进 PPT**，
界面却在说「已自定义」—— 勾了不生效，比没有更误导人。

现在的处理：

- **预算页、报价页**：真的接上了，顶部横幅，与预览、打印、PPTX 三处一致；
- **户型页**：从可配置清单里**移除**，并在界面上写明原因 ——
  这一页的主体图**就是客户自己的户型图**，门店配的任何图都没有落位。
  留一个勾了不显示的开关，门店只会以为系统坏了；
- 其余七个页型维持现状（封面整页大图、品牌/布局右侧整幅、需求/交付顶部横幅、
  生态右侧方图、场景右侧竖幅）。

配图缺图时**版式不变**（只是不画图），两次导出长得一样。

#### 点卡片改错页：视图下标映射整体错位

方案预览里点某张卡片去改它 —— 改的可能是**隔壁那一页**。
原因不在点击逻辑，而在「视图页序 → 真实页下标」的映射：
它是把三段不同中间状态下的下标快照拼起来算的，拼出来的结果会整体错位。
穷举 14332 种页面组合，实测 **204 种**会点错页；改成由最终页序重算后，
两个枚举空间（8192 与 62784 种组合）**错映射均为 0**。

#### 首页卡片挤在一起：两个网格之间根本没有间距

首页「快捷卡」和下面的「板块卡」是**两个并列的网格**，
各自内部的间距都正常，但**两个网格之间**的间距是 **0** —— 底部那排直接贴上顶部那排。
CSS 的 `gap` 只管同一个网格内部，跨网格要靠 `margin`。
现在补上了，并按实测量的两个网格的边界差值（原先 765 − 765 = 0）验证。

#### 并发提交会扣两次额度

出图和生视频原本靠「先查有没有已有产物」来防重复提交。
**并发**的时候两个请求会同时查到「没有」，然后双双扣额度、双双打上游 ——
用户只拿到一张图，却被扣了两次。这是钱的问题，不是体验问题。

现在改成**抢占式**：靠唯一约束原子判定「谁能真跑」，
并发重复提交只有一个会真正出图，另一个要么拿到同一份产物，要么被明确告知「正在处理中」。
判据落在可数的量上：假上游被打了几次、额度少了多少。

顺带修掉：生视频原本是**先扣额度再查 API Key**，Key 没配也照扣。

#### 「已扣额度」的补跑现在有上限

画布作业显示「结果待核对」（额度已扣、但没拿到结果）时，补跑不再扣用户额度 ——
用户已经付过这一笔了。但上游 API 的成本是真的，不设上限就成了白烧平台额度的口子。

现在每个作业有**一次**免费补跑机会，用完再要就得重新发起（会正常计费），
拒绝时会明确说明原因。

### 本版加固

#### Agent 的权限清单此前在骗人

Agent 清单里声明了「每个功能板块都能管」，但实际有 **17 处权限方向是反的** ——
清单写的是读权限，后端代码却要求写权限（或者反过来）。
清单写「能管」，实际调不动；清单没写，代码却放行了。

现在：17 处权限方向全部纠正（清单与后端逐条一致）、
建成员与建机器账号的**提权口子**关上（不能给自己配更高级的角色）、
快照端点补上租户成员管理权限、知识库的两个读接口从「管理」降为「读」。

权限 action 数量**没变**（还是 19 个）—— 复用了已有的权限，
没有为了绕开问题新增一串权限。

#### 备份与恢复此前不按租户隔离

备份导出会把**别的租户**的数据一起导出来，恢复时还会写回去。
现在备份按租户隔离：每张表声明自己的范围，清与写的顺序按外键依赖排，
恢复时先写父表再写子表。

#### 桌面端与发布链路

- 桌面端启动失败时**先关停再退出** —— 此前直接退出会留下**孤儿 PostgreSQL 进程**占着端口；
- 静态文件服务加了兜底 —— 畸形 URL 此前会让桌面端整个退出；
- 部署配置：数据库口令**必须显式设置**（口令写死在仓库里等于公开），
  数据库与 API 端口**只绑回环**（此前对公网敞开）；
- 发布流水线两处**静默跳过**改成了真失败；
  资产幂等判据从「同名就跳过」改成「同名**且大小一致**才跳过」，
  大小不同会报错要求人工确认 —— 不能悄悄换掉客户已经下载过的文件；
- 删掉了两个**只写不读**的死字段。

### 本版清理

#### 图片全部换成自生成的，来源写清楚

仓库里 24 张配图要换掉：6 张里带着别人的品牌与界面（能认出是哪家软件），
18 张是来源无法核实的实景摄影。

现在：**24 张全部自行生成**（抽象示意，无文字、无标识、无水印），
另删掉 2 张零引用的孤儿文件。
`apps/web/public/images/README.md` 写清了三个目录的数量、用途、制作方式与换图入口。

还有一层根治：`check:brand` 闸门此前**扫不到图里的字** ——
图片内容不在闸门覆盖范围内，所以只能靠人工过一遍视觉模型。

### 已知边界

- 音箱实听仍未做（设备离线）；
- 分享页看不到页型配图（鉴权面待定）；
- 户型页不提供配图（原因见上）。

## [1.1.0] - 2026-10-26

**产品名和图标终于归你自己，额度入口也不该露在外面时就不露。**

### 本版新增

#### 品牌可以换成你自己的（白标）

此前产品名与图标是**写死**的：登录页的品牌行、浏览器标签页标题与 favicon、
侧栏品牌行、Agent 技能包标题、PPTX 作者名、分享页落款 —— 全都是同一句
「智能家居 AI 工作台」。部署者想换成自己的品牌，改不掉。

现在有两个环境变量：

```bash
BRAND_NAME=我的智能家居工作台      # 产品名
BRAND_LOGO_URL=/branding/logo.svg # 图标（站内路径或完整 URL）
```

- 留空 = 沿用内置默认，**界面行为与之前完全一致**（零回归）；
- 改完重启 API 即生效，**不用重新构建镜像，也不用重新打包安装包**；
- 品牌信息由新的公开端点 `GET /api/public/branding` 提供 ——
  它必须在**登录前**就可用（登录页正是要显示它的地方），
  所以只能由后端给，不能走登录后的租户接口；
- 桌面端有第二个入口：用户数据目录下的 `desktop-config.json` 里加
  `brandName` / `brandLogoUrl` 两个字段即可，不用改环境变量。

图标给了就直接显示原图，**不套色块** —— 图标是你的，底色不该由本项目替你决定。

#### 模型清单按你自己配的 API 自动拉取

模型配置中心里选模型，靠的是**手打模型名**。服务商上新一批模型，
名字在别处的文档里、这里不知道 —— 只能去翻服务商网站，一个字一个字抄，
抄错一个字就是「模型不存在」，报错还看不出是名字错还是密钥错。

现在填好地址与密钥后，点「拉取模型清单」直接取回可选项：

- 页面打开时自动拉一次，失败不打扰你（可以手动再点刷新）；
- 拉到的模型名进下拉框，**同时仍然可以手填** ——
  有些服务商不在清单里却确实能调（比如自建反代），堵死手填等于堵死这条路；
- 拉取失败时给的是**分档的明确原因**（地址不对 / 鉴权没过 / 连不上 / 超时 /
  没填地址），不是一句「拉取失败」。

边界写清楚：**这是配置期的能力，不是运行时静默跟随**。
系统在每次调用时依然用你选定的那个模型，不会因为服务商半夜改了模型列表
就悄悄换掉 —— 上游改一次模型名导致全平台行为漂移，正是要避免的事。

#### 桌面端终于有设置界面了

桌面端此前改品牌要**编辑 `desktop-config.json`** 再重启应用。
现在个人中心里多了一张「桌面端设置」卡，管理员可直接改：

- 品牌名与品牌图标；
- 语音合成服务地址与令牌（**令牌不显**，只回「已配置 / 未配置」）。

保存即生效：品牌走公开端点，桌面端模式下**每次现读配置文件**，不缓存。
只有桌面端部署才出现这张卡 —— 纯 Web 部署访问该端点一律 404。

配置文件写入改成**原子写**（先写临时文件再改名），
避免写到一半断电留下半截 JSON 把桌面端启动卡死。

#### 方案页型配图可以换成门店自己的

报价 PPT 的每一页原来配的都是**写死的模板图**。门店想换成自己的效果图，
做不到。

现在新增「页型配图」板块，按页型逐个替换（封面页、户型页、报价页……）：

- 配图走已有素材库，不新增上传通道；
- 换图按**租户**存 —— A 门店的配图不会跑到 B 门店去；
- 选中的素材必须是**本租户**的，跨租户引用会被拒；
- **没配就完全不变** —— 仍走原来那套写死模板图，PPTX 导出、网页预览、
  打印视图三处口径一致。

### 本版修复

#### 侧栏底部的「额度」没被开关管住

个人中心里那个「界面显示额度与开源说明」开关，本意是关掉额度相关的展示。
但它只管住了**顶栏**的额度胶囊，侧栏底部那行「额度 / 设置 / 退出」里的
「额度」一直还在 —— 开关关了它照旧出现。

现在两处走同一个开关，关掉时侧栏底部只剩「设置 / 退出」。
（顺带把开关文案从「顶栏显示…」改成「界面显示…」，原先的文案与实际行为对不上。）

#### `/vip` 路由没清干净

项目定位是开源免费、没有充值也没有订阅，但路由表里还留着一条 `/vip`。
虽然它只是重定向到 `/quota`、页面上没人找得到，但**订阅制的字样留在公开仓库里
就是不对**。已删除。

#### 讲解音频的部署配置指向了一个不存在的端口

本机 `.env` 里 `NARRATION_TTS_URL` 写的是 `host.docker.internal:8777` ——
采集服务**根本没有 8777 这个端口**（那是开发期临时实例的遗留），
token 也是随手写的假值。

现象很隐蔽：状态接口**不报错**（URL 非空就算「配了」），
只有真去生成讲解音频时才 503。已指向生产的 **8767** 回环桥 + 真实 token。

同时把超时默认值从 `60000` 提到 `300000`：实测 1421 字的讲稿要合成 173 秒
（约每千字 120 秒），60 秒在长讲稿上**必然失败**。
`.env.example` 与 `docker-compose.yml` 两处默认值与说明同步更新。

#### Agent 能力清单里混着 4 条根本不存在的路径

Agent 靠 `GET /api/agent/manifest` 摸清「这系统能干什么」。
清单里 4 条分享相关路径写的是 `/api/plans/{token}`，
真实路径是 `/api/public/plans/:token` —— 少了 `public/` 一段。

Agent 照着清单调，必然 404，而且**报错信息看不出是清单错了**，
只会被当成「这功能没实现」，从此不再碰分享相关能力。

已按真实路由改正。

#### 校验清单的那道闸门在自我印证

清单与实现之间本来有一道闸门：拿真实路由表逐条比对清单，
不一致就 FAIL。问题出在**闸门自己的路由抽取器**：

它按文件扫 `@Controller`，一个文件只取**第一个**。
而 `plans.controller.ts` 里放了 4 个控制器 —— 后面 3 个压根没进抽取结果。
于是「真实路径 `/api/public/plans/:token`」被抽成了 `/api/plans/:token`，
清单照抄了这个错值，闸门比对「一致」，**放行**。

一个会自己给自己盖章的闸门，等于没有闸门。

改成按 `@Controller` 逐个分块扫描（并纳入模块文件里内联的控制器），
清单与真实路由不一致时闸门会真的变红。改完顺手把上面那 4 条幽灵路径修掉 ——
**只改清单不改抽取器，门禁仍然是绿的假象**，这两件事必须同批做。

#### 额度流水谁都能读

两个读租户额度流水的端点**没挂权限守卫**。
结果是：任何一个登录成员（哪怕只配了只读权限）都能读到**全租户**的额度账本。

这不只是「权限没配全」—— 是**越权读**。已补上 `tenant:billing:view` 守卫。

同类问题一并补齐：团队页 4 个角色分配路由补 `tenant:role:assign`，
反馈工单的新建与删除补 `cs:write`。

#### 快照范围漏了知识库

`/api/agent/snapshots` 的快照表清单漏了 `knowledgeDoc` ——
Agent 按清单「先打快照再删」的保护流程，对知识库文档**实际没有备份**。
已补进清单。

#### 一条时好时坏的冒烟断言（本地全绿、CI 偶发红）

「出图失败路径：作业 failed + error 非空，轮次同步 failed 且原因一致」这条断言
**本地连跑全绿，CI 上偶发红**（本轮实测 CI 639/640）。

根因不是功能坏了，是**断言只等了一半**：出图作业（`GenerationJob`）与出图轮次
（`ImageTurn`）是**两次独立的落库**，而断言的等待函数一看到作业落终态就返回 ——
那一刻轮次可能还没同步。本地快、CI 慢，差的就是这几十毫秒。

同类问题一共有三条断言（成功路径、幂等路径、失败路径），一起修了：
现在等**两侧**都落定再比对。

顺带把这几条断言**补上失败时的实际值** —— 原来红了只看到一句「FAIL xxx」，
根本分不清是作业没过还是轮次没同步。现在会把两边的状态与错误原文打出来。

> 这类缺陷本地复现不了，只能靠 CI 兜住。**「上轮 CI 是绿的」不等于这条断言可靠** ——
> 它可能只是上轮运气好。

### 本版清理

- **源码注释里的第三方站点地址与商业平台代号**：已全部中性化，
  功能不动（适配器照样工作），只是不再点名任何具体平台与站点。
- **源码注释里点名开源项目具体文件与代码片段的表述**：这类句子直接证明
  「代码是从谁那儿拿的」，比域名更危险，已改成中性表述。
  保留不动的只有「不能借鉴的项目」清单 —— 那是 AGPL 合规结论的依据。
- **品牌闸门补上「裸域名」检测**：原来只认 `https?://` 形式的网址，
  注释里写的「实测于某个站点」这种**裸域名整个漏掉** —— 而它恰恰是
  最容易流出的那种。现在一并拦下，且做了反向测试：
  故意写入一个第三方域名，闸门精确变红；撤掉后恢复全绿。
- **品牌闸门补上「自曝借鉴来源」检测**：借鉴动词后面跟着别人的产品名时拦下。
  判据收得很紧（动词 + 专有名词同时成立），否则「照抄上一轮的结论」这类
  正常工程用语会天天误报 —— 闸门天天误报就等于没有闸门。
- 顺带修掉闸门自身的一批误报来源（JS 属性访问如 `console.info`、
  `camelCase` 属性链如 `bubbleRoles.ai.footer`、lockfile 与闸门脚本自身的字面量）。
- **三个「勾了也没用」的权限项**：权限清单里有 3 项**后端零路由**，
  界面显示「可用」，实际什么都不影响 ——
  留着比没有更误导用户（以为给了权限就能用）。
  - 发布类两个（`publish:read` / `publish:write`）：所谓「发布板块」只是
    预置 Agent 人设加生图入口，能力已被内容读写两项完全覆盖；
  - 平台层一个（`platform:tenant:manage`）：后端没有对应路由，
    开源自部署时它被降级成成员管理动作。
  已从权限清单、预置数据、前端名表与数据库一并清掉（26 → 19 项），
  并给预置数据加了**陈旧权限行清理** —— 只删定义不清数据，
  老库里的残留行会一直挂在那里，界面上仍显示成可勾选项。
- **安装包里混进了一份冒烟测试产物**：`Resources/api/dist/test/smoke.js`
  （约 285KB）会被打进安装包。它不影响运行，但确实是白占体积。
  运行时裁剪清单里加一行就剔掉了（`dist/test` 整个目录是「冒烟测试产物，运行时不用」）。
- **公证脚本的中断点**：公证脚本原先在「读取提交历史」这一步**失败就直接抛异常终止**。
  而读取历史与上传走的是**同一个端点、同一条代理** ——
  代理链路抖一下（一次与公证内容无关的抖动）就能让整个流程中断，
  已经拿到的票据成果留在半路，225MB 还得再传一遍。
  现在改成读取历史**重试 4 次**，仍失败就按「暂时查不到」处理，不打断流程。

### 本版瘦身

按过度设计审查过了一遍全仓，删掉 **13 处「文件内外都零引用」的导出**
（含三张与前端重复的中文标签表、一份与前端逐行重复的权限目录）。
删权限目录那份时顺手补了一条冒烟断言，把前后端两份权限 action 清单钉在一起 ——
原先两份表并存，漏改一处会让界面显示的权限名与实际生效的 action 对不上，而两边都不报错。

### 本版验证

- **桌面端 1.1.0 正式安装包已重打并公证** —— 1.0.8 的包里没有本版改动，
  「代码提交了但装到手上的还是旧包」不算交付。
  运行时自证（起库 → 迁移 → 种子 → 登录）、签名闸门（129 个 Mach-O 全签名 +
  bundle 封印有效）、zip 闸门（打包阶段 19967 个非 ASCII 条目标志齐全、
  最终分发的 42704 个同样齐全、数据区逐字节一致）逐条通过。
  app 与 dmg 两次提交都是 **Accepted**，票据已装订；
  「从 dmg 拖出来双击」这条真实路径单独验过 —— dmg 里的 app 自己就带票。
- **实际出声用手机播放闭合** —— 本机三个音箱实体仍全部离线（设备云不可达），
  但那是设备侧的问题：改用手机当播放终端，采集端 TTS 输出与工作台方案讲解音频
  各验一遍，**三处独立读数时长精确一致**（148.34 秒 / 236.18 秒），
  系统音频层 `AudioTrack state:started`、16kHz 单声道与 WAV 头逐项对得上，
  播放器界面进度条在走。音箱恢复后补一次实听即可。
- 冒烟 **640 条全绿**（本版新增 38 条：模型清单拉取 11 条、桌面端设置 13 条、
  页型配图 14 条）；typecheck / build / check:docs / check:brand /
  check:templates / check:pptx 全绿 —— 七道与 CI 的 gate job **完全一致**，
  少一道就是「本地全绿、CI 全红」。
- **CI 全绿**：门禁（typecheck + build + smoke）、桌面端编译（tsc）、
  桌面端 Windows 打包（安装包 + zip）；Windows 产物**由 CI 直接推到 Release** ——
  600MB 走本机代理实测只有几十 KB/s 且频繁断流，取回再上传要一个多小时，
  CI runner 在内网是秒级。macOS 产物仍在本机上传：签名与公证只能用本机证书做。
- 发布资产的那道 job 有个坑值得记：`gh` 在 CI 里靠 git remote 推断仓库会失败，
  把「查不到 Release」误判成「Release 不存在」而**静默跳过** —— job 报成功、
  资产没上传。改成 curl 显式路径，查不到就把原始响应打出来，不再吞错误。
- 本地全绿而 CI 偶发红的那条断言也一并修了（见上文「一条时好时坏的冒烟断言」）。
- 交付前数据清理并逐项核对回基线（租户 1 / 用户 2 / 成员关系 2 / 角色 11 /
  权限 **19** / 预置分类 39 / 产品 139 / 素材 33 / 方案 1 / 页型配图 0 /
  知识库 0 / 审计 4 / 抽取作业 0 / 额度账本 8 / 工单 0 …），
  素材卷 33 个文件与库内引用**逐条双向对账**，无孤儿、无悬空引用。
- 顺手剔掉了库里最后两张**测试残留**素材（标题就叫 `test` 与 `big-photo-test`，
  零引用）—— 交付出去的库不该让客户在自己的「我的作品」里看到这种条目。

## [1.0.8] - 2026-10-25

**让报价 PPT 会说话，并接上采集端那条线。**

上一版把 24 个板块逐个点开，把「看着能用、其实不能」的东西挑了出来。
这一版往外接：**报价 PPT 有了配套讲解音频**，
**现场采集到的物料能一路走到工作台变成方案**。

### 本版新增

#### 报价 PPT 的配套讲解音频

交付包以前是「三件套」：PPTX + 讲稿 Markdown + 图片包。
客户拿到的是一份要自己看的文字稿 —— 现场没人念，音频才是给客户听的。

现在交付包可以是「四件套」，多出来的第四件是逐页讲解音频（WAV）。
文本的**唯一来源仍是前端** `buildNarrationText`（页序含点位清单续页），
服务端只负责合成与存放，不重新实现一遍讲稿 —— 两份真相必然漂移。

合成引擎做成**可插拔**的外部服务（`NARRATION_TTS_URL` / `NARRATION_TTS_TOKEN` / `NARRATION_TTS_TIMEOUT_MS`）：
工作台容器里没有 macOS `say`、也没有离线语音引擎，
自己塞引擎等于每个部署都多几十 MB 与一份许可负担。
**没配置时降级为三件套**，并在响应里说清「为什么没带上音频」，不假装成功。

三个新端点（agent 能力清单从 165 条增至 **168 条**）：

- `GET /api/plans/{id}/narration-audio` —— 只读，查有没有、地址、多久
- `POST /api/plans/{id}/narration-audio` —— 按需合成，同版本复用
- `GET /api/plans/{id}/narration-audio/file` —— WAV 流

文件流端点**必须单独一个控制器**：`?token=` 的兜底守卫是**追加**在类级鉴权守卫之后的，
同一个类上挂两个守卫，先跑的那个没有兜底 → 永远 401。

音频不进素材表：它是方案交付物不是用户素材，入库会被清理工具当孤儿删掉。
改为纯文件 + 专用端点，并在存储统计里**单列 `narration/` 一类** ——
否则它会被算成孤儿文件，污染存储面板的口径。删方案时连带清掉音频。

#### 采集端 → 工作台的入站链路

工作台早就有一个「转写文本 → 结构化建档」的入站口，但**没有人调它**。
现在采集服务侧补上了调用方，现场口述的物料能直接落库成产品。

契约、边界与实测证据见 [采集对接与讲解音频-方案.md](./docs/development/采集对接与讲解音频-方案.md)。

### 本版验证

- 采集 → 建档：口述物料 → 抽取评分 **97**、**0 缺项**、CONFIRMED → 落库成产品
- 方案 → 音频：576168 字节 WAV / 17.88 秒
- 三种取用方式都通：`?token=`（浏览器）、`Authorization: Bearer`（agent 机器凭证）、状态端点
- 交付包：7 个条目含 WAV，**7/7 条目都置了 UTF-8 标志位**（Windows 解压不乱码）
- 设备播放：智能家居中控容器成功取到音频（HTTP 200 / RIFF），播放请求被受理

### 已知边界

- **实际出声未验**：本机三个音箱实体当前全部离线（设备云整体不可达）。
  已证到「播放请求被受理」与「中控能取到音频」，
  缺的是设备在线那一步 —— 设备恢复后需补一次实听。
- 合成引擎是外部服务，**采集端的新端点需要重新打包安装后**才具备，
  本轮端到端实测走的是源码实例。

## [1.0.7] - 2026-10-24

**把 24 个板块逐个点开，找出十余处「看着能用、其实不能」的东西。**

这一版是一次「真操作」：用浏览器把 24 个板块逐个走了一遍，
对有前置条件的入口（要选产品、要答完题、要先建方案）补做了一遍真实操作，
再用 API 与 SQL 核对数据真的落库、引用真的对得上。
走查的价值不在于「都挺好」，而在于它挖出了三类**编译器不会报错、测试也不会覆盖**的坏东西：
被注释吞掉的界面、模型名兜底被空串挡住、思考 token 吃光预算导致正文一个字都不吐。

### 本版修复

#### 十六处入口是被注释吞掉的，不是被删掉的

恢复一批生成类入口时，代码写成了 `{/* + 代码 + 残留 {/* + 同一份代码 + */}` ——
内层的 `{/*` 没有配对闭合，外层的 `*/}` 把**两份代码一起**吞掉，
编译器完全沉默，不报任何错。后果是：AI 生图页写着「点『生成图片』」，但按钮根本不存在；
`/quota` 路由落到兜底跳回首页；「我的额度」卡片凭空消失。

本版恢复 16 处入口，并给这类事故加了机器闸门：
`pnpm check:templates` 现在会扫全仓库检出「注释块内再写 `{/*`」，
并锁死 14 条关键入口必须出现在**去掉注释后**的代码里（107 → 115 条断言）。

#### 模型名兜底被空字符串挡住（两处功能 100% 不可用）

模型名解析写的是 `cfg.model ?? input.model ?? 默认模型` ——
`??` 只认 null/undefined，而「不锁死模型、跟随默认」这个语义是用**空字符串**表达的，
于是空串原样透传，发给上游的就是空模型名，对方回 `unknown model ''`，
功能一点都不可用，报错还完全指不到真因。现在统一按「空串即未指定」处理，
数据库显式配置 > 调用方指定 > 默认模型，三档优先级都有断言守着。

#### 思考 token 吃满了预算，正文一个字都没吐

推理模型的**思考 token 也占 `max_tokens` 预算**。预算一被思考吃光，
上游就是「正常结束但正文长度为 0」——表现是点了没反应、页面全是空。

实测对照（M3.1-Flash）：灯光诊断给 1200，其中 1199 被思考吃掉、正文 0；
图片反推提示词给 600，599 被吃掉、正文 0。改成 6000 / 8000 后正常产出。
配套加了一道可观测性：正文空且被判定为截断时，直接报出「思考 token 用了 X/Y」，
让人一眼知道该调预算，而不是去猜「模型没听话」。

#### 备份原来根本恢复不回来

应用内的全库备份只导出数据库行，**不含产物卷里的文件**。
恢复之后方案的数据都在，但它引用的户型图、渲染图、交付包一个都不存在 ——
「备份成功」却恢复出一个残缺的产品。

现在有了真正可恢复的备份：`pnpm ops:backup` 一次产出「数据库 + 产物卷」两份，
附清单与校验和；`pnpm ops:restore` 恢复前先验校验和，对不上直接拒绝，
默认预演模式，要真恢复得显式加 `--yes`。

#### 备份脚本自己有两个「看着成功、其实没做」的洞

新写的备份脚本第一版**只测了预演模式**，真跑一次才发现两个问题：

**一、产物卷恢复从来没有真正执行过。**
恢复期间必须先停掉 api 容器（不然它会继续写库写文件，写出混合状态），
而脚本停完容器之后又 `docker exec` 回这个容器去恢复产物卷 —— 容器已经停了，exec 必然失败。
脚本只 warn 一句、**退出码还是 0**。后果是数据库恢复了、文件没恢复，
方案照样残缺。现在产卷的清空与解包改用一次性临时容器挂同一个卷。

**二、每份备份都白背一份库快照。**
卷里躺着用不上的 JSON 库快照（内容与同一份快照里的 `pg_dump` 完全重复），
实测 3 份就 266.5MB，每做一次全量备份就多背一遍。现在打包时排除掉。

两处都配了行为级回归检查（`pnpm check:backup`，用假 docker 跑真实脚本，断言命令序列与顺序），
并做了三轮反向测试：把 bug 放回去，断言精确变红。

配套还修了一处守卫失效：备份目录「不能放在 uploads 卷内」的检查，
拿物理路径去比逻辑路径，在 macOS 上永远对不上，等于没有这道门。

#### 配额只是个好看的数字

上传配额此前只被读来**报告**，没有任何写入路径比较过它 —— 也就是说配额只是个装饰。
现在上传前按租户算已用量并在**写盘之前**拦截（上传不扣额度，所以要自己拦）。
面板的口径也从「入库行之和」改成卷内真实占用：原来报 4.2MB，实测卷内已经用了 315MB
（其中 266.5MB 是冒烟期遗留的库快照与孤儿交付包，本版已清掉，现在卷内 17.2MB）。

#### 三张表只增不减

配置快照没有上限、审计日志没有保留期、提交幂等记录从不被清理。
现在：每租户保留最近 20 份自动快照（手动快照永不自动删）、审计保留 90 天、
幂等记录每 200 次提交触发一次清理 —— 都挂在已有的触发点上，不额外引入定时器。

#### 删方案不留交付包、删素材不认引用

交付包是纯文件不入库的，方案删掉后没有任何人回收它 ——
每删一个方案就永久留下一个包（实测单个 3-20MB）。现在删方案连带删包。
删素材的保护也从「只看产品图」扩到全部引用来源：原来删掉方案正在用的户型图，
方案当场裂开而接口还返回成功。

#### 文件流不再整读进内存

素材下载原来把整个文件读进内存（视频上限 100MB），并发几个请求就能把进程压垮。
改成流式 Range 响应，支持 `bytes=100-`、后缀 `bytes=-500`，越界回 416。

## [1.0.6] - 2026-10-24

**把没人守着的数字和没人调用的代码清干净，顺手堵上一处后端能绕过的口子。**

这一版是一次「审查 + 收口」：拿过度设计的尺子把整个项目过了一遍，
找出十处**导出了但全仓库没人调用**的死代码、三处**注释与实现对不上**的口径漂移、
两处**文档说的和代码做的不一样**的漂移。发现的不只是冗余 ——
还翻出一处真问题：**户型图的体积上限只在前端拦，绕过界面直接打接口就能塞超大文件进来。**

### 本版修复

#### 后端现在也会拦户型图的体积与归属

上传户型图有 20MB 单文件、35MB 总量两个上限，但这道门**只建在前端**。
前端是给用户看的提示，不是安全边界 —— 直接调接口就能绕过它，
后端照单全收，把超大文件写进对象存储。建方案与挂接户型图两条入口现在都由后端校验：
单文件超限报「第 N 张超过 20MB」，总量超限报「总大小不能超过 35MB」，
混入他人租户的素材也在这里挡住。

顺带修好一处「同一问题两个出口」：建方案时压根没校验过户型图归属，
挂接时校验了归属却漏了体积。现在两条入口走同一套校验。

#### 反馈页的「失败请求」不再是永远空的

反馈页一直有一块「N 个失败请求」的展示，但记录这个动作的函数**从来没有调用方** ——
也就是说用户报错时提交的上下文里，永远没有「最近哪个请求失败」这一项，
而文档里承诺过有。现在记录挂在请求的唯一出口上（网络错误与 HTTP 错误两条路径），
反馈页终于能显示「刚才哪个接口报错了」。

只在已登录时记录：未登录时的失败与业务无关，不该污染上下文。

#### 发布闸门现在真的会验数据区

zip 自检脚本的注释里承诺了「抽若干条目比 CRC，确认只改标志位没有连带破坏内容」，
但代码里**根本没有这个检查** —— 注释在撒谎。
现在补上了：抽条目、解压、比 CRC32，用 Node 内置的 zlib，不引新依赖。

这一层不是凑数。改标志位改的是**条目头**，而 zip 里最容易被改坏的就是头
（历史上就踩过「按 local header 顺序跳偏移会错位」这个坑）。
只查标志位能证明「名字对得上」，证明不了「内容还读得出来」。

### 本版清理

#### 十处零引用的死代码

审查用「导出了但全仓库零调用」这把尺子量了一遍，删掉十处：
一份没人用的交付模版标签表、一份与现有插页逻辑重复的页序列构造器、
三个算完没人用的像素测量函数、一条从未接上的「自动记录失败请求」包装器、
一个重复的 zod 校验对象、一份没人调的迁移列表函数，等等。

删的都是「导出后零引用」—— 不改任何运行时行为。

有两处**看着像死代码但其实不该删**，特意留着：
效果图的压缩阈值常量虽然没人引用，但旁边的注释在教人按错的阈值改代码，
所以删常量的同时把注释也改成了实际口径；
「户型图不压缩」和「效果图要压缩」的说明也纠正过一遍 ——
原来压缩函数的注释把户型图列进了压缩范围，而户型图实际**根本不压缩**
（压缩会毁掉墙线与尺寸标注），照着注释改会做出坏图。

#### 两处文档漂移

- README 里的迭代记录链接停在 1.0.2，最近三版（1.0.3/1.0.4/1.0.5）在公开仓库**没有任何入口**，
  读者找不到。已补齐链接与文档索引。
- 能力清单的源码注释里写着「164 条操作」，实测 165 条 ——
  而 README 与《Agent接入指南》里的同一个数字**是对的**，且有门禁断言守着。
  也就是说这个 164 是**没人看守的重复数字**，历史漂移就是这么来的。
  现在把这个重复来源删掉，README 作唯一来源。

#### 桌面端脚本的三处小瑕疵

一行被下一行完整重复的孤儿注释、一个传了却没用的参数、
以及上面说的那条没实现的注释承诺。

### 门禁

pnpm typecheck / build / smoke（571/571）/ check:docs / check:brand 全绿；
check:templates **107/107**（新增 4 条）、check:pptx 6/6、check:pptx-render 6/6；
桌面端 verify:zip / verify:signature / verify:runtime 全部通过。

新增的 zip 数据区闸门做了**反向测试**：造一个缺标志位的 zip（能抓到）、
改坏一个数据字节（能抓到）、修完标志位后三项全过（证明只改头不破坏内容）。

## [1.0.5] - 2026-10-23

**让「原图对照」模版真的交出改造前后对照，而不是两张原图。**

上一版把交付件的模版体系理顺了（三种户型模版、三种点位标记样式），
这一版在真实交付物上逐页核对时发现：**「原图对照」模版交出去的，
右栏根本不是 AI 精装修效果图，而是客户原图；图注却写着「AI 精装修效果 · 点位同步」。**
标签与画面同时在撒谎 —— 客户拿到的是「原图 vs 原图 + 点位」，
模版承诺的改造前后对照一点也没兑现。这一版把三处联动全部对齐。

### 本版修复

#### 「原图对照」的右栏换成真正的 AI 精装修效果图

现在的画面是：左栏客户原图、右栏 AI 精装修效果图，两张**都不叠点位**。

不叠点位是刻意的：AI 精装修图是模型重画的，构图与客户原图有出入
（改了布局、加了边距、挪了开口），而点位坐标是按**客户原图**标的，
叠到 AI 图上必然错位 —— 点位图是施工交底的依据，位置错了比没有图更糟。
所以对比模版的点位信息靠右栏的品类汇总与「设备清单与报价」页给，不靠图上的徽章。

顺带修掉两个连带问题：

- **两张图不再被压扁**。左右两栏是竖框，而底图预裁用的是横向比例，
  两张图都被拉伸变形。现在按各自原比例摆放 —— 客户户型图两侧的墙体不会被裁掉。
- **前端预览补上「原图对照」分支**。以前门店在页面上看到的是单图，
  客户在 PPT 里收到的是左右对照，两边对不上。

#### 户型页的文案跟着画面走

三套模版的画面完全不同：点位标注图上有编号徽章，原图对照与单张效果图上没有。
原来三套模版共用一段文案 ——「把中控、面板、传感与窗帘电机的落位逐一点出」，
在原图对照模版下等于当着客户的面说图上有、图上却没有。

现在每个模版各有一套文案与页型标签：

| 模版 | 页型标签 | 画面 |
|---|---|---|
| 点位标注图 | 户型与设备点位 | 客户原图 + 编号点位 + 编号清单 |
| 原图对照 | 户型改造前后对照 | 左客户原图、右 AI 精装修效果图 |
| 单张效果图 | 智能精装效果示意 | AI 精装修效果图 |

正文、页眉标签、引言金句、讲稿备注一并跟着改 —— 客户看到的每一句话
都和画面说的是同一件事。

#### 历史遗留示例方案的叠字已修正

平台租户里那条早期示例方案的第 9 页标题是「落地交付｜从方案确认到**会用会用**」
（模型把同页金句的句式套进了标题）。交付前预检本就能报出这类叠字
（只报出来让人改，不自动改 —— 生成侧做字符去重会误伤「一步一步」这类正常表达），
但这条是我们自己造的示例数据，直接改成了「从方案确认到真正会用」。

### 口径收敛

「模版 → 这一页长什么样」原先在 PPTX 与前端各写了一遍内联判断，
改一处忘另一处就静默跑偏 —— 这次跑偏的就是它。现在抽成两个纯函数
（`floorplanImages` 决定用哪张图、`floorplanPageCopy` 决定写什么话），
PPTX / 分享页 / 预览共用同一份。

「点位清单要不要出编号」也不再各写一遍判定，直接用页序的唯一来源
`deliverPointCount` —— 页上有没有编号徽章，是唯一判据。

### 门禁

- `pnpm typecheck` / `build` / `smoke`（**571/571**）/ `check:docs` / `check:brand` 全绿
- `pnpm check:templates` **103/103**（原 64/64）：新增 39 条模版口径断言，
  覆盖三套模版的图、标签、文案与页序
- `pnpm check:pptx` 6/6、`pnpm --filter @app/web check:pptx-render` 6/6
- 新增**防跑偏闸门**：两个渲染入口必须调用同一份纯函数，
  且源码里不允许再出现「原图 ?? 效果图」这种内联写法（扫描发现即 FAIL）

## [1.0.4] - 2026-10-22

**让交付物里的价格是算出来的，让点位标记落在图上该在的位置，并补上 Windows 版本。**

上一版立住了「界面管看与管、生成交给 Agent」的边界。跑通之后暴露出四个真问题：
交付物里的报价只存在于报价页、没进 PPT；产品库抓回来的价格全是 0；只有 macOS 版本；
点位标记落不到平面图的真实位置。这一版逐个解决，并把图片授权彻底收干净。

### 本版新增

#### 侧栏功能可按需隐藏（功能全在，默认全开）

上一版把一部分侧栏入口收起来了，而且是在代码里注释掉的 —— 用户在设置里无处可调，
只能等我们改代码发版。这一版把「功能有没有」和「默认显不显示」拆开：功能一律保留、
默认全部显示，改由「个人中心 → 侧栏功能显示」逐项开关（17 个入口）。
关掉的入口侧栏立刻消失，功能与数据都还在，随时能再打开。

#### 平面图与点位有了专门板块

点位是会反复改的（施工完挪个位置、换型号）。原先点位编辑器藏在流程里，改一次要重走
一整圈流程；而且带方案进入时是**空白画布** —— 底图与已有点位都不加载，只能从零重画。
现在侧栏多了「设计交付 → 平面图与点位」：按方案列出每张图的现状，点「继续改点位」直接进，
进入即回载底图与已有点位，保存后留在点位板接着改。点位位置既能拖，也能输坐标
（精确到 0.1%）：拖拽定大方向，数值定准位置。

#### 百宝箱的工具与项目连起来

百宝箱里的工具以前各干各的：出的图不知道属于哪一单，点位图画完了方案也看不到。
新增 `PATCH /api/plans/{id}/assets` 统一挂载端点，按 slot 分派到方案上**已有**的
`renderAssetIds` / `videoAssetIds` / `floorplanAssetId` —— **不新增表、不改 schema**。
配套「当前工程」上下文：先选一个正在做的方案，工具产出的图/视频/点位就能挂进它。

#### 导出的 PPT 前两页能直接显示了

前两页在 PowerPoint / WPS 里要点播放才看到内容，文件结构与编码却查不出问题。
根因在第三方库：pptxgenjs 4.0.1 在生成文字阴影的 XML 时会**原地改写**传入的阴影对象，
而阴影参数被定义成模块级常量到处复用 —— 每用一次就被再换算一次，
几十次之后导出的是 `blurRad="2.44e+95"` 这种天文数字。参数越界后
PowerPoint 解析该形状失败并直接跳过，于是那一页的卡片、正文、图框全没了，
只剩背景和预览框。

阴影参数改成工厂函数（每次返回新对象），并加了一条自检：
用真实的 pptxgenjs 跑一遍再解压校验每页参数，其中一条断言专门验证
「共享常量确实会被原地改写」，谁改回共享写法脚本立刻变红。已接入 CI。
实测导出 15 页，其中渲染异常的页从 14 页降到 0 页。

#### 界面上的生成类入口全部放回

上一版把「点一下就消耗算力」的按钮从界面收起，交给 Agent 通过接口调用。
这一版全部放回：工作台的对话输入卡与快捷卡、侧栏的四个入口（开始接单 / AI 生图 /
AI 生视频 / 智能方案）、各业务页的生成按钮（精装修效果图、方案文案、AI 解析建档、
AI 跟进建议、生图、生视频、灯光建议、灯光场景视频、AI 批量处理、三源提取入口）、
个人中心的额度与账本明细。

理由很简单：**界面是给门店用的，Agent 接口是给集成方用的，两条路都得有。**
入口收起来，门店打开应用就只能看资料，自己的业务走不完。
唯一保持收起的是使用指引里那张「按额度扣费」表 —— 「扣费」会被读成充值。

#### 预置智能体的假热度清零

智能体市场里 13 个预置智能体写着「使用热度 1020 次」这类数字，
那是写死在代码里的演示值，不是任何人的真实使用量。全部清零，
次数为 0 时显示「内置智能体」，不再显示「使用热度 0 次」。

#### 方案交付物多了「设备清单与报价」页

交付物里的「预算规划」页是模型写的预算区间（估算、没有依据）。这一版补一页
**算出来的**清单：数量 = 该款设备在平面图上的点位个数，单价 = 产品库参考零售价。

- 清单与平面图一一对应，客户翻两页就能对着图核对每一台设备
- 报价在服务端算，PPTX / 完整讲稿 / 分享页三处同源
  （分享页是免鉴权公开页，客户端拿不到产品库价格）
- 页序插在「预算规划」页之前：先看设备多少钱，再看整体工程预算区间
- 设备种类多时按每页 14 行转页，**不截断**（少列几项客户会以为那几项不用买）

#### 产品库补齐参考零售价

品牌官网多为「在线询价」，抓取拿不到价格。本版按 2026 年主流智能家居零售价调研
逐品类定参考零售价，并沿用项目内既有的三级价关系
（渠道价 ≤ 工程价 ≤ 零售价）。覆盖 115 条产品、11 个品类，按「品类 + 规格」分档
（开关按按键数、窗帘按轨道米数、中控屏按型号…）。

价格走正式导入路径 `POST /api/products/import`，按「名称 + 品牌」幂等，
实测两轮均 `updated`、记录 id 不变。

#### 点位坐标按图片形成

点位图上每个数字徽章都要落在平面图里那个设备真正该在的位置：主卧的吸顶灯
不能画到隔壁书房去。点位编辑器新增「AI 识别布点」：上传户型图后点一下，
系统读图识别出每个房间及其在图上的范围，再按「空间类型 → 标准设备配置 →
品类典型位置」把点位算出来，标记**必然落在正确房间**。

- 房间框由模型读图给出（140㎡ 户型 13 个房间边界误差实测小于 1%），
  装什么与装在哪由本地规则计算 —— **确定性**，同样的户型永远得到同一套坐标
- 设备从门店自己的产品库里挑（自建库优先 + 品类与名称关键词匹配），
  报价页列出的每一台都是库里真实存在、有参考零售价的型号
- 房间框画在底图上、清单带房间名，方案师能当场核对「这个标记是不是在这个房间」，
  点位仍可逐个拖拽微调
- 试过让模型直接给每个点位的坐标（token 多一个量级、相邻房间必然串位），
  也试过让模型同时选设备（实测耗时 180~240 秒且会超时）—— 两条路都没走

#### 技能包改到客户真的能用

技能包（`GET /api/admin/model-config/agent-skillpack`）是外部智能体的说明书。
这一版按**客户装完之后的真实用法**逐条走查，发现并修掉四个会导致智能体跑不通的问题：

- **示例地址不再写死**。技能包里的接口地址按「你这次访问用的地址」算出来 ——
  客户从 `https://work.example.com` 访问，示例就是这个地址；
  桌面端的接口端口每次启动都随机（60988/60989…），写死的地址必然连不上。
- **知识库端点写错了**。原先写 `POST /api/knowledge/search`，这个路由不存在
  （外部引擎是 `/api/knowledge/external/search`，本地资料库才是 `/api/knowledge/docs/search`）。
- **能力清单分组 id 写错了**。原先写 `?group=products`，19 个分组里没有这个 id。
- **接单解析只解析、不建档**，原先没说清楚，智能体调完就以为完事，
  接单在列表里「凭空消失」。现在明确写成两步。

另外**开篇新增「动手前先确认三件事」**：地址、模型密钥放哪、额度。

**模型密钥放哪里**（客户装完的第一件事，写不清就卡在这）：

- 管理员在线配置（推荐）：「系统管理 → 模型配置」页，存数据库、**保存即生效不用重启**，
  优先级高于 `.env`，页面上有「测对话 / 测生图 / 测生视频」按钮；
- 部署时写 `.env`（改完要重启容器）：`LLM_*`（对话，任意 OpenAI 兼容端点）、
  `IMAGE_*`（生图）、`VIDEO_*`（生视频）；不填 `LLM_*` 时回退 `MiniMax_*`。

配完用 `GET /api/admin/model-config` 查状态，`keyConfigured=true` 才算配好。

#### 客户的问题能提交到作者仓库

反馈工单是**租户内**的，本租户管理员看得到，但**作者看不到** ——
每个部署都是独立租户，作者手里没有跨租户的工单视图。
结果就是客户的问题在作者这边根本不存在。

现在「问题反馈」页每条记录多一个「提交到作者仓库」按钮，
点开会带着标题与摘要打开作者仓库的新建 issue 页面，提交前可自行删改。
详情只带前 300 字：issue 在公开仓库里，越短越不容易带出敏感信息。
作者仓库地址可用 `AUTHOR_REPO` 环境变量改（fork 或二次开发时指向自己的仓库）。

#### 15 页以上的方案不再生成失败

15 页方案此前**稳定失败**（HTTP 503「模型返回格式异常」）。根因不在提示词，
在于**思考 token 也占输出预算**：实测模型一次输出的 7976 token 里有 4415 是思考，
15 页正文加讲稿本身就要约 9000 token，两者相加撞上写死的 12000 上限，
JSON 说到一半被截 → 括号不配平 → 解析失败。

输出预算改为按页数给（每页 1800 token，下限 12000）。同时把两种失败**分开报**：
`LLM_JSON_TRUNCATED`（输出被截断，要加预算或减页数）与
`LLM_JSON_PARSE_FAILED`（压根没输出 JSON，要改提示词或换模型）——
以前都报同一句「格式异常」，运维只能靠猜。

顺带修掉 15 页以上**场景页编号倒序**的缺陷（交付物里是「补充场景 6、5、4、3、2、1」）。

#### Windows 版本

新增 CI 的 `windows-latest` 打包 job：安装依赖 → 编译 → 裁运行时 → **运行时自证**
（起库 → 迁移 → 种子 → 登录）→ `electron-builder --win` → 产物名 ASCII 校验 → 上传 artifact。

运行时自证放在这里是刻意的：证明裁剪后的运行时在 Windows 上真的能起内嵌
PostgreSQL，这步不过就不发跑不起来的包。Windows 产物名改 ASCII
（nsis 默认会用中文 productName，GitHub 会剥掉资产名里的中文）。

#### 预置的管理员账号终于能改了

桌面端预置的管理员手机号与密码是写在公开文档里的示例值，任何拿到应用的人
都能用它们登录。之前只在第一次启动时弹一次窗提示「请修改密码」，而那句提示
还有个 bug：`adminPasswordChanged` 这个标记从来不会被写成已修改，于是**每次启动
都弹**一遍；真去改密码之后它照弹不误。

这一版改成按**真实凭据状态**判断：每次启动用预置的手机号与密码试登一次
（登录不消耗额度），登得进去就说明还在用公开示例值，弹窗说清这两个值在哪里改；
登不进去说明已经改过，不再打扰。

「个人中心」新增**修改手机号**入口：

- 不要求旧密码。典型场景恰恰是「这个号本来就不是我的」，要求输入旧密码等于把人堵死；
  安全边界是「已登录 + 本人操作」
- 全库查重，手机号已被占用会被明确拦下并报出是谁的问题类型
- 改完自增令牌版本，**旧会话立即失效**，用新手机号重新登录
- 填回当前号码是幂等操作：提示「手机号没有变化」，**不会把你踢下线**
- 机器账号（接口调用用的那种）不允许改手机号
- 管理员想换人时，个人中心给出路径：去团队页把对方设为管理员，再把自己降级

#### 角色终于能改了

角色的**删除**本来就有，**修改**的后端接口也一直都在，只是界面从来没调用过 ——
界面上能建角色、能删角色，唯独改不了。现在每个自定义角色都能改名、改说明、
改权限组合；系统预置角色不可编辑（要改就复制一份再改）。

- 权限面板**只列出你自己拥有的权限**，防止把自己配出越权角色
- 权限一项没动就不提交，避免无谓的写操作
- 删除正被成员使用的角色会被拦下，并直接告诉你**还有几个人在用**
- 界面上的权限目录补齐到 **22 项**，与后端一致 —— 原先少列了「对标情报」两项，
  少列等于「勾了也会被悄悄抹掉」
- 修一个真 bug：把自定义角色分给成员时，前端传的是角色 key 而后端只认 uuid，
  导致自定义角色**根本挂不到成员身上**，连带「角色正在使用中」的拦截永远触发不了

#### 产品图标大小统一了

同一列产品里，有实拍图的铺满格子，系统自绘的品类图标却只有一半大 —— 看着像两套东西。
现在自绘图标统一占到格子的 **80%**（点位标记同理），与实拍图的观感对齐。

顺带统一了一处三端不一致：分享页、PPTX、PNG 导出各写各的合成宽度（1200/1400/1600）。
底图分辨率够高时三者结果相同，但底图偏小时会产出三张不同尺寸的图，
**同一个方案在分享页、PPT 和导出图里长得不一样**。现在统一为 1600。

### 本版修掉

- 品牌抓取不再把官网主图落库。官网图托管在第三方 CDN 上，交付物里长期热链依赖它
  （对方下线就缺图、客户 IP 漏给第三方、离线打开是空的），产品图一律改走
  **自绘品类图标**（57 个图标 key，覆盖 39 个品类）。门店自己拍的实拍图不受影响
- 报价页的合计行与底部引言条在 14 行满页时压在一起，已重排（表底 6.09、
  合计行 6.15、引言条 6.5）
- 交付前检查新增一类问题：模型偶发的叠字（如「从方案确认到**会用会用**」——
  模型把同页金句的句式套进了标题）。原先只在生成侧做字符去重，实测会误伤正常表达
  （「一步一步」被削成「一步」），中文里 ABAB 既可能是错误也可能是正常叠词，
  字符层面区分不了 —— 改为在**导出前报出来**让用户改，判据只清「两字组 + 组内两字不同
  + 紧邻出现」，宁可漏报也不误报
- Windows 打包失败：内嵌 PostgreSQL 的包目录名取的是 `${process.platform}-${process.arch}`
  = `win32-x64`，而实际包目录是 `windows-x64` —— node 的平台标识与包名不是一套，
  在 Windows 上必然找不到。mac 上 `darwin-arm64` 恰好同名，所以这个坑只在 Windows 暴露
- 品牌检查不认 Prisma 官方引擎分发站 `binaries.prisma.sh`（引擎探活脚本引入的），
  已登记进白名单（公开包分发源，非商业平台）
- 确认手机号没改却被强制登出：服务端对「填回当前号码」是幂等的（不动令牌版本），
  界面却无条件提示「请用新手机号重新登录」并清掉会话 —— 用户只是核对一下号码
  反而被踢下线。现在服务端会明确返回「是否真的改了」，界面据此决定要不要重登
- 角色说明里的 Markdown 星号漏到了界面上：财务角色的说明显示成
  「**只能看不能改价**」，星号原样显示成了噪音。角色说明是纯文本字段，
  不渲染 Markdown —— 星号去掉，重跑一次种子即同步
- 侧栏的分组标题和组内入口同名，看起来像同一个入口出现了两次：
  分组标题「智能百宝箱」下面第一行又是「智能百宝箱」。
  分组名改成「工具与内容」（覆盖组内的工具箱、知识库、作品、对标情报、内容提取），
  **入口名保持「智能百宝箱」不变**。顺带修掉分组名在侧栏与设置页各写一份的漂移 ——
  现在共用同一份常量
- 桌面端在数据目录丢失后重装，会出现「登录不进去」：数据库被重建成了空库，
  但程序看的是配置文件里的「已完成」标记，**以为种子已经跑过就不再播种** ——
  结果库里一个用户都没有。现在改成直接查库确认管理员在不在，没有就补跑一次种子。
  顺带修好的：数据目录清空后重新打开应用会自己重建好，不用重装

### 本版验证

- **点位闭环**（改点位 → 挂工程 → 重新导出 PPT 拿到新数据）：
  把第 1 个点位从 (6.4%, 28.6%) 改成 (25%, 55%)、第 45 个改成 (80%, 70%)，
  重新导出 PPTX（2,933,483 字节 / 15 页），解包取合成图与原图做像素差分，
  44 个标记块中两个目标点实测偏差 **0.7px / 0.8px**，旧坐标位置无标记
- 侧栏开关：17 个开关默认全开；关掉「AI 智能体」侧栏立刻少一项、写入
  `["/agents"]`；点「恢复默认」写入 `[]`、17 项全回
- 百宝箱 ↔ 工程：选中工程后 11 个工具标记从「可入方案」变「入方案」，
  点「设备点位布置」跳到 `/floorplan?planId=<当前工程>`
- 新挂载端点错误分支：挂他租户素材 404、把图片当视频挂 400、缺 `assetId` 400，
  合法挂载 200 且写进方案 `renderAssetIds`
- 叠字预检：18 条用例全过（含真实 9 页文案零误报）
- 完整流程本机跑通：上传户型图 → 生成方案（82s）→ 渲染效果图（21s）→ 校对 →
  导出 PPTX（2,350,784 字节 / 15 页）
- 点位与报价对账（自动布点上线前手工布的那批 24 个点位）：18 种设备 / 合计 ¥9,776，
  分页小计 ¥7,331 + ¥2,445 = ¥9,776 ✓
- PPT 几何自检：15 页全部形状在画布内，越界 0 处
- 图片授权：115 条导入产品 `imageUrl` 全部清空，仓库内无第三方品牌图片素材
- 改手机号全链路：格式不对被拦、号码被占用被拦、机器账号被拦、真实改号落库后
  旧令牌立即失效、新号可登录；**填回当前号码返回「未做修改」且会话仍然有效**
- 角色编辑全链路：建角色 → 编辑弹窗正确回填名称与勾选态 → 改完落库 5 项权限 →
  挂到成员身上 → 删除被拦并报出「还有 1 名成员在用」→ 移出成员后删除成功
- 图标尺寸：自绘图标与实拍图在产品列表里观感一致；分享页 / PPTX / 导出图
  三端产出的合成图尺寸一致（静态检查覆盖 6 个调用点，不允许再写死数字）
- 界面文案通读：角色卡片与侧栏逐项看过，Markdown 星号残留 0 处、
  侧栏分组标题与入口同名 0 处（17 个入口全在，四个分组标题正确）
- **mac 安装包公证与验签**：app 与 dmg 均已提交 Apple 公证并 Accepted，
  `stapler validate <dmg>` 通过、`spctl -a -t exec` 返回
  `accepted / Notarized Developer ID`、`codesign --verify --deep --strict` 通过；
  **dmg 里拖出来的 app 自带票**（`Notarization Ticket=stapled`），
  分发 zip 里的 app 与装订后的 app 字节一致（CodeResources sha256 相同）
- **Windows 安装包内容核对**（不只看文件名）：从产物里解出 `app.asar` 与前端产物，
  确认含种子判据修复（查库无管理员才播种）、角色说明去星号、侧栏分组改名、
  改手机号入口与图标 80% 占比 —— 旧包缺这些修复，本版已替换
- 门禁：`typecheck` / `build` / `smoke`（**571/571**）/ `check:docs` /
  `check:brand` 全绿；`check:templates` 64/64、`check:pptx` 6/6、`check:pptx-render` 6/6

### 本轮补的验证（客户视角走查）

- **用应用自己的智能体接口跑完整条业务线**，每一步回库核对：
  能力清单（19 组）→ 产品导入契约 → 导入 3 条自建产品 → 接单解析 → 接单建档 →
  生成方案 → 上传底图 → 布点 → 提交反馈
- **技能包示例地址随访问地址推导**，四种场景实测正确：
  `127.0.0.1:3080` / `work.example.com` / `10.0.0.5:60988`（桌面端随机端口）/
  反向代理 `x-forwarded-proto: https`
- **技能包里的 32 个端点全部与真实路由逐条比对通过**（新增 smoke 断言，
  从控制器源码反推路由再比对技能包文本 —— 这条当场就抓出了知识库端点写错）
- **15 页方案生成成功**（此前必败），15 页全部落库，页序完整：
  封面 → 品牌 → 动线 → 需求 → 生态 → 8 个场景 → 预算 → 交付
- **反馈 issue 预填链接正确**：仓库地址、标题（`[故障] …`）、正文摘要齐全，
  跨租户取不到别家的工单
- **mac 分发 zip 的 UTF-8 标志已修复**（原先是已登记的已知限制）：
  42657 个非 ASCII 条目标志位全部补上，**37063 个文件内容逐条比对差异 0 个**
  （数据区一个字节没动），`unzip -t` 无错，解压出的目录名是
  `智能家居AI工作台.app`（不是乱码），且 app 的签名、Gatekeeper 认可、
  公证票据**全部依然有效**。修在打包流程里（`artifactBuildCompleted` 钩子），
  下次打包自动带上
- **导出的 PPT 前两页本机真实渲染自证通过**（新增 `check:pptx-render`）：
  用生产代码生成 → LibreOffice 渲染成图 → 检查不是空白页
  （有内容像素占比 13.9% / 22.7%），并已人工确认两页显示正常


### 已知限制

- **方案页数越多越吃模型输出预算**：15 页以上时部分对话模型的输出上限可能不够，
  接口会返回 `PLAN_OUTPUT_TRUNCATED` 并提示「减少页数或换一个输出上限更高的模型」。
  本项目已按页数自动给出输出预算（每页 1800 token），绝大多数模型够用；
  仍失败说明该模型的单次输出上限本身偏低。

详见 [迭代记录-1.0.4.md](./docs/history/迭代记录-1.0.4.md)。

## [1.0.3] - 2026-10-22

**把「谁来按下生成键」这件事讲清楚：界面管看与管，Agent 管生成。**

这一版不新增功能，它做的是**收口**：把界面上所有会产生模型开销的入口收起来，
把算力开销的记账留在服务端；同时用一次完整的端到端实测证明，
「拍平面图 + 说预算/品牌/功能需求 → 自动出方案 → 出效果图 → 打包导出」这条链路
**不靠浏览器也能跑通**。

### 本版新增

#### 界面职责边界（源码级收口，不是删除）

- 生成类动作全部从界面收起：接单建档、方案文案、精装修效果图、场景视频、
  生图、生视频、封面文案生成、提示词反推、产品批量补全、AI 诊断、内容结构化提取
- 这些能力在**服务端接口与参数一个没少**，源码里以注释保留并写明恢复方式，
  随时可切回来
- 侧栏同时收掉「开始接单 / AI 生图 / AI 生视频 / 智能方案」四个入口，
  「AI 智能体 / AI 画布 / 产品中心 / 智能百宝箱 / 我的知识库 / 我的作品 / 对标情报 /
  内容提取 / 团队与接入 / 个人中心 / 模型配置」全部保留
- 顶部不再出现算力余额胶囊；使用指引弹窗、额度说明页、个人中心的算力区块与流水表
  一并收起，登录页与任务球的措辞改为中性表述

#### 首页改为板块导航

原来的「一句话生成」输入卡换成了 8 张板块导航卡（产品中心 / 我的知识库 / 内容提取 /
对标情报 / 智能百宝箱 / 我的作品 / AI 画布 / 团队与接入），
进来的第一眼是「东西在哪儿」，而不是「点哪儿会花钱」。

### 本版修掉

- 个人中心收掉算力区块后右侧留空：把「数据备份与存储治理」上移补位，两栏重新对齐
- 首页收起输入卡后顶部留白过多：顶部内边距按视口高度收紧，导航卡片补足两行

### 本版验证

- **端到端全链路实测（纯 API 路径，不开浏览器）**：
  上传户型图 → 建方案（9 页真实文案）→ 渲染精装修效果图 → 逐页校对 →
  上传 PPTX 打包 → 取签名直链下载交付包，一次跑通；
  交付包解开为「方案 PPTX + 完整讲稿 + 图片包（户型图与效果图）」三件套
- **导入格式契约实跑**：按契约抓取一个真实品牌的产品清单并导入，
  连做两轮均返回 `updated`、记录 id 不变（幂等成立），字段回查齐全
- 界面上逐页核对：收起的按钮一个都不在，保留的操作一个不少，布局无空洞

### 本版文档

- README、架构与实现说明、Agent 接入指南同步「界面管看与管、Agent 管生成」的口径
- 新增《迭代记录-1.0.3.md》，含本轮取证、实测数据与踩坑记录

---

## [1.0.2] - 2026-10-21

**产品库能进也能出；素材库改造成「对标账号情报」。**

这一版解决两件实际使用里最费时间的事：
一是手上有一份品牌产品清单，以前只能一条条手录进系统；
二是想学同行怎么讲智能家居，但他们的内容散在各个平台上，每天几十条刷不过来。

### 本版新增

#### 对标账号情报（新增页面）

- **对标账号清单**：配置「我们盯谁」—— 平台（自己填，系统不预设任何平台）、账号名、
  主页链接、分组标签、备注、启用开关。删账号时它采集的内容与分析结果一并清掉
- **采集契约**：一份机器可读的采集说明 —— 要采哪些字段（哪些是通用基线、哪些是可选增强）、
  热门判定公式、排序维度、提交接口与请求体形状、保留期、8 条提交规则。
  界面上可下载给 Agent，Agent 也可直接调 `GET /api/benchmark/collect-spec` 拿到同一份。
  **采集动作在 Agent 侧用浏览器能力完成**（服务端不引无头浏览器：镜像会大几百 MB，
  且平台内容需要真实登录态）
- **采集结果接收**：Agent 按契约提交内容元数据。**内容链接是幂等键**，重复提交只更新不重复入库；
  热度分由服务端统一计算（口径收在一处，不同 Agent 采回来的排序才可比），
  排序维度可切换：综合热度 / 互动总量 / 播放量 / 发布时间
- **AI 映射分析**：把对标内容映射到我们的品类、产品与卖点，产出风格画像、
  可复用的内容结构、以及**带可执行动作的差距清单**（「拍一条《…》」而不是「加强宣传」）
- **结论进资料库**：分析结论投影成一份资料，之后跟智能体对话时它会参考这些内容
- **只存元数据与文案，不下载视频本体**：内容权利归原主、平台有权因侵权或第三方协议要求下架，
  只做内部分析、不再分发、不落媒体本体是风险最低的姿态；而这套功能要学的本来就是「他怎么写」
- **保留期 90 天**：超期内容不再参与分析，可一键清理

- **产品库可导出**：导出成 CSV（给 Excel 改价）或 JSON（给别的系统用），可直接下载。
  CSV 带 UTF-8 BOM，Excel 双击打开中文不乱码
- **产品库可导入**：支持 CSV 文件与 JSON 行。**同名同品牌按更新处理**，
  所以「导出 → 改价 → 导回」不会攒出重复行。导入采用**整批校验**：
  任何一行有问题就整批不落库，并逐行说明是哪行什么错
- **导入格式契约**：一份机器可读的格式说明 —— 字段清单与取值范围、当前可用的品类字典、
  CSV 模板、JSON 示例、导入规则。界面上可下载（模板 / 给 Agent 的说明），
  Agent 也可直接调 `GET /api/products/import-format` 拿到同一份。
  **客户自己的 Agent 照着它去品牌官网取数、整理、导进来即可**
- **Agent 可直接调用**上述能力，不用再一条条调「新增产品」

- **默认对话模型升级到 `MiniMax-M3.1-Flash`**：对着模型服务端实测过可用模型名，
  纯 `MiniMax-M3.1` 并不存在（报 `unknown model`）。批量导入与情报分析仍用
  实测最快的 `MiniMax-M2.7-highspeed`。模型名收敛到前后端各一个常量，由门禁守一致性
- **给智能体的技能包补全**：补上能力清单入口（`GET /api/agent/manifest`，
  含按权限过滤与按组取详情）与对标情报的全部端点，新增两条典型工作流提示词。
  公开文档里的第三方 AI 工具品牌名全部换成通用表述
- **任务球换成自绘图标**：同心轨道 + 核心 + 两颗卫星，纯 SVG 零新依赖，
  带运行态动画（轨道自转、核心呼吸），渐变球体加 1px 高光边

### 本版修掉

实测中发现的九个问题，都会直接影响数据的质量或可用性：

对标情报这边四个：

- **模型返回的 JSON 后面跟了说明文字，就整批解析失败**：原来用「第一个 `{` 到最后一个 `}`」
  截取，模型补一段说明或给两个 JSON 就截出废字符。现在改成括号配平扫描 ——
  这是根因修复，所有要模型吐结构化结果的地方都受益
- **分析输出写到一半被截断**：给模型的输出预算太小，而推理模型的**思考过程吃同一份预算**，
  正式输出还没写完额度就没了。现在放宽预算、要求模型写得短、换更快的模型档位，
  十几条样本的分析从「2 分钟后失败」变成 20 秒左右出结果
- **全库备份漏了新表**：恢复之后对标账号、采集内容、分析结论会凭空消失。
  现在补齐清单并加断言守着
- **侧栏顶部显示着早期调试残留的团队名**（看着像版本号，其实是团队名称）：已改回

- **左侧导航折叠后菜单图标全部消失**：折叠态侧栏里一个菜单项都没渲染，
  只剩展开按钮与品牌标 —— 客户一折叠就找不到任何功能入口。现在折叠态渲染同一份
  16 个入口的菜单（图标竖排、悬停出中文名、点击直达），并把「新对话」「短视频工作台」
  两个主操作也放进去
- **首页「当前模型」四个字几乎顶在卡片边框上**：与输入框文字左边缘差 12px，
  看着像没做完。现在与输入区、底部对齐，左右两侧都严格对齐
- **`POST /api/llm/chat` 的 `model` 字段必填，与服务层的默认兜底自相矛盾**：
  Agent 按「跟随默认」调用却被 400 挡回来，只能被迫硬写模型名、写错就变 `unknown model`。
  现在改成可选，契约与实际能力对齐
- **文档里的数字漂了 7 处**（操作条数、清单组数、破坏性操作数、权限 action 数、断言条数）：
  现在这些数字由门禁逐个与代码对账，不一致直接 FAIL；断言条数改成「500+ 条」，
  并由源码扫描守住下限
- **审计表里混着两种质量的记录**：service 层手写的 7 处审计与拦截器记的**重复**，
  而且手写那些缺 method/path/requestId/statusCode —— 同一操作两条记录，
  其中一条没法按 requestId 串联。表现是「审计带 requestId 可串联一次动作」这条断言
  **随机失败**（本地先过、跑久了就挂，取决于历史记录有没有进查询窗口）。
  现在审计表只由拦截器统一落库，检索与降级明细改走运行日志，职责分清；
  并加了断言守住「不许再出现半截记录」
- **知识库服务的 `retrieveContext()` 是死代码**：注释写着「供各板块 agent 联动调用」，
  实际零调用点（对话时的 RAG 拼装在 `LlmService.ragContext` 里）。
  死代码连同误导性注释一并删掉，检索接口参数也收干净

- **部分产品的规格会悄悄变空**：分批交给 AI 抽取字段时，偶发整批返回无法正确解析，
  那一批的规格就没了，界面上却看不出异常。现在改成「整批失败自动拆小重试 →
  仍失败才用官网产品名等确定信息补齐」，并且**明明白白告诉你补了多少条**
- **抓取慢到像卡住**：同样 115 个产品要等 293 秒。现在降到 45 秒左右
- **官网某分类抓不到时会把别的分类的产品算进来**：现在识别不到就跳过并提示，
  不拿别人的产品充数
- **导入完了却看不到刚导入的产品**：页面还停在「公共产品库」标签上。
  现在导入完成自动切到「我的产品库」并清掉筛选条件
- **抓取失败只显示「服务器错误」**：地址填成网站首页、该站 https 证书过期、
  地址连不上、地址根本不是网址 —— 四种情况现在都返回看得懂的中文提示与下一步指引

### 本版验证

- 冒烟断言 **528 条**全绿（较 1.0.1 新增 62 条）
- 用某智能家居品牌官网实测：10 个分类、**115 个产品**全部抓到，含主图与规格；
  品类归类逐类抽查正确（智能开关归「开关控制」、磁吸灯归「灯光照明」、
  窗帘电机归「窗帘遮阳」）
- 落库后回查数据库：115 条字段完整；重复导入幂等（新增 0、更新 115）
- 导出 → 改价 → 导回：价格生效、新增 0、总数不变
- 坏数据整批拒绝：一行都不落库，逐行说明原因
- 导入的产品出现在报价与布点的选品数据源里，字段齐全到能直接进报价单
- 格式契约与实际校验逐项对账：字段顺序与 CSV 列顺序完全一致、必填项一致、
  品类字典与当前可用品类一致、示例里的品类真实可用
- 浏览器逐页实测 **23 个页面**：无脚本报错、无控制台错误、无资源失效、无白屏、无横向溢出
- 对标情报**端到端实测走客户 Agent 的完整路径**（13 项全通过）：真实浏览器打开一个创作者
  的主页并滚动加载，拿到 12 条真实内容（含播放/点赞/评论/收藏/转发/发布时间）→ 按契约提交全部入库
  → 重复提交幂等（新增 0、更新 12）→ 两种排序维度结果与公式一致 → AI 映射产出画像、场景映射、
  卖点、结构与 6 条差距 → 结论投影进资料库 → 用「对标账号的开头钩子 怎么设计」检索能命中（最高分 10.6）
- 对标情报页面浏览器实测 **30 项**全通过：四个标签页、真的下载了契约 JSON、真的切了排序维度、
  旧「素材库」路由重定向正常、无脚本报错、无控制台错误、无资源失效
- 浏览器里真实操作产品库：点开弹窗、真实下载模板与格式说明、真实下载 CSV 与 JSON（CSV 带 BOM）—— 24 项检查全通过
- 桌面端运行时自证：独立起库、迁移、种子、登录全部通过
- **界面修复按像素量过**（21 项全通过）：「当前模型」左边缘与输入框文字左边缘同为 346px、
  「添加附件」右边缘与输入框右边缘同为 1374px；折叠侧栏 16 个菜单项图标都有实际尺寸、
  不溢出 48px 侧栏、悬停出中文名、点击跳转后选中态跟着变
- **新默认模型真实链路走通**：不传 `model` 调聊天端点，返回的模型标识就是
  `MiniMax-M3.1-Flash`；接单解析一次返回完整结构化字段；新模型的可用性是对着服务端实测的
  （纯 `MiniMax-M3.1` 服务端报 `unknown model`，可用的是 `MiniMax-M3.1-Flash`）
- **运行健康度**：容器内存占用正常（API 约 150MB、前端约 10MB、数据库约 185MB），
  两小时日志无错误与未捕获异常
- **密钥与隐私**：工作区与完整 git 历史扫描无真实密钥；`.env` 未入库且在 `.gitignore` 里；
  公开仓库的 git 历史已重写，作者与提交者统一为项目 noreply 邮箱

### 本版文档

- [迭代记录-1.0.2.md](./docs/history/迭代记录-1.0.2.md) —— 上面每一条的完整说明（现象 / 影响 / 你要做什么 / 已知边界）
- **README 重写**：从 714 行精简到 264 行。客户要的是「怎么部署、怎么用、
  优势是什么、怎么参与迭代」，细节分流到《Agent接入指南》《架构与实现说明》
  《运维手册》《桌面打包方案》。新增「技能包」一节：仓库与界面两处都能拿到
  给智能体的说明书

## [1.0.1] - 2026-10-21

**第一个补丁版本**。这一版把每个板块都在真实环境里完整操作了一遍
（上传、填写、保存、导出，再由 Agent 走同一套接口写一遍），
每写一条数据都回数据库核对字段格式 —— 下面四条都是这样查出来的问题。

### 本版修掉

- **上传中文名文件不再变乱码**：内容提取与知识库两个入口统一按正确编码处理，
  中文文件名原样保存、原样显示，英文名与纯数字名不受影响
- **AI 调用有了等待上限**：模型服务响应变慢时，到点会明确告诉你哪一步超时，
  而不是界面一直转圈、额度却已经先扣了；容器部署下长任务也不会再被中途掐断
- **失败原因不再一律显示 500**：参数填错（400）、权限不够（403）、对象不存在（404）
  在操作审计里各记各的真实状态码 —— Agent 据此能判断该重试还是该改参数
- **方案生成失败时的提示会指对方向**：连不上服务、超时、返回格式异常分别给出对应提示，
  超时不再自动重试一轮（原本一次超时要白等两倍时间）

### 本版验证

- 全量冒烟断言 **466 条**全绿
- **24 个页面**逐页实测：无脚本报错、无资源失效、无白屏、无布局溢出
- 真实模型链路实测：生图约 23 秒出图、生视频约 182 秒出片，
  均正确落库并按量记账；同一请求重复提交只出一次、不重复扣费
- 每个板块写入后回数据库核对字段格式；Agent 接入走完整链路
  （建机器账号 → 签发凭证 → 读权限清单 → 打快照 → 还原 → 吊销即时失效）
- 桌面端（macOS）完成签名与公证：安装包经 Apple 公证通过并装订电子签章，
  Gatekeeper 判定为「已公证的开发者签名」，用户下载后双击即可打开、不再提示「已损坏」

### 本版文档

- [迭代记录-1.0.1.md](./docs/history/迭代记录-1.0.1.md) —— 上面每一条的完整说明（现象 / 影响 / 你要做什么）
- README 顶部新增「五分钟上手」：装完之后按什么顺序用、出问题先查哪张表

## [1.0.0] - 2026-10-20

**首个正式开源版本**。从 0.x 的开发迭代转入 1.0：仓库公开维护、语义化版本对 API 生效、
不再有「随时可能变」的免责。

### 三种交付形态

| 形态 | 面向谁 | 怎么用 |
|---|---|---|
| Docker 容器 | 云服务器部署 | `docker compose up -d` |
| 源码自跑 | 开发者 | `pnpm install && pnpm dev` |
| **macOS 桌面应用** | 门店 / 个人 | 下载 dmg，双击即用 |

桌面端把 **内嵌 PostgreSQL + 本地 API + 前端**打成一个应用，依赖全内置，
不需要装 Docker、不需要配数据库、不需要碰命令行。
默认管理员 `13800000000` / `Admin@123456` 直接可登录，
再在「系统管理 → 模型配置」填自己的模型接口即可开始用。

### 本版新增

- **macOS 桌面应用**：`.app` 去重后 571MB、dmg 216MB。Apple 公证双层通过
  （app zip `19dfc309`、dmg `c11fd269` 均为 Accepted 并已装订电子签章；
  dmg 内的 app 复验 Gatekeeper 判定 `Notarized Developer ID`）。
  方案取舍、体积账与公证流程见 [桌面打包方案.md](./docs/deployment/桌面打包方案.md)
- **GitHub Actions CI**（`.github/workflows/ci.yml`）：类型检查、构建、冒烟测试、
  文档检查、品牌检查，公开仓库的每次推送与 PR 都会跑
- **Markdown 渲染检查**（`pnpm check:docs`）：相对链接失效、表格列数不齐、
  代码块未闭合、标题跳级 —— 这四类在编辑器里看不出来，渲染到 GitHub 上才发现
- **品牌与合规检查**（`pnpm check:brand`）：第三方商标标记、公司名、本机绝对路径链接、
  未登记的外链域名，随每次提交与 CI 自动执行。新增外链域名必须人工确认后加白名单
- **合规说明文档**（[COMPLIANCE.md](./COMPLIANCE.md)）：本项目为独立实现，
  仓库内不含任何第三方品牌标识、界面素材与成段文案

### 本版修掉

- **出图接口的分支覆盖**：未配置模型 Key 时，接口按设计先返回「Key 未配置」，
  参数不全、通道能力不支持、额度不足这几类更具体的原因此前缺少稳定验证。
  现已补上测试夹具（写入测试用占位 Key，不外呼、不扣额度），全量断言 456 条全绿
- **公证脚本三处判定问题**：修正「等待超时被当成上传失败」等三处问题，
  避免同一份安装包被重复上传、以及重跑脚本时重复打包导致与已公证内容对不上号
- **依赖锁文件同步**：`pnpm-lock.yaml` 与 `package.json` 已对齐，
  干净克隆执行 `pnpm install --frozen-lockfile` 不再失败
- **体积再砍 65MB**：Electron 的 220 个多语言资源包（46.9MB）+ pglite 引擎实体目录（18MB）
- **仓库清理**：本地材料移出版本控制并进 `.gitignore`；文档里的 63 处本机绝对路径链接
  改为仓库相对路径；界面文案统一改写为自有表述，复扫第三方品牌痕迹 0 命中
- **公证的附加验证不再伪装成「公证失败」**：挂载 dmg 复验在无 mount 权限的环境里
  跑不了时降级成警告并继续 —— 那是「产物没问题但附加检查跑不了」

### 开源定位（重申）

- **不预设任何商业定价**：所有「额度」单价由部署者按自己的模型成本通过环境变量配置
- **不设付费等级**：角色分级走 RBAC，与付费无关
- **不内置任何模型额度**：AI 功能需要使用者自己填模型 API Key
- **数据默认留在本机**：桌面端的数据全在 `~/Library/Application Support/智能家居AI工作台/`

### 已知边界

体积构成、macOS 平台限制、内嵌 PG 的取舍等，集中在
[桌面打包方案.md](./docs/deployment/桌面打包方案.md) 第十节与第十二节，不在本文重复。

---

## 历史版本一览

0.x 是开发迭代期，功能持续追加与修正。为免公开仓库变成过程日志，
下面只保留每版一行主题；完整过程记录留在内部档案仓库。

| 版本 | 日期 | 主题 |
|---|---|---|
| 0.2.20 | 2026-10-20 | 新增：`apps/desktop` —— 单机全内嵌的桌面端 |
| 0.2.19 | 2026-10-20 | 新增：两套交付模版（各 3 选 1） |
| 0.2.18 | 2026-10-19 | 版本升级（全部实跑门禁验证） |
| 0.2.17 | 2026-10-19 | 补齐：ComfyUI 云端实例此前一律 401 |
| 0.2.16 | 2026-10-19 | 补齐：WiFi 热力图工作台会丢状态（真缺口） |
| 0.2.15 | 2026-10-19 | 功能地图补齐 |
| 0.2.14 | 2026-10-19 | 额度措辞：11 处去掉商业化表述 |
| 0.2.13 | 2026-10-19 | 验证结果：21/21 全部正常 |
| 0.2.12 | 2026-10-19 | 过程材料改为本地留存，不再入库 |
| 0.2.11 | 2026-10-19 | 功能补齐与修正 |
| 0.2.10 | 2026-10-18 | 抓到的真实风险 |
| 0.2.9 | 2026-10-18 | 为什么这是硬伤 |
| 0.2.8 | 2026-10-18 | 实测结论（真跑，不是读代码猜的） |
| 0.2.7 | 2026-10-18 | 剩余四项的结论 |
| 0.2.6 | 2026-10-18 | 问题 |
| 0.2.5 | 2026-10-18 | 刻意不做「在方案页现场生视频」 |
| 0.2.4 | 2026-10-18 | 盘点：8 个扣费点里覆盖了 3 个最贵的 |
| 0.2.3 | 2026-10-18 | Added：交付前预检（逐页点名内部待办语句） |
| 0.2.2 | 2026-10-18 | 盲区：生产容器路径从未被验证过 |
| 0.2.1 | 2026-10-18 | Fixed：毛坯房工作流的灯光场景分组是空的 |
| 0.2.0 | 2026-10-17 | 本版本覆盖的范围（0.1.83 → 0.1.89 汇总） |
| 0.1.89 | 2026-10-17 | Added（批次 0+9：交付三件套服务端打包） |
| 0.1.88 | 2026-10-17 | Added（批次 3 前端收尾：效果图界面闭环） |
| 0.1.87 | 2026-10-17 | Changed（去掉「会员」付费暗示） |
| 0.1.86 | 2026-10-17 | Added（批次 3：装修效果图数据层） |
| 0.1.85 | 2026-10-17 | Added（批次 2：户型图多张与楼层） |
| 0.1.84 | 2026-10-17 | Added（批次 4：补充需求与服务资料） |
| 0.1.83 | 2026-10-17 | Added（批次 1：方案页数素材驱动核算） |
| 0.1.82 | 2026-10-16 | Fixed（PPTX 导出的三个真实坑） |
| 0.1.80 | 2026-10-16 | Fixed（实测发现的 5 个真缺陷） |
| 0.1.79 | 2026-10-16 | Changed（个人中心去付费语义：免费商用 · 全员最高权限） |
| 0.1.78 | 2026-10-16 | 全量复评与版本号单一事实源 |
| 0.1.77 | 2026-10-16 | Fix（登录页还写着「三档会员」） |
| 0.1.76 | 2026-10-16 | 功能补齐与修正 |
| 0.1.75 | 2026-10-16 | Feature：账号级本地资料库（零配置 AI 召回） |
| 0.1.74 | 2026-10-16 | Fix（能力清单漏了防重复扣费，外部 agent 会白扣额度） |
| 0.1.73 | 2026-10-16 | Fix（修正一条审查结论：灯光三入口覆盖 2/3，不是 1/3） |
| 0.1.72 | 2026-10-16 | Fix（附件一直是「假上传」，G-12） |
| 0.1.71 | 2026-10-16 | Feature（逐条回复导出 MD / Word，G-13） |
| 0.1.70 | 2026-10-16 | Docs（先把两条不适用判定下来，避免后面照着做） |
| 0.1.69 | 2026-10-16 | Feature（交付前校对门禁，G-08） |
| 0.1.68 | 2026-10-16 | Fix（页面要点改不了，G-06） |
| 0.1.67 | 2026-10-16 | Feature（客户版文案净化，G-07） |
| 0.1.66 | 2026-10-15 | Feature（报价附加费用区块） |
| 0.1.65 | 2026-10-15 | Feature（生视频幂等） |
| 0.1.64 | 2026-10-15 | 根因 1：`.dockerignore` 的 `uploads` 匹配不到嵌套路径 |
| 0.1.63 | 2026-10-15 | Fix（局部重绘被拒绝时白扣额度） |
| 0.1.62 | 2026-10-15 | Fix（任务球固定 6 秒轮询 → 负载自适应 + 失败退避） |
| 0.1.61 | 2026-10-15 | 门禁 |
| 0.1.60 | 2026-10-15 | 门禁 |
| 0.1.59 | 2026-10-15 | Fix（预览卡片：角标溢出 + 图片留白） |
| 0.1.58 | 2026-10-15 | Feat（头像上传：复用既有能力，零新增基础设施） |
| 0.1.57 | 2026-10-15 | Test（许可证核查，逐项取证） |
| 0.1.56 | 2026-10-15 | Test（三项复核的实测结论） |
| 0.1.55 | 2026-10-14 | Refactor（权限粒度从「笼统的 manage」拆成读写二元） |
| 0.1.54 | 2026-10-14 | Feat（团队成员 + 11 个岗位角色模板 + 自定义角色 + 局域网使用） |
| 0.1.53 | 2026-10-14 | Feat（Agent 机器接入：独立身份 + 能力清单 + 全量审计 + 操作前快照） |
| 0.1.52 | 2026-10-14 | Fix（智能灯光场景页三个 UI 缺陷 + 全站主题审查） |
| 0.1.51 | 2026-10-14 | WiFi 热力图补齐 4 项能力与三档信号统计 |
| 0.1.50 | 2026-10-14 | Fix（主题切换入口缺失、卡片配色不跟随主题、AI 画布异常） |
| 0.1.49 | 2026-10-13 | 功能补齐与修正 |
| 0.1.48 | 2026-10-13 | Fix（MiniMax 能力判断纠错：视频模型名此前被静默丢弃） |
| 0.1.47 | 2026-10-13 | Feat（涂鸦选区局部重绘——此前标为「依赖上游」的缺口，本轮真做出来） |
| 0.1.46 | 2026-10-13 | Feat（WiFi 热力图：墙体识别 + 真实信号衰减 + 覆盖率统计） |
| 0.1.45 | 2026-10-13 | 素材与产物清理 |
| 0.1.44 | 2026-10-13 | Feat（AI 画布：对话式生图） |
| 0.1.43 | 2026-10-13 | 功能补齐 |
| 0.1.42 | 2026-10-12 | Fix（构建可靠性：registry 未固定导致容器构建偶发失败） |
| 0.1.41 | 2026-10-12 | Fix（百宝箱预览图与板块语义错配） |
| 0.1.40 | 2026-10-12 | Feat（补齐 5 类功能缺口） |
| 0.1.39 | 2026-10-12 | Fix（真实缺陷） |
| 0.1.38 | 2026-10-12 | Chore（技术栈 patch/minor 跟进，跟进当月最新稳定版） |
| 0.1.37 | 2026-10-12 | Fixed（PPT 底部间距 + 上传平面图入口 + 精装修效果图生成） |
| 0.1.36 | 2026-10-12 | Verified（生图/生视频/智能方案 端到端 Agent 验证） |
| 0.1.35 | 2026-10-12 | Added（我的资料 CRUD 补齐：最基本的备份/修改/删除能力） |
| 0.1.34 | 2026-10-12 | Added（AI 智能体显式人设：点击即调用该角色，不再靠名字猜测） |
| 0.1.33 | 2026-10-12 | Added（AI 智能体/生图/生视频：点击即匹配完整提示词） |
| 0.1.32 | 2026-10-12 | Added（全站审查：token 安全 / iOS PWA / 部署一致性） |
| 0.1.31 | 2026-10-10 | Added（产品中心标准主数据 + 智能报价标准口径） |
| 0.1.30 | 2026-10-09 | Added（工作台输入区与真实能力对齐） |
| 0.1.29 | 2026-10-09 | Added（模型方案多套配置 + Agent 技能包 + Token 刷新 + PWA） |
| 0.1.28 | 2026-10-09 | Added（全局返回能力：任何子页面都能返回） |
| 0.1.27 | 2026-10-09 | Added（产品图方形裁切 + 全站导航文案统一） |
| 0.1.26 | 2026-10-09 | Added（传图根因修复 + 图片压缩 + lucide 图标库 + 品类字典） |
| 0.1.25 | 2026-10-09 | Added（全站流式布局无留白 + 产品中心补齐） |
