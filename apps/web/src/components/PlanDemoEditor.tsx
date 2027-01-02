import { App as AntApp, Button, Input, InputNumber, Modal, Select, Space, Tag, Typography, theme } from 'antd';
import { DeleteOutlined, PictureOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, fileUrl } from '../lib/api';
import { compressImage } from '../lib/compress';
import { planTheme } from '../data/planThemes';
import {
  type PlanDemoRaw,
  type PlanDemoRawZone,
  type PlanDemoView,
} from '../lib/planDemo';
import { PlanDemoStage } from './PlanInteractiveViewer';

import { FIXED_COLOR, warmOverlayAlpha } from '../theme/tokens';
const { Text } = Typography;

/** 编辑器里的模式（带本地 key，便于 React 列表稳定） */
interface EditMode {
  key: string;
  name: string;
  imageAssetId: string | null;
  brightness: number | null;
  colorTemp: number | null;
}

interface EditZone {
  key: string;
  name: string;
  rect: { x: number; y: number; w: number; h: number };
  modes: EditMode[];
}

let seq = 0;
const nextKey = (): string => `d${Date.now().toString(36)}${(seq += 1)}`;

function toEditZone(z: PlanDemoRawZone): EditZone {
  return {
    key: nextKey(),
    name: z.name,
    rect: { ...z.rect },
    modes: z.modes.map((m) => ({
      key: nextKey(),
      name: m.name,
      imageAssetId: m.imageAssetId ?? null,
      brightness: m.lighting?.brightness ?? null,
      colorTemp: m.lighting?.colorTemp ?? null,
    })),
  };
}

/** 新建区域的默认模式：先给一个带灯光参数的，门店可以改成换成图片 */
function defaultMode(name = '演示模式'): EditMode {
  return { key: nextKey(), name, imageAssetId: null, brightness: 60, colorTemp: 3000 };
}

const assetUrl = (id: string | null): string | null => (id ? fileUrl(`/api/media/assets/${id}/file`) : null);

/**
 * 门店侧「交互演示」编辑器（1.5.0）。
 *
 * 交互只做三件事：选底图、在底图上框区域、给每个区域配模式（图或灯光参数）。
 * 预览用的是分享页**同一个**演示组件（PlanDemoStage），门店看到的效果与客户一致，
 * 不会出现「编辑器里亮、分享页里不亮」这种两套渲染。
 */
