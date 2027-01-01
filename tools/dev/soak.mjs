// memory over several runs in a row: node tools/dev/soak.mjs [runs=3] [seed=7]
// plays each run fast (scripted, drawing every frame), rides again, and after each forces a garbage collection and reports the JS heap,
// three's counts of geometries, textures and programs, and the feeder's queue
import { chromium } from 'playwright-core';
const [runs = '3', seed = '7'] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--enable-precise-memory-info'] });
const c = await b.newContext({ viewport: { width: 1280, height: 720 } }), p = await c.newPage(), cdp = await c.newCDPSession(p), err = [];
p.on('console', (m) => { if (m.type() === 'error') err.push(m.text().slice(0, 200)); }); p.on('pageerror', (e) => err.push(e.message));
await p.addInitScript(() => localStorage.setItem('last-car-down.settings.v1', JSON.stringify({ warned: true })));
await p.goto(`http://localhost:5410/?manual&seed=${seed}`); await p.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 120000 });
const mem = async (tag) => { await cdp.send('HeapProfiler.collectGarbage'); await p.waitForTimeout(300); await cdp.send('HeapProfiler.collectGarbage');
  console.log(tag.padEnd(10), JSON.stringify(await p.evaluate(() => ({ heapMB: +(performance.memory.usedJSHeapSize / 1e6).toFixed(0), ...window.__lcd.world.gl.info.memory, programs: window.__lcd.world.gl.info.programs.length, people: window.__lcd.world.people.size, feeding: window.__lcd.world.feeder.pending })))); };
await mem('title');
for (let r = 1; r <= +runs; r++) {
  await p.click(r === 1 ? '#ride' : '#again').catch(async () => { await p.evaluate(() => window.__lcd.game.ride()); });
  const e = await p.evaluate(async () => { const { game: g, world: w } = window.__lcd, S = () => g.director.sim;
    for (let i = 0; i < 60 * 60 * 8 && !S().ending; i++) { const s = S(); if (s.phase === 'open' && !s.actors.some((a) => a.plan.kind === 'human' && ['coming', 'inside'].includes(a.state)) && s.openFor > 1.6) g.press(); g.tick(1 / 60); w.draw(1 / 60); if (i % 30 === 0) await new Promise((r) => setTimeout(r, 0)); }
    for (let i = 0; i < 200; i++) { g.tick(1 / 60); w.draw(1 / 60); } return S().ending; });
  await p.waitForTimeout(2000); await mem(`run ${r} ${e}`);
  if (process.env.WHERE && r === 1) console.log('  held in geometry', JSON.stringify(await p.evaluate(() => { const seen = new Set(), by = {}; const add = (k, n) => (by[k] = +((by[k] ?? 0) + n / 1e6).toFixed(1));
    const walk = (root, k) => root.traverse((o) => { const g = o.geometry; if (!g || seen.has(g)) return; seen.add(g); for (const a of Object.values(g.attributes)) add(k, a.array.byteLength); if (g.index) add(k, g.index.array.byteLength); for (const l of Object.values(g.morphAttributes)) for (const a of l) add(k + ' morphs', a.array.byteLength); });
    const { world: w, cast } = window.__lcd; walk(w.scene, 'scene'); for (const [, m] of cast.models ?? []) m.then?.((x) => walk(x.scene, 'models')); return by; })));
}
console.log('errors', err.length, err.slice(0, 5)); await b.close();
