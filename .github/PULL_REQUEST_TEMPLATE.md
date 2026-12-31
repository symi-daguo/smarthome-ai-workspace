## 改动说明

## 改动类型

- [ ] 新功能
- [ ] 缺陷修复
- [ ] 文档 / 重构 / 其他

## 验证

- [ ] `pnpm typecheck` 通过
- [ ] `pnpm build` 通过（api / web / desktop 三包）
- [ ] `pnpm smoke` 通过（改了 `apps/api/**` 或 `apps/api/test/smoke.ts` 时先 `pnpm build`，并在干净库运行）
- [ ] `pnpm check:docs` 与 `pnpm check:brand` 通过（改了文档 / 外链 / 新增文件时）
- [ ] 改了交付模板 / 地图 / 离线 HTML / 签名链路时，对应检查已通过：`check:templates` / `check:pptx` / `check:plan-html` / `check:map` / `check:release-signing`

## 合规自查

- [ ] 未引入真实品牌、真实客户信息、域名 / IP、个人账号或密钥
- [ ] 新增素材 / 依赖已在 `NOTICE.md` / `COMPLIANCE.md` 登记许可
- [ ] 公开文档与界面文案无绝对化用语
