// screenshots of every menu, and a finished result card: node tools/dev/menus.mjs <outdir> [policy=careful|leaveone|idle] [seed=7]   PHONE=1 for a phone
// warning -> title -> settings -> riding -> paused -> (run stepped to its end, drawing every frame) -> result, plus the share card as a PNG
import fs from 'node:fs';
import { chromium } from 'playwright-core';
const [out, policy = 'careful', seed = '7'] = process.argv.slice(2), PHONE = !!process.env.PHONE; fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const ctx = await b.newContext(PHONE ? { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1600, height: 900 } });
const p = await ctx.newPage(), err = []; p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) err.push(m.text().slice(0, 300)); }); p.on('pageerror', (e) => err.push('PAGEERROR ' + e.message));
const tag = PHONE ? 'phone-' : '', shot = (n) => p.screenshot({ path: `${out}/${tag}${n}.png` }), press = (sel) => (PHONE ? p.tap(sel) : p.click(sel));
await p.goto(`http://localhost:5410/?seed=${seed}`); await p.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 90000 });
await p.waitForTimeout(900); await shot('warning'); await press('#warn-ok'); await p.waitForTimeout(800); await shot('title');
await press('#opts'); await p.waitForTimeout(700); await shot('settings'); await press('#s-done'); await p.waitForTimeout(500);
await press('#ride'); await p.waitForTimeout(4500); await shot('riding');
if (PHONE) await press('#hold'); else await p.keyboard.press('Escape'); await p.waitForTimeout(700); await shot('paused'); await press('#resume'); await p.waitForTimeout(400);
if (process.env.FRAMES) await p.evaluate(() => (window.__frames = []));
const r = await p.evaluate(async (policy) => {
  const { game: g, world: w } = window.__lcd, S = () => g.director.sim; w.gl.setAnimationLoop(null);
  for (let i = 0; i < 60 * 60 * 8 && !S().ending; i++) {
    // a careful player: waits for everyone to be inside, then closes a beat later; shuts on a fake once it is close enough to read
    const s = S(); if (s.phase === 'open' && policy === 'leaveone' && s.index === 0 && s.openFor > 1) g.press(); else if (s.phase === 'open' && (policy === 'careful' || policy === 'leaveone')) { const hum = s.actors.some((a) => a.plan.kind === 'human' && ['coming', 'inside'].includes(a.state)), safe = s.actors.filter((a) => a.state === 'safe'), foe = s.actors.find((a) => a.plan.kind !== 'human' && a.state === 'coming');
      if (!hum && (safe.length ? s.openFor >= Math.max(...safe.map((a) => (a.plan.start + .6) / a.plan.speed)) + .35 : !foe ? s.openFor > 1.2 : foe.dist < 4.5)) g.press(); }
    g.tick(1 / 60); if (s.phase === 'caught' || s.phase === 'lobby') { w.draw(1 / 60); g.capture();
      if (window.__frames && s.phase === 'caught' && s.t >= (window.__next ??= 3)) { window.__next += .5; let att = null; w.scene.traverse((o) => { if (o.userData?.caught) att = o; });
        const P = [...g.director.who.values()].find((q) => q.root === att), V = w.cam.position.constructor, hb = P?.bones?.Bip01_Head, hp = hb && hb.getWorldPosition(new V()), ndc = hp && hp.clone().project(w.cam);
        window.__frames.push({ t: +s.t.toFixed(2), img: w.gl.domElement.toDataURL('image/jpeg', .8), att: att && { y: +att.position.y.toFixed(2), ry: +att.rotation.y.toFixed(2), warp: P?.warp, frozen: P?.frozen, head: hp && [hp.x, hp.y, hp.z].map((v) => +v.toFixed(2)), ndc: ndc && [ndc.x, ndc.y, ndc.z].map((v) => +v.toFixed(2)) } }); } } if (i % 40 === 0 || s.phase === 'ding') await new Promise((r) => setTimeout(r, 0));
  }
  for (let i = 0; i < 60 * 8; i++) { g.tick(1 / 60); w.draw(1 / 60); g.capture(); if (i % 20 === 0) await new Promise((r) => setTimeout(r, 0)); }
  return { ending: S().ending, saved: S().saved, card: g.card.toDataURL('image/png'), raw: g.shot?.toDataURL('image/png'), k: g.shot?.dataset.k };
}, policy);
if (process.env.FRAMES) for (const f of await p.evaluate(() => window.__frames)) { fs.writeFileSync(`${out}/${tag}f-${f.t}.jpg`, Buffer.from(f.img.split(',')[1], 'base64')); console.log(f.t, JSON.stringify(f.att)); }
fs.writeFileSync(`${out}/${tag}card-${r.ending}.png`, Buffer.from(r.card.split(',')[1], 'base64')); if (r.raw) fs.writeFileSync(`${out}/${tag}shot-${r.ending}-${r.k}.png`, Buffer.from(r.raw.split(',')[1], 'base64'));
await p.waitForTimeout(1600); await shot(`result-${r.ending}`);
console.log(policy, seed, r.ending, r.saved, 'errors', err.length, [...new Set(err)].slice(0, 5)); await b.close();
