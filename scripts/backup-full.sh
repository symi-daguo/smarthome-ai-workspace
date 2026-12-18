#!/usr/bin/env bash
# 全量可恢复备份：数据库逻辑备份 + 产物卷归档，一次产出「真能恢复」的快照。
#
# 为什么需要它：应用内的 GET /api/admin/backup 只导出**数据库行**（JSON 快照），
# 不含 uploads 卷里的文件。恢复它之后，MediaAsset 的行全在，但 floorplanAssetId /
# renderAssetIds 指向的文件一个都不存在 —— 方案直接残缺。这不是理论风险，
# 是「备份看起来成功、恢复后数据是坏的」最典型的一种。
#
# 这个脚本补上缺的那一半：pg_dump（库）+ tar（卷），两份合起来才是一次完整快照。
#
# 用法：
#   bash scripts/backup-full.sh                    # docker compose 模式（默认）
#   BACKUP_KEEP=5 bash scripts/backup-full.sh      # 保留 5 份（默认 3）
#   BACKUP_DB_MODE=host DATABASE_URL=postgres://... UPLOADS_DIR=/srv/uploads \
#     bash scripts/backup-full.sh                  # 宿主直连 PG（不走 docker compose）
#
# 两种模式：
#   docker —— 默认。库在 compose 的 db 容器里，产物在 api 容器的 /repo/uploads 卷里。
#   host   —— 宿主直接装 PostgreSQL（或走外部数据库）时用。设置 DATABASE_URL
#             （或 PG* 环境变量）与 UPLOADS_DIR 即可；不设置 BACKUP_DB_MODE 时，
#             只要给了 DATABASE_URL 就自动按 host 跑。
#
# 半成品保护：所有产物先写进备份目录下的临时目录（.tmp-*），manifest.json 最后写入，
# 全部成功后才原子改名成正式目录。中途失败会清掉临时目录 —— 恢复脚本只会看到
# 「完整快照」或「什么都没有」，不会把半份备份当成可恢复的快照。
#
# 恢复见 scripts/restore-full.sh。
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

BACKUP_DIR="${BACKUP_DIR:-backups/full}"
BACKUP_KEEP="${BACKUP_KEEP:-3}"
RED=$'\033[31m'; GREEN=$'\033[32m'; YELLOW=$'\033[33m'; DIM=$'\033[2m'; OFF=$'\033[0m'
ok()   { printf '%s\n' "${GREEN}✓${OFF} $1"; }
warn() { printf '%s\n' "${YELLOW}!${OFF} $1"; }
note() { printf '%s\n' "${DIM}  $1${OFF}"; }
die()  { printf '%s\n' "${RED}✗${OFF} $1" >&2; exit 1; }

# --- 0. 运行模式：docker compose（默认）或宿主直连 ---
DB_MODE="${BACKUP_DB_MODE:-auto}"
if [ "$DB_MODE" = auto ]; then
  if [ -n "${DATABASE_URL:-}" ]; then DB_MODE=host; else DB_MODE=docker; fi
fi
case "$DB_MODE" in
  docker|host) ;;
  *) die "BACKUP_DB_MODE 只能是 docker 或 host（当前：${DB_MODE}）" ;;
esac

API_CID=""; DB_CID=""; UPLOAD_MOUNT=""
if [ "$DB_MODE" = docker ]; then
  API_CID=$(docker compose ps -q api 2>/dev/null)
  DB_CID=$(docker compose ps -q db 2>/dev/null)
  [ -n "$API_CID" ] || die "api 容器未运行，无法归档 uploads 卷（docker compose up -d 后重试）"
  [ -n "$DB_CID" ] || die "db 容器未运行，无法做数据库备份"
else
  UPLOADS_DIR="${UPLOADS_DIR:-uploads}"
  command -v pg_dump >/dev/null 2>&1 || die "宿主模式需要 pg_dump（装 postgresql-client 后重试）"
  command -v psql    >/dev/null 2>&1 || die "宿主模式需要 psql（装 postgresql-client 后重试）"
  command -v pg_restore >/dev/null 2>&1 || die "宿主模式需要 pg_restore（装 postgresql-client 后重试）"
  if [ -z "${DATABASE_URL:-}" ]; then
    [ -n "${PGDATABASE:-}" ] || die "宿主模式需要 DATABASE_URL 或完整的 PG* 环境变量（PGHOST/PGUSER/PGDATABASE）"
  fi
  [ -d "$UPLOADS_DIR" ] || die "UPLOADS_DIR 不存在：${UPLOADS_DIR}（指向作业实际写产物的目录）"
fi

mkdir -p "$BACKUP_DIR" || die "无法创建备份目录 ${BACKUP_DIR}"

