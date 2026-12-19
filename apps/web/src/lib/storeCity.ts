import { api } from './api';
import { CITY_PRESETS, cityByAdcode, type CityPreset } from './mapProviders';

/**
 * 门店城市的服务端读写与本地缓存（1.7.16）。
 *
 * 事实源在租户档案（`GET/PUT/DELETE /api/map/city`）：
 * 换一台干净设备、换浏览器、重新登录、重启 API 之后，地图仍以同一座城市为中心。
 * localStorage **只做两件事**：
 *   1. 首屏缓存 —— 接口还没返回时先按上次的城市起图，不闪一下全国视图；
 *   2. 兜底 —— 接口不可达（离网 / 接口故障）时仍能按上次的城市显示，并明确提示。
 * 接口成功返回「未设置」时会**清掉缓存**，不让另一台设备上已清空的城市在本机复活。
 */

export interface StoreCityRecord {
  adcode: string;
  name: string;
  longitude: number;
  latitude: number;
  updatedAt: string | null;
}

const CACHE_PREFIX = 'warroom.store-city.v2';
/** 1.7.13 的旧缓存只存了城市 key，读一次做平滑迁移 */
const LEGACY_PREFIX = 'warroom.store-city.v1';

function isValid(record: StoreCityRecord | null | undefined): record is StoreCityRecord {
  return Boolean(
    record
    && typeof record.adcode === 'string'
    && /^\d{6}$/.test(record.adcode)
    && Number.isFinite(record.longitude)
    && Number.isFinite(record.latitude)
    && Math.abs(record.latitude) <= 90
    && Math.abs(record.longitude) <= 180,
  );
}

/** 服务端记录 → 城市预设；城市清单里没有的 adcode 用记录本身兜底（部署方换过清单也不丢中心点） */
export function cityFromRecord(record: StoreCityRecord | null): CityPreset | null {
  if (!record) return null;
  return cityByAdcode(record.adcode) ?? {
    key: `adcode:${record.adcode}`,
    name: record.name || record.adcode,
    adcode: record.adcode,
    lng: record.longitude,
    lat: record.latitude,
  };
}

/** 读服务端门店城市；未设置返回 null（不把「没设置」当成错误） */
export async function fetchTenantCity(): Promise<StoreCityRecord | null> {
  const res = await api<{ city: StoreCityRecord | null }>('/api/map/city');
  const city = res?.city ?? null;
  if (!isValid(city)) return null;
  return {
    adcode: city.adcode,
    name: city.name ?? '',
    longitude: city.longitude,
    latitude: city.latitude,
    updatedAt: city.updatedAt ?? null,
  };
}

/** 写服务端门店城市：一个租户只保留一座，重复写即覆盖 */
export async function saveTenantCity(city: CityPreset): Promise<StoreCityRecord | null> {
  const res = await api<{ city: StoreCityRecord | null }>('/api/map/city', {
    method: 'PUT',
    body: JSON.stringify({ adcode: city.adcode, name: city.name, longitude: city.lng, latitude: city.lat }),
  });
  const saved = res?.city ?? null;
  return isValid(saved) ? saved : null;
}

/** 清空服务端门店城市：地图回全国视图（含台湾省） */
export async function clearTenantCity(): Promise<void> {
  await api('/api/map/city', { method: 'DELETE' });
}

/** 首屏缓存：接口返回前先用它起图 */
export function readCachedCity(tenantId: string): StoreCityRecord | null {
  try {
    const raw = localStorage.getItem(`${CACHE_PREFIX}:${tenantId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as StoreCityRecord;
      if (isValid(parsed)) return parsed;
    }
    const legacyKey = localStorage.getItem(`${LEGACY_PREFIX}:${tenantId}`);
    const preset = legacyKey ? CITY_PRESETS.find((c) => c.key === legacyKey) ?? null : null;
    if (!preset) return null;
    return {
      adcode: preset.adcode,
      name: preset.name,
      longitude: preset.lng,
      latitude: preset.lat,
      updatedAt: null,
    };
  } catch {
    return null;
  }
}

export function writeCachedCity(tenantId: string, record: StoreCityRecord | null): void {
  try {
    const key = `${CACHE_PREFIX}:${tenantId}`;
    if (record) localStorage.setItem(key, JSON.stringify(record));
    else localStorage.removeItem(key);
    // 旧 key 已经迁移过（或已被清空），不再保留，避免两份缓存互相打架
    localStorage.removeItem(`${LEGACY_PREFIX}:${tenantId}`);
  } catch {
    // 隐私模式 / 存储被禁用：缓存失败不影响服务端这一份事实源
  }
}
