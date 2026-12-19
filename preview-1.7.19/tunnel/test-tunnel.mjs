// 从公网隧道 URL 用真实 Chrome（禁用 WebGL）走一遍，按阶段记录 console/网络
import { launchChrome, waitForDevtools, newTab, Cdp } from './cdp.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { writeFileSync, mkdirSync } from 'node:fs';

const URL_BASE = process.argv[2];
const OUT = process.argv[3] || '/workspace/smarthome-ai-workspace-zekdnovz/preview-1.7.19/tunnel';
const PORT = 9317;
const PASSWORD = process.env.SEED_ADMIN_PASSWORD;
mkdirSync(OUT, { recursive: true });
const result = { base: URL_BASE, phases: {} };

const errs = (cdp, from) => cdp.logs.slice(from).filter((l) => l.type === 'error').map((l) => l.text.slice(0, 200));

launchChrome({
  port: PORT,
  profile: '/tmp/prof-tunnel2',
  extraArgs: ['--disable-webgl', '--disable-3d-apis', '--disable-webgl2', '--proxy-server=http://127.0.0.1:18080', '--proxy-bypass-list=<-loopback>'],
  width: 1440,
  height: 900,
});
await waitForDevtools(PORT);
const tab = await newTab(PORT, URL_BASE + '/login');
const cdp = await Cdp.connect(tab.webSocketDebuggerUrl);
await cdp.init();
await cdp.setViewport(1440, 900);
// pinggy 文档给出的跳过首访警告页的方式（自动化验收用；普通浏览器仍会看到一次警告页）
await cdp.send('Network.setExtraHTTPHeaders', { headers: { 'X-Pinggy-No-Screen': '1' } });

const t0 = Date.now();
await cdp.goto(URL_BASE + '/login', 60000);
result.phases.firstLoadMs = Date.now() - t0;
let mark = cdp.logs.length;
result.phases.interstitial = await cdp.eval(`JSON.stringify({ title: document.title, path: location.pathname, blank: document.body.innerText.trim().length === 0, hasPhone: !!document.querySelector('input[placeholder="请输入手机号"]') })`);
await cdp.screenshot(`${OUT}/t1-pinggy-warning.png`);

const enter = await cdp.eval(`(() => { const b = [...document.querySelectorAll('button,a,input[type=submit]')].find(e => /enter\\s*site/i.test((e.textContent || e.value || '').replace(/\\s+/g, ' '))); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width/2, y: r.y + r.height/2 } })()`);
result.phases.warningPageShown = Boolean(enter);
for (let i = 0; i < 3; i++) {
  if (await cdp.eval('!!document.querySelector(\'input[placeholder="请输入手机号"]\')')) break;
  const btn = await cdp.eval(`(() => { const b = [...document.querySelectorAll('button,a,input[type=submit]')].find(e => /enter\\s*site/i.test((e.textContent || e.value || '').replace(/\\s+/g, ' '))); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width/2, y: r.y + r.height/2 } })()`);
  if (!btn) { await delay(2000); continue; }
  await cdp.mouseClick(btn.x, btn.y);
  await delay(3000);
}
result.phases.consoleOnWarning = errs(cdp, mark);
mark = cdp.logs.length;
result.phases.loginPage = await cdp.eval(`JSON.stringify({ title: document.title, path: location.pathname, hasPhone: !!document.querySelector('input[placeholder="请输入手机号"]'), blank: document.body.innerText.trim().length === 0 })`);
await cdp.screenshot(`${OUT}/t1b-login.png`);

