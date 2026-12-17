/**
 * 安全响应头（零新增依赖，不引入 Helmet）。
 *
 * 为什么自己写：这里需要的只有 5 个静态响应头，Helmet 带来的是一个可配置中间件全家桶
 * （20+ 个选项、默认值还会随版本变）。项目纪律是「能不加依赖就不加」，
 * 而这些头的取值本身就那几行，写清楚比读别人的默认值更省事。
 *
 * 两类头分开处理：
 *   - 强制生效的（nosniff / frame-options / referrer / permissions）：取值保守，
 *     对 JSON API 与静态资源都没有兼容性风险
 *   - **只报告不拦截**的 CSP：用 `Content-Security-Policy-Report-Only`。
 *     直接上强制 CSP 会打断内联样式（AntD 的样式注入、Swagger UI 的内联脚本），
 *     而这套 API 同时还要给 `/api/docs` 用；先报告模式观测一段时间再收紧才是可回退的做法。
 *
 * CSP 里刻意保留的宽限：
 *   - `style-src 'unsafe-inline'`：AntD 6 的 cssinjs 在运行时插入 <style>，
 *     去掉它界面样式直接崩（这是「别破坏 AntD」的硬约束）
 *   - `img-src data: blob:`：上传预览与生成结果都用 blob URL
 *   - 没有写 `report-uri`：收集端点会新增一条公开路由，而能力清单要求每条真实路由都登记，
 *     为一条只用于观测的端点扩 API 面不划算。浏览器不会因此报错，只是不发报告。
 */
import type { NextFunction, Request, Response } from 'express';

/** 只报告、不拦截的 CSP（观测期口径） */
export const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "script-src 'self'",
  // AntD 运行时注入 <style>，收紧到 'self' 会让界面失去样式
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  // 前端只与本机 API 同源通信（模型服务由后端调用，不经过浏览器）
  "connect-src 'self'",
  "worker-src 'self' blob:",
].join('; ');

export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  // 声明式内容嗅探：否则浏览器可能把上传的文本/图片按 HTML 解析（XSS 的经典入口）
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // 本服务不提供可被嵌入的页面：分享页由前端 nginx 提供，API 不该进 iframe
  res.setHeader('X-Frame-Options', 'DENY');
  // 不把本服务的 URL（可能含分享 token、方案 id）带给第三方
  res.setHeader('Referrer-Policy', 'no-referrer');
  // API 不需要任何设备能力
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy-Report-Only', CSP_REPORT_ONLY);
  next();
}
