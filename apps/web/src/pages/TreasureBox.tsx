import { App as AntApp, Tag, Typography, theme } from 'antd';
import { useNavigate } from 'react-router-dom';
import { useEffect, useState, type ReactNode } from 'react';
import { CurrentPlanPicker } from '../components/CurrentPlanPicker';
import { getCurrentPlanId, subscribeCurrentPlan } from '../lib/currentPlan';
import { pageContainerStyle, FIXED_COLOR, blackAlpha } from '../theme/tokens';
import { PageHeader } from '../components/PageHeader';
import { PAGE_TITLES } from '../data/pageTitles';

const { Text } = Typography;

interface ToolDef {
  key: string;
  name: string;
  desc: string;
  badge?: string;
  manual?: boolean;
  /** 卡片预览图：必须与工具语义对应（public/images/tools/，按工具逐一生成） */
  img: string;
  /** 点击跳转的路由；缺省表示该工具尚未上线 */
  to?: string;
  /** 跳转时携带的预填提示（进入工作台对话） */
  prompt?: string;
  /**
   * 这个工具的产物能挂到工程的哪一处。
   * - render：出的图是空间效果图 → 挂进方案的渲染图
   * - video：出的片是场景视频 → 挂进方案的视频位
   * - floorplan：出的图/点位是户型底图 → 挂进方案的户型图与点位
   * - none：产物不参与方案（如内容获客类的文案与海报）
   */
  attach?: 'render' | 'video' | 'floorplan' | 'none';
}

const GROUPS: { title: string; tools: ToolDef[] }[] = [
  {
    title: '内容获客',
    tools: [
      { key: 'copy-imitate', img: '/images/tools/tool-copy-imitate.jpg', name: '文案仿写', desc: '贴一条爆款链接，产出你自己的脚本', badge: '3 张配图', to: '/', prompt: '帮我把这条爆款文案改写成我们门店的版本：', attach: 'none' },
      { key: 'video-cover', img: '/images/tools/tool-video-cover.jpg', name: '视频封面', desc: '照片+主题，一键出竖版封面', badge: '3 张配图', to: '/image', attach: 'render' },
      { key: 'holiday-poster', img: '/images/tools/tool-holiday-poster.png', name: '节假日海报', desc: '选节日+门店名，当天就能发', badge: '4 张配图', to: '/image', attach: 'none' },
      { key: 'free-image', img: '/images/tools/tool-free-image.jpg', name: 'AI 自由生图', desc: '上传图片，一句话改图', to: '/image', attach: 'render' },
      { key: 'ai-canvas', img: '/images/tools/tool-ai-canvas.jpg', name: 'AI 画布', desc: '像聊天一样连续出图，可派生分支随时切回', to: '/canvas', attach: 'render' },
      { key: 'xhs-image', img: '/images/tools/tool-xhs-image.png', name: '小红书生图', desc: '手绘平面图、设备清单图文', to: '/image', attach: 'render' },
      { key: 'floorplan-poster', img: '/images/tools/tool-floorplan-poster.jpg', name: '户型方案长图', desc: '上传户型图，出竖版方案海报', to: '/plan', attach: 'none' },
    ],
  },
  {
    title: '方案与设计',
    tools: [
      { key: 'colorplan', img: '/images/tools/tool-colorplan.png', name: '平面图转彩平图', desc: '线框图秒变彩色平面', to: '/image', attach: 'render' },
      { key: 'zone-render', img: '/images/tools/tool-zone-render.png', name: '平面图生效果图', desc: '框选 1~4 个区域分别出图', to: '/image', attach: 'render' },
      { key: 'bare-render', img: '/images/tools/tool-bare-render.jpg', name: '毛坯房效果图', desc: '空房间直接出智能氛围图', to: '/image', attach: 'render' },
      { key: 'wifi-heat', img: '/images/tools/tool-wifi-heat.png', name: 'WiFi 热力图', desc: '拖拽设备，生成信号覆盖', to: '/device-layout?mode=wifi', attach: 'floorplan' },
      { key: 'device-layout', img: '/images/tools/tool-device-layout.png', name: '设备点位布置', desc: '拖拽布点，导出图纸与设备清单', to: '/floorplan', attach: 'floorplan' },
      { key: 'light-plan', img: '/images/tools/tool-light-plan.png', name: '灯光点位效果图', desc: '编辑灯带，导出高清灯光平面图', to: '/device-layout?mode=light', attach: 'floorplan' },
      { key: 'light-diagnosis', img: '/images/tools/tool-light-scene.jpg', name: '智能灯光问诊', desc: '五项任务逐题问诊，给出分级问题与灯组建议', to: '/lighting-diagnosis', attach: 'none' },
      { key: 'light-scene', img: '/images/tools/tool-light-scene.jpg', name: '智能灯光场景编排', desc: '拖入空间实拍图，逐盏排灯的时间轴后出片', to: '/lighting', attach: 'video' },
    ],
  },
  {
    title: '产品中心',
    tools: [
      { key: 'product-lib', img: '/images/tools/tool-product-lib.png', name: '公共库与我的库', desc: '上传产品，联动报价和点位', to: '/products', attach: 'none' },
      { key: 'quote', img: '/images/tools/tool-quote.jpg', name: '智能报价', desc: '挑完产品自动配清单，直接导出报价', to: '/quote', attach: 'none' },
    ],
  },
  {
    title: '人工与定制服务',
    tools: [
      { key: 'geo', img: '/images/tools/tool-geo.jpg', name: 'GEO 品宣代发', desc: '本地搜索品宣，人工运营', manual: true, badge: '人工服务', attach: 'none' },
      { key: 'video-edit', img: '/images/tools/tool-video-edit.jpg', name: '视频代剪', desc: '贴链接交剪辑师成片', manual: true, badge: '人工服务', attach: 'none' },
      { key: 'custom-agent', img: '/images/tools/tool-custom-agent.png', name: '定制智能体', desc: '打造你专属的 AI 智能体', to: '/agents', attach: 'none' },
      { key: 'feedback', img: '/images/tools/tool-feedback.png', name: '问题反馈', desc: '哪里不顺手？给我们提一条反馈，我们逐条跟进', to: '/feedback', attach: 'none' },
    ],
  },
];

