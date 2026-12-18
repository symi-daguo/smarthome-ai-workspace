import { RobotOutlined } from '@ant-design/icons';
import { Badge, Button, Drawer, Tooltip } from 'antd';
import { useState, type ReactNode } from 'react';
import { AssistantPanel } from './AssistantPanel';

/**
 * AI 助手入口（1.7.13）。
 *
 * 这一版首页的主视觉是经营看板（地图 + KPI + 趋势），对话不再是主画面，
 * 所以助手收成一个右下角浮动按钮 + 抽屉：随时能叫出来，也不占地图宽度。
 * 对话状态仍在 ChatStore 里，关掉抽屉不会丢。
 */
export function AssistantDock(): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip title="AI 助手：问客户、方案、报价" placement="left">
        <Badge dot={false}>
          <Button
            type="primary"
            shape="circle"
            size="large"
            icon={<RobotOutlined />}
            onClick={() => setOpen(true)}
            aria-label="打开 AI 助手"
            className="warroom-ai-fab"
          />
        </Badge>
      </Tooltip>
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        placement="right"
        size="min(440px, 100vw)"
        title="AI 助手"
        styles={{ body: { padding: 0, display: 'flex', flexDirection: 'column' } }}
        destroyOnHidden={false}
      >
        <AssistantPanel embedded />
      </Drawer>
    </>
  );
}
