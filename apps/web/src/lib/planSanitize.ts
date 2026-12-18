/**
 * 客户版文案净化。
 *
 * 为什么要做：方案交付客户前，文案里混着「待确认」「资料缺口」「TBD」这类**内部语句**——
 * 客户看到"此处待现场核实"会直接当成方案没做完，是投诉源。
 *
 * 实现分三层，缺一层都会漏：
 * 1. 行级正则：命中"待办语句"的整行剔除
 * 2. 块级跳过：「待确认事项：」这种小节标题之后的整块都跳过，直到遇到「已确认：」这类结论行
 * 3. 纯占位行：「暂无」「---」这类整行占位符也要剔除（正则匹配不到）
 *
 * 被剔除的内容不是丢掉，而是原样返回给调用方，由界面折叠展示——
 * 让门店知道自己这边"还有什么没填"，而不是以为系统吃了内容。
 *
 * 设计依据：replica/audit-2026-10-13.md §7.20（记录了对照实现与两处刻意改进）
 */

import type { PlanPage } from '../data/planThemes';

/** 行级待办语句 */
const CUSTOMER_PENDING = new RegExp(
  // 「待确认」「待客户补充」「待现场核实」等
  '待\\s*(?:(?:客户|业主|现场|后续|进一步|最终|上门|到场)\\s*)*'
  + '(?:确认|补充|补齐|补|核实|核验|复核|核对|核价|报价|评估|协商|测量|定|填写|提供|沟通|完善)'
  + '|尚未(?:提供|确认|明确|确定)'
  + '|未(?:提供|确认|明确|确定|填写|核实|核验|复核)'
  + '|暂无(?:资料|数据|信息|依据|报价|预算)'
  // 注意三个否定回顾：「无需确认」「不再需要核实」是结论不是待办，不能删。
  // 常见写法只写了 (?<!无)(?<!不)，漏了「不再」——因为 lookbehind 只看紧邻的一个字符，
  // 「不再需要核实」里"需要核实"前面是"再"，保护失效，整句会被误杀。
  // 这里补上 (?<!再)，少一次误删。
  + '|(?<!无)(?<!不)(?<!再)(?:需|需要|须|尚需|仍需|有待)'
  + '(?:客户|业主|现场|后续|进一步|结合原图和现场|结合现场|再|予以|进行|具体条件|条件)*\\s*'
  + '(?:确认|核实|核验|复核|核对|补充)'
  + '|(?:确认|核实|核验)后'
  // 行尾出现「：暂无」「：不详」也算占位
  + '|[：:]\\s*(?:不详|未知|暂无|暂缺|待补|[-—–/])\\s*$'
  // 「本页无待办事项，全部内容已确认」是结论，不是待办。
  // 否定保护只看紧邻一个字符，所以「无 / 没有 / 不含」要各写一次；
  // 与 apps/api/src/plans/plan-preflight.service.ts 的 PENDING 判据保持同一口径。
  + '|(?<!无)(?<!没有)(?<!不含)(?:资料缺口|待办)'
  + '|(?<!无)(?<!没有)TBD'
  // 内部工作标记：1.7.15 补。裸「内部」不能一律删 ——
  // 「柜体内部照明」「室内部分」都是正当的智能家居措辞；只认内部**标记**（带冒号或以备注/核对开头）。
  + '|内部(?:备注|核对|说明|沟通|记录)|^内部[:：]'
  + '|草稿'
  + '|TODO|XXX',
  'i',
);

/** 进入「整块跳过」的标题行 */
const SKIP_HEADING = /^(?:待确认事项|待补充资料|内部核对)[：:]?\s*$/;

/** 结束跳过、恢复输出的结论行 */
const RESUME_HEADING = /^(?:已确认|已提供|本次优先|可选升级|预留后做|下一步)\s*[：:]/;

/** 整行都是占位符（「暂无」「未知」「---」等），正则可能匹配不到，要单独判 */
const PLACEHOLDER_ONLY = /^(?:暂无|未知|不详|待补|[-—–/])+$/;

export interface SanitizeResult {
  /** 可给客户看的正文 */
  text: string;
  /** 被剔除的原始行，供门店自己核对（界面折叠展示，不进客户版） */
  removed: string[];
}

/**
 * 把一段文案拆成「客户可见」与「内部待办」两部分。
 *
 * @param value 原始文案（字段值）
 * @param keepStructural 是否保留纯结构标签。只对「页型」放行——
 *   它是结构标签（封面/空间/场景/预算），不是给客户读的句子，过滤掉会让排版缺块。
 */
export function sanitizeForCustomer(value: unknown, keepStructural = false): SanitizeResult {
  const removed: string[] = [];
  if (keepStructural) return { text: String(value ?? '').trim(), removed };
  let skip = false;
  const kept = String(value ?? '')
    .split(/\r?\n/)
    .filter((line) => {
      if (SKIP_HEADING.test(line.trim())) {
        skip = true;
        removed.push(line);
        return false;
      }
      if (skip) {
        if (RESUME_HEADING.test(line)) {
          skip = false;
        } else {
          if (line.trim()) removed.push(line);
          return false;
        }
      }
      const t = line.trim();
      if (CUSTOMER_PENDING.test(line) || PLACEHOLDER_ONLY.test(t)) {
        if (t) removed.push(line);
        return false;
      }
      return true;
    })
    .join('\n')
    .trim();
  return { text: kept, removed };
}

/** 只要客户可见正文时的便捷封装 */
export function customerText(value: unknown): string {
  return sanitizeForCustomer(value).text;
}

/**
 * 一整页的客户版净化：五个可见字段走同一套规则。
 *
 * 为什么收成一个函数：16:9 画布（PlanSlide）与手机纵向卡片（PlanSlideStack）
 * 是两个渲染出口，净化各写一遍就必然漏 —— 1.7.15 实测 390 竖屏卡片漏了
 * subtitle / quote / bullets，「待客户确认：…」照样显示在客户手机上，
 * 而同一页在桌面分享页里已经被剔掉了。**同一个页面在不同屏幕上手写两遍净化，
 * 就等于两份口径**；现在两个出口都只调这一个函数。
 *
 * 净化后为空时的处理要分字段：
 * - **标题**退回原文 —— 宁可多显示一句，也不要标题凭空消失；
 * - **副标题 / 正文 / 引言**保持空（页面就不显示这一块）——
 *   这里原来也写成「空则退回原文」，结果一整句都是待办时（实测副标题就是
 *   「待客户确认：暗装底盒位置」）净化等于没做：剔光了又原样塞回去。
 *   这两类字段对客户是可选的，空着比露出内部语句好。
 */
export function customerPage(raw: PlanPage): PlanPage {
  return {
    ...raw,
    heading: customerText(raw.heading) || raw.heading,
    subtitle: customerText(raw.subtitle),
    body: customerText(raw.body),
    quote: customerText(raw.quote),
    bullets: raw.bullets.map((b) => customerText(b)).filter(Boolean),
  };
}
