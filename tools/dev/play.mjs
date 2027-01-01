// plays whole runs in a real browser through the real button path, faster than real time.
// node tools/dev/play.mjs <policy> <seed> [outdir]   policy: careful | idle | mash | look | leaveone
// PHONE=1: a 844x390 touch phone, and shots are of the whole page (thumb button and captions included), not just the canvas
import { chromium } from 'playwright-core'; import fs from 'node:fs';
const [policy = 'careful', seed = '1', out] = process.argv.slice(2), W = +(process.env.W ?? 1280), H = +(process.env.H ?? 720), want = new Set((process.env.SHOTS ?? '').split(',').filter(Boolean)); if (out) fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const PHONE = !!process.env.PHONE, p = await (await b.newContext(PHONE ? { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: W, height: H }, deviceScaleFactor: 1 })).newPage(), err = []; p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) err.push(m.type() + ': ' + m.text().slice(0, 300)); }); p.on('pageerror', (e) => err.push('PAGEERROR ' + e.message.slice(0, 400))); p.on('requestfailed', (r) => err.push('REQFAIL ' + r.url()));
await p.addInitScript(() => localStorage.setItem('last-car-down.settings.v1', JSON.stringify({ warned: true }))); await p.goto(`${process.env.BASE ?? "http://localhost:5410"}/?manual&seed=${seed}`); await p.waitForFunction(() => { if (document.getElementById('boot')?.textContent === 'FAILED TO LOAD') throw new Error('page failed to load'); return document.documentElement.dataset.ready === '1'; }, null, { timeout: 45000 }); await (PHONE ? p.tap('#ride') : p.click('#ride'));
await p.exposeFunction('save', async (n, d) => { if (PHONE) await p.screenshot({ path: `${out}/${n}.png` }); else fs.writeFileSync(`${out}/${n}.png`, Buffer.from(d.split(',')[1], 'base64')); });
const r = await p.evaluate(async ({ policy, shots, only, near, PHONE }) => {
  const { game: g, world: w } = window.__lcd, S = () => g.director.sim, log = [], seen = new Set(), nap = () => new Promise((r) => setTimeout(r, 0)); let last = '', guard = 0, stuck = 0;
  const READ = { neck: [6, 3], jaw: [6, 2.5], joints: [6, 3], stutter: [6, 3.5], headlock: [5.5, 3], eyes: [3, 2.5], shadow: [4, 2.5], still: [3.5, 2.5], monitor: [7, 6] };   // keep in step with TELLS in src/sim/plan.ts
  const decide = (s) => {
    if (s.phase !== 'open' || policy === 'idle') return false; if (policy === 'mash') return s.openFor > .2;
    if (policy === 'leaveone' && s.index === 0) return s.openFor > 1; const human = s.actors.some((a) => a.plan.kind === 'human' && ['coming', 'inside'].includes(a.state)); if (human) return false;
    const safe = s.actors.filter((a) => a.state === 'safe'); if (safe.length) return s.openFor >= Math.max(...safe.map((a) => (a.plan.start + .6) / a.plan.speed)) + .35;
    const f = s.actors.find((a) => a.state === 'coming'); if (f?.plan.tell) { const [e, l] = READ[f.plan.tell]; return f.dist <= (near || e + (l - e) * f.plan.subtlety - .5); } if (f) return f.dist < (near ? 3.6 : 5.5); return s.openFor > 1.2;
  };
  const snap = async (n) => { if (!shots || seen.has(n) || (only.length && !only.includes(n))) return; seen.add(n); w.draw(1 / 60); w.draw(1 / 60); w.draw(1 / 60); await window.save(n, PHONE ? '' : w.gl.domElement.toDataURL('image/png')); };
  while (!S().ending && guard++ < 60 * 60 * 9) {
    const s = S(), before = s.time; if (policy === 'look') w.look.x = s.phase === 'open' && s.openFor < 1 ? 1 : 0; if (decide(s)) g.press(); g.tick(1 / 60); if (guard % 40 === 0) await nap(); if (s.time === before) { stuck++; await new Promise((r) => setTimeout(r, 15)); }
    const k = s.stop?.kind, a = s.actors[0], tag = s.phase + s.index; if (tag !== last) { last = tag; if (s.phase === 'open') log.push(`${s.index + 1}:${k}@${s.floor}`); }
    if (s.phase === 'open' && a) { const at = { human: 2.2, chase: 1.2, pair: 2.2, mixed: 1.4, mimic: 3, creature: near ? 4 : 5.6 }[k]; if (k === 'mimic') { if (a.dist < (near ? near + .15 : 6.2)) { await snap('mimic-' + a.plan.tell); if (a.plan.tell === 'monitor' && shots && !seen.has('monitor-crt')) { w.look.x = 1; w.look.y = .35; for (let j = 0; j < 70; j++) g.tick(1 / 60); await snap('monitor-crt'); w.look.x = 0; w.look.y = 0; } } } else if (a.dist < at) await snap(k); if (k === 'chase' && s.actors[1].dist < 7) await snap('chase-creature'); if (k === 'mixed' && a.dist < -.5) await snap('mixed-mimic'); }
    if (k === 'empty' && s.phase === 'open' && s.openFor > .8) await snap('empty'); if (s.phase === 'closing' && s.t > .45) await snap('closing-' + k);
    if (s.phase === 'descend' && s.t > 1.4) for (const n of [1, 3, 6, 9, 12]) if (s.saved === n) await snap('aboard-' + n); if (s.phase === 'descend' && s.saved >= 6) { if (s.t > 1 && s.t < 1.9 && !seen.has('aboard-look')) w.look.x = 1; else if (s.t >= 1.9) { await snap('aboard-look'); w.look.x = 0; } }
    if (s.phase === 'caught') for (const x of [3.4, 4.6, 6]) if (s.t > x) await snap('caught-' + x); if (s.phase === 'lobby' && s.t > 2) await snap('lobby');
  }
  const s = S(); for (let i = 0; i < 30; i++) g.tick(1 / 60); w.draw(1 / 60); return { ending: s.ending, saved: s.saved, abandoned: s.abandoned, fastest: +s.fastest.toFixed(2), time: +s.time.toFixed(1), waited: stuck, monitor: s.sawMonitor, card: document.getElementById('r-title').textContent + ' / ' + document.getElementById('r-line').textContent, stops: log.join(' ') };
}, { policy, shots: !!out, only: [...want], near: +(process.env.NEAR ?? 0), PHONE });
if (out) await p.screenshot({ path: `${out}/card.png` }); console.log(policy, JSON.stringify(r)); console.log('errors', err.length, [...new Set(err)].slice(0, 6)); await b.close();
