# 1.7.14 发布前验收报告（备份加固）

- 日期：2026-12-18
- 基线提交：`4149176`（VERSION 1.7.13）
- 补丁：`1.7.14.patch`，**91,116 字节**，SHA256 `6e869d2fffe4c0cd0734c517eaeae1c87b65b0d0bba43b4e0ba0d5f0afb9f6c2`（实测复核一致）
- 补丁构成：**16 个文件，全部为修改（0 新增 / 0 删除）**；`git apply --check --binary` 在 `4149176` 干净树通过
- 版本一致性：`VERSION`、根 `package.json`、`apps/api|web|desktop/package.json`、`README.md`、`docs/README.md` **全部为 1.7.14**
- 性质：只读验收。未改代码、未提交、未 push、未打 tag；工作区仅新增证据目录

## 结论：**1.7.14 可发布**

六个缺口在真实 PG 18.7 + pgvector 上逐条复验**全部闭环**；`check:backup` **57/57**；`smoke` **1193/1193**；与 CI 同序的九道门禁全绿。
唯一未覆盖的是「Docker 容器模式真跑」（本机无 Docker daemon），该项由 `check:backup` 的假 docker 断言覆盖控制流，下面单列。

| 缺口 | 结论 | 一句话证据 |
| --- | --- | --- |
| 1 manifest v2 字段 | **闭环** | `schemaVersion/appVersion/mode/serverVersion/pgDumpVersion/migrations/tables/rows(49 表)/toc/pieces` 全在，与实际库逐表 0 差异 |
| 2 恢复回读 + 逐表对账 + 非零退出 | **闭环** | `--list` 回读→恢复→49 表对账；截断 dump、行数不符、解包失败三种失败均 **exit 1** |
| 3 host 模式不调 docker | **闭环** | 本机**根本没有 docker**，host 备份/恢复/自动判定全部成功，且 URL 的 Prisma 参数被剥掉 |
| 4 临时目录 + 原子改名 + manifest 最后写 | **闭环** | mtime 顺序 dump(21.698) < uploads(21.814) < manifest(22.486) < 目录改名(22.498)；两处中途失败均 0 残留 |
| 5 更脏的库点名多余表 | **闭环** | `库中存在备份里没有的表：LegacyOrphan` + `更脏` 告警，7 行数据保留未动，退出码 0（不阻断，符合文档口径） |
| 6 旧清单明确跳过 | **闭环** | 两处 `旧版备份，跳过…`，且明确写「只证明了恢复命令成功」，不假装校验 |

## 0. 环境

| 项 | 值 |
| --- | --- |
| PostgreSQL | 18.7（PGDG `18.7-1.pgdg13+5`），独立集群 `18/main`，端口 5432 |
| pgvector | 1.0.0（`postgresql-18-pgvector`），迁移里的 `CREATE EXTENSION vector` 成功 |
| Node / pnpm | v24.19.0 / 11.28.6 |
| Docker | **不存在**（`command -v docker` 为空）—— 这是缺口 3 的强证据：任何 docker 调用都会直接失败 |
| 数据库 | `s1714`（主库/恢复目标，56 条迁移）、`s1714_legacy`（旧清单恢复目标）、`s1714_smoke`（CI 口径 smoke 库） |
| 实测目录 | `/tmp/v1714`（1.7.13 基线 + 1.7.14 补丁），`/tmp/v1714/uploads`（产物目录） |

1.7.14 **没有新增迁移**：`prisma migrate deploy` 报 `56 migrations found … All migrations have been successfully applied`，与 1.7.13 一致（`logs/logs-migrate-1714.txt`）。

## 1. 缺口 1：manifest v2 是否记录版本 / 迁移数 / 表数 / 逐表行数 / SHA

命令（host 模式，故意带上 Prisma 专用参数）：

```bash
BACKUP_DB_MODE=host \
DATABASE_URL='postgresql://smarthome:smarthome@127.0.0.1:5432/s1714?schema=public&connection_limit=5' \
UPLOADS_DIR=/tmp/v1714/uploads BACKUP_DIR=/tmp/v1714-backups/full \
bash scripts/backup-full.sh
```

```text
  备份目录 /tmp/v1714-backups/full/20261218-222521（host 模式）
✓ 数据库备份完成（252K）
✓ dump 回读通过（283 个目录条目，其中 49 个表数据段）
✓ 产物目录归档完成（4.0K）
✓ 元数据：PostgreSQL 18.7 (Debian 18.7-1.pgdg13+5) / 迁移 56 条 / 表 49 张
✓ 清单已写入 manifest.json（含版本 / 迁移 / 表数 / 逐表行数 / sha256）
```

`manifest.json`（完整件见 `manifest-v2.json`）：

