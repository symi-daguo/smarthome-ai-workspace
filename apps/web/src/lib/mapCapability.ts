/**
 * WebGL2 能力探测（1.7.17）。
 *
 * 为什么必须有这一层：远程预览 / 老机器 / 关掉硬件加速的浏览器里
 * `new MapLibreMap()` 会直接抛「WebGL2 is required」，首页地图变成一块
 * 「地图渲染失败」—— 用户看到的是坏掉的产品，而不是「降级但仍可用」的地图。
 *
 * 判据只有一条：**真的去拿一次 `webgl2` 上下文**。
 * 不读 `navigator.gpu`、不看 UA、不信 `MapLibre.supported()` ——
 * 前两个与 WebGL2 无关，第三个在部分环境里探测方式不同（会自己造 canvas 并吞掉异常），
 * 只有自己拿上下文才是「这台机器此刻能不能画」的直接答案。
 *
 * 探测完立刻 `loseContext()`：每多留一个 WebGL 上下文，真正的地图上下文
 * 在上下文数量受限的机器上就更可能分配失败（一个页面 8~16 个的上限）。
 */

let cached: boolean | null = null;

export function hasWebgl2(): boolean {
  if (cached !== null) return cached;
  if (typeof document === 'undefined') {
    // 服务端渲染 / 非浏览器环境：按「不支持」处理，渲染 2D 也不会出错
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    cached = Boolean(gl);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    // 某些浏览器在禁用 3D API 时 getContext 直接抛错而不是返回 null
    cached = false;
  }
  return cached;
}

/** 清掉缓存：仅供测试（同一页面里切换模拟能力）与「换显卡后重试」使用 */
export function resetWebgl2Probe(): void {
  cached = null;
}
