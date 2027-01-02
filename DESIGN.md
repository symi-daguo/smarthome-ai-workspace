# DESIGN.md · 智能家居 AI 工作台设计契约

## 0. 文档信息

| 字段 | 值 |
|---|---|
| 项目名 | 智能家居 AI 工作台（`smarthome-ai-workspace`，仓库路径 `/Volumes/hasskit/codex/aisaas`） |
| 技术栈 | React 19.3.1 + Ant Design 6.7.5 + `@ant-design/x` 2.10.0 + Vite 8.4.6 + TypeScript 7.1.2；NestJS 12 + Prisma 7 + PostgreSQL 18；Electron 桌面端 |
| 图标 / 图表 / 动效 | 图标 `@ant-design/icons` 6.3.4 为主、`lucide` 1.96.0 辅助；图表为自研 SVG（`TrendPanel` 等），不引图表库；动效为 CSS 过渡与 Ant Design 内置动画，不引重型动效库；地图 MapLibre GL 6.23.1 |
| 主色 / 品牌色来源 | `--color-primary`（浅 `#3F4AB5` / 深 `#A9B4FF`），源头 `apps/web/src/theme/tokens.ts` 的 `BRAND_PRIMARY` / `BRAND_PRIMARY_DARK`，与 `apps/web/src/tokens.css` 同值（`pnpm check:design` 校验） |
| 主题 | 浅色 / 深色两套，`html[data-theme='light']` 与 `html[data-theme='dark']` 切换，默认 `auto`（跟随系统）；切换只走 token（§11） |
| 规范版本 | v1.1（2027-01-02，随 1.8.5 清零全部例外） |
| 维护人 | 项目维护者（`CODEOWNERS` 未单列，随主分支维护） |
| 适用范围 | `apps/web` 全部 35 个页面与共享组件、`docs/showcase/index.html` 在线展示页；不包含导出的 PPTX / PDF / 分享页正文排版（它们各有交付模板） |
| 关联文档 | [README](README.md)、[CHANGELOG](CHANGELOG.md)、[使用指南](docs/usage/使用指南.md)、[UI 规范化审查与遗留闭环记录](docs/reviews/1.8.4-UI规范化审查.md)、[协作与发布流程](docs/development/协作与发布流程.md) |

> 本文件是唯一设计契约。与旧样式注释或零散约定冲突时以本文件为准；修改需走变更记录（§17）。
> Token 单一来源：`apps/web/src/tokens.css`（Web 应用）与展示页内联副本（同值，`pnpm check:design` 校验）。

---

## 1. 设计原则（所有取舍以此为准）

1. **清晰优先**：用户一眼知道「这是哪、我在干什么、下一步做什么」。页面标题、返回入口、唯一主动作位置全站一致。
2. **一致**：同一类东西长一样、叫一样、动一样；优先用 Ant Design 6 组件与 `src/components/` 共享组件，不重复造轮子。
3. **层级清楚**：一屏只有一个主操作；信息按主次分区，不靠大字与彩色块堆叠（全站唯一强调色是靛蓝）。
4. **真实**：只用真实数据与真实状态；加载、空、错误、无权限、降级态与正常态同等重要。
5. **响应式**：桌面、平板、手机竖屏都要成立；390 与 1440 同等对待。
6. **克制**：动效服务于理解（路由淡入、选中过渡、地图雷达扫描），不引入与门店工具气质不符的装饰。

---

## 2. 设计 Token（单一来源：`apps/web/src/tokens.css`）

规则：三层结构——**原始值 primitive → 语义 semantic → 组件/兼容别名 component**。页面与组件只引用语义层或 `--app-*` 别名，不写裸 hex、不写随机圆角与魔法字号。`theme/tokens.ts` 是 Ant Design 主题的 TS 镜像，同值由 `pnpm check:design` 校验；字体栈唯一来源是 `tokens.css` 的 `--font-sans`（`theme/fonts.ts` 用 `?raw` 提取）。

### 2.1 颜色

