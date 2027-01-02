import { ClearOutlined } from '@ant-design/icons';
import { Badge, Button, Popover, Typography, theme } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useChatStore } from '../store/ChatStore';
import { useAuth } from '../store/AuthContext';
import { effectivePermissions } from '../lib/permissions';
import { AgentOrbIcon } from './AgentOrbIcon';
import { api } from '../lib/api';
import { formatTime } from '../lib/format';

import { FIXED_COLOR, whiteAlpha } from '../theme/tokens';
const { Text } = Typography;

const BALL_SIZE = 52;
const MARGIN = 24;
const POS_KEY = 'task_ball_pos';
/**
 * 首页 / 对话页的默认位置（1.7.13 再调）。
 *
 * 1.7.3 把球放在 `top=160`，是为了避开标题行右侧的「刷新」按钮；
 * 1.7.13 首页改版后第一行就是 `.warroom-kpi`（实测顶边约 158px），
 * 球正好压住第一张 KPI 卡的数字区。顶部右侧已经没有可用空白，
 * 改成右下角并**叠在 AI 助手浮动按钮上方**（两者都是 52px 圆钮，错开 88px）。
 * 其他页面没有 KPI 行，仍用原来的右下角默认。
 */
const HOME_BOTTOM_OFFSET = 88;
/**
 * 1.7.1 / 1.7.12 的旧默认值。老用户 localStorage 里记的就是这些值，
 * 不迁移的话「改默认位置」对他们完全无效（球还压在按钮 / KPI 上）。
 */
const LEGACY_DEFAULT_TOP = 84;
const PREVIOUS_DEFAULT_TOP = 136;
/** 1.7.13 的首页默认 top=160：会压住第一张 KPI，读到即视为旧默认值 */
const LEGACY_HOME_TOP = 160;

/**
 * 任务轮询节奏：原先是固定 6s，无任务、接口失败、页面隐藏时照打不误
 * （listTasks 每次 take:50 全量返回，一天 14400 次）。
 * 改为按负载自适应，并在失败时指数退避，防止后端故障期间把查询打满。
 */
const POLL_ACTIVE = 5000; // 有进行中任务：结果出来要及时看到红点
const POLL_IDLE = 60000; // 无进行中任务：降频到 1 分钟，仍保留「刷新后红点还在」
const POLL_BACKOFF_BASE = 10000; // 首次失败 10s，之后翻倍
const POLL_BACKOFF_MAX = 300000; // 退避封顶 5 分钟，仍会自愈恢复

/** 服务端任务（跨页面/跨刷新可见） */
interface ServerTask {
  id: string;
  kind: string;
  status: string;
  title: string;
  resultUrl: string | null;
  error: string | null;
  createdAt: string;
}

