/**
 * Agent 能力清单（1.6.1）
 *
 * 为什么要有它：Agent 要摸清「这个系统能干什么」，最省钱的办法不是读源码（几十万 token），
 * 而是先读一份结构化的清单。设计目标是**按需取**：
 *   GET /api/agent/manifest            → 索引（分组 + 危险操作清单），实测约 2.8 KB
 *   GET /api/agent/manifest?group=quote → 只取报价这一组的详细操作，实测约 3.8 KB
 *   GET /api/agent/manifest?effective=1 → 按调用者权限过滤，实测约 24 KB
 * 全量取（?full=1，实测约 28 KB）只在需要通盘了解时用。
 *
 * 操作条数与分组数不写在这里 —— 那是会漂的重复数字。
 * 唯一来源是 README 与《Agent接入指南》，由 apps/api/test/smoke.ts 的
 * 「README 数字与实现对账」断言逐个校验，漂了门禁会 FAIL。
 *
 * 漂移防护：apps/api/test/smoke.ts 会用真实路由表逐条比对，
 * 新增接口忘了写进清单 → 门禁 FAIL。清单漏项不会被静默放过。
 *
 * risk 含义：
 *   write       会改数据
 *   destructive 会删数据或不可逆。调用前应先打快照（见 notes.snapshotProtocol）
 */

/** 跨接口通用约定，写一次、在每组开头重复引用，避免 Agent 逐条重读 */
export const COMMON_NOTES = {
  auth: '所有 /api/*（除 /api/auth/* 与 /api/public/*）都需要 `Authorization: Bearer <token>`。Agent 用 API Key 即可，它本身就是一枚 JWT。',
  tenant: '多租户：默认用 token 里的首个成员身份；跨租户时带 `X-Tenant-Id: <tenantId>`。',
  errors: '错误体 `{ statusCode, message, error }`。message 是稳定的英文错误码，可据此分支，不要匹配中文文案。',
  idempotency: '写操作建议带 `X-Request-Id`，审计日志按它串联成一次动作，便于回溯。',
  // 防重复扣费与审计串联是两件事：前者防「用户/agent 重试导致重复出图重复扣额度」，
  // 后者只是把日志串起来。不写清楚的话，agent 重试会静默多扣一次额度。
  chargeIdempotency: [
    '**会扣额度的生成接口，务必带 `clientRequestId`（请求体字段，≤64 字符）**：',
    '  `POST /api/media/images`（生图/局部重绘）、`POST /api/media/videos`（生视频）、`POST /api/plans`（方案生成）。',
    '同一个键重放会直接返回首次产物并带 `deduped: true`，**不重复出图、不重复扣额度**。',
    '生成时请用随机 id（如 UUID）并在**结果未知（超时/网络中断）时复用同一个键重试**；',
    '确认成功后换一个新键，表示这是一次新的生成意图。',
    '不带这个键的调用仍可用，但弱网重试或重复提交会二次扣费。',
  ].join('\n'),
  snapshotProtocol: [
    '动数据前：`POST /api/agent/snapshots {label}` 拿 id（label 写清楚这一步要干什么）。',
    '破坏性操作（risk=destructive）若未带 `X-Snapshot-Id`，系统会自动打一份 auto 快照，仍会放行但请去 /api/agent/snapshots 确认。',
    '出问题：`POST /api/agent/snapshots/{id}/restore {confirm:"<id前8位>"}` 还原到操作前。',
    '撤不回：已花掉的模型调用费、已生成的图片/视频、已发出的通知。',
  ].join('\n'),
} as const;

export type Risk = 'read' | 'write' | 'destructive';

/**
 * 每个能力需要哪项权限才能调用。
 *
 * 为什么要有这张表：能力清单原本对所有调用者返回**全部**路由，一个只读 Key 读到的清单
 * 也会显示「可以删产品」「可以改模型配置」—— 清单在骗它，Agent 就会照着错的预期反复撞 403，
 * 既浪费 token 又浪费轮次。清单必须如实反映「以你的权限，你实际能做什么」。
 *
 * 口径与 PermissionsGuard 保持一致：`required` 为空表示所有登录用户都能调（公开读）。
 * 这里显式声明而不是运行时反射守卫，是因为守卫装饰器无法在不启动应用的情况下被可靠遍历；
 * 声明与守卫不一致时，下面 smoke 的「清单不得承诺调用者做不到的操作」会抓到。
 */
