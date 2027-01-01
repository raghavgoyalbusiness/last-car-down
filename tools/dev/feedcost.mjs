// times each CCTV feed render and counts the shader programs it compiles (manual stepping, seed 11)
import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } }); await p.addInitScript(() => localStorage.setItem('last-car-down.settings.v1', JSON.stringify({ warned: true }))); await p.goto('http://localhost:5410/?manual&seed=11'); await p.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 45000 }); await p.click('#ride');
console.log((await p.evaluate(async () => {
  const { game: g, world: w } = window.__lcd, gl = w.gl, out = [], r0 = gl.render.bind(gl);
  gl.render = (s, c) => { const n0 = gl.info.programs.length, t0 = performance.now(); r0(s, c); gl.getContext().finish(); const dt = performance.now() - t0, n1 = gl.info.programs.length; if ((n1 > n0 && dt > 15) || dt > 20) out.push(`${g.director.sim.phase}${g.director.sim.index + 1} ${c === w.feedCam ? 'FEED' : c === w.cam ? 'MAIN' : c.type + '/' + (c.name || '?')} ${dt.toFixed(1)}ms +${n1 - n0}: ${gl.info.programs.slice(n0).map((q) => q.name + '|' + q.cacheKey.split(',').filter((x, i) => [0, 1].includes(i)).join('/').slice(0, 60)).join(' ; ')} clip=${gl.clippingPlanes.length} rt=${gl.getRenderTarget()?.texture?.name ?? !!gl.getRenderTarget()}`); };
  for (let i = 0; i < 60 * 60; i++) { g.tick(1 / 60); w.draw(1 / 60); if (i % 30 === 0) await new Promise((r) => setTimeout(r, 0)); }
  return out.slice(0, 40);
})).join('\n')); await b.close();
