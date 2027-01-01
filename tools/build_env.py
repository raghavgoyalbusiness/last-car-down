"""Builds the freight cab and one corridor: a shared shell (walls, doors, services) plus the dressing of one variant.
usage: LCD_VARIANT=residential|laundry|flooded|burned bpy build_env.py
Builds the freight cab and the residential corridor (metres, Z up; corridor runs +Y, cab sits at -Y).
Everything static gets a second UV set for the baked light. Output: assets-src/env.blend"""
import bpy,bmesh,json,os,math,random,numpy as np
from mathutils import Vector,Matrix,noise,Euler
from mathutils.bvhtree import BVHTree
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LAY=json.load(open(ROOT+'/public/assets/env/layout.json')); L,H,W=LAY['L'],LAY['H'],LAY['W']; HW=W/2
MK=np.load(ROOT+'/assets-src/masks.npz'); LOSS=.655; DADO=1.0
VARS=['residential','laundry','flooded','burned']; VAR=os.environ.get('LCD_VARIANT','residential'); VI=VARS.index(VAR); WATER=.055
random.seed(7); rnd=random.random; uni=random.uniform; gau=random.gauss
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene; col=sc.collection
MATS={}
ALB=dict(wallL=None,wallR=None,floor=(.17,.16,.13),ceil=(.5,.48,.42),trim=(.05,.045,.04),door=(.13,.09,.07),steel=(.34,.34,.33),rubber=(.04,.04,.04),
 enamel=(.55,.55,.5),pipe=(.3,.29,.27),chips=(.4,.37,.3),paper=(.55,.52,.44),brass=(.35,.28,.14),dark=(.02,.02,.02),tube=(.8,.8,.8),lamp=(.8,.8,.7),plastic=(.12,.12,.11))
WALLC=dict(residential=((.10,.13,.10),(.46,.42,.32)),laundry=((.50,.53,.52),(.44,.43,.38)),flooded=((.07,.09,.07),(.34,.31,.25)),burned=((.03,.028,.025),(.045,.04,.035)))
if VAR=='burned': ALB.update(ceil=(.035,.032,.03),door=(.025,.02,.018),floor=(.06,.056,.05),trim=(.02,.02,.02),enamel=(.10,.095,.09),pipe=(.06,.058,.055),plaster2=(.05,.05,.05))
if VAR=='flooded': ALB.update(ceil=(.36,.33,.27),floor=(.10,.10,.08))
ALB.update(glass=(.03,.035,.035),cloth=(.52,.51,.47),wire=(.25,.25,.24))
def mat(n):
    if n in MATS: return MATS[n]
    m=bpy.data.materials.new(n); m.use_nodes=True; nt=m.node_tree; b=nt.nodes['Principled BSDF']; b.inputs['Roughness'].default_value=.8; b.inputs['Specular IOR Level'].default_value=.2
    c=ALB.get(n)
    if c: b.inputs['Base Color'].default_value=(*c,1)
    elif n in('wallL','wallR'):
        g=nt.nodes.new('ShaderNodeNewGeometry'); s=nt.nodes.new('ShaderNodeSeparateXYZ'); k=nt.nodes.new('ShaderNodeMath'); k.operation='GREATER_THAN'; k.inputs[1].default_value=DADO
        x=nt.nodes.new('ShaderNodeMix'); x.data_type='RGBA'; x.inputs[6].default_value=(*WALLC[VAR][0],1); x.inputs[7].default_value=(*WALLC[VAR][1],1)
        nt.links.new(g.outputs['Position'],s.inputs[0]); nt.links.new(s.outputs[2],k.inputs[0]); nt.links.new(k.outputs[0],x.inputs[0]); nt.links.new(x.outputs[2],b.inputs['Base Color'])
    MATS[n]=m; return m
class B:                                                      # accumulates loose geometry per (group, material)
    all={}
    def __init__(s): s.v=[];s.f=[];s.uv=[];s.sm=[];s.c=[]
def bucket(g,m): return B.all.setdefault((g,m),B())
def add(g,m,verts,faces,uvs,smooth=False,colr=(1,1,1)):
    b=bucket(g,m); o=len(b.v); b.v+=[tuple(v) for v in verts]; b.c+=[colr]*len(verts)
    for f,u in zip(faces,uvs): b.f.append([i+o for i in f]); b.uv.append(u); b.sm.append(smooth)
def boxuv(p,n):
    a=[abs(c) for c in n]; k=a.index(max(a)); return (p.y,p.z) if k==0 else (p.x,p.z) if k==1 else (p.x,p.y)
def addbm(g,m,bm,M=Matrix(),smooth=False,uvoff=(0,0),colr=(1,1,1),autosmooth=None):
    bm.transform(M); bm.normal_update(); vs=[v.co.copy() for v in bm.verts]; bm.verts.index_update()
    add(g,m,vs,[[v.index for v in f.verts] for f in bm.faces],[[(lambda t:(t[0]+uvoff[0],t[1]+uvoff[1]))(boxuv(v.co,f.normal)) for v in f.verts] for f in bm.faces],smooth,colr); bm.free()
def box(g,m,c,s,bev=.003,rot=(0,0,0),seg=1,colr=(1,1,1),uvoff=None):
    bm=bmesh.new(); bmesh.ops.create_cube(bm,size=1); bmesh.ops.scale(bm,vec=s,verts=bm.verts)
    if bev: bmesh.ops.bevel(bm,geom=bm.edges[:],offset=min(bev,min(s)*.45),segments=seg,affect='EDGES',profile=.5)
    addbm(g,m,bm,Matrix.Translation(c)@Euler(rot).to_matrix().to_4x4(),uvoff=uvoff or (rnd()*3,rnd()*3),colr=colr)
def cyl(g,m,a,b,r,n=12,caps=True,r2=None):
    a,b=Vector(a),Vector(b); d=b-a; bm=bmesh.new(); bmesh.ops.create_cone(bm,cap_ends=caps,segments=n,radius1=r,radius2=r2 if r2 is not None else r,depth=d.length)
    M=Matrix.Translation((a+b)/2)@d.to_track_quat('Z','Y').to_matrix().to_4x4(); bm.transform(M); bm.normal_update(); bm.verts.index_update(); ln=d.length; o=rnd()*3
    ax=d.normalized(); uvs=[]
    for f in bm.faces:
        q=[]
        cen=f.calc_center_median()
        for v in f.verts:
            t=(v.co-a).dot(ax); rad=(M.inverted()@v.co); an=math.atan2(rad.y,rad.x); ca=M.inverted()@cen; ac=math.atan2(ca.y,ca.x)
            while an-ac>math.pi: an-=2*math.pi
            while an-ac<-math.pi: an+=2*math.pi
            q.append((an*r+o,t+o) if abs(f.normal.dot(ax))<.9 else (rad.x+o,rad.y+o))
        uvs.append(q)
    add(g,m,[v.co.copy() for v in bm.verts],[[v.index for v in f.verts] for f in bm.faces],uvs,True); bm.free()
