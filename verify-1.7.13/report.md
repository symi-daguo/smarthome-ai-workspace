# 1.7.13 备份/恢复与 OTA 升级实测报告

- 日期：2026-12-18
- 基线提交：`85c1b68`（VERSION 1.7.12）
- 补丁：`1.7.13-release.patch`，SHA256 `c8398d61f6bd99fea18960e552ba8fddf7d90e36d622b81e06cedd764c11b2f6`（实测复核一致）
- 补丁构成：57 个文件（24 新增 / 33 修改 / 0 删除 / 0 重命名），`git apply --check --binary` 通过
- 唯一告警：`apps/web/src/data/chinaOutline.ts` 新增内容末尾多一个空行（`git apply` 提示 1 行新增空白字符误用），不影响构建
- 性质：只读验证。未改仓库代码、未提交、未 push（工作区 `git status` 为空）

## 结论（先给判据）

| 项目 | 结论 | 依据 |
| --- | --- | --- |
| 备份/恢复闭环 | **闭环** | 真库 `pg_dump`+uploads 归档+sha256 清单；恢复到另一个空库后 49/49 表行数与内容哈希全等、产物文件哈希相等、应用可登录可读；`check:backup` 21/21 |
| OTA 1.7.12 → 1.7.13 | **闭环** | `deploy/upgrade.sh` 实跑 exit 0（备份→迁移→重启→健康检查 200）；迁移只进 1 条；49 表行数仅 `_prisma_migrations` 55→56；既有列内容哈希不变；新列全部 nullable 且为空；1.7.13 应用可用，1.7.12 代码仍可在已迁移库启动 |
| 容器镜像层（Docker 真镜像） | **未验证** | 本机无 Docker daemon（`docker: command not found`），脚本中的 docker 调用由垫片翻译为本机等价操作，见第 5 节 |
| 桌面端（Electron/内嵌 PG） | **未验证** | 本次范围与平台均不具备（无 macOS/Windows 构建机），见第 5 节 |

## 0. 环境

| 项 | 值 |
| --- | --- |
| OS | Debian GNU/Linux 13 (trixie), x86_64 |
| PostgreSQL | 18.7（PGDG `18.7-1.pgdg13+5`），专用集群 `18/main` |
| pgvector | 1.0.0（`postgresql-18-pgvector`），`CREATE EXTENSION vector` 成功 |
| Node | v24.19.0（仓库 engines 要求 `>=24.19.0`） |
| pnpm | 11.28.6 |
| Docker | 不可用（无 daemon）；`deploy/` 与 `scripts/` 中的 docker 调用用垫片翻译 |

实测目录：`/tmp/v1712`（1.7.12 基线）、`/tmp/v1713`（应用补丁后的 1.7.13）、
数据库 `s1713`（1.7.13 主库）、`s1713_restore`（恢复目标空库）、`s1712`（OTA 源库）、`s1712_pre`（升级前备份的还原库）。

---

## 1. 备份 / 恢复

### 1.1 初始化（1.7.13 主库）

```bash
git clone --no-hardlinks /workspace/smarthome-ai-workspace-ttwz95gl /tmp/v1713   # 85c1b68
cd /tmp/v1713 && git apply --check --binary <patch> && git apply --binary <patch>
pnpm install --frozen-lockfile
pnpm --filter @app/api prisma:generate
pnpm --filter @app/api prisma:deploy     # 56 条迁移全部成功
pnpm --filter @app/api prisma:seed
pnpm --filter @app/api build
```

- 迁移：`All migrations have been successfully applied`（日志 `logs/logs-migrate-1713.txt`）
- 种子：`roles=11, permissions=25, categories=39, products=24, admin=13800000001`（`logs/logs-seed-1713.txt`）
- 样例数据全部经 HTTP API 写入（脚本 `/tmp/harness/make-sample-data.mjs`，非仓库代码）：
  - 客户 2（验收客户甲/乙）、房屋 2、项目 1、接单 1（走完 qualified→proposed 状态机）、报价 1（`Q202612180001`，`grandTotalCents=340722`，2 个明细 + 1 个费率）
  - 1.7.13 新能力：单点写坐标（WGS84 `121.4737/31.2304`，`locationSource=manual`）+ 批量导入（GCJ-02 入参，落库换算为 `120.15039192694198/30.276420352823976`，`locationSource=import`）
  - 产物文件 2 个（`POST /api/media/uploads`，落 `uploads/2026-12-18/*.png`）

