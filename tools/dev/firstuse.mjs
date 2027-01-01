// which shader programs are first used (and so finished) after the title, when, and what that first use cost: node tools/dev/firstuse.mjs [seed=11]
import { chromium } from 'playwright-core';
const seed = process.argv[2] ?? '11';
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const p = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage(); await p.addInitScript(() => localStorage.setItem('last-car-down.settings.v1', JSON.stringify({ warned: true })));
await p.goto(`http://localhost:5410/?manual&seed=${seed}`); await p.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 90000 }); if (process.env.FULL) await p.evaluate(() => (window.__full = 1)); await p.click('#ride');
const r = await p.evaluate(async () => {
  const { game: g, world: w } = window.__lcd, S = () => g.director.sim, gl = w.gl, out = [], seen = new WeakSet(), atCard = gl.info.programs.length;
  const wrap = () => { for (const pr of gl.info.programs) { if (seen.has(pr)) continue; seen.add(pr); const f = pr.getUniforms.bind(pr); let first = true;
    pr.getUniforms = () => { if (first) { first = false; const t = performance.now(), u = f(), dt = performance.now() - t, s = S(); if (dt > 2) out.push(`${s.phase}${s.index + 1}@${s.t.toFixed(2)} ${dt.toFixed(0)}ms ${pr.name} ${window.__full ? pr.cacheKey.replace(/false/g, 'f') : pr.cacheKey.split(',').slice(-3).join(',').slice(0, 90)}`); return u; } return f(); }; } };
  if (window.__full) out.push(...gl.info.programs.filter((x) => x.cacheKey.startsWith('depth')).map((x) => 'card ' + x.cacheKey.replace(/false/g, 'f')));
  wrap(); for (let i = 0; i < 60 * 60 * 3 && !S().ending; i++) { const s = S(); if (s.phase === 'open' && !s.actors.some((a) => a.plan.kind === 'human' && ['coming', 'inside'].includes(a.state)) && s.openFor > 1.5) g.press(); g.tick(1 / 60); w.draw(1 / 60); if (i % 10 === 0) { wrap(); await new Promise((r) => setTimeout(r, 0)); } }
  return { atCard, out };
});
console.log('programs at the card', r.atCard); for (const l of r.out) console.log('  ', l); await b.close();