def tubepath(g,m,pts,r,n=10,bend=.06):                        # conduit with swept elbows
    pts=[Vector(p) for p in pts]; path=[pts[0]]
    for i in range(1,len(pts)-1):
        a,b,c=pts[i-1],pts[i],pts[i+1]; d1=(a-b).normalized(); d2=(c-b).normalized(); k=min(bend,(a-b).length*.45,(c-b).length*.45); p0,p2=b+d1*k,b+d2*k
        for t in np.linspace(0,1,6): path.append(p0*(1-t)**2+b*2*t*(1-t)+p2*t*t)
    path.append(pts[-1]); path=[q for a,b in zip(path,path[1:]) for q in [a.lerp(b,i/max(1,math.ceil((b-a).length/1.15))) for i in range(max(1,math.ceil((b-a).length/1.15)))]]+[path[-1]]; vs=[];fs=[];uv=[];ln=0;up=None;o=rnd()*3
    for i,p in enumerate(path):
        t=(path[min(i+1,len(path)-1)]-path[max(i-1,0)]).normalized()
        if up is None: up=t.orthogonal().normalized()
        up=(up-t*up.dot(t)).normalized(); s=t.cross(up)
        for k in range(n): a=2*math.pi*k/n; vs.append(p+(up*math.cos(a)+s*math.sin(a))*r)
    acc=[0]
    for i in range(1,len(path)): acc.append(acc[-1]+(path[i]-path[i-1]).length)
    for i in range(len(path)-1):
        for k in range(n):
            k2=(k+1)%n; fs.append([i*n+k,i*n+k2,(i+1)*n+k2,(i+1)*n+k]); c=2*math.pi*r/n; uv.append([(k*c+o,acc[i]+o),((k+1)*c+o,acc[i]+o),((k+1)*c+o,acc[i+1]+o),(k*c+o,acc[i+1]+o)])
    # emit in runs of at most ~1.2 m so no light-map island is long
    st=0
    while st<len(path)-1:
        en=st+1
        while en<len(path)-1 and acc[en+1]-acc[st]<1.2: en+=1
        add(g,m,vs[st*n:(en+1)*n],[[q-st*n for q in f] for f in fs[st*n:en*n]],uv[st*n:en*n],True); st=en
def grid(g,m,us,vs_,fn,uvfn,skip=None,flip=False):
    V=[];idx={};F=[];U=[]
    for i,u in enumerate(us):
        for j,v in enumerate(vs_): idx[i,j]=len(V); V.append(fn(u,v))
    for i in range(len(us)-1):
        for j in range(len(vs_)-1):
            if skip and skip((us[i]+us[i+1])/2,(vs_[j]+vs_[j+1])/2): continue
            q=[(i,j),(i+1,j),(i+1,j+1),(i,j+1)]; q=q[::-1] if flip else q
            F.append([idx[k] for k in q]); U.append([uvfn(us[a],vs_[b]) for a,b in q])
    add(g,m,V,F,U,True)
def spread(a,b,step,must=()):
    s=sorted(set([a,b]+[m for m in must if a<m<b])); out=[]
    for p,q in zip(s,s[1:]):
        n=max(1,round((q-p)/step)); out+=[p+(q-p)*i/n for i in range(n)]
    return out+[s[-1]]
nz=lambda x,y,z,s=1:noise.noise(Vector((x*s,y*s,z*s)))
# ================================================================ corridor shell
DW,DH=.92,2.06
def wob(y,z,side): return (nz(y,z,side*9.1,.7)*.010+nz(y,z,side*3.3,2.6)*.0035)
for side,nm in((-1,'wallL'),(1,'wallR')):
    ds=LAY['doors'][nm[-1]]; must=[e for d in ds for e in(d-DW/2,d+DW/2)]
    grid('corr',nm,spread(.0,L,.13,must),spread(0,H,.13,[DH]),lambda y,z:Vector((side*(HW+wob(y,z,side)),y,z)),lambda y,z:(y,z),lambda y,z:z<DH and any(abs(y-d)<DW/2 for d in ds),flip=side>0)