export function PlanDemoEditor({
  open,
  plan,
  demo,
  onClose,
  onSaved,
}: {
  open: boolean;
  plan: { id: string; versionNo: number; style?: string; floorplanAssetId?: string | null; renderedFloorplanAssetId?: string | null; renderAssetIds?: string[] };
  demo: PlanDemoRaw | null;
  onClose: () => void;
  onSaved: (r: { versionNo: number; interactiveDemo: PlanDemoRaw | null }) => void;
}): ReactNode {
  const { message } = AntApp.useApp();
  const { token } = theme.useToken();
  const [baseImageAssetId, setBaseImageAssetId] = useState<string | null>(null);
  const [zones, setZones] = useState<EditZone[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [library, setLibrary] = useState<{ id: string; title: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [previewActive, setPreviewActive] = useState<number[]>([]);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const [draftRect, setDraftRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  // 打开时载入当前配置；关闭时保留状态，方便门店「关掉再看一眼」不用重配
  useEffect(() => {
    if (!open) return;
    setBaseImageAssetId(demo?.baseImageAssetId ?? null);
    setZones((demo?.zones ?? []).map(toEditZone));
    setSelected(null);
    setPreviewActive([]);
    api<{ id: string; kind: string; title: string }[]>('/api/media/assets')
      .then((list) => setLibrary(list.filter((a) => a.kind === 'image').map((a) => ({ id: a.id, title: a.title }))))
      .catch(() => setLibrary([]));
  }, [open, demo]);

  const baseOptions = useMemo(() => {
    const out: { value: string; label: string }[] = [];
    const seen = new Set<string>();
    const push = (id: string | null | undefined, label: string): void => {
      if (!id || seen.has(id)) return;
      seen.add(id);
      out.push({ value: id, label });
    };
    push(plan.floorplanAssetId, '客户户型图');
    push(plan.renderedFloorplanAssetId, 'AI 精装修效果图');
    (plan.renderAssetIds ?? []).forEach((id, i) => push(id, `方案效果图 ${i + 1}`));
    for (const a of library) push(a.id, `我的资料 · ${a.title || '未命名'}`);
    return out;
  }, [plan.floorplanAssetId, plan.renderedFloorplanAssetId, plan.renderAssetIds, library]);

  const baseUrl = assetUrl(baseImageAssetId);

  /** 把编辑器状态转成分享页同一份视图，直接复用演示组件做预览 */
  const previewView = useMemo<PlanDemoView>(() => ({
    baseImageUrl: baseUrl,
    zones: zones.map((z) => ({
      name: z.name || '区域',
      rect: z.rect,
      modes: z.modes.map((m) => ({
        name: m.name || '模式',
        imageUrl: assetUrl(m.imageAssetId),
        lighting: m.brightness === null && m.colorTemp === null
          ? null
          : { brightness: m.brightness ?? undefined, colorTemp: m.colorTemp ?? undefined },
      })),
    })),
  }), [zones, baseUrl]);

  useEffect(() => { setPreviewActive(zones.map(() => -1)); }, [zones.length]);

  const updateZone = useCallback((key: string, patch: Partial<EditZone>): void => {
    setZones((prev) => prev.map((z) => (z.key === key ? { ...z, ...patch } : z)));
  }, []);

  const updateMode = useCallback((zoneKey: string, modeKey: string, patch: Partial<EditMode>): void => {
    setZones((prev) => prev.map((z) => (z.key === zoneKey
      ? { ...z, modes: z.modes.map((m) => (m.key === modeKey ? { ...m, ...patch } : m)) }
      : z)));
  }, []);

  /** 在底图上框选区域：按下拖拽、松手生成（手机与桌面都用 pointer 事件） */
  const onStageDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!baseImageAssetId) return;
    const el = stageRef.current;
    if (!el) return;
    const bounds = el.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    dragRef.current = { x: (e.clientX - bounds.x) / bounds.width, y: (e.clientY - bounds.y) / bounds.height };
    setDraftRect(null);
    el.setPointerCapture(e.pointerId);
  };
  const onStageMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    const start = dragRef.current;
    const el = stageRef.current;
    if (!start || !el) return;
    const bounds = el.getBoundingClientRect();
    const cx = Math.min(1, Math.max(0, (e.clientX - bounds.x) / bounds.width));
    const cy = Math.min(1, Math.max(0, (e.clientY - bounds.y) / bounds.height));
    setDraftRect({
      x: Math.min(start.x, cx),
      y: Math.min(start.y, cy),
      w: Math.abs(cx - start.x),
      h: Math.abs(cy - start.y),
    });
  };
  const onStageUp = (): void => {
    const start = dragRef.current;
    dragRef.current = null;
    setDraftRect(null);
    if (!start) return;
    // 拖得太小当作误触（手机上一碰就会产生 0.1% 的框）
    const r = draftRect;
    if (!r || r.w < 0.03 || r.h < 0.03) return;
    const zone: EditZone = {
      key: nextKey(),
      name: `区域 ${zones.length + 1}`,
      rect: { x: round3(r.x), y: round3(r.y), w: round3(r.w), h: round3(r.h) },
      modes: [defaultMode('睡眠模式'), defaultMode('明亮模式')],
    };
    setZones((prev) => [...prev, zone]);
    setSelected(zone.key);
  };

  const uploadModeImage = async (zoneKey: string, modeKey: string, file: File | null | undefined): Promise<void> => {
    if (!file) return;
    setUploadingKey(modeKey);
    try {
      const compressed = await compressImage(file);
      const fd = new FormData();
      fd.append('file', compressed);
      fd.append('title', file.name.replace(/\.[^.]+$/, '').slice(0, 60));
      const res = await api<{ id: string }>('/api/media/uploads', { method: 'POST', body: fd });
      updateMode(zoneKey, modeKey, { imageAssetId: res.id });
      message.success('已上传模式图');
    } catch (e) {
      message.error((e as Error).message || '模式图上传失败');
    } finally {
      setUploadingKey(null);
    }
  };

  const save = async (): Promise<void> => {
    if (!plan) return;
    // 保存前先自查一遍：每个区域都要有「点了会变」的模式，矩形不能越界
    for (let i = 0; i < zones.length; i += 1) {
      const z = zones[i];
      const good = z.modes.some((m) => m.imageAssetId || m.brightness !== null || m.colorTemp !== null);
      if (!good) { message.error(`区域「${z.name}」至少需要一个带图片或灯光参数的模式`); return; }
      // 两个模式参数完全一样 = 点了没反应的死配置（1.5.1，服务端同样拦）
      const seen = new Set<string>();
      for (const m of z.modes) {
        const signature = [m.imageAssetId ?? '', m.brightness ?? '', m.colorTemp ?? ''].join('|');
        if (seen.has(signature)) {
          message.error(`区域「${z.name}」的模式之间至少要有可见差异（亮度/色温/图片不能完全相同）`);
          return;
        }
        seen.add(signature);
      }
      if (z.rect.x + z.rect.w > 1.0001 || z.rect.y + z.rect.h > 1.0001) {
        message.error(`区域「${z.name}」超出底图范围，请把宽度/高度调小`);
        return;
      }
    }
    const payload = zones.length
      ? {
        baseImageAssetId: baseImageAssetId ?? undefined,
        zones: zones.map((z) => ({
          name: z.name.trim() || '区域',
          rect: z.rect,
          modes: z.modes.map((m) => ({
            name: m.name.trim() || '模式',
            imageAssetId: m.imageAssetId ?? undefined,
            lighting: m.brightness === null && m.colorTemp === null
              ? undefined
              : { brightness: m.brightness ?? undefined, colorTemp: m.colorTemp ?? undefined },
          })),
        })),
      }
      : null;
    setSaving(true);
    try {
      const r = await api<{ versionNo: number; interactiveDemo: PlanDemoRaw | null }>(`/api/plans/${plan.id}/demo`, {
        method: 'PATCH',
        body: JSON.stringify({ versionNo: plan.versionNo, demo: payload }),
      });
      message.success(`交互演示已保存（版本 ${r.versionNo}），客户链接与离线件都会带上；请重新校对后再打包`);
      onSaved(r);
      onClose();
    } catch (e) {
      message.error((e as Error).message || '演示保存失败');
    } finally {
      setSaving(false);
    }
  };

  const selectedZone = zones.find((z) => z.key === selected) ?? null;
  // 预览用与分享页同一套主题：门店看到的就是客户看到的
  const previewTheme = planTheme(plan.style ?? 'A');

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={980}
      title="HTML 交互演示：在底图上框区域，给每个区域配模式"
      okText="保存演示"
      cancelText="取消"
      confirmLoading={saving}
      onOk={() => void save()}
      styles={{ body: { maxHeight: '72vh', overflow: 'auto' } }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Space wrap>
          <Text strong style={{ fontSize: 13 }}>演示底图</Text>
          <Select
            style={{ minWidth: 280 }}
            placeholder="选一张图作为演示底图（建议用效果图或实拍，构图与模式图一致）"
            value={baseImageAssetId ?? undefined}
            onChange={(v) => setBaseImageAssetId(v)}
            options={baseOptions}
            allowClear
          />
          <Text type="secondary" style={{ fontSize: 12 }}>在下方图上按住拖动可框出区域；点已有区域可修改</Text>
        </Space>

        <div
          ref={stageRef}
          onPointerDown={onStageDown}
          onPointerMove={onStageMove}
          onPointerUp={onStageUp}
          onPointerCancel={onStageUp}
          style={{
            position: 'relative',
            width: '100%',
            aspectRatio: '16 / 9',
            background: token.colorFillQuaternary,
            borderRadius: 12,
            overflow: 'hidden',
            touchAction: 'none',
            cursor: baseImageAssetId ? 'crosshair' : 'default',
          }}
        >
          {baseUrl ? (
            <img src={baseUrl} alt="演示底图" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }} />
          ) : (
            <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: token.colorTextSecondary, fontSize: 13 }}>
              先选一张底图，再在图上拖出房间区域
            </div>
          )}
          {zones.map((z) => (
            <button
              key={z.key}
              type="button"
              onClick={(e) => { e.stopPropagation(); setSelected(z.key); }}
              style={{
                position: 'absolute',
                left: `${z.rect.x * 100}%`,
                top: `${z.rect.y * 100}%`,
                width: `${z.rect.w * 100}%`,
                height: `${z.rect.h * 100}%`,
                minWidth: 44,
                minHeight: 44,
                padding: 0,
                cursor: 'pointer',
                borderRadius: 6,
                border: `2px ${selected === z.key ? 'solid' : 'dashed'} ${selected === z.key ? token.colorPrimary : token.colorPrimaryBorder}`,
                background: selected === z.key ? `${token.colorPrimary}22` : `${token.colorPrimary}0d`,
              }}
            >
              <span style={{ position: 'absolute', left: 4, top: 4, padding: '1px 6px', borderRadius: 999, background: warmOverlayAlpha(0.55), color: FIXED_COLOR.onDark, fontSize: 11 }}>
                {z.name}
              </span>
            </button>
          ))}
          {draftRect ? (
            <div
              style={{
                position: 'absolute',
                left: `${draftRect.x * 100}%`,
                top: `${draftRect.y * 100}%`,
                width: `${draftRect.w * 100}%`,
                height: `${draftRect.h * 100}%`,
                border: `2px solid ${token.colorPrimary}`,
                background: `${token.colorPrimary}22`,
                pointerEvents: 'none',
              }}
            />
          ) : null}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Text strong style={{ fontSize: 13, flex: 1 }}>区域与模式（{zones.length} 个区域）</Text>
          <Button
            size="small"
            icon={<PlusOutlined />}
            onClick={() => {
              const zone: EditZone = { key: nextKey(), name: `区域 ${zones.length + 1}`, rect: { x: 0.3, y: 0.3, w: 0.3, h: 0.3 }, modes: [defaultMode('睡眠模式'), defaultMode('明亮模式')] };
              setZones((prev) => [...prev, zone]);
              setSelected(zone.key);
            }}
          >
            添加区域
          </Button>
        </div>

        {zones.length === 0 ? (
          <Text type="secondary" style={{ fontSize: 12 }}>还没有区域：在上面拖一下，或用「添加区域」。</Text>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {zones.map((z) => (
              <div
                key={z.key}
                onClick={() => setSelected(z.key)}
                style={{
                  padding: '8px 12px',
                  borderRadius: 10,
                  cursor: 'pointer',
                  border: `1px solid ${selected === z.key ? token.colorPrimaryBorder : token.colorBorderSecondary}`,
                  background: selected === z.key ? token.colorPrimaryBg : token.colorBgContainer,
                  display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
                }}
              >
                <Input
                  size="small"
                  value={z.name}
                  maxLength={24}
                  style={{ width: 140 }}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => updateZone(z.key, { name: e.target.value })}
                />
                <Tag style={{ margin: 0 }}>{z.modes.length} 个模式</Tag>
                <Tag style={{ margin: 0 }}>
                  {Math.round(z.rect.x * 100)},{Math.round(z.rect.y * 100)} · {Math.round(z.rect.w * 100)}×{Math.round(z.rect.h * 100)}%
                </Tag>
                <div style={{ flex: 1 }} />
                <Button
                  size="small"
                  danger
                  type="text"
                  icon={<DeleteOutlined />}
                  onClick={(e) => { e.stopPropagation(); setZones((prev) => prev.filter((x) => x.key !== z.key)); }}
                />
              </div>
            ))}
          </div>
        )}

        {selectedZone ? (
          <div style={{ border: `1px solid ${token.colorBorderSecondary}`, borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Space wrap size={8}>
              <Text strong style={{ fontSize: 13 }}>区域「{selectedZone.name}」的矩形</Text>
              {(['x', 'y', 'w', 'h'] as const).map((k) => (
                <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Text type="secondary" style={{ fontSize: 12 }}>{k}</Text>
                  <InputNumber
                    size="small"
                    min={0}
                    max={1}
                    step={0.01}
                    value={selectedZone.rect[k]}
                    onChange={(v) => updateZone(selectedZone.key, { rect: { ...selectedZone.rect, [k]: round3(Number(v ?? 0)) } })}
                    style={{ width: 76 }}
                  />
                </span>
              ))}
            </Space>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Text strong style={{ fontSize: 13, flex: 1 }}>模式</Text>
              <Button
                size="small"
                icon={<PlusOutlined />}
                onClick={() => updateZone(selectedZone.key, { modes: [...selectedZone.modes, defaultMode()] })}
              >
                添加模式
              </Button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {selectedZone.modes.map((m) => (
                <div key={m.key} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '6px 8px', borderRadius: 8, background: token.colorFillQuaternary }}>
                  <Input
                    size="small"
                    value={m.name}
                    maxLength={24}
                    style={{ width: 130 }}
                    onChange={(e) => updateMode(selectedZone.key, m.key, { name: e.target.value })}
                    placeholder="模式名，如睡眠模式"
                  />
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Text type="secondary" style={{ fontSize: 12 }}>亮度</Text>
                    <InputNumber size="small" min={5} max={200} value={m.brightness} onChange={(v) => updateMode(selectedZone.key, m.key, { brightness: v === null ? null : Number(v) })} style={{ width: 72 }} />
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Text type="secondary" style={{ fontSize: 12 }}>色温</Text>
                    <InputNumber size="small" min={1500} max={10000} step={100} value={m.colorTemp} onChange={(v) => updateMode(selectedZone.key, m.key, { colorTemp: v === null ? null : Number(v) })} style={{ width: 88 }} />
                  </span>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 12, color: token.colorPrimary }}>
                    <UploadOutlined />
                    {uploadingKey === m.key ? '上传中…' : m.imageAssetId ? '换一张图' : '传模式图（可选）'}
                    <input
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      onChange={(e) => { void uploadModeImage(selectedZone.key, m.key, e.target.files?.[0]); e.currentTarget.value = ''; }}
                    />
                  </label>
                  {m.imageAssetId ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <img src={fileUrl(`/api/media/assets/${m.imageAssetId}/file`)} alt="模式图" style={{ width: 40, height: 28, objectFit: 'cover', borderRadius: 4 }} />
                      <Button size="small" type="text" onClick={() => updateMode(selectedZone.key, m.key, { imageAssetId: null })}>去掉</Button>
                    </span>
                  ) : <PictureOutlined style={{ color: token.colorTextTertiary }} />}
                  <div style={{ flex: 1 }} />
                  <Button
                    size="small"
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    onClick={() => updateZone(selectedZone.key, { modes: selectedZone.modes.filter((x) => x.key !== m.key) })}
                  />
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div>
          <Text strong style={{ fontSize: 13, display: 'block', marginBottom: 8 }}>预览（与客户分享页同一套渲染）</Text>
          {previewView.zones.length ? (
            <PlanDemoStage
              demo={previewView}
              t={previewTheme}
              active={previewActive.length === previewView.zones.length ? previewActive : previewView.zones.map(() => -1)}
              onPick={(zi, mi) => setPreviewActive((prev) => {
                const base = prev.length === previewView.zones.length ? prev : previewView.zones.map(() => -1);
                return base.map((v, i) => (i === zi ? (v === mi ? -1 : mi) : v));
              })}
              reduce
              fullscreen={false}
            />
          ) : (
            <Text type="secondary" style={{ fontSize: 12 }}>配好区域后这里会出现可点的预览。</Text>
          )}
        </div>
      </div>
    </Modal>
  );
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
