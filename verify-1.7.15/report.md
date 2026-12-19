# 1.7.15 长期运行与运维复核报告

- 复核对象：`main` = `0950e2f5abc62e8eb6daaa2336ec0eaf995e8caf`（VERSION 1.7.15）
- 复核方式：**只读**。未改任何仓库代码、未提交、未 push、未打 tag；验证脚手架全部放在 `/tmp/run1715/`、仓库检出在 `/tmp/v1715`。
- 复核时间：2026-12-19 14:2x–14:5x（Asia/Shanghai）
- 证据目录：[evidence](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence)

## 0. 结论

| 项目 | 结论 | 依据 |
|---|---|---|
| 生产构建 + PG18 + pgvector 部署 | **通过** | `prisma migrate deploy` 56 条全绿、seed 正常、`node dist/src/main.js` 以 `NODE_ENV=production` 起得来、nginx 同源反代 `/api` 200 |
| 10 分钟连续采样（RSS/CPU/fd/日志） | **通过，未见泄漏或异常增长** | api RSS 195→220MB 后 9.5 分钟稳定在 216–222MB；fd 恒为 24；线程 15 恒定；error 日志窗口内 0 新增 |
| 磁盘写入增量 / 反复擦写 | **通过（本机 diskstats 不可用，改用等价口径）** | 窗口内可归因写入 ≈3.1MB（PG `write_bytes` 2.58MB + WAL 494KB）；uploads/日志/临时目录均无异常增长 |
| 备份 / 恢复实跑 | **闭环** | manifest v2 字段齐全、sha256 自校验一致、恢复四道自证全过、六类失败/降级路径退出码符合预期 |
| 1.7.14 → 1.7.15 升级演练 | **闭环（零数据库变更）** | `migrate deploy` 输出 `No pending migrations`；库结构规范化后 sha256 前后一致；数据指纹逐表一致 |
| 1.7.12 → 1.7.15 真实迁移（补充验证「只增不改」） | **通过** | 迁移后结构差异仅「4 个可空列 + 1 个索引」，无 DROP、无类型变更；49 张表行数与数据指纹不变 |
| 旧版本回滚可用性 | **通过** | 恢复升级前快照后，1.7.12 二进制在 56 条迁移的库上：health 200、登录成功、读列表 200、写入 201、素材文件 200 |

**未发现阻断发布的缺陷。** 发现 4 项运维口径缺口（第 7 节），其中 2 项是「host 模式缺少等价工具/文档」，1 项是文档与实现口径不一致，1 项是环境限制导致 1.7.14 基线不可得（已在第 8 节说明替代证据链）。

---

## 1. 环境与方法

| 组件 | 版本 / 说明 |
|---|---|
| 仓库 | `0950e2f`（1.7.15），检出到 `/tmp/v1715`（`git checkout -b verify-1715 0950e2f`），不改工作区仓库 |
| Node | v24.19.0（`engines` 要求 ≥24.19.0） |
| pnpm | 11.28.6 |
| PostgreSQL | 18.7（Debian 18.7-1.pgdg13+5，PGDG 源 `trixie-pgdg`） |
| pgvector | 1.0.0（`CREATE EXTENSION vector` 成功，`extversion=1.0.0`） |
| Web 入口 | nginx 1.26.3，直接用仓库 `apps/web/nginx.conf`（仅替换 root 与 upstream 地址、`listen 5173`） |
| 运行模式 | **host**：PG 集群直装 + `node apps/api/dist/src/main.js` + nginx 托管 `apps/web/dist` |
| API 环境变量 | `NODE_ENV=production`、`PORT=3080`、`HOST=127.0.0.1`、`JWT_SECRET`（`openssl rand -hex 32`）、`SECRETS_KEY`（64 hex）、`REGISTRATION_MODE=closed`、`SEED_ADMIN_PASSWORD`（非预置值，过生产红线）、`UPLOAD_DIR=/tmp/run1715/uploads` |

说明两点口径：

1. **本机没有 docker**（`command -v docker` 为空），因此无法验证 compose/docker 模式本身（含容器日志轮转、`docker compose stop api` 那段恢复逻辑）。备份/恢复用的是 1.7.14 起支持的 **host 直连模式**，这既是真库真路径，也顺带证明「host 模式确实一个 docker 命令都不调」——本机根本没有 docker 可调。
2. compose 里「web」服务本身就是 nginx（`docker-compose.yml` 的 `web` 服务用 `apps/web/Dockerfile` + `apps/web/nginx.conf`）。所以采样里的「web」与「nginx」是**同一个进程**：下表 `web/nginx worker` 一列同时代表两者；宿主机上另有一个 nginx master（RSS < 5MB，不单独成列）。

采样窗口：`06:32:01Z → 06:42:20Z`（619s，21 点，30s 间隔）。窗口内同时施加两路负载，避免「空转全 0」：

