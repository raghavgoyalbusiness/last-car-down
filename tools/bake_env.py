"""Path-traces the static light in Cycles for three independent light groups and exports the game GLB.
 R cab lamp   (corridor: bounce only, the direct part is a real-time shadowed light; cab: everything)
 G failing fluorescent tube      B cold window light from the open flat
Also gathers ambient-cube probes down the corridor so characters sit in the same light."""
import bpy,sys,os,json,math,time,numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); OUT=ROOT+'/public/assets/env'
SPP=int(sys.argv[1]) if len(sys.argv)>1 else 256
VAR=os.environ.get('LCD_VARIANT','residential'); VJ=json.load(open(ROOT+f'/assets-src/env_{VAR}.json'))
bpy.ops.wm.open_mainfile(filepath=ROOT+f'/assets-src/env_{VAR}.blend'); sc=bpy.context.scene
LAY=json.load(open(OUT+'/layout.json')); L,H,W=LAY['L'],LAY['H'],LAY['W']; HW=W/2
stat=[o for o in bpy.data.objects if o.type=='MESH' and not o.get('dyn')]; dyn=[o for o in bpy.data.objects if o.get('dyn')]
corr=[o for o in stat if o.name.startswith(('corr','dress'))]; dress=[o for o in stat if o.name.startswith('dress')]; cab=[o for o in stat if o.name.startswith('cab')]
# ---- export first: geometry with both UV sets, no images except on the scanned props
for o in stat: o.data.uv_layers.active_index=0; o.data.uv_layers[0].active_render=True
def export(objs,path):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
        for c in o.children_recursive: c.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path,use_selection=True,export_format='GLB',export_animations=False,export_yup=True,export_image_format='WEBP',export_image_quality=82,export_tangents=False,export_normals=True,export_texcoords=True,export_vertex_color='ACTIVE',export_all_vertex_colors=False,export_apply=False); print(os.path.basename(path),os.path.getsize(path)//1024,'KB')
# the shell, cab and moving parts are the same in every variant: written once, from the residential build
if VAR=='residential': export([o for o in stat if o.name.startswith(('corr','cab'))]+[o for o in dyn if o.parent is None],OUT+'/kit.glb')
export(dress,OUT+f'/dress_{VAR}.glb')
# ---- cycles
sc.render.engine='CYCLES'; pr=bpy.context.preferences.addons['cycles'].preferences; pr.compute_device_type='METAL'; pr.get_devices()
for d in pr.devices: d.use=d.type=='METAL'
c=sc.cycles; c.device='GPU'; c.samples=SPP; c.max_bounces=7; c.diffuse_bounces=6; c.sample_clamp_indirect=12; c.caustics_reflective=False; c.caustics_refractive=False
w=bpy.data.worlds.new('w'); w.use_nodes=True; w.node_tree.nodes['Background'].inputs[1].default_value=0; sc.world=w
for o in dyn: o.hide_render=True
# no water in the bake: the game lays its water over the floor and lights it from the floor's own texels
for o in cab:
    if o.name=='cab_lamp': o.hide_render=True
def light(kind,loc,P,**k):
    d=bpy.data.lights.new(kind,kind); d.energy=P
    for a,b in k.items(): setattr(d,a,b)
    o=bpy.data.objects.new(kind,d); o.location=loc; sc.collection.objects.link(o); return o
lamp=light('POINT',(0,-1.5,2.23),4*math.pi,shadow_soft_size=.11)
moon=light('AREA',(HW+.18+2.45,7.35,1.45),math.pi*1.0,shape='RECTANGLE',size=.95,size_y=1.25); moon.rotation_euler=(0,math.pi/2,math.pi)
moon.rotation_euler=Vector((-1,.05,-.12)).to_track_quat('-Z','Y').to_euler()
tm=bpy.data.materials['tube']; bs=tm.node_tree.nodes['Principled BSDF']; bs.inputs['Emission Color'].default_value=(1,1,1,1)
def group(g): 
    lamp.hide_render=g!='R'; moon.hide_render=g!='B'; bs.inputs['Emission Strength'].default_value=32 if g=='G' else 0
IM={}
def target(objs,name,res):
    im=bpy.data.images.new(name,res,res,float_buffer=True,alpha=True); im.colorspace_settings.name='Non-Color'
    for m in {m for o in objs for m in o.data.materials if o.name!='dress_chips'}:
        nt=m.node_tree; n=nt.nodes.get('BAKE') or nt.nodes.new('ShaderNodeTexImage'); n.name='BAKE'; n.image=im; nt.nodes.active=n
        for x in nt.nodes: x.select=x is n
    return im
# materials are shared between cab and corridor: split so each set bakes to its own image
for o in cab:
    for s in o.material_slots: 
        nm=s.material.name+'_cab'; s.material=bpy.data.materials.get(nm) or (lambda m:(setattr(m,'name',nm),m)[1])(s.material.copy())
def bake(objs,name,res,passes):
    t=time.time(); im=target(objs,name,res); bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        if o.hide_render or o.name=='dress_chips': continue
        o.select_set(True); o.data.uv_layers.active=o.data.uv_layers['LM']
    bpy.context.view_layer.objects.active=next(o for o in objs if not o.hide_render and o.name!='dress_chips')
    bpy.ops.object.bake(type='DIFFUSE',pass_filter=passes,margin=6,margin_type='EXTEND',use_clear=True,uv_layer='LM')
    a=np.empty(res*res*4,np.float32); im.pixels.foreach_get(a); a=a.reshape(res,res,4)[...,:3].mean(-1)*math.pi; print(name,'%.0fs'%(time.time()-t),'max %.3f p99 %.3f mean %.4f'%(a.max(),np.percentile(a,99),a.mean()),flush=True); return a
def denoise(a):
    """OIDN through the compositor"""
    h,w=a.shape; im=bpy.data.images.new('dn',w,h,float_buffer=True); im.colorspace_settings.name='Non-Color'; q=np.ones((h,w,4),np.float32); q[...,:3]=a[...,None]; im.pixels.foreach_set(q.ravel())
    p='/tmp/lcd_%d.exr'%os.getpid(); sc.use_nodes=True; nt=sc.node_tree; nt.nodes.clear(); i=nt.nodes.new('CompositorNodeImage'); i.image=im; d=nt.nodes.new('CompositorNodeDenoise'); d.use_hdr=True; d.prefilter='NONE'; o=nt.nodes.new('CompositorNodeComposite'); nt.links.new(i.outputs[0],d.inputs[0]); nt.links.new(d.outputs[0],o.inputs[0])
    r=sc.render; r.resolution_x,r.resolution_y,r.resolution_percentage=w,h,100; r.image_settings.file_format='OPEN_EXR'; r.image_settings.color_depth='32'; r.filepath=p; r.use_compositing=True; r.use_sequencer=False
    if not sc.camera: cd=bpy.data.cameras.new('c'); co=bpy.data.objects.new('c',cd); sc.collection.objects.link(co); sc.camera=co; co.location=(0,-50,0)
    s=c.samples; c.samples=1; hid=[(x,x.hide_render) for x in bpy.data.objects]
    for x,_ in hid: x.hide_render=True
    bpy.ops.render.render(write_still=True); c.samples=s
    for x,v in hid: x.hide_render=v
    j=bpy.data.images.load(p); j.colorspace_settings.name='Non-Color'; b=np.empty(w*h*4,np.float32); j.pixels.foreach_get(b); bpy.data.images.remove(j); os.remove(p); return b.reshape(h,w,4)[...,0]
res={}
group('R'); res['cR']=bake(corr,'cR',2048,{'INDIRECT'}); res['cRd']=bake(corr,'cRd',2048,{'DIRECT'}); res['kR']=bake(cab,'kR',1024,{'DIRECT','INDIRECT'})
group('G'); res['cG']=bake(corr,'cG',2048,{'DIRECT','INDIRECT'}); res['kG']=bake(cab,'kG',1024,{'DIRECT','INDIRECT'})
group('B'); res['cB']=bake(corr,'cB',2048,{'DIRECT','INDIRECT'}); res['kB']=bake(cab,'kB',1024,{'DIRECT','INDIRECT'})
t=time.time(); res={k:np.maximum(denoise(v),0) for k,v in res.items()}; print('denoise %.0fs'%(time.time()-t))
np.savez_compressed(ROOT+f'/assets-src/bake_{VAR}.npz',**res)
# ---- encode: sqrt curve, per-channel range in the json
meta={}
r=np.random.default_rng(1)
for n,ks in(('corr',('cR','cG','cB')),('cab',('kR','kG','kB'))):
    ch=[];rg=[]
    for k in ks: m=float(np.percentile(res[k],99.9)); rg.append(m); e=np.sqrt(np.clip(res[k]/m,0,1)); ch.append(e)
    a=np.stack(ch,-1)[::-1]; a=np.floor(np.clip(a,0,1)*255+r.random(a.shape)).clip(0,255).astype(np.uint8)
    meta[n]=rg
    if n=='corr' or VAR=='residential': Image.fromarray(a).save(f'{OUT}/lm_{n}'+('_'+VAR if n=='corr' else '')+'.webp',quality=96,method=5)
# ---- probes
ALB={k:float(np.mean(v)) for k,v in VJ['alb'].items()}; ALB.update(chips=.36 if VAR!='burned' else .08,lamp=.75); WL=[float(np.mean(c)) for c in VJ['wall']]
sets=[]
for objs,n in((corr,('cR','cRd','cG','cB')),(cab,('kR',None,'kG','kB'))):
    for o in objs:
        if o.name in('dress_chips','cab_lamp'): continue
        me=o.data; uv=me.uv_layers['LM'].data; al=ALB.get(o.name.split('_',1)[1],.3); me.calc_loop_triangles()
        tr=BVHTree.FromPolygons([v.co for v in me.vertices],[t.vertices for t in me.loop_triangles]); sets.append((tr,me,uv,al,n,o.name))
from mathutils.interpolate import poly_3d_calc
N=700; g=(1+5**.5)/2; D=[Vector((math.sqrt(1-z*z)*math.cos(2*math.pi*i/g),math.sqrt(1-z*z)*math.sin(2*math.pi*i/g),z)) for i in range(N) for z in[1-2*(i+.5)/N]]
def probe(p):
    E=np.zeros((3,6))
    for d in D:
        best=None
        for s in sets:
            h=s[0].ray_cast(p,d,(best[0] if best else 40))
            if h[0] is not None: best=(h[3],h,s)
        if not best: continue
        _,(loc,nn,ti,_),(tr,me,uv,al,ks,nm)=best
        if nn.dot(d)>0 and nm not in('corr_wallL','corr_wallR'): continue
        t=me.loop_triangles[ti]; w=poly_3d_calc([me.vertices[v].co for v in t.vertices],loc); u=sum(uv[l].uv.x*q for l,q in zip(t.loops,w)); v=sum(uv[l].uv.y*q for l,q in zip(t.loops,w))
        def tx(k): a=res[k]; r=a.shape[0]; return a[min(r-1,max(0,int(v*r))),min(r-1,max(0,int(u*r)))]
        if nm.startswith('corr_wall'): al=WL[1] if loc.z>1 else WL[0]
        rad=np.array([tx(ks[0])+(tx(ks[1]) if ks[1] else 0),tx(ks[2]),tx(ks[3])])*al/math.pi
        for a in range(3):
            q=d[a]; E[:,a*2+(0 if q>0 else 1)]+=rad*abs(q)*4*math.pi/N
    return E
t=time.time(); ys=list(np.arange(-2.5,14.01,.5)); P=[]
for y in ys: P.append([probe(Vector((0,float(y),z))).round(5).tolist() for z in(.45,1.55)])
json.dump(dict(range=meta,probeStart=-2.5,probeStep=.5,probeHeights=[.45,1.55],probes=P),open(OUT+f'/light_{VAR}.json','w'),separators=(',',':'))
print('probes %.0fs'%(time.time()-t)); [print('%.1f'%y,np.array(p[1]).sum(1).round(4)) for y,p in zip(ys,P) if abs(y%2)<.01]
