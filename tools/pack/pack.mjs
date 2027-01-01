// Compresses every model for shipping. The uncompressed originals the Blender scripts write live in assets-src/glb/ (moved there the first
// time this runs); the packed files go to public/assets/ in their place.   node tools/pack/pack.mjs [name-filter]
// Rules: UVs stay float everywhere (shaders read uv/uv1 directly and lightmaps are applied in code, so gltfpack's texture-transform trick would
// break them); the cab keeps float positions (code reads the CLOSE button's vertices in metres); animations keep constant tracks (clips are
// retargeted by rotation, so a dropped track would leave that bone in the wrong person's rest pose).
import { execFileSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path';
import os from 'node:os'; import { NodeIO } from '@gltf-transform/core'; import { ALL_EXTENSIONS, KHRTextureBasisu } from '@gltf-transform/extensions'; import { encodeToKTX2 } from 'ktx2-encoder';
const ROOT = path.resolve(import.meta.dirname, '../..'), PUB = `${ROOT}/public/assets`, SRC = `${ROOT}/assets-src/glb`, only = process.argv[2] ?? '';
const files = []; for (const d of ['env', 'people']) for (const f of fs.readdirSync(`${PUB}/${d}`)) if (f.endsWith('.glb')) files.push(`${d}/${f}`);
const isPacked = (p) => { const b = fs.readFileSync(p), n = b.readUInt32LE(12); return b.subarray(20, 20 + n).toString().includes('EXT_meshopt_compression'); };
const flags = (rel) => {
  const base = ['-cc', '-kn', '-km', '-ke', '-vtf', '-kv'];   // -kv: shaders use uv sets the glTF materials don't reference
  if (rel === 'env/kit.glb') return [...base, '-vpf'];
  if (rel === 'people/motions.glb') return ['-cc', '-kn', '-ac', '-ar', '14', '-af', '30'];
  return base;
};
/** prop pictures: 512 px is plenty for a chair seen from three metres in the dark. Colour becomes KTX2 (ETC1S); the normal and the packed
 *  occlusion/roughness/metal maps stay WebP, since ETC1S would bleed their channels into each other (see ktx.mjs) */
async function props(doc, tmp) {
  const colour = new Set(doc.getRoot().listMaterials().map((m) => m.getBaseColorTexture()).filter(Boolean)); let basisu = null;
  for (const t of doc.getRoot().listTextures()) {
    const img = t.getImage(); if (!img) continue; const inp = path.join(tmp, 'tex.bin'), out = path.join(tmp, 'tex.out'); fs.writeFileSync(inp, img);
    if (colour.has(t)) {
      execFileSync(`${ROOT}/tools/.venv/bin/python`, ['-I', `${ROOT}/tools/pack/shrink.py`, inp, out, '512', 'raw']); const b = fs.readFileSync(out);
      const raw = { width: b.readUInt32LE(0), height: b.readUInt32LE(4), data: new Uint8Array(b.buffer, b.byteOffset + 8, b.length - 8) };
      const k = await encodeToKTX2(new Uint8Array(1), { isUASTC: false, qualityLevel: 200, compressionLevel: 3, generateMipmap: true, isSetKTX2SRGBTransferFunc: true, isPerceptual: true, imageDecoder: async () => raw });
      t.setImage(k).setMimeType('image/ktx2'); t.setURI(t.getURI().replace(/\.[a-z0-9]+$/i, '.ktx2')); basisu ??= doc.createExtension(KHRTextureBasisu).setRequired(true);
    } else { execFileSync(`${ROOT}/tools/.venv/bin/python`, ['-I', `${ROOT}/tools/pack/shrink.py`, inp, out, '512', 'webp', '88']); t.setImage(fs.readFileSync(out)).setMimeType('image/webp'); }
  }
}
let before = 0, after = 0;
for (const rel of files) {
  if (only && !rel.includes(only)) continue;
  const out = `${PUB}/${rel}`, src = `${SRC}/${rel}`;
  if (!isPacked(out)) { fs.mkdirSync(path.dirname(src), { recursive: true }); fs.copyFileSync(out, src); }   // a fresh build from Blender: it becomes the new original
  if (!fs.existsSync(src)) { console.log('skip', rel, '(packed, no original)'); continue; }
  const t0 = Date.now(); let input = src;
  // paint chips are shaded from world position, so their first UV set is dead weight (0.9 MB a corridor once packed); -kv would keep it
  if (rel.startsWith('env/dress_')) {
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), doc = await io.read(src), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pack-'));
    for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) if (p.getMaterial()?.getName() === 'chips') p.setAttribute('TEXCOORD_0', null);
    await props(doc, tmp); input = path.join(tmp, 'in.glb'); await io.write(input, doc);
  }
  execFileSync(process.execPath, [`${ROOT}/node_modules/gltfpack/cli.js`, '-i', input, '-o', out, ...flags(rel)], { stdio: ['ignore', 'ignore', 'inherit'] });
  const a = fs.statSync(src).size, b = fs.statSync(out).size; before += a; after += b;
  console.log(rel.padEnd(32), (a / 1e6).toFixed(2).padStart(6), 'MB ->', (b / 1e6).toFixed(2).padStart(5), 'MB', `${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
console.log('total', (before / 1e6).toFixed(1), 'MB ->', (after / 1e6).toFixed(1), 'MB');
