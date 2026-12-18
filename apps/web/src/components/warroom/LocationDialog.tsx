import { AimOutlined, EnvironmentOutlined } from '@ant-design/icons';
import {
  Alert,
  App as AntApp,
  Button,
  Input,
  Modal,
  Select,
  Tag,
  Tooltip,
  Typography,
  theme as antdTheme,
} from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../../lib/api';
import type { MapCustomer } from '../../lib/customerMap';

const { Text } = Typography;
const { useToken } = antdTheme;

/** 客户目录里的一套房（只需展示与定位的字段） */
interface HouseBrief {
  id: string;
  community: string;
  area: string;
  houseType: string;
}

interface CustomerBrief {
  id: string;
  name: string;
  phone: string;
  city: string;
  community: string;
  houses: HouseBrief[];
}

/** 输入坐标系；与后端 `COORDINATE_SYSTEMS` 同一口径，落库前统一换成 WGS84 */
const COORD_SYSTEMS = [
  { value: 'WGS84', label: 'WGS84（GPS 原始坐标）' },
  { value: 'GCJ02', label: 'GCJ-02（国内地图偏移坐标）' },
  { value: 'BD09', label: 'BD-09（BD-09 坐标系）' },
] as const;

type CoordSystem = (typeof COORD_SYSTEMS)[number]['value'];

export interface LocationPoint {
  longitude: number;
  latitude: number;
}

interface LocationDialogProps {
  open: boolean;
  onClose: () => void;
  /** 保存成功后回调：上层据此重新拉地图数据，标记立即更新 */
  onSaved: () => void;
  /** 全部已定位的房屋（不受城市 / 阶段筛选影响），用于标「已定位」并预填坐标 */
  located: MapCustomer[];
  /** 地图上点选回来的坐标；变化时回填输入框 */
  picked: LocationPoint | null;
  /** 请求进入「在地图上点选」模式；不传则不显示该按钮 */
  onRequestPick?: () => void;
}

/**
 * 补坐标（1.7.13）。
 *
 * 为什么要有它：地图只画**有坐标**的房屋，而 1.7.13 之前没有任何界面能写坐标 ——
 * 空态里写「可在客户详情里补上」等于指了一个不存在的地方。
 * 这里把入口补上：选客户 → 选房屋 → 地图点选或手填经纬度 → 保存后刷新标记。
 *
 * 坐标系：输入框按所选坐标系提交，服务端统一换算成 WGS84 落库；
 * 界面不自己做换算，避免「前端换一次、后端再换一次」的双重偏移。
 */
