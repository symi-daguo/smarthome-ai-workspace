import { Button, Card, Input, Space, Table, Tag, Typography, theme } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useBranding } from '../lib/branding';
import { QUOTE_RECEIPT_COLOR, QUOTE_RECEIPT_TEXT, quoteTime, type QuoteConfirmationStatus } from '../lib/quoteReceipt';
import { formatYuan } from '../lib/format';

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
  /** 客户回执（1.5.2）：打开即已记录首次查看 */
  receipt?: {
    firstViewedAt: string | null;
    status: QuoteConfirmationStatus;
    confirmedAt: string | null;
    customerNote: string;
  };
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
  /** 客户确认状态与备注：初始来自服务端（打开即已记首次查看） */
  const [receipt, setReceipt] = useState<PublicQuote['receipt'] | null>(null);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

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
        setReceipt(d.receipt ?? null);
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

  /**
   * 客户页外壳（1.5.4）：宽度随视口铺满，只保留可读的内边距。
   *
   * 原来限死 920：1920/2560 上整页只占一半，右边一大片空白，
   * 报价明细表却仍被压在中间一小条里。现在改成流式 ——
   * 内边距用 clamp 跟着视口走（390 上 12px，2K/4K 封顶 56px），
   * 超宽内容交给表格自己的 `scroll={{ x }}` 横向滚动，不撑着整页横溢。
   */
  const shell = (children: ReactNode): ReactNode => (
    <div style={{ minHeight: '100vh', background: tk.colorBgLayout, padding: '24px clamp(12px, 2.2vw, 56px) 56px' }}>
      <div style={{ width: '100%' }}>{children}</div>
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
        {/* 1.4.3：客户只读页也要有一个 h1（原来是 h4），字号压回 20px 保持版式 */}
        <Title level={1} style={{ marginTop: 8, fontSize: 20 }}>{broken?.title ?? '报价暂时打不开'}</Title>
        <Text type="secondary">{broken?.hint ?? '请联系门店重新发送报价链接。'}</Text>
        <div style={{ marginTop: 20 }}>
          <Button onClick={() => window.location.reload()}>重新加载</Button>
        </div>
      </Card>,
    );
  }

  const modeLabel = quote.priceMode === 'project' ? '工程价' : '官方指导价';
  const issued = quote.issuedAt ? new Date(quote.issuedAt).toLocaleDateString('zh-CN') : '';
  const status: QuoteConfirmationStatus = receipt?.status ?? 'pending';
  const answered = status !== 'pending';

  /**
   * 提交确认 / 申请调整。
   *
   * 幂等在服务端：重复提交返回当前状态、不会重复落库；这里只是把结果同步到界面，
   * 并明确告诉客户「你已经回复过」——不弹第二次「提交成功」骗人。
   */
  const submit = async (next: 'confirmed' | 'needs_adjustment'): Promise<void> => {
    if (!token || submitting) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const r = await api<{ receipt: NonNullable<PublicQuote['receipt']>; idempotent: boolean }>(
        `/api/public/quotes/${token}/confirm`,
        { method: 'POST', body: JSON.stringify({ status: next, note }) },
      );
      setReceipt(r.receipt);
      setNotice(r.idempotent
        ? '你已经回复过这份报价，以上是当前状态；如需修改请联系门店重新发送。'
        : next === 'confirmed'
          ? '已确认，门店会按这份报价安排后续。'
          : '已提交，门店会尽快联系你调整。');
    } catch (e) {
      setNotice((e as Error).message || '提交失败，请稍后重试或直接联系门店');
    } finally {
      setSubmitting(false);
    }
  };

  return shell(
    <Space orientation="vertical" size={12} style={{ width: '100%' }}>
      <Card styles={{ body: { padding: '16px 18px' } }}>
        <Space orientation="vertical" size={6} style={{ width: '100%' }}>
          <Space wrap size={10}>
            <Title level={1} style={{ margin: 0, fontSize: 20 }}>{quote.title || '智能家居方案报价单'}</Title>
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
            { title: '单价（元）', dataIndex: 'unitPriceCents', width: 116, align: 'right', render: (v: number) => formatYuan(v) },
            { title: '小计（元）', dataIndex: 'subtotalCents', width: 120, align: 'right', render: (v: number) => <Text strong>{formatYuan(v)}</Text> },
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
              { title: '金额（元）', dataIndex: 'amountCents', width: 120, align: 'right', render: (v: number) => <Text strong>{formatYuan(v)}</Text> },
            ]}
          />
        </Card>
      ) : null}

      <Card styles={{ body: { padding: '14px 18px' } }}>
        <Space orientation="vertical" size={8} style={{ width: '100%' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <Text type="secondary">设备合计</Text>
            <Text>{formatYuan(quote.totals.deviceSubtotalCents)} 元</Text>
          </div>
          {quote.totals.feeTotalCents !== 0 ? (
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <Text type="secondary">服务及其他费用</Text>
              <Text>{formatYuan(quote.totals.feeTotalCents)} 元</Text>
            </div>
          ) : null}
          <div style={{ height: 1, background: tk.colorSplit }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Text strong>报价总计</Text>
            <Text strong style={{ fontSize: 22, color: tk.colorPrimary }}>{formatYuan(quote.totals.grandTotalCents)} 元</Text>
          </div>
        </Space>
      </Card>

      <Card
        title="报价确认"
        size="small"
        extra={<Tag color={QUOTE_RECEIPT_COLOR[status]} style={{ marginInlineEnd: 0 }}>{QUOTE_RECEIPT_TEXT[status]}</Tag>}
        styles={{ body: { padding: '14px 18px' } }}
      >
        <Space orientation="vertical" size={10} style={{ width: '100%' }}>
          {receipt?.firstViewedAt ? (
            <Text type="secondary" style={{ fontSize: 12 }}>首次查看：{quoteTime(receipt.firstViewedAt)}</Text>
          ) : null}
          {answered ? (
            <>
              {receipt?.confirmedAt ? (
                <Text type="secondary" style={{ fontSize: 12 }}>回复时间：{quoteTime(receipt.confirmedAt)}</Text>
              ) : null}
              {receipt?.customerNote ? (
                <Text style={{ fontSize: 13 }}>你的备注：{receipt.customerNote}</Text>
              ) : null}
              <Text type="secondary" style={{ fontSize: 12, lineHeight: 1.7 }}>
                已经收到你的回复。如需调整价格或配置，请直接联系门店，他们会发来新一版报价。
              </Text>
            </>
          ) : (
            <>
              <Text type="secondary" style={{ fontSize: 12, lineHeight: 1.7 }}>
                看过没问题就点「确认报价」；有需要调整的地方，点「有疑问 / 申请调整」并写下说明，门店会联系你。
              </Text>
              <Input.TextArea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="选填：想调整的地方（例如某房间少一台、想换型号）"
                maxLength={500}
                showCount
                autoSize={{ minRows: 2, maxRows: 5 }}
                style={{ fontSize: 14 }}
              />
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <Button
                  type="primary"
                  loading={submitting}
                  onClick={() => void submit('confirmed')}
                  style={{ minHeight: 48, minWidth: 160, flex: 1, fontWeight: 700 }}
                >
                  确认这份报价
                </Button>
                <Button
                  loading={submitting}
                  onClick={() => void submit('needs_adjustment')}
                  style={{ minHeight: 48, minWidth: 160, flex: 1 }}
                >
                  有疑问 / 申请调整
                </Button>
              </div>
            </>
          )}
          {notice ? <Text style={{ fontSize: 12, color: tk.colorPrimary }}>{notice}</Text> : null}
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
