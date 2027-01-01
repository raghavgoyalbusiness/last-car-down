// counts footfalls (foot plants the sound follows) per walker in a fast scripted run: steps per second and stride, by gait
import { chromium } from 'playwright-core';
const seed = process.argv[2] ?? '7';
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const p = await b.newPage({ viewport: { width: 640, height: 360 } }); const err = []; p.on('pageerror', (e) => err.push(e.message));
await p.addInitScript(() => localStorage.setItem('last-car-down.settings.v1', JSON.stringify({ warned: true }))); await p.goto(`http://localhost:5410/?manual&seed=${seed}`); await p.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 45000 }); await p.click('#ride');
const r = await p.evaluate(async () => {
  const { game: g } = window.__lcd, S = () => g.director.sim, rec = {}; const orig = g.sound.frame.bind(g.sound);
  g.sound.frame = (dt, sim, ears, walkers, riders) => { for (const w of walkers) { if (w.a.state !== 'coming') continue; const k = `${sim.index + 1}:${w.a.id}`, o = (rec[k] ??= { gait: w.role?.gait ?? '?', kind: w.a.plan.kind, tell: w.a.plan.tell ?? '', speed: w.a.plan.speed, n: 0, t: 0, d0: w.a.dist, d1: w.a.dist, unseen: !!w.role?.skin.unseen }); o.n += w.plants.length; o.t += dt; o.d1 = w.a.dist; } return orig(dt, sim, ears, walkers, riders); };
  for (let i = 0; i < 60 * 200 && !S().ending; i++) { const s = S(); if (s.phase === 'open') { const hum = s.actors.some((a) => a.plan.kind === 'human' && ['coming', 'inside'].includes(a.state)), foe = s.actors.find((a) => a.plan.kind !== 'human' && a.state === 'coming'); if (!hum && (!foe || foe.dist < 2.5 || s.actors.some((a) => a.state === 'safe'))) g.press(); } g.tick(1 / 60); if (i % 60 === 0) await new Promise((r) => setTimeout(r, 0)); }
  return Object.entries(rec).filter(([, o]) => o.t > 1).map(([k, o]) => `${k.padEnd(6)} ${o.kind.padEnd(8)} ${o.gait.padEnd(9)} ${o.tell.padEnd(8)} ${o.speed.toFixed(1)} m/s · ${(o.n / o.t).toFixed(2)} steps/s · stride ${((o.d0 - o.d1) / Math.max(1, o.n)).toFixed(2)} m${o.unseen ? ' (heard off the beat)' : ''}`);
});
console.log(r.join('\n')); console.log('errors', err.length ? err : 'none'); await b.close();
