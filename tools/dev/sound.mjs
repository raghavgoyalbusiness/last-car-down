// live sound check in a real (muted) browser: plays real time with the careful policy, taps the game's own master mix,
// logs level and events, and saves the mix as webm.   node tools/dev/sound.mjs <seed> <seconds> <outdir>
import { chromium } from 'playwright-core'; import fs from 'node:fs';
const [seed = '7', secs = '60', out = '.', policy = 'careful'] = process.argv.slice(2); fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } }), err = [];
p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) err.push(m.type() + ': ' + m.text().slice(0, 300)); }); p.on('pageerror', (e) => err.push('PAGEERROR ' + e.message.slice(0, 400))); p.on('requestfailed', (r) => err.push('REQFAIL ' + r.url()));
await p.addInitScript(() => localStorage.setItem('last-car-down.settings.v1', JSON.stringify({ warned: true }))); await p.goto(`http://localhost:5410/?seed=${seed}`); await p.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 45000 });
await p.click('#ride'); await p.exposeFunction('saveMix', (d) => fs.writeFileSync(`${out}/mix.webm`, Buffer.from(d, 'base64')));
const r = await p.evaluate(async ({ ms, policy }) => {
  const { game: g } = window.__lcd, A = g.audio; for (let i = 0; i < 100 && !A.ready; i++) await new Promise((r) => setTimeout(r, 50));
  if (!A.ready) return { fail: 'audio never became ready', state: A.ctx?.state };
  const ctx = A.ctx, master = A.mix, an = ctx.createAnalyser(); an.fftSize = 2048; master.connect(an);
  const dst = ctx.createMediaStreamDestination(); master.connect(dst); const rec = new MediaRecorder(dst.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 128000 }), chunks = []; rec.ondataavailable = (e) => chunks.push(e.data); rec.start(1000);
  const lv = [], ev = [], caps = [], buf = new Float32Array(2048), t0 = ctx.currentTime; let last = '';
  new MutationObserver((m) => m.forEach((x) => x.addedNodes.forEach((n) => caps.push([+(ctx.currentTime - t0).toFixed(2), n.textContent])))).observe(document.getElementById('captions'), { childList: true });
  const READ = { neck: [6, 3], jaw: [6, 2.5], joints: [6, 3], stutter: [6, 3.5], headlock: [5.5, 3], eyes: [3, 2.5], shadow: [4, 2.5], still: [3.5, 2.5], monitor: [7, 6] };
  const decide = (s) => { if (s.phase !== 'open' || policy === 'idle') return false; const human = s.actors.some((a) => a.plan.kind === 'human' && ['coming', 'inside'].includes(a.state)); if (human) return false;
    const safe = s.actors.filter((a) => a.state === 'safe'); if (safe.length) return s.openFor >= Math.max(...safe.map((a) => (a.plan.start + .6) / a.plan.speed)) + .35;
    const f = s.actors.find((a) => a.state === 'coming'); if (f?.plan.tell) { const [e, l] = READ[f.plan.tell]; return f.dist <= e + (l - e) * f.plan.subtlety - .5; } if (f) return f.dist < 5.5; return s.openFor > 1.2; };
  await new Promise((done) => { const end = performance.now() + ms; const f = () => { const s = g.director.sim, k = `${s.phase}${s.index}`; an.getFloatTimeDomainData(buf); let q = 0, pk = 0; for (const v of buf) { q += v * v; pk = Math.max(pk, Math.abs(v)); }
    lv.push([+(ctx.currentTime - t0).toFixed(2), +Math.sqrt(q / buf.length).toFixed(4), +pk.toFixed(3)]); if (k !== last) { last = k; ev.push([+(ctx.currentTime - t0).toFixed(2), s.phase, s.index + 1, s.stop?.kind, s.stop?.corridor, s.stop?.hush ? 'hush' : '', s.stop?.scare ? 'scare' : '']); }
    if (decide(s)) g.press(); if (performance.now() < end && (!s.ending || performance.now() < (window.__endAt ??= performance.now() + 1500))) requestAnimationFrame(f); else done(); }; requestAnimationFrame(f); });
  rec.stop(); await new Promise((r) => (rec.onstop = r)); const blob = new Blob(chunks, { type: 'audio/webm' }), ab = await blob.arrayBuffer(); let s = ''; const u = new Uint8Array(ab); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); await window.saveMix(btoa(s));
  return { state: ctx.state, lv, ev, caps, sr: ctx.sampleRate, saved: g.director.sim.saved, ending: g.director.sim.ending };
}, { ms: +secs * 1000, policy });
fs.writeFileSync(`${out}/sound.json`, JSON.stringify(r)); console.log(r.fail ?? `ctx ${r.state} · ${r.lv?.length} level samples · ${r.ev?.length} phase changes · ${r.caps?.length} captions · saved ${r.saved} · ending ${r.ending}`); console.log('errors:', err.length ? err.join('\n') : 'none'); await b.close();
