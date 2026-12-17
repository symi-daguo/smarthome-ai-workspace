import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { Button, ConfigProvider, DatePicker, Drawer, Grid, Input, Select, Space, Typography } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';

const { Text } = Typography;

/**
 * 列表页统一筛选栏（1.5.5）。
 *
 * 为什么抽出来：审计与任务中心要的是同一套「成员 × 时间 × 关键字」，
 * 两页各写一份的话，防抖时长、URL 参数名、窄屏折叠方式都会各自长歪 ——
 * 用户复制一条链接到另一页，筛选条件就丢了。
 *
 * 三条口径固定下来：
 * 1. **筛选是 URL 的一部分**（q / member / from / to / page / pageSize），
 *    所以「复制地址栏发同事」得到的是同一屏结果，刷新也不丢；
 * 2. **关键字 300ms 防抖**：每敲一个字就发请求既费服务端也会让地址栏闪烁，
 *    但只在失焦时才搜又会被当成「没生效」；
 * 3. **<768px 折叠为「筛选（N）」+ Drawer**：三个控件横排在手机上会把表格挤没，
 *    折起来但要显示生效条数，避免「我在看的是筛过的还是全部」说不清。
 */

export interface ListFilters {
  /** 关键字（空串 = 不筛） */
  q: string;
  /** 成员多选（空数组 = 全部） */
  member: string[];
  /** 起始日 YYYY-MM-DD（Asia/Shanghai 整天闭区间） */
  from: string | null;
  to: string | null;
  page: number;
  pageSize: number;
}

export const DEFAULT_PAGE_SIZE = 20;

const EMPTY: ListFilters = { q: '', member: [], from: null, to: null, page: 1, pageSize: DEFAULT_PAGE_SIZE };
/** 生效的筛选维度数（不含分页）：用于「筛选（N）」与「筛完没有」的判定 */
export function countActiveFilters(f: ListFilters): number {
  return (f.q.trim() ? 1 : 0) + (f.member.length > 0 ? 1 : 0) + (f.from || f.to ? 1 : 0);
}

/**
 * 把筛选状态放进 URL。
 *
 * 只写 6 个约定参数，**不动 URL 上的其他参数**（任务中心还有 status/kind、
 * 审计页还有 kind），否则翻个页会把同页的其他筛选洗掉。
 * 默认值（page=1、pageSize=20）不写进地址栏，链接看起来短一些。
 *
 * `prefix`（1.5.9）：同一页有**两个独立列表**时用来隔离参数名。
 * 知识库页同时有「本地资料库」与「已入库资料」两块，共用 q/page 会让
 * 改一块的筛选把另一块也翻页 —— 传 `kb.` / `ext.` 各自成套。
 */