| 语义 token | 浅色主题 | 深色主题 | 用途 |
|---|---|---|---|
| `--color-bg` | `#F6F6F7` | `#08080A` | 页面底 |
| `--color-surface` | `#FFFFFF` | `#141416` | 卡片 / 面板 |
| `--color-surface-2` | `#FFFFFF` | `#1B1B1E` | 浮层 / 次级面板 |
| `--color-text` | `#121214` | `#F4F4F5` | 正文（对比度 > 15:1） |
| `--color-text-secondary` | `rgba(18,18,20,.72)` | `rgba(244,244,245,.74)` | 次要说明 |
| `--color-text-muted` | `rgba(18,18,20,.56)` | `rgba(244,244,245,.56)` | 弱化元信息 |
| `--color-border` / `--color-border-strong` / `--color-border-soft` | `rgba(18,18,20,.12 / .22 / .07)` | `rgba(255,255,255,.16 / .28 / .08)` | 描边与分隔线 |
| `--color-fill` / `--color-fill-strong` | `rgba(18,18,20,.04 / .07)` | `rgba(255,255,255,.06 / .10)` | 轻底色 / 悬停底 |
| `--color-primary` / `--color-primary-hover` | `#3F4AB5` / `#333D9E` | `#A9B4FF` / `#C3CBFF` | 主操作、选中态、链接 |
| `--color-primary-foreground` | `#FFFFFF` | `#101014` | 主按钮文字（深色浅靛蓝底配近黑墨色保证 ≥4.5:1） |
| `--color-focus-ring` | `#3F4AB5` | `#A9B4FF` | 键盘焦点环（与相邻背景 ≥3:1） |
| `--color-success` / `-bg` / `-foreground` | `#18A058` / `rgba(24,160,88,.10)` / `#FFF` | `#4ADE80` / `rgba(74,222,128,.14)` / `#101014` | 成功状态 |
| `--color-warning` / `-bg` / `-foreground` | `#B45309` / `rgba(180,83,9,.10)` / `#FFF` | `#FBBF24` / `rgba(251,191,36,.14)` / `#101014` | 提醒状态 |
| `--color-danger` / `-bg` / `-foreground` | `#B42318` / `rgba(180,35,24,.08)` / `#FFF` | `#FF8A80` / `rgba(255,138,128,.14)` / `#101014` | 错误 / 危险操作 |
| `--color-info` / `-bg` / `-foreground` | `#3F4AB5` / `rgba(63,74,181,.08)` / `#FFF` | `#A9B4FF` / `rgba(169,180,255,.14)` / `#101014` | 信息提示 |

规则：状态色不得单独作为唯一信号，必须配图标或文字；正文对比度 ≥ 4.5:1，大字 / 图形 ≥ 3:1；品牌色只出现在主操作、选中态、焦点与重点标记，不铺满。

**组件与页面禁止出现裸色值**：`pages/` 与 `components/` 下任何 `.tsx` 不得出现 hex 或 `rgba(...)` 字面颜色（含内联 `style`、SVG 属性、canvas 赋值），由 `pnpm check:design` 强制断言。引用方式：CSS class 用 `var(--color-*)`；DOM 内联 `style` 用 `'var(--color-*)'` 或 `theme/tokens.ts` 的语义常量（`INK` / `SURFACE` / `BRAND_PRIMARY` / `FIXED_COLOR` 与 `whiteAlpha` / `blackAlpha` 等固定媒体叠加常量）；MapLibre / SVG 图层的地图色值统一取 `lib/mapProviders.ts` 的 `MAP_THEME`（引用 `theme/tokens.ts` 主色）。调色板本身只定义在 `tokens.css`、`theme/tokens.ts`、`MAP_THEME`、`customerMap.ts`（`STAGE_COLORS`）、`data/planThemes.ts`、`lib/categoryStore.ts`（品类色板）这几处。

### 2.2 字体与字号阶梯

