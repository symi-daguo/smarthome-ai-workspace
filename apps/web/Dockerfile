# syntax=docker/dockerfile:1
# 构建上下文固定为仓库根目录：docker build -f apps/web/Dockerfile .

# ---- 构建阶段 ----
FROM node:24.24.0-alpine AS builder

WORKDIR /repo

RUN corepack enable && corepack prepare pnpm@11.28.6 --activate

# registry 可覆盖：默认留空即走官方源（CI / 海外部署）。
# 国内网络构建时：NPM_REGISTRY=https://registry.npmmirror.com/ docker compose build web
# 刻意不写进项目 .npmrc —— 否则会连累 CI 与海外部署者。
ARG NPM_REGISTRY=
RUN if [ -n "$NPM_REGISTRY" ]; then \
      pnpm config set registry "$NPM_REGISTRY"; \
      echo "使用 registry: $NPM_REGISTRY"; \
    else \
      echo "使用默认 registry（官方源）"; \
    fi

COPY .npmrc pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/web/package.json apps/web/
COPY apps/api/package.json apps/api/

# pnpm store 挂 BuildKit 缓存：与 api 用独立 cache id，避免并行构建时互相争锁。
# package-import-method=copy 是必须的——否则 node_modules 会是指向 /pnpm/store 的软链，
# 而该挂载在构建结束后即消失，运行期会找不到依赖。
RUN --mount=type=cache,id=pnpm-store-web,target=/pnpm/store,sharing=locked \
    pnpm config set store-dir /pnpm/store && \
    pnpm config set package-import-method copy && \
    pnpm install --frozen-lockfile --filter @app/web...

COPY apps/web apps/web
# API 走 nginx 同源反代，构建期使用相对路径（留空）
ENV VITE_API_BASE_URL=
RUN pnpm --filter @app/web build

# ---- 运行阶段 ----
FROM nginx:1.30-alpine

COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
# 安全响应头片段：nginx.conf 里按 server / location 多次 include（add_header 继承是全有全无）
COPY apps/web/security-headers.conf /etc/nginx/snippets/security-headers.conf
# CSP 的底图域名按**部署环境**追加（1.7.19）：默认只需开源瓦片域名（已写在片段里）；
# 换成自建 / 持牌 WMTS 端点的部署，把这个域名用空格分隔传进来即可，不必改片段源码。
# 传空值不改变文件内容 —— 漏配的后果只是控制台多出几条报告，不会拦掉页面。
ARG CSP_EXTRA_CONNECT_SRC=
RUN if [ -n "$CSP_EXTRA_CONNECT_SRC" ]; then \
      sed -i "s#connect-src 'self' https://tiles.openfreemap.org#connect-src 'self' https://tiles.openfreemap.org $CSP_EXTRA_CONNECT_SRC#g" \
        /etc/nginx/snippets/security-headers.conf && \
      grep -o "connect-src [^\"]*" /etc/nginx/snippets/security-headers.conf; \
    fi
COPY --from=builder /repo/apps/web/dist /usr/share/nginx/html
# 许可与第三方声明：随静态站点一起分发，浏览器可直接访问 /licenses/LICENSE
COPY LICENSE NOTICE.md COPYRIGHT-PostgreSQL.txt /usr/share/nginx/html/licenses/

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
