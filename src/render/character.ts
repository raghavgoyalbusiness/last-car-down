import * as THREE from 'three';
import { GLSL_LIGHT, light } from './surfaces';

export interface LightData { range: { corr: number[]; cab: number[] }; probeStart: number; probeStep: number; probeHeights: number[]; probes: number[][][][]; }

const SKIN = /* glsl */`
uniform vec3 uCube[12]; uniform float uSkin, uWindowVis; uniform sampler2D tPores;
float gSkin=0., gGain=1.; vec3 gNg=vec3(0.,0.,1.);
vec3 cubeAt(vec3 n,float y){ float h=smoothstep(.35,1.65,y); vec3 q=n*n; 
  vec3 lo=q.x*(n.x>0.?uCube[0]:uCube[1])+q.y*(n.y>0.?uCube[2]:uCube[3])+q.z*(n.z>0.?uCube[4]:uCube[5]);
  vec3 hi=q.x*(n.x>0.?uCube[6]:uCube[7])+q.y*(n.y>0.?uCube[8]:uCube[9])+q.z*(n.z>0.?uCube[10]:uCube[11]); return mix(lo,hi,h); }
`;
// red light travels furthest under skin: it wraps further round the terminator and sees a softer normal
const SKIN_DIRECT = /* glsl */`
void RE_Direct_Skin(const in IncidentLight L, const in vec3 gp, const in vec3 gn, const in vec3 gv, const in vec3 gc, const in PhysicalMaterial m, inout ReflectedLight r){
  vec3 nr=normalize(mix(gn,gNg,.65*gSkin)), ng=normalize(mix(gn,gNg,.30*gSkin));
  vec3 nl=vec3(dot(nr,L.direction),dot(ng,L.direction),dot(gn,L.direction)); vec3 w=vec3(.30,.15,.09)*gSkin; vec3 df=clamp((nl+w)/((1.+w)*(1.+w)),0.,1.);
  float s=saturate(dot(gn,L.direction)); vec3 h=normalize(L.direction+gv); vec3 F=F_Schlick(m.specularColor,m.specularF90,saturate(dot(gv,h)));
  r.directDiffuse+=df*L.color*gGain*BRDF_Lambert(m.diffuseContribution)*(1.-F);
  PhysicalMaterial m2=m; m2.roughness=max(m.roughness*.55,.04);
  r.directSpecular+=s*L.color*sqrt(gGain)*mix(BRDF_GGX(L.direction,gv,gn,m),BRDF_GGX(L.direction,gv,gn,m2),.22*gSkin)*m.multiScatteringCompensation;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Skin
`;

/** ways a body can be wrong (and ways a frightened person moves). All lengths in metres. */
/** people are never culled, so the renderer only wants a bounding sphere to sort by: given a fixed one, it does not skin every vertex
 *  on the CPU to measure each new person the first time they are drawn */
const BODY_SPHERE = new THREE.Sphere(new THREE.Vector3(0, .9, 0), 1.2);
export interface Warp {
  neck?: number; arm?: number; leg?: number; hunch?: number; jaw?: number; /** animation frames per second, for a walk that judders */ fps?: number;
  /** 0..1: knees and elbows bend the other way */ joints?: number; /** metres the jaw sits off to one side */ jawSide?: number;
  /** body sways while the head stays aimed at you, radians of sway */ headlock?: number; noBlink?: boolean; /** the face never moves, whatever the voice does */ still?: boolean;
  /** shoulders that heave with sobs, 0..1 */ sob?: number; /** keeps the face turned off to one side and down, radians (sign is the side) */ away?: number;
}
export interface Skin {
  tint?: [number, number, number]; cloth?: [number, number, number]; wet?: number; blackEyes?: boolean;
  /** eyes that take no reflection */ matteEyes?: boolean; noShadow?: boolean; /** not seen by the corridor camera */ unseen?: boolean;
  /** 0..1 */ blood?: number; tears?: number; /** a hood up over the head, in this colour */ hood?: [number, number, number]; seed?: number;
}
const BLOOD = /* glsl */`
float hn3(vec3 p){ p=fract(p*.3183099+.1); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float vn3(vec3 x){ vec3 i=floor(x),f=fract(x); f=f*f*(3.-2.*f); return mix(mix(mix(hn3(i),hn3(i+vec3(1,0,0)),f.x),mix(hn3(i+vec3(0,1,0)),hn3(i+vec3(1,1,0)),f.x),f.y),mix(mix(hn3(i+vec3(0,0,1)),hn3(i+vec3(1,0,1)),f.x),mix(hn3(i+vec3(0,1,1)),hn3(i+vec3(1,1,1)),f.x),f.y),f.z); }
// a cut at the hairline that ran down one side of the face onto the collar, and a smeared sleeve. Bind space: metres, y up, facing +z
float bloodAt(vec3 b,float seed,vec4 eyes){ float sd=hn3(vec3(seed))>.5?1.:-1.; float n=vn3(b*31.+seed)*.6+vn3(b*83.+seed*3.)*.4; vec3 w=vec3((eyes.x+eyes.y)*.5+.048*sd,eyes.z+.058,eyes.w-.018);
  float cut=smoothstep(.022,.0,length((b-w)*vec3(1.,1.6,1.))-(n-.5)*.02);
  float run=smoothstep(.013,.003,abs(b.x-w.x-(w.y-b.y)*.10*sd-(n-.5)*.02))*step(b.y,w.y)*smoothstep(eyes.z-.19,eyes.z-.02,b.y)*step(eyes.w-.10,b.z);
  float collar=smoothstep(.66,.74,n+smoothstep(.10,.0,abs(b.x-w.x*.8))*.25)*smoothstep(eyes.z-.40,eyes.z-.26,b.y)*smoothstep(eyes.z-.13,eyes.z-.22,b.y)*step(0.,b.z);
  float sleeve=smoothstep(.70,.80,vn3(b*9.+seed))*smoothstep(.25,.45,abs(b.x))*step(0.,b.x*sd)*smoothstep(eyes.z-.6,eyes.z-.35,b.y);
  return clamp(max(max(cut,run*.85),max(collar,sleeve)*.9),0.,1.); }
`;
export interface PartTex { color: THREE.Texture; normal?: THREE.Texture; mask?: THREE.Texture; }

