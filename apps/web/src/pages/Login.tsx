import {
  CheckCircleFilled,
  EyeInvisibleOutlined,
  EyeTwoTone,
  MoonOutlined,
  SunOutlined,
  SwapOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Grid,
  Input,
  Space,
  Tabs,
  Typography,
  theme,
} from 'antd';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/AuthContext';
import { useTheme } from '../theme/ThemeProvider';
import { useBranding } from '../lib/branding';
import { BRAND_MARK_SRC } from '../components/BrandMark';
import { LegalDocModal } from '../components/LegalDocModal';
import { INK_SOLID, FIXED_COLOR, whiteAlpha } from '../theme/tokens';

const { Title, Text, Paragraph } = Typography;

/**
 * 登录页的品牌图标。
 *
 * 配了 `BRAND_LOGO_URL` 就用部署者自己的图标；没配则用站内原创 `app-mark.svg`
 * （1.7.2 起，与侧栏、favicon、对话头像同一份文件）。图标是对方的，
 * 底色不该由本项目替他决定 —— 所以自定义图标直接给原图，不套色块。
 */
function BrandIcon({ logoUrl, size = 40 }: { logoUrl?: string; size?: number }): ReactNode {
  const { token } = theme.useToken();
  const custom = Boolean(logoUrl);
  return (
    <img
      src={custom ? (logoUrl as string) : BRAND_MARK_SRC}
      alt=""
      width={size}
      height={size}
      style={{
        borderRadius: custom ? token.borderRadius : undefined,
        display: 'block',
        flex: 'none',
        objectFit: 'contain',
      }}
    />
  );
}

// 措辞跟着 README 的「开源定位」走：不做付费墙、不卖套餐。
// 原来这里写的是订阅制套餐与统一 token 计费——那是订阅制口径，
// 与本项目开源自部署的定位矛盾，而登录页是用户第一眼看到的地方。
const VALUE_POINTS = [
  '智能方案、效果图、灯光场景、营销文案，全链路 AI 生成',
  '开源自部署免费，模型你自己配，数据与内容都留在自己的部署里',
  '多租户与细粒度权限，团队协作开箱即用',
];

const ERROR_LABEL: Record<string, string> = {
  INVALID_CREDENTIALS: '手机号或密码错误',
  PHONE_EXISTS: '该手机号已注册，请直接登录',
  RBAC_NOT_SEEDED: '系统角色未初始化，请联系管理员',
  USER_NOT_FOUND: '用户不存在',
  VALIDATION_FAILED: '输入信息校验未通过，请检查后重试',
};

const PHONE_RULE = [
  { required: true, message: '请输入手机号' },
  { pattern: /^1[3-9]\d{9}$/, message: '请输入正确的 11 位手机号' },
];

function ThemeSwitch(): ReactNode {
  const { mode, setMode } = useTheme();
  const order = { auto: 'light', light: 'dark', dark: 'auto' } as const;
  const icon = mode === 'dark' ? <MoonOutlined /> : mode === 'light' ? <SunOutlined /> : <SwapOutlined />;
  const label = mode === 'dark' ? '深色' : mode === 'light' ? '浅色' : '跟随系统';
  return (
    <Button
      type="text"
      icon={icon}
      onClick={() => setMode(order[mode])}
      style={{ position: 'fixed', top: 16, right: 24, zIndex: 10 }}
    >
      {label}
    </Button>
  );
}