| token | 值 | 用途 |
|---|---|---|
| `--font-sans` | `system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', 'Source Han Sans SC', 'WenQuanYi Micro Hei', sans-serif` | 默认（不打包字体文件，按名引用系统字体 + OFL 兜底） |
| `--font-mono` | `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace` | 终端命令、代码、令牌 |
| `--text-xs` / `--text-base` / `--text-lg` / `--text-2xl` | 12 / 14 / 16 / 24 px | 辅助 / 正文 / 标题 / 页面标题与大数字（四档，同屏正文层级不超过 4 种） |
| `--leading-tight` / `--leading-normal` | 1.3 / 1.6 | 标题 / 正文 |
| `--font-weight-regular` / `-medium` / `-semibold` | 400 / 500 / 600 | 不滥用 bold |

规则：数字表格与 KPI 用 `font-variant-numeric: tabular-nums`；正文中文行宽 35–45 字；展示页大标题允许 `clamp()` 流体字号。图标字形大小（`Outlined` 等组件上的 `fontSize`）属于图标尺寸（16 / 20 / 24 为主，空态插画 28–40），不计入文字字号阶梯；交付模板渲染器（`PlanSlide` / `QuoteDocument` / 分享页正文）按各自版式缩放（`cqw`），不属界面 chrome。

### 2.3 间距（4/8 栅格）

`--space-1..16` = 4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 / 48 / 64 px。卡片内边距 16–24；区块间距 ≥ 24；窄屏可下调一档但同页保持一致。展示页大区块间距用 64–108（营销页节奏，组件内部仍走 4/8 栅格）。

### 2.4 圆角、边框、阴影

| token | 值 | 用途 |
|---|---|---|
| `--radius-sm` / `--radius-md` / `--radius-lg` / `--radius-full` | 6 / 8 / 12 / 9999 px | 标签 / 按钮与输入 / 卡片与弹窗 / 胶囊 |
| `--border-width` | 1px | 描边优先于重阴影 |
| `--shadow-1` / `--shadow-2` / `--shadow-3` | `0 1px 2px rgba(0,0,0,.04)` / `0 6px 20px rgba(0,0,0,.10)` / `0 12px 32px rgba(0,0,0,.16)` | 浮起 / 浮层 / 最高层；同一 z 层只用同一档 |

### 2.5 动效

`--duration-fast` 120ms、`--duration-base` 160ms、`--duration-slow` 320ms；`--ease-standard: cubic-bezier(0.2, 0, 0, 1)`。只动 `transform` / `opacity` / 颜色；进入 ≤ 320ms；`prefers-reduced-motion: reduce` 下全部压到 0.01ms 并停掉路由淡入、雷达扫描与卡片位移。

### 2.6 断点

| 名称 | 宽度 | 典型设备 | 应用侧现用断点 | 展示页现用断点 |
|---|---|---|---|---|
| xs | < 480 | 手机竖屏 | `max-width: 575px` | `max-width: 520px` |
| sm | 480–767 | 手机横屏 / 小平板 | `max-width: 767px` | `max-width: 760px`（导航折叠上调至 860px） |
| md | 768–1023 | 平板竖屏 | `max-width: 819px` / `max-width: 1023px` | `max-width: 860px` |
| lg | 1024–1279 | 平板横屏 / 小笔记本 | `max-width: 1279px` / `1199px` | `max-width: 1080px` |
| xl | 1280–1439 | 桌面 | 默认（≥ 1280） | 默认 |
| 2xl | ≥ 1440 | 大屏 | 默认 + `min-width: 1600px` 加宽 | 默认（容器 1180px 居中） |

### 2.7 层级（z-index）

只允许 `--z-base` 0、`--z-sticky` 10、`--z-dropdown` 20、`--z-overlay` 30、`--z-modal` 40、`--z-toast` 50、`--z-tooltip` 60 七个档位；禁止随手写 9999。地图内浮层 / 任务球等局部叠放用组件内低档位（2–4），Ant Design 弹窗 / 消息自带层级不手改。

---

## 3. 布局与栅格

