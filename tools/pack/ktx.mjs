// Converts the textures that compress well to KTX2 (Basis ETC1S), which stays compressed on the GPU: a 2048 px picture costs 2.8 to 5.6 MB of video
// memory instead of 22 MB, and uploads in a millisecond instead of tens.   node tools/pack/ktx.mjs [name-filter]
// The WebP masters live in assets-src/webp/ (moved there the first time a file is converted); the .ktx2 goes to public/assets/ in its place.
// What converts, and how:
//   colour  sRGB pictures (skin, clothes, hair with its alpha, the plaster and tile colour): ETC1S, perceptual
//   normal  plain tangent-space normal maps: X goes in RGB and Y in alpha, so each gets its own ETC1S slice; the shader reads .ra and rebuilds Z
// What stays WebP: anything that packs unrelated values into R, G and B (masks, the corridor normal+roughness maps, the repainted corridor layers,
// lightmaps, detail noise). ETC1S shares one brightness pattern across R, G and B in each 4x4 block, so packed channels would bleed into each other,
// and UASTC, which keeps them apart, is four to six times the download.
import { execFileSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const ROOT = path.resolve(import.meta.dirname, '../..'), PUB = `${ROOT}/public/assets`, SRC = `${ROOT}/assets-src/webp`;
export const RULES = [
  { re: /^people\/.+_(head|body)_color\.webp$/, kind: 'colour', q: 255, flip: false },
  { re: /^people\/.+_hair\.webp$/, kind: 'colour', q: 220, flip: false },
  { re: /^people\/.+_(head|body)_normal\.webp$/, kind: 'normal', q: 230, flip: false },
  { re: /^tex\/(plaster|tilebed)_c\.webp$/, kind: 'colour', q: 220, flip: true },   // loaded with flipY, which compressed textures cannot do on the GPU
];

if (isMainThread) {
  const only = process.argv[2] ?? '', jobs = [];
  for (const d of ['people', 'tex']) {
    const names = new Set([...fs.readdirSync(`${PUB}/${d}`), ...(fs.existsSync(`${SRC}/${d}`) ? fs.readdirSync(`${SRC}/${d}`) : [])]);
    for (const f of names) { const rel = `${d}/${f}`, rule = RULES.find((r) => r.re.test(rel)); if (!rule || (only && !rel.includes(only))) continue;
      if (fs.existsSync(`${PUB}/${rel}`)) { fs.mkdirSync(path.dirname(`${SRC}/${rel}`), { recursive: true }); fs.renameSync(`${PUB}/${rel}`, `${SRC}/${rel}`); }   // a fresh build: it becomes the master
      jobs.push({ rel, ...rule, re: undefined }); }
  }
  const n = Math.min(jobs.length, Math.max(1, os.cpus().length - 2)); let next = 0, before = 0, after = 0, done = 0; const t0 = Date.now();
  console.log(`${jobs.length} textures on ${n} threads`);
  await Promise.all(Array.from({ length: n }, () => new Promise((res, rej) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { ROOT, PUB, SRC } });
    const feed = () => { if (next < jobs.length) w.postMessage(jobs[next++]); else { w.terminate(); res(); } };
    w.on('message', (m) => { before += m.a; after += m.b; done++; console.log(`${String(done).padStart(3)}/${jobs.length} ${m.rel.padEnd(40)} ${(m.a / 1024 | 0).toString().padStart(5)}K -> ${(m.b / 1024 | 0).toString().padStart(5)}K ${m.s.toFixed(0)} s`); feed(); });
    w.on('error', rej); feed();
  })));
  console.log(`total ${(before / 1e6).toFixed(1)} MB webp -> ${(after / 1e6).toFixed(1)} MB ktx2 in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
} else {
  const { encodeToKTX2 } = await import('ktx2-encoder'); const { ROOT, PUB, SRC } = workerData, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ktx-'));
  parentPort.on('message', async (j) => {
    const t = Date.now(), src = `${SRC}/${j.rel}`, raw = `${tmp}/img.raw`;
    execFileSync(`${ROOT}/tools/.venv/bin/python`, ['-I', `${ROOT}/tools/pack/rgba.py`, src, raw, '0', j.kind === 'normal' ? 'xxxy' : '']);
    const b = fs.readFileSync(raw), img = { width: b.readUInt32LE(0), height: b.readUInt32LE(4), data: new Uint8Array(b.buffer, b.byteOffset + 8, b.length - 8) };
    const out = await encodeToKTX2(new Uint8Array(1), { isUASTC: false, qualityLevel: j.q, compressionLevel: 3, generateMipmap: true, isYFlip: j.flip,
      isSetKTX2SRGBTransferFunc: j.kind === 'colour', isPerceptual: j.kind === 'colour', isNormalMap: j.kind === 'normal', imageDecoder: async () => img });
    const dst = `${PUB}/${j.rel.replace(/\.webp$/, '.ktx2')}`; fs.writeFileSync(dst, out);
    parentPort.postMessage({ rel: j.rel, a: fs.statSync(src).size, b: out.length, s: (Date.now() - t) / 1000 });
  });
}