grid('corr','floor',spread(-HW-.02,HW+.02,.16),spread(.02,L,.16),lambda x,y:Vector((x,y,nz(x,y,4,1.1)*.004)),lambda x,y:(y,x+HW))
grid('corr','ceil',spread(-HW-.02,HW+.02,.16),spread(0,L,.16),lambda x,y:Vector((x,y,H+nz(x,y,14,.6)*.014-.012*math.exp(-((y-9.6)**2+(x-.8)**2)/.5))),lambda x,y:(y,x+HW),flip=True)
grid('corr','wallL',spread(-HW,HW,.2),spread(0,H,.2),lambda x,z:Vector((x,L,z)),lambda x,z:(13.4+x+HW,z),flip=False)                                   # end wall
OW,OH=1.6,2.1                                                                                                                                      # lift opening
grid('corr','wallR',spread(-HW,HW,.13,[-OW/2,OW/2]),spread(0,H,.13,[OH]),lambda x,z:Vector((x,0,z)),lambda x,z:(14.2+x+HW,z),lambda x,z:abs(x)<OW/2 and z<OH,flip=True)
# door sets
def apartment(side,y,ang,num):
    x=side*HW; s=side
    for e in(-1,1):
        box('corr','trim',(x-s*.004,y+e*(DW/2+.028),DH/2+.02),(.034,.075,DH+.05),.004,(gau(0,.002),0,0))
        box('corr','door',(x+s*.09,y+e*(DW/2-.012),DH/2),(.17,.03,DH),.003)
    box('corr','trim',(x-s*.004,y,DH+.035),(.034,DW+.13,.075),.004,(gau(0,.003),0,0)); box('corr','door',(x+s*.09,y,DH-.012),(.17,DW,.03),.003)
    # slab, hinged on the far edge, opening into the flat
    hinge=Vector((x+s*.10,y+(DW/2-.03),0)); R=Matrix.Translation(hinge)@Matrix.Rotation(-s*ang,4,'Z')
    w=DW-.06; h=DH-.045
    def put(c,sz,m='door',bev=.003):
        bm=bmesh.new(); bmesh.ops.create_cube(bm,size=1); bmesh.ops.scale(bm,vec=sz,verts=bm.verts); bmesh.ops.bevel(bm,geom=bm.edges[:],offset=min(bev,min(sz)*.45),segments=1,affect='EDGES'); addbm('corr',m,bm,R@Matrix.Translation(c),uvoff=(num*.37,num*.21))
    put((s*.0,-w/2,.012+h/2),(.036,w,h))
    for zc,zh in((.52,.62),(1.42,.86)):                        # raised mouldings
        for a,b,c,d in((-w/2,zc-zh/2,w-.22,.022),(-w/2,zc+zh/2,w-.22,.022)): put((-s*.021,a,b),(.012,c,d),bev=.004)
        for e in(-1,1): put((-s*.021,-w/2+e*(w/2-.12),zc),(.012,.022,zh),bev=.004)
    put((-s*.0205,-w/2,.10),(.004,w-.06,.17),'steel',.001)      # kick plate
    put((-s*.021,-w+.065,1.02),(.007,.042,.20),'brass',.002)
    for a,b in(((-s*.02,-w+.065,1.04),(-s*.065,-w+.065,1.04)),((-s*.062,-w+.065,1.04),(-s*.062,-w+.185,1.035))): cyl('corr','brass',R@Vector(a),R@Vector(b),.0095,10)
    cyl('corr','brass',R@Vector((-s*.017,-w/2,1.54)),R@Vector((-s*.024,-w/2,1.54)),.012,12); put((-s*.0195,-w/2,1.66),(.003,.11,.055),'enamel',.0008)
    put((-s*.02,-w/2,1.0),(.005,.24,.05),'brass',.0015)
    for zz in(.25,1.75): cyl('corr','brass',R@Vector((-s*.022,.002,zz)),R@Vector((-s*.022,.002,zz+.09)),.007,8)
    # the flat behind an open door
    if ang>.02:
        x0=x+s*.18; d=2.6
        bm=bmesh.new(); bmesh.ops.create_cube(bm,size=1); bmesh.ops.scale(bm,vec=(d,3.0,H),verts=bm.verts); bmesh.ops.reverse_faces(bm,faces=bm.faces[:])
        bm.faces.ensure_lookup_table(); near=[f for f in bm.faces if f.calc_center_median().x*s< -d/2+.01]; bmesh.ops.delete(bm,geom=near,context='FACES'); addbm('corr','plaster2',bm,Matrix.Translation((x0+s*d/2,y,H/2)))
ALB['plaster2']=(.3,.3,.28)
n=0
for side,k in((-1,'L'),(1,'R')):
    for d in LAY['doors'][k]: n+=1; apartment(side,d,{('R',7.6):1.05,('L',10.6):.14}.get((k,d),0),n)
# end wall fire doors
for e in(-1,1): box('corr','door',(e*.43,L-.03,1.03),(.84,.045,2.04),.004); box('corr','steel',(e*.43,L-.056,.25),(.7,.004,.3),.001)
box('corr','trim',(0,L-.03,2.09),(1.86,.06,.07),.004); [box('corr','trim',(e*.895,L-.03,1.05),(.07,.06,2.1),.004) for e in(-1,1)]
# skirting, broken into runs
for side,k in((-1,'L'),(1,'R')):
    edges=[.0]+[e for d in LAY['doors'][k] for e in(d-DW/2-.066,d+DW/2+.066)]+[L]
    for a,b in zip(edges[::2],edges[1::2]):
        y=a
        while y<b-.02:
            ln=min(uni(1.1,2.3),b-y); 
            if b-y-ln<.25: ln=b-y
            loose=rnd()<.22
            if not(rnd()<.10 and ln>.6): box('corr','trim',(side*(HW-.008-(.012 if loose else 0)),y+ln/2,.055),(.016,ln-.004,.108),.003,(gau(0,.004) if not loose else gau(0,.02),0,gau(0,.002) if not loose else side*uni(.01,.03)))
            y+=ln
    add('corr','trim',*(lambda V:(V,[[0,1,2,3]],[[(0,0),(1,0),(1,.02),(0,.02)]]))([Vector((side*(HW-.001),0,DADO-.012)),Vector((side*(HW-.001),0,DADO-.012)),Vector((side*(HW-.001),0,DADO)),Vector((side*(HW-.001),0,DADO))])) if False else None
# exposed services
zc=H-.10
tubepath('corr','pipe',[(-HW+.075,.03,zc),(-HW+.075,5.05,zc),(-HW+.075,5.05,zc-.0),(-HW+.075,L-.1,zc-.02)],.030,12)
tubepath('corr','pipe',[(-HW+.155,.03,zc+.02),(-HW+.155,8.9,zc+.01),(-HW+.155,9.0,.4),(-HW+.155,9.0,.02)] if False else [(-HW+.150,.03,zc+.025),(-HW+.150,L-.1,zc+.005)],.018,10)
for y in np.arange(.55,L,1.45):
    box('corr','steel',(-HW+.075,y,zc+.045),(.13,.03,.006),.001); box('corr','steel',(-HW+.038,y,zc),(.006,.03,.09),.001); box('corr','steel',(-HW+.112,y,zc),(.006,.03,.08),.001)
cz=H-.055
tubepath('corr','pipe',[(HW-.022,.03,cz),(HW-.022,3.30,cz),(HW-.022,3.38,cz),(HW-.022,L-.1,cz-.01)],.0115,8)
for yy,to in((3.38,1.28),(5.35,1.28),(9.05,1.25)):
    tubepath('corr','pipe',[(HW-.022,yy,cz),(HW-.022,yy+.02,cz-.10),(HW-.022,yy+.02,to)],.0105,8,.05); box('corr','enamel',(HW-.022,yy,cz),(.045,.09,.09),.006,seg=2); box('corr','enamel',(HW-.018,yy+.02,to-.04),(.036,.082,.082),.008,(gau(0,.03),0,0),2)
    box('corr','plastic',(HW-.038,yy+.02,to-.04),(.008,.03,.04),.002)