// 登录
await cdp.eval(`(() => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const phone = document.querySelector('input[placeholder="请输入手机号"]');
  const pwd = document.querySelector('input[type=password]');
  set.call(phone, '13700001234'); phone.dispatchEvent(new Event('input', { bubbles: true }));
  set.call(pwd, ${JSON.stringify(PASSWORD)}); pwd.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
})()`);
await delay(300);
const cb = await cdp.eval(`(() => { const r = document.querySelector('.ant-checkbox').getBoundingClientRect(); return { x: r.x + r.width/2, y: r.y + r.height/2 } })()`);
await cdp.mouseClick(cb.x, cb.y);
await delay(300);
const loginT0 = Date.now();
const submit = await cdp.eval(`(() => { const b = document.querySelector('button[type=submit]'); const r = b.getBoundingClientRect(); return { x: r.x + r.width/2, y: r.y + r.height/2 } })()`);
await cdp.mouseClick(submit.x, submit.y);
await cdp.waitFor('location.pathname === "/"', 40000);
result.phases.loginRedirectMs = Date.now() - loginT0;
const homeT0 = Date.now();
let homeReady = false;
for (let i = 0; i < 60; i++) {
  homeReady = await cdp.eval(`!!document.querySelector('.ant-layout-sider, .ant-layout-header, [data-testid="warroom-map-2d"]')`);
  if (homeReady) break;
  await delay(2000);
}
result.phases.homeReadyMs = Date.now() - homeT0;
result.phases.homeReady = homeReady;
result.phases.pendingAtHome = [...cdp.requests.entries()].filter(([, r]) => r.status === undefined && !r.failed).map(([id, r]) => ({ id: id.slice(0, 8), method: r.method, type: r.type, url: r.url.slice(0, 110), ageMs: Date.now() - r.at })).slice(0, 15);
await delay(1000);
result.phases.loginRequest = cdp.network.filter((n) => n.url.includes('/api/auth/login')).map((n) => ({ status: n.status, url: n.url.slice(0, 110) }));
result.phases.afterLogin = await cdp.eval(`JSON.stringify({ path: location.pathname, tokenLen: (localStorage.getItem('sas_token')||'').length, bodyLen: document.body.innerText.length, homeRendered: !!document.querySelector('[data-testid="warroom-map-2d"], .maplibregl-canvas') })`);
await cdp.screenshot(`${OUT}/t2-home.png`);
result.phases.consoleAfterLogin = errs(cdp, mark);
mark = cdp.logs.length;

