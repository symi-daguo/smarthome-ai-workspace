import { theme } from 'antd';
import type { ReactNode } from 'react';

/**
 * 站内原创品牌 mark（含品牌渐变底与白色 S 字标，自带圆角）。
 *
 * 只放站内路径：favicon、侧栏、登录页、气泡头像四处引用同一个文件，
 * 换标识时只改这一个 SVG，不用在四个组件里各画一遍。
 */
export const BRAND_MARK_SRC = '/brand/app-mark.svg';

/**
 * 品牌标识方块。
 *
 * `logoUrl` 非空时改用部署者自己的图标（`BRAND_LOGO_URL`）：
 * 图标是对方的，底色与圆角不该由本项目替他决定 —— 所以直接给原图，不套色块。
 * 留空（默认）则用站内原创的 `app-mark.svg`（1.7.2 起，替代早先的闪电占位图）。
 */
export function BrandMark({ size = 36, logoUrl }: { size?: number; logoUrl?: string }): ReactNode {
  const { token } = theme.useToken();
  const custom = Boolean(logoUrl);
  return (
    <img
      src={custom ? (logoUrl as string) : BRAND_MARK_SRC}
      alt=""
      width={size}
      height={size}
      style={{
        // 站内 mark 自带圆角，再套一层只会把渐变的边切掉；自定义图标才补圆角
        borderRadius: custom ? token.borderRadius : undefined,
        display: 'block',
        flex: 'none',
        objectFit: 'contain',
      }}
    />
  );
}
