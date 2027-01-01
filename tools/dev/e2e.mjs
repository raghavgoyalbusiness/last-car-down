// A whole visit the way a player makes it, with real input only: node tools/dev/e2e.mjs [seed] [base=http://localhost:5410]   PHONE=1 for a touch phone
// Fresh profile -> content warning -> settings (changed, then checked after a reload) -> ride -> a whole run in real time, closing with
// Space, the in-world CLOSE button or the thumb button, looking round with the mouse or a drag, a pause and a trip to another tab on
// the way -> the result -> share, save, ride again -> leave the car. Game state is only read, to decide like a careful player;
// every action is a click, key or touch. Prints each step, frame times by phase, memory and every console error
import fs from 'node:fs';
import { chromium } from 'playwright-core';
const [seed = '', base = 'http://localhost:5410'] = process.argv.slice(2), PHONE = !!process.env.PHONE, out = process.env.OUT;
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--enable-precise-memory-info'] });
const ctx = await b.newContext({ ...(PHONE ? { viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { viewport: { width: 1600, height: 900 } }), acceptDownloads: true });
const p = await ctx.newPage(), err = [], log = (...a) => console.log(new Date().toISOString().slice(14, 19), ...a);
p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) err.push(m.text().slice(0, 240)); }); p.on('pageerror', (e) => err.push('PAGEERROR ' + e.message.slice(0, 240)));
const vis = (id) => p.evaluate((id) => { const e = document.getElementById(id); return !!e && !e.classList.contains('off') && getComputedStyle(e).visibility !== 'hidden' && getComputedStyle(e).display !== 'none'; }, id);
const tap = async (sel) => { if (PHONE) await p.tap(sel); else await p.click(sel); };
const shot = async (n) => { if (out) { fs.mkdirSync(out, { recursive: true }); await p.screenshot({ path: `${out}/${PHONE ? 'phone-' : ''}${n}.png` }); } };
const S = () => p.evaluate(() => { const s = window.__lcd?.game?.director.sim; if (!s) return null; const g = window.__lcd.game; return { mode: g.mode, phase: s.phase, t: s.t, index: s.index, openFor: s.openFor, ending: s.ending, saved: s.saved, floor: s.floor,
  actors: s.actors.map((a) => ({ kind: a.plan.kind, state: a.state, dist: a.dist, tell: a.plan.tell, subtlety: a.plan.subtlety, start: a.plan.start, speed: a.plan.speed })) }; });
const check = (c, msg) => { if (!c) { err.push('CHECK FAILED: ' + msg); log('  FAIL', msg); } else log('  ok', msg); };

// 1. a first visit: nothing stored
await p.goto(`${base}/${seed ? '?seed=' + seed : ''}`, { waitUntil: 'domcontentloaded', timeout: 240000 }); await p.waitForFunction(() => document.documentElement.dataset.ready === '1' || document.getElementById('boot')?.textContent === 'FAILED TO LOAD' || !!document.getElementById('fault'), null, { timeout: 400000 });
check(await vis('warn'), 'content warning shown on a first visit'); await shot('01-warning');
await tap('#warn-opts'); check(await vis('settings'), 'settings open from the warning');
// settings by keyboard and pointer, the way a player changes them
await p.focus('#s-volume'); for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowLeft'); await tap('#s-flash'); await p.selectOption('#s-quality', '2');
await tap('#s-done'); check(await vis('warn'), 'Done goes back to the warning'); await tap('#warn-ok'); check(await vis('card'), 'title after the warning'); await shot('02-title');
const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('last-car-down.settings.v1') ?? '{}')); check(saved.warned && saved.reducedFlashing && saved.quality === 2 && saved.volume < .8, `settings stored (${JSON.stringify(saved)})`);
// reload: no warning again, settings kept, then back to Auto quality
await p.reload({ waitUntil: 'domcontentloaded', timeout: 240000 }); await p.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 400000 }); check(await vis('card') && !(await vis('warn')), 'no warning on a second visit');
await tap('#opts'); check(await p.$eval('#s-flash', (e) => e.checked) && (await p.$eval('#s-quality', (e) => e.value)) === '2', 'settings survive a reload'); await p.selectOption('#s-quality', 'auto'); await tap('#s-done');

