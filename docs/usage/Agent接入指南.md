# Agent 接入指南

> 适用版本：**1.8.5** · 更新日期：2027-01-02

面向任何能发 HTTP 请求的外部 AI Agent（桌面助手、命令行工具、云端大模型平台、自研脚本……）。
本文只讲**怎么把本系统接进来并安全地用起来**；具体有哪些能力由
`GET /api/agent/manifest` 自描述，接入方不必照搬本文。

> **为什么生成类动作主要走接口而不是界面**
> 建档、方案文案、效果图、场景视频、结构化提取、产品批量补全这些动作都会调用模型、
> 产生算力开销。系统把它们**从界面上收起**（源码里以注释保留，接口与参数一个没少），
> 避免把「点一下就产生开销」摆在日常操作位上，也免得使用者误以为要先付费才能用。
> 也就是说：**这些能力本来就该由 Agent 调用**，你按下面的流程接进来即可。

---

## 1. 三种接入方式

| 方式 | 端点 | 适合 |
|---|---|---|
| **MCP**（Agent 协作的主流协议） | `POST /api/mcp` | 支持 MCP 协议的主流 Agent 客户端**零封装**接入，见 §1.1 |
| **能力清单**（推荐起点） | `GET /api/agent/manifest` | 所有平台。返回 21 组、240 条操作、权限、风险等级与用法说明 |
| **OpenAPI** | `GET /api/docs`（页面）<br>`GET /api/docs-json`（机器可读） | 需要自动生成客户端 / 补全 / 调试台。**生产环境（`NODE_ENV=production`）已关闭 Swagger**，这两个端点只在开发环境可用 |
| **REST** | `http://<host>:3080/api/*` | 一切。API Key 即 Bearer token |

三者信息同源：清单里的每条操作都带 `p`（路径）、`risk`（风险）、`q`（注意事项）、
`d`（一句话说明），且与代码里的真实路由**由 smoke 双向校验**（漏声明和虚构路由都会让门禁失败）。

### 1.1 MCP 接入（模型上下文协议）

`POST /api/mcp`，JSON-RPC 2.0，支持单条与批量。**工具列表直接来自上面那份能力清单**，
所以 REST 新增接口会自动出现在 MCP 里，不会出现两套口径。

**认证**：与 REST 完全一致，`Authorization: Bearer <API Key>`。没有单独的 MCP 凭证体系。

**四个方法**：

```bash
TOKEN=<你的 API Key>

# 1) 握手
curl -s -X POST http://localhost:3080/api/mcp \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}'

# 2) 列工具（已按你的权限过滤：viewer 看不到发 Key / 删数据这类工具）
curl -s -X POST http://localhost:3080/api/mcp \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

# 3) 调工具：名字由「方法 + 路径」生成，GET /api/products → get_products
curl -s -X POST http://localhost:3080/api/mcp \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_products","arguments":{}}}'

# 4) 有路径参数的工具：POST /api/agent/snapshots/{id}/restore → post_agent_snapshots_id_restore
#    arguments 里同时支持 query / body 两个对象
curl -s -X POST http://localhost:3080/api/mcp \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"post_agent_snapshots_id_restore","arguments":{"id":"<快照id>","body":{"confirm":"<前8位>"}}}}'
```

**客户端配置**（以通用 MCP 客户端为例）：

```json
{
  "mcpServers": {
    "smart-home-workspace": {
      "type": "http",
      "url": "http://<host>:3080/api/mcp",
      "headers": { "Authorization": "Bearer <API Key>" }
    }
  }
}
```

**三个必须知道的行为**：

- **权限不放大**：工具调用会转发到本机 REST 端点，走的是同一条 JWT + RBAC + 审计 + 幂等链路。
  拿只读 Key 调写工具会得到 `isError: true` 且正文含 `403`，与直接调 REST 一致。
- **报错是工具级的**：未知工具或调用失败返回 `result.isError = true`（不是 JSON-RPC 顶层 error），
  这样模型能看到原因并自我纠正，不会整轮中断。
- **通知不回收响应**：`notifications/initialized` 这类无 `id` 请求返回 `202` 且无正文，符合规范。

