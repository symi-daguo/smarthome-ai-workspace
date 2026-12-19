import {
  ClockCircleOutlined,
  DollarOutlined,
  FileDoneOutlined,
  RiseOutlined,
  TeamOutlined,
  UserAddOutlined,
} from '@ant-design/icons';
import { Dropdown, Skeleton, Typography, theme as antdTheme, type MenuProps } from 'antd';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { JourneyStageKey } from '../../lib/journey';
import type { WarRoomKpis } from '../../lib/useWarRoom';

const { Text } = Typography;
const { useToken } = antdTheme;

interface KpiStripProps {
  kpis: WarRoomKpis;
  loading: boolean;
  /** 本月起点（summary.today 的 1 号），用于签约卡片的跳转筛选 */
  monthStart: string | null;
  today: string | null;
  delivering: { engineering: number; acceptance: number } | null;
  onStageFilter: (stage: JourneyStageKey | null) => void;
  /** 点「在跟客户」：滚到地图、清筛选并把当前视图全部客户框进视野 */
  onShowCustomers: () => void;
  /** 当前地图范围（城市名；null = 全国视图），用于说明「交付中」按哪个口径计数 */
  cityName: string | null;
}

interface CardDef {
  key: keyof WarRoomKpis;
  label: string;
  hint: string;
  unit: string;
  icon: ReactNode;
}

const CARDS: CardDef[] = [
  { key: 'todo', label: '今日待办', unit: '项', icon: <ClockCircleOutlined />, hint: '待跟进线索 + 待确认报价 + 失败/中断任务' },
  { key: 'following', label: '在跟客户', unit: '位', icon: <TeamOutlined />, hint: '本店客户档案总数（与客户页同口径）' },
  { key: 'toQuote', label: '待报价', unit: '张', icon: <FileDoneOutlined />, hint: '已定稿、等客户回话的报价单' },
  { key: 'signedThisMonth', label: '本月签约', unit: '单', icon: <DollarOutlined />, hint: '本月客户已接受的报价单数量' },
  { key: 'delivering', label: '交付中', unit: '单', icon: <RiseOutlined />, hint: '已定位项目里处于工程 / 验收阶段的数量' },
  { key: 'newLeads', label: '本月客资', unit: '位', icon: <UserAddOutlined />, hint: '本月新进接单（客资池），转化率 = 本月签约 ÷ 本月客资' },
];

/** 数字：无值是「—」而不是 0 —— 「看不到」与「没有」必须能分辨 */
function Value({ value }: { value: number | null }): ReactNode {
  return <span className="app-num" style={{ fontSize: 'clamp(24px, 2.2vw, 30px)', fontWeight: 650, lineHeight: 1.15 }}>{value ?? '—'}</span>;
}

/**
 * 五张 KPI 卡（1.7.13）。
 *
 * 数据全部来自现有接口（见 useWarRoomKpis），没有环比：后端不保存「昨天同一时刻」
 * 的快照，编一个 +12% 会让门店按假趋势做决策。
 * 每张卡都可点，且落到**同样筛选条件**的列表：数字与列表对不上的入口等于陷阱。
 */