- 读负载：每 2s 一轮 `GET /`、`GET /api/health`、`GET /api/customers?limit=20`，窗口内 **939 次成功 / 0 失败**（[traffic.log](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/logs/traffic.log)）。
- 写负载：每 10s 建一位客户、每 60s 上传一张小图，窗口内 60 位客户 + 10 张图（[workload.log](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/logs/workload.log)）。

---

## 2. 采样：RSS / CPU / 文件描述符

### 2.1 汇总

| 进程 | RSS 首 | RSS 末 | RSS 峰 | CPU 均值 | fd 首→末 | 线程 |
|---|---|---|---|---|---|---|
| api（node） | 194.8 MB | 219.6 MB | 222.0 MB | 0.67% | 24 → 24 | 15（恒定） |
| web / nginx worker | 3.1 MB | 3.1 MB | 4.0 MB | 0.04% | 11 → 10 | - |
| postgres（全部后端合计，12 进程） | 134.6 MB | 137.4 MB | 157.1 MB | 0.16% | 407 → 418 | 12 → 12 |

### 2.2 逐点序列（api RSS 稳定在 216–222MB，无爬升）

| # | 时刻(UTC) | api RSS | api CPU | api fd | nginx RSS | pg RSS | pg fd |
|---|---|---|---|---|---|---|---|
| 0 | 06:32:01 | 195 MB | 0.00% | 24 | 3.1 MB | 135 MB | 407 |
| 1 | 06:32:32 | 220 MB | 0.51% | 24 | 3.1 MB | 135 MB | 407 |
| 2 | 06:33:03 | 222 MB | 0.94% | 24 | 3.2 MB | 135 MB | 412 |
| 3 | 06:33:34 | 222 MB | 0.45% | 24 | 3.2 MB | 135 MB | 412 |
| 4 | 06:34:05 | 218 MB | 1.03% | 24 | 3.2 MB | 135 MB | 412 |
| 5 | 06:34:36 | 218 MB | 0.52% | 24 | 3.2 MB | 136 MB | 413 |
| 6 | 06:35:07 | 218 MB | 0.48% | 24 | 3.1 MB | 136 MB | 419 |
| 7 | 06:35:38 | 217 MB | 0.94% | 24 | 3.2 MB | 136 MB | 419 |
| 8 | 06:36:09 | 217 MB | 0.45% | 24 | 3.2 MB | 136 MB | 419 |
| 9 | 06:36:40 | 216 MB | 1.00% | 24 | 3.2 MB | 136 MB | 419 |
| 10 | 06:37:11 | 217 MB | 0.45% | 24 | 3.2 MB | 137 MB | 419 |
| 11 | 06:37:42 | 218 MB | 0.97% | 25 | 3.1 MB | 157 MB | 469 |
| 12 | 06:38:13 | 218 MB | 0.42% | 25 | 3.1 MB | 136 MB | 420 |
| 13 | 06:38:44 | 219 MB | 0.55% | 24 | 3.2 MB | 136 MB | 413 |
| 14 | 06:39:15 | 219 MB | 0.97% | 24 | 3.2 MB | 136 MB | 410 |
| 15 | 06:39:46 | 219 MB | 0.48% | 24 | 3.2 MB | 137 MB | 416 |
| 16 | 06:40:17 | 219 MB | 1.10% | 24 | 3.1 MB | 137 MB | 416 |
| 17 | 06:40:48 | 220 MB | 0.58% | 24 | 4.0 MB | 138 MB | 417 |
| 18 | 06:41:19 | 220 MB | 0.45% | 24 | 3.1 MB | 137 MB | 417 |
| 19 | 06:41:49 | 220 MB | 0.84% | 24 | 3.2 MB | 137 MB | 417 |
| 20 | 06:42:20 | 220 MB | 0.32% | 24 | 3.1 MB | 137 MB | 418 |

判读：

- **api RSS 的形态是「首 30 秒到位、之后持平」**：第 0→1 点从 195MB 涨到 220MB（V8 堆 + Prisma 引擎 + 首批连接），随后 19 个点全部落在 216–222MB 区间，**不存在逐点爬升**。这是「已稳定」的形态，不是「泄漏早期」。
- **fd 恒定 24**（第 11、12 点为 25，是当时并发的上传/登录各占一个句柄，下一轮回落）。线程恒 15。
- **postgres 的 RSS 尖峰 157MB 出现在第 11 点**，下一轮回落到 136MB —— 对应 autovacuum 起来扫了一次。`shared_buffers` 默认 128MB，RSS 135–138MB 属正常水位，不增长。
- **pg fd 407–469 的波动来自采样器自己**：每轮采样要起 `psql`，每个连接一个后端、若干 fd，样本点正好撞上就高。不是 pg 泄漏（若泄漏应单调上升，实际每轮落回 407–420）。
- CPU：api 0.32%–1.10%（均值 0.67%）、nginx 0.03%–0.06%、pg 均值 0.16%。5 核机器上属于「几乎空闲」。