/** 按调用者权限过滤清单时用；未列出的操作视为无额外要求 */
export const OP_PERMISSIONS: Record<string, string[]> = {
  'POST /api/auth/register': [],
  'POST /api/auth/login': [],
  'GET /api/auth/me': [],
  'POST /api/auth/refresh': [],
  'PATCH /api/auth/profile': [],
  'POST /api/auth/change-password': [],
  // 改自己账号的手机号：与改密同口径，不挂额外权限。
  // 现有 19 个 action 全是租户业务资源（报价/接单/内容/知识库/对标/客服/团队/平台），
  // 没有任何一个覆盖「本人账号设置」；硬套业务权限反而会让 viewer 改不了自己的号码。
  'POST /api/auth/change-phone': [],

  // 工作台首页：每个登录成员都能进，区块可见性由服务按有效权限裁剪
  'GET /api/dashboard/summary': [],
  // 1.8.2：首页看板布局是登录用户自己的偏好，所有登录成员可读可写
  'GET /api/dashboard/layout': [],
  'PUT /api/dashboard/layout': [],

  'GET /api/team/role-templates': ['tenant:member:manage'],  'GET /api/team/members': ['tenant:member:manage'],
  // 建成员时可指定角色模板 —— 这就是「分配角色」动作，与下面改成员角色同一件事，
  // 所以成员管理权与角色分配权都要有（守卫是「全都要」的关系）。
  // 以前只有成员管理权，于是持它的角色能直接建出一个 super_admin 成员（提权）。
  'POST /api/team/members': ['tenant:member:manage', 'tenant:role:assign'],
  // 改成员角色 = 分配角色：成员管理权与角色分配权都要有（守卫是「全都要」的关系）
  'PATCH /api/team/members/{userId}': ['tenant:member:manage', 'tenant:role:assign'],
  'DELETE /api/team/members/{userId}': ['tenant:member:manage'],
  'GET /api/team/service-accounts': ['tenant:member:manage'],
  'DELETE /api/team/service-accounts/{userId}': ['tenant:member:manage'],
  // 角色目录（建/改/删自定义角色）决定「谁能干什么」这一份清单，
  // 因此除成员管理权外还要显式要 tenant:role:assign —— 否则这个 action 只是个勾选项
  'POST /api/team/roles': ['tenant:member:manage', 'tenant:role:assign'],
  'PATCH /api/team/roles/{id}': ['tenant:member:manage', 'tenant:role:assign'],
  'DELETE /api/team/roles/{id}': ['tenant:member:manage', 'tenant:role:assign'],

  'POST /api/agent/service-accounts': ['tenant:member:manage'],
  'GET /api/agent/service-accounts': ['tenant:member:manage'],
  'POST /api/agent/keys': ['tenant:member:manage'],
  'GET /api/agent/keys': ['tenant:member:manage'],
  'POST /api/agent/keys/{id}/revoke': ['tenant:member:manage'],
  'GET /api/agent/audit': ['platform:audit:view'],

  'GET /api/products': ['quote:read'],
  'POST /api/products/mine': ['quote:write'],
  'PATCH /api/products/{id}': ['quote:write'],
  'DELETE /api/products/{id}': ['quote:delete'],
  'POST /api/products/{id}/copy-to-mine': ['quote:write'],
  'GET /api/categories': ['quote:read'],
  'POST /api/categories/mine': ['quote:write'],
  'DELETE /api/categories/{id}': ['quote:delete'],
  'POST /api/products/ai-process': ['content:generate'],
  'GET /api/products/export': ['quote:read'],
  'GET /api/products/import-format': ['quote:read'],
  'POST /api/products/import': ['quote:write'],
  'POST /api/products/fetch-brand': ['quote:write'],

  // 报价单（1.3.9）：读用 quote:read（财务只看不改价），写用 quote:write
  'GET /api/quotes': ['quote:read'],
  'POST /api/quotes': ['quote:write'],
  'GET /api/quotes/{id}': ['quote:read'],
  'PATCH /api/quotes/{id}': ['quote:write'],
  'PUT /api/quotes/{id}/content': ['quote:write'],
  // 试算：只算不写（1.3.13），读权限即可
  'POST /api/quotes/preview': ['quote:read'],
  'DELETE /api/quotes/{id}': ['quote:delete'],
  'GET /api/quotes/{id}/export': ['quote:read'],
  // 报价单阶段 2（1.3.11）：定稿冻结版本、作废、客户只读链接
  'POST /api/quotes/{id}/issue': ['quote:write'],
  'POST /api/quotes/{id}/reopen': ['quote:write'],
  'POST /api/quotes/{id}/void': ['quote:write'],
  'POST /api/quotes/{id}/share': ['quote:write'],
  'DELETE /api/quotes/{id}/share': ['quote:write'],
  // 免鉴权：客户分享页只读，凭版本上的 shareToken
  'GET /api/public/quotes/{token}': [],
  'POST /api/public/quotes/{token}/confirm': [],

  'GET /api/orders': ['order:read'],
  'POST /api/orders': ['order:write'],
  'GET /api/orders/{id}': ['order:read'],
  'PATCH /api/orders/{id}': ['order:write'],
  'DELETE /api/orders/{id}': ['order:delete'],
  // AI 接待解析：不是纯解析 —— 写幂等记录与额度流水并扣额度，属写动作
  'POST /api/orders/intake': ['order:write'],
  'PATCH /api/orders/{id}/status': ['order:write'],
  'POST /api/orders/{id}/draft-plan': ['order:write'],
  'PATCH /api/orders/{id}/journey': ['order:write'],
  'POST /api/orders/{id}/notes': ['order:write'],
  'POST /api/orders/{id}/followup': ['order:write'],

  // 客户 / 房屋 / 项目读模型（1.7.4）。权限只映射到现有 action：
  // 客户与项目属接单交付域（order:read），报价聚合属报价域（quote:read）。
  'GET /api/customers': ['order:read'],
  'GET /api/customers/{id}': ['order:read'],
  'GET /api/projects/{id}': ['order:read'],
  'GET /api/projects/{id}/completion-status': ['order:read'],
  'GET /api/projects/{id}/quotes': ['quote:read'],
  // 交付链记录（1.7.7）：读用 order:read，写用 order:write。
  // 五组都只有「列表 + 创建 + 更新」，没有删除 —— 状态关闭即可，交付记录不做物理删除。
  'GET /api/projects/{id}/coordination-points': ['order:read'],
  'POST /api/projects/{id}/coordination-points': ['order:write'],
  'PATCH /api/projects/{id}/coordination-points/{pointId}': ['order:write'],
  'GET /api/projects/{id}/purchase-lines': ['order:read'],
  'POST /api/projects/{id}/purchase-lines': ['order:write'],
  'PATCH /api/projects/{id}/purchase-lines/{lineId}': ['order:write'],
  'GET /api/projects/{id}/execution-tasks': ['order:read'],
  'POST /api/projects/{id}/execution-tasks': ['order:write'],
  'PATCH /api/projects/{id}/execution-tasks/{taskId}': ['order:write'],
  'GET /api/projects/{id}/acceptances': ['order:read'],
  'POST /api/projects/{id}/acceptances': ['order:write'],
  'PATCH /api/projects/{id}/acceptances/{acceptanceId}': ['order:write'],
  'GET /api/projects/{id}/aftersale-tickets': ['order:read'],
  'POST /api/projects/{id}/aftersale-tickets': ['order:write'],
  'PATCH /api/projects/{id}/aftersale-tickets/{ticketId}': ['order:write'],
  // 客户 / 房屋 / 项目写入口（1.7.9）：建档仍属接单交付域，写用 order:write。
  // 只读成员（viewer）读得到、写 403；跨租户拿 id 一律 404。
  'POST /api/customers': ['order:write'],
  'PATCH /api/customers/{id}': ['order:write'],
  'POST /api/customers/{id}/houses': ['order:write'],
  'PATCH /api/customers/{id}/houses/{houseId}': ['order:write'],
  // 客户地图（1.7.13）：坐标写入 / 清空 / 批量导入是写，地图列表是读。
  // 路径参数名与控制器一致（customerId / houseId），漂移门禁按 normalize 后的路径逐条比对。
  'PUT /api/customers/{customerId}/houses/{houseId}/location': ['order:write'],
  'DELETE /api/customers/{customerId}/houses/{houseId}/location': ['order:write'],
  'GET /api/map/customers': ['order:read'],
  'POST /api/map/customers/import': ['order:write'],
  // 1.7.16：门店城市持久化在租户档案；无房屋项目的项目级坐标。
  'GET /api/map/city': ['order:read'],
  'PUT /api/map/city': ['order:write'],
  'DELETE /api/map/city': ['order:write'],
  // 1.8.1：城市轮廓与小区按名检索都是地图读操作，与客户地图同权限
  'GET /api/map/city-boundary': ['order:read'],
  'GET /api/map/residential': ['order:read'],
  'PUT /api/projects/{projectId}/location': ['order:write'],
  'DELETE /api/projects/{projectId}/location': ['order:write'],
  'POST /api/projects': ['order:write'],

  'GET /api/plans': ['content:read'],
  'POST /api/plans': ['content:generate'],
  'GET /api/plans/{id}': ['content:read'],
  'GET /api/plans/{id}/preflight': ['content:read'],
  'PATCH /api/plans/{id}/floorplan': ['content:generate'],
  'PATCH /api/plans/{id}/pages/{index}': ['content:generate'],
  'PATCH /api/plans/{id}/templates': ['content:generate'],
  'PATCH /api/plans/{id}/demo': ['content:generate'],
  'POST /api/plans/{id}/review': ['content:generate'],
  'POST /api/plans/{id}/publish': ['content:generate'],
  'POST /api/plans/{id}/render-floorplan': ['content:generate'],
  'PATCH /api/plans/{id}/videos': ['content:generate'],
  'PATCH /api/plans/{id}/assets': ['content:generate'],
  'POST /api/plans/{id}/package': ['content:generate'],
  'GET /api/plans/package/download': [],
  // 讲解音频：读状态与取文件是读权限，合成是写权限（会调外部语音服务）
  'GET /api/plans/{id}/narration-audio': ['content:read'],
  'POST /api/plans/{id}/narration-audio': ['content:generate'],
  'GET /api/plans/{id}/narration-audio/file': ['content:read'],
  'DELETE /api/plans/{id}': ['content:delete'],
  // 客户分享页：真实前缀是 /api/public/plans（PublicPlansController）。
  // 写成 /api/plans 会被主控制器的 @Get(':id') 抢先匹配 → Agent 拿不到分享页内容。
  'GET /api/public/plans/{token}': [],
  'GET /api/public/plans/{token}/floorplan': [],
  'GET /api/public/plans/{token}/rendered-floorplan': [],
  'GET /api/public/plans/{token}/demo-base': [],
  'GET /api/public/plans/{token}/demo/{zone}/{mode}': [],
  'GET /api/public/plans/{token}/video/{index}': [],

  // 页型配图（各页面的固定配图，导出交付件时用）
  'GET /api/plans/page-images': ['content:read'],
  'PUT /api/plans/page-images/{pageType}': ['content:generate'],
  'DELETE /api/plans/page-images/{pageType}': ['content:delete'],

  'GET /api/layouts': ['content:read'],
  'POST /api/layouts': ['content:generate'],
  'GET /api/layouts/{id}': ['content:read'],
  'PATCH /api/layouts/{id}': ['content:generate'],
  'DELETE /api/layouts/{id}': ['content:delete'],
  'GET /api/layouts/{id}/summary': ['quote:read'],
  'POST /api/floorplan/detect': ['content:generate'],

  'GET /api/lighting': ['content:read'],
  'POST /api/lighting': ['content:generate'],
  'GET /api/lighting/{id}': ['content:read'],
  'PATCH /api/lighting/{id}': ['content:generate'],
  'DELETE /api/lighting/{id}': ['content:delete'],
  'GET /api/lighting/diagnose/modes': ['content:read'],
  'POST /api/lighting/diagnose': ['content:generate'],

  'GET /api/canvas/conversations': ['content:read'],
  'POST /api/canvas/conversations': ['content:generate'],
  'GET /api/canvas/conversations/{id}': ['content:read'],
  'PATCH /api/canvas/conversations/{id}': ['content:generate'],
  'DELETE /api/canvas/conversations/{id}': ['content:delete'],
  'POST /api/canvas/conversations/{id}/turns': ['content:generate'],
  'PATCH /api/canvas/turns/{id}': ['content:generate'],
  'DELETE /api/canvas/turns/{id}': ['content:delete'],
  'GET /api/canvas/jobs/{id}': ['content:read'],
  'POST /api/canvas/jobs/{id}/run': ['content:generate'],
  'GET /api/canvas/tasks': ['content:read'],
  'DELETE /api/canvas/tasks/finished': ['content:delete'],

  // 生成任务中心（V1.4.5）：只读，租户级分页列表
  'GET /api/tasks': ['content:read'],

  'POST /api/media/uploads': ['content:generate'],
  'GET /api/media/assets': ['content:read'],
  'GET /api/media/assets/{id}/file': ['content:read'],
  'PATCH /api/media/assets/{id}': ['content:generate'],
  'DELETE /api/media/assets/{id}': ['content:delete'],
  'POST /api/media/images': ['content:generate'],
  'POST /api/media/images/reverse-prompt': ['content:generate'],
  'POST /api/media/videos': ['content:generate'],
  'POST /api/media/materials/upload': ['content:generate'],

  'GET /api/agents': ['content:read'],
  'POST /api/agents': ['content:generate'],
  'PATCH /api/agents/{id}': ['content:generate'],
  'DELETE /api/agents/{id}': ['content:delete'],

  'GET /api/knowledge/external': ['knowledge:read'],
  'PUT /api/knowledge/external': ['knowledge:manage'],
  'DELETE /api/knowledge/external': ['knowledge:manage', 'knowledge:delete'],
  'POST /api/knowledge/external/search': ['knowledge:read'],
  'POST /api/knowledge/external/test': ['knowledge:manage'],
  'GET /api/knowledge/docs': ['knowledge:read'],
  'POST /api/knowledge/docs/upload': ['knowledge:manage'],
  'POST /api/knowledge/docs/{id}/toggle': ['knowledge:manage'],
  'DELETE /api/knowledge/docs/{id}': ['knowledge:manage', 'knowledge:delete'],
  'POST /api/knowledge/docs/search': ['knowledge:read'],

  'GET /api/benchmark/accounts': ['benchmark:read'],
  'POST /api/benchmark/accounts': ['benchmark:write'],
  'PATCH /api/benchmark/accounts/{id}': ['benchmark:write'],
  'DELETE /api/benchmark/accounts/{id}': ['benchmark:delete'],
  'GET /api/benchmark/collect-spec': ['benchmark:read'],
  'POST /api/benchmark/contents': ['benchmark:write'],
  'GET /api/benchmark/contents': ['benchmark:read'],
  'POST /api/benchmark/prune': ['benchmark:delete'],
  'POST /api/benchmark/analyze': ['benchmark:write'],
  'GET /api/benchmark/insights': ['benchmark:read'],

  'GET /api/content/extractions': ['content:extract'],
  'GET /api/content/extractions/{id}': ['content:extract'],
  'POST /api/content/extractions/upload': ['content:extract'],
  'POST /api/content/extractions/transcript': ['content:extract'],
  'POST /api/content/extractions/url': ['content:extract'],
  'POST /api/content/extractions/{id}/confirm': ['content:extract'],
  'GET /api/content/extractions/documents': ['content:extract'],
  'DELETE /api/content/extractions/documents/{id}': ['content:extract', 'content:delete'],

  'GET /api/feedback': ['cs:read'],
  'POST /api/feedback': ['cs:write'],
  'GET /api/feedback/{id}': ['cs:read'],
  'GET /api/feedback/{id}/issue-link': ['cs:read'], // 生成「提交到作者仓库」的预填 issue 链接
  'PATCH /api/feedback/{id}': ['cs:write'], // 回复/推进状态：与提交同一档，客服可回；删除另设 cs:delete
  'DELETE /api/feedback/{id}': ['cs:delete'],

  'POST /api/llm/chat': ['content:generate'],
  // 1.7.0：前台可选对话模型（当前生效配置 + 本租户可见方案），只回安全字段
  'GET /api/llm/chat/options': ['content:generate'],

  'GET /api/tenants/current': [],
  'PATCH /api/tenants/current': ['tenant:member:manage'], // 改工作台名称，显示在侧栏顶部
  // 额度余额与流水是租户级财务数据：以前任何登录成员都能读全租户的账，
  // 现在要 tenant:billing:view（财务与管理员角色自带）
  'GET /api/tenants/current/tokens': ['tenant:billing:view'],
  'GET /api/tenants/current/tokens/ledger': ['tenant:billing:view'],
  'POST /api/tenants/current/tokens/grant': ['tenant:token:grant'],
  'GET /api/tenants/mine': [],

  'GET /api/admin/backup': ['platform:billing:manage'],
  'POST /api/admin/backup/restore': ['platform:billing:manage'],
  'GET /api/admin/storage': ['platform:billing:manage'],
  'POST /api/admin/storage/cleanup': ['platform:billing:manage'],
  'GET /api/admin/model-config': ['platform:billing:manage'],
  'PUT /api/admin/model-config/chat': ['platform:billing:manage'],
  'PUT /api/admin/model-config/image': ['platform:billing:manage'],
  'PUT /api/admin/model-config/video': ['platform:billing:manage'],
  'GET /api/admin/model-config/profiles': ['platform:billing:manage'],
  'POST /api/admin/model-config/profiles/save': ['platform:billing:manage'],
  'POST /api/admin/model-config/profiles/{id}/activate': ['platform:billing:manage'],
  'DELETE /api/admin/model-config/profiles/{id}': ['platform:billing:manage'],
  'POST /api/admin/model-config/test-chat': ['platform:billing:manage'],
  'POST /api/admin/model-config/test-image': ['platform:billing:manage'],
  'POST /api/admin/model-config/test-video': ['platform:billing:manage'],
  'POST /api/admin/model-config/test-comfy': ['platform:billing:manage'],
  'GET /api/admin/model-config/agent-skillpack': ['platform:billing:manage'],
  'DELETE /api/admin/model-config/{scope}': ['platform:billing:manage'],
  'POST /api/admin/model-config/chat/models': ['platform:billing:manage'],
  'GET /api/desktop/config': ['platform:billing:manage'],
  'PUT /api/desktop/config': ['platform:billing:manage'],

  // 快照与还原：打的是**整租户**的相关表，还原是整租户级回滚 ——
  // 门槛与「成员管理」同级（tenant:member:manage），普通成员不开放。
  // 之前这三条没挂任何权限（PermissionsGuard 无声明即放行），只读成员就能打整租户快照并执行还原。
  'GET /api/agent/manifest': [],
  // MCP 协议入口本身不设额外门槛：能调哪些工具由 tools/list 按调用者权限过滤，
  // 真正执行时再经内部 REST 走一遍完整守卫链，权限不会被放大。
  'POST /api/mcp': [],
  'POST /api/agent/snapshots': ['tenant:member:manage'],
  'GET /api/agent/snapshots': ['tenant:member:manage'],
  'POST /api/agent/snapshots/{id}/restore': ['tenant:member:manage'],

  // 两个免鉴权的部署级只读端点：探活与品牌信息。
  // 清单必须写出来 —— Agent 拿到的是「本系统能做什么」，这两个是它上手的第一步
  'GET /api/health': [],
  'GET /api/public/branding': [],
};

