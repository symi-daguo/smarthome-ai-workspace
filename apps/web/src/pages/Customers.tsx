import { PlusOutlined, RightOutlined } from '@ant-design/icons';
import { Button, Card, Grid, Input, Pagination, Space, Table, Tag, Typography, theme } from 'antd';
import type { TableColumnsType } from 'antd';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { humanizeError } from '../lib/humanizeError';
import { formatTime } from '../lib/format';
import { pageContainerStyle } from '../theme/tokens';
import { PAGE_TITLES } from '../data/pageTitles';

const { Text } = Typography;

interface CustomerHouseBrief {
  id: string;
  name: string;
  community: string;
  area: string;
  houseType: string;
}

interface CustomerProjectBrief {
  id: string;
  name: string;
  nextAction: string;
  nextDate: string | null;
  updatedAt: string;
}

interface CustomerItem {
  id: string;
  name: string;
  phone: string;
  wechat: string;
  city: string;
  community: string;
  area: string;
  houseType: string;
  intentLevel: string;
  source: string;
  houseCount: number;
  projectCount: number;
  houses: CustomerHouseBrief[];
  projects: CustomerProjectBrief[];
  updatedAt: string;
}

interface CustomerListResponse {
  items: CustomerItem[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

const PAGE_SIZE = 20;

function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  return formatTime(iso, 'ymd-hm');
}

const INTENT_TEXT: Record<string, string> = { high: '高意向', medium: '中意向', low: '低意向' };

/**
 * 客户目录（1.7.4）。
 *
 * 只读 `GET /api/customers`：分页 + 关键字（姓名 / 手机 / 小区），
 * 展开行能看到房屋与项目摘要，点项目进入「项目工作区」。
 * 不在这里做 91 个视图、财务/库存/地图 — 那些不在本版本范围。
 */
export function Customers(): ReactNode {
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const isNarrow = !(screens.md ?? false);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1);
  const [keyword, setKeyword] = useState(q);
  const [data, setData] = useState<CustomerListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // URL 是筛选的唯一来源：刷新、复制链接、前进后退都得到同一屏
  useEffect(() => {
    setKeyword(q);
  }, [q]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (keyword.trim() === q.trim()) return;
      setParams((prev) => {
        const next = new URLSearchParams(prev);
        if (keyword.trim()) next.set('q', keyword.trim());
        else next.delete('q');
        next.delete('page');
        return next;
      }, { replace: true });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [keyword, q, setParams]);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String((page - 1) * PAGE_SIZE) });
      if (q.trim()) qs.set('q', q.trim());
      const res = await api<CustomerListResponse>(`/api/customers?${qs.toString()}`);
      setData(res);
    } catch (e) {
      setError(humanizeError(e));
    } finally {
      setLoading(false);
    }
  }, [page, q]);

  useEffect(() => {
    void load();
  }, [load]);

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const filtered = Boolean(q.trim());

  const columns: TableColumnsType<CustomerItem> = useMemo(() => [
    {
      title: '客户',
      dataIndex: 'name',
      width: isNarrow ? undefined : 180,
      render: (_: unknown, row: CustomerItem) => (
        <div>
          <Space size={6} wrap>
            <Text strong>{row.name || '未命名客户'}</Text>
            {row.intentLevel ? <Tag color={row.intentLevel === 'high' ? 'red' : row.intentLevel === 'medium' ? 'gold' : 'default'}>{INTENT_TEXT[row.intentLevel] ?? row.intentLevel}</Tag> : null}
          </Space>
          {row.source ? <div><Text type="secondary" style={{ fontSize: 11 }}>来源：{row.source}</Text></div> : null}
        </div>
      ),
    },
    {
      title: '联系方式',
      key: 'contact',
      width: 170,
      responsive: ['md' as const],
      render: (_: unknown, row: CustomerItem) => (
        <div style={{ fontSize: 13 }}>
          <div>{row.phone || '—'}</div>
          {row.wechat ? <Text type="secondary" style={{ fontSize: 11 }}>微信：{row.wechat}</Text> : null}
        </div>
      ),
    },
    {
      title: '小区 / 面积',
      key: 'house',
      width: 200,
      responsive: ['md' as const],
      render: (_: unknown, row: CustomerItem) => (
        <div style={{ fontSize: 13 }}>
          <div>{row.community || row.city || '—'}</div>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {[row.area ? `${row.area}㎡` : '', row.houseType].filter(Boolean).join(' · ') || '未记录户型'}
          </Text>
        </div>
      ),
    },
    {
      title: '房屋',
      dataIndex: 'houseCount',
      width: 72,
      align: 'right' as const,
      className: 'app-num',
      responsive: ['lg' as const],
    },
    {
      title: '项目',
      dataIndex: 'projectCount',
      width: 72,
      align: 'right' as const,
      className: 'app-num',
      responsive: ['lg' as const],
    },
    {
      title: '最近更新',
      dataIndex: 'updatedAt',
      width: 140,
      className: 'app-num',
      render: (v: string) => <Text type="secondary" style={{ fontSize: 12 }}>{fmtDate(v)}</Text>,
      responsive: ['md' as const],
    },
    {
      title: '项目工作区',
      key: 'workspace',
      width: isNarrow ? 96 : 132,
      render: (_: unknown, row: CustomerItem) => (
        row.projects[0] ? (
          <Button
            size="small"
            type="link"
            style={{ paddingInline: 0 }}
            onClick={() => navigate(`/projects/${row.projects[0].id}`)}
          >
            进入项目 <RightOutlined />
          </Button>
        ) : (
          <Button size="small" type="link" style={{ paddingInline: 0 }} onClick={() => navigate('/order')}>
            去接单建档
          </Button>
        )
      ),
    },
  ], [navigate, isNarrow]);

  return (
    <div style={pageContainerStyle}>
      <PageHeader
        title={PAGE_TITLES['/customers'] ?? '客户与项目'}
        description="客户档案、房屋与项目的只读目录：关键字同时匹配姓名 / 手机 / 小区，展开可看到房屋与最近项目，点项目进入阶段工作区。"
        extra={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/order')}>
            去接单建档
          </Button>
        }
      />

      <Card
        styles={{ body: { padding: 16 } }}
        style={{ marginBottom: 14, borderColor: token.colorBorderSecondary }}
      >
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <Input.Search
            allowClear
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索客户姓名 / 手机 / 小区"
            style={{ flex: '1 1 260px', maxWidth: 420, minWidth: 0 }}
            aria-label="搜索客户"
          />
          <Text type="secondary" style={{ fontSize: 12 }}>
            共 <span className="app-num">{total}</span> 位客户{filtered ? '（当前筛选）' : ''}
          </Text>
        </div>
      </Card>

      {error ? (
        <ErrorState
          reason={error}
          onRetry={() => void load()}
          onBack={() => navigate('/')}
          backText="回工作台"
        />
      ) : !loading && items.length === 0 ? (
        <Card>
          <EmptyState
            title={filtered ? '没有匹配的客户' : '还没有客户档案'}
            description={filtered ? '换一个关键字试试，或清除筛选查看全部客户。' : '从接单开始，把客户原话粘进来就能自动建档；建档后会在这里出现。'}
            primaryAction={<Button type="primary" onClick={() => navigate('/order')}>去接单建档</Button>}
            secondaryAction={filtered ? <Button onClick={() => setParams({}, { replace: true })}>清除筛选</Button> : undefined}
          />
        </Card>
      ) : (
        <Card styles={{ body: { padding: 0 } }}>
          <Table<CustomerItem>
            rowKey="id"
            size="middle"
            loading={loading}
            dataSource={items}
            columns={columns}
            pagination={false}
            scroll={{ x: 720 }}
            expandable={{
              expandedRowRender: (row) => (
                <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', padding: '4px 0' }}>
                  <div style={{ minWidth: 220, flex: '1 1 220px' }}>
                    <Text strong style={{ fontSize: 12 }}>房屋（{row.houseCount}）</Text>
                    {row.houses.length === 0 ? (
                      <Text type="secondary" style={{ display: 'block', fontSize: 12, marginTop: 4 }}>未登记房屋</Text>
                    ) : row.houses.map((h) => (
                      <div key={h.id} style={{ fontSize: 12, marginTop: 4 }}>
                        {h.name || h.community || '未命名房屋'}
                        <Text type="secondary" style={{ fontSize: 11 }}>
                          {[h.area ? ` · ${h.area}㎡` : '', h.houseType ? ` · ${h.houseType}` : ''].join('')}
                        </Text>
                      </div>
                    ))}
                  </div>
                  <div style={{ minWidth: 260, flex: '2 1 260px' }}>
                    <Text strong style={{ fontSize: 12 }}>最近项目（{row.projectCount}）</Text>
                    {row.projects.length === 0 ? (
                      <Text type="secondary" style={{ display: 'block', fontSize: 12, marginTop: 4 }}>还没有项目</Text>
                    ) : row.projects.map((p) => (
                      <div key={p.id} style={{ marginTop: 4 }}>
                        <Button type="link" size="small" style={{ paddingInline: 0 }} onClick={() => navigate(`/projects/${p.id}`)}>
                          {p.name || '未命名项目'}
                        </Button>
                        <Text type="secondary" style={{ fontSize: 11 }}>
                          {p.nextAction ? `下一步：${p.nextAction}` : '未记录下一步'}
                          {p.nextDate ? ` · ${String(p.nextDate).slice(0, 10)}` : ''}
                        </Text>
                      </div>
                    ))}
                  </div>
                </div>
              ),
            }}
          />
          {total > PAGE_SIZE ? (
            <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '12px 16px' }}>
              <Pagination
                current={page}
                pageSize={PAGE_SIZE}
                total={total}
                showSizeChanger={false}
                onChange={(p) => setParams((prev) => {
                  const next = new URLSearchParams(prev);
                  if (p > 1) next.set('page', String(p));
                  else next.delete('page');
                  return next;
                })}
              />
            </div>
          ) : null}
        </Card>
      )}
    </div>
  );
}
