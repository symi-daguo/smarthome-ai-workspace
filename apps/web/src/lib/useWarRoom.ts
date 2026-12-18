import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { fetchMapCustomers, stageOf, type MapCustomer, type MapCustomersResponse } from './customerMap';
import { DEMO_MAP_CUSTOMERS } from '../data/warRoomDemo';
import { CITY_PRESETS, inferStoreCity, readStoreCity, writeStoreCity, type CityPreset, distanceKm } from './mapProviders';
import type { JourneyStageKey } from './journey';

/**
 * 门店作战台的数据装配（1.7.13）。
 *
 * 三块数据分开取、分开失败：
 *   1. `/api/dashboard/summary` —— KPI 的待办/待报价（Dashboard 已在用，这里只读结果）
 *   2. `/api/map/customers` —— 有坐标的房屋（本文件）
 *   3. 客户总数 / 本月签约 —— 两个列表接口的 total（权限不足就整卡不显示，不编 0）
 * 任何一块失败都不该把首页打空，所以各自维护 loading / error。
 */

/** 客户地图的取数：失败不静默造数据，只有用户主动点「示例数据」才用示例 */
export function useCustomerMap(): {
  data: MapCustomersResponse | null;
  loading: boolean;
  error: string | null;
  demo: boolean;
  reload: () => void;
  loadDemo: () => void;
} {
  const [data, setData] = useState<MapCustomersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [demo, setDemo] = useState(false);
  const inFlight = useRef(false);
  const alive = useRef(true);

  const load = useCallback(async (): Promise<void> => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const res = await fetchMapCustomers();
      if (!alive.current) return;
      setData(res);
      setDemo(false);
      setError(null);
    } catch (e) {
      if (!alive.current) return;
      setError((e as Error).message || '客户地图数据加载失败');
    } finally {
      inFlight.current = false;
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  /** 示例数据：调用方按钮上必须写明「示例」，不能伪装成真实数据 */
  const loadDemo = useCallback((): void => {
    setData(DEMO_MAP_CUSTOMERS);
    setDemo(true);
    setError(null);
    setLoading(false);
  }, []);

  return { data, loading, error, demo, reload: () => void load(), loadDemo };
}

/**
 * 门店城市。
 *
 * 默认值不写死「杭州」：先读该租户保存过的城市，没有就从本店已定位客户里取众数。
 * 保存也按 tenantId 隔离 —— 换租户不会沿用上一家门店的城市。
 * 后端租户档案目前没有地址/坐标字段（Tenant 模型无此列），
 * 所以这里先落在本机工作台配置里；等租户档案补上坐标，改成读档案即可。
 */
export function useStoreCity(
  tenantId: string | null | undefined,
  items: MapCustomer[] | null,
): {
  city: CityPreset | null;
  setCity: (key: string | null) => void;
  /** 已保存的门店城市 key；null = 当前城市只是按客户分布推断的默认值 */
  savedKey: string | null;
  /** 把当前推断出来的城市记为门店城市 */
  saveCity: () => void;
  suggested: CityPreset | null;
} {
  const [cityKey, setCityKey] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const [suggested, setSuggested] = useState<CityPreset | null>(null);

  useEffect(() => {
    if (!tenantId) {
      setCityKey(null);
      setSavedKey(null);
      setSuggested(null);
      return;
    }
    const stored = readStoreCity(tenantId)?.key ?? null;
    setCityKey(stored);
    setSavedKey(stored);
  }, [tenantId]);

  useEffect(() => {
    if (!items || items.length === 0) {
      setSuggested(null);
      return;
    }
    setSuggested(inferStoreCity(items));
  }, [items]);

  /**
   * 只有**显式保存过**的城市才作为当前城市。
   *
   * 首屏默认是国家视图（含台湾）—— 这是需求里写死的口径；
   * 按客户分布推断出来的城市只作为「建议」展示（见 suggested），
   * 不自动把视口带走，否则用户永远看不到中国全图。
   */
  const city = useMemo(
    () => (cityKey ? CITY_PRESETS.find((c) => c.key === cityKey) ?? null : null),
    [cityKey],
  );

  const setCity = useCallback(
    (key: string | null): void => {
      setCityKey(key);
      setSavedKey(key);
      if (tenantId) writeStoreCity(tenantId, key);
    },
    [tenantId],
  );

  /** 把推断出来的城市显式保存为门店城市，并立刻切到该城市 */
  const saveCity = useCallback((): void => {
    if (!suggested) return;
    setCityKey(suggested.key);
    setSavedKey(suggested.key);
    if (tenantId) writeStoreCity(tenantId, suggested.key);
  }, [suggested, tenantId]);

  return { city, setCity, savedKey, saveCity, suggested };
}

/** 城市半径内的客户（selected 城市为 null 时返回全部） */
export function customersInCity(items: MapCustomer[], city: CityPreset | null): MapCustomer[] {
  if (!city) return items;
  return items.filter((it) => distanceKm(it.longitude, it.latitude, city.lng, city.lat) <= 60);
}

export interface WarRoomKpis {
  /** 今日待办：待跟进线索 + 待确认报价 + 失败/中断任务 */
  todo: number | null;
  /** 在跟客户：客户总数（列表接口 total，与客户页同口径） */
  following: number | null;
  /** 待报价：pending.quotes */
  toQuote: number | null;
  /** 本月签约：本月 accepted 的报价单数 */
  signedThisMonth: number | null;
  /** 交付中：地图数据里处于工程/验收阶段的项目数 */
  delivering: number | null;
  /** 本月新增客资：本月**创建**的接单记录数（按 createdAt；改单不算新客资） */
  newLeads: number | null;
  /** 转化率（%）：本月签约 ÷ 本月新增客资；客资为 0 或不可见时为 null */
  conversion: number | null;
}

interface PendingShape {
  pending: { leads: number | null; quotes: number | null; tasks: number | null };
  today: string;
}

/**
 * 五个 KPI。
 *
 * 全部落在**已有接口**上：
 * - 待办 / 待报价 ← `/api/dashboard/summary`（与待处理事项同一条查询）
 * - 在跟客户 ← `/api/customers?limit=1` 的 total
 * - 本月签约 ← `/api/quotes?status=accepted&from=<月初>&to=<今天>&limit=1` 的 total
 * - 交付中 ← 地图数据里 stage 为工程/验收的条目数
 * 没有权限或接口未就绪时返回 null，卡片显示「—」并说明原因，**不显示 0**：
 * 0 会被读成「今天一单都没有」，与「看不到」是两件事。
 */
export function useWarRoomKpis(
  summary: PendingShape | null,
  mapData: MapCustomersResponse | null,
  granted: Set<string>,
): { kpis: WarRoomKpis; loading: boolean } {
  const [following, setFollowing] = useState<number | null>(null);
  const [signed, setSigned] = useState<number | null>(null);
  const [newLeads, setNewLeads] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  const canCustomers = granted.has('order:read');
  const canQuotes = granted.has('quote:read');
  const today = summary?.today ?? null;
  const monthStart = today ? `${today.slice(0, 8)}01` : null;

  useEffect(() => {
    let alive = true;
    if (!canCustomers) {
      setFollowing(null);
      return () => {
        alive = false;
      };
    }
    setLoading(true);
    api<{ total: number }>('/api/customers?limit=1')
      .then((r) => {
        if (alive) setFollowing(Number.isFinite(r.total) ? r.total : null);
      })
      .catch(() => {
        if (alive) setFollowing(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [canCustomers]);

  useEffect(() => {
    let alive = true;
    if (!canQuotes || !monthStart || !today) {
      setSigned(null);
      return () => {
        alive = false;
      };
    }
    const q = new URLSearchParams({ status: 'accepted', from: monthStart, to: today, limit: '1' });
    api<{ total: number }>(`/api/quotes?${q.toString()}`)
      .then((r) => {
        if (alive) setSigned(Number.isFinite(r.total) ? r.total : null);
      })
      .catch(() => {
        if (alive) setSigned(null);
      });
    return () => {
      alive = false;
    };
  }, [canQuotes, monthStart, today]);

  useEffect(() => {
    let alive = true;
    if (!canCustomers || !monthStart || !today) {
      setNewLeads(null);
      return () => {
        alive = false;
      };
    }
    const q = new URLSearchParams({ createdFrom: monthStart, createdTo: today, page: '1', pageSize: '1' });
    api<{ total: number }>(`/api/orders?${q.toString()}`)
      .then((r) => {
        if (alive) setNewLeads(Number.isFinite(r.total) ? r.total : null);
      })
      .catch(() => {
        if (alive) setNewLeads(null);
      });
    return () => {
      alive = false;
    };
  }, [canCustomers, monthStart, today]);

  const kpis = useMemo<WarRoomKpis>(() => {
    const p = summary?.pending;
    const todoParts = [p?.leads, p?.quotes, p?.tasks].filter((n): n is number => typeof n === 'number');
    const delivering = mapData
      ? mapData.items.filter((it) => {
        const stage = stageOf(it);
        return stage === 'engineering' || stage === 'acceptance';
      }).length
      : null;
    return {
      todo: todoParts.length ? todoParts.reduce((a, b) => a + b, 0) : null,
      following,
      toQuote: p?.quotes ?? null,
      signedThisMonth: signed,
      delivering,
      newLeads,
      conversion: newLeads && newLeads > 0 && signed !== null ? Math.round((signed / newLeads) * 100) : null,
    };
  }, [summary, mapData, following, signed, newLeads]);

  return { kpis, loading };
}

/** 8 段各自的客户数（用于 pipeline 与筛选） */
export function countsByStage(items: MapCustomer[]): Record<JourneyStageKey, number> {
  const base: Record<JourneyStageKey, number> = {
    intake: 0, invite: 0, visit: 0, design: 0, deal: 0, engineering: 0, acceptance: 0, aftercare: 0,
  };
  for (const it of items) base[stageOf(it)] += 1;
  return base;
}