# --- 1. 备份目录不能落在产物卷/产物目录内（否则备份会把自己又打进去，越滚越大）---
# 两边都解析成**物理路径**再比：macOS 上 /var 是 /private/var 的软链，
# 只解析一边的话前缀判断必然对不上 —— 守卫形同虚设。
if [ "$DB_MODE" = docker ]; then
  # 挂载点从容器实际挂载信息里取（不硬编码卷名：compose 项目名一变就失效，且失效是静默的）
  UPLOAD_MOUNT=$(docker inspect "$API_CID" --format '{{range .Mounts}}{{if eq .Destination "/repo/uploads"}}{{.Source}}{{end}}{{end}}' 2>/dev/null)
  UPLOAD_GUARD="$UPLOAD_MOUNT"
else
  UPLOAD_GUARD="$UPLOADS_DIR"
fi
if [ -n "$UPLOAD_GUARD" ]; then
  BACKUP_REAL=$(cd "$BACKUP_DIR" 2>/dev/null && pwd -P)
  UPLOAD_REAL=$(cd "$UPLOAD_GUARD" 2>/dev/null && pwd -P || echo "$UPLOAD_GUARD")
  case "$BACKUP_REAL" in
    "$UPLOAD_REAL"|"$UPLOAD_REAL"/*)
      die "备份目录不能放在上传目录内（会自我递归打包）"
      ;;
  esac
fi

STAMP=$(date +%Y%m%d-%H%M%S)
DEST="${BACKUP_DIR}/${STAMP}"
[ -e "$DEST" ] && die "同一秒内已存在同名备份目录 ${DEST}，请重试"
# 临时目录与正式目录同盘同层：mv 才是原子改名（跨文件系统不是）
TMP="${BACKUP_DIR}/.tmp-${STAMP}-$$"
TMP_CREATED=0
cleanup() {
  if [ "$TMP_CREATED" = 1 ] && [ -d "$TMP" ]; then rm -rf "$TMP"; fi
}
trap cleanup EXIT INT TERM

note "备份目录 ${DEST}（${DB_MODE} 模式）"
mkdir -p "$TMP" || die "无法创建临时目录 ${TMP}"
TMP_CREATED=1
# 清掉上次被强杀（KILL -9，trap 来不及跑）留下的临时目录：超过 1 天的才动，避免误删并发中的备份
find "$BACKUP_DIR" -maxdepth 1 -mindepth 1 -type d -name '.tmp-*' -mtime +1 2>/dev/null \
  | while IFS= read -r stale; do rm -rf "$stale" && note "已清理上次残留的临时目录 ${stale}"; done

# --- 2. 统一的 psql / pg_dump / pg_restore 入口（两种模式只在这一层分叉）---
# DATABASE_URL 可能带 Prisma 专用查询参数（?schema=public 等），libpq 不认识会直接报
# 「URI 查询参数无效」。这里先剥掉这些键，再交给 psql / pg_dump / pg_restore。
DB_URL_CLI=""
normalize_db_url() {
  node -e '
    const raw = process.argv[1];
    try {
      const u = new URL(raw);
      for (const k of ["schema", "connection_limit", "pool_timeout", "socket_timeout", "pgbouncer", "statement_cache_size"]) {
        u.searchParams.delete(k);
      }
      process.stdout.write(u.toString());
    } catch {
      process.stdout.write(raw);
    }
  ' "$1"
}
if [ "$DB_MODE" = host ] && [ -n "${DATABASE_URL:-}" ]; then
  DB_URL_CLI=$(normalize_db_url "$DATABASE_URL")
fi

# SQL 作为 argv 传入，容器里由 sh 以 "$0" 取用 —— 不经过二次求值，引号不会被吃掉。
run_psql() {
  local sql="$1"
  if [ "$DB_MODE" = host ]; then
    psql ${DB_URL_CLI:+"$DB_URL_CLI"} -At -F '|' -c "$sql"
  else
    docker exec "$DB_CID" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -F "|" -c "$0"' "$sql"
  fi
}

run_pg_dump() {
  if [ "$DB_MODE" = host ]; then
    pg_dump ${DB_URL_CLI:+"$DB_URL_CLI"} -Fc
  else
    docker exec "$DB_CID" sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc'
  fi
}

run_restore_list() {
  # pg_restore --list 读 stdin：不落盘、只回读目录，用来证明「这份 dump 真能解析」
  if [ "$DB_MODE" = host ]; then
    pg_restore --list
  else
    docker exec -i "$DB_CID" pg_restore --list
  fi
}

pg_dump_version() {
  if [ "$DB_MODE" = host ]; then pg_dump --version
  else docker exec "$DB_CID" pg_dump --version; fi
}

# --- 3. 数据库逻辑备份（custom 格式，可 pg_restore 单表恢复）---
# 用 -Fc 而不是 SQL 文本：体积小一个数量级，且支持 --table 单表恢复。
# 不加 -f 参数时 pg_dump 写 stdout，用重定向接住；pipefail 保证失败不会被吞。
if run_pg_dump > "${TMP}/db.dump"; then
  DB_BYTES=$(wc -c < "${TMP}/db.dump" | tr -d ' ')
  [ "${DB_BYTES:-0}" -gt 0 ] || die "pg_dump 产出为空文件，备份失败（临时目录已清理）"
  ok "数据库备份完成（$(du -h "${TMP}/db.dump" | cut -f1)）"
else
  die "数据库备份失败（临时目录已清理，不产生半成品快照）"
fi

# --- 3.1 回读自证：dump 必须能被 pg_restore 解析，并记下目录条目数 ---
# 只「pg_dump 返回 0」不够：管道断流、磁盘写满都可能留下一个能返回 0 但被截断的文件。
if ! TOC=$(run_restore_list < "${TMP}/db.dump"); then
  die "pg_restore --list 回读失败：产物不是有效的 custom 格式 dump"
fi
TOC_ENTRIES=$(printf '%s\n' "$TOC" | grep -cE '^[0-9]+;' || true)
TOC_TABLES=$(printf '%s\n' "$TOC" | grep -c ' TABLE DATA ' || true)
[ "${TOC_TABLES:-0}" -gt 0 ] || die "dump 里没有任何 TABLE DATA 条目，备份不可用"
ok "dump 回读通过（${TOC_ENTRIES} 个目录条目，其中 ${TOC_TABLES} 个表数据段）"

# --- 4. 产物归档（uploads 是独立卷/独立目录，必须单独打）---
# 排除 uploads/backups/：那是应用内 GET /api/admin/backup 留的 JSON 库快照，
# 内容与上面 pg_dump 拿到的库数据完全重复，把它打进产物卷归档纯属白占空间。
# 实测体积差：冒烟期库里 39746 条审计 + 7525 条变更快照，JSON 快照单份 105MB，
# 卷内留 3 份 = 266MB，每做一次全量备份就多背 266MB（宿主侧还留 3 份 → 约 800MB）。
# 它自己还会随库增长：审计与变更快照越多，JSON 越大 → 越背越沉。
# 排除不丢东西：数据库内容由 db.dump 负责，产物卷归档只管文件。
if [ "$DB_MODE" = docker ]; then
  if docker exec "$API_CID" tar -C /repo/uploads --exclude=./backups -cf - . | gzip -1 > "${TMP}/uploads.tar.gz"; then
    ok "产物卷归档完成（$(du -h "${TMP}/uploads.tar.gz" | cut -f1)）"
  else
    die "产物卷归档失败（临时目录已清理，不产生半成品快照）"
  fi
else
  if tar -C "$UPLOADS_DIR" --exclude=./backups -cf - . | gzip -1 > "${TMP}/uploads.tar.gz"; then
    ok "产物目录归档完成（$(du -h "${TMP}/uploads.tar.gz" | cut -f1)）"
  else
    die "产物目录归档失败（临时目录已清理，不产生半成品快照）"
  fi
fi

# --- 5. 元数据：版本、迁移条数、逐表行数（恢复时逐表对账的依据）---
sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}';
  else shasum -a 256 "$1" | awk '{print $1}'; fi
}
DB_SUM=$(sha256_of "${TMP}/db.dump")
UP_SUM=$(sha256_of "${TMP}/uploads.tar.gz")
DB_SIZE=$(wc -c < "${TMP}/db.dump" | tr -d ' ')
UP_SIZE=$(wc -c < "${TMP}/uploads.tar.gz" | tr -d ' ')

PG_DUMP_VER=$(pg_dump_version 2>/dev/null | head -1 | tr -d '\r')
SERVER_VER=$(run_psql 'SHOW server_version' 2>/dev/null | head -1 | tr -d '\r' | sed 's/[[:space:]]*$//')
DB_NAME=$(run_psql 'SELECT current_database()' 2>/dev/null | head -1 | tr -d '[:space:]')
MIGRATIONS=$(run_psql 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL' 2>/dev/null | tr -d '[:space:]')
case "${MIGRATIONS:-}" in
  ''|*[!0-9]*) die "读不到已应用迁移条数（_prisma_migrations 查询失败）" ;;
esac
[ -n "$SERVER_VER" ] || die "读不到 PostgreSQL 版本（SHOW server_version 失败）"
[ -n "$DB_NAME" ] || die "读不到当前数据库名（SELECT current_database() 失败）"

# 逐表精确行数：用 query_to_xml 在一条 SQL 里对 public 下每张表 count(*)，
# 服务端拼成 JSON 返回 —— 避免「表名拼接 + 多次 psql」带来的引号与漏表问题。
ROWS_SQL=$(cat <<'SQL'
SELECT json_object_agg(relname, cnt)::text
  FROM (
    SELECT c.relname,
           ((xpath('/row/c/text()',
                   query_to_xml(format('SELECT count(*) AS c FROM public.%I', c.relname), false, true, '')))[1]::text)::bigint AS cnt
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r'
  ) s
SQL
)
ROWS_JSON=$(run_psql "$ROWS_SQL" 2>/dev/null | head -1)
[ -n "$ROWS_JSON" ] || die "读不到逐表行数（pg_class 统计查询失败）"
printf '%s\n' "$ROWS_JSON" > "${TMP}/rows.json"
TABLE_COUNT=$(node -e '
const rows = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const n = Object.keys(rows).length;
if (!n) { console.error("逐表行数为空"); process.exit(1); }
process.stdout.write(String(n));
' "${TMP}/rows.json") || die "逐表行数解析失败"
ok "元数据：PostgreSQL ${SERVER_VER} / 迁移 ${MIGRATIONS} 条 / 表 ${TABLE_COUNT} 张"

APP_VERSION=$(tr -d '[:space:]' < VERSION 2>/dev/null)

# --- 6. 清单：最后写入。manifest.json 存在 = 这份快照是完整的 ---
node -e '
const fs = require("fs");
const [dest, mode, dbName, serverVer, dumpVer, migrations, tableCount, tocEntries, tocTables,
       dbSum, upSum, dbSize, upSize, rowsFile, appVersion] = process.argv.slice(1);
const rows = JSON.parse(fs.readFileSync(rowsFile, "utf8"));
fs.writeFileSync(dest + "/manifest.json", JSON.stringify({
  schemaVersion: 2,
  createdAt: new Date().toISOString(),
  appVersion: appVersion || null,
  mode,
  database: {
    name: dbName,
    serverVersion: serverVer,
    pgDumpVersion: dumpVer,
    migrations: Number(migrations),
    tables: Number(tableCount),
    rows,
  },
  toc: { entries: Number(tocEntries), tableData: Number(tocTables) },
  pieces: {
    db: { file: "db.dump", bytes: Number(dbSize), sha256: dbSum },
    uploads: { file: "uploads.tar.gz", bytes: Number(upSize), sha256: upSum },
  },
  excluded: ["uploads/backups/（应用内 JSON 库快照，内容由 db.dump 覆盖）"],
  note: "恢复用 bash scripts/restore-full.sh <备份目录>；恢复时会先 pg_restore --list 回读，再逐表对账",
}, null, 2));
' "$TMP" "$DB_MODE" "$DB_NAME" "$SERVER_VER" "$PG_DUMP_VER" "$MIGRATIONS" "$TABLE_COUNT" \
  "$TOC_ENTRIES" "$TOC_TABLES" "$DB_SUM" "$UP_SUM" "$DB_SIZE" "$UP_SIZE" \
  "${TMP}/rows.json" "$APP_VERSION" || die "manifest.json 写入失败"
# rows.json 只是生成 manifest 的中间件，不留在快照里（快照只该有 dump / 归档 / manifest）
rm -f "${TMP}/rows.json"

# --- 7. 原子改名：一步从「临时」变「正式」，不存在中间态 ---
mv "$TMP" "$DEST" || die "临时目录改名失败（${TMP} → ${DEST}）"
TMP_CREATED=0
ok "清单已写入 manifest.json（含版本 / 迁移 / 表数 / 逐表行数 / sha256）"

# --- 8. 份数上限：备份本身不能成为「挤爆硬盘」的那一个 ---
# 每次全量备份 = 库 + 产物，体积不小；不留上限的话，脚本跑得越多磁盘越满。
COUNT=$(find "$BACKUP_DIR" -maxdepth 1 -mindepth 1 -type d -name '20*' 2>/dev/null | wc -l | tr -d ' ')
if [ "${COUNT:-0}" -gt "$BACKUP_KEEP" ]; then
  # 目录名是时间戳（YYYYMMDD-HHMMSS），字典序即时间序；
  # 不用 ls -t + xargs —— xargs 会分批调用，每批各自排序，结果是乱的。
  find "$BACKUP_DIR" -maxdepth 1 -mindepth 1 -type d -name '20*' 2>/dev/null | sort -r \
    | tail -n "+$((BACKUP_KEEP + 1))" \
    | while IFS= read -r old; do
        rm -rf "$old" && note "已删除超出保留上限的旧备份 ${old}"
      done
  ok "备份保留上限 ${BACKUP_KEEP} 份已生效"
else
  ok "当前 ${COUNT} 份，在保留上限 ${BACKUP_KEEP} 份内"
fi

TOTAL=$(du -sh "$BACKUP_DIR" 2>/dev/null | cut -f1)
note "备份目录总占用 ${TOTAL}"
ok "完成：${DEST}"