```json
{
  "schemaVersion": 2,
  "appVersion": "1.7.14",
  "mode": "host",
  "database": {
    "name": "s1714",
    "serverVersion": "18.7 (Debian 18.7-1.pgdg13+5)",
    "pgDumpVersion": "pg_dump (PostgreSQL) 18.7 (Debian 18.7-1.pgdg13+5)",
    "migrations": 56,
    "tables": 49,
    "rows": { "_prisma_migrations": 56, "User": 1, "Customer": 2, "CustomerHouse": 1, "Quote": 1, "MediaAsset": 2, "...": "共 49 张" }
  },
  "toc": { "entries": 283, "tableData": 49 },
  "pieces": {
    "db": { "file": "db.dump", "bytes": 257999, "sha256": "53af0242…eee38e" },
    "uploads": { "file": "uploads.tar.gz", "bytes": 368, "sha256": "dd85b8d2…fc75bc" }
  }
}
```

独立复核（`sql/manifest-vs-db.txt`）：

```text
对账表数=49 不一致=0
迁移条数（manifest/实际）：56 / 56
```

- 两个 `pieces.sha256` 与 `sha256sum` 实测值逐字节一致；`bytes` 与 `wc -c` 一致。
- `sql/uploads-baseline.sha` 与恢复后 `sql/uploads-after-restore.sha` 内容相同（2 个 PNG，sha `c414cd0e…`）。

## 2. 缺口 2：恢复是否先回读、再逐表对账，失败是否非零退出

### 2.1 正常恢复（目标库先被弄脏）

灾难模拟：删 `QuoteItem/QuoteFee/Quote/OrderRequest/Project/MediaAsset/CustomerHouse/Customer` 全部行 + 删光 uploads 文件 +
额外建一张 `LegacyOrphan`（7 行）把库弄脏。

预演与真恢复输出（`logs/logs-restore-preview-1714.txt`、`logs/logs-restore-1714.txt`）：

```text
✓ 两份备份 sha256 校验通过
✓ dump 回读通过（49 个表数据段）
  恢复数据库
✓ 数据库恢复完成
! 库中存在备份里没有的表：LegacyOrphan（--clean 只删除 dump 内的对象，多余对象保留未动）
  逐表对账范围：49 张表 / 292 行；多余对象 1 个
✓ 逐表行数对账通过
! 恢复后的库比备份「更脏」：上面列出的多余对象不是本次恢复写入的，需要时请人工清理
✓ 产物目录恢复完成
✓ 恢复完成：数据库与产物已回到 …/20261218-222521 的快照时刻
```

恢复结果（`sql/restored-key-fields.txt`）：`Customer` 2、`CustomerHouse` 1、`OrderRequest` 1、`Quote` 1、`QuoteItem` 2、
`MediaAsset` 2；坐标 `121.4737/31.2304 / manual`；报价 `Q202612180001 / 340722 / revision 1`；uploads 两个文件 sha 与删除前一致。

恢复后应用（`logs/logs-verify-app-1714.txt`）：`health=200`、登录 201、客户 2、接单 1、报价 1（340722）、地图 `located=1`、
产物 2、产物文件 200（sha `c414cd0e…`）、项目详情 200。

> 口径说明：恢复脚本本身**不做 HTTP 健康检查**（docker 模式下 api 是停的），健康是恢复后单独验的；这与文档写的「四道自证」一致。
> 升级链路上的健康检查在 `deploy/upgrade.sh` 第 5 步，不属于本次改动。

### 2.2 失败必须非零（三种都实测）

| 场景 | 构造方式 | 结果 |
| --- | --- | --- |
| dump 被截断（能过 sha） | `head -c 20000 db.dump` 后同步改 manifest 的 sha/bytes | `pg_restore: 错误: 无法读取输入文件: 已到达文件末尾` → `✗ 回读失败…拒绝恢复`，**exit 1**，库未被清空（`Customer` 仍 2 行） |
| 逐表行数不符 | 把 manifest 里 `User` 期望值 +1 | `! 行数不符：User 期望 2，实际 1` → `! 逐表行数对账失败…不要投入生产`，**exit 1** |
| uploads 解包失败 | 把 `uploads.tar.gz` 换成非 gzip 并同步 sha | `! 产物目录解包返回非零` → `! 恢复过程中有失败项`，**exit 1** |

对应日志：`logs/logs-restore-truncated.txt`、`logs/logs-restore-rowmismatch.txt`、`logs/logs-restore-badtar.txt`。

## 3. 缺口 3：`BACKUP_DB_MODE=host` + `DATABASE_URL` 是否真不调 docker

