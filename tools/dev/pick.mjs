// list visible meshes whose bounds sit in a world box: node tools/dev/pick.mjs "query" x0,y0,z0,x1,y1,z1
import { chromium } from 'playwright-core';
const [q, box] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const p = await b.newPage({ viewport: { width: 768, height: 576 } });
await p.addInitScript(() => localStorage.setItem('last-car-down.settings.v1', JSON.stringify({ warned: true }))); await p.goto('http://localhost:5410/?' + q); await p.waitForFunction(() => document.documentElement.dataset.ready === '1', null, { timeout: 60000 });
console.log(await p.evaluate((bx) => {
  const w = window.__lcd.world, out = []; let B = null;
  w.scene.traverse((o) => { if (!o.isMesh) return; let v = true; for (let a = o; a; a = a.parent) if (!a.visible) v = false; if (!v) return; const g = o.geometry; if (!g.boundingBox) g.computeBoundingBox(); B = g.boundingBox.clone().applyMatrix4(o.matrixWorld);
    const c = B.getCenter(B.min.clone()), s = B.getSize(B.min.clone()); if (c.x >= bx[0] && c.y >= bx[1] && c.z >= bx[2] && c.x <= bx[3] && c.y <= bx[4] && c.z <= bx[5]) out.push(`${o.name} [${o.material.name}|${o.material.type}|side ${o.material.side}|layers ${o.layers.mask}|tr ${o.material.transparent}|dw ${o.material.depthWrite}|dt ${o.material.depthTest}|ro ${o.renderOrder}|fc ${o.frustumCulled}] c=${c.toArray().map((x) => x.toFixed(2))} s=${s.toArray().map((x) => x.toFixed(2))}`); });
  return out.join('\n');
}, box.split(',').map(Number)));
await b.close();
