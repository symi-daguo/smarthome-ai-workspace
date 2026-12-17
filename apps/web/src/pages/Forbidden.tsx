import { Button, Result, Space } from 'antd';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { pageContainerStyle } from '../theme/tokens';

/**
 * 403 页：路由级守卫把「没有权限的页面」挡在这里。
 *
 * 为什么不直接重定向回首页：静默跳走会让用户以为链接坏了，
 * 明确告诉他「缺哪个权限、去哪里授权」才解释得通。
 */
export function Forbidden(): ReactNode {
  const navigate = useNavigate();
  return (
    <div style={pageContainerStyle}>
      <Result
        status="403"
        title="403"
        subTitle="当前角色没有访问这个页面的权限。需要的话请租户管理员在「团队与接入」里授予对应权限。"
        extra={
          <Space>
            <Button onClick={() => navigate('/')}>回到工作台</Button>
            <Button type="primary" onClick={() => navigate('/tokens')}>查看我的权限</Button>
          </Space>
        }
      />
    </div>
  );
}