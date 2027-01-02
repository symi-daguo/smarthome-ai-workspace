# 文档索引

> 当前版本：**1.8.4** · 许可：[GNU AGPL-3.0](../LICENSE)（自由软件：商用免费，二次开发须同样开源）

根目录只保留仓库级文件（README、LICENSE、CHANGELOG、NOTICE、COMPLIANCE、AGENTS、DESIGN）。
其余文档按用途收在本目录下，按「使用 / 开发 / 部署 / 合规 / 历史」分类。

## 使用

| 文档 | 讲什么 |
|---|---|
| [使用指南](usage/使用指南.md) | 门店经营看板与 3D 客户地图（全国城市搜索、城市轮廓与小区）、客户与项目工作区、8 段阶段条、报价单 A4 预览、需求三态与主题/触控 |
| [Agent 接入指南](usage/Agent接入指南.md) | 让 Agent 驱动本系统的完整协议：认证、权限、幂等、快照、错误处理 |
| [项目 README](../README.md) | 功能概览、桌面版与 Docker 部署、常用操作速查 |
| [在线展示页](showcase/index.html) | 部署在自有站点的界面预览与下载页（纯静态 HTML + 界面示意 SVG，中性演示数据） |

## 开发

| 文档 | 讲什么 |
|---|---|
| [架构与实现说明](development/架构与实现说明.md) | 功能范围、技术栈、数据模型、接口分域、安全合规与风险登记 |
| [采集对接与讲解音频方案](development/采集对接与讲解音频-方案.md) | 采集端与工作台的接口契约、讲解音频链路与边界 |
| [协作与发布流程](development/协作与发布流程.md) | 多读一写与 Agent 分工、补丁转交、十二道门禁、tag / Release 核对 |
| [迭代路线图](development/迭代路线图.md) | 9 个能力域（A–I）的现状与缺口、v1.9.0–v1.12.0 排期，与产品内「迭代路线图」页同源 |
| [资产来源清单](development/资产来源.md) | 46 个 tracked 资产（42 图 + 4 PDF）逐项来源、是否有可读文字、是否被引用 |
| [AGENTS.md](../AGENTS.md) | 面向编码 Agent 的仓库约定、门禁与实现约束 |
| [DESIGN.md](../DESIGN.md) | 设计契约：token 单一来源、组件与页面模板、五态、无障碍、响应式矩阵、例外登记 |

## 部署

| 文档 | 讲什么 |
|---|---|
| [运维手册](deployment/运维手册.md) | 日常运维、各项上限、长任务真实耗时、全量备份与恢复（含宿主直连模式）、升级与回滚、排障入口 |
| [桌面打包方案](deployment/桌面打包方案.md) | 桌面端构建、签名与公证、产物体积与平台限制 |

## 合规

| 文档 | 讲什么 |
|---|---|
| [COMPLIANCE.md](../COMPLIANCE.md) | 源码公开与合规自查：第三方依赖许可、素材与品牌痕迹 |
| [NOTICE.md](../NOTICE.md) | 许可说明、免责声明与第三方依赖声明 |
| [LICENSE](../LICENSE) | GNU AGPL-3.0 许可正文 |
| [CONTRIBUTING.md](../.github/CONTRIBUTING.md) | 贡献流程、提交前门禁与许可口径 |
| [SECURITY.md](../.github/SECURITY.md) | 漏洞报告渠道、支持版本与部署安全基线 |
| [CODE_OF_CONDUCT.md](../CODE_OF_CONDUCT.md) | 社区行为准则（Contributor Covenant 2.1 中文要点） |

## 审查

| 文档 | 讲什么 |
|---|---|
| [1.7.18 全站审查](reviews/1.7.18-全站审查.md) | 审查范围与方法、5 条体验问题与 6 条可后置项的现象 / 根因 / 处置 / 证据，以及 1 条文档化的已知行为 |
| [1.8.4 UI 规范化审查](reviews/1.8.4-UI规范化审查.md) | 对照 DESIGN.md 审查仓库与展示页：16 条问题（P0 0 / P1 8 / P2 8）的改前改后量测、门禁与验收证据 |

## 历史

| 文档 | 讲什么 |
|---|---|
| [历史记录索引](history/README.md) | 1.0.x–1.2.x 的迭代记录、走查记录与分析记录归档 |

> 历史文档保持当时原貌，仅作追溯；当前行为以 [README](../README.md) 与
> [CHANGELOG](../CHANGELOG.md) 为准。
