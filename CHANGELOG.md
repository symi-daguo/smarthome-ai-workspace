# CHANGELOG

本项目遵循语义化版本（SemVer）。**1.0.0 起对 API 生效稳定性承诺。**

## [1.8.5] - 2027-01-02

小版本迭代：把 1.8.4 在 `DESIGN.md` §16 登记的 7 项例外**全部闭环清零**，同时修复首页地图图例与署名条重叠、图例按钮字号过小两处真实界面缺陷；接口、数据库与业务逻辑无改动。

### 例外全部清零（DESIGN.md §16 当前无例外）

- **裸色值清零**：`pages/` 与 `components/` 下 70 个 `.tsx` 不再出现任何 hex 或 `rgba(...)` 字面颜色。地图组件改用 `MAP_THEME` 新增的 `brand` / `brandSoft` / `store` / `onStore` / `selectedRing` / `markerStroke`（`mapProviders.ts` 引用 `theme/tokens.ts` 主色）；其余组件颜色引用 `var(--color-*)` 或 `theme/tokens.ts` 的语义常量（新增 `FIXED_COLOR` 固定媒体叠加常量与 `whiteAlpha` / `blackAlpha` / `warmOverlayAlpha` 辅助函数、`PRODUCT_COLOR_CHOICES`、`TREND_SERIES_COLORS`、`WIFI_TIER_COLORS`）；`ThemeProvider` 表头色改取 `SURFACE.tableHeader`。
- **内联样式色值清零**：内联 `style` 里的颜色字面量全部替换为 `'var(--color-*)'` 或上述常量；剩余内联 `style` 仅为尺寸/定位等动态计算值，符合 §13 规则。
- **界面图标单族**：界面图标本就已全部使用 `@ant-design/icons`（核实 `pages/`、`components/` 无 `lucide` 导入）；`lucide` 仅作 `lib/product-icons.ts` 的 57 种设备品类 pictogram 数据图形（DOM 与 canvas 点位合成共用），§12 明确边界并加门禁。
- **正文四档字号**：`tokens.css` 字号阶梯收敛为 `--text-xs` 12 / `--text-base` 14 / `--text-lg` 16 / `--text-2xl` 24（`tokens.ts` 的 `TYPE.sectionTitle` 同步为 16），非交付模板组件的文字字号统一映射到四档；图标尺寸不计入文字阶梯。
- **展示页触控全达标**：`.dl-more` 内联下载链接与备案链接也改为 ≥44px 触控高度，移动端展示页不再有任何 <44px 的链接/按钮，不再使用 WCAG 内联豁免。
- **不再列为例外的设计选择写入正文条款**：展示页「品牌固定视觉单主题」写入 §11；雷达连续旋转（非频闪）写入 §10。

### 顺带修复的真实界面缺陷（走查截图发现）

- 首页地图左下角图例浮层与右下角署名浮层原先 `max-width` 相加超出画布（`100%-160px` 与 `100%-120px` 同在 `bottom:8`）导致互相压住：现在署名条统一放在画布下方静态条（3D 与 2D 同形态），图例独占底部，说明文案精简且可换行。
- 地图图例按钮字号从 11px 提到 12px（`var(--text-xs)`），触屏（`pointer: coarse`）下按钮最小高度 44px。
- 清理已不再渲染的 `.warroom-cluster-count` 残留样式（1.8.2 去聚合后的死 CSS）。
- 修正 DESIGN.md §6 页面模板表：35 个页面组件按真实组件名各归入一个模板，无重复、无遗漏（脚本核对）。

### 门禁与验证

- `check:design` 扩到 **42 条断言**：新增 `pages/`、`components/` 零 hex/rgba、非交付模板文字字号全在四档、`pages/`/`components/` 不从 `lucide` 引图标、DESIGN.md §16 无例外项。
- 门禁全绿：`typecheck` / `check:docs` / `check:brand` / `check:design(42)` / `check:release-signing` / `check:templates(212)` / `check:pptx` / `check:plan-html(47)` / `check:map(59)` / `check:backup(61)` / `build`；`smoke` **1240/1240**（干净库基线，跑完还原为 1 租户 / 0 客户 / 0 偏好 / 24 产品）。
- 有头 Chrome 真实鼠标点击（CDP `mouse move / down / up`）验收通过：登录勾选与登录、关闭引导、明暗主题切换、首页布局上移并保存、地图图例筛选开关、侧栏 12 页跳转全部正确路由且无横向溢出、分类色板 10 色渲染、移动端抽屉打开与菜单跳转；展示页菜单展开/收起、场景 Tab 切换、Lightbox 打开与 Esc 关闭、复制命令反馈均实测通过，控制台 0 报错。明细见 `docs/reviews/1.8.4-UI规范化审查.md` 第六节。

## [1.8.4] - 2027-01-02

小版本迭代：按通用 Web 界面设计规范建立 DESIGN.md 设计契约与 token 单一来源，展示页完成 token 化与移动端缺陷修复；接口、数据库与业务逻辑无改动。

### 设计规范与 token 单一来源

- 新增根目录 `DESIGN.md`：实例化 §0–§17（设计原则、token、布局栅格、响应式矩阵、组件规范、页面模板、五态、文案术语、无障碍、动效、主题、图标图片、工程质量、审查验收、例外登记 7 条、变更记录），作为唯一设计契约。
- 新增 `apps/web/src/tokens.css`：三层 token（primitive → semantic → `--app-*` 兼容别名），覆盖颜色（明暗两套）、字体字号、间距、圆角、描边、阴影、动效、z-index、布局与 `--touch-target: 44px`；`apps/web/src/styles.css` 改为 `@import './tokens.css'` 并删除重复的根变量定义，历史页面规则零改动（等值映射）。
- 字体栈唯一来源迁移到 `tokens.css` 的 `--font-sans`：`theme/fonts.ts` 改用 `../tokens.css?raw` 提取，smoke 对应断言同步。
- 新增门禁 `pnpm check:design`（`scripts/check-design.mjs`，38 条断言）：DESIGN.md 已实例化且章节齐全；tokens 语义层齐全、`styles.css` 只引用不重定义；`tokens.css` ↔ `theme/tokens.ts` 关键色值同值；展示页核心 token 同值、结构项（唯一 h1、图片 alt、跳过导航、reduced-motion、44px 触控 token）；README / 展示页的操作数、页面数、分组数、版本号与清单、`VERSION` 自动对账。已接入 `.github/workflows/ci.yml` 的 gate job 与 AGENTS.md 提交前清单。

### 展示页规范化与移动端修复

- 样式重写为分层 token（primitive → semantic → 组件），核心语义 token 与 `tokens.css` 同值，裸色值收敛；圆角、动效、层级统一到 token 档位。
- 数字对账：指标「236 条 / 34 个」改为「240 条 / 35 个」，版本号与下载链接同步 v1.8.4。
- 修复 768px 宽顶栏 GitHub 按钮被裁剪：导航折叠断点 760 → 860，768 起折叠为菜单按钮（44×44）。
- 修复 390px 宽功能区两列卡片过窄：≤600px 改单列。
- 修复页脚说明文字对比度 3.52:1 → 8.22:1；浅色区焦点环改用 `--color-focus-ring`（6.8:1）。
- 触控目标统一 ≥44px：菜单按钮、GitHub 图标按钮、小按钮、复制按钮、Lightbox 关闭、跳过链接、移动端导航/许可/页脚链接；正文内联链接按 WCAG 2.2 SC 2.5.8 豁免（DESIGN.md EX-006）。
- 指标改为 `ul/li` 语义列表；长数值 `AGPL-3.0-only` 独立字号档不折行；标签 `text-wrap: balance`；移动端终端代码块自动换行；移动端场景 Tabs 增加「左右滑动查看全部场景」提示；增加首屏示意图 `preload`；移动端导航支持点外部收起。

### 文档与仓库卫生

- README / docs/README / 使用指南 / 协作与发布流程 / 架构与实现说明 / 运维手册 / 资产来源 / Agent 接入指南 版本头统一 1.8.4（Agent 接入指南从 1.8.0 修正），门禁清单更正为十二道且与 CI 同序（补上此前漏列的 `check:map` 与新增的 `check:design`）。
- 新增 `docs/reviews/1.8.4-UI规范化审查.md`：16 条问题（P0 0 / P1 8 / P2 8）的现象、量测、处置与验收记录。
- 清理仓库根空的 `.screenshots/` 临时目录与 `.DS_Store`（均未入库）。

### 验证

- 门禁全绿：typecheck / check:docs / check:brand / check:design(38) / check:release-signing / check:templates(212) / check:pptx / check:plan-html / check:map(59) / check:backup / build；smoke 1240/1240（干净库基线 + 无模型 Key 环境）。
- 有头 Chrome：展示页 8 档宽度（1440 / 1280 / 1024 / 834 / 768 / 430 / 390 / 360）无横向溢出、触控目标达标、页脚对比度 8.22:1；应用侧登录 → 首页看板 → 客户 → 路线图在 1440 与 390、明暗主题下回归正常，控制台 0 报错。

## [1.8.3] - 2026-12-31

依赖安全审计清零（无功能改动、无接口变化、无 schema 变化）。`pnpm audit --registry=https://registry.npmjs.org` 由 48 条（7 low / 15 moderate / 26 high）降为 **0 条**：全部是间接依赖，按既有纪律在 `pnpm-workspace.yaml` 的 `overrides` 里用精确版本选择器顶到已修复版本，不新增任何直接依赖。

### 传递依赖修复（overrides）

- `minimatch` 9.0.9 / 10.2.6 / 11.0.9 / 11.0.10 → **11.0.31**（DFA cache / 缓存键 / ReDoS 等 6 条 moderate/low）
- `@isaacs/nonrecursive-glob-match` 1.1.0 → **1.1.14**（minimatch 11 传递依赖，DFA cache 内存放大）
- `semver` 5.7.2 → **5.7.3**、6.3.1 → **6.3.2**、7.7.4 / 7.8.5 → **7.8.6**（ReDoS）
- `parse5` 8.0.1 → **8.1.1**（低代理项解析 DoS；api 的 jsdom 解析 HTML 链路）
- `mysql2` 3.24.4 → **3.27.0**（NO_BACKSLASH_ESCAPE 下 SQL 注入；prisma CLI 传递依赖）
- `js-yaml` 4.3.2 → **4.3.3**（资源耗尽；electron-builder 打包期读配置）
- `es-toolkit` 1.52.0 → **1.54.0**（compat template 编译问题；mermaid 渲染链路，同大版本）
- `tar` 7.5.22 → **8.2.3**（解压安全/DoS 系列公告；修复版只在 8.x，仅 electron-builder 与 node-gyp 打包期使用）。兼容性实测：tar 8 仍提供 CJS 入口，`extract/create/c/x` 签名不变，`electron-builder --mac --dir` 实跑打包通过。

### 验证

- 升级后实跑：typecheck / check:docs / check:brand / check:templates(212) / check:pptx / check:plan-html / check:release-signing / check:map(59) / check:backup / build 全绿；smoke **1240/1240**（干净库基线 + 无模型 Key 环境）；`pnpm audit --registry=https://registry.npmjs.org` 0 条。
- `COMPLIANCE.md` 补「依赖漏洞审计」一节记录口径与 tar 跨大版本的依据。

## [1.8.2] - 2026-12-31

小版本迭代：客户地图加雷达扫描与城市覆盖圈、客户圆点全量显示（去掉聚合，百位客户逐个可点）；首页看板布局改为可按用户自定义并存服务端。接口新增两条（首页布局读/写），能力清单 238 → 240 条，无破坏性改动。

### 首页自定义布局（不再写死）

- 新增用户级偏好表 `UserPreference`（`@@unique([userId, key])`，迁移 `20261231100000_user_preferences`），首页布局以 `key = dashboard.layout` 存 `{ order, hidden }`。
- 新增 `GET /api/dashboard/layout` 与 `PUT /api/dashboard/layout`（不挂额外权限，与 `/api/dashboard/summary` 同口径；读写只影响当前登录用户）：返回 `{ layout: { order, hidden }, widgets }`；未知卡片 id 忽略、缺失卡片按默认顺序补到末尾、非法入参 400。
- 首页六张卡片（核心指标 / 客户地图 / 交付进度 / 近 7·30 天趋势 / 待处理事项 / 最近动态）按 `layout.order - hidden` 渲染在 12 栏栅格上；「自定义首页布局」进入编辑：上移/下移、隐藏，隐藏项在「已隐藏」条里恢复；保存走服务端，换设备保持；Agent 通过同一对接口管理。

### 客户地图：雷达扫描、城市覆盖圈与全量客户点

- **雷达扫描**：门店标记叠加 `.warroom-store-radar`（conic-gradient 旋转扇区 + 扩散波纹，纯 CSS 动画），3D 用 MapLibre Marker 跟随门店坐标、2D 用绝对定位叠加层；`prefers-reduced-motion` 下停止动画。
- **城市覆盖圈**：`coverageRadiusKm` 取城市轮廓所有顶点到城市中心的最大距离（向上取整，无轮廓回退 60km），`circlePolygon` 生成 64 边 GeoJSON 圆；3D 画 `warroom-coverage-*` 虚线圆、2D 画 SVG 虚线圆；标题栏显示「覆盖半径 N km」。首页 `useCityBoundary` 把轮廓与覆盖半径提升到首页层，本城客户按覆盖半径归属（远郊不再被固定 60km 挡掉），与地图轮廓/覆盖圈同一口径。
- **全量客户点**：去掉城市视图聚合（cluster）与 canvas 标记层，3D 两种视图统一用 DOM 圆点：全国视图 30px 错开同城点；城市视图缩略尺度按真实坐标落点，zoom ≥ 12.5 后同小区重合点 14px 小半径散开；2D 同口径。拖动/飞行时每帧只做轻量 `setLngLat` 跟随、松手后完整散开（避免 100 位客户时占满主线程把底图拖过 9 秒看门狗）。
- 取景改回「按城市轮廓包围盒」（1.8.1 口径）：覆盖圈半径通常比轮廓大一圈，拿它取景会把视口撑到邻省；覆盖圈只画不参与取景。
- 图例/脚注更新：「每位客户一个圆点（按阶段着色）· 门店为品牌色脉冲 + 雷达扫描 · 虚线圆为本城覆盖范围」「覆盖圈半径 N km（以门店城市中心为圆心，覆盖整个市域）」。

### 接口与清单

- 能力清单新增 2 条（`GET/PUT /api/dashboard/layout`，`OP_PERMISSIONS` 为空数组 = 所有登录成员可用），共 240 条 / 21 组；文档计数同步（README / Agent 接入指南 / 协作与发布流程）。
- 冒烟新增 5 条布局断言（未登录 401 / 默认六卡片 / 保存规整未知 id / 持久化 / 按用户隔离 / 非法入参 400）；`check:map` 增至 59 条（覆盖半径、覆盖圆、卡片排序）；`check:templates` 增至 212 条（布局走服务端、地图无聚合、覆盖圈与雷达、2D 同功能）。
- 全库备份/恢复补齐新表：`BACKUP_TABLE_SPECS` 加 `userPreference`（scope=child，parent=user），`parentIdSets` 对 `user` 父表按成员关系圈定（账号表没有 tenantId 列）。漏这张表时 smoke 的「备份覆盖 schema 每一张表」与恢复断言会直接红。

### 验证（本轮实测）

- 门禁全绿：typecheck / check:docs / check:brand / check:templates(212) / check:pptx / check:plan-html / check:release-signing / check:map(59) / check:backup / build / smoke **1240/1240**（干净库基线 + 无模型 Key 环境）。
- 有头 Chrome（生产构建 + `vite preview`）实测：通过接口造 100 位杭州客户（12 个片区，含淳安千岛湖 / 建德 / 桐庐 / 临安远郊）+ 门店城市杭州 → 首页 `已定位 100`、地图 DOM 圆点 100 个、雷达 1 个（动画 `warroom-radar-sweep` 4.2s）、覆盖半径 197 km → 点客户列表行飞到街区级并弹出客户卡片 → 「自定义首页布局」把客户地图上移、隐藏趋势卡片（`PUT /api/dashboard/layout` 200），刷新后顺序与隐藏保持，接口恢复默认。验证数据已清理，本地库还原为干净种子基线。

## [1.8.1] - 2026-12-31

小版本迭代：客户地图从 40 个预设城市扩到全国 370 个城市并补齐真实城市轮廓与小区能力；把 2026-11-30 同行拆解立项的 9 个能力域搬进仓库文档与产品页面；去掉界面里多余的「含台湾省」字样。接口只新增两条只读端点，无破坏性改动。

### 地图：城市、轮廓与小区（数据截至 2026-12-31）

- 城市清单：`apps/web/src/data/chinaCities.ts` 370 条（363 个地级行政区 + 北京 / 天津 / 上海 / 重庆 4 个直辖市 + 香港 / 澳门 / 台北），以 adcode 作 key；1.7.x 的拼音 key 通过 `LEGACY_CITY_KEYS` 平滑迁移。门店城市下拉改为可搜索（输入「杭州」「苏州」即命中），工具栏新增「定位我的城市」（浏览器定位 → 最近城市 → 写回租户档案）。
- 城市轮廓：新增 `GET /api/map/city-boundary?adcode=`（`apps/api/src/map/geo.service.ts` 代理公开行政区划边界，10 秒超时、7 天内存缓存、坐标保留 5 位小数；上游不可达返回 `boundary: null` + `reason`）。MapLibre 与 2D SVG 都绘制真实边界；选定城市后地图默认框住整个市域轮廓（`fitBounds`，maxZoom 11.5），「全城」取轮廓与客户包络的并集。上游地址可用 `MAP_GEO_BOUNDARY_URL` 覆盖。
- 小区（居住区）：城市视图直接叠加底图矢量瓦片的 `landuse`（`class=residential`）图层，几何是 OpenStreetMap 真实居住区边界，随瓦片加载、不额外发请求，13.5 级以上显示小区名称，点轮廓回传名称；按名称找小区走新增 `GET /api/map/residential?adcode=&q=&bbox=`（Overpass，`MAP_GEO_OVERPASS_URL` 可覆盖），命中后高亮多边形并飞到该处，多结果时给出可点选的列表。
- 文案清理：界面上「全国（含台湾省）」改为「全国」；底图说明与全国视图脚注不再写「含台湾省」，改为「覆盖全部省级行政区」；地图轮廓数据本身不变。
- 品牌门禁：`scripts/check-brand.mjs` 允许域名登记公开地理数据端点（`geo.datav.aliyun.com` / `overpass-api.de` / `overpass.openstreetmap.fr`）；品牌词表里有一个两字词与行政区划名「海西蒙古族藏族自治州」重叠，按前后字排除该地名的误报（脱离地名单独出现仍是品牌词）。
- 静态门禁：`pnpm check:map` 新增 20 条断言（城市清单 370 条唯一、直辖市与抽查城市在册、拼音 key 迁移、最近城市、小区检索 bbox 面积上限、轮廓包围盒与多边形展开、城市轮廓取景四角入镜），共 50 条全过。

### 迭代路线图：立项内容进入仓库与产品

- 新增 `docs/development/迭代路线图.md`：9 个能力域（A–I）逐域列出「已实现 / 缺口 / 计划版本」，并给出 v1.9.0–v1.12.0 排期（立项时的 1.3.0–1.6.0 已被实际迭代占用，按 1.8.1 基线顺延）与技术前置结论。
- 新增产品页 `/roadmap`「迭代路线图」（侧栏「系统管理」组，`apps/web/src/pages/Roadmap.tsx`，数据源 `apps/web/src/data/roadmap.ts`）：已实现 2 域、部分实现 6 域、待开发 1 域，逐域列出已交付能力与缺口，底部给版本排期。
- README 与 `docs/README.md` 文档索引加入路线图入口。

### 接口与清单

- 新增 2 条只读接口（`order:read`）：`GET /api/map/city-boundary`、`GET /api/map/residential`；能力清单同步登记（238 条 / 21 组，`OP_PERMISSIONS` 同口径），smoke 的「清单 ↔ 真实路由 ↔ 守卫权限」一致性断言覆盖。
- 文档计数同步：README 页面组件 35 个、接口 238 条；Agent 接入指南与协作与发布流程的条数口径同步。
- `ROUTE_PERMISSIONS` 增加 `/roadmap`（所有登录成员可见，静态说明页，不请求接口）。

### 发布与验证（本轮实测）

- 门禁全绿：`typecheck` / `check:docs` / `check:brand` / `check:templates`（204）/ `check:pptx`（6）/ `check:plan-html`（47）/ `check:release-signing` / `check:map`（50）/ `check:backup`（61）/ `build`；`smoke` 1235/1235（干净库基线 + 无模型 Key 环境）。
- 有头 Chrome（生产构建 + `vite preview`）实测：全国视图「全国」选项不再带后缀 → 城市下拉搜索「杭州」并选中 → `PUT /api/map/city` 200、`GET /api/map/city-boundary?adcode=330100` 200，视图框住整个杭州轮廓（国产矢量底图 + 品牌色描边）→ 搜索框输入「朝晖」回车 → `GET /api/map/residential` 返回 12 个小区并列出可点选项 → 点「朝晖八区」飞到 15.4 级并高亮轮廓、标题栏出现「小区：朝晖八区」→ 模拟定位坐标触发「定位我的城市」写入苏州并加载苏州轮廓；`/roadmap` 页面与侧栏入口正常；控制台无报错。2D 降级路径由 `check:map` 的几何断言与类型检查覆盖，未在无 WebGL2 的机器上做实机截图。
- 桌面端：macOS arm64 包本机 Developer ID 签名 + Apple 公证并装订（`spctl` accepted、`stapler validate` app 与 dmg 均通过），以 `...-arm64.dmg` / `...-arm64-mac.zip` 上传 Release 并替换 `SHA256SUMS.txt`；Windows 包仍为 `-unsigned`。
- 已知限制：`vite dev` 下 MapLibre 6 的 Worker 在本机拉不到矢量瓦片（`styleLoaded` 长时间为 false，城市底图不显示），生产构建正常；本地界面验证请用 `pnpm build` 后的 `vite preview` 或部署环境。

## [1.8.0] - 2026-12-31

小版本迭代：开源规范补齐、跨项目协作契约、移动端 390 复核与真实 TTS 联调，依赖升到当前最新稳定版。接口无破坏性改动。

### 开源规范（对齐主流开源项目）

- 新增 `CODE_OF_CONDUCT.md`（Contributor Covenant 2.1 中文要点）、`.github/ISSUE_TEMPLATE/{bug_report,feature_request}.md`、`.github/PULL_REQUEST_TEMPLATE.md`、`.github/dependabot.yml`（保留生态声明与分组规则、关闭自动 PR，与 Open Smart Space 同一约定）。
- README 顶部加 License（AGPL-3.0-only）与版本徽章；`docs/README.md` 合规表补 CODE_OF_CONDUCT 一行。
- `scripts/check-brand.mjs` 允许域名增加 `www.contributor-covenant.org`（行为准则原文站）。

### 协作契约（给 Open Smart Space 的调用示例）

- `docs/usage/Agent接入指南.md` 新增 §4.2「与 Open Smart Space 协作：跨平台调用示例」：服务账号最小权限（`operator` / `sales` 角色，含 `order:write`、`content:read`、`content:generate`、`content:extract`）、完整调用序列（`orders/intake` → `orders/{id}/draft-plan` → `plans/{id}` → `plans/{id}/publish` → `plans/{id}/narration-audio`）、边界与状态口径。
- 分工口径落文档：合同 / 进销存 / 采购 / 财务 / 售后 / 多租户数据权限 / 3D 数字孪生归 Open Smart Space，本系统不重复实现。

### 移动端 390 复核与真实 TTS（本轮实测）

- Chrome（agent-browser）登录后逐页验证：工作台（1920 / 390）、开始接单（点「2 邀约」：UI `1/8 → 2/8`，数据库 `journeyStage=invite` 且 `journeyHistory` 留痕）、方案页（9 页）、客户分享页（发布前 404、发布后 200）；390 视口下四页面 `scrollWidth = innerWidth = 390` 无横向溢出；console 无报错。
- 讲解音频用真实数字人 8767 `/api/tts/synthesize` 实测：返回 WAV 272,896 字节 / 8.4 秒，`/file` 下载为 `RIFF` 开头。

### 依赖升级

- NestJS 12.7.6 → **12.8.0**（common / core / platform-express）、`tsx` 4.23.16 → **4.23.18**、Electron 45.8.2 → **45.8.3**。
- 有证据地保持：`lucide` 1.96.0（1.97.0 发布于 2026-12-30，未满 24 小时供应链窗口，被 `minimumReleaseAge: 1440` 拦下）；Prisma 家族 7.10.1（`@prisma/client` / `@prisma/adapter-pg` 的 latest 仍是 7.10.1，CLI 8.0.1 不能单升）；api / desktop 的 TypeScript 6.0.3（Nest CLI 12 不支持 TS7 编译器 API）；`@embedded-postgres/*` 18.4.0-beta.17（仅 beta 通道，不跨大版本）。

### 已知边界

- 桌面端签名：v1.8.0 的 macOS arm64 包已在本机用 Developer ID Application 签名、经 Apple 公证并装订（`verify:signature` 129 个 Mach-O 全签、`stapler validate` 通过、`spctl` accepted）后上传 Release（资产名不带 `-unsigned`：`...-arm64.dmg` / `...-arm64-mac.zip`）；Windows 包仍为 `-unsigned`。仓库 secrets 未配置时 `release.yml` 仍会自动降级出 `-unsigned` 包；如需 CI 直接产出签名包，补配 `MAC_CSC_LINK` / `MAC_CSC_KEY_PASSWORD` 等 5 个 secrets 即可。
- 本轮本地验证的模型侧使用本地 OpenAI 兼容桩服务（固定结构化回复），用于验证接口 / UI / 数据库链路；TTS 为真实 8767 服务。

## [1.7.24] - 2026-12-28

接住采集端自动投递的智能家居内容，闭环到产品库、客户需求单、方案草稿与讲解音频。

### 内容提取入站幂等

- `POST /api/content/extractions/transcript` 接受可选请求头 `X-Idempotency-Key`：
  同一租户同一 key 重复请求返回上次的作业/文档摘要（`deduped: true`），
  不重复创建 `ExtractedDocument`、不重复同步产品；不带该头保持原行为。
- 幂等键加 `content-transcript:` 前缀，避免与其它业务同名字段冲突（幂等表租户内 key 全局唯一）。

### 接单入站兼容采集端

- `POST /api/orders/intake` 新增可选 `source` / `sourceRef`：`source=digital-human` 时自动建档并返回
  `orderId`、`draftPlanAuto`；不带 `source` 保持原「只解析、不建档」。
- 支持请求头 `X-Idempotency-Key` 作为幂等键兜底（`clientRequestId` 优先，原有幂等保留）。
- 机器 API Key 调 intake 需要 `order:write`（如 tenant_admin / sales / operator / delivery / service，viewer 无）：
  权限守卫的 403 从只有 `PERMISSION_DENIED` 改为写明缺少的 action。

### 需求单 → 方案草稿

- 新增 `POST /api/orders/:id/draft-plan`（`order:write`）：复用方案生成 / 报价汇总 / 产品库能力创建
  `draft=true` 的 DRAFT 方案并回写订单 `planId`；预填客户、需求要点、预算、重点空间（取自系统矩阵）。
  未发布（客户分享链接 404）、未冻结（不建 Quote）。
- 新增 `POST /api/plans/:id/publish`（`content:generate`）：人工确认草稿后解除 DRAFT。
- `AUTO_DRAFT_PLAN=1`（默认关闭）：`source=digital-human` 订单建档成功后异步生成草稿，不阻塞建单；
  失败只记 `draftPlanStatus=failed` 与 `draftPlanError`，可重复调用 draft-plan 重试；
  重复请求/重试不会生成重复方案。
- 数据模型：`OrderRequest` 加 `source`/`sourceRef`/`draftPlanStatus`/`draftPlanError`，
  `PlanProject` 加 `draft`（迁移 `20261228000000_inbound_automation`）。
- 接单页：新增「生成方案草稿 / 重试生成方案草稿」按钮与「方案草稿生成中 / 失败」状态。
- 讲解音频：确认 `POST /api/plans/:id/narration-audio` 在配置 `NARRATION_TTS_URL`（采集端 8767）时可用；
  TTS 不可用返回 503 且只影响音频，方案草稿与报价不受影响（冒烟覆盖）。

### 文档与清单

- Agent manifest 增加 2 条操作（总计 21 组 236 条，破坏性 30 条不变）；技能包与《Agent 接入指南》
  补采集端入站权限、请求头、草稿与音频说明；README / 使用指南 / 架构说明 / 协作流程同步。
- 冒烟新增 15 条用例覆盖：product→产品库、幂等重放、机器 Key 权限错误、digital-human 接单、
  自动/失败/重试草稿、重复不重出、未发布/未冻结、TTS 失败隔离。

## [1.7.23] - 2026-12-26

公开发布物二次脱敏与许可口径统一。功能代码无改动。

### 公开文档脱敏（补齐上一轮遗漏）

- 移除个人签名人姓名与 Apple TeamID（`docs/deployment/桌面打包方案.md`、`docs/history/走查记录-1.0.8.md`、
  `docs/history/迭代记录-1.1.0.md` 共 5 处），改为「开发者姓名与 TeamID 已脱敏」。
- 历史记录里的内部模型细节改为中性表述：`迭代记录-1.2.1.md`（文生图服务/结构控制方案名与参数）、
  `迭代记录-1.0.2.md`（候选模型清单与实测耗时）、`迭代记录-1.0.4.md`（服务商密钥与上下文描述）。
- 历史虚构演示名「大锅智能家居」统一改为「示例品牌」（4 处）。

### 许可口径统一

- 此前 `package.json`、`README.md`、`NOTICE.md`、`COMPLIANCE.md`、`CONTRIBUTING.md` 与前端许可文案写
  `AGPL-3.0-or-later`，而 `LICENSE` 为标准 AGPL-3.0 正文、GitHub 识别为 `AGPL-3.0`；
  现统一为 **`AGPL-3.0-only`**（SPDX 合法标识），与 `LICENSE` 逐字正文一致。
- 涉及：4 个 `package.json`、README / NOTICE / COMPLIANCE / CONTRIBUTING、
  `apps/web/src/lib/legalDocs.ts`（界面许可文案）与 `data/boundary` 的许可边界注释、`chinaOutline.ts`。
- 历史 CHANGELOG 条目保留原貌（记录当时状态）。

### 仓库清理

- 删除远端未合并分支 `trae/agent-e33c05e7e4549bed`（另一条 `trae/agent-6cfe9c8dc4068452` 保留）。
- 合集仓库 `symi-daguo/ai` 的 README 同步到 1.7.23（原为 1.7.20），许可列同步为 `AGPL-3.0-only`。

## [1.7.22] - 2026-12-26

全面审查后的依赖补丁与文档对账。代码逻辑本轮未发现需要修改的缺陷。

### 依赖升级到最新稳定版

- 后端：NestJS 12.7.2 → **12.7.6**（common / core / platform-express）、
  `@nestjs/config` 12.1.2、`@nestjs/jwt` 12.0.6、`@nestjs/passport` 12.0.3、
  `@nestjs/swagger` 12.2.0、`@nestjs/cli` 12.1.0。
- 前端：Ant Design 6.7.5、lucide 1.96.0、maplibre-gl 6.23.1、Vite 8.4.6、
  `@vitejs/plugin-react` 6.4.0、`@types/react` 19.3.4、TypeScript 7.0.2 → 7.1.2。
- 桌面端：Electron 45.7.0 → 45.8.2。
- 有证据地保持不升：Prisma 7.10.1（CLI latest 8.0.1，但 `@prisma/client` 与
  `@prisma/adapter-pg` latest 仍 7.10.1，三者必须同版）；api / desktop 的 TypeScript
  6.0.3（Nest CLI 12 不支持 TS7 的编译器 API，升 7.1.2 后 `nest build` 直接失败，
  实测回退）；pnpm 11.28.6（最新 12.31.0 是大版本，锁文件语义变更需单独立项）；
  `@embedded-postgres/*` 18.4.0-beta.17（只有 beta 通道，无稳定版可升）。

