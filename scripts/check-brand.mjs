/**
 * 品牌与开源合规闸门。
 *
 * 背景：项目最早参考过一款商业产品的功能形态（clean-room：只学功能与交互模式，
 * 不取第三方的代码 / 素材 / 文案 / 商标）。公开发布前必须能**证明**这件事，
 * 而且要能持续证明 —— 所以把「有没有漏进第三方品牌痕迹」做成机器闸门，
 * 而不是靠人记得检查。
 *
 * 扫 git 已跟踪文件，查四类：
 *   1. 第三方注册商标符号（跟在名字后面的 U+00AE / U+2122）
 *   2. 第三方公司名（有限公司 / 股份公司 / Inc. / Corp. / Ltd.）
 *   3. 本机绝对路径链接（file:///Volumes/... 在 GitHub 上点不开，还公开本机目录结构）
 *   4. 未登记的外链域名 —— 白名单只放「公开模型 API / 包 registry / 官方文档」，
 *      出现新域名必须人工确认后加白名单。新域名 = 一次显式审查，不是障碍。
 *
 * **只扫 git 已跟踪的文件**（`git ls-files`），不扫工作区 ——
 * 工作区里可能留着已被 .gitignore 排除的本地材料（过程记录），
 * 扫工作区会误判；干净克隆（= CI 与别人克隆下来）才是交付物。
 *
 * 用法：node scripts/check-brand.mjs
 */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 允许出现的域名。
 * 原则：只放**公开服务**（模型厂商 API、镜像仓库、官方文档站、本机开发域名）。
 * 任何第三方商业平台的域名都不该出现在这里。
 */
const ALLOWED_DOMAINS = new Set([
  // 模型厂商 API
  'api.minimaxi.com', 'platform.minimaxi.com',
  'api.openai.com', 'platform.openai.com',
  'api.deepseek.com', 'platform.deepseek.com',
  'api.moonshot.cn', 'platform.moonshot.cn',
  'open.bigmodel.cn',
  'dashscope.aliyuncs.com',
  'bailian.console.aliyun.com',
  // 包仓库与镜像
  'registry.npmjs.org', 'www.npmjs.com', 'registry.npmmirror.com',
  // 公共镜像仓库（Docker Hub 不可达时的备选源，见 docker-compose.yml 的镜像来源说明）
  'ghcr.io', 'quay.io',
  // Prisma 官方引擎二进制分发站（@prisma/fetch-engine 的默认下载源）
  'binaries.prisma.sh',
  // Node.js 官方发布索引（核实「当前 LTS 是哪条线」的唯一事实来源）
  'nodejs.org',
  // Apple 公证链路（notarytool / stapler / 票据交付）的官方端点。
  // 这些是**公证基础设施**，任何 macOS 开发者都要用，属于公开服务 ——
  // 文档里要写清「哪些域名必须绕过代理」，不写就没法照着配。
  // 注意：这是 Apple 的服务地址，不是「借鉴自谁」的痕迹。
  'api.apple-cloudkit.com', 'appstoreconnect.apple.com', 'notarytool.apple.com',
  'timestamp.apple.com', 'sequoia.apple.com', 'seed-sequoia.siri.apple.com',
  // 代码托管与官方文档
  // objects.githubusercontent.com 是 GitHub Release 下载的真实分发端点
  // （browser_download_url 会 302 到它），与 uploads.github.com 同一族 ——
  // 都是 GitHub 自己的公开服务，不是第三方商业平台。
  'github.com', 'api.github.com', 'uploads.github.com', 'objects.githubusercontent.com', 'www.w3.org', 'json.schemastore.org', 'www.prisma.io', 'itunes.apple.com',
  // 开源项目公开元数据：raw.githubusercontent.com 用于逐项目核对 LICENSE 原文；
  // img.shields.io 是 Shields 的公开展示徽章端点（星标数等量级口径）
  'raw.githubusercontent.com', 'img.shields.io',
  // changedetection.io：Apache-2.0 开源项目（自部署监测工具）的项目主页，
  // 在对标研究里按项目名出现，属「公开项目/官方文档」而非第三方商业平台
  'changedetection.io',
  // 公开地理数据服务（与 OSM 同类的开放数据端点，运行时按需拉取，非第三方商业产品）：
  // geo.datav.aliyun.com 提供行政区划边界（城市轮廓，数据截至 2026-12-31）；
  // overpass-api.de / overpass.openstreetmap.fr 是 OpenStreetMap Overpass 查询端点（小区按名检索，ODbL）
  'geo.datav.aliyun.com', 'overpass-api.de', 'overpass.openstreetmap.fr',
  // 本机开发与示例
  'host.docker.internal', 'localhost',
  // 自有展示站域名（docs/showcase 部署在 www.cnsymi.cn 子路径）与工信部备案查询站（页脚备案号链接）
  'www.cnsymi.cn', 'beian.miit.gov.cn',
  // 社区行为准则原文站（CODE_OF_CONDUCT 引用 Contributor Covenant 2.1；CC BY 4.0 公开标准文本）
  'www.contributor-covenant.org',
  // 开源许可正文站点：LICENSE 里需要给出许可原文 URL（AGPL 要求随附）
  'gnu.org', 'www.gnu.org', 'fsf.org', 'www.fsf.org', 'polyformproject.org',
  // ODbL 许可原文（Open Data Commons 官方许可站点；十段线数据按 ODbL 提供，见 LICENSE-ODbL）
  'opendatacommons.org', 'www.opendatacommons.org',
  // example.com 是 RFC 2606 保留的示例域名（连同其子域），
  // 专门留给文档与示例用，不是真实商业平台 —— 可以进白名单。
  'example.com', 'work.example.com', 'evil.example', 'ollama.com', 'xxx.runpod.ws',
  // 本地模型服务与官方文档
  'lmstudio.ai', 'docs.vllm.ai', 'www.apple.com',
  // 源码注释里出现的模型厂商 API 与镜像站（与上面同一批服务，只是写在代码注释里）
  'com.minimax.agent.cn', 'platform.minimax.io', 'mirror.ccs.tencentyun.com', 'ghcr.io',
  // 开源地图底图：OpenFreeMap（开源项目，免费无 Key）与 OpenStreetMap（ODbL 数据源）。
  // 署名是许可要求，不是「借鉴痕迹」；tiles.* 是瓦片分发端点。
  'openfreemap.org', 'tiles.openfreemap.org', 'www.openstreetmap.org', 'openstreetmap.org',
]);