---

## 2. 认证

```
所有 /api/*（除 /api/auth/* 与 /api/public/*）都需要 Authorization: Bearer <token>
```

API Key **本身就是一枚 JWT**，不需要再换 token。

拿 Key 的流程：

1. 用管理员账号登录 `POST /api/auth/login {phone, password}`
2. 建一个服务账号：`POST /api/team/service-accounts {name, roleKey}`
3. 签发 Key：`POST /api/agent/keys {name, serviceAccountId, ttlDays}`（`ttlDays` 可选，1–365，默认 90）
4. 之后所有请求带 `Authorization: Bearer <key>`

**不要用真人账号的 token 跑自动化**——审计日志会把操作记到那个人头上，且权限是全的。

### 跨租户

默认用 Key 里的首个成员身份。跨租户时加 `X-Tenant-Id: <tenantId>`。

---

## 3. 权限模型

- 25 个 permission action，**读 / 写 / 删三档分离**（`content:read` / `content:generate` / `content:delete`…）。
  1.3.2 起破坏性删除单独要 `:delete`：只有 `write` 的 Key 删不动东西，避免「能改就能删干净」。
  写与删都隐含读（能改/能删必然能看列表），不必额外申请 `:read`。
- 清单支持 `?effective=1`：**按调用者权限过滤**，只返回这把 Key 真的能调的操作。
  - 只读 Key 拿到的清单里不会出现"删除产品"，只有 `write` 的 Key 也不会出现删除类操作，
    Agent 不会照着错的能力反复撞 403
- 任务中心、团队等高危域对普通成员隐藏，与角色模板承诺一致

---

## 3.1 按「成员 × 时间 × 关键字」查审计与任务

控制台页面用的就是这两组参数，Agent 可以用同一套口径复盘一次动作。

| 接口 | 门槛 | 参数 |
|---|---|---|
| `GET /api/team/members/brief` | `content:read` **或** `order:read` | 无。只回 `id / displayName / roleName`，**不含手机号与权限明细** |
| `GET /api/agent/audit` | `platform:audit:view` | `q`、`actorId`、`from`、`to`、`page`、`pageSize`、`actorKind`、`requestId`、`limit` |
| `GET /api/tasks` | `content:read` | `q`、`userId`、`from`、`to`、`status`、`kind`、`page`、`pageSize` |

口径：

- `q`：审计匹配 `action / path / requestId`，任务匹配 `params.title / params.prompt`；**大小写不敏感，空串等于不筛**
- `actorId` / `userId`：可重复传，也可逗号分隔（多选）；**传别的租户的成员 id 只得到 0 行，不会 403**
- `from` / `to`：`YYYY-MM-DD`，按 **Asia/Shanghai 整天闭区间**（当天 `23:59:59.999` 含，次日 `00:00` 不含）
- 审计返回 `total`（分组与分页页脚要用的总数）与每行的 `actorName`；`count` 仍是本页条数
- 审计**只保留 90 天**：`from` 早于保留期会被收敛到 90 天前，响应里 `rangeClamped: true` 说明这件事
- `pageSize` 审计上限 100、任务上限 100；审计的 `limit`（≤500）是给老调用方留的兼容参数

---

## 4. 会扣额度的接口：必须带 `clientRequestId`

**这是最容易踩的坑，务必读。**

以下三个接口**先扣额度再干活**：

| 接口 | 扣什么 |
|---|---|
| `POST /api/media/images` | 生图 / 局部重绘 |
| `POST /api/media/videos` | 生视频（单价最高） |
| `POST /api/plans` | 方案生成（按页数计，9~16 页） |

规则：

- 请求体带 `clientRequestId`（≤64 字符，任意字符串，建议 UUID）
- **同一个键重放 → 直接返回首次产物，带 `deduped: true`，不重复出图也不重复扣费**
- 生成中**结果未知**（超时 / 网络中断）时，**复用同一个键重试**
- 确认成功后**换新键**，表示这是一次新的生成意图