> 原始逐点数据：[sample.csv](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/data/sample.csv)；api 进程 io 补采：[sample-api-io.csv](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/data/sample-api-io.csv)。

---

## 3. 日志：error 计数与增速

| 日志 | 窗口首 | 窗口末 | 增量 | 折算/小时 | 其中 error 行 |
|---|---|---|---|---|---|
| `api.log`（Nest，生产只留 warn/error） | 710 B | 710 B | **0** | 0 | 0 |
| `nginx-error.log` | 940 B | 940 B | **0** | 0 | 1（历史一条，见下） |
| `nginx-access.log` | 60,291 B | 148,837 B | 88,546 B | 514 KB | - |
| PostgreSQL 日志 | 1,025 B | 1,792 B | 767 B | 4.4 KB | 0 |

**error 计数：窗口内三处均为 0 新增。** 全量扫一遍全部日志里的 error/fatal，只有 6 条，逐条都能归因到本次验证动作，**没有一条来自应用逻辑**：

| 位置 | 内容 | 归因 |
|---|---|---|
| `nginx-error.log:1` | `connect() failed (111: Connection refused) ... /api/health` | 14:25 首轮起 nginx 时 api 尚未启动（顺序问题，非缺陷） |
| PG 日志 14:43:14 | `column "checkpoints_timed" does not exist` | 我探 PG18 的 `pg_stat_bgwriter` 列名（PG17 起拆表），探测语句写错 |
| PG 日志 14:44:25 ×2 | `password authentication failed` | 备份失败用例 B3（故意给错口令） |
| PG 日志 14:44:55 | `missing FROM-clause entry for table "c"` | 我第一版指纹 SQL 写错（已修正） |
| PG 日志 14:47:53 | `column "longitude" does not exist` | 1.7.12 库里探「新列是否存在」，预期报错 |

增速判读：

- **`api.log` 零增长是设计结果**：`apps/api/src/main.ts` 在生产把 logger 收敛到 `['warn','error']` 并 `overrideLogger`，正常业务流量不产生任何一行。10 分钟 60 次写请求 0 行日志。
- **唯一持续增长的是 nginx access log**（514 KB/h ≈ 12 MB/天）。这是 host 模式下的**唯一无上限文件**：容器部署有 `x-log-rotate`（10m × 2，`docker-compose.yml:15-23`），host 模式没有任何 logrotate 配置，详见第 7 节缺口 B。

---

## 4. 磁盘：写入增量与「反复擦写」判断

### 4.1 `/proc/diskstats` 在本机不可用（如实记录）

```
$ awk '$4>0 {print $3,$4,$8,$10}' /proc/diskstats   # 无任何设备有读写计数
pmem0 r=0 w=0 rsec=0 wsec=0
pmem0p1 r=0 w=0 rsec=0 wsec=0
$ mount | grep ' / '
none on / type virtiofs (rw,relatime)
```

根卷是宿主共享的 virtiofs，`pmem0` 的扇区计数器恒 0，`statfs` 的可用空间还随同宿主其他租户抖动（窗口内 "变化" −2,442,887,168 B，而本应用总写入只有 3MB 量级，两者差三个数量级，显然不可归因）。所以这一节改用**等价口径**：进程级 `/proc/<pid>/io` + WAL 位置 + 库/目录体积增量。

顺带一条环境限制：本沙箱 root 没有 `CAP_SYS_PTRACE`，读不到 `postgres`/`nobody` 属主进程的 `/proc/<pid>/io`（`权限不够`）。解决方式是**以进程属主身份读**（`sudo -u postgres cat /proc/<pid>/io`），等价于 root 读取，不是放过了这一项。

### 4.2 窗口内写入增量（619s）

| 口径 | 首 | 末 | 增量 | 折算/小时 |
|---|---|---|---|---|
| postgres 全部进程 `write_bytes` 累计 | 49,688,152 | 52,269,415 | **2,581,263 B（2.46 MiB）** | 15.0 MB |
| WAL 位置（`pg_current_wal_lsn` 差值） | 32,695,536 | 33,189,344 | **493,808 B** | 2.87 MB |
| `pg_database_size` | 11,794,111 | 11,957,951 | **163,840 B** | 0.95 MB |
| nginx worker `write_bytes` | 9,056,056 | 9,144,602 | **88,546 B**（= access log 增量） | 514 KB |
| api 进程 `write_bytes` | 9,006,724 | 9,007,004 | **280 B**（只在启动写日志与产物） | 16 KB |
| uploads 目录 | 9,006,369 | 9,007,069 | **700 B**（10 张 70B 小图） | 4 KB |
| `pg_wal` 目录体积 | 32 MiB | 32 MiB | 0 | 0（16MB 段循环回收） |