/**
 * 允许出现这些模式字面量的文件。
 * 只有闸门自身：模式必须写在这里才能生效。
 * 除它之外，任何文件出现商标标记 / 公司名 / 本机路径 / 过程自述措辞都算问题 ——
 * 连合规文档本身也不例外，它要解释这些概念时用别的说法。
 */
const PATTERN_EXEMPT = new Set(['scripts/check-brand.mjs']);

/**
 * 法律正文豁免：LICENSE 是 AGPL-3.0 的**逐字标准正文**，里面必然出现
 * 「Free Software Foundation, Inc.」与 fsf.org —— 那是许可文本的一部分，
 * 删改会破坏许可有效性，不属于「本项目夹带第三方品牌」。
 * 只豁免公司名这一项；商标符号 / 本机路径 / 过程自述仍照常检查。
 */
const LEGAL_TEXT = new Set(['LICENSE']);

// 注册商标符号：必须紧跟在名字后面才算「商标标记」，
// 单独出现在正文里（例如合规文档里解释这个符号）不算。
const TM_MARK = /[\p{L}\p{N}][®™]/u;
// 公司名：中文用「有限公司 / 有限责任公司 / 股份有限公司」，英文用词边界
const COMPANY_CN = /[\p{Script=Han}]{2,}(?:有限责任公司|股份有限公司|有限公司|股份公司)/u;
const COMPANY_EN = /\b(?:Inc|Corp|Ltd)\.\s/g;
// 本机绝对路径链接。
// 必须带**真实的用户名段**才算命中：`file:///Volumes/<用户名>/...` 是坏链接；
// 而 AGENTS.md / CHANGELOG 里为了说明「别这么写」而出现的 `file:///Volumes/...`
// 与 `file:///Volumes/<本机用户名>/...` 是反例，不该被当成坏链接。
const LOCAL_FILE_URL = /file:\/\/\/(?:Volumes|Users)\/[A-Za-z0-9._-]+\//g;

