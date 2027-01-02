import type { ReactNode } from 'react';
import { useBranding } from '../lib/branding';
import { formatYuan } from '../lib/format';

import { FIXED_COLOR } from '../theme/tokens';
export interface QuoteDocItem {
  room?: string;
  name: string;
  spec?: string;
  unit: string;
  qty: number;
  unitPriceCents: number;
  subtotalCents: number;
  note?: string;
}

export interface QuoteDocFee {
  name: string;
  mode: string;
  rateBp: number;
  fixedAmountCents: number;
  amountCents: number;
}

export interface QuoteDocData {
  title: string;
  quoteNo: string;
  revision: number;
  status?: string;
  issuedAt?: string | null;
  customerName: string;
  customerPhone?: string;
  projectName?: string;
  priceMode: string;
  items: QuoteDocItem[];
  fees: QuoteDocFee[];
  totals: {
    deviceSubtotalCents: number;
    feeTotalCents: number;
    grandTotalCents: number;
  };
  /** 报价有效期（天），默认 30 */
  validDays?: number;
}

function dateText(iso?: string | null): string {
  if (!iso) return new Date().toLocaleDateString('zh-CN');
  return new Date(iso).toLocaleDateString('zh-CN');
}

function feeModeText(fee: QuoteDocFee): string {
  if (fee.mode === 'percent') return `设备小计的 ${(fee.rateBp / 100).toFixed(2)}%`;
  if (fee.mode === 'none') return '不另收费';
  return '固定金额';
}

const STATUS_TEXT: Record<string, string> = {
  draft: '草稿',
  issued: '已定稿',
  accepted: '客户已接受',
  rejected: '客户已拒绝',
  void: '已作废',
};

/**
 * 报价单文档视图（1.7.4）。
 *
 * 一张 A4 纸：抬头、客户与项目、设备清单、费用、合计、付款方式、质保、签章位。
 * 数据来自现有 `QuoteDetail`（与客户分享页同源，不新建版本表、不改数据结构）；
 * 打印由 `printQuoteDocument()` 触发，styles.css 只保留这张纸，外壳不进入 PDF。
 *
 * `flatRooms`：打印时按行显示房间名，不用 `rowSpan` 合并。
 * 原因：一个房间 30 行就是 `rowSpan=30` 的单元格，它无法跨页拆分，
 * 浏览器会把整块推到下一页 —— 第一页只剩抬头与表头（实测打印出 3 页，
 * 第一页只有 177 个字符）。打印件里每行自带房间名，反而更容易核对。
 */
