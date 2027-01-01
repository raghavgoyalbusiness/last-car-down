// what the first playable load downloads: node tools/dev/load.mjs [port=5411] [query]
// counts bytes on the wire (CDP encodedDataLength) from navigation until the start card is up (data-ready=1); everything fetched after that is
// background prefetch and is listed separately. Run against `vite preview` (the built game) for honest numbers.
import { chromium } from 'playwright-core';
const port = process.argv[2] ?? '5411', q = process.argv[3] ?? '', W = +(process.env.W ?? 1600), H = +(process.env.H ?? 900);
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const ctx = await b.newContext({ viewport: { width: W, height: H } }), p = await ctx.newPage(), cdp = await ctx.newCDPSession(p);
await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
const url = new Map(), got = []; let ready = false; const errs = [];
p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); }); p.on('pageerror', (e) => errs.push(String(e).slice(0, 300)));
cdp.on('Network.requestWillBeSent', (e) => url.set(e.requestId, e.request.url));
cdp.on('Network.loadingFinished', (e) => got.push({ u: (url.get(e.requestId) ?? '?').replace(/^https?:\/\/[^/]+\//, '').split('?')[0], n: e.encodedDataLength, early: !ready }));
const t0 = Date.now(); await p.addInitScript(() => localStorage.setItem('last-car-down.settings.v1', JSON.stringify({ warned: true }))); await p.goto(`${process.env.BASE ?? `http://localhost:${port}`}/?${q}`);
await p.waitForFunction(() => document.documentElement.dataset.ready === '1' || document.getElementById('boot')?.textContent === 'FAILED TO LOAD', null, { timeout: 180000 });
ready = true; const tReady = Date.now() - t0; if (process.env.RIDE) await p.click('#ride'); await p.waitForTimeout(+(process.env.AFTER ?? 8000));
const sum = (a) => a.reduce((s, x) => s + x.n, 0), early = got.filter((x) => x.early), late = got.filter((x) => !x.early);
const group = (a) => { const g = {}; for (const x of a) { if (/^(blob|data):/.test(x.u)) continue; const k = x.u.startsWith('assets/') ? x.u.split('/').slice(0, 2).join('/') : x.u.endsWith('.js') || x.u.endsWith('.css') || x.u.endsWith('.html') || x.u === '' ? 'code' : x.u; g[k] = (g[k] ?? 0) + x.n; } return Object.entries(g).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(v / 1e6).toFixed(2)}`).join(' · '); };
console.log(`first playable: ${(sum(early) / 1e6).toFixed(2)} MB in ${early.length} requests, ${(tReady / 1000).toFixed(1)} s (local)`); console.log('  ', group(early));
console.log(`after the card${process.env.RIDE ? ' (and pressing Ride)' : ''}: ${(sum(late) / 1e6).toFixed(2)} MB in ${late.length} requests`); console.log('  ', group(late));
if (process.env.V) for (const x of early.sort((a, b) => b.n - a.n).slice(0, 30)) console.log('   ', (x.n / 1e6).toFixed(2), x.u);
if (errs.length) console.log('ERRORS', errs.slice(0, 5));
await b.close();