// 公开仓库里不该出现的「过程自述」与「参照措辞」。
// 公开文档要讲清楚**产品是什么、怎么用**，不是讲我们怎么来的 ——
// 那种叙述既暴露内部分析过程，也让读者误以为代码是搬来的。
// 模式里的英文缩写用词边界：README 里含该缩写但不是独立单词，不会误判。
//
// 「对标」的处理（2026-10 改）：只拦「对标站」，**放行裸的「对标」**。
// 原因：「对标账号情报」是本产品自己的功能名（用户配置要盯的对标账号 →
// 采集热门内容 → 映射到我们业务），正文、界面、接口、文档里都要用这个词。
// 早先的正则 `对标(?!题)` 会把功能名一起拦掉，等于功能没法叫自己的名字。
// 真正的第三方产品名由下面的商标词表与域名白名单负责拦，
// 不需要靠「对标」这两个字来兜底。
const PROCESS_NARRATION = /\bREA\b|逆向|反编译|参考站|对标站|目标系统|目标站|原系统|同类产品/g;

/**
 * 自曝「借鉴来源」的措辞：**借鉴动词 + 大写英文专有名词**。
 *
 * 为什么不能只拦动词：中文工程语境里「照抄上一轮的结论」「照搬本文」
 * 「校验范式照抄既有的 bindVideos」全是正常用法（照抄**自己**的代码），
 * 逐字拦动词会一天误报十几次 —— 闸门天天误报就等于没有闸门。
 * 而「照搬 <某个开源项目> 的做法」这种句子才是真问题：
 * **动词后面跟的是别人的产品名**。
 *
 * 所以判据落在两个条件同时成立上：动词 ∈ {照搬, 照抄, 仿照}，且紧跟一个
 * 大写开头的英文专有名词（许可证缩写与 README 这类通用词排除在外）。
 *
 * ── 反向测试样例（放在这里，不写在文档里）──────────────────────
 * 本文件在 PATTERN_EXEMPT 里，带具体名字的样例写在这里不会被自己抓到；
 * 写进任何 .md 都会被下面的规则命中 —— 连举例都不该在公开文档里出现
 * 具体的第三方产品名。
 *
 *   # 往任一受跟踪文件里追加一行「// 照搬 <某个开源项目> 的做法」
 *   # 期望：精确报 1 条「出现自曝借鉴来源的措辞」，撤掉后恢复全绿。
 *
 * 裸域名检测的反向测试样例同理：
 *   # 往任一受跟踪文件里追加一行「// 实测于 <某个第三方域名>」
 *   # 期望：报「出现未登记域名」，撤掉后恢复全绿。
 * ─────────────────────────────────────────────────────────────
 */
/**
 * 第三方品牌词（大小写不敏感）：本仓库自行脱敏后不再使用这些词。
 *
 * 为什么要有这一条，而不是靠上面的商标符号 / 公司名 / 域名来兜：
 * 那三条只认「符号化」的痕迹。一个品牌名当作普通英文单词写在
 * 版权行、appId、示例数据或说明注释里时，三条规则一条都不命中 ——
 * 而这恰恰是最常见的漏法（2026-12-01 审查就靠人工翻出来的）。
 *
 * 所以这里把品牌词当作**字面量**拦：出现即失败，不看上下文。
 * 判据要写成「本项目不再使用的词」，而不是「像品牌的词」——后者无法机器判定。
 *
 * **受控词表的边界**（2026-12 第二次收紧）：
 * 只放「智能家居 / 消费电子品牌与生态名」，**不放依赖名**。
 * ComfyUI / Prisma / Tauri / Electron / React 这些是构建与运行时依赖，
 * 文档与代码里必须能正常写；把它们当品牌词拦掉，等于让项目没法描述自己的技术栈。
 *
 * **边界只认词本身，不认账号名**（2026-12-01 修正）：仓库地址里的 `symi-daguo`
 * 是 GitHub 账号，不是品牌词 —— 它是链接能否点开的前提，必须能出现在 README 里。
 * 连字符在正则里算「词内字符」，所以 `symi-daguo` 里的 `symi` 因后接 `-` 而不命中；
 * 单独出现的 `SYMI`（后接空格、中文、行尾）照样命中。
 * 这就是「只改匹配边界、不放宽判据」：换掉账号名会 404，换掉品牌词才是脱敏目标。
 *
 * 反向测试样例：往任一受跟踪文件里追加一行单独出现的品牌词，期望报
 * 「出现第三方品牌词」，撤掉后恢复全绿；追加含账号名的仓库地址则不报。
 */