- **容器**：应用主内容区为流式布局，两侧 `--layout-page-gutter: clamp(16px, 1.6vw, 32px)`，不设固定封顶；阅读型窄区（登录表单、设置表单）自行限制 360–720px。展示页 `--wrap: 1180px` 居中，手机侧留白 16、平板 20、桌面 32。
- **页面骨架**：顶栏（高 56px，全局搜索 / 用户 / 主题）+ 左侧导航（展开 264px / 折叠 48px，<1024 收起为抽屉）+ 主内容区；页面内滚动，不整页横向滚动。
- **栅格**：首页看板 12 栏 CSS Grid（`--dash-grid`），卡片跨度 4/6/12；≥1024 12 栏，768–1023 8 栏，<768 单列。展示页功能区 4 列 → ≤1080 2 列 → ≤600 单列。
- **页面头部**：`PageHeader` 统一标题（H1）+ 一句话说明 + 右侧唯一主操作；返回入口固定出现在标题左侧。
- **卡片**：同一行等高；头部（标题 + 操作）/ 体 / 脚三段式；正文过长截断并悬浮显示全量。
- **密度**：默认 `controlHeight: 36`、正文行高 1.6；表格支持紧凑；粗指针设备按钮 ≥ 44px。
- **安全区**：`viewport-fit=cover` 下顶部与底部使用 `env(safe-area-inset-*)`。

---

## 4. 响应式与设备矩阵

| 检查项 | 要求 | 现状 |
|---|---|---|
| 必测宽度 | 1440 / 1280 / 1024 / 834 / 768 / 430 / 390 / 360 | 展示页 8 档已逐档量测；应用侧页面在 1440 与 390 走查，共享壳层断点覆盖 575/767/819/1024/1280 |
| 触控目标 | 移动端 / 粗指针 ≥ 44×44 px（含图标按钮与正文内联链接），相邻目标间隔 ≥ 8px；桌面鼠标按钮高 36–40 px | 应用侧 `@media (pointer: coarse)` 统一抬到 44px；展示页所有链接与按钮（含 `.dl-more` 与备案链接）均使用 `--touch-target` |
| 表格 | <768 改为卡片列表或可横向滚动容器（有可见滚动提示）；禁止页面级横向溢出 | Ant Design Table 的 `scroll` 横向滚动 + 卡片化回退 |
| 弹窗 | <640 用底部抽屉 / 全屏；内容超长内部滚动 | 表单类弹窗窄屏单列、底部固定操作 |
| 表单 | <640 单列；标签在上；主按钮全宽或底部固定 | 现有页面表单以纵向单列为主 |
| 导航 | <1024 侧栏收起为抽屉，保留当前页高亮与关闭按钮；展示页 ≤860 折叠为菜单面板 | `MainLayout` 抽屉 / 展示页 `site-nav` 收起（1.8.4 从 760 上调到 860，修复 768 宽右侧按钮被裁切） |
| 文本 | 允许换行不截断；按钮文案不折行；中英文混排留空格 | 长英文标识（如 `AGPL-3.0-only`）用独立字号档不折行 |
| 图片 / 图表 | 最大宽度 100%；图表窄屏精简轴标签 | 自研 SVG 趋势图随容器缩放 |

---

## 5. 组件规范

统一从 Ant Design 6 与 `apps/web/src/components/` 共享组件引用；每个组件覆盖默认 / hover / focus-visible / active / disabled / loading / error（适用时）。

