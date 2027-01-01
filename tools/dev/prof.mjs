// what the main thread is doing in slow frames: node tools/dev/prof.mjs [seconds=40] [seed=11]
// NET=<KB/s> slows the connection (after the title has loaded). Plays live with the careful policy under the CPU profiler, then for every frame over 40 ms lists the functions that ate it (self time)
import { chromium } from 'playwright-core';
const [secs = '40', seed = '11'] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
const c = await b.newContext({ viewport: { width: 1920, height: 1080 } }), p = await c.newPage();
await p.addInitScript(() => localStorage.setItem('last-car-down.settings.v1', JSON.stringify({ warned: true })));
await p.goto(`http://localhost:5410/?seed=${seed}${process.env.Q ? '&' + process.env.Q : ''}`); await p.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 90000 });
const cdp = await c.newCDPSession(p); if (process.env.NET) { await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 80, downloadThroughput: +process.env.NET * 1024, uploadThroughput: 256 * 1024 }); }
await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 250 }); await cdp.send('Profiler.start');
await p.evaluate((m) => (window.__min = m), +(process.env.MIN ?? 40)); await p.click('#ride');
const slow = await p.evaluate((ms) => new Promise((done) => {
  // a 6 ms busy mark at a known performance.now(), to line the profile's clock up with the page's
  const mark = function __lcdMark() { const t = performance.now(); while (performance.now() - t < 6); return t; }; const m0 = mark();
  const { game: g } = window.__lcd, out = []; let last = performance.now(); const end = last + ms;
  const f = (now) => { const s = g.director.sim, d = now - last; if (d > (window.__min ?? 40)) out.push({ a: last, b: now, tag: `${s.phase}${s.index + 1}@${s.t.toFixed(2)}`, d: +d.toFixed(0) }); last = now;
    if (s.phase === 'open') { const hum = s.actors.some((a) => a.plan.kind === 'human' && ['coming', 'inside'].includes(a.state)), foe = s.actors.find((a) => a.plan.kind !== 'human' && a.state === 'coming'); if (!hum && (!foe || foe.dist < 5 || s.actors.some((a) => a.state === 'safe'))) g.press(); }
    if (now < end) requestAnimationFrame(f); else done({ m0, out }); };
  requestAnimationFrame(f);
}), +secs * 1000);
const { profile } = await cdp.send('Profiler.stop'); await b.close();
const byId = new Map(profile.nodes.map((n) => [n.id, n])); let t = profile.startTime; const times = profile.timeDeltas.map((d) => (t += d));
const name = (n) => `${n.callFrame.functionName || '(anon)'} ${n.callFrame.url.split('/').pop().split('?')[0]}:${n.callFrame.lineNumber + 1}`;
// find the mark: the first run of samples in __lcdMark
const mi = profile.samples.findIndex((id) => byId.get(id).callFrame.functionName === '__lcdMark'); const off = times[mi] / 1000 - slow.m0;
for (const s of slow.out) {
  const tally = new Map(); let n = 0; profile.samples.forEach((id, i) => { const ms = times[i] / 1000 - off; if (ms < s.a || ms > s.b) return; n++; const k = name(byId.get(id)); tally.set(k, (tally.get(k) ?? 0) + 1); });
  const top = [...tally].sort((x, y) => y[1] - x[1]).slice(0, 6).map(([k, v]) => `${k} ${(v * .25).toFixed(0)}ms`);
  console.log(`${s.tag} ${s.d}ms (${(n * .25).toFixed(0)}ms sampled): ${top.join(' | ')}`);
}
