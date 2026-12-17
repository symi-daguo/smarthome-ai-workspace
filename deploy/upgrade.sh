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
# 不做的事：
#   - 不 `git pull`、不改 `.env`（升级来源与配置由部署方自己决定，脚本只负责「换版本」这一步）
#   - 不删旧备份（份数上限由 scripts/backup-full.sh 的 BACKUP_KEEP 控制，默认 3 份）
#
# 回滚不会丢「升级前」的数据：数据库与 uploads 卷都会回到升级前那份快照。
# 升级**期间**新写入的数据在回滚时会随快照一起回退（这是回滚的定义，不是缺陷）——
# 所以升级要选在没有人在用的时段做。
set -uo pipefail

cd "$(dirname "$0")/.." || exit 1

BUILD=1
for a in "$@"; do
  case "$a" in
    --no-build) BUILD=0 ;;
    --yes) : ;; # 兼容习惯性写法：本脚本不需要交互确认
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
  esac
done

RED=$'\033[31m'; GREEN=$'\033[32m'; YELLOW=$'\033[33m'; DIM=$'\033[2m'; OFF=$'\033[0m'
step() { printf '\n%s\n' "${DIM}=== $1 ===${OFF}"; }
ok()   { printf '%s\n' "${GREEN}✓${OFF} $1"; }
warn() { printf '%s\n' "${YELLOW}!${OFF} $1"; }
note() { printf '%s\n' "${DIM}  $1${OFF}"; }
die()  { printf '%s\n' "${RED}✗${OFF} $1" >&2; exit 1; }

STAMP=$(date +%Y%m%d-%H%M%S)
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:5173/api/health}"
# 就绪等待上限：实测冷启动（迁移 + 种子）约 45 秒，给到 180 秒留足宿主慢盘与首次拉镜像的余量
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-180}"

# ---------- 0. 前置检查：不具备条件就**在动手之前**退出 ----------
step "0. 前置检查"
command -v docker >/dev/null 2>&1 || die "未找到 docker"
docker compose version >/dev/null 2>&1 || die "未找到 docker compose（v2）"
[ -f .env ] || die "缺少 .env：先按 .env.example 配好（POSTGRES_PASSWORD / JWT_SECRET / SEED_ADMIN_* 必填）"
docker compose ps -q db  | grep -q . || die "db 容器未运行：先 docker compose up -d"
docker compose ps -q api | grep -q . || die "api 容器未运行：本脚本是「升级」，不负责首次部署（首次请用 docker compose up -d --build）"
ok "docker / compose / .env / 运行中的 db+api 均正常"

# 记录升级前的镜像（按 ID 记，回滚时重新打回同名 tag 即可，不依赖 registry）
API_CID=$(docker compose ps -q api)
WEB_CID=$(docker compose ps -q web 2>/dev/null | head -1)
API_IMAGE=$(docker inspect "$API_CID" --format '{{.Config.Image}}')
API_IMAGE_ID=$(docker inspect "$API_CID" --format '{{.Image}}')
WEB_IMAGE=""; WEB_IMAGE_ID=""
if [ -n "$WEB_CID" ]; then
  WEB_IMAGE=$(docker inspect "$WEB_CID" --format '{{.Config.Image}}')
  WEB_IMAGE_ID=$(docker inspect "$WEB_CID" --format '{{.Image}}')
fi
note "升级前 api 镜像 ${API_IMAGE} (${API_IMAGE_ID:0:19})"
[ -n "$WEB_IMAGE" ] && note "升级前 web 镜像 ${WEB_IMAGE} (${WEB_IMAGE_ID:0:19})"

# ---------- 1. 备份：数据库 + uploads 卷 ----------
# 这一步失败就直接中止，**不碰任何东西** —— 没有备份的升级等于赌运气。
step "1. 备份数据库与 uploads"
BACKUP_ROOT="${BACKUP_DIR:-backups/full}"
bash scripts/backup-full.sh || die "备份失败，升级中止（未做任何变更）"
SNAPSHOT=$(find "$BACKUP_ROOT" -maxdepth 1 -mindepth 1 -type d -name '20*' 2>/dev/null | sort | tail -1)
[ -n "$SNAPSHOT" ] && [ -f "${SNAPSHOT}/db.dump" ] || die "备份完成后找不到快照（${BACKUP_ROOT}），中止"
ok "备份完成：${SNAPSHOT}"

