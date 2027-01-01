// what one frame asks of the machine, at a busy moment: node tools/dev/cost.mjs [seed=7] [cpuSlowdown=1]   PHONE=1 for a phone
// plays scripted until 6 are aboard with the doors open, then for 120 frames: draw calls and triangles per frame, JS time in the game's
// own update and in draw, and (in real time, at 60 Hz) how many frames miss
import { chromium } from 'playwright-core';
const [seed = '7', slow = '1'] = process.argv.slice(2), PHONE = !!process.env.PHONE;
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const c = await b.newContext(PHONE ? { viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1920, height: 1080 } }), p = await c.newPage();
await p.addInitScript(() => localStorage.setItem('last-car-down.settings.v1', JSON.stringify({ warned: true })));
await p.goto(`http://localhost:5410/?manual&seed=${seed}`); await p.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 120000 });
console.log(JSON.stringify(await p.evaluate(async () => { const { game: g, world: w } = window.__lcd, S = () => g.director.sim; g.ride(); w.gl.setAnimationLoop(null);
  for (let i = 0; i < 60 * 60 * 5 && !(S().saved >= 6 && S().phase === 'open' && S().openFor > 2); i++) { const s = S(); if (s.phase === 'open' && !s.actors.some((a) => a.plan.kind === 'human' && ['coming', 'inside'].includes(a.state)) && s.openFor > 1.6) g.press(); g.tick(1 / 60); if (i % 40 === 0) { w.draw(1 / 60); await new Promise((r) => setTimeout(r, 0)); } }
  const s = S(); return { at: `${s.phase}${s.index + 1}`, saved: s.saved, quality: w.quality }; })));
const cdp = await c.newCDPSession(p); if (+slow > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: +slow });
console.log(JSON.stringify(await p.evaluate(async () => { const { game: g, world: w } = window.__lcd, gl = w.gl, tick = [], draw = [], calls = [], tris = [];
  for (let i = 0; i < 120; i++) { let a = performance.now(); g.tick(1 / 60); tick.push(performance.now() - a); gl.info.reset(); a = performance.now(); w.draw(1 / 60); draw.push(performance.now() - a); calls.push(gl.info.render.calls); tris.push(gl.info.render.triangles); if (i % 10 === 0) await new Promise((r) => setTimeout(r, 0)); }
  const med = (x) => +[...x].sort((p, q) => p - q)[x.length >> 1].toFixed(1);
  // then real time: the game's own loop, frame intervals
  const iv = await new Promise((done) => { const out = []; let last = 0, n = 0; w.gl.setAnimationLoop((now) => { if (last) out.push(now - last); last = now; g.tick(1 / 60); w.draw(1 / 60); if (++n > 240) { w.gl.setAnimationLoop(null); done(out); } }); });
  return { tickMs: med(tick), drawJsMs: med(draw), calls: med(calls), kTris: +(med(tris) / 1000).toFixed(0), realtime: { median: med(iv), over25: iv.filter((x) => x > 25).length, over40: iv.filter((x) => x > 40).length, of: iv.length } };
}))); await b.close();