### 1.2 生成备份（`scripts/backup-full.sh`，未改一行）

```bash
BACKUP_DIR=/tmp/v1713-backups/full bash scripts/backup-full.sh
```

输出（`logs/logs-backup.txt`）：

```text
  备份目录 /tmp/v1713-backups/full/20261218-205532
✓ 数据库备份完成（256K）
✓ 产物卷归档完成（4.0K）
✓ 清单已写入 manifest.json（含 sha256，恢复前可验完整性）
✓ 当前 1 份，在保留上限 3 份内
✓ 完成：/tmp/v1713-backups/full/20261218-205532
```

| 产物 | 字节 | sha256（清单值 = 实测值） |
| --- | --- | --- |
| `db.dump`（`pg_dump -Fc`） | 258258 | `101d272ba0087d05cd4dbffff04b8ab5b43ddcd4c657f88bfa7eb0c6089b5e19` |
| `uploads.tar.gz` | 369 | `799253d0205b084ec2da50c97998d45b49be2200c1f35c9a14c1d21d8c6dff2f` |
| `manifest.json` | 540 | 见 `backup-1.7.13-manifest.json` |

内容可校验（不只「文件存在」）：

- `pg_restore --list db.dump` → 298 条 TOC 记录，其中 **49 条 `TABLE DATA`**（对应 49 张表），
  且含 1.7.13 新索引 `CustomerHouse_tenantId_latitude_longitude_idx`
- `tar -tzvf uploads.tar.gz` → `./2026-12-18/c6db5f70-…png`、`./2026-12-18/c2cb41ee-…png`（各 70 字节）
- 两个文件的 sha256 与 manifest 记录逐字节一致

### 1.3 恢复到另一个空库

先做灾难模拟：删掉 uploads 里全部产物文件（`find … -delete`，剩 0 个），
确认「文件确实丢了」再恢复，避免「本来就在，看起来恢复成功」的假象（`uploads-before.sha` 留了删前哈希）。

预演模式（`logs/logs-restore-preview.txt`）：exit 0，输出「数据库：pg_restore --clean --if-exists / 产物卷：先清空再解包 / api 会先停」，
且 docker 调用日志里只有 `ps`/`inspect`，**没有任何写操作**（`logs/docker-calls-restore.jsonl` 前 5 行）。

真恢复（目标库 `s1713_restore`，空库 → 0 张表）：

```bash
FAKE_DB_NAME=s1713_restore bash scripts/restore-full.sh /tmp/v1713-backups/full/20261218-205532 --yes
```

```text
✓ 两份备份 sha256 校验通过
  停止 api 容器（防止恢复期间继续写入）
  恢复数据库
✓ 数据库恢复完成
  清空并重建产物卷
✓ 产物卷恢复完成
  启动 api 容器
✓ 恢复完成：数据库与产物卷已回到 …/20261218-205532 的快照时刻
```

调用顺序可从 `logs/docker-calls-restore.jsonl` 复核：`stop api` → `pg_restore` →「临时容器清空卷」→「临时容器解包」→ `start api`。

### 1.4 逐表对账（`sql/counts-compare.txt`、`sql/md5-compare.txt`）

