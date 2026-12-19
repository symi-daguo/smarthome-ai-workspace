import { AimOutlined, EnvironmentOutlined } from '@ant-design/icons';
import {
  Alert,
  App as AntApp,
  Button,
  Input,
  Modal,
  Segmented,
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
  name: string;
  community: string;
  area: string;
  houseType: string;
}

/** 客户目录里的项目摘要（1.7.16 起带 customerHouseId，用来决定坐标写到哪） */
interface ProjectBrief {
  id: string;
  name: string;
  customerHouseId: string | null;
}

interface CustomerBrief {
  id: string;
  name: string;
  phone: string;
  city: string;
  community: string;
  houses: HouseBrief[];
  projects: ProjectBrief[];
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

/** 从项目工作区进入时锁定的项目 */
export interface LocationProjectTarget {
  id: string;
  name: string;
  customerId: string;
  customerName: string;
  /** 项目挂的房屋；null = 无房屋项目，坐标写项目 */
  houseId: string | null;
  houseName: string;
}

interface LocationDialogProps {
  open: boolean;
  onClose: () => void;
  /** 保存成功后回调：上层据此重新拉地图数据，标记立即更新 */
  onSaved: () => void;
  /** 全部已定位的点（房屋点 + 项目级点），用于标「已定位」并预填坐标 */
  located: MapCustomer[];
  /** 地图上点选回来的坐标；变化时回填输入框 */
  picked: LocationPoint | null;
  /** 请求进入「在地图上点选」模式；不传则不显示该按钮 */
  onRequestPick?: () => void;
  /** 锁定的项目（项目工作区入口）：隐藏客户/项目选择，直接标这个项目 */
  project?: LocationProjectTarget | null;
  /** 允许切换「房屋 / 项目」目标（看板「未定位项目」入口用） */
  allowProject?: boolean;
  /** 打开时预填的坐标（项目工作区用项目详情里的 location，避免再拉一次列表） */
  initialPoint?: LocationPoint | null;
}

/**
 * 补坐标（1.7.13，1.7.16 扩展到项目级坐标）。
 *
 * 地图只画**有坐标**的点，所以入口必须能把每条数据标上：
 * - 房屋：客户 → 房屋 → 地图点选或手填经纬度；
 * - 项目：无房屋项目可直接标项目级坐标；挂了房屋的项目坐标写在房屋上
 *   （点位按房屋落，多房屋项目每点带房屋名，不重复挂同一个项目）。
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
  project = null,
  allowProject = false,
  initialPoint = null,
}: LocationDialogProps): ReactNode {
  const { token } = useToken();
  const { message } = AntApp.useApp();
  const [customers, setCustomers] = useState<CustomerBrief[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [keyword, setKeyword] = useState('');
  const [customerId, setCustomerId] = useState<string | null>(null);
  /** 关键字搜索后原选择可能不在结果里：留住它，已选的客户与项目不会被清掉 */
  const [pickedCustomer, setPickedCustomer] = useState<CustomerBrief | null>(null);
  const [houseId, setHouseId] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [target, setTarget] = useState<'house' | 'project'>('house');
  const [system, setSystem] = useState<CoordSystem>('WGS84');
  const [lng, setLng] = useState('');
  const [lat, setLat] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const locatedByHouse = useMemo(() => {
    const map = new Map<string, MapCustomer>();
    for (const it of located) if (it.houseId) map.set(it.houseId, it);
    return map;
  }, [located]);
  const locatedByProject = useMemo(() => {
    const map = new Map<string, MapCustomer>();
    for (const it of located) if (it.projectId) map.set(it.projectId, it);
    return map;
  }, [located]);

  const pinnedHouse = useMemo<HouseBrief | null>(() => {
    if (!project?.houseId) return null;
    return { id: project.houseId, name: project.houseName, community: '', area: '', houseType: '' };
  }, [project]);

  /** 打开时按入口决定目标：锁定的项目 > 看板传入的开关 > 默认房屋 */
  useEffect(() => {
    if (!open) return;
    const nextTarget: 'house' | 'project' = project
      ? (project.houseId ? 'house' : 'project')
      // 从「项目未定位」入口进来时直接落在项目页签，用户不用再切一次
      : allowProject ? 'project' : 'house';
    setTarget(nextTarget);
    setSaveError(null);
    if (project) {
      setCustomerId(project.customerId);
      setHouseId(project.houseId);
      setProjectId(project.id);
      setPickedCustomer(null);
      if (project.houseId) {
        const known = locatedByHouse.get(project.houseId);
        if (known) {
          setLng(String(known.longitude));
          setLat(String(known.latitude));
        } else if (initialPoint) {
          setLng(String(initialPoint.longitude));
          setLat(String(initialPoint.latitude));
        }
      } else {
        const known = locatedByProject.get(project.id);
        if (known) {
          setLng(String(known.longitude));
          setLat(String(known.latitude));
        } else if (initialPoint) {
          setLng(String(initialPoint.longitude));
          setLat(String(initialPoint.latitude));
        }
      }
    } else {
      // 换成「补坐标」入口打开时清空上一次的输入，避免把上一位客户的坐标存到这一位身上
      setHouseId(null);
      setProjectId(null);
      setLng('');
      setLat('');
    }
  }, [open, project, allowProject, locatedByHouse, locatedByProject, initialPoint]);

