import { Grid, Segmented, Select, Space, Tag, Typography } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import {
  JOURNEY_LABELS,
  JOURNEY_STAGES,
  journeyIndex,
  normalizeJourneyStage,
  stageNavPath,
  type JourneyStageKey,
} from '../lib/journey';

const { Text } = Typography;

export interface ProjectStageBarProps {
  /**
   * 当前交付旅程（OrderRequest.journeyStage）。
   * 传 `undefined` 且给了 orderId 时组件自己拉一次接单记录；
   * 两者都没有则不渲染 —— 不猜、不显示假阶段。
   */
  stage?: string | null;
  /** 关联接单 id：用于跨页保持同一项目上下文 */
  orderId?: string;
  /** 关联项目 id（项目工作区传入） */
  projectId?: string;
  /** 点击某一段的接管回调；不传则按「阶段 → 主导航页」跳转 */
  onSelect?: (stage: JourneyStageKey) => void;
}

/**
 * 项目阶段条（1.7.4）。
 *
 * 8 段来自交付旅程本身，不是另一套枚举；当前段高亮，点击跳到该段的工作区。
 * 宽屏用分段控件（一屏看全 8 段），`md` 以下折叠为「当前段 + 下拉」——
 * 390px 下 8 个中文标签横排必然挤压换行，折起来比硬塞可读。
 */
export function ProjectStageBar({ stage, orderId, projectId, onSelect }: ProjectStageBarProps): ReactNode {
  const navigate = useNavigate();
  const screens = Grid.useBreakpoint();
  const isNarrow = !(screens.md ?? false);
  const [fetchedStage, setFetchedStage] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (stage !== undefined && stage !== null) {
      setFetchedStage(stage);
      setReady(true);
      return;
    }
    if (!orderId) {
      setFetchedStage(null);
      setReady(true);
      return;
    }
    let alive = true;
    setReady(false);
    api<{ journeyStage?: string }>(`/api/orders/${orderId}`)
      .then((o) => {
        if (alive) setFetchedStage(o.journeyStage ?? 'intake');
      })
      .catch(() => {
        // 接口失败不把整页拖垮，也不编造阶段：阶段条直接不显示
        if (alive) setFetchedStage(null);
      })
      .finally(() => {
        if (alive) setReady(true);
      });
    return () => {
      alive = false;
    };
  }, [stage, orderId]);

  if (!ready || !fetchedStage) return null;

  const current = normalizeJourneyStage(fetchedStage);
  const index = journeyIndex(current);

  const go = (next: JourneyStageKey): void => {
    if (next === current) return;
    if (onSelect) {
      onSelect(next);
      return;
    }
    navigate(stageNavPath(next, { orderId, projectId }));
  };

  return (
    <nav className="stage-bar" aria-label="项目阶段" style={{ marginBottom: 14 }}>
      <div className="stage-bar__head">
        <Space size={8} wrap>
          <Text strong style={{ fontSize: 13 }}>项目阶段</Text>
          <Text type="secondary" style={{ fontSize: 12 }}>
            第 {index + 1}/8 步 · {JOURNEY_LABELS[current]}
          </Text>
        </Space>
        <Tag style={{ marginInlineEnd: 0 }} color="processing">
          {onSelect ? '点击切换阶段' : '点击跳到对应工作区'}
        </Tag>
      </div>
      {isNarrow ? (
        <Select<JourneyStageKey>
          value={current}
          onChange={go}
          style={{ width: '100%' }}
          aria-label="选择项目阶段"
          options={JOURNEY_STAGES.map((s, i) => ({ value: s, label: `${i + 1}. ${JOURNEY_LABELS[s]}` }))}
        />
      ) : (
        <Segmented<JourneyStageKey>
          block
          value={current}
          onChange={go}
          options={JOURNEY_STAGES.map((s, i) => ({ value: s, label: `${i + 1} ${JOURNEY_LABELS[s]}` }))}
        />
      )}
    </nav>
  );
}