function loadPos(): { x: number; y: number } | null {
  try {
    const raw = localStorage.getItem(POS_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as { x: number; y: number };
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    // 旧默认值直接丢弃：那是我们写进去的、不是用户拖出来的（恰好被拖到同一像素的概率可忽略）
    if (p.y === LEGACY_DEFAULT_TOP || p.y === PREVIOUS_DEFAULT_TOP || p.y === LEGACY_HOME_TOP) {
      localStorage.removeItem(POS_KEY);
      return null;
    }
    return clampPos(p);
  } catch {
    return null;
  }
}

/**
 * 把坐标夹进视口（1.7.1）。
 *
 * 恢复的位置可能来自更大的窗口（换机、缩放、旋转屏），也可能来自旧版右下角默认值 ——
 * 不夹取就会出现「球在屏幕外」或者「又贴回发送按钮上」。上下限都按 BALL_SIZE 与 8px 边距算。
 */
function clampPos(p: { x: number; y: number }): { x: number; y: number } {
  const maxX = Math.max(8, window.innerWidth - BALL_SIZE - 8);
  const maxY = Math.max(8, window.innerHeight - BALL_SIZE - 8);
  return { x: Math.min(Math.max(8, p.x), maxX), y: Math.min(Math.max(8, p.y), maxY) };
}

/** 右下角任务球：生成任务浮球（可拖拽、Esc 收起、Home 复位、红点角标） */
/**
 * 任务状态。与后端 GenerationJob.status 对齐到这五类即可——
 * 再细分也不会改变用户该做什么动作（重试 / 核对 / 忽略），只会增加心智负担。
 */
type TaskState = 'running' | 'done' | 'failed' | 'unknown' | 'interrupted' | 'canceled';

/** 各状态的一句话说明：重点是告诉用户「能不能直接再点一次」 */
const STATE_HINT: Record<TaskState, string> = {
  running: '生成中',
  done: '',
  failed: '生成失败',
  unknown: '已提交，结果待核对',
  interrupted: '服务重启导致中断，可重新提交',
  canceled: '已取消',
};

/** 是否属于「需要用户留意的坏态」：徽标与配色都按它区分 */
const ATTENTION: TaskState[] = ['failed', 'unknown', 'interrupted', 'canceled'];

export function TaskBall(): ReactNode {
  const { token } = theme.useToken();
  const { user } = useAuth();
  const navigate = useNavigate();
  /**
   * 页面感知默认位置（1.7.3）。
   *
   * 首页与对话页的标题行右侧有「新对话」按钮，右上角放不下球；
   * 其他页面没有这个按钮，仍用原来的右下角默认（不压输入卡）。
   */
  const { pathname } = useLocation();
  const isHome = pathname === '/';
  /**
   * `/api/canvas/tasks` 要 content:read。
   *
   * 这里以前无条件轮询：没有该权限的角色每次整页加载先吃一次 403，之后还按 60 秒空闲节奏
   * 与失败退避一直重打，控制台与后端日志都被刷满。无权限就不请求、不排程、不渲染球。
   */
  const canReadTasks = useMemo(() => effectivePermissions(user).has('content:read'), [user]);
  const { tasks, clearFinished, unreadDone, markTasksRead } = useChatStore();
  const [pos, setPos] = useState<{ x: number; y: number } | null>(loadPos);
  const [open, setOpen] = useState(false);
  const [serverTasks, setServerTasks] = useState<ServerTask[]>([]);
  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number; moved: boolean } | null>(null);
  const ballRef = useRef<HTMLDivElement>(null);
  // 轮询调度状态放 ref 而非 state：调度间隔要在拉取完成后立刻重算，不能等一次渲染
  const timerRef = useRef<number | null>(null);
  const failRef = useRef(0);
  const busyRef = useRef(false);

  const defaultPos = useCallback((): { x: number; y: number } => clampPos({
    x: window.innerWidth - BALL_SIZE - MARGIN,
    // 首页宽屏：右下角、叠在 AI 助手浮动按钮上方（顶部是 KPI 行，放不下）；
    // 窄屏与 AI 按钮已经上下错开（按钮 bottom=84），球直接贴底不会撞上。
    y: window.innerHeight - BALL_SIZE - (isHome && window.innerWidth >= 768 ? HOME_BOTTOM_OFFSET : MARGIN),
  }), [isHome]);

  const resetHome = useCallback(() => {
    const p = defaultPos();
    setPos(p);
    localStorage.setItem(POS_KEY, JSON.stringify(p));
  }, [defaultPos]);

  /**
   * 窗口尺寸变化后重新夹取：否则缩窗口会把球留在可视区外（再也拖不回来）。
   *
   * 为什么一次不够：resize 回调里读到的 innerWidth **不一定是最终值** ——
   * 实测把仿真视口从 1024 切到 390 后，球最后停在 x=738（远超 390 宽的视口），
   * 之后再没有 resize 事件，球永远回不来。所以先按当前值夹一次，
   * 再用 rAF 与 150ms 各补一次，等布局稳定后收口。
   */
  useEffect(() => {
    let raf = 0;
    let timer = 0;
    const apply = (): void => {
      setPos((cur) => {
        const base = cur ?? defaultPos();
        const next = clampPos(base);
        if (base.x !== next.x || base.y !== next.y) {
          try {
            localStorage.setItem(POS_KEY, JSON.stringify(next));
          } catch {
            /* 隐私模式下写不进去就只保留内存态 */
          }
        }
        return next;
      });
    };
    const onResize = (): void => {
      apply();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(apply);
      window.clearTimeout(timer);
      timer = window.setTimeout(apply, 150);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [defaultPos]);

  // 任务来自服务端：切页或刷新后红点仍在（此前只读前端内存态，一刷新就丢）
  const loadServerTasks = useCallback(async () => {
    if (!canReadTasks) return;
    try {
      const list = await api<ServerTask[]>('/api/canvas/tasks');
      setServerTasks(list);
      busyRef.current = list.some((t) => t.status === 'pending' || t.status === 'running');
      failRef.current = 0;
    } catch {
      // 不清空 serverTasks：接口抖动时保留上一次的结果，任务球不闪空
      failRef.current += 1;
    }
  }, [canReadTasks]);

  // 自调度：下一拍的间隔取决于「有没有在跑」与「刚才有没有失败」，
  // 所以不能用 setInterval——那样间隔在创建时就定死了。
  const schedule = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    // 标签页隐藏时完全停表：浏览器本就节流后台定时器，继续排程只是徒增服务端压力
    if (document.hidden) return;
    const delay = failRef.current > 0
      ? Math.min(POLL_BACKOFF_MAX, POLL_BACKOFF_BASE * 2 ** Math.min(failRef.current - 1, 5))
      : busyRef.current
        ? POLL_ACTIVE
        : POLL_IDLE;
    timerRef.current = window.setTimeout(() => {
      void loadServerTasks().then(schedule);
    }, delay);
  }, [loadServerTasks]);

  useEffect(() => {
    // 无权限：不发请求、不排程，并把可能在跑的定时器停掉（角色被降权时立即生效）
    if (!canReadTasks) {
      setServerTasks([]);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return;
    }
    void loadServerTasks().then(schedule);
    // 切回前台立即补同步一次：隐藏期间生成的成果不该要等满一个空闲周期才亮红点
    const onVisible = (): void => {
      if (!document.hidden) void loadServerTasks().then(schedule);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = null;
    };
  }, [canReadTasks, loadServerTasks, schedule]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
      if (e.key === 'Home') resetHome();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [resetHome]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent): void => {
      const target = e.target as HTMLElement;
      if (ballRef.current?.contains(target)) return;
      if (target.closest('.ant-popover')) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [open]);

  const onPointerDown = (e: React.PointerEvent): void => {
    const current = pos ?? defaultPos();
    dragRef.current = { startX: e.clientX, startY: e.clientY, originX: current.x, originY: current.y, moved: false };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent): void => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    if (drag.moved) {
      // 拖动中把光标切成 grabbing：否则按住拖的时候还显示 grab，手感像没按住
      if (ballRef.current && ballRef.current.style.cursor !== 'grabbing') {
        ballRef.current.style.cursor = 'grabbing';
      }
      setPos({
        x: Math.min(Math.max(8, drag.originX + dx), window.innerWidth - BALL_SIZE - 8),
        y: Math.min(Math.max(8, drag.originY + dy), window.innerHeight - BALL_SIZE - 8),
      });
    }
  };

  const onPointerUp = (): void => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (ballRef.current) ballRef.current.style.cursor = 'grab';
    if (drag?.moved) {
      setPos((cur) => {
        const next = cur ?? defaultPos();
        localStorage.setItem(POS_KEY, JSON.stringify(next));
        return next;
      });
    }
    if (drag && !drag.moved) {
      const next = !open;
      setOpen(next);
      if (next) markTasksRead();
    }
  };

  // 前端即时任务 + 服务端持久任务，按 id 去重（同一任务两边都有时取服务端那份）
  //
  // 状态分五类而不是三类：把「扣了额度但结果待核对」（unknown）和「服务重启导致中断」
  // （interrupted）单独拎出来，是为了让用户知道这两种情况**该不该再点一次**。
  // 笼统显示「失败」会让人以为没扣钱就重试，反而多扣一次。
  const merged = useMemo(() => {
    type Row = { id: string; title: string; status: TaskState; at: number };
    const map = new Map<string, Row>();
    for (const t of tasks) {
      map.set(t.id, { id: t.id, title: t.title, status: t.status === 'running' ? 'running' : 'done', at: t.createdAt });
    }
    for (const t of serverTasks) {
      const st = (['pending', 'running'].includes(t.status)
        ? 'running'
        : ['failed', 'unknown', 'interrupted', 'canceled'].includes(t.status)
          ? (t.status as TaskState)
          : 'done');
      map.set(t.id, {
        id: t.id,
        title: t.title,
        status: st,
        at: new Date(t.createdAt).getTime(),
      });
    }
    return [...map.values()].sort((a, b) => b.at - a.at);
  }, [tasks, serverTasks]);

  const running = merged.filter((t) => t.status === 'running');
  const finished = merged.filter((t) => t.status === 'done');
  // 渲染前再夹一次：resize 事件可能一次都没来（仿真、旋转屏、浏览器恢复标签页），
  // 判据最终落在「这一刻画出来的坐标」上，而不是「某次事件有没有按预期触发」。
  const current = clampPos(pos ?? defaultPos());

  // 无权限连入口都不渲染：一个点了也只会 403 的浮球没有存在意义
  if (!canReadTasks) return null;

  const panel: ReactNode = (
    <div style={{ width: 300 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <Text strong>生成任务</Text>
        <Button
          size="small"
          type="text"
          icon={<ClearOutlined />}
          disabled={finished.length === 0}
          onClick={() => {
            clearFinished();
            void api('/api/canvas/tasks/finished', { method: 'DELETE' })
              .then(() => loadServerTasks())
              .catch(() => undefined);
          }}
        >
          清空已结束（{finished.length}）
        </Button>
      </div>
      <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>
        生成会在后台继续跑，完成后这个位置会亮起红点；可以同时盯着多个任务。
      </Text>
      {merged.length === 0 ? (
        <Text type="secondary" style={{ fontSize: 12 }}>
          当前没有待处理任务，历史作品仍可查看
        </Text>
      ) : (
        <div style={{ maxHeight: 220, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {[...running, ...finished].map((t) => (
            <div
              key={t.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '6px 8px',
                borderRadius: 8,
                border: `1px solid ${token.colorBorderSecondary}`,
              }}
            >
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  flex: 'none',
                  background: t.status === 'running'
                    ? token.colorPrimary
                    : t.status === 'unknown'
                      ? token.colorWarning
                      : ATTENTION.includes(t.status)
                        ? token.colorError
                        : token.colorSuccess,
                }}
              />
              <Text style={{ flex: 1, fontSize: 12 }} ellipsis={{ tooltip: t.title }}>
                {t.title}
              </Text>
              <Text type="secondary" style={{ fontSize: 12, flex: 'none', color: t.status === 'unknown' ? token.colorWarning : undefined }}>
                {t.status === 'running' ? '生成中' : STATE_HINT[t.status] || formatTime(t.at, 'slash-md-hm')}
              </Text>
            </div>
          ))}
        </div>
      )}
      <Button type="link" size="small" style={{ padding: 0, marginTop: 8 }} onClick={() => navigate('/works')}>
        查看全部历史
      </Button>
    </div>
  );

  return (
    <div
      ref={ballRef}
      style={{ position: 'fixed', left: current.x, top: current.y, zIndex: 1000, touchAction: 'none' }}
    >
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) markTasksRead();
        }}
        content={panel}
        trigger={[]}
        placement="topRight"
      >
        <Badge count={unreadDone} size="small" offset={[-2, 2]}>
          <div
            role="button"
            className="task-orb-ball"
            aria-label={`生成任务，${running.length}条进行中，共${merged.length}条，${open ? '收起' : '展开'}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            style={{
              width: BALL_SIZE,
              height: BALL_SIZE,
              borderRadius: '50%',
              // 渐变 + 细高光边：纯色圆球在深色背景上像一块贴纸，加一点立体感才像浮在页面上
              background: `linear-gradient(145deg, ${FIXED_COLOR.surfaceSlate} 0%, ${FIXED_COLOR.surfacePanelAlt} 56%, ${FIXED_COLOR.surfaceDeep} 100%)`,
              border: `1px solid ${whiteAlpha(0.12)}`,
              color: FIXED_COLOR.onDark,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'grab',
              // 面板展开时外圈加一圈亮环：告诉用户「它现在是打开的」
              boxShadow: open
                ? `0 0 0 2px ${whiteAlpha(0.18)}, ${token.boxShadowSecondary}`
                : `0 0 0 1px ${whiteAlpha(0.08)}, ${token.boxShadowSecondary}`,
              userSelect: 'none',
            }}
          >
            <AgentOrbIcon size={26} running={running.length > 0} />
          </div>
        </Badge>
      </Popover>
    </div>
  );
}
