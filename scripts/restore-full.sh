#!/usr/bin/env bash
# 从 scripts/backup-full.sh 产出的备份恢复：数据库 + 产物卷一起回到快照时刻。
#
# 为什么必须两份一起恢复：只恢复数据库，MediaAsset 的行全在，但它们指向的文件
# 一个都不在（文件在 uploads 卷里）。于是「恢复成功」却得到一个残缺的产品。
# 反过来只恢复卷，数据库里的行是旧的，两边对不上。
#
# 用法：
#   bash scripts/restore-full.sh backups/full/20261024-120000          # 预演（不落盘）
#   bash scripts/restore-full.sh backups/full/20261024-120000 --yes    # 真恢复
#   bash scripts/restore-full.sh backups/full/20261024-120000 --yes --merge
#       # --merge：不清空产物卷，直接覆盖（保留快照之外的新文件）
#   BACKUP_DB_MODE=host DATABASE_URL=postgres://... UPLOADS_DIR=/srv/uploads \
#     bash scripts/restore-full.sh backups/full/20261024-120000 --yes
#       # 宿主直连 PG（不走 docker compose）；脚本不会替你停 API 进程
#
# 恢复不是「把文件塞回去」就完事，五道自证缺一不可：
#   1. sha256 对得上（文件没坏）
#   2. pg_restore --list 能解析（dump 没被截断）
#   3. 逐表行数对得上（数据真回来了，而不是「恢复命令返回 0」）
#   4. _prisma_migrations 条数与清单一致（schema 与快照同一版本）
#   5. 库里比备份多出来的对象要**明确告警**（--clean 只删 dump 内的对象，多余对象会留下）
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

SRC=""
ASSUME_YES=0
MERGE=0
for a in "$@"; do
  case "$a" in
    --yes) ASSUME_YES=1 ;;
    --merge) MERGE=1 ;;
    -h|--help) sed -n '2,25p' "$0"; exit 0 ;;
    -*) printf '未知参数：%s\n' "$a" >&2; exit 1 ;;
    *) [ -z "$SRC" ] && SRC="$a" ;;
  esac
done

RED=$'\033[31m'; GREEN=$'\033[32m'; YELLOW=$'\033[33m'; DIM=$'\033[2m'; OFF=$'\033[0m'
ok()   { printf '%s\n' "${GREEN}✓${OFF} $1"; }
warn() { printf '%s\n' "${YELLOW}!${OFF} $1"; }
note() { printf '%s\n' "${DIM}  $1${OFF}"; }
die()  { printf '%s\n' "${RED}✗${OFF} $1" >&2; exit 1; }

[ -n "$SRC" ] || die "用法：bash scripts/restore-full.sh <备份目录> [--yes] [--merge]"
[ -d "$SRC" ] || die "备份目录不存在：${SRC}"
[ -f "${SRC}/db.dump" ] || die "缺少 db.dump：${SRC}"
[ -f "${SRC}/uploads.tar.gz" ] || die "缺少 uploads.tar.gz：${SRC}"
HAS_MANIFEST=0
if [ -f "${SRC}/manifest.json" ]; then HAS_MANIFEST=1; else warn "没有 manifest.json：跳过完整性校验与逐表对账"; fi

# --- 0. 运行模式：docker compose（默认）或宿主直连 ---
DB_MODE="${BACKUP_DB_MODE:-auto}"
if [ "$DB_MODE" = auto ]; then
  if [ -n "${DATABASE_URL:-}" ]; then DB_MODE=host; else DB_MODE=docker; fi
fi
case "$DB_MODE" in
  docker|host) ;;
  *) die "BACKUP_DB_MODE 只能是 docker 或 host（当前：${DB_MODE}）" ;;
esac

