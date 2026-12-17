import { SearchOutlined } from '@ant-design/icons';
import { Empty, Input, Modal, Typography, theme } from 'antd';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/AuthContext';
import { effectivePermissions, ROUTE_PERMISSIONS } from '../lib/permissions';
import { SIDEBAR_ENTRIES, SIDEBAR_LABELS } from '../data/sidebarEntries';
import { PAGE_TITLES } from '../data/pageTitles';

const { Text } = Typography;

interface PaletteEntry {
  key: string;
  title: string;
  desc: string;
  group: string;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

/**
 * 全局命令面板（Ctrl / Cmd + K）。
 *
 * 三件事是刻意的：
 * 1. **入口数据不另建清单**：侧栏入口取自 `SIDEBAR_ENTRIES`（label / desc / 分组），
 *    页面标题取自 `PAGE_TITLES`，侧栏里没有但能直接打开的页面（开源说明、问题反馈、
 *    灯光问诊）由 PAGE_TITLES 补上。三份清单各写一遍的话，新加入口只会出现在其中一处。
 * 2. **权限过滤复用 `ROUTE_PERMISSIONS`**：和侧栏、路由守卫同一张表，搜得到就进得去；
 *    没权限的入口不出现，而不是点进去 403。
 * 3. **只用现有 antd 组件**：Modal + Input + 自绘行（`<List>` 在 antd 6 已弃用），
 *    键盘操作全在本组件内完成，没有为此引入任何依赖。
 */
export function CommandPalette({ open, onClose }: CommandPaletteProps): ReactNode {
  const { token } = theme.useToken();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);

  const entries = useMemo<PaletteEntry[]>(() => {
    const granted = effectivePermissions(user);
    const may = (key: string): boolean => {
      const perm = ROUTE_PERMISSIONS[key];
      return !perm || granted.has(perm);
    };
    const fromSidebar = SIDEBAR_ENTRIES.filter((e) => may(e.key)).map((e) => ({
      key: e.key,
      // 页面 H1 与侧栏名同源；万一某页标题还没并入 SIDEBAR_LABELS，以 PAGE_TITLES 为准
      title: PAGE_TITLES[e.key] ?? e.label,
      desc: e.desc,
      group: e.group,
    }));
    // 侧栏没有、但 PAGE_TITLES 明确登记过的页面（开源说明 / 问题反馈 / 灯光问诊）
    const extras = Object.entries(PAGE_TITLES)
      .filter(([key]) => !SIDEBAR_LABELS[key] && key !== '/forbidden' && may(key))
      .map(([key, title]) => ({ key, title, desc: '', group: '其他页面' }));
    return [...fromSidebar, ...extras];
  }, [user]);

  const filtered = useMemo(() => {
    const kw = query.trim().toLowerCase();
    if (!kw) return entries;
    return entries.filter((e) =>
      `${e.title}${e.desc}${e.group}${e.key}`.toLowerCase().includes(kw));
  }, [entries, query]);

  // 打开时清空搜索词与选中项：上一次的输入留着会让用户以为「面板记得我搜过什么」
  useEffect(() => {
    if (open) {
      setQuery('');
      setActive(0);
    }
  }, [open]);

  // 结果变化后选中项回到第一条，否则可能停在一个已经不存在的下标上
  useEffect(() => {
    setActive(0);
  }, [query]);

  // 选中项滚进可视区：键盘连续下按时不能停在看不见的行上
  useEffect(() => {
    const container = listRef.current;
    const row = container?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }, [active, filtered]);

  const go = (entry: PaletteEntry | undefined): void => {
    if (!entry) return;
    navigate(entry.key);
    onClose();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (filtered.length === 0 ? 0 : (i + 1) % filtered.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (filtered.length === 0 ? 0 : (i - 1 + filtered.length) % filtered.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      go(filtered[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  // 分组标题只在第一次出现时渲染：同一组的入口是连续的（清单本就按组排序）
  let lastGroup = '';

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      closable={false}
      width={600}
      styles={{ body: { padding: 0 } }}
      destroyOnHidden
    >
      <div style={{ borderBottom: `1px solid ${token.colorBorderSecondary}` }}>
        <Input
          autoFocus
          variant="borderless"
          size="large"
          prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
          placeholder="搜索页面或功能，例如「任务」「报价」「审计」"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          aria-label="搜索页面或功能"
        />
      </div>

      <div ref={listRef} role="listbox" style={{ maxHeight: 380, overflowY: 'auto', padding: '6px 0' }}>
        {filtered.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配的入口" style={{ margin: '24px 0' }} />
        ) : (
          filtered.map((entry, index) => {
            const showGroup = entry.group !== lastGroup;
            lastGroup = entry.group;
            const isActive = index === active;
            return (
              <div key={entry.key}>
                {showGroup ? (
                  <Text
                    type="secondary"
                    style={{ display: 'block', fontSize: 11, padding: '6px 16px 2px', letterSpacing: 0.2 }}
                  >
                    {entry.group}
                  </Text>
                ) : null}
                <div
                  role="option"
                  aria-selected={isActive}
                  data-index={index}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => go(entry)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '8px 16px',
                    cursor: 'pointer',
                    background: isActive ? token.colorPrimaryBg : 'transparent',
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Text strong={isActive} style={{ fontSize: 13 }}>
                      {entry.title}
                    </Text>
                    <Text
                      type="secondary"
                      style={{ fontSize: 12, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                    >
                      {entry.desc || entry.key}
                    </Text>
                  </div>
                  <Text code style={{ fontSize: 11 }}>{entry.key}</Text>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 16px',
          borderTop: `1px solid ${token.colorBorderSecondary}`,
        }}
      >
        <Text type="secondary" style={{ fontSize: 11 }}>↑↓ 选择 · Enter 打开 · Esc 关闭</Text>
        <Text type="secondary" style={{ fontSize: 11 }}>{filtered.length} 个入口</Text>
      </div>
    </Modal>
  );
}