### 文档对账

- README 结构表：`apps/web` 页面数 30 → **34 个页面组件**（实测 `src/pages/*.tsx` 34 个，
  全部 `React.lazy` 拆包）；`apps/api` 标明「25 个业务域模块（共 29 个 Nest 模块）」；
  补 `scripts` 与 `review` 目录行，和仓库根目录一致。
- AGENTS.md 部署镜像 Node 补丁号 24.22.0 → 24.24.0（Dockerfile 实际为 `node:24.24.0-alpine`）。
- 架构说明 7.1 版本锁定表更新到 2026-12-26 实测值。
- 各文档版本头统一到 1.7.22。

### 审查结论

- 合规：`LICENSE` 为标准 AGPL-3.0 正文（GitHub 识别 AGPL-3.0）；NOTICE / COMPLIANCE 齐全。
- 脱敏：已跟踪文件无明文密钥 / 内网 IP / 手机号；12 个 Release 正文与 1.7.x tag 树无品牌残留。
- Agent 协作：manifest 实测 21 组 234 条操作，覆盖全部真实路由（漏 0 / 虚构 0）。
- 资源：全部 41 个 jpg/png/svg 均有引用，无未引用图片；无临时/无效文件。

## [1.7.21] - 2026-12-26

公开信息与事实对齐。上一版 README 写 macOS 包「Developer ID 签名 + Apple 公证」，
但 v1.7.20 实际资产全部是 `-unsigned`；多处文档版本头停在旧版本；LICENSE 夹了中文补充说明
导致 GitHub 识别为 `NOASSERTION`。

### README 与发布事实对齐

- macOS 现状为 **unsigned（未签名）构建**：未做代码签名与 Apple 公证。README 平台说明改为如实描述，
  并写明首次打开的放行方式（macOS 右键「打开」或在「系统设置 → 隐私与安全性」允许；
  Windows 首次运行有 SmartScreen 提示，点「更多信息 → 仍要运行」）。
- 资产文件名带 `-unsigned` 的说明补进 README；[桌面打包方案](docs/deployment/桌面打包方案.md)
  标注当前发布状态（secrets 未配置 → 产物 unsigned；配齐后流水线自动签名并公证）。
- 「下载桌面版双击即用」改为「下载桌面版安装使用」—— unsigned 包在 macOS 双击会被 Gatekeeper 拦。

### 文档版本头统一到 1.7.21

- `docs/README.md`（原 1.7.19）、`docs/usage/使用指南.md`（原 1.7.16）、
  `docs/usage/Agent接入指南.md`（原 1.7.13）、`docs/development/架构与实现说明.md`（原 1.7.16）、
  `docs/development/协作与发布流程.md`（原 1.7.16）、`docs/development/资产来源.md`（原 1.7.13）、
  `docs/deployment/运维手册.md`（原 1.7.16）全部对齐到 1.7.21；
  `.github/SECURITY.md` 支持版本 `1.3.x` → `1.7.x`。

### LICENSE 与 NOTICE

- `LICENSE` 收敛为 GNU AGPL-3.0 逐字标准正文（此前顶部有中文前言与补充说明，
  GitHub 识别为 `NOASSERTION`）；版权行与中文补充说明迁到 `NOTICE.md`，SPDX 标识保留在 NOTICE。

### 链接与用语自查

- README 外链仅 GitHub 仓库入口、Releases 与本地示例地址，无虚构官网或演示站。
- README 与顶层文档做绝对化用语扫描：无「最 / 第一 / 顶级 / 国家级 / 领先」等营销化表述；
  命中的「唯一」均为「唯一事实源 / 唯一索引」等技术术语。
- `docs/usage/Agent接入指南.md` 的「2027 Agent 协作首选」改为中性表述「Agent 协作的主流协议」。

## [1.7.20] - 2026-12-20

首页经营看板的视觉层级与响应式收口。对标 6 个开源项目（Mushroom / Bubble Card、
Ant Design Pro、Tremor、Tabler、Homepage / Dashy、Grafana）只取布局与信息组织模式，
未复制代码、图片、字体或品牌，未新增任何图表库 / 组件库依赖；
许可证核对与对比矩阵见当时的对标记录（未随仓库发布）。

### KPI 收成「1 主 + 5 次」，断点不再跳变

- **层级**：今日待办升为主卡（品牌浅底、30px 数字、一行「三类待处理」说明），
  其余 5 张为次卡（24px 数字、12px 标签），六张卡 `min-height: 96px` 等高。
- **断点**：桌面始终单行（`1.85fr + 5×1fr`），≤1199 三列、≤767 两列且主卡占满一行；
  删掉 1.7.19 里互相覆盖的两组 `.warroom-kpi` 规则与「5 张 KPI」的过期注释。
- **实测**（真实 Chrome，1440×900 起）：1366 / 1439 / 1440 / 1441 四档均为 6 列，
  区块高 **104 / 104 / 104 / 104**（此前 177 → 82 跳 95px）；主卡宽 267 → 287、
  次卡 144 → 155（连续变化）；地图卡起始 y **275 → 278**（1–3px 来自页面边距的
  `clamp`，无跳变）；四档 `scrollWidth - innerWidth` 均为 **0**。

### 地图卡分层、图例与阶段文字色

- **标题行**收为「客户地图 + 已定位/未定位 + 底图短标签 + 数据说明 Popover + 当前阶段 chip」；
  项目未定位入口、底图 note 与授权、示例数据说明都收进 Popover。
  阶段筛选从卡头文字按钮改为 chip 上的 ×，空态只保留一个「清除阶段筛选」按钮。
- **图例**：地图左下角浮层，8 段「色块 + 阶段名 + 当前数量」，点一项与 pipeline 同一套筛选，
  再点取消；不占卡片高度。1440 下单行 624×29px，390 上容器 308px 横向滚动（内容 622px），
  页面无横向溢出。
- **阶段色拆两套**：`STAGE_COLORS` 只做填充；新增 `STAGE_TEXT_COLORS`（明 / 暗各一套）
  供列表 Tag、pipeline 序号、图例使用。实测 16 组对卡片底色的对比度最低 **5.02:1**
  （明色 deal / acceptance），最高 13.10:1（暗色 acceptance），全部 ≥ WCAG AA 4.5:1
  （1.7.19 有 9/16 组不达标）。
- **署名合并**：移除 MapLibre 的 `AttributionControl`，3D 统一由右下角中文条承担
  「© OpenFreeMap · 数据源 OpenStreetMap 贡献者（ODbL）」，地图区域内 `©` 由 2 处降为 **1 处**。
  2D 仍用画布下方静态条，保持「本机绘制、不加载第三方瓦片」。

### 390 的两个可读性缺陷

- **pipeline**：每段固定 104px（≥72px 目标），8 段总宽 888px > 容器 324px，横向滚动；
  根因是 1.7.19 的 `min-width: 108px` 写在基础规则之前、被后面的 `min-width: 0` 覆盖，
  本轮把移动断点移到基础规则之后并用 `flex: 0 0 104px` 固定。
- **趋势图**：不再用 `viewBox` 等比缩放，改为 `ResizeObserver` 量容器宽高后按 1:1 像素画；
  390 下高 **140px**（≥120），坐标轴与日期字号 **11px**，实测文字盒高 16px，无裁切；
  1440 下高 160px。三条线颜色分主题：暗色用提亮值（最低 9.34:1）。

### 地图交互补齐「等待 / 定位」反馈

- **瓦片加载提示**：`dataloading` 时左上角显示「加载底图…」，`idle` 后收起；失败仍走
  1.7.17 的本地示意底图提示条（本轮实测阻断底图域名后提示正常出现）。
- **聚合数量**：城市视图聚合圈中心叠 DOM 数字（`querySourceFeatures` 的 `point_count`），
  `pointer-events: none`，点数字仍穿透到画布走「点聚合放大」；1440 全城实测 2 个圈
  分别显示 10 / 5，点击后聚合成 3 / 5 / 3 / 2 四组。
- **390 选中浮层改底部抽屉**：`max-height: 56%`，300px 画布上保留 **124px** 可见地图
  （此前整块盖住），桌面仍是右上 320px 浮层。
- **骨架对齐**：KPI 骨架固定 104px（390 主卡 101 / 次卡 88），实测与终态最大差
  **0.5px（1440）/ 0.3px（390）**；地图卡骨架用与画布同高的占位块 + 300px 列表区；
  pipeline 数量行用 30×10px 占位；趋势图骨架在 160/140px 容器内。数据到达不整体上移。

### 回归与验证

- 真实 Chrome（CDP，1440 / 1366 / 390 × 明暗 × 2D / 3D）：console error **0**。
- 全国视图按「验收」筛选出 3 位：圆点 **3 个**、最小间距 **30.0px**，
  真实鼠标逐个点开 **3 张不同客户卡片**（点击目标与卡片一致）。
- 城市视图「工程」筛选 3 位：列表 3 行、图例 3、聚合圈显示 2 + 单独点 1；
  点聚合圈会放大并重新分组（2 圈 → 4 圈），不会误开客户卡片。
- 拖拽地图后点 KPI「在跟客户」：聚合标签相对地图容器的坐标完全不变（相机未被夺走）。
- 2D（屏蔽 WebGL2）：`openfreemap.org` 请求数 **0**（桌面与 390 均 0），图例 8 项照常。
- `pnpm check:map` **28/28**、`pnpm smoke` **1215/1215**；其余门禁见提交说明。
- **已知边界（未改）**：全国视图的错位算法仍是 1.7.19 的实现。一次铺开 20+ 个点、
  且它们在国尺度上本来就互相重合时，会散成多圈，最外圈在国尺度上会有几十像素位移；
  本轮验收按「3 点」口径（30px）执行，算法本身未改动。

## [1.7.19] - 2026-12-19

1.7.18 全站审查的收口：阻断 0、影响体验 5 条、可后置 6 条，本轮把 5 条体验问题全部修掉，
6 条可后置的里 5 条一并处理、1 条改为文档化。审查记录见
[docs/reviews/1.7.18-全站审查.md](docs/reviews/1.7.18-全站审查.md)。

### 全国视图同城客户标记完全重合：KPI 3 位，地图只画 1 个

部署实测：上海 3 位已定位客户，全国视图下三个点的**像素距离 0–1px**（地图宽 1098px、高 396px，
上海经度跨度 0.019° 只占 0.55px）。结果两极分化且都不对：3D 靠聚合把它们收成 1 个圈
（圆按点数放大但没有数字，离线不带 glyph），2D 则是后画的盖住先画的 —— 被盖住的点连真实鼠标都点不到。

- **不合并、只错开**：新增纯函数 `apps/web/src/lib/mapSpread.ts`，按**屏幕距离**把互相重合的点
  摆到以组中心为圆心的圆环上（最小间距 30px、按成员数解半径、超过 6 个再加一圈）。
  3D 把错位后的屏幕坐标反投影回经纬度、2D 直接画到 SVG，两条路径共用同一个函数；
  输出顺序与输入一致，组中心位移 < 0.01px，单点原位不动。
- **全国视图的客户点改成 DOM 标记**（城市视图仍是 canvas + 聚合）：国家视图有一块 220km 高的
  国家板挤出体，canvas 图层要过深度测试，陆地上的圆点会被板子挡掉 —— 实测 3 个点只显示 2 个，
  第三个完全不见（像素取色是国家板的侧面色，不是标记色）。DOM 标记永远画在 canvas 之上，
  连地名标签也压不住，缩放停止（`zoomend` / `moveend` / `resize`）时重算一次错位量，
  放大到城市级后自动归零。
- **城市视图不动**：相机仍由 1.7.18 的 `fitBounds` 决定，未改一行；错位在点被拉开后自然为 0。
- **回归**：`pnpm check:map` 新增 13 条断言（15 → 28 项全过）：3 个重合点散开后两两 ≥ 30px、
  点数不变、组中心不漂、390 画布（326×300）内不出界、城市视图点被拉开后**不做任何错位**、
  链式相邻（A–B 20px、B–C 20px、A–C 40px）也整体散开、单点原位、三个朝外方向互不相同。
- **2D 名称朝外摆放**：原先一律「点在左、名在右」，三个 30px 间距的点挤在 326 宽的画布上时
  后两个名称互相压住、第三个只能隐藏（实测 390 只显示 2 个）。现在按点相对组中心的方向
  朝外放（上方 / 左侧 / 右侧各一），文字框夹在画布内 —— 390 上三个名称都可见、不重叠、不裁切。
- **浏览器实测**（真实 Chrome，CDP 派发真实鼠标事件）：1440 / 390 × 明 / 暗四组 ——
  全国视图 DOM 标记 **3 个**、最小间距 **30.0px**、逐个点中心点下去分别打开
  **3 份不同的客户卡片**、KPI 「在跟客户」= **3**；2D 路径（该机器无 WebGL2）四组同样
  全国视图 3=3、城市视图 3=3（折叠点 0）、每点可点、console error 0；390 画布实测 326×300，
  三个名称全部显示、两两不重叠、不出画布。

### 分享页坏 token：英文 `PLAN_NOT_FOUND` 白页

后端 404 的响应体是 `{ code: 'PLAN_NOT_FOUND', message: 'PLAN_NOT_FOUND' }`，
前端直接把 `message` 打到页面上 —— 客户在微信里点开只看到一行英文错误码。
分享页是给客户看的，现在不再显示任何错误码：中文标题「方案不存在或链接已失效」+
一句说明（链接可能被撤回、方案已删除、或复制时少了字符）+「返回首页」「重新加载」，
错误码只写进 console 供排障。1440 / 390 × 明 / 暗四组实测：页面正文含中文说明、
**不含 `PLAN_NOT_FOUND`**、「返回首页」按钮存在。

### 登录页《用户协议》《隐私政策》是死链，却必须勾选才能登录

两个链接原先只有 `onClick={e => e.preventDefault()}`，点开没有任何反应 ——
用一条死链换一次「已阅读并同意」。也不能外链：这是自部署的开源软件，没有官方站点可指。

- 正文随前端分发：`apps/web/src/lib/legalDocs.ts`（用户协议 7 条、隐私政策 8 条），
  弹窗打开（`components/LegalDocModal.tsx`），不引外链、不请求接口、离线可读；
- 每条都对着代码写，不写兑现不了的承诺：自部署与 AGPL-3.0-or-later、数据只在本地库、
  口令 argon2 哈希、审计日志保留 90 天、模型与底图由部署方配置；
- 链接补了 `role="button"` + `tabIndex` + 回车/空格响应（`<a>` 没有 href 时不可聚焦）；
- 实测：两个链接都能打开，标题分别为「用户协议」「隐私政策」，正文长度 651 / 806 字。

### 3D 地图 CSP：底图域名与 `connect-src 'self'` 冲突

生产页面的 CSP（报告模式）里 `connect-src` 只有 `'self'`，而城市 3D 的样式、瓦片、精灵图、
字形全部来自 `https://tiles.openfreemap.org`。瓦片因为「只报告不拦截」仍能加载，
但控制台全红，真出问题时分不清哪条要修。

- `apps/web/security-headers.conf` 的 `connect-src` 补上该域名；换底图源（自建 / 持牌 WMTS）
  的部署可以在构建 web 镜像时用 `CSP_EXTRA_CONNECT_SRC` 追加（空格分隔），
  或直接改片段 —— 两条路都写进了运维手册；
- **对照实测**（同一份生产构建、同一台机器、同一次城市视图操作，17 个瓦片请求）：
  旧口径 `connect-src 'self'` → **12 条违规**、全部指 `styles/liberty`；
  新口径 → **0 条违规**，17 个请求全部 2xx。

### CORS 放行任意 IP 来源且带 credentials

上一版只要来源「像 IP」（`http://<四段数字>` 或 localhost）就放行，而且 `credentials: true` ——
同一内网的任何页面都能借用户的登录态跨源读接口。现在：

- `CORS_ORIGIN` 改成**逐字匹配的白名单**（逗号分隔的完整来源）；
- **默认同源**：留空就不注册 CORS 中间件（容器部署由 nginx 同源反代、本地开发由 vite 同源代理，
  两条路径都不需要跨域）；
- `*` 只允许开发环境（反映任意来源并自动关闭 credentials）；**生产环境填 `*` 直接拒绝启动**；
- 不在白名单的来源**只是不回 CORS 头**，不抛错：同源 POST 也会带 `Origin`（浏览器规范要求），
  一旦白名单里没写自己这个来源（例如页面在 `127.0.0.1` 而白名单写的是 `localhost`），
  抛错会把「策略判定」变成 500 —— 实测就是这么撞出来的，已改回「不回响应头、交给浏览器拦」；