- 本机**没有 docker 可执行文件**，因此「能跑通」本身就证明没有调用 docker。
- 显式 host 模式与**自动判定**都实测通过：`DATABASE_URL=… BACKUP_DIR=/tmp/bt-auto bash scripts/backup-full.sh`
  输出 `备份目录 /tmp/bt-auto/20261218-223010（host 模式）`。
- Prisma 专用参数剥除已验证：传 `?schema=public&connection_limit=5`，`pg_dump` 未报「URI 查询参数无效」，
  归一化后为 `postgresql://smarthome:smarthome@127.0.0.1:5432/s1714`（`pg_dump` 对未知参数会直接失败，属强证据）。
- 边界与守卫：备份目录落在 `UPLOADS_DIR` 内 → `✗ 备份目录不能放在上传目录内`，exit 1；
  `BACKUP_DB_MODE=kubernetes` → `✗ BACKUP_DB_MODE 只能是 docker 或 host`。

## 4. 缺口 4：临时目录 + 原子改名 + manifest 最后落盘

成功快照的文件写入顺序（`stat` 纳秒时间）：

```text
db.dump        2026-12-18 22:25:21.698
uploads.tar.gz 2026-12-18 22:25:21.814
manifest.json  2026-12-18 22:25:22.486
快照目录本身    2026-12-18 22:25:22.498   ← mv 最后发生
```

- 快照目录只有三件：`db.dump / manifest.json / uploads.tar.gz`（中间件 `rows.json` 已删）。
- 失败不留半成品：
  - `pg_dump` 失败（错误口令）→ `✗ 数据库备份失败（临时目录已清理…）`，备份目录 **0 项**；
  - 归档阶段失败（`UPLOADS_DIR` 权限 000）→ `✗ 产物目录归档失败（…）`，备份目录 **0 项**。
- 被 `kill -9` 残留的临时目录：造一个 2 天前的 `.tmp-20261216-000000-99999`，下一次备份输出
  `已清理上次残留的临时目录 …`，且 `.tmp-*` 残留计数归零（`logs/logs-backup-2nd.txt`）。

## 5. 缺口 5：恢复到更脏的库是否点名多余表

见 2.1：`库中存在备份里没有的表：LegacyOrphan` 逐表点名 + `恢复后的库比备份「更脏」` 告警；
`LegacyOrphan` 的 7 行**未被删除**（`--clean` 语义如实说明），退出码 0（不阻断，与文档一致）。
对账摘要同时打印 `多余对象 1 个`。

## 6. 缺口 6：旧 manifest 缺字段是否明确提示跳过

用 1.7.13 格式清单（只有 `createdAt/pieces/excluded/note`，无 `schemaVersion/toc/database.rows`）恢复到 `s1714_legacy`：

```text
✓ 两份备份 sha256 校验通过
! 清单没有 toc 记录（旧版备份），跳过表数据段数量比对
✓ dump 回读通过（49 个表数据段）
  恢复数据库
✓ 数据库恢复完成
! 清单没有逐表行数（旧版备份），跳过行数对账 —— 只证明了恢复命令成功
✓ 产物目录恢复完成
```

- 明确写出「跳过」与「只证明了恢复命令成功」，**没有**输出「对账通过」这类假结论。
- 仍然执行了 sha256 校验与 `--list` 回读（这两项不依赖新字段），恢复结果本身正确（`Customer` 2 / `Quote` 1 / `MediaAsset` 2）。
- 退出码 0：旧清单缺字段属「降级可用」，与「对账失败必须非零」是两条不同判据，文档口径一致。

## 7. 门禁与测试

| 项 | 命令 | 结果 |
| --- | --- | --- |
| check:backup | `node apps/api/test/backup-scripts.mjs` | **57 项通过 / 0 失败，exit 0**（`logs/logs-check-backup-1714.txt`） |
| typecheck | `pnpm typecheck` | exit 0 |
| check:docs | `pnpm check:docs` | exit 0 |
| check:brand | `pnpm check:brand` | exit 0 |
| check:release-signing | `pnpm check:release-signing` | exit 0 |
| check:templates | `pnpm check:templates` | exit 0 |
| check:pptx | `pnpm check:pptx` | exit 0 |
| check:plan-html | `pnpm check:plan-html` | exit 0 |
| build | `pnpm build` | exit 0（web 构建产物体检 5 项通过，api Done） |
| smoke | `pnpm smoke` | **1193/1193 passed**，exit 0（`logs/gate-smoke2.log`） |
| 版本 | VERSION / 4 个 package.json / README / docs/README | 全部 1.7.14 |

门禁顺序与 `ci.yml` 的 gate job 一致（typecheck → docs → brand → release-signing → templates/pptx/plan-html → build → smoke → check:backup）。