for y in np.arange(.4,L,.8): box('corr','steel',(HW-.012,y,cz),(.026,.016,.034),.002)
tubepath('corr','pipe',[(HW-.022,3.38,cz),(HW-.10,3.40,H-.02),(.35,3.9,H-.012),(.0,4.02,H-.012)],.0105,8,.05)
# loose cable drooping from the ceiling
def rope(a,b,sag,r,mm='plastic',n=16):
    a,b=Vector(a),Vector(b); tubepath('corr',mm,[a.lerp(b,t)+Vector((nz(t,1,2,3)*.02,nz(t,5,2,3)*.02,-sag*4*t*(1-t))) for t in np.linspace(0,1,n)],r,6,.02)
rope((.42,5.9,H),(.30,7.1,H-.01),.34,.005); rope((-.5,2.1,H),(-.55,2.18,1.86),.0,.0035); rope((-.5,2.1,H),(-.44,2.02,1.98),.0,.0035)
# fluorescent battens: one alive (separate tube), one dead, one hanging by a corner
def batten(c,rot,live):
    M=Matrix.Translation(c)@Euler(rot).to_matrix().to_4x4()
    def bx(p,s,m,b=.004):
        bm=bmesh.new(); bmesh.ops.create_cube(bm,size=1); bmesh.ops.scale(bm,vec=s,verts=bm.verts); bmesh.ops.bevel(bm,geom=bm.edges[:],offset=b,segments=2,affect='EDGES'); addbm('corr',m,bm,M@Matrix.Translation(p))
    bx((0,0,-.025),(.085,1.26,.05),'enamel'); bx((0,0,-.053),(.05,1.24,.012),'enamel')
    for e in(-1,1): bx((0,e*.615,-.068),(.034,.018,.05),'plastic',.003)
    if live is not None: cyl('corr','tube' if live else 'enamel',M@Vector((0,-.603,-.083)),M@Vector((0,.603,-.083)),.0130,14)
batten((.0,4.6,H-.006),(0,.012,.01),True); batten((.02,1.15,H-.004),(0,0,-.012),False); batten((-.62,9.7,H-.34),(.44,.1,.22),False); batten((0,13.4,H-.004),(0,0,.01),None)
rope((-.69,9.12,H),(-.68,9.12,H-.03),.0,.004); rope((-.62,10.28,H),(-.72,10.2,H-.60),.03,.004)
# ================================================================ loose material: chips, curls, rubble, paper
random.seed(1000+VI); np.random.seed(1000+VI)
CREAM=(.62,.575,.46); GREEN=(.13,.17,.12); PLAST=(.44,.41,.35); CEILC=(.62,.60,.53)
if VAR=='burned': CREAM,GREEN,PLAST,CEILC=(.05,.045,.04),(.03,.03,.028),(.22,.21,.19),(.07,.065,.06)
if VAR=='laundry': GREEN=(.62,.66,.65)
if VAR=='flooded': CREAM,PLAST,CEILC=(.48,.44,.34),(.34,.32,.27),(.46,.44,.38)
NCHIP={'residential':9000,'laundry':3800,'flooded':5200,'burned':9500}[VAR]; NRUB={'residential':620,'laundry':240,'flooded':500,'burned':1100}[VAR]
def chip(o,nrm,tan,r,curl,colr,lift=.002,g='dress',n=None):
    n=n or random.choice((4,5,5,6)); nrm=Vector(nrm).normalized(); t=Vector(tan); t=(t-nrm*t.dot(nrm)).normalized(); b=nrm.cross(t); a0=rnd()*6.28
    V=[Vector(o)+nrm*lift]; ax=uni(0,3.14); k=[]
    for i in range(n):
        a=a0+2*math.pi*(i+uni(-.25,.25))/n; q=r*uni(.55,1.15); d=q*math.cos(a-ax); V.append(Vector(o)+t*(math.cos(a)*q)+b*(math.sin(a)*q)+nrm*(lift+curl*d*d/max(r,1e-4)))
    c=tuple(max(0,min(1,x*uni(.72,1.12))) for x in colr); add(g,'chips',V,[[0,i+1,(i+1)%n+1] for i in range(n)],[[(0,0),(.02,0),(.02,.02)]]*n,False,c)
def lossF(x,y): a=MK['F']; return a[min(a.shape[0]-1,max(0,int((x+HW)*240))),min(a.shape[1]-1,int(y*240))]
cnt=0
while cnt<NCHIP:
    y=abs(gau(0,1))*4.6 if rnd()<.75 else uni(0,L); 
    if y>L-.2 or y<.03: continue
    e=rnd(); x=(HW-abs(gau(0,.17))-.02)*random.choice((-1,1)) if e<.62 else uni(-HW,HW)
    if abs(x)>HW-.02: continue
    if abs(x)<.42 and rnd()<.72: continue
    if nz(x*1.3,y*1.3,33)<-.12 and rnd()<.8: continue
    r=min(.085,.0048*math.exp(abs(gau(0,1.02)))); c=random.choices((CREAM,CEILC,PLAST,GREEN),(4,3,4,1.4))[0]
    chip((x,y,nz(x,y,4,1.1)*.004),(gau(0,.09),gau(0,.09),1),(1,0,0),r,uni(-.1,.75),c,.001+r*.05); cnt+=1
for _ in range(NRUB):                                          # plaster rubble
    y=abs(gau(0,1))*5; x=(HW-abs(gau(0,.10))-.03)*random.choice((-1,1)) if rnd()<.8 else uni(-HW,HW)
    if y>L-.2 or y<.05 or abs(x)>HW-.03: continue
    r=min(.034,.004*math.exp(abs(gau(0,.8)))); bm=bmesh.new(); bmesh.ops.create_icosphere(bm,subdivisions=1,radius=r)
    for v in bm.verts: v.co*=uni(.6,1.2); v.co.z*=.6
    k=uni(.6,1.05); addbm('dress','chips',bm,Matrix.Translation((x,y,r*.35)),colr=tuple(c*k for c in PLAST))
