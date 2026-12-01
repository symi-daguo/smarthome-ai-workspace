/**
 * 权限 action 全集。
 *
 * 命名约定：`<资源>:<动词>`，动词分 read / write / delete 三档 ——
 * `resource.read` / `resource.write` 二元切分是这类系统的通行做法（BSD-3-Clause，许可证已核实）。
 * 为什么不一律 `:manage`：manage 把「看」和「改」绑在一起，于是
 * 「财务要能看报价金额但不能改价」这种最常见的诉求根本无法表达 ——
 * 结果就是要么给全权（财务能乱改价），要么干脆不给（财务看不到账）。
 *
 * 1.3.2 起把 delete 从 write 里拆出来：破坏性操作（删方案、删订单、删产物…）
 * 原来只要 write 级权限就能执行 —— 「能改」顺手就能「删干净」，且删了不可逆
 * （快照能还原数据库行，但已扣的额度与已生成的文件回不来）。
 * 拆开之后「能改不能删」才表达得出来：设计师可以改自己的方案，删客户方案要管理员。
 *
 * 哪些删除没有另设 delete 档，理由写在下面 —— 不是漏了，是这些动作本来就只有管理档：
 *   - 团队成员 / 角色的增删改（tenant:member:manage / tenant:role:assign）：
 *     这个域已经是「管理员专属」，再叠一层 delete 只会制造「能管人却删不掉人」，
 *     正是 1.3.2 要修掉的那种不对称。
 *   - platform:* 与备份恢复 / 存储清理：平台运维动作，能进来的人本来就是运维。
 *
 * 二元切分的另一半配套规则在 ability.factory.ts：**有 write / delete 隐含有 read**。
 * 少了这条，角色定义就得为每个资源重复写两遍 read，且会出现
 * 「能改却看不到」这种反直觉的权限组合。
 *
 * 刻意保留单动作、不拆二元的（它们天生一体，拆了只会制造无意义的组合）：
 *   platform:*          平台级运维动作
 *   tenant:member:manage / tenant:role:assign / tenant:token:grant
 *                        成员增删改、角色分配、额度发放本身就是一件事
 *   content:extract     提取本身就是一次写操作，没有「只读地提取」
 *   knowledge:manage    上传 / 开关 / 重建索引是同一件「维护」；
 *                        删除单独拆到 knowledge:delete，因为它同时管着写
 *
 * **不列「没有对应动作」的权限**：
 *   publish:read / publish:write
 *                        「朋友圈/小红书」不是一个独立板块，只是预置 Agent 人设 + 生图工具入口，
 *                        能力已被 content:read / content:generate 覆盖。留着一个勾了没用的权限项，
 *                        比没有更误导用户（界面显示「可用」，实际什么都不影响）。
 *   platform:tenant:manage
 *                        后端零路由。开源自部署时它被降级成 tenant:member:manage
 *                        （见 agent.controller.ts 的说明），留着就是个空壳。
 * 这两条已从本清单、seed、前端名表与数据库里一并清掉。
 */
export const PERMISSIONS = [
  // —— 平台级 ——
  'platform:billing:manage',
  'platform:audit:view',

  // —— 租户管理 ——
  'tenant:member:manage',
  'tenant:role:assign',
  'tenant:billing:view',
  'tenant:token:grant',

  // —— 报价 ——
  'quote:read',
  'quote:write',
  'quote:delete',

  // —— 接单 ——
  'order:read',
  'order:write',
  'order:delete',

  // —— AI 生成与产物库 ——
  'content:read',
  'content:generate',
  'content:extract',
  // 方案 / 点位布局 / 灯光场景 / 画布 / 产物 / 智能体 / 提取文档的删除都归这一档：
  // 它们是同一个内容域，拆成六个 action 只会让角色配置更难懂
  'content:delete',

  // —— 知识库 ——
  'knowledge:read',
  'knowledge:manage',
  // 断开外部源与删除本地资料：manage 同时管上传与开关，删除必须再单独收紧
  'knowledge:delete',

  // —— 对标账号情报 ——
  'benchmark:read',
  'benchmark:write',
  // 删账号（连带内容与分析）与清理超期内容
  'benchmark:delete',

  // —— 反馈与客服 ——
  'cs:read',
  'cs:write',
  // 删反馈：与删除成员/方案同属破坏性，不能「能提就能删」
  'cs:delete',
] as const;

export type PermissionAction = (typeof PERMISSIONS)[number];

/**
 * 写 / 删权限隐含的读权限。
 *
 * 放在这里而不是散在各处：这是「三档切分」的配套规则，只应有一处定义。
 * 新增成对的权限时记得同步登记，否则「能写却看不到」「能删却看不到列表」。
 */
export const WRITE_IMPLIES_READ: Record<string, string> = {
  'quote:write': 'quote:read',
  'quote:delete': 'quote:read',
  'order:write': 'order:read',
  'order:delete': 'order:read',
  'content:generate': 'content:read',
  'content:delete': 'content:read',
  'cs:write': 'cs:read',
  'cs:delete': 'cs:read',
  'benchmark:write': 'benchmark:read',
  'benchmark:delete': 'benchmark:read',
  'knowledge:delete': 'knowledge:read',
  // 这两组漏登记过，后果都是「明明有写权限却被读接口挡在门外」：
  //   knowledge:manage 的角色调 POST /knowledge/docs/search（要 knowledge:read）→ 403
  //   content:extract  的角色看不了 GET /media/assets（要 content:read）→ 403
  'knowledge:manage': 'knowledge:read',
  'content:extract': 'content:read',
};

/**
 * 权限 action 的人话说明与分组（按业务归类，不按技术前缀）**放在前端**
 * （apps/web/src/pages/TeamPage.tsx）—— 后端只管 action 本身与校验，
 * 不再维护一份平行的中文名表：两份表并存时，漏改一处就会出现
 * 「界面显示的权限名与实际生效的 action 对不上」，而两边都不报错。
 */