export function KpiStrip({ kpis, loading, monthStart, today, delivering, onStageFilter, onShowCustomers, cityName }: KpiStripProps): ReactNode {
  const { token } = useToken();
  const navigate = useNavigate();

  if (loading) {
    return (
      <div className="warroom-kpi">
        {CARDS.map((c) => (
          <div key={c.key} style={{ background: token.colorBgContainer, border: `1px solid ${token.colorBorderSecondary}`, borderRadius: 12, padding: '12px 14px' }}>
            <Skeleton active title={false} paragraph={{ rows: 1, width: '70%' }} />
          </div>
        ))}
      </div>
    );
  }

  const todoMenu: MenuProps = {
    items: [
      { key: 'leads', label: '待跟进线索', onClick: () => navigate('/order?status=new,qualified') },
      { key: 'quotes', label: '待确认报价', onClick: () => navigate('/quote?status=issued') },
      { key: 'tasks', label: '失败 / 中断任务', onClick: () => navigate('/tasks?status=failed,unknown,interrupted') },
    ],
  };

  const deliveringMenu: MenuProps = {
    items: [
      {
        key: 'engineering',
        label: `工程 ${delivering?.engineering ?? 0} 单`,
        onClick: () => {
          onStageFilter('engineering');
          document.getElementById('warroom-map')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        },
      },
      {
        key: 'acceptance',
        label: `验收 ${delivering?.acceptance ?? 0} 单`,
        onClick: () => {
          onStageFilter('acceptance');
          document.getElementById('warroom-map')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        },
      },
    ],
  };

  const body = (def: CardDef): ReactNode => {
    const value = kpis[def.key];
    const hint = def.key === 'delivering'
      ? `${cityName ? `${cityName}口径` : '全国视图口径'}：当前地图范围内处于工程 / 验收阶段的点位数量（与下方 pipeline 同口径）`
      : def.hint;
    const number = (
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
        <Value value={value} />
        <span style={{ fontSize: 12, color: token.colorTextTertiary }}>{def.unit}</span>
        {def.key === 'newLeads' && kpis.conversion !== null ? (
          <span style={{ fontSize: 11, color: token.colorTextSecondary, marginLeft: 4 }}>
            转化 {kpis.conversion}%
          </span>
        ) : null}
      </div>
    );
    const shell: React.CSSProperties = {
      display: 'block',
      width: '100%',
      textAlign: 'left',
      background: token.colorBgContainer,
      border: `1px solid ${token.colorBorderSecondary}`,
      borderRadius: 12,
      padding: '12px 14px',
      cursor: value === null ? 'default' : 'pointer',
      minWidth: 0,
      color: token.colorText,
    };
    const head = (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: token.colorTextSecondary, fontSize: 12 }}>
        <span style={{ color: token.colorPrimary, fontSize: 15 }}>{def.icon}</span>
        <span style={{ whiteSpace: 'nowrap' }}>{def.label}</span>
        {value === null ? <Text type="secondary" style={{ fontSize: 11 }}>暂无权限/未就绪</Text> : null}
      </div>
    );

    if (def.key === 'todo') {
      return (
        <Dropdown menu={todoMenu} trigger={['click']} disabled={value === null}>
          <button type="button" style={shell} title={hint}>
            {head}
            {number}
          </button>
        </Dropdown>
      );
    }
    if (def.key === 'delivering') {
      return (
        <Dropdown menu={deliveringMenu} trigger={['click']} disabled={value === null}>
          <button type="button" style={shell} title={hint}>
            {head}
            {number}
          </button>
        </Dropdown>
      );
    }
    /**
     * 在跟客户：不跳走，直接滚到地图、清掉阶段筛选，并把当前视图的全部客户框进视野。
     * KPI 与地图是同一份数据，跳到客户页反而让人对不上「到底哪些在地图上」。
     */
    if (def.key === 'following') {
      return (
        <button
          type="button"
          style={shell}
          title={hint}
          disabled={value === null}
          onClick={onShowCustomers}
        >
          {head}
          {number}
        </button>
      );
    }
    const target = def.key === 'toQuote'
      ? '/quote?status=issued'
      : def.key === 'newLeads'
        ? monthStart && today
          ? `/order?createdFrom=${monthStart}&createdTo=${today}`
          : '/order'
        : monthStart && today
          ? `/quote?status=accepted&from=${monthStart}&to=${today}`
          : '/quote';
    return (
      <button
        type="button"
        style={shell}
        title={hint}
        disabled={value === null}
        onClick={() => navigate(target)}
      >
        {head}
        {number}
      </button>
    );
  };

  return (
    <div className="warroom-kpi">
      {CARDS.map((def) => (
        <div key={def.key} style={{ minWidth: 0 }}>
          {body(def)}
        </div>
      ))}
    </div>
  );
}