**smoke 的一处环境差异（已在本地排除，不是产品缺陷）**：首跑 1189/1193，失败 4 条全部与 uploads 路径有关
（`删方案时交付包文件一并删除`、`删方案时讲解音频一并删除`、`备份留盘裁剪到固定份数`、`裁剪删掉的是最旧的备份`）。
根因是我为其他实测写的 `/tmp/v1714/.env` 里设了 `UPLOAD_DIR=/tmp/v1714/uploads`（绝对路径），
而 smoke 用 `process.cwd()/uploads` 算期望路径；CI 没有 `.env`。把 `.env` 移开、按 CI 的 env 重跑后 **1193/1193 全绿**。
两次日志都留档（`logs/smoke-with-harness-env-1189-of-1193.log` 与 `logs/gate-smoke2.log`），便于复核这条结论。

## 8. 未能验证 / 需要知晓

| 项 | 状态 | 原因 |
| --- | --- | --- |
| docker 模式**真容器**跑备份/恢复 | 未验证 | 本机无 Docker daemon。docker 模式的控制流（顺序、一次性容器、不许 `docker exec` 已停容器、tar 排除 `uploads/backups`）由 `check:backup` 的假 docker 断言覆盖（57 项内含） |
| 恢复到**更新 schema** 的库时的行为 | 未单独构造 | 本次构造的是「多一张表」；文档已明确 `--clean` 只删 dump 内对象、多余对象保留并点名，语义一致 |
| 真实磁盘写满导致的半份 dump | 未模拟 | 用「截断 dump + 同步 sha」等价复现了「能过 sha 但不可解析」的最坏情况，回读阶段已拦下 |
| 桌面端 / 前端页面 | 未验证 | 不在本次范围；1.7.14 不改前端与数据模型 |

## 9. 证据索引（均在本目录）

```text
verify-1.7.14/
├── report.md                       # 本报告
├── manifest-v2.json                # 实测产出的 manifest（schemaVersion 2）
├── logs/
│   ├── logs-backup-host.txt        # host 模式首次备份（含回读 283/49）
│   ├── logs-backup-2nd.txt         # 第二次备份 + 陈旧 .tmp- 清理
│   ├── logs-backup-fail1.txt       # pg_dump 失败：目录 0 项
│   ├── logs-backup-fail2.txt       # 归档失败：目录 0 项
│   ├── logs-restore-preview-1714.txt
│   ├── logs-restore-1714.txt       # 脏库恢复：逐表对账通过 + 多余表点名
│   ├── logs-restore-truncated.txt  # 截断 dump：回读失败 exit 1
│   ├── logs-restore-rowmismatch.txt# 行数不符：exit 1 + 不要投入生产
│   ├── logs-restore-badtar.txt     # 解包失败：exit 1
│   ├── logs-restore-legacy-manifest.txt # 旧清单：跳过并说明
│   ├── logs-verify-app-1714.txt    # 恢复后应用可用性
│   ├── logs-check-backup-1714.txt  # 57/57
│   ├── logs-migrate-1714.txt / logs-seed-1714.txt
│   ├── logs-migrate-smoke2.txt / logs-seed-smoke2.txt   # CI 口径 smoke 库
│   ├── gate-{typecheck,docs,brand,signing,templates,pptx,planhtml,build}.log
│   ├── gate-smoke2.log             # 1193/1193（CI 口径）
│   └── smoke-with-harness-env-1189-of-1193.log  # 本地 .env 干扰的对照日志
└── sql/
    ├── manifest-vs-db.txt          # 49 表 0 差异 + 迁移 56/56 + 多出 LegacyOrphan
    ├── restored-key-fields.txt     # 客户/房屋坐标、报价总额
    ├── uploads-baseline.sha        # 删除前产物哈希
    └── uploads-after-restore.sha   # 恢复后产物哈希（一致）
```

复现命令（本机）：

```bash
# 备份（host）
BACKUP_DB_MODE=host DATABASE_URL='postgresql://smarthome:smarthome@127.0.0.1:5432/s1714?schema=public' \
UPLOADS_DIR=/tmp/v1714/uploads BACKUP_DIR=/tmp/v1714-backups/full bash scripts/backup-full.sh
# 恢复（host，预演去掉 --yes）
BACKUP_DB_MODE=host DATABASE_URL='postgresql://smarthome:smarthome@127.0.0.1:5432/s1714?schema=public' \
UPLOADS_DIR=/tmp/v1714/uploads bash scripts/restore-full.sh <快照目录> --yes
# 门禁
node apps/api/test/backup-scripts.mjs && pnpm typecheck && pnpm check:docs && pnpm check:brand \
  && pnpm check:release-signing && pnpm check:templates && pnpm check:pptx && pnpm check:plan-html \
  && pnpm build && pnpm smoke
```
