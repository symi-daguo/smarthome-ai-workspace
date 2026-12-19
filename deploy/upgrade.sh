#!/usr/bin/env bash
# 升级脚本：备份 → 迁移 → 重启 → 健康检查，失败自动回滚。
#
# 为什么要有它：手工升级的顺序错一步就会产生**不可逆**的后果 ——
# 先 `up -d` 后备份，等于把新库盖在旧库上再想备份；先迁移不留旧镜像，回滚时没有可退的版本。
# 这个脚本把顺序钉死，任何一步失败都退回到「升级前」这个状态。
#
# 用法：
#   bash deploy/upgrade.sh              # 标准升级（会重建镜像）
#   bash deploy/upgrade.sh --no-build   # 代码与镜像已在别处构建好，只做迁移 + 重启
#
#   # host 模式（宿主直装 PostgreSQL / 外部数据库，不走 docker compose）：
#   BACKUP_DB_MODE=host DATABASE_URL=postgres://user:pass@127.0.0.1:5432/smarthome \
#     UPLOADS_DIR=/srv/aisaas/uploads API_RESTART_CMD='systemctl restart aisaas-api' \
#     bash deploy/upgrade.sh
#   # 不设 BACKUP_DB_MODE 时按变量自动判断：给了 DATABASE_URL 就走 host（与备份脚本同口径）
#
# 不做的事：
#   - 不 `git pull`、不改 `.env`（升级来源与配置由部署方自己决定，脚本只负责「换版本」这一步）
#   - 不删旧备份（份数上限由 scripts/backup-full.sh 的 BACKUP_KEEP 控制，默认 3 份）
#
# 回滚不会丢「升级前」的数据：数据库与 uploads 目录都会回到升级前那份快照。
# 升级**期间**新写入的数据在回滚时会随快照一起回退（这是回滚的定义，不是缺陷）——
# 所以升级要选在没有人在用的时段做。
#
# host 模式的回滚边界：数据库与产物能自动回退，**代码不能** —— 脚本不知道你
# 用的是 git 工作区还是解压的发布包。升级前请自行记录当前版本（`git rev-parse HEAD`
# 或保留上一份发布包），回滚提示里会把它列出来。
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

BUILD=1
for a in "$@"; do
  case "$a" in
    --no-build) BUILD=0 ;;
    --yes) : ;; # 兼容习惯性写法：本脚本不需要交互确认
    -h|--help) sed -n '2,33p' "$0"; exit 0 ;;
  esac
done

RED=$'\033[31m'; GREEN=$'\033[32m'; YELLOW=$'\033[33m'; DIM=$'\033[2m'; OFF=$'\033[0m'
step() { printf '\n%s\n' "${DIM}=== $1 ===${OFF}"; }
ok()   { printf '%s\n' "${GREEN}✓${OFF} $1"; }
warn() { printf '%s\n' "${YELLOW}!${OFF} $1"; }
note() { printf '%s\n' "${DIM}  $1${OFF}"; }
die()  { printf '%s\n' "${RED}✗${OFF} $1" >&2; exit 1; }

STAMP=$(date +%Y%m%d-%H%M%S)

# ---------- 运行模式：docker compose（默认）或宿主直连 ----------
# 与 scripts/backup-full.sh / restore-full.sh 同一口径：不设 BACKUP_DB_MODE 时
# 「给了 DATABASE_URL 就走 host」。三处判定必须一致，否则会出现
# 「备份按 host 做、升级按 docker 迁移」这种半套组合。
DB_MODE="${BACKUP_DB_MODE:-auto}"
if [ "$DB_MODE" = auto ]; then
  if [ -n "${DATABASE_URL:-}" ]; then DB_MODE=host; else DB_MODE=docker; fi
fi
case "$DB_MODE" in
  docker|host) ;;
  *) die "BACKUP_DB_MODE 只能是 docker 或 host（当前：${DB_MODE}）" ;;
esac
MODE_DESC="docker compose"
[ "$DB_MODE" = host ] && MODE_DESC="宿主直连（DATABASE_URL + UPLOADS_DIR）"

# 健康检查地址按模式给默认值：
#   - 容器：走前端入口 5173（nginx 反代 → api），反代配错时直连 3080 照样绿。
#   - host：没有 nginx 兜底，直接探 API 自己的端口 3080。
if [ "$DB_MODE" = host ]; then
  HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3080/api/health}"
else
  HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:5173/api/health}"
