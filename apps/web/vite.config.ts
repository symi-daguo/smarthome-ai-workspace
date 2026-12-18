import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * 把 maplibre 的 Worker 产出到 dist/assets（1.7.13 验收阻断 B1）。
 *
 * maplibre-gl 6.x 把 Worker 拆成独立的 `maplibre-gl-worker.mjs`，运行时才用
 * `new URL('./maplibre-gl-worker.mjs', import.meta.url)` 拼出地址。这种动态拼接
 * 打包器看不见，生产构建不会把它当 asset 输出 —— 主 chunk 却按同一个相对路径去请求，
 * 部署后 nginx 的 SPA 回退会对它返回 index.html，浏览器整块报「Worker failed to load」。
 *
 * 这里按包内真实文件原样输出到 `assets/` 下同名文件：主 chunk 位于 `assets/`，
 * 相对解析结果正好命中，路径天然一致（不要改成带 hash 的文件名，运行时不认）。
 */
function maplibreWorkerAsset(): Plugin {
  return {
    name: 'maplibre-worker-asset',
    apply: 'build',
    generateBundle() {
      // 直接按子路径解析：包内 exports 暴露了 `./dist/*`，文件不在了构建就失败（不静默跳过）
      const workerPath = createRequire(import.meta.url).resolve('maplibre-gl/dist/maplibre-gl-worker.mjs');
      const source = readFileSync(workerPath);
      this.emitFile({ type: 'asset', fileName: 'assets/maplibre-gl-worker.mjs', source });
    },
  };
}

// 版本号唯一事实源 = 仓库根 package.json，构建时注入给前端。
// 原因是它曾漂移成 root 0.1.77 / web 0.1.47 / errorContext 0.1.45 三份，报错上下文里的
// 版本号与 CHANGELOG 对不上，用户报障时无法据此定位是哪一版。手写两份就必然漂移。
const APP_VERSION: string = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
).version as string;

export default defineConfig({
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(APP_VERSION) },
  plugins: [react(), maplibreWorkerAsset()],
  /**
   * maplibre-gl 自带 Worker（v6 为独立 .mjs）：交给依赖预构建会被重写成失真的 URL，
   * 运行时报「Worker failed to load」。显式排除，让它按包内原始入口加载。
   * 生产构建的 Worker 由上面的 maplibreWorkerAsset 插件单独输出。
   */
  optimizeDeps: { exclude: ['maplibre-gl'] },
  resolve: {
    alias: {
      // react-syntax-highlighter@16 误引用 highlight.js 11 才有的 sql_more（其依赖声明为 10.x）
      // 本项目不使用代码高亮，别名到同包 sql 语言，规避构建解析失败
      'highlight.js/lib/languages/sql_more': 'highlight.js/lib/languages/sql',
    },
  },
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': {
        target: process.env.VITE_PROXY_TARGET ?? 'http://localhost:3080',
        changeOrigin: true,
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 900,
    rolldownOptions: {
      output: {
        // 框架与组件库分包，优化首屏与缓存命中
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('maplibre')) return 'maplibre';
          if (id.includes('@ant-design/x')) return 'x';
          if (id.includes('/antd/') || id.includes('@ant-design/icons') || id.includes('/rc-')) return 'antd';
          if (id.includes('/react') || id.includes('/scheduler/')) return 'react';
          return undefined;
        },
      },
    },
  },
});