| 组件 | 规格要点 | 禁止 |
|---|---|---|
| 按钮 | 主 / 次 / 幽灵 / 危险 4 级；高度桌面 36–40、粗指针 44（`--touch-target`）；一屏一个主按钮；加载态 | 两个并排主按钮、只有图标无 `aria-label`、无原因 disabled |
| 输入框 | 标签在上、必填星号、帮助文字、错误文字（红 + 图标 + 说明）；高度 36–44 | placeholder 当标签、仅红框无说明 |
| 表单 | 列数随断点降级；提交时定位首个错误；提交防重与成功反馈 | 提交中可重复点击、无成功反馈 |
| 表格 | 表头固定/可排序可辨、分割线、行操作 ≤3（多者收入更多）、空态 / 加载态 | 横向撑破页面、行操作只有图标无 tooltip |
| 卡片 | 等高、圆角 12、阴影 1；整卡可点或明确按钮二选一 | 整卡可点里又套按钮 |
| 弹窗 / 抽屉 | 标题、关闭、遮罩可关、Esc 可关、焦点陷阱、关闭后焦点回触发点 | 遮罩点不动、滚动穿透、嵌套弹窗 |
| Tabs / 分段 | 当前态明确（下划线 + 加粗 + 颜色）；键盘方向键切换 | 仅靠颜色区分 |
| Toast / 提示 | 成功 2s、错误常驻可关；同一消息不刷屏（Ant Design `message` / `notification` 去重） | 用 toast 承载必须阅读的长文本 |
| 标签 / 徽标 | 语义色 + 文字；同一含义同一颜色（八段旅程 / 客户阶段 / 同步状态各自固定） | 同一状态不同页不同颜色 |
| 分页 | 当前页、总数、每页条数、跳页 | 只有上一页 / 下一页无总数 |
| 导航 / 面包屑 | 当前页高亮、层级可回溯、返回入口位置统一（`PageHeader`） | 无高亮、返回位置每页不同 |
| 空状态 | 图标 + 说明 + 一个行动按钮（如「新建客户」） | 只写「暂无数据」 |
| 加载态 | 首屏骨架屏；局部按钮 loading；列表骨架与真实结构一致 | 全屏转圈、无加载反馈 |
| 错误态 | 发生了什么 + 原因 + 下一步（重试 / 返回） | 「系统异常」无操作 |
| 图表 | 标题 + 单位 + 图例；空数据有说明；颜色走语义 token | 3D 饼图、无单位无图例 |

---

## 6. 页面模板（35 个页面组件各归入其一）

| 模板 | 必备元素 | 本项目页面（组件名，共 35 个，无遗漏无重复） |
|---|---|---|
| 首页 / 看板（1） | 顶栏；「今日重点」主区；指标卡等高；每卡有标题 + 查看入口 + 空/加载态 | `Dashboard` |
| 列表页（14） | 页头（标题 + 主操作）；筛选区；表格 / 卡片；分页；空态 | `Customers`、`ProductCenter`、`QuoteStudio`、`PlanStudio`、`ContentExtract`、`KnowledgeBase`、`Benchmark`、`TreasureBox`、`MyAssets`、`Tasks`、`TeamPage`、`AuditCenter`、`TokenCenter`、`AgentMarket` |
| 详情页 / 工作区（4） | 返回入口 + 标题 + 状态标签 + 主操作；关联区；操作留痕 | `OrderStudio`、`ProjectWorkspace`、`DeviceLayout`、`LightingDiagnosis` |
| 表单页 / 创作工作台（7） | 分组标题；必填 / 选填；表单参数区 + 预览区 | `BiographyStudio`、`FloorplanStudio`、`ImageStudio`、`LightingStudio`、`VideoStudio`、`PageImages`、`ImageCanvas` |
| 设置 / 工具 / 说明页（4） | 分组区块；说明 + 当前值 + 操作入口；危险操作二次确认 | `ModelConfig`、`Feedback`、`Roadmap`、`Quota` |
| 登录 / 授权分享（3） | 品牌区 + 表单区（或分享内容区）+ 错误提示 + 加载态 | `Login`、`PlanShareView`、`QuoteShareView` |
| 异常页（1） | 插画 + 一句话 + 返回首页入口 | `Forbidden` |
| 打印导出视图（1） | 固定 A4 分页、隐藏交互外壳 | `PlanPrintView` |

用户要求返回的页面必须有规范返回导航；首页不显示返回按钮。同一产品页头高度、标题位置、操作区位置全部一致。

## 7. 状态与数据（每个数据视图的五态）