// 2. ride, in real time
const frames = await p.evaluateHandle(() => { const f = { by: {}, slow: [], longest: {}, last: 0, on: true }; const loop = (now) => { if (f.last) { const s = window.__lcd.game.director.sim, k = window.__lcd.game.mode === 'playing' ? s.phase : window.__lcd.game.mode, d = now - f.last; (f.by[k] ??= []).push(d); if (d > 25) f.slow.push(`${k}${s.index + 1}@${s.t.toFixed(2)}:${d.toFixed(0)}`); f.run = k === f.prev ? (f.run ?? 0) + d : d; f.prev = k; if (k === 'ding' || k === 'descend') f.longest[k] = Math.max(f.longest[k] ?? 0, f.run); } f.last = now; if (f.on) requestAnimationFrame(loop); }; requestAnimationFrame(loop); return f; });
const heap0 = await p.evaluate(() => performance.memory?.usedJSHeapSize ?? 0);
// NET=<KB/s>: from here on the connection is that slow, so the rest of the game streams in late
if (process.env.NET) { const cdp = await ctx.newCDPSession(p); await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 120, downloadThroughput: +process.env.NET * 1024, uploadThroughput: 128 * 1024 }); log('  connection slowed to', process.env.NET, 'KB/s'); }
await tap('#ride'); await p.waitForTimeout(500); check((await S()).mode === 'playing', 'Ride starts the run');
const READ = { neck: [6, 3], jaw: [6, 2.5], joints: [6, 3], stutter: [6, 3.5], headlock: [5.5, 3], eyes: [3, 2.5], shadow: [4, 2.5], still: [3.5, 2.5], monitor: [7, 6] };
const decide = (s) => { if (s.phase !== 'open') return false; if (s.actors.some((a) => a.kind === 'human' && ['coming', 'inside'].includes(a.state))) return false;
  const safe = s.actors.filter((a) => a.state === 'safe'); if (safe.length) return s.openFor >= Math.max(...safe.map((a) => (a.start + .6) / a.speed)) + .45;
  const f = s.actors.find((a) => a.state === 'coming'); if (f?.tell) { const [e, l] = READ[f.tell]; return f.dist <= e + (l - e) * f.subtlety - .3; } if (f) return f.dist < 5.5; return s.openFor > 1.5; };
