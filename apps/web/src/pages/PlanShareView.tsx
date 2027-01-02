import { Button, Grid, Space, Typography, theme } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { planTheme, resolvePageImage, type PlanPage } from '../data/planThemes';
import { PlanSlide } from '../components/PlanSlide';
import { PlanSlideStack } from '../components/PlanSlideStack';
import { PlanInteractiveViewer } from '../components/PlanInteractiveViewer';
import { shareDemoToView, type ShareDemo } from '../lib/planDemo';
import { downloadPlanHtml, offlineDemoOf } from '../lib/planHtmlExport';
import { deliverPages, floorplanListPageNo, quoteListPageNo, type QuoteSummary } from '../lib/planPages';
import { useBranding } from '../lib/branding';

import { FIXED_COLOR, blackAlpha } from '../theme/tokens';
const { Text, Title } = Typography;

interface SharePlan {
  title: string;
  customer: string;
  area: string;
  store: string;
  style: string;
  edition: string;
  versionNo: number;
  updatedAt: string;
  pages: PlanPage[];
  /** 户型底图/渲染图：服务端只下发按 token 的流地址（1.5.1 起不再下发素材 id） */
  floorplanUrl?: string | null;
  renderedFloorplanUrl?: string | null;
  layoutPoints?: { name: string; category: string; room?: string; x: number; y: number }[] | null;
  /** 设备清单与报价（服务端算好：真实点位 + 产品库参考零售价） */
  quoteSummary?: QuoteSummary | null;
  /** 交付模版（分享页必须与交付 PPT 同模版，否则客户看到的和收到手的不一样） */
  floorplanTemplate?: string | null;
  markerTemplate?: string | null;
  /** 门店挂进来的场景视频（最多 2 条），走公开流内联播放 */
  /** 场景视频：标题 + 按序号取流的地址（最多 2 条） */
  videos?: { title: string; url: string }[];
  /** HTML 交互演示（1.5.0）：区域 + 模式；没有时分享页保持静态长图 */
  interactiveDemo?: ShareDemo | null;
}

