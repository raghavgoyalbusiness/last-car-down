// the whole page (menus and overlays too) once loaded: node tools/dev/page.mjs <out.png> [query] [base=http://localhost:5410]   PHONE=1 for a phone
// past the content warning unless WARN=1; prints console errors
import { chromium } from 'playwright-core';
const [out, q = '', base = 'http://localhost:5410'] = process.argv.slice(2), PHONE = !!process.env.PHONE;
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const c = await b.newContext(PHONE ? { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1600, height: 900 } }), p = await c.newPage(), err = [];
p.on('console', (m) => { if (m.type() === 'error') err.push(m.text().slice(0, 300)); }); p.on('pageerror', (e) => err.push(String(e).slice(0, 300)));
if (!process.env.WARN) await p.addInitScript(() => localStorage.setItem('last-car-down.settings.v1', JSON.stringify({ warned: true })));
const t0 = Date.now(); await p.goto(`${base}/?${q}`); await p.waitForFunction(() => document.documentElement.dataset.ready === '1' || document.getElementById('boot')?.textContent === 'FAILED TO LOAD', null, { timeout: 180000 });
await p.waitForTimeout(1200); await p.screenshot({ path: out }); console.log('ready in', ((Date.now() - t0) / 1000).toFixed(1), 's; boot:', await p.evaluate(() => document.getElementById('boot')?.textContent ?? 'gone'), '; errors', err.length, err.slice(0, 4)); await b.close();