gy={}
for k,side in(('L',-1),('R',1)):                              # curls standing off the peel edge
    a=MK[k]; gz,gyy=np.gradient(a); hh,ww=a.shape; t=0; ds=LAY['doors'][k]
    ys,xs=np.nonzero(np.abs(a-LOSS)<.012); sel=np.random.default_rng(3).permutation(len(ys)); near=0
    for i in sel:
        yy=xs[i]/240; z=H-ys[i]/240
        if t>2600: break
        if any(abs(yy-d)<DW/2+.09 for d in ds) and z<DH+.09 or z<.12 or z>H-.02: continue
        if yy>8 and rnd()<.75: continue
        g2=Vector((0,gyy[ys[i],xs[i]],-gz[ys[i],xs[i]])); 
        if g2.length<1e-6: continue
        g2.normalize(); r=min(.045,.006*math.exp(abs(gau(0,.75)))); nn=Vector((-side,0,0)); o=Vector((side*(HW+wob(yy,z,side)),yy,z))+nn*.0012
        tt=nn.cross(g2); w=r*uni(.6,1.3); cu=uni(.25,1.1); V=[];nS=4
        for s in range(nS):
            q=s/(nS-1); ang=cu*q*1.7; p=o-g2*r*.35+g2*(r*math.sin(ang)/1.7/cu*1.2)+nn*(r*(1-math.cos(ang))/1.7/cu*1.2+.0004)
            j=w*(1-.35*q*rnd()); V+=[p-tt*j*uni(.7,1),p+tt*j*uni(.7,1)]
        c=CREAM if z>DADO else GREEN; c=tuple(x*uni(.75,1.08) for x in c)
        F=[[2*s,2*s+1,2*s+3,2*s+2] for s in range(nS-1)]; add('dress','chips',V,F,[[(0,0),(.02,0),(.02,.02),(0,.02)]]*len(F),True,c); t+=1
a=MK['C']; gx,gyy=np.gradient(a); ys,xs=np.nonzero(np.abs(a-LOSS)<.012); t=0
for i in np.random.default_rng(4).permutation(len(ys)):
    if t>1500: break
    yy=xs[i]/240; x=ys[i]/240-HW; 
    if yy>9 and rnd()<.8: continue
    g2=Vector((gx[ys[i],xs[i]],gyy[ys[i],xs[i]],0)); 
    if g2.length<1e-6: continue
    g2.normalize(); r=min(.11,.010*math.exp(abs(gau(0,.85)))); nn=Vector((0,0,-1)); o=Vector((x,yy,H-.004+nz(x,yy,14,.6)*.014)); tt=nn.cross(g2); cu=uni(.3,1.4); V=[]; w=r*uni(.5,1.1)
    for s in range(5):
        q=s/4; ang=cu*q*1.6; p=o-g2*r*.3+g2*(r*math.sin(ang)/1.6/cu*1.3)+nn*(r*(1-math.cos(ang))/1.6/cu*1.3); j=w*(1-.4*q*rnd()); V+=[p-tt*j*uni(.7,1),p+tt*j*uni(.7,1)]
    F=[[2*s,2*s+1,2*s+3,2*s+2] for s in range(4)]; c=tuple(k*uni(.7,1) for k in CEILC); add('dress','chips',V,F,[[(0,0),(.02,0),(.02,.02),(0,.02)]]*4,True,c); t+=1
for _ in range({'residential':46,'laundry':14,'flooded':80,'burned':90}[VAR]):                                           # slabs that came off the ceiling
    y=abs(gau(0,1))*4.5+.5; x=(HW-abs(gau(0,.16))-.08)*random.choice((-1,1)) if rnd()<.8 else uni(-.5,.5)
    if y>L-.5 or abs(x)>HW-.09: continue
    r=uni(.05,.13); bm=bmesh.new(); vs=[bm.verts.new((math.cos(a)*r*uni(.55,1.1),math.sin(a)*r*uni(.55,1.1),0)) for a in np.linspace(0,2*math.pi,random.choice((5,6,7,8)),endpoint=False)]; f=bm.faces.new(vs); e=bmesh.ops.extrude_face_region(bm,geom=[f]); [setattr(v.co,'z',uni(.008,.013)) for v in e['geom'] if isinstance(v,bmesh.types.BMVert)]
    k=uni(.75,1.05); addbm('dress','chips',bm,Matrix.Translation((x,y,.004))@Euler((gau(0,.07),gau(0,.07),rnd()*6)).to_matrix().to_4x4(),colr=tuple(c*k for c in random.choice((CEILC,PLAST,CEILC))))
for x,y,r in([] if VAR=='burned' else ((-.62,1.9,.5),(.55,2.6,1.9),(-.72,3.9,2.7),(.70,5.4,.2),(.2,6.6,1.2),(-.5,7.9,2.2),(.62,1.0,2.9),(-.35,5.2,.9))):   # paper
    w,h=.21,.297; M=Matrix.Translation((x,y,.004+(WATER if VAR=='flooded' else 0)))@Matrix.Rotation(r,4,'Z'); k=uni(4,9); us=np.linspace(-.5,.5,7)
    grid('dress','paper',us,us,lambda u,v:M@Vector((u*w,v*h,.004+.018*max(0,abs(u+v*.6)-.3)**1.3*3+.003*math.sin(u*k+v*5))),lambda u,v:(u+.5,v+.5))
random.seed(11)
# ================================================================ cab
CX,Y0,Y1,CH=1.3,-.12,-2.9,2.36
def dents(k,n=9): R=random.Random(k); return [(R.uniform(0,1),R.uniform(.05,.9),R.uniform(.03,.14),R.uniform(.0015,.007)*R.choice((1,1,-.6))) for _ in range(n)]
def sheet(o,uax,vax,w,h,nrm,seed,m='steel',edge=.012,step=.055):       # folded steel sheet with dents
    o,uax,vax,nrm=map(Vector,(o,uax,vax,nrm)); D=dents(seed); 
    fl=uax.cross(vax).dot(nrm)<0
    us=[0,.004]+spread(.012,w-.012,step)+[w-.004,w]; vs=[0,.004]+spread(.012,h-.012,step*1.6)+[h-.004,h]
    def f(u,v):
        e=min(u,w-u,v,h-v); p=0 if e>.011 else -edge if e<=0 else -.003
        for a,b,r,d in D: p-=d*math.exp(-((u-a*w)**2+(v-b*h)**2)/(r*r))
        p+=nz(u,v,seed*1.7,1.4)*.0022; return o+uax*u+vax*v+nrm*p
    grid('cab',m,us,vs,f,lambda u,v:(u+seed*.61,v+seed*.23),flip=fl)
def screws(pts,nrm,g='cab'):
    for p in pts: p=Vector(p); cyl(g,'steel',p-Vector(nrm)*.002,p+Vector(nrm)*.0028,.0062,8,True,.0045)