  /**
   * 客户目录（1.7.13 审查 S7）。
   *
   * 关键字直接交给服务端（`q` 同时匹配姓名 / 手机号 / 小区），
   * 每次取「匹配结果的前 100 条」，并在结果可能被截断时明确写出来。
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
      if (seq !== seqRef.current) return;
      setCustomers(Array.isArray(res?.items) ? res.items : []);
    } catch (e) {
      if (seq !== seqRef.current) return;
      setLoadError(e instanceof Error ? e.message : '客户目录没取到');
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, []);

  // 每次打开都重新拉一次：期间可能刚在客户页加过房屋/项目；关键字变化走 300ms 防抖
  useEffect(() => {
    if (!open || project) return undefined;
    setSaveError(null);
    const timer = window.setTimeout(() => {
      void loadCustomers(keyword);
    }, keyword.trim() ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [open, keyword, loadCustomers, project]);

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
  const knownCustomer = useMemo<CustomerBrief | null>(() => {
    if (!project) return customer;
    return {
      id: project.customerId,
      name: project.customerName,
      phone: '',
      city: '',
      community: '',
      houses: project.houseId ? [pinnedHouse as HouseBrief] : [],
      projects: [{ id: project.id, name: project.name, customerHouseId: project.houseId }],
    };
  }, [customer, project, pinnedHouse]);
  const selectedProject = useMemo<ProjectBrief | null>(() => {
    if (project) return { id: project.id, name: project.name, customerHouseId: project.houseId };
    return knownCustomer?.projects.find((p) => p.id === projectId) ?? null;
  }, [project, knownCustomer, projectId]);
  /** 结果可能被截断：明确写出来，别让用户以为「客户就这么多」 */
  const reachedLimit = customers.length >= 100;

  const prefill = useCallback((point: MapCustomer | undefined): void => {
    if (!point) return;
    setLng(String(point.longitude));
    setLat(String(point.latitude));
    setSystem('WGS84');
  }, []);

  const onPickHouse = useCallback((id: string): void => {
    setHouseId(id);
    setSaveError(null);
    // 已有坐标时预填，改成「微调」而不是「从零填」
    prefill(locatedByHouse.get(id));
  }, [locatedByHouse, prefill]);

  const onPickProject = useCallback((id: string): void => {
    setProjectId(id);
    setSaveError(null);
    const found = knownCustomer?.projects.find((p) => p.id === id) ?? null;
    // 挂了房屋的项目坐标写在房屋上：同时把房屋选中，避免「选了项目却不知道写哪」
    setHouseId(found?.customerHouseId ?? null);
    prefill(found?.customerHouseId
      ? locatedByHouse.get(found.customerHouseId)
      : locatedByProject.get(id));
  }, [knownCustomer, locatedByHouse, locatedByProject, prefill]);

  /** 当前要写的目标：项目级坐标只对无房屋项目开放 */
  const effectiveTarget = project
    ? (project.houseId ? 'house' : 'project')
    : selectedProject
      ? (selectedProject.customerHouseId ? 'house' : 'project')
      : target;
  const targetHouseId = project ? project.houseId : (selectedProject?.customerHouseId ?? houseId);

