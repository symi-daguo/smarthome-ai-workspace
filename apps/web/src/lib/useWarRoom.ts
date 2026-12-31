import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { fetchMapCustomers, stageOf, type MapCustomer, type MapCustomersResponse } from './customerMap';
import { DEMO_MAP_CUSTOMERS } from '../data/warRoomDemo';
import { cityByKey, inferStoreCity, type CityPreset, distanceKm } from './mapProviders';
import { fetchCityBoundary, type GeoCollection } from './cityGeo';
import { coverageRadiusKm } from './geoPolygons';
import {
  cityFromRecord,
  clearTenantCity,
  fetchTenantCity,
  readCachedCity,
  saveTenantCity,
  writeCachedCity,
  type StoreCityRecord,
} from './storeCity';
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
 * 门店城市（1.7.16 改为服务端持久化）。
 *
 * 事实源是租户档案（`/api/map/city`）：换干净浏览器、重新登录、重启 API 后，
 * 同一租户的地图仍以同一座城市为中心。localStorage 只做首屏缓存与接口不可达兜底。
 * 没有设置过城市时地图回全国视图，不按客户分布自动把视口带走；
 * 推断出来的城市只作为「建议门店城市」展示。
 */
export function useStoreCity(
  tenantId: string | null | undefined,
  items: MapCustomer[] | null,
): {
  city: CityPreset | null;
  setCity: (key: string | null) => void;
  /** 已保存的门店城市 key；null = 未设置，地图回全国视图 */
  savedKey: string | null;
  /** 把当前推断出来的城市记为门店城市 */
  saveCity: () => void;
  suggested: CityPreset | null;
  /** 正在读服务端城市（首屏展示缓存，不阻塞地图） */
  loading: boolean;
  /** 正在保存城市（按钮 loading 用） */
  saving: boolean;
  /** 读/写失败的原因：读失败时界面提示「按缓存显示」，写失败时退回原值 */
  error: string | null;
} {
  const [record, setRecord] = useState<StoreCityRecord | null>(null);
  const [suggested, setSuggested] = useState<CityPreset | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!tenantId) {
      setRecord(null);
      setSuggested(null);
      setLoading(false);
      setError(null);
      return undefined;
    }
    // 先用本机缓存起图，再以服务端返回为准（服务端说「没有」就清缓存）
    const cached = readCachedCity(tenantId);
    setRecord(cached);
    setLoading(true);
    let alive = true;
    fetchTenantCity()
      .then((server) => {
        if (!alive) return;
        setRecord(server);
        writeCachedCity(tenantId, server);
        setError(null);
      })
      .catch((e) => {
        if (!alive) return;
        // 接口不可达不等于「没有门店城市」：保留缓存并明确提示
        setError(cached ? '门店城市这次没从服务端取到，先按本机缓存显示' : (e instanceof Error ? e.message : '门店城市没取到'));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [tenantId]);

  useEffect(() => {
    setSuggested(items && items.length > 0 ? inferStoreCity(items) : null);
  }, [items]);

  const city = useMemo(() => cityFromRecord(record), [record]);
  const savedKey = city?.key ?? null;

  /**
   * 写城市：先乐观更新界面，再落服务端。
   * 失败必须退回上一份记录 —— 否则下拉写着杭州、地图却在上海，
   * 而且下次刷新又变回杭州，用户无法判断哪一次生效了。
   */
  const commit = useCallback(async (next: CityPreset | null): Promise<void> => {
    if (!tenantId) return;
    const prev = record;
    const optimistic: StoreCityRecord | null = next
      ? { adcode: next.adcode, name: next.name, longitude: next.lng, latitude: next.lat, updatedAt: prev?.updatedAt ?? null }
      : null;
    setRecord(optimistic);
    writeCachedCity(tenantId, optimistic);
    setSaving(true);
    setError(null);
    try {
      if (next) {
        const saved = await saveTenantCity(next);
        if (saved) {
          setRecord(saved);
          writeCachedCity(tenantId, saved);
        }
      } else {
        await clearTenantCity();
      }
    } catch (e) {
      setRecord(prev);
      writeCachedCity(tenantId, prev);
      setError(e instanceof Error ? e.message : '门店城市没保存成功');
    } finally {
      setSaving(false);
    }
  }, [tenantId, record]);

  const setCity = useCallback((key: string | null): void => {
    if (!key) {
      void commit(null);
      return;
    }
    const preset = cityByKey(key);
    if (preset) void commit(preset);
  }, [commit]);

  /** 把推断出来的城市显式保存为门店城市，并立刻切到该城市 */
  const saveCity = useCallback((): void => {
    if (suggested) void commit(suggested);
  }, [commit, suggested]);

  return { city, setCity, savedKey, saveCity, suggested, loading, saving, error };
}

/**
 * 城市覆盖范围内的客户（city 为 null 时返回全部）。
 *
 * 半径默认沿用旧的 60km；1.8.2 起由 `useCityBoundary` 算出的**市域覆盖半径**传入
 * （以城市中心为圆心、覆盖整个城市轮廓的最大距离），远郊客户不会再被固定 60km 挡在外面。
 */
export function customersInCity(items: MapCustomer[], city: CityPreset | null, radiusKm = 60): MapCustomer[] {
  if (!city) return items;
  const r = Number.isFinite(radiusKm) && radiusKm > 0 ? radiusKm : 60;
  return items.filter((it) => distanceKm(it.longitude, it.latitude, city.lng, city.lat) <= r);
}

/**
 * 门店城市的轮廓与覆盖半径（1.8.2，从 MapCard 提升到首页层）。
 *
 * 两处都要用同一份轮廓：地图画轮廓/覆盖圈，首页按覆盖半径筛本城客户。
 * 在 MapCard 里各取一次会出现「地图画了一个圈、客户却按另一个半径筛」的口径不一致。
 */
export function useCityBoundary(city: CityPreset | null): {
  boundary: GeoCollection | null;
  boundaryNote: string | null;
  coverageKm: number;
} {
  const [boundary, setBoundary] = useState<GeoCollection | null>(null);
  const [boundaryNote, setBoundaryNote] = useState<string | null>(null);
  const adcode = city?.adcode ?? null;
  useEffect(() => {
    if (!adcode || !city) {
      setBoundary(null);
      setBoundaryNote(null);
      return undefined;
    }
    let alive = true;
    fetchCityBoundary(adcode).then((res) => {
      if (!alive) return;
      if (res.boundary) {
        setBoundary(res.boundary);
        setBoundaryNote(null);
      } else {
        setBoundary(null);
        setBoundaryNote(res.reason || '该城市暂无轮廓数据');
      }
    });
    return () => {
      alive = false;
    };
  }, [adcode]); // eslint-disable-line react-hooks/exhaustive-deps

  const coverageKm = useMemo(() => coverageRadiusKm(city ?? { lng: 0, lat: 0 }, boundary), [city, boundary]);
  return { boundary, boundaryNote, coverageKm };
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
  /**
   * 当前视图范围内的客户（城市视图 = 本城，全国视图 = 全部）。
   * 「交付中」按它计数，保证与下方 pipeline 同口径；其他 KPI 仍是全店口径，
   * 两个口径在卡片说明里写清楚，避免「KPI 3 单、pipeline 2 位」这种对不上。
   */
  scopeItems?: MapCustomer[] | null,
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
    const scope = scopeItems ?? mapData?.items ?? null;
    const delivering = scope
      ? scope.filter((it) => {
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
  }, [summary, mapData, following, signed, newLeads, scopeItems]);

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