/**
 * 工具入口总数。
 *
 * 说明页要报这个数字，唯一来源就是上面这份清单 —— 手写数字会漂
 * （实测漂过一次：说明页写 20 个，实际清单里是 21 个）。
 */
export const TOOL_COUNT = GROUPS.reduce((n, g) => n + g.tools.length, 0);

/**
 * 堆叠照片卡：三层错位叠放同一张语义图，整体居中。
 * 三层取景位置不同（background-position），避免「同一张图原样重复三次」的廉价感。
 * 角标压在图片右下角，不挤占标题行。
 */
/**
 * 堆叠预览的三层。
 *
 * 全部用**百分比**而不是像素（0.1.59）：原来 dx 是 px、CARD_W 写死 196，
 * 而卡片是 `minmax(300px, 1fr)` —— 两者一变位就错：
 *   ① 卡片内宽 320px 时角标 `right: calc(50% - 196px + 6px)` 算出来是 **-30px**，
 *      角标直接伸出卡片外；
 *   ② 卡片更宽时角标落在图片右侧的空白里，与图片脱开；
 *   ③ 196px 的图在 300px+ 的卡片里只占一半，右侧大片空黑。
 * 改成百分比后，图片按卡片宽度等比缩放，永远填满；角标锚在容器内的固定右下角。
 * dx 是「主层左边缘再往左挪百分之多少」，dy 同理。
 */
const STACK_LAYERS = [
  { dx: -7, dy: 7, rot: -6, opacity: 0.42, pos: '26% 32%' },
  { dx: -3.5, dy: 3.5, rot: 3, opacity: 0.68, pos: '64% 56%' },
  { dx: 0, dy: 0, rot: 0, opacity: 1, pos: '50% 48%' },
] as const;

function StackedPreview({
  img,
  alt,
  badge,
  manual,
  accent,
  accentText,
}: {
  img: string;
  alt: string;
  badge?: string;
  manual?: boolean;
  accent: string;
  accentText: string;
}): ReactNode {
  return (
    // overflow:hidden 保证旋转出来的边角不会溢出卡片；圆角交给容器，卡片内不再二次裁剪
    <div
      style={{
        position: 'relative',
        width: '100%',
        aspectRatio: '16 / 10',
        marginBottom: 12,
        borderRadius: 12,
        overflow: 'hidden',
        background: manual ? accent : 'transparent',
      }}
    >
      {STACK_LAYERS.map((l, i) => (
        <div
          key={i}
          role="img"
          aria-label={i === 2 ? `${alt}示意图` : undefined}
          aria-hidden={i === 2 ? undefined : true}
          style={{
            position: 'absolute',
            // 主层占据 86% 宽高，靠左上角摆放，三层叠起来正好把容器铺满
            left: `calc(7% + ${l.dx}%)`,
            top: `calc(7% + ${l.dy}%)`,
            width: '86%',
            height: '86%',
            background: `url(${img}) ${l.pos} / cover`,
            opacity: l.opacity,
            borderRadius: 10,
            transform: `rotate(${l.rot}deg)`,
            boxShadow: i === 2 ? `0 4px 14px ${blackAlpha(0.18)}` : 'none',
          }}
        />
      ))}
      {badge ? (
        <span
          style={{
            // 锚在容器内的固定右下角：跟卡片宽度无关，永远不会伸出卡片、也不会飘到空白里
            position: 'absolute',
            right: 10,
            bottom: 10,
            zIndex: 2,
            fontSize: 12,
            lineHeight: '16px',
            padding: '0 8px',
            borderRadius: 9999,
            background: manual ? accentText : blackAlpha(0.55),
            color: manual ? accent : FIXED_COLOR.onDark,
          }}
        >
          {badge}
        </span>
      ) : null}
    </div>
  );
}