| 判据 | 结果 |
| --- | --- |
| 49 张表行数（源库 vs 恢复库） | **49/49 相等，0 处差异**（`Customer`2/`CustomerHouse`2/`Project`2/`OrderRequest`1/`Quote`1/`QuoteItem`2/`QuoteFee`1/`MediaAsset`2/`AuditLog`13/`RolePermission`109/`_prisma_migrations`56…） |
| 每张表全文内容哈希（`md5(string_agg(t::text))`） | **49/49 相等，0 处差异** |
| 表结构（`pg_dump -s`，1010 行） | 完全一致；唯一差异是 `pg_dump 18` 的随机 `\restrict` 令牌（工具自带，非结构差异，`sql/schema.diff`） |
| 产物文件 | 2 个文件 sha256 均为 `c414cd0e204de974f73753c7e28d7638e7b3691bb8b1a2bab6b25bb7fed7ce77`，与删除前一致 |

关键字段抽查（源库与恢复库逐字段相同）：

```text
验收客户甲|主宅|121.4737|31.2304|manual|2026-12-18 12:54:43
验收客户乙|次宅|120.15039192694198|30.276420352823976|import|2026-12-18 12:54:43
Q202612180001|验收 126㎡ 三室两厅|draft|340722|revision=1
```

### 1.5 恢复后应用可用性（`logs/logs-verify-restored-app.txt`）

1.7.13 API 指向 `s1713_restore`（端口 3082）：

```text
health=200
登录 201 user=13800000001
/auth/me 200 tenant=5fcd22cf-…
客户列表 200 total=2 名字=验收客户乙,验收客户甲
接单列表 200 条数=1 客户=验收客户甲
报价列表 200 条数=1
地图列表 200 items=2（含坐标与客户名）
产物列表 200 条数=2
产物文件 200 2026-12-18/c6db5f70-….png bytes=70 sha256=c414cd0e…
项目详情 GET /api/projects/:id 200 名称=验收全屋智能项目
报价详情 GET /api/quotes/:id 200 Q202612180001 / 340722 / 2 项
```

`prisma migrate status`（对恢复库）：`56 migrations found … Database schema is up to date!`
（说明恢复出来的库就是 1.7.13 的完整结构，不是「能连上但缺表」）

> 说明：`/api/projects?limit=10` 返回 404，属于**仓库现状**（`ProjectsController` 只有 `GET projects/:id`，没有列表路由），与恢复无关；项目读取改用按 id 查询验证。

---

## 2. OTA 升级 1.7.12 → 1.7.13

### 2.1 造出「1.7.12 结构 + 数据」的源库

```bash
git clone --no-hardlinks /workspace/… /tmp/v1712      # 85c1b68，VERSION=1.7.12
pnpm install --frozen-lockfile && pnpm --filter @app/api prisma:generate
pnpm --filter @app/api prisma:deploy    # 55 条迁移（无 customer_house_location）
pnpm --filter @app/api prisma:seed && pnpm --filter @app/api build
# 用 1.7.12 API（3085）经 HTTP 造同一套样例数据（不含地图接口，1.7.12 没有）
```

升级前快照：49 张表，`Customer`2 / `CustomerHouse`2 / `Project`2 / `OrderRequest`1 / `Quote`1 / `QuoteItem`2 /
`MediaAsset`2 / `Product`24 / `_prisma_migrations`55；`CustomerHouse` 14 列，**没有任何经纬度列**。

### 2.2 实跑 `deploy/upgrade.sh`（未改一行）

```bash
BACKUP_DIR=/tmp/v1712-backups/full HEALTH_URL=http://127.0.0.1:3080/api/health bash deploy/upgrade.sh
```

输出（`logs/logs-upgrade.txt`，exit 0）：

```text
=== 1. 备份数据库与 uploads ===
✓ 数据库备份完成（252K） … ✓ 备份完成：…/20261218-205930
=== 2. 构建新镜像 ===
=== 3. 数据库迁移（prisma migrate deploy） ===
56 migrations found … Applying migration `20261218140000_customer_house_location`
All migrations have been successfully applied.
=== 4. 重启 api 与 web ===
=== 5. 健康检查（上限 120s） ===
✓ 健康检查通过：http://127.0.0.1:3080/api/health → 200
升级完成（升级前备份：/tmp/v1712-backups/full/20261218-205930）
```

