import * as THREE from 'three';

/** Shared, live lighting state. Every baked surface and character reads these uniforms. */
export const light = {
  /** colour x intensity of each baked light group: cab lamp, failing tube, window light */
  uGroup: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color()] },
  uTubeA: { value: new THREE.Vector3(0, 2.36, -4.0) },
  uTubeB: { value: new THREE.Vector3(0, 2.36, -5.2) },
  uLamp: { value: new THREE.Vector3(0, 2.23, 1.5) },
  uWindow: { value: new THREE.Vector3(1.5, 1.45, -7.5) },
  uTime: { value: 0 },
  /** which corridor this is: x burned, y water level in metres (0 dry), z tiled laundry, w spare */
  uVar: { value: new THREE.Vector4() },
};

export type Kind = 'wall' | 'floor' | 'ceil' | 'steel' | 'rubber' | 'door' | 'plain' | 'chips' | 'prop' | 'water';
export interface SurfaceOpts {
  kind: Kind; set: 'corr' | 'cab' | 'none';
  color?: THREE.ColorRepresentation; roughness?: number; metalness?: number;
  lm?: THREE.Texture; lmRange?: number[]; /** shared, so a corridor swap rescales every surface at once */ lmU?: { value: THREE.Vector3 };
  env?: THREE.Texture | null; envScale?: { value: number };
  box?: { min: THREE.Vector3; max: THREE.Vector3; pos: THREE.Vector3 };
  tex?: Record<string, THREE.Texture>;
  mask?: THREE.Texture; loss?: number; sign?: { tex: THREE.Texture; rect: THREE.Vector4 };
  refl?: { tex: { value: THREE.Texture | null }; mat: { value: THREE.Matrix4 }; upright?: boolean; /** 0..1, live */ mix?: { value: number } };
  base?: THREE.MeshStandardMaterial;
}

export const GLSL_LIGHT = /* glsl */`
uniform vec3 uGroup[3]; uniform vec3 uTubeA, uTubeB, uLamp, uWindow; uniform float uTime; uniform vec4 uVar;
varying vec3 vWPos; varying vec3 vWN;
vec3 closestOnTube(vec3 p){ vec3 d=uTubeB-uTubeA; return uTubeA+d*clamp(dot(p-uTubeA,d)/dot(d,d),0.,1.); }
vec3 tubeForSpec(vec3 p, vec3 r){ vec3 L0=uTubeA-p, Ld=uTubeB-uTubeA; float RoLd=dot(r,Ld); float t=(dot(r,L0)*RoLd-dot(L0,Ld))/max(dot(Ld,Ld)-RoLd*RoLd,1e-4); return uTubeA+Ld*clamp(t,0.,1.); }
vec3 toView(vec3 w){ return normalize((viewMatrix*vec4(w,0.)).xyz); }
vec3 toWorld(vec3 v){ return normalize((vec4(v,0.)*viewMatrix).xyz); }
`;

const VERT_PARS = /* glsl */`
varying vec3 vWPos; varying vec3 vWN; varying vec2 vM;
#ifdef MIRROR
uniform mat4 uReflMat; varying vec4 vRefl;
#endif
`;

const FRAG_PARS = /* glsl */`
varying vec2 vM;
uniform vec3 uLmRange; uniform float uEnvScale; uniform vec3 uBoxMin,uBoxMax,uBoxPos;
uniform sampler2D tMask,tDetail,tAc,tAn,tBc,tBn,tSign; uniform float uLoss; uniform vec4 uSign;
#ifdef MIRROR
uniform sampler2D tRefl; uniform float uReflMix; varying vec4 vRefl;
#endif
float wet=0.; float gHeightAO=1.;
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
// one brushed line across x; each line is its own length and strength, so the pattern never repeats
float strand(float c,float y){ float o=h21(vec2(c,3.7)); float yy=y+o*7.; float k=floor(yy),f=fract(yy); return mix(h21(vec2(c,k)),h21(vec2(c,k+1.)),f*f*(3.-2.*f)); }
float line1(float x,float y){ float c=floor(x),f=fract(x); return mix(strand(c,y),strand(c+1.,y),f*f*(3.-2.*f)); }
mat3 tbnOf(vec3 N, vec2 uv){ vec3 q0=dFdx(-vViewPosition),q1=dFdy(-vViewPosition); vec2 s0=dFdx(uv),s1=dFdy(uv); vec3 a=cross(q1,N),b=cross(N,q0); vec3 T=a*s0.x+b*s1.x,B=a*s0.y+b*s1.y; float d=max(dot(T,T),dot(B,B)); float k=d==0.?0.:inversesqrt(d); return mat3(T*k,B*k,N); }
vec3 bumpBy(vec3 N, float h){ vec3 sx=dFdx(-vViewPosition),sy=dFdy(-vViewPosition); vec3 r1=cross(sy,N),r2=cross(N,sx); float det=dot(sx,r1); vec3 g=sign(det)*(dFdx(h)*r1+dFdy(h)*r2); return normalize(abs(det)*N-g); }
vec3 nxy(vec3 t,float s){ vec2 n=(t.xy*2.-1.)*s; return vec3(n,sqrt(max(1.-dot(n,n),.05))); }
`;

