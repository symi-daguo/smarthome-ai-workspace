import { Modal, Typography } from 'antd';
import type { ReactNode } from 'react';
import { legalDocOf } from '../lib/legalDocs';

const { Text } = Typography;

interface LegalDocModalProps {
  /** null = 关闭 */
  docKey: 'terms' | 'privacy' | null;
  onClose: () => void;
}

/**
 * 《用户协议》/《隐私政策》弹窗（1.7.19）。
 *
 * 取代登录页原先那两个 `onClick={e => e.preventDefault()}` 的死链：
 * 必须勾选才能登录，却点不开任何内容 —— 这既是缺陷，也让「已阅读并同意」失去意义。
 * 正文随前端分发（`lib/legalDocs.ts`），不引外链、不请求接口，离线可读。
 */
export function LegalDocModal({ docKey, onClose }: LegalDocModalProps): ReactNode {
  const doc = docKey ? legalDocOf(docKey) : null;
  return (
    <Modal
      open={Boolean(doc)}
      onCancel={onClose}
      footer={null}
      width={640}
      title={doc?.title}
      // 正文较长：弹窗自身滚动，移动端不满屏溢出
      styles={{ body: { maxHeight: 'min(64vh, 520px)', overflowY: 'auto', paddingRight: 4 } }}
      destroyOnHidden
    >
      {doc ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Text type="secondary" style={{ fontSize: 12, lineHeight: 1.7 }}>{doc.summary}</Text>
          {doc.sections.map((section) => (
            <section key={section.heading}>
              <Text strong style={{ fontSize: 13, display: 'block', marginBottom: 4 }}>{section.heading}</Text>
              {section.paragraphs.map((p) => (
                <Text key={p} style={{ fontSize: 13, lineHeight: 1.8, display: 'block', marginBottom: 4 }}>
                  {p}
                </Text>
              ))}
            </section>
          ))}
        </div>
      ) : null}
    </Modal>
  );
}
