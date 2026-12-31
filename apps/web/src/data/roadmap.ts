/**
 * 迭代路线图（对标拆解 → 能力域 → 现状 → 规划）。
 *
 * 来源：2026-11-30 对同行公开演示的功能拆解立项（9 个能力域 A–I），
 * 原始拆解只存在于本地材料里，仓库内从此处与 `docs/development/迭代路线图.md` 可见。
 * 版本号已按 1.8.1 基线重排：立项时写的 1.3.0–1.6.0 已被 1.3.0–1.8.x 的实际迭代占用。
 *
 * 这张表的口径：**只写代码里真实存在的能力**。每个能力域都给出「已实现」与「缺口」，
 * 缺口不写成已实现，规划版本也不写成已上线。
 */

export type DomainStatus = 'done' | 'partial' | 'planned';

export interface RoadmapDomain {
  /** 能力域代号（A–I，与拆解文档一致） */
  code: string;
  title: string;
  /** 一句话说明这个域解决门店的什么问题 */
  summary: string;
  status: DomainStatus;
  /** 本仓库已实现的能力（能点开、能验收到） */
  shipped: string[];
  /** 与拆解目标的差距 */
  gaps: string[];
  /** 计划版本；null 表示暂不排期 */
  planVersion: string | null;
  /** 计划版本要做什么 */
  planScope: string;
}

export const ROADMAP_BASELINE_VERSION = '1.8.1';