- 启动日志新增 `cors=same-origin|allowlist:N|any-dev`，改完一眼能看出生效了哪种；
- `.env.example`、`docker-compose.yml`、[运维手册](docs/deployment/运维手册.md#跨域csp-与访问路径1719) 同批更新；
- 桌面端不再设 `CORS_ORIGIN: '*'`：桌面端只监听 `127.0.0.1`，前端由本地静态服务
  **同源**给出 `/api`（`server.ts` 反代），本就不需要跨域；留着这个变量，
  按上面的红线桌面端 API（跑 `NODE_ENV=production`）会拒绝启动。

### 一并收口的 5 项可后置

- **`/map` 不再静默回首页**：这个地址一直存在（旧文档 / 用户手输），此前落在 `*` 兜底里
  静默跳回首页，看起来像「点了没反应」。现在是一条真实路由，渲染首页（客户地图就在首页的作战台里）。
- **4 份 evidence PDF 清出仓库**：`docs/history/evidence-1.7.5` / `-1.7.6` 里的打印产物是二进制文件，
  与 `.gitignore` 里 `artifacts/` 的口径一致。目录里保留**结论、参数与复现命令**（页数、每页行数、
  纸张 594.96 × 841.92 pt），需要复核时现场重打一份。
- **pipeline 切换的布局抖动**：说明文字「· 顶部 KPI 的『交付中』与这里同口径」原先只在选中某段时追加，
  文字一变长就换行，整块 pipeline 跟着上下跳。现在这句常驻（选中态由边框与底色表达）。
  实测（与滚动无关的 `offsetHeight`）：切换前后 390 的说明高度差从 **19.2px → 0**，
  1440 与 390 的区块高度差均为 **0**。
- **子路径部署**：README 与运维手册明确写「**仅支持根路径**」，需要区分入口时用独立域名或端口，
  不给 base 配置（改前缀会同时打穿静态资源、SPA 回退与接口同源判断三处）。
- **手动平移后点的裁剪判定**：记为**已知行为并文档化**（见审查记录）——
  2D 视口外的点会折叠到画布边缘继续可点（1.7.18 的设计），3D 由 canvas 自行裁剪，
  两边的 DOM / 画布内容不构成「看不见却还在响应」的区域。

### 版本

`VERSION` 与四处 `package.json` 同步到 **1.7.19**；Agent 能力条数与分组不变（仍以
`apps/api/src/agent/manifest.ts` 为唯一事实源）。

## [1.7.18] - 2026-12-19

### 2D 城市视图首屏只剩 1 个标记（相机固定 zoom 的锅）

部署实测：上海门店 3 个已定位客户，2D 降级地图首屏只画出 1 个，滚轮缩小 8 次才全出现 ——
数据没丢，是**相机**问题。城市视图的相机固定为「门店中心 + z15.1」，而画布只有 396px 高
（390 宽时 300px）：1.2km 外的客户纵向直接出界，`Map2D` 又把视口外的点 `return null` 掉了，
所以「地图上一个点」看起来像「只有一个客户」。

- **进入城市视图按已定位点自适应**：切城市、清除城市、数据加载完成都走
  `cameraForBounds(点集, 44px padding, maxZoom 14)`，首屏即可看到全部点。
  单点或重合点由 `maxZoom 14` 兜住，不会放大到街区级空白（回归里有固定样例）。
- **不再静默丢点**：fit 之后仍出界的点折到最近边缘（虚线空心环 + 内点，`data-edge="1"`），
  仍然可点、仍算在 `[data-point-id]` 里 —— 所以「图上的点」与「列表的行」永远同数。
  **选折叠而不是再次自动 fit**：fit 之后仍可能出界（用户手动缩到街区级、或某点离其余点很远），
  每次都自动 fit 就成了抢镜头，与下面的规则冲突。
- **相机规则（代码注释、README、使用指南、架构说明同一口径）**：
  - **切城市 / 复位 / 全城**：始终跟随，并把「用户接管」标记清零；
  - **KPI / pipeline / 阶段筛选 / 搜索**：只在**用户未接管**时跟随；接管后只改筛选结果，
    **不动机位**（也不借搜索去切城市）；
  - **点标记与点折叠标记**：不算接管，也不移动相机；
  - **列表行的定位按钮**：显式导航，任何时候都飞到该客户。
- **390 两条收口**：客户名称贴近右缘时翻到圆点左侧（此前被裁切）；2D 的底图署名从
  「叠在画布左下角」改为**画布下方的静态条**（此前压住标记名与图例）。
- **3D 同一口径**：`WarRoomMap` 新增 `onUserMove`（只认带 `originalEvent` 的
  `dragstart` / `zoomstart` / `rotatestart` / `pitchstart`，程序化 flyTo 不算），
  与 2D 落到 MapCard 的同一个 `userMovedRef`；3D 实测拖拽后 pipeline 不动机位、全城会动。

### 验收阻断 B1：真实鼠标点圆点打不开客户卡片

上一版验收用脚本派发 DOM `click`，绕过了指针捕获，把这条阻断判成了通过 ——
真实鼠标序列是 `pointerdown→circle`、`pointerup→svg`、`click→svg`，卡片根本不出现。

- **根因**：`Map2D` 在 `pointerdown` 时**无条件** `setPointerCapture`（捕获元素是 `<svg>`）。
  指针被重定向后，`click` 的落点也是 `<svg>`，标记 `<g>` 的 `onSelect` 永不执行，
  反而命中 `<svg>` 的 `onClick` 把选中清空。1.7.17 同样存在这条缺陷。
- **修法**：
  - `pointerdown` **不捕获**，只记录起点；位移超过 4px（`DRAG_THRESHOLD`）确认进入拖拽时
    才 `setPointerCapture`，`pointerup` 释放；
  - `pointerdown` 落在标记（含透明扩大命中区）上时**不启动平移**，不会把这次 click 吞掉；
  - 拖拽后的补发 click 由 `suppressClickRef` 吃掉，不当成「点空白」关卡片；
    该标记在下一次 `pointerdown` 清零，不依赖「每次拖拽都一定派发 click」；
  - 普通标记与 `data-edge="1"` 折叠标记走**同一套**点击路径，都打开同一张客户卡片。
- **取证方式**：CDP `Input.dispatchMouseEvent` 的 `mousePressed` / `mouseReleased`
  （不做脚本 `click`），记录事件目标序列：三个普通点与两个折叠点均为
  `pointerdown:marker → pointerup:marker → click:marker`。

**新增纯逻辑回归**：`apps/web/scripts/check-map-projection.mjs`（`pnpm check:map`，15 项），
用部署侧的三家上海客户做固定样例，其中一条断言「旧的固定相机必须框不住」——
修复前这条会红，之后 15/15 全过。已接入根脚本、CI gate 与 AGENTS 清单。

**浏览器实测**（真实 Chrome + CDP 鼠标序列，2D 场景加 `--disable-webgl --disable-3d-apis
--disable-webgl2`，上海 3 个已定位客户）：

| 场景 | 真实鼠标点 3 个普通点 | 放大 3 级后 2 个折叠点 | 卡片内容与列表一致 | 点空白关闭 | 拖拽后点标记 | 拖拽不误开关卡片 | pipeline 后机位不变 | 搜索回车后机位不变 | 全城会动机位 | 首屏标记 = 列表行 | 名称被裁 | 横向溢出 | console error |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1440 明 | 3/3 | 2/2 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | 3 = 3 | 0 | -10 | 0 |
| 1440 暗 | 3/3 | 2/2 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | 3 = 3 | 0 | -10 | 0 |
| 390 明 | 3/3 | 2/2 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | 3 = 3 | 0 | 0 | 0 |
| 390 暗 | 3/3 | 2/2 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | 3 = 3 | 0 | 0 | 0 |

3D 对照（WebGL2 可用，1440 明暗各一遍）：`.maplibregl-canvas` 1088×440、无降级提示、
无「地图渲染失败」、console error 0；拖拽后点 pipeline 门店标记屏幕坐标不变
（634,256 → 634,256），点「全城」变（634,256 → 528,227）。

## [1.7.17] - 2026-12-19

### 地图在无 WebGL2 的浏览器里自动降级为 2D

修的是「用户实际用的远程预览浏览器没有 WebGL2，首页地图直接显示『地图渲染失败 /
WebGL2 is required』」——那不是降级，是坏掉。

- **先探测再构造**：新增 `apps/web/src/lib/mapCapability.ts`，用
  `canvas.getContext('webgl2')` 直接判定，探测完立即 `loseContext()` 释放上下文
  （上下文数量受限的机器上，多留一个就可能让真正的地图上下文分配失败）。
  `WarRoomMap` 在 `new MapLibreMap()` **之前**再查一次，不支持时回调上层切 2D，
  不构造 MapLibre、不写 WebGL 报错、不显示「地图渲染失败」。
- **2D 降级地图**：新增 `apps/web/src/components/warroom/Map2D.tsx`，用 SVG 自己算墨卡托投影
  （几何在 `apps/web/src/lib/mapProjection.ts`，纯函数），保留：城市中心与缩放/平移
  （拖拽、滚轮以光标为锚点、双击放大、＋/－按钮适配 390）、客户标记按阶段着色与名称、
  点标记打开**同一张**客户卡片、门店脉冲、全国视图的中国轮廓 + 十段线 + 台湾省/香港/澳门/
  海南省/南海诸岛标签（窄屏只留必显行政区划）。
  KPI 与 pipeline 筛选、搜索、跨城提示、项目未定位计数、城市选择器、补坐标、390 布局
  全部复用原有卡片与列表，不做第二套交互。
- **提示条**：「当前浏览器不支持 WebGL2，已切换 2D 地图」+「3D 建筑需在支持 WebGL2 的
  Chrome/Edge 打开硬件加速」；自动旋转开关在 2D 下禁用并说明原因；
  2D 底图署名改为「本机绘制（不加载第三方瓦片）· 全国轮廓 © Natural Earth（公有领域）」，
  不再冒用 OpenFreeMap 的署名。
- **3D 不回归**：有 WebGL2 时仍走 MapLibre 6 + OpenFreeMap，2D 组件不参与；
  2D 路径不加载 maplibre-gl 的 chunk（约 1.2MB）。
- 国家视图标签规格移到 `lib/mapLabels.ts`，3D / 2D 共用同一份（此前在 `WarRoomMap` 里，
  从那里 import 会把整个 maplibre-gl 拖进 2D 路径）。
- 能力清单条数不变（本批没有新增接口）。

**浏览器实测**（真实 Chrome + CDP，`--disable-webgl --disable-3d-apis --disable-webgl2`）：

| 场景 | 结果 |
|---|---|
| 1440 明 / 暗 | 2D 地图渲染、4 个标记、点标记出卡片、pipeline 筛选 `aria-pressed` 生效、搜索收缩到 1 个标记、横向溢出 0、console error 0、「地图渲染失败」出现 0 次 |
| 390 明 / 暗 | 同上（先切「地图」分段）；缩放按钮 2 个；横向溢出 0；console error 0 |
| 1440 明（WebGL2 可用） | 走 3D：`.maplibregl-canvas` 存在、无 2D 组件、无降级提示条、console error 0，广州 3D 建筑正常渲染 |

## [1.7.16] - 2026-12-19

### 地图与看板收口：门店城市上服务端、项目坐标可落、KPI 与地图同屏联动

本版只动地图与首页看板，不改方案导出等其他线。**数据库只做增量迁移**（新增可空列，不回填、不清空）。

#### 门店城市：从浏览器本地设置变成租户档案

- `Tenant` 新增 `cityAdcode / cityName / cityLongitude / cityLatitude / cityUpdatedAt`；
  迁移 `20261219100000_tenant_city_project_location` 只加可空列。
- `GET /api/map/city`（order:read）、`PUT /api/map/city`（order:write）、
  `DELETE /api/map/city`（order:write）：一个租户只保留一座，重复写即覆盖；
  adcode 固定 6 位、坐标做范围校验，WGS84 落库。
- 前端启动先读服务端，localStorage 只做首屏缓存与接口不可达兜底；服务端返回「未设置」会清缓存。
  换干净浏览器 / 重新登录 / 重启 API 后仍以该城市为中心（z15 左右、pitch 52）。
- 城市清单补齐大陆 31 个省级行政区的首府 / 直辖市，并新增海口、三亚、儋州、三沙；
  台湾省 / 香港特别行政区 / 澳门特别行政区继续保留，按官方口径命名。

#### 项目坐标：点位按房屋落，无房屋项目可标项目级坐标

- 地图列表不再把「没指定房屋的项目」挂到该客户所有房屋上；多房屋项目每套房屋各一个点，
  点带 `houseName`，同一个项目不重复挂。
- `Project` 新增 `longitude / latitude / locationSource / locationUpdatedAt`；
  `PUT/DELETE /api/projects/{projectId}/location`（order:write）只服务无房屋项目，
  挂了房屋返回 400 `PROJECT_HAS_HOUSE`，避免同一项目存两份坐标。
- `GET /api/map/customers` 新增 `projectItems` 与 `projectsTotal / projectsLocated / projectsUnlocated`；
  `items` 仍是房屋口径（`located / unlocated / total` 语义不变）。
- 项目工作区新增「标注位置」，复用补坐标弹窗；地图卡显示「未定位项目 N 个」并可一键补；
  无房屋项目标完即在 `projectItems` 出现。房屋点新增 `pointId`（`house:<id>` / `project:<id>`），
  前端选择与聚合用它做稳定 key。

#### 看板联动

- KPI 与 pipeline 点击除了筛选列表 / 地图，还会把匹配点整体框进视野
  （单点用约 800 米最小外扩，避免 `fitBounds` 拉到最大缩放）；取消筛选回到当前视图基准。
- 城市视图的「交付中」与本城 pipeline 同口径，卡片与 pipeline 说明里写明口径。
- 城市视图搜索命中其他城市时提示「在其他城市还有 N 位」并可一键切换城市 + 飞过去，
  不静默显示无结果。
- 全国视图 resize 后重新 fit（防抖 120ms）；低缩放聚合保留；390 窄屏只留必显行政区划标签。

#### 验证

- 门禁：typecheck / check:docs / check:brand / check:templates / check:plan-html / check:pptx /
  build / smoke 全绿；smoke **1215/1215**，新增城市持久化、项目坐标、多房屋映射、
  跨城搜索与 `fitBounds` 纯逻辑断言。
- 能力清单 229 → **234 条**（21 组，30 个破坏性操作），README / Agent 接入指南 / 协作流程同批对齐。
- 真实 Chrome（WebGL2）1440 / 390、明暗主题、干净 profile 城市恢复验证；截图与证据在交付说明中，
  不写入仓库。

### 同版收口：E2E 必红项与运维缺口

本批与上面同一版本、同一基线（`0950e2f`），不新增版本号、不改数据模型。

#### `check:backup` 在 CI 口径必红

- 根因：`backup-full.sh` / `restore-full.sh` 的模式判定是「`BACKUP_DB_MODE` 为空 → `auto` →
  有 `DATABASE_URL` 就走 host」。本机没有 `DATABASE_URL`，auto 落到 docker、假 docker 全部生效；
  CI 里 `DATABASE_URL` 一定存在（服务容器），auto 就落到 host —— 于是 9 个 docker 用例
  拿着假 dump 去喂**真实的 `pg_restore`**、去连**真实数据库**，实测 20/57。
- 修法：用例自己声明模式，不靠「环境里恰好没设什么」这种巧合 —— `apps/api/test/backup-scripts.mjs`
  的 `runScript` 默认 `BACKUP_DB_MODE=docker`，并从继承环境里剥掉 `DATABASE_URL` / `PG*`。
- 新增 2 条自证：`DATABASE_URL` 存在时仍必须走 docker（不拿真实 `pg_restore` 读假 dump）；
  再把自己整套跑一遍（子进程带 `DATABASE_URL`）必须同样全过。实测 **61/61**，
  本机与「带 `DATABASE_URL` 的 CI 口径」两种环境都是 61/61。

#### 接单解析：场景与系统不再恒为空，失败给业务码

- `chatObject()` 原先把非字符串一律 `String()`：数组 `["lighting"]` 被拍成 `"lighting"`、
  对象被拍成 `"[object Object]"`，接单解析的 `scenes` / `systems` 往下走
  `Array.isArray` / `typeof === 'object'` 判定必然不过 —— 接口 200、字段全空，
  销售在接单页永远看不到客户说过的场景与系统。
  现在按层级收敛（`normalizeObjectFields`）：顶层字符串 trim、顶层数字/布尔转字符串
  （`area` / `budgetMin` 这类文本槽位不丢），数组与对象**递归保留结构**、内部丢 null。
- 接单解析上游返回非 JSON 时不再冒泡成 500：`mapIntakeError` 翻成 502
  `LLM_JSON_PARSE_FAILED`（模型没回 JSON，重试或换模型）与 502 `LLM_JSON_TRUNCATED`
  （输出撞长度上限，减内容或换输出上限更高的模型）；Key 未配置等已有业务异常（503）原样透传。
  失败仍走幂等释放、不扣额度。
- smoke 新增 6 条纯函数断言（数组/对象保留、数字与 null 收敛、三种错误码映射）。

#### 运维：日志轮转、体检结论、恢复对账、host 升级

- **host 模式 nginx 日志轮转**：容器部署的 nginx 日志由 docker 驱动兜住（`10m × 2`），
  宿主直装时 `access.log` 是无上限追加（实测约 514KB/h ≈ 4.4GB/年）。新增
  `deploy/logrotate/aisaas-nginx.conf`（按天轮转、留 14 份、压缩、`postrotate` 发 `USR1` 重开日志），
  运维手册写清容器 / host 两套口径与安装命令。
- **`scripts/ops-check.sh` 不再给假结论**：容器没在跑时，第 3 项原来逐项「跳过」后
  仍打印「上限均为 10m × 2」；现在如实显示 `skipped（未检查，不给结论）`。
  新增第 4 项「nginx 访问日志轮转」（容器模式说明由 docker 驱动轮转；host 模式核对配置
  是否存在且覆盖 `NGINX_LOG_DIR`，缺配置时给出安装命令），原第 4–7 项顺延为 5–8。
- **`scripts/restore-full.sh` 第五道自证**：恢复后比对 `_prisma_migrations` 条数与
  `manifest.database.migrations`，不一致以退出码 1 收尾；旧版清单没有该字段时
  明确打印「跳过条数比对」，不假装校验过。补 2 条行为级断言。
- **`deploy/upgrade.sh` 支持 host 模式**：`BACKUP_DB_MODE=host` + `DATABASE_URL` + `UPLOADS_DIR`，
  顺序仍是先备份 → 构建 → `prisma migrate deploy` → 重启 api → 健康检查；
  重启方式用 `API_RESTART_CMD`（缺省回落到 systemd 单元）且**在备份之前**就校验，
  避免「备份与迁移都做完才发现没法重启」。健康检查默认探 3080，回滚时数据自动回退、
  代码需手工退回（会打印升级前的 `git rev-parse --short HEAD`）。
- 能力清单条数不变（本批没有新增接口）。README / 使用指南 / 架构说明 / 运维手册同批对齐。

## [1.7.15] - 2026-12-18

### 交付一致性与客户侧可读性：四端（工作台预览 / 分享页 / 离线 HTML / PPTX）逐页对齐

本版**不改数据模型、不引入依赖、不引入第三方素材**，修的是 1.7.14 实测报告里
「同一份方案在四个出口长得不一样」以及「客户在手机上看不清、点不动」这两类问题。

#### 工作台预览不再与交付件画两套

- `pages/PlanStudio.tsx` 的 `slidePlan` 补上 `floorplanTemplate` / `markerTemplate`
  （此前只传了 store / 图 / 点位 / 报价）。缺这两个字段时 `PlanSlide` 永远按默认
  `annotated` 渲染，于是 compare 模版下工作台画「标注图 + 9 行编号清单 + 续下页 · 还有 3 台」，
  而页序里根本没有续页 —— 文案、画面、页序三处自相矛盾。全屏阅读器的
  `ReaderSlidePlan` 同步补齐（含 `quoteSummary`）。
- `check-delivery-templates.mjs` 加静态断言：`slidePlan` 必须带这四个字段、
  且直接取自当前方案；四份 PlanSlide 入参类型（SlidePlan / ReaderSlidePlan /
  ViewerSlidePlan / 分享页）必须同时声明模版字段 —— 这类「少传一个可选字段」
  的缺陷类型检查看不见，只能钉在源码上。

#### 离线 HTML：主题、户型图、报价表三处补齐

- **主题**：颜色全部改为 `planTheme(style)` 注入的 CSS 变量（页面底色 / 卡片底色 /
  正文 / 次要文字 / 强调色 / 强调色上的文字色）。此前 6 个色值写死，
  11 套主题导出的文件**逐字相同**；现在 11 套强调色互不相同，深色主题按明暗翻转文字色。
- **户型页**：复用 `floorplanImages` + `compositePoints` 生成合成图（底图 + 编号点位），
  compare 模版出左右两栏（右栏缺失时如实标「暂无 AI 精装修效果图」）；
  按 `POINT_ROWS_PER_PAGE` 列编号清单，口径与 16:9 预览、PPTX 一致。
  合成在浏览器里做（`compositePoints` 要 canvas），`planHtml.ts` 仍保持纯函数可在 Node 跑门禁。
- **报价页**：按 `quoteSummary` 出明细表（序号 / 设备 / 品类 / 数量 / 参考单价 / 小计）
  与整包合计，分页规则同 `QUOTE_ROWS_PER_PAGE`。此前离线件的报价页只有标题和一张餐桌照。
- 户型图 / 对照图 / 页面配图都进体积预算的丢弃队列（户型图排在最后，最不该丢），
  丢图时写入「交付说明」，页数一条不少。
- 报价页计数修正：`withQuotePages` 的「已有几页」原写成 `n + (p.type === 'quote' ? 1 : n)`，
  非报价页会把 `n` 翻倍（1→2、2→4），一旦报价页超过一页就会误判「已经够了」而少插续页。

#### 客户侧：手机能读、点位能点、静态页能放映

- **静态分享页补「全屏放映」**：复用 `PlanInteractiveViewer` 的键盘 / 滑动 / 全屏骨架，
  其 `demo` 改为可选；此前只有配了交互演示才有放映入口，静态方案只能长滚动 8832px。
- **390 竖屏改纵向卡片**（新 `components/PlanSlideStack.tsx`）：16:9 画布在 390 上只有
  358×201、标题被 `clamp` 压到 8px。窄屏（<576）改为「图在上、文在下」的长卡片，
  正文 15px、标题 21px、要点 14px；分享页与放映器共用同一份。
- **客户版净化收成一份**（`lib/planSanitize.customerPage`）：16:9 画布与窄屏卡片原来
  各写一遍，窄屏那版只净 `heading` / `body` —— 实测「待客户确认：…」在手机上照常显示，
  桌面分享页却已剔除。现在两边同调一个函数，五个可见字段一起净化；
  另外「整句都是待办」时副标题 / 正文 / 引言不再回落成原文（只有标题回落，避免标题消失）。
- **净化前移到页序源头**（`planPages.deliverPages`）：工作台预览、分享页、离线 HTML、
  PPTX 都从这一处取页，所以在源头净化一次四端同时干净。此前离线 HTML 与 PPTX 直接渲染
  `page.body/subtitle/quote` 原文，「待客户确认：…」「内部：…」「草稿：…」会进入客户拿到的文件。
  净化器的内部话术口径扩到「草稿」「待办」「内部：/内部备注/内部核对」，
  但**不误删**「柜体内部照明」这类正当措辞；插入的户型页 / 报价页是我们自己的固定文案，
  不参与净化。`compare` 无效果图时的副标题改为「精装效果图另行单独出图」，避免被净化规则误删。
- **客户侧点位热区 + 浮层**：户型页（annotated + 编号模版）在合成图上叠透明热区，
  点中弹出名称 / 房间 / 品类。坐标按**实测**图片矩形（contain）换算，
  不直接用百分比铺容器 —— 否则 `object-fit` 一裁，点位就会偏离实际位置。

#### PPTX / PDF

- **compare 单图口径统一**：没有 AI 效果图时，PPTX 原来整段跳过只画一张图，
  正文却仍称「右边是效果参考」；现在右栏回落客户原图并带「暂无」标签，与分享页一致。
  `floorplanPageCopy(tpl, hasRender)` 新增无效果图版文案（「效果图待补充，不作效果承诺」），
  由 `deliverPages` 按 `renderedFloorplanUrl` 自动选择。
- **取图不再因 mimeType 为空丢图**：`imgData` 的格式判定顺序改为「响应头 → 文件头
  （PNG/JPEG/GIF/WebP 魔数）→ 扩展名」。素材库里有 mimeType 为空的老数据，
  原先 `blob.type` 一旦不是 `image/*` 就整张丢掉，客户拿到的 PPTX 少一张图且只有一行日志。
- **长文案自适应**：PPTX 正文文本框统一 `fit: 'shrink'`（11 处）。此前 188 字正文排到
  约 1.9in，越出 1.35in 文本框，靠下方留白兜住 —— 客户改一个字触发重排就会压到卡片。
- **PDF 中文字体与提示**：打印视图显式点名 `Noto Sans SC` / 思源黑体 / 苹方 / 雅黑，
  提示从「文字可搜索可复制」改为如实说明「缺字体时可能以兼容字形嵌入」。

### 门禁

`check:plan-html` 47 条（新增户型合成图、编号清单、报价表、11 套主题导出色、缺图说明），
`check:templates` 193 条（slidePlan 字段、窄屏卡片、放映入口、点位热区、compare 文案两版、
`fit:'shrink'`、打印字体、客户版净化共用一份、报价页计数不翻倍、四端文本无内部话术）。
命令与 CI 一致，未新增依赖。

## [1.7.14] - 2026-12-18

### 运维加固：全量备份可对账、恢复失败会报错

本版**不改数据模型、不改界面、不引入依赖**，只把「备份看起来成功、恢复后发现数据不对」
这一类问题堵死，并补上非 Docker 部署的直连模式。基于 1.7.13 备份实测暴露的六个缺口。

#### 备份：清单能对账，落盘不留半成品

- `scripts/backup-full.sh` 的 `manifest.json` 升到 `schemaVersion: 2`，新增：
  应用版本、运行模式（docker / host）、PostgreSQL 服务端版本、`pg_dump` 版本、
  已应用迁移条数（`_prisma_migrations` 中已完成且未回滚）、表数、**逐表精确行数**、
  `pg_restore --list` 的目录条目数与表数据段数；`pieces` 仍记字节数与 SHA256。
- 写出后立刻自己做一次 `pg_restore --list` 回读，读不出表数据段直接判失败 ——
  「`pg_dump` 返回 0」不再等于「dump 可用」。
- dump 与产物归档先写 `.tmp-<时间戳>-<pid>/`，`manifest.json` 最后写入，
  全部成功后才原子改名成正式快照目录；中途失败清掉临时目录并以非零退出。
  被 `kill -9` 残留的临时目录在下次备份时清理**超过 1 天**的那些。
- 新增**宿主直连模式**：`BACKUP_DB_MODE=host` + `DATABASE_URL`（或完整 `PG*`）+
  `UPLOADS_DIR`，全程不调用 docker；`BACKUP_DB_MODE` 未设时按「有 `DATABASE_URL` 即 host」
  自动判断。备份目录落在产物目录/卷内仍然拒绝执行。
- 宿主模式在真实 PostgreSQL 上跑通全链路后修正两处只有真库才会暴露的问题：
  `DATABASE_URL` 里的 Prisma 专用参数（`?schema=public` 等）会先剥掉再交给 libpq
  （否则 `pg_dump` 直接报「URI 查询参数无效」）；`pg_restore` 的库必须用 `-d` 指定
  （位置参数是 dump 文件名，写成 `pg_restore <url>` 会报「必须指定 -d/--dbname」）。

#### 恢复：四道自证，失败明确报错

- 顺序固定：SHA256 校验 → `pg_restore --list` 回读（与 manifest 的表数据段数比对）→
  停 api → `pg_restore --clean` → **逐表行数对账**（缺表 / 行数不符 / 迁移条数不符）→
  产物恢复 → 按恢复前状态决定是否起 api。
- 对账失败、回读失败、解包失败、`pg_restore` 非零，统一以**退出码 1** 收尾并提示
  「不要投入生产」；不再只 warn 一句、退出码仍是 0。
- 恢复到**更脏的库**时，`--clean` 只删除 dump 内存在的对象，多出来的表会保留：
  脚本逐表点名打印「库中存在备份里没有的表：xxx」并提示「恢复后的库比备份更脏」，
  只告警、不自动 drop（分不清临时表与尚未进备份的新功能表）。
- 旧版 manifest（没有 `toc` / `rows`）仍可恢复：明确提示「跳过表数据段比对 / 跳过行数对账」，
  不假装校验过。
- 宿主模式恢复直接对 `UPLOADS_DIR` 解包，并提示「本脚本不会停你的 API 进程」；
  docker 模式保持「一次性临时容器挂同一卷」的既有口径（api 停着时不能 exec）。

#### 测试与文档

- `apps/api/test/backup-scripts.mjs` 扩到 **57 项**：新增 manifest 字段、原子落盘、
  失败不留半成品、回读先于真恢复、行数不符非零退出、多余对象告警、
  宿主备份 → 恢复闭环（含恢复前清空产物目录、Prisma 专用参数剥离）等断言；`fake-docker.mjs` 会真正吐出
  `pg_dump` 内容、`pg_restore --list` 目录与 psql 元数据，让「回读」这条路径可测。
- 同步 `README`、`docs/usage/使用指南.md`（新增第 10 节：备份 / 恢复 / 客户端更新口径，
  桌面端无 OTA，覆盖安装）、`docs/deployment/运维手册.md`（两种模式、manifest 字段、
  恢复四道自证、更脏库的处理）、`docs/development/架构与实现说明.md`、
  `docs/development/协作与发布流程.md` 与版本头。

## [1.7.13] - 2026-12-18

### 新增：门店经营看板（首页）、3D 客户地图与 WGS84 坐标接口

首页从「内容入口 + 最近列表」改为**经营概况**；地图用开源底图做到**不需要任何 Key** 即可用，
全国视图按我国口径画（含台湾省、香港特别行政区、澳门特别行政区、海南省与南海诸岛十段线）。
能力清单 **229 条 / 21 组**（+4 条：坐标写入 / 清空 / 地图列表 / 批量导入）。

#### 首页经营看板

- 版面：欢迎头 → 六张 KPI → 3D 客户地图（全宽）→ 8 段交付 pipeline → 近 7 / 30 天趋势 + 待办
  → 最近动态；AI 助手收成右下角浮动入口，不再占主画面。
- KPI：今日待办 / 在跟客户 / 待报价 / 本月签约 / 交付中 / 本月客资（附转化率）。
  每个数字都带口径说明，点进去是同一口径的筛选列表。
- 联动：点 pipeline 的某一段，地图标记、阶段计数与客户列表一起筛，不是两套数据；
  顶部 KPI 保持全店口径（点 KPI 卡跳到对应列表页，不做二次筛）。
- 「本月客资」按**创建时间**（`createdAt`）统计，老客户改单不算新客资；
  接单列表相应支持 `createdFrom` / `createdTo` 两个参数，点进来与 KPI 同口径。
- 数据源全部走真实接口（`/api/dashboard/summary`、`/api/map/customers`、`/api/customers`、
  `/api/quotes`、`/api/orders`）；演示数据只在点「查看示例数据」时载入，界面显著标注。
- 无权限 / 无数据：区块整块不渲染或显示「—」，不编数字；销售等没有审计权限的角色
  看不到最近动态，也不会在首页收到 403。
- 门店城市按租户持久化（`warroom.store-city.v1:<tenantId>`），未保存时给「建议门店城市」，
  默认进入全国视图，不擅自跳到推断城市。
- 动效自实现（品牌脉冲、待办飞线、昼夜换肤、复位），不引外部动画库；
  自动旋转默认关，`prefers-reduced-motion` 下动效全部关闭。
- 浮动助手的停止键**保留可读名称**（`aria-label="停止生成"`）：替换 Sender 内置的纯图标按钮，
  读屏软件能念出来；Esc 只是补充手段，不是唯一入口。

#### 3D 客户地图

- MapLibre GL JS 6.22 + OpenFreeMap 矢量瓦片（免费、无需 Key）：城市视图用 `fill-extrusion`
  出 3D 建筑，支持俯仰 / 旋转 / 拖拽 / 搜索定位；深色主题自补挤出层。
- 全国视图**不使用境外底图的国界**：内置中国轮廓（Natural Earth 1:50m，台湾与大陆合为同一
  个多边形）+ 南海诸岛十段线；地名统一为「台湾省 / 香港特别行政区 / 澳门特别行政区 /
  海南省 / 南海诸岛」。
- 城市视图对底图自带的 `boundary_3`、`boundary_disputed` 与国家标签统一 `visibility: none`，
  不让两套国界同时出现。
- 离线 / 内网降级：瓦片源不可达时自动切回内置示意底图，提示「城市底图源暂时连不上，
  已切换为本地示意底图」，客户列表与筛选照常，不白屏。
- **「补坐标」入口**：地图卡工具栏与空态里的同名按钮 → 选客户 → 选房屋 → 在地图上点选
  （选点模式只回报经纬度，Esc 取消）或手填经纬度 → 保存后标记、KPI 与 pipeline 立即刷新。
  支持按 WGS84 / GCJ-02 / BD-09 提交，服务端统一换算成 WGS84。写坐标要 `order:write`，
  只读成员看不到入口。地图空态不再写「可在客户详情里补上」—— 那个入口此前并不存在。
- 底图源抽象（`lib/mapProviders.ts`）：开源矢量底图 / 示意底图 / 标准地图服务（WMTS，需 Key）
  三档；换源只改 `VITE_MAP_PROVIDER` 与端点变量，地图组件不改，端点未配置时回退并说明原因。
  界面与文档只用中性名称，不出现厂商名；商业地图服务（自有引擎）本版不接入、也不在实现里列出。
- 新增依赖 `maplibre-gl@6.22.0`（BSD-3-Clause），单独 chunk，地图组件按需加载。

#### 独立审查修复（1.7.13 收口）

- **全国视图港澳台标签**：不再用固定像素偏移（香港 `[46,-6]` 在国尺度上东移约 7.7°、
  压到台湾岛上）。改为 `lib/mapLabels.ts` 按当前投影 + 优先级 + 碰撞检测摆位，
  密集处上下错开并用虚线引线连回真实坐标；放大到区域尺度自动回到各自位置。
  窄屏只保留必显的行政区划标签（城市名让位）。离线自检：国尺度 0 重叠、0 锚点覆盖，
  区域尺度 0 位移；旧公式对照能复现「香港压台湾」的缺陷。
- **全国视图点客户**：不再只把 zoom 设到 14.6 留在没有街区图的国家样式里。
  有预设城市时先切城市再飞到该房屋；附近没有预设城市时给明确提示与城市选择入口。
- **本月客资口径**：接单列表新增 `createdFrom` / `createdTo`（按 `createdAt`），
  KPI 与「本月客资」落地链接都改用它；老客户改单不再被算成新客资。
- **KPI 联动说明**：pipeline 的阶段筛选只作用于地图标记、阶段计数与客户列表；
  KPI 保持全店口径。文档、CHANGELOG 与界面提示统一成这一句，不再声称「KPI 同时筛」。
- **活动日志**：房屋坐标的 DELETE / PUT 写成「清空房屋坐标 / 标注房屋坐标」，
  不再叫「删除客户地图」。
- **十段线数据许可隔离**：拆到 `apps/web/src/data/boundary/tenDashLine.ts` 并附
  `LICENSE-ODbL`，明确**不在仓库 AGPL 范围内**；口径统一为「开源占位、无审图号、
  公开商用前替换标准地图」。
- **补坐标弹窗**：客户下拉改为服务端关键字搜索（姓名 / 手机号 / 小区），
  超过 100 位客户也能搜到；结果截断时明确写「只显示前 100 位」。
- **清空坐标的审计**：审计照记，但不再触发整租户自动快照（低风险、可重做）。
- **任务球**：默认位置改为右下角、叠在 AI 助手按钮上方（原 top=160 会压住第一张 KPI）。
- **主题入口**：地图卡的第二套「夜间 / 白天」按钮删除，只保留顶栏一个入口。
- **计费收口（失败不扣费）**：新增 `TokenService.chargeAndRun`（前置检查 → 扣费 → 执行 → 失败退款），
  灯光问诊、方案生成、通用对话统一走它。无模型 Key 时问诊/对话直接 503 `LLM_KEY_MISSING`，
  **不再扣 60 / 3 个 token**；上游调用失败自动写一条 `REFUND` 流水，账本净额为 0。
  冒烟新增 5 条断言：无 Key 问诊余额与账本不变、无 `-60` 流水、成功对话只一条扣费、
  上游失败净额不变且有退款、探测端点带 `code`。
- **额度中心口径**：总额度只统计 `GRANT`，已用按「非 `GRANT` 流水合计取负」计算（退款冲抵消耗）。
  此前把 `REFUND` 当成发放、又不从已用里扣退款，导致总额度与已用各虚高一份退款额；
  修正后「发放 − 已用 = 余额」与账本、余额三方一致，流水表也能识别「失败退款」。
- **排障信息**：生产启动日志改为一行结构化自证（版本 / 环境 / Node / 监听地址 / 数据库主机与库名 /
  Key 来源 / 桌面模式 / 启动时间），不带账号密码；仅当环境变量没有 Key 时补一行说明，不打印路由清单。

#### WGS84 坐标与地图接口（后端）

- 迁移 `20261218140000_customer_house_location`：`CustomerHouse` 增 `longitude` / `latitude` /
  `locationSource` / `locationUpdatedAt` 四列与 `(tenantId, latitude, longitude)` 复合索引。
  **只加不改**，不回填、不清空既有数据。
- `PUT /api/customers/{customerId}/houses/{houseId}/location`：`coordinateSystem` 支持
  WGS84 / GCJ02 / BD09，服务端统一换算成 WGS84 再落库；经纬度越界返回 400，不静默落库。
- `DELETE /api/customers/{customerId}/houses/{houseId}/location`：四个位置字段一起置空，
  不留「有来源没坐标」的半截状态。
- `GET /api/map/customers`：返回有坐标的房屋（客户 / 电话 / 小区 / 地址 / 坐标 / 项目 / 阶段 /
  下一步）与 `located` / `unlocated` / `total`；`ownerId`、`stage` 两个筛选对计数与列表同时生效。
- `POST /api/map/customers/import`：逐行校验，单行失败只进 `failed` 明细、不影响其他行，
  单次上限 500 行。
- 坐标换算是纯函数（`apps/api/src/map/coordinates.ts`）：GCJ-02 → WGS84 用迭代逼近
  （30 轮、阈值 1e-12），往返误差 < 1e-9 度；境外不加偏。
- 权限沿用 `order:read` / `order:write`，不新增 action；跨租户写 / 清一律 404，与「不存在」同结果。

#### 数据来源与已知限制（使用前必读）

- 全国轮廓来自 **Natural Earth 1:50m `admin-0 countries`（公有领域 / public domain）**；
  十段线原始几何为 **OpenStreetMap relation 3939323（ODbL）**；城市瓦片数据
  © OpenStreetMap 贡献者（ODbL），样式来自 OpenFreeMap 开源项目（BSD-3-Clause）。
  署名已写入 [资产来源](docs/development/资产来源.md)、[NOTICE](NOTICE.md) 与
  [COMPLIANCE](COMPLIANCE.md)。
- **没有审图号，也不编造审图号**。全国视图是开源占位轮廓，不是标准地图，
  不能作为行政边界依据；南海诸岛逐岛礁几何与标准地图附图均未内置。
- **公开商用前必须换成持审图号的合规底图**（标准地图服务 / 含审图号的矢量底图）；
  标准地图服务的 WMTS 分支已在底图源抽象里实现，部署方填端点与 Key 即可切换。
- 城市级 3D 建筑覆盖度取决于 OSM 数据（上海 / 深圳 / 成都较全，北京 / 杭州 / 武汉一般）；
  要单体建筑需自托管 Protomaps z15+。
- 内网部署需放行 `tiles.openfreemap.org`，否则走本地示意底图降级路径。

#### 文档与门禁

- 能力数字对齐实现：README 与《Agent 接入指南》改为 **21 组 / 229 条 / 28 个破坏性操作**
  （由 smoke 的「文档数字与能力清单对账」断言逐条校验）。
- 能力清单「客户与项目」组补上 4 条新接口，`OP_PERMISSIONS` 同步登记
  （漂移门禁按真实路由逐条比对）。
- `check:brand` 白名单新增底图与数据署名所需域名：`openfreemap.org`、`tiles.openfreemap.org`、
  `openstreetmap.org`、`www.openstreetmap.org`；
  其余未登记域名仍按「改文档 / 改代码」处理，不加白名单。
- 合规底图走「部署方自填端点」：`VITE_STANDARD_MAP_WMTS_URL`（底图层）与
  `VITE_STANDARD_MAP_WMTS_LABEL_URL`（注记层，可选）由部署方按所购服务文档填写，
  代码与文档都不内置厂商域名；未配置时该档不启用，自动回退到开源底图。
- 同步文档：使用指南（看板与地图）、架构与实现说明（地图后端）、运维手册（升级前备份提醒 +
  地图数据源）、资产来源、NOTICE、COMPLIANCE。
- 底图源口径全站中性化：界面只出现「开源矢量底图 / 示意底图 / 标准地图服务」，
  商业地图服务不列厂商、也不留厂商域名；`check:brand` 白名单注释同步改写。
  `mapProviders.ts` 里只剩中性内部键 `standard`，仓库代码与文档都不含任何厂商域名。
- 冒烟新增 16 处断言：坐标写入、坐标系换算、越界 400、只读与跨租户、批量导入部分成功、
  导入落库来源、清空后不再出现在地图、清空坐标不打快照、本月客资按创建时间，
  以及标签布局 / 点客户切城市 / 补坐标服务端搜索 / 主题单入口 / 活动日志文案的静态守卫。

## [1.7.12] - 2026-12-18

### 收口：脱敏、文案自有化与门禁补强

只做清理与一致性，**不加新功能**：接口路由、数据模型与能力清单一行未改
（仍 225 条 / 21 组），前端只动文案、图片与窄屏样式。

- **文案自有化**：智能体市场里两处 localStorage 降级提示（收藏、启用开关）
  原先与一套第三方归档前端的措辞逐字相同（「浏览器未允许保存，……仅在本次浏览中有效」）。
  现按本项目语气重写：「这个浏览器没给本地存储权限，收藏只在当前这一页有效，关掉重开就没了」
  「……开关状态带不到下次打开，重开还得再拨一次」。原意保留，句子不再是套话。
- **品牌中性化**（代码 / 种子 / 测试 / 历史文档）：
  `apps/api/src/seed/seed.ts` 的脏数据注释里的具体产品名改为「来历不明的触屏音箱」；
  `docs/history` 三处（智能面板型号、无线版协议、老版本说明）改为中性描述，历史事实保留；
  `docs/history/迭代记录-1.2.1.md` 原有整节「从 <第三方项目> 学到的」逐条写着对方的实现细节 ——
  改为「横向比较得到的四条结论」，依据换成公开标准（ITU-R P.2040）与通用技术判断，
  不再出现第三方项目标识与「对方实现了什么」的叙述。
  `迭代记录-1.2.3.md` 的「已清掉」声明改为「定向排查，不等于穷举证明」。
- **知识库页面去公司名与组织路径**：界面与 `.env.example`、`knowledge-adapter.ts` 注释里的
  公司名、代码托管组织路径换成「知识库引擎 / 本地笔记库」。
  `provider` 键名（`weknora` / `obsidian`）属对接协议标识，**沿用不改** ——
  改了会让已部署实例的存量配置失效，属「清理」不该带来的破坏。
- **图片**：`apps/web/public/images/tools/` 下 **10 张**封面（问题反馈、定制智能体、设备点位、
  灯光点位、WiFi 热力图、彩平图、产品库、图文生图、区域出图、节日海报）虽为自制，
  但画了可读的界面文字、工单号与图纸标注，其中「问题反馈」那张最像他人应用截图。
  换成 **480×358 纯几何 PNG**（渐变底 + 半透明圆角块 + 圆点），文件只有
  `IHDR`/`IDAT`/`IEND` 三段 —— 像素与元数据都不含品牌、作者、版权、GPS。其余图片未动。
- **图标与站内标识对齐**：`apps/web/public/favicon.ico`（32×32）与
  `apps/desktop/build/icon.png`（512×512）此前还是另一套「紫底方形」图形，与
  `apps/web/public/brand/app-mark.svg` 的 S 标不是一套。本版按该 SVG 的几何参数重导两张位图，
  与侧栏、登录页、对话头像同一套标识；macOS 的 `.icns` 仍由打包机的 `make-icons.mjs` 生成，不入库。
- **资产来源清单**：新增 [资产来源清单](docs/development/资产来源.md)，
  46 个 tracked 资产（42 图 + 4 PDF）逐项列出路径、类型、来源、是否含可读文字、是否被引用；
  28 张项目内 AI 生成图补生成记录（工具链、统一约束、日期与提示词留档的已知缺口），
  4 个 PDF 标为项目内 Chrome 打印产物。核对结果：**孤儿 0、悬空引用 0**。
- **初始管理员口令收敛到单一来源**：原先前端主进程、容器种子、桌面种子 CLI、运行时自证脚本
  四处各写一份字面量；现在只在 `apps/api/src/seed/admin-defaults.ts` 定义一次，
  环境变量 `SEED_ADMIN_PHONE` / `SEED_ADMIN_PASSWORD` 优先，桌面端与自证脚本加载
  运行时里的编译产物取值，生产启动守卫改调同一个判据。桌面首启、`seed`、`verify:runtime`
  行为不变（取值仍是同一对示例值）。
- **`check:brand` 补强**（六类新判据，全部做了反向测试）：
  1. 品牌词表扩到 15 个英文词 + 14 个中文词，覆盖消费电子与智能家居生态名；
  2. 「学 / 学习 / 吸收 / 取自 + 品牌词」—— 只有动词没有品牌词不报；
  3. 第三方组织的代码托管路径（`<组织>/<仓库>` 形状，按已知组织名定点拦）；
  4. 第三方公司名组合（「公司名 + 动作」，没有「有限公司」后缀也能拦）；
  5. 文件名里的品牌词 —— 文件名用**独立边界**，横杠算分隔符（内容规则里横杠算词内字符，
     两套边界各管一处）；
  6. 图片与 PDF 的文本元数据（JPEG APP1/APP13、PNG `tEXt`/`iTXt`/`zTXt`、ICO 内嵌 PNG、
     PDF `/Author` 与 `/Copyright`）与二进制正文里的英文品牌词、本机路径。
  **边界按「不误伤」设计**：英文词卡词边界（技术工具名里恰好含某灯具品牌片段时不会误判）；
  「涂鸦」只在跟「生态 / 云 / 平台 / IoT / 智能」组合时按厂商名拦（否则会拦住
  「涂鸦选区」这个功能动作）；与常用词相邻的中文品牌词加前置排除
  （不把「交易」「贸易」「容易」这类正常词判成品牌）；开放标准
  （Zigbee / Matter / Thread / KNX / Modbus / BACnet / MQTT / ONVIF）、模型服务商与
  部署平台一律放行。
- **相容性与口径修正**：`COMPLIANCE.md` 的图片计数按 tracked 实际数对齐
  （`apps/web/public/images/` 38 张、全仓图片文件 42 个、品牌图形 4 个），
  并把「全部清理」这类无法证明的绝对话改成带范围的措辞（1.7.5 的条目同批修正）。
- **UI 一致性（按审计清单）**：不改任何接口契约，只动样式、布局与文案。
  - **窄屏抽屉与弹窗**：antd 的抽屉宽度是行内写死的（本项目有 520 / 680 / 720 / 880 / 1120 五档），
    手机不收缩会把整页撑出横向滚动；一条 `max-width` 规则治住 11 处抽屉与 7 处弹窗，桌面宽度不变。
  - **客户表手机端**：操作列在 <md 固定到右侧、`scroll.x` 由 1548 的定宽改 `max-content`；
    表格行内的链接按钮在粗指针下由 44px 降到 36px（行高从 161px 回到一屏三行以内），
    行外主按钮仍是 44px；首载改为骨架屏，不再先闪一下「暂无数据」。
  - **网络错误说人话**：`humanizeError` 在 message 分支前识别 `Failed to fetch` /
    `NetworkError` / `Load failed` → 「网络连接失败，请检查网络后重试」。
  - **页面归属**：报价 / 方案 / 点位三页顶部加「所属项目」标签（点一下回项目工作区）；
    从项目进入新建报价时，用 `GET /api/projects/:id` 预填项目名、客户名与客户电话（只补空位）。
  - **首页悬浮球**：默认位置由 136 下移到 160，旧默认值（136 / 84）在读取时丢弃 ——
    它此前压住标题行右侧「刷新」按钮的 29%。
  - **标题与字号**：方案页手写标题改走 `PageHeader`；首页标题 clamp 与 PageHeader 对齐
    （`clamp(24px, 1.8vw, 26px)`）；`12.5/11.5/13.5px` 收敛到 `12/13/14`；
    行内代码跟随正文字号（`code` 不再固定 85%）。
  - **间距与圆角**：卡片内边距由 8 种归一到 0/12/16/20 三档；表格圆角 10 → 12 与卡片同档。
  - **可点性**：粗指针下 `.ant-switch` 命中盒 44×26，复制 / 清空 / 密码可见图标 32×32。
  - **首页入口卡 hover**：内联 `border` 盖掉了 CSS 的 `border-color`，改用 `outline` 内描边。
  - **侧栏**：滚动区补 `minHeight: 0`（此前内容把它撑开，390 宽下「退出登录」要滚 725px）；
    移动端抽屉补关闭按钮；底部个人中心不再被压缩。
  - **窄屏表格**：产品库隐藏 6 个低频列并把产品名钉在左侧，审计日志隐藏「数据量 / 还原记录」，
    横向倍率由 5.03 / 3.0 倍降到约 1.6 / 1.4 倍。
  - **报价页两栏**：只在 ≥1200 并排；更窄时产品库收进可折叠面板、报价单独占主区
    （768 宽下此前要向下滚 1.5 屏才看得到报价单）。
- **文档**：新增 [协作与发布流程](docs/development/协作与发布流程.md)
  （多读一写、Agent 分工按文件边界、补丁转交四项信息、十道门禁、tag / Release 核对）；
  README、文档索引、架构说明、使用指南的版本头同步到 1.7.12。

### 参考归档复核

对归档侧（2026-12-18 复核）的增量做了一次逐项比对，结论只作参考，本版**未据此新增任何功能**：

- 归档侧新增 12 条路由（项目报价 6：列表 / 创建 / 详情 / 刷新 / 确认 / 导出；报价 CSV 1；
  销售负责人 1；客户分享 4；地图字体代理 1），页面 / 权限 / 表结构未变。
- 本项目已有的部分：项目报价版本冻结、公开分享与确认、5 类交付记录（覆盖或更强）；
  客户分享活动统计与销售负责人转交乐观锁属部分吸收，留作后续评估；
  地图字体代理、第二客户端、库存与经营财务**明确不采纳**。
- 归档侧的代码 / 图片 / 字体 / 图标 / 瓦片 / 商品目录 / 个人信息在本仓库 **0 命中**，
  无新增集成项。

### 验证口径

- 门禁按 CI 同序实跑：`typecheck` → `check:docs` → `check:brand` → `check:release-signing`
  → `check:templates`（146 PASS / 0 FAIL）→ `check:pptx`（6 项）→ `check:plan-html`
  （29 PASS / 0 FAIL）→ `build`（api / web / desktop 三包）→ `smoke` → `check:backup`（21 项），
  其中 `smoke` 为 **1169 / 1170**。
- **唯一未通过的一条是环境限制，不是代码问题**：`空库 migrate deploy 一次跑通` 需要
  pgvector 扩展，而本机验证库用的是内嵌 PostgreSQL 18（不带该扩展）；
  CI 用 `pgvector/pgvector:pg18` 镜像，该条按其设计成立。
  其余迁移全部真实执行（含 `prisma migrate deploy` 与种子），断言逐条跑过。
- `check:brand` 的每条新规则都做了反向测试：写入命中样例 → 精确报错 → 撤掉后恢复全绿；
  同时验证阴性样例不被误伤（`涂鸦选区`、`交易来源`、`pdftoppm`、
  `参考 Prisma 文档`、`参考 Matter 规范`、`Zigbee` / `Thread` / `KNX` / `Modbus`）。
- 桌面端：`tsc -p tsconfig.json` 通过；`dist/src/seed/admin-defaults.js` 随构建产出，
  主进程用动态 `import()` 加载该产物（编译后仍是 `import()`，CJS 下可用）。
- 图片：10 张新封面均为 480×358，PNG 只含 `IHDR` / `IDAT` / `IEND` 三段（逐文件核对过段名）；
  `favicon.ico` 32×32、`icon.png` 512×512 由 `app-mark.svg` 的几何重导，逐张目视确认 S 标与内描边一致。

## [1.7.11] - 2026-12-18

### 最终验收 B1 / M1 最小修复

只修 1.7.10 最终验收留下的两处问题，**后端与能力清单不变**（仍 225 条 / 21 组）。

- **B1 文档版本头**：`README.md`、`docs/README.md`、`docs/development/架构与实现说明.md`、
  `docs/usage/使用指南.md` 的当前版本 / 适用版本统一到 1.7.11，更新日期 2026-12-18；
  `docs/usage/Agent接入指南.md` 补「适用版本：1.7.11」。
- **M1 行内接单入口**：客户列表行的操作列新增「去接单建档」，
  带姓名 / 手机 / 小区 / 地址预填到 `/order`（与详情抽屉入口同一套参数，
  列表行没有地址时先读一次客户详情再跳）；详情抽屉入口保留。
  操作列在 390 宽下随表格内部横向滚动，不产生整页横向溢出。
- VERSION 与四处 `package.json` = 1.7.11。

### 验证口径

- 行内「去接单建档」实测：列表行点击后进入 `/order`，姓名 / 手机 / 小区 / 地址均已预填。
- 1440 / 1024 / 390 宽度与明暗主题下整页横向溢出为 0；控制台错误 0，非预期 4xx/5xx 为 0。
- 门禁：typecheck → check:docs → check:brand → check:templates → check:pptx → check:plan-html →
  check:release-signing → build → smoke → check:backup 全绿；冒烟 **1170/1170**（后端零改动）。

## [1.7.10] - 2026-12-18

### 客户 / 房屋 / 项目写入口接入界面与接单联动

1.7.9 补齐了后端写接口，但客户页仍只有「看」和一条指向接单页的链接 —— 门店要在界面上
建客户、登记房屋、开项目，只能绕去接口。这一版把这些写入口接到界面，并把接单与项目链接起来。
**后端 schema、路由与权限点一行未改**（仍是 225 条 / 21 组能力），本版只加前端页面与文档。

- **客户页可写**：页头「新建客户」抽屉（姓名 / 手机号 / 城市 / 小区 / 地址 / 备注，
  可勾选「同时登记第一套房」并填小区 / 楼栋房号 / 面积 / 户型）；
  行内与详情抽屉提供「编辑 / 加房屋 / 改房屋 / 建项目」。建完客户直接打开详情，
  建完项目直接进项目工作区。
- **手机号重复 409 有出路**：抽屉内给中文提示与「搜索已有客户」按钮（按号码筛选，
  唯一命中直接打开详情），不静默覆盖原档案；项目重名 409 提示换名称，不自动加后缀。
- **只读成员不报错**：写按钮只在 `order:write` 下渲染。viewer 能正常搜索、看房屋与项目，
  看不到新建 / 编辑入口，也不会出现「页面能进、一保存就 403」。
- **接单联动**：客户列表行与详情抽屉的「去接单建档」把姓名 / 手机 / 小区 / 地址预填到 `/order`
  并自动弹出表单；保存后优先使用响应里的 `customerId` / `projectId`，展示「打开客户」与
  「进入项目工作区」。重复手机号 409 时按号码查已有客户，唯一命中直接打开详情。
- **项目工作区**：补「项目类型」一栏；页头新增「新建报价 / 生成方案 / 点位布局」，
  分别带 `projectId` 跳到 `/quote`、`/plan`、`/device-layout`；没有项目时提供「创建项目」，
  新增 `/projects/new`（可带 `?customerId=` 预选客户，只有一套房时默认选中）。
- **下游透传**：`QuoteStudio` 建单带 `projectId`（显式优先于按接单推导）；`PlanStudio` 生成方案带
  `projectId`；`DeviceLayout` 建 / 改图纸带 `projectId`。三处都是「有就带、没有保持原行为」。
- **错误文案**：`humanizeError` 补 `CUSTOMER_PHONE_EXISTS` / `CUSTOMER_HOUSE_NOT_FOUND` /
  `PROJECT_NAME_EXISTS` 与 409 兜底，界面不再出现英文错误码。
- **文档**：README、架构说明、使用指南补「建档与接单联动」的界面路径。

### 验证口径

- 真机走查（本地 API + PostgreSQL 18，Chrome 通过 CDP 固定视口）：
  管理员建客户（含房屋）→ 重复手机号 409 → 搜索已有客户 → 建项目 → 项目工作区看到类型 / 客户 / 房屋 →
  三个入口带 `projectId` → 从客户详情「去接单建档」预填 → 保存后展示客户与项目 → 进入项目工作区；
  viewer 只读无写按钮；1440 / 1024 / 390 宽度与明暗两套主题下整页横向溢出均为 0。
  控制台错误 0（仅一条预期内的 409 资源日志），非预期 4xx/5xx 为 0。
  截图与逐条结果见 `artifacts/1.7.10/`（本机验收证据，不入库）。
- 门禁：typecheck → check:docs → check:brand → check:templates → check:pptx → check:plan-html →
  check:release-signing → build → smoke → check:backup 全绿；冒烟 **1170/1170**（后端零改动，与 1.7.9 同数）。

## [1.7.9] - 2026-12-18

### 客户 / 房屋 / 项目写入口与接单自动建档

1.7.4 只做了读模型：`/customers` 页**能看不能建**，`POST /api/orders` 也只落一张孤立的线索单。
这一版把「客户 → 房屋 → 项目」的写入路径补齐，并把接单与项目链在同一条数据链上。

- **新增 5 个写接口**（均要 `order:write`，读仍 `order:read`，跨租户 404、viewer 写 403）：
  - `POST /api/customers`：姓名 + 手机号必填，可选 `house` 同事务建一套房屋；返回整行（含房屋）
  - `PATCH /api/customers/{id}`：姓名 / 手机 / 小区 / 地址 / 城市 / 备注，`revision` +1
  - `POST /api/customers/{id}/houses`、`PATCH /api/customers/{id}/houses/{houseId}`
  - `POST /api/projects`：客户必填、房屋可选、`type` 自由文本（住宅 / 别墅 / 商业…），返回整行
- **手机号在本租户内唯一**：`Customer` 加 `@@unique([tenantId, phone])`（迁移
  `20261218120000_customer_project_write`，同组列的普通索引同时删掉——唯一索引已覆盖该查询）。
  重复返回 **409 `CUSTOMER_PHONE_EXISTS`**，不静默覆盖已有档案。预查只为更早的 409，
  真正的并发兜底是唯一索引（先查后插在并发下会双双查空，AGENTS 第 33 条）。
- **项目重名**：同一客户 + 同一房屋下重名返回 **409 `PROJECT_NAME_EXISTS`**。
  这一档是应用层判重：房屋为空时 `customerHouseId IS NULL`，而 Postgres 唯一约束认为两个
  NULL 互不相等，数据库拦不住这一格；并发下同名请求仍可能各建一条（内容完全相同）。
- **接单联动**（`POST /api/orders`）：带手机号时按 `tenantId + phone` 找客户，没有就建、有就复用；
  再复用/新建房屋与项目，把 `OrderRequest.customerId` 写回，并在响应里给出 **`projectId`**（新增字段，只加不改）。
  已存在的客户**一个字段都不改**（姓名 / 地址以档案为准，订单自己保留快照）。
  同一客户为同一套房重复接单，进的是同一个「由接单建出来的」项目（`Project.orderId` 非空），
  手工建的项目不会被接单接管。客户建档放在订单事务**之外**：唯一冲突会让整条 Postgres 事务
  进入 aborted 状态，在事务里撞了再查只会继续报错。
- **下游一并挂到同一项目**：`Quote.projectId`（建报价带 `orderId` 时推导，或显式传 `projectId`，
  显式优先）、`PlanProject.projectId`（接单推进到「方案匹配」带 `planId` 时补挂；建方案也可显式传）、
  `FloorplanLayout.projectId`（点位图建 / 改时显式传，归属按租户校验）。四处都是新增可选字段。
- **审计**：不手写 —— 写接口走现有 `AuditInterceptor` 全量审计（POST/PATCH 自动记录）。
- **能力清单**：新增 5 条，220 条 / 21 组 → **225 条 / 21 组**，破坏性操作仍 27 个；
  README 与《Agent 接入指南》的条数同步。

### 验证口径

- 冒烟新增 21 条断言：建客户（含房屋）→ 加房屋 → 改房屋 → 建项目 → 重号 409 → 重名 409 →
  串房屋 404 → 接单自动建档 → 同号复用（不覆盖档案）→ 报价 / 方案 / 点位图挂同一项目 →
  项目工作区读到新客户与产物 → 跨租户 404 → viewer 读 200 / 写 403。实测 **1170/1170**。
- 迁移在**空库**上 `migrate deploy` 一次跑通（冒烟内已有该断言），并核对
  `migrate diff` 只有本批两处结构变化（`Project.type` 列、手机号唯一索引）；
  仓库里另有两条历史漂移（`OrderRequest_tenantId_journeyStage_idx`、幂等表索引名），
  本批**刻意不带**，见任务报告。

---

## [1.7.8] - 2026-12-18

### 只读成员权限补齐

- seed 里 viewer（只读成员）从 `knowledge:read` + `cs:write` 扩到
  `order:read` / `quote:read` / `content:read` / `knowledge:read` / `cs:write`，
  角色说明改为「只读成员：可查看客户/项目/报价/方案/产品/知识库，不能新建或修改」。
  此前只读账号登录后客户、项目、报价、方案、产品五个主板块全是 403，
  「只读」实际等于「什么都看不到」。
- **为什么不是 `plan:read` / `product:read`**：这两个 action 在权限全集里不存在 ——
  方案路由用 `content:read`（`plans.controller.ts`），产品库用 `quote:read`
  （`layout.controller.ts`）。seed 对未登记的 action 走 `.filter(Boolean)` 静默丢弃，
  写进去既不生效也不报错。要真的「能读方案 / 能读产品」，只能给这两个真实的读权限。
- 仍不给 `team:*` / `audit:*` / `model:*` / `admin:*`：只读成员读不到
  `/api/team/members`、`/api/agent/audit`、`/api/admin/model-config`；写操作仍全部 403。
- 冒烟补两条断言：五条只读端点全 200（`/api/customers`、`/api/projects/:id`、
  `/api/projects/:id/quotes`、`/api/plans`、`/api/products`），三条管理端点全 403。
  原先依赖「viewer 没有 order:read」的 4 条断言（成员简表门槛、角色降级、MCP 清单抽查、
  概览区块、交付记录）改成用最小权限自定义岗位或改判「能读不能写」——
  门槛降低不等于拆掉，判据不能靠 viewer 恰好没权限。

### 技术栈（补丁 / 次版本）

- **已升**：Vite 8.4.2 → 8.4.4、react-router-dom 7.18.7 → 7.18.8、
  `@nestjs/common|core|platform-express` 12.6.3 → 12.7.2；
  部署镜像 `node:24.22.0-alpine` → `24.24.0-alpine`（24.x 最新补丁，官方镜像 tag 已核对）。
  `pnpm-lock.yaml` 同步，`pnpm install --frozen-lockfile` 通过（含供应链策略校验）。
- **未升（回退，附证据）**：Electron 45.8.1、lucide 1.94.0、TypeScript 7.1.2。
  三者发布时间均未满仓库 `minimumReleaseAge: 1440`（24 小时）窗口：
  Electron 45.8.1 为 2026-12-17T04:34Z、lucide 1.94.0 为 06:09Z、
  TypeScript 7.1.2 为 21:07Z（cutoff 2026-12-17T01:28Z）。带着它们提交，
  `pnpm install --frozen-lockfile` 直接 `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`（24 条），
  CI 门禁 job 第一步就红。TypeScript 7.1.2 的 `tsc --noEmit` 与 `vite build`
  已实测通过，窗口过后（2026-12-18T21:07Z）可原样升级；
  Electron / lucide 分别在 2026-12-18T04:34Z / 06:09Z 后可升。
- **不动**：Prisma 8 RC、PostgreSQL 19、pnpm 12 —— 跨大版本升级需单独一轮验证。

### 类型与清理

- 清掉 5 处 TS6133（`noUnusedLocals`）：`PlanSlide.tsx` 的 `PointCard.strong` 与
  `NeedsSlide.index`、`planPptx.ts` 的 `needsSlide.i` 与 `deliverySlide.pptx`、
  `ImageCanvas.tsx` 的 `pollJob.turnId`。都是声明后从未使用的参数，连同调用点一起删；
  没有新增 `any`，也没有加禁用注释。
- **版本与文档**：VERSION 与四处 package.json = 1.7.8；`docs/README.md` 当前版本
  1.7.6 → 1.7.8；《架构与实现说明》适用版本改为 1.7.8、更新日期 2026-12-18、
  版本锁定表同步；README 能力数保持 220 条 / 21 组。
- **内网示例脱敏**：`CHANGELOG.md` 与 `docs/history/迭代记录-1.0.4.md` 里的
  `10.0.0.5:60988` 改为文档保留地址 `192.0.2.10:60988`（RFC 5737），
  `work.example.com` 改为 RFC 2606 保留域名 `example.com`；只替换占位地址，历史结论与数字不动。
  《桌面打包方案》里出现的是 `10.0.0.0/8` 私网网段（不是某个具体主机），保持不变。

### 验证口径

- 与 CI 同序跑完十道门禁：typecheck → check:docs → check:brand → check:templates
  → check:pptx → check:plan-html → check:release-signing → build → smoke → check:backup。
- 冒烟实测 **1149/1149**（本机 PostgreSQL + pgvector，Node 24.24.0）。

## [1.7.7] - 2026-12-18

### 交付链最小闭环（后端）

- **数据模型**：新增 5 类交付记录 —— 水电点位、采购行、执行任务、验收记录、售后工单。
  全部带 `tenantId` / `projectId`、`createdAt` / `updatedAt` 与 `[tenantId, projectId]` 复合索引，
  外键挂在 `Project` 上（项目删除时级联清理）。迁移 `20261218100000_delivery_chain_core`
  只加表与索引，不删列、不改现有列类型、不回填历史数据；空库 `prisma migrate deploy` 一次跑通。
- **接口**：五组资源都挂在 `/api/projects/{id}/...` 下，提供列表 / 创建 / 更新：
  `/coordination-points`、`/purchase-lines`、`/execution-tasks`、`/acceptances`、`/aftersale-tickets`。
  读复用 `order:read`、写复用 `order:write`；所有查询带 `tenantId`，跨租户 404；
  列表统一 `limit + offset`（默认 20，上限 100），状态白名单外的值 400；不提供物理删除，状态关闭即可。
- **11 节点准入**：水电交底、采购、安装、调试、验收、售后不再硬编码 `valid=false`，
  改为按真实记录计算 —— 至少 1 个已确认点位；采购行全部到货/取消；同类执行任务全部完成；
  最新一条验收结论为通过；没有未关闭售后工单。`stage` 仍是第一个不通过节点的下标，
  `completed` 是通过数。判据与接口口径写在《架构与实现说明》。
- **联动**：能力清单 205 → 220 条（仍 21 组），新增记录写入 `OP_PERMISSIONS`；
  备份清单纳入 5 张新表（排在 `project` 之后，按外键依赖）；README 与《Agent 接入指南》同步数字。

### 交付链工作区（前端）

- **项目工作区新增「交付」页**：11 个节点的 `valid / reason` 与下一步逐条列出，
  保留上方 8 段「项目阶段条」不动 —— 阶段条走交付旅程，节点看真实记录，
  两套枚举不合并，也不把 11 个节点硬塞回 8 段。概览页只留通过数与下一步摘要，
  详细清单在「交付」页。
- **五类记录可写**：水电点位 / 采购 / 安装调试 / 验收 / 售后各自一个分区，
  列表走 `limit + offset` 分页（一页 10 条），状态筛选与后端白名单一致；
  新建 / 编辑走抽屉，字段校验与后端 zod 规则对齐（金额按元输入、提交换算整数分）。
  写入口按 `order:write` 显隐，只读成员能看不能改。
- **状态只用中性 Tag**：交付进展不借用成功 / 警告 / 错误语义色；空态 / 错误态复用
  `EmptyState` / `ErrorState`。宽屏表格只在卡片内横滑，小于 `md` 换成卡片列表。
- **ProductCenter 收尾**：一级 / 二级 / 设计返利标签去掉 blue / geekblue / purple，
  经销价不再用 success 绿，「我的 / 自定义」与分类图标统一为中性描边与墨色；
  品类颜色只保留给点位图标记。分类删除按钮补 `aria-label` / `title`。
- **触控目标补齐**：`styles.css` 此前只写了 `min-height: 44px`，图标按钮宽度仍是 27–36px。
  现在粗指针下顶栏「打开侧栏 / 搜索页面与功能 / 返回上一页」、分页数字与上一页 / 下一页、
  模型方案删除按钮实测 **44×44**（桌面 32×32）；表格展开按钮 32×32；
  18px 复选框本体无法无损放大，命中区按 **≥24px 最小目标**，不再宣称全站一律 44px。
  分页的选择器必须带 `.ant-pagination` 前缀 —— antd 的后代选择器优先级更高，
  单类名 `min-width` 会被它的 27px 顶掉（实测踩到）。
- **文档口径修正**：`categoryIconSvg` 仍被 `productIconSvg` / `categoryIconDataUrl` 内部调用，
  不是零引用导出，**未删除**；1.7.6 清理的是 `LEGACY_CATEGORY_ALIAS` 与未使用的 import。
- **A4 复打证据**：`docs/history/evidence-1.7.6/` 记录短单与 30 行长单的复打结论
  （594.96 × 841.92 pt，即 A4 纵向；短单 1 页 3 行，长单 2 页、行号 01–30 无缺失、
  表头每页重复、无打印工具条文字）。PDF 本体不入库（1.7.19 清出），目录里保留结论与复现命令。

### 验证口径

- 与 CI 同序跑完：`typecheck → check:docs → check:brand → check:templates → check:pptx
  → check:plan-html → check:release-signing → build → smoke → check:backup`。
- 冒烟新增（后端）：五组记录的创建 / 列表 / 更新、跨租户 404、viewer 403、
  只读岗位能读不能写、gate 从 false 翻到 true、临时空库全量迁移、备份清单包含新表；
  全部不依赖外网，本版实测 **1148/1148**。
- 前端走查（本机 Chromium + CDP，连真实 API）：1440×900 / 1024×768 / 390×844 / 844×390
  明暗两套；5 类记录各完成一次新建 + 编辑 + 状态变更，6 个交付节点由 false 翻 true
  （`completed` 7/11，其余 4 个上游节点需要方案 / 报价 / 点位数据，走查项目未造这些数据）。
  全程 **0 console error、0 接口 4xx/5xx**，四个视口 `scrollWidth === innerWidth`；
  390 粗指针下顶栏三个图标按钮、分页、方案删除按钮实测 44×44。
- 已知边界：本版本不提供交付记录的删除（状态关闭即可），也不做采购金额汇总与库存联动。

## [1.7.6] - 2026-12-17

### 视觉与交互（全站黑白体系）

- **设计系统重做**：浅色白底黑字、深色黑底白字；容器只用 1px 描边与轻微阴影分层，
  去掉大面积渐变、彩色卡片与装饰性色块。全站只保留一个克制的靛蓝强调色，
  用于主操作、链接、选中态与键盘焦点。颜色、圆角、间距、字号、阴影统一收口到
  `theme/tokens.ts` 与 `ThemeProvider`，页面不再写死颜色绕过 token。
- **页面骨架统一**：页头统一为「标题 + 一句说明 + 主操作」，正文、空态 / 错误态 / 加载态、
  表格、表单、弹窗、抽屉的间距与圆角由同一套 token 驱动；共享组件 `PageHeader`、
  `EmptyState`、`ErrorState`、`AsyncState` 同步换用新体系，同类页面不再各写一套。
- **首页减负**：删掉与侧栏重复的「更多板块」卡片墙、能力标签条与品牌光晕背景；
  首屏只留真实指标、对话输入、最近方案 / 报价与待办。两张主入口卡改为中性图标块，
  悬停只描一条强调色边。
- **导航与登录**：侧栏收窄到 264px，顶栏「使用指引」「开源说明」改为中性按钮；
  登录页左侧品牌区固定墨黑底，品牌标识改为黑白路径（墨黑方块 + 白色 S、白方块 + 黑色 S），
  不再使用品牌渐变。
- **动效与可访问性**：过渡统一到 120–180ms，`prefers-reduced-motion` 下关闭动画与位移；
  自定义可点卡片补 `:focus-visible` 焦点环；粗指针设备上主要操作（按钮 / 分段控件 / 侧栏菜单）
  不小于 44px，18px 复选框等无法无损放大的控件按 ≥24px 最小目标
  （1.7.7 复验时补齐了图标按钮与分页的宽度）；
  表格容器限制在页面内横向滚动。

### 修复与收尾（1.7.5 复验遗留）

- `QuoteStudio`、`Customers`、`ProjectWorkspace` 的时间显示全部改走 `formatTime`，
  按本地时区输出，不再出现「UTC 14:47 / 本地 22:47」混显。
- 删除零引用 `LEGACY_CATEGORY_ALIAS`、`ProductCenter` 未使用的图标 import、
  `Feedback` 与 `ImageCanvas` 的未使用局部变量；`apps/web/tsconfig.json` 开启
  `noUnusedLocals`，类型检查零告警。
- 冒烟里「品牌抓取失败时错误信息是中文且给出下一步指引」改为本地可控站点注入，
  不再依赖真实外网；离线与 CI 都能稳定跑完全部断言。

### 构建体积

- `antd` chunk 仍约 1.53 MB（gzip 478 kB）。这一版不为了数字拆坏缓存：
  现有 `manualChunks` 按「框架 / 组件库 / 扩展库」分组，组件库只随依赖升级变化，
  应用代码改动不会让 1.5 MB 的 chunk 失效。若后续继续拆分，建议把 `@ant-design/icons`
  单独成 chunk（约几十 kB）或按页面动态引入重型组件（表格筛选、上传、富文本），
  而不是把 `rc-*` 从 antd 里剥开 —— 那会让同一批依赖的缓存生命周期错位，
  首屏总字节不变、请求数增加。取舍与实测数字见
  [架构与实现说明](docs/development/架构与实现说明.md#6-uiux-方案)。

### 验证口径

- 与 CI 同序跑完：`typecheck → check:docs → check:brand → check:templates → check:pptx
  → check:plan-html → check:release-signing → build → smoke → check:backup`。
- 冒烟全量断言通过（含品牌抓取离线用例、客户 / 项目只读接口、报价与方案隔离）；
  短单 / 长单 A4 打印在改样式后复验：只输出 A4 纸面、长单按行分页、无工具条与侧栏。
- 本版不改数据库 schema、不新增第三方 UI 库、不改能力清单（205 条 / 21 组）。

## [1.7.5] - 2026-12-17

### 修复（阻断项）

- **A4 报价单打印 / 导出 PDF**：此前全局 `@page` 固定 16:9，且具名页面挂在
  `position: fixed` 的弹窗容器里，Chrome 不采用具名页 —— 30 行长单只输出前 14 行、
  仍是一页，PDF 里还带着「打印 / 导出 PDF / 关闭」工具条。
  现在打印默认 A4 纵向（210×297mm），报价单改走 body 下的独立打印 portal
  （脱离 fixed 弹窗）；表头每页重复、行内不拆分，短单 1 页、长单按行分页，
  应用外壳 / 遮罩 / 侧栏 / 工具条全部不进 PDF。方案打印视图改用具名页面保留 16:9。
- **品牌与合规**：删除已入库的第三方对标研究文档（含第三方项目名与外链），
  并把本版**能核对到的**代码注释、文案、示例数据与历史文档里的第三方生态品牌名
  改为通用描述（如「主流生态」）—— 这是按关键词与人工抽读两道手段查的，
  **不构成穷举证明**，后续版本继续按同一口径收口；
  `check:brand` 增补借鉴动词判据、受控品牌词表与 JPEG 元数据（作者 / 版权 / 署名）检查，
  反向样例可精确命中。4 张带生成工具署名元数据的配图已移除 EXIF / XMP / IPTC，
  像素内容未改动。
- **许可与交付件**：根 `package.json` 描述改为与 AGPL-3.0-or-later 一致；
  桌面安装包、API 镜像与 Web 镜像随附 `LICENSE`、`NOTICE.md` 与
  `COPYRIGHT-PostgreSQL.txt`（内嵌 PostgreSQL 的版权声明）。

### 修复（正确性与死代码）

- 客户版文案净化补上「无 / 没有 / 不含」否定保护，与需求预检同一口径：
  「本页无待办事项，全部内容已确认」不再被误删。
- 清理未使用 import 与零引用导出（页面标题查询、品牌阴影常量、密钥编码封装、
  报价租户条件及四个类型别名）；报价取产品的租户条件收回 `PlansService` 单一私有方法，
  两处内联条件不再各写一遍。
- 删除主布局里注释掉的计费说明 JSX 与随之失效的常量；PPTX 导出的 7 条
  `console.info` 改为仅开发构建输出的受控日志，生产环境不再打印客户方案标题。
- 时间与金额格式化、HTML 转义合并为单一实现并替换各页调用，输出格式不变。
- `App.tsx` 34 个页面改为 `React.lazy` + `Suspense` 路由分割：首屏 index chunk
  由 1176.02 kB（gzip 375.66 kB）降到 74.80 kB（gzip 28.02 kB），
  `pptxgenjs` 与 `jszip` 随方案工作台按需加载（469.31 kB 独立 chunk）。
- 三个未接线测试脚本接入 npm：`pnpm test:ops` 依次跑存储治理、保留期、恢复事务
  （恢复事务覆盖 smoke 没有的 replace 模式）。接线时一并修掉两处失效断言：
  保留期用写死的旧日期判断「近期」（实际已过期）、恢复事务仍按旧签名传入操作者。

### 修复（响应式与文案）

- `/image` 预览区去掉写死的 360px 最小宽度，360×800 下横向不再溢出。
- 粗指针设备的分段控件轨道、选项与标签统一抬到 44px，桌面密度不变。
- 工作台动态里 `POST /api/quotes/preview` 显示为「预览报价」，不再误写成「新建报价」。
- 体验场景上限改为跟随可选场景数（当前 10 个），计数与数据一致，不再写死 12。
- README、Agent 接入指南与 CHANGELOG 的能力数统一为 **205 条 / 21 组**；
  本轮没有新增或删除能力路由，清单与真实路由的逐条比对仍由冒烟守护。

## [1.7.4] - 2026-12-17

### 新增

- **客户 / 房屋 / 项目主数据（只读，后端 P0）**：新增 `Customer`、`CustomerHouse`、
  `Project` 三张表，并给 `OrderRequest.customerId`、`Quote.projectId`、
  `PlanProject.projectId`、`FloorplanLayout.projectId` 加**可空外键**（历史数据一条不回填，
  老单 / 老方案 / 老图纸照旧可读）。新表一律带 `tenantId` 与 `[tenantId, ...]` 复合索引。
- **五个只读接口**（全部按租户隔离，跨租户一律 404）：
  - `GET /api/customers`：客户目录，`limit + offset` 分页，`q` 同时匹配姓名 / 手机号 / 小区，
    每条带房屋与项目摘要
  - `GET /api/customers/{id}`：客户详情（结构化档案 JSON + 房屋 + 项目摘要，含报价与方案数量）
  - `GET /api/projects/{id}`：项目详情（客户 / 房屋 / 阶段 / 下一步）
  - `GET /api/projects/{id}/completion-status`：**11 个节点的 `valid` 与 `reason`**
  - `GET /api/projects/{id}/quotes`：项目级报价聚合（`current / latest / consistency`）
- **权限只映射到现有 action**（不新增权限点）：客户与项目用 `order:read`，
  报价聚合用 `quote:read`。`order:read` 能读客户与阶段准入、读不了报价聚合；
  只读成员（无 `order:read`）直接 403。
- **阶段准入是纯函数，不建 gate 表**：`apps/api/src/projects/project-gates.ts` 用现有数据
  （档案 / 方案页数 / 点位 / 报价状态 / `OrderRequest.journeyStage` / 客户报价回执）算出
  11 个节点的 `valid/reason`；`stage` 取「第一个不通过节点的下标」而不是通过数。
  水电交底 / 采购 / 安装 / 调试 / 售后本版本没有数据源，**如实返回 false 并写明未采集**，
  不默认放行。理由与判据表见 [架构与实现说明](docs/development/架构与实现说明.md#5-数据模型)。
- 能力清单（`GET /api/agent/manifest`）新增「客户与项目」一组：**205 条操作 / 21 个分组**
  （README 与《Agent接入指南》的数字同步）。

### 前端（1.7.4 设计整合）

- **设计令牌与双主题**：`tokens.ts` 新增圆角阶梯（卡片 14 / 按钮 9 / 输入 8）、8px 间距与
  等宽数字类名；`ThemeProvider` 把圆角落到 Card / Button / Input / Select，浅色白底墨黑、
  深色近黑底白字，靛蓝强调色保持不变。浅 / 深 / 跟随三态仍由顶栏与用户菜单切换。
- **`ProjectStageBar`（8 段）**：接单、邀约、到店、方案、成交、工程、验收、售后一段一按钮，
  当前段高亮、可点击跳转；跨 `OrderStudio` / `QuoteStudio` / `PlanStudio` / `DeviceLayout`
  常驻，`orderId` 跟着链接走。`md` 以下折叠为「当前段 + 下拉」，不再硬塞 8 个标签。
- **`QuoteDocument`（A4 报价单）**：设备清单按房间分组，含付款方式（50% / 40% / 10%）、
  质保、有效期与客户/门店签章位；「打印 / 导出 PDF」只输出这张 A4 纸，应用外壳与弹窗遮罩
  不进 PDF。数据来自现有 `QuoteDetail` / 试算结果，未改数据结构，也未新建版本表。
- **`TriStateMatrix`（需求三态）**：9 类系统一行一个「要 / 不要 / 没聊」分段控件，
  应用区域与具体配置收进「展开填写」；体验场景改为可多选 chips，显示 `n/12` 计数，
  原生 checkbox 支持键盘操作。接单弹窗不再逐行摆 4 个控件。
- **统一空态 / 错误态**：新增 `EmptyState`（说明 + 主动作 + 次动作）与 `ErrorState`
  （原因 + 重试 + 返回），`AsyncState` 复用同一套；`humanizeError` 把后端 code 与 HTTP 状态
  转成中文，界面不再出现 `PROJECT_NOT_FOUND` 这类英文错误码。
- **客户与项目工作区**：新增 `/customers`（分页 + 关键字，展开看房屋与项目）与
  `/projects/:id`（概览 / 需求 / 报价三块，接 `GET /api/projects/:id`、
  `/completion-status`、`/quotes`、`/api/customers/:id` 四个只读接口）。
  不新增权限点，沿用 `order:read` / `quote:read`；侧栏入口「客户与项目」按现有权限显隐。
- **密度与响应式**：金额、数量、进度统一 `tabular-nums`；仅在 `pointer: coarse` 下把控件
  提升到 ≥44px，桌面保持 antd 默认 32px；窄屏顶栏收起主题分段控件（用户菜单仍可切换），
  侧栏 ≤lg 转 Drawer，表格在卡片内横向滚动而非撑破整页。

### 变更

- `admin/backup.controller.ts` 的备份表清单纳入 `customer / customerHouse / project`，
  并**按外键依赖重排顺序**（写回父表在前、清空子表在前）：客户先于接单、
  房屋与接单先于项目、项目先于方案 / 图纸 / 报价。顺序错不会报错，
  只会表现为恢复时成批的行外键冲突 —— 也就是「备份看着成功、项目和报价没回来」。
- 迁移 `20261217123623_customer_project_core` **只含本批改动**：不含 `schema.prisma`
  与既有库之间的两处命名漂移修正（`OrderRequest_tenantId_journeyStage_idx` 的删索引、
  `idempotency_tenant_key` 的重命名），避免为了对齐命名去动历史对象。

### 验证口径

- 冒烟新增断言：客户目录分页与关键字、客户详情摘要、项目详情阶段与下一步、
  11 节点 `valid/reason`（含「缺联系方式」「还没有方案」「未关联接单」三类原因）、
  报价聚合三种 `consistency`（`synced` / `draft_ahead` / `empty`）、
  四条跨租户 404、两条权限边界（403）、以及**迁移可重复执行**
  （第二次 `migrate deploy` 无待应用项、库里无 failed 迁移）

## [1.7.3] - 2026-12-16

### 修复

- **任务球压住「新对话」**：1.7.2 把球挪到 `top=84` 后又撞上对话页标题右侧的「新对话」
  （1440 重叠 54%、390 重叠 33%，按钮中心被球截获）。改为**页面感知默认位置**：
  - 首页 / 对话页：`top=136`、右距 24（标题行底边约 104，球在标题行以下）
  - 其他页面：回到原来的右下角默认（不压输入卡）
  - `loadPos`、resize、渲染三处夹取全部保留；1.7.1 写进 localStorage 的旧默认 `y=84`
    在读取时丢弃并回落到新默认 —— 否则没拖过球的老用户升级后仍被压住
- 账号首次打开时若球已被拖到别处，仍按用户自己保存的位置显示（只在旧默认值时迁移）

### 清理

- 校正文档里的技术栈版本口径（只改文档，不动代码）：
  `docs/development/架构与实现说明.md` 的版本表改为「仓库使用版本 / 官方最新稳定」两列，
  按 `package.json`、lockfile 与 registry `dist-tags` 实查重写（原表把 TypeScript 写成
  「7.x 暂不采用」、NestJS 12.1.3、antd 6.6.6、Vite 8.3.4、Electron 44.9.0、
  electron-builder 26.17.0 均已过期）；`AGENTS.md` 的 Node 口径改为
  「镜像锁 24.22.0-alpine，24.x 已进维护期，当前 Active LTS 是 26.15.0」
- 删除 `apps/web/public/icon.svg`（207KB 旧图形，页面已改用 `brand/app-mark.svg`）：
  源码与 `index.html` / manifest 均无引用；桌面端 `scripts/make-icons.mjs` 的图形源同步指向
  `brand/app-mark.svg`，`apps/desktop/build/icon.png` 等已入库产物未在本机重生成（需 macOS
  的 qlmanage/iconutil），下次打包前在该机上跑一次 `make-icons.mjs` 即可
- `index.html` 的 `rel="alternate icon"` 改为标准写法：一条 `rel="icon"` 的 SVG +
  一条 `rel="icon"` 的 ICO 兜底；浏览器实际取到 `/brand/app-mark.svg`
- `COMPLIANCE.md` 与 `.gitignore` 里指向旧图形的说明同步

### 验证口径

- 浏览器实测（CDP，1440 / 1024 / 390）：欢迎态与会话态各量一次，
  「发送」「新对话」按钮中心均不被球截获，球矩形内不含任何按钮/链接中心；
  真鼠标点「新对话」回到欢迎页、点发送气泡数 0 → 2；`/products` 默认回右下角
- 门禁：typecheck → check:docs → check:brand → check:templates → check:pptx →
  check:plan-html → build → smoke → check:backup（输出见提交记录）

## [1.7.2] - 2026-12-16

侧栏重复入口清理与自有品牌标识。**无接口变更，能力清单不变（200 条 / 20 组）**。

### 侧栏两张彩色大卡

- 删除 `MainLayout` 侧栏顶部那两张渐变大卡：「新对话」「短视频工作台」
  - 「短视频工作台」与侧栏「内容与工具 → 短视频工作台」（`/biography`）是同一个入口，
    菜单里已有一份，卡片是第二份；折叠态那个额外图标按钮同样删除
  - 「新对话」是聊天重置动作、不是页面入口，保留为**中性小按钮**：
    会话态标题右侧 `aria-label` / `title` 均为「新对话」（还原为 15px 小标题旁的默认按钮），
    折叠侧栏保留同名的中性图标按钮；不再有彩色大卡
- 删除后不留空槽：品牌行（56px）下面直接接分组菜单；1440 / 1024 / 390 实测无空位、无横向溢出

### 自有品牌标识（原创）

- 新增 `apps/web/public/brand/app-mark.svg`（方形 mark）与 `app-logo.svg`（mark + wordmark）：
  纯路径与基本图形，不引外部字体、不嵌位图；wordmark 字母为几何笔画，未描摹任何现有品牌。
  资源名与字形都不用品牌词 —— 本仓库对同行业品牌名做过脱敏，`check:brand` 会拦，不做白名单豁免
- 使用位置统一到同一套资源：
  - 侧栏顶部（28px，含折叠态）、对话回答头像（32px）、登录页品牌区（40px / 完整版 36px 高）
  - 浏览器 favicon 与 iOS 主屏图标：`index.html` 指向 `/brand/app-mark.svg`，manifest 同步
  - 部署者配了 `BRAND_LOGO_URL` 时仍优先用对方图标，行为不变
- 侧栏品牌行改为两行层级：上行为产品名（`branding.name`，13px 加粗），
  下行为租户名（11.5px 次要色，仍可点击改名）——「平台运营」不再与产品名混在一行
- 顺带修 favicon 的隐性缺陷：品牌接口返回空 `logoUrl` 时，以前会把 `link[rel=icon]` 的
  `href` 写成空串（解析成当前页面地址，等于没有图标），现在留空即保留站内 mark
- 深色主题下不出现白底方块：mark 自带品牌渐变底 + 白色字形，32 / 40 / 48 三种尺寸逐像素核对过；
  完整版在品牌实色底上多一圈白描边，避免方块边界与底色糊在一起

### 验证口径

- 浏览器实测（CDP，1440 / 1024 / 390，明暗两套）：无大卡残留、`/biography` 菜单入口仍在、
  品牌两行字号层级、favicon 指向、无横向溢出、明暗对比度、mark 三尺寸像素检查
- 门禁：typecheck → check:docs → check:brand → check:templates → check:pptx →
  check:plan-html → build → smoke → check:backup（输出见提交记录）

## [1.7.1] - 2026-12-16

预览实测发现的 3 个 P1 与 3 个小项。**无接口变更，能力清单不变（200 条 / 20 组）**。

### P1：会话态无法停止生成

- 会话态输入框右侧换成**带文字的「停止生成」按钮**（`aria-label` 与 `title` 都是「停止生成」，
  提示 Esc 也能停），点击直接走 `ChatStore.stop()` 真 abort；中止后**不写失败消息**
- `Esc` 改成全局监听：会话态输入框往往已经失焦（用户在看回复），只挂在输入区里的 Esc
  等于没生效；附件预览弹窗打开时不抢 Esc（弹窗自己要用它关闭）
- 欢迎态的圆钮保持原样（同一条 `stop()` 路径）

### P1：Enter 语义两种状态不一致

- 统一为：`Enter` 发送、`Shift + Enter` 换行、`Ctrl / ⌘ + Enter` 也发送（别名）
- 欢迎态与会话态共用同一个 `onComposerKeyDown`（捕获阶段 + `stopPropagation`，
  否则 Sender 自己也会按 Enter 提交一次），底部提示共用同一句
  「Enter 发送 · Shift + Enter 换行 · Ctrl / ⌘ + Enter 也可发送」
- 处理输入法：`isComposing`（含 `keyCode === 229` 兜底）期间不发送 ——
  中文选词时按 Enter 只是确认候选词，以前会被当成发送

### P1：任务球默认位置盖住发送按钮

- 默认位置从右下角改到**内容区右上角、顶栏之下**（`DEFAULT_TOP = 84`）：
  1440 / 1024 / 390 三个宽度都不再压住输入卡的发送按钮
- 恢复 localStorage 位置与窗口 resize 都做**视口夹取**（52px 球 + 8px 边距），
  位置不会跑出屏幕；拖拽与 `Home` 复位保留，复位写回的是新的默认位置

### 小项

- `scopeOf` / `providerKeyOf` 判本机前**去掉 IPv6 方括号**：`[::1]:11434` 以前被当成云端，
  本机 Ollama 会显示成「云端」；smoke 补 `[::1]` 用例
- smoke「profileId 格式非法」不再只验 400：同时断言该租户 `TokenLedger` 的条数与
  `delta` 合计前后一致，证明**未扣额度**（状态码对不代表没扣钱）
- `check-release-signing` 的 `rc=0` / `|| rc=$?` 断言改为**先去掉注释行**再扫：
  注释里写一句 `rc=0` 不该让闸门变绿，注释里解释「不要靠 PIPESTATUS」也不该被当成代码

### 验证口径

- `pnpm smoke`：新增 IPv6 用例、TokenLedger 差值断言、停止按钮 / 键盘语义 / 任务球位置的静态守卫
- 浏览器实测：1440 / 1024 / 390 三个宽度下 `elementFromPoint` 取发送按钮中心，
  命中的不是任务球；会话态停止按钮可点且 `Esc` 同时生效
- 门禁：typecheck → check:docs → check:brand → check:templates → check:pptx →
  check:plan-html → build → smoke → check:backup（输出见提交记录）

## [1.7.0] - 2026-12-16

体验与对话交互。**流式输出与生图/生视频自定义 provider 不在本版**（留后续版本）。

### 对话模型选择（核心）

- 新增 `GET /api/llm/chat/options`：登录 + `content:generate` 即可读，**不需要管理员权限**；
  返回 `current` 与 `options`，字段只有
  `id / profileId / name / providerKey / model / scope(local|cloud) / source / baseUrlHost` ——
  不含 Key、不含完整 baseUrl（只给主机名，路径里偶尔有代理凭据）
- `POST /api/llm/chat` 增加可选 `profileId`：后端按租户解析方案，用该方案的
  provider/baseUrl/key/model 处理**本次请求**，不写回全局生效配置；
  非法格式 400、不存在或属于别的租户 404；额度账本 meta 记 `profileId` / `profileName`，不记 Key
- `ModelProfile` 增加可空 `tenantId`（迁移 `20261216120000_model_profile_tenant`）：
  null = 部署级共享（现有方案全部落在这一档，行为不变），非 null = 该租户私有
- 前端首页模型胶囊改成真实下拉：按「云端 / 本地」分组，显示方案名、模型、厂商与主机；
  选中写本机偏好并随请求带 `profileId`；`source=db` 显示「在线配置」而不是「默认（.env）」；
  一条配置都没有时显示「未配置」并引导到 `/model-config`，不再回退写死的模型名

### 语音输入

- 新增 `hooks/useSpeechInput.ts`：`SpeechRecognition || webkitSpeechRecognition`、
  `lang=zh-CN`、`interimResults`、单次识别；不支持时麦克风按钮不渲染
- 权限被拒 / 没听到 / 没麦克风 / 网络错误各有明确提示；发送或卸载时自动 stop
- **不上传音频、不落盘**：只取浏览器返回的文本，tooltip 写明「浏览器识别，不上传音频」

### 对话交互

- `ChatStore.stop()`：`AbortController` 真中止；`lib/api.ts` 透传外部 `signal`
  （以前被内部超时控制器整个覆盖），用户停止与超时分开报（`code=ABORTED`）
- 发送中按钮变「停止」；助手消息加「重新生成」；失败消息加「重试」；
  `Ctrl / ⌘ + Enter` 发送、`Esc` 停止（捕获阶段 + stopPropagation，避免与 Sender 自带回车重复提交）
- 单会话消息上限 200 条，超出丢最早的消息对（保留最近上下文）；发送后清空附件 state
- localStorage 仍是 20 会话上限

### 首页与页面切换

- 主入口卡（智能方案 / AI 生图）加 hover / focus-visible / active 过渡（transform / shadow / border，180ms）；
  `prefers-reduced-motion` 下取消位移
- 路由内容按 `location.pathname` 换 key，160ms 淡入 + 8px 上移；
  减少动效下直接硬切，侧栏菜单与布局过渡一并压掉；未引入 framer-motion
- 最近方案 / 最近报价的骨架与空态统一到 `AsyncState`，不再各写一套
- 旧的彩色快捷卡确认已不存在；宽屏布局与权限裁剪未改

### 验证口径

- smoke 新增：options 不含 Key / 完整 baseUrl、跨租户不可见、profileId 非法 400 与不存在/跨租户 404、
  按 profileId 请求时上游收到的是方案里的模型（本地假上游断言）、全局配置未被改写、
  账本 meta 记 profileId 不记 Key；以及 mic / stop / regenerate / 过渡 / 动效 / 200 条上限的静态守卫
- 门禁：typecheck → check:docs → check:brand → check:templates → check:pptx →
  check:plan-html → build → smoke → check:backup（输出见提交记录）
- 能力清单新增 `GET /api/llm/chat/options`，条数同步为 200 条 / 20 组（README 与《Agent接入指南》）

## [1.6.9] - 2026-12-16

针对 v1.6.8 干跑的第二个坑：签名判断修好了，但 macOS 打包失败。应用源码未改动。

### v1.6.8 干跑结果（run #3，workflow_dispatch，`766848b`）

- 「判断签名与公证条件」**1 秒 exit 0** —— 换成 Node 后该问题确认已修好
- macOS 的 `verify:runtime` 8 秒通过（运行时是完整的）
- 「构建 macOS 安装包」（`pnpm --filter @app/desktop exec electron-builder --mac`）
  **12 秒 exit 1**：没有 dmg/zip，也没有 `desktop-macos` artifact；日志被登录墙挡住，只拿到退出码

### 排查：原假设不成立，但补上了双保险

- 「旧 bash 把 `CSC_IDENTITY_AUTO_DISCOVERY` 写进 `GITHUB_ENV`、换 Node 后丢了」这个假设
  **没有证据支持**：现行 `release.yml` 从 1.6.6 起就把 `CSC_IDENTITY_AUTO_DISCOVERY` 写在
  构建步骤的 `env:` 上（bash 版签名判断只写 `GITHUB_OUTPUT`，从未写 `GITHUB_ENV`）。
  本地仓库是浅克隆（`git log` 只有 1 条），更早的历史无法核对 —— 这一条按「未证实」记录
- 无论开关是否真的生效过，1.6.9 改成「结论只算一处、开关也由这处输出」：
  `scripts/release-signing.mjs` 新增 `csc_identity_auto_discovery` 与 `mac_extra_args`
  （unsigned 时为 `false` / `--config.mac.identity=null`），构建步骤直接引用这两个 output，
  不再用 `${{ ... && 'true' || 'false' }}` 这类内联表达式
- `--config.mac.identity=null` 是 electron-builder 支持的写法（26.18 `out/builder.js` 的
  `coerceValue(config.mac, "identity")`，注释写明「ability to disable code sign using
  -c.mac.identity=null」），Unsigned 构建因此不再去钥匙串里找签名身份
- 构建命令加 `--publish never`（手动触发的分支构建不该有任何发布意图）

### 新增：失败时能自解释

- 「构建前诊断」步骤（不涉密）：`node -p process.platform`、`CSC_IDENTITY_AUTO_DISCOVERY`、
  `CSC_LINK` 是否为空、钥匙串里 `Developer ID Application` 身份数、`dist/main.js` /
  `build/icon.icns` 是否存在、`runtime/` 体积与目录
- 打包失败时打印日志尾部 40 行与 `release/builder-debug.yml`（生效配置），并 `::error::` 带上退出码
- 静态门禁（`check-release-signing`）新增三条断言：mac 构建步骤必须引用
  `steps.signing.outputs.csc_identity_auto_discovery` 与 `mac_extra_args`，
  且命令行必须真的把 `${MAC_EXTRA_ARGS}` 传下去 —— 防「写了开关但没接上」
- 顺带修了门禁自己的一个口径错：`GITHUB_OUTPUT` 用 `split('=')` 解析，
  把 `mac_extra_args=--config.mac.identity=null` 截成了 `--config.mac.identity`，
  25 例误判成失败。改成只按**第一个** `=` 切分

### 验证口径

- `pnpm check:release-signing`：33/33 通过（32 组合 + 全缺失，含开关一致性）
- `actionlint` v1.7.12 零告警；`pnpm check:docs`、`pnpm check:brand` 均通过
- 应用源码未改动，**未重跑 smoke**（只改 `scripts/`、`release.yml`、版本号与文档）
- 真实 macOS 打包仍只能在 GitHub Actions 上验证，本次未跑；失败原因待下一次干跑确认

### 审查修复（同一版本内）

- **诊断分支曾是死代码**：GitHub 的 bash 默认带 `-e`，
  `pnpm ... | tee` 一失败就整体退出，`rc=${PIPESTATUS[0]}` 根本执行不到 ——
  后面的 `::error::`、`tail -40`、`builder-debug.yml` 全都不会跑。
  改成 `rc=0` + `... | tee ... || rc=$?`，退出码由自己接住，诊断分支才是活的
- **诊断步骤补 env**：`构建前诊断` 之前没注入 `CSC_IDENTITY_AUTO_DISCOVERY` 与 `CSC_LINK`，
  打印出来的是 runner 的空值，与 electron-builder 实际拿到的开关不一致（「诊断说 false、
  打包却是默认值」）。现在两个 env 与打包步骤同源
- `check-release-signing` 加三条静态断言：构建步骤必须含 `rc=0` 与 `|| rc=$?`、
  不得出现 `rc=${PIPESTATUS[0]}`、诊断步骤必须带这两个 env —— 防下次又把它改回 `-e` 吞掉的分支

## [1.6.8] - 2026-12-16

> **v1.6.6 与 v1.6.7 均为失败发布，不提供可用的二进制资产。**
> v1.6.6 的 Release 只有 Windows 两个包（无 `SHA256SUMS.txt`）；
> v1.6.7 的 Release 上没有任何安装包。两者的 tag 保持不动，安装包从 v1.6.8 起重新产出。

把「判断签名与公证条件」从 bash 换成纯 Node 实现，应用源码未改动。

### 为什么换实现

- v1.6.7 的 run 49713786100 里，该步骤仍在 **0 秒 exit 1**，本地同一脚本 3/3 通过 ——
  说明这段 bash 在 macOS runner 上的行为不可复现，继续加兜底只是猜
- 改用 `scripts/release-signing.mjs`：读 `process.env`，用
  `typeof v === 'string' && v.trim()` 判空（不存在 / 空串 / 只有空格一律按「没有」），
  `signed = LINK && KEY_PASSWORD`、`notarize = signed && APPLE_ID && APPLE_APP_SPECIFIC_PASSWORD && APPLE_TEAM_ID`，
  写 `GITHUB_OUTPUT` 的 `signed=` / `notarize=`，打印结果，**永远 exit 0**
- `release.yml` 该步骤改为 `run: node scripts/release-signing.mjs`（位置在 `setup-node` 之后），
  env 仍注入 5 个 secrets；原 bash 逻辑删除，不保留两套。步骤 id 与输出名（`signed` / `notarize`）不变，
  下游「signed 才跑 `verify:signature`」「notarize 才跑公证」的逻辑未动

### 回归测试重写

- `pnpm check:release-signing` 现在跑被测脚本本体：五个变量的**全部 32 种「有值 / 空串」组合**，
  逐组断言 `signed` / `notarize` 与预期一致且 exit 0；再补一例「五个变量在 env 里完全不存在」
- 同时静态检查 `release.yml` 确实接线到该脚本、且没有残留旧 bash 判断 ——
  防止「改回两套实现、测试还在测副本」
- 结果：**33/33 通过**（32 组合 + 全缺失）

### 版本与文档

- `VERSION` 与四处 `package.json` → 1.6.8；README / docs 徽标同步
- README 与两份部署文档标注 v1.6.6 / v1.6.7 为失败发布、无二进制资产，
  并更新手动触发的镜像 tag 示例（`1.6.8-<短 SHA>`）

### 验证口径

- `pnpm check:release-signing`：33/33 通过
- `actionlint` v1.7.12 零告警；`pnpm check:docs`、`pnpm check:brand` 均通过
- 应用源码未改动，**未重跑 smoke**（本次只改 `scripts/`、`release.yml`、版本号与文档）
- 签名 / 公证、镜像构建与三平台实跑仍只能在 GitHub Actions 上验证，本次未跑

## [1.6.7] - 2026-12-16

修 v1.6.6 首次流水线暴露的两个问题：macOS job 因签名条件判断崩掉、Release 被各 job
各自写导致「半套资产」。应用源码未改动。

> v1.6.6 的 Release 上只有 Windows 两个包；v1.6.7 的 macOS job 在同一处再次失败，
> Release 上没有任何安装包。**两者都是失败发布，不提供可用二进制资产**，
> 完整产物从 v1.6.8 起重新产出。两个 tag 都保持不动（不重打、不移动）。

### 修复：没有证书时 macOS job 必定失败

- 现象：run 49711268272 里 `guard` / `docker` / `windows` 成功，`macos` 在
  「判断签名与公证条件」这一步 exit 1，之后全部跳过，`release` skipped
- 根因：该步骤 `set -euo pipefail` 下直接引用 `MAC_CSC_LINK` 等 5 个 env，而 secrets 未配置时
  这些变量在 shell 里**不存在**（不是空串）→ `unbound variable`。
  本地按同样脚本复现：全不设置 `rc=1`（`line 2: MAC_CSC_LINK: unbound variable`）、
  全空串 `rc=0`、有值 `rc=0` —— 失败与环境无关，是脚本自己的问题
- 修法：五个变量统一 `${VAR:-}` 兜底后再判断；无凭据时必须稳定输出
  `signed=false` / `notarize=false` 并 exit 0
- 回归：新增 `scripts/check-release-signing.mjs`（`pnpm check:release-signing`）——
  从 `release.yml` 抽出该 step 的**原文**，在「全不设置 / 全空串 / 证书与 Apple 三件套都有值」
  三种环境下跑，断言退出码与 `signed` / `notarize` 输出（3/3 通过）。
  签名与公证本身无法在本机验（需要真实证书与 Apple 账号），只验证「判断这一步不会崩」

### 修复：Release 资产改为一次性挂载

- `macos` / `windows` 不再各自调 `softprops/action-gh-release`，只 `upload-artifact`
- `release` job 取回三份 artifact，校验 dmg / zip / exe 都存在且文件名含版本号，
  生成覆盖三类的 `SHA256SUMS.txt`，再把全部资产**一次**挂到 Release
- 任一平台失败 → `release` skipped → Release 上一个资产都不会被改；
  已上传的 Actions artifacts 保留 14 天，仍可单独下载
- 权限随之收窄：`macos` / `windows` 降到 `contents: read`（它们不再写外部状态），
  写 Release 的只有 `release` 一个 job

### 版本与文档

- `VERSION` 与四处 `package.json` → 1.6.7；README / docs 徽标同步
- README 与两份部署文档补「原子发布」说明与手动触发的产物边界
  （不更新 `latest`、不碰 Release、无 `SHA256SUMS.txt`、镜像 tag 带短 SHA）

### 验证口径

- `pnpm check:release-signing`：3/3 通过（输出见上）
- `actionlint` v1.7.12 对 `.github/workflows` 全目录零告警；
  `pnpm check:docs`、`pnpm check:brand` 均通过
- 应用源码（`apps/**` 的非配置文件）未改动，**未重跑 smoke**：
  本次只改 `.github/workflows/release.yml`、版本号与文档
- 签名 / 公证、镜像构建与三平台实跑仍只能在 GitHub Actions 上验证，本次未跑

## [1.6.6] - 2026-12-16

> 首次流水线运行（run 49711268272）中 `macos` 在签名条件判断处失败，Release 只挂上了
> Windows 两个包 —— **失败发布，不要下载使用**。原因与最终修法见 1.6.8。

发布自动化：一条流水线产出云端镜像、macOS 桌面包与 Windows 安装包，只在 tag 上发布。

### 新增发布流水线（`.github/workflows/release.yml`）

- 触发只有 push tag `v*` 与 `workflow_dispatch`；**不创建也不推送任何分支**
- 权限**按 job 最小化**：顶层只有 `contents: read`；`docker` 额外要 `packages: write`（推镜像），
  `macos` / `windows` / `release` 只有 `contents: write`（写 Release 资产），三者都不带 `packages: write`
- `guard`（第一个 job）：`git merge-base --is-ancestor "$GITHUB_SHA" origin/main` 不成立就失败，
  `docker` / `macos` / `windows` 都 `needs: guard`；tag 与手动触发都必须过 ——
  打在游离提交上的 tag、从非 `main` 分支手动跑的流水线都会被挡下（checkout 带 `fetch-depth: 0`）
- `docker`（ubuntu-latest）：复用 `apps/api/Dockerfile` 与 `apps/web/Dockerfile`，
  buildx 推到 `ghcr.io/<owner>/<repo>-api` 与 `-web`；tag 触发用 `<VERSION>` 并更新 `latest`，
  手动触发用 `<VERSION>-<短 SHA>`（如 `1.6.6-f46437a`），**不覆盖** `<VERSION>`、**不更新** `latest`
- `macos`（macos-latest）：Node 24 + pnpm 11.28.6，`pnpm install --frozen-lockfile` 后
  编译 api/web/desktop → `prepare:runtime --skip-build` → `verify:runtime` → `electron-builder --mac`
- `windows`（windows-latest）：同一条构建链 → `electron-builder --win`，出 NSIS `.exe` 与 zip
- `release`（needs 三者，仅 tag）：校验 `.dmg` / `.zip` / `.exe` 齐全且文件名含版本号，
  生成 `SHA256SUMS.txt` 挂到 Release
- 所有 job 从仓库根 `VERSION` 读版本，并校验四处 `package.json` 与 tag 名（`v<VERSION>`）一致；
  不一致直接失败，避免「1.6.6 的代码发成 v1.6.5」。读到的版本先过
  `grep -qE '^[0-9]+\.[0-9]+\.[0-9]+$'`，注入 shell 一律走步骤级 `env: VERSION` + `"$VERSION"`，
  不把表达式直接拼进 `run:` 脚本
- 签名 secrets 缺失**不会让流水线失败**：没有证书就出 unsigned 包，job summary 明确写 Signed / Unsigned

### 审查修复（同一版本内）

- 新增 `guard` job：发布前先确认 `GITHUB_SHA` 是 `origin/main` 的祖先，tag 与手动触发都适用
- 权限从顶层 `contents: write` + `packages: write` 收窄为「顶层 `contents: read` + 按 job 分配」
- 版本注入加固：格式校验 + 步骤级 `env:`，`run:` 里不再出现 `${{ steps.version.outputs.version }}`
- 手动触发的镜像 tag 追加 `-${GITHUB_SHA::7}`，不再与正式版本 tag 抢同一个名字
- README 与两份部署文档同步写清手动触发的边界：不更新 `latest`、不碰 Release、
  没有 `SHA256SUMS.txt`、镜像带 SHA 后缀

### 产物名

| 平台 | 已签名 | 未签名（无证书） |
|---|---|---|
| macOS 安装包 | `smarthome-ai-workspace-<版本>-arm64.dmg` | `...-arm64-unsigned.dmg` |
| macOS 免安装 | `...-arm64-mac.zip` | `...-arm64-mac-unsigned.zip` |
| Windows 安装版 | `...-<版本>-x64.exe` | `...-<版本>-x64-unsigned.exe` |
| Windows 免安装 | `...-<版本>-x64.zip` | `...-<版本>-x64-unsigned.zip` |

### 需要配置的 secrets（全部可选）

| 用途 | secrets |
|---|---|
| macOS 签名 | `MAC_CSC_LINK`、`MAC_CSC_KEY_PASSWORD` |
| macOS 公证 | `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID` |
| Windows 签名 | `WIN_CSC_LINK`、`WIN_CSC_KEY_PASSWORD` |

`CSC_LINK` 放 base64 编码的 `.p12`。证书与口令只存在 GitHub secrets 与构建机上，不入库。

### unsigned 的限制

- macOS unsigned 包首次打开会被 Gatekeeper 拦，需右键「打开」；未公证的包无法通过 `spctl` 评估
- Windows unsigned 包首次运行会触发 SmartScreen，需「更多信息 → 仍要运行」
- 功能不受影响；对外分发建议配齐证书

### 验证口径

- 本地实跑（Node 24.22.0，PostgreSQL 18.7 + pgvector 1.0.0）：`pnpm typecheck`、`pnpm build`、
  `check:docs`、`check:brand`、`check:templates`（146 项）、`check:pptx`（6 项）、
  `check:plan-html`（29 项）、`pnpm smoke`（1041/1041）、`check:backup`（21 项）全部通过
- `release.yml` 过 `actionlint` v1.7.12（0 条告警）与 YAML 解析；本机没有 Docker，
  镜像未实际构建
- 应用源码未改动（本次只改 `.github/workflows/release.yml`、CHANGELOG 与三份文档），
  因此没有重跑 `smoke`
- `macos` / `windows` / `docker` 三个 job **尚未在 GitHub Actions 上实际跑过** ——
  静态校验通过，首次运行结果待 GitHub 确认，在此之前不宣称流水线已跑通

## [1.6.5] - 2026-12-15

观感补丁：禁用态要看得出「不可用」，截断的模型名要能看全。

### 发送钮禁用态

- 无 `content:generate` 时圆钮虽然已是 `disabled`，但内联的 `background: BRAND_GRADIENT`
  会盖掉 antd 的禁用底色：按钮仍是品牌渐变、不透明，看起来只是「点了没反应」
- 禁用态改用中性填充（`colorFillSecondary`）+ `colorTextDisabled` + `opacity: .65` +
  `cursor: not-allowed`，颜色全部取自 token，明暗主题都成立；有权限时仍保持品牌渐变
- 实测（只读账号，390 与 1440 各测浅色/暗色）：禁用态圆钮计算样式为中性底色
  （浅色 `rgba(0,0,0,0.06)`、暗色 `rgba(255,255,255,0.12)`）、文字禁用色、`opacity: .65`、
  `cursor: not-allowed`、`background-image: none`；销售输入后恢复品牌渐变（`opacity: 1`、
  `cursor: pointer`）。四个组合下控制台 0 error

### 模型胶囊可查看全名

- 390 宽下模型文字被 ellipsis 截断（实测文字 `clientWidth` 85 / `scrollWidth` 199），
  补 `title`（完整「档位 · 模型名」），悬停可看全名；768/1024/1440 文字本就完整
- 只加属性不改布局：四档间距复测与 1.6.4 一致（390 = 12px、768 = 235.6px、
  1024 = 211.6px、1440 = 627.6px，均无重叠、无横向滚动）

### 文档表述

- 1.6.4 条目里的间距数字改成「390 ≥ 12px，无重叠；768 / 1024 / 1440 均 ≥ 200px」——
  胶囊宽度随模型名长短变化，写死精确值下次换个模型就对不上

### 冒烟口径

- 品牌抓取的真实抓取路径已改用本地假品牌站（不依赖外网），审查环境实测 **smoke 1041/1041 全过**；
  1.6.2–1.6.4 条目里的「唯一失败」都是当时本机无外网的记录，不代表当前状态
- 仍有一条「未适配站点」用例会访问公网示例站点：纯离线环境会少这一条（实测 1040/1041），
  其余断言与联网环境一致

## [1.6.4] - 2026-12-15

终审收尾：只读账号不再收到「模型服务不可用」这条错误指引，前端最后一处
`memberships[0]` 回退清零，390 宽下输入卡不再自相重叠。

### 只读对话：403 说 403 的原因

- `ChatStore` 发送失败时按 `status` 分流（`lib/api.ts` 已统一附带 `status` / `code`）：
  **403 → 「当前角色没有生成权限，请联系管理员开通内容生成权限」**，
  其余仍走原来的「模型服务暂时不可用」+ 检查 provider 与 Key 的指引。
  这两件事的修法完全相反 —— 权限不足改模型配置改一辈子也修不好，
  以前一律报后者，等于把只读账号往死路上引
- 首页输入区在没有 `content:generate` 时**直接禁用**：`Sender` 禁用、placeholder 换成
  权限说明、发送圆钮禁用、`handleSubmit` 开头加同口径守卫，外层包 `Tooltip`
  说明原因。只读账号不会再发出一个**注定 403** 的请求
- 实测（真实浏览器，只读账号 `viewer`）：textarea `disabled=true`、placeholder 为
  「当前角色没有内容生成权限，请联系管理员开通」、`Tooltip` 文案同句、发送钮 `disabled=true`；
  强行 `click()` + 回车 **0 个 `/api/llm/chat` 请求**、0 个 403、控制台 0 error。
  销售（`sales`）与管理员输入正常、发送钮可用（本地无模型 Key，请求返回 503 属环境预期）

### 前端最后一处回退清零

- `TokenCenter.tsx`、`Quota.tsx`、`TeamPage.tsx` 三处 `memberships[0]` 改为按
  `activeTenantId` 精确命中，查不到返回空 —— 至此前端 6 个文件（含 1.6.3 的
  `lib/permissions.ts` / `AuditCenter.tsx` / `MainLayout.tsx`）与后端 B2 口径完全一致
- `TeamPage` 的注释一并改掉：旧注释还写着「没有 activeTenantId 时就是第一条，
  服务端 TenantGuard 在没带租户头时也是取第一条」—— 服务端 1.6.2 起已是精确查找 + 403，
  注释停留在旧行为比没有注释更糟

### 390 宽输入卡不再重叠

- 输入卡头部（「当前模型」胶囊 + 「添加附件」）原来在 390 宽下**挤出负间距**：
  胶囊 `maxWidth: 220` 却仍参与压缩，胶囊右边界会压过附件按钮左边界（实测间距为负）
- 改为 flex 收敛：左块 `flex: '1 1 0'` + `minWidth: 0`，胶囊 `maxWidth: '100%'` +
  `minWidth: 0` + `overflow: hidden`，文字 `flex: '1 1 auto'` + ellipsis，
  附件按钮 `flex: 'none'` + `whiteSpace: nowrap` —— 模型名再长也只省略，不会盖住按钮
- 实测（同一份 DOM 量 `getBoundingClientRect`，`gap = 附件.left − 胶囊.right`）：
  **390 ≥ 12px，无重叠；768 / 1024 / 1440 均 ≥ 200px**，附件按钮完整在视口内、无横向滚动。
  这里写「≥」不写死精确值：胶囊宽度随模型名长短变化，写死的数字下次换个模型就对不上

### 实测

- 冒烟 **1041 条断言 / 1040 通过**（当时本机无外网，唯一失败是「品牌官网抓取失败」，
  不是用例本身的问题 —— 品牌抓取现已走本地假品牌站，见 1.6.5 条目）；
  新增 4 条：六文件 `memberships[0]` 回退清零、对话 403 文案、无 `content:generate` 时输入区禁用、
  390 输入卡 flex 守卫
- 门禁：typecheck → check:docs → check:brand → check:templates → check:pptx →
  check:plan-html → build → smoke → check:backup

## [1.6.3] - 2026-12-15

收尾补丁：把首页剩下的入口也接上权限表，并统一报价筛选的空状态口径。

### 首页输入区按权限裁剪

- `INPUT_CHIPS`（上传附件 → `/content`、图生图 → `/image`、生视频 → `/video`、生方案 → `/plan`）
  复用 `ROUTE_PERMISSIONS` + `effectivePermissions`：没权限的 chip 不渲染
- 同一排的能力状态条（空间效果图 / 演示短视频 / 9 页方案 PPT / 设备点位图 / 智能报价）
  也是导航入口，一并按同一张表裁剪 —— 只裁 chip 不裁它，只读账号仍会从标签被送进 `/forbidden`
- 实测：只读账号 4 个 chip 与 6 个能力标签**一个都不显示**、未发生 `/forbidden` 跳转；
  管理员与销售显示完整的 4 + 6 项，与侧栏一致

### 报价历史

- 搜索占位改为「搜索单号 / 项目 / 客户」，与后端关键字口径一致：
  `q` 同时匹配单号、项目名与**客户名**（原来只搜前两个，占位文案会落空）
- `GET /api/quotes?status=` 空串统一为 **200 且不筛选**（与订单/任务同口径），
  `status=bogus` 仍然 400；顺带与订单/任务一致地支持逗号多选

### 前端显示层回退

- `lib/permissions.ts`、`AuditCenter.tsx`、`MainLayout.tsx` 三处 `memberships[0]` 回退去掉，
  改为按 `activeTenantId` 精确命中，查不到返回空权限 / 空租户名（与后端 B2 同一口径）。
  当前链路上 `activeTenantId` 一定存在，属防御性统一

### 实测

- 冒烟 **1038 条断言 / 1037 通过**（当时本机无外网，唯一失败是「品牌官网抓取失败」）；
  新增 6 条：chip/能力标签静态守卫、占位文案、客户名关键字、三处前端回退清零、
  报价 `status=` 空串 200、`status=bogus` 400
- 真实浏览器（1440）：管理员/销售 chip 4 + 能力标签 6，只读 0 + 0，均未跳 `/forbidden`，
  控制台 0 error、0 个 4xx；报价历史搜索框占位为「搜索单号 / 项目 / 客户」
- 门禁：typecheck → check:docs → check:brand → check:templates → check:pptx →
  check:plan-html → build → smoke → check:backup

## [1.6.2] - 2026-12-15

修审查岗对 1.6.1 的 B1 / B2 与三个尾部问题。

### B1 主入口卡按权限裁剪

- 「智能方案」「AI 生图」两张主入口卡改为复用 `ROUTE_PERMISSIONS` + `effectivePermissions`
  （与侧栏、「更多板块」同一张表）：没有权限**不渲染**，只读账号点不到、也不会被送进 `/forbidden`
- 两张都无权限时给一句说明，而不是留两块空白

### B2 鉴权 fail-closed 统一

- 去掉 5 处 `?? memberships[0]`：`ability.factory.ts`、`quotes.service.ts`、`tenants.service.ts`、
  `tenant.guard.ts`、`feedback.controller.ts`，全部改为按 `activeTenantId` **精确命中**
- 默认租户在 `auth.service.profile()` 一次性给定（登录进入默认门店）；
  守卫只做精确查找：**指定了哪个租户就必须命中，查不到直接 403** ——
  原来的回退等于拿 A 租户的角色授权 B 的请求
- smoke 新增：A 的成员关系 + B 的租户头 → 403；注册后删掉成员关系（无任何 membership）→ 403；
  管理员 / 销售 / 只读的既有行为不变（同一批角色断言继续通过）

### 报价历史直达

- `/quote?status=issued` 这类**只带状态**的地址也会自动打开历史报价单并应用筛选
  （原来只认 `from/to`，「待确认报价 3」点进去是空的新建单页）；实测弹出 3 条

### 尾部问题

- **C1 启动告警**：`forRoutes('*')` 改为 `forRoutes({ path: '{*path}', method: RequestMethod.ALL })`
  （path-to-regexp v8 命名通配）。实测启动日志 `LegacyRouteConverter` 告警 **0 条**，
  `/api` 与 `/api/**` 的安全头仍然生效
- **C2 报价历史列宽**：弹窗 980 → 1180，「项目」列固定 260 + `scroll.x=1180`。
  实测 1024 / 1440 下列宽 264px、单行 41px（不再一字一行）
- **C3 空状态参数**：`status=` 空串继续等价于「不筛选」（不是 400），本轮把这条**兼容约定**
  写进 smoke 断言与本文档，避免以后收紧校验时误改

### 实测

- 冒烟 **1032 条断言 / 1031 通过**（当时本机无外网，唯一失败是「品牌官网抓取失败」）；
  新增 B1 / B2 / C1 / C2 / C3 与「只带 status 自动弹窗」共 7 条
- 真实浏览器：管理员首页两张入口卡可见、点「待确认报价」进 `/quote?status=issued` 弹出 3 条；
  只读账号两张入口卡不渲染并显示权限说明、未被送进 `/forbidden`；销售角色行为不变；
  控制台 0 error、0 个 4xx
- 门禁：typecheck → check:docs → check:brand → check:templates → check:pptx →
  check:plan-html → build → smoke → check:backup

## [1.6.1] - 2026-12-15

修 1.6.0 工作台首页审查与预览发现的问题。核心是一句话：**卡片上的数字，点进去必须能看到同样条数**。

### 指标卡与落地页

| 卡片 | 落地地址 |
| --- | --- |
| 今日接待 | `/order?from=<今天>&to=<今天>` |
| 今日方案 | `/plan?history=1&from=<今天>&to=<今天>`（打开历史方案抽屉并按今天筛选） |
| 今日报价 | `/quote?from=<今天>&to=<今天>`（打开历史报价单并按今天筛选） |
| 生成中 | `/tasks?status=running` |
| 今日完成 | `/tasks?status=done&from=<今天>&to=<今天>` |

- 「最近方案 → 全部」改为 `/plan?history=1`，不再跳 `/works`（作品页的方案分类不可深链）
- 「今日完成」改按 `createdAt` 统计：任务中心的日期筛选就是 `createdAt`，
  原来用 `updatedAt` 会让「昨天建、今天完成」的任务在点进去的列表里对不上
- 报价页与方案页支持从 URL 打开历史弹窗/抽屉（`/quote?from=..&to=..`、`/plan?history=1`），
  否则首页带过去的日期参数是死的

### 待处理事项

- `GET /api/orders` 与 `GET /api/tasks` 的 `status` 支持**逗号多选**（`new,qualified`），
  单值写法完全不变；非法值仍然 400
- 落地地址与卡片口径一致：待跟进 `/order?status=new,qualified`、
  失败/中断 `/tasks?status=failed,unknown,interrupted`、待确认报价 `/quote?status=issued`
- 三处对账：卡片数字 == 带筛选参数的接口 `total` == 列表实际行数（smoke 逐条断言）
- 接单页/任务中心的状态筛选在下拉里补一条合成选项，多状态显示为「新线索 / 已确认需求」
  这样的可读文案，不再直接显示原始串

### 「更多板块」与权限

- 8 张板块卡改用 `ROUTE_PERMISSIONS` + `effectivePermissions` 裁剪，与侧栏**同一张权限表**；
  没有权限的卡直接不渲染，不会点进 `/forbidden`（只读成员只剩「我的知识库」一张，
  销售只剩两张，均已实测）

### 其他

- 最近报价空态改为真实入口：「在智能方案完成后生成报价，或直接到报价页新建」，
  不再提已经删掉的「AI 生图旁的报价入口」
- 1024 宽指标行由 auto-fit 的「4 + 1」改为按断点 3 列（3 + 2）；1440 以上仍是 5 列一行
- `dashboard.service.ts` 的成员关系回退改成 **fail-closed**（找不到 activeTenantId 对应成员即空权限），
  与前端 `effectivePermissions` 一致，不再拿别的租户角色授权
- `AGENTS.md` 权限基线 26 → 25（实现一直是 25）；`manifest.ts` 文件头版本号更新，订单/任务的
  `status` 多选写进能力清单描述

### 实测

- 冒烟 **1024 条断言 / 1023 通过**（唯一失败仍是本机无外网的「品牌官网抓取失败」，与 1.6.0 同）；
  1.6.0 为 1015 条，本次 +9
- 新增断言：指标卡落地地址参数、「今日完成」与 `/tasks?status=done&from&to` 一致、
  待跟进与 `/order?status=new,qualified` 一致且只含这两种状态、失败/中断三状态一致、
  单值兼容与脏值 400、权限卡静态守卫、报价空态文案、`/plan?history=1` 支持
- 本机真实浏览器（1440 / 1024 / 390）：今日接待 3 点击进 `/order?from=2026-12-15&to=2026-12-15`
  显示 3 条；待跟进点进 `/order?status=new,qualified` 显示 3 条；今日方案打开历史抽屉 2 条；
  今日完成只出现已完成任务；销售/只读账号「更多板块」按权限隐藏、**0 个 4xx、0 条控制台错误**，
  未发生 `/forbidden` 跳转；1024 下指标为 3 + 2 两行，390 无横向溢出
- 门禁：typecheck → check:docs → check:brand → check:templates → check:pptx →
  check:plan-html → build → smoke → check:backup

## [1.6.0] - 2026-12-15

**重构工作台首页**：左上角「生成智能方案」「做一张海报」两张彩色快捷卡与侧栏的
「智能方案」「AI 生图」重复，点下去还是发起一段对话 —— 同一个功能出现两次，越点越绕。
本轮去掉这两张卡，把它们改成主内容区的入口卡（点进板块），并把首页补成真正的概览：
问候、今日指标、最近方案 / 报价、今日动态与待处理事项，数字全部来自真实数据。

### 接口

| 接口 | 变化 |
| --- | --- |
| `GET /api/dashboard/summary` | 新增。一屏返回：当前门店与角色、今日接待 / 方案 / 报价、生成中与今日完成、最近方案与报价（各 5 条）、今日动态（最多 8 条）、待处理计数。**不挂业务权限**（首页是所有登录成员的第一屏），各区块按调用者的有效权限在服务端裁剪：无权限返回 `null`，有权限但没数据返回 `0` / 空数组 |

约定与边界：

- 租户隔离恒在 where：跨租户看不到别家方案 / 报价；带不属于自己的 `X-Tenant-Id` 直接 403
- 「今日」按 **Asia/Shanghai** 日历日，与各列表页的日期筛选同口径（按 `updatedAt`），
  点数字进列表能看到同样的条数
- **不编环比**：后端没有「昨日同一时刻」的快照，就不在界面上造一个百分比
- 今日动态复用审计表，但**过滤掉 `/api/auth/*`**（登录 / 注册不是业务动态；
  平台管理员的审计口径会带出所有账号的登录流水，首页会变成一张登录表）
- 销售等没有 `platform:audit:view` 的角色：`activities` 为 `null`，前端整块隐藏，
  **不请求审计接口、不产生 403**；只读成员的业务区块同样为 `null`，
  接口仍是 200（不把「无权」显示成 0）

### 界面

- 欢迎区：按时段问候（早上好 / 下午好…）+ 门店名 + 角色名（取自 `Role` 表，不在前端抄映射）
  + 日期与「更新于 hh:mm」+ 刷新按钮
- 关键指标行：今日接待 / 今日方案 / 今日报价 / 生成中 / 今日完成，卡片可点进对应列表；
  无权限的指标整张不渲染（显示 0 会被误读成「今天一单都没有」）
- 两个主入口：智能方案（`/plan`）、AI 生图（`/image`），图标 + 一句说明 + 点击进入，
  不再用侧栏菜单的样式，也不悬浮
- 最近方案 / 最近报价：各 5 条，带状态、客户与更新时间，点一行进详情
  （方案走 `/plan?id=`，报价新增 `/quote?id=` 直达 —— 以前报价详情只能从历史弹窗点「载入」）
- 今日动态：按时间倒序的操作时间轴，失败操作标红；待处理事项按真实数据聚合
  （待跟进线索 / 待确认报价 / 失败或中断任务），没有就显示「今天没有待处理」
- 统一骨架 / 空态 / 错误重试；<768 单列、宽屏铺满，390 / 768 / 1440 / 1920 / 2560 无横向溢出；
  明暗主题都验过
- **保留对话能力**：首页仍是唯一对话入口，大输入卡与三条示例（出一条视频 / 文案仿写 /
  找个智能体）都留着，只是把示例从一整排卡片收成一行小标签

### 实测

- 冒烟 **1015 条断言 / 1014 通过**（唯一失败是「品牌官网抓取失败：fetch failed」—— 本机无外网，
  与历史一致）；1.5.9 为 998 条，本次 +17
- 新增断言覆盖：概览可取与门店 / 角色字段；今日指标与 `/api/orders`、`/api/plans`、`/api/quotes`、
  `/api/tasks?status=running` 的列表总数逐项相等；新建接单后「今日接待」+1；新方案进最近列表且
  状态由校对版本号推导；成功 / 失败任务分别计入「今日完成」与「待处理」；最近列表 ≤5 条；
  待处理计数与列表一致；跨租户互不可见（双向）且伪造 `X-Tenant-Id` 403；销售角色 `activities=null`
  且仍 200；只读成员业务区块全 `null` 且仍 200；旧两张卡已删、入口卡与聚合接口、对话入口的静态守卫
- 本机真实浏览器（无头 Chrome）：1440×900 与 390×844 改前 / 改后截图对比，两张旧卡消失、
  两个入口卡可进入 `/plan` 与 `/image`、指标 3/2/2/1/0 与接口一致、最近列表可点进详情
  （方案 H1 为方案名、报价载入出明细行）；销售与只读账号控制台 **0 error、0 个 4xx**，
  只发 1 次 `/api/dashboard/summary`、不发 `/api/agent/audit`；深色主题同样无溢出
- 能力清单 199 条 / 20 组（新增「工作台概览」组，只多一条只读操作）
- 门禁：typecheck → check:docs → check:brand → check:templates → check:pptx →
  check:plan-html → build → smoke → check:backup

## [1.5.9] - 2026-12-15

**把筛选与分页补到产品中心与知识库，修 390 抽屉里预设按钮被插空格**：产品页原先一次拉全量
（上千条时首屏要传整表、在浏览器里再 `useMemo` 过滤），知识库文档列表既没有 `take` 上限、
也没有关键字与分页；移动端「今天 / 昨天 / 本月」被 antd 自动渲成「今 天」。

### 接口

| 接口 | 变化 |
| --- | --- |
| `GET /api/products` | 新增 `q`（名称 / 品牌 / 型号 / SKU / 条码 / SN）、`category`、`brand`、`scope`（public / mine）、`page` / `pageSize`；带分页参数时返回 `{ items, total, page, pageSize, counts, brands }`。**不带 `page` / `pageSize` 时仍返回旧数组** —— 布点编辑器与智能报价的选品下拉读数组 |
| `GET /api/knowledge/docs` | 新增 `q`（标题 / 文件名 / 正文）、`from` / `to`（按 `createdAt`，Asia/Shanghai 整天闭区间）、`page` / `pageSize` 与 `total`；`activeChars` / `totalChars` 仍按**全量**统计（与筛选、页码无关）；不带分页参数时仍是旧形状，`docs` 补 200 条上限 |
| `GET /api/content/extractions/documents` | 新增 `q`（标题 / 来源标识：文件名、抓取链接、纪要标题）、`from` / `to`（按 `updatedAt`）、`page` / `pageSize` 与 `total`；不带分页参数仍是旧数组 |

约定与边界：

- 租户隔离恒在 where：产品 `scope=mine` 只回本租户行，知识库/已入库文档别家租户得到 0 行，不返回 403
- `q` 空串不加条件；非法日历日与 `from > to` 返回 400
- 产品分页排序在 `category + sortOrder` 后补 `id` 兜底：预置产品 `sortOrder` 大量重复，
  没有唯一键定界时翻页会漏行或重复
- 不加 `pg_trgm`（桌面端内嵌 PostgreSQL 可能没有该扩展）

### 界面

- 产品中心：服务端筛选 + 分页（默认 20/页），关键字 300ms 防抖，条件写进 URL（`scope` /
  `category` / `brand` / `q` / `page` 可复制分享）；标签计数与品牌下拉由接口的 `counts` / `brands` 给出，
  不再依赖全量数据；<768 折叠成「筛选（N）」；空态区分「库里没有产品」「筛选没有匹配」「翻过了最后一页」
- 知识库：本地资料库与「已入库资料」两块各接筛选栏（关键字 + 日期 + 分页），URL 参数分别用
  `kb.` 与 `ext.` 前缀 —— 同一页两个列表共用 `q` / `page` 会互相翻页；生效 / 累计字数保持全量口径
- 接单列表：新建或推进状态后，若新记录不在当前筛选范围，列表顶部提示「已保存，但不在当前筛选范围」
  并提供「清除筛选」入口，避免「提示成功却看不到」
- 预设按钮：窄屏抽屉里的「今天 / 昨天 / 本月」用局部 `ConfigProvider button={{ autoInsertSpace: false }}`
  关掉 antd 自动插空格（只影响这一块，不改全站按钮）

### 实测

- 冒烟 **998 条断言 / 997 通过**（唯一失败是「品牌官网抓取失败：fetch failed」—— 本机无外网，
  与历史一致）；1.5.8 为 974 条，本次 +24
- 新增断言覆盖：1000 条产品下服务端分页（首页 20 条、total 1000）、两页无交集、按品牌 / 分类筛选、
  信封带 `counts` / `brands`、过滤后响应体显著变小（`filtered * 5 < all`）、跨租户 0 行、`q` 空串等于不筛、
  选品不带分页仍为数组；知识库按标题 / 正文命中、5 条按 2/页翻到第 3 页、两页无交集、
  字符统计与不带参数时完全一致、跨租户 0 行；已入库文档按标题与来源标识命中、旧数组兼容、跨租户 0 行；
  预设 `autoInsertSpace`、产品页服务端分页、两块列表的 URL 前缀、接单提示文案的静态守卫
- 门禁：typecheck → check:docs → check:brand → check:templates → check:pptx → check:plan-html →
  build → smoke → check:backup
- 本机真实浏览器（无头 Chrome，390×844）：抽屉预设按钮文本为「今天 / 昨天 / 近 7 天 / 本月」（无空格），
  `documentElement.scrollWidth = 390 = innerWidth`；1440×900 仍是双月 RangePicker（本地资料库与
  已入库资料各一个），没有折叠按钮。产品页只发 `?page=1&pageSize=20&scope=public`（没有裸 `/api/products`），
  输入「空调」后补发一次带 `q=` 的请求并显示「共 1 条」，地址栏同步为 `?q=空调`
- 无新增路由：能力清单仍是 198 条（19 组）

## [1.5.8] - 2026-12-15

**修 1.5.7 预览发现的 5 处问题**：390 宽打开日期面板会把整页撑破；新建方案页的浏览器标题
被布局覆盖成品牌名；点「新建方案」只清内存、不清地址栏的 `?id=`，刷新又回到旧方案；
筛选「重置」把所有页的每页条数固定成 20；关键字占位文案写着审计的字段，作品与接单照搬会误导。

### 修复

1. **移动端日期面板**：`<768` 的抽屉里不再用双月 RangePicker（两张月历约 560px，390 宽必被裁），
   改成「开始日期 / 结束日期」两个单面板 DatePicker（各 100% 宽），弹出层与成员下拉都挂到
   抽屉内容容器（`getPopupContainer`），预设（今天 / 昨天 / 近 7 天 / 本月）保留为一行小按钮。
   桌面端仍是 RangePicker + 快捷键。
   实测 390×844：无 `.ant-picker-range`、开始日期面板 `left 36 / right 366 / width 330` 完全在视口内，
   `documentElement.scrollWidth = 390 = innerWidth`；点「昨天」写回 `?from=2026-12-14&to=2026-12-14`。
   1440×900：`RangePicker` 仍为 1 个。
2. **`/plan` 新建态标题**：浏览器标题改由 `lib/pageTitle` 统一出口 —— 页面用 `setPageTitle(标题)`
   声明动态标题，布局在路由/品牌变化时调 `applyRouteTitle()`，动态标题按路由记录、跨页自动失效。
   根因是 React 的 effect「子先父后」：方案页刚写好标题，布局的 effect 紧接着覆盖成品牌名。
   实测 `document.title = 新建智能方案 · 智能家居 AI 工作台`，H1 唯一且一致，刷新后不变；
   已有方案仍显示方案名（实测「静园 120㎡ 三口之家 · 智能家居 AI 工作台」）。
3. **「新建方案」清 `?id=`**：重置时 `navigate('/plan', { replace: true })`，同时清掉筛选参数。
   实测点按钮后地址栏为 `/plan`（无 id），标题与 H1 回到「新建智能方案」，刷新不会回到旧方案。
4. **重置回到本页默认每页条数**：`useListFilters.reset()` 用传入的 `defaultPageSize`
   （作品 50、审计/任务/方案 20、报价按现有）而不是模块级 20；URL 里也不再写无意义的 `pageSize=20`。
5. **关键字占位可配置**：`ListFilterBar` 新增 `searchPlaceholder`；作品页为「搜索标题或提示词」，
   接单页为「搜索客户 / 电话 / 小区 / 地址 / 需求」，其余页面保持原样。

### 实测

- 冒烟 **974 条断言 / 973 通过**（唯一失败是「品牌官网抓取失败」—— 本机无外网，与历史一致）；
  1.5.7 为 968 条，本次 +6（窄屏日期控件、重置 pageSize、两页占位文案、标题归属、`?id=` 清理）
- 门禁：typecheck → check:docs → check:brand（450 文件）→ check:templates（146 PASS）→
  check:pptx（6 项）→ check:plan-html（29 PASS）→ build → smoke → check:backup（21 项）
- 无新增路由：能力清单仍是 198 条（19 组）

## [1.5.7] - 2026-12-15

**修方案标题，把 1.5.5 的筛选推广到「我的作品」与「接单列表」**：此前从历史打开方案后，
H1 与浏览器标签仍写「新建智能方案」——同时开三个标签页改三条方案，标题栏完全一样；
作品库写死 `take 200`，第 201 张以后翻不到；接单列表只显示非空状态分组，
「成单 0 条」这种事实在界面上根本不存在。

### 方案标题

- H1 与浏览器标签共用一份 `pageTitle`：有方案时用方案名，没名字用「编辑方案 · 客户名」，
  只有新建（`plan === null`）才显示「新建智能方案」；刷新后按 id 重新加载方案，标题随之恢复
- 每页仍只有一个 H1；浏览器标题格式沿用全站 `${页面标题} · ${品牌名}`

### 接口

| 接口 | 变化 |
| --- | --- |
| `GET /api/media/assets` | 新增 `q`（标题 / 提示词，大小写不敏感）、`userId`（多选）、`from`/`to`（Asia/Shanghai 整天闭区间，按 `createdAt`）、`page`/`pageSize`（默认 50、上限 100）与 `total`。**不带分页参数时仍返回旧数组**（生图 / 生视频 / 方案演示里的素材选择器最多 200 条），带分页参数才返回 `{ items, total, page, pageSize }` —— 作品页走后者，第 201 张以后翻得到 |
| `GET /api/orders` | 新增 `q`（客户 / 电话 / 小区 / 地址 / 需求）、`status`、`userId`（多选）、`from`/`to`（按 `updatedAt`）、`page`/`pageSize` 与 `total`；不带分页参数仍返回旧数组 |

约定与边界：

- 软删条件 `deletedAt: null` 在作品列表的**所有分支**都保留，分页改造没有让它丢掉
- 租户隔离恒在 where：传别家成员 id 或不存在 id 得到 0 行，不返回 403
- `q` 空串不加条件；非法日历日与 `from > to` 返回 400
- 日期按「列表里显示的那一列」筛：作品看 `createdAt`，接单看 `updatedAt`

### 界面

- 我的作品：接 `ListFilterBar`（成员 / 日期 / 关键字），服务端分页（默认 50/页），
  时间轴仍按天分组；「文案」页签来自本机对话记录（没有服务端数据源），
  保留在「文案」页签内并按同一套关键字 / 日期在客户端过滤 —— 混进「全部」会让
  「共 N 条」与「第几页」都解释不清
- 接单列表：接同一套筛选栏 + 状态筛选；**状态分组全部列出**，0 条的组保留标题并写明
  「当前筛选下 0 条」，能分清「本来没有」与「筛完没有」；分页在列表底部，筛选与分页并存
- 两页筛选都写进 URL（可复制分享），<768px 折叠成「筛选（N）」+ Drawer

### 实测

- 冒烟 **968 条断言 / 967 通过**（唯一失败是「品牌官网抓取失败」—— 本机无外网，与历史一致）；
  1.5.6 为 948 条，本次 +20
- 新增断言覆盖：作品第 201 张可见（页 5 有 1 条、total 201）、分页两页无交集、按提示词 /
  成员 / 跨天筛选、软删不出现、跨租户 0 行；接单按电话 / 小区 / 成员 / 状态 / 跨天筛选、
  23 条按 10/页翻到第 3 页、两页无交集、total 稳定、不存在的成员 id 0 行、跨租户 0 行；
  方案标题结构守卫（H1 用 `pageTitle`，且只有 `plan` 为空才回落到「新建智能方案」）
- 无新增路由：能力清单仍是 198 条（19 组）

## [1.5.6] - 2026-12-15

**修预览发现的两处缺陷，再把 1.5.5 的筛选推广到方案与报价**：`/tasks` 在 390 宽下整页横向溢出
（右侧「发起人 / 创建时间」永远滑不到），成员多选只选 1 个人却显示「+ 0 ...」；
方案历史与报价历史还各自停在「最近 50 条」与「一屏 8 行」，筛不了也翻不动。

### 接口

| 接口 | 变化 |
| --- | --- |
| `GET /api/plans` | 新增 `q`（标题 / 客户 / 门店，大小写不敏感）、`userId`（多选）、`from`/`to`（Asia/Shanghai 整天闭区间，按 `updatedAt`）、`page`/`pageSize`（上限 100）；列表项补 `userId`。**不带 `page`/`pageSize` 时仍返回旧数组**（侧栏历史、方案选择器、接单页下拉都按数组读），带了才返回 `{ items, total, page, pageSize }` |
| `GET /api/quotes` | 新增 `q`（单号 / 项目名模糊）、`createdById`（多选）；`from`/`to` 现在同时接受 `YYYY-MM-DD`（按东八区整天闭区间）与完整时间串；列表项补 `createdById`；返回值新增 `total`（当前筛选总数，不随游标翻页变小）`count / rows / nextCursor` 语义不变 |

约定与边界：

- **租户隔离写在 where 里**：传别家成员 id 或不存在 id 得到 0 行，不返回 403
- `q` 空串**不加条件**；非法日历日（如 `2026-13-40`）与 `from > to` 返回 400；非法游标仍是 400
- 报价的游标分页仍是 `(updatedAt, id)` 定界，只提供「上一页 / 下一页」，不做跳页
- 方案列表的「数组 / 信封」两种形状只按**有没有分页参数**判定 —— 侧栏那条路径没有分页参数，
  改形状要同时改 6 个调用点，漏一个就是「侧栏永远空着」且不报错
- 不加 `pg_trgm`：桌面端内嵌 PostgreSQL 可能没有该扩展，装了会变成「起不来」

### 界面

- `/tasks`：列表 `Table` 补 `scroll={{ x: 'max-content' }}`，整页在 390 / 1024 下都不再横向溢出，
  产物 / 发起人 / 创建时间可以滑到
- 成员多选：`maxTagCount="responsive"` 换成固定上限（宽屏 2、窄屏 1）+ `+N 人` 占位 ——
  responsive 会把唯一选中的那个人也折成溢出项，于是出现「+ 0 ...」
- 审计计数旁补「· 本页归并为 M 组」：`total` 是审计**行数**，表格按「成员 × 天」折叠后组数更少，
  不补这句会被读成「分页与表格行数对不上」；分页语义未改
- 方案历史抽屉：接 `ListFilterBar`（成员 / 日期 / 关键字）、服务端分页、显示创建人，
  去掉 50 条硬截断；空态区分「本来没有」与「筛完没有」
- 报价历史弹窗：同一套筛选栏 + 状态筛选（写进 URL），keyset 分页用「上一页 / 下一页」，
  列表补「创建人」列

### 实测

- 冒烟 **948 条断言 / 947 通过**（唯一失败是「品牌官网抓取失败」—— 本机无外网，与历史一致）；
  1.5.5 为 925 条，本次 +23
- 新增断言覆盖：方案 51 条全部可见（第 51 条也翻得到）、服务端分页不重复、按成员 / 关键字 /
  门店 / 跨天边界筛选、别家成员 id 0 行、跨租户不可见、空 q、非法日期 400；
  报价按单号 / 项目名 / 创建人 / 跨天筛选、游标两页无交集且 `total` 不缩水、非法游标 400；
  `/tasks` 的 `scroll.x` 与成员标签策略两条源码守卫
- 无新增路由：能力清单仍是 198 条（19 组），只加查询参数与返回字段

## [1.5.5] - 2026-12-15

**按「成员 × 时间 × 关键字」筛选，先落审计时间轴与任务中心**：以前审计只能按 requestId 精确查、
任务中心只能按状态/类型筛，想回答「张三上周改了什么 / 谁这条任务跑失败了」只能自己翻页数。
本次把两页统一成一套筛选栏，并把筛选写进 URL（可复制分享）。

### 接口

| 接口 | 变化 |
| --- | --- |
| `GET /api/team/members/brief` | **新增**。只回 `id / displayName / roleName`，门槛 `content:read` **或** `order:read`；手机号与权限明细仍只在 `GET /api/team/members`（`tenant:member:manage`） |
| `GET /api/agent/audit` | 新增 `q`（action/path/requestId 模糊、大小写不敏感）、`actorId`（多选）、`from`/`to`（Asia/Shanghai 整天闭区间）、`page`/`pageSize`（上限 100）；返回 `total`、`page`、`pageSize`、`rangeClamped` 与每行 `actorName`；`count` 仍是本页条数，`limit` 继续兼容 |
| `GET /api/tasks` | 新增 `q`（`params.title` / `params.prompt` 模糊）、`userId`（多选）、`from`/`to`；`TaskItem` 补 `userId` / `userName` |

约定与边界：

- **租户隔离写在 where 里**（不是取回后过滤）：传别家的成员 id 得到 0 行，**不返回 403** ——
  403 等于告诉调用方「这个 id 存在，只是不归你」，属于跨租户信息泄露
- `q` 传空串**不加条件**；日期非法（如 `2026-13-40`）或 `from > to` 返回 400，不静默当成今天
- 审计只保留 90 天，`from` 早于保留期会被收敛到 90 天前并回 `rangeClamped: true`，
  count/分页落在索引上，不做全表慢查询
- “任一项即可”的权限用新装饰器 `@RequireAnyPermissions` 表达（与 `@RequirePermissions` 的“全都要”并存），
  能力清单同步新增 `OP_ANY_PERMISSIONS` 表，冒烟逐条比对声明与守卫

### 迁移

```sql
CREATE INDEX "AuditLog_tenantId_actorId_createdAt_idx" ON "AuditLog" ("tenantId", "actorId", "createdAt");
CREATE INDEX "GenerationJob_tenantId_userId_createdAt_idx" ON "GenerationJob" ("tenantId", "userId", "createdAt");
```

**刻意不加 `pg_trgm`**：桌面端内嵌 PostgreSQL 是裁剪过的运行时，`CREATE EXTENSION` 可能直接失败 ——
那会变成“装完打不开”，比“搜得慢一点”严重得多。模糊匹配先用 `LIKE`，数据量由 90 天保留期与租户条件限住。

### 界面

- 抽出统一组件 `ListFilterBar`：人员 `Select`（`showSearch` 多选、置顶「我」）、日期 `RangePicker`
  （今天 / 昨天 / 近 7 天 / 本月快捷键）、关键字 300ms 防抖、重置、共 N 条
- 筛选写进 URL（`q/member/from/to/page/pageSize`），复制地址即可分享同一屏；`<768px` 折叠成
  「筛选（N）」+ Drawer
- 审计结果按「成员 × 天」折叠，组头一行「张三 · 12-15 · 12 次操作 / 失败 1」，展开后按 requestId
  拆成一次次请求（保留原有的再展开看步骤）；任务中心列表/看板共用同一份筛选结果，换条件回到第 1 页
- 空态区分「本来没有」与「筛完没有」，后者提示放宽条件或点重置

### 实测

- 冒烟 **925 条断言 / 924 通过**（唯一失败是「品牌官网抓取失败」——本机无外网，与历史一致）；
  1.5.4 为 891 条，本次 +34
- 新增断言覆盖：按成员筛选、跨天边界（上海 `23:59:59.999` 含、次日 `00:00` 不含）、大小写模糊、
  空 q、跨租户 0 行、审计 `total` 与分组所需字段、任务按人筛选、`pageSize` 上限与非法日期 400
- 能力清单 197 → **198 条**（19 组不变），README 与《Agent 接入指南》的数字已同步

## [1.5.4] - 2026-12-15

**宽屏响应式修复**：1.5.3 把店内侧外壳铺满了，但客户侧与导出侧还留着四处固定宽度 ——
1920/2560 上客户看到的是「中间一条 960 的长条，两边全空」，导出的离线 HTML 只占 44%。
本次只动布局，不动接口与数据模型。

### 改了什么

| 位置 | 原来 | 现在 |
| --- | --- | --- |
| 客户报价分享页（`QuoteShareView`） | 内容限宽 920，1920 上整页只占一半 | 流式铺满，内边距 `clamp(12px, 2.2vw, 56px)`；报价表用可用宽度，超宽内容仍走表格自身横向滚动（390 不溢出） |
| 方案分享页（`PlanShareView` / `PlanInteractiveViewer`） | 容器写死 `maxWidth: 960`（等效画布 928×522），演示台另有 `maxWidth: 1120` | 画布宽 `min(100%, calc((100dvh - 132px) * 16 / 9))`：由可用高度反推宽度，工具条与说明跟着画布宽；演示台不再单独限宽 |
| 离线导出 HTML（`planHtml.ts`） | `.deck{max-width:1120px}` | 同一套比例规则（`.deck` 用 `min(calc(100% - 32px), calc((100dvh - 96px) * 16 / 9))`），字号跟着画布走（`cqw`），2560 上占 93% 而不是 44% |
| 方案编辑第 4 步「最终交付客户」 | 居中 760 卡片，九个按钮挤成四行 | 铺满可用宽并分左右两区：左「检查 + 导出」、右「链接 + 交付包里有什么」；按钮改为自适应网格；窄屏退回单列 |
| `/agents` | 页面没有 h1（列表标题是 h4） | 补页面级 h1「AI 智能体」，随分类变化的标题降为 h2、字号 16px 保持版式 |

`/login` 的 392 与 `/plan-print` 的 1280 **有意保留**：前者是登录卡片、后者是打印版式，
限宽本身就是设计的一部分。

### 实测（本机 Chrome，headless + CDP，逐档量 `document.documentElement.scrollWidth`）

四档视口下**没有任何整页横向溢出**（`scrollWidth ≤ innerWidth`，差值来自滚动条）：

| 视口 | 报价页内容宽 | 方案画布宽 | 离线 deck 宽 | 第 4 步卡片宽 |
| --- | --- | --- | --- | --- |
| 1440×900 | 1362 | 1365 | 1408 | 1114 |
| 1920×1080 | 1821 | 1685 | 1749 | 1579 |
| 2560×1440 | 2448 | 2325 | 2389 | 2216 |
| 390×844 | 366（表格 640 内部滚动） | 358 | 358 | 366（单列） |

- 分享页画布实测 1685×948 与 2325×1308，严格 16:9；
- 交互演示路径（点区域切模式）同宽：舞台 1653×930 / 2293×1290，模式按钮照常响应；
- 离线 deck 在 `file://` 下翻页正常：计数器 `1 / 6` → 点两次「下一页」→ `3 / 6`，同时只有一页 `active`。

## [1.5.3] - 2026-12-15

**技术栈刷新 + 最后一条 antd 弃用告警**：同大版本内跟进到最新稳定版；跨大版本逐项评估，
过不了门禁的**不硬升**，留在 CHANGELOG 里说明原因。

### 已升级（同大版本内最新稳定版）

| 包 | 升级前 → 升级后 | 范围 |
| --- | --- | --- |
| antd | `6.7.3 → 6.7.4` | patch（web） |
| @vitejs/plugin-react | `6.3.0 → 6.3.1` | patch（web） |
| electron | `45.5.0 → 45.7.0` | minor（desktop） |
| @casl/ability | `7.1.3 → 7.1.4` | patch（api） |
| argon2 | `0.45.2 → 0.45.3` | patch（api） |
| mammoth | `1.13.0 → 1.13.1` | patch（api） |
| jsdom | `31.2.0 → 31.3.0` | minor（api） |
| tsx | `4.23.15 → 4.23.16` | patch（api） |
| @types/node | `26.6.11 → 26.6.12` | patch（api / desktop） |

许可证复核：以上均为 MIT / BSD / Apache-2.0 一类宽松许可，无 GPL/AGPL 进入核心；
`pnpm-lock.yaml` 已同步，Node `>=24.19.0`、pnpm `11.28.6` 口径不变。

### 未升级（附原因）

| 包 | 最新版 | 结论 |
| --- | --- | --- |
| typescript（api / desktop） | `7.0.2` | **不升**。TS 7.0 只发 `tsc` 可执行文件，不暴露程序化 Compiler API，`nest build` 直接失败：`The installed TypeScript version (7.0.2) does not expose the programmatic compiler API that the Nest CLI requires`。web 侧此前已是 7.0.2（只做类型检查、由 Vite/esbuild 转译），不受影响。回到 7.1 提供 API 后再评估 |
| prisma / @prisma/client | `8.0.0-rc.43` | 仍是 RC，不跟 |
| @embedded-postgres/* | `19.0.0-beta.20` | 只有 beta（当前 `18.4.0-beta.17` 也是 beta），没有稳定版可跟 |
| glob（exceljs 间接依赖） | `15.0.5` | **保留并记录残余风险**：审计 1 条 moderate（GHSA-c6wh-w8c3-cv3g，`<=14.0.5`，修复版 `>=14.0.6`）。链路 `exceljs>archiver>archiver-utils@2>glob`，而 archiver-utils 2.x 用的是 `glob.sync(...)`（v7 API），glob 14 已移除该调用形态；跨 7 个大版本顶上去等于把「导出 xls」的依赖链换成未验证实现，收益与风险不成比例。当前导出路径不传用户可控的 `root/cwd`，实际暴露面很低 |

`pnpm audit --prod`：升级前 **1 moderate**（glob），升级后 **仍为 1 moderate**（同一条），**无 high/critical**。

### antd 弃用清零

- `InputNumber` 的 `addonBefore`（antd 6 已标记 `@deprecated Use Space.Compact instead`）全部改掉：
  报价费用行（¥ / % 两种形态，`QuoteStudio`）、逐项单价（`QuoteStudio`）、户型图实际尺寸宽高（`DeviceLayout`）
- 同步扫了 `visible` / `destroyOnClose` / `dropdownRender` / `onDropdownVisibleChange` /
  `bodyStyle` / `headStyle` / `overlayClassName` / `bordered` / `tip` / `direction` 等常见弃用写法，
  `apps/web/src` 内命中 0 处

### 体积与耗时

- web 构建产物：升级前 **5,495,424 B / 50 文件** → 升级后 **5,495,390 B / 50 文件**
  （差异来自本次 JSX 改动，依赖升级没有带来体积膨胀）
- 全量 `pnpm build`（api + web + desktop）耗时 **16 秒**（本机实测），无明显退化

### 验证

- `typecheck` / `check:docs` / `check:brand` / `check:templates` / `check:pptx` / `check:plan-html` /
  `build` / `smoke` / `check:backup` 全量通过（smoke 唯一 FAIL 仍是「品牌官网抓取」本机无外网基线）
- 未做浏览器复测：控制台 0 告警由静态扫描 + 预览环境复验确认

## [1.5.2] - 2026-12-15

**报价分享回执与在线确认**（研究文档 P0-4）：客户打开报价链接即留下回执，门店能看到「看过没、确认没、说了什么」。

### 数据

- `QuoteVersion` 新增四列：`firstViewedAt`（首次查看）、`confirmationStatus`（pending/confirmed/needs_adjustment）、
  `confirmedAt`、`customerNote`。挂在**版本**上而不是报价单上：客户手里那条链接指向冻结的某一版，
  同一份报价发过三版时回执不能混成一条。
- 迁移 `20261215160000_quote_share_receipt`：四条 `ADD COLUMN IF NOT EXISTS`，可重复执行、不丢数据。

### 客户侧

- 打开 `GET /api/public/quotes/{token}` 即记录首次查看（`updateMany ... firstViewedAt: null` 原子判定，
  并发/重复打开只有一个能写，时间不被覆盖），并写一条 `QUOTE_SHARE_FIRST_VIEW` 审计（USER 类动作，带租户归属）。
- 新增 `POST /api/public/quotes/{token}/confirm`：`status=confirmed|needs_adjustment` + 选填备注（≤500 字）。
  **第一次提交落库，之后一律返回当前状态**（不重复写库、不覆盖时间），并发由
  `confirmationStatus: 'pending'` 条件保证只写一次；确认也写审计。
- 客户页（`/share/quote/{token}`）新增「报价确认」卡片：状态标签 + 首次查看/回复时间 + 备注；
  两个按钮触控目标 ≥48px、移动端可用，重复提交会明确提示「你已经回复过」。

### 门店侧

- 报价编辑页状态条显示回执：`客户已确认 / 客户有疑问，申请调整 / 客户未回复` 文字标签，
  首次查看时间、回复时间、客户备注整段展示（不是只放一个小圆点）；刷新后也能直接复制当前链接。
- 新增「撤销分享」按钮：撤销后旧链接立即 404，客户再打开显示「链接已失效」。

### 安全与防回归

- 公开报价响应继续保持白名单：无成本/毛利/返利/内部备注，无 `shareToken`，无任何 `assetId`。
- smoke 新增 12 条：首次查看只记一次且写一条 USER 审计、重复打开不改时间、确认落库、
  重复确认幂等且不覆盖备注、门店侧读得到回执、非法 token 404、跨租户 404、公开响应无内部标识。
- 能力清单 196 → 197 条（新增客户确认接口），19 个分组不变。

## [1.5.1] - 2026-12-15

**安全与语义修正**：公开分享接口不再泄露内部讲解稿，素材流鉴权语义对齐，编辑器拦住「点了没反应」的死配置。

### 修复

- **公开分享响应改为显式白名单 DTO**（`GET /api/public/plans/{token}`）：
  以前直接返回 `plan.pages`，页结构里的 `narration`（门店内部话术）随公开响应下发 ——
  9 页方案的内部话术原文谁都能读。现在**逐字段构造**：页只给
  `type/heading/subtitle/body/bullets/quote`，点位只给 `name/category/room/x/y`，
  户型图与视频只给**按 token 的流地址**（`floorplanUrl` / `renderedFloorplanUrl` / `videos[]`），
  **不含任何素材 id**。以后 `PlanPage` 再加内部字段也不会漏。
  登录态 `PlanReader` 仍走 `detail()`，讲解稿不受影响；离线导出继续排除 `narration`。
- **素材流无 token / 坏 token 统一 404**（`GET /api/media/assets/{id}/file`）：
  与公开演示素材流语义一致。401 会让 `<img>/<video>` 裂图并在控制台报错，
  还会通过状态码差异泄露「这个 id 存在，只是你没权限」。
- **编辑器拦截无效模式**：同一区域两个模式的图片/亮度/色温完全相同时，
  前端保存前与服务端 zod 都报「模式之间至少要有可见差异」，不再存成点了没反应的死配置。

### 防回归

- smoke 新增 7 条：公开响应序列化后不含 `narration`、不含任何 `assetId`、不含内部备注字段；
  分享页仍能拿到页序/演示/报价/视频地址等必需字段；跨租户仍 404；
  素材流无 token 与坏 token 均 404；重复模式保存 400；分享页视频只给地址不给素材 id。

## [1.5.0] - 2026-12-15

**HTML 交互演示**：客户分享页从「静态长图」变成可以真点的演示（点主卧的「睡眠模式」画面变暗），
并新增单文件离线 HTML —— 双击即开、零外部请求。PPTX / PDF 保持静态件，不做伪交互。

### 数据与接口

- `PlanProject` 新增 `interactiveDemo`（可空 JSON）：一张底图 + 若干**归一化矩形**区域
  （x/y/w/h，0~1），每个区域一组模式（模式名 + 替身图素材 id，或亮度/色温参数）
- 新增 `PATCH /api/plans/{id}/demo`（`content:generate`）：zod 形状校验（区域 ≤12、每区域模式 ≤6、
  矩形不得越界、每个区域至少一个「点了会变」的模式）；素材必须属于本租户；
  版本号 +1、校对状态失效；`demo: null` 清空
- 分享接口 `GET /api/public/plans/{token}` 下发 `interactiveDemo`（区域 + 模式 + 按下标的流地址），
  素材 id 一律不下发；脏数据读回降级为 `null`，分享页退回静态长图
- 新增公开资产流 `GET /api/public/plans/{token}/demo-base` 与 `/demo/{zone}/{mode}`：
  只按 shareToken 解析、`Cache-Control` 1 小时、单图 12MB 上限、租户归属二次校验
- 迁移 `20261215120000_plan_interactive_demo`：`ADD COLUMN IF NOT EXISTS`，可重复执行、不丢现有数据
- 素材清理的「仍被引用」集合纳入演示底图与模式图（漏收会被当垃圾删掉，分享页当场裂图）

### 在线交互查看器

- 新增 `components/PlanInteractiveViewer.tsx`：独立交互层，**不改 `PlanSlide`**（避免污染
  PPTX / PDF 两条静态出口）；页序仍走 `lib/planPages.deliverPages`，演示页插在「空间动线」之后
- 翻页 / 全屏 / 键盘（← → Home End F Esc）/ 触屏左右滑动；模式切换用层叠 `opacity` 交叉淡化，
  尊重 `prefers-reduced-motion`；模式按钮带 `aria-pressed`，热区与按钮触控目标 ≥44px
- 没有替身图的模式按灯光参数给底图**同一位置裁切后加滤镜**，睡眠/明亮不传图也能演示
- 分享页：有演示数据时用查看器，没有时保持原来的静态长图（老方案行为完全不变）
- 门店侧：方案编辑新增「配置互动演示」编辑器（`components/PlanDemoEditor.tsx`）——
  选底图、在图上拖框区域、每区域传模式图（自动压缩）或调亮度/色温，预览与分享页同一套组件

### 单文件离线导出

- 新增 `lib/planHtml.ts`（纯函数）+ `lib/planHtmlExport.ts`（浏览器取图/压缩/下载）；
  分享页与方案编辑都可导出，图片内联为 `data:`（长边 1600、WebP q80，不支持时回落 JPEG）
- 标题/要点/正文全部 HTML 转义；**不导出内部讲解稿 `narration`**；CSP `default-src 'none'` 兜底
- 体积预算 8MB：超预算按「视频封面 → 模式图 → 页面配图 → 演示底图」顺序丢图，
  **页面一条不删**，并在文件顶部写明省略了什么；视频不内联，保留封面/标题与明确提示
- 新增门禁 `pnpm check:plan-html`（29 条）：外链 0、`src` 全为 `data:`、区域×模式与按钮/图层一一对应、
  恶意标题被转义、无 narration、体积上限、超预算降级不丢页、视频不内联

### 真实验证

- 用**生产代码**生成离线件（1.33MB），headless Chrome 以 `file://` 打开并读页面内亮度探针：
  睡眠模式 **17.9**、明亮模式 **168.9**、原始画面 145.2（睡眠 ≤ 明亮 60%）；
  `externalResources = 0`（同时用 `MAP * ~NOTFOUND` 禁网），页数 4、区域 1、模式按钮 2
- 在线分享页：翻页、热区、模式切换、390 宽触屏滑动（见使用说明）
- smoke 新增 13 条：写演示/版本号/校对失效、矩形越界 400、他租户素材 400、跨租户 404、
  分享页下发区域与模式且不含素材 id、公开流 200/越界 404/无 token 404、脏数据降级、清空生效

### 其他

- 能力清单 193 → 196 条（新增 1 条写演示 + 2 条公开流），19 个分组不变
- 提交前检查新增 `check:plan-html`，CI 的 gate job 同步

## [1.4.6] - 2026-12-15

**导航与状态的两块地基**：全局命令面板、统一异步状态；审计按一次请求归组；antd 6 弃用告警清零。

### 全局命令面板（P0-2）

- `Ctrl / Cmd + K` 唤起，输入即搜；`↑ / ↓` 移动、`Enter` 跳转、`Esc` 关闭
- 顶栏常驻「搜索」按钮：窄屏没有键盘快捷键，也留一个可点的入口
- **入口数据不另建清单**：侧栏入口取 `SIDEBAR_ENTRIES`（label / desc / 分组），
  标题取 `PAGE_TITLES`；侧栏里没有、但能直接打开的页面（开源说明 / 问题反馈 / 灯光问诊）
  由 `PAGE_TITLES` 补上
- 权限过滤复用 `ROUTE_PERMISSIONS` + `effectivePermissions` —— 与侧栏、路由守卫同一张表，
  没权限的入口搜不到，而不是点进去 403
- 只用现有 antd（`Modal` + `Input` + 自绘行），**没有新增依赖**；
  `<List>` 在 antd 6 已弃用，面板里不引入

### 统一异步状态（P0-3）

- 新增 `AppErrorBoundary`：内容区（`resetKey=pathname`）与路由外层各一处。
  单页渲染崩溃不再白屏 —— 侧栏还在，可「重试」或「返回工作台」，控制台留完整组件栈
- 新增 `AsyncState`：**错误优先于空态、加载优先于空态**；有数据时请求失败降级成
  顶部提示 + 重试，不吞掉上一次成功取到的数据
- 先套到产品中心、知识库（本地资料库 + 已入库资料）、我的作品、任务中心、对标情报；
  **请求逻辑与分页语义未改**
- 顺带修掉四处「只弹 toast 留空表」：请求失败与「真的没有数据」不再长得一样

### 审计按 requestId 归组（P0-8）

- 先核对现状：`AuditLog` 已有 `requestId` 字段与索引，拦截器已在请求入口统一写入
  （缺省 `randomUUID()` 并回写响应头），**不需要补字段、也没有迁移**
- 审计页按 `requestId` 折叠：只有一步的请求不显示展开箭头；
  展开看这一次请求的完整步骤（时间 / 动作 / 结果 / 耗时 / 摘要）
- 组内按时间升序、组间按最后一次动作倒序；操作者类型筛选与 requestId 搜索口径不变
- smoke：同一个 `X-Request-Id` 连发两次写请求，断言两次动作能一起取回且 id 一致

### 弃用告警清零

- `/tasks` 的 `Space direction` → `orientation`
- 产品中心分类图标选择器：`onDropdownVisibleChange` → `onOpenChange`、
  `dropdownStyle` → `styles.popup.root`、`dropdownRender` → `popupRender`
- 本地资料库的 `<List>` 换成自绘行（antd 6 已弃用 `List`，官方建议自绘）
- smoke 静态守卫扩到 `Space direction` / `Select·Dropdown dropdown*` / `<List>`，
  并加防呆确认扫描面确实覆盖到这些组件

### 顺带修掉

- 侧栏「内容与工具」补上 `/tasks`：1.4.5 只登记了 `SIDEBAR_ENTRIES` 与路由，
  侧栏菜单漏渲染，用户只能手输路径

### 门禁

- typecheck / check:docs / check:brand / check:templates / check:pptx / build /
  smoke / check:backup 全绿；smoke 862 条断言（861 通过，唯一 FAIL 是品牌官网外网抓取，
  本机无该出口，与本次改动无关）

## [1.4.5] - 2026-12-15

**新增生成任务中心**：一条租户级任务列表接口 + 一个 `/tasks` 页面（侧栏「内容与工具」组）。
解决的问题很具体 —— 出图/出视频是异步的，用户点完只能盯着画布等，
或者切到「我的作品」猜哪一张是刚才那条；失败与「结果待核对」还混在一起。

### 后端：`GET /api/tasks`（分页 + 筛选）

- 租户级只读列表：`page` / `pageSize`（默认 20，上限 100）、`status`、`kind` 三个筛选，
  按 `createdAt desc, id desc` 排序
- **租户隔离是查询条件本身**（`where.tenantId` 恒为当前生效租户），不是取回后再过滤 ——
  后者漏一个分支就会把别家的任务带出来
- 排序带 `id` 兜底：同一毫秒创建的两条任务只按时间排，分页边界上会重复或漏行
- 状态取值与 `GenerationJob.status` 对齐：`pending|running|done|failed|unknown|interrupted|canceled`；
  非法值由 zod 在入口 400 掉，不让脏参数落到 SQL
- 参数校验复用仓库既有的 `ZodValidationPipe`，**没有新增 Redis / SSE / 任何依赖**：
  列表靠前端 5 秒轮询，当前数据量下单次查询是毫秒级，为此引入推送通道不划算
- 与 `GET /api/canvas/tasks` 的分工写在 `tasks.service.ts` 头注释里：
  那条给任务球用（最近 50 条扁平数组、轮询频繁、响应要小），
  这条给任务中心用（分页 + 筛选 + 总数）。合成一条要么让任务球每 5 秒拉分页结构，
  要么让任务中心只能看到 50 条

### 前端：`/tasks` 页面

- 信息架构采用「队列 + Board」：**列表视图**（时间倒序队列）与
  **看板视图**（产物缩略图铺开）一键切换。只借鉴布局与交互，**没有复制任何代码**，
  也没有引入新的界面框架 —— 全部是项目里已有的 antd 组件
- 筛选栏（状态 / 类型）+ 服务端分页 + 总数；手动「刷新」按钮与 5 秒自动轮询并存
- 轮询三个细节：**页面隐藏时不跑**（`document.hidden`，切走还轮询纯属浪费）、
  切回来立即补拉一次、`inFlight` 防重入（5 秒间隔遇上慢请求不会堆叠并发）
- 三态齐全：加载（表格 loading / 卡片骨架）、空态（说明去哪儿发起任务）、
  错误态（无数据时满屏错误 + 重试；有数据时降级成顶部提示，不打断阅读最近的记录）
- **不编造进度百分比**：后端没有 progress 字段，进度条只表达
  未开始 / 进行中（不定态）/ 成功 / 出错四态。编一个 60% 看着热闹，但用户会拿它估时间
- 状态七态映射齐全：`unknown`（额度已扣但没拿到结果）与 `interrupted`（服务重启中断）
  绝不能显示成「失败」—— 前者还能免费补跑一次，后者要重新发起，混成一个词就会多点一次、多扣一笔

### 契约与文档

- 能力清单 **192 → 193 条**（19 个分组不变），新条目登记在 `canvas` 分组：
  `GET /api/tasks`（risk=R，权限 `content:read`）
- README、Agent 接入指南、UI 信息架构研究里的条数同步；`docs/README.md` 的版本徽标
  从 1.4.1 补到 1.4.5（此前三次发版漏更）

### 顺带修掉的两处

- 侧栏「内容提取」被**重复登记了两行**（同一 key、同一文案），菜单会渲染两个一模一样的入口，
  已去重（`sidebarEntries.ts`）
- 新页面的 Alert 用 `title` 而不是 `message` —— antd 6 已改名为 `title`，
  smoke 里那条防呆断言会扫出来

### 门禁

- smoke 新增 **10 条断言**（852/853 通过）：分页结构、新建任务可见、
  时间倒序（canceled 三条 + 整页单调不增）、状态筛选、状态排除、类型筛选、
  分页边界、非法状态 400、**跨租户不可见**
- 排序断言刻意收窄到 `status=canceled` 这个「只有本用例会写」的集合：
  全表口径下租户里可能已有上百条更早/更晚的作业，拿首条做断言只是在赌运气
- `typecheck` / `build` / `check:templates`（146 项）/ `check:docs` / `check:brand`（432 文件）/
  `check:pptx`（6 项）/ `check:backup`（21 项）全部通过

## [1.4.4] - 2026-12-15

**核心业务入口提升为主导航（只动 `apps/web/`）。** 报价、设备布局、智能灯光、短视频工作台
四件事原来各藏在「智能百宝箱」的卡片里，门店每天要用的动作得先进工具箱再找一遍。
本版把它们提为侧栏一级入口，并按业务流重排分组。路由与权限点不变，API 契约不变。

### 侧栏按业务流重排

原来四组按「功能形态」分（AI 超能力 / 设计交付 / 工具与内容 / 系统管理），
现在按**业务流**分五组：

| 分组 | 入口 |
| --- | --- |
| 接单与方案 | 工作台 / 开始接单 / 产品中心 / **智能报价** / 智能方案 |
| AI 创作 | AI 智能体 / AI 画布 / AI 生图 / AI 生视频 |
| 设计与交付 | 平面图与点位 / **设备布局** / **智能灯光** / 页型配图 |
| 内容与工具 | **短视频工作台** / 智能百宝箱 / 我的知识库 / 我的作品 / 对标情报 / 内容提取 |
| 系统管理 | 团队与接入 / 审计与快照 / 个人中心 / 模型配置 |

- 百宝箱里的对应卡片**全部保留**（仍是收藏式入口，只是不再是唯一入口）
- 菜单名、页面 H1、浏览器标签标题仍只有一份数据：入口名写在 `data/sidebarEntries.ts`，
  页面标题与 `document.title` 从 `data/pageTitles.ts` 取；本轮把 `pageTitles.ts` 里
  原先手写的「智能报价 / 短视频工作台 / 智能灯光场景编排」三条删除，改由入口名派生
- **设备布局的标题原本跟着视图变**（设备点位布局 / 灯光点位效果图 / WiFi 热力图），
  菜单名与 H1 因此对不上；现在 H1 固定为「设备布局」，当前视图写在说明行里，
  切换用的 Segmented 仍在右上角
- 权限沿用现有权限点（`quote:read` / `content:read`），**无权限不渲染**：
  受限账号实测只能看到「工作台 / 个人中心」两项，四个新入口均不出现

### 弃用告警清零

- `/benchmark` 剩余 4 处 `<List>`（采集步骤、规则清单、内容结构、差距清单）改为自绘行列表，
  行距与分隔线保持原样
- `/plan-print` 的 `Spin tip` 改 `description`（antd 6 的写法），
  顺带把 `/knowledge`、`/ai 生图`、灯光问诊三处的 `tip` 一并改掉 —— 同一处告警不该留着三份

### 验收

- 1024 / 1440 两档截图：整页、侧栏、内容区**横向溢出均为 0**；23 个入口在 900px 高的
  侧栏里靠内部纵向滚动，不撑出横向滚动条
- 每个路由恰好一个 `h1`，且与菜单名、浏览器标题一致（8 个路由逐条比对）
- 控制台弃用告警 0 条（`/benchmark`、`/plan-print` 各实测一遍）

## [1.4.3] - 2026-12-15

**逐页验收问题修复（只动 `apps/web/`）。** 八项都是真实使用中看得见的问题：首屏被慢接口拖住、
表格在窄屏溢出错位、下拉显示英文枚举、表单被浏览器自动填充、已弃用组件告警、缺少一级标题。
本版不加路由，Agent 能力清单仍是 192 条，API 契约不变。

### 模型配置页首屏不再等模型清单（20s → 秒开）

服务端拉取服务商模型清单要等上游，实测超时返回 503 `LLM_MODELS_TIMEOUT`，一次进页面还发了两次。

- 表单先渲染：配置（`/api/admin/model-config`）一到就出表单，清单改为**独立的异步补拉**
- 清单请求超时压到 **3 秒**（原来按常规接口的 120 秒等），拉不到就按「没有清单」处理
- **同一配置请求去重**：按「地址 + 密钥 + 是否跳过缓存」做键，飞行中复用同一个 Promise，
  成功过的配置直接读缓存 —— 首屏补拉与手点刷新不会再各打一次上游
- 失败提示里补「重新拉取」按钮；模型名始终可手填，不因清单失败堵住保存
- **顺带修掉 `/team`、`/model-config` 的 useForm 未连接告警**：`/model-config` 原来在表单还没挂载时
  就 `setFieldsValue`，改为配置就绪后的 effect 赋值；`/team` 三个表单弹窗由 `destroyOnHidden` 改为
  `forceRender`（打开前不再处于「表单未挂载」状态），「每次打开是空表单」由打开时 `resetFields` 保证

### 表格与两栏布局在窄屏不再溢出

- `/products`：长文本列（品牌型号 / 条码 / SN 规则 / 规格参数 / 布置提示）统一
  `ellipsis: { showTitle: true }`；操作列由文字按钮改**图标按钮 + Tooltip**、宽度 168 → 96 并固定右侧
  —— 1024 档「复制到我的库」被截断的问题随之消失
- `/plan`：客户资料步骤的两栏由 flex 改 grid `minmax(0, 560px) minmax(0, 1fr)`，
  右栏 `minWidth: 0`，风格卡区域在栏内横向滚动；**整页不再横向滚动**，风格卡不再被裁

### 文案与可访问性

- `/feedback` 状态下拉显示英文 `open`：原因是 `value` 是英文枚举而 `options` 里只有「下一状态」，
  没有匹配项时 antd 直接渲染原始值。现在把「当前状态」作为中文选项一并列出（待处理 / 处理中 /
  已解决 / 已关闭，不可选），与右侧标签一致
- `/team` 新建成员表单加 `autoComplete="off"`（姓名 / 手机号），初始密码改 `new-password`，
  浏览器不再把管理员自己存过的账号密码灌进「新建成员」
- `/knowledge` 换掉 antd v6 已弃用的 `<List>`（两处，改自绘行）；`/benchmark` 里的 `<List>`
  不在本批范围，仍待迁移
- **一级标题**：1.4.1 已修「浏览器标题按路由变化」；本版补上缺失的 `h1` ——
  `PageHeader` 由 `level={4}` 改 `level={1}`（样式压回 22px 不改版式），工作台对话态、
  智能方案、客户分享 / 报价页各补一个 `h1`。打印视图（`/plan-print`）保持原样：那是给
  PDF 输出的纸张视图，不参与站内导航

## [1.4.2] - 2026-12-15

**运行时依赖漏洞补丁：high / critical 清零。** 三条公告全在**间接依赖**上，
所以只动 `pnpm-workspace.yaml` 的 `overrides`，**没有升级任何直接依赖**
（exceljs / @ant-design/x / argon2 的版本与 API 面都不变）。
能力清单仍是 192 条，本版对 Agent 与界面都没有行为变化。

### 审计口径与结果

```bash
pnpm audit --prod --registry=https://registry.npmjs.org
```

必须显式指定官方源：走国内镜像时该端点不存在，会得到「查不了」而不是「没有漏洞」。

| 时点 | critical | high | moderate | 合计 |
|---|---|---|---|---|
| 修复前 | 1 | 4 | 2 | 7 |
| 修复后 | 0 | 0 | 1 | 1 |

剩下的 1 条 moderate 是 `glob`（见文末「残余风险」），本轮按计划不动。

### 三条 override

| 包 | 公告 | 修复版 | 顶到 | 链路 | 为什么是运行时风险 |
|---|---|---|---|---|---|
| `unzipper` | Zip Slip 任意文件写 | `>=0.12.5` | `0.12.5` | `exceljs>unzipper` | 内容提取会真的解包用户上传的 xlsx |
| `dompurify` | SAFE_FOR_TEMPLATES 绕过（嵌套 `<form>`） | `>=3.5.0` | `3.5.1` | `@ant-design/x>mermaid>dompurify` | 前端渲染链路，浏览器里执行 |
| `cross-spawn` | Windows 命令注入 / 参数注入 | `>=7.1.1` | `7.1.2` | `argon2>cross-env>cross-spawn` | 落在生产依赖树里 |

写法沿用仓库纪律：**精确版本选择器**（`unzipper@0.10.11: 0.12.5`），不是整包覆盖 ——
整包覆盖会把项目里已经修好的解析一起降级。选择器左侧不支持 `>=` 形式，
所以「提升到 >=X」在文件里表达为「把当前解析到的具体版本顶到满足 X 的那个具体版本」。

`cross-spawn` 刻意**留在 7.x**（7.1.2 而不是 8.0.0）：`cross-env` 与 electron-builder 的
`builder-util` 都按 7.x 的 API 调用，跨大版本换来的收益为零（7.1.2 已覆盖全部公告）。

### 兼容性不是靠「audit 变绿」证明的

版本号变绿只说明**声明**上合规，能不能跑要实际调用。三条都做了实测：

1. **unzipper 0.10 → 0.12 是跨次版本**（0.x 不承诺兼容），而 exceljs 4.4.0 声明的是 `^0.10.11`。
   实测两条读路径都正常：`workbook.xlsx.load(buffer)` 读回单元格值；
   流式 `WorkbookReader`（走 `unzip.Parse({forceStream:true})`）逐行读回数据。
   `unzip.Parse` 在 0.12.5 里仍在，没有变成 ESM-only。
2. **cross-spawn 7.1.2**：`pnpm install` 时 argon2 的 `cross-env` 安装脚本实际 spawn 成功
   （日志里 `argon2 install$ cross-env ZERO_AR_DATE=1 node-gyp-build` → Done），
   说明 7.x 的 spawn 语义没变。
3. **electron-builder**：`electron-builder --version` → `26.18.0`，其依赖树
   （`builder-util>cross-spawn`）能正常加载，打包链路没有被这次 override 破坏。

### 门禁

- `pnpm install --no-frozen-lockfile`：overrides 变了必须重写 lockfile；
  `--frozen-lockfile` 会直接报 `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`（这是设计，不是故障）
- `pnpm typecheck` / `pnpm build` 通过；lockfile 里 `cross-spawn` / `dompurify` /
  `unzipper` 各自只剩**一个**版本（7.1.2 / 3.5.1 / 0.12.5），没有新旧版本并存
- `pnpm smoke`：842/843（唯一失败项是「品牌官网抓取」那条外网用例，
  本机无该站点的外网出口，与依赖改动无关；其余含内容提取的用例全绿）
- `check:docs` / `check:brand` / `check:templates`（146 项）/ `check:pptx`（6 项）/
  `check:backup`（21 项）全部通过

### 残余风险（明确记录，不在本版处理）

`glob@7.2.0`（链路 `exceljs>archiver>archiver-utils>glob`，moderate：
`root`/`cwd` 含花括号时绝对路径 `ignore` 规则被静默忽略）。
修复版是 `>=14.0.6`，**跨三个大版本**；archiver 用的是 `glob(pattern, opts)` 的回调式调用，
14.x 只保留 Promise API 与命名导出，硬顶上去会让**交付包打包（PPTX/zip）在运行期崩**。
触发该公告还要求攻击者能控制 glob 的 pattern 与 ignore 内容，收益远小于风险 ——
留待下一轮单独评估，或等 archiver 自己抬下限。

## [1.4.1] - 2026-12-15

**安全加固第一轮：注册默认关闭、模型 Key 加密落库、API 默认只听回环、安全响应头、可回滚的升级脚本。**
五项改动都朝同一个方向：**不配置时的默认行为必须是安全的**。能力清单仍是 192 条（本轮不加路由），
所以 Agent 侧契约不变，升级不需要改任何客户端。

同一版本还合入**前端 UI 一轮**（只动 `apps/web/`）：全站宽屏响应式、主题 token 化、31 个页面逐页审计。
它与安全改动互不依赖，可以独立回退。

### 前端 UI 第二轮：双主题对比度、图标与字体许可、标题集中化

逐页截图比对（首页 / 登录 / 产品中心 / 方案 / 报价 / 模型配置 / 团队 / 审计 × 明暗两套 = 16 张），
并对每段可见文字按「实际底色 + 计算色」算 WCAG 对比度。修复前单页最多 29 处低于 AA 4.5:1，
修复后为 0 处（仅剩禁用按钮，WCAG 1.4.3 明确豁免「非活动控件」）。

- **深色主色提亮**：`#4F46E5` 在深色下被压成 `#463FC6`，作为文字落在深底上只有 1.92:1。
  新增 `BRAND_PRIMARY_DARK = #9D97FF`，选中菜单/标签页文字改 `#CDC9FF`（8.6:1）；
  主按钮底变浅后白字只剩 3.3:1，改深墨字（5.0:1）
- **文字六档重设**：说明文字、小字、占位符、链接、提示条、错误文字分别给明暗两套值，
  逐条落在 4.5:1 以上（依据写进 `theme/tokens.ts` 的注释）
- **表格空态**：`locale={{ emptyText: '暂无 xx' }}` 这类纯字符串被 antd 当最弱一级文字渲染，
  浅色 1.83:1、深色 2.24:1，改走 `--ant-color-text-description`（1 条 CSS 规则覆盖全部表格）
- **步骤条序号**：深色下白字压在浅靛蓝底上只有 3.3:1，`Steps` 没有暴露该色 token，
  用 `html[data-theme='dark']` 兜一层
- **模型配置页读取失败**：原来只剩标题与空白，现在给出原因与「重新读取」按钮；
  接口返回结构异常时也不再整页崩（在数据入口处判一次）
- **图标**：只用 `@ant-design/icons`（MIT，30 个文件）与 `lucide`（ISC；其中源自 Feather 的图标 MIT），
  自绘 SVG 仅任务球与灯光时间轴两处；无图标字体、无外链图标 CDN
- **字体**：仓库与构建产物内无任何 woff/ttf/otf，字体栈单一来源（`styles.css`）+ 系统字体优先
- **标题集中化**：新增 `data/pageTitles.ts`，侧栏菜单名、页面 H1、浏览器标签标题共用一份数据
  （入口名真源在 `data/sidebarEntries.ts`）；修掉 3 处已漂移的命名：
  「AI 生图/AI 图片生成」「AI 生视频/AI 视频生成」「团队与接入/团队与机器接入」

### 注册默认关闭：`REGISTRATION_MODE`（closed | invite | open）

`POST /api/auth/register` 此前是**公开且永远开着**的：装完部署到公网，任何人访问一次就能
在库里开一个租户、拿走一份默认额度、往里写数据。对一个自部署系统来说这不叫功能，叫缺口。

- 新增 `REGISTRATION_MODE`，**默认 `closed`**：注册接口返回 403 `REGISTRATION_CLOSED`
- `invite` 模式要求请求体带 `inviteCode` 且与 `REGISTRATION_INVITE_CODE` 一致，
  否则 403 `REGISTRATION_INVITE_CODE_INVALID`；**邀请码未配置时一律拒绝**（不存在「空码即放行」）
- `open` 模式保留老行为，供本地开发与内部试用
- 邀请码比对走 **SHA-256 摘要 + `timingSafeEqual`**，不是 `===`：
  逐字符短路比较的响应时间差可以被用来猜码，限流只是兜底、不是理由
- **管理员建号（`POST /api/team/members`）与种子管理员不受影响**：closed 只是关掉「自助注册」，
  不是关掉「有人给你开号」。这也是默认值敢定成 closed 的前提
- 开关判断放在 `register()` 的**第一行**：closed 时连「这个手机号是否存在」都不该告诉对方

### 模型 Key 静态加密：AES-256-GCM + `SECRETS_KEY`

`ModelSetting.config.apiKey` / `comfyApiKey`（以及 `ModelProfile.scopes` 里的同名副本）
此前以**明文**落库。库一旦被拿走（备份文件、误共享的 `pg_dump`、拷走的卷），
客户自己付费的模型 Key 就等于直接泄露，而代价不由我们承担。

- 用 Node 原生 `crypto` 实现 **AES-256-GCM**（零新增依赖），密文格式
  `enc:v1:<iv b64>:<tag b64>:<密文 b64>`；前缀带版本号，将来换算法可以按行判断
- `SECRETS_KEY` 经 SHA-256 派生 32 字节密钥（任意长度口令都可用）
- **写入加密、读取解密**，解密集中在 `ModelConfigService.read()` 一处：
  chat / image / video / knowledge 四条链路都从这里取数，一处覆盖全部
- **兼容旧明文**：没有 `enc:v1:` 前缀的值按明文原样返回，升级不会把线上 Key 变成空
- **启动迁移**幂等：每次启动扫描两张表，把历史明文行就地转密文，已加密的跳过；
  迁移日志只打行数，**不输出任何密钥内容**
- 保存配置时以**库里的原始行（密文）**为合并基准：若按解密值合并，一旦 `SECRETS_KEY`
  缺失（解密得空串），用户只改个 Base URL 就会把整行密文覆盖成空 ——
  「密钥自己消失」是最难排查的一类故障
- 未配置 `SECRETS_KEY` 时**不加密也不报错**，只告警一次：老部署不该因为少一个变量就起不来；
  但也不让人误以为「已经加密了」
- 解密失败（换过密钥 / 密文损坏）返回空串并告警，**不抛异常**：
  这条链路在模型配置页的热路径上，抛异常会让整页 500，反而看不到是哪一条坏了

### API 默认只监听本机：`HOST`

`main.ts` 原先把 `0.0.0.0` 写死在 `app.listen()` 里。现在读 `HOST`，**默认 `127.0.0.1`**。

- 容器部署：compose 显式传 `HOST=0.0.0.0`（容器内不绑 `0.0.0.0`，nginx 与宿主都转发不进来）
- 桌面端：`apps/desktop/src/api.ts` 早已显式传 `HOST=127.0.0.1`，两条路径都不依赖这个默认值
- 只有「不用 compose、直接 `node dist/src/main.js` 跑在服务器上」才需要在 `.env` 里改成 `0.0.0.0`

### 安全响应头（API 中间件 + nginx）

- API 侧新增零依赖中间件（不引入 Helmet，5 个静态头不值得多一个可配置全家桶）：
  `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、
  `Permissions-Policy`（关掉摄像头/麦克风/定位）、CSP
- CSP 用 **`Content-Security-Policy-Report-Only`**（只上报不拦截）：直接强制会打断
  AntD 6 的运行时样式注入与 `/api/docs` 的 Swagger UI，而这类问题只在真实浏览器里出现
- 中间件挂在 `AppModule.configure()` 而不是 `main.ts`：smoke 门禁直接 `NestFactory.create(AppModule)`
  起服务、不经过 `main.ts`，挂在模块里门禁才能真的断言到这些头
- nginx 侧同样的四项头 + 报告模式 CSP，用 `apps/web/security-headers.conf` 片段**在 server 与
  三个自带 `add_header` 的 location 里各 include 一次**：
  nginx 的 `add_header` 是「继承即全有全无」，location 里只要自己写了一条 `add_header`
  （`/assets/`、`/index.html`、`/` 都写了 `Cache-Control`），server 级那批就**全部失效**
- CSP 里刻意保留 `style-src 'unsafe-inline'`（AntD 需要）与 `img-src data: blob:`
  （上传预览与生成结果用 blob URL）；不写 `report-uri`，收集端点会新增一条公开路由，
  为一个观测动作扩 API 面不划算

### 升级与回滚：`deploy/upgrade.sh`

一条命令按固定顺序执行：**备份 → 构建 → 迁移 → 重启 → 健康检查 → 失败自动回滚**。

- 为什么不手工升级：顺序错一步就不可逆 —— 先 `up -d` 后备份，等于把新库盖在旧库上；
  先迁移不留旧镜像，回滚时没有可退的版本
- 备份复用 `scripts/backup-full.sh`（`pg_dump` + uploads 卷 + sha256 清单），
  备份失败**立即中止且不碰任何东西**
- 迁移用新镜像单独跑 `prisma migrate deploy`，**不依赖 api 容器启动时自动迁移**：
  容器启动是「迁移 + 种子 + 监听」一整条，失败时容器反复重启、日志被循环刷掉，
  而且此时已无法退到旧镜像的 schema 认知
- 健康检查走**前端入口** `http://127.0.0.1:5173/api/health`（nginx → api 反代）而不是直连 3080：
  容器都起来了但反代配错时直连照样绿、用户那边全是 502
- 回滚做三件事：按快照恢复库与 uploads（`--merge`，多出来的文件不删）、按镜像 ID 把旧 tag 打回、
  重启并**再验一次健康**（回滚本身也可能失败，不能只报「已回滚」）。
  退出码：0 成功 / 1 已回滚 / 2 需人工介入
- 回滚的定义是「回到升级前那一刻」，升级**期间**新写入的数据会一起回退 ——
  所以升级要选没人用的时段做（写进运维手册）

### 界面：全站宽屏响应式与主题 token 化

后端能力不变，本轮只收口前端长期积累的三类问题：宽屏留白、硬编码样式、页面间不一致。

- **宽屏**：主容器本来就没有 `max-width`，但有 8 个页面各自手写 `width:100%; paddingBottom:24`，
  这次统一到 `pageContainerStyle`。页面留白从固定 24px 改为 `clamp(12px, 1.6vw, 32px)`
  （1366 ≈ 22px、1920 ≈ 30px、2K/4K 封顶 32px），顶栏左右留白与正文同源，标题不再比正文更靠里
- **实测**：23 条受保护路由 × 6 个宽度（375 / 768 / 1366 / 1920 / 2560 / 3840）共 138 组，
  横向滚动 0 组；`/login` 单独测 1366–3840 同样为 0。测量走真实浏览器加载 `dist/` 产物，
  判据是 `documentElement.scrollWidth` 与 `window.innerWidth` 的差值
- **栅格与表格**：卡片网格统一 `minmax(min(Npx, 100%), 1fr)` —— 原来 `minmax(300px, 1fr)`
  在 320px 屏上比可视区还宽，会顶出横向滚动；27 张表格全部补 `scroll={{ x: 'max-content' }}`；
  接单页 28 个 `Col span` 补齐 `xs / sm / md` 断点（原先手机上三列挤成 100px）
- **侧栏**：折叠状态写入 `localStorage`，刷新不再弹回；顶栏高度、页面留白、侧栏宽度都走 CSS 变量
  （`--app-header-height` 等），并统一改用 `100dvh`，移动端地址栏收放不再多出一条滚动
- **主题 token**：品牌色收敛为 `tokens.BRAND_PRIMARY` 单一来源 —— 登录页原写 `#5B5BF0`、
  主题是 `#4F46E5`，同一个产品登录前后是两个紫；`ImageCanvas` 里 7 处 `rgba(28,27,46,…)`
  在深色主题下几乎不可见，改成语义 token；重命名弹窗的原生 `<input>` 换成 AntD `Input`
  （原边框硬编码 `#d9d9d9`，深色下是一条亮灰边）
- **字体栈**：`system-ui` 置顶，其后是 `Inter`（SIL OFL 1.1）与 `Noto Sans SC` /
  `Source Han Sans SC`（SIL OFL 1.1），Linux 兜底 `WenQuanYi Micro Hei`。
  **仓库仍不打包任何字体文件**，只按名引用；来源与许可证写进 `apps/web/src/styles.css` 注释
- **页面审计**：31 个页面逐页过布局、层级、留白、对齐、响应式。21 页有实际修改
  （统一根容器、手写标题块改 `PageHeader`、补表格横滚、去硬编码色），10 页审计通过未改
- **刻意保留的宽度上限**：客户分享页（960 / 920）与打印视图（1280）是文档阅读宽度，
  全屏幻灯片舞台保留 1280 —— 这四处不铺满是有意的，不是漏改
- **门禁**：`pnpm --filter @app/web typecheck`、`build`、`pnpm check:templates`（146 PASS / 0 FAIL）
  全绿；另跑 `check:docs`、`check:brand` 亦通过。测量只在空数据下做，真实数据的长文本与宽表格未覆盖

### 门禁

- 新增 **18 条 smoke 断言**：注册开关 6 条（默认 closed、closed 带码也拒、invite 无码/错码/对码、
  open 放行）、安全响应头 3 条（四项头齐全、CSP 是 Report-Only 且未启用强制 CSP、
  放行内联样式）、密钥加密 9 条（落库为密文、库里无明文、读取能解密、往返一致、
  旧明文透传、篡改返回空、随机 IV、迁移转密文、迁移幂等）
- `pnpm smoke` 的脚本环境补 `REGISTRATION_MODE=open`（本文件后续用例依赖自助注册）
  与 `SECRETS_KEY`（加密链路必须有密钥才可测）

## [1.4.0] - 2026-12-14

**许可回归真开源（AGPL-3.0）+ 原生 MCP 端点 + 依赖跟进 2026-12 最新稳定版**。
本轮按「开源要求 + 2027 Agent 协作」重新校准：许可从 PolyForm Noncommercial（禁止商用、非 OSI 认可）
改为 **GNU AGPL-3.0**——商用免费，但二次开发对外提供服务必须同样开源；同时新增 MCP 协议端点。
能力清单 **191 → 192 条**（仍是 19 组 / 27 破坏性），README 与《Agent 接入指南》的数字同步。

### 许可：PolyForm Noncommercial → GNU AGPL-3.0

1.3.14 曾把许可改成 PolyForm Noncommercial 1.0.0，与「免费商用、避免白嫖」的目标直接矛盾：
它禁止商业用途，且不是 OSI 认可的开源许可 —— 严格说那不算开源项目。

- **LICENSE 替换为 AGPL-3.0 完整正文**（`AGPL-3.0-or-later`，逐字取自 FSF 官方文本，696 行）
- **口径统一**：README / NOTICE / COMPLIANCE / CONTRIBUTING / 文档索引 / 架构说明全部改口，
  不再自称「源码公开、禁止商用」
- **四个 package.json 的 `license` 字段**统一为 `AGPL-3.0-or-later`
- **`check:brand` 增加法律正文豁免**：LICENSE 里必然出现 `Free Software Foundation, Inc.`
  与 fsf.org（AGPL 要求随附原文），对 **LICENSE 单独豁免公司名一项**，
  商标符号 / 本机路径 / 过程自述仍照常检查 —— 不靠放宽全局规则来蒙混过关

**许可含义（写进 README 与 NOTICE）**：
个人、门店、企业都可免费使用、修改、分发，**包括商业使用**；
但**改了之后对外提供网络服务，必须把改后的源码同样开源**；只有想闭源分发才需要另行授权。

### 新增：MCP（Model Context Protocol）端点 `POST /api/mcp`

面向 2027 年的 Agent 协作。支持 MCP 协议的主流 Agent 客户端
**不需要任何适配代码**就能接管全部能力。

- **零依赖手写 JSON-RPC 2.0**：MCP 的 Streamable HTTP 核心只有 `initialize` / `tools/list` /
  `tools/call` / `ping` 四个方法。不引入 `@modelcontextprotocol/sdk`（省 1MB+ 依赖与会话管理），
  因为需要的行为（鉴权 / 权限 / 审计 / 幂等 / 限流）在现有 REST 管道里已经全部存在
- **工具列表来自现有能力清单**：`GET /api/products` → 工具名 `get_products`；
  REST 新增接口只要写进 `MANIFEST` 就自动出现在 MCP 里，不存在两套口径
- **转发到本机 REST 而不是直接调 service**：MCP 与普通客户端走**同一条**守卫链，
  不会出现「MCP 绕过权限校验」或「MCP 漏审计」的双实现漂移
- **权限不放大**：`tools/list` 按调用者权限过滤（viewer 看不到发 Key / 删数据类工具）；
  越权调用返回 `isError: true` 且正文含 403，与直接调 REST 一致
- **报错是工具级**：未知工具 / 失败用 `result.isError` 而不是 JSON-RPC 顶层 error，
  模型能看到原因并自我纠正，不会整轮中断
- **通知按规范处理**：`notifications/initialized` 这类无 `id` 请求返回 202 且无正文
- 新增 8 条 smoke 断言覆盖上述行为（含「MCP 不能绕过 RBAC」这条越权用例）

### 依赖：跟进 2026-12 最新稳定版

逐包核对 npm 最新稳定版（不采用 RC）：

| 包 | 变更 | 说明 |
|---|---|---|
| TypeScript | web `6.0.3 → 7.0.2`；api 维持 `6.0.3` | **TS 7.0 只发 `tsc` 可执行文件，不暴露 programmatic compiler API**，Nest CLI 明确要求 TS 6（7.1 才恢复）。前端走 rolldown 不需要该 API，故 web 跟进 7、api 保守留 6 |
| antd | `6.7.2 → 6.7.3` | patch |
| Vite | `8.4.0 → 8.4.2` | patch（8.4 线最新） |
| lucide | `1.84.0 → 1.91.0` | minor，图标库 |
| jsdom | `31.0.1 → 31.2.0` | **不取 31.3.0**：该版本发布仅 16 小时，未过项目自身的 24h 供应链窗口（`minimumReleaseAge`），按规则不使用无效豁免 |
| @nestjs/* / Prisma / React / zod / pdfjs-dist | 保持不变 | 已是最新稳定版（Prisma 8 仍是 RC，不追） |

### 修复：`build` 脚本未生成 Prisma Client

`pnpm install` 会重建 `node_modules` 链接，之后直接 `nest build` 会因 Prisma Client 缺失
报一排「Property 'product' does not exist on type 'PrismaService'」。api 的 `build` 改为
`prisma generate && nest build`，与 Dockerfile 一致，避免 CI/新机器上必踩。

### 审查结论（本轮全量核对）

- **无同类开源竞品**：调研 GitHub / 开源目录后确认，「门店获客 → 方案 → 报价 → 交付」这条
  业务链路的开源项目是空白；同类只有 IoT 控制侧（ESP RainMaker / HomeGenie / openHAB）。
  其中 **openHAB / HomeGenie 都用 MCP 把能力暴露给 AI** —— 这就是本轮加 MCP 的依据
- **代码侧审查**：191 条能力清单与真实路由双向零漂移；扣费入口均有幂等；
  破坏性操作有快照与自动快照兜底；跨租户访问统一 404
- **磁盘/内存/日志**：仓库无 >5MB 已跟踪文件；容器内存 296MB(api)/17MB(web)/86MB(db) 正常；
  清理了 `.tmp-verify/` 临时目录；日志为 json-file 轮转（10MB×3）

### 验证

- `typecheck`（api TS 6 / web TS 7）✓
- `build`（api nest + web tsc+vite + desktop tsc）✓
- 真 Postgres + 真 HTTP smoke：**825/825**
- `check:docs` / `check:brand`（418 个已跟踪文件）/ `check:templates` / `check:pptx` / `check:backup` 全绿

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
  客户从 `https://example.com` 访问，示例就是这个地址；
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
  `127.0.0.1:3080` / `example.com` / `192.0.2.10:60988`（桌面端随机端口）/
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
