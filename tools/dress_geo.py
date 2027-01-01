# Built geometry for each corridor variant. Runs inside build_env.py (exec), after the shell and cab, before meshes are made.
# Everything here goes in the 'dress' group: it is baked into the dressing half of the light-map atlas.
random.seed(2000+VI)
def dbox(m,c,s,bev=.004,rot=(0,0,0),seg=1,M=None):
    bm=bmesh.new(); bmesh.ops.create_cube(bm,size=1); bmesh.ops.scale(bm,vec=s,verts=bm.verts)
    if bev: bmesh.ops.bevel(bm,geom=bm.edges[:],offset=min(bev,min(s)*.45),segments=seg,affect='EDGES',profile=.5)
    T=Matrix.Translation(c)@Euler(rot).to_matrix().to_4x4(); addbm('dress',m,bm,(M@T) if M else T,uvoff=(rnd()*3,rnd()*3))
def dcyl(m,a,b,r,n=16,r2=None,M=None):
    a,b=Vector(a),Vector(b)
    if M: a,b=M@a,M@b
    cyl('dress',m,a,b,r,n,True,r2)
def drope(a,b,sag,r,mm='plastic',n=16):
    a,b=Vector(a),Vector(b); tubepath('dress',mm,[a.lerp(b,t)+Vector((nz(t,1,2,3)*.02,nz(t,5,2,3)*.02,-sag*4*t*(1-t))) for t in np.linspace(0,1,n)],r,6,.02)
def cloth(c,w,h,axis_u,sag,folds,seed,m='cloth',drape=None):
    """a hanging sheet: top edge along axis_u, hanging down -z, folds pushed out along the normal"""
    c=Vector(c); U=Vector(axis_u).normalized(); N=U.cross(Vector((0,0,1))); us=spread(-.5,.5,.04); vs=spread(0,1,.04)
    def f(u,v):
        fold=sum(math.sin(u*k*6.28+seed*k)*a for k,a in folds)*(.35+.65*v)
        p=c+U*(u*w)+Vector((0,0,-v*h))+N*(fold+nz(u*3,v*3,seed,1.)*.012)+Vector((0,0,-sag*4*(u+.5)*(.5-u)*(1-v*.3)))
        if drape: p+=drape(u,v)
        return p
    grid('dress',m,us,vs,f,lambda u,v:(u*w+seed,v*h))
def crumple(c,r,m,flat=.45,seed=0):
    bm=bmesh.new(); bmesh.ops.create_icosphere(bm,subdivisions=2,radius=r)
    for v in bm.verts: k=1+nz(v.co.x*9+seed,v.co.y*9,v.co.z*9,1)*.45; v.co*=k; v.co.z*=flat
    addbm('dress',m,bm,Matrix.Translation(c)@Euler((0,0,rnd()*6)).to_matrix().to_4x4(),uvoff=(rnd(),rnd()))

if VAR=='laundry':
    ALB.update(cloth2=(.20,.24,.30),cloth3=(.42,.20,.16),canvas=(.20,.19,.16))
    X0=-HW+.015
    def machine(y,dryer=False,z0=0.,open_=0.,dent=0):
        D,Wd=.575,.595; Hh=.80 if dryer else .85; fx=X0+D
        dbox('enamel',(X0+D/2,y,z0+Hh/2+.01),(D,Wd,Hh-.02),.022,seg=3)
        dbox('enamel',(X0+D/2-.01,y,z0+Hh-.004),(D-.03,Wd-.01,.012),.004)                       # lid seam
        dbox('enamel',(fx-.028,y,z0+Hh-.075),(.05,Wd-.03,.115),.01,seg=2)                       # control panel
        dbox('dark',(fx-.002,y-.12,z0+Hh-.07),(.004,.13,.05),.002); dbox('glass',(fx,y-.12,z0+Hh-.07),(.002,.118,.04),0)
        for k,dy in enumerate((.06,.17)): dcyl('plastic',(fx-.004,y+dy,z0+Hh-.075),(fx+.022,y+dy,z0+Hh-.075),.026 if k else .021,20)
        if dryer: dbox('dark',(fx-.005,y+.17,z0+.10),(.006,.36,.03),.002)                     # lint slot
        zc=z0+(.43 if not dryer else .44); hx,hy=fx,y-.205                                         # door, hinged on its left edge
        R=Matrix.Translation((hx,hy,zc))@Matrix.Rotation(open_,4,'Z')@Matrix.Translation((-hx,-hy,-zc))
        dcyl('dark',(fx-.03,y,zc),(fx+.002,y,zc),.175,28)                                       # opening, dark drum
        dcyl('steel',(fx+.004,y,zc),(fx+.052,y,zc),.205,32,.196,M=R); dcyl('glass',(fx+.02,y,zc),(fx+.082,y,zc),.152,28,.10,M=R)
        dbox('plastic',(fx+.05,y+.205,zc),(.03,.03,.09),.006,M=R)
        for e in(-1,1): dcyl('dark',(X0+.05,y+e*.23,z0+.012),(X0+.05,y+e*.23,z0-.001),.025,10); dcyl('dark',(fx-.05,y+e*.23,z0+.012),(fx-.05,y+e*.23,z0-.001),.025,10)
        return fx,zc
    ys=np.linspace(6.66+.31,10.04-.31,5)
    machine(ys[0]); machine(ys[1]); machine(ys[1],True,.86); fx,zc=machine(ys[2],open_=-1.35); machine(ys[3]); machine(ys[3],True,.86,open_=-.4); machine(ys[4])
    for k in range(5): crumple((fx+.08+k*.11,ys[2]-.05+gau(0,.08),.05+k*.0),.11+.03*rnd(),random.choice(('cloth','cloth2','cloth3')),.35,k)  # wash spilling out
    crumple((fx+.02,ys[2],zc-.12),.12,'cloth2',.5,9)
    # cart with a canvas sack, near the first doors
    cx,cy=-.55,4.55; Mc=Matrix.Translation((cx,cy,0))@Matrix.Rotation(.35,4,'Z')
    for e in(-1,1):
        for f in(-1,1): dcyl('steel',(e*.3,f*.22,.09),(e*.3,f*.22,.88),.011,8,M=Mc); dcyl('dark',(e*.3,f*.22,.07),(e*.3+.03,f*.22,.07),.045,14,M=Mc)
        dcyl('steel',(e*.3,-.22,.88),(e*.3,.22,.88),.011,8,M=Mc); dcyl('steel',(-.3,e*.22,.88),(.3,e*.22,.88),.011,8,M=Mc); dcyl('steel',(-.3,e*.22,.12),(.3,e*.22,.12),.011,8,M=Mc)
    for e in(-1,1): dbox('canvas',(e*.29,0,.55),(.012,.42,.62),.01,M=Mc); dbox('canvas',(0,e*.21,.55),(.58,.012,.62),.01,M=Mc)
    dbox('canvas',(0,0,.25),(.58,.42,.012),.01,M=Mc); [crumple(Mc@Vector((gau(0,.1),gau(0,.08),.80+k*.03)),.14,random.choice(('cloth','cloth2')),.55,k+20) for k in range(3)]
    # washing lines across the far end: sheets and towels the corridor's end hides behind
    for y,items in((13.55,[(-.62,.95,1.30,'cloth'),(.30,.78,1.05,'cloth2')]),(14.45,[(-.25,1.05,1.40,'cloth'),(.68,.45,.70,'cloth3')])):
        drope((-HW,y,2.26),(HW,y+.02,2.26),.05,.004,'wire',18)
        for k,(x,w,h,m) in enumerate(items): cloth((x,y,2.24-.05*(1-(2*x/2.1)**2)),w,h,(1,0,0),.03,[(1.5,.03),(3.2,.014),(6.,.006)],k*3.1+y,m)
    for k in range(6): crumple((uni(-.8,.8),abs(gau(0,1))*6+1,.012),.035+.03*rnd(),'lint',.3,k+40)                                         # lint balls
    ALB['lint']=(.36,.35,.33)