API_CID=""; DB_CID=""; API_IMAGE=""; UPLOAD_VOL=""; API_WAS_UP=""
if [ "$DB_MODE" = docker ]; then
  API_CID=$(docker compose ps -aq api 2>/dev/null | head -1)
  DB_CID=$(docker compose ps -q db 2>/dev/null)
  [ -n "$API_CID" ] || die "找不到 api 容器"
  [ -n "$DB_CID" ] || die "db 容器未运行"

  # api 容器在恢复期间要停掉（防止它继续写库写文件，写出混合状态）。
  # 但「停掉」也意味着不能再 docker exec 进去 —— 而产物卷的清空与解包正是要在卷里做的。
  # 所以卷操作改用**一次性临时容器**挂同一个卷：
  # 既保住「恢复全程 api 不写盘」这个前提，又不用把 api 拉起来。
  # 临时容器复用 api 自己的镜像（本机已有，不联网拉取）。
  API_IMAGE=$(docker inspect "$API_CID" --format '{{.Config.Image}}' 2>/dev/null)
  UPLOAD_VOL=$(docker inspect "$API_CID" --format '{{range .Mounts}}{{if eq .Destination "/repo/uploads"}}{{.Name}}{{end}}{{end}}' 2>/dev/null)
  [ -n "$API_IMAGE" ] || die "读不到 api 镜像名"
  [ -n "$UPLOAD_VOL" ] || die "读不到 uploads 卷名"
  API_WAS_UP=$(docker inspect "$API_CID" --format '{{.State.Running}}' 2>/dev/null)
else
  command -v psql >/dev/null 2>&1 || die "宿主模式需要 psql（装 postgresql-client 后重试）"
  command -v pg_restore >/dev/null 2>&1 || die "宿主模式需要 pg_restore（装 postgresql-client 后重试）"
  if [ -z "${DATABASE_URL:-}" ]; then
    [ -n "${PGDATABASE:-}" ] || die "宿主模式需要 DATABASE_URL 或完整的 PG* 环境变量（PGHOST/PGUSER/PGDATABASE）"
  fi
  UPLOADS_DIR="${UPLOADS_DIR:-uploads}"
  [ -d "$UPLOADS_DIR" ] || die "UPLOADS_DIR 不存在：${UPLOADS_DIR}"
fi

# DATABASE_URL 可能带 Prisma 专用查询参数（?schema=public 等），libpq 不认识会直接报
# 「URI 查询参数无效」。这里先剥掉这些键，再交给 psql / pg_restore。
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

run_psql() {
  local sql="$1"
  if [ "$DB_MODE" = host ]; then
    psql ${DB_URL_CLI:+"$DB_URL_CLI"} -At -F '|' -c "$sql"
  else
    docker exec "$DB_CID" sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -F "|" -c "$0"' "$sql"
  fi
}

run_restore_list() {
  if [ "$DB_MODE" = host ]; then
    pg_restore --list
  else
    docker exec -i "$DB_CID" pg_restore --list
  fi
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}';
  else shasum -a 256 "$1" | awk '{print $1}'; fi
}

# --- 1. 完整性校验：备份文件损坏却照着恢复，等于用坏数据盖住好数据 ---
if [ "$HAS_MANIFEST" = 1 ]; then
  EXP_DB=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pieces.db.sha256)' "${SRC}/manifest.json")
  EXP_UP=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pieces.uploads.sha256)' "${SRC}/manifest.json")
  CUR_DB=$(sha256_of "${SRC}/db.dump")
  CUR_UP=$(sha256_of "${SRC}/uploads.tar.gz")
  [ "$EXP_DB" = "$CUR_DB" ] || die "db.dump 校验和不符，备份已损坏，拒绝恢复"
  [ "$EXP_UP" = "$CUR_UP" ] || die "uploads.tar.gz 校验和不符，备份已损坏，拒绝恢复"
  ok "两份备份 sha256 校验通过"
fi

# --- 2. 回读校验：证明 dump 是可解析的完整归档（不是被截断的半份）---
if ! TOC=$(run_restore_list < "${SRC}/db.dump"); then
  die "pg_restore --list 回读失败：db.dump 不是有效的 custom 格式归档，拒绝恢复"
