// the security feed exactly as the monitor gets it: node tools/dev/feedrt.mjs out.png "still&..."
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
const [out, q] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const p = await b.newPage({ viewport: { width: 800, height: 600 } });
await p.addInitScript(() => localStorage.setItem('last-car-down.settings.v1', JSON.stringify({ warned: true }))); await p.goto('http://localhost:5410/?' + q); await p.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 });
const px = await p.evaluate(() => { const w = window.__lcd.world, a = new Uint16Array(256 * 192 * 4); w.gl.readRenderTargetPixels(w.feed, 0, 0, 256, 192, a);
  const h = (u) => { const e = (u >> 10) & 31, f = u & 1023; return e === 0 ? f / 1024 * 2 ** -14 : e === 31 ? 0 : (1 + f / 1024) * 2 ** (e - 15); };
  return Array.from(a, (u, i) => (i % 4 === 3 ? 255 : Math.min(255, Math.round(255 * Math.pow((h(u) * 7) / (1 + h(u) * 7), 1 / 1.6))))); });
const rows = []; for (let y = 191; y >= 0; y--) rows.push(px.slice(y * 1024, y * 1024 + 1024));
writeFileSync(out + '.json', JSON.stringify(rows)); await b.close();