### 4.3 是否有反复擦写 / 无限增长

- **无反复擦写迹象**：uploads 只在上传时新增（10 张新图 = +700B，无既有文件被重写）；`api.log`、`nginx-error.log`、PG 日志在窗口内字节数不动或按线性小量增长；`pg_wal` 恒为 32MiB（两段 16MB 循环使用），不是「WAL 只增不减」。
- **增长都是线性的、且能对上业务量**：60 次写 → 494KB WAL ≈ 8KB/次（含 `AuditLog` / `ChangeSnapshot` 写）；60 次读+写 → 88KB access log ≈ 94B/请求。没有「空转也在涨」的项。
- **没有孤儿临时文件**：备份前后 `find $BACKUP_DIR -maxdepth 1 -name '.tmp-*'` 为空；备份脚本的临时目录只在失败时清理，成功即原子改名（见第 5 节）。
- 需要盯的只有一处：**host 模式的 nginx access log 无轮转**（12MB/天、4.4GB/年），这是唯一会随时间无限增长的文件 —— 见缺口 B。

---

## 5. 备份 / 恢复实跑

### 5.1 全量备份（host 模式，真实 PG18 + pgvector）

```bash
BACKUP_DB_MODE=host \
DATABASE_URL='postgresql://smarthome:***@127.0.0.1:5432/smarthome?schema=public' \
UPLOADS_DIR=/tmp/run1715/uploads BACKUP_DIR=/tmp/run1715/backups \
bash scripts/backup-full.sh
```

输出（[backup-1.log](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/logs/backup-1.log)）：

```
✓ 数据库备份完成（276K）
✓ dump 回读通过（283 个目录条目，其中 49 个表数据段）
✓ 产物目录归档完成（8.6M）
✓ 元数据：PostgreSQL 18.7 (Debian 18.7-1.pgdg13+5) / 迁移 56 条 / 表 49 张
✓ 清单已写入 manifest.json（含版本 / 迁移 / 表数 / 逐表行数 / sha256）
✓ 当前 1 份，在保留上限 3 份内
```

`manifest.json`（v2）实测字段（[manifest-20261219-144320.json](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/data/manifest-20261219-144320.json)）：

| 字段 | 实测值 | 结论 |
|---|---|---|
| `schemaVersion` / `appVersion` / `mode` | `2` / `1.7.15` / `host` | 符合 v2 口径，且版本来自 VERSION 唯一事实源 |
| `database.serverVersion` | `18.7 (Debian 18.7-1.pgdg13+5)` | 记了服务端真实版本 |
| `database.pgDumpVersion` | `pg_dump (PostgreSQL) 18.7 ...` | 客户端版本也记了（host 模式「客户端不得低于服务端」的判断依据） |
| `database.migrations` / `tables` | `56` / `49` | 与库内实测一致 |
| `database.rows` | 49 张表逐表行数，合计 625 行 | 逐表精确行数（`query_to_xml` 单条 SQL） |
| `toc.entries` / `toc.tableData` | `283` / `49` | `pg_restore --list` 回读的目录统计，用于检测截断 |
| `pieces.db` / `pieces.uploads` | 279,448 B / 9,009,787 B + 各自 SHA256 | 与 `sha256sum` 实算**完全一致** |
| `excluded` | 排除 `uploads/backups/` | 与应用内 JSON 快照去重 |

原子性：备份目录下只有正式快照目录，**没有 `.tmp-*` 残留**；`manifest.json` 是最后写入的（脚本第 6 步）。保留份数：`BACKUP_KEEP=1` 连跑 3 次，实测第 2、3 次分别打印「已删除超出保留上限的旧备份」，最终只剩 1 份（[retention-1..3.log](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/logs/retention-1.log)）。

### 5.2 恢复：四道自证 + 更脏的库

预演（不带 `--yes`）退出码 0、不落盘，只打印将要执行的动作（[restore-preview.log](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/logs/restore-preview.log)）。

真恢复前把库与产物都做脏：

- 删 4 位客户（80 → 76）
- 建多余表 `manual_probe`（1 行）
- 删 2 个产物文件、塞 1 个 `extra-junk.txt`

恢复输出（[restore-1.log](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/logs/restore-1.log)）：

```
✓ 两份备份 sha256 校验通过
✓ dump 回读通过（49 个表数据段）
✓ 数据库恢复完成
! 库中存在备份里没有的表：manual_probe（--clean 只删除 dump 内的对象，多余对象保留未动）
  逐表对账范围：49 张表 / 625 行；多余对象 1 个
✓ 逐表行数对账通过
! 恢复后的库比备份「更脏」：上面列出的多余对象不是本次恢复写入的，需要时请人工清理
✓ 产物目录恢复完成
```

恢复后实测：