fi
TOC_TABLES=$(printf '%s\n' "$TOC" | grep -c ' TABLE DATA ' || true)
[ "${TOC_TABLES:-0}" -gt 0 ] || die "db.dump 里没有任何 TABLE DATA 条目，拒绝恢复"
if [ "$HAS_MANIFEST" = 1 ]; then
  EXP_TOC=$(node -e '
    const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    process.stdout.write(m.toc && Number.isFinite(m.toc.tableData) ? String(m.toc.tableData) : "");
  ' "${SRC}/manifest.json")
  if [ -n "$EXP_TOC" ]; then
    [ "$EXP_TOC" = "$TOC_TABLES" ] || die "dump 的表数据段 ${TOC_TABLES} 个，与清单记录的 ${EXP_TOC} 个不符（dump 可能被截断）"
  else
    warn "清单没有 toc 记录（旧版备份），跳过表数据段数量比对"
  fi
fi
ok "dump 回读通过（${TOC_TABLES} 个表数据段）"

# --- 3. 预演模式 ---
mode_desc="docker compose"
[ "$DB_MODE" = host ] && mode_desc="宿主直连（DATABASE_URL）"
if [ "$ASSUME_YES" != 1 ]; then
  echo ""
  echo "将要执行（预演，未落盘；模式：${mode_desc}）："
  note "数据库：pg_restore --clean --if-exists（先清空后重建，覆盖当前库）"
  if [ "$MERGE" = 1 ]; then
    note "产物：直接覆盖解包，不清空（--merge）"
  else
    note "产物：先清空再解包（与数据库语义一致）"
  fi
  if [ "$DB_MODE" = docker ]; then
    note "api 容器会先停，恢复完成后重新启动"
  else
    note "宿主模式不会替你停进程：执行前请先停止 API 服务（否则会出现混合状态）"
  fi
  note "恢复后会逐表比对行数、比对 _prisma_migrations 迁移条数；库中多出的表会逐一点名告警"
  echo ""
  echo "确认无误后加 --yes 重跑："
  echo "  bash scripts/restore-full.sh ${SRC} --yes"
  exit 0
fi

# --- 4. 停 api：恢复期间它还在写库/写文件，会把快照覆盖成混合状态 ---
if [ "$DB_MODE" = docker ]; then
  note "停止 api 容器（防止恢复期间继续写入）"
  docker compose stop api >/dev/null 2>&1 || warn "停止 api 失败，继续（可能写入冲突）"
else
  warn "宿主模式：请确认 API 服务已停止（本脚本不会操作你的进程管理器）"
fi

RESTORE_FAILED=0

# --- 5. 数据库恢复 ---
note "恢复数据库"
if [ "$DB_MODE" = docker ]; then
  if docker exec -i "$DB_CID" sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' < "${SRC}/db.dump"; then
    ok "数据库恢复完成"
  else
    # pg_restore 出错时会继续跑完剩余对象并返回非零，这里如实上报，不静默吞掉
    warn "数据库恢复返回非零（部分对象可能未恢复），请用 pg_restore 单独复核："
    warn "  docker exec -i <db容器> pg_restore -U smarthome -d smarthome --clean --if-exists --no-owner < ${SRC}/db.dump"
    RESTORE_FAILED=1
  fi
else
  # pg_restore 的「库」必须用 -d 指定（位置参数是 dump 文件名，不是库名）
  if [ -n "$DB_URL_CLI" ]; then RESTORE_DB=(-d "$DB_URL_CLI"); else RESTORE_DB=(-d "${PGDATABASE:?}"); fi
  if pg_restore "${RESTORE_DB[@]}" --clean --if-exists --no-owner < "${SRC}/db.dump"; then
    ok "数据库恢复完成"
  else
    warn "数据库恢复返回非零（部分对象可能未恢复），请单独复核："
    warn "  pg_restore -d \"\$DATABASE_URL\" --clean --if-exists --no-owner < ${SRC}/db.dump"
    RESTORE_FAILED=1
  fi
fi

# --- 6. 逐表对账：证明「数据真回来了」，而不是「pg_restore 返回 0」 ---
COUNT_ROWS_SQL=$(cat <<'SQL'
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
if [ "$HAS_MANIFEST" = 1 ]; then
  EXPECT_ROWS=$(node -e '
    const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const rows = m.database && m.database.rows;
    process.stdout.write(rows && Object.keys(rows).length ? "yes" : "");
  ' "${SRC}/manifest.json")
else
  EXPECT_ROWS=""
fi

if [ -z "$EXPECT_ROWS" ]; then
  warn "清单没有逐表行数（旧版备份），跳过行数对账 —— 只证明了恢复命令成功"
else
  ACTUAL_ROWS=$(run_psql "$COUNT_ROWS_SQL" 2>/dev/null | head -1)
  if [ -z "$ACTUAL_ROWS" ]; then
    warn "恢复后读不到逐表行数，无法对账"
    RESTORE_FAILED=1
  else
    ACTUAL_FILE=$(mktemp "${TMPDIR:-/tmp}/restore-counts.XXXXXX")
    printf '%s\n' "$ACTUAL_ROWS" > "$ACTUAL_FILE"
    RECON=$(node -e '
      const fs = require("fs");
      const [manifestPath, actualPath] = process.argv.slice(1);
      const expected = JSON.parse(fs.readFileSync(manifestPath, "utf8")).database.rows;
      let actual;
      try { actual = JSON.parse(fs.readFileSync(actualPath, "utf8")); }
      catch (e) { console.log("PARSE\t" + e.message); process.exit(1); }
      const lines = [];
      let bad = 0;
      let extra = 0;
      let totalExpected = 0;
      for (const [name, n] of Object.entries(expected)) {
        totalExpected += Number(n);
        if (!(name in actual)) { lines.push("MISSING\t" + name); bad += 1; continue; }
        const got = Number(actual[name]);
        if (got !== Number(n)) { lines.push("DIFF\t" + name + "\t" + n + "\t" + got); bad += 1; }
      }
      for (const name of Object.keys(actual)) {
        if (!(name in expected)) { lines.push("EXTRA\t" + name); extra += 1; }
      }
      lines.push("SUMMARY\t" + Object.keys(expected).length + "\t" + totalExpected + "\t" + extra);
      console.log(lines.join("\n"));
      process.exit(bad === 0 ? 0 : 1);
    ' "${SRC}/manifest.json" "$ACTUAL_FILE")
    RECON_RC=$?
    rm -f "$ACTUAL_FILE"

    while IFS=$'\t' read -r kind a b c; do
      case "$kind" in
        EXTRA)   warn "库中存在备份里没有的表：${a}（--clean 只删除 dump 内的对象，多余对象保留未动）" ;;
        MISSING) warn "缺少表：${a}（快照里有，恢复后没有）" ;;
        DIFF)    warn "行数不符：${a} 期望 ${b}，实际 ${c}" ;;
        PARSE)   warn "实际行数解析失败：${a}" ;;
        SUMMARY) note "逐表对账范围：${a} 张表 / ${b} 行；多余对象 ${c} 个" ;;
      esac
    done <<< "$RECON"

    if [ "$RECON_RC" = 0 ]; then
      ok "逐表行数对账通过"
      if printf '%s\n' "$RECON" | grep -q '^EXTRA'; then
        warn "恢复后的库比备份「更脏」：上面列出的多余对象不是本次恢复写入的，需要时请人工清理"
      fi
    else
      warn "逐表行数对账失败：恢复结果与快照不一致（见上方逐项差异），不要投入生产"
      RESTORE_FAILED=1
    fi
  fi
