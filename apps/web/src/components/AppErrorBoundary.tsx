import { Button, Result, Space, Typography } from 'antd';
import { Component, type ErrorInfo, type ReactNode } from 'react';

const { Text } = Typography;

interface AppErrorBoundaryProps {
  children: ReactNode;
  /**
   * 重置信号：路由变化时由调用方传入（如 pathname）。
   * 变了就把错误态清掉 —— 用户点侧栏换到别的页面，不该继续看着上一页的报错。
   */
  resetKey?: string;
  /** 出错标题，默认「这个页面出错了」 */
  title?: string;
}

interface AppErrorBoundaryState {
  error: Error | null;
}

/**
 * 应用级错误边界。
 *
 * 为什么必须有：React 19 里任何一个渲染期异常（后端字段缺失、脏数据让 `undefined.length` 抛错）
 * 都会把整棵树卸载 —— 用户看到的是**纯白屏**，侧栏、返回、退出登录全没了，
 * 只能刷新浏览器，连「刚才填了一半的表单」都留不住。有边界之后只崩当前页，
 * 侧栏还在，可以重试或直接回工作台。
 *
 * 放在两处：
 * - MainLayout 的内容区（resetKey=pathname）：单页崩溃不影响导航；
 * - App 的路由外层：登录页 / 分享页这类布局之外的页面也有兜底。
 */
export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // 控制台留完整组件栈：用户截图反馈时能直接看出是哪个页面/组件抛的
    console.error('页面渲染失败', error, info.componentStack);
  }

  componentDidUpdate(prevProps: AppErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <Result
        status="error"
        title={this.props.title ?? '这个页面出错了'}
        subTitle="数据没有丢，其他页面仍可正常使用。可以先重试；仍失败就回工作台换一条路继续。"
        extra={
          <Space>
            <Button type="primary" onClick={() => this.setState({ error: null })}>
              重试
            </Button>
            <Button onClick={() => window.location.assign('/')}>返回工作台</Button>
          </Space>
        }
      >
        <Text type="secondary" style={{ fontSize: 12, wordBreak: 'break-all' }}>
          {error.message}
        </Text>
      </Result>
    );
  }
}