export function useListFilters(defaultPageSize: number = DEFAULT_PAGE_SIZE, prefix = ''): {
  filters: ListFilters;
  /** 改筛选：默认回到第 1 页（换了条件还停在第 7 页，用户会以为「没结果」） */
  patch: (next: Partial<ListFilters>, opts?: { keepPage?: boolean }) => void;
  reset: () => void;
  activeCount: number;
} {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo<ListFilters>(() => ({
    q: searchParams.get(`${prefix}q`) ?? '',
    member: (searchParams.get(`${prefix}member`) ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    from: searchParams.get(`${prefix}from`) || null,
    to: searchParams.get(`${prefix}to`) || null,
    page: Math.max(1, Number(searchParams.get(`${prefix}page`) ?? 1) || 1),
    pageSize: Math.max(1, Number(searchParams.get(`${prefix}pageSize`) ?? defaultPageSize) || defaultPageSize),
  }), [searchParams, defaultPageSize, prefix]);

  const patch = useCallback((next: Partial<ListFilters>, opts?: { keepPage?: boolean }): void => {
    setSearchParams((prev) => {
      const merged: ListFilters = {
        ...filters,
        ...next,
        ...(opts?.keepPage ? {} : { page: next.page ?? 1 }),
      };
      const out = new URLSearchParams(prev);
      if (merged.q.trim()) out.set(`${prefix}q`, merged.q.trim()); else out.delete(`${prefix}q`);
      if (merged.member.length > 0) out.set(`${prefix}member`, merged.member.join(',')); else out.delete(`${prefix}member`);
      if (merged.from) out.set(`${prefix}from`, merged.from); else out.delete(`${prefix}from`);
      if (merged.to) out.set(`${prefix}to`, merged.to); else out.delete(`${prefix}to`);
      if (merged.page > 1) out.set(`${prefix}page`, String(merged.page)); else out.delete(`${prefix}page`);
      if (merged.pageSize !== defaultPageSize) out.set(`${prefix}pageSize`, String(merged.pageSize)); else out.delete(`${prefix}pageSize`);
      return out;
    }, { replace: true });
  }, [filters, setSearchParams, defaultPageSize, prefix]);

  const reset = useCallback((): void => {
    // 重置回到**本页的**默认页大小（作品 50、审计/任务/方案 20），不是写死的 20：
    // 之前固定用模块级 EMPTY（pageSize=20），作品页点「重置」会把每页条数悄悄改成 20，
    // 还会在地址里写一条没意义的 pageSize=20。
    patch({ ...EMPTY, pageSize: defaultPageSize });
  }, [patch, defaultPageSize]);

  return { filters, patch, reset, activeCount: countActiveFilters(filters) };
}

/** 成员简表选项：id + 姓名；角色名供 tooltip 用 */
export interface MemberOption {
  value: string;
  label: string;
  roleName?: string;
}

/**
 * 拉成员简表（GET /api/team/members/brief）。
 *
 * 门槛是 content:read 或 order:read，比成员管理低 —— 但仍有角色两项都没有
 * （只读成员只有 knowledge:read），这时请求会 403。
 * **403 不是错误**：筛选栏降级成「没有成员可筛」，而不是整页报错。
 */
export function useMemberOptions(enabled = true): {
  members: MemberOption[];
  /** 拉不到（无权限或网络失败）时为 false，界面据此隐藏成员选择而不是显示一个空下拉 */
  available: boolean;
} {
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [available, setAvailable] = useState(true);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    api<{ id: string; displayName: string; roleName: string }[]>('/api/team/members/brief')
      .then((rows) => {
        if (!alive) return;
        setMembers((rows ?? []).map((m) => ({ value: m.id, label: m.displayName, roleName: m.roleName })));
        setAvailable(true);
      })
      .catch(() => {
        if (!alive) return;
        setMembers([]);
        setAvailable(false);
      });
    return () => { alive = false; };
  }, [enabled]);

  return { members, available };
}

export interface ListFilterBarProps {
  filters: ListFilters;
  onPatch: (next: Partial<ListFilters>) => void;
  onReset: () => void;
  /** 当前条件下的总条数（服务端给的 total，不是本页条数） */
  total: number;
  /**
   * 计数旁的一句补充说明（可选）。
   *
   * 审计页要用：`total` 是审计**行数**，而表格按「成员 × 天」折叠后组数更少，
   * 只显示「共 120 条」会让人以为表格该有 120 行。补一句「本页归并为 6 组」
   * 不改分页语义，只把口径说清楚。
   */
  totalHint?: ReactNode;
  members: MemberOption[];
  /** 当前登录用户：选项里置顶一个「我」 */
  me?: { id: string; displayName: string } | null;
  /** 状态/类型这类页面专属下拉，放在同一行 */
  extra?: ReactNode;
  /**
   * 关键字输入框的占位文案（1.5.8）。
   *
   * 默认那份写的是审计的「动作 / 接口路径 / 请求 ID」，照搬到作品库或接单列表
   * 等于教用户搜不存在的字段 —— 每个页面 `q` 实际匹配的列不同，占位要跟着变。
   */
  searchPlaceholder?: string;
  /**
   * 是否显示日期控件（1.5.9）。
   *
   * 产品中心按名称/品牌/分类筛，没有「按天」的语义；给它也摆两个日期框
   * 等于让用户去筛一个不存在的维度。默认显示，知识库/审计等页面不受影响。
   */
  showDates?: boolean;
  /**
   * 页面专属筛选（`extra` 里的下拉）的生效条数（1.5.9）。
   *
   * 「筛选（N）」与重置按钮只看这 6 个通用参数，产品页的「分类 / 品牌」
   * 不在其中 —— 不补这个计数，选了分类后按钮还写着「筛选（0）」。
   */
  extraActiveCount?: number;
  loading?: boolean;
}