| 状态 | 要求 | 本项目落点 |
|---|---|---|
| 加载中 | 首屏骨架屏（与真实布局一致）；局部行内 loading；超过 10s 给「仍在加载」 | Ant Design `Skeleton` / `Spin`；地图底图 9 秒看门狗超时后提示并给重试 |
| 空 | 图标 + 说明（为什么空）+ 主行动；区分「真没数据」与「筛选后为空」 | 各列表空态与筛选空态分别给文案与操作 |
| 错误 | 可理解的原因 + 重试 + 错误码可折叠；不把堆栈给用户 | 全局请求失败提示 + 错误态卡片；分享页坏 token 给中文说明 |
| 无权限 | 明确说无权限 + 联系管理员 / 申请入口 | `Forbidden` 页面 + 路由权限表 `ROUTE_PERMISSIONS` |
| 离线 / 超时 | 保留已加载内容 + 顶部提示 + 重试 | 地图/地理数据源不可达时只降级该块（`boundary: null + reason`），不影响客户标记与筛选 |

规则：所有按钮必须有响应；数字、时间、单位统一格式；禁止写死示例数据上线（展示页的示意图为中性演示数据并在页面显著标注）。

---

## 8. 文案与术语

- 按钮用「动词 + 名词」：`保存更改`、`新建方案`、`生成报价单`；不用无对象的「确定 / 提交」。
- 错误提示三段式：**发生了什么 → 为什么 → 怎么办**。
- 空状态：一句话说明 + 一个下一步；不用卖萌语气。
- 同一概念全站一个词（术语表）：

| 术语 | 含义 | 不要写成 |
|---|---|---|
| 门店城市 | 租户档案里设置的所在城市（`adcode` + 中心点），决定地图默认视角与覆盖圈 | 当前城市 / 我的位置 |
| 覆盖圈 | 以门店城市中心为圆心、半径覆盖整个市域轮廓的圆 | 服务范围圆圈 |
| 小区 | 城市底图矢量瓦片中的居住区（OSM `landuse=residential`） | 社区 / 楼盘 |
| 需求单 | 客户原话解析后的结构化需求记录 | 工单 |
| 方案 | 九页方案骨架（页序唯一来源 `lib/planPages.ts`） | 方案文档 |
| 报价单 | 由点位与产品库推导的报价记录，人工确认前保持「未冻结」 | 报价表 |
| 八段交付旅程 | 接单 → 邀约 → 到店 → 方案 → 成交 → 工程 → 验收 → 售后 | 销售流程 / 阶段 |
| Agent 操作 | 能力清单（`/api/agent/manifest`）里登记的接口操作 | 工具 / 函数 |

- 日期时间统一 `YYYY-MM-DD HH:mm`（Asia/Shanghai），相对时间悬浮显示绝对时间；版本号统一 `v1.8.4` 形式。
- 省略号用 `…`；中文与英文 / 数字混排留空格（品牌名与型号除外）。
- 面向客户的项目不出现内部黑话、接口路径与内部人名；展示页不出现内部实现细节。

---

## 9. 可访问性（基线 WCAG 2.2 AA）

- 对比度：正文 ≥ 4.5:1（`--color-text` / `--color-text-secondary` 达标，展示页页脚说明已从 3.52:1 提到 ≥ 4.5:1），大文本 / 图标 ≥ 3:1，焦点环与背景 ≥ 3:1。
- 所有交互元素可 Tab 到达，`:focus-visible` ≥ 2px 外描边（`--color-focus-ring`，偏移 2px）；弹窗焦点陷阱、Esc 关闭、关闭后焦点还原；展示页 Lightbox 已实现并在检查中验证。
- 语义 HTML：`button` 不写成可点 `div`；表单 `label` 关联 `input`；表格用 `th scope`；图片有 `alt`（装饰图 `alt=""`）；展示页有跳过导航 `.skip` 与唯一 `h1`。
- 不只用颜色表达状态；不自动播放声音；动画遵循 `prefers-reduced-motion`。
- 200% 缩放不出现内容丢失；窗口 320px 宽仍可操作（展示页按 360 验证）。
- 图标按钮必须有 `aria-label`；动态消息有 `aria-live` 提示。

---

## 10. 动效