/** Each surface writes diffuseColor, sRough, sMetal and sN (tangent-space normal + uv) */
const BODY: Record<Kind, string> = {
  wall: /* glsl */`
    vec2 m=vec2(vM.x,1.-vM.y); vec2 mu=vec2(m.x/17.,m.y/2.45);
    vec3 mk=texture2D(tMask,mu).rgb; vec3 d1=texture2D(tDetail,m*1.9).rgb; vec3 d2=texture2D(tDetail,m*.43+.3).rgb;
    vec3 pc=texture2D(tAc,m*.62).rgb; vec3 pn=texture2D(tAn,m*.62).rgb; vec3 uc=texture2D(tBc,m*.7+.13).rgb; vec3 un=texture2D(tBn,m*.7+.13).rgb;
    float v=mk.r+(d1.r-.5)*.085+(.55-pc.g)*.05-uLoss;
    float bare=smoothstep(-.004,.006,v), old=smoothstep(-.052,-.044,v+(d2.r-.5)*.05)*(1.-bare);
    float line=m.y+(d1.r-.5)*.012+(d2.r-.5)*.016; float up=smoothstep(.992,.998,line);
    vec3 cream=vec3(.50,.44,.305)*(.86+.28*d2.r), green=vec3(.052,.082,.058)*(.8+.4*d2.r);
    vec3 paint=mix(green,cream,up); paint=mix(paint,vec3(.035,.03,.024),smoothstep(.985,.988,line)*(1.-smoothstep(1.008,1.011,line)));
    vec2 sg=(m-uSign.xy)/uSign.zw; if(sg.x>0.&&sg.x<1.&&sg.y>0.&&sg.y<1.) paint=mix(paint,vec3(.028,.026,.022),texture2D(tSign,sg).r*(.80+.2*d1.r)*smoothstep(.12,.3,d1.g+d1.r*.4));
    vec3 older=mix(vec3(.19,.17,.12),vec3(.23,.29,.24),up)*(.8+.4*d1.r);
    float crack=smoothstep(.36,.16,pc.r); paint*=mix(.72+.56*pc.r,1.,.25); paint*=1.-.62*crack;
    vec3 col=mix(paint,older,old*.85); vec3 pl=mix(vec3(dot(uc,vec3(.4,.45,.15))),uc,.20)*vec3(1.02,.985,.92)*.98; col=mix(col,pl,bare);
    col*=1.-.58*smoothstep(.0,.006,v)*smoothstep(.034,.004,v);          // shadow line under the paint edge
    col*=1.-.22*smoothstep(-.02,-.002,v)*(1.-bare);
    float gr=clamp(mk.g*(.55+.9*d1.r),0.,1.); col*=mix(vec3(1.),vec3(.30,.25,.185),gr*.88);
    float st=mk.b*(.6+.6*d2.r); col*=mix(vec3(1.),vec3(.46,.36,.23),clamp(st,0.,1.)*.80);
    col*=1.-.55*smoothstep(.075,.0,2.45-m.y)*(.5+d2.r); 
    diffuseColor.rgb=col;
    sRough=mix(mix(.34,.62,up)+(pc.b-.5)*.35+(d1.g-.5)*.10,.93,max(bare,old*.7)); sRough=mix(sRough,.86,gr*.7); sRough=mix(sRough,.30,smoothstep(.45,.9,mk.b)*.75); sMetal=0.;
    vec3 n1=nxy(pn,1.25), n2=nxy(un,1.1); sN=normalize(mix(n1,n2,bare)); sUv=m; sH=(1.-bare)*.0011+(1.-old)*(1.-bare)*.0004+d1.g*.00012;`,
  floor: /* glsl */`
    vec2 m=vec2(vM.x,1.-vM.y); vec2 mu=vec2(m.x/17.,m.y/2.1);
    vec3 mk=texture2D(tMask,mu).rgb; vec3 d1=texture2D(tDetail,m*2.3).rgb; vec3 d2=texture2D(tDetail,m*.37).rgb;
    const float S=.3048; vec2 t=m/S+vec2(.0,.06); vec2 id=floor(t), f=fract(t); float r1=h21(id),r2=h21(id+7.7); vec2 e2=min(f,1.-f)*S; float ed=min(e2.x,e2.y)+(d1.r-.5)*.0022;
    vec3 cmask=texture2D(tMask,vec2((id.x+.5)*S/17.,(id.y+.44)*S/2.1)).rgb;
    float tileGone=step(.665,cmask.r+(r1-.5)*.16);
    float frag=mk.r+(d1.r-.5)*.12+smoothstep(.05,.0,ed)*.05; float loss=max(tileGone*smoothstep(.40,.47,frag+.03),smoothstep(uLoss+.055,uLoss+.062,frag));
    float chk=mod(id.x+id.y,2.); vec3 lc=texture2D(tAc,m*1.4+r1*9.).rgb;
    vec3 col=mix(vec3(.215,.205,.158),vec3(.062,.080,.068),chk)*(.78+.44*r2)*(.62+.76*lc.r); col*=.86+.28*d2.r; 
    float scr=texture2D(tDetail,m*.8+.2).b; col=mix(col,col*1.35+.012,scr*.5);
    float seam=smoothstep(.0021,.0008,ed); col*=1.-.80*seam;
    vec3 un=texture2D(tBn,m*.9).rgb; vec3 uc=texture2D(tBc,m*.9).rgb*vec3(.62,.60,.56); col=mix(col,uc,loss); col*=1.-.5*smoothstep(.0,.5,loss)*smoothstep(1.,.5,loss);
    float dirt=clamp((mk.g-.25)*1.35*(.45+1.1*d1.r),0.,1.); col=mix(col,vec3(.135,.112,.082)*(.6+.8*d1.r),dirt*.72);
    float w=mk.b+(d1.r-.5)*.10-loss*.05; wet=smoothstep(.50,.66,w); float damp=smoothstep(.10,.5,w);
    col*=mix(1.,.62,damp); col*=mix(1.,.62,wet);
    diffuseColor.rgb=col;
    float lr=.26+.18*d2.r+(d1.g-.5)*.10+scr*.18+(lc.b-.5)*.2; sRough=mix(lr,.88,max(dirt*.82,loss*.8)); sRough=mix(sRough,sRough*.62,damp); sRough=mix(sRough,.045,wet); sMetal=0.;
    vec2 tilt=(vec2(r1,r2)-.5)*.030; vec3 n1=nxy(texture2D(tAn,m*1.4+r1*9.).rgb,.35); n1.xy+=tilt; n1.xy+=(texture2D(tDetail,m*.21).rg-.5)*.045; vec3 n2=nxy(un,1.2);
    sN=mix(n1,n2,loss*.9); sN=normalize(mix(sN,vec3((d2.rg-.5)*.006,1.),wet)); sUv=m; sH=((1.-loss)*.0016-seam*.0010*(1.-loss))*(1.-wet)+d1.g*.00010*(1.-wet);`,
  ceil: /* glsl */`
    vec2 m=vec2(vM.x,1.-vM.y); vec2 mu=vec2(m.x/17.,m.y/2.1);
    vec3 mk=texture2D(tMask,mu).rgb; vec3 d1=texture2D(tDetail,m*1.7).rgb; vec3 d2=texture2D(tDetail,m*.4).rgb;
    vec3 pc=texture2D(tAc,m*.55+.4).rgb; vec3 pn=texture2D(tAn,m*.55+.4).rgb; vec3 uc=texture2D(tBc,m*.6).rgb; vec3 un=texture2D(tBn,m*.6).rgb;
    float v=mk.r+(d1.r-.5)*.09+(.55-pc.g)*.06-uLoss; float bare=smoothstep(-.004,.006,v);
    vec3 col=vec3(.50,.47,.385)*(.84+.3*d2.r)*(.72+.56*pc.r)*(1.-.55*smoothstep(.36,.16,pc.r)); col=mix(col,mix(vec3(dot(uc,vec3(.4,.45,.15))),uc,.35)*.8,bare);
    col*=1.-.55*smoothstep(.0,.006,v)*smoothstep(.04,.004,v);
    float st=mk.g*(.55+.8*d1.r); col*=mix(vec3(1.),vec3(.44,.28,.125),clamp(st,0.,1.)*.92); float mo=mk.b*(.4+1.2*d1.r); col*=mix(vec3(1.),vec3(.13,.13,.115),clamp(mo,0.,1.)*.8);
    diffuseColor.rgb=col; sRough=mix(.78,.94,bare); sMetal=0.; sN=normalize(mix(nxy(pn,1.4),nxy(un,1.2),bare)); sUv=m; sH=(1.-bare)*.0016;`,
  steel: /* glsl */`
    vec2 m=vM; vec3 d1=texture2D(tDetail,m*1.35).rgb; vec3 d2=texture2D(tDetail,m*.31+.17).rgb; vec3 d3=texture2D(tDetail,vec2(m.y,m.x)*2.6+.5).rgb; vec3 sc=texture2D(tAc,m*.9).rgb;
    // vertical grain: three widths of the same streaked noise, faded with distance so it never shimmers
    float px=max(fwidth(m.x),1e-5), wob=(d2.g-.5)*.02; float grain=(line1(m.x*41.+wob*40.,m.y*.7)-.5)*.10+(line1(m.x*260.,m.y*1.3)-.5)*.75*smoothstep(.004,.0012,px)+(line1(m.x*820.,m.y*2.1)-.5)*.9*smoothstep(.0014,.0004,px);
    // damage: long key scratches, short scuffs at hand and trolley height, dents that bend the reflection
    float hi=exp(-pow((vWPos.y-.95)/.30,2.)), lo=exp(-pow((vWPos.y-.32)/.16,2.));
    float s1=d1.b,s2=d3.b*(.35+.9*hi),s3=texture2D(tDetail,vec2(m.x*.55,m.y*3.4)+.37).b*lo*1.3,s4=texture2D(tDetail,mat2(.86,.5,-.5,.86)*m*2.1+.71).b*(.3+.8*hi); float scr=clamp(s1*.8+s2+s3+s4*.8,0.,1.);
    float grime=clamp((d2.r-.45)*.22+(1.-smoothstep(.0,.55,vWPos.y))*.5*(.35+d1.r)+smoothstep(2.0,2.36,vWPos.y)*.22,0.,1.); float hand=exp(-pow((vWPos.y-1.12)/.30,2.))*smoothstep(.45,.8,d1.r)*.30;
    float seam=smoothstep(.0035,.0012,abs(fract(vWPos.y/.93+.13)-.5)*.93)*step(vWPos.y,2.2)*max(step(1.292,abs(vWPos.x)),step(2.86,vWPos.z));
    vec3 col=diffuse*(.90+.20*sc.r)*(1.+.22*grain); col=mix(col,vec3(.80,.81,.80),scr*.55); col=mix(col,vec3(.052,.049,.043),grime*.55); col*=1.-.78*seam;
    float rst=smoothstep(.86,.99,d2.r+d1.r*.10)*smoothstep(.55,.02,vWPos.y); col=mix(col,vec3(.12,.062,.03)*(.6+.8*d1.r),rst*.8);
    diffuseColor.rgb=col; sMetal=metalness*(1.-grime*.40)*(1.-rst); sRough=clamp(roughness+.05+(sc.b-.5)*.35+grain*.10+grime*.30+hand*.34-scr*.10,.16,.95); sRough=mix(sRough,.9,rst);
    vec3 nn=nxy(texture2D(tAn,m*.9).rgb,.55); nn.x+=grain*.15; nn.xy+=(texture2D(tDetail,m*.155+.4).rg-.5)*.055+(d2.gr-.5)*.012; sN=normalize(nn); sUv=m; sH=-scr*.00020-rst*d1.r*.0002;`,
  rubber: /* glsl */`
    vec2 m=vM; vec3 d1=texture2D(tDetail,m*1.8).rgb; vec3 d2=texture2D(tDetail,m*.45).rgb; vec2 g=fract(m/.032)-.5; float stud=smoothstep(.36,.26,length(g));
    float wear=smoothstep(.35,.75,d2.r); vec3 col=mix(vec3(.022),vec3(.052,.049,.044),wear); col=mix(col,vec3(.11,.095,.072),smoothstep(.5,.95,d1.r)*(1.-stud*.7)*.6);
    diffuseColor.rgb=col; sRough=mix(.55,.86,1.-wear*stud); sMetal=0.; sN=nxy(texture2D(tAn,m).rgb,.8); sUv=m; sH=stud*.0012*(1.-wear*.4);`,
  door: /* glsl */`
    vec2 m=vM; vec3 d1=texture2D(tDetail,m*1.6).rgb; vec3 d2=texture2D(tDetail,m*.5+.2).rgb; vec3 pc=texture2D(tAc,m*.8).rgb; vec3 pn=texture2D(tAn,m*.8).rgb;
    vec3 col=diffuse*(.62+.76*pc.r)*(.8+.4*d2.r); float chip=smoothstep(.985,1.0,d1.r*.72+d2.r*.42+d1.b*.22); col=mix(col,vec3(.20,.16,.115)*(.6+.8*d1.g),chip); col=mix(col,col*.35,smoothstep(.6,.0,vWPos.y)*.55*(.4+d1.r)); col=mix(col,col*1.7+.01,d1.b*.35);
    diffuseColor.rgb=col; sMetal=0.; sRough=mix(clamp(roughness+(pc.b-.5)*.5+(d1.g-.5)*.12,.2,.95),.9,chip); sN=nxy(pn,.9); sUv=m; sH=(1.-chip)*.0005;`,
  plain: /* glsl */`
    vec2 m=vM; vec3 d1=texture2D(tDetail,m*2.1).rgb; vec3 d2=texture2D(tDetail,m*.6).rgb; vec3 col=diffuse*(.72+.5*d1.r); float dust=clamp(vWN.y,0.,1.)*.6+smoothstep(.65,.95,d2.r)*.35; col=mix(col,vec3(.16,.14,.11)*(.6+.7*d1.r),dust*.7); 
    diffuseColor.rgb=col; sMetal=metalness*(1.-dust); sRough=clamp(mix(roughness+(d1.r-.5)*.25,.92,dust),.08,1.); sN=vec3(0.,0.,1.); sUv=m; sH=d1.r*.00035;`,
  chips: /* glsl */`
    vec3 d1=texture2D(tDetail,vWPos.xz*3.+vWPos.y).rgb; vec3 vc=pow(vColor.rgb,vec3(1.25)); float vl=dot(vc,vec3(.33,.45,.22)); vc=mix(vl*mix(vec3(.90,1.03,.90),vec3(1.10,1.01,.78),smoothstep(.06,.2,vl)),vc,.18); diffuseColor.rgb=vc*(.62+.55*d1.r)*(gl_FrontFacing?1.:.72); sMetal=0.; sRough=.82; sN=vec3(0.,0.,1.); sUv=vWPos.xz; sH=0.;`,
  water: /* glsl */`
    vec2 p=vWPos.xz; float t=uTime; vec3 a=texture2D(tDetail,p*.31+vec2(t*.010,t*.006)).rgb, b=texture2D(tDetail,p*.57-vec2(t*.007,-t*.012)).rgb;
    vec2 g=(a.rg-.5)*.016+(b.gr-.5)*.012;
    // rings where the ceiling still drips
    for(int i=0;i<3;i++){ vec3 D=i==0?vec3(.34,-8.62,2.3):i==1?vec3(-.38,-9.55,3.1):vec3(.16,-10.4,1.7); float ph=fract(t/D.z+float(i)*.37); vec2 q=p-D.xy; float r=length(q), R=ph*.6; float w=exp(-pow((r-R)/.016,2.))*(1.-ph)*(1.-ph); g+=q/max(r,1e-3)*w*.07*sin((r-R)*120.); }
    diffuseColor.rgb=vec3(.050,.050,.036); sRough=.03; sMetal=0.; sN=normalize(vec3(g,1.)); sUv=p; sH=0.;`,
  prop: /* glsl */`
    vec3 d1=texture2D(tDetail,vWPos.xz*1.7+vWPos.yy).rgb; float dust=clamp(vWN.y,0.,1.)*.55*(.4+d1.r); diffuseColor.rgb=mix(diffuseColor.rgb*vec3(.72,.70,.66),vec3(.17,.15,.12),dust);`,
};