- 客户 76 → **80**（回到快照时刻）
- 产物目录 19 个文件 → **20 个文件 / 9,007,139 B**；`extra-junk.txt` 已消失；`tar` 解包到临时目录后 `diff -r` 与恢复目录**逐字节一致**
- `manual_probe` **保留**（脚本明确点名告警、不自动 drop，符合设计）
- 应用可用：health 200、管理员登录拿到 token、`GET /api/customers` 200、`GET /api/media/assets/{id}/file` 200（70B）

### 5.3 失败与降级路径的退出码（要求的「失败退出码非 0」）

| 用例 | 构造方式 | 实测退出码 | 实测输出 |
|---|---|---|---|
| F1 备份文件损坏 | 翻转 `db.dump` 第 1000 字节 | **1** | `✗ db.dump 校验和不符，备份已损坏，拒绝恢复`（在写库**之前**退出） |
| F2 恢复结果与清单不符 | 把 manifest 里 `Customer` 行数 +1 | **1** | `! 行数不符：Customer 期望 81，实际 80` + `不要投入生产` |
| F3 旧版 manifest | 删掉 `toc` 与 `rows` 字段 | **0** | `! 清单没有逐表行数（旧版备份），跳过行数对账 —— 只证明了恢复命令成功`（不假装校验） |
| B1 产物目录不存在 | `UPLOADS_DIR=/tmp/run1715/nope` | **1** | `✗ UPLOADS_DIR 不存在` |
| B2 备份目录落在产物目录内 | `BACKUP_DIR=$UPLOADS_DIR/bk` | **1** | `✗ 备份目录不能放在上传目录内（会自我递归打包）` |
| B3 数据库口令错误 | `DATABASE_URL` 用错误口令 | **1** | `✗ 数据库备份失败（临时目录已清理，不产生半成品快照）`，且备份根下**没有** `.tmp-*` 残留 |

另外验证了「迁移条数」这一类差异：`restore-full.sh` 并不单独比对 `manifest.database.migrations`，而是把 `_prisma_migrations` 当作 49 张表之一参与行数对账 —— 我删掉 1 条迁移记录再恢复，恢复后行数回到 56、对账通过（恢复本身就是把快照写回去）。也就是说「迁移条数不一致」**只能通过行数对账间接发现**，旧 manifest（无 `rows`）时完全不检查。见缺口 C。

---

## 6. 升级演练

### 6.1 1.7.14 → 1.7.15：零数据库变更（要求的「迁移只增不改」）

**基线可得性说明（重要）**：本环境拿不到 1.7.14 的树 `4149176` —— 远端 `origin/main` 是 squash 后的单提交 `0950e2f`，工作区仓库只有 `e5413ef`（1.7.12）与 `0950e2f` 两个根提交，共享盘也只有 `1.7.13 → 1.7.14` 的补丁（其基线 1.7.13 同样不可得）。因此改用**三条证据合起来的等价结论**，而不是跑 1.7.14 二进制：

1. 迁移集只有 56 条，最后一条 `20261218140000_customer_house_location` 归属 **1.7.13**（CHANGELOG 第 219 行在该版本条目内）；
2. CHANGELOG 的 1.7.14 与 1.7.15 都明确写「**不改数据模型**」；
3. 实测：在 1.7.14 等价的库（56 条迁移 + 真实业务数据）上跑 1.7.15 的 `prisma migrate deploy`，输出 `56 migrations found` → **`No pending migrations to apply.`**，退出码 0（[upgrade-migrate.log](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/logs/upgrade-migrate.log)）。

升级动作前后对比（同一库，真实数据）：

| 检查 | 升级前 | 升级后 | 结论 |
|---|---|---|---|
| 结构（`pg_dump --schema-only`，剥掉 PG18 每份 dump 随机的 `\restrict` token） | `7d3e3a53…fa7f0` | `7d3e3a53…fa7f0` | **逐字节一致**，零 DDL |
| 49 张表行数 + 全表数据指纹 | 见 `fp-before.txt` | 见 `fp-after.txt` | **完全一致**（`diff` 无输出） |
| 迁移条数 | 56 | 56 | 不变 |
| 启动与业务 | - | `[startup] 智能家居 AI 工作台 1.7.15 env=production node=v24.19.0`、health 200、登录/读列表 200 | 通过 |

> 说明：`pg_dump` 18 会在每份输出首尾插入一段随机的 `\restrict <token>` 安全标记（两张 dump 一定不同），所以比对前要先把这一行规范化；规范化后 sha256 相同才算真一致。证据：[schema-before.norm / schema-after.norm](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/sql/schema-before.norm)。

### 6.2 1.7.12 → 1.7.15：真实迁移的「只增不改」硬证据