/** 英文品牌词：前后不能是标识符字符（`poppler` 里的 `opple` 不算命中） */
const BRAND_LATIN = [
  'symi', 'xiaomi', 'mijia', 'redmi', 'yeelight', 'tuya', 'aqara', 'orvibo',
  'homekit', 'harmonyos', 'smartthings', 'control4', 'crestron', 'lutron', 'opple',
];
/** 中文品牌词：中文没有词边界，只能整串命中 */
const BRAND_CN = [
  '亖米', '小米', '米家', '红米', '华为', '鸿蒙', '绿米', '欧瑞博', '西门子',
  '小度', '天猫精灵', '繁星', '睿光',
];

/**
 * 受控品牌词表（大小写不敏感）。
 *
 * 三条要小心的地方，都是实测出来的：
 * 1. **英文词必须卡词边界**：`opple` 会命中 `pdftoppm(poppler)`，
 *    不卡边界的词表会把正常技术注释判成品牌痕迹（闸门天天误报等于没有闸门）。
 * 2. **中文里有正常词义的不能裸拦**：`涂鸦` 在本项目里是「客户在图上涂鸦选区」
 *    这个功能动作（`CHANGELOG` 与画布相关文案都在用），只有跟
 *    「生态 / 云 / 平台 / IoT / 智能」组合时才是厂商名；`易来`、`小爱`
 *    同理要排掉「交易 / 贸易 / 容易」「小爱心 / 小爱情」这类正常组合。
 * 3. **开放标准不是品牌**：Zigbee / Matter / Thread / KNX / Modbus / Wi-Fi
 *    是公开标准名，代码与文档必须能正常写，绝不进词表；
 *    依赖名（ComfyUI / Prisma / Electron / React…）同理。
 */
const BRAND_WORDS = new RegExp(
  [
    String.raw`(?<![\w-])(?:${BRAND_LATIN.join('|')})(?![\w-])`,
    String.raw`(?<![交易贸容])易来`,
    String.raw`小爱(?!心|情|好)`,
    // 「西蒙」与行政区划名「海西蒙古族藏族自治州」（全国城市清单）重叠：只有脱离这两个字才是品牌词
    String.raw`(?<!海)西蒙(?!古)`,
    String.raw`涂鸦(?:生态|云|平台|IoT|智能)`,
    BRAND_CN.join('|'),
  ].join('|'),
  'gi',
);

/**
 * 自曝「借鉴来源」的措辞：**借鉴动词 + 专有名词**。
 *
 * 动词范围：借鉴 / 参考 / 照搬 / 照抄 / 仿照。
 * 为什么不能只拦动词：中文工程语境里「参考上一轮的结论」「照搬本文」
 * 「校验范式照抄既有的 bindVideos」全是正常用法（参考 / 照抄**自己**的代码），
 * 逐字拦动词会一天误报十几次 —— 闸门天天误报就等于没有闸门。
 * 而「参考 <某个开源项目> 的做法」这种句子才是真问题：
 * **动词后面跟的是别人的产品名**。
 *
 * 所以判据落在两个条件同时成立上：动词 ∈ 上面五个，且紧跟一个
 * 大写开头的英文专有名词或受控品牌词（许可证缩写、README 与依赖名排除在外）。
 * 依赖名排除表见 BORROWING_NOT_PRODUCT —— 不排除它们会把
 * 「参考 Prisma 文档」这种正常技术说明判成问题。
 */
const BORROWED_PRODUCT = /(?:借鉴|参考|照搬|照抄|仿照)\s*(?:自|了|过)?\s*([A-Za-z][A-Za-z0-9]{2,})/g;

/**
 * 「学 / 学习 / 吸收 / 取自」+ **受控品牌词**。
 *
 * 这组动词比「借鉴 / 照搬」更宽（「学到四条结论」「从…吸收做法」都是正常叙述），
 * 所以判据再收紧一层：**后面必须紧跟受控品牌词**才报。
 * 只有动词没有品牌词不报 —— 「学习上一轮的结论」是正常工程用语。
 */
const BORROWED_BRAND = new RegExp(
  String.raw`(?:学(?:习|到)?|吸收|取自|借鉴|参考|照搬|照抄|仿照)\s*(?:自|了|过)?\s*(`
  + [String.raw`(?<![\w-])(?:${BRAND_LATIN.join('|')})(?![\w-])`, BRAND_CN.join('|')].join('|')
  + ')',
  'gi',
);