/**
 * 「任一项即可」的端点（1.5.5）。
 *
 * 与 OP_PERMISSIONS 的**全都要**语义相反：这里列出的端点，持其中任一权限就能调。
 * 目前只有成员简表一条 —— 它是按成员筛选任务/审计时的下拉数据源，
 * 看任务的人（content:read）与跟单的人（order:read）都需要，但都不该被要求另一项。
 *
 * 为什么单开一张表而不是把 OR 塞进 OP_PERMISSIONS：
 * 那张表的语义被 PermissionsGuard、清单过滤与冒烟对账三处共用，混入两种语义后
 * 「声明与守卫一致」这条断言就失去意义了（从值本身看不出是全都要还是任一项）。
 */
export const OP_ANY_PERMISSIONS: Record<string, string[]> = {
  'GET /api/team/members/brief': ['content:read', 'order:read'],
};

export interface ManifestOp {
  m: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  p: string;
  /** 一句话：这条接口干什么 */
  d: string;
  risk: Risk;
  /** 只列「容易填错」的关键参数，其余靠 DTO 校验 */
  q?: Record<string, string>;
}

export interface ManifestGroup {
  id: string;
  name: string;
  /** 这组解决什么业务问题 */
  about: string;
  ops: ManifestOp[];
}

const R = 'read' as const;
const W = 'write' as const;
const D = 'destructive' as const;