为了不只依赖「零迁移」这一条，另建了一个 **55 条迁移**的库（`smarthome_v12`，用 1.7.12 的树 `e5413ef` 建库 + 种子 + 通过 API 造 12 位客户/12 套房屋/12 个项目/交付链/5 张图），再用 1.7.15 的 `prisma migrate deploy` 补最后一条：

```
56 migrations found in prisma/migrations
Applying migration `20261218140000_customer_house_location`
All migrations have been successfully applied.
```

结构差异（`v12-schema.diff`，16 行，全量如下）：

```sql
-- 旧：CustomerHouse 最后一列是 updatedAt
+    longitude double precision,
+    latitude double precision,
+    "locationSource" text,
+    "locationUpdatedAt" timestamp(3) without time zone

+ CREATE INDEX "CustomerHouse_tenantId_latitude_longitude_idx"
+   ON public."CustomerHouse" USING btree ("tenantId", latitude, longitude);
```

**只有 4 个可空列 + 1 个索引；没有 DROP、没有类型变更、没有加 NOT NULL 不带默认值。**

数据侧：

| 检查 | 结果 |
|---|---|
| 49 张表行数 | **逐表一致**（`v12-fp-before.txt` vs `v12-fp-after.txt`，仅 `CustomerHouse` 与 `_prisma_migrations` 两行不同） |
| 既有列内容 | 未变（抽查 `name/area/houseType/createdAt` 与建库时写入值一致；`ALTER TABLE ADD COLUMN` 可空列不可能改动既有值） |
| 新列取值 | 12 套房屋全部 `longitude/latitude = NULL`，`locationSource/locationUpdatedAt = NULL`，四列 `is_nullable = YES` |
| 新版本读旧数据 | 1.7.15 起在 `smarthome_v12` 上：health 200、登录成功、`GET /api/customers` 返回 1.7.12 造的数据、新接口 `GET /api/map/customers` → `{"located":0,"unlocated":12,"total":12}` |

### 6.3 旧版本回滚可用

按 `deploy/upgrade.sh` 的回滚顺序（恢复升级前快照 → 换回旧镜像）在 host 模式下手工复现：

1. 用 1.7.15 的 `restore-full.sh ... --yes --merge` 恢复到升级前快照：`50 张表 / 627 行，多余对象 0 个`，`✓ 逐表行数对账通过`（[rollback-restore.log](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/logs/rollback-restore.log)）。
2. 起 **1.7.12 二进制**（`/tmp/v1712` 构建产物）：
   - `GET /api/health` → **200**
   - 管理员登录 → token 227 字符
   - `GET /api/customers?limit=2` → **200**，返回恢复后的数据
   - `POST /api/customers` → **201**（旧版本写入正常）
   - `GET /api/media/assets/{id}/file` → **200 / 70B**（产物卷恢复后文件可读）
3. 顺带测了旧版本容器 CMD 会跑的迁移命令：1.7.12 的 `prisma migrate deploy` 对着 56 条迁移的库输出 `55 migrations found` → **`No pending migrations to apply.`**，退出码 0（[rollback-1712-migrate.log](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/logs/rollback-1712-migrate.log)）。即「换回旧镜像」这一半不会因为库比代码新而卡住。

结论：**1.7.14 → 1.7.15 的升级是纯代码升级（零 DDL），先备份、迁移零变更、旧版本可回滚三条都实测成立**；而且把范围放大到 1.7.12 → 1.7.15，迁移仍然满足「只增不改」。

---

## 7. 发现的问题（按影响排序）

### A. `ops-check.sh` 在 host 模式下 6/7 项静默跳过，且会打印一句误导性结论

- 证据：`pnpm ops:check` 输出（[ops-check.log](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/logs/ops-check.log)）

```
=== 1. 磁盘 ===            ✓ 根卷可用 1356G / 1475G
=== 2. Docker 占用 ===     ! 未安装 docker，跳过
=== 3. 容器日志 ===        aisaas-api-1/web-1/db-1 未运行，跳过
                           上限均为 10m × 2，三容器合计不超过 60MB      ← 三容器都没跑，这句仍然打印
=== 4. 备份留盘 ===        跳过
=== 5. 产物占用 vs 配额 === 跳过
=== 6. 数据库体积 ===       跳过
=== 7. 容器内存 ===        （空）
```

- 位置：`scripts/ops-check.sh:33`（`command -v docker` 分支）、`:42`（未装 docker 只 warn）、`:49-51`（按容器名 `aisaas-*-1` 取日志配置，名字对不上就「未运行」）、`:59`（`[ "$MISSING" = 0 ] && note "上限均为 10m × 2..."` —— 全部跳过时 `MISSING` 仍是 0，于是打印了「已设上限」的结论）、`:67`（`docker ps` 判 `aisaas-api-1`）。
- 复现：任意 host 部署机器（或本机）跑 `pnpm ops:check`，观察 2–7 节全部跳过、第 3 节仍打印上限结论。
- 影响：**运维体检在 host 模式下等于只体检了磁盘**。1.7.14 新增 host 备份模式后，体检脚本没有等价分支；「备份份数 / 产物配额 / 库体积 / 日志上限」四项在 host 部署上无人盯。第 59 行的输出还会让人误以为日志上限已生效。
- 建议（未实施，只读复核）：`:59` 改为仅在 `MISSING=0` 且确实检查过至少一个容器时打印；host 模式补 `du -sm $UPLOADS_DIR`、备份目录份数、`pg_database_size`、日志文件体积四项等价检查。