/**
 * 第三方组织的代码托管路径（`<组织>/<仓库>`）。
 *
 * 只认**已知组织名**：靠「大写/大写」这种形状去泛匹配会把
 * `React/Node` 之类的技术对照也判成问题。实测漏进来的正是这个形状
 * （文档里写「开源项目主页：<组织>/<仓库>」），所以按组织名定点拦。
 */
const ORG_PATH = /\b(?:Tencent|Alibaba|Aliyun|Baidu|ByteDance|Huawei|Xiaomi|Oppo|Vivo|Meizu|Tuya|Aqara|Yeelight|Midea|Haier|Hisense|TCL)\s*\/\s*[A-Za-z0-9._-]{2,}/g;

/**
 * 第三方公司名的**组合判据**（中文公司名单独出现也算）。
 *
 * `COMPANY_CN` 只认「…有限公司 / 股份公司」这类完整后缀；而
 * 「腾讯开源」「由字节跳动提供」这种**公司名 + 动作**的写法一个后缀都没有，
 * 三条老规则全不命中。这里按已知公司名做字面量拦截。
 *
 * 两类**故意不拦**：
 * - 部署平台（Apple / Microsoft / GitHub）：文档必须能写 macOS 公证、Windows 打包与代码托管；
 * - 模型服务商（阿里云百炼 / 月之暗面 / 智谱 等）：它们是用户自填 Key 的 API 提供方，
 *   与域名白名单同一口径 —— 不写清楚部署者就没法配模型。
 */
const COMPANY_NAMES = /腾讯|字节跳动|网易|京东|美团|拼多多|旷视|商汤|云米|控客|萤石|海康威视|大华股份/g;

/** 通用词、许可证缩写、依赖名与开放标准：跟着「参考 / 照抄」也不代表借鉴了谁 */
const BORROWING_NOT_PRODUCT = new Set([
  'README', 'LICENSE', 'MIT', 'BSD', 'Apache', 'GPL', 'AGPL', 'LGPL', 'ISC', 'SSPL', 'MPL', 'MSCL', 'CC0',
  // 构建与运行时依赖（项目必须能正常描述自己的技术栈）
  'Prisma', 'ComfyUI', 'Tauri', 'Electron', 'React', 'NestJS', 'Ant', 'Antd', 'Vite', 'Node',
  'PostgreSQL', 'Docker', 'Nginx', 'Redis', 'Zod', 'zod', 'Pnpm', 'pnpm', 'TypeScript', 'JavaScript',
  'Excel', 'Word', 'PDF', 'PPTX', 'JSON', 'HTML', 'CSS', 'SQL', 'API', 'HTTP', 'HTTPS', 'URL', 'LLM', 'MCP',
  // 开放标准（公开规范，不属于任何一家厂商）
  'Zigbee', 'Matter', 'Thread', 'KNX', 'Modbus', 'BACnet', 'WiFi', 'Wi-Fi', 'BLE', 'MQTT', 'ONVIF',
]);

/**
 * 文件名词表：**横杠/下划线/点都算分隔符**。
 *
 * 内容规则里 `-` 被当成词内字符（为了放行仓库地址里的 GitHub 账号名），
 * 但文件名恰好相反 —— `xiaomi-cover.png` 里的横杠是分隔符，
 * 用内容规则去测文件名会整条漏掉。两套边界各管一处，不是重复定义。
 */
const BRAND_WORDS_IN_NAME = new RegExp(
  [
    String.raw`(?<![a-z0-9])(?:${BRAND_LATIN.join('|')})(?![a-z0-9])`,
    String.raw`易来|小爱|涂鸦|${BRAND_CN.join('|')}`,
  ].join('|'),
  'i',
);

/**
 * 裸域名（不带协议的）。
 *
 * 只认常见顶级域，且要求**独立出现**：
 * - 前面不能是标识符字符（`foo-bar.com` 里的横杠也算）；
 * - 后面不能紧跟 `.标识符` —— 否则 `bubbleRoles.ai.footer` 这种「camelCase 属性链」
 *   会被拆成「域名 bubbleRoles.ai」，那是代码不是网址；
 * - 第一段不能是 JS 常见全局对象（`console.info`、`this.site`、`rect.top` 这类属性访问）。
 *
 * 这些排除不是洁癖：闸门天天误报就等于没有闸门。
 */