```bash
RID=$(uuidgen)
curl -X POST "$API/api/media/images" \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d "{\"prompt\":\"客厅灯光效果\",\"clientRequestId\":\"$RID\"}"
# 网络断了就用同一个 $RID 再发一次 —— 不会二次扣费
```

不带这个键也能调，但**弱网重试或用户重复点击会二次扣费**，这是客诉退款的高发原因。

> 注意与 `X-Request-Id` 区分：那是给**审计日志**串联用的，和防重复扣费是两件事。

---

### 4.1 采集端入站（1.8.0）

面向采集端（如数字人服务）自动投递内容的约定。**机器 API Key 调这些接口需要对应权限**，
权限不足会返回 403，body 的 `message` 写明缺少的 action（`PERMISSION_DENIED: 缺少所需权限（order:write）`）。

| 接口 | 需要权限（服务账号角色示例） | 说明 |
|---|---|---|
| `POST /api/content/extractions/transcript` | `content:extract`（tenant_admin / sales / designer / operator / marketing / delivery） | 可选请求头 `X-Idempotency-Key`：同一租户同一 key 重复请求返回上次的作业/文档摘要（`deduped: true`），**不重复创建 ExtractedDocument、不重复同步产品**；不带该头保持原行为。并发首个未完成时返回 `{ deduped: true, inProgress: true }` |
| `POST /api/orders/intake` | `order:write`（tenant_admin / sales / operator / delivery / service；**viewer 无**） | 可选 `source` / `sourceRef`；`source=digital-human` 时自动建档并返回 `orderId`、`draftPlanAuto`；不带 source 保持「只解析、不建档」。幂等键：请求体 `clientRequestId` 优先，其次请求头 `X-Idempotency-Key` |
| `POST /api/orders/{id}/draft-plan` | `order:write` | 需求单 → 方案草稿（DRAFT）。返回 `{ orderId, planId, status, deduped? }`；已有 `planId` 直接返回、生成中返回 `generating`、失败可重复调用重试；并发/重试不会重复建方案 |
| `POST /api/plans/{id}/publish` | `content:generate` | 人工确认草稿后发布（解除 DRAFT），客户分享链接才可访问；草稿状态下分享链接一律 404 |

**自动草稿开关**：环境变量 `AUTO_DRAFT_PLAN=1`（默认关闭）。仅对 `source=digital-human` 的入站订单生效：
intake 建档成功后异步调用方案草稿生成，**不阻塞建单**；失败只写入订单 `draftPlanStatus=failed`
与 `draftPlanError`，随后可调 `POST /api/orders/{id}/draft-plan` 人工重试。

**草稿约束**：`draft=true` 的方案未发布（`/api/public/plans/{token}` 404）、未冻结（不创建 Quote/QuoteVersion）；
内容预填客户、面积/预算、需求要点、重点空间（来自 `systems` 矩阵）。人工可在工作台「查看挂接方案」打开继续完善。

**讲解音频**：`POST /api/plans/{id}/narration-audio`（`content:generate`）依赖 `NARRATION_TTS_URL`
（采集端 8767 的 `/api/tts/synthesize`）。未配置或服务不可用时只影响音频（503，错误码
`NARRATION_TTS_NOT_CONFIGURED` / `NARRATION_TTS_UNREACHABLE` / `NARRATION_TTS_FAILED` / `NARRATION_TTS_NOT_AUDIO`），
不影响方案草稿、方案读取与报价。

---

### 4.2 与 Open Smart Space 协作：跨平台调用示例（1.8.0）

`Open Smart Space`（多租户经营平台，Java + Vue 的另一仓库）**不重写 AI 生成能力**：需要「方案草稿 / 讲解音频」时通过本系统的 HTTP API 调用。两边不共库、不做双向数据同步；本系统这边只要开一个服务账号（API Key），权限按最小集合给。

**服务账号与最小权限**（用管理员登录 token 创建）：

- 建议角色：`operator`（含 `order:write`、`content:read`、`content:generate`、`content:extract`）或 `sales`；
  `viewer` 只有读权限，调写接口会被 403 拒绝（`message` 写明缺少的 action）；
- 租户自建角色时，至少包含：`order:write`、`content:read`、`content:generate`、`content:extract`。

