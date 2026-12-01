import { Button, Card, Space, Table, Tag, Typography, theme } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useBranding } from '../lib/branding';

const { Text, Title } = Typography;

interface PublicQuoteItem {
  name: string;
  spec: string;
  unit: string;
  qty: number;
  unitPriceCents: number;
  subtotalCents: number;
  room: string;
}

interface PublicQuoteFee {
  name: string;
  mode: string;
  rateBp: number;
  fixedAmountCents: number;
  amountCents: number;
}

interface PublicQuote {
  revision: number;
  title: string;
  customerName: string;
  priceMode: string;
  currency: string;
  items: PublicQuoteItem[];
  fees: PublicQuoteFee[];
  totals: {
    deviceSubtotalCents: number;
    feeTotalCents: number;
    grandTotalCents: number;
    deviceCount: number;
  };
  planLabels: { room: string; x: number; y: number }[];
  issuedAt: string;
}

/** 金额展示：服务端给的是分，这里只做 ÷100 与千分位，不参与任何取整 */
function yuan(cents: number): string {
  return (Math.trunc(Number(cents || 0)) / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** 三种打不开的情形：后端 404 + code 区分原因，客户看到的应该是不同的话术 */
function brokenText(code?: string): { title: string; hint: string } {
  if (code === 'QUOTE_SHARE_EXPIRED') {
    return { title: '这份报价已过期', hint: '链接有效期已到。价格可能已经调整，请联系门店重新发送最新报价。' };
  }
  if (code === 'QUOTE_SHARE_VOID') {
    return { title: '这份报价单已作废', hint: '门店已作废这张报价单，链接不再提供内容。请联系门店确认最新方案与报价。' };
  }
  if (code === 'QUOTE_SHARE_NOT_FOUND') {
    return { title: '链接无效', hint: '请确认链接是否完整；若来自聊天记录，可能有字符被截断。也可以联系门店重新获取报价链接。' };
  }
  return { title: '报价暂时打不开', hint: '请稍后刷新重试；多次失败请联系门店重新发送报价链接。' };
}

/**
 * 客户只读报价页：/share/quote/:token，无需登录（微信里直接打开）。
 *
 * 数据来自免鉴权的 `GET /api/public/quotes/{token}`：只有对外字段（无成本、毛利、返利、备注），
 * 且读的是**定稿时冻结的版本** —— 门店事后改稿不会改动客户手里这一版。
 */
export function QuoteShareView(): ReactNode {
  const branding = useBranding();
  const { token } = useParams<{ token: string }>();
  const { token: tk } = theme.useToken();
  const [quote, setQuote] = useState<PublicQuote | null>(null);
  const [broken, setBroken] = useState<{ title: string; hint: string } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      setBroken(brokenText('QUOTE_SHARE_NOT_FOUND'));
      return;
    }
    setLoading(true);
    api<PublicQuote>(`/api/public/quotes/${token}`)
      .then((d) => {
        setQuote(d);
        setBroken(null);
      })
      .catch((e) => {
        const err = e as Error & { code?: string; status?: number };
        setQuote(null);
        setBroken(err.status === 429
          ? { title: '访问过于频繁', hint: '请稍等片刻再打开链接。' }
          : brokenText(err.code));
      })
      .finally(() => setLoading(false));
  }, [token]);

  const shell = (children: ReactNode): ReactNode => (
    <div style={{ minHeight: '100vh', background: tk.colorBgLayout, padding: '24px 12px 56px' }}>
      <div style={{ maxWidth: 920, margin: '0 auto' }}>{children}</div>
    </div>
  );

  if (loading) {
    return shell(
      <Card style={{ textAlign: 'center' }}>
        <Text type="secondary">报价加载中…</Text>
      </Card>,
    );
  }

  if (broken || !quote) {
    return shell(
      <Card style={{ textAlign: 'center', padding: '24px 8px' }}>
        <Title level={4} style={{ marginTop: 8 }}>{broken?.title ?? '报价暂时打不开'}</Title>
        <Text type="secondary">{broken?.hint ?? '请联系门店重新发送报价链接。'}</Text>
        <div style={{ marginTop: 20 }}>
          <Button onClick={() => window.location.reload()}>重新加载</Button>
        </div>
      </Card>,
    );
  }

  const modeLabel = quote.priceMode === 'project' ? '工程价' : '官方指导价';
  const issued = quote.issuedAt ? new Date(quote.issuedAt).toLocaleDateString('zh-CN') : '';

  return shell(
    <Space orientation="vertical" size={12} style={{ width: '100%' }}>
      <Card styles={{ body: { padding: '16px 18px' } }}>
        <Space orientation="vertical" size={6} style={{ width: '100%' }}>
          <Space wrap size={10}>
            <Title level={4} style={{ margin: 0 }}>{quote.title || '智能家居方案报价单'}</Title>
            <Tag color="blue" style={{ marginInlineEnd: 0 }}>{modeLabel}</Tag>
          </Space>
          <Space wrap size={16}>
            <Text type="secondary" style={{ fontSize: 13 }}>客户：{quote.customerName || '—'}</Text>
            <Text type="secondary" style={{ fontSize: 13 }}>版本：第 {quote.revision} 版</Text>
            {issued ? <Text type="secondary" style={{ fontSize: 13 }}>报价日期：{issued}</Text> : null}
            <Text type="secondary" style={{ fontSize: 13 }}>共 {quote.totals.deviceCount} 件</Text>
          </Space>
        </Space>
      </Card>

      <Card title="设备清单" size="small" styles={{ body: { padding: 0 } }}>
        <Table<PublicQuoteItem & { key: number }>
          size="small"
          rowKey="key"
          dataSource={quote.items.map((it, i) => ({ ...it, key: i }))}
          pagination={false}
          scroll={{ x: 640 }}
          columns={[
            { title: '房间', dataIndex: 'room', width: 96, render: (v: string) => v || '—' },
            {
              title: '产品 / 规格',
              render: (_, r) => (
                <div>
                  <Text style={{ fontSize: 13 }}>{r.name}</Text>
                  {r.spec ? <div><Text type="secondary" style={{ fontSize: 11 }}>{r.spec}</Text></div> : null}
                </div>
              ),
            },
            { title: '单位', dataIndex: 'unit', width: 64, render: (v: string) => v || '台' },
            { title: '数量', dataIndex: 'qty', width: 64, align: 'right' },
            { title: '单价（元）', dataIndex: 'unitPriceCents', width: 116, align: 'right', render: (v: number) => yuan(v) },
            { title: '小计（元）', dataIndex: 'subtotalCents', width: 120, align: 'right', render: (v: number) => <Text strong>{yuan(v)}</Text> },
          ]}
        />
      </Card>

      {quote.fees.length ? (
        <Card title="服务及其他费用" size="small" styles={{ body: { padding: 0 } }}>
          <Table<PublicQuoteFee & { key: number }>
            size="small"
            rowKey="key"
            dataSource={quote.fees.map((f, i) => ({ ...f, key: i }))}
            pagination={false}
            scroll={{ x: 520 }}
            columns={[
              { title: '费用名称', dataIndex: 'name' },
              {
                title: '计费方式',
                width: 116,
                render: (_, r) => (r.mode === 'percent' ? `设备小计的 ${(r.rateBp / 100).toFixed(2)}%` : r.mode === 'none' ? '不另收费' : '固定金额'),
              },
              { title: '金额（元）', dataIndex: 'amountCents', width: 120, align: 'right', render: (v: number) => <Text strong>{yuan(v)}</Text> },
            ]}
          />
        </Card>
      ) : null}

      <Card styles={{ body: { padding: '14px 18px' } }}>
        <Space orientation="vertical" size={8} style={{ width: '100%' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <Text type="secondary">设备合计</Text>
            <Text>{yuan(quote.totals.deviceSubtotalCents)} 元</Text>
          </div>
          {quote.totals.feeTotalCents !== 0 ? (
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <Text type="secondary">服务及其他费用</Text>
              <Text>{yuan(quote.totals.feeTotalCents)} 元</Text>
            </div>
          ) : null}
          <div style={{ height: 1, background: tk.colorSplit }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Text strong>报价总计</Text>
            <Text strong style={{ fontSize: 22, color: tk.colorPrimary }}>{yuan(quote.totals.grandTotalCents)} 元</Text>
          </div>
        </Space>
      </Card>

      <Text type="secondary" style={{ fontSize: 12, textAlign: 'center', display: 'block', lineHeight: 1.7 }}>
        本报价由 {branding.name} 生成 · 价格与配置以门店现场确认为准，实际成交价以合同为准。
        <br />
        链接内容为报价当时的冻结版本，门店后续修改不会影响这一版。
      </Text>
    </Space>,
  );
}