/** 客户分享页：/share/plan/:token，无需登录微信直开；16:9 幻灯片画布逐页呈现（讲解稿不显示） */
export function PlanShareView(): ReactNode {
  const branding = useBranding();
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { token: tk } = theme.useToken();
  const [plan, setPlan] = useState<SharePlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 离线版导出状态与结果说明（分享页没有全局 message，就地显示） */
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  /** 全屏放映（1.7.15）：静态分享页原来只能长滚动，客户没有「像放 PPT 一样看」的入口 */
  const [presenting, setPresenting] = useState(false);
  const screens = Grid.useBreakpoint();
  // <576 竖屏：16:9 画布只有 358×201，标题会被压到 8px —— 换成纵向卡片
  const dense = screens.sm === false;

  useEffect(() => {
    if (!presenting) return;
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') stopPresent(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [presenting]);

  useEffect(() => {
    if (!token) return;
    api<SharePlan>(`/api/public/plans/${token}`)
      .then(setPlan)
      .catch((e) => {
        /**
         * 坏 token 的展示口径（1.7.19）。
         *
         * 后端 404 的响应体是 `{ code: 'PLAN_NOT_FOUND', message: 'PLAN_NOT_FOUND' }`，
         * 直接把 message 打到页面上就是一块英文白页 —— 客户在微信里打开只看到
         * `PLAN_NOT_FOUND`，既不知道发生了什么，也不知道往哪走。
         * 分享页是**给客户看的**，所以这里不显示任何错误码：
         * 统一成一句中文说明 + 返回首页，错误码只留给 console（排障时看得到）。
         */
        const err = e as Error & { code?: string; status?: number };
        console.warn('[share] 方案分享链接打开失败', err.code ?? err.status ?? '', err.message);
        setError(err.message || '方案不存在或链接已失效');
      });
  }, [token]);

  if (token && error) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
          padding: 24,
          background: tk.colorBgLayout,
          textAlign: 'center',
        }}
      >
        <Text strong style={{ fontSize: 17 }}>方案不存在或链接已失效</Text>
        <Text type="secondary" style={{ fontSize: 13, maxWidth: 420, lineHeight: 1.7 }}>
          链接可能已被门店撤回、方案已删除，或复制时少了字符。请联系给你发链接的方案师重新获取，或返回首页。
        </Text>
        <Space style={{ marginTop: 4 }}>
          <Button type="primary" onClick={() => navigate('/', { replace: true })}>返回首页</Button>
          <Button onClick={() => window.location.reload()}>重新加载</Button>
        </Space>
      </div>
    );
  }
  if (!token) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, background: tk.colorBgLayout }}>
        <Text strong style={{ fontSize: 17 }}>方案不存在或链接已失效</Text>
        <Button onClick={() => navigate('/', { replace: true })}>返回首页</Button>
      </div>
    );
  }
  if (!plan) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: tk.colorBgLayout }}>
        <Text type="secondary">方案加载中…</Text>
      </div>
    );
  }

  const t = planTheme(plan.style);
  // 分享页户型底图走公开端点（凭 token 免鉴权）
  const slidePlan = {
    store: plan.store,
    floorplanUrl: plan.floorplanUrl ?? null,
    renderedFloorplanUrl: plan.renderedFloorplanUrl ?? null,
    layoutPoints: plan.layoutPoints ?? null,
    floorplanTemplate: plan.floorplanTemplate ?? null,
    markerTemplate: plan.markerTemplate ?? null,
    quoteSummary: plan.quoteSummary ?? null,
  };

  const videos = (plan.videos ?? []).slice(0, 2);
  // 交互演示：没有数据（或数据坏了）就是 null，走下面的静态长图 —— 老方案行为完全不变
  const demo = shareDemoToView(plan.interactiveDemo);

  // 有户型图素材时补一页「户型与设备点位」：户型图算成独立页。
  // 点位清单续页也要补，否则分享页比交付 PPT 少页 —— 客户在手机上看到的
  // 和收到手的对不上，会以为漏发内容。
  // 页序走 planPages.deliverPages：PPTX / 讲稿 / 分享页共用同一份，
  // 这里自己再写一遍插页逻辑，改一处忘另一处就会静默错位。
  const shown = (() => {
    const r = deliverPages({
      pages: plan.pages,
      floorplanUrl: slidePlan.floorplanUrl,
      renderedFloorplanUrl: slidePlan.renderedFloorplanUrl,
      layoutPoints: plan.layoutPoints ?? null,
      floorplanTemplate: plan.floorplanTemplate ?? null,
      markerTemplate: plan.markerTemplate ?? null,
      quoteSummary: plan.quoteSummary ?? null,
    });
    const fpIndex = r.pages.findIndex((p) => p.type === 'floorplan');
    return { pages: r.pages, syntheticAt: fpIndex };
  })();

  /**
   * 导出单文件离线 HTML：客户双击就能看，不联网。
   *
   * 图片走分享页本来就用的公开地址（页型图是站内静态图、演示图是 token 流），
   * 压缩与内联都在浏览器里做，服务端不参与 —— 分享页因此不需要额外的导出接口。
   */
  const exportOffline = async (): Promise<void> => {
    if (!plan || exporting) return;
    setExporting(true);
    setExportNote(null);
    try {
      const r = await downloadPlanHtml({
        title: plan.title,
        store: plan.store,
        customer: plan.customer,
        pages: shown.pages,
        pageImageSrc: (p) => resolvePageImage(p) || null,
        demo: offlineDemoOf(demo),
        videos: videos.map((v) => ({ title: v.title })),
        // 与工作台导出口径一致：主题、户型合成图、报价表都进离线件
        style: plan.style,
        floorplan: {
          floorplanUrl: slidePlan.floorplanUrl,
          renderedFloorplanUrl: slidePlan.renderedFloorplanUrl,
          layoutPoints: plan.layoutPoints ?? null,
          floorplanTemplate: slidePlan.floorplanTemplate,
          markerTemplate: slidePlan.markerTemplate,
        },
        quote: slidePlan.quoteSummary,
        fileName: `${plan.title || '方案'}-离线版.html`,
      });
      setExportNote(`离线版已生成（${(r.bytes / 1024 / 1024).toFixed(2)}MB）${r.notices.length ? `：${r.notices.join('；')}` : ''}`);
    } catch (e) {
      setExportNote((e as Error).message || '离线版导出失败');
    } finally {
      setExporting(false);
    }
  };

  /**
   * 全屏放映 / 退出放映。
   *
   * 走的是 `PlanInteractiveViewer` 的翻页骨架（键盘、滑动、全屏都在那边）而不是
   * 再写一套：静态分享页此前没有放映模式，客户只能长滚动 8832px 往下翻；
   * 而查看器本来就有这套能力，只是原先绑在「配置了交互演示」这一个分支上。
   * 请求全屏必须在点击的同一个手势里发出，所以先 requestFullscreen 再挂覆盖层。
   */
  const startPresent = (): void => {
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
    setPresenting(true);
  };
  const stopPresent = (): void => {
    setPresenting(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  };

  /**
   * 画布宽（1.5.4）：由「可用高度 × 16:9」反推宽度，再与可用宽度取小。
   *
   * 原来三处容器都写死 `maxWidth: 960`：1920/2560 上 16:9 画布只占半屏，
   * 客户看到的每一页都很小。改成随视口放大 —— 高度决定宽度上限（保证整页
   * 16:9 不会被裁），宽度决定实际尺寸；390 上可用宽先到上限，自动退化成整行。
   * 减掉的 132px = 上内边距 24 + 工具条 44 + 间距 16 + 下内边距余量 48。
   */
  const canvasWidth = 'min(100%, calc((100dvh - 132px) * 16 / 9))';

  return (
    <div className="plan-share-page" style={{ minHeight: '100vh', background: t.bg, padding: '24px 16px 64px' }}>
      <div className="plan-print-bar" style={{ width: canvasWidth, margin: '0 auto 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        {/* 1.4.3：客户分享页也要有一个 h1（标题本身就是页面主标题），字号与原来的加粗小字一致 */}
        <Title level={1} style={{ margin: 0, fontSize: 15, color: t.text }}>{plan.title}</Title>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {!demo ? (
            <button
              type="button"
              onClick={startPresent}
              style={{ fontSize: 13, minHeight: 44, padding: '6px 16px', borderRadius: 9999, border: `1px solid ${t.accent}55`, background: 'transparent', color: t.text, cursor: 'pointer' }}
            >
              全屏放映
            </button>
          ) : null}
          <button
            onClick={() => void exportOffline()}
            disabled={exporting}
            style={{ fontSize: 13, minHeight: 44, padding: '6px 16px', borderRadius: 9999, border: `1px solid ${t.accent}55`, background: 'transparent', color: t.text, cursor: exporting ? 'wait' : 'pointer' }}
          >
            {exporting ? '正在生成离线版…' : '下载离线版 HTML'}
          </button>
          <button
            onClick={() => window.print()}
            style={{ fontSize: 13, minHeight: 44, padding: '6px 16px', borderRadius: 9999, border: 'none', background: t.accent, color: FIXED_COLOR.onDark, cursor: 'pointer' }}
          >
            保存为 PDF / 打印
          </button>
        </div>
      </div>
      {exportNote ? (
        <div style={{ width: canvasWidth, margin: '0 auto 12px', fontSize: 12, color: t.sub, lineHeight: 1.7 }}>{exportNote}</div>
      ) : null}
      <div style={{ width: canvasWidth, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
        {/* 场景视频放在幻灯片之前：客户在微信里打开先看到「装出来是什么样」，
            再看逐页细节 —— 顺序反了的话，视频会被当成附加彩蛋而错过。 */}
        {videos.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {videos.map((v, vi) => (
              <div key={vi} style={{ boxShadow: `0 2px 16px ${blackAlpha(0.08)}`, background: t.surface, overflow: 'hidden' }}>
                {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                <video
                  src={v.url}
                  controls
                  preload="metadata"
                  playsInline
                  style={{ display: 'block', width: '100%', maxHeight: '56vh', background: FIXED_COLOR.mediaBlack }}
                />
                {v.title ? (
                  <div style={{ padding: '10px 16px', fontSize: 13, color: t.sub }}>{v.title}</div>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
        {demo ? (
          /* 有交互演示时换成可翻页查看器：演示页插在「空间动线」之后，
             页序仍来自 planPages.deliverPages（与交付 PPT 同一份）。 */
          <PlanInteractiveViewer pages={shown.pages} slidePlan={slidePlan} t={t} demo={demo} title={plan.title} />
        ) : (
          shown.pages.map((p, i) => (
            <div key={i} style={{ boxShadow: dense ? 'none' : `0 2px 16px ${blackAlpha(0.08)}` }}>
              {dense ? (
                <PlanSlideStack page={p} index={i} plan={slidePlan} t={t} listNo={floorplanListPageNo(shown.pages, i)} quoteNo={quoteListPageNo(shown.pages, i)} />
              ) : (
                <PlanSlide page={p} index={i} plan={slidePlan} t={t} listNo={floorplanListPageNo(shown.pages, i)} quoteNo={quoteListPageNo(shown.pages, i)} />
              )}
            </div>
          ))
        )}
        <div style={{ textAlign: 'center', marginTop: 16 }}>
          <Text style={{ fontSize: 12, color: t.sub }}>
            本方案由 {plan.store || '智能家居服务商'} 使用 {branding.name} 生成 · 文案版本 {plan.versionNo} · 实际配置与报价以门店方案师现场确认为准
          </Text>
        </div>
      </div>
      {/* 放映覆盖层：静态分享页也能像放 PPT 一样逐页看（Esc 或「退出放映」返回长滚动） */}
      {presenting ? (
        <div
          className="plan-present-overlay"
          role="dialog"
          aria-label="方案放映"
          style={{ position: 'fixed', inset: 0, zIndex: 1000, background: FIXED_COLOR.surfaceDark, overflowY: 'auto', padding: 12 }}
        >
          <div style={{ maxWidth: 1400, margin: '0 auto' }}>
            <PlanInteractiveViewer pages={shown.pages} slidePlan={slidePlan} t={t} demo={null} title={plan.title} onClose={stopPresent} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
