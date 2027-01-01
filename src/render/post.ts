import * as THREE from 'three';
import { BlendFunction, Effect, EffectAttribute } from 'postprocessing';
import { light } from './surfaces';

/** Damp air: extinction plus closed-form single scattering from the tube, the window and the lamp's spill. */
export class HazeEffect extends Effect {
  constructor(private cam: THREE.PerspectiveCamera) {
    super('Haze', /* glsl */`
      uniform mat4 uInvP, uCamW; uniform vec3 uCam, uGroup[3], uTubeA, uTubeB, uWindow; uniform float uSigma, uOpen;
      float scat(vec3 ro, vec3 rd, float len, vec3 p){ vec3 q=ro-p; float b=dot(rd,q), c=dot(q,q); float s=1./sqrt(max(c-b*b,.0016)); return s*(atan((len+b)*s)-atan(b*s)); }
      float scatW(vec3 ro, vec3 rd, float len, vec3 p){ vec3 q=ro-p; float b=dot(rd,q), c=dot(q,q); float s=1./sqrt(max(c-b*b,0.)+.30); return s*(atan((len+b)*s)-atan(b*s)); }
      void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor){
        vec4 v=uInvP*vec4(uv*2.-1.,depth*2.-1.,1.); vec3 vp=v.xyz/v.w; vec3 wp=(uCamW*vec4(vp,1.)).xyz; vec3 rd=wp-uCam; float len=length(rd); rd/=len; 
        float tr=exp(-uSigma*len); vec3 c=inputColor.rgb*tr;
        vec3 s=uGroup[1]*(scat(uCam,rd,len,mix(uTubeA,uTubeB,.12))+scat(uCam,rd,len,mix(uTubeA,uTubeB,.5))+scat(uCam,rd,len,mix(uTubeA,uTubeB,.88)))*.333;
        s+=uGroup[2]*scatW(uCam,rd,len,uWindow+vec3(-.55,-.15,0.))*.16;
        // spill: lamp light crossing the first metres beyond the doors
        float z0=max(0.,(0.-uCam.z)/min(rd.z,-1e-3)); float in_=max(0.,min(len,z0+4.)-z0); s+=uGroup[0]*uOpen*in_*.055*smoothstep(-.55,.25,-rd.y);
        c+=s*uSigma*.0796*tr*1.35; outputColor=vec4(c,inputColor.a); }`, {
      attributes: EffectAttribute.DEPTH, blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, THREE.Uniform>([['uInvP', new THREE.Uniform(new THREE.Matrix4())], ['uCamW', new THREE.Uniform(new THREE.Matrix4())], ['uCam', new THREE.Uniform(new THREE.Vector3())], ['uSigma', new THREE.Uniform(.038)], ['uOpen', new THREE.Uniform(1)],
        ['uGroup', light.uGroup as THREE.Uniform], ['uTubeA', light.uTubeA as THREE.Uniform], ['uTubeB', light.uTubeB as THREE.Uniform], ['uWindow', light.uWindow as THREE.Uniform]]),
    });
  }
  override update() { this.uniforms.get('uInvP')!.value.copy(this.cam.projectionMatrixInverse); this.uniforms.get('uCamW')!.value.copy(this.cam.matrixWorld); this.uniforms.get('uCam')!.value.setFromMatrixPosition(this.cam.matrixWorld); }
}

/** Film response: grain that lives in the mid-tones, a soft vignette, a trace of halation-warm shadows. Runs after tone mapping. */
export class FilmEffect extends Effect {
  constructor() {
    super('Film', /* glsl */`
      uniform float uT, uGrain, uVig;
      float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor){ vec3 c=inputColor.rgb; c=pow(max(c,0.),vec3(1.18)); c=mix(c,c*c*(3.-2.*c),.55); float l0=dot(c,vec3(.3,.59,.11)); c=mix(vec3(l0),c,1.0); vec2 d=(uv-.5)*vec2(1.,.86); c*=mix(1.,smoothstep(.86,.22,length(d)),uVig);
        vec2 px=uv*resolution; float n=h(floor(px)+uT*61.7)+h(floor(px*.5)+uT*37.1)*.7-.85; float l=dot(c,vec3(.3,.59,.11)); c+=n*uGrain*(.16+1.1*sqrt(max(l,0.)))*(1.-l*.7); outputColor=vec4(max(c,0.),inputColor.a); }`,
      { uniforms: new Map([['uT', new THREE.Uniform(0)], ['uGrain', new THREE.Uniform(.020)], ['uVig', new THREE.Uniform(.62)]]) });
  }
  override update(_r: THREE.WebGLRenderer, _b: THREE.WebGLRenderTarget, dt = 0) { const u = this.uniforms.get('uT')!; u.value = (u.value + (dt || .016)) % 10; }
}

/** Planar reflection (wet floor, dull steel doors): reflected camera, half-float, mip chain used as blur. */
export class PlaneMirror {
  readonly target: THREE.WebGLRenderTarget; readonly tex: { value: THREE.Texture | null }; readonly mat = { value: new THREE.Matrix4() };
  private cam = new THREE.PerspectiveCamera(); private clip = new THREE.Plane(); private q = new THREE.Vector4();
  /** `n` faces the viewer; `at` is any point on the plane */
  constructor(private n: THREE.Vector3, public at: THREE.Vector3, w = 8, h = 8) {
    this.target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter }); this.tex = { value: this.target.texture };
  }
  setSize(w: number, h: number) { this.target.setSize(Math.max(64, w), Math.max(64, h)); }
  render(gl: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera, hide: THREE.Object3D[]) {
    const c = this.cam, n = this.n; cam.updateMatrixWorld(); c.projectionMatrix.copy(cam.projectionMatrix); c.layers.mask = cam.layers.mask;
    const pos = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld), dir = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld), up = new THREE.Vector3(0, 1, 0).transformDirection(cam.matrixWorld);
    const flip = pos.clone().sub(this.at).dot(n); c.position.copy(pos).addScaledVector(n, -2 * flip); c.up.copy(up).reflect(n); c.lookAt(c.position.clone().add(dir.reflect(n))); c.updateMatrixWorld(); c.matrixWorldInverse.copy(c.matrixWorld).invert();
    this.mat.value.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    // oblique near plane on the mirror itself, so nothing behind it leaks in
    this.clip.setFromNormalAndCoplanarPoint(n, this.at).applyMatrix4(c.matrixWorldInverse); const p = this.clip, e = c.projectionMatrix.elements, q = this.q;
    const cp = new THREE.Vector4(p.normal.x, p.normal.y, p.normal.z, p.constant); q.set((Math.sign(cp.x) + e[8]!) / e[0]!, (Math.sign(cp.y) + e[9]!) / e[5]!, -1, (1 + e[10]!) / e[14]!); cp.multiplyScalar(2 / cp.dot(q)); e[2] = cp.x; e[6] = cp.y; e[10] = cp.z + 1; e[14] = cp.w;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    const vis = hide.map((o) => o.visible); hide.forEach((o) => (o.visible = false)); const rt = gl.getRenderTarget(), sm = gl.shadowMap.autoUpdate; gl.shadowMap.autoUpdate = false; gl.setRenderTarget(this.target); gl.clear(); gl.render(scene, c); gl.setRenderTarget(rt); gl.shadowMap.autoUpdate = sm; hide.forEach((o, i) => (o.visible = vis[i]!));
  }
}