export function Login(): ReactNode {
  const { login, register } = useAuth();
  const navigate = useNavigate();
  const screens = Grid.useBreakpoint();
  const { token } = theme.useToken();
  const branding = useBranding();
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [agreed, setAgreed] = useState(false);
  /** 协议 / 隐私正文弹窗：null = 关闭（1.7.19，取代原来的 preventDefault 死链） */
  const [legal, setLegal] = useState<'terms' | 'privacy' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loginForm] = Form.useForm();
  const [registerForm] = Form.useForm();

  const showBrandPanel = screens.lg ?? false;

  const translateError = (err: unknown): string => {
    const raw = err instanceof Error ? err.message : String(err);
    return ERROR_LABEL[raw] ?? raw;
  };

  const guardAgreement = (): boolean => {
    if (!agreed) {
      setError('请先阅读并同意《用户协议》与《隐私政策》');
      return false;
    }
    return true;
  };

  /**
   * 协议链接（1.7.19）。
   *
   * 原来的两个 `<a onClick={e => e.preventDefault()}>` 是死链：点下去什么都不发生，
   * 却又能挡住登录。现在点开的是随前端分发的正文弹窗（`lib/legalDocs.ts`），
   * 并且键盘可操作 —— `<a>` 没有 href 时不可聚焦，必须自己补 role / tabIndex。
   */
  const legalLink = (key: 'terms' | 'privacy', label: string): ReactNode => (
    <a
      role="button"
      tabIndex={0}
      style={{ cursor: 'pointer' }}
      onClick={() => setLegal(key)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        setLegal(key);
      }}
    >
      {label}
    </a>
  );

  const onLogin = async (values: { phone: string; password: string }): Promise<void> => {
    if (!guardAgreement()) return;
    setError(null);
    setLoading(true);
    try {
      await login(values.phone, values.password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(translateError(err));
    } finally {
      setLoading(false);
    }
  };

  const onRegister = async (values: {
    phone: string;
    password: string;
    displayName: string;
    tenantName?: string;
  }): Promise<void> => {
    if (!guardAgreement()) return;
    setError(null);
    setLoading(true);
    try {
      await register(values);
      navigate('/', { replace: true });
    } catch (err) {
      setError(translateError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ minHeight: '100dvh', display: 'flex', background: token.colorBgContainer }}>
      <ThemeSwitch />

      {showBrandPanel ? (
        <section
          style={{
            width: '46%',
            flex: 'none',
            // 品牌区固定为墨黑底：明暗两套主题下都是同一块安静的深色面，
            // 与右侧白底/黑底表单形成层级，不使用品牌色大面积铺底。
            background: INK_SOLID,
            color: FIXED_COLOR.onDark,
            padding: '56px 52px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
          }}
        >
          <Space size={12} align="center">
            {branding.logoUrl ? (
              <>
                <BrandIcon logoUrl={branding.logoUrl} size={40} />
                <Text style={{ color: FIXED_COLOR.onDark, fontSize: 16, fontWeight: 600 }}>{branding.name}</Text>
              </>
            ) : (
              /* 默认品牌：用完整版标识（mark + wordmark），产品名作副行 —— 仍是原来这一个品牌位，不新增布局 */
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <img
                  src="/brand/app-logo.svg"
                  alt="SMART HOME"
                  style={{ height: 36, width: 'auto', display: 'block' }}
                />
                <Text style={{ color: whiteAlpha(0.86), fontSize: 12 }}>{branding.name}</Text>
              </div>
            )}
          </Space>

          <div>
            <Title style={{ color: FIXED_COLOR.onDark, fontSize: 24, lineHeight: 1.35, marginBottom: 28, fontWeight: 600, letterSpacing: '-0.01em' }}>
              让每一个智能家居方案
              <br />
              都有 AI 加持
            </Title>
            <Space orientation="vertical" size={16}>
              {VALUE_POINTS.map((point) => (
                <Space key={point} size={12} align="start">
                  <CheckCircleFilled style={{ color: whiteAlpha(0.62), fontSize: 16, marginTop: 4 }} />
                  <Text style={{ color: whiteAlpha(0.82), fontSize: 14, lineHeight: 1.6 }}>{point}</Text>
                </Space>
              ))}
            </Space>
          </div>

          {/* 页脚落在品牌实色底上：0.55 不透明度实测只有 3:1，提到 0.82 才过 4.5:1 */}
          <Text style={{ color: whiteAlpha(0.82), fontSize: 12 }}>
            开源自部署 · 模型自选 · © 2026 {branding.name}
          </Text>
        </section>
      ) : null}

      <section style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <div style={{ width: '100%', maxWidth: 392 }}>
          {!showBrandPanel ? (
            <div style={{ textAlign: 'center', marginBottom: 20 }}>
              <Space size={10} align="center">
                <BrandIcon logoUrl={branding.logoUrl} size={40} />
                <Text strong style={{ fontSize: 16 }}>{branding.name}</Text>
              </Space>
            </div>
          ) : null}

          <Title level={3} style={{ marginBottom: 4 }}>
            {tab === 'login' ? '欢迎回来' : '创建账号'}
          </Title>
          <Paragraph type="secondary" style={{ marginBottom: 20 }}>
            {tab === 'login' ? '登录后继续你的 AI 创作' : '注册即自动开通团队，所有功能直接可用，不设付费门槛'}
          </Paragraph>

          {error ? (
            <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />
          ) : null}

          <Tabs
            activeKey={tab}
            onChange={(key) => {
              setTab(key as 'login' | 'register');
              setError(null);
            }}
            items={[
              {
                key: 'login',
                label: '登录',
                children: (
                  <Form form={loginForm} layout="vertical" onFinish={onLogin} requiredMark={false}>
                    <Form.Item name="phone" label="手机号" rules={PHONE_RULE}>
                      <Input placeholder="请输入手机号" size="large" maxLength={11} autoComplete="tel" />
                    </Form.Item>
                    <Form.Item
                      name="password"
                      label="密码"
                      rules={[{ required: true, message: '请输入密码' }, { min: 8, message: '密码至少 8 位' }]}
                    >
                      <Input.Password
                        placeholder="请输入密码"
                        size="large"
                        iconRender={(visible) => (visible ? <EyeTwoTone /> : <EyeInvisibleOutlined />)}
                      />
                    </Form.Item>
                    <Checkbox checked={agreed} onChange={(e) => setAgreed(e.target.checked)} style={{ marginBottom: 16 }}>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        我已阅读并同意
                        {legalLink('terms', '《用户协议》')}与
                        {legalLink('privacy', '《隐私政策》')}
                      </Text>
                    </Checkbox>
                    <Button type="primary" htmlType="submit" block size="large" loading={loading}>
                      登录
                    </Button>
                  </Form>
                ),
              },
              {
                key: 'register',
                label: '注册',
                children: (
                  <Form form={registerForm} layout="vertical" onFinish={onRegister} requiredMark={false}>
                    <Form.Item
                      name="displayName"
                      label="姓名 / 昵称"
                      rules={[{ required: true, message: '请输入姓名或昵称' }, { max: 20 }]}
                    >
                      <Input placeholder="例如：张设计师" size="large" maxLength={20} />
                    </Form.Item>
                    <Form.Item name="phone" label="手机号" rules={PHONE_RULE}>
                      <Input placeholder="用于登录的手机号" size="large" maxLength={11} autoComplete="tel" />
                    </Form.Item>
                    <Form.Item
                      name="password"
                      label="设置密码"
                      rules={[{ required: true, message: '请设置密码' }, { min: 8, message: '密码至少 8 位' }]}
                    >
                      <Input.Password placeholder="至少 8 位" size="large" />
                    </Form.Item>
                    <Form.Item name="tenantName" label="团队名称（可选）">
                      <Input placeholder="不填将自动创建" size="large" maxLength={30} />
                    </Form.Item>
                    <Checkbox checked={agreed} onChange={(e) => setAgreed(e.target.checked)} style={{ marginBottom: 16 }}>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        我已阅读并同意
                        {legalLink('terms', '《用户协议》')}与
                        {legalLink('privacy', '《隐私政策》')}
                      </Text>
                    </Checkbox>
                    <Button type="primary" htmlType="submit" block size="large" loading={loading}>
                      注册并进入
                    </Button>
                  </Form>
                ),
              },
            ]}
          />
        </div>
      </section>
      <LegalDocModal docKey={legal} onClose={() => setLegal(null)} />
    </div>
  );
}