fi
# 就绪等待上限：实测冷启动（迁移 + 种子）约 45 秒，给到 180 秒留足宿主慢盘与首次拉镜像的余量
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-180}"
API_SERVICE="${API_SERVICE:-aisaas-api}"
API_RESTART_CMD="${API_RESTART_CMD:-}"

# host 模式的「重启」只能靠部署方的进程管理器：脚本不猜你是 systemd / pm2 / supervisor。
# 顺序：显式 API_RESTART_CMD > systemd 单元存在 > 报错并给出写法。
restart_api() {
  if [ -n "$API_RESTART_CMD" ]; then
    note "重启 api：${API_RESTART_CMD}"
    bash -c "$API_RESTART_CMD"
    return $?
  fi
  if command -v systemctl >/dev/null 2>&1 && systemctl cat "$API_SERVICE" >/dev/null 2>&1; then
    note "重启 api：systemctl restart ${API_SERVICE}"
    systemctl restart "$API_SERVICE"
    return $?
  fi
  warn "找不到重启 API 的方式：请设置 API_RESTART_CMD（例如 'systemctl restart ${API_SERVICE}' 或 'pm2 reload ${API_SERVICE}'）"
  return 1
}

# ---------- 0. 前置检查：不具备条件就**在动手之前**退出 ----------
step "0. 前置检查（模式：${MODE_DESC}）"
if [ "$DB_MODE" = host ]; then
  [ -f .env ] || warn "没有 .env：沿用当前 shell 的环境变量（DATABASE_URL / JWT_SECRET 等）"
  [ -n "${DATABASE_URL:-}" ] || die "host 模式需要 DATABASE_URL（或完整的 PG* 变量）"
  command -v node >/dev/null 2>&1 || die "host 模式需要 node（构建与 prisma migrate 都要用）"
  command -v pnpm >/dev/null 2>&1 || die "host 模式需要 pnpm"
  [ -d "${UPLOADS_DIR:-uploads}" ] || die "UPLOADS_DIR 不存在：${UPLOADS_DIR:-uploads}（产物目录必须与 API 运行时一致）"
  # 重启方式必须在动手之前确认：备份与迁移都做完才发现「没法重启」，等于白升级一轮
  if [ -z "$API_RESTART_CMD" ] && ! { command -v systemctl >/dev/null 2>&1 && systemctl cat "$API_SERVICE" >/dev/null 2>&1; }; then
    die "host 模式需要重启 API 的方式：设置 API_RESTART_CMD 或确保 systemd 单元 ${API_SERVICE} 存在"
  fi
  ok "node / pnpm / DATABASE_URL / UPLOADS_DIR / 重启方式均正常"
else
  command -v docker >/dev/null 2>&1 || die "未找到 docker"
  docker compose version >/dev/null 2>&1 || die "未找到 docker compose（v2）"
  [ -f .env ] || die "缺少 .env：先按 .env.example 配好（POSTGRES_PASSWORD / JWT_SECRET / SEED_ADMIN_* 必填）"
  docker compose ps -q db  | grep -q . || die "db 容器未运行：先 docker compose up -d"
  docker compose ps -q api | grep -q . || die "api 容器未运行：本脚本是「升级」，不负责首次部署（首次请用 docker compose up -d --build）"
  ok "docker / compose / .env / 运行中的 db+api 均正常"
fi

# 记录升级前的镜像（按 ID 记，回滚时重新打回同名 tag 即可，不依赖 registry）
API_CID=""; WEB_CID=""; API_IMAGE=""; API_IMAGE_ID=""; WEB_IMAGE=""; WEB_IMAGE_ID=""
if [ "$DB_MODE" = docker ]; then
  API_CID=$(docker compose ps -q api)
  WEB_CID=$(docker compose ps -q web 2>/dev/null | head -1)
  API_IMAGE=$(docker inspect "$API_CID" --format '{{.Config.Image}}')
  API_IMAGE_ID=$(docker inspect "$API_CID" --format '{{.Image}}')
  if [ -n "$WEB_CID" ]; then
    WEB_IMAGE=$(docker inspect "$WEB_CID" --format '{{.Config.Image}}')
    WEB_IMAGE_ID=$(docker inspect "$WEB_CID" --format '{{.Image}}')
  fi
  note "升级前 api 镜像 ${API_IMAGE} (${API_IMAGE_ID:0:19})"
  [ -n "$WEB_IMAGE" ] && note "升级前 web 镜像 ${WEB_IMAGE} (${WEB_IMAGE_ID:0:19})"