```bash
# 0) 建服务账号 + 签发 Key（Key 只返回一次）
curl -X POST "$API/api/agent/service-accounts" -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' -d '{"name":"Open Smart Space","roleKey":"operator"}'
curl -X POST "$API/api/agent/keys" -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'Content-Type: application/json' -d '{"name":"oss-prod","ttlDays":365,"serviceAccountId":"<上一步返回的 id>"}'

# 1) 采集端接单入站（幂等键放请求头；同一 key 重复请求返回同一 orderId，不重复建档）
KEY="<上一步返回的 apiKey>"
IK="oss-order-20261231-0001"
curl -X POST "$API/api/orders/intake" -H "Authorization: Bearer $KEY" \
  -H "X-Idempotency-Key: $IK" -H 'Content-Type: application/json' \
  -d '{"rawInput":"客户 120㎡ 三室两厅，预算 4-6 万，想做客厅灯光与主卧窗帘","source":"digital-human","sourceRef":"oss-project-42"}'
# → { ..., "orderId": "...", "draftPlanAuto": false, "draftPlanStatus": "none" }

# 2) 需求单 → 方案草稿（重复调用返回同一 planId；失败可再次调用重试，不会重复建方案）
curl -X POST "$API/api/orders/$ORDER_ID/draft-plan" -H "Authorization: Bearer $KEY"
# → { "orderId": "...", "planId": "...", "status": "ready", "deduped": false }

# 3) 读方案确认是 DRAFT（draft=true 时 /api/public/plans/{shareToken} 返回 404）
curl "$API/api/plans/$PLAN_ID" -H "Authorization: Bearer $KEY"

# 4) 人工确认后发布（解除 DRAFT；也可以在工作台点发布）
curl -X POST "$API/api/plans/$PLAN_ID/publish" -H "Authorization: Bearer $KEY"
# → { "id": "...", "draft": false, "shareToken": "...", "alreadyPublished": false }

# 5) 按页讲稿合成讲解音频（需服务端配置 NARRATION_TTS_URL；失败只影响音频，不影响方案 / 报价）
curl -X POST "$API/api/plans/$PLAN_ID/narration-audio" -H "Authorization: Bearer $KEY" \
  -H 'Content-Type: application/json' -d '{"text":"第一页封面讲稿……"}'
# → { "available": true, "versionNo": 1, "bytes": 123456, "durationSec": 12.3, "downloadUrl": "/api/plans/{id}/narration-audio/file" }
```

**边界**：合同 / 印章 / 项目施工 / 进销存 / 采购 / 财务 / 售后 / 多租户与部门数据权限归 Open Smart Space，本系统不重复实现；反过来对方也不调用上面之外的接口做数据写入。两边都不改写对方数据库。

**状态口径**：草稿 `draft=true` 未发布未冻结（不创建报价单）；`POST /api/plans/{id}/publish` 后客户分享链接才可访问；讲解音频按方案版本缓存（文件名 `{planId}-v{versionNo}.wav`，版本号变化后需重新生成）。

---

## 5. 动数据前先打快照

```
POST /api/agent/snapshots {label}          → 拿 snapshotId
…执行操作，带 X-Snapshot-Id: <id>…
出问题：POST /api/agent/snapshots/{id}/restore {confirm:"<id 前 8 位>"}
```

清单里 `risk=destructive` 的操作若未带 `X-Snapshot-Id`，系统会**先读出该租户的数据、
操作成功后再落库**成一份快照（请求本身失败则不留副本），事后去 `/api/agent/snapshots` 能找到。

**撤不回的**：已花掉的模型调用费、已由外部 API 生成的图片/视频、已发出的通知。快照只还原数据库行。

**快照还原不回滚密钥**：快照里的模型配置（`modelSetting` / `modelProfile`）存的是脱敏投影，
只有 `hasKey` / `hasComfyKey` 标记，没有 `apiKey` / `comfyApiKey`。还原时按 `scope` / `name` 合并，
库里现有的密钥保持不变；配置行整行被删掉后重建才需要重新填 Key。