### B. host 模式日志无轮转（唯一会无限增长的文件）

- 证据：容器部署的日志上限在 `docker-compose.yml:15-23`（`driver: local`、`max-size: 10m`、`max-file: 2`）；`docs/deployment/运维手册.md:29` 也只写了容器口径。host 模式（`node dist/src/main.js`）没有任何 logrotate 配置，nginx 用 `access_log` 直写文件。
- 实测：窗口内 nginx access log +88,546 B / 619s → **约 514 KB/h、12 MB/天、4.4 GB/年**（按当前负载）；`api.log` 因为生产只记 warn/error，10 分钟 0 增长。
- 影响：host 部署跑一年，单 access log 就能吃掉 4GB+；某天报错刷屏时 `api.log` 也会无上限增长（此时没有容器层的 10m×2 兜底）。
- 建议：运维手册补一节 host 模式的 logrotate 示例（`daily` + `rotate 7` + `compress`，对 `api.log`、`nginx-access.log`、`nginx-error.log` 三条），或把 nginx 日志改走 journald。

### C. 文档称「迁移条数对不上同样算失败」，实现里没有独立比对

- 文档：`docs/deployment/运维手册.md:175`「恢复前会把 `_prisma_migrations` 等表一起对账，迁移条数对不上同样算失败。」
- 实现：`scripts/restore-full.sh` 全文**没有** `migrat` 字样（`grep -n migrat scripts/restore-full.sh` 为空），对账只遍历 `manifest.database.rows`（`:242-299`）。因为 `_prisma_migrations` 本身是 49 张表之一，**行数不一致确实会以 `DIFF` 形式被抓到并退出 1**，所以「算失败」这句话在「新 manifest」前提下成立；但：
  - 旧 manifest（无 `rows`）时完全不检查迁移条数（`:242-243` 只提示「跳过行数对账」）；
  - 报错信息是「行数不符：_prisma_migrations 期望 N，实际 M」，不会点明「迁移条数不对」。
- 影响：不构成数据风险，属**口径与可读性**问题；但升级/回滚排障时，看到「行数不符」需要自己翻译成「迁移少了一条」。
- 建议：要么在 `restore-full.sh` 里显式读 `manifest.database.migrations` 并与 `count(_prisma_migrations)` 比对（失败提示写清「迁移条数」），要么把文档改成「迁移条数通过 `_prisma_migrations` 的行数对账间接校验」。

### D. host 部署没有等价的升级脚本（`deploy/upgrade.sh` 仅支持 docker）

- 位置：`deploy/upgrade.sh:46-50` 一连三条 `die`：`未找到 docker`、`未找到 docker compose`、`db/api 容器未运行`。
- 影响：1.7.14 起官方支持 host 备份模式，但**升级顺序（先备份 → 迁移 → 重启 → 健康检查 → 失败回滚）只在 docker 路径被钉死**。host 用户只能照文档手工执行，顺序错了没有脚本兜底 —— 而 `upgrade.sh` 存在的全部理由就是「顺序错一步不可逆」。
- 本次演练就是手工复现这套顺序（备份 → `migrate deploy` → 重启 → health → 失败则 `restore --merge`），可作 host 版脚本的雏形。
- 建议：给 `upgrade.sh` 加 `--mode host`（`BACKUP_DB_MODE=host` + `DATABASE_URL` + `UPLOADS_DIR` + 一个 `--restart-cmd`），或在运维手册写明「host 部署的手工升级清单」并标注「不在 upgrade.sh 覆盖范围内」。

### E. 环境限制：1.7.14 基线 `4149176` 不可得（不影响结论）

- 现象：`git cat-file -t 4149176` → `Not a valid object name`；`git log --all` 只有 `e5413ef` 与 `0950e2f` 两个根提交；`git fetch origin` 后 `origin/main` 仍是 `0950e2f`。
- 处理：用 6.1 的三条证据链替代（迁移集归属 + 两版 CHANGELOG 声明 + 实测 `No pending migrations`），并用 6.2 的 1.7.12 → 1.7.15 真实迁移补足「只增不改」的硬证据。**结论不受影响，但「直接跑 1.7.14 二进制」这一动作本环境无法复现**，如实标注。

### F. 观察项（不算缺陷，但值得知道）

