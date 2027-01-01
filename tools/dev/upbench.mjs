// what a texture upload really costs in this browser, whole or in slices: node tools/dev/upbench.mjs
// times the main thread for each call, then gl.finish() for the GPU process's share. Compressed (the GPU's own format), raw RGBA8, and ImageBitmap
import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome 2.app/Contents/MacOS/Google Chrome', headless: true, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const p = await (await b.newContext({ viewport: { width: 800, height: 600 } })).newPage(); await p.setContent('<!doctype html><body></body>');
console.log(JSON.stringify(await p.evaluate(async () => {
  const c = document.createElement('canvas'), gl = c.getContext('webgl2'), etc = gl.getExtension('WEBGL_compressed_texture_etc'), s3 = gl.getExtension('WEBGL_compressed_texture_s3tc'), out = {}, N = 2048;
  const time = (f) => { const t = performance.now(); f(); const m = performance.now() - t; gl.finish(); return [+m.toFixed(1), +(performance.now() - t).toFixed(1)]; };
  const run = (name, fmt, bpb, slices) => { // bytes per 4x4 block
    const data = new Uint8Array((N / 4) * (N / 4) * bpb); crypto.getRandomValues(data.subarray(0, 65536)); const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    const alloc = time(() => gl.texStorage2D(gl.TEXTURE_2D, 1, fmt, N, N)); const rows = N / 4, per = rows / slices, calls = [];
    const all = time(() => { for (let i = 0; i < slices; i++) { const t = performance.now(); gl.compressedTexSubImage2D(gl.TEXTURE_2D, 0, 0, i * per * 4, N, per * 4, fmt, data.subarray(i * per * (N / 4) * bpb, (i + 1) * per * (N / 4) * bpb)); calls.push(+(performance.now() - t).toFixed(1)); } });
    out[`${name} x${slices}`] = { alloc, all, calls: calls.slice(0, 6) }; gl.deleteTexture(tex);
  };
  for (const s of [1, 8, 32]) { if (etc) run('ETC2 RGBA 2048', etc.COMPRESSED_RGBA8_ETC2_EAC, 16, s); if (s3) run('BC3 2048', s3.COMPRESSED_RGBA_S3TC_DXT5_EXT, 16, s); }
  for (const s of [1, 8, 32]) { const data = new Uint8Array(N * N * 4), tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); const alloc = time(() => gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, N, N)); const per = N / s, calls = [];
    const all = time(() => { for (let i = 0; i < s; i++) { const t = performance.now(); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, i * per, N, per, gl.RGBA, gl.UNSIGNED_BYTE, data, i * per * N * 4); calls.push(+(performance.now() - t).toFixed(1)); } });
    out[`raw RGBA8 2048 x${s}`] = { alloc, all, calls: calls.slice(0, 6) }; gl.deleteTexture(tex); }
  const cv = new OffscreenCanvas(N, N), cx = cv.getContext('2d'); cx.fillStyle = '#884422'; cx.fillRect(0, 0, N, N); const bmp = await createImageBitmap(await cv.convertToBlob({ type: 'image/webp' }));
  for (const s of [1, 8]) { const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, N, N); const per = N / s, calls = [];
    const all = time(() => { for (let i = 0; i < s; i++) { const t = performance.now(); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, i * per); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, i * per, N, per, gl.RGBA, gl.UNSIGNED_BYTE, bmp); calls.push(+(performance.now() - t).toFixed(1)); } gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); });
    out[`ImageBitmap 2048 x${s}`] = { all, calls: calls.slice(0, 6) }; gl.deleteTexture(tex); }
  return out;
}), null, 1));
await b.close();