export function TreasureBox(): ReactNode {
  const { message } = AntApp.useApp();
  const { token } = theme.useToken();
  const navigate = useNavigate();
  const [currentPlan, setCurrentPlan] = useState(getCurrentPlanId());

  // 工程变了要跟着变（选择器在同一页内切换）
  useEffect(() => subscribeCurrentPlan(() => setCurrentPlan(getCurrentPlanId())), []);

  const openTool = (t: ToolDef): void => {
    if (t.to) {
      // 带着当前工程跳过去：工具页里出的东西才知道该挂到哪个项目上。
      // 只对「产物要进方案」的工具带 planId，纯工具型的不带，避免串味。
      const carry = t.attach && t.attach !== 'none' && currentPlan ? `&planId=${currentPlan}` : '';
      const sep = t.to.includes('?') ? '&' : '?';
      const target = carry ? `${t.to}${sep}${carry.slice(1)}` : t.to;
      navigate(target, t.prompt ? { state: { prompt: t.prompt } } : undefined);
    } else {
      message.info(`「${t.name}」${t.manual ? '为人工服务，请联系平台助理开通' : '正在开发中，将在后续版本上线'}`);
    }
  };

  return (
    <div style={pageContainerStyle}>
      <PageHeader
        title={PAGE_TITLES['/treasure']}
        description="按业务任务选择工具，生成记录与作品可随时找回"
        extra={<CurrentPlanPicker />}
      />

      {/*
        工程关联说明：工具之间靠「当前工程」串起来。
        选了工程之后，从这里进的工具会带着这个工程走，产出的图/视频/点位可以直接挂到它上面。
      */}
      <div style={{ marginTop: 0, marginBottom: 4 }}>
        <Text type="secondary" style={{ fontSize: 12 }}>
          {currentPlan
            ? '已选工程：下面带「入方案」标记的工具，产出会自动挂到这个工程上。'
            : '选一个当前工程，工具产出的图/视频/点位就能挂进那个项目，PPT 与分享页随后直接可用。'}
        </Text>
      </div>

      {GROUPS.map((g) => (
        <div key={g.title} style={{ marginTop: 26 }}>
          <Text strong style={{ fontSize: 14, display: 'block', marginBottom: 12 }}>{g.title}</Text>
          <div
            style={{
              display: 'grid',
              // 宽屏每行 4 张，卡片留白更从容
              gridTemplateColumns: 'repeat(auto-fill, minmax(min(300px, 100%), 1fr))',
              gap: 16,
            }}
          >
            {g.tools.map((t) => (
              <div
                key={t.key}
                role="button"
                tabIndex={0}
                onClick={() => openTool(t)}
                onKeyDown={(e) => e.key === 'Enter' && openTool(t)}
                style={{
                  background: token.colorBgContainer,
                  border: `1px solid ${token.colorBorderSecondary}`,
                  borderRadius: 14,
                  padding: '12px 12px 14px',
                  cursor: 'pointer',
                }}
              >
                <StackedPreview img={t.img} alt={t.name} badge={t.badge} manual={t.manual} accent={token.colorPrimaryBg} accentText={token.colorPrimary} />
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Text strong style={{ fontSize: 14 }}>{t.name}</Text>
                  {t.attach && t.attach !== 'none' ? (
                    <Tag color={currentPlan ? 'blue' : 'default'} style={{ marginInlineEnd: 0 }}>
                      {currentPlan ? '入方案' : '可入方案'}
                    </Tag>
                  ) : null}
                </div>
                <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 4 }}>
                  {t.desc}
                </Text>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
