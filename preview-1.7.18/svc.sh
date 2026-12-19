#!/bin/bash
# 1.7.18 预览服务管理：API（node dist/src/main.js）+ nginx（80/8080/5173）
# 用法：./svc.sh start|stop|status|restart
set -u
APP=/opt/deploy/app-1718
NODE=/opt/node24/bin/node
PIDFILE=/opt/deploy/run/api.pid
LOG=/opt/deploy/logs/api.log
mkdir -p /opt/deploy/run /opt/deploy/logs

api_pid() { [ -f "$PIDFILE" ] && cat "$PIDFILE" || true; }

start_api() {
  local pid; pid=$(api_pid)
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then echo "api 已在运行 pid=$pid"; return 0; fi
  cd "$APP/apps/api" || exit 1
  setsid nohup "$NODE" dist/src/main.js >> "$LOG" 2>&1 < /dev/null &
  echo $! > "$PIDFILE"
  sleep 3
  echo "api 启动 pid=$(cat "$PIDFILE")"
}

stop_api() {
  local pid; pid=$(api_pid)
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then kill "$pid"; sleep 2; echo "api 已停止 pid=$pid"; else echo "api 未运行"; fi
  rm -f "$PIDFILE"
}

status() {
  echo "api: $(api_pid) $(curl -s -o /dev/null -w 'health=%{http_code}' -m 3 http://127.0.0.1:3080/api/health)"
  echo "nginx: $(ps -o pid= -C nginx | tr '\n' ' ')"
  echo "5173: $(curl -s -o /dev/null -w '%{http_code}' -m 3 http://127.0.0.1:5173/)"
  ss -tln | grep -E ':5173|:8080|:80 |:3080' || true
}

case "${1:-status}" in
  start) start_api; sudo -n nginx 2>/dev/null || sudo -n nginx -s reload; status ;;
  stop) stop_api ;;
  restart) stop_api; start_api; sudo -n nginx -s reload; status ;;
  status) status ;;
  *) echo "用法: $0 start|stop|status|restart"; exit 2 ;;
esac
