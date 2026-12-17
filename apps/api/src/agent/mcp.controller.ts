import { Body, Controller, Post, Req, Res, HttpCode, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request, Response } from 'express';
import { MANIFEST, OP_PERMISSIONS, type ManifestOp } from './manifest.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AuthProfile } from '../auth/auth.service.js';
import { TenantGuard } from '../tenants/tenant.guard.js';
import { PermissionsGuard } from '../rbac/permissions.guard.js';

/**
 * MCP（Model Context Protocol）端点 —— 面向 2027 年的 Agent 协作。
 *
 * ## 为什么要自己写，而不是装 @modelcontextprotocol/sdk
 * MCP 的 Streamable HTTP 传输核心只有四个方法：`initialize` / `tools/list` /
 * `tools/call` / `ping`，本质是 JSON-RPC 2.0。装 SDK 会带进一整套传输与
 * 会话管理（约 1MB+），而我们需要的行为已经全部存在：
 * 鉴权（JWT）、权限（CASL + OP_PERMISSIONS）、审计（AuditInterceptor）、
 * 幂等（clientRequestId）、限流（Throttler）—— 这些都在现有 REST 管道里。
 * 所以这里**只做协议翻译**：tools/list 从现有 MANIFEST 生成，tools/call 转发到
 * 本机 REST 端点。零业务重复实现，权限/审计/幂等自动继承，不会出现
 * 「MCP 能绕过 REST 的权限校验」这类双实现漂移。
 *
 * ## 为什么转发走 127.0.0.1 而不是直接调 service
 * 直接注入各个 service 意味着 MCP 这条路要自己再走一遍权限判断与审计写入，
 * 一旦遗漏就是越权或漏审计。转发到自己的 REST 端点后，MCP 与普通客户端
 * 走的是**完全相同**的一条链路，不存在第二套真相。
 *
 * ## 工具命名
 * `GET /api/products/{id}` → `get_products_id`。清单里的路径是唯一事实源，
 * 新增 REST 接口只要写进 MANIFEST 就自动出现在 MCP 工具列表里。
 */

/** MCP 规范版本：客户端请求什么就回什么，未请求时用当前规范版本 */
const DEFAULT_PROTOCOL_VERSION = '2025-06-18';
const SERVER_NAME = 'smart-home-ai-workspace';

type JsonRpcId = string | number | null;

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: JsonRpcId;
  method?: string;
  params?: Record<string, unknown>;
}

interface ToolEntry {
  name: string;
  op: ManifestOp;
  group: string;
}

/** `GET /api/products/{id}` → `get_products_id`；只用 manifest 里的路径，不接受外部输入 */
function toolNameOf(op: ManifestOp): string {
  const tail = op.p.replace(/^\/api\//, '').replace(/[{}]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/_+$/g, '');
  return `${op.m.toLowerCase()}_${tail}`.toLowerCase();
}

function buildToolIndex(): Map<string, ToolEntry> {
  const map = new Map<string, ToolEntry>();
  for (const g of MANIFEST) {
    for (const op of g.ops) {
      const entry = { name: toolNameOf(op), op, group: g.id };
      // 路径唯一时工具名必然唯一；真撞了保留先出现的，避免静默覆盖
      if (!map.has(entry.name)) map.set(entry.name, entry);
    }
  }
  return map;
}

const TOOL_INDEX = buildToolIndex();

/** 从 `/api/x/{id}/y/{sub}` 抽出路径参数名 */
function pathParamsOf(path: string): string[] {
  return [...path.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]);
}

@UseGuards(AuthGuard('jwt'), TenantGuard, PermissionsGuard)
@Controller('mcp')
export class McpController {
  /**
   * JSON-RPC 2.0 端点。支持单条与批量；通知（无 id）返回 202 无正文。
   *
   * 鉴权交给全局 JWT 守卫：MCP 客户端在 headers 里带 `Authorization: Bearer <API Key>`，
   * 与 REST 完全一致。没有额外发明一套 MCP 专用凭证。
   */
  @Post()
  @HttpCode(200)
  async handle(
    @Req() req: Request,
    @Res() res: Response,
    @Body() body: JsonRpcRequest | JsonRpcRequest[],
    @CurrentUser() user: AuthProfile,
  ): Promise<void> {
    if (Array.isArray(body)) {
      const out: unknown[] = [];
      for (const one of body) {
        const reply = await this.dispatch(one, req, user);
        // 通知没有 id，规范要求不返回任何响应对象
        if (reply !== null) out.push(reply);
      }
      // 全是通知时规范要求 202 且无正文
      if (out.length === 0) {
        res.status(202).end();
        return;
      }
      res.status(200).json(out);
      return;
    }

    const reply = await this.dispatch(body ?? {}, req, user);
    if (reply === null) {
      res.status(202).end();
      return;
    }
    res.status(200).json(reply);
  }

