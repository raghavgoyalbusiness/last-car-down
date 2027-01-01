import * as THREE from 'three';
import { Feeder } from './feeder';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { BloomEffect, EffectComposer, EffectPass, RenderPass, SMAAEffect, SMAAPreset, ToneMappingEffect, ToneMappingMode } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { light, surface, type Kind, type SurfaceOpts } from './surfaces';
import { Character, type LightData } from './character';
import { FilmEffect, HazeEffect, PlaneMirror } from './post';
import * as label from './labels';

/** the cab, one corridor, their lights and instruments. Knows nothing about the rules. */
export type World = Awaited<ReturnType<typeof createWorld>>;
type LightSet = 'corr' | 'cab' | 'none';
export const LAMP = 12.5, TUBE = 3.4, WINDOW = 16;
export type Variant = 'residential' | 'laundry' | 'flooded' | 'burned';
/** uVar per corridor (burned, water level, tiles) and how thick the air is */
const LOOK: Record<Variant, { v: [number, number, number, number]; haze: number }> = {
  residential: { v: [0, 0, 0, 0], haze: .038 }, laundry: { v: [0, 0, 1, 0], haze: .032 }, flooded: { v: [0, .055, 0, 0], haze: .05 }, burned: { v: [1, 0, 0, 0], haze: .056 },
};
const rad = THREE.MathUtils.degToRad;

