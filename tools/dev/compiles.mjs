// every shader program compiled after the start card, and every slow render, over a whole careful run with a draw each frame (manual stepping)
// node tools/dev/compiles.mjs [seed=11] [query]     prints: when (phase + stop), which camera, into what, how long, and the new programs' names
import { chromium } from 'playwright-core';
const seed = process.argv[2] ?? '11', extra = process.argv[3] ?? '';
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } }), err = []; p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) err.push(m.text().slice(0, 200)); }); p.on('pageerror', (e) => err.push('PAGEERROR ' + e.message));
await p.addInitScript(() => localStorage.setItem('last-car-down.settings.v1', JSON.stringify({ warned: true }))); await p.goto(`http://localhost:5410/?manual&seed=${seed}&${extra}`); await p.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 90000 }); await p.click('#ride');
if (process.env.KEYS) await p.evaluate(() => (window.__keys = 1));
const r = await p.evaluate(async () => {
  const { game: g, world: w } = window.__lcd, gl = w.gl, S = () => g.director.sim, out = [], r0 = gl.render.bind(gl), start = gl.info.programs.length;
  const READ = { neck: [6, 3], jaw: [6, 2.5], joints: [6, 3], stutter: [6, 3.5], headlock: [5.5, 3], eyes: [3, 2.5], shadow: [4, 2.5], still: [3.5, 2.5], monitor: [7, 6] };
  const decide = (s) => { if (s.phase !== 'open') return false; const human = s.actors.some((a) => a.plan.kind === 'human' && ['coming', 'inside'].includes(a.state)); if (human) return false;
    const safe = s.actors.filter((a) => a.state === 'safe'); if (safe.length) return s.openFor >= Math.max(...safe.map((a) => (a.plan.start + .6) / a.plan.speed)) + .35;
    const f = s.actors.find((a) => a.state === 'coming'); if (f?.plan.tell) { const [e, l] = READ[f.plan.tell]; return f.dist <= e + (l - e) * f.plan.subtlety - .5; } if (f) return f.dist < 5.5; return s.openFor > 1.2; };
  const camName = (c) => c === w.cam ? 'main' : c === w.feedCam ? 'feed' : c.isOrthographicCamera ? 'ortho' : c.isCubeCamera || c.type === 'CubeCamera' ? 'cube' : 'persp';
  gl.render = (s, c) => { const n0 = gl.info.programs.length, t0 = performance.now(), rt = gl.getRenderTarget(); r0(s, c);
    const n1 = gl.info.programs.length; if (n1 > n0) { gl.getContext().finish(); const dt = performance.now() - t0, sim = S();
      out.push(`${sim.phase}${sim.index + 1} t=${sim.t.toFixed(2)} ${camName(c)} -> ${rt ? (rt.texture.type === 1016 ? 'half' : 'u8') + rt.width + 'x' + rt.height : 'canvas'} ${dt.toFixed(0)}ms +${n1 - n0}: ${gl.info.programs.slice(n0).map((x) => x.name || ('[' + x.cacheKey.replace(/,+/g, ',').slice(0, 160) + ']')).join(', ').slice(0, 600)}`); } };
  let slow = 0, worst = 0, frames = 0; const slowAt = {};
  for (let i = 0; i < 60 * 60 * 7 && !S().ending; i++) { const s = S(); if (decide(s)) g.press(); const t0 = performance.now(); g.tick(1 / 60); w.draw(1 / 60); if (i % 20 === 0) { gl.getContext().finish(); } const dt = performance.now() - t0; frames++; if (dt > 50) { slow++; const k = s.phase + (s.index + 1); slowAt[k] = (slowAt[k] ?? 0) + 1; } worst = Math.max(worst, dt); if (i % 30 === 0) await new Promise((r) => setTimeout(r, 0)); }
  out.push(...gl.info.programs.slice(start).map((x) => 'PLAY ' + (x.name || '') + ' ' + x.cacheKey.split(',').slice(-2).join(',')));
  if (window.__keys) out.push(...gl.info.programs.filter((x) => x.name === 'hair').map((x) => (gl.info.programs.indexOf(x) >= start ? 'HNEW ' : 'Hold ') + x.cacheKey.replace(/false/g, 'f').replace(/true/g, 'T')));
  if (window.__keys) out.push(...gl.info.programs.filter((x) => !x.name && x.cacheKey.startsWith('depth')).map((x, i) => (gl.info.programs.indexOf(x) >= start ? 'NEW ' : 'old ') + x.cacheKey));
  return { slowAt, compiled: gl.info.programs.length - start, before: start, slow, worst: +worst.toFixed(0), frames, ending: S().ending, saved: S().saved, out };
});
console.log(`programs at the card ${r.before}, compiled during play ${r.compiled}; frames ${r.frames}, over 50 ms ${r.slow}, worst ${r.worst} ms; ${r.ending} ${r.saved}`);
for (const l of r.out) console.log('  ', l); console.log('slow frames by phase', JSON.stringify(r.slowAt)); console.log('errors', err.length, [...new Set(err)].slice(0, 5)); await b.close();