export function QuoteDocument({ data, flatRooms = false }: { data: QuoteDocData; flatRooms?: boolean }): ReactNode {
  const branding = useBranding();
  const validDays = data.validDays ?? 30;
  const total = data.totals.grandTotalCents;
  const deposit = Math.round(total * 0.5);
  const beforeEntry = Math.round(total * 0.4);
  const afterAcceptance = Math.max(0, total - deposit - beforeEntry);

  // 按房间分组；屏幕上只在一组的第一行显示房间（rowSpan），
  // 打印件用 flatRooms 逐行显示，避免大 rowSpan 把整块推到下一页。
  const groups: { room: string; rows: QuoteDocItem[] }[] = [];
  for (const item of data.items) {
    const room = (item.room ?? '').trim() || '未分房间';
    const last = groups[groups.length - 1];
    if (last && last.room === room) last.rows.push(item);
    else groups.push({ room, rows: [item] });
  }

  return (
    <div className="quote-doc-sheet" data-quote-doc>
      {/* 抬头 */}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start' }}>
        <div>
          <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: 0.5 }}>{data.title || '智能家居方案报价单'}</div>
          <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 2 }}>{branding.name}</div>
        </div>
        <div style={{ textAlign: 'right', fontSize: 11, lineHeight: 1.7 }}>
          <div>单号：{data.quoteNo || '—'}</div>
          <div>版本：第 {data.revision} 版</div>
          <div>日期：{dateText(data.issuedAt)}</div>
          <div>状态：{STATUS_TEXT[data.status ?? 'draft'] ?? data.status ?? '草稿'}</div>
        </div>
      </div>

      <div style={{ height: 1, background: FIXED_COLOR.docRule, margin: '10px 0 12px' }} />

      {/* 客户与项目 */}
      <table style={{ marginBottom: 12 }}>
        <tbody>
          <tr>
            <th style={{ width: '18%' }}>客户</th>
            <td style={{ width: '32%' }}>{data.customerName || '—'}</td>
            <th style={{ width: '18%' }}>联系电话</th>
            <td style={{ width: '32%' }}>{data.customerPhone || '—'}</td>
          </tr>
          <tr>
            <th>项目</th>
            <td colSpan={3}>{data.projectName || '—'}</td>
          </tr>
          <tr>
            <th>计价口径</th>
            <td colSpan={3}>{data.priceMode === 'project' ? '工程价' : '官方指导价'}</td>
          </tr>
        </tbody>
      </table>

      {/* 设备清单 */}
      <div style={{ fontWeight: 600, margin: '10px 0 6px' }}>设备与材料清单</div>
      <table>
        <colgroup>
          <col style={{ width: '12%' }} />
          <col style={{ width: '31%' }} />
          <col style={{ width: '8%' }} />
          <col style={{ width: '7%' }} />
          <col style={{ width: '14%' }} />
          <col style={{ width: '14%' }} />
        </colgroup>
        <thead>
          <tr>
            <th>房间</th>
            <th>产品 / 规格</th>
            <th>单位</th>
            <th>数量</th>
            <th style={{ textAlign: 'right' }}>单价（元）</th>
            <th style={{ textAlign: 'right' }}>小计（元）</th>
          </tr>
        </thead>
        <tbody>
          {groups.length === 0 ? (
            <tr>
              <td colSpan={6} style={{ textAlign: 'center', color: 'var(--color-text-muted)' }}>本单尚未加入设备</td>
            </tr>
          ) : groups.map((group) => (
            group.rows.map((item, index) => (
              <tr key={`${group.room}-${index}-${item.name}`}>
                {index === 0 || flatRooms ? <td rowSpan={flatRooms ? undefined : group.rows.length}>{group.room}</td> : null}
                <td>
                  <div>{item.name}</div>
                  {item.spec ? <div style={{ color: 'var(--color-text-secondary)', fontSize: 10 }}>{item.spec}</div> : null}
                  {item.note ? <div style={{ color: 'var(--color-text-muted)', fontSize: 10 }}>备注：{item.note}</div> : null}
                </td>
                <td>{item.unit || '台'}</td>
                <td style={{ textAlign: 'right' }}>{item.qty}</td>
                <td style={{ textAlign: 'right' }}>{formatYuan(item.unitPriceCents)}</td>
                <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatYuan(item.subtotalCents)}</td>
              </tr>
            ))
          ))}
        </tbody>
      </table>

      {/* 费用 */}
      {data.fees.length ? (
        <>
          <div style={{ fontWeight: 600, margin: '12px 0 6px' }}>服务及其他费用</div>
          <table>
            <thead>
              <tr>
                <th>费用名称</th>
                <th style={{ width: '26%' }}>计费方式</th>
                <th style={{ width: '20%', textAlign: 'right' }}>金额（元）</th>
              </tr>
            </thead>
            <tbody>
              {data.fees.map((fee) => (
                <tr key={fee.name}>
                  <td>{fee.name}</td>
                  <td>{feeModeText(fee)}</td>
                  <td style={{ textAlign: 'right' }}>{formatYuan(fee.amountCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}

      {/* 合计 */}
      <table style={{ marginTop: 12 }}>
        <tbody>
          <tr>
            <th style={{ width: '34%' }}>设备合计</th>
            <td style={{ textAlign: 'right' }}>{formatYuan(data.totals.deviceSubtotalCents)} 元</td>
          </tr>
          <tr>
            <th>服务及其他费用</th>
            <td style={{ textAlign: 'right' }}>{formatYuan(data.totals.feeTotalCents)} 元</td>
          </tr>
          <tr>
            <th style={{ fontSize: 12 }}>报价总计</th>
            <td style={{ textAlign: 'right', fontSize: 16, fontWeight: 700 }}>{formatYuan(data.totals.grandTotalCents)} 元</td>
          </tr>
        </tbody>
      </table>

      {/* 条款 */}
      <div style={{ marginTop: 14, fontSize: 10.5, lineHeight: 1.75 }}>
        <div style={{ fontWeight: 600, marginBottom: 4 }}>付款方式</div>
        <div>
          签约定金 50%（{formatYuan(deposit)} 元）；设备进场前 40%（{formatYuan(beforeEntry)} 元）；
          验收合格后 10%（{formatYuan(afterAcceptance)} 元）。具体以双方合同为准。
        </div>
        <div style={{ fontWeight: 600, margin: '8px 0 4px' }}>质保与售后</div>
        <div>
          设备按厂家质保执行，施工与调试质保 2 年；非人为损坏免费维修，
          质保期内响应时间以门店承诺为准。软件与场景配置在交付时现场演示确认。
        </div>
        <div style={{ fontWeight: 600, margin: '8px 0 4px' }}>有效期</div>
        <div>本报价自出具之日起 {validDays} 天内有效，逾期价格与库存可能调整。</div>
      </div>

      {/* 签章位 */}
      <div className="quote-doc-sign">
        <div>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>客户确认</div>
          <div style={{ color: 'var(--color-text-secondary)' }}>签字：</div>
          <div style={{ color: 'var(--color-text-secondary)', marginTop: 6 }}>日期：</div>
        </div>
        <div>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>门店盖章</div>
          <div style={{ color: 'var(--color-text-secondary)' }}>盖章：</div>
          <div style={{ color: 'var(--color-text-secondary)', marginTop: 6 }}>日期：</div>
        </div>
      </div>

      <div style={{ marginTop: 10, fontSize: 10, color: 'var(--color-text-muted)', textAlign: 'center' }}>
        本报价由 {branding.name} 生成 · 价格与配置以现场确认为准，实际成交价以合同为准。
      </div>
    </div>
  );
}

/**
 * 打印当前报价单：只输出 A4 纸，隐藏应用外壳与弹窗遮罩。
 * `afterprint` 后移除标记，避免影响下一次普通打印（例如方案打印页）。
 */
export function printQuoteDocument(): void {
  const { body } = document;
  body.classList.add('printing-quote');
  let cleaned = false;
  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    body.classList.remove('printing-quote');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  // 个别浏览器不触发 afterprint（或打印对话框被立即关闭），兜一层
  window.setTimeout(cleanup, 1500);
}