export class Character {
  readonly root = new THREE.Group();
  readonly rig: THREE.Object3D;
  readonly mesh: THREE.SkinnedMesh[] = [];
  /** non-skinned things worn on a bone (a hood) */
  readonly extra: THREE.Mesh[] = [];
  readonly mixer: THREE.AnimationMixer;
  readonly bones: Record<string, THREE.Object3D> = {};
  readonly cube: THREE.Vector3[] = Array.from({ length: 12 }, () => new THREE.Vector3());
  readonly windowVis = { value: 0 };
  /** bones that aim: which way each one faces, in its own space */
  private aim: Record<string, { fwd: THREE.Vector3; rest: THREE.Quaternion }> = {};
  private look: Record<string, THREE.IUniform>;
  private warp: Warp = {}; private hold = 0; private current: THREE.AnimationAction | null = null;
  private blinkAt = 1.2; private restQ: Record<string, THREE.Quaternion> = {}; private restP: Record<string, THREE.Vector3> = {};
  /** 0..1, how loud this person is speaking right now: moves the mouth (unless the face is wrong) */
  speak = 0;
  /** passengers hold their breath when something gets in */
  frozen = false;
  mood = { browUp: .55, frown: .45, squint: .12, jawOpen: .05, stretch: .1 } as Record<string, number>;
  /** tilt: how far above level this scan's face and irises point in its rest pose, radians */
  constructor(scene: THREE.Object3D, part: Record<'head' | 'body' | 'hair', PartTex | undefined>, pores: THREE.Texture, env: THREE.Texture, envScale: { value: number }, private data: LightData, tilt = { head: 0, eye: 0 }, skin: Skin = {}) {
    this.look = { uTint: { value: new THREE.Vector3(...(skin.tint ?? [1, 1, 1])) }, uCloth: { value: new THREE.Vector3(...(skin.cloth ?? [1, 1, 1])) }, uWet: { value: skin.wet ?? 0 }, uDead: { value: skin.blackEyes ? 1 : 0 },
      uMatte: { value: skin.matteEyes ? 1 : 0 }, uBlood: { value: skin.blood ?? 0 }, uTears: { value: skin.tears ?? 0 }, uSeed: { value: skin.seed ?? 1 }, uEyes: { value: new THREE.Vector4(-.032, .032, 1.685, .105) } };
    this.rig = scene; this.root.add(this.rig); this.mixer = new THREE.AnimationMixer(this.rig);
    this.rig.traverse((o) => {
      if (o.name) this.bones[o.name] = o;
      const m = o as THREE.SkinnedMesh; if (!m.isSkinnedMesh) return;
      const kind = (m.material as THREE.Material).name; m.frustumCulled = false; (m as THREE.SkinnedMesh).boundingSphere = BODY_SPHERE; m.castShadow = true; m.receiveShadow = true; this.mesh.push(m);
      m.material = this.material(kind, part, pores, env, envScale); m.renderOrder = kind === 'hair' ? 2 : 0; if (kind === 'eye') m.castShadow = false;
      if (m.geometry.userData.morph || kind === 'hair') this.useMorphs(m);
    });
    // hair: a crisp depth-writing core, then a soft blended fringe over it
    for (const m of [...this.mesh]) if ((m.material as THREE.Material).name === 'hair') {
      const soft = m.clone() as THREE.SkinnedMesh; const mat = this.material('hair', part, pores, env, envScale); mat.alphaTest = .02; mat.transparent = true; mat.depthWrite = false; soft.material = mat; soft.castShadow = false; soft.renderOrder = 3;
      soft.bind(m.skeleton, m.bindMatrix); m.parent!.add(soft); this.mesh.push(soft); this.useMorphs(soft);
    }
    // one skeleton for the whole person: a clone gives every skinned part its own, each with a bone texture that three recomputes and
    // uploads on every render pass (five passes a frame), and that was never freed when the person left
    { const sk = this.mesh[0]?.skeleton; if (sk) for (const m of this.mesh) if (m.skeleton !== sk && m.skeleton.bones.length === sk.bones.length && m.skeleton.bones.every((b, i) => b === sk.bones[i])) m.bind(sk, m.bindMatrix); }
    this.rig.updateMatrixWorld(true);
    for (const n in this.bones) { const b = this.bones[n]!; this.restQ[n] = b.quaternion.clone(); this.restP[n] = b.position.clone(); }
    { const l = this.bones['Bip01_LEye']?.getWorldPosition(new THREE.Vector3()), r = this.bones['Bip01_REye']?.getWorldPosition(new THREE.Vector3()); if (l && r) (this.look.uEyes!.value as THREE.Vector4).set(Math.min(l.x, r.x), Math.max(l.x, r.x), (l.y + r.y) / 2, Math.max(l.z, r.z) + .012); }
    if (skin.noShadow) for (const m of this.mesh) m.castShadow = false; else this.dropShadow();
    if (skin.unseen) { this.rig.traverse((o) => o.layers.set(1)); for (const d of this.drops) d.layers.set(0); }       // its shadow still walks on the monitor
    if (skin.hood) this.hood(skin.hood, pores, env, envScale);
    for (const n of ['Bip01_Head', 'Bip01_LEye', 'Bip01_REye']) { const b = this.bones[n]; if (b) this.aim[n] = { fwd: new THREE.Vector3(0, Math.sin(n === 'Bip01_Head' ? tilt.head : tilt.eye), 1).normalize().applyQuaternion(b.getWorldQuaternion(new THREE.Quaternion()).invert()), rest: b.quaternion.clone() }; }
  }
  private material(kind: string, part: Record<string, PartTex | undefined>, pores: THREE.Texture, env: THREE.Texture, envScale: { value: number }) {
    const p = part[kind === 'eye' ? 'head' : kind] ?? part.head!; const m = new THREE.MeshStandardMaterial({ name: kind, map: p.color, envMap: env, roughness: .7 });
    if (kind !== 'eye' && p.normal) { m.normalMap = p.normal; m.normalScale.set(1.15, 1.15); }
    if (kind === 'hair') { m.alphaTest = .42; m.side = THREE.DoubleSide; m.roughness = .55; }
    const mask = p.mask; const u = { ...light, uCube: { value: this.cube }, uSkin: { value: kind === 'eye' || kind === 'hair' ? 0 : 1 }, tPores: { value: pores }, tMaskC: { value: mask ?? null }, uEnvScale: envScale, uWindowVis: this.windowVis, ...this.look };
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying vec3 vWN; varying vec3 vBind;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vec4 wp_=modelMatrix*vec4(transformed,1.); vWPos=wp_.xyz; vWN=normalize(mat3(modelMatrix)*objectNormal); vBind=position;');
      let f = s.fragmentShader.replace('#include <common>', '#include <common>\n' + GLSL_LIGHT + SKIN + BLOOD + 'varying vec3 vBind; uniform sampler2D tMaskC; uniform float uEnvScale,uWet,uDead,uMatte,uBlood,uTears,uSeed; uniform vec3 uTint,uCloth; uniform vec4 uEyes;');
      if (kind === 'head' || kind === 'body') f = f.replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        if(uBlood>0.){ float bl_=bloodAt(vBind,uSeed,uEyes)*uBlood; float fr_=vn3(vBind*57.+uSeed); diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(.085,.010,.007),vec3(.19,.026,.016),fr_),bl_*.92); roughnessFactor=mix(roughnessFactor,mix(.62,.22,fr_),bl_); }
        if(uTears>0.){ float ex_=(uEyes.y-uEyes.x)*.5, cx_=(uEyes.y+uEyes.x)*.5; float tx_=abs(abs(vBind.x-cx_)-ex_+.004+(uEyes.z-vBind.y)*.06)-(vn3(vBind*140.)-.5)*.005; float dy_=uEyes.z-vBind.y;
          float tr_=smoothstep(.0075,.002,tx_)*smoothstep(.0,.012,dy_)*smoothstep(.085,.05,dy_)*step(uEyes.w-.05,vBind.z);
          float rim_=smoothstep(.024,.008,length(vec2(abs(vBind.x-cx_)-ex_,dy_*1.6)))*step(uEyes.w-.03,vBind.z); roughnessFactor=mix(roughnessFactor,.08,max(tr_,rim_*.85)*uTears); diffuseColor.rgb*=mix(vec3(1.),vec3(.86,.80,.78),tr_*uTears); diffuseColor.rgb*=mix(vec3(1.),vec3(1.10,.80,.78),rim_*uTears); }`);
      f = f.replace('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>\n' + SKIN_DIRECT);
      f = f.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n gNg=normal; gGain=mix(1.05,2.3,smoothstep(.1,3.2,-vWPos.z))*mix(1.,.36,smoothstep(-.7,.6,vWPos.z));');
      if (mask && (kind === 'head' || kind === 'body')) {
        f = f.replace('#include <roughnessmap_fragment>', `vec3 mk_=texture2D(tMaskC,vMapUv).rgb; gSkin=mk_.b*uSkin; float roughnessFactor=mk_.g; { float l_=dot(diffuseColor.rgb,vec3(.3,.59,.11)); vec3 sk_=mix(vec3(l_),diffuseColor.rgb,.70)*vec3(.97,1.,1.03); diffuseColor.rgb=mix(diffuseColor.rgb,sk_*1.12,gSkin); roughnessFactor=mix(roughnessFactor,max(roughnessFactor*1.12,.36),gSkin); diffuseColor.rgb*=mix(uCloth,uTint,step(.4,gSkin)); roughnessFactor=mix(roughnessFactor,.36,uWet*.8); } ${kind === 'body' ? 'if(gSkin<.4){ roughnessFactor=max(roughnessFactor,.90-.10*uWet); float cl_=dot(diffuseColor.rgb,vec3(.3,.59,.11)); diffuseColor.rgb=mix(vec3(cl_)*vec3(1.,.95,.86),diffuseColor.rgb,.58)*.74; }' : ''}`);
        f = f.replace('#include <normal_fragment_maps>', `vec4 nt_=texture2D(normalMap,vNormalMapUv); vec3 mapN=vec3(nt_.r,nt_.a,0.)*2.-1.; mapN.z=sqrt(max(1e-4,1.-dot(mapN.xy,mapN.xy))); mapN.xy*=normalScale; vec3 po=texture2D(tPores,vNormalMapUv*${kind === 'head' ? '11.' : '16.'}).xyz*2.-1.; float far_=smoothstep(3.2,.9,vViewPosition.z); mapN.xy+=po.xy*(.10+.34*gSkin)*far_; normal=normalize(tbn*mapN); roughnessFactor=clamp(roughnessFactor+po.x*.10*far_,.08,1.);`);
      }
      // a wet eye throws back a hard point of every light; a matte one throws back nothing. Past a metre the true highlight of the cab lamp
      // shrinks below a pixel and flickers in and out, so it widens with distance (and brightens to keep its energy): a steady glint
      // about two pixels across in both eyes, which is what has to be missing for the flat-eyes tell to read at 2.5 m
      if (kind === 'eye') f = f.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        { vec3 rv_=reflect(-Vw_,Nw_); float fa_=smoothstep(1.,2.6,length(vViewPosition)); float gq_=pow(max(dot(rv_,normalize(uLamp-vWPos)),0.),mix(70.,20.,fa_))*mix(1.,1.7,fa_); vec3 pt_=normalize(closestOnTube(vWPos)-vWPos); float gt_=pow(max(dot(rv_,pt_),0.),50.); reflectedLight.directSpecular+=(uGroup[0]*gq_*.55+uGroup[1]*gt_*1.5); }
        reflectedLight.directSpecular*=1.-.98*uMatte; reflectedLight.indirectSpecular*=1.-.98*uMatte;`);
      if (kind === 'eye') f = f.replace('#include <roughnessmap_fragment>', 'float roughnessFactor=.055; diffuseColor.rgb*=vec3(.62,.58,.56)*(1.-.985*uDead)*mix(vec3(1.),vec3(1.12,.92,.9),uTears); if(uDead>.5) roughnessFactor=.34; if(uMatte>.5){ roughnessFactor=.9; diffuseColor.rgb*=.5; } totalEmissiveRadiance+=vec3(1.,.80,.46)*.42*uDead*smoothstep(.955,.995,dot(normalize(vNormal),normalize(vViewPosition)));');
      if (kind === 'hair') f = f.replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(.72,.35,uWet); diffuseColor.rgb*=.8*uTint;');
      f = f.replace('#include <lights_fragment_maps>', /* glsl */`
        gGain=1.; vec3 Nw_=toWorld(geometryNormal), Ng_=toWorld(gNg), Vw_=toWorld(geometryViewDir);
        { vec3 pt=closestOnTube(vWPos)-vWPos; float d2=dot(pt,pt); vec3 dl=pt*inversesqrt(d2); directLight.direction=toView(dl); directLight.color=uGroup[1]/(d2+.10)*smoothstep(-.1,.35,dl.y+.15); directLight.visible=true; RE_Direct(directLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
          vec3 pw=uWindow-vWPos; float w2=dot(pw,pw); directLight.direction=toView(normalize(pw)); directLight.color=uGroup[2]/(w2+.3)*uWindowVis; RE_Direct(directLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight); }
        vec3 amb=vec3(cubeAt(normalize(mix(Nw_,Ng_,.6*gSkin)),vWPos.y).r,cubeAt(normalize(mix(Nw_,Ng_,.3*gSkin)),vWPos.y).g,cubeAt(Nw_,vWPos.y).b);
        irradiance+=amb;
        #ifdef USE_ENVMAP
        { vec3 rv=reflect(-Vw_,Nw_); vec3 e=textureLod(envMap,envMapRotation*rv,roughnessToMip(material.roughness)).rgb; vec3 lit=cubeAt(rv,vWPos.y)/PI*1.6; radiance+=${kind === 'eye' ? 'mix(lit,e*uEnvScale,.6)*1.3*(1.-uMatte)' : 'lit'}; }
        #endif`);
      if (kind === 'body') f = f.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        { float rim=pow(1.-saturate(dot(geometryNormal,geometryViewDir)),3.5)*(1.-gSkin); reflectedLight.indirectDiffuse+=rim*cubeAt(Ng_,vWPos.y)*(diffuseColor.rgb*.6+.03)*.55; }`);
      s.fragmentShader = f;
    };
    m.customProgramCacheKey = () => 'char|' + kind + '|' + !!mask;
    return m;
  }
  play(clip: THREE.AnimationClip, speed = 1, offset = 0, fade = 0) {
    const a = this.mixer.clipAction(clip); if (a === this.current) { a.timeScale = speed; return a; }
    a.reset(); a.timeScale = speed; a.play(); a.time = offset % clip.duration; if (this.current && fade) a.crossFadeFrom(this.current, fade, false); else this.current?.stop(); this.current = a; return a;
  }
  /** change how fast the current walk plays, for people slowing to a stop */
  pace(speed: number) { if (this.current) this.current.timeScale = speed; }
  /** stretch bones by moving each joint further along its parent; clips only carry rotations, so this sticks */
  bend(w: Warp) {
    this.warp = w; const add = (n: string, m: number) => { const b = this.bones[n]; if (b) b.position.x += m * 100 * Math.sign(b.position.x || 1); };
    if (w.neck) { add('Bip01_Neck', w.neck * .30); add('Bip01_Head', w.neck * .70); }
    if (w.arm) for (const s of ['L', 'R']) { add(`Bip01_${s}_Forearm`, w.arm * .5); add(`Bip01_${s}_Hand`, w.arm * .5); }
    if (w.leg) { for (const s of ['L', 'R']) { add(`Bip01_${s}_Calf`, w.leg * .5); add(`Bip01_${s}_Foot`, w.leg * .5); } this.rig.position.y += w.leg; }
    if (w.joints) { this.rig.updateMatrixWorld(true); const at = (n: string) => this.bones[n]!.getWorldPosition(new THREE.Vector3()), len = at('Bip01_L_Thigh').distanceTo(at('Bip01_L_Calf')) + at('Bip01_L_Calf').distanceTo(at('Bip01_L_Foot')); this.rig.position.y -= len * (1 - Math.cos(Character.KNEE * w.joints) * Math.cos(Character.SPLAY * w.joints)); }
    if (w.jawSide) { const b = this.bones['Bip01_MJaw']; if (b?.parent) { this.rig.updateMatrixWorld(true); const pq = b.parent.getWorldQuaternion(new THREE.Quaternion()).invert(), k = b.parent.getWorldScale(new THREE.Vector3()).x; b.position.add(new THREE.Vector3(1, -.25, 0).applyQuaternion(pq).multiplyScalar(w.jawSide / k)); } }
  }
  morph(name: string, v: number) { for (const m of this.mesh) { const i = m.morphTargetDictionary?.[name]; if (i !== undefined) m.morphTargetInfluences![i] = v; } }
  /** swing a bone's facing towards a world point: `amount` of the way, never past `limit` radians */
  private turn(name: string, target: THREE.Vector3, amount: number, limit: number) {
    const b = this.bones[name], a = this.aim[name]; if (!b || !a) return;
    const cur = b.getWorldQuaternion(new THREE.Quaternion()), from = a.fwd.clone().applyQuaternion(cur).normalize(), to = target.clone().sub(b.getWorldPosition(new THREE.Vector3())).normalize();
    const ang = from.angleTo(to); if (ang < 1e-4) return; const q = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(from, to), Math.min(amount, limit / ang));
    b.quaternion.copy(b.parent!.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(q.multiply(cur))); b.updateMatrixWorld(true);
  }
  /** turn a bone about a world axis, keeping its children with it */
  private rotWorld(name: string, axis: THREE.Vector3, angle: number) {
    const b = this.bones[name]; if (!b?.parent || !angle) return; const pw = b.parent.getWorldQuaternion(new THREE.Quaternion()), bw = pw.clone().multiply(b.quaternion);
    b.quaternion.copy(pw.invert().multiply(new THREE.Quaternion().setFromAxisAngle(axis, angle).multiply(bw))); b.updateMatrixWorld(true);
  }
  /** knees and elbows that fold the wrong way. The legs stand bird-like, knee behind the hip and shin angled forward, and whatever bend the walk
   *  asks of a knee or elbow is mirrored to the other side of the limb */
  private wrongJoints() {
    const k = this.warp.joints; if (!k) return; this.root.updateMatrixWorld(true);
    const at = (n: string) => this.bones[n]?.getWorldPosition(new THREE.Vector3()), side = new THREE.Vector3(1, 0, 0).applyQuaternion(this.root.quaternion), fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(this.root.quaternion), th = Character.KNEE * k, ph = Character.SPLAY * k;
    // walking at the camera, a knee folding backwards hides in depth; folding sideways shows in the silhouette, so they do both
    for (const sd of ['L', 'R']) {
      const o = sd === 'L' ? 1 : -1;
      this.rotWorld(`Bip01_${sd}_Thigh`, side, th); this.rotWorld(`Bip01_${sd}_Thigh`, fwd, o * ph);
      this.rotWorld(`Bip01_${sd}_Calf`, side, -2 * th); this.rotWorld(`Bip01_${sd}_Calf`, fwd, -2 * o * ph);
      this.rotWorld(`Bip01_${sd}_Foot`, side, th); this.rotWorld(`Bip01_${sd}_Foot`, fwd, o * ph);
      this.rotWorld(`Bip01_${sd}_Forearm`, side, .45 * k); this.rotWorld(`Bip01_${sd}_Forearm`, fwd, o * .62 * k);
    }
    for (const [a, b, c, amt] of [['Thigh', 'Calf', 'Foot', k * .6], ['UpperArm', 'Forearm', 'Hand', k * .8]] as const) for (const sd of ['L', 'R']) {
      const A = at(`Bip01_${sd}_${a}`), B = at(`Bip01_${sd}_${b}`), C = at(`Bip01_${sd}_${c}`); if (!A || !B || !C) continue;
      const u = B.clone().sub(A).normalize(), v = C.clone().sub(B).normalize(), ax = u.clone().cross(v), s2 = ax.length(); if (s2 < .02 || ax.dot(side) * (a === 'Thigh' ? 1 : -1) > 0) continue;
      this.rotWorld(`Bip01_${sd}_${b}`, ax.normalize(), -2 * Math.atan2(s2, u.dot(v)) * amt);
    }
  }
  /** how far back the knees sit on a mimic with wrong joints, radians at full strength */
  static KNEE = .5;
  /** and how far out to the side they fold */
  static SPLAY = .24;
  /** the corridor tube is baked, so it casts no real shadow: each body is flattened onto the floor away from it instead, darker the brighter the tube.
   *  Every flattened fragment lies in one plane, so overlaps fail the depth test and never darken twice. */
  private dropShadow() {
    const u = { ...light, uFloorY: Character.floorY }, m = new THREE.MeshBasicMaterial({ color: 0, transparent: true, depthWrite: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, u);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform vec3 uGroup[3]; uniform vec3 uTubeA,uTubeB; uniform float uFloorY; varying float vK;').replace('#include <project_vertex>', `
        vec4 wp=modelMatrix*vec4(transformed,1.); vec3 L=(uTubeA+uTubeB)*.5; float h=max(L.y-wp.y,.06); vec3 q=L+(wp.xyz-L)*((L.y-uFloorY)/h);
        float d=length(q.xz-L.xz); vK=clamp(length(uGroup[1])/4.6,0.,1.2)*smoothstep(.35,-.25,wp.z)*smoothstep(7.,1.5,d)*step(wp.y,L.y-.05);
        vec4 mvPosition=viewMatrix*vec4(q,1.); gl_Position=projectionMatrix*mvPosition;`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vK;').replace('#include <opaque_fragment>', 'gl_FragColor=vec4(0.,0.,0.,.72*vK);');
    };
    m.customProgramCacheKey = () => 'drop';
    for (const x of [...this.mesh]) { const k = (x.material as THREE.Material).name; if (k !== 'body' && k !== 'head') continue; const d = new THREE.SkinnedMesh(x.geometry, m); d.bind(x.skeleton, x.bindMatrix); d.frustumCulled = false; d.boundingSphere = BODY_SPHERE; d.castShadow = false; d.receiveShadow = false; d.renderOrder = 1; x.parent!.add(d); this.drops.push(d); }
  }
  /** blend shapes read from the float texture Cast.morphs made, weighted by this mesh's own morphTargetInfluences (which morph() sets) */
  /** hair takes the same path even where its blend shapes are all zero (it carries the eyelashes on some faces), so that every hair is
   *  drawn by one shader and a face arriving mid-run never needs one of its own */
  private useMorphs(m: THREE.SkinnedMesh) {
    const mo = (m.geometry.userData.morph as { tex: THREE.Texture; w: number; k: number } | undefined) ?? Character.noMorph, mat = m.material as THREE.MeshStandardMaterial, prev = mat.onBeforeCompile, key = mat.customProgramCacheKey.bind(mat);
    const inf = { value: m.morphTargetInfluences ?? new Array<number>(mo.k).fill(0) }, w = { value: mo.w }, at = (t: string) => `texelFetch(uMorphTex,ivec3((${t})%uMorphW,(${t})/uMorphW,k),0).xyz`;
    mat.onBeforeCompile = (s, r) => {
      prev.call(mat, s, r); s.uniforms.uMorphTex = { value: mo.tex }; s.uniforms.uMorphInf = inf; s.uniforms.uMorphW = w;
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nuniform highp sampler2DArray uMorphTex; uniform float uMorphInf[${mo.k}]; uniform int uMorphW;`)
        .replace('#include <morphnormal_vertex>', `#include <morphnormal_vertex>\nfor(int k=0;k<${mo.k};k++) if(uMorphInf[k]!=0.) objectNormal+=uMorphInf[k]*${at('gl_VertexID*2+1')};`)
        .replace('#include <morphtarget_vertex>', `#include <morphtarget_vertex>\nfor(int k=0;k<${mo.k};k++) if(uMorphInf[k]!=0.) transformed+=uMorphInf[k]*${at('gl_VertexID*2')};`);
    };
    mat.customProgramCacheKey = () => `${key()}|morph${mo.k}`;
  }
  /** ten blend shapes of nothing, for hair without any */
  private static noMorph = (() => { const t = new THREE.DataArrayTexture(new Float32Array(4 * 10), 1, 1, 10); t.type = THREE.FloatType; t.needsUpdate = true; return { tex: t as THREE.Texture, w: 1, k: 10 }; })();
  /** where flattened shadows land: the floor, or the top of standing water */
  static floorY = { value: .003 };
  readonly drops: THREE.SkinnedMesh[] = [];
  /** a hood up, like a sweatshirt's: cloth round the skull, a thick hem round the face, its sides gathering in at the jaw and neck and
   *  its back falling to the nape (not out over the shoulders like a veil). Lit like the clothes; rides the head bone */
  private hood(c: [number, number, number], pores: THREE.Texture, env: THREE.Texture, envScale: { value: number }) {
    const head = this.bones['Bip01_Head']; if (!head) return; this.rig.updateMatrixWorld(true);
    const e = this.look.uEyes!.value as THREE.Vector4, C = new THREE.Vector3((e.x + e.y) / 2, e.z + .022, e.w - .095), R = new THREE.Vector3(.116, .12, .136);
    const NU = 48, NV = 26, pos: number[] = [], uv: number[] = [], idx: number[] = [], sm = THREE.MathUtils.smoothstep, n3 = (x: number, y: number, z: number) => Math.sin(x * 47 + 1.3) * Math.sin(y * 31 + .7) * Math.sin(z * 39 + 2.1);
    for (let i = 0; i <= NU; i++) {
      const th = -Math.PI + (i / NU) * Math.PI * 2, a = Math.abs(th), top = .74 + 1.6 * sm(a, .36, 1.45) + .45 * sm(a, 1.9, 2.9);
      for (let j = 0; j <= NV; j++) {
        const v = j / NV, ph = v * top, ph0 = 1.62, q = Math.min(ph, ph0), ex = Math.max(0, ph - ph0);
        const p = new THREE.Vector3(Math.sin(q) * Math.sin(th) * R.x, Math.cos(q) * R.y, Math.sin(q) * Math.cos(th) * R.z);
        // past the widest point it stops wrapping under and hangs: down, drawn in round the jaw and neck, a little back off the nape
        p.x *= 1 - ex * .13; p.z = p.z * (1 + ex * .08) - ex * .03 * (1 - Math.cos(th)) * .5; p.y -= ex * .16;
        // folds gathered at the back of the neck; a soft rolled brim round the face
        const fold = Math.sin(th * 9) * .006 * sm(ex, 0, .5) * sm(a, 1.2, 2.2); const rim = v > .88 ? (v - .88) * .14 : 0;
        const nrm = p.clone().normalize(); p.addScaledVector(nrm, fold + rim + n3(p.x, p.y, p.z) * .004 + .006);
        p.add(C); pos.push(p.x, p.y, p.z); uv.push(i / NU, v);
      }
    }
    for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) { const k = i * (NV + 1) + j; idx.push(k, k + 1, k + NV + 1, k + 1, k + NV + 2, k + NV + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const t = new THREE.DataTexture(new Uint8Array([...c.map((x) => Math.round(Math.pow(x, 1 / 2.2) * 255)), 255]), 1, 1); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
    const m = this.material('hood', { hood: { color: t, normal: pores } }, pores, env, envScale); m.side = THREE.DoubleSide; m.roughness = .95; m.normalScale.set(.6, .6);
    const hood = new THREE.Mesh(g, m); hood.castShadow = true; hood.receiveShadow = true; this.root.add(hood); hood.updateMatrixWorld(true); head.attach(hood);
    for (const x of this.mesh) if ((x.material as THREE.Material).name === 'hair') x.visible = false;
    this.extra.push(hood);
  }
  private feet = [{ min: 9, armed: true }, { min: 9, armed: true }]; private fv = new THREE.Vector3();
  /** feet that came down since the last call (0 left, 1 right): a plant is where a foot bottoms out. Call after update() */
  plants(): number[] {
    const out: number[] = [], ry = this.root.position.y;
    ['Bip01_L_Foot', 'Bip01_R_Foot'].forEach((n, i) => {
      const b = this.bones[n], f = this.feet[i]!; if (!b) return; const y = b.getWorldPosition(this.fv).y - ry; f.min = Math.min(f.min + .0005, y);
      if (f.armed && y < f.min + .025) { f.armed = false; out.push(i); } else if (!f.armed && y > f.min + .06) f.armed = true;
    });
    return out;
  }
  /** height of the head joint above the floor, as posed */
  headY() { const b = this.bones['Bip01_Head']; return b ? b.getWorldPosition(new THREE.Vector3()).y : 1.6; }
  headAt(v = new THREE.Vector3()) { const b = this.bones['Bip01_Head']; return b ? b.getWorldPosition(v) : v.set(this.root.position.x, 1.6, this.root.position.z); }
  /** t: seconds. target: what the eyes and head drift towards */
  /** stop hiding the face: for the end, when whoever it is turns to look at you */
  faceYou() { delete this.warp.away; }
  update(dt: number, t: number, target: THREE.Vector3, headFollow = .35) {
    if (this.frozen) dt = 0;
    if (this.warp.fps) { this.hold += dt; const f = 1 / this.warp.fps; if (this.hold >= f) { this.mixer.update(Math.floor(this.hold / f) * f); this.hold %= f; } else this.mixer.update(0); } else this.mixer.update(dt);
    this.wrongJoints();
    if (this.warp.hunch) { const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), this.warp.hunch / 3); for (const n of ['Bip01_Spine', 'Bip01_Spine1', 'Bip01_Spine2']) this.bones[n]?.quaternion.multiply(q); }
    const w = this.warp, fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(this.root.quaternion);
    // sobbing: the chest catches in short bursts
    if (w.sob && !this.frozen) { const burst = Math.max(0, Math.sin(t * .9)) ** 2, heave = Math.max(0, Math.sin(t * 7.3)) ** 3 * burst * w.sob; this.rotWorld('Bip01_Spine2', new THREE.Vector3(1, 0, 0).applyQuaternion(this.root.quaternion), -heave * .09); this.rotWorld('Bip01_Neck', new THREE.Vector3(1, 0, 0).applyQuaternion(this.root.quaternion), heave * .12); }
    // swaying from the hips while the head holds dead still on you
    if (w.headlock) { const sw = Math.sin(t * 1.7) * w.headlock, sw2 = Math.sin(t * 1.13 + 1) * w.headlock * .6; this.rotWorld('Bip01_Spine', fwd, sw); this.rotWorld('Bip01_Spine2', fwd, sw2); this.rotWorld('Bip01_Spine1', new THREE.Vector3(0, 1, 0), sw2 * .8); }
    this.root.updateMatrixWorld(true);
    let aimAt = target;
    if (w.away) { const side = new THREE.Vector3(1, 0, 0).applyQuaternion(this.root.quaternion).multiplyScalar(Math.sign(w.away)); aimAt = this.root.position.clone().addScaledVector(side, 2.2).addScaledVector(fwd, 2.2 * Math.cos(Math.abs(w.away))).setY(.75); headFollow = .95; }
    if (w.headlock) this.turn('Bip01_Head', target, 1, 3.1); else if (headFollow > 0) this.turn('Bip01_Head', aimAt, headFollow, 1.1);
    // eyes ride the head, then settle on what they are looking at, with small searching jumps; a still face does not search
    const j = Math.floor(t * 1.3), jit = (k: number) => (w.still || w.headlock ? 0 : (Math.sin((j + k) * 78.233) * 43758.5453) % 1 * .035), look = aimAt.clone(); look.x += jit(0); look.y += jit(3) * .6;
    for (const n of ['Bip01_LEye', 'Bip01_REye']) { const e = this.aim[n]; if (!e) continue; this.bones[n]!.quaternion.copy(e.rest); this.bones[n]!.updateMatrixWorld(true); this.turn(n, look, 1, .42); }
    let b = 0; if (!this.frozen && !w.noBlink && !w.still && t > this.blinkAt) { const k = (t - this.blinkAt) / .16; b = k < 1 ? Math.sin(k * Math.PI) : 0; if (k >= 1) this.blinkAt = t + 1.4 + (Math.sin(t * 12.9898) * .5 + .5) * 3.2; }
    this.morph('blink', Math.min(1, b + .06));
    // speech moves the jaw and the lips; a still face holds its expression exactly, whatever it is saying
    const talk = w.still ? 0 : this.speak, mv = w.still ? 0 : 1;
    for (const k in this.mood) this.morph(k, this.mood[k]! * (.9 + .1 * mv * Math.sin(t * 1.7 + k.length)));
    if (talk > .01) { const sy = Math.abs(Math.sin(t * 11.3)) * .7 + Math.abs(Math.sin(t * 6.1)) * .3; this.morph('jawOpen', (this.mood.jawOpen ?? 0) + talk * .42 * sy); this.morph('funnel', talk * .25 * Math.max(0, Math.sin(t * 4.7))); this.morph('browUp', Math.min(1, (this.mood.browUp ?? 0) + talk * .2)); }
    if (w.jaw) this.morph('jawOpen', w.jaw * (.94 + .06 * mv * Math.sin(t * 2.3)));
    this.relight();
  }
  dispose() {
    this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.rig); this.root.removeFromParent();
    for (const m of this.mesh) (m.material as THREE.Material).dispose();
    for (const m of this.extra) { m.geometry.dispose(); const mat = m.material as THREE.MeshStandardMaterial; if ((mat.map as THREE.DataTexture | null)?.isDataTexture) mat.map!.dispose(); mat.dispose(); }
    (this.drops[0]?.material as THREE.Material | undefined)?.dispose();
    // the skeletons' bone textures (the model's geometry and pictures are shared, cached by Cast, and stay)
    for (const sk of new Set([...this.mesh, ...this.drops].map((m) => m.skeleton))) sk.dispose();
  }
  /** pull the ambient cube for where this person stands out of the baked probes */
  relight() {
    const d = this.data, x = (-this.root.position.z - d.probeStart) / d.probeStep, i = Math.max(0, Math.min(d.probes.length - 2, Math.floor(x))), f = Math.max(0, Math.min(1, x - i));
    const map = [0, 1, 4, 5, 3, 2], g = light.uGroup.value;
    for (let h = 0; h < 2; h++) for (let a = 0; a < 6; a++) {
      const v = this.cube[h * 6 + a]!; v.set(0, 0, 0); const s = map[a]!;
      for (let k = 0; k < 3; k++) { const e = d.probes[i]![h]![k]![s]! * (1 - f) + d.probes[i + 1]![h]![k]![s]! * f; v.x += e * g[k]!.r; v.y += e * g[k]!.g; v.z += e * g[k]!.b; }
    }
    const dz = Math.abs(this.root.position.z + 7.5); this.windowVis.value = THREE.MathUtils.smoothstep(1.35 - dz, 0, .9);
  }
}

/** strip the forward travel out of a clip so the simulation owns position; returns metres/second of the original */
export function inPlace(clip: THREE.AnimationClip): number {
  let speed = 0;
  for (const t of clip.tracks) if (t.name === 'Bip01.position') {
    const v = t.values, n = t.times.length, last = (n - 1) * 3, T = t.times[n - 1]! - t.times[0]!;
    const dx = v[last]! - v[0]!, dz = v[last + 2]! - v[2]!; speed = Math.hypot(dx, dz) / T;
    const x0 = v[0]!, z0 = v[2]!; for (let i = 0; i < n; i++) { const k = (t.times[i]! - t.times[0]!) / T; v[i * 3] = v[i * 3]! - dx * k - x0; v[i * 3 + 2] = v[i * 3 + 2]! - dz * k - z0; }
  }
  return speed;
}
