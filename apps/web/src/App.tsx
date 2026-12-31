import { App as AntdApp, Spin } from 'antd';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { lazy, Suspense, useMemo, type ReactNode } from 'react';
import { AuthProvider, useAuth } from './store/AuthContext';
import { effectivePermissions, ROUTE_PERMISSIONS } from './lib/permissions';
import { ChatStoreProvider } from './store/ChatStore';
import { ConfigProvider } from './lib/configStore';
import { ThemeProvider } from './theme/ThemeProvider';
import { MainLayout } from './layouts/MainLayout';
import { AppErrorBoundary } from './components/AppErrorBoundary';

/**
 * 路由级代码分割。
 *
 * 34 个页面此前是静态导入，全部打进首屏 index chunk；其中方案工作台还带进了
 * `pptxgenjs`（约 505KB 源码）与它的解压依赖。首屏只需要登录页与当前路由，
 * 其余页面按需加载：首屏 JS 明显变小，慢网下也更快出现可交互界面。
 */
const Forbidden = lazy(() => import('./pages/Forbidden').then((m) => ({ default: m.Forbidden })));
const Login = lazy(() => import('./pages/Login').then((m) => ({ default: m.Login })));
const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const TokenCenter = lazy(() => import('./pages/TokenCenter').then((m) => ({ default: m.TokenCenter })));
const AuditCenter = lazy(() => import('./pages/AuditCenter').then((m) => ({ default: m.AuditCenter })));
const TeamPage = lazy(() => import('./pages/TeamPage').then((m) => ({ default: m.TeamPage })));
const ModelConfig = lazy(() => import('./pages/ModelConfig').then((m) => ({ default: m.ModelConfig })));
const ContentExtract = lazy(() => import('./pages/ContentExtract').then((m) => ({ default: m.ContentExtract })));
const Tasks = lazy(() => import('./pages/Tasks').then((m) => ({ default: m.Tasks })));
const AgentMarket = lazy(() => import('./pages/AgentMarket').then((m) => ({ default: m.AgentMarket })));
const ImageStudio = lazy(() => import('./pages/ImageStudio').then((m) => ({ default: m.ImageStudio })));
const VideoStudio = lazy(() => import('./pages/VideoStudio').then((m) => ({ default: m.VideoStudio })));
const PlanStudio = lazy(() => import('./pages/PlanStudio').then((m) => ({ default: m.PlanStudio })));
const PageImages = lazy(() => import('./pages/PageImages').then((m) => ({ default: m.PageImages })));
const PlanPrintView = lazy(() => import('./pages/PlanPrintView').then((m) => ({ default: m.PlanPrintView })));
const TreasureBox = lazy(() => import('./pages/TreasureBox').then((m) => ({ default: m.TreasureBox })));
const DeviceLayout = lazy(() => import('./pages/DeviceLayout').then((m) => ({ default: m.DeviceLayout })));
const FloorplanStudio = lazy(() => import('./pages/FloorplanStudio').then((m) => ({ default: m.FloorplanStudio })));
const LightingStudio = lazy(() => import('./pages/LightingStudio').then((m) => ({ default: m.LightingStudio })));
const LightingDiagnosis = lazy(() => import('./pages/LightingDiagnosis').then((m) => ({ default: m.LightingDiagnosis })));
const ImageCanvas = lazy(() => import('./pages/ImageCanvas').then((m) => ({ default: m.ImageCanvas })));
const Feedback = lazy(() => import('./pages/Feedback').then((m) => ({ default: m.Feedback })));
const Quota = lazy(() => import('./pages/Quota').then((m) => ({ default: m.Quota })));
const QuoteStudio = lazy(() => import('./pages/QuoteStudio').then((m) => ({ default: m.QuoteStudio })));
const ProductCenter = lazy(() => import('./pages/ProductCenter').then((m) => ({ default: m.ProductCenter })));
const KnowledgeBase = lazy(() => import('./pages/KnowledgeBase').then((m) => ({ default: m.KnowledgeBase })));
const MyAssets = lazy(() => import('./pages/MyAssets').then((m) => ({ default: m.MyAssets })));
const OrderStudio = lazy(() => import('./pages/OrderStudio').then((m) => ({ default: m.OrderStudio })));
const Customers = lazy(() => import('./pages/Customers').then((m) => ({ default: m.Customers })));
const ProjectWorkspace = lazy(() => import('./pages/ProjectWorkspace').then((m) => ({ default: m.ProjectWorkspace })));
const BiographyStudio = lazy(() => import('./pages/BiographyStudio').then((m) => ({ default: m.BiographyStudio })));
const Benchmark = lazy(() => import('./pages/Benchmark').then((m) => ({ default: m.Benchmark })));
const Roadmap = lazy(() => import('./pages/Roadmap').then((m) => ({ default: m.Roadmap })));
const PlanShareView = lazy(() => import('./pages/PlanShareView').then((m) => ({ default: m.PlanShareView })));
const QuoteShareView = lazy(() => import('./pages/QuoteShareView').then((m) => ({ default: m.QuoteShareView })));