const SOOT = /* glsl */`
    vec3 q_=texture2D(tDetail,vec2(-vWPos.z,vWPos.y)*.55+vWPos.x*.3+.21).rgb, q2_=texture2D(tDetail,vec2(-vWPos.z,vWPos.y)*2.3+vWPos.x).rgb; float zz_=-vWPos.z;
    float heart_=smoothstep(4.5,7.5,zz_)*smoothstep(13.,10.,zz_); float soot_=clamp(.12+.78*smoothstep(.7,2.3,vWPos.y)+heart_*.35+(q_.r-.5)*.6,0.,1.);
    float char_=smoothstep(.62,.80,heart_*.55+q_.g*.45+smoothstep(.8,2.2,vWPos.y)*.25);`;
const TIDE = /* glsl */`
    vec3 t_=texture2D(tDetail,vec2(-vWPos.z,vWPos.y)*.7+vWPos.x*.2+.5).rgb; float tide_=.52+(t_.r-.5)*.07; float below_=smoothstep(tide_+.012,tide_-.02,vWPos.y), mark_=exp(-pow((vWPos.y-tide_)/.016,2.));
    float wick_=smoothstep(tide_+.38+(t_.g-.5)*.34,tide_,vWPos.y)*(1.-below_), film_=smoothstep(uVar.y+.11,uVar.y+.01,vWPos.y);`;
