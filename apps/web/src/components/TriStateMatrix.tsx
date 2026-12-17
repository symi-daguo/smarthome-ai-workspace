import { Button, Checkbox, Input, Segmented, Space, Typography, theme } from 'antd';
import { useState, type ReactNode } from 'react';
import { SCENES, SYSTEMS, type NeedState, type SystemKey, type SystemsMap } from '../lib/orderIntake';

const { Text } = Typography;

/**
 * 场景上限 = 可选场景数（当前 10 个，与 data/imageScenes.ts 同源）。
 *
 * 曾经写死 12，而实际只有 10 个选项 —— 文案与数据对不上，
 * 计数永远到不了上限，禁用逻辑也永远不会触发。改为跟随数据长度，
 * 以后加减场景不用再同步一个魔法数字。
 */
const SCENE_LIMIT = SCENES.length;

function entryOf(map: SystemsMap | undefined, key: SystemKey): { need: NeedState; area: string; detail: string } {
  return map?.[key] ?? { need: 'maybe', area: '', detail: '' };
}

export interface SystemMatrixProps {
  value?: SystemsMap;
  onChange?: (next: SystemsMap) => void;
  disabled?: boolean;
}

/**
 * 需求三态矩阵（1.7.4）。
 *
 * 9 类系统一行一个「要 / 不要 / 没聊」分段控件：一屏扫完，点一下即切换；
 * 应用区域与具体配置默认收起，点「展开填写」才出现 —— 既保住密度，也不丢信息。
 * 作为 antd Form 的自定义控件使用（value / onChange 由 Form.Item 注入）。
 */
export function SystemMatrix({ value, onChange, disabled }: SystemMatrixProps): ReactNode {
  const { token } = theme.useToken();
  const [expanded, setExpanded] = useState<Set<SystemKey>>(new Set());

  const patch = (key: SystemKey, next: Partial<{ need: NeedState; area: string; detail: string }>): void => {
    onChange?.({ ...(value ?? {}), [key]: { ...entryOf(value, key), ...next } });
  };

  const toggle = (key: SystemKey): void => {
    setExpanded((prev) => {
      const out = new Set(prev);
      if (out.has(key)) out.delete(key);
      else out.add(key);
      return out;
    });
  };

  return (
    <div role="group" aria-label="系统需求三态">
      {SYSTEMS.map((sys) => {
        const entry = entryOf(value, sys.value);
        const open = expanded.has(sys.value);
        const summary = [entry.area, entry.detail].filter(Boolean).join(' · ');
        return (
          <div key={sys.value} className="tri-row">
            <div style={{ minWidth: 0 }}>
              <Text strong style={{ fontSize: 13 }}>{sys.label}</Text>
              {summary && !open ? (
                <Text type="secondary" style={{ fontSize: 11, display: 'block' }} ellipsis>
                  {summary}
                </Text>
              ) : null}
            </div>
            <Segmented<NeedState>
              block
              disabled={disabled}
              value={entry.need}
              onChange={(need) => patch(sys.value, { need })}
              options={[
                { value: 'yes', label: '要' },
                { value: 'no', label: '不要' },
                { value: 'maybe', label: '没聊' },
              ]}
            />
            <Button
              type="text"
              size="small"
              disabled={disabled}
              onClick={() => toggle(sys.value)}
              aria-expanded={open}
              style={{ paddingInline: 6, color: token.colorLink }}
            >
              {open ? '收起' : '展开填写'}
            </Button>
            {open ? (
              <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, flexWrap: 'wrap', paddingBottom: 4 }}>
                <Input
                  size="small"
                  aria-label={`${sys.label}应用区域`}
                  placeholder="应用区域，如 客厅 / 全屋"
                  maxLength={120}
                  value={entry.area}
                  disabled={disabled}
                  onChange={(e) => patch(sys.value, { area: e.target.value })}
                  style={{ flex: '1 1 180px', minWidth: 0 }}
                />
                <Input
                  size="small"
                  aria-label={`${sys.label}具体配置`}
                  placeholder="具体配置，如 无主灯 + 灯带 + 双控"
                  maxLength={240}
                  value={entry.detail}
                  disabled={disabled}
                  onChange={(e) => patch(sys.value, { detail: e.target.value })}
                  style={{ flex: '2 1 240px', minWidth: 0 }}
                />
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export interface SceneChipsProps {
  value?: string[];
  onChange?: (next: string[]) => void;
  disabled?: boolean;
}

/**
 * 体验场景 chips：可多选、显示 n/可选数、键盘可操作（原生 checkbox）。
 * 与后端 SCENE_KEYS 同源；上限取可选场景数，计数与数据永远一致。
 */
export function SceneChips({ value, onChange, disabled }: SceneChipsProps): ReactNode {
  const selected = Array.isArray(value) ? value : [];
  const atLimit = selected.length >= SCENE_LIMIT;

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
        <Text type="secondary" style={{ fontSize: 12 }}>客户想体验的场景（可多选）</Text>
        <Text type="secondary" className="app-num" style={{ fontSize: 12 }}>
          已选 {selected.length}/{SCENE_LIMIT}
        </Text>
      </div>
      <Checkbox.Group
        value={selected}
        disabled={disabled}
        onChange={(next) => onChange?.(next as string[])}
        aria-label="体验场景"
      >
        <Space wrap size={[8, 8]}>
          {SCENES.map((s) => {
            const checked = selected.includes(s.value);
            return (
              <Checkbox
                key={s.value}
                value={s.value}
                className="scene-chip"
                disabled={disabled || (!checked && atLimit)}
                style={{ marginInlineEnd: 0 }}
              >
                {s.label}
              </Checkbox>
            );
          })}
        </Space>
      </Checkbox.Group>
      <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 8 }}>
        先记录期待，下一步可为每张效果图确认具体模式。
      </Text>
    </div>
  );
}