fi

# --- 6.5 迁移条数对账：schema 是不是「和快照那一刻同一个版本」---
# 逐表行数能对上、但迁移条数对不上，说明恢复后的库缺了几条迁移（或多出几条）：
# 这种情况下行数恰好一致完全可能（新增迁移多半只加可空列），启动后才会在
# 「列不存在」上炸。运维手册把这条写成硬判据，脚本必须真的做，而不是只写在文档里。
restore_migrations_check() {
  local expect=""
  if [ "$HAS_MANIFEST" = 1 ]; then
    expect=$(node -e '
      const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      const n = m.database && m.database.migrations;
      process.stdout.write(Number.isFinite(n) ? String(n) : "");
    ' "${SRC}/manifest.json")
  fi
  if [ -z "$expect" ]; then
    warn "清单没有迁移条数（旧版备份），跳过 _prisma_migrations 条数比对 —— 只证明了恢复命令成功"
    return 0
  fi
  local actual
  actual=$(run_psql 'SELECT count(*) FROM "_prisma_migrations"' 2>/dev/null | head -1 | tr -d '[:space:]')
  if [ -z "$actual" ]; then
    warn "读不到 _prisma_migrations 条数，无法与清单比对（清单记录 ${expect} 条）"
    return 1
  fi
  if [ "$actual" != "$expect" ]; then
    warn "迁移条数不符：清单记录 ${expect} 条，恢复后库内 ${actual} 条 —— schema 与快照不是同一版本，不要投入生产"
    return 1
  fi
  ok "迁移条数对账通过（${actual} 条，与清单一致）"
  return 0
}
restore_migrations_check || RESTORE_FAILED=1

# --- 7. 产物恢复（docker：一次性临时容器挂同一卷；host：直接解包到 UPLOADS_DIR）---
if [ "$DB_MODE" = docker ]; then
  if [ "$MERGE" = 1 ]; then
    note "解包产物卷（--merge，不清空）"
  else
    note "清空并重建产物卷"
    docker run --rm -v "${UPLOAD_VOL}:/repo/uploads" --entrypoint sh "$API_IMAGE" \
      -c 'find /repo/uploads -mindepth 1 -maxdepth 1 -exec rm -rf {} \;' \
      || warn "清空产物卷失败，继续解包（可能残留快照之外的文件）"
  fi
  if gunzip -c "${SRC}/uploads.tar.gz" | docker run --rm -i -v "${UPLOAD_VOL}:/repo/uploads" --entrypoint tar "$API_IMAGE" -C /repo/uploads -xf -; then
    ok "产物卷恢复完成"
  else
    warn "产物卷解包返回非零，请核对卷内容"
    RESTORE_FAILED=1
  fi
else
  if [ "$MERGE" = 1 ]; then
    note "解包产物目录（--merge，不清空）"
  else
    note "清空并重建产物目录 ${UPLOADS_DIR}"
    find "$UPLOADS_DIR" -mindepth 1 -maxdepth 1 -exec rm -rf {} \; \
      || warn "清空产物目录失败，继续解包（可能残留快照之外的文件）"
  fi
  if tar -C "$UPLOADS_DIR" -xzf "${SRC}/uploads.tar.gz"; then
    ok "产物目录恢复完成"
  else
    warn "产物目录解包返回非零，请核对目录内容"
    RESTORE_FAILED=1
  fi
fi

# --- 8. 起 api（只恢复成它原先的状态：原先停着就别擅自拉起来）---
if [ "$DB_MODE" = docker ]; then
  if [ "$API_WAS_UP" = "true" ]; then
    note "启动 api 容器"
    docker compose start api >/dev/null 2>&1 || warn "api 启动失败，请手动检查"
  else
    note "api 容器恢复前就是停的，保持停机状态"
  fi
else
  note "宿主模式：恢复未触碰进程状态，按你的方式启动 API 即可"
fi

echo ""
if [ "$RESTORE_FAILED" = 0 ]; then
  ok "恢复完成：数据库与产物已回到 ${SRC} 的快照时刻"
  exit 0
fi
warn "恢复过程中有失败项（见上方逐条提示），请逐项复核后再投入生产"
exit 1
