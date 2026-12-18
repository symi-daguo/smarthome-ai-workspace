import { LinkOutlined, PictureOutlined, PlayCircleOutlined, ReloadOutlined } from '@ant-design/icons';
import { App as AntApp, Button, Card, Pagination, Progress, Segmented, Select, Space, Table, Tag, Typography, theme } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/PageHeader';
import { AsyncState } from '../components/AsyncState';
import { ListFilterBar, useListFilters, useMemberOptions } from '../components/ListFilterBar';
import { PAGE_TITLES } from '../data/pageTitles';
import { api, fileUrl } from '../lib/api';
import { useAuth } from '../store/AuthContext';
import { pageContainerStyle } from '../theme/tokens';
import { formatTime } from '../lib/format';

const { Text, Paragraph } = Typography;

/**
 * 生成任务中心（V1.4.5）。
 *
 * 信息架构采用「队列 + Board」：左边一条时间倒序的队列（列表视图），
 * 右边/切换成看板（按产物缩略图铺开）。**只借鉴布局与交互，没有复制任何代码**，
 * 也没引入新的界面框架 —— 全部用项目里已有的 antd 组件。
 *
 * 三件必须说清楚的事：
 * 1. **不编造进度百分比**。后端 `GenerationJob` 没有 progress 字段，
 *    这里只用「未开始 / 进行中 / 已完成 / 出错」四态表达，running 显示不定态进度条。
 *    编一个 60% 看着更热闹，但用户会拿它估时间，估错比不显示更糟。
 * 2. **5 秒轮询只在页面可见时跑**。切到别的标签页时轮询没有意义，
 *    白白消耗后端与电量（`document.hidden` 判断）。
 * 3. **状态映射要全**。`unknown`（扣了额度但没拿到结果）与 `interrupted`（服务重启留下）
 *    在列表里绝不能显示成「失败」—— 前者还能免费补跑一次，后者要重新发起，
 *    用户按「失败」理解就会多点一次、多扣一笔。
 */

interface TaskItem {
  id: string;
  kind: string;
  status: string;
  title: string;
  prompt: string;
  resultUrl: string | null;
  error: string | null;
  conversationId: string | null;
  size: string | null;
  /** 发起人（1.5.5）：按成员筛选与列表展示都要用 */
  userId: string;
  userName: string | null;
  createdAt: string;
  updatedAt: string;
}

interface TaskListResult {
  items: TaskItem[];
  total: number;
  page: number;
  pageSize: number;
}

/** 状态 → 展示文案与颜色。key 与后端 GenerationJob.status 对齐 */
const STATUS_META: Record<string, { label: string; color: string; hint: string }> = {
  pending: { label: '排队中', color: 'default', hint: '已入队，等出图槽位' },
  running: { label: '生成中', color: 'processing', hint: '模型正在出图' },
  done: { label: '成功', color: 'success', hint: '产物已生成' },
  failed: { label: '失败', color: 'error', hint: '未扣额度或已退回，可直接重发' },
  unknown: { label: '结果待核对', color: 'warning', hint: '额度已扣但没拿到结果，可免费补跑一次' },
  interrupted: { label: '已中断', color: 'default', hint: '服务重启导致中断，需重新发起' },
  canceled: { label: '已取消', color: 'default', hint: '用户取消了这次生成' },
};

const STATUS_OPTIONS = [
  { value: '', label: '全部状态' },
  ...Object.entries(STATUS_META).map(([value, meta]) => ({ value, label: meta.label })),
];

const KIND_OPTIONS = [
  { value: '', label: '全部类型' },
  { value: 'image', label: '图片' },
  { value: 'video', label: '视频' },
];

/** 轮询间隔：与需求一致固定 5 秒（不自适应，免得「有时快有时慢」难以解释） */
const POLL_MS = 5000;

function statusMeta(status: string): { label: string; color: string; hint: string } {
  return STATUS_META[status] ?? { label: status, color: 'default', hint: '' };
}