nP=4; pw=(Y0-Y1)/nP
for s in(-1,1):
    for i in range(nP):
        y=Y1+pw*i+.003; sheet((s*CX,y,.16),(0,1,0),(0,0,1),pw-.006,CH-.16,(-s,0,0),i+(s+1)*5+1)
        screws([(s*(CX-.001),y+a,z) for a in(.03,pw-.036) for z in(.22,.8,1.5,CH-.06)],(-s,0,0))
    sheet((s*(CX-.012),Y1,.0),(0,1,0),(0,0,1),Y0-Y1,.155,(-s,0,0),40+s)
    a,b=(Y1+.12,-1.0) if s>0 else (Y1+.12,-.42)
    cyl('cab','steel',(s*(CX-.075),a,.93),(s*(CX-.075),b,.93),.019,14)
    for y in np.linspace(a+.1,b-.1,4 if s<0 else 3): cyl('cab','steel',(s*(CX-.075),y,.93),(s*(CX-.004),y,.90),.009,8); cyl('cab','steel',(s*(CX-.010),y,.90),(s*(CX-.002),y,.90),.03,12)
for i in range(4): sheet((-CX+2*CX/4*i+.003,Y1,.16),(1,0,0),(0,0,1),2*CX/4-.006,CH-.16,(0,1,0),20+i)
sheet((-CX,Y1+.012,0),(1,0,0),(0,0,1),2*CX,.155,(0,1,0),44); cyl('cab','steel',(-CX+.12,Y1+.075,.93),(CX-.12,Y1+.075,.93),.019,14)
RW=CX-OW/2
for s in(-1,1): sheet((s*OW/2 if s>0 else -CX,Y0,.0),(1,0,0),(0,0,1),RW,CH,(0,-1,0),30+s); screws([(s*(OW/2+a),Y0-.001,z) for a in(.03,) for z in(.12,.7,1.55,2.0)],(0,-1,0))
sheet((-OW/2,Y0,OH),(1,0,0),(0,0,1),OW,CH-OH,(0,-1,0),36)
for s in(-1,1): box('cab','steel',(s*(OW/2+.006),-.062,OH/2),(.012,.112,OH),.002)             # opening reveal
box('cab','steel',(0,-.062,OH+.006),(OW+.02,.112,.012),.002)
grid('cab','rubber',spread(-CX,CX,.2),spread(Y1,Y0,.2),lambda x,y:Vector((x,y,nz(x,y,2,2)*.0015)),lambda x,y:(x+CX,y-Y1))
for i in range(2):
    for j in range(3): sheet((-CX+CX*i+.004,Y1+(Y0-Y1)/3*j+.004,CH),(1,0,0),(0,1,0),CX-.008,(Y0-Y1)/3-.008,(0,0,-1),50+i*3+j)
cyl('cab','enamel',(0,-1.5,CH-.002),(0,-1.5,CH-.045),.155,28); cyl('cab','lamp',(0,-1.5,CH-.045),(0,-1.5,CH-.105),.135,28,True,.105)
for k in range(5): a=k*math.pi/5; cyl('cab','steel',(math.cos(a)*.15,-1.5+math.sin(a)*.15,CH-.115),(-math.cos(a)*.15,-1.5-math.sin(a)*.15,CH-.115),.004,6)
# sill with running grooves + landing sill
for k,y in enumerate(np.linspace(-.118,-.052,6)): box('cab','steel',(0,y,-.004),(OW+.1,.0085,.012),.0012)
box('cab','dark',(0,-.085,-.016),(OW+.1,.075,.012),0)
for k,y in enumerate(np.linspace(-.022,.02,4)): box('corr','steel',(0,y,-.003),(OW+.1,.0085,.012),.0012)
box('corr','dark',(0,-.003,-.016),(OW+.1,.07,.012),0)
for s in(-1,1): box('corr','steel',(s*(OW/2+.05),.004,OH/2+.02),(.11,.04,OH+.06),.004)        # landing architrave
box('corr','steel',(0,.004,OH+.05),(OW+.21,.04,.11),.004)
# header: floor display + passenger counter
box('cab','steel',(0,Y0-.022,2.222),(.36,.045,.165),.006,seg=2); box('cab','dark',(0,Y0-.0465,2.222),(.29,.004,.108),.001)
box('cab','steel',(.45,Y0-.03,2.222),(.24,.062,.165),.006,seg=2); box('cab','dark',(.45,Y0-.0605,2.215),(.128,.003,.088),.001); screws([(.45+a,Y0-.062,2.222+b) for a in(-.105,.105) for b in(-.068,.068)],(0,-1,0)); screws([(a,Y0-.046,2.222+b) for a in(-.165,.165) for b in(-.068,.068)],(0,-1,0))
# close station on the front return, floor panel + CRT round the corner on the side wall
box('cab','steel',(1.03,Y0-.028,1.20),(.20,.056,.30),.008,seg=2); screws([(1.03+a,Y0-.057,1.20+b) for a in(-.085,.085) for b in(-.135,.135)],(0,-1,0)); cyl('cab','dark',(1.03,Y0-.056,1.235),(1.03,Y0-.062,1.235),.062,28); cyl('cab','steel',(1.03,Y0-.055,1.235),(1.03,Y0-.064,1.235),.066,28,False,.060)
tubepath('cab','pipe',[(1.03,Y0-.022,1.35),(1.03,Y0-.022,2.30)],.0105,8)
py=-.52
box('cab','steel',(CX-.016,py,1.20),(.028,.36,.56),.005,seg=2); screws([(CX-.031,py+a,1.20+b) for a in(-.16,.16) for b in(-.26,.26)],(-1,0,0))
for r in range(6):
    for c in range(4):
        p=(CX-.030,py-.105+c*.07,1.40-r*.068); cyl('cab','brass' if (r*4+c)%7==3 else 'plastic',p,(p[0]-.008,p[1],p[2]),.019,14,True,.0165); cyl('cab','steel',p,(p[0]-.004,p[1],p[2]),.0235,14,False)
cyl('cab','brass',(CX-.030,py-.07,.965),(CX-.036,py-.07,.965),.013,12)
cam=Vector((0,-1.45,1.62)); cc=Vector((1.13,py+.0,1.74)); fw=(cam-cc).normalized(); q=fw.to_track_quat('Z','Y'); Q=Matrix.Translation(cc)@q.to_matrix().to_4x4()
def qb(m,p,s,b,seg=2):
    bm=bmesh.new(); bmesh.ops.create_cube(bm,size=1); bmesh.ops.scale(bm,vec=s,verts=bm.verts)
    if b: bmesh.ops.bevel(bm,geom=bm.edges[:],offset=b,segments=seg,affect='EDGES')
    addbm('cab',m,bm,Q@Matrix.Translation(p),uvoff=(rnd(),rnd()))
