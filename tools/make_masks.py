"""Unique (non-repeating) wear masks for each corridor surface, plus tiling detail textures.
Walls   : R paint loss potential  G grime  B water staining
Floor   : R tile loss potential   G dirt   B standing water
Ceiling : R paint loss potential  G brown tide marks  B mould / soot"""
import numpy as np,os,json
from PIL import Image
from scipy.ndimage import gaussian_filter as gf, map_coordinates as mc
from scipy.spatial import cKDTree
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); OUT=ROOT+'/public/assets/env'; os.makedirs(OUT,exist_ok=True)
L,H,W=17.0,2.45,2.1; PX=240
DOORS={'L':[2.9,6.1,10.6],'R':[4.3,7.6,11.8]}          # centres along the corridor, metres from the lift
LEAKS=[('L',1.35,.22),('L',8.2,.3),('R',2.75,.26),('R',5.75,.2),('R',9.6,.35)]
json.dump(dict(doors=DOORS,L=L,H=H,W=W),open(OUT+'/layout.json','w'))
def rank(a): 
    s=np.sort(a.ravel()[::7]); return np.interp(a,s,np.linspace(0,1,s.size)).astype(np.float32)
def noise(r,sh,m):                                      # band noise with feature size m metres
    return rank(gf(r.standard_normal(sh).astype(np.float32),m*PX*.38,mode='wrap'))
def fbm(r,sh,m,o=4,g=.55):
    t=np.zeros(sh,np.float32);a=1;s=0
    for i in range(o): t+=a*noise(r,sh,m/2**i);s+=a;a*=g
    return rank(t/s)
def cells(r,sh,size):                                    # cracked-paint polygons: id noise + distance to edge
    n=int(sh[0]*sh[1]/(size*PX)**2); p=r.random((n,2))*sh
    y,x=np.mgrid[:sh[0],:sh[1]].astype(np.float32); w=size*PX*.35
    y+=(noise(r,sh,size*.9)-.5)*w*2; x+=(noise(r,sh,size*.9)-.5)*w*2
    d,i=cKDTree(p).query(np.stack([y.ravel(),x.ravel()],1),k=2,workers=-1)
    return r.random(n)[i[:,0]].reshape(sh).astype(np.float32),((d[:,1]-d[:,0])/(size*PX)).reshape(sh).astype(np.float32)
def ss(a,b,x): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
def save(n,*c):
    Image.fromarray((np.clip(np.stack(c,-1),0,1)*255+.5).astype(np.uint8)).save(f'{OUT}/{n}.webp',quality=92,method=5)
def wall(side,seed):
    r=np.random.default_rng(seed); sh=(int(H*PX),int(L*PX)); z,y=np.mgrid[:sh[0],:sh[1]].astype(np.float32); z=H-(z+.5)/PX; y=(y+.5)/PX
    c1,_=cells(r,sh,.055); c2,_=cells(r,sh,.16)
    big=fbm(r,sh,1.5,3); mid=fbm(r,sh,.34,3); fine=fbm(r,sh,.06,2)
    band=np.exp(-((z-1.55)/.55)**2)*.16+ss(1.9,2.45,z)*.10-ss(.95,.75,z)*.16+ss(.28,.02,z)*.2
    v=.40*big+.27*mid+.10*fine+.13*c2+.10*c1+band-.08
    leak=np.zeros(sh,np.float32); tide=np.zeros(sh,np.float32)
    for s,yy,w in LEAKS:
        if s!=side: continue
        wob=(noise(r,sh,.25)-.5)*.22; d=np.abs(y-yy+wob)/(w*(1.1+.5*(H-z)*.3)); reach=ss(.15,1.6,z+(mid-.5)*.8)
        leak=np.maximum(leak,np.exp(-d**2*1.6)*reach); tide=np.maximum(tide,np.exp(-((d-1.25)/.13)**2)*reach)
        v+=np.exp(-d**2)*ss(.9,2.45,z)*.17
    streak=rank(gf(r.standard_normal(sh).astype(np.float32),(PX*.32,PX*.009),mode='wrap'))
    drip=ss(.62,.95,streak)*ss(.4,.75,noise(r,sh,.8))
    g=ss(.45,.0,z)*.75*(.5+.6*mid)+np.exp(-((z-1.12)/.22)**2)*.22*big+drip*.5*ss(.2,2.4,z)+ss(.55,1,big)*.22+ss(2.28,2.45,z)*.5*(.4+mid)
    for dd in DOORS[side]:
        g+=np.exp(-((np.abs(y-dd)-.52)/.07)**2)*.35*ss(2.3,1.9,z)*(.4+fine)
    g+=np.exp(-((y-.02)/.10)**2)*.4
    save(f'wall{side}_mask',v,g,np.clip(leak*(.55+.5*streak)+tide*.55,0,1)); return v
