# 参与贡献

欢迎提交 Issue 与 Pull Request。提交前请先读完本页，尤其是许可与门禁两部分。

## 许可口径

本项目采用 [GNU AGPL-3.0](../LICENSE)（`AGPL-3.0-or-later`）：**商用免费，二次开发对外提供服务须同样开源**。
想闭源分发才需要另行取得商业许可。

- 提交贡献即表示你同意该贡献按同一许可发布；
- 请勿提交任何第三方源代码、图片、图标、字体、文案或商标素材；
- 引用第三方依赖时，只能使用 MIT、Apache-2.0、BSD、ISC 等宽松许可，
  不得引入 GPL / AGPL / SSPL 类强 copyleft 依赖。

## 提交前门禁

在仓库根目录执行，全部通过后再提交：

```bash
pnpm install
pnpm typecheck
pnpm build
pnpm check:docs
pnpm check:brand
pnpm smoke
```

说明：

- `check:docs` 检查 Markdown 相对链接、表格列数、代码块闭合与标题层级；
- `check:brand` 检查第三方品牌痕迹、本机绝对路径与未登记外链域名；
- `smoke` 需要可用的 PostgreSQL，并会读取编译产物 `dist/`。

## Pull Request

- 一个 PR 只做一件事，提交信息说明「改了什么、为什么」；
- 涉及接口或用户可见行为时，同步更新 README、`docs/` 下对应文档与 CHANGELOG；
- 新增文档请放进 `docs/` 对应分类，并在 [docs/README.md](../docs/README.md) 登记；
- 不要提交构建产物、数据库备份、上传文件或本机环境配置（`.gitignore` 已覆盖）。

## 安全漏洞

请勿在公开 Issue 中披露漏洞细节，按 [SECURITY.md](SECURITY.md) 的渠道私下报告。