qb('plastic',(0,0,-.10),(.275,.235,.19),.014,3)
for x,y,w,h in((0,.106,.275,.024),(0,-.098,.275,.040),(-.126,.004,.024,.19),(.126,.004,.024,.19)): qb('plastic',(x,y,.004),(w,h,.030),.006)
qb('dark',(0,.004,-.002),(.232,.186,.004),0); cyl('cab','brass',Q@Vector((.095,-.099,.018)),Q@Vector((.095,-.099,.030)),.008,12); cyl('cab','plastic',Q@Vector((.065,-.099,.018)),Q@Vector((.065,-.099,.030)),.008,12)
tubepath('cab','steel',[Q@Vector((0,.06,-.19)),(CX-.02,py,1.86),(CX-.02,py,2.33)],.012,8); box('cab','steel',(CX-.01,py,1.80),(.012,.12,.16),.003); cyl('cab','steel',(CX-.01,py,1.78),tuple(Q@Vector((0,0,-.18))),.016,10)
exec(open(ROOT+'/tools/dress_geo.py').read())         # per-variant built geometry, before meshes are made
# ================================================================ meshes
def make(name,b,m):
    me=bpy.data.meshes.new(name); me.from_pydata(b.v,[],b.f); uv=me.uv_layers.new(name='UVMap'); k=0
    flat=[c for u in b.uv for p in u for c in p]; uv.data.foreach_set('uv',flat); me.polygons.foreach_set('use_smooth',b.sm)
    if m=='chips':
        ca=me.color_attributes.new('Col','FLOAT_COLOR','POINT'); ca.data.foreach_set('color',[x for c in b.c for x in(*c,1)])
    me.materials.append(mat(m)); me.validate(); me.update(); o=bpy.data.objects.new(name,me); col.objects.link(o); return o
OBJ={}
for (g,m),b in B.all.items(): OBJ[g,m]=make(f'{g}_{m}',b,m)
# smooth cylinders keep hard cap edges
for k,o in OBJ.items():
    bpy.context.view_layer.objects.active=o; o.select_set(True)
    try: bpy.ops.object.shade_smooth_by_angle(angle=math.radians(38)) if k[1] not in('chips','wallL','wallR','floor','ceil','paper') else None
    except Exception as e: print('smooth',e)
    for md in list(o.modifiers): bpy.ops.object.modifier_apply(modifier=md.name)
    o.select_set(False)
# ================================================================ scanned props
def prop(n,M,only=None,dec=1.0):
    before=set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=f'{ROOT}/assets-src/models/{n}/{n}.gltf'); new=[o for o in bpy.data.objects if o not in before]; ms=[o for o in new if o.type=='MESH' and (only is None or o.name.startswith(only))]
    for o in ms: o.matrix_world=M@o.matrix_world; o.parent=None
    bpy.ops.object.select_all(action='DESELECT'); [o.select_set(True) for o in ms]; bpy.context.view_layer.objects.active=ms[0]
    if len(ms)>1: bpy.ops.object.join()
    o=bpy.context.view_layer.objects.active; bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
    if dec<1: d=o.modifiers.new('d','DECIMATE'); d.ratio=dec; bpy.ops.object.modifier_apply(modifier='d')
    for x in new:
        try:
            if x!=o: bpy.data.objects.remove(x)
        except ReferenceError: pass
    o.name='dress_prop_'+n; o.data.uv_layers[0].name='UVMap'; o.data.uv_layers.active_index=0
    while len(o.data.uv_layers)>1: o.data.uv_layers.remove(o.data.uv_layers[-1])
    OBJ['dress','prop_'+n]=o; return o
T=Matrix.Translation; R=lambda a,x:Matrix.Rotation(a,4,x)
exec(open(ROOT+'/tools/dress_env.py').read())          # per-variant props and set dressing
for o in OBJ.values():
    if 'prop' in o.name: bb=[o.matrix_world@Vector(c) for c in o.bound_box]; print(o.name,[round(min(b[i] for b in bb),2) for i in range(3)],[round(max(b[i] for b in bb),2) for i in range(3)],len(o.data.polygons))
# ================================================================ moving parts (no baked light)
def dyn(name,fn,origin):
    B.all.clear(); fn(); obs=[make(f'{name}_{m}',b,m) for (g,m),b in B.all.items()]; e=bpy.data.objects.new(name,None); e.location=origin; col.objects.link(e)
    for o in obs: o.data.transform(Matrix.Translation(-Vector(origin))); o.parent=e; o['dyn']=1
    e['dyn']=1
def leaf(s):
    def f():
        x0=0 if s>0 else -.815
        sheet((x0,-.098,.006),(1,0,0),(0,0,1),.815,OH+.004,(0,-1,0),70+s,step=.05); sheet((x0,-.074,.006),(1,0,0),(0,0,1),.815,OH+.004,(0,1,0),72+s,'steel',0,.4)
        box('cab','rubber',(s*.004,-.086,OH/2+.006),(.010,.030,OH),.003)
        sheet((x0,-.024,.006),(1,0,0),(0,0,1),.815,OH+.004,(0,1,0),75+s,'door',step=.05); sheet((x0,-.045,.006),(1,0,0),(0,0,1),.815,OH+.004,(0,-1,0),76+s,'steel',0,.4)
        box('cab','steel',(x0+.4075,-.034,.006),(.81,.02,.006),0)
        for k in range(2): box('cab','steel',(x0+.4075,-.1005,.62+k*.95),(.70,.006,.045),.002)
    return f
dyn('doorR',leaf(1),(0,0,0)); dyn('doorL',leaf(-1),(0,0,0))
def btn():
    cyl('cab','button',(1.03,Y0-.060,1.235),(1.03,Y0-.082,1.235),.053,32,True,.050); 