const BARE_DOMAIN =
  /(?<![\w.$-])([a-z0-9][a-z0-9-]*)((?:\.[a-z0-9-]+)*\.(?:com|cn|net|org|io|co|ai|app|dev|xyz|top|site|cc|me|info))(?!\.[a-z0-9])(?![\w-])/gi;
/** 属性访问误报：这些词打头的是代码标识符，不是域名首段 */
const JS_GLOBALS = new Set([
  'this', 'console', 'modal', 'message', 'rect', 'window', 'document', 'globalThis',
  'options', 'props', 'state', 'config', 'params', 'res', 'err', 'data', 'event',
]);

/**
 * 域名检测的文件级豁免。
 *
 * 这两个文件必然含域名字面量：闸门自身要写白名单，lockfile 是机器生成的
 * （里面全是包仓库地址，与「第三方商业平台」无关）。
 */
const DOMAIN_EXEMPT = new Set(['scripts/check-brand.mjs', 'pnpm-lock.yaml']);

let problems = 0;
const report = (file, msg) => {
  problems += 1;
  console.log(`FAIL ${file}: ${msg}`);
};

/**
 * 要扫的文件清单。
 *
 * `--cached`（已跟踪）+ `--others --exclude-standard`（未跟踪且**未被 .gitignore 排除**）
 * —— 两者合起来正好是「**将要进入交付物**的文件」：
 *   - `--cached`：已入库的文件；
 *   - `--others --exclude-standard`：工作区里还没 git add、但这次提交会带上的新文件。
 *
 * 为什么必须带上 `--others`（2026-10-26 实测踩到）：
 * 只用 `git ls-files` 时，**新文件在提交前完全逃过闸门** ——
 * 于是「本地跑闸门全绿、CI 跑闸门全红」：本地扫的是提交前的文件集合，
 * CI 扫的是提交后的文件集合，两者不是一回事（实际就靠这个盲区，
 * 让一份文档里的反面示例漏到了 CI 才被抓住）。
 * 提交前的检查结论必须等于 CI 的结论，否则这道闸门等于没有。
 *
 * 仍然**不扫**被 .gitignore 排除的文件：那些是本地材料与构建产物，
 * 不属于交付物（`--exclude-standard` 正是按 .gitignore 规则排除）。
 */