还原响应里的 `ok` 只在**完整回滚**时为 `true`（`failures` 为空）。有行没写回时 `ok=false`，
`failures[]` 逐条给出 `{ table, key, reason }`，其中 `SNAPSHOT_TABLE_MISSING` 表示
这份快照是旧版本（1.3.1 及更早）打的、本来就没有这张表 —— 此时该表的写回与删除都跳过，
不会把本租户的自定义角色当「快照外的新行」删掉。**只读 `ok` 判断成败就够，别忽略 `failures`。**

两个清理端点额外要求**显式确认串**（与备份恢复同一口径），缺了直接 400：

| 接口 | 必填 body |
|---|---|
| `POST /api/benchmark/prune` | `{"confirmToken":"PRUNE"}` |
| `POST /api/admin/storage/cleanup` | `{"confirmToken":"CLEANUP"}` |

天数参数（`prune` 的 `days`、`cleanup` 的 `beforeDays`）口径一致：

| 传值 | 行为 |
|---|---|
| 缺省 / 空串 / 纯空白 | 按默认保留期（prune 90 天、cleanup 30 天） |
| `0` | **清空全部**未引用产物（cleanup）／全部超期内容（prune）—— `cleanup` 会连刚上传的未引用产物一起删 |
| 负数 / 非数字 | 400（`DAYS_INVALID` / `BEFORE_DAYS_INVALID`），不钳成 0 |

产物单条删除已改**软删**（行打标、物理文件保留），快照还原能连文件一起恢复；
`storage/cleanup` 是唯一真正 unlink 文件的地方，响应里带 `irreversible: true`，**不可回滚**。

---

## 6. 错误处理

错误体统一为 `{ statusCode, message, error }`。
**`message` 是稳定的英文错误码**（如 `PLAN_NOT_FOUND`、`IMAGE_KEY_MISSING`），
请据此分支，不要去匹配中文文案——文案会改，码不会。

常见：

| 码 | 含义 | 该做什么 |
|---|---|---|
| 401 | Key 失效 / 过期 | 重新签发，**不要重试刷屏** |
| 403 | 权限不足 | 调 `?effective=1` 看这把 Key 到底能调什么 |
| 429 | 触发限流 | 退避重试，别并发打 |
| 503 + `IMAGE_EDIT_UNSUPPORTED` | 当前出图通道不支持遮罩重绘 | 切 OpenAI 兼容通道，或改用整图重绘 |
| 503 + `LLM_KEY_MISSING` | 模型 Key 未配 | 去「模型配置」页填 |

---

## 7. 按接入形态的要点

平台差异只在"怎么写 HTTP 请求"，认证与幂等完全一致。

- **通用 REST 客户端**（脚本、命令行工具、桌面助手）：直接用 REST + 能力清单；
  也可把 `?index=1` 的 JSON 存成 skill 文档，让模型按清单自选工具
- **只接受 MCP 的平台**：本项目目前提供 REST 与 OpenAPI；
  若平台强制要 MCP，可用一个薄 MCP server 包一层
  （清单已经自描述，映射是机械工作，不涉及业务逻辑）
- **自研脚本 / 定时任务**：务必用**服务账号 + API Key**，并遵守第 4 节的幂等约定

---

## 8. 自我校验

接入完成后跑一遍这三件事，就能确认是通的：

```bash
# 1) 认证 + 拿到清单（应看到 21 组、240 条、30 个破坏性操作）
curl -s "$API/api/agent/manifest?index=1" -H "Authorization: Bearer $KEY"

# 2) 权限感知（换一把只读 Key 再跑，结果应明显变少）
curl -s "$API/api/agent/manifest?effective=1" -H "Authorization: Bearer $KEY"

# 3) 幂等（同一个键发两次，第二次 deduped 应为 true，且只扣一次额度）
#    见第 4 节
```

本项目自身的 smoke 每次都会校验：能力清单与真实路由**双向零漂移**、
每条操作的声明权限与代码里的 `@RequirePermissions` 逐条一致。
**新增接口而忘了更新清单，门禁会直接失败**——所以能力清单不会悄悄过期。