/** 懒加载页面的占位：只占位不闪白，避免布局在 chunk 到位前跳动 */
function RouteFallback(): ReactNode {
  return (
    <div style={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <Spin description="正在加载…">
        <div style={{ padding: 24 }} />
      </Spin>
    </div>
  );
}

/**
 * 路由级权限守卫。
 *
 * 只靠菜单隐藏是不够的：直接输 URL、旧书签、页面里的按钮跳转都能绕过菜单，
 * 结果是「页面能进、表单全渲染、一保存 403」—— 用户看到的是满屏英文错误码。
 * 没有权限就直接落在 403 页，别让他白填一遍再失败。
 */
function Guard({ perm, children }: { perm?: string; children: ReactNode }): React.ReactNode {
  const { user } = useAuth();
  const perms = useMemo(() => effectivePermissions(user), [user]);
  if (perm && !perms.has(perm)) return <Navigate to="/forbidden" replace />;
  return <>{children}</>;
}

/** 需要登录的业务页面：路径 → 页面。权限从 ROUTE_PERMISSIONS[`/${path}`] 取，菜单用的是同一张表 */
const PAGES: { path: string; element: ReactNode }[] = [
  { path: 'agents', element: <AgentMarket /> },
  { path: 'image', element: <ImageStudio /> },
  { path: 'canvas', element: <ImageCanvas /> },
  { path: 'video', element: <VideoStudio /> },
  { path: 'plan', element: <PlanStudio /> },
  { path: 'order', element: <OrderStudio /> },
  { path: 'customers', element: <Customers /> },
  { path: 'projects/new', element: <ProjectWorkspace /> },
  { path: 'projects/:id', element: <ProjectWorkspace /> },
  { path: 'biography', element: <BiographyStudio /> },
  { path: 'benchmark', element: <Benchmark /> },
  { path: 'treasure', element: <TreasureBox /> },
  { path: 'device-layout', element: <DeviceLayout /> },
  { path: 'floorplan', element: <FloorplanStudio /> },
  { path: 'page-images', element: <PageImages /> },
  { path: 'lighting', element: <LightingStudio /> },
  { path: 'lighting-diagnosis', element: <LightingDiagnosis /> },
  { path: 'feedback', element: <Feedback /> },
  { path: 'quote', element: <QuoteStudio /> },
  { path: 'products', element: <ProductCenter /> },
  { path: 'knowledge', element: <KnowledgeBase /> },
  { path: 'works', element: <MyAssets /> },
  { path: 'content', element: <ContentExtract /> },
  { path: 'tasks', element: <Tasks /> },
  { path: 'team', element: <TeamPage /> },
  { path: 'audit', element: <AuditCenter /> },
  { path: 'tokens', element: <TokenCenter /> },
  { path: 'model-config', element: <ModelConfig /> },
  { path: 'roadmap', element: <Roadmap /> },
];

function ProtectedRoutes(): React.ReactNode {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  return (
    <ConfigProvider>
      <ChatStoreProvider>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route element={<MainLayout />}>
              <Route index element={<Dashboard />} />
              {PAGES.map(({ path, element }) => (
                <Route
                  key={path}
                  path={path}
                  element={<Guard perm={ROUTE_PERMISSIONS[`/${path}`]}>{element}</Guard>}
                />
              ))}
              {/* 额度说明页：纯静态说明，人人可见（不请求任何接口） */}
              <Route path="quota" element={<Guard perm={ROUTE_PERMISSIONS['/quota']}><Quota /></Guard>} />
              {/*
                `/map` 别名（1.7.19）：这个地址一直存在（旧文档 / 用户手输），
                但此前没有路由，落在 `*` 兜底里**静默回首页** —— 用户以为「点了没反应」。
                客户地图就在首页（Dashboard 的作战台），所以直接渲染首页而不是再做一页地图：
                真实路由比「跳走且不说一句」更容易理解，也不会多出第二份地图状态。
              */}
              <Route path="map" element={<Dashboard />} />
              {/* 旧「素材库」路由：投稿交易已下线，页面换成对标情报；老书签不该 404 */}
              <Route path="materials" element={<Navigate to="/benchmark" replace />} />
              {/* 403 落在主布局里：侧栏还在，用户能直接去有权限的板块 */}
              <Route path="forbidden" element={<Forbidden />} />
              {/* 未知路径兜底回首页：没有它的话，旧收藏/手输错字会渲染出整页空白 */}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </Suspense>
      </ChatStoreProvider>
    </ConfigProvider>
  );
}

export function App(): ReactNode {
  return (
    <ThemeProvider>
      {/* antd App 上下文：message/modal/notification 经 App.useApp() 取用，跟随主题且避免静态方法脱离上下文的告警与竞态 */}
      <AntdApp>
        <AuthProvider>
          <BrowserRouter>
            {/* 应用级兜底：布局之外的页面（登录 / 分享 / 打印）崩溃时也不白屏 */}
            <AppErrorBoundary>
              <Suspense fallback={<RouteFallback />}>
                <Routes>
                  <Route path="/login" element={<Login />} />
                  {/* 客户分享页无需登录，微信内直接打开 */}
                  <Route path="/share/plan/:token" element={<PlanShareView />} />
                  {/* 客户只读报价页：报价单定稿后「分享给客户」给出这个地址 */}
                  <Route path="/share/quote/:token" element={<QuoteShareView />} />
                  {/*
                    打印视图（导出高清 PDF）**放在鉴权之外**：
                    客户在微信里打开分享页时，要能自己把方案存成 PDF，
                    走的是 ?share=<token> 的免鉴权接口。挂在鉴权路由里会被弹回登录页，
                    「客户自己导出」这条用法就废了。
                    门店自己用 ?id=<planId> 打开同一个页面（需要登录时接口会自行报错提示）。
                  */}
                  <Route path="/plan-print" element={<PlanPrintView />} />
                  <Route path="*" element={<ProtectedRoutes />} />
                </Routes>
              </Suspense>
            </AppErrorBoundary>
          </BrowserRouter>
        </AuthProvider>
      </AntdApp>
    </ThemeProvider>
  );
}