export const MANIFEST: ManifestGroup[] = [
  {
    id: 'agent',
    name: 'Agent 自身（机器接入）',
    about: '签发/吊销 API Key、管理服务账号、打快照与还原、看审计。你用这套接入本系统。',
    ops: [
      { m: 'GET', p: '/api/agent/manifest', d: '本清单。?index=1 取索引，?group=xxx 取单组详情', risk: R },
      { m: 'POST', p: '/api/agent/service-accounts', d: '建机器账号（无可用密码，只能用 Key 登录）', risk: W, q: { name: '展示名', roleKey: 'super_admin|tenant_admin|designer|operator|viewer' } },
      { m: 'GET', p: '/api/agent/service-accounts', d: '列本租户的机器账号', risk: R },
      { m: 'POST', p: '/api/agent/keys', d: '签发 API Key。只返回一次，平台不留存密钥材料', risk: W, q: { name: '用途标签', ttlDays: '1-365，默认 90', serviceAccountId: '不给则给当前用户自己建' } },
      { m: 'GET', p: '/api/agent/keys', d: '列 Key（只有前 12 位与状态，无明文）', risk: R },
      { m: 'POST', p: '/api/agent/keys/{id}/revoke', d: '吊销 Key，立即生效', risk: W },
      { m: 'POST', p: '/api/agent/snapshots', d: '动数据前打快照，整租户相关表存 JSON（需 tenant:member:manage）', risk: W, q: { label: '写清这一步要干什么', trigger: 'manual|auto' } },
      { m: 'GET', p: '/api/agent/snapshots', d: '列快照（不拉数据体，需 tenant:member:manage）', risk: R },
      { m: 'POST', p: '/api/agent/snapshots/{id}/restore', d: '还原到该快照。撤不回已花掉的额度与已生成的媒体（需 tenant:member:manage）', risk: D, q: { confirm: '必须是快照 id 前 8 位，防手滑', dropNewer: '默认 true，连快照后新增的数据一起删' } },
      { m: 'GET', p: '/api/agent/audit', d: '查审计。?actorKind=agent 只看机器操作', risk: R, q: { requestId: '精确追一次动作', limit: '默认 100' } },
      { m: 'POST', p: '/api/mcp', d: 'MCP（Model Context Protocol）端点：支持 MCP 协议的主流 Agent 客户端可直接调用本清单全部能力，无需自己实现 REST 封装。JSON-RPC 2.0，方法 initialize / tools/list / tools/call / ping；工具名由「方法+路径」生成（如 GET /api/products → get_products）；鉴权与权限口径与 REST 完全一致，按你的权限过滤工具列表', risk: W, q: { jsonrpc: '固定 "2.0"', method: 'initialize | tools/list | tools/call | ping', params: 'tools/call 时传 { name, arguments }' } },
      { m: 'GET', p: '/api/health', d: '服务健康检查（免鉴权）。接入前先探活', risk: R },
      { m: 'GET', p: '/api/public/branding', d: '部署级品牌信息（免鉴权）：产品名与图标地址。生成文案/方案落款用产品名', risk: R },
    ],
  },
  {
    id: 'auth',
    name: '登录与身份',
    about: '人用的登录接口。Agent 不要走这里，用 /api/agent/keys。',
    ops: [
      { m: 'POST', p: '/api/auth/register', d: '注册新租户（开箱即用的第一条路）', risk: W },
      { m: 'POST', p: '/api/auth/login', d: '手机号+密码换 JWT', risk: R },
      { m: 'GET', p: '/api/auth/me', d: '当前身份与权限列表', risk: R },
      { m: 'POST', p: '/api/auth/refresh', d: '用旧 token 换新 token', risk: R },
      { m: 'PATCH', p: '/api/auth/profile', d: '改昵称/头像底色', risk: W },
      { m: 'POST', p: '/api/auth/change-password', d: '改密码。会自增令牌版本，旧 token 全部立即失效', risk: W },
      { m: 'POST', p: '/api/auth/change-phone', d: '改登录手机号（不校验旧密码）。会自增令牌版本，旧 token 全部立即失效', risk: W },
    ],
  },
  {
    id: 'tenant',
    name: '租户与额度',
    about: '额度账本。你在界面上看到的「¥xxx」就是这个余额。',
    ops: [
      { m: 'GET', p: '/api/tenants/current', d: '当前租户信息', risk: R },
      { m: 'PATCH', p: '/api/tenants/current', d: '★ 改工作台名称与安装调试费率，显示在侧栏顶部与分享页', risk: W, q: { name: '1-24 字', installRate: '安装调试费率 0-100（百分比），按设备参考零售合计计取' } },
      { m: 'GET', p: '/api/tenants/mine', d: '我加入的所有租户', risk: R },
      { m: 'GET', p: '/api/tenants/current/tokens', d: '额度余额（需 tenant:billing:view）', risk: R },
      { m: 'GET', p: '/api/tenants/current/tokens/ledger', d: '额度流水（发放/消耗，需 tenant:billing:view）', risk: R },
      { m: 'POST', p: '/api/tenants/current/tokens/grant', d: '发放额度', risk: W },
    ],
  },
  {
    id: 'dashboard',
    name: '工作台概览',
    about: '首页一屏取数：今日接待/方案/报价、进行中与今日完成的任务、最近方案与报价、今日动态、待处理事项。区块按调用者权限裁剪。'
      + '首页看板布局按用户存服务端（卡片顺序与显隐），Agent 可读可写同一份偏好（1.8.2）。',
    ops: [
      {
        m: 'GET',
        p: '/api/dashboard/summary',
        d: '工作台首页聚合数据。无权限的区块返回 null（不是 0），有权限但无数据返回 0 / 空数组；'
          + '「今日」按 Asia/Shanghai 日历日、与各列表页的日期筛选同口径（updatedAt）',
        risk: R,
      },
      {
        m: 'GET',
        p: '/api/dashboard/layout',
        d: '首页看板自定义布局（当前登录用户）：layout.order 为卡片顺序、layout.hidden 为隐藏的卡片 id；'
          + 'widgets 列出全部卡片 id 与名称（kpi / map / pipeline / trend / pending / activity）。未设置过返回默认顺序',
        risk: R,
      },
      {
        m: 'PUT',
        p: '/api/dashboard/layout',
        d: '保存首页看板布局（只影响当前登录用户）：order 为卡片 id 顺序，hidden 为隐藏的卡片 id；'
          + '未知 id 被忽略、缺失的卡片按默认顺序补到末尾，返回规整后的 layout',
        risk: W,
        q: { order: '卡片 id 数组（见 GET 的 widgets）', hidden: '隐藏的卡片 id 数组' },
      },
    ],
  },
  {
    id: 'quote',
    name: '智能报价',
    about: '从产品库选品配单、算总价、定稿冻结版本、发给客户只读链接、导出报价单。门店报价主流程。',
    ops: [
      { m: 'GET', p: '/api/products', d: '产品库列表（可按分类/关键词过滤）', risk: R },
      { m: 'POST', p: '/api/products/mine', d: '加一个自建产品', risk: W },
      { m: 'PATCH', p: '/api/products/{id}', d: '改产品', risk: W },
      { m: 'DELETE', p: '/api/products/{id}', d: '删产品', risk: D },
      { m: 'POST', p: '/api/products/{id}/copy-to-mine', d: '把公共库产品复制一份到我的库（可改价改规格）', risk: W },
      { m: 'POST', p: '/api/products/ai-process', d: '用 AI 从一段描述抽取产品参数并落库', risk: W },
      { m: 'GET', p: '/api/categories', d: '品类字典', risk: R },
      { m: 'POST', p: '/api/categories/mine', d: '加自定义品类', risk: W },
      { m: 'DELETE', p: '/api/categories/{id}', d: '删自定义品类', risk: D },
      {
        m: 'GET',
        p: '/api/products/export',
        d: '导出产品库（?scope=mine|all&format=csv|json），返回文件下载',
        risk: R,
      },
      {
        m: 'GET',
        p: '/api/products/import-format',
        d: '取导入格式契约：字段清单与约束、当前可用的品类字典、CSV 模板表头、JSON 示例、导入规则。'
          + '要往产品库灌数据，先取这份契约照着填 —— 品类字典是租户可自定义的，不能自己编',
        risk: R,
      },
      {
        m: 'POST',
        p: '/api/products/import',
        d: '导入产品库（rows 传 JSON 行，或 csv 传 CSV 文本）。同名同品牌按更新处理，整批校验不过则整批不落库',
        risk: W,
      },
      {
        m: 'POST',
        p: '/api/products/fetch-brand',
        d: '从品牌官网抓产品列表并转成我们的格式（mode=preview 只看不写 / mode=import 直接落库）。'
          + '入参 {siteUrl, brand, mode, updateExisting}。siteUrl 必须是品牌官网「产品中心」页地址，'
          + '不是网站首页（首页会返回 SITE_NOT_SUPPORTED）。'
          + '若你自己已经有抓取能力，用 import-format 契约自行取数后走 import 即可',
        risk: W,
      },
      // —— 报价单（1.3.9 阶段 1：保存 + 历史 + 导出）——
      // 金额字段一律 *Cents（整数分）；比率一律 *Bp（万分比）。详情里另有 totals.display 给人读。
      { m: 'GET', p: '/api/quotes', d: '报价单列表（按状态/订单/客户/时间过滤，金额单位是分）', risk: R,
        q: { orderId: '按接单查这单报过几次价', status: 'draft|issued|accepted|rejected|void（空串=不筛选，支持逗号多选）', customer: '客户名或手机号（模糊）', q: '关键字：单号 / 项目 / 客户名', from: '更新时间的起（ISO）', to: '更新时间的止（ISO）', limit: '默认 20，上限 100', cursor: '上一页返回的 nextCursor' } },
      { m: 'POST', p: '/api/quotes', d: '新建报价单。只带 orderId 时会从订单带出客户名与电话；不带内容即草稿。重试请复用 clientRequestId（同一键在途时返回 409 + Retry-After，稍后按同一键重试即可）', risk: W,
        q: { orderId: '选填，关联接单', title: '项目名', customerName: '客户称呼', customerPhone: '选填', priceMode: 'retail|project', clientRequestId: '≤80 字符，防重试建出两张单' } },
      { m: 'GET', p: '/api/quotes/{id}', d: '报价单详情：抬头 + 行 + 费用 + 合计（含 display）+ 版本摘要', risk: R },
      { m: 'POST', p: '/api/quotes/preview', d: '★ 试算合计（不落库）：按给定口径与费用算出设备小计/费用小计/总计/成本/毛利/返利，以及每行每项费用的金额。金额单位是分；想「先报价后落单」时先用它', risk: R,
        q: { priceMode: 'retail|project，默认 retail', items: '行数组，≤200 行；带 productId 由服务端读产品库快照', fees: '费用数组：mode=fixed 给 fixedAmountCents，mode=percent 给 rateBp', note: '它不改任何数据，也不需要先建单' } },
      { m: 'PATCH', p: '/api/quotes/{id}', d: '只改抬头（项目名/客户/电话），不动行与费用；抬头也是冻结版本的一部分，所以 revision 会 +1（下一次 PUT content 请用新 revision）。计价口径不能在这里改（会与金额脱节），要换请走 PUT {id}/content', risk: W },
      { m: 'PUT', p: '/api/quotes/{id}/content', d: '★ 整单替换内容（items + fees + 房间顺序 + 户型标注 + 可选 priceMode）。按 revision 乐观锁，过期返回 409 并带当前 revision', risk: W,
        q: { revision: '必传，取自详情；不匹配说明有人改过，请重读', priceMode: '选填 retail|project：改口径会连带按新口径重算行价与合计（唯一能改口径的入口）', items: '行数组，≤200 行；带 productId 由服务端快照产品信息，不带则是临时项（name 必填）', fees: '费用数组：mode=fixed 给 fixedAmountCents，mode=percent 给 rateBp', planImageAssetId: '选填，必须是本租户未删除的图片资源 id' } },
      { m: 'GET', p: '/api/quotes/{id}/export', d: '导出报价单文件（?format=csv|xls），返回文件下载；格式与页面「导出」按钮下载的是同一份实现（1.3.13 起页面改为调本接口，不再本地拼文件）', risk: R },
      // —— 报价单阶段 2（1.3.11）：定稿 / 版本 / 作废 / 分享 / 删除 ——
      { m: 'POST', p: '/api/quotes/{id}/issue', d: '定稿：冻结一个不可变版本（客户看到的就是这一版），状态置 issued。定稿后内容不可改，要改先 reopen', risk: W },
      { m: 'POST', p: '/api/quotes/{id}/reopen', d: '把已定稿的报价单撤回为草稿以便继续改；已冻结的版本与客户手里的旧链接都保留', risk: W },
      { m: 'POST', p: '/api/quotes/{id}/void', d: '作废：状态置 void、数据全留不可再编辑，并立即掐断全部分享链接（旧链接 404）。作废不可逆，与删除的区别是不销毁数据', risk: W,
        q: { reason: '必填 1-200 字，写清为什么作废' } },
      { m: 'POST', p: '/api/quotes/{id}/share', d: '★ 为最新定稿版本开通客户只读链接（无需登录）。返回 sharePath=/share/quote/{token}；未过期幂等，轮换先 DELETE', risk: W,
        q: { ttlDays: '选填 1-365 天，默认 30' } },
      { m: 'DELETE', p: '/api/quotes/{id}/share', d: '关闭该单全部分享链接，旧链接立即 404', risk: W },
      { m: 'DELETE', p: '/api/quotes/{id}', d: '删除报价单（连同行/费用/版本），不可恢复。需要 quote:delete；留档请改用作废', risk: D,
        q: { confirm: '必须是该单的 quoteNo（列表/详情里能直接读到），防手滑删错单' } },
      { m: 'GET', p: '/api/public/quotes/{token}', d: '免鉴权：客户只读报价（仅对外字段，无成本/毛利/备注）。作废/过期/token 不存在一律 404，code 区分原因；单独限流 RATE_LIMIT_SHARE', risk: R },
      { m: 'POST', p: '/api/public/quotes/{token}/confirm', d: '免鉴权：客户确认/申请调整；重复提交幂等', risk: W },
    ],
  },
  {
    id: 'order',
    name: '开始接单',
    about: '销售接待工作台：粘贴客户原话 → AI 结构化建档 → 跟进到成交。',
    ops: [
      { m: 'GET', p: '/api/orders', d: '接单列表（status 支持逗号多选，如 new,qualified；from/to 按最近跟进时间，createdFrom/createdTo 按创建时间统计新客资）', risk: R },
      { m: 'POST', p: '/api/orders', d: '新建接单', risk: W },
      { m: 'GET', p: '/api/orders/{id}', d: '接单详情', risk: R },
      { m: 'PATCH', p: '/api/orders/{id}', d: '改接单', risk: W },
      { m: 'DELETE', p: '/api/orders/{id}', d: '删接单（含其跟进记录）', risk: D },
      { m: 'POST', p: '/api/orders/intake', d: '★ AI 解析建档：喂客户原始描述，出结构化需求（调模型扣额度）。可选 source=digital-human + sourceRef 自动建档并返回 orderId；幂等键 clientRequestId 优先，其次请求头 X-Idempotency-Key；机器 API Key 需 order:write', risk: W, q: { rawInput: '客户原话（≥10 字）', source: '可选：digital-human 表示采集端自动投递', sourceRef: '可选：采集端引用', clientRequestId: '可选幂等键', 'X-Idempotency-Key': '可选幂等头', '会消耗额度': 'true' } },
      { m: 'PATCH', p: '/api/orders/{id}/status', d: '推进/回退接单状态', risk: W },
      { m: 'PATCH', p: '/api/orders/{id}/journey', d: '推进八段交付旅程（接单→邀约→到店→方案→成交→工程→验收→售后，只能相邻推进）', risk: W, q: { stage: 'intake|invite|visit|design|deal|engineering|acceptance|aftercare', note: '选填，写入留痕' } },
      { m: 'POST', p: '/api/orders/{id}/draft-plan', d: '★ 需求单→方案草稿：复用方案生成/算价/产品库创建 DRAFT 方案并回写订单 planId；未发布未冻结。已存在直接返回、生成中返回 generating、失败可重复调用重试（不会重复建方案）', risk: W, q: { '需权限': 'order:write' } },
      { m: 'POST', p: '/api/orders/{id}/notes', d: '加跟进记录', risk: W },
      { m: 'POST', p: '/api/orders/{id}/followup', d: '生成下一步跟进建议（调模型，扣额度）', risk: W },
    ],
  },
  {
    id: 'customer',
    name: '客户与项目',
    about: '客户档案 → 房屋 → 项目的目录、11 节点阶段准入，以及交付链记录（水电点位 / 采购 / 安装调试 / 验收 / 售后）。'
      + '客户 / 房屋 / 项目可直接建档（1.7.9，手机号在本租户内唯一，重复 409）；接单带手机号时自动建档并复用同一客户与项目。'
      + '房屋可写入 WGS84 坐标并批量导入，地图列表按坐标取数（1.7.13）；'
      + '门店城市持久化在租户档案上，无房屋项目可写项目级坐标（1.7.16）。'
      + '阶段由记录实时算出，不靠人工标记；交付记录只增改、不物理删除。',
    ops: [
      { m: 'GET', p: '/api/customers', d: '客户目录（分页 + 关键字）：带房屋与项目摘要，关键字同时匹配姓名/手机号/小区', risk: R, q: { q: '关键字', limit: '1-100，默认 20', offset: '从 0 开始' } },
      { m: 'GET', p: '/api/customers/{id}', d: '客户详情：档案（含结构化 JSON）+ 房屋 + 项目摘要（带报价/方案数量）', risk: R },
      { m: 'POST', p: '/api/customers', d: '★ 新建客户（姓名 + 手机号必填），可带 house 字段同事务建一套房屋；手机号在本租户内已存在返回 409 CUSTOMER_PHONE_EXISTS', risk: W, q: { name: '必填', phone: '必填，本租户内唯一', community: '小区', address: '地址/楼栋房号', city: '城市', remark: '备注', house: '可选：{ name, community, address, area, houseType, layout }' } },
      { m: 'PATCH', p: '/api/customers/{id}', d: '改客户档案（姓名 / 手机 / 小区 / 地址 / 城市 / 备注）；改成已存在的手机号同样 409，不静默覆盖另一位客户', risk: W },
      { m: 'POST', p: '/api/customers/{id}/houses', d: '给客户加一套房屋（小区 / 楼栋房号 / 面积 / 户型 / 备注）', risk: W, q: { community: '小区', address: '地址', area: '面积（自由文本）', houseType: '户型', layout: '{ bedrooms, livingRooms, bathrooms… }' } },
      { m: 'PATCH', p: '/api/customers/{id}/houses/{houseId}', d: '改房屋信息；房屋必须属于该客户，否则 404 CUSTOMER_HOUSE_NOT_FOUND', risk: W },
      { m: 'PUT', p: '/api/customers/{customerId}/houses/{houseId}/location', d: '★ 写入房屋 WGS84 坐标；coordinateSystem 支持 WGS84/GCJ02/BD09，服务端统一换算成 WGS84 落库；经纬度越界 400', risk: W, q: { longitude: '-180 ~ 180', latitude: '-90 ~ 90', coordinateSystem: 'WGS84|GCJ02|BD09，默认 WGS84' } },
      { m: 'DELETE', p: '/api/customers/{customerId}/houses/{houseId}/location', d: '清空房屋坐标（经纬度与来源一起置空）', risk: D },
      { m: 'GET', p: '/api/map/customers', d: '★ 客户地图列表：有坐标的房屋（客户 / 电话 / 小区 / 地址 / 坐标 / 项目 / 阶段 / 下一步）与 located、unlocated 计数；可按 ownerId、stage 筛选', risk: R, q: { ownerId: '选填，项目交付负责人', stage: '选填：intake|invite|visit|design|deal|engineering|acceptance|aftercare' } },
      { m: 'POST', p: '/api/map/customers/import', d: '批量导入坐标：rows[] 逐行校验，单行失败只进 failed 明细、不影响其他行；返回 success / failed 与计数', risk: W, q: { rows: '[{ houseId, longitude, latitude, coordinateSystem? }]，单次最多 500 行' } },
      { m: 'GET', p: '/api/map/city', d: '门店城市（租户档案）：adcode / 名称 / WGS84 中心点；未设置时 city 为 null，地图回全国视图', risk: R },
      { m: 'PUT', p: '/api/map/city', d: '★ 写门店城市（一座租户只保留一座，重复写即覆盖）；adcode 为 6 位行政区划代码，坐标按 WGS84 落库', risk: W, q: { adcode: '6 位数字，如 460100', name: '城市名称', longitude: '-180 ~ 180', latitude: '-90 ~ 90', coordinateSystem: 'WGS84|GCJ02|BD09，默认 WGS84' } },
      { m: 'DELETE', p: '/api/map/city', d: '清空门店城市：地图回到全国视图', risk: D },
      { m: 'GET', p: '/api/map/city-boundary', d: '城市轮廓（数据截至 2026-12-31）：按 adcode 返回该地级行政区的边界 GeoJSON；数据源不可达时 boundary 为 null 并带 reason', risk: R, q: { adcode: '6 位行政区划代码，如 330100' } },
      { m: 'GET', p: '/api/map/residential', d: '小区按名检索（城市范围）：返回带真实坐标的居住区多边形（名称 / 中心点由几何给出）；bbox 限定城市量级', risk: R, q: { adcode: '6 位行政区划代码', q: '小区名称关键字，1-20 字', bbox: 'w,s,e,n 四个数字（城市范围）' } },
      { m: 'PUT', p: '/api/projects/{projectId}/location', d: '★ 无房屋项目的项目级 WGS84 坐标；项目已挂房屋时返回 400 PROJECT_HAS_HOUSE，请改标房屋位置', risk: W, q: { longitude: '-180 ~ 180', latitude: '-90 ~ 90', coordinateSystem: 'WGS84|GCJ02|BD09，默认 WGS84' } },
      { m: 'DELETE', p: '/api/projects/{projectId}/location', d: '清空无房屋项目的项目级坐标', risk: D },
      { m: 'POST', p: '/api/projects', d: '★ 给客户（可选再指定一套房屋）建项目。同一客户 + 同一房屋下重名返回 409 PROJECT_NAME_EXISTS；返回整行', risk: W, q: { customerId: '必填，本租户客户 id', customerHouseId: '选填，必须属于该客户', name: '必填，项目名称', type: '选填，住宅 / 别墅 / 商业…', remark: '选填' } },
      { m: 'GET', p: '/api/projects/{id}', d: '项目详情：客户 / 房屋 / 阶段 / 下一步（阶段由数据算出，不是人工标记）', risk: R },
      { m: 'GET', p: '/api/projects/{id}/completion-status', d: '★ 11 个节点的准入结果（valid + 人话 reason）：档案/方案/邀约/成交/交付准备/水电交底/采购/安装/调试/验收/售后', risk: R },
      { m: 'GET', p: '/api/projects/{id}/quotes', d: '项目级报价聚合：current（在谈的单）/ latest（最新冻结版本）/ consistency（empty|void|no_version|draft_ahead|synced）', risk: R },
      { m: 'GET', p: '/api/projects/{id}/coordination-points', d: '水电点位列表（可按 status 筛选）：点位名称 / 区域 / 状态 / 照片引用 / 备注', risk: R, q: { status: 'pending|confirmed，空串=不筛选', limit: '1-100，默认 20', offset: '从 0 开始' } },
      { m: 'POST', p: '/api/projects/{id}/coordination-points', d: '新建水电点位。至少 1 个 status=confirmed 时「水电交底」节点才通过', risk: W, q: { name: '点位名称，必填', status: 'pending|confirmed，默认 pending', photoAssetId: '选填，本租户 MediaAsset.id' } },
      { m: 'PATCH', p: '/api/projects/{id}/coordination-points/{pointId}', d: '更新水电点位：现场确认后把 status 改为 confirmed', risk: W },
      { m: 'GET', p: '/api/projects/{id}/purchase-lines', d: '采购行列表（可按 status 筛选）：名称 / 数量 / 单价（整数分）/ 供应商 / 状态', risk: R, q: { status: 'pending|ordered|received|canceled，空串=不筛选' } },
      { m: 'POST', p: '/api/projects/{id}/purchase-lines', d: '新建采购行。全部到货或取消时「采购」节点才通过', risk: W, q: { name: '必填', quantity: '整数，默认 1', unitPriceCents: '整数分，默认 0', supplier: '选填' } },
      { m: 'PATCH', p: '/api/projects/{id}/purchase-lines/{lineId}', d: '更新采购行：待下单 → 已下单 → 已到货 / 取消', risk: W },
      { m: 'GET', p: '/api/projects/{id}/execution-tasks', d: '安装与调试任务列表（可按 kind / status 筛选）', risk: R, q: { kind: 'install|commission，空串=不筛选', status: 'pending|in_progress|done|blocked，空串=不筛选' } },
      { m: 'POST', p: '/api/projects/{id}/execution-tasks', d: '新建安装 / 调试任务。同类任务全部 done 时「安装」或「调试」节点才通过', risk: W, q: { title: '必填', kind: 'install|commission，必填', owner: '负责人，选填', plannedAt: '计划时间（ISO）' } },
      { m: 'PATCH', p: '/api/projects/{id}/execution-tasks/{taskId}', d: '更新执行任务：改负责人 / 计划时间 / 状态；置 done 且未给完成时间时自动补当下', risk: W },
      { m: 'GET', p: '/api/projects/{id}/acceptances', d: '验收记录列表（可按 result 筛选）：验收人 / 时间 / 结论 / 问题项 / 依据 hash', risk: R, q: { result: 'passed|failed，空串=不筛选' } },
      { m: 'POST', p: '/api/projects/{id}/acceptances', d: '新建验收记录。最新一条结论为 passed 时「验收」节点才通过', risk: W, q: { inspector: '必填', result: 'passed|failed，必填', acceptedAt: '选填，默认当下', basisHash: '选填，64 位十六进制' } },
      { m: 'PATCH', p: '/api/projects/{id}/acceptances/{acceptanceId}', d: '更新验收记录：补问题项或改结论（历史记录保留）', risk: W },
      { m: 'GET', p: '/api/projects/{id}/aftersale-tickets', d: '售后工单列表（可按 status 筛选）', risk: R, q: { status: 'open|processing|closed，空串=不筛选' } },
      { m: 'POST', p: '/api/projects/{id}/aftersale-tickets', d: '新建售后工单。存在 open/processing 工单时「售后」节点不通过', risk: W, q: { type: '必填，如 维修/更换/咨询', priority: 'low|normal|high|urgent', records: '[{ at?, by?, note }]' } },
      { m: 'PATCH', p: '/api/projects/{id}/aftersale-tickets/{ticketId}', d: '更新售后工单：追加处理记录或把状态改为 closed', risk: W },
    ],
  },
  {
    id: 'plan',
    name: '智能方案',
    about: '生成方案 PPT/PDF、逐页编辑、渲染户型图，客户分享页靠 token 免登录访问。',
    ops: [
      { m: 'GET', p: '/api/plans', d: '方案列表', risk: R },
      { m: 'POST', p: '/api/plans', d: '新建方案', risk: W, q: { budgetSplit: '预算分配建议（万元），形如 {"安防":6.6,"灯光":7.2}；键是生态中文名，会写进预算页' } },
      { m: 'GET', p: '/api/plans/{id}', d: '方案详情（含分页内容）', risk: R },
      { m: 'GET', p: '/api/plans/{id}/preflight', d: '交付前预检：逐页报出「待确认/暂无资料」这类内部语句（只读，不扣额度）', risk: R },
      { m: 'DELETE', p: '/api/plans/{id}', d: '删方案', risk: D },
      { m: 'PATCH', p: '/api/plans/{id}/pages/{index}', d: '改某一页的内容（改完版本号 +1，校对状态自动失效）', risk: W },
      { m: 'PATCH', p: '/api/plans/{id}/templates', d: '改交付模版（户型图设计/产品放置样式；版本号 +1，校对状态自动失效）', risk: W },
      { m: 'PATCH', p: '/api/plans/{id}/demo', d: '写 HTML 交互演示：归一化矩形区域 + 每区域一组模式（图片素材或灯光参数）；传 demo:null 清空。版本号 +1，校对状态自动失效', risk: W, q: { demo: '{"baseImageAssetId":"素材 id","zones":[{"name":"主卧","rect":{"x":0.1,"y":0.2,"w":0.3,"h":0.3},"modes":[{"name":"睡眠模式","imageAssetId":"素材 id"}]}]}；也可只给 lighting:{"brightness":10,"colorTemp":2700}' } },
      { m: 'POST', p: '/api/plans/{id}/review', d: '标记当前版本已逐页校对（导出/分享前的门禁）', risk: W },
      { m: 'POST', p: '/api/plans/{id}/publish', d: '发布方案草稿（解除 DRAFT）：人工确认完善后客户分享链接才可访问；草稿的分享链接一律 404', risk: W },
      { m: 'PATCH', p: '/api/plans/{id}/floorplan', d: '设置户型图与点位', risk: W },
      { m: 'POST', p: '/api/plans/{id}/render-floorplan', d: '渲染户型图（消耗算力）', risk: W },
      { m: 'PATCH', p: '/api/plans/{id}/videos', d: '绑定场景视频（最多 2 条，分享页内联播放）', risk: W },
      { m: 'PATCH', p: '/api/plans/{id}/assets', d: '把工具产物挂到工程上（渲染图/场景视频/户型图与点位）', risk: W },
      { m: 'POST', p: '/api/plans/{id}/package', d: '打包交付（PPTX + 讲稿 + 图片包，配了语音服务时多带一份讲解音频），需已逐页校对', risk: W },
      { m: 'GET', p: '/api/plans/package/download', d: '按签名直链下载交付包（链接即凭证，2 小时过期且方案改版即失效）', risk: R },
      { m: 'GET', p: '/api/plans/{id}/narration-audio', d: '★ 讲解音频状态：有没有、地址在哪、多长（只读）。取到后可推给有喇叭的设备播报', risk: R },
      { m: 'POST', p: '/api/plans/{id}/narration-audio', d: '按讲稿文本合成讲解音频（同一版本重复调用复用已存的那份）', risk: W },
      { m: 'GET', p: '/api/plans/{id}/narration-audio/file', d: '讲解音频文件流（WAV）', risk: R },
      { m: 'GET', p: '/api/public/plans/{token}/video/{index}', d: '分享页场景视频文件流（凭 shareToken 免鉴权）', risk: R },
      { m: 'GET', p: '/api/public/plans/{token}', d: '★ 免鉴权：客户分享页读方案（微信直开用）', risk: R },
      { m: 'GET', p: '/api/public/plans/{token}/floorplan', d: '★ 免鉴权：分享页的原始户型图', risk: R },
      { m: 'GET', p: '/api/public/plans/{token}/rendered-floorplan', d: '★ 免鉴权：分享页的渲染后户型图', risk: R },
      { m: 'GET', p: '/api/public/plans/{token}/demo-base', d: '★ 免鉴权：交互演示的底图（路径里不含素材 id，只能取这份方案引用的图）', risk: R },
      { m: 'GET', p: '/api/public/plans/{token}/demo/{zone}/{mode}', d: '★ 免鉴权：交互演示某区域某模式的替身图（按下标解析）', risk: R },
      { m: 'GET', p: '/api/plans/page-images', d: '本租户已配置的页型配图（没配过的页型不出现）', risk: R },
      { m: 'PUT', p: '/api/plans/page-images/{pageType}', d: '设某页型的配图（传素材 id）', risk: W, q: { pageType: '页型标识', mediaAssetId: '素材 id' } },
      { m: 'DELETE', p: '/api/plans/page-images/{pageType}', d: '清掉某页型的配图（回到兜底图）', risk: D },
    ],
  },
  {
    id: 'layout',
    name: '设备点位布局',
    about: '上传户型平面图，从产品库点选设备布点，导出点位表。',
    ops: [
      { m: 'GET', p: '/api/layouts', d: '布局列表', risk: R },
      { m: 'POST', p: '/api/layouts', d: '新建布局', risk: W },
      { m: 'GET', p: '/api/layouts/{id}', d: '布局详情（含点位坐标）', risk: R },
      { m: 'PATCH', p: '/api/layouts/{id}', d: '改点位/改布局', risk: W },
      { m: 'DELETE', p: '/api/layouts/{id}', d: '删布局', risk: D },
      { m: 'GET', p: '/api/layouts/{id}/summary', d: '点位汇总（按品类聚合，用于报价）', risk: R },
      { m: 'POST', p: '/api/floorplan/detect', d: '户型图识别房间并布点（读图，消耗算力）', risk: W },
    ],
  },
  {
    id: 'lighting',
    name: '智能灯光场景',
    about: '上传效果图 → 编排每盏灯（含电气回路）→ 关键帧时间轴 → 出片。',
    ops: [
      { m: 'GET', p: '/api/lighting', d: '灯光场景列表', risk: R },
      { m: 'POST', p: '/api/lighting', d: '保存场景（灯具坐标已归一化 0-1）', risk: W, q: { 'fixtures[].circuit': '所属电气回路 id，空串=未归组' } },
      { m: 'GET', p: '/api/lighting/{id}', d: '场景详情', risk: R },
      { m: 'GET', p: '/api/lighting/diagnose/modes', d: '灯光问诊任务定义（五项任务 + 每项三题）', risk: R },
      { m: 'POST', p: '/api/lighting/diagnose', d: '灯光问诊：按任务与作答生成分级建议（扣额度，不给毫米级施工参数）', risk: W },
      { m: 'PATCH', p: '/api/lighting/{id}', d: '改场景', risk: W },
      { m: 'DELETE', p: '/api/lighting/{id}', d: '删场景', risk: D },
    ],
  },
  {
    id: 'canvas',
    name: 'AI 画布',
    about: '像聊天一样连续出图：每轮可出多个变体，支持圈选局部重绘。',
    ops: [
      { m: 'GET', p: '/api/canvas/conversations', d: '画布对话列表', risk: R },
      { m: 'POST', p: '/api/canvas/conversations', d: '新建对话线', risk: W },
      { m: 'GET', p: '/api/canvas/conversations/{id}', d: '对话线详情（含全部轮次与变体）', risk: R },
      { m: 'PATCH', p: '/api/canvas/conversations/{id}', d: '改对话线', risk: W },
      { m: 'DELETE', p: '/api/canvas/conversations/{id}', d: '删整条对话线（含轮次与作业）', risk: D },
      { m: 'POST', p: '/api/canvas/conversations/{id}/turns', d: '★ 发一轮出图。会真实调模型、扣额度。接新轮次必须带 parentId', risk: W, q: { parentId: '续轮必传；不传会变成新的根轮次导致界面不显示' } },
      { m: 'PATCH', p: '/api/canvas/turns/{id}', d: '改一轮的描述', risk: W },
      { m: 'DELETE', p: '/api/canvas/turns/{id}', d: '删一轮', risk: D },
      { m: 'GET', p: '/api/canvas/jobs/{id}', d: '查某个出图作业状态', risk: R },
      { m: 'POST', p: '/api/canvas/jobs/{id}/run', d: '手动补跑一个出图作业。返回 {ran,status,reason,message}：ran=false 时看 reason/message 决定要不要重来', risk: W, q: { '已扣额度的作业（unknown）': '补跑不重复扣额度，但每个作业只有一次免费补跑机会，用完要重新发起（会重新计费）' } },
      { m: 'GET', p: '/api/canvas/tasks', d: '进行中的任务', risk: R },
      { m: 'DELETE', p: '/api/canvas/tasks/finished', d: '清掉已完成的作业记录', risk: D },
      { m: 'GET', p: '/api/tasks', d: '生成任务中心的租户级任务列表：分页 + 状态/类型筛选（status 支持逗号多选），按创建时间倒序', risk: R, q: { page: '页码，默认 1', pageSize: '每页条数，默认 20，最大 100', status: 'pending|running|done|failed|unknown|interrupted|canceled，可逗号多选', kind: 'image|video' } },
    ],
  },
  {
    id: 'media',
    name: '素材与生成',
    about: '上传落库、生图、生视频、产物库增删改查。★ 生成类接口会真实扣额度。',
    ops: [
      { m: 'POST', p: '/api/media/uploads', d: '上传一个文件（multipart），返回 assetId 供后续引用', risk: W },
      { m: 'GET', p: '/api/media/assets', d: '产物库列表', risk: R },
      { m: 'GET', p: '/api/media/assets/{id}/file', d: '取文件本体', risk: R, q: { '鉴权': 'img/video 链接不能带 Authorization 头，用 ?token= 查询参数' } },
      { m: 'PATCH', p: '/api/media/assets/{id}', d: '改素材元信息', risk: W },
      { m: 'DELETE', p: '/api/media/assets/{id}', d: '删素材（软删：行打标、文件保留，可用快照还原；物理回收走 storage/cleanup）', risk: D },
      { m: 'POST', p: '/api/media/images', d: '★ 生图。会调模型、扣额度', risk: W },
      { m: 'POST', p: '/api/media/images/reverse-prompt', d: '★ 反推提示词。会调模型、扣额度', risk: W },
      { m: 'POST', p: '/api/media/videos', d: '★ 生视频。会调模型、扣额度', risk: W },
      { m: 'POST', p: '/api/media/materials/upload', d: '上传视频素材（进「我的作品」）', risk: W },
    ],
  },
  {
    id: 'agents',
    name: '智能体',
    about: '自建智能体（人设 + 首条任务），与预置的 13 个角色并存。',
    ops: [
      { m: 'GET', p: '/api/agents', d: '智能体列表', risk: R },
      { m: 'POST', p: '/api/agents', d: '建智能体', risk: W, q: { systemPrompt: '人设，决定它以什么身份回答', starterPrompt: '点开时预填的第一条任务' } },
      { m: 'PATCH', p: '/api/agents/{id}', d: '改智能体', risk: W },
      { m: 'DELETE', p: '/api/agents/{id}', d: '删智能体', risk: D },
    ],
  },
  {
    id: 'team',
    name: '团队成员与角色模板',
    about: '给同事开账号、定角色权限；角色是成品模板，不逐项勾权限 action。需要 tenant:member:manage。',
    ops: [
      { m: 'GET', p: '/api/team/role-templates', d: '角色模板列表（含每个模板的权限明细与适用人群）', risk: R },
      { m: 'GET', p: '/api/team/members', d: '本租户成员列表（含角色与权限）', risk: R },
      { m: 'GET', p: '/api/team/members/brief', d: '成员简表：只回 id/姓名/角色名，供「按成员筛选」下拉用。content:read 或 order:read 即可', risk: R },
      { m: 'POST', p: '/api/team/members', d: '★ 建成员：手机号+姓名+角色模板+初始密码。初始密码需线下告知本人', risk: W, q: { roleKey: 'super_admin|tenant_admin|designer|operator|viewer', password: '至少 8 位且含字母与数字' } },
      { m: 'PATCH', p: '/api/team/members/{userId}', d: '改成员角色模板。降级最后一个管理员会被拒', risk: W },
      { m: 'DELETE', p: '/api/team/members/{userId}', d: '把成员移出本租户（不删其全局账号）。其 API Key 同时失效', risk: D },
      { m: 'POST', p: '/api/team/roles', d: '★ 新建自定义角色：勾权限组合成新岗位。只能授予自己已有的权限，越权会被 403 拒', risk: W, q: { permissions: '权限 action 数组，必须是调用方自己拥有的那些' } },
      { m: 'PATCH', p: '/api/team/roles/{id}', d: '改自定义角色的名称/说明/权限。系统模板不可改', risk: W },
      { m: 'DELETE', p: '/api/team/roles/{id}', d: '删自定义角色。还有成员在用会被拒', risk: D },
      { m: 'GET', p: '/api/team/service-accounts', d: '本租户的机器账号', risk: R },
      { m: 'DELETE', p: '/api/team/service-accounts/{userId}', d: '删机器账号，其全部 API Key 同时吊销。人类成员走此口会被拒', risk: D },
    ],
  },
  {
    id: 'knowledge',
    name: '知识库',
    about: '外部知识源接入与检索。',
    ops: [
      { m: 'GET', p: '/api/knowledge/external', d: '已接入的外部源', risk: R },
      { m: 'PUT', p: '/api/knowledge/external', d: '接入/更新一个外部源', risk: W },
      { m: 'DELETE', p: '/api/knowledge/external', d: '断开外部源', risk: D },
      { m: 'POST', p: '/api/knowledge/external/search', d: '在外部源里检索', risk: R },
      { m: 'POST', p: '/api/knowledge/external/test', d: '测连通性', risk: R },
      { m: 'GET', p: '/api/knowledge/docs', d: '本地资料库列表（含生效量/累计量字数）', risk: R },
      { m: 'POST', p: '/api/knowledge/docs/upload', d: '上传资料并解析入库（同名视为更新，单份≤8万字）', risk: W },
      { m: 'POST', p: '/api/knowledge/docs/{id}/toggle', d: '按份开关：是否参与 AI 召回', risk: W },
      { m: 'DELETE', p: '/api/knowledge/docs/{id}', d: '删除一份资料（只删库里的行，原文件在 uploads 卷另行管理）', risk: D },
      { m: 'POST', p: '/api/knowledge/docs/search', d: '预览本地资料召回效果（验证「AI 到底查不查得到」）', risk: R },
    ],
  },
  {
    id: 'benchmark',
    name: '对标账号情报',
    about:
      '配置我们盯的对标账号 → 采集它们的热门内容元数据 → AI 映射到我们业务（风格画像 + 场景/产品/卖点映射 + 差距清单）→ 结论进知识库供智能体检索。' +
      '采集动作在 Agent 侧用浏览器能力完成（服务端不引无头浏览器）；本组提供的是**契约、接收与分析**。',
    ops: [
      { m: 'GET', p: '/api/benchmark/accounts', d: '对标账号清单（含每个账号已采集条数）', risk: R },
      { m: 'POST', p: '/api/benchmark/accounts', d: '新增对标账号', risk: W },
      { m: 'PATCH', p: '/api/benchmark/accounts/{id}', d: '改对标账号', risk: W },
      { m: 'DELETE', p: '/api/benchmark/accounts/{id}', d: '删对标账号（连同其采集内容与分析结果）', risk: D },
      { m: 'GET', p: '/api/benchmark/collect-spec', d: '★ 采集契约：要采哪些字段、怎么算热门、怎么提交（给 Agent 读）', risk: R },
      { m: 'POST', p: '/api/benchmark/contents', d: '提交采集到的内容元数据（内容链接是幂等键，重复提交不重复入库）', risk: W },
      { m: 'GET', p: '/api/benchmark/contents', d: '已采集的热门内容（排序维度可切换：综合热度/互动总量/播放量/发布时间）', risk: R },
      { m: 'POST', p: '/api/benchmark/prune', d: '清理超保留期的采集内容（默认保留 90 天，需确认串）', risk: D, q: { days: '保留天数，缺省 90', confirmToken: '固定传 PRUNE，防误调' } },
      { m: 'POST', p: '/api/benchmark/analyze', d: '★ 触发 AI 映射分析（会调模型）', risk: W },
      { m: 'GET', p: '/api/benchmark/insights', d: '分析结果：风格画像 + 差距清单', risk: R },
    ],
  },
  {
    id: 'content',
    name: '内容提取',
    about: '上传文档/录音/URL，抽成结构化字段并人工确认。',
    ops: [
      { m: 'GET', p: '/api/content/extractions', d: '提取任务列表', risk: R },
      { m: 'GET', p: '/api/content/extractions/{id}', d: '任务详情（含抽出的字段与缺失项）', risk: R },
      { m: 'POST', p: '/api/content/extractions/upload', d: '上传文档并提取', risk: W },
      { m: 'POST', p: '/api/content/extractions/transcript', d: '上传录音转写并提取；可选请求头 X-Idempotency-Key 幂等（同租户同 key 重复请求返回上次作业/文档摘要，不重复建档、不重复同步产品）', risk: W },
      { m: 'POST', p: '/api/content/extractions/url', d: '按 URL 抓取并提取', risk: W },
      { m: 'POST', p: '/api/content/extractions/{id}/confirm', d: '人工确认抽出的字段', risk: W },
      { m: 'GET', p: '/api/content/extractions/documents', d: '已提取文档列表', risk: R },
      { m: 'DELETE', p: '/api/content/extractions/documents/{id}', d: '删文档及其字段', risk: D },
    ],
  },
  {
    id: 'feedback',
    name: '问题反馈',
    about: '用户提的问题与官方回复。',
    ops: [
      { m: 'GET', p: '/api/feedback', d: '反馈列表', risk: R },
      { m: 'POST', p: '/api/feedback', d: '提交反馈', risk: W },
      { m: 'GET', p: '/api/feedback/{id}', d: '反馈详情', risk: R },
      { m: 'GET', p: '/api/feedback/{id}/issue-link', d: '生成提交到作者仓库的 issue 链接', risk: R },
      { m: 'PATCH', p: '/api/feedback/{id}', d: '回复/改反馈', risk: W },
      { m: 'DELETE', p: '/api/feedback/{id}', d: '删反馈', risk: D },
    ],
  },
  {
    id: 'llm',
    name: '模型直调',
    about: '直接调对话模型。走这条不会经过平台的额度记账，慎用。',
    ops: [
      { m: 'GET', p: '/api/llm/chat/options', d: '可选对话模型（当前生效配置 + 本租户可见方案；不含 Key 与完整 baseUrl）', risk: R },
      { m: 'POST', p: '/api/llm/chat', d: '直调对话模型', risk: W, q: { '⚠️': '不扣平台额度，等于绕过计费', profileId: '可选：用某条模型方案跑本次请求，不改全局配置' } },
    ],
  },
  {
    id: 'model-config',
    name: '模型配置（部署级）',
    about: '配置各家模型接入与 API Key。属于部署者配置，Agent 一般不该动。',
    ops: [
      { m: 'GET', p: '/api/admin/model-config', d: '读配置（密钥只返回掩码）', risk: R },
      { m: 'PUT', p: '/api/admin/model-config/chat', d: '改对话模型配置', risk: W, q: { apiKey: '传空串=保持原样；不传=不变' } },
      { m: 'PUT', p: '/api/admin/model-config/image', d: '改生图模型配置', risk: W },
      { m: 'PUT', p: '/api/admin/model-config/video', d: '改生视频模型配置', risk: W },
      { m: 'GET', p: '/api/admin/model-config/profiles', d: '配置档列表', risk: R },
      { m: 'POST', p: '/api/admin/model-config/profiles/save', d: '存配置档', risk: W },
      { m: 'POST', p: '/api/admin/model-config/profiles/{id}/activate', d: '切换配置档', risk: W },
      { m: 'DELETE', p: '/api/admin/model-config/profiles/{id}', d: '删配置档', risk: D },
      { m: 'POST', p: '/api/admin/model-config/test-chat', d: '测对话模型连通（调模型）', risk: W },
      { m: 'POST', p: '/api/admin/model-config/test-image', d: '测生图模型连通（调模型）', risk: W },
      { m: 'POST', p: '/api/admin/model-config/test-video', d: '测生视频模型连通（调模型）', risk: W },
      { m: 'POST', p: '/api/admin/model-config/test-comfy', d: '测 ComfyUI 连通', risk: W },
      { m: 'GET', p: '/api/admin/model-config/agent-skillpack', d: '取给 Agent 用的技能包描述', risk: R },
      { m: 'DELETE', p: '/api/admin/model-config/{scope}', d: '清掉某类模型配置（会连同密钥）', risk: D },
      { m: 'POST', p: '/api/admin/model-config/chat/models', d: '拉取对话服务商的可用模型清单（可带未保存的 baseUrl/apiKey 先试）', risk: R },
      { m: 'GET', p: '/api/desktop/config', d: '读桌面端部署配置（品牌名/图标/语音服务地址与令牌，令牌只给「是否已配置」）', risk: R },
      { m: 'PUT', p: '/api/desktop/config', d: '改桌面端部署配置（只改请求里出现的字段）', risk: W },
    ],
  },
  {
    id: 'admin',
    name: '备份与存储治理（部署级）',
    about: '本租户数据备份、产物占用统计与清理。',
    ops: [
      { m: 'GET', p: '/api/admin/backup', d: '本租户 JSON 快照下载（同时在 uploads/backups 留一份）', risk: R, q: { '⚠️': '含本租户用户手机号等敏感数据，别外传' } },
      { m: 'POST', p: '/api/admin/backup/restore', d: '从备份 JSON 恢复本租户数据（破坏性，需确认串；merge 不删现有数据 / replace 覆盖本租户）', risk: D, q: { '⚠️': '覆盖模式会先清空本租户在目标表里的行再写入，无法撤销' } },
      { m: 'GET', p: '/api/admin/storage', d: '产物占用统计', risk: R },
      {
        m: 'POST', p: '/api/admin/storage/cleanup',
        d: '清理 N 天前且未被引用的产物，以及已软删超期的产物（行+物理文件）。**不可回滚**',
        risk: D,
        q: { beforeDays: '天阈值，传 0 只为实测连通性', confirmToken: '固定传 CLEANUP，防手滑' },
      },
    ],
  },
];

