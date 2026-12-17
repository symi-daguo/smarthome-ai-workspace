import {
  DeleteOutlined,
  EditOutlined,
  FilePptOutlined,
  FileTextOutlined,
  MoreOutlined,
  PictureOutlined,
  PlayCircleOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { App as AntApp, Button, Dropdown, Grid, Input, Modal, Pagination, Space, Typography, Upload, theme } from 'antd';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, fileUrl } from '../lib/api';
import { useChatStore } from '../store/ChatStore';
import { useAuth } from '../store/AuthContext';
import { PageHeader } from '../components/PageHeader';
import { AsyncState } from '../components/AsyncState';
import { ListFilterBar, useListFilters, useMemberOptions } from '../components/ListFilterBar';
import { pageContainerStyle } from '../theme/tokens';
import { PAGE_TITLES } from '../data/pageTitles';

const { Text } = Typography;

const TABS = [
  { key: 'all', label: '全部' },
  { key: 'image', label: '图片' },
  { key: 'video', label: '视频' },
  { key: 'plan', label: '方案' },
  { key: 'copy', label: '文案' },
];

interface Asset {
  id: string;
  kind: 'image' | 'video' | 'plan' | 'copy';
  title: string;
  date: string;
  url?: string;
  /** 文案筛选用（本机对话的更新时间，毫秒） */
  updatedAt?: number;
}

interface MediaRow {
  id: string;
  kind: string;
  title: string;
  filePath: string;
  status: string;
  createdAt: string;
}

const KIND_ICON = {
  image: <PictureOutlined />,
  video: <PlayCircleOutlined />,
  plan: <FilePptOutlined />,
  copy: <FileTextOutlined />,
};

const KIND_LABEL = { image: '图片', video: '视频', plan: '方案', copy: '文案' };