- 只使用现有生态（Ant Design 内置动画 + CSS 过渡/关键帧），不引入新动效库。
- 只动 `transform` / `opacity`；时长 ≤ 320ms（`--duration-base` 160ms 为默认）；不阻塞操作；列表入场逐项淡入（总时长 ≤ 5s）。
- 页面切换统一 `route-fade` 160ms；弹窗 / 抽屉统一 Ant Design 出入场。
- 禁止：视差大图、滚动劫持、自动轮播、循环闪烁（明暗交替频闪）与抖动。地图门店雷达扫描为连续旋转的扫描范围指示（非闪烁），遵循 `prefers-reduced-motion` 与页内减少动效（`.no-sweep`），属本条款允许的信息动画。

---

## 11. 主题

- 主题列表：浅色 / 深色；默认 `auto`（跟随系统），用户选择持久化在 `localStorage.theme_mode`。
- **只能通过 token 切换**：`html[data-theme='dark']` 覆盖 `tokens.css` 语义值，Ant Design 侧由 `ThemeProvider` 的 `darkAlgorithm` + `tokens.ts` 同值映射；组件不写两套颜色，也不做 `data-style` 假切换。
- 两套主题质量对等：深色背景用层级灰（`#08080A` / `#141416` / `#1B1B1E`）而非纯黑，阴影减弱，地图与图表单独适配（`MAP_THEME`）。
- 品牌色只在主操作、选中态、重点标记与焦点出现，不铺满。
- 展示页的主题即「品牌固定视觉」单主题（深色英雄区 + 浅色内容区，§11 主题列表为单主题项）；它是单文件静态宣传页，内联一份核心语义 token 副本，核心色值由 `pnpm check:design` 与 `tokens.css` 强制同值。

---

## 12. 图标与图片

- **界面图标全站唯一一族**：页面与组件只使用 `@ant-design/icons`（`pnpm check:design` 断言 `pages/`、`components/` 不从 `lucide` 引图标），统一线宽与尺寸档位 16 / 20 / 24。
- 设备品类符号（路由器、门锁、窗帘等 57 种品类 pictogram）是品类字典数据，由 `lib/product-icons.ts` 统一映射为内联 SVG path（数据图形，不是界面操作图标），DOM 与 canvas 点位合成共用同一份定义。
- 图片给出宽高比与 `object-fit` 规则；列表缩略图统一比例；用户上传图入库前压缩（服务端已有上限与转换）。
- 无图时统一占位；禁止裂图；展示页 4 张界面示意为自研 SVG（无第三方 logo 或截图）。
- 图表颜色跟随语义 token（趋势图用主色 + 弱化灰虚线），不用随机色板。

---

## 13. 工程质量

- 控制台 0 error、0 未处理 Promise 拒绝；路由切换不报 warning。
- 禁止在 `style` 内联属性里写字面色值（`pages/`、`components/` 零 hex/rgba，已由 `check:design` 强制）；颜色引用 `'var(--color-*)'` 或 `tokens.ts` 语义常量。尺寸、列数、定位等动态计算值可用内联 `style`。
- 关键页面 / 组件有静态回归或冒烟断言：`check:templates`（前端纯逻辑与结构）、`check:map`（地图投影与覆盖几何）、`check:design`（本契约与数字对账）、`smoke`（接口与页面关键入口）、`build`。
- 字体、图标按需加载；首屏 JS 分包：`react` / `antd` / `x` / `maplibre` 独立 chunk，`chunkSizeWarningLimit: 900`。
- 不引入与既有栈重复的 UI 库 / 时间库 / 状态库（Ant Design 6、dayjs、React 自带状态）；新增依赖须登记许可与理由（[COMPLIANCE.md](COMPLIANCE.md)）。

---

## 14. 审查与验收

**视口矩阵**（本轮覆盖的页面 × 宽度；应用侧走查 1440 与 390、明暗两套；展示页 8 档全量）：