const VARIANT: Partial<Record<Kind, string>> = {
  wall: /* glsl */`
    if(uVar.z>.5&&vWPos.y<1.006){
      // laundry: ceramic tile up to the dado, grimy grout, a few gone to bare adhesive
      vec2 p=vec2(-vWPos.z,vWPos.y); vec2 tc=p/.152+vec2(vWPos.x*3.1,0.); vec2 id=floor(tc), f=fract(tc); vec2 e=min(f,1.-f)*.152; float ed=min(e.x,e.y);
      float r=h21(id), r2=h21(id+9.1); vec3 d=texture2D(tDetail,p*1.7).rgb; float gone=step(.93,r)*step(.25,vWPos.y), crack=smoothstep(.006,.0,abs((f.x-.5)*.152-(f.y-.5)*.06*(r2-.5)))*step(.88,r2);
      float drip=smoothstep(.55,.85,texture2D(tDetail,vec2(p.x*3.,p.y*.08)).g)*smoothstep(.2,1.,vWPos.y); float grime=clamp(smoothstep(.6,.0,vWPos.y)*.9+(d.r-.5)*.6+drip*.5,0.,1.); float gr=smoothstep(.0028,.0011,ed);
      vec3 tile=vec3(.50,.49,.44)*(.90+.12*r)*mix(1.,.45,grime*.7); vec3 grout=vec3(.16,.15,.13)*(.7+.5*d.g);
      vec3 col=mix(tile,grout,gr); col=mix(col,vec3(.30,.29,.26)*(.7+.5*d.r),gone); col*=1.-.6*crack;
      diffuseColor.rgb=col; sRough=mix(mix(.10+.06*d.b,.9,gr),.95,max(gone,grime*.5)); sMetal=0.;
      vec2 tilt=(vec2(r,r2)-.5)*.02; sN=normalize(vec3(tilt+(d.gr-.5)*.01,1.)); sH=(1.-gr)*.0012*(1.-gone)+smoothstep(.006,.0,ed)*.0006;
    }
    if(uVar.x>.5){ ${SOOT}
      diffuseColor.rgb=mix(diffuseColor.rgb*vec3(.62,.55,.45),vec3(.030,.027,.024)*(.75+.5*q2_.r),soot_); sRough=mix(sRough,.97,soot_);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.011,.009,.008),char_); sRough=mix(sRough,.48,char_*smoothstep(.45,.7,q2_.g));
      float st_=smoothstep(.72,.95,texture2D(tDetail,vec2(-vWPos.z*1.7+vWPos.x,vWPos.y*.07)).g)*smoothstep(2.4,.7,vWPos.y)*(1.-char_);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.075,.07,.062),st_*.55); sRough=mix(sRough,.42,st_*.5); }
    if(uVar.y>0.){ ${TIDE}
      diffuseColor.rgb*=mix(1.,.5,below_)*mix(1.,.78,wick_); diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.78,.88,.58),below_*.55);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.30,.26,.18)*(.7+.6*t_.b),mark_*.85); diffuseColor.rgb*=mix(1.,.55,film_); sRough=mix(sRough,.16,film_); sRough=mix(sRough,.75,below_*.3*(1.-film_)); }`,
  floor: /* glsl */`
    if(uVar.x>.5){ vec3 q=texture2D(tDetail,vWPos.xz*.6+.13).rgb, q2=texture2D(tDetail,vWPos.xz*2.7+.3).rgb; float ash=clamp(.5+(q.r-.5)*.9+smoothstep(.55,.95,abs(vWPos.x))*.35,0.,1.);
      diffuseColor.rgb=mix(diffuseColor.rgb*.3,vec3(.20,.195,.185)*(.6+.8*q2.r),ash); sRough=mix(sRough,.96,ash); sN=normalize(mix(sN,vec3(0.,0.,1.),ash*.6));
      float pud=smoothstep(.58,.64,q.g+(q2.b-.5)*.07)*(1.-smoothstep(.65,.95,abs(vWPos.x))); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.011,.010,.009),pud*.92); sRough=mix(sRough,.035,pud); sN=normalize(mix(sN,vec3(0.,0.,1.),pud)); sH*=1.-pud; }
    if(uVar.y>0.){ diffuseColor.rgb*=vec3(.30,.33,.25); sRough=.93; }`,
  ceil: /* glsl */`
    if(uVar.x>.5){ ${SOOT} diffuseColor.rgb=mix(diffuseColor.rgb*.25,vec3(.016,.014,.012)*(.75+.5*q2_.r),.85+.15*soot_); sRough=mix(.95,.5,char_*smoothstep(.4,.7,q2_.g)); }
    if(uVar.y>0.){ vec3 q=texture2D(tDetail,vWPos.xz*.33+.71).rgb, q2=texture2D(tDetail,vWPos.xz*1.9).rgb; float st=smoothstep(.42,.62,q.r+smoothstep(7.,9.5,-vWPos.z)*smoothstep(12.,10.,-vWPos.z)*.3);
      float ring=smoothstep(.02,.0,abs(q.r+smoothstep(7.,9.5,-vWPos.z)*.3-.44)); diffuseColor.rgb*=mix(vec3(1.),vec3(.52,.38,.21)*(.8+.4*q2.r),st*.85); diffuseColor.rgb*=1.-.45*ring;
      float drip=smoothstep(.6,.75,q2.g)*st; sRough=mix(sRough,.2,drip); diffuseColor.rgb*=mix(1.,.6,drip); }`,
};
const VARIANT_OTHER = /* glsl */`
    if(uVar.x>.5){ ${SOOT} diffuseColor.rgb=mix(diffuseColor.rgb*.45,vec3(.020,.018,.016)*(.7+.6*q2_.g),soot_*.85); sRough=mix(sRough,.93,soot_*.7); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.011,.009,.008),char_*.7); }
    if(uVar.y>0.){ ${TIDE} diffuseColor.rgb*=mix(1.,.55,below_); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.16,.12,.07),mark_*.6); diffuseColor.rgb*=mix(1.,.6,film_); sRough=mix(sRough,.2,film_); }`;