function dayKey(ts: number): string {
  const d = new Date(ts);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}`;
}

export function MyAssets(): ReactNode {
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const { conversations } = useChatStore();
  const { user } = useAuth();
  const [tab, setTab] = useState('all');
  const [media, setMedia] = useState<MediaRow[]>([]);
  /** 筛选条件下的服务端总数（不是本页条数）：分页与「共 N 条」都用它 */
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  /** 列表加载失败：交给 AsyncState 呈现（以前只弹 toast 留空网格，看起来像「没有作品」） */
  const [error, setError] = useState<string | null>(null);
  // 筛选与分页都在 URL 上（可复制分享），页面不另存一份，避免两处真相
  const { filters, patch, reset, activeCount } = useListFilters(50);
  const { members } = useMemberOptions();
  // 文件缺失/过期的资产 id（img/video onError 记录），降级为占位态
  const [unavailable, setUnavailable] = useState<Set<string>>(new Set());
  const markUnavailable = (id: string): void =>
    setUnavailable((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  const { message } = AntApp.useApp();
  // 重命名 Modal 状态：资产 id + 初始标题
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [renameText, setRenameText] = useState('');
  // 删除确认 Modal：Dropdown item 里嵌 Popconfirm 在 antd v6 下会被外层 outside click 关掉，改用 Modal 二次确认
  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);

  const loadAssets = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(filters.page), pageSize: String(filters.pageSize) });
      if (filters.q.trim()) qs.set('q', filters.q.trim());
      if (filters.member.length > 0) qs.set('userId', filters.member.join(','));
      if (filters.from) qs.set('from', filters.from);
      if (filters.to) qs.set('to', filters.to);
      // 带 page/pageSize 时接口返回信封（不带则仍是旧数组，给素材选择器用）
      const r = await api<{ items: MediaRow[]; total: number }>(`/api/media/assets?${qs.toString()}`);
      setMedia(r.items ?? []);
      setTotal(r.total ?? 0);
      setError(null);
    } catch (e) {
      // 静默置空会让用户以为「我就是没有素材」—— 失败要能看见、能重试
      setMedia([]);
      setTotal(0);
      setError(e instanceof Error ? e.message : '素材列表加载失败');
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    void loadAssets();
  }, [loadAssets]);

  // 重命名：点卡片「重命名」打开 Modal 改写标题（最基本的修改能力）
  const openRename = (id: string, currentTitle: string): void => {
    setRenaming({ id, title: currentTitle });
    setRenameText(currentTitle);
  };
  const submitRename = async (): Promise<void> => {
    if (!renaming) return;
    const title = renameText.trim();
    if (!title) {
      message.warning('标题不能为空');
      return;
    }
    if (title === renaming.title) {
      setRenaming(null);
      return;
    }
    try {
      await api(`/api/media/assets/${renaming.id}`, { method: 'PATCH', body: JSON.stringify({ title }) });
      setMedia((prev) => prev.map((m) => (m.id === renaming.id ? { ...m, title } : m)));
      message.success('已重命名');
      setRenaming(null);
    } catch (e) {
      message.error((e as Error).message || '重命名失败');
    }
  };
  // 上传视频素材：原先挂在「素材库投稿」里，投稿交易下线后这个入口挪到这里，
  // 保证「自己拍的视频进产物库」的能力不丢。
  const uploadVideo = async (file: File): Promise<void> => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('title', file.name.replace(/\.[^.]+$/, '').slice(0, 100));
    try {
      await api('/api/media/materials/upload', { method: 'POST', body: fd });
      message.success('视频已上传');
      // 刷新失败要说话，但**不清空列表**：上传本身是成功的，
      // 清空会让用户以为视频没传上去（甚至以为素材被删了）。
      loadAssets()
        .catch((e: unknown) => {
          message.warning(`视频已上传，但列表刷新失败：${(e as Error).message || '请手动刷新页面'}`);
        });
    } catch (e) {
      message.error((e as Error).message || '上传失败');
    }
  };

  // 删除：软删（行打标、文件保留，快照还原能恢复）；被引用时后端 400 ASSET_REFUSED_BY_REFERENCE
  const removeAsset = async (id: string, title: string): Promise<void> => {
    try {
      await api(`/api/media/assets/${id}`, { method: 'DELETE' });
      setMedia((prev) => prev.filter((m) => m.id !== id));
      // 删掉一条，服务端总数同步减一（否则「共 N 条」与可见卡片对不上）
      setTotal((t) => Math.max(0, t - 1));
      // 不提「不可恢复」：这里删错了能用快照还原（物理回收只在个人中心的清理按钮里）
      message.success(`已删除「${title}」，可用快照还原`);
    } catch (e) {
      message.error((e as Error).message || '删除失败');
    }
  };

  /**
   * 图片 / 视频来自服务端产物库（已按筛选条件与分页取回）；
   * 文案来自本机对话记录 —— 它没有服务端数据源，既没有「作者」也没有分页，
   * 所以只放在「文案」页签（1.5.7）。混进「全部」会让「共 N 条」「第几页」
   * 两件事都解释不清：本地项不参与分页，却会跟着每一页重复出现。
   */
  const mediaAssets = useMemo<Asset[]>(() => media
    .filter((m) => m.status === 'ready' && (m.kind === 'image' || m.kind === 'video'))
    .map((m) => ({
      id: m.id,
      kind: m.kind === 'video' ? 'video' : 'image',
      title: m.title,
      date: dayKey(new Date(m.createdAt).getTime()),
      url: fileUrl(`/api/media/assets/${m.id}/file`),
    })), [media]);

  /** 文案：本机对话派生，按同一套关键字 / 日期条件在客户端过滤（没有成员维度） */
  const copyAssets = useMemo<Asset[]>(() => {
    const q = filters.q.trim().toLowerCase();
    const from = filters.from ? new Date(`${filters.from}T00:00:00+08:00`).getTime() : null;
    const to = filters.to ? new Date(`${filters.to}T23:59:59.999+08:00`).getTime() : null;
    return conversations
      .filter((c) => c.messages.some((m) => m.role === 'assistant'))
      .map((c) => ({
        id: c.key,
        kind: 'copy' as const,
        title: c.label,
        date: dayKey(c.updatedAt),
        updatedAt: c.updatedAt,
      }))
      .filter((c) => !q || c.title.toLowerCase().includes(q))
      .filter((c) => (from === null || c.updatedAt >= from) && (to === null || c.updatedAt <= to));
  }, [conversations, filters.q, filters.from, filters.to]);

  const visible = tab === 'copy' ? copyAssets : mediaAssets.filter((a) => tab === 'all' || a.kind === tab);

  const grouped = useMemo(() => {
    const map = new Map<string, Asset[]>();
    for (const a of visible) {
      const arr = map.get(a.date) ?? [];
      arr.push(a);
      map.set(a.date, arr);
    }
    return [...map.entries()].sort((x, y) => y[0].localeCompare(x[0]));
  }, [visible]);

  return (
    <div style={pageContainerStyle}>
      <PageHeader
        title={PAGE_TITLES['/works']}
        description="你生成的图片、视频、方案都保存在这里，随时查看与下载"
        extra={(
          <Upload
            accept="video/*"
            showUploadList={false}
            beforeUpload={(file) => {
              void uploadVideo(file as unknown as File);
              return false;
            }}
          >
            <Button icon={<UploadOutlined />}>上传视频素材</Button>
          </Upload>
        )}
      />

      {/* 筛选栏只管图片/视频（服务端可分页的那部分）；文案页签是本机对话，没有作者与分页 */}
      {tab === 'copy' ? null : (
        <div style={{ marginBottom: 14 }}>
          <ListFilterBar
            filters={filters}
            onPatch={patch}
            onReset={reset}
            total={total}
            members={members}
            me={user ? { id: user.id, displayName: user.displayName } : null}
            searchPlaceholder="搜索标题或提示词"
            loading={loading}
          />
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, margin: '18px 0 20px', flexWrap: 'wrap' }}>
        {TABS.map((t) => {
          const active = tab === t.key;
          return (
            <span
              key={t.key}
              role="button"
              tabIndex={0}
              onClick={() => setTab(t.key)}
              onKeyDown={(e) => e.key === 'Enter' && setTab(t.key)}
              style={{
                padding: '6px 16px',
                borderRadius: 9999,
                fontSize: 14,
                cursor: 'pointer',
                userSelect: 'none',
                fontWeight: active ? 600 : 400,
                background: active ? token.colorPrimaryBg : token.colorFillQuaternary,
                color: active ? token.colorPrimary : token.colorTextSecondary,
                border: `1px solid ${active ? token.colorPrimaryBorder : token.colorBorderSecondary}`,
              }}
            >
              {t.label}
            </span>
          );
        })}
      </div>

      <AsyncState
        loading={loading && tab !== 'copy'}
        error={tab === 'copy' ? null : error}
        empty={grouped.length === 0}
        onRetry={() => void loadAssets()}
        // 「本来没有」与「筛完没有」必须分开说：否则用户会以为作品都被删了
        emptyText={tab === 'copy'
          ? (activeCount > 0 ? '没有符合筛选条件的文案' : '还没有文案')
          : (activeCount > 0 ? '没有符合筛选条件的作品' : '还没有作品')}
        emptyHint={tab === 'copy'
          ? '文案来自本机对话记录，在工作台对话后回来查看。'
          : (activeCount > 0
            ? '当前条件下一条都没有 —— 试试放宽日期范围、清空关键字，或点「重置」。'
            : '去「AI 生图 / AI 生视频」生成一条，或在工作台对话后回来查看。')}
      >
        {grouped.map(([date, items]) => (
          <div key={date} style={{ marginBottom: 24 }}>
            <Text strong style={{ display: 'block', fontSize: 13, color: token.colorTextSecondary, marginBottom: 10 }}>
              {date}
            </Text>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: `repeat(auto-fill, minmax(${screens.sm ? 200 : 140}px, 1fr))`,
                gap: 14,
              }}
            >
              {items.map((a) => (
                <div
                  key={a.id}
                  style={{
                    background: token.colorBgContainer,
                    border: `1px solid ${token.colorBorderSecondary}`,
                    borderRadius: 12,
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      height: 120,
                      background: unavailable.has(a.id) ? token.colorFillQuaternary : token.colorPrimaryBg,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 4,
                      fontSize: 26,
                      color: unavailable.has(a.id) ? token.colorTextQuaternary : token.colorPrimary,
                      overflow: 'hidden',
                    }}
                  >
                    {unavailable.has(a.id) ? (
                      <>
                        <PictureOutlined style={{ fontSize: 22 }} />
                        <Text type="secondary" style={{ fontSize: 11 }}>原文件暂不可用</Text>
                      </>
                    ) : a.url && a.kind === 'image' ? (
                      <img src={a.url} alt={a.title} onError={() => markUnavailable(a.id)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : a.url && a.kind === 'video' ? (
                      <video src={a.url} muted playsInline preload="metadata" onError={() => markUnavailable(a.id)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      KIND_ICON[a.kind]
                    )}
                  </div>
                  <div style={{ padding: '8px 10px' }}>
                    <Text style={{ fontSize: 13, display: 'block' }} ellipsis={{ tooltip: a.title }}>
                      {a.title}
                    </Text>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <Text type="secondary" style={{ fontSize: 11 }}>{KIND_LABEL[a.kind]}</Text>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {a.url ? (
                          <a href={a.url} download={a.title} style={{ fontSize: 11 }}>下载</a>
                        ) : null}
                        {a.kind === 'image' || a.kind === 'video' ? (
                          <Dropdown
                            trigger={['click']}
                            menu={{
                              items: [
                                {
                                  key: 'rename',
                                  icon: <EditOutlined />,
                                  label: '重命名',
                                  onClick: () => openRename(a.id, a.title),
                                },
                                { type: 'divider' },
                                {
                                  key: 'delete',
                                  icon: <DeleteOutlined />,
                                  danger: true,
                                  label: '删除',
                                  onClick: () => setDeleting({ id: a.id, title: a.title }),
                                },
                              ],
                            }}
                          >
                            <Button type="text" size="small" icon={<MoreOutlined />} aria-label="更多操作" />
                          </Dropdown>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </AsyncState>

      {/* 服务端分页：翻到哪一页就取哪一页，第 201 张以后照样翻得到（原来写死 take 200） */}
      {tab === 'copy' ? null : (
        <Space style={{ width: '100%', justifyContent: 'flex-end', marginTop: 8 }}>
          <Pagination
            current={filters.page}
            pageSize={filters.pageSize}
            total={total}
            showSizeChanger={false}
            showTotal={(n) => `共 ${n} 条`}
            onChange={(p) => patch({ page: p }, { keepPage: true })}
          />
        </Space>
      )}

      <Modal
        title="重命名"
        open={renaming !== null}
        onCancel={() => setRenaming(null)}
        onOk={() => void submitRename()}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
      >
        {/* 用 antd Input 而不是原生 input：原生框的边框/圆角/聚焦态不跟主题走，
            深色模式下是一条刺眼的浅灰边框（原来是硬编码 #d9d9d9） */}
        <Input
          autoFocus
          value={renameText}
          onChange={(e) => setRenameText(e.target.value)}
          maxLength={100}
          placeholder="给这张图片起个名字"
        />
      </Modal>

      <Modal
        title="删除资料"
        open={deleting !== null}
        onCancel={() => setDeleting(null)}
        onOk={async () => {
          if (!deleting) return;
          await removeAsset(deleting.id, deleting.title);
          setDeleting(null);
        }}
        okText="删除"
        cancelText="取消"
        okButtonProps={{ danger: true }}
        destroyOnHidden
      >
        确定删除「{deleting?.title}」？文件会一并清理，方案/产品引用中时会被服务端 400 拒绝。
      </Modal>
    </div>
  );
}