| 页面 \ 宽度 | 1440 | 1280 | 1024 | 834 | 768 | 430 | 390 | 360 | 结论 |
|---|---|---|---|---|---|---|---|---|---|
| 展示页 `docs/showcase/index.html` | ☑ | ☑ | ☑ | ☑ | ☑ | ☑ | ☑ | ☑ | 通过（1.8.4 修复 768 导航裁切、390 两列卡片过窄、指标折行、页脚对比度） |
| 登录页 / 首页看板 / 客户 / 路线图（应用侧） | ☑ | — | — | — | — | — | ☑ | — | 通过（1.8.4 token 迁移后回归，无视觉变化、无控制台报错） |
| 其余页面 | 继承共享壳层与 Ant Design 栅格 | — | — | — | — | — | — | — | 1.7.18 全站审查与 1.8.1–1.8.3 有头走查已覆盖；token 迁移为等值替换 |

**问题分级**：P0（功能不可用 / 数据错 / 严重溢出或遮挡）当天修 → P1（不一致 / 状态缺失 / 移动端不可用）本批修 → P2（打磨）排期。
**验收证据**：真实 Chrome（有头）走查；每项问题给出「问题—改前—改后」或量测值；禁止用静态设计稿冒充实测。
本轮审查记录：[docs/reviews/1.8.4-UI规范化审查.md](docs/reviews/1.8.4-UI规范化审查.md)。

---

## 15. 交付与文档

每次改造必须同步：`DESIGN.md`（契约变更）、`README.md`（对外说明）、`CHANGELOG.md`（版本与影响范围）、`docs/`（验收记录）。清理临时截图与无效文件；对外项目注意脱敏（公司名、内部路径、客户数据、账号密码）。提交信息写清「规范条款 + 页面清单」。
门禁（`pnpm check:design`）校验本文件已实例化、token 齐全且与 `tokens.ts` / 展示页同值、展示页结构项与「操作数 / 页面数 / 版本号」数字对账。

---

## 16. 例外登记

**当前无登记的例外**（1.8.5 已将 1.8.4 的 7 项登记全部闭环）。

1.8.4 登记项的闭环去向（仅作追溯，不再是生效例外）：
- 1.8.4 EX-001（地图 / SVG 字面色值）→ 已收口到 `MAP_THEME` 与 `tokens.ts`，`WarRoomMap.tsx` / `Map2D.tsx` 零 hex；`pages/`、`components/` 全部零 hex / rgba，门禁强制。
- 1.8.4 EX-002（内联样式）→ 内联样式中的颜色字面量已全部替换为 `'var(--color-*)'` 或 `tokens.ts` 常量（门禁断言零内联色值字面量）；剩余内联样式为动态尺寸 / 定位计算，属 §13 规则允许范围。
- 1.8.4 EX-003（展示页主题）→ 已在 §11 明确「品牌固定视觉单主题」为展示页主题定义，token 副本由门禁同值校验。
- 1.8.4 EX-004（雷达循环）→ §10 明确禁止的是「频闪闪烁」，连续旋转的扫描指示在减少动效下静止，不属违规。
- 1.8.4 EX-005（双图标族）→ 经核实界面图标已全部是 `@ant-design/icons`；`lucide` 仅作 `lib/product-icons.ts` 的品类数据图形，§12 已明确边界并加门禁。
- 1.8.4 EX-006（行内链接触控豁免）→ 展示页所有链接（含下载说明内联链接、备案链接）已全部改为 ≥44px 触控高度，不再使用豁免。
- 1.8.4 EX-007（字号档过多）→ 正文四档 12 / 14 / 16 / 24 落地到组件与门禁，图标尺寸不计入文字阶梯，非交付模板文字字号已由 `check:design` 强制校验。


---

## 17. 变更记录

| 版本 | 日期 | 变更摘要 | 影响页面 | 负责人 |
|---|---|---|---|---|
| v1.0 | 2027-01-02 | 初版：建立 DESIGN.md 契约与 `tokens.css`；展示页 token 化与移动端修复；新增 `check:design` | 全部 Web 页面与展示页 | 维护者 |
| v1.1 | 2027-01-02 | 1.8.5：§16 七项例外全部清零（地图/页面组件零裸色值、内联样式零色值字面量、正文四档字号、界面图标单族、展示页链接全部 ≥44px）；顺带修复首页地图图例与署名条重叠、图例按钮字号过小；`check:design` 扩到 42 条断言 | 全部 Web 页面与展示页 | 维护者 |