def planar(kind,seed):
    r=np.random.default_rng(seed); sh=(int(W*PX),int(L*PX)); x,y=np.mgrid[:sh[0],:sh[1]].astype(np.float32); x=(x+.5)/PX-W/2; y=(y+.5)/PX
    big=fbm(r,sh,1.3,3); mid=fbm(r,sh,.3,3); fine=fbm(r,sh,.05,2); c1,_=cells(r,sh,.07); edge=ss(.62,1.03,np.abs(x+(mid-.5)*.25))
    if kind=='floor':
        v=.42*big+.3*mid+.12*fine+.12*c1+edge*.2-.10
        path=np.exp(-((x+(big-.5)*.3)/.42)**2)
        g=.32+.5*edge+.32*mid-.34*path+.2*(big-.5)
        wet=ss(.50,.60,.6*big+.4*mid+.10*np.exp(-((y-2.6)/1.4)**2)+.06*np.exp(-((y-6.2)/1.2)**2)-edge*.12)
        damp=ss(.30,.62,.6*big+.4*mid)*.4
        save('floor_mask',v,g,np.maximum(wet,damp))
    else:
        v=.45*big+.3*mid+.1*fine+.15*c1-.03
        st=np.zeros(sh,np.float32); ring=np.zeros(sh,np.float32)
        for s,yy,w in LEAKS+[('C',4.0,.35),('C',12,.5)]:
            cx={'L':-W/2,'R':W/2,'C':.2}[s]; d=np.hypot((x-cx),(y-yy)*.8)/(w*2.1)+(mid-.5)*.5+(fine-.5)*.08
            st=np.maximum(st,ss(1.05,.5,d)*.6)
            for q,a in((1.0,.9),(.8,.5),(.62,.35)): ring=np.maximum(ring,np.exp(-((d-q)/.035)**2)*a)
            v+=ss(1,.2,d)*.22
        soot=np.exp(-((y-4.6)/.8)**2-(x/.3)**2)*.45*(.5+mid)
        save('ceil_mask',v,np.clip(st+ring,0,1),np.clip(soot+ss(.7,1,big)*ss(.5,1,mid)*.7,0,1))
    return v
import sys
vL=wall('L',11); vR=wall('R',23); vF=planar('floor',5); vC=planar('ceil',8)
np.savez_compressed(ROOT+'/assets-src/masks.npz',L=vL,R=vR,F=vF,C=vC)
for n,v in(('L',vL),('R',vR),('F',vF),('C',vC)): print(n,'area lost at .5: %.2f'%(v>.5).mean(),'mean %.2f'%v.mean())
# tiling noise used to break up edges and roughness at close range: R fine fbm, G speckle, B scratches
r=np.random.default_rng(3); n=1024; PX=512
f=fbm(r,(n,n),.25,5); sp=rank(gf(r.standard_normal((n,n)),1.2,mode='wrap'))
from PIL import ImageDraw
im=Image.new('L',(n*2,n*2),0); d=ImageDraw.Draw(im)
for _ in range(1500):
    x,y=r.random(2)*n*2; a=r.normal(np.pi/2,.5) if r.random()<.6 else r.random()*np.pi; l=r.exponential(120)+8; b=int(50+200*r.random()**2)
    for ox in(-2*n,0,2*n):
        for oy in(-2*n,0,2*n): d.line((x+ox,y+oy,x+ox+np.cos(a)*l,y+oy+np.sin(a)*l),fill=b,width=1 if r.random()<.85 else 2)
save('detail',f,sp,np.asarray(im.resize((n,n),Image.BOX),np.float32)/255*1.8)
# pore / skin micro normal, tiling
h=-gf((r.random((n,n))>.985).astype(np.float32),2.0,mode='wrap')*5+gf(r.standard_normal((n,n)),2.2,mode='wrap')*.55+gf(r.standard_normal((n,n)),7,mode='wrap')*1.2
gx=(np.roll(h,-1,1)-np.roll(h,1,1)); gy=(np.roll(h,-1,0)-np.roll(h,1,0)); k=1/np.std(gx)*.28
nn=np.stack([-gx*k,gy*k,np.ones_like(gx)],-1); nn/=np.linalg.norm(nn,axis=-1,keepdims=True); save('pores',*(nn*.5+.5).transpose(2,0,1))