/** 危险操作速查：只想要「别手滑」的清单时读这个 */
export function destructiveOps(): { m: string; p: string; d: string; group: string }[] {
  return MANIFEST.flatMap((g) => g.ops.filter((o) => o.risk === 'destructive').map((o) => ({ m: o.m, p: o.p, d: o.d, group: g.id })));
}

/** 清单里声明过的全部「METHOD /path」，smoke 用它跟真实路由比对做漂移检查 */
export function manifestRouteKeys(): Set<string> {
  return new Set(MANIFEST.flatMap((g) => g.ops.map((o) => `${o.m} ${o.p}`)));
}

/**
 * 破坏性操作的实际路径模板（Nest 风格 :param），供运行期按请求路径识别。
 *
 * 为什么要「识别」而不是给每个端点加守卫：逐个端点加标记，加漏一个就等于没防护，
 * 而漏的那个恰好是最容易被误调的那个。清单是单一事实来源，转成运行时模式只有一个地方要对。
 */
/**
 * 把清单里的路径模板（`/api/products/{id}`）转成匹配真实路径的正则。
 *
 * **顺序不能反**：必须先转义字面量，再把占位符换成 `[^/]+`。
 * 反过来写（先替换再转义）会把 `[^/]+` 里的 `[`、`^`、`]`、`+` 一起转义成字面量，
 * 正则退化成「匹配字符串 `[^/]+` 本身」—— 所有带路径参数的操作永远匹配不上，
 * 而且不报错、没有测试会红：自动快照静默失效，直到真出事那天才发现没底。
 */
export function manifestPathToRegExp(path: string): RegExp {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped.replace(/\\\{[^}]+\\\}/g, '[^/]+')}$`);
}

export function destructivePatterns(): { method: string; pattern: RegExp }[] {
  return MANIFEST.flatMap((g) =>
    g.ops.filter((o) => o.risk === 'destructive').map((o) => ({
      method: o.m,
      // {id} → :id，再转成能匹配任意一段路径的捕获组
      pattern: manifestPathToRegExp(o.p),
    })),
  );
}