export async function createWorld(canvas: HTMLCanvasElement, manager: THREE.LoadingManager, opt: { mpx?: number; maxTex?: number } = {}) {
  const gl = new THREE.WebGLRenderer({ canvas, antialias: false, stencil: false, depth: false, powerPreference: 'high-performance' });
  const feeder = new Feeder(gl); if (opt.maxTex) feeder.maxSize = opt.maxTex;
  gl.outputColorSpace = THREE.SRGBColorSpace; gl.toneMapping = THREE.NoToneMapping; gl.shadowMap.enabled = true; gl.shadowMap.type = THREE.PCFShadowMap; gl.setClearColor(0x000000, 1); gl.info.autoReset = false;
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(60, 16 / 9, .05, 40); cam.position.set(0, 1.62, 1.45);
  // geometry is unpacked on two worker threads: on the main one, a person's took a visible bite out of the first frames of a descent
  MeshoptDecoder.useWorkers(2);
  const tl = new THREE.TextureLoader(manager), gltf = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder), aniso = Math.min(8, gl.capabilities.getMaxAnisotropy());
  // KTX2 pictures are turned into whatever compressed format this GPU reads (ETC2, ASTC, BC) on worker threads, and stay compressed in video memory
  // two transcoding threads, not four: on a phone's few fast cores four starved the main thread whenever a person arrived
  const kl = new KTX2Loader(manager).setTranscoderPath('basis/').setWorkerLimit(2).detectSupport(gl); gltf.setKTX2Loader(kl);
  const compressed = async (u: string, srgb: boolean) => { const t = await kl.loadAsync('assets/' + u); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = aniso; return t; };
  const bl = new THREE.ImageBitmapLoader(manager); bl.setOptions({ imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  /** for pictures that arrive while the game is running: decoded off the main thread, and the decoded copy is let go once it is on the GPU */
  const streamed = async (u: string, srgb = false) => { if (u.endsWith('.ktx2')) return compressed(u, srgb); let img = await bl.loadAsync('assets/' + u);
    // over the size cap (a phone), halved off the main thread until it fits: the corridors' 2048 px lightmaps become 1024
    while (opt.maxTex && Math.max(img.width, img.height) > opt.maxTex) { const s = await createImageBitmap(img, { resizeWidth: img.width >> 1, resizeHeight: img.height >> 1, resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); img.close(); img = s; }
    const t = new THREE.Texture(img); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.flipY = false; t.anisotropy = aniso; t.needsUpdate = true; t.onUpdate = () => { img.close(); t.onUpdate = null; }; return t; };
  /** flip applies to WebP only: a compressed picture cannot be flipped on upload, so the KTX2 files are stored the right way up already */
  const texture = async (u: string, srgb = false, wrap = true, flip = true) => { const ktx = u.endsWith('.ktx2'), t = ktx ? await compressed(u, srgb) : await tl.loadAsync('assets/' + u); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.flipY = flip && !ktx; t.anisotropy = aniso; return t; };
  /** colour layers are KTX2; the ones repainted into packed values, and every normal+roughness map, stay WebP (see tools/pack/ktx.mjs) */
  const layer = async (n: string, colour: boolean) => { const [c, m] = await Promise.all([texture(`tex/${n}_c.${colour ? 'ktx2' : 'webp'}`, colour), texture(`tex/${n}_n.webp`)]); return [c, m] as const; };
  const data = (u: string) => texture(u, false, false, false);
  const first: Variant = 'residential';
  const [env, probes, detail, pores, layers, masks, lmA, lmB, dress0] = await Promise.all([
    gltf.loadAsync('assets/env/kit.glb'), fetch(`assets/env/light_${first}.json`).then((r) => r.json() as Promise<LightData>), texture('env/detail.webp'), texture('env/pores.webp'),
    Promise.all([layer('paint', false), layer('plaster', true), layer('tilebed', true), layer('lino', false), layer('steel', false), layer('rubber', false), layer('door', false)]),
    Promise.all(['wallL', 'wallR', 'floor', 'ceil'].map((n) => texture(`env/${n}_mask.webp`, false, false))), data(`env/lm_corr_${first}.webp`), data('env/lm_cab.webp'), gltf.loadAsync(`assets/env/dress_${first}.glb`)]);
  const [paint, plaster, bed, lino, steel, rubber, door] = layers, [mL, mR, mF, mC] = masks;
  for (const t of [lmA, lmB]) { t.channel = 1; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; }

  // -------------------------------------------------------------- lights
  const lampCol = new THREE.Color(1, .85, .66), tubeCol = new THREE.Color(.72, 1, .82), winCol = new THREE.Color(.52, .74, 1);
  const lamp = new THREE.SpotLight(lampCol, 1, 0, 1.06, .25, 2); lamp.position.copy(light.uLamp.value); lamp.target.position.set(0, 1.23, -.23); lamp.castShadow = true;
  lamp.shadow.mapSize.set(2048, 2048); lamp.shadow.camera.near = .35; lamp.shadow.camera.far = 16; lamp.shadow.radius = 3.2; lamp.shadow.bias = -.0012; lamp.shadow.normalBias = .012; scene.add(lamp, lamp.target); lamp.shadow.camera.layers.enableAll();
  // layer 1: only the eye sees it (things missing from the corridor camera); layer 2: only the corridor camera sees it
  cam.layers.enable(1);
  const pm = new THREE.PMREMGenerator(gl), blank = pm.fromScene(new THREE.Scene(), 0, .1, 10, { size: 256 }).texture;
  const envCorr = { value: 1 }, envCab = { value: 1 }, doorMix = { value: 1 };
  const boxA = { min: new THREE.Vector3(-1.05, 0, -17), max: new THREE.Vector3(1.05, 2.45, .02), pos: new THREE.Vector3(0, 1.3, -2.3) }, boxB = { min: new THREE.Vector3(-1.3, 0, .10), max: new THREE.Vector3(1.3, 2.36, 2.9), pos: new THREE.Vector3(0, 1.35, 1.5) };
  const lmU = { value: new THREE.Vector3(...probes.range.corr) };
  const floorMirror = new PlaneMirror(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -.002, 0)), doorMirror = new PlaneMirror(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, .102));

  // -------------------------------------------------------------- surfaces
  const mats: THREE.MeshStandardMaterial[][] = [[], []];
  const mk = (kind: Kind, set: LightSet, o: Partial<SurfaceOpts> = {}) => {
    const c = set === 'corr'; const m = surface({ kind, set, lm: set === 'none' ? undefined : c ? lmA : lmB, lmRange: set === 'none' ? undefined : c ? probes.range.corr : probes.range.cab, lmU: c ? lmU : undefined, env: blank, envScale: c ? envCorr : envCab, box: c ? boxA : boxB, ...o, tex: { detail, ...(o.tex ?? {}) } });
    mats[c ? 0 : 1]!.push(m); return m;
  };
  const W = { ac: paint[0], an: paint[1], bc: plaster[0], bn: plaster[1] };
  const sign = label.canvasTex(512, 410, label.stencil('27')); sign.flipY = true; sign.colorSpace = THREE.NoColorSpace;
  const simple: Record<string, [number, number, number]> = { trim: [0x1d1a16, .55, 0], brass: [0x6d5a34, .42, .8], enamel: [0xb4b09c, .4, 0], pipe: [0x77736a, .5, .25], plastic: [0x24221f, .5, 0], dark: [0x050505, .9, 0], plaster2: [0x6a675e, .95, 0], paper: [0xffffff, .9, 0],
    glass: [0x0b0d0d, .06, 0], cloth: [0x8c877c, .96, 0], cloth2: [0x37404f, .96, 0], cloth3: [0x6e372c, .96, 0], canvas: [0x38352c, .93, 0], board: [0x6b6656, .92, 0], charred: [0x080706, .8, 0], ash: [0x3a3734, .98, 0], lint: [0x5f5d59, .99, 0], wire: [0x45443f, .45, .6] };
  const forName = (n: string, set: LightSet, src: THREE.MeshStandardMaterial): THREE.Material => {
    switch (n) {
      case 'wallL': return mk('wall', set, { tex: W, mask: mL, sign: { tex: sign, rect: new THREE.Vector4(1.72, 1.34, .50, .40) } }); case 'wallR': return mk('wall', set, { tex: W, mask: mR });
      case 'ceil': return mk('ceil', set, { tex: W, mask: mC }); case 'floor': return mk('floor', set, { tex: { ac: lino[0], an: lino[1], bc: bed[0], bn: bed[1] }, mask: mF, refl: { tex: floorMirror.tex, mat: floorMirror.mat } });
      case 'steel': return mk('steel', set, { color: set === 'none' ? 0x9b9fa1 : 0xb4babd, roughness: .30, metalness: .95, tex: { ac: steel[0], an: steel[1] }, ...(set === 'none' ? { refl: { tex: doorMirror.tex, mat: doorMirror.mat, upright: true, mix: doorMix } } : {}) });
      case 'rubber': return mk('rubber', set, { tex: { an: rubber[1] } }); case 'door': return mk('door', set, { color: 0x3d3222, roughness: .48, tex: { ac: door[0], an: door[1] } });
      case 'chips': return mk('chips', set); case 'tube': case 'lamp': return new THREE.MeshBasicMaterial({ color: 0 });
    }
    const s = simple[n]; if (s) return mk('plain', set, { color: s[0], roughness: s[1], metalness: s[2] });
    if (n === 'trashbag') { src.roughnessMap = null; src.metalnessMap = null; src.metalness = 0; src.roughness = .46; src.normalScale.set(.55, .55); }
    return mk('prop', set, { base: src });
  };
  const cache = new Map<string, THREE.Material>(), node: Record<string, THREE.Object3D> = {}, tubeMats: THREE.MeshBasicMaterial[] = [], corridor: THREE.Object3D[] = [], small: THREE.Object3D[] = [];
  let floorMesh: THREE.Mesh | undefined;
  /** give every mesh of a loaded scene its game material; `shell` lists the corridor parts hidden while the doors are shut */
  const adopt = (root: THREE.Object3D, shell: THREE.Object3D[] | null) => { root.updateMatrixWorld(true); const drop: THREE.Mesh[] = []; root.traverse((o) => {
    if (o.name && !node[o.name]) node[o.name] = o; const m = o as THREE.Mesh; if (!m.isMesh) return;
    const src = m.material as THREE.MeshStandardMaterial, top = (() => { let p: THREE.Object3D = m; while (p.parent && p.parent !== root) p = p.parent; return p.name; })();
    // packed models put each mesh under a node that carries its dequantisation, so the name that says where it belongs may be an ancestor's
    const nm = (() => { for (let p: THREE.Object3D | null = m; p && p !== root; p = p.parent) if (/^(corr|dress|cab)/.test(p.name)) return p.name; return m.name; })();
    const set: LightSet = nm.startsWith('corr') || nm.startsWith('dress') ? 'corr' : nm.startsWith('cab') ? 'cab' : 'none', key = set + '/' + src.name; m.receiveShadow = set !== 'cab'; if (set === 'corr' && shell) shell.push(m);
    if (set === 'corr' && src.name === 'floor') floorMesh = m;
    if (['button', 'btnLabel', 'closePlate', 'floorDisplay', 'crt', 'digits', 'counterPlate'].includes(src.name)) return;
    if (!cache.has(key)) cache.set(key, forName(src.name, set, src)); m.material = cache.get(key)!;
    // every corridor's surfaces share the shader kinds the first one has: two-sided throughout, and nothing see-through (the one such
    // part, an extinguisher's gauge glass, is left out), so a corridor arriving mid-run never needs a shader of its own (a first draw
    // of a new one costs 30 to 140 ms on Metal, wherever it happens)
    if (set === 'corr') { const mm = m.material as THREE.Material; mm.side = THREE.DoubleSide; if (mm.transparent) drop.push(m); }
    if (src.name === 'paper') { const p = m.material as THREE.MeshStandardMaterial; p.color.set(0xa39a82); p.side = THREE.DoubleSide; }
    if (src.name === 'tube') tubeMats.push(m.material as THREE.MeshBasicMaterial);
    // the flats behind open doors catch the moonlight; the security camera, gain turned right up, sees them as a blank glare, so they are left off its picture
    if (src.name === 'plaster2') m.layers.set(1);
    if (['wallL', 'wallR', 'ceil', 'cloth', 'cloth2', 'cloth3', 'canvas', 'board', 'charred'].includes(src.name)) (m.material as THREE.Material).side = THREE.DoubleSide;
    m.castShadow = !['chips', 'paper', 'tube', 'lamp', 'floor', 'ceil', 'wallL', 'dark', 'rubber', 'ash', 'lint'].includes(src.name); if (set === 'corr' && ['chips', 'floor', 'paper', 'ash', 'lint'].includes(src.name)) small.push(m); if (top.startsWith('door')) m.receiveShadow = true;
  }); for (const m of drop) { m.removeFromParent(); const i = shell ? shell.indexOf(m) : -1; if (i >= 0) shell!.splice(i, 1); } };
  adopt(env.scene, corridor); scene.add(env.scene);
  // the laundry's steel is the one surface kind the first corridor lacks: made now, and a speck of it drawn in the rehearsal; the cached
  // material keeps its shader built for when the laundry comes
  if (!cache.has('corr/steel')) { const st = forName('steel', 'corr', new THREE.MeshStandardMaterial()); st.side = THREE.DoubleSide; cache.set('corr/steel', st); }
  const speck = (() => { const g = new THREE.PlaneGeometry(.004, .004); g.setAttribute('uv1', g.attributes.uv!.clone()); const m = new THREE.Mesh(g, cache.get('corr/steel')!); m.position.set(0, 1.4, -2.5); m.castShadow = true; m.receiveShadow = true; m.visible = false; scene.add(m); return m; })();
  // flood water: the floor's own shape and light-map texels, lifted to the water line
  const water = new THREE.Mesh(floorMesh!.geometry, mk('water', 'corr', { refl: { tex: floorMirror.tex, mat: floorMirror.mat } })); water.matrixAutoUpdate = false; water.matrix.copy(floorMesh!.matrixWorld); water.receiveShadow = true; water.visible = false; scene.add(water);

  // -------------------------------------------------------------- instruments
  const part = (n: string) => node[n] as THREE.Mesh, glow = (t: THREE.Texture, k: number) => new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color(k, k, k) });
  const button = node.btnClose!, capMat = glow(label.canvasTex(256, 256, label.closeCap), 1.5); part('btnLabel_btnLabel').visible = false; part('btnClose_button').material = capMat;
  { const g = part('btnClose_button').geometry, p = g.getAttribute('position'), uv = g.getAttribute('uv') as THREE.BufferAttribute; for (let i = 0; i < p.count; i++) uv.setXY(i, .5 + p.getX(i) / .108 + .055, .5 - p.getY(i) / .108 + .01); }
  const lit = (t: THREE.Texture, r = .8) => { const m = mk('plain', 'none', { roughness: r }); m.map = t; const f = m.onBeforeCompile; m.onBeforeCompile = (s, g) => { f(s, g); s.fragmentShader = s.fragmentShader.replace('vec3 col=diffuse*(.72+.5*d1.r)', 'vec3 col=texture2D(map,vMapUv).rgb*(.72+.5*d1.r)'); }; m.customProgramCacheKey = () => 'lit'; return m; };
  part('closePlate_closePlate').material = lit(label.canvasTex(512, 216, label.closePlate), .6); part('counterPlate_counterPlate').material = lit(label.canvasTex(384, 56, label.counterPlate), .6);
  const display = label.canvasTex(512, 180, label.floorText('▼30')), dispMat = glow(display, 2.1); part('floorDisplay_floorDisplay').material = dispMat;
  const wheelM = lit(label.canvasTex(128, 1280, label.digitWheel), .55); for (const i of [0, 1]) part(`wheel${i}_digits`).material = wheelM;
  // the security camera at the far end of the corridor, looking back past whoever is walking towards you. Layers 0 and 2: what is only
  // on layer 1 is there in person and not on the feed. 256 x 192 at 12 frames a second, and only while the doors are open
  const feedCam = new THREE.PerspectiveCamera(48, 4 / 3, .05, 30); feedCam.position.set(-.62, 2.25, -11.4); feedCam.lookAt(.12, .85, .2); feedCam.layers.set(0); feedCam.layers.enable(2); feedCam.updateMatrixWorld();
  const feed = new THREE.WebGLRenderTarget(256, 192, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
  let feedText = 'CAM 3 · 30F', feedSec = -1, feedAcc = 1; const stampTex = label.canvasTex(256, 192, label.stamp(feedText, '03:17:00'));
  const crt = new THREE.ShaderMaterial({ uniforms: { t: { value: 0 }, tFeed: { value: feed.texture }, tStamp: { value: stampTex }, uOn: { value: 0 } }, vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: `varying vec2 v; uniform float t,uOn; uniform sampler2D tFeed,tStamp;
    float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
    void main(){
      vec2 c=v*2.-1.; c*=1.+.07*dot(c,c); vec2 uv=c*.5+.5; float f=floor(t*12.), line=floor(uv.y*192.);
      uv.x+=(h(vec2(line,f))-.5)*.006+.004*sin(uv.y*9.+t*1.3)*step(.985,h(vec2(f,1.)));
      vec2 px=floor(uv*vec2(256.,192.)); float n=h(px+f*7.3), n2=h(vec2(px.y,f));
      float L=dot(texture2D(tFeed,vec2(uv.x,1.-uv.y)).rgb,vec3(.30,.59,.11))*7.;      // the screen's v runs downwards L=L/(1.+L); L=pow(L,.85);
      float live=L*(.90+.20*n)+n*.035+n2*.02;
      float stat=n*.55+n2*.25; float o=mix(stat*.55,live,uOn);
      o*=.88+.12*sin(uv.y*192.*6.2832); o+=smoothstep(.08,0.,abs(fract(uv.y+t*.13)-.5))*.05;
      float s=texture2D(tStamp,vec2(v.x,v.y)).a*uOn;
      vec2 e=smoothstep(vec2(0.),vec2(.035),uv)*smoothstep(vec2(0.),vec2(.035),1.-uv);
      gl_FragColor=vec4((vec3(.70,.92,.80)*o*1.5+vec3(1.25)*s)*e.x*e.y,1.); }` }); part('crt_crt').material = crt; part('crt_crt').layers.set(1);
  // what shows through the crack between the doors while the car moves: floors sliding up past
  const slit = new THREE.Mesh(new THREE.PlaneGeometry(.12, 2.1), new THREE.ShaderMaterial({ uniforms: { y: { value: 0 }, k: { value: 0 } }, vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'varying vec2 v; uniform float y,k; void main(){ float p=fract((v.y*2.1-y)/3.1); float b=smoothstep(.0,.05,p)*smoothstep(.60,.52,p); gl_FragColor=vec4(vec3(.30,.42,.36)*b*k,1.); }' })); slit.position.set(0, 1.05, .03); slit.visible = false; scene.add(slit);

  // -------------------------------------------------------------- live state, written by the director
  const state = { lamp: 1, tube: 1, window: 1, door: 1, press: 0, count: 0, slide: 0, moving: 0, shake: 0, jolt: 0 };
  const look = { x: 0, y: 0 }, cur = { x: 0, y: 0 };
  const apply = () => {
    light.uGroup.value[0]!.copy(lampCol).multiplyScalar(LAMP * state.lamp); light.uGroup.value[1]!.copy(tubeCol).multiplyScalar(TUBE * state.tube); light.uGroup.value[2]!.copy(winCol).multiplyScalar(WINDOW * state.window); lamp.intensity = LAMP * state.lamp;
    for (const m of tubeMats) m.color.copy(tubeCol).multiplyScalar(.02 + 9 * state.tube); (cache.get('cab/lamp') as THREE.MeshBasicMaterial | undefined)?.color.copy(lampCol).multiplyScalar(.01 + 9 * state.lamp); envCorr.value = .35 + .65 * state.tube; envCab.value = .04 + .96 * state.lamp;
    const x = .82 * state.door, j = state.jolt * .004; node.doorR!.position.set(x, 0, j); node.doorL!.position.set(-x, 0, -j * .6); button.position.z = buttonZ - .011 * state.press; capMat.color.setScalar(1.5 - .75 * state.press);
    [Math.floor(state.count / 10), state.count].forEach((d, i) => (node[`wheel${i}`]!.rotation.x = -(i ? d % 10 : (d % 10)) / 10 * Math.PI * 2 - Math.PI / 10));
    const closed = state.door < .002; for (const o of corridor) o.visible = !closed; now.dress.visible = !closed; water.visible = !closed && light.uVar.value.y > 0; slit.visible = closed; (slit.material as THREE.ShaderMaterial).uniforms.y!.value = state.slide; (slit.material as THREE.ShaderMaterial).uniforms.k!.value = state.moving; doorMix.value = 1 - state.door;
  };
  // -------------------------------------------------------------- corridors: one shell, four sets of dressing and light
  interface Corr { name: Variant; dress: THREE.Object3D; lm: THREE.Texture; data: LightData; env?: THREE.WebGLRenderTarget; ready: boolean }
  const corrs = new Map<Variant, Promise<Corr>>(), loaded = new Map<Variant, Corr>();
  const enter = (name: Variant, d: GLTF, data: LightData, lm: THREE.Texture): Corr => {
    lm.channel = 1; lm.generateMipmaps = false; lm.minFilter = THREE.LinearFilter; adopt(d.scene, null); d.scene.visible = false; scene.add(d.scene);
    const c: Corr = { name, dress: d.scene, lm, data, ready: false }; loaded.set(name, c); return c;
  };
  let now = enter(first, dress0, { ...probes }, lmA); now.ready = true; corrs.set(first, Promise.resolve(now));
  /** the reflections of one corridor, captured under standard light with nobody in it */
  const capture = (c: Corr) => {
    const keep = { ...state }, was = now; Object.assign(state, { lamp: 1, tube: 1, window: 1, door: 1 }); now = c; useLook(c); apply(); const hid = [...people].filter((p) => p.visible); hid.forEach((p) => (p.visible = false));
    if (was !== c) was.dress.visible = false; for (const m of mats[0]!) m.envMap = blank; gl.shadowMap.needsUpdate = true; c.env = pm.fromScene(scene, 0, .05, 30, { size: 256, position: boxA.pos });
    hid.forEach((p) => (p.visible = true)); if (was !== c) c.dress.visible = false; now = was; useLook(was); Object.assign(state, keep); apply();
  };
  const useLook = (c: Corr) => {
    for (const m of mats[0]!) { m.lightMap = c.lm; if (c.env) m.envMap = c.env.texture; } lmU.value.set(...(c.data.range.corr as [number, number, number])); Object.assign(probes, c.data);
    const L = LOOK[c.name]; light.uVar.value.set(...L.v); haze.uniforms.get('uSigma')!.value = L.haze; floorMirror.at.y = L.v[1] - .002; Character.floorY.value = L.v[1] + .003; water.matrix.copy(floorMesh!.matrixWorld); water.matrix.elements[13]! += L.v[1];
  };
  // -------------------------------------------------------------- post
  const composer = new EffectComposer(gl, { frameBufferType: THREE.HalfFloatType, multisampling: 0, stencilBuffer: false }); composer.addPass(new RenderPass(scene, cam));
  const ao = new N8AOPostPass(scene, cam, 8, 8); Object.assign(ao.configuration, { aoRadius: .42, distanceFalloff: .6, intensity: 2.6, halfRes: true, depthAwareUpsampling: true, gammaCorrection: false, transparencyAware: false }); ao.setQualityMode('Medium'); composer.addPass(ao);
  const haze = new HazeEffect(cam), bloom = new BloomEffect({ intensity: .55, luminanceThreshold: 1.1, luminanceSmoothing: .5, mipmapBlur: true, radius: .72 });
  composer.addPass(new EffectPass(cam, haze)); composer.addPass(new EffectPass(cam, bloom, new ToneMappingEffect({ mode: ToneMappingMode.AGX }))); const smaa = new SMAAEffect({ preset: SMAAPreset.HIGH }); composer.addPass(new EffectPass(cam, smaa)); composer.addPass(new EffectPass(cam, new FilmEffect()));
  const buttonZ = button.position.z; apply();
  gl.shadowMap.needsUpdate = true; now.env = pm.fromScene(scene, 0, .05, 30, { size: 256, position: boxA.pos }); const rtB = pm.fromScene(scene, 0, .05, 30, { size: 256, position: boxB.pos });
  mats[0]!.forEach((m) => (m.envMap = now.env!.texture)); mats[1]!.forEach((m) => (m.envMap = rtB.texture));

  // -------------------------------------------------------------- quality tiers, low to high. The game picks one from frame times (src/game/quality.ts)
  const TIERS = [
    // every: the reflections in the floor and the doors are redrawn on every how-many frames. Each redraws the people again, the bulk
    // of the 1.8 million triangles a busy frame draws, so the lower tiers (slower GPUs, phones) refresh them every other frame
    { mpx: .75, ao: null, smaa: SMAAPreset.LOW, floor: .25, door: .2, shadow: 1024, every: 2 },
    { mpx: 1.15, ao: 'Performance', smaa: SMAAPreset.MEDIUM, floor: .33, door: .25, shadow: 1024, every: 2 },
    { mpx: 1.8, ao: 'Low', smaa: SMAAPreset.HIGH, floor: .4, door: .33, shadow: 2048, every: 1 },
    { mpx: 2.6, ao: 'Medium', smaa: SMAAPreset.HIGH, floor: .5, door: .33, shadow: 2048, every: 1 },
  ] as const;
  let tier: (typeof TIERS)[number] = TIERS[3];
  /** switch tier; costs a shader rebuild for the AO and SMAA passes, so the game only does it behind shut doors */
  const setQuality = (i: number) => {
    const t = TIERS[Math.max(0, Math.min(TIERS.length - 1, i))]!; if (t === tier) return; tier = t;
    ao.enabled = !!t.ao; if (t.ao) ao.setQualityMode(t.ao); smaa.applyPreset(t.smaa);
    if (lamp.shadow.mapSize.x !== t.shadow) { lamp.shadow.mapSize.set(t.shadow, t.shadow); lamp.shadow.map?.dispose(); lamp.shadow.map = null; gl.shadowMap.needsUpdate = true; }
    resize();
  };
  let fovOverride = 0, baseFov = 60, lean = 0, leanSet = 0; const crtPos = part('crt_crt').getWorldPosition(new THREE.Vector3());
  const monitorInView = () => crtPos.clone().sub(cam.position).normalize().dot(cam.getWorldDirection(new THREE.Vector3()));
  const resize = () => {
    const w = innerWidth, h = innerHeight, dpr = Math.min(devicePixelRatio, Math.sqrt(((opt.mpx ?? tier.mpx) * 1e6) / (w * h)), 2); gl.setPixelRatio(dpr); composer.setSize(w, h); cam.aspect = w / h;
    // vertical field of view: at least 60 degrees, so the floor display above the doors stays in frame on wide phones; more on narrow
    // windows, so the view is never under 84 degrees across and the CLOSE button by the door is always in it
    baseFov = cam.fov = fovOverride || THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(rad(42)) / cam.aspect)), 60, 80); leanSet = -1; cam.updateProjectionMatrix(); floorMirror.setSize(Math.round(w * dpr * tier.floor), Math.round(h * dpr * tier.floor)); doorMirror.setSize(Math.round(w * dpr * tier.door), Math.round(h * dpr * tier.door));
  }; addEventListener('resize', resize); resize();

  // -------------------------------------------------------------- frame
  /** things the camera cannot see still cost skinning time, so people outside the view are switched off per pass */
  const people = new Set<THREE.Object3D>(), frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), ball = new THREE.Sphere(new THREE.Vector3(), 1.05);
  const cull = () => { frustum.setFromProjectionMatrix(pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)); for (const p of people) { ball.center.copy(p.position); ball.center.y = 1; p.visible = !p.userData.off && frustum.intersectsSphere(ball); } };
  const showAll = () => { for (const p of people) p.visible = !p.userData.off; };
  const leaves = [node.doorL!, node.doorR!];
  const move = (dt: number, t: number) => {
    light.uTime.value = t; crt.uniforms.t!.value = t; crt.uniforms.uOn!.value = state.door > .02 ? Math.min(1, state.door * 6) : 0;
    { const sec = Math.floor(t); if (sec !== feedSec && state.door > .02) { feedSec = sec; const k = 3 * 3600 + 17 * 60 + sec, p2 = (x: number) => String(x).padStart(2, '0'); stampTex.redraw(label.stamp(feedText, `${p2(Math.floor(k / 3600) % 24)}:${p2(Math.floor(k / 60) % 60)}:${p2(k % 60)}`)); } } haze.uniforms.get('uOpen')!.value = state.door * state.lamp; apply();
    const k = 1 - Math.exp(-dt * 9); cur.x += (look.x - cur.x) * k; cur.y += (look.y - cur.y) * k; const br = Math.sin(t * 1.45), v = state.shake, a = Math.sin(t * 47) * Math.sin(t * 13.1), b = Math.sin(t * 53.7 + 1) * Math.sin(t * 9.3);
    cam.position.set(cur.x * .07 + a * .0012 * v, 1.62 + br * .0055 + b * .0022 * v, 1.45 - Math.abs(cur.x) * .04); cam.rotation.set(rad(cur.y * 15 + br * .10 + b * .05 * v), rad(-cur.x * 35 + Math.sin(t * .61) * .22), rad(Math.sin(t * .47) * .14 + a * .05 * v), 'YXZ'); cam.updateMatrixWorld();
    // looking at the monitor, you lean in to it: a little closer, a little narrower
    const m = THREE.MathUtils.smoothstep(monitorInView(), .9, .975); lean += (m - lean) * (1 - Math.exp(-dt * 5)); if (Math.abs(lean - leanSet) > 1e-3) { leanSet = lean; cam.fov = baseFov * (1 - .34 * lean); cam.updateProjectionMatrix(); }
    if (lean > 1e-3) { cam.position.addScaledVector(crtPos.clone().sub(cam.position).normalize(), .30 * lean); cam.updateMatrixWorld(); }
  };
  let mirrorFrame = 0;
  const draw = (dt: number) => {
    feedAcc += dt; if (state.door > .02 && feedAcc >= 1 / 12) { feedAcc %= 1 / 12; showAll(); const au = gl.shadowMap.autoUpdate; gl.shadowMap.autoUpdate = false; gl.setRenderTarget(feed); gl.render(scene, feedCam); gl.setRenderTarget(null); gl.shadowMap.autoUpdate = au; }
    gl.info.reset(); const fresh = ++mirrorFrame % tier.every === 0 || mirrorFrame < 3;
    if (state.door > .002 && fresh) { cull(); floorMirror.render(gl, scene, cam, [...small, ...leaves, water]); } if (state.door < .98 && fresh) { showAll(); doorMirror.render(gl, scene, cam, [...leaves, ...corridor, now.dress, water, slit]); } cull(); composer.render(dt); showAll();
  };
  // every pass (main view, mirrors, CCTV, reflection captures) draws into a half-float target, and the output colour space is part of a shader's
  // key, so compiling against the canvas would build the wrong programs. compileAsync covers hidden objects and other layers too, and with
  // KHR_parallel_shader_compile it does not block: the driver compiles on its own threads while frames carry on
  const warmRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
  const shadowProbes: THREE.Object3D[] = [];   // held for good: their programs stay built while anything holds them
  const finished = new WeakSet<object>();
  const warm = (o: THREE.Object3D) => { const rt = gl.getRenderTarget(); gl.setRenderTarget(warmRT); const p = gl.compileAsync(o, cam, scene); gl.setRenderTarget(rt); return p; };
  const ray = new THREE.Raycaster();
  return {
    gl, scene, cam, state, look, cur, probes, pores, env: rtB.texture, envCab, gltf, texture, streamed, people, node, light, move, draw, resize, warm, feeder,
    /** one full frame with the doors open and everyone in view, drawn behind the loading screen: builds what compileAsync cannot reach
     *  (shadow-map variants, the post-processing chain, the CCTV and mirror passes) so the first real open has nothing left to build */
    /**
     * The shadow pass draws every caster with its own depth shader: one per kind (skinned or not, one- or two-sided, untextured,
     * textured, alpha-tested), built the first time such a caster throws a shadow, and no warm-up reaches them, so a corridor's props
     * or a hood arriving mid-run compiled one for 60 to 90 ms. These stand-ins match three's own depth material (a plain
     * MeshDepthMaterial taking the caster's side, map and alpha test) and are compiled in parallel against the real lights; they are
     * kept, so the shadow pass finds each program already built
     */
    warmShadows() {
      const plane = new THREE.PlaneGeometry(.01, .01), skinned = plane.clone(), n = skinned.attributes.position!.count, bone = new THREE.Bone(), probe = new THREE.Group();
      skinned.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4)); skinned.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(n * 4).map((_, i) => (i % 4 ? 0 : 1)), 4));
      for (const sk of [false, true]) for (const side of [THREE.BackSide, THREE.DoubleSide, THREE.FrontSide]) for (const k of [0, 1, 2]) {
        const mat = new THREE.MeshDepthMaterial({ side, map: k ? pores : null, alphaTest: k === 2 ? .5 : 0 });
        if (sk) { const m = new THREE.SkinnedMesh(skinned, mat); m.add(bone.clone()); m.bind(new THREE.Skeleton([m.children[0] as THREE.Bone])); probe.add(m); } else probe.add(new THREE.Mesh(plane, mat));
      }
      shadowProbes.push(probe); return warm(probe);
    },
    /** run three's first-use step (error checks, uniform lookups) on one program that has not had it; false when none is left. Called
     *  behind the loading screen for all of them, then once a frame during descents for any built since (a person arriving mid-run) */
    finishPrograms() {
      for (const pr of gl.info.programs as unknown as { getUniforms(): unknown }[]) if (!finished.has(pr)) { finished.add(pr); pr.getUniforms(); return true; }
      return false;
    },
    rehearse() {
      const keep = { ...state }, off = [...people].map((p) => [p, p.userData.off] as const); state.door = 1; for (const p of people) p.userData.off = false;
      // the shadow pass takes its light counts from whichever render ran just before it in the frame, and which one that is depends on
      // the doors (the mirrors that run open, moving and shut differ), so the rehearsal goes through each, twice
      // and a speck of every kind of non-skinned caster (one- or two-sided; plain, textured, alpha-tested) in the lamp's view, so each of
      // those shadow programs is used here, in every one of those contexts, and not first on a door opening (85 ms)
      const casters = new THREE.Group(), dot = new THREE.PlaneGeometry(.004, .004);
      for (const side of [THREE.FrontSide, THREE.DoubleSide]) for (const k of [0, 1, 2]) {
        const m = new THREE.Mesh(dot, new THREE.MeshStandardMaterial({ side, map: k ? pores : null, alphaTest: k === 2 ? .5 : 0 })); m.castShadow = true; m.rotation.x = -Math.PI / 2; m.position.set(.06 * k - .06, .01, .45 + (side === THREE.DoubleSide ? .03 : 0)); casters.add(m);
      }
      scene.add(casters); shadowProbes.push(casters);
      speck.visible = true; for (const d of [1, .5, .04]) for (let i = 0; i < 2; i++) { state.door = d; gl.shadowMap.needsUpdate = true; feedAcc = 1; apply(); draw(1 / 60); }
      scene.remove(casters);
      Object.assign(state, keep); for (const [p, o] of off) p.userData.off = o; apply(); gl.shadowMap.needsUpdate = true; speck.visible = false;
    },
    get variant() { return now.name; },
    /** fetch a corridor's dressing and light (during a descent); resolves once it can be shown without a stall */
    loadVariant(v: Variant) {
      let p = corrs.get(v);
      if (!p) { p = (async () => {
        const [d, data, lm] = await Promise.all([gltf.loadAsync(`assets/env/dress_${v}.glb`), fetch(`assets/env/light_${v}.json`).then((r) => r.json() as Promise<LightData>), streamed(`env/lm_corr_${v}.webp`)]);
        return enter(v, d, data, lm);
      })(); corrs.set(v, p); }
      return p;
    },
    /** finish what loading leaves for the main thread, a piece per call: uploads, shader compiles, the reflection capture. true when done */
    prepare(v: Variant) {
      const c = loaded.get(v); if (!c) return false; if (c.ready) return true;
      // its pictures (the 2048 px lightmap above all) go to the GPU through the feeder, a slice at a time, and are drawn from there
      const u0 = c.dress.userData as { fed?: THREE.Texture[] };
      if (!u0.fed) { const swap = new Map<THREE.Texture, THREE.Texture>(), fed = (t: THREE.Texture) => { let e = swap.get(t); if (!e) { e = feeder.texture(t); swap.set(t, e); } return e; };
        c.lm = fed(c.lm); c.dress.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (m) for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap'] as const) { const t = m[k]; if (t) m[k] = fed(t); } });
        u0.fed = [...swap.values()]; return false; }
      if (u0.fed.some((t) => feeder.busy(t))) return false;
      const u = c.dress.userData as { compiling?: Promise<unknown>; compiled?: boolean };
      if (!u.compiling) { u.compiling = warm(c.dress).then(() => (u.compiled = true)); return false; } if (!u.compiled) return false;
      if (!c.env) { capture(c); return false; }
      c.ready = true; return true;
    },
    /** swap the corridor beyond the doors; only while they are shut */
    setVariant(v: Variant) { const c = loaded.get(v); if (!c || c === now) return !!c; now.dress.visible = false; now = c; useLook(c); apply(); return true; },
    setFov(f: number) { fovOverride = f; resize(); },
    setQuality, get quality() { return TIERS.indexOf(tier); }, tiers: TIERS.length,
    floorText(s: string) { display.redraw(label.floorText(s)); }, dim(k: number) { dispMat.color.setScalar(2.1 * k); },
    sign(s: string) { sign.redraw(label.stencil(s)); },
    /** is this screen point on the CLOSE box? generous, because it is the only control */
    onButton(x: number, y: number) { ray.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), cam); const o = ray.ray, z = .22, k = (z - o.origin.z) / o.direction.z; if (k < 0) return false; const h = o.at(k, new THREE.Vector3()); return Math.abs(h.x - 1.03) < .15 && Math.abs(h.y - 1.2) < .2; },
    /** how squarely the monitor sits in view: 1 dead centre */
    monitorInView,
    /** the caption burnt into the security feed */
    feedLabel(s: string) { feedText = s; feedSec = -1; },
    feedCam, feed,
  };
}
export type { GLTF };
