import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { Character, inPlace, type PartTex, type Skin } from './character';
import type { World } from './world';

export type Sex = 'm' | 'f';
interface Face { id: string; sex: Sex; hair: boolean; /** how far above level this scan's face and irises point at rest, radians */ tilt?: { head: number; eye: number } }
export const FACES: Face[] = [
  { id: 'Male_Adult_03', sex: 'm', hair: true },
  { id: 'Female_Adult_09', sex: 'f', hair: true, tilt: { head: .17, eye: .24 } },
  { id: 'Male_Adult_20', sex: 'm', hair: false },
  { id: 'Female_Adult_01', sex: 'f', hair: true, tilt: { head: .17, eye: .24 } },
  { id: 'Male_Adult_07', sex: 'm', hair: true },
  { id: 'Medical_Female_01', sex: 'f', hair: true, tilt: { head: .17, eye: .24 } },
  { id: 'Male_Adult_12', sex: 'm', hair: false },
  { id: 'Female_Adult_04', sex: 'f', hair: true, tilt: { head: .17, eye: .24 } },
  { id: 'Male_Adult_14', sex: 'm', hair: false },
];
interface Model { face: Face; scene: THREE.Object3D; parts: Record<'head' | 'body' | 'hair', PartTex | undefined>; clips: Map<string, THREE.AnimationClip>; lift: number }
export interface Gait { clip: THREE.AnimationClip; speed: number }

/** loads people on demand and hands out characters */
export class Cast {
  private models = new Map<string, Promise<Model>>(); private motions!: Record<string, Gait>; private restY = 1;
  constructor(private w: World) {}
  async init() {
    const g = await this.w.gltf.loadAsync('assets/people/motions.glb'); this.motions = Object.fromEntries(g.animations.map((c) => [c.name, { clip: c, speed: inPlace(c) }]));
    this.restY = g.scene.getObjectByName('Bip01')?.position.y ?? 1;
  }
  load(id: string): Promise<Model> {
    let m = this.models.get(id); if (m) return m; const face = FACES.find((f) => f.id === id)!;
    m = (async () => {
      // every picture reaches the GPU through the feeder, a slice at a time (see feeder.ts)
      const tex = async (s: string, c = false) => this.w.feeder.texture(await this.w.streamed(`people/${id}_${s}.${s.endsWith('mask') ? 'webp' : 'ktx2'}`, c));
      const [g, hc, hn, hm, bc, bn, bm, hair] = await Promise.all([this.w.gltf.loadAsync(`assets/people/${id}.glb`), tex('head_color', true), tex('head_normal'), tex('head_mask'), tex('body_color', true), tex('body_normal'), tex('body_mask'), face.hair ? tex('hair', true) : undefined]);
      await this.morphs(g.scene);
      return { face, scene: g.scene, parts: { head: { color: hc, normal: hn, mask: hm }, body: { color: bc, normal: bn, mask: bm }, hair: hair && { color: hair } }, clips: new Map(), lift: (g.scene.getObjectByName('Bip01')?.position.y ?? this.restY) / this.restY };
    })(); this.models.set(id, m); return m;
  }
  /**
   * The face's blend shapes. They are stored on every part of the one mesh, all zeros away from the head; where a part's are all zero
   * they are dropped. The rest move into a float texture that the part's own shader reads (Character.useMorphs), sent through the
   * feeder, so three never builds its own: it would do that in one go the first time each person was drawn, up to 45 ms. The work
   * here is one blend shape per frame
   */
  private async morphs(scene: THREE.Object3D) {
    const idle = () => new Promise<void>((r) => (document.hidden ? setTimeout(r, 0) : requestAnimationFrame(() => r())));
    const meshes: THREE.Mesh[] = []; scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.geometry.morphAttributes.position) meshes.push(m); });
    for (const g of new Set(meshes.map((m) => m.geometry))) {
      const P = g.morphAttributes.position!, N = g.morphAttributes.normal, n = g.attributes.position!.count, K = P.length, W = 2048, H = Math.ceil((n * 2) / W);
      const base = g.attributes.position!, bn = g.attributes.normal, rel = g.morphTargetsRelative, data = new Float32Array(W * H * 4 * K); let any = false;
      for (let k = 0; k < K; k++) {
        const p = P[k]!, q = N?.[k], o = k * W * H * 4;
        for (let i = 0; i < n; i++) {
          const j = o + i * 8; let x = p.getX(i), y = p.getY(i), z = p.getZ(i); if (!rel) { x -= base.getX(i); y -= base.getY(i); z -= base.getZ(i); }
          data[j] = x; data[j + 1] = y; data[j + 2] = z; if (x !== 0 || y !== 0 || z !== 0) any = true;
          if (q) { let a = q.getX(i), b = q.getY(i), c = q.getZ(i); if (!rel && bn) { a -= bn.getX(i); b -= bn.getY(i); c -= bn.getZ(i); } data[j + 4] = a; data[j + 5] = b; data[j + 6] = c; }
        }
        await idle();
      }
      g.morphAttributes = {};
      if (any) g.userData.morph = { tex: this.w.feeder.layers(data, W, H, K), w: W, k: K };
      else for (const m of meshes) if (m.geometry === g) { m.morphTargetInfluences = undefined; m.morphTargetDictionary = undefined; }
    }
  }
  /** send waiting pictures to the GPU, as much as fits a frame; returns how many are still waiting */
  upload() { return this.w.feeder.pump(); }
  async spawn(id: string, skin?: Skin) {
    const m = await this.load(id), c = new Character(clone(m.scene), m.parts, this.w.pores, this.w.env, this.w.envCab, this.w.probes, m.face.tilt, skin) as Person; c.model = m; c.gait = (n) => this.gait(m, n); this.w.scene.add(c.root); this.w.people.add(c.root); return c;
  }
  remove(c: Character) { this.w.people.delete(c.root); c.dispose(); }
  /** the shared motion, limited to bones this person has and scaled to their leg length */
  private gait(m: Model, n: string): Gait {
    const src = this.motions[n]; if (!src) throw new Error(`no motion called ${n}`); let clip = m.clips.get(n);
    if (!clip) { const has = new Set<string>(); m.scene.traverse((o) => has.add(o.name)); clip = src.clip.clone(); 
      // rotations only: the clips also carry the donor skeleton's joint offsets, which would give everyone his shoulders
      clip.tracks = clip.tracks.filter((t) => has.has(t.name.split('.')[0]!) && (t.name.endsWith('.quaternion') || t.name === 'Bip01.position')); for (const t of clip.tracks) if (t.name === 'Bip01.position') t.values = t.values.map((v) => v * m.lift); m.clips.set(n, clip); }
    return { clip, speed: src.speed * m.lift };
  }
}
export interface Person extends Character { model: Model; gait(name: string): Gait }