升级前备份可用性单独验证：把该备份 `pg_restore` 到独立库 `s1712_pre`（未走脚本，验的是备份内容）——
得 55 条迁移、无 `longitude` 列，即「升级前那一刻」的完整可回滚快照；manifest 的 db sha256
`9e1297c9…60e4e` 与实测一致。

### 2.3 迁移只增不改、行数与既有字段不变、新列可空

| 判据 | 结果 | 证据 |
| --- | --- | --- |
| 表行数（升级前备份还原库 vs 升级后） | 48/49 相等；唯一差异 `_prisma_migrations` 55→56（新增那条迁移记录，预期） | `sql/ota-counts-compare.txt` |
| 全表内容哈希 | 47/49 相等；`_prisma_migrations`（多 1 行）与 `CustomerHouse`（末尾追加 4 个 NULL 列）不同 | `sql/ota-md5-diff.txt` |
| `CustomerHouse` **既有 14 列**同口径哈希 | 升级前 `20e05dc88f1cbeccaa7ed03e89d66450` = 升级后 `20e05dc88f1cbeccaa7ed03e89d66450`，**逐字节不变** | 本报告第 2.3 节命令 |
| 结构差异（`pg_dump -s` diff） | **只有** `+ longitude / + latitude / + locationSource / + locationUpdatedAt` 与 `+ CustomerHouse_tenantId_latitude_longitude_idx`；无 drop、无 alter、无回填 | `sql/ota-schema.diff`（16 行） |
| 新列可空性 | 4 列均 `is_nullable=YES`、`column_default` 为空 | `information_schema.columns` |
| 新列是否回填 | 2 行数据 `count(longitude)=0`、`count(latitude)=0`、`count(locationSource)=0`、`count(locationUpdatedAt)=0` | `SELECT count(...)` |

即：迁移只做 `ADD COLUMN`（可空、无默认值）与 `CREATE INDEX`，没有改写任何历史行。

### 2.4 应用可启动、可读写

1.7.13 API（升级后由脚本拉起，端口 3080，指向 `s1712`）：`logs/logs-verify-ota-app.txt`

```text
health=200
登录 201 tenant=afdf4197-…
客户 200 total=2 名字=验收客户乙,验收客户甲
接单 200 条数=1 客户=验收客户甲 状态=proposed
报价 200 条数=1 Q202612180001
地图（升级后首次） 200 located=0 unlocated=2（历史房屋无坐标，符合「不回填」）
写坐标 200 source=manual lng=116.3975 lat=39.9087
地图（写坐标后） 200 located=1 首条=验收客户乙
产物 200 条数=2
```

回滚安全性反向验证：用 **1.7.12 的编译产物**连同一个已迁移库（端口 3086）——
`health=200`、登录成功、客户与接单列表正常返回（`logs/logs-1712-on-migrated-db.txt`），
印证 `upgrade.sh` 那句「迁移只加不改：旧版本代码仍可启动」。

### 2.5 升级前「先备份」提示是否到位

- 运维文档：`docs/deployment/运维手册.md` 第 151–157 行
  `### 1.7.13 升级注意事项（先备份再动手）`，明确「先备份」「迁移只加不改、不清空、不回填」
  「手工升级时先跑 `pnpm ops:backup`（或 个人中心 → 备份），再执行 `prisma migrate deploy`」「不要重置数据库」。
- 脚本：`deploy/upgrade.sh` 第 66–73 行把备份钉成 **step 1**，失败即 `die`（不碰任何东西）。
- 脚本**实际输出**中，备份步骤出现在迁移之前（见 2.2 输出顺序 `=== 1` → `=== 3`），
  成功提示也带快照路径，回滚命令一并打印。

---

## 3. `check:backup` 实跑结果

```bash
node apps/api/test/backup-scripts.mjs   # 等价 pnpm check:backup
```

