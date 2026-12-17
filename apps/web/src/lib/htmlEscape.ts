/**
 * HTML 转义（导出路径上的唯一注入防线）。
 *
 * 单文件 HTML 方案与 Word 导出共用这一份：两处都要在**标签替换之前**调用，
 * 否则模型返回的 `<script>` 会被当成标签执行。
 */
export function escapeHtml(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
