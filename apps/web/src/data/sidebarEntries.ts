/**
 * 侧栏入口清单（设置页与侧栏共用的唯一数据源）。
 *
 * 为什么清单要单独一份：
 * 侧栏按可见性过滤后，**设置页要显示的开关必须与侧栏实际存在的入口一一对应**。
 * 两处各写一份的话，迟早会漂移 —— 侧栏加了入口而设置页没有开关，
 * 或者设置页列了开关而侧栏没有对应项，两种都是「配了不生效」。
 *
 * 顺序即侧栏里的显示顺序（按分组）。
 */
/**
 * 分组名 —— 侧栏渲染与设置页清单共用同一份。
 *
 * 为什么要抽成常量：分组名原来在 MainLayout.tsx（渲染侧栏）与本文件（设置页清单）
 * 各写一份，改一处忘一处就漂移 —— 本轮就踩过：改了设置页那一侧，
 * 侧栏还是老名字，两个界面显示不一致。
 */
export const SIDEBAR_GROUP_LABELS = {
  order: '接单与方案',
  create: 'AI 创作',
  design: '设计与交付',
  toolbox: '内容与工具',
  system: '系统管理',
} as const;

export type SidebarGroup = (typeof SIDEBAR_GROUP_LABELS)[keyof typeof SIDEBAR_GROUP_LABELS];

export interface SidebarEntry {
  /** 稳定标识，与路由路径一致 */
  key: string;
  label: string;
  /** 一句话说明这个入口是干什么的，帮你决定要不要留 */
  desc: string;
  /**
   * 分组名。
   *
   * 分组名不能和组内任何一个入口同名 —— 侧栏会把分组标题渲染成一行灰色小字，
   * 紧跟着又渲染同名的那一行，看起来就是「同一个入口出现了两次」。
   * （分组标题是「智能百宝箱」、组内第一个入口也叫「智能百宝箱」时就是这样。）
   */
  group: SidebarGroup;
}

/**
 * 全部侧栏入口。
 *
 * 这里的每一项都是**真实可用**的功能 —— 之前的做法是把不想要的入口直接注释掉，
 * 那是把「功能有没有」和「默认显不显示」混成了一件事。现在拆开：
 * 功能全在，默认全显示，客户按自己门店的业务线在设置里勾掉用不上的。
 *
 * ## 1.4.4 分组按业务线重排
 *
 * 原来的四组（AI 超能力 / 设计交付 / 工具与内容 / 系统管理）是按「功能形态」分的：
 * 报价、设备布局、灯光、短视频这四件事各藏在百宝箱卡片里，侧栏只有「智能百宝箱」一个入口 ——
 * 门店每天要用的动作，得先点进工具箱再找一遍。
 *
 * 现在按**业务流**分成五组：
 * - 接单与方案：从接单、选型、报价到方案交付的主线
 * - AI 创作：出图、出视频、智能体、画布这些生成类工具
 * - 设计与交付：点位、设备布局、灯光、页型配图这些设计交付件
 * - 内容与工具：短视频工作台、知识库、作品、对标、内容提取
 * - 系统管理：团队、审计、个人中心、模型配置
 */
