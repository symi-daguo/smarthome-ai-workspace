# 安全策略

## 支持版本

当前维护分支为 `main`，安全修复进入最新的 `1.8.x` 版本（当前 1.8.3）。
更早版本不再单独维护，建议升级到最新版本。

## 报告漏洞

请通过 GitHub 的私有漏洞报告渠道提交：

<https://github.com/symi-daguo/smarthome-ai-workspace/security/advisories/new>

请勿在公开 Issue、Discussion 或 Pull Request 中披露漏洞细节、利用代码或真实数据。

报告时尽量包含：

- 受影响版本与部署方式（桌面版 / Docker）；
- 复现步骤与预期行为；
- 影响范围（越权、数据泄露、拒绝服务等）；
- 如可能，附最小复现或修复建议。

我们会在确认后尽快回复，并在修复发布后于 CHANGELOG 中说明。
本项目不设漏洞赏金。

## 部署安全基线

- 首次部署必须修改 `JWT_SECRET`、`POSTGRES_PASSWORD` 与 `SEED_ADMIN_PASSWORD`，
  生产模式下使用默认值会拒绝启动；
- `.env` 不入库，密钥只通过环境变量或密钥管理系统注入；
- 对外提供服务时请置于 TLS 反向代理之后，数据库与 API 端口只绑定回环地址；
- 定期导出备份并验证恢复流程，按运维手册清理过期产物。