**PASS：21 项通过 / 0 项失败，exit 0**（`logs/logs-check-backup.txt`）。覆盖的关键断言：
预演模式零写入、真恢复确实 stop api 后 `pg_restore`、产物卷操作必须用一次性容器（不许 `docker exec` 进已停的 api）、
顺序「先停 api 再动卷」、恢复后重启 api、tar 排除 `uploads/backups`、manifest 含 sha256、
备份目录落在卷内时拒绝执行、备份被篡改时拒绝恢复且不执行 `pg_restore`。

注意口径：这道闸门用假 docker 断言**调用序列与参数**，不验证 `pg_dump` 产物是否真能恢复 ——
后者由第 1、2 节的真实备份/恢复承担。

---

## 4. 备份/恢复脚本的缺口（只报告，未改实现）

| # | 缺口 | 影响与本次实测证据 |
| --- | --- | --- |
| G1 | `scripts/backup-full.sh` / `restore-full.sh` **硬依赖 `docker compose` 容器**（`docker compose ps -q api/db`、`docker exec`、`docker run -v`），无「宿主直连 PG / 非 compose 部署」分支 | 本机无 Docker 时必须用垫片才能跑；对不用 compose 的自部署形态（裸 PG + 进程方式）这两个脚本直接不可用 |
| G2 | 备份只对**自己刚写出的文件**算 sha256，没有回读校验（如 `pg_restore --list` 或 `pg_verify`） | `pg_dump` 中途出错且退出码为 0 的极端情况下，清单仍会「校验通过」。本次是靠人工 `pg_restore --list`（298 条 TOC / 49 TABLE DATA）补的 |
| G3 | `manifest.json` 不记录 PostgreSQL 服务端版本、`pg_dump` 版本、迁移条数 | 跨大版本恢复（如 18 → 19 或反向）没有版本护栏；本次恢复库是靠事后 `prisma migrate status` 与 `pg_dump -s` diff 才有结构结论 |
| G4 | 恢复用 `pg_restore --clean --if-exists`，只清理**备份里存在**的对象 | 恢复到「比备份更新/更脏」的库时，目标库多出的列/表/索引不会被清掉，可能与备份结构不一致。本次恢复到空库，未触发；属于潜在坑，需在运维手册注明「恢复到空库或同版本库」 |
| G5 | 恢复成功后**没有对账步骤**（行数、关键表存在性、健康检查） | 脚本「成功」= 命令退出码 0；本次 49 表行数与内容哈希对账是人工做的。建议（仅建议，未实现）在 `restore-full.sh` 末尾打印或比对行数 |
| G6 | 数据库 dump 与 uploads 归档**不是原子**：先 `pg_dump`，再 `tar` 卷 | 两者之间若有并发写入/删除，可能出现「库里有 MediaAsset 行、卷里缺文件」或反之。窗口很小但存在；本次单实例无并发写入，未触发 |

另有两条**不是缺口但需知晓**（本次实测确认）：

- 应用内 `GET /api/admin/backup` 只导出数据库行（JSON），不含 uploads 文件 —— 这也是 `backup-full.sh` 存在的理由，其 tar 排除 `uploads/backups` 与之一致。
- `backup-full.sh` 的份数上限按目录名（时间戳）字典序删旧，本次「当前 1 份，在保留上限 3 份内」行为正常。

---

## 5. 未能验证的项与原因

