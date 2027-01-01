// what the security camera sees, full size, for checking: node tools/dev/feed.mjs out.png "still&..."
import { chromium } from 'playwright-core';
const [out, q] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const p = await b.newPage({ viewport: { width: 768, height: 576 } }); p.on('pageerror', (e) => console.log('pageerror', e.message));
await p.addInitScript(() => localStorage.setItem('last-car-down.settings.v1', JSON.stringify({ warned: true }))); await p.goto('http://localhost:5410/?' + q); await p.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 });
await p.evaluate((pos) => { const w = window.__lcd.world; if (pos) { w.feedCam.position.set(...pos.slice(0, 3)); w.feedCam.lookAt(pos[3], pos[4], pos[5]); w.feedCam.fov = pos[6] ?? w.feedCam.fov; } w.gl.toneMapping = 6; w.gl.toneMappingExposure = 3; w.feedCam.aspect = 4 / 3; w.feedCam.updateProjectionMatrix(); if (pos && pos[7]) w.scene.traverse((o) => { if (o.name === 'corr_plaster2') o.visible = false; }); w.gl.setRenderTarget(null); w.gl.render(w.scene, w.feedCam); }, process.env.FEED ? process.env.FEED.split(',').map(Number) : null);
await p.screenshot({ path: out }); await b.close();