else
  # host 模式没有镜像可退：代码版本由部署方自己记录（回滚提示里会要求）
  GIT_REV=$(git rev-parse --short HEAD 2>/dev/null || echo "未知（非 git 工作区）")
  note "升级前代码版本：${GIT_REV}"
fi

# ---------- 1. 备份：数据库 + uploads ----------
# 这一步失败就直接中止，**不碰任何东西** —— 没有备份的升级等于赌运气。
step "1. 备份数据库与 uploads"
BACKUP_ROOT="${BACKUP_DIR:-backups/full}"
bash scripts/backup-full.sh || die "备份失败，升级中止（未做任何变更）"
SNAPSHOT=$(find "$BACKUP_ROOT" -maxdepth 1 -mindepth 1 -type d -name '20*' 2>/dev/null | sort | tail -1)
[ -n "$SNAPSHOT" ] && [ -f "${SNAPSHOT}/db.dump" ] || die "备份完成后找不到快照（${BACKUP_ROOT}），中止"
ok "备份完成：${SNAPSHOT}"

# ---------- 2. 构建 ----------
if [ "$BUILD" = 1 ]; then
  if [ "$DB_MODE" = docker ]; then
    step "2. 构建新镜像"
    docker compose build api web || die "镜像构建失败，升级中止（线上仍在跑旧版本，数据未动）"
    ok "镜像构建完成"
  else
    # host 模式：没有镜像层可换，构建就是装依赖 + 编译（dist 与前端静态资源都在这份代码里）
    step "2. 构建（pnpm install + build）"
    pnpm install --frozen-lockfile || die "依赖安装失败，升级中止（线上仍在跑旧版本，数据未动）"
    pnpm build || die "构建失败，升级中止（线上仍在跑旧版本，数据未动）"
    ok "构建完成"
  fi
else
  step "2. 构建（--no-build，跳过）"
fi

# ---------- 3. 数据库迁移（在重启 api 之前跑） ----------
# 为什么不靠 api 启动时自动迁移：容器启动是「迁移 + 种子 + 监听」一整条，
# 迁移失败时容器会反复重启，日志被循环刷掉，而且此时已经无法回退到旧版本的 schema 认知。
# 单独跑一次 migrate deploy，失败就能在「还没重启」的状态下直接退出。
step "3. 数据库迁移（prisma migrate deploy）"
if [ "$DB_MODE" = docker ]; then
  if ! docker compose run --rm --no-deps -T api pnpm --filter @app/api prisma:deploy; then
    die "迁移失败：线上仍在跑旧版本，数据库未发生不可逆变更。可查看备份 ${SNAPSHOT} 后手工重试"
  fi
else
  # host 模式直接读当前 shell 的 DATABASE_URL（不额外注入，避免与 .env 两套配置打架）
  if ! pnpm --filter @app/api prisma:deploy; then
    die "迁移失败：线上仍在跑旧版本，数据库未发生不可逆变更。可查看备份 ${SNAPSHOT} 后手工重试"
  fi
fi
ok "迁移完成（迁移只加不改：旧版本代码仍可启动）"

# ---------- 4. 重启服务 ----------
if [ "$DB_MODE" = docker ]; then
  step "4. 重启 api 与 web"
  docker compose up -d || die "重启失败"
else
  step "4. 重启 api（${API_RESTART_CMD:-systemctl restart ${API_SERVICE}}）"
  restart_api || die "重启失败：新代码未生效。数据与产物已备份在 ${SNAPSHOT}"
fi

# ---------- 5. 健康检查（失败则回滚） ----------
# 判据走**用户真正走的那条链路**：容器部署是 5173（nginx → api 反代），
# 反代配错时直连 3080 照样绿、用户那边全是 502；host 模式没有反代，直接探 3080。
step "5. 健康检查（上限 ${HEALTH_TIMEOUT}s，${HEALTH_URL}）"
DEADLINE=$(( $(date +%s) + HEALTH_TIMEOUT ))
HEALTHY=0
while [ "$(date +%s)" -lt "$DEADLINE" ]; do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$HEALTH_URL" 2>/dev/null || true)
  if [ "$CODE" = "200" ]; then HEALTHY=1; break; fi
  note "尚未就绪（HTTP ${CODE:-000}），5 秒后重试"
  sleep 5
done

if [ "$HEALTHY" = 1 ]; then
  ok "健康检查通过：${HEALTH_URL} → 200"
  printf '\n%s\n' "${GREEN}升级完成${OFF}（升级前备份：${SNAPSHOT}）"
  if [ "$DB_MODE" = host ]; then
    note "回滚方式：bash scripts/restore-full.sh ${SNAPSHOT} --yes --merge（代码需自行退回升级前版本 ${GIT_REV:-}）"
  else
    note "回滚方式：bash scripts/restore-full.sh ${SNAPSHOT} --yes --merge（再按需退回旧镜像）"
  fi
  exit 0