export const SIDEBAR_ENTRIES: SidebarEntry[] = [
  { key: '/', label: '工作台', desc: '对话入口与常用能力入口', group: '接单与方案' },
  { key: '/order', label: '开始接单', desc: '从客户需求到任务的接单流程', group: '接单与方案' },
  { key: '/customers', label: '客户与项目', desc: '客户目录、房屋与项目阶段工作区', group: '接单与方案' },
  { key: '/products', label: '产品中心', desc: '产品库、选型与报价参考价', group: '接单与方案' },
  // 报价原来是百宝箱里的一张卡片：销售每天都要用，必须是一级入口
  { key: '/quote', label: '智能报价', desc: '按产品库与点位自动生成报价单', group: '接单与方案' },
  { key: '/plan', label: '智能方案', desc: '方案文案、点位与 PPT 交付', group: '接单与方案' },
  { key: '/agents', label: 'AI 智能体', desc: '预置与自建智能体', group: 'AI 创作' },
  { key: '/canvas', label: 'AI 画布', desc: '自由拼装的创作画布', group: 'AI 创作' },
  { key: '/image', label: 'AI 生图', desc: '效果图与平面图精修', group: 'AI 创作' },
  { key: '/video', label: 'AI 生视频', desc: '演示短视频生成', group: 'AI 创作' },
  { key: '/floorplan', label: '平面图与点位', desc: '户型图布点与点位反复修改', group: '设计与交付' },
  // 设备布局（点位/灯光/WiFi 三种视图）原来是百宝箱核心工具，交付环节天天要改，提升为一级入口
  { key: '/device-layout', label: '设备布局', desc: '设备点位、灯光效果与 WiFi 热力图', group: '设计与交付' },
  { key: '/lighting', label: '智能灯光', desc: '灯光场景编排与效果预览', group: '设计与交付' },
  { key: '/page-images', label: '页型配图', desc: '给 PPT 方案每个页型配自己的实景图', group: '设计与交付' },
  // 短视频从百宝箱卡片提升为一级入口：门店自己拍、自己剪的演示视频都在这一页
  { key: '/biography', label: '短视频工作台', desc: '脚本、配音与成片管理', group: '内容与工具' },
  { key: '/treasure', label: '智能百宝箱', desc: '各类小工具集合', group: '内容与工具' },
  { key: '/knowledge', label: '我的知识库', desc: '品牌与项目素材沉淀', group: '内容与工具' },
  { key: '/works', label: '我的作品', desc: '生成过的图片与视频', group: '内容与工具' },
  { key: '/benchmark', label: '对标情报', desc: '同行公开资料整理', group: '内容与工具' },
  { key: '/content', label: '内容提取', desc: '从文档与链接提取要点', group: '内容与工具' },
  // 1.4.5：生成任务中心。放在「内容与工具」组，与画布/生图/短视频挨着 ——
  // 用户是「刚点了一次生成，想看它跑完没有」，翻到别的组找就不合理了
  { key: '/tasks', label: '生成任务中心', desc: '排队、生成中与历史任务一屏查看', group: '内容与工具' },
  { key: '/team', label: '团队与接入', desc: '成员、角色与 API 接入', group: '系统管理' },
  { key: '/audit', label: '审计与快照', desc: '操作审计、手动打点与按快照还原', group: '系统管理' },
  { key: '/tokens', label: '个人中心', desc: '资料、设置、备份与存储治理', group: '系统管理' },
  { key: '/model-config', label: '模型配置', desc: '接入自有模型服务（需管理权限）', group: '系统管理' },
  // 1.8.1：立项拆解的 9 个能力域与四版规划以前只在本地文档里，产品内看不到；这一页把现状与缺口摊开
  { key: '/roadmap', label: '迭代路线图', desc: '能力域现状、缺口与版本排期', group: '系统管理' },
];

/** 分组的显示顺序 */
export const SIDEBAR_GROUPS: SidebarGroup[] = Object.values(SIDEBAR_GROUP_LABELS);

/**
 * 路由 → 入口名（菜单文案的唯一来源）。
 *
 * 侧栏原先在 MainLayout 里把 19 个入口名**又手写了一遍**，与本文件的 label 是两份副本；
 * 页面 H1 是第三份。三份副本已经开始漂（菜单「AI 生图」/ 页面「AI 图片生成」）。
 * 现在侧栏菜单与页面标题都从这里取，改名字只需要改上面对应的那一行。
 */
export const SIDEBAR_LABELS: Record<string, string> = Object.fromEntries(
  SIDEBAR_ENTRIES.map((entry) => [entry.key, entry.label]),
);
