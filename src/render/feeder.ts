import * as THREE from 'three';

/**
 * Hands big pictures to the GPU a slice at a time. three uploads a texture whole the first time it is drawn, and through Chrome's
 * command buffer a 2048 px one costs 20 to 65 ms of one frame, so a new person or corridor arriving behind the shut doors used to
 * drop frames. Here each picture gets its own GL texture, its storage allocated once and its pixels sent in slices of a few hundred
 * kilobytes, as many slices per frame as fit the budget; three draws it through an ExternalTexture that points at the result.
 */
interface Job { ext: THREE.ExternalTexture; begin(): void; step(): number; done(): boolean; finish(): void; begun?: boolean }
/** bytes per call, and per frame. Chrome passes texture data to the GPU process through a transfer buffer of a few megabytes: calls
 *  that fit go through at once, and the one that overflows it waits for the GPU process to drain it, which mid-game means waiting
 *  out whatever frame it is still drawing (up to tens of milliseconds). So each frame sends well under that */
const SLICE = 256 * 1024, FRAME = 768 * 1024;

export class Feeder {
  private jobs: Job[] = []; private gl: WebGL2RenderingContext; private utils: THREE.WebGLUtils; private anisoExt: EXT_texture_filter_anisotropic | null; private maxAniso: number;
  private waiting = new WeakSet<THREE.Texture>();
  /** largest picture sent, in pixels on a side: bigger compressed ones lose their top mip levels (phones get 1024) */
  maxSize = Infinity;
  constructor(private r: THREE.WebGLRenderer) {
    this.gl = r.getContext() as WebGL2RenderingContext; this.utils = new THREE.WebGLUtils(this.gl, r.extensions);
    this.anisoExt = this.gl.getExtension('EXT_texture_filter_anisotropic'); this.maxAniso = r.capabilities.getMaxAnisotropy();
  }
  /** pictures not yet fully on the GPU */
  get pending() { return this.jobs.length; }
  /** is this one (as returned by texture() or layers()) still on its way */
  busy(t: THREE.Texture) { return this.waiting.has(t); }