const guide = await cdp.eval(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.includes('明白，开始使用')); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width/2, y: r.y + r.height/2 } })()`);
if (guide) { await cdp.mouseClick(guide.x, guide.y); await delay(500); }

// /map
const mapT0 = Date.now();
await cdp.goto(URL_BASE + '/map', 60000);
await cdp.waitFor('document.querySelector(\'[data-testid="warroom-map-2d"] svg\')', 40000);
result.phases.mapLoadMs = Date.now() - mapT0;
await delay(1500);
result.phases.mapFirst = await cdp.eval(`JSON.stringify({ path: location.pathname, webgl2: (() => { try { return !!document.createElement('canvas').getContext('webgl2') } catch (e) { return 'throw' } })(), markers: document.querySelectorAll('[data-testid="warroom-map-2d"] [data-point-id]').length, rows: document.querySelectorAll('.warroom-customer-row').length, svgLabel: document.querySelector('[data-testid="warroom-map-2d"] svg')?.getAttribute('aria-label'), overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth })`);

// 切全国视图（最多重试 3 次）
for (let attempt = 1; attempt <= 3; attempt++) {
  const selBox = await cdp.eval(`(() => { const el = document.querySelector('[aria-label="门店城市"]'); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x + r.width/2, y: r.y + r.height/2 } })()`);
  if (!selBox) break;
  await cdp.mouseClick(selBox.x, selBox.y);
  await delay(900);
  const opt = await cdp.eval(`(() => { const items = [...document.querySelectorAll('.ant-select-item-option')]; const it = items.find(i => i.textContent.includes('全国')); if (!it) return { found: false, count: items.length }; const r = it.getBoundingClientRect(); return { found: true, x: r.x + r.width/2, y: r.y + r.height/2, text: it.textContent.trim() }; })()`);
  result.phases[`selectAttempt${attempt}`] = opt;
  if (opt?.found) { await cdp.mouseClick(opt.x, opt.y); break; }
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await delay(400);
}
await delay(2200);
result.phases.country = await cdp.eval(`(() => {
  const svg = document.querySelector('[data-testid="warroom-map-2d"] svg');
  const sr = svg.getBoundingClientRect();
  const ms = [...document.querySelectorAll('[data-testid="warroom-map-2d"] [data-point-id]')];
  const pts = ms.map(m => { const c = m.querySelector('circle'); return { name: m.querySelector('text')?.textContent || '', x: sr.left + Number(c.getAttribute('cx')), y: sr.top + Number(c.getAttribute('cy')) }; });
  let min = Infinity;
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) min = Math.min(min, Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y));
  return { svgLabel: svg?.getAttribute('aria-label'), markers: ms.length, rows: document.querySelectorAll('.warroom-customer-row').length, minDistance: Math.round(min * 100) / 100, names: pts.map(p => p.name) };
})()`);
await cdp.screenshot(`${OUT}/t3-map-country.png`);

const first = await cdp.eval(`(() => { const svg = document.querySelector('[data-testid="warroom-map-2d"] svg'); const sr = svg.getBoundingClientRect(); const m = document.querySelector('[data-testid="warroom-map-2d"] [data-point-id]'); const c = m.querySelector('circle'); return { name: m.querySelector('text')?.textContent || '', x: sr.left + Number(c.getAttribute('cx')), y: sr.top + Number(c.getAttribute('cy')) } })()`);
await cdp.mouseClick(first.x, first.y);
await delay(900);
result.phases.card = await cdp.eval(`(() => { const b = document.querySelector('[aria-label="关闭客户卡片"]'); if (!b) return null; const card = b.parentElement.parentElement; return { clickedMarker: ${JSON.stringify(first.name)}, name: card.querySelector('strong')?.textContent, snippet: card.innerText.split('\\n').slice(0, 3).join(' | ') } })()`);
await cdp.screenshot(`${OUT}/t4-card.png`);

const responses = cdp.network.filter((n) => n.status !== 0);
result.phases.resources = {
  total: responses.length,
  non2xx: responses.filter((n) => n.status < 200 || n.status >= 300).map((n) => ({ status: n.status, url: n.url.slice(0, 120) })),
  aborted: cdp.network.filter((n) => n.status === 0).map((n) => ({ type: n.type, err: n.failed, url: String(n.url).slice(0, 90) })),
  manifest: cdp.network.filter((n) => n.url.includes('manifest')).map((n) => ({ status: n.status, url: n.url.slice(0, 120) })),
};
result.phases.consoleOnMap = errs(cdp, mark);
result.phases.consoleAll = { errors: cdp.logs.filter((l) => l.type === 'error').map((l) => l.text.slice(0, 200)), warnings: cdp.logs.filter((l) => l.type === 'warning').map((l) => l.text.slice(0, 200)), exceptions: cdp.exceptions.slice(0, 5) };
result.phases.copy = await cdp.eval(`JSON.stringify({ renderFail: (document.body.innerText.match(/地图渲染失败/g) || []).length, webgl2Required: (document.body.innerText.match(/WebGL2 required/g) || []).length })`);

// 直接抓一次 manifest，确认隧道下响应体是否仍是合法 JSON
result.phases.manifestFetch = await cdp.eval(`(async () => {
  try {
    const r = await fetch('/manifest.webmanifest', { cache: 'no-store' });
    const t = await r.text();
    let ok = true; try { JSON.parse(t) } catch (e) { ok = false }
    return JSON.stringify({ status: r.status, ct: r.headers.get('content-type'), bytes: t.length, validJson: ok, head: t.slice(0, 40) });
  } catch (e) { return JSON.stringify({ error: String(e) }) }
})()`);

// 浏览器自己那次 manifest 请求到底收到了什么
const manifestReqs = [...cdp.requests.entries()].filter(([, r]) => r.url.includes('manifest.webmanifest'));
result.phases.manifestAuto = [];
for (const [id, r] of manifestReqs) {
  let body = null;
  try {
    const b = await cdp.send('Network.getResponseBody', { requestId: id });
    body = { bytes: (b.body || '').length, base64: b.base64Encoded, head: (b.body || '').slice(0, 60) };
  } catch (e) { body = { error: String(e.message || e) }; }
  result.phases.manifestAuto.push({ status: r.status, mimeType: r.mimeType, contentType: r.headers?.['Content-Type'] || r.headers?.['content-type'], body });
}

writeFileSync(`${OUT}/chrome-result.json`, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
await cdp.close();
process.exit(0);