function trackedFiles() {
  try {
    const out = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', '--cached', '--others', '--exclude-standard'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    return out.split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

/** 二进制文件（图片、字体、wasm…）跳过文本规则：读前 8KB 找 NUL 字节 */
function isBinary(buf) {
  const head = buf.subarray(0, 8192);
  return head.includes(0);
}

/**
 * 图片元数据里的作者 / 版权 / 署名。
 *
 * 图片正文是二进制，文本规则扫不到；但 JPEG 的 APP1（EXIF / XMP）与
 * APP13（Photoshop / IPTC）是纯文本段，里面常带 `photoshop:Credit`、
 * `Copyright`、`Artist` 这类字段。它们同样是交付物里可被读取的第三方痕迹。
 *
 * 只查这些字段名，不把整个元数据当问题：`Exif` 本身与 `Orientation`
 * 是正常拍摄信息，不构成署名。
 */
const IMAGE_META_FIELD = /photoshop:|Made with Google AI|Author|Copyright|Artist|By-line|Credit|Creator|GPSLatitude|GPSLongitude|GPSAreaInformation/i;

/** 取 JPEG 的 APP1 / APP13 / COM 段文本（SOS 之后是图像数据，不再解析） */
function jpegMetaText(buf) {
  let i = 2;
  let text = '';
  while (i < buf.length - 1 && buf[i] === 0xff) {
    const marker = buf[i + 1];
    if (marker === 0xda) break;
    if (i + 4 > buf.length) break;
    const len = buf.readUInt16BE(i + 2);
    if (marker === 0xe1 || marker === 0xed || marker === 0xfe) {
      text += buf.subarray(i + 4, i + 2 + len).toString('latin1');
    }
    i += 2 + len;
  }
  return text;
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * PNG 的文本块（tEXt / zTXt / iTXt）。
 *
 * PNG 没有 EXIF 那种固定结构，作者 / 版权 / 软件名都写在文本块里，
 * 关键字是明文、值可能压缩。这里只取明文片段做关键词匹配 ——
 * 目的是「发现可读的署名」，不是完整解析。
 */
function pngTextChunks(buf) {
  const chunks = [];
  let i = 8;
  while (i + 8 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString('ascii', i + 4, i + 8);
    if (i + 12 + len > buf.length) break;
    if (type === 'IEND') break;
    if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt') {
      chunks.push(buf.subarray(i + 8, i + 8 + len).toString('latin1'));
    }
    i += 12 + len;
  }
  return chunks.join('\n');
}

/** ICO：目录项里可能内嵌一整张 PNG（PNG 里的 tEXt 同样是可读署名） */
function icoText(buf) {
  if (buf.length < 6) return '';
  const count = buf.readUInt16LE(4);
  let text = '';
  for (let n = 0; n < count; n += 1) {
    const off = 6 + n * 16;
    if (off + 16 > buf.length) break;
    const size = buf.readUInt32LE(off + 8);
    const start = buf.readUInt32LE(off + 12);
    const slice = buf.subarray(start, start + size);
    if (slice.length > 8 && slice.subarray(0, 8).equals(PNG_SIG)) text += pngTextChunks(slice);
  }
  return text;
}

/**
 * PDF 的文档信息字典。
 *
 * `/Author` 与 `/Copyright` 是**署名主体**，属交付物里的第三方痕迹；
 * `/Producer`（导出工具）与 `/Creator`（生成它的应用 / 浏览器 UA，
 * 实测值为 `Mozilla/5.0 …`）只记工具，不构成署名 —— 查它们只会天天误报。
 */
function pdfText(buf) {
  const text = buf.toString('latin1');
  const out = [];
  for (const m of text.matchAll(/\/(Author|Copyright)\s*\(([^)]{1,200})\)/g)) {
    if (m[2].trim()) out.push(`${m[1]}=${m[2].trim()}`);
  }
  return out.join('\n');
}

/** 按扩展名取「可读元数据」；没有对应规则返回空串 */
function mediaMeta(rel, buf) {
  const ext = rel.toLowerCase().split('.').pop();
  if (ext === 'jpg' || ext === 'jpeg') return { kind: 'JPEG', text: jpegMetaText(buf) };
  if (ext === 'png') return { kind: 'PNG', text: pngTextChunks(buf) };
  if (ext === 'ico') return { kind: 'ICO', text: icoText(buf) };
  if (ext === 'pdf') return { kind: 'PDF', text: pdfText(buf) };
  return { kind: '', text: '' };
}

const files = trackedFiles();
if (files.length === 0) {
  console.log('品牌检查：不在 git 仓库里，跳过');
  process.exit(0);
}

const unknownDomains = new Map();

for (const rel of files) {
  let buf;
  try {
    buf = readFileSync(join(ROOT, rel));
  } catch {
    continue; // 已删除或读不到（软链等），不报
  }

  if (!PATTERN_EXEMPT.has(rel)) {
    // 文件名也是交付物的一部分：`xiaomi-cover.jpg` 这种名字进仓库同样是品牌痕迹，
    // 而按内容扫的规则一个都不命中（图片正文是二进制）
    const base = rel.split('/').pop() ?? rel;
    const nameHit = base.match(BRAND_WORDS_IN_NAME);
    if (nameHit) report(rel, `文件名含第三方品牌词「${nameHit[0]}」（素材与产物名同样不能带品牌）`);

    const meta = mediaMeta(rel, buf);
    const metaHit = meta.text ? meta.text.match(IMAGE_META_FIELD) : null;
    if (metaHit) {
      report(rel, `${meta.kind} 元数据出现作者/版权/署名/GPS「${metaHit[0]}」（交付图应为无署名素材）`);
    }
  }

  if (isBinary(buf)) {
    /**
     * 二进制盲区。
     *
     * 图片、图标、字体这些文件正文是二进制，文本规则整段跳过 ——
     * 但里面同样能出现可读的英文品牌词与本机路径（XMP 片段、注释段、内嵌字符串）。
     * 只查**英文品牌词与本机路径**：中文词在 latin1 解码下不成串，
     * 由上面的元数据规则兜底；压缩数据里出现 4 字节 ASCII 品牌词的巧合概率可忽略。
     */
    const raw = buf.length > 4 * 1024 * 1024 ? buf.subarray(0, 4 * 1024 * 1024) : buf;
    const latin = raw.toString('latin1');
    const brandInBinary = latin.match(BRAND_WORDS);
    if (brandInBinary) report(rel, `二进制内容出现第三方品牌词「${brandInBinary[0]}」（图片/字体里也不能带品牌）`);
    const pathInBinary = latin.match(LOCAL_FILE_URL);
    if (pathInBinary) report(rel, `二进制内容出现本机绝对路径「${pathInBinary[0]}」（还公开本机目录结构）`);
    continue;
  }
  const text = buf.toString('utf8');

  if (!PATTERN_EXEMPT.has(rel)) {
    const tm = text.match(TM_MARK);
    if (tm) report(rel, `出现注册商标标记「${tm[0]}」（第三方品牌痕迹）`);

    const cn = text.match(COMPANY_CN);
    if (cn) report(rel, `出现公司名「${cn[0]}」（第三方主体名称）`);

    const en = LEGAL_TEXT.has(rel) ? null : text.match(COMPANY_EN);
    if (en) report(rel, `出现公司名后缀「${en[0].trim()}」（第三方主体名称）`);

    const local = text.match(LOCAL_FILE_URL);
    if (local) report(rel, `出现本机绝对路径链接「${local[0]}」（GitHub 上点不开，还公开本机目录结构）`);

    const narration = text.match(PROCESS_NARRATION);
    if (narration) {
      report(rel, `出现过程自述 / 参照措辞「${narration[0]}」（公开文档只讲产品本身，不讲实现过程）`);
    }

    for (const m of text.matchAll(BORROWED_PRODUCT)) {
      if (BORROWING_NOT_PRODUCT.has(m[1])) continue;
      report(rel, `出现自曝借鉴来源的措辞「${m[0].trim()}」（公开仓库不该写明代码是从谁那儿拿的）`);
    }

    for (const m of text.matchAll(BORROWED_BRAND)) {
      report(rel, `出现「学到 / 取自 + 品牌名」的措辞「${m[0].trim()}」（把来源写成行业通行做法即可）`);
    }

    const org = text.match(ORG_PATH);
    if (org) report(rel, `出现第三方组织的代码托管路径「${org[0].trim()}」（不要写别人的组织/仓库路径）`);

    const company = text.match(COMPANY_NAMES);
    if (company) report(rel, `出现第三方公司名「${company[0]}」（第三方主体名称）`);

    for (const m of text.matchAll(BRAND_WORDS)) {
      report(rel, `出现第三方品牌词「${m[0]}」（本仓库已脱敏，不再使用该品牌名）`);
    }
  }

  for (const m of text.matchAll(/https?:\/\/([a-zA-Z0-9._-]+\.[a-zA-Z]{2,})/g)) {
    if (DOMAIN_EXEMPT.has(rel)) break;
    const host = m[1].toLowerCase();
    if (ALLOWED_DOMAINS.has(host)) continue;
    if (!unknownDomains.has(host)) unknownDomains.set(host, new Set());
    unknownDomains.get(host).add(rel);
  }

  // 裸域名（没有协议）：注释里写「实测于 xxx.com」时最容易漏出去。
  // 原来的检测只认 `https?://` 形式，裸域名整个漏掉 ——
  // 而「别人家的站点地址」恰恰更常出现在注释里（解释某个结构的实测来源）。
  if (!DOMAIN_EXEMPT.has(rel)) {
    for (const m of text.matchAll(BARE_DOMAIN)) {
      const host = m[0].toLowerCase();
      // 属性访问误报：`console.info` / `this.site` / `r.top` 这类
      if (JS_GLOBALS.has(m[1].toLowerCase())) continue;
      // 单字符首段几乎不会是域名首段（`r.top` 是几何记号）
      if (m[1].length < 2) continue;
      if (ALLOWED_DOMAINS.has(host)) continue;
      if (!unknownDomains.has(host)) unknownDomains.set(host, new Set());
      unknownDomains.get(host).add(rel);
    }
  }
}

for (const [host, where] of unknownDomains) {
  const sample = [...where].slice(0, 3).join('、');
  report(
    '（域名白名单）',
    `出现未登记域名「${host}」（${sample}${where.size > 3 ? ' 等' : ''}）。`
    + '确认它不是第三方商业平台后，加进 scripts/check-brand.mjs 的 ALLOWED_DOMAINS',
  );
}

if (problems === 0) {
  console.log(`品牌检查：全部通过（已扫 ${files.length} 个已跟踪文件）`);
} else {
  console.log(`品牌检查：${problems} 项未通过`);
}
process.exit(problems === 0 ? 0 : 1);