  /** take over the upload of a texture three would have sent whole; draw with what this returns instead. Nothing touches the GPU
   *  until pump() reaches it: a model can arrive in the middle of an encounter */
  texture(t: THREE.Texture): THREE.Texture {
    const gl = this.gl, img = t.image as { width: number; height: number } | undefined;
    if ((t as THREE.CompressedTexture).isCompressedTexture) {
      let mips = (t as THREE.CompressedTexture).mipmaps as { data: Uint8Array; width: number; height: number }[]; if (!mips?.length) return t;
      while (mips.length > 1 && Math.max(mips[0]!.width, mips[0]!.height) > this.maxSize) mips = mips.slice(1);
      const fmt = this.utils.convert(t.format, t.colorSpace) as number; let tex: WebGLTexture, lv = 0, row = 0;
      return this.queue(t, (ext) => { tex = this.make(t, mips.length > 1); gl.texStorage2D(gl.TEXTURE_2D, mips.length, fmt, mips[0]!.width, mips[0]!.height); ext.sourceTexture = tex; }, () => {
        const m = mips[lv]!, rows = Math.ceil(m.height / 4), per = m.data.byteLength / rows, n = Math.max(1, Math.floor(SLICE / per)), end = Math.min(rows, row + n);
        this.bind(tex); gl.compressedTexSubImage2D(gl.TEXTURE_2D, lv, 0, row * 4, m.width, Math.min(m.height, end * 4) - row * 4, fmt, m.data.subarray(row * per, end * per));
        const sent = (end - row) * per; row = end; if (row >= rows) { lv++; row = 0; } return sent;
      }, () => lv >= mips.length, () => { (t as THREE.CompressedTexture).mipmaps = []; });
    }
    // decoded pictures (ImageBitmaps from WebP): rows of the top level, then mipmaps made on the GPU. A flipped one goes the usual way
    if (!img || !img.width || t.flipY || (typeof ImageBitmap !== 'undefined' && !(t.image instanceof ImageBitmap))) return t;
    const w = img.width, h = img.height, levels = t.generateMipmaps ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1, srgb = t.colorSpace === THREE.SRGBColorSpace;
    let tex: WebGLTexture, row = 0;
    return this.queue(t, (ext) => { tex = this.make(t, levels > 1); gl.texStorage2D(gl.TEXTURE_2D, levels, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, w, h); ext.sourceTexture = tex; }, () => {
      const n = Math.max(1, Math.floor(SLICE / (w * 4))), end = Math.min(h, row + n);
      this.bind(tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, row); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, row, w, end - row, gl.RGBA, gl.UNSIGNED_BYTE, t.image as ImageBitmap); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      const sent = (end - row) * w * 4; row = end; if (row >= h && levels > 1) gl.generateMipmap(gl.TEXTURE_2D); return sent;
    }, () => row >= h, () => { (t.image as ImageBitmap).close?.(); });
  }

  /** a stack of RGBA float layers, read in a shader with texelFetch (the faces' blend shapes) */
  layers(data: Float32Array, w: number, h: number, depth: number): THREE.Texture {
    const gl = this.gl, ext = new THREE.ExternalTexture(null); let tex: WebGLTexture, z = 0, row = 0;
    const job: Job = { ext, begin: () => {
      tex = gl.createTexture()!; this.r.state.bindTexture(gl.TEXTURE_2D_ARRAY, tex); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA32F, w, h, depth);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D_ARRAY, k, v);
      ext.sourceTexture = tex; ext.addEventListener('dispose', () => gl.deleteTexture(tex));
    }, step: () => {
      const n = Math.max(1, Math.floor(SLICE / (w * 16))), end = Math.min(h, row + n);
      // three leaves its own unpack settings behind (a flipped canvas texture sets FLIP_Y), and 3D uploads refuse those
      this.r.state.bindTexture(gl.TEXTURE_2D_ARRAY, tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, row, z, w, end - row, 1, gl.RGBA, gl.FLOAT, data, (z * w * h + row * w) * 4);
      const sent = (end - row) * w * 16; row = end; if (row >= h) { z++; row = 0; } return sent;
    }, done: () => z >= depth, finish: () => {} };
    this.jobs.push(job); this.waiting.add(ext); return ext;
  }

  /** send slices, oldest picture first, until about `bytes` have gone this frame or `ms` have passed. Returns pictures still waiting */
  pump(bytes = FRAME, ms = 3) {
    const t0 = performance.now(); let sent = 0;
    while (this.jobs.length && sent < bytes && performance.now() - t0 < ms) {
      // a new texture's storage gets a frame of its own: allocating a 2048 px one is work for the GPU process too
      const j = this.jobs[0]!; if (!j.begun) { if (sent > 0) break; j.begun = true; j.begin(); break; }
      sent += j.step(); if (j.done()) { j.finish(); this.jobs.shift(); this.waiting.delete(j.ext); }
    }
    return this.jobs.length;
  }
  /** everything now: behind the loading screen */
  flush() { while (this.pump(Infinity, Infinity)); }

  private bind(tex: WebGLTexture) { this.r.state.bindTexture(this.gl.TEXTURE_2D, tex); }
  /** a GL texture with the sampling the original asked for */
  private make(t: THREE.Texture, mips: boolean) {
    const gl = this.gl, tex = gl.createTexture()!; this.bind(tex);
    const GL: Record<number, number> = { [THREE.RepeatWrapping]: gl.REPEAT, [THREE.ClampToEdgeWrapping]: gl.CLAMP_TO_EDGE, [THREE.MirroredRepeatWrapping]: gl.MIRRORED_REPEAT,
      [THREE.NearestFilter]: gl.NEAREST, [THREE.NearestMipmapNearestFilter]: gl.NEAREST_MIPMAP_NEAREST, [THREE.NearestMipmapLinearFilter]: gl.NEAREST_MIPMAP_LINEAR,
      [THREE.LinearFilter]: gl.LINEAR, [THREE.LinearMipmapNearestFilter]: gl.LINEAR_MIPMAP_NEAREST, [THREE.LinearMipmapLinearFilter]: gl.LINEAR_MIPMAP_LINEAR }, cv = (p: number) => GL[p]!;
    const min = mips ? t.minFilter : t.minFilter === THREE.NearestFilter || t.minFilter === THREE.NearestMipmapNearestFilter || t.minFilter === THREE.NearestMipmapLinearFilter ? THREE.NearestFilter : THREE.LinearFilter;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, cv(min)); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, cv(t.magFilter));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, cv(t.wrapS)); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, cv(t.wrapT));
    if (this.anisoExt && t.anisotropy > 1 && mips) gl.texParameterf(gl.TEXTURE_2D, this.anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(t.anisotropy, this.maxAniso));
    return tex;
  }
  private queue(t: THREE.Texture, begin: (ext: THREE.ExternalTexture) => void, step: () => number, done: () => boolean, finish: () => void) {
    // the stand-in keeps the original's sampling transform and uv channel, so materials read it exactly as before
    const ext = new THREE.ExternalTexture(null); ext.name = t.name; ext.channel = t.channel; ext.offset.copy(t.offset); ext.repeat.copy(t.repeat); ext.center.copy(t.center); ext.rotation = t.rotation;
    ext.matrixAutoUpdate = t.matrixAutoUpdate; ext.matrix.copy(t.matrix); ext.colorSpace = t.colorSpace; ext.flipY = false;
    ext.addEventListener('dispose', () => { if (ext.sourceTexture) this.gl.deleteTexture(ext.sourceTexture as WebGLTexture); });
    this.jobs.push({ ext, begin: () => begin(ext), step, done, finish }); this.waiting.add(ext); return ext;
  }
}