export function surface(o: SurfaceOpts): THREE.MeshStandardMaterial {
  const mat = o.base ?? new THREE.MeshStandardMaterial();
  if (o.color !== undefined) mat.color.set(o.color);
  if (o.roughness !== undefined) mat.roughness = o.roughness;
  if (o.metalness !== undefined) mat.metalness = o.metalness;
  if (o.lm) { mat.lightMap = o.lm; }
  if (o.env) { mat.envMap = o.env; mat.envMapIntensity = 1; }
  if (o.kind === 'chips') { mat.vertexColors = true; mat.side = THREE.DoubleSide; }
  if (o.kind === 'water') { mat.transparent = true; mat.blending = THREE.CustomBlending; mat.blendSrc = THREE.OneFactor; mat.blendDst = THREE.OneMinusSrcAlphaFactor; mat.depthWrite = true; }
  const mirror = !!o.refl, upright = !!o.refl?.upright, prop = o.kind === 'prop';
  const t = o.tex ?? {}, none = t.detail!;
  const u: Record<string, THREE.IUniform> = {
    ...light, uLmRange: o.lmU ?? { value: new THREE.Vector3(...(o.lmRange ?? [0, 0, 0])) }, uEnvScale: o.envScale ?? { value: 1 },
    uBoxMin: { value: o.box?.min ?? new THREE.Vector3(-1e3, -1e3, -1e3) }, uBoxMax: { value: o.box?.max ?? new THREE.Vector3(1e3, 1e3, 1e3) }, uBoxPos: { value: o.box?.pos ?? new THREE.Vector3() },
    tMask: { value: o.mask ?? none }, tDetail: { value: t.detail }, tAc: { value: t.ac ?? none }, tAn: { value: t.an ?? none }, tBc: { value: t.bc ?? none }, tBn: { value: t.bn ?? none },
    uLoss: { value: o.loss ?? .655 }, tSign: { value: o.sign?.tex ?? none }, uSign: { value: o.sign?.rect ?? new THREE.Vector4(-99, -99, 1, 1) },
  };
  if (mirror) { u.tRefl = o.refl!.tex; u.uReflMat = o.refl!.mat; u.uReflMix = o.refl!.mix ?? { value: 1 }; }
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    const def = mirror ? '#define MIRROR\n' : '';
    s.vertexShader = def + s.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_PARS)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vec4 wp_=modelMatrix*vec4(transformed,1.); vWPos=wp_.xyz; vWN=normalize(mat3(modelMatrix)*objectNormal); vM=uv;
        #ifdef MIRROR
        vRefl=uReflMat*wp_;
        #endif`)
      .replace('#include <uv_pars_vertex>', '#include <uv_pars_vertex>');
    let f = s.fragmentShader.replace('#include <common>', '#include <common>\n' + GLSL_LIGHT + FRAG_PARS);
    f = f.replace('#include <map_fragment>', `${prop ? '#include <map_fragment>\n' : ''} float sRough=roughness,sMetal=metalness,sH=0.; vec3 sN=vec3(0.,0.,1.); vec2 sUv=vM;\n{${BODY[o.kind]}}${o.set === 'corr' && o.kind !== 'water' ? '\n{' + (VARIANT[o.kind] ?? VARIANT_OTHER) + '}' : ''}`);
    if (o.kind === 'chips') f = f.replace('#include <color_fragment>', '');
    if (!prop) {
      f = f.replace('#include <roughnessmap_fragment>', 'float roughnessFactor=sRough;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor=sMetal;')
        .replace('#include <normal_fragment_maps>', 'normal=normalize(tbnOf(normal,sUv)*sN); if(sH!=0.) normal=bumpBy(normal,sH);');
    }
    let begin = THREE.ShaderChunk.lights_fragment_begin;
    if (o.set === 'cab') begin = begin.replace(/#if \( NUM_SPOT_LIGHTS > 0 \) && defined\( RE_Direct \)/, '#if 0');
    if (o.kind === 'steel' && o.set === 'none') begin += '\n reflectedLight.directSpecular*=.22;';
    f = f.replace('#include <lights_fragment_begin>', begin);
    f = f.replace('#include <lights_fragment_maps>', /* glsl */`
      vec3 Ng_=normalize(vWN)*(gl_FrontFacing?1.:-1.); vec3 Nw_=toWorld(geometryNormal); vec3 Vw_=toWorld(geometryViewDir); vec3 Rw_=reflect(-Vw_,Nw_);
      vec3 E_=vec3(0.);
      #ifdef USE_LIGHTMAP
      vec3 lt_=texture2D(lightMap,vLightMapUv).rgb; E_=lt_*lt_*uLmRange;${o.set === 'cab' ? ' E_*=.50;' : ''}
      #endif
      ${o.set === 'none' ? 'E_=vec3(.10,.012,.0);' : ''}
      // baked irradiance is per texel; bend it by the detail normal towards each group's source
      vec3 pT=closestOnTube(vWPos)-vWPos; float d2T=dot(pT,pT); vec3 lT=pT*inversesqrt(d2T); vec3 pW=uWindow-vWPos; vec3 lW=normalize(pW); vec3 pL=uLamp-vWPos; float d2L=dot(pL,pL); vec3 lL=pL*inversesqrt(d2L);
      float bT=clamp((dot(Nw_,lT)+.25)/(max(dot(Ng_,lT),0.)+.25),0.,2.2), bW=clamp((dot(Nw_,lW)+.3)/(max(dot(Ng_,lW),0.)+.3),0.,2.2), bL=${o.set === 'cab' ? 'clamp((dot(Nw_,lL)+.25)/(max(dot(Ng_,lL),0.)+.25),0.,2.2)' : '1.'};
      irradiance+=E_.r*bL*uGroup[0]+E_.g*bT*uGroup[1]+E_.b*bW*uGroup[2];
      // glossy response to the tube (representative point), shadowed by what the bake says actually arrives
      { vec3 ps=tubeForSpec(vWPos,Rw_)-vWPos; float ds=dot(ps,ps); vec3 ls=ps*inversesqrt(ds); float e0=1./(d2T+.12); float vis=clamp(E_.g/(e0*max(dot(Ng_,lT),.06))*1.1,0.,1.); vec3 lv=toView(ls); reflectedLight.directSpecular+=uGroup[1]*vis*(1./(ds+.12))*saturate(dot(geometryNormal,lv))*BRDF_GGX(lv,geometryViewDir,geometryNormal,material); }
      ${o.set === 'cab' ? '{ vec3 lv=toView(lL); float vis=clamp(E_.r*d2L/max(dot(Ng_,lL),.08),0.,1.); PhysicalMaterial ms=material; ms.roughness=clamp(material.roughness+.16,.30,1.); reflectedLight.directSpecular+=uGroup[0]*.24*vis/(d2L+.05)*saturate(dot(geometryNormal,lv))*BRDF_GGX(lv,geometryViewDir,geometryNormal,ms); }' : ''}
      vec3 rad_=vec3(0.);
      #ifdef USE_ENVMAP
      { vec3 rv=normalize(mix(Rw_,Nw_,pow4(material.roughness))); vec3 fp=(uBoxMax-vWPos)/rv, fn=(uBoxMin-vWPos)/rv; vec3 fm=max(fp,fn); float fd=min(min(fm.x,fm.y),fm.z); vec3 hit=vWPos+rv*max(fd,0.); vec3 rr=hit-uBoxPos; rad_=textureLod(envMap,envMapRotation*rr,roughnessToMip(material.roughness)).rgb*uEnvScale; 
        float occ=clamp(dot(E_,vec3(1.))*3.5,.15,1.); rad_*=occ${o.kind === 'steel' ? '*1.9' : ''}; }
      #endif
      #ifdef MIRROR
      { vec2 ruv=vRefl.xy/vRefl.w; vec3 nd=Nw_-Ng_*dot(Nw_,Ng_); float dist=length(cameraPosition-vWPos); ruv+=vec2(nd.x,${upright ? 'nd.y' : 'nd.z*.6'})*(.55/max(dist,.6)); float lod=${upright ? '3.1+1.6*material.roughness' : 'clamp(pow(material.roughness,.62)*8.2-.55,0.,7.)'}; vec3 mr=textureLod(tRefl,ruv,lod).rgb; float k=${upright ? '1.-.45*smoothstep(.45,.9,material.roughness)' : 'smoothstep(.80,.45,material.roughness)'}; rad_=mix(rad_${upright ? '' : '*.5'},mr${upright ? '*1.5' : ''},k*uReflMix); }
      #endif
      radiance+=rad_;`);
    if (o.kind === 'water') f = f.replace('#include <opaque_fragment>', 'float F_=.02+.98*pow(1.-saturate(dot(geometryNormal,geometryViewDir)),5.); float A_=mix(.74,1.,F_); gl_FragColor=vec4(totalDiffuse*A_+totalSpecular,A_);');
    s.fragmentShader = def + f;
  };
  mat.customProgramCacheKey = () => `${o.kind}|${o.set}|${mirror}${upright}|${!!o.env}`;
  return mat;
}