  const submit = useCallback(async (): Promise<void> => {
    setSaveError(null);
    const ownerCustomerId = project?.customerId ?? customerId;
    if (!ownerCustomerId) {
      setSaveError('先选一位客户');
      return;
    }
    if (effectiveTarget === 'house' && !targetHouseId) {
      setSaveError('再选一套房屋');
      return;
    }
    if (effectiveTarget === 'project' && !selectedProject) {
      setSaveError('再选一个项目');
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
      if (effectiveTarget === 'project' && selectedProject) {
        await api(`/api/projects/${selectedProject.id}/location`, {
          method: 'PUT',
          body: JSON.stringify({ longitude, latitude, coordinateSystem: system }),
        });
        message.success('项目位置已保存，地图已刷新');
      } else {
        await api(`/api/customers/${ownerCustomerId}/houses/${targetHouseId}/location`, {
          method: 'PUT',
          body: JSON.stringify({ longitude, latitude, coordinateSystem: system }),
        });
        message.success('坐标已保存，地图已刷新');
      }
      onSaved();
      onClose();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  }, [
    project, customerId, effectiveTarget, targetHouseId, selectedProject,
    lng, lat, system, message, onSaved, onClose,
  ]);

  const known = effectiveTarget === 'house'
    ? (targetHouseId ? locatedByHouse.get(targetHouseId) ?? null : null)
    : (selectedProject ? locatedByProject.get(selectedProject.id) ?? null : null);

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={project ? '标注项目位置' : '补坐标'}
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
          {project
            ? (project.houseId
              ? `这个项目挂了房屋「${project.houseName || '未命名房屋'}」，坐标写到房屋上；保存后地图上按房屋出点。`
              : '这个项目没有挂房屋，坐标写到项目本身；保存后地图上按项目出点。')
            : '给房屋或项目标一个位置，之后它会出现在客户地图上。可先在地图上点选，也可以直接填经纬度。'}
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

        {project ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <Text style={{ fontSize: 12, color: token.colorTextSecondary }}>项目</Text>
            <Text strong style={{ fontSize: 13 }}>{project.name}</Text>
            <Text type="secondary" style={{ fontSize: 12 }}>
              客户：{project.customerName}
              {project.houseId ? ` · 房屋：${project.houseName || '未命名房屋'}` : ' · 项目级坐标'}
            </Text>
          </div>
        ) : (
          <>
            {allowProject ? (
              <Segmented
                block
                value={target}
                onChange={(v) => {
                  const next = v as 'house' | 'project';
                  setTarget(next);
                  setSaveError(null);
                  // 切到项目目标时清掉房屋选择，避免把房屋坐标当成项目坐标提交
                  if (next === 'project') setHouseId(null);
                }}
                options={[
                  { value: 'house', label: '房屋位置' },
                  { value: 'project', label: '项目位置（无房屋项目）' },
                ]}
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
                  setProjectId(null);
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

            {target === 'project' ? (
              <div>
                <Text style={{ fontSize: 12, color: token.colorTextSecondary }}>项目</Text>
                <Select
                  value={projectId ?? undefined}
                  onChange={onPickProject}
                  disabled={!customer}
                  placeholder={customer ? (customer.projects.length ? '选择项目' : '这位客户还没有项目') : '先选客户'}
                  aria-label="选择项目"
                  style={{ width: '100%', marginTop: 4 }}
                  options={(customer?.projects ?? []).map((p) => ({
                    value: p.id,
                    label: `${p.name}${p.customerHouseId ? ' · 已挂房屋' : ' · 无房屋'}`,
                  }))}
                />
                {customer && customer.projects.length === 0 ? (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    到「客户与项目」里给这位客户建一个项目，再回来标位置。
                  </Text>
                ) : null}
                {selectedProject?.customerHouseId ? (
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginTop: 6 }}
                    title="这个项目挂了房屋，坐标会写到房屋上"
                    description="点位按房屋落；保存后地图上按房屋出点，项目与房屋共用同一个位置。"
                  />
                ) : null}
              </div>
            ) : (
              <div>
                <Text style={{ fontSize: 12, color: token.colorTextSecondary }}>房屋</Text>
                <Select
                  value={targetHouseId ?? undefined}
                  onChange={onPickHouse}
                  disabled={!customer}
                  placeholder={customer ? (customer.houses.length ? '选择房屋' : '这位客户还没有房屋') : '先选客户'}
                  aria-label="选择房屋"
                  style={{ width: '100%', marginTop: 4 }}
                  options={(customer?.houses ?? []).map((h) => ({
                    value: h.id,
                    label: [h.name, h.community, h.area, h.houseType].filter(Boolean).join(' · ') || `房屋 ${h.id.slice(0, 6)}`,
                  }))}
                />
                {customer && customer.houses.length === 0 ? (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    到「客户与项目」里给这位客户加一套房屋，再回来标坐标。
                  </Text>
                ) : null}
              </div>
            )}
          </>
        )}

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

        {known ? (
          <Tag color="blue">
            {effectiveTarget === 'house' ? '这套房屋已有坐标，保存会覆盖' : '这个项目已有坐标，保存会覆盖'}
          </Tag>
        ) : null}

        {saveError ? <Alert type="error" showIcon title="没能保存" description={saveError} /> : null}
      </div>
    </Modal>
  );
}