  /** 分发单个 JSON-RPC 请求；通知返回 null */
  private async dispatch(
    reqBody: JsonRpcRequest,
    req: Request,
    user: AuthProfile,
  ): Promise<Record<string, unknown> | null> {
    const isNotification = reqBody.id === undefined || reqBody.id === null;
    const base = { jsonrpc: '2.0' as const, id: reqBody.id ?? null };
    const fail = (code: number, message: string): Record<string, unknown> => ({
      ...base,
      error: { code, message },
    });

    if (reqBody.jsonrpc !== '2.0' || typeof reqBody.method !== 'string') {
      return isNotification ? null : fail(-32600, 'Invalid Request: 需要 jsonrpc="2.0" 与 method');
    }

    const params = (reqBody.params ?? {}) as Record<string, unknown>;

    switch (reqBody.method) {
      case 'initialize':
        return {
          ...base,
          result: {
            // 客户端报什么版本就回什么：协议版本不匹配时由客户端决定是否继续
            protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : DEFAULT_PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: SERVER_NAME, version: process.env.npm_package_version ?? '1.4.0' },
            instructions:
              '本服务是智能家居门店 AI 工作台。工具来自 /api/agent/manifest 的能力清单，按你的权限过滤。'
              + '会扣额度的生成类工具请务必带 clientRequestId（重放不重复扣费）。'
              + '破坏性工具请先调用 post_agent_snapshots 打快照。',
          },
        };

      case 'ping':
        return { ...base, result: {} };

      // 客户端收到 initialize 后发的通知，规范要求不回应
      case 'notifications/initialized':
      case 'notifications/cancelled':
        return null;

      case 'tools/list':
        return { ...base, result: { tools: this.listTools(user) } };

      case 'tools/call': {
        const name = typeof params.name === 'string' ? params.name : '';
        const entry = TOOL_INDEX.get(name);
        if (!entry) {
          // 工具不存在按规范是「工具级错误」，用 isError 而不是 JSON-RPC error，
          // 这样模型能看到失败原因并自我纠正，而不是整轮请求中断
          return {
            ...base,
            result: { content: [{ type: 'text', text: `未知工具「${name}」。先调用 tools/list 查看可用工具。` }], isError: true },
          };
        }
        const args = (typeof params.arguments === 'object' && params.arguments !== null
          ? params.arguments
          : {}) as Record<string, unknown>;
        return { ...base, result: await this.callTool(entry, args, req) };
      }

      default:
        return isNotification ? null : fail(-32601, `Method not found: ${reqBody.method}`);
    }
  }

  /** 按调用者权限过滤 —— 与 GET /api/agent/manifest?effective=1 同一口径 */
  private listTools(user: AuthProfile): unknown[] {
    const own = user.memberships.find((m) => m.tenantId === user.activeTenantId)?.permissions ?? [];
    const allowed = (op: ManifestOp): boolean => {
      const need = OP_PERMISSIONS[`${op.m} ${op.p}`];
      return !need || need.every((r) => own.includes(r));
    };

    return [...TOOL_INDEX.values()]
      .filter((t) => allowed(t.op))
      .map((t) => {
        const params = pathParamsOf(t.op.p);
        const properties: Record<string, unknown> = {
          query: { type: 'object', description: '查询参数（可选）', additionalProperties: true },
          body: { type: 'object', description: '请求体（仅 POST/PUT/PATCH 生效）', additionalProperties: true },
        };
        for (const p of params) properties[p] = { type: 'string', description: `路径参数 ${p}` };
        return {
          name: t.name,
          description: `[${t.group}] ${t.op.d}（真实接口：${t.op.m} ${t.op.p}，风险：${t.op.risk}）`,
          inputSchema: {
            type: 'object',
            properties,
            required: params,
          },
        };
      });
  }

  /**
   * 把工具调用翻译成一次本机 REST 请求。
   *
   * 端口用 `req.socket.localPort` 而不是配置值：smoke 用随机端口起应用，
   * docker 用 3080，取实际监听端口在两种环境都正确，不依赖环境变量是否注入。
   */
  private async callTool(
    entry: ToolEntry,
    args: Record<string, unknown>,
    req: Request,
  ): Promise<Record<string, unknown>> {
    const missing = pathParamsOf(entry.op.p).filter((p) => args[p] === undefined || args[p] === null || args[p] === '');
    if (missing.length > 0) {
      return { content: [{ type: 'text', text: `缺少路径参数：${missing.join(', ')}` }], isError: true };
    }

    const path = entry.op.p.replace(/\{([A-Za-z0-9_]+)\}/g, (_m, k: string) => encodeURIComponent(String(args[k])));
    const port = req.socket.localPort;
    const url = new URL(`http://127.0.0.1:${port}${path}`);

    if (args.query && typeof args.query === 'object') {
      for (const [k, v] of Object.entries(args.query as Record<string, unknown>)) {
        if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
      }
    }

    const headers: Record<string, string> = { Accept: 'application/json' };
    // 透传调用者身份与租户上下文：转发后走的是同一条守卫链，权限不会被放大
    for (const h of ['authorization', 'x-tenant-id', 'x-request-id', 'x-snapshot-id']) {
      const v = req.headers[h];
      if (typeof v === 'string' && v) headers[h] = v;
    }
    const hasBody = entry.op.m === 'POST' || entry.op.m === 'PUT' || entry.op.m === 'PATCH';
    if (hasBody && args.body && typeof args.body === 'object') {
      headers['content-type'] = 'application/json';
    }

    try {
      const resp = await fetch(url, {
        method: entry.op.m,
        headers,
        body: hasBody && args.body && typeof args.body === 'object' ? JSON.stringify(args.body) : undefined,
      });
      const text = await resp.text();
      // 原样回传后端响应：Agent 需要看到真实错误码与错误码文案才能自我纠正
      const payload = text || (resp.ok ? '(空响应)' : `HTTP ${resp.status}`);
      return { content: [{ type: 'text', text: payload }], isError: !resp.ok };
    } catch (e) {
      return {
        content: [{ type: 'text', text: `转发失败：${e instanceof Error ? e.message : String(e)}` }],
        isError: true,
      };
    }
  }
}