fi

# ---------- 6. 回滚 ----------
step "6. 回滚"
warn "健康检查未通过，开始回滚到升级前状态"
ROLLBACK_FAILED=0

# 6.1 恢复数据库与 uploads（--merge：保留快照之后新写入的文件，只是多出来，不会缺）
note "恢复数据库与 uploads（快照 ${SNAPSHOT}）"
bash scripts/restore-full.sh "$SNAPSHOT" --yes --merge || { warn "数据恢复返回非零，请人工核对"; ROLLBACK_FAILED=1; }

# 6.2 退回升级前的代码版本
if [ "$DB_MODE" = docker ]; then
  # 镜像退回到升级前那一份（按 ID 重新打回原 tag）
  note "回滚 api 镜像"
  docker tag "$API_IMAGE_ID" "$API_IMAGE" || { warn "api 镜像回滚失败"; ROLLBACK_FAILED=1; }
  if [ -n "$WEB_IMAGE_ID" ] && [ -n "$WEB_IMAGE" ]; then
    note "回滚 web 镜像"
    docker tag "$WEB_IMAGE_ID" "$WEB_IMAGE" || { warn "web 镜像回滚失败"; ROLLBACK_FAILED=1; }
  fi
  docker compose up -d --force-recreate || { warn "回滚后重启失败"; ROLLBACK_FAILED=1; }
else
  # host 模式：脚本不替你回退源码（可能是 git 工作区，也可能是解压的发布包），
  # 只把数据回退 + 把 api 重新拉起来，并如实说明「代码仍是新版本」这个残留状态。
  warn "host 模式无法自动回退代码：请把源码退回升级前版本 ${GIT_REV:-（升级前未记录）} 后重新 build"
  note "数据已回退，现在重启 api（仍跑新代码）"
  restart_api || { warn "回滚后重启失败"; ROLLBACK_FAILED=1; }
fi

# 6.3 回滚后同样要验健康：回滚本身也可能失败，不能只报「已回滚」
DEADLINE=$(( $(date +%s) + HEALTH_TIMEOUT ))
RESTORED=0
while [ "$(date +%s)" -lt "$DEADLINE" ]; do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$HEALTH_URL" 2>/dev/null || true)
  if [ "$CODE" = "200" ]; then RESTORED=1; break; fi
  sleep 5
done

if [ "$RESTORED" = 1 ] && [ "$ROLLBACK_FAILED" = 0 ]; then
  if [ "$DB_MODE" = host ]; then
    warn "数据已回到 ${SNAPSHOT}，服务健康，但**代码仍是升级后的版本** —— 需要手工退回 ${GIT_REV:-升级前版本} 再 build 一次"
    exit 1
  fi
  ok "已回滚到升级前版本，服务健康"
  note "数据已回到 ${SNAPSHOT}；升级期间新写入的内容随快照回退"
  exit 1
fi

warn "回滚后状态不完整，需要人工介入。现场信息："
note "备份快照：${SNAPSHOT}"
if [ "$DB_MODE" = docker ]; then
  note "旧 api 镜像 ID：${API_IMAGE_ID}（tag ${API_IMAGE}）"
  note "查看容器状态：docker compose ps"
  note "查看 api 日志：docker compose logs --tail=200 api"
  cat <<'NOTE'
手工恢复的完整顺序（照抄即可）：
  bash scripts/restore-full.sh <快照目录> --yes --merge
  docker tag <旧镜像ID> <镜像名>
  docker compose up -d --force-recreate
  curl -i http://127.0.0.1:5173/api/health
NOTE
else
  note "升级前代码版本：${GIT_REV:-（未记录）}"
  note "重启方式：${API_RESTART_CMD:-systemctl restart ${API_SERVICE}}"
  cat <<NOTE
手工恢复的完整顺序（照抄即可）：
  BACKUP_DB_MODE=host DATABASE_URL=... UPLOADS_DIR=... bash scripts/restore-full.sh ${SNAPSHOT} --yes --merge
  git checkout ${GIT_REV:-<升级前版本>} && pnpm install --frozen-lockfile && pnpm build
  ${API_RESTART_CMD:-systemctl restart ${API_SERVICE}}
  curl -i http://127.0.0.1:3080/api/health
NOTE
fi
exit 2
