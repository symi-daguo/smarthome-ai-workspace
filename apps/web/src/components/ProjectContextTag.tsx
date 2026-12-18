import { Tag } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';

/** 项目详情里本组件用到的字段（其余字段不取，避免与项目页的完整类型耦合） */
interface ProjectBrief {
  id: string;
  name: string;
  customer: { name?: string; phone?: string } | null;
}

export interface ProjectContext {
  id: string;
  name: string;
  customerName: string;
  customerPhone: string;
}

/**
 * 读一次项目详情（`GET /api/projects/:id`）。
 *
 * 为什么要有：从项目工作区点「新建报价 / 生成方案 / 点位布局」进来时，
 * 页面上除了 URL 里的 `projectId` 之外**看不出自己属于哪个项目** ——
 * 用户开三个标签页做三件事，标题全一样，改错了才知道串了。
 *
 * 失败只返回 null，不抛错、不弹提示：这是「锦上添花」的上下文，
 * 拿不到不该把主流程（报价 / 方案 / 点位）拦下来。
 */
export function useProjectContext(projectId?: string | null): ProjectContext | null {
  const [ctx, setCtx] = useState<ProjectContext | null>(null);
  useEffect(() => {
    if (!projectId) {
      setCtx(null);
      return;
    }
    let alive = true;
    void api<ProjectBrief>(`/api/projects/${projectId}`)
      .then((p) => {
        if (!alive) return;
        setCtx({
          id: p.id,
          name: p.name,
          customerName: p.customer?.name ?? '',
          customerPhone: p.customer?.phone ?? '',
        });
      })
      .catch(() => {
        /* 读不到就只显示「所属项目」四个字，不打断页面 */
      });
    return () => {
      alive = false;
    };
  }, [projectId]);
  return ctx;
}

/**
 * 「所属项目」标签：显示项目名，点一下回项目工作区。
 *
 * 没有 `projectId`（老路径直接进报价 / 方案）时什么都不渲染 ——
 * 不能出现一个「无所属项目」的空标签。
 */
export function ProjectContextTag({ projectId }: { projectId?: string | null }): ReactNode {
  const navigate = useNavigate();
  const ctx = useProjectContext(projectId);
  if (!projectId) return null;
  return (
    <Tag
      color="blue"
      style={{ marginInlineEnd: 0, cursor: 'pointer' }}
      onClick={() => navigate(`/projects/${projectId}`)}
      title="回到项目工作区"
    >
      所属项目：{ctx?.name || '打开项目'}
    </Tag>
  );
}
