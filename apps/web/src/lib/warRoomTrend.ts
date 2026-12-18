import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

/**
 * 近 7 / 30 天趋势（1.7.13）。
 *
 * 后端目前没有「按天聚合」的接口，这一版也不改后端，所以用两个**现有**列表接口
 * （订单 / 报价，都支持 from/to 日期筛选）取明细、在前端按天分桶：
 *   - 客资：订单（OrderRequest）按更新日计数 —— 门店把「接单」就当客资入池
 *   - 报价：报价单按更新日计数
 *   - 签约：报价单里 status=accepted 的按更新日计数
 * 口径写清楚是因为它不等于「新建日」：列表接口的 from/to 筛的就是 updatedAt。
 *
 * 取数上限：订单 3 页 × 100、报价 3 页 × 100。超过上限时把 `truncated` 置为 true，
 * 界面标注「按最近 N 条样本」—— 悄悄少算几条比显示「样本不足」更糟。
 */

export interface TrendPoint {
  /** YYYY-MM-DD（Asia/Shanghai） */
  date: string;
  leads: number;
  quotes: number;
  deals: number;
}

export interface TrendState {
  points: TrendPoint[];
  truncated: boolean;
  loading: boolean;
  error: string | null;
}

const DAY_MS = 86_400_000;

/** 把 ISO 时间换算成东八区日期（列表接口的日期口径也是东八区） */
function shanghaiDay(iso: string): string | null {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return null;
  return new Date(t + 8 * 3600_000).toISOString().slice(0, 10);
}

function daysBefore(day: string, offset: number): string {
  const t = Date.parse(`${day}T00:00:00Z`);
  return new Date(t - offset * DAY_MS).toISOString().slice(0, 10);
}

interface OrderRow { updatedAt?: string; createdAt?: string }
interface QuoteRow { updatedAt?: string; createdAt?: string; status?: string }

async function fetchOrders(from: string, to: string): Promise<{ rows: OrderRow[]; total: number }> {
  const rows: OrderRow[] = [];
  let total = 0;
  for (let page = 1; page <= 3; page += 1) {
    const q = new URLSearchParams({ from, to, page: String(page), pageSize: '100' });
    const res = await api<{ items: OrderRow[]; total: number }>(`/api/orders?${q.toString()}`);
    total = res.total ?? rows.length;
    rows.push(...(res.items ?? []));
    if ((res.items ?? []).length < 100) break;
  }
  return { rows, total };
}

async function fetchQuotes(from: string, to: string): Promise<{ rows: QuoteRow[]; total: number }> {
  const rows: QuoteRow[] = [];
  let total = 0;
  let cursor: string | null = null;
  for (let page = 0; page < 3; page += 1) {
    const q = new URLSearchParams({ from, to, limit: '100' });
    if (cursor) q.set('cursor', cursor);
    const res = await api<{ rows: QuoteRow[]; total: number; nextCursor: string | null }>(`/api/quotes?${q.toString()}`);
    total = res.total ?? rows.length;
    rows.push(...(res.rows ?? []));
    cursor = res.nextCursor ?? null;
    if (!cursor || (res.rows ?? []).length < 100) break;
  }
  return { rows, total };
}

/** 按天分桶；空白天也保留 0，折线才不会把「没有数据」误画成「有数据」 */
export function bucketTrend(rows: { orders: OrderRow[]; quotes: QuoteRow[] }, today: string, days: number): TrendPoint[] {
  const byDay = new Map<string, TrendPoint>();
  for (let i = days - 1; i >= 0; i -= 1) {
    const date = daysBefore(today, i);
    byDay.set(date, { date, leads: 0, quotes: 0, deals: 0 });
  }
  for (const row of rows.orders) {
    const day = shanghaiDay(row.updatedAt ?? row.createdAt ?? '');
    const hit = day ? byDay.get(day) : null;
    if (hit) hit.leads += 1;
  }
  for (const row of rows.quotes) {
    const day = shanghaiDay(row.updatedAt ?? row.createdAt ?? '');
    const hit = day ? byDay.get(day) : null;
    if (!hit) continue;
    hit.quotes += 1;
    if (row.status === 'accepted') hit.deals += 1;
  }
  return [...byDay.values()];
}

export function useWarRoomTrend(days: 7 | 30, today: string | null, enabled: boolean): TrendState & { reload: () => void } {
  const [state, setState] = useState<TrendState>({ points: [], truncated: false, loading: false, error: null });
  const alive = useRef(true);
  const seq = useRef(0);

  const reload = useCallback((): void => {
    if (!today || !enabled) {
      setState({ points: [], truncated: false, loading: false, error: null });
      return;
    }
    const mySeq = ++seq.current;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    const from = daysBefore(today, days - 1);
    Promise.all([fetchOrders(from, today), fetchQuotes(from, today)])
      .then(([orders, quotes]) => {
        if (!alive.current || mySeq !== seq.current) return;
        setState({
          points: bucketTrend({ orders: orders.rows, quotes: quotes.rows }, today, days),
          truncated: orders.total > orders.rows.length || quotes.total > quotes.rows.length,
          loading: false,
          error: null,
        });
      })
      .catch((e: Error) => {
        if (!alive.current || mySeq !== seq.current) return;
        setState({ points: [], truncated: false, loading: false, error: e.message || '趋势数据加载失败' });
      });
  }, [days, today, enabled]);

  useEffect(() => {
    alive.current = true;
    reload();
    return () => {
      alive.current = false;
    };
  }, [reload]);

  return { ...state, reload };
}