export function LocationDialog({
  open,
  onClose,
  onSaved,
  located,
  picked,
  onRequestPick,
}: LocationDialogProps): ReactNode {
  const { token } = useToken();
  const { message } = AntApp.useApp();
  const [customers, setCustomers] = useState<CustomerBrief[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [keyword, setKeyword] = useState('');
  const [customerId, setCustomerId] = useState<string | null>(null);
  /** 关键字搜索后原选择可能不在结果里：留住它，已选的客户与房屋不会被清掉 */
  const [pickedCustomer, setPickedCustomer] = useState<CustomerBrief | null>(null);
  const [houseId, setHouseId] = useState<string | null>(null);
  const [system, setSystem] = useState<CoordSystem>('WGS84');
  const [lng, setLng] = useState('');
  const [lat, setLat] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const locatedByHouse = useMemo(() => {
    const map = new Map<string, MapCustomer>();
    for (const it of located) map.set(it.houseId, it);
    return map;
  }, [located]);

  /**
   * 客户目录（1.7.13 审查 S7）。
   *
   * 以前固定拉前 100 位客户再做本地过滤：第 101 位之后的客户在弹窗里根本选不到，
   * 界面也没有任何提示。现在关键字直接交给服务端（`q` 同时匹配姓名 / 手机号 / 小区），
   * 每次都取「匹配结果的前 100 条」，并在结果可能被截断时明确写出来。
   */
  const seqRef = useRef(0);
  const loadCustomers = useCallback(async (kw: string): Promise<void> => {
    const seq = seqRef.current + 1;
    seqRef.current = seq;
    setLoading(true);
    setLoadError(null);
    try {
      const qs = new URLSearchParams({ limit: '100' });
      const term = kw.trim();
      if (term) qs.set('q', term);
      const res = await api<{ items: CustomerBrief[] }>(`/api/customers?${qs.toString()}`);
      // 只接受最后一次请求的结果：快速输入时先发的请求可能后到
      if (seq !== seqRef.current) return;
      setCustomers(Array.isArray(res?.items) ? res.items : []);
    } catch (e) {
      if (seq !== seqRef.current) return;
      setLoadError(e instanceof Error ? e.message : '客户目录没取到');
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, []);

  // 每次打开都重新拉一次：期间可能刚在客户页加过房屋；关键字变化走 300ms 防抖
  useEffect(() => {
    if (!open) return undefined;
    setSaveError(null);
    const timer = window.setTimeout(() => {
      void loadCustomers(keyword);
    }, keyword.trim() ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [open, keyword, loadCustomers]);

  // 地图点选回来的坐标直接回填，用户不用再抄一遍
  useEffect(() => {
    if (!picked) return;
    setLng(String(picked.longitude));
    setLat(String(picked.latitude));
    setSystem('WGS84');
  }, [picked]);

  const customer = useMemo(
    () => customers.find((c) => c.id === customerId)
      ?? (pickedCustomer && pickedCustomer.id === customerId ? pickedCustomer : null),
    [customers, customerId, pickedCustomer],
  );
  /** 结果可能被截断：明确写出来，别让用户以为「客户就这么多」 */
  const reachedLimit = customers.length >= 100;

  const onPickHouse = useCallback((id: string): void => {
    setHouseId(id);
    setSaveError(null);
    // 已有坐标时预填，改成「微调」而不是「从零填」
    const known = locatedByHouse.get(id);
    if (known) {
      setLng(String(known.longitude));
      setLat(String(known.latitude));
      setSystem('WGS84');
    }
  }, [locatedByHouse]);

  const submit = useCallback(async (): Promise<void> => {
    setSaveError(null);
    if (!customerId) {
      setSaveError('先选一位客户');
      return;
    }
    if (!houseId) {
      setSaveError('再选一套房屋');
      return;
    }
    const longitude = Number(lng);
    const latitude = Number(lat);
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || lng.trim() === '' || lat.trim() === '') {
      setSaveError('经度与纬度都要填数字');
      return;
    }
    if (Math.abs(longitude) > 180 || Math.abs(latitude) > 90) {
      setSaveError('经度范围 -180 ~ 180，纬度范围 -90 ~ 90');
      return;
    }
    setSaving(true);
    try {
      await api(`/api/customers/${customerId}/houses/${houseId}/location`, {
        method: 'PUT',
        body: JSON.stringify({ longitude, latitude, coordinateSystem: system }),
      });
      message.success('坐标已保存，地图已刷新');
      onSaved();
      onClose();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  }, [customerId, houseId, lng, lat, system, message, onSaved, onClose]);

  const known = houseId ? locatedByHouse.get(houseId) ?? null : null;

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title="补房屋坐标"
      width={520}
      destroyOnHidden={false}
      footer={(
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" loading={saving} onClick={() => void submit()}>保存坐标</Button>
        </div>
      )}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Text type="secondary" style={{ fontSize: 12 }}>
          给客户的房屋标一个位置，之后它会出现在客户地图上。可先在地图上点选，也可以直接填经纬度。
        </Text>

        {loadError ? (
          <Alert
            type="warning"
            showIcon
            title="客户目录没取到"
            description={loadError}
            action={<Button size="small" onClick={() => void loadCustomers(keyword)}>重试</Button>}
          />
        ) : null}

        <div>
          <Text style={{ fontSize: 12, color: token.colorTextSecondary }}>客户</Text>
          <Input
            allowClear
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="按姓名 / 手机号 / 小区筛选"
            aria-label="筛选客户"
            style={{ marginTop: 4, marginBottom: 6 }}
          />
          <Select
            showSearch
            value={customerId ?? undefined}
            onChange={(v) => {
              const found = customers.find((c) => c.id === v) ?? null;
              setPickedCustomer(found);
              setCustomerId(v);
              setHouseId(null);
              setSaveError(null);
            }}
            loading={loading}
            placeholder={loading ? '正在读取客户目录…' : '选择客户'}
            aria-label="选择客户"
            style={{ width: '100%' }}
            filterOption={false}
            options={customers.map((c) => ({
              value: c.id,
              label: `${c.name}${c.phone ? ` · ${c.phone}` : ''}${c.community ? ` · ${c.community}` : ''}`,
            }))}
            notFoundContent={loading ? '读取中…' : '没有匹配的客户'}
          />
          {reachedLimit ? (
            <Text type="secondary" style={{ fontSize: 11 }}>
              {keyword.trim()
                ? '匹配结果较多，只显示前 100 位；再输入几个字缩小范围。'
                : '默认显示前 100 位客户；输入姓名 / 手机号 / 小区可搜索全部。'}
            </Text>
          ) : null}
        </div>

        <div>
          <Text style={{ fontSize: 12, color: token.colorTextSecondary }}>房屋</Text>
          <Select
            value={houseId ?? undefined}
            onChange={onPickHouse}
            disabled={!customer}
            placeholder={customer ? (customer.houses.length ? '选择房屋' : '这位客户还没有房屋') : '先选客户'}
            aria-label="选择房屋"
            style={{ width: '100%', marginTop: 4 }}
            options={(customer?.houses ?? []).map((h) => ({
              value: h.id,
              label: [h.community, h.area, h.houseType].filter(Boolean).join(' · ') || `房屋 ${h.id.slice(0, 6)}`,
            }))}
          />
          {customer && customer.houses.length === 0 ? (
            <Text type="secondary" style={{ fontSize: 12 }}>
              到「客户与项目」里给这位客户加一套房屋，再回来标坐标。
            </Text>
          ) : null}
          {known ? (
            <Tag color="blue" style={{ marginTop: 6 }}>这套房屋已有坐标，保存会覆盖</Tag>
          ) : null}
        </div>

        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <Text style={{ fontSize: 12, color: token.colorTextSecondary }}>位置</Text>
            {onRequestPick ? (
              <Tooltip title="关掉这个弹窗，在地图上点一下选中位置，再回来保存">
                <Button size="small" icon={<AimOutlined />} onClick={onRequestPick}>在地图上点选</Button>
              </Tooltip>
            ) : null}
          </div>
          <div style={{ display: 'flex', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
            <Input
              value={lng}
              onChange={(e) => setLng(e.target.value)}
              placeholder="经度 -180 ~ 180"
              aria-label="经度"
              style={{ flex: '1 1 140px', minWidth: 0 }}
              prefix={<EnvironmentOutlined style={{ color: token.colorTextTertiary }} />}
            />
            <Input
              value={lat}
              onChange={(e) => setLat(e.target.value)}
              placeholder="纬度 -90 ~ 90"
              aria-label="纬度"
              style={{ flex: '1 1 140px', minWidth: 0 }}
            />
            <Select
              value={system}
              onChange={(v) => setSystem(v)}
              aria-label="坐标系"
              style={{ flex: '0 0 210px' }}
              options={COORD_SYSTEMS.map((s) => ({ value: s.value, label: s.label }))}
            />
          </div>
          <Text type="secondary" style={{ fontSize: 12 }}>
            按你填的坐标系提交，服务端统一换算成 WGS84 存库；地图读的是同一套坐标。
          </Text>
        </div>

        {saveError ? <Alert type="error" showIcon title="没能保存" description={saveError} /> : null}
      </div>
    </Modal>
  );
}