ALB['button']=(.5,.2,.05); dyn('btnClose',btn,(1.03,Y0-.06,1.235))
def quad(n,c,ux,uy,w,h,bow=0,seg=1):
    c,ux,uy=Vector(c),Vector(ux),Vector(uy); nn=ux.cross(uy)
    def f():
        s=np.linspace(-.5,.5,seg+1); grid('cab',n,s,s,lambda u,v:c+ux*u*w+uy*v*h-nn*bow*(u*u+v*v)*2,lambda u,v:(u+.5,v+.5))
    dyn(n,f,c)
quad('btnLabel',(1.03,Y0-.0825,1.235),(1,0,0),(0,0,1),.082,.082); quad('closePlate',(1.03,Y0-.0572,1.105),(1,0,0),(0,0,1),.13,.055)
quad('floorDisplay',(0,Y0-.0495,2.222),(1,0,0),(0,0,1),.27,.095)
quad('crt',Q@Vector((0,.004,.006)),q@Vector((1,0,0)),q@Vector((0,1,0)),.222,.172,.012,10)
for i,x in enumerate((.42,.48)):
    def wh(x=x):
        n=30; r=.052; c=Vector((x,Y0-.026,2.215)); V=[];F=[];U=[]
        for k in range(n+1):
            a=2*math.pi*k/n
            for e in(-1,1): V.append(c+Vector((e*.0265,-math.cos(a)*r,math.sin(a)*r)))
        for k in range(n): F.append([2*k,2*k+1,2*k+3,2*k+2]); U.append([(0,k/n),(1,k/n),(1,(k+1)/n),(0,(k+1)/n)])
        add('cab','digits',V,F,U,True)
    dyn(f'wheel{i}',wh,(x,Y0-.026,2.215))
quad('counterPlate',(.45,Y0-.0622,2.278),(1,0,0),(0,0,1),.15,.022)
# ================================================================ light UVs
def planarUV(o,rect):
    uv=o.data.uv_layers['UVMap'].data; lm=o.data.uv_layers['LM'].data; a=np.empty(len(uv)*2); uv.foreach_get('uv',a); a=a.reshape(-1,2); u0,v0,su,sv=rect; b=np.stack([u0+a[:,0]*su,v0+a[:,1]*sv],1); lm.foreach_set('uv',b.ravel())
for o in OBJ.values(): o.data.uv_layers.new(name='LM'); 
SC=.985/L; v=.006; RECT={}
for m,h in(('wallL',H),('wallR',H),('floor',W+.04),('ceil',W+.04)): RECT[m]=(.0075,v+(.02*SC if m in('floor','ceil') else 0),SC,SC); planarUV(OBJ['corr',m],RECT[m]); v+=h*SC+.006
top=v
def packset(objs,region):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True); o.data.uv_layers.active=o.data.uv_layers['LM']
    bpy.context.view_layer.objects.active=objs[0]; bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60),island_margin=.0,area_weight=0,correct_aspect=True,scale_to_bounds=False)
    bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.object.mode_set(mode='OBJECT')
    # squeeze u by the region's aspect before packing into the unit square, so islands come out undistorted in the region
    A=(region[2]-region[0])/(region[3]-region[1])
    for o in objs: d=o.data.uv_layers['LM'].data; a=np.empty(len(d)*2); d.foreach_get('uv',a); a[0::2]/=A; d.foreach_set('uv',a)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.pack_islands(margin_method='FRACTION',margin=.0022,rotate=True,shape_method='AABB'); bpy.ops.object.mode_set(mode='OBJECT')
    x0,y0,x1,y1=region; bb=np.array([[min(q.uv[i] for q in o.data.uv_layers['LM'].data) for i in(0,1)]+[max(q.uv[i] for q in o.data.uv_layers['LM'].data) for i in(0,1)] for o in objs]); lo=bb[:,:2].min(0); hi=bb[:,2:].max(0); print('packed bounds',lo,hi)
    for o in objs:
        d=o.data.uv_layers['LM'].data; a=np.empty(len(d)*2); d.foreach_get('uv',a); a=a.reshape(-1,2); a[:,0]=x0+(a[:,0]-lo[0])/(hi[0]-lo[0])*(x1-x0); a[:,1]=y0+(a[:,1]-lo[1])/(hi[1]-lo[1])*(y1-y0); d.foreach_set('uv',a.ravel())
big={'wallL','wallR','floor','ceil','chips'}
SPL=top+(1-top)*.56; packset([o for (g,m),o in OBJ.items() if g=='corr' and m not in big],(.004,top+.002,.996,SPL)); packset([o for (g,m),o in OBJ.items() if g=='dress' and m!='chips'],(.004,SPL+.003,.996,.996)); packset([o for (g,m),o in OBJ.items() if g=='cab'],(.004,.004,.996,.996))
# chips borrow the light of the surface they lie on
src=[(m,OBJ['corr',m]) for m in('wallL','wallR','floor','ceil')]; tr=[]
for m,o in src: tr.append((m,BVHTree.FromPolygons([v.co for v in o.data.vertices],[p.vertices for p in o.data.polygons])))
o=OBJ['dress','chips']; me=o.data; lm=me.uv_layers['LM'].data
for p in me.polygons:
    for li in p.loop_indices:
        c=me.vertices[me.loops[li].vertex_index].co; best=min(((t.find_nearest(c)[3],m) for m,t in tr)); m=best[1]
        if VAR=='flooded' and c.z>WATER*.5 and not m.startswith('wall'): m='wallR' if c.x>0 else 'wallL'   # floating: the floor under the water is dark
        u0,v0,su,sv=RECT[m]
        a,b=(c.y,c.z) if m.startswith('wall') else (c.y,c.x+HW); lm[li].uv=(u0+a*su,v0+b*sv)
tot=0
for k,o in OBJ.items(): n=sum(len(p.vertices)-2 for p in o.data.polygons); tot+=n; print(k,n)
print('TOTAL tris',tot,'atlas top',round(top,3)); import hashlib; hh=hashlib.sha1()
for (g,m),o in sorted(OBJ.items()):
    if g=='corr': d=o.data.uv_layers['LM'].data; a=np.empty(len(d)*2); d.foreach_get('uv',a); hh.update(np.round(a,5).tobytes())
json.dump(dict(variant=VAR,alb={k:v for k,v in ALB.items() if v},wall=WALLC[VAR],shell=hh.hexdigest(),water=WATER if VAR=='flooded' else 0),open(ROOT+f'/assets-src/env_{VAR}.json','w'))
print('SHELL',hh.hexdigest()); bpy.ops.wm.save_as_mainfile(filepath=ROOT+f'/assets-src/env_{VAR}.blend')