/** 进度条：只表达四态，不编百分比（理由见文件头注释） */
function statusProgress(status: string) {
  if (status === 'done') return <Progress percent={100} status="success" size="small" showInfo={false} />;
  if (status === 'failed') return <Progress percent={100} status="exception" size="small" showInfo={false} />;
  if (status === 'running') return <Progress percent={100} status="active" size="small" showInfo={false} />;
  if (status === 'pending') return <Progress percent={0} size="small" showInfo={false} />;
  return <Progress percent={100} status="exception" size="small" showInfo={false} />;
}

export function Tasks(): ReactNode {
  const { message } = AntApp.useApp();
  const { token } = theme.useToken();
  const { user } = useAuth();

  const [items, setItems] = useState<TaskItem[]>([]);
  const [total, setTotal] = useState(0);
  // 筛选与分页都在 URL 上（可复制分享），页面不另存一份，避免两处真相
  const { filters, patch, reset, activeCount } = useListFilters(20);
  const [searchParams, setSearchParams] = useSearchParams();
  const status = searchParams.get('status') ?? '';
  const kind = searchParams.get('kind') ?? '';
  /** 状态/类型也写进 URL；同时删掉 page，换条件后回到第 1 页 */
  const setExtra = useCallback((key: 'status' | 'kind', value: string): void => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value); else next.delete(key);
      next.delete('page');
      return next;
    }, { replace: true });
  }, [setSearchParams]);
  const { members } = useMemberOptions();
  /**
   * 状态下拉选项（1.6.1）。
   *
   * URL 里可能是多状态（`status=failed,unknown,interrupted`，工作台「失败 / 中断任务」
   * 点进来就是这个），Select 找不到对应项会显示原始串。补一条合成选项显示可读文案；
   * 单值仍走原路径。
   */
  const statusOptions = useMemo(() => {
    const base = STATUS_OPTIONS.filter((o) => o.value !== '');
    if (!status.includes(',')) return base;
    const label = status.split(',').map((s) => statusMeta(s).label).join(' / ');
    return [...base, { value: status, label }];
  }, [status]);

  const [view, setView] = useState<'list' | 'board'>('list');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 上一次成功刷新的时间：让用户知道「这屏数据是几点的」，轮询静默失败时不至于误判 */
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  /** 防重入：5 秒间隔遇上慢请求时，不能堆叠出多个并发请求 */
  const inFlight = useRef(false);

  const load = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (inFlight.current) return;
      inFlight.current = true;
      if (!opts?.silent) setRefreshing(true);
      const qs = new URLSearchParams({ page: String(filters.page), pageSize: String(filters.pageSize) });
      if (status) qs.set('status', status);
      if (kind) qs.set('kind', kind);
      if (filters.q.trim()) qs.set('q', filters.q.trim());
      if (filters.member.length > 0) qs.set('userId', filters.member.join(','));
      if (filters.from) qs.set('from', filters.from);
      if (filters.to) qs.set('to', filters.to);
      try {
        const data = await api<TaskListResult>(`/api/tasks?${qs.toString()}`);
        setItems(data.items);
        setTotal(data.total);
        setError(null);
        setUpdatedAt(formatTime(new Date().toISOString(), 'md-hms'));
      } catch (e) {
        // 轮询失败不打断阅读：只在没有数据时铺满错误态，有数据时降级成一条顶部提示
        setError(e instanceof Error ? e.message : '任务列表加载失败');
      } finally {
        inFlight.current = false;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [filters, status, kind],
  );

  // 筛选/分页变化 → 重新拉一次（非静默，让用户看到「在转」）
  useEffect(() => {
    void load();
  }, [load]);

  // 5 秒轮询：页面可见才跑；切回来立即补拉一次，避免看到过期数据
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) void load({ silent: true });
    }, POLL_MS);
    const onVisible = (): void => {
      if (!document.hidden) void load({ silent: true });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const onRefresh = (): void => {
    void load().then(() => message.success('已刷新'));
  };

  const columns = [
    {
      title: '任务',
      dataIndex: 'title',
      key: 'title',
      render: (_: unknown, row: TaskItem) => (
        <Space orientation="vertical" size={2} style={{ maxWidth: 420 }}>
          <Text strong ellipsis={{ tooltip: row.title }}>
            {row.title}
          </Text>
          {row.prompt && (
            <Text type="secondary" style={{ fontSize: 12 }} ellipsis={{ tooltip: row.prompt }}>
              {row.prompt}
            </Text>
          )}
          {row.error && (
            <Text type="danger" style={{ fontSize: 12 }} ellipsis={{ tooltip: row.error }}>
              {row.error}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: '类型',
      dataIndex: 'kind',
      key: 'kind',
      width: 90,
      render: (v: string) => (
        <Tag icon={v === 'video' ? <PlayCircleOutlined /> : <PictureOutlined />}>
          {v === 'video' ? '视频' : '图片'}
        </Tag>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 150,
      render: (v: string) => {
        const meta = statusMeta(v);
        return (
          <Space orientation="vertical" size={0} style={{ width: 120 }}>
            <Tag color={meta.color}>{meta.label}</Tag>
            {statusProgress(v)}
          </Space>
        );
      },
    },
    {
      title: '产物',
      dataIndex: 'resultUrl',
      key: 'resultUrl',
      width: 110,
      render: (v: string | null) =>
        v ? (
          <a href={fileUrl(v)} target="_blank" rel="noreferrer">
            <LinkOutlined /> 查看
          </a>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
    {
      title: '发起人',
      dataIndex: 'userName',
      key: 'userName',
      width: 110,
      render: (v: string | null) => (v ? <Text>{v}</Text> : <Text type="secondary">—</Text>),
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 150,
      render: (v: string) => <Text type="secondary">{formatTime(v, 'md-hms')}</Text>,
    },
  ];

  return (
    <div style={pageContainerStyle}>
      <PageHeader
        title={PAGE_TITLES['/tasks']}
        description="排队、生成中、成功、失败的任务都在这里。每 5 秒自动刷新，也可以手动刷新。"
        extra={
          <Space>
            {updatedAt && (
              <Text type="secondary" style={{ fontSize: 12 }}>
                更新于 {updatedAt}
              </Text>
            )}
            <Button icon={<ReloadOutlined />} loading={refreshing} onClick={onRefresh}>
              刷新
            </Button>
          </Space>
        }
      />

      <Card
        style={{ marginBottom: 16 }}
        styles={{ body: { padding: 12 } }}
      >
        <Space wrap size={12} style={{ width: '100%', justifyContent: 'space-between' }}>
          <ListFilterBar
            filters={filters}
            onPatch={patch}
            onReset={reset}
            total={total}
            members={members}
            me={user ? { id: user.id, displayName: user.displayName } : null}
            loading={loading}
            extra={(
              <>
                <Select
                  value={status || undefined}
                  placeholder="全部状态"
                  options={statusOptions}
                  allowClear
                  style={{ width: 150 }}
                  onChange={(v) => setExtra('status', v ?? '')}
                />
                <Select
                  value={kind || undefined}
                  placeholder="全部类型"
                  options={KIND_OPTIONS.filter((o) => o.value !== '')}
                  allowClear
                  style={{ width: 130 }}
                  onChange={(v) => setExtra('kind', v ?? '')}
                />
              </>
            )}
          />
          <Segmented
            value={view}
            onChange={(v) => setView(v as 'list' | 'board')}
            options={[
              { label: '列表', value: 'list' },
              { label: '看板', value: 'board' },
            ]}
          />
        </Space>
      </Card>

      {view === 'list' ? (
        <AsyncState
          loading={loading}
          error={error}
          empty={items.length === 0}
          onRetry={() => void load()}
          emptyText={activeCount > 0 ? '没有符合筛选条件的任务' : '还没有生成任务'}
          emptyHint={activeCount > 0
            ? '当前条件下一条都没有 —— 试试放宽日期范围、清空关键字，或点筛选栏的「重置」。'
            : '去「AI 画布」或「图片生成」发起一次，跑起来的任务会自动出现在这里。'}
        >
          <Table<TaskItem>
            rowKey="id"
            columns={columns}
            dataSource={items}
            loading={loading}
            // 六列加起来比 390 宽得多。不给 max-content，表格会把整页撑出横向滚动条，
            // 手机上右侧的「发起人 / 创建时间」永远滑不到（1.5.6 预览发现的问题）。
            // 让表格自己在容器内横滚：整页 scrollWidth 恒等于 clientWidth，列仍然滑得到。
            scroll={{ x: 'max-content' }}
            pagination={{
              current: filters.page,
              pageSize: filters.pageSize,
              total,
              showSizeChanger: true,
              pageSizeOptions: [10, 20, 50, 100],
              // 服务端分页：表格自己不切片，翻页只改请求参数
              onChange: (p, ps) => patch({ page: p, pageSize: ps }, { keepPage: true }),
            }}
          />
        </AsyncState>
      ) : (
        <AsyncState
          loading={loading}
          error={error}
          empty={items.length === 0}
          onRetry={() => void load()}
          emptyText={activeCount > 0 ? '没有符合筛选条件的任务' : '还没有生成任务'}
          emptyHint={activeCount > 0
            ? '当前条件下一条都没有 —— 试试放宽日期范围、清空关键字，或点筛选栏的「重置」。'
            : '去「AI 画布」或「图片生成」发起一次，跑起来的任务会自动出现在这里。'}
        >
          <Card styles={{ body: { padding: 12 } }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))',
                gap: 12,
              }}
            >
              {items.map((row) => {
                const meta = statusMeta(row.status);
                return (
                  <Card
                    key={row.id}
                    size="small"
                    hoverable
                    styles={{ body: { padding: 12 } }}
                    cover={
                      row.resultUrl && row.kind !== 'video' ? (
                        <a href={fileUrl(row.resultUrl)} target="_blank" rel="noreferrer">
                          <img
                            src={fileUrl(row.resultUrl)}
                            alt={row.title}
                            style={{ width: '100%', height: 130, objectFit: 'cover', display: 'block' }}
                          />
                        </a>
                      ) : (
                        <div
                          style={{
                            height: 130,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            background: token.colorFillTertiary,
                            color: token.colorTextTertiary,
                            fontSize: 22,
                          }}
                        >
                          {row.kind === 'video' ? <PlayCircleOutlined /> : <PictureOutlined />}
                        </div>
                      )
                    }
                  >
                    <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                      <Text strong ellipsis={{ tooltip: row.title }}>
                        {row.title}
                      </Text>
                      <Space size={6} wrap>
                        <Tag color={meta.color} style={{ marginInlineEnd: 0 }}>
                          {meta.label}
                        </Tag>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {formatTime(row.createdAt, 'md-hms')}
                        </Text>
                        {row.userName ? (
                          <Text type="secondary" style={{ fontSize: 12 }}>{row.userName}</Text>
                        ) : null}
                      </Space>
                      {row.error && (
                        <Paragraph type="danger" style={{ fontSize: 12, margin: 0 }} ellipsis={{ rows: 2, tooltip: row.error }}>
                          {row.error}
                        </Paragraph>
                      )}
                    </Space>
                  </Card>
                );
              })}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
              <Pagination
                current={filters.page}
                pageSize={filters.pageSize}
                total={total}
                showSizeChanger
                pageSizeOptions={[10, 20, 50, 100]}
                onChange={(p, ps) => patch({ page: p, pageSize: ps }, { keepPage: true })}
              />
            </div>
          </Card>
        </AsyncState>
      )}
    </div>
  );
}