# ---------- 2. 构建新镜像 ----------
if [ "$BUILD" = 1 ]; then
  step "2. 构建新镜像"
  docker compose build api web || die "镜像构建失败，升级中止（线上仍在跑旧版本，数据未动）"
  ok "镜像构建完成"
else
  step "2. 构建新镜像（--no-build，跳过）"
fi

# ---------- 3. 数据库迁移（在重启 api 之前，用新镜像跑） ----------
# 为什么不靠 api 容器启动时自动迁移：容器启动是「迁移 + 种子 + 监听」一整条，
# 迁移失败时容器会反复重启，日志被循环刷掉，而且此时已经无法回退到旧镜像的 schema 认知。
# 单独跑一次 migrate deploy，失败就能在「还没重启」的状态下直接退出。
step "3. 数据库迁移（prisma migrate deploy）"
if ! docker compose run --rm --no-deps -T api pnpm --filter @app/api prisma:deploy; then
  die "迁移失败：线上仍在跑旧版本，数据库未发生不可逆变更。可查看备份 ${SNAPSHOT} 后手工重试"
fi
ok "迁移完成（迁移只加不改：旧版本代码仍可启动）"

# ---------- 4. 重启服务 ----------
step "4. 重启 api 与 web"
docker compose up -d || die "重启失败"

# ---------- 5. 健康检查（失败则回滚） ----------
# 判据走**前端入口**（nginx → api 反代），而不是直连 3080：
# 容器都起来了但 nginx 反代配错，直连检查照样绿，用户那边却全是 502。
step "5. 健康检查（上限 ${HEALTH_TIMEOUT}s）"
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
  note "回滚方式：bash scripts/restore-full.sh ${SNAPSHOT} --yes --merge（再按需退回旧镜像）"
  exit 0
fi

# ---------- 6. 回滚 ----------
step "6. 回滚"
warn "健康检查未通过，开始回滚到升级前状态"
ROLLBACK_FAILED=0

# 6.1 恢复数据库与 uploads（--merge：保留快照之后新写入的文件，只是多出来，不会缺）
note "恢复数据库与 uploads（快照 ${SNAPSHOT}）"
bash scripts/restore-full.sh "$SNAPSHOT" --yes --merge || { warn "数据恢复返回非零，请人工核对"; ROLLBACK_FAILED=1; }

# 6.2 镜像退回到升级前那一份（按 ID 重新打回原 tag）
note "回滚 api 镜像"
docker tag "$API_IMAGE_ID" "$API_IMAGE" || { warn "api 镜像回滚失败"; ROLLBACK_FAILED=1; }
if [ -n "$WEB_IMAGE_ID" ] && [ -n "$WEB_IMAGE" ]; then
  note "回滚 web 镜像"
  docker tag "$WEB_IMAGE_ID" "$WEB_IMAGE" || { warn "web 镜像回滚失败"; ROLLBACK_FAILED=1; }
fi
docker compose up -d --force-recreate || { warn "回滚后重启失败"; ROLLBACK_FAILED=1; }

# 6.3 回滚后同样要验健康：回滚本身也可能失败，不能只报「已回滚」
DEADLINE=$(( $(date +%s) + HEALTH_TIMEOUT ))
RESTORED=0
while [ "$(date +%s)" -lt "$DEADLINE" ]; do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$HEALTH_URL" 2>/dev/null || true)
  if [ "$CODE" = "200" ]; then RESTORED=1; break; fi
  sleep 5
done

if [ "$RESTORED" = 1 ] && [ "$ROLLBACK_FAILED" = 0 ]; then
  ok "已回滚到升级前版本，服务健康"
  note "数据已回到 ${SNAPSHOT}；升级期间新写入的内容随快照回退"
  exit 1
fi

warn "回滚后状态不完整，需要人工介入。现场信息："
note "备份快照：${SNAPSHOT}"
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
exit 2