let presses = 0, lastIndex = -1, paused = false, tabbed = false, looked = false, t0 = Date.now(), how = ['space', 'button', 'space'];
const closeNow = async () => {
  const w = how[presses++ % how.length];
  if (PHONE) { const bb = await p.locator('#thumb').boundingBox(); await p.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2); return 'thumb'; }
  if (w === 'button') { const at = await p.evaluate(() => { const { world: wd } = window.__lcd, v = new (wd.cam.position.constructor)(1.03, 1.2, .22).project(wd.cam); return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight }; }); await p.mouse.click(at.x, at.y); return 'in-world button'; }
  await p.keyboard.press('Space'); return 'Space';
};
while (Date.now() - t0 < 9 * 60 * 1000) {
  const s = await S(); if (!s) break; if (s.ending) break;
  if (s.index !== lastIndex && s.phase === 'open') { lastIndex = s.index; log(`stop ${s.index + 1} floor ${s.floor}: ${s.actors.map((a) => a.kind + (a.tell ? '/' + a.tell : '')).join(' + ') || 'empty'}`); if (s.index === 1) await shot('03-stop2'); }
  // once, mid-run: look at the monitor and back (mouse, or a drag on a phone)
  if (!looked && s.index === 2 && s.phase === 'open' && s.openFor > .3) { looked = true;
    if (PHONE) { const cdp = await ctx.newCDPSession(p), tp = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }); await tp('touchStart', 400, 200); for (let i = 1; i <= 8; i++) { await tp('touchMove', 400 - i * 30, 200); await p.waitForTimeout(16); } await tp('touchEnd'); }
    else { await p.mouse.move(1560, 250, { steps: 8 }); await p.waitForTimeout(500); await shot('04-look'); await p.mouse.move(800, 450, { steps: 8 }); }
    log('  looked at the monitor'); }
  // once: pause with Esc (or the pause button), open settings from the pause, resume
  if (!paused && s.index === 3 && s.phase === 'descend' && s.t > .5) { paused = true;
    if (PHONE) await tap('#hold'); else await p.keyboard.press('Escape'); await p.waitForTimeout(300); check(await vis('pause'), 'pause panel'); await shot('05-paused');
    const a = (await S()).t; await p.waitForTimeout(1200); check(Math.abs((await S()).t - a) < .01, 'nothing moves while paused');
    await tap('#p-opts'); check(await vis('settings'), 'settings from the pause'); await tap('#s-done'); check(await vis('pause'), 'Done goes back to the pause'); await tap('#resume'); await p.waitForTimeout(300); check((await S()).mode === 'playing', 'resume'); }
  // once: leave for another tab, come back
  // (headless Chrome keeps every page visible when another tab comes forward, so the page is told what a real tab switch tells it)
  if (!tabbed && s.index === 5 && s.phase === 'descend' && s.t > .3) { tabbed = true;
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
    await p.waitForTimeout(1200); const m = (await S()).mode; check(m === 'paused', `hiding the tab pauses the run (${m})`);
    await p.evaluate(() => { delete document.hidden; delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); }); await p.waitForTimeout(300);
    check(await vis('pause'), 'the pause panel is there on return'); await tap('#resume');
    await p.evaluate(() => window.dispatchEvent(new Event('blur'))); await p.waitForTimeout(300); check((await S()).mode === 'paused', 'the window losing focus pauses too'); await tap('#resume'); }
  if (decide(s)) { const w = await closeNow(); log(`  closed with ${w} at ${s.openFor.toFixed(2)} s open`); await p.waitForTimeout(350); }
  await p.waitForTimeout(40);
}
const end = await S(); log('ending', end?.ending, 'saved', end?.saved, 'in', ((Date.now() - t0) / 1000).toFixed(0), 's');
await p.waitForTimeout(2500); check(await vis('result'), 'result screen'); await shot('06-result');
const title = await p.$eval('#r-title', (e) => e.textContent), stats = await p.$$eval('#result .stat b, #r-saved, #r-left, #r-fast, #r-seed', (es) => es.map((e) => e.textContent)); log('  result:', title, JSON.stringify(stats));
check((await p.$eval('#shot', (e) => e.naturalWidth)) === 1200, 'share card image is 1200 wide');
await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
await tap('#share'); await p.waitForTimeout(600); const shareText = await p.$eval('#share', (e) => e.textContent); log('  share button after a click:', shareText);
const dl = p.waitForEvent('download', { timeout: 5000 }).catch(() => null); await tap('#save'); const d = await dl; check(!!d, `Save image downloads ${d ? d.suggestedFilename() : ''}`);
await tap('#again'); await p.waitForTimeout(800); const again = await S(); check(again.mode === 'playing' && !again.ending && again.index <= 0, 'Ride again starts a fresh run');
await p.waitForTimeout(4000); if (PHONE) await tap('#hold'); else await p.keyboard.press('Escape'); await p.waitForTimeout(300); await tap('#quit'); await p.waitForTimeout(500); check(await vis('card'), 'Leave this car goes to the title');
await tap('#newcar'); await p.waitForTimeout(300); const car = await p.$eval('#car', (e) => e.textContent); log('  other car:', car);
const f = await p.evaluate((h) => { h.on = false; const o = {}; for (const [k, a] of Object.entries(h.by)) { const s = [...a].sort((x, y) => x - y), q = (v) => +s[Math.min(s.length - 1, Math.floor(s.length * v))].toFixed(1); o[k] = { n: a.length, median: q(.5), p99: q(.99), worst: q(1), over25: a.filter((x) => x > 25).length }; } return o; }, frames);
const mem = await p.evaluate(() => ({ heapMB: +((performance.memory?.usedJSHeapSize ?? 0) / 1e6).toFixed(0), gl: window.__lcd.world.gl.info.memory, programs: window.__lcd.world.gl.info.programs.length, quality: window.__lcd.world.quality }));
console.log('frames by phase', JSON.stringify(f)); console.log('slow frames', await p.evaluate((h) => h.slow.join(' '), frames)); console.log('longest descent and bell wait, ms', await p.evaluate((h) => JSON.stringify(h.longest), frames)); console.log('memory', JSON.stringify(mem), 'heap at start', (heap0 / 1e6).toFixed(0), 'MB');
console.log('errors', err.length, [...new Set(err)].slice(0, 10)); await b.close();