const RANGE_PRESETS = [
  { label: '今天', value: [dayjs(), dayjs()] as [Dayjs, Dayjs] },
  { label: '昨天', value: [dayjs().subtract(1, 'day'), dayjs().subtract(1, 'day')] as [Dayjs, Dayjs] },
  { label: '近 7 天', value: [dayjs().subtract(6, 'day'), dayjs()] as [Dayjs, Dayjs] },
  { label: '本月', value: [dayjs().startOf('month'), dayjs()] as [Dayjs, Dayjs] },
];

export function ListFilterBar({
  filters,
  onPatch,
  onReset,
  total,
  totalHint,
  members,
  me,
  extra,
  searchPlaceholder = '关键字：动作 / 接口路径 / 请求 ID',
  showDates = true,
  extraActiveCount = 0,
  loading = false,
}: ListFilterBarProps): ReactNode {
  const screens = Grid.useBreakpoint();
  // md 断点为 768：与全站「窄屏」口径一致（Grid.useBreakpoint 在首帧可能为空对象，按宽屏处理）
  const isNarrow = screens.md === false;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [text, setText] = useState(filters.q);
  /** 抽屉内容容器：窄屏日期 / 成员下拉的弹出层挂到这里，避免按整屏定位后伸出视口 */
  const drawerRef = useRef<HTMLDivElement>(null);

  // 外部改了 q（点重置、打开别人的分享链接）时输入框要跟着变，否则显示的还是旧词
  useEffect(() => { setText(filters.q); }, [filters.q]);

  // 300ms 防抖：只在用户停手后写 URL 与发请求。
  // 依赖里带上 filters.q：值已经同步（例如刚点重置）时不再补发一次空请求。
  useEffect(() => {
    if (text === filters.q) return;
    const timer = window.setTimeout(() => onPatch({ q: text.trim() }), 300);
    return () => window.clearTimeout(timer);
  }, [text, filters.q, onPatch]);

  const memberOptions = useMemo<MemberOption[]>(() => {
    const meOption: MemberOption[] = me
      ? [{ value: me.id, label: `我（${me.displayName}）` }]
      : [];
    return [...meOption, ...members.filter((m) => m.value !== me?.id)];
  }, [members, me]);

  const range: [Dayjs | null, Dayjs | null] | null = filters.from || filters.to
    ? [filters.from ? dayjs(filters.from) : null, filters.to ? dayjs(filters.to) : null]
    : null;

  const activeCount = countActiveFilters(filters) + extraActiveCount;
  const hasMembers = memberOptions.length > 0;

  const controls = (narrow: boolean, popupContainer?: () => HTMLElement): ReactNode => (
    <>
      <Input
        allowClear
        prefix={<SearchOutlined />}
        placeholder={searchPlaceholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
        style={{ width: narrow ? '100%' : 260 }}
        aria-label="关键字"
      />
      {/*
        成员下拉不用 maxTagCount="responsive"（1.5.6 预览发现的缺陷）：
        它按可用宽度算「能放下几个标签」，宽度不够时会把**唯一选中的那一个**
        也折成溢出项，于是只选了 1 个人却显示「+ 0 ...」—— 既占位又看不懂。
        改成固定的 2 个（窄屏 1 个）后溢出数只在本就超过上限时才非零，不会出现 +0。
      */}
      {hasMembers ? (
        <Select
          mode="multiple"
          allowClear
          showSearch
          maxTagCount={narrow ? 1 : 2}
          maxTagPlaceholder={(omitted) => `+${omitted.length} 人`}
          optionFilterProp="label"
          placeholder="全部成员"
          value={filters.member}
          onChange={(v: string[]) => onPatch({ member: v })}
          options={memberOptions}
          style={{ width: narrow ? '100%' : 240 }}
          aria-label="成员"
          getPopupContainer={popupContainer}
        />
      ) : null}
      {/*
        日期控件分两种（1.5.8 修移动端面板撑破视口）：
        - 宽屏：双月 RangePicker + 快捷键，一次选完最省事；
        - 窄屏抽屉：390 宽放不下双月面板（两张月历 ~560px），会被视口裁掉右半边。
          改成「开始 / 结束」两个单面板 DatePicker（各 100% 宽），弹出层挂到抽屉内，
          预设按钮保留成一行小按钮 —— 能力不减，只是换了个摆法。
      */}
      {!showDates ? null : narrow ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
          <DatePicker
            allowClear
            placeholder="开始日期"
            value={range?.[0] ?? null}
            onChange={(v) => onPatch({ from: v ? v.format('YYYY-MM-DD') : null })}
            style={{ width: '100%' }}
            getPopupContainer={popupContainer}
            aria-label="开始日期"
          />
          <DatePicker
            allowClear
            placeholder="结束日期"
            value={range?.[1] ?? null}
            onChange={(v) => onPatch({ to: v ? v.format('YYYY-MM-DD') : null })}
            style={{ width: '100%' }}
            getPopupContainer={popupContainer}
            aria-label="结束日期"
          />
          {/*
            预设按钮「今天 / 昨天 / 本月」会被 antd 的 Button 自动插空格（两个字的中文
            按钮默认渲成「今 天」）。全局关掉会影响全站按钮，这里只包预设这一小块。
          */}
          <ConfigProvider button={{ autoInsertSpace: false }}>
            <Space wrap size={6}>
              {RANGE_PRESETS.map((p) => (
                <Button
                  key={p.label}
                  size="small"
                  onClick={() => onPatch({
                    from: p.value[0].format('YYYY-MM-DD'),
                    to: p.value[1].format('YYYY-MM-DD'),
                  })}
                >
                  {p.label}
                </Button>
              ))}
            </Space>
          </ConfigProvider>
        </div>
      ) : (
        <DatePicker.RangePicker
          allowEmpty={[true, true]}
          placeholder={['开始日期', '结束日期']}
          presets={RANGE_PRESETS}
          value={range}
          onChange={(v) => onPatch({
            from: v?.[0] ? v[0].format('YYYY-MM-DD') : null,
            to: v?.[1] ? v[1].format('YYYY-MM-DD') : null,
          })}
          style={{ width: 250 }}
          aria-label="日期范围"
        />
      )}
      {extra}
      {narrow ? null : (
        <Button icon={<ReloadOutlined />} onClick={onReset} disabled={activeCount === 0 && filters.page === 1}>
          重置
        </Button>
      )}
    </>
  );

  // 计数与补充说明共用一份节点：宽屏、窄屏、抽屉三处显示同一句话，
  // 免得「抽屉里说 120 条、关掉抽屉说 118 条」这类不一致
  const totalText = (
    <Text type="secondary">
      共 {total} 条{totalHint ? <> · {totalHint}</> : null}
    </Text>
  );

  return (
    <>
      {isNarrow ? (
        <Space wrap size={10} style={{ width: '100%' }}>
          <Button onClick={() => setDrawerOpen(true)} loading={loading}>
            筛选（{activeCount}）
          </Button>
          {totalText}
        </Space>
      ) : (
        <Space wrap size={10}>
          {controls(false)}
          <span style={{ marginInlineStart: 'auto' }}>{totalText}</span>
        </Space>
      )}

      <Drawer
        title="筛选"
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        placement="right"
        // antd 6 用 size（不再支持 width）：窄屏下 default 档已接近满宽
        size="default"
        styles={{ body: { display: 'flex', flexDirection: 'column', gap: 12 } }}
        footer={
          <Space style={{ width: '100%', justifyContent: 'space-between' }}>
            <Button onClick={() => { onReset(); setDrawerOpen(false); }} disabled={activeCount === 0}>
              重置
            </Button>
            <Button type="primary" onClick={() => setDrawerOpen(false)}>完成</Button>
          </Space>
        }
      >
        {/* 弹出层挂到这块抽屉内容上：挂 body 时在 390 宽下仍按整屏定位，
            面板会伸出视口右边；挂抽屉内则被限制在可视区域内（1.5.8） */}
        <div ref={drawerRef} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {controls(true, () => drawerRef.current ?? document.body)}
        </div>
        {totalText}
      </Drawer>
    </>
  );
}
