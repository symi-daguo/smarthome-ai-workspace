import { App as AntdApp } from 'antd';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useMemo, type ReactNode } from 'react';
import { AuthProvider, useAuth } from './store/AuthContext';
import { effectivePermissions, ROUTE_PERMISSIONS } from './lib/permissions';
import { Forbidden } from './pages/Forbidden';
import { ChatStoreProvider } from './store/ChatStore';
import { ConfigProvider } from './lib/configStore';
import { ThemeProvider } from './theme/ThemeProvider';
import { MainLayout } from './layouts/MainLayout';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { TokenCenter } from './pages/TokenCenter';
import { AuditCenter } from './pages/AuditCenter';
import { TeamPage } from './pages/TeamPage';
import { ModelConfig } from './pages/ModelConfig';
import { ContentExtract } from './pages/ContentExtract';
import { AgentMarket } from './pages/AgentMarket';
import { ImageStudio } from './pages/ImageStudio';
import { VideoStudio } from './pages/VideoStudio';
import { PlanStudio } from './pages/PlanStudio';
import { PageImages } from './pages/PageImages';
import { PlanPrintView } from './pages/PlanPrintView';
import { TreasureBox } from './pages/TreasureBox';
import { DeviceLayout } from './pages/DeviceLayout';
import { FloorplanStudio } from './pages/FloorplanStudio';
import { LightingStudio } from './pages/LightingStudio';
import { LightingDiagnosis } from './pages/LightingDiagnosis';
import { ImageCanvas } from './pages/ImageCanvas';
import { Feedback } from './pages/Feedback';
import { Quota } from './pages/Quota';
import { QuoteStudio } from './pages/QuoteStudio';
import { ProductCenter } from './pages/ProductCenter';
import { KnowledgeBase } from './pages/KnowledgeBase';
import { MyAssets } from './pages/MyAssets';
import { OrderStudio } from './pages/OrderStudio';
import { BiographyStudio } from './pages/BiographyStudio';
import { Benchmark } from './pages/Benchmark';
import { PlanShareView } from './pages/PlanShareView';
import { QuoteShareView } from './pages/QuoteShareView';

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
  { path: 'team', element: <TeamPage /> },
  { path: 'audit', element: <AuditCenter /> },
  { path: 'tokens', element: <TokenCenter /> },
  { path: 'model-config', element: <ModelConfig /> },
];

function ProtectedRoutes(): React.ReactNode {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  return (
    <ConfigProvider>
      <ChatStoreProvider>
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
            {/* 旧「素材库」路由：投稿交易已下线，页面换成对标情报；老书签不该 404 */}
            <Route path="materials" element={<Navigate to="/benchmark" replace />} />
            {/* 403 落在主布局里：侧栏还在，用户能直接去有权限的板块 */}
            <Route path="forbidden" element={<Forbidden />} />
            {/* 未知路径兜底回首页：没有它的话，旧收藏/手输错字会渲染出整页空白 */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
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
          </BrowserRouter>
        </AuthProvider>
      </AntdApp>
    </ThemeProvider>
  );
}