if VAR=='flooded':
    # the ceiling let go where the water came through: sagging boards and hanging lath
    ALB['board']=(.40,.38,.32)
    for k,(y,x,a,b) in enumerate(((8.3,.35,.55,.2),(9.2,-.40,.9,-.35),(10.05,.15,1.15,.15),(11.3,-.25,.7,-.1))):
        hinge=Vector((x,y,H-.015)); R=Matrix.Translation(hinge)@Euler((a*random.choice((-1,1)),b,rnd()*.3)).to_matrix().to_4x4()
        dbox('board',(0,.30,-.006),(.62,.6,.012),.003,M=R)
        for j in range(3): dbox('trim',(-.25+j*.25,.2,-.02),(.022,.5,.018),.002,(gau(0,.05),0,0),M=R)
    for x,y,l in((.42,9.8,.9),(-.2,8.7,.6),(.1,10.6,1.25)): drope((x,y,H),(x+gau(0,.05),y+gau(0,.05),H-l),.0,.004,'plastic',8)
    # floating rafts of chips and paper against the walls
    for k in range(700):
        side=random.choice((-1,1)); y=uni(.4,L-.4); x=side*(HW-abs(gau(0,.12))-.02)
        chip((x,y,WATER+.002),(gau(0,.04),gau(0,.04),1),(1,0,0),min(.06,.005*math.exp(abs(gau(0,1)))),uni(0,.3),random.choice((CREAM,PLAST,CEILC)),.0005)

if VAR=='burned':
    ALB.update(charred=(.025,.022,.02),ash=(.20,.19,.18))
    # a stretch of ceiling came down: charred boards hanging off their last nails, the joists showing
    for k,(y,x,a,b) in enumerate(((7.4,-.3,1.0,.3),(8.1,.35,1.25,-.2),(8.9,-.1,.7,.1),(9.6,.4,1.4,.25),(10.2,-.45,.5,-.3))):
        hinge=Vector((x,y,H-.012)); R=Matrix.Translation(hinge)@Euler((a*random.choice((-1,1)),b,gau(0,.2))).to_matrix().to_4x4()
        dbox('charred',(0,.32,-.007),(.6+.2*rnd(),.64,.014),.004,M=R)
    for y in np.arange(7.2,10.8,.42): dbox('charred',(0,y,H-.11),(W-.02,.05,.16),.01,(gau(0,.02),0,gau(0,.01)))           # joists
    for x,y,l in((.1,7.9,1.1),(-.35,8.6,.75),(.45,9.9,1.3),(-.05,10.4,.5)): drope((x,y,H-.12),(x+gau(0,.08),y+gau(0,.08),H-l),.0,.005,'dark',8)
    for k in range(40):                                                                                                    # boards on the floor
        y=uni(6.6,11.2); x=uni(-.9,.9)
        if abs(x)<.45 and rnd()<.7: continue
        dbox(random.choice(('charred','charred','ash')),(x,y,.008+rnd()*.03),(uni(.15,.6),uni(.08,.4),.014),.004,(gau(0,.12),gau(0,.12),rnd()*6))
    for k in range(260):                                                                                                   # ash drifts along the skirting
        y=uni(.3,L-.3); x=random.choice((-1,1))*(HW-abs(gau(0,.08))-.02)
        crumple((x,y,.0),.03+.05*rnd(),'ash',.18,k)