| 项 | 状态 | 原因 |
| --- | --- | --- |
| Docker 真镜像构建（`docker compose build api web`）与容器内 `pg_dump/pg_restore` | **未验证** | 沙箱内无 Docker（`docker: command not found`，也无 daemon/特权）。脚本里的 docker 调用由 `/tmp/harness/bin/docker` 垫片翻译：`compose ps/stop/start/up/build/run`、`inspect --format`、`exec`（把 `/repo/uploads` 映射到宿主目录）、`run -v … --entrypoint …`；每次调用都以 JSON 记录在 `logs/docker-calls-*.jsonl`。被翻译掉的正是「镜像层/容器卷语义」这一层 |
| 容器卷（named volume）语义、`docker run` 一次性容器的真实行为 | **未验证** | 同上；垫片用宿主目录等价替代 |
| nginx/web 反代层与默认 `HEALTH_URL=http://127.0.0.1:5173/api/health` | **未验证** | 无 web/nginx 容器；实测把 `HEALTH_URL` 指到 API 直连端口（3080），验证的是升级后应用健康，不是入口链路 |
| `upgrade.sh` 第 6 步「健康检查失败自动回滚」 | **未验证（未制造失败）** | 未刻意破坏升级；改为把**升级前备份**恢复到独立库 `s1712_pre`，验证「有可回滚的真实快照」（55 迁移 / 无新列） |
| 真实 1.7.12 容器 → 1.7.13 容器替换 | **未验证** | 无镜像；升级后的 api 是 `/tmp/v1713` 的编译产物（`apps/api/dist`） |
| 桌面端（Electron 内嵌 PG、OTA） | **未验证** | 无 macOS/Windows 打包机，且 `verify:runtime` 需桌面运行时；不属于本次 Linux 侧实测环境 |
| 前端页面（地图/标签/UI）渲染 | **未验证** | 本次只做备份恢复与 OTA，未起 Vite/浏览器；API 层已验证地图接口数据面 |
| 应用内 JSON 备份端点 `/api/admin/backup` | **未执行** | 与主链路（`backup-full.sh`）重复且已知不含文件；按要求只验证仓库备份脚本 |

---

## 6. 证据索引（均在本目录）

```text
verify-1.7.13/
├── report.md                          # 本报告
├── backup-1.7.13-manifest.json        # 1.7.13 备份清单（含 sha256/字节数）
├── pre-upgrade-1.7.12-manifest.json   # 升级前备份清单
├── uploads-before.sha                 # 灾难模拟前 uploads 文件哈希
├── logs/
│   ├── logs-migrate-1713.txt / logs-seed-1713.txt   # 1.7.13 迁移(56)与种子
│   ├── logs-migrate-1712.txt / logs-seed-1712.txt   # 1.7.12 迁移(55)与种子
│   ├── logs-backup.txt                # backup-full.sh 实跑输出
│   ├── logs-restore-preview.txt       # 预演（零写入）
│   ├── logs-restore.txt               # 真恢复输出
│   ├── logs-verify-restored-app.txt   # 恢复后应用登录/读取/文件下载
│   ├── logs-upgrade.txt               # deploy/upgrade.sh 全流程输出
│   ├── logs-verify-ota-app.txt        # 升级后应用可用性
│   ├── logs-1712-on-migrated-db.txt   # 1.7.12 代码在已迁移库上启动（回滚兼容）
│   ├── logs-check-backup.txt          # check:backup 21/21
│   └── docker-calls-{backup,restore,upgrade}.jsonl  # 垫片逐条 docker 调用记录
└── sql/
    ├── counts-compare.txt             # 49 表行数：源库 vs 恢复库
    ├── md5-compare.txt                # 49 表内容哈希：源库 vs 恢复库
    ├── schema.diff                    # 结构 diff（仅 \restrict 随机令牌）
    ├── ota-counts-compare.txt         # 49 表行数：升级前 vs 升级后
    ├── ota-md5-diff.txt               # 内容哈希差异清单（2 张表，均已解释）
    └── ota-schema.diff                # 结构 diff：只多 4 列 + 1 索引
```

复现要点（本机命令）：

```bash
# 1.7.13 主库备份 → 恢复另一个空库
BACKUP_DIR=/tmp/v1713-backups/full bash scripts/backup-full.sh
FAKE_DB_NAME=s1713_restore bash scripts/restore-full.sh /tmp/v1713-backups/full/<stamp> --yes
# OTA
DB=s1712 BACKUP_DIR=/tmp/v1712-backups/full bash deploy/upgrade.sh
# 行数/内容对账
psql "$SRC" -c 'select count(*) from "<表>"'; psql "$DST" -c 'select count(*) from "<表>"'
psql "$DB" -c "select md5(string_agg(x, E'\n' order by x)) from (select t::text x from \"<表>\" t) s"
```