export const ROADMAP_DOMAINS: RoadmapDomain[] = [
  {
    code: 'A',
    title: '经营驾驶舱',
    summary: '一张地图看全城客户与今日要推进的事。',
    status: 'done',
    shipped: [
      '首页「门店作战台」：客户地图（3D / 2D 降级）、全国视图与城市视图',
      '门店城市持久化在租户档案（可搜索全国 370 个城市、可按本机定位选城市）',
      '城市真实轮廓（截至 2026-12-31）与居住区（小区）轮廓，支持按名称检索小区并定位',
      'KPI：今日待办、在跟客户、待报价、本月签约、交付中、本月新增客资、转化率',
      '八段交付旅程图例与阶段筛选、待办飞线、点击客户直接进入工作区 / 报价 / 方案 / 点位',
      '门店雷达扫描 + 城市覆盖圈，百位客户按真实坐标全量显示；首页六张卡片顺序与显隐可按用户自定义（存服务端）',
    ],
    gaps: ['线索来源渠道统计（新媒体、转介绍等）尚未接入客户档案'],
    planVersion: '1.10.0',
    planScope: '客户来源渠道字段 + 门店周报按来源统计',
  },
  {
    code: 'B',
    title: '获客与客资',
    summary: '线索从哪来、怎么跟、什么话术有效。',
    status: 'partial',
    shipped: [
      '对标情报（同行公开资料整理）与内容提取（文档 / 链接要点抽取）',
      '短视频工作台（脚本、配音、成片）与我的作品库',
      '接单记录（开始接单）带线索来源备注与跟进记录',
    ],
    gaps: ['没有线索池与分配机制', '没有门店周报', '没有沉淀有效话术的话术库'],
    planVersion: '1.10.0',
    planScope: '门店周报 + 话术库沉淀（与接待复盘共用一份会话数据）',
  },
  {
    code: 'C',
    title: '接待中辅助（接待教练）',
    summary: '接待时实时字幕、说错纠正、下一步该问什么，只给销售看。',
    status: 'planned',
    shipped: [],
    gaps: [
      '没有实时字幕与会话级教练提示',
      '产品库没有「话术要点 / 常见误答」字段',
      '录音转写目前只做文档级内容提取，不是接待会话流式转写',
    ],
    planVersion: '1.9.0',
    planScope: '接待会话 + 实时字幕 + 依据本店产品资料的话术纠错 + 销售侧隔离 + 会后复盘卡',
  },
  {
    code: 'D',
    title: '客户主档',
    summary: '一个客户一条线：接单到售后八段，需求、录音、户型一页看全。',
    status: 'partial',
    shipped: [
      '客户 / 房屋 / 项目建档，手机号租户内唯一',
      '八段交付旅程（接单→邀约→到店→方案→成交→工程→验收→售后）与 11 节点准入',
      '项目工作区聚合方案、报价、点位、交付记录',
    ],
    gaps: ['接待录音 / 字幕尚未归档进客户档案', '没有生活需求标签墙与「还缺什么资料」指引'],
    planVersion: '1.9.0',
    planScope: '客户主档补全：接待会话归档、生活需求标签、缺资料指引',
  },
  {
    code: 'E',
    title: '报价与投屏',
    summary: '现场快速出预算，改哪项总价马上变，大屏投给客户看。',
    status: 'partial',
    shipped: [
      '智能报价：按产品库与点位生成报价单，版本冻结与一致性校验',
      '产品中心：公共产品与租户自建产品、参考价',
      '报价分享页（免登录 token）与客户查看',
    ],
    gaps: ['没有点单式快速报价与档位（默认 / 舒适 / 豪华）', '没有 16:9 电视投屏视图', '没有扫码带走'],
    planVersion: '1.10.0',
    planScope: '快报模式 + 投屏只读路由 + 报价二维码分享（复用现有分享 token）',
  },
  {
    code: 'F',
    title: '方案与点位',
    summary: '户型图布点、按空间出清单、点一项看在哪。',
    status: 'done',
    shipped: [
      '智能方案：分页生成、逐页编辑、PPTX / PDF / 讲稿 / 客户分享页六种出口',
      '平面图与点位、设备布局（点位 / 灯光 / WiFi 热力）与等轴测预览',
      '页型配图与 AI 生图 / 生视频支撑方案配图',
    ],
    gaps: ['按产品库自动布点仍以人工确认点位为主'],
    planVersion: null,
    planScope: '持续打磨，不单独立项',
  },
  {
    code: 'G',
    title: '可交互演示',
    summary: '让客户动手试：旋钮调温、场景切换、热度统计。',
    status: 'partial',
    shipped: ['智能灯光场景编排与效果预览、虚拟出片（演示短视频）'],
    gaps: ['没有拟物化的控温旋钮等可拖动设备实体演示', '演示热度统计未做'],
    planVersion: '1.12.0',
    planScope: '优先做演示热度统计；拟物控温演示按客户反馈决定是否做',
  },
  {
    code: 'H',
    title: '交付与验收',
    summary: '合同、水电逐项对接、现场照片与签字、验收记录都留底。',
    status: 'partial',
    shipped: [
      '项目 11 节点准入：水电交底、采购、安装、调试、验收、售后逐节点卡口',
      '水电点位（可带照片引用）、采购行、安装调试任务、验收记录、售后工单',
      '交付物：方案 PPT / PDF / 讲稿 / 演示页',
    ],
    gaps: ['没有 21 项逐项水电对接清单模板与「待整改 / 不适用」流转', '没有现场签字留底与客户可见的进度页'],
    planVersion: '1.11.0',
    planScope: '水电逐项对接（复用点位与等轴测点位）+ 现场照片与签字 + 客户进度页',
  },
  {
    code: 'I',
    title: '售后与助理',
    summary: '客户不装 App 就能看进度；工作台里一句话让助理把事情做了。',
    status: 'partial',
    shipped: [
      '售后工单（类型、优先级、处理记录）',
      '方案分享页免登录访问（token 机制）',
      'Agent 可管操作面（全部接口登记、危险操作快照、API Key 与机器账号接入）',
    ],
    gaps: ['客户进度页尚未按项目对外分享', '工作台里没有「一句话办事」的助理入口，Agent 能力目前主要面向 API 调用方'],
    planVersion: '1.12.0',
    planScope: '工作台助理：带当前页面上下文，草案确认后落库（写操作快照）',
  },
];

export const STATUS_LABELS: Record<DomainStatus, string> = {
  done: '已实现',
  partial: '部分实现',
  planned: '待开发',
};

export const STATUS_COLORS: Record<DomainStatus, string> = {
  done: 'green',
  partial: 'orange',
  planned: 'default',
};

export interface RoadmapMilestone {
  version: string;
  theme: string;
  domains: string[];
  scope: string;
}

/** 立项时排的 1.3.0–1.6.0 已被 1.3.0–1.8.x 的实际迭代占用，这里按 1.8.1 基线顺延 */
export const ROADMAP_MILESTONES: RoadmapMilestone[] = [
  { version: '1.9.0', theme: '接待教练 + 客户主档', domains: ['C', 'D'], scope: '接待会话、实时字幕、话术纠错与追问提示；客户档案归档会话与需求标签' },
  { version: '1.10.0', theme: '报价投屏 + 门店周报', domains: ['E', 'B'], scope: '快速报价档位与电视投屏、扫码带走；周报与话术库、线索来源统计' },
  { version: '1.11.0', theme: '水电逐项对接 + 客户进度', domains: ['H', 'I'], scope: '逐项对接清单、现场照片与签字、客户免登录进度页' },
  { version: '1.12.0', theme: '工作台助理 + 演示增强', domains: ['I', 'G'], scope: '带页面上下文的助理入口、演示热度统计' },
];
