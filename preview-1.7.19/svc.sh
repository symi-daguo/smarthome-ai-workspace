#!/usr/bin/env bash
# 1.7.19 预览服务管理（api / nginx / pg）
set -u
APP=/opt/deploy/app-1719
NODE=/opt/node24/bin/node
LOG=/opt/deploy/logs/api.log

api_pid() { pgrep -f 'dist/src/main[.]js' | head -1; }

status() {
  local pid; pid=$(api_pid)
  echo "api: ${pid:-未运行}"
  [ -n "${pid:-}" ] && echo "  RSS: $(ps -o rss= -p "$pid" | awk '{printf "%.1f MB", $1/1024}')"
  echo -n "health: "; curl -s -o /dev/null -w '%{http_code}\n' --max-time 3 http://127.0.0.1:3080/api/health
  echo "nginx: $(pgrep -c -f 'nginx: (master|worker)') 个进程"
  echo -n "5173: "; curl -s -o /dev/null -w '%{http_code}\n' --max-time 3 http://127.0.0.1:5173/
  ss -tln | grep -E ':(5173|80|8080|3080)\b' | awk '{print "  监听 " $4}'
}

start() {
  mkdir -p /opt/deploy/logs
  cd "$APP/apps/api" || exit 1
  setsid nohup "$NODE" dist/src/main.js >> "$LOG" 2>&1 < /dev/null &
  sleep 4
  status
}

stop() {
  local pid; pid=$(api_pid)
  [ -n "${pid:-}" ] && kill "$pid" && sleep 2
  echo "api 已停止"
}

case "${1:-status}" in
  status) status ;;
  start) start ;;
  stop) stop ;;
  restart) stop; start ;;
  *) echo "用法: $0 {status|start|stop|restart}"; exit 1 ;;
esac