- 备份保留裁剪用 `find -name '20*'`（`scripts/backup-full.sh:291-297`）：若同一个 `BACKUP_DIR` 里放了别的以 `20` 开头的目录（手工快照、导出的旧包），会被一起纳入「超限删除」。本次实测目录里只有正式快照，行为正确。
- `restore-full.sh:191` 在 host 模式只 `warn`「本脚本不会操作你的进程管理器」：恢复期间 API 若还在跑，会写出混合状态。这是设计选择（不去猜用户的进程管理器），文档也写了，但**没有强校验**（例如检测 3080 是否 listen、直接拒绝）。本次测试前均手动停 API。

---

## 8. 未能验证的项目（如实标注）

| 项目 | 原因 |
|---|---|
| docker / docker compose 部署本身 | 本机无 docker（`command -v docker` 为空）。compose 的 `db`（pgvector 镜像）、`api` 容器、`web` 容器、`x-log-rotate` 日志轮转、`docker compose stop api` 那段恢复逻辑均未实跑；host 模式是真实等价路径（同一份 SQL、同一套脚本、真实 PG18+pgvector） |
| 桌面端（Electron） | 本次范围是服务端长期运行与运维；桌面端需要 macOS/Windows 打包链，本 Linux 沙箱无法自证 |
| 模型调用链（对话/生图/生视频） | 需要真实上游 Key，且会对外产生费用与数据；本次只验证「未配 Key 时返回 503」的既有行为，不涉及 |
| 真实客户/生产数据规模 | 用的是 12 位客户 + 60 位长跑客户等自造样例（49 张表 / 627 行），不是生产量级；容量结论（磁盘增速）已按「每请求字节数」折算，可按真实 QPS 放大 |
| 1.7.14 二进制直接升级 | 见缺口 E（基线提交不可得） |

---

## 9. 证据文件清单

| 文件 | 内容 |
|---|---|
| [report.md](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/report.md) | 本报告 |
| [evidence/data/sample.csv](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/data/sample.csv) | 21 点 × 31 列原始采样（RSS/CPU/fd/日志/磁盘） |
| [evidence/data/sample-api-io.csv](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/data/sample-api-io.csv) | api 进程 `/proc/pid/io` 补采（root 无 CAP_SYS_PTRACE，以属主身份读） |
| [evidence/data/sample-warmup.csv](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/data/sample-warmup.csv) / [sample-run2-partial.csv](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/data/sample-run2-partial.csv) | 前两轮被弃用的采样（修正 PG io 读取方式前后），保留以示未挑选数据 |
| [evidence/data/analysis.md](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/data/analysis.md) | 采样聚合结果（本报告第 2、3 节数字的来源） |
| [evidence/data/manifest-20261219-144320.json](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/data/manifest-20261219-144320.json) | 备份 manifest v2 原件（49 表快照） |
| [evidence/data/manifest-preexisting-20261219-144447.json](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/data/manifest-preexisting-20261219-144447.json) | 升级前快照 manifest（50 表，含我造的 `manual_probe`，用于「更脏的库」演练） |
| [evidence/logs/](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/logs) | 备份/恢复/失败用例/升级/回滚/体检的全部命令输出、api.log、nginx 日志、负载日志 |
| [evidence/sql/v12-schema.diff](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/sql/v12-schema.diff) | 1.7.12 → 1.7.15 迁移的唯一结构差异 |
| [evidence/sql/schema-before.norm](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/sql/schema-before.norm) / [schema-after.norm](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/sql/schema-after.norm) | 1.7.14→1.7.15「零 DDL」的结构指纹（sha256 相同） |
| [evidence/sql/fp-before.txt](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/sql/fp-before.txt) / [fp-after.txt](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/sql/fp-after.txt) | 49 张表行数 + 全表数据指纹（`diff` 无输出） |
| [evidence/sql/v12-fp-before.txt](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/sql/v12-fp-before.txt) / [v12-fp-after.txt](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/sql/v12-fp-after.txt) | 1.7.12 库迁移前后逐表指纹 |
| [evidence/source-1.7.15/](computer:///workspace/smarthome-ai-workspace-ttwz95gl/verify-1.7.15/evidence/source-1.7.15) | 被引用脚本/文档在 `0950e2f` 的原样副本（便于核对本报告里的 `file:line`） |

> 环境未清理说明：`/tmp/v1715`（1.7.15 检出）、`/tmp/v1712`（1.7.12 检出）、`/tmp/run1715`（运行目录、备份、日志）仍在，PG 集群仍在跑（`smarthome` 库保留 49 表 / 80 位客户 / 56 条迁移的最终状态）。如需回收，`sudo pg_ctlcluster 18 main stop && rm -rf /tmp/v1715 /tmp/v1712 /tmp/run1715` 即可；仓库工作区与 Git 状态未被改动（`git status` 干净，仅在 `verify-1.7.15/` 下新增本报告与证据）。
