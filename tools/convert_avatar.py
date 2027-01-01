"""Rocketbox FBX -> GLB (geometry, skeleton, a small set of face shapes) + packed WebP textures.
usage: convert_avatar.py <Avatar_Name> <out_dir> [subdiv_head=1]"""
import bpy,sys,os,glob,json,numpy as np
from PIL import Image
name,out=sys.argv[1],sys.argv[2]
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC=f'{ROOT}/assets-src/rocketbox/{name}'
os.makedirs(out,exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=f'{SRC}/{name}_facial.fbx')
arm=next(o for o in bpy.data.objects if o.type=='ARMATURE')
me=max((o for o in bpy.data.objects if o.type=='MESH'),key=lambda o:len(o.data.polygons))
for o in list(bpy.data.objects):
    if o.type=='MESH' and o is not me: bpy.data.objects.remove(o)
arm.animation_data_clear()
for a in list(bpy.data.actions): bpy.data.actions.remove(a)
me.name='body'

# ---- face shapes: blend several of the library's shapes into the few the game drives
WANT={
 'blink':{'AK_09_EyeBlinkLeft':1,'AK_10_EyeBlinkRight':1},
 'jawOpen':{'AK_25_JawOpen':1},
 'browUp':{'AK_03_BrowInnerUp':1},
 'browDown':{'AK_01_BrowDownLeft':1,'AK_02_BrowDownRight':1},
 'frown':{'AK_30_MouthFrownLeft':1,'AK_31_MouthFrownRight':1},
 'stretch':{'AK_46_MouthStretchLeft':1,'AK_47_MouthStretchRight':1},
 'wide':{'AK_21_EyeWideLeft':1,'AK_22_EyeWideRight':1},
 'squint':{'AK_19_EyeSquintLeft':1,'AK_20_EyeSquintRight':1},
 'funnel':{'AK_32_MouthFunnel':1},
 'pucker':{'AK_38_MouthPucker':1},
}
kb=me.data.shape_keys.key_blocks; n=len(me.data.vertices)
co=np.empty(n*3); kb[0].data.foreach_get('co',co); base=co.copy()
shapes={}
for k,mix in WANT.items():
    d=np.zeros(n*3)
    for s,w in mix.items():
        kb[s].data.foreach_get('co',co); d+=(co-base)*w
    shapes[k]=d
me.shape_key_clear()
me.data.vertices.foreach_set('co',base)

# ---- give the eyeballs their own material so reflections can be controlled
vg={g.index:g.name for g in me.vertex_groups}
eye=np.zeros(n,bool)
for v in me.data.vertices:
    eye[v.index]=sum(g.weight for g in v.groups if vg[g.group] in('Bip01 REye','Bip01 LEye'))>.9
names=[m.name for m in me.data.materials]; print('materials',names)
kinds=['body','head','hair']; order=[next((k for k,s in zip(kinds,('_body','_head','_opacity')) if s in m),m) for m in names]
for m,k in zip(me.data.materials,order): m.name=k
em=bpy.data.materials.new('eye'); me.data.materials.append(em); ei=len(me.data.materials)-1
hi=order.index('head'); ne=0
for p in me.data.polygons:
    if all(eye[v] for v in p.vertices): p.material_index=ei; ne+=1
print('eye faces',ne)

# ---- one level of smoothing on every surface; the shapes go through the same modifier
def mod_eval(delta):
    me.data.vertices.foreach_set('co',base+delta); me.data.update()
    dg=bpy.context.evaluated_depsgraph_get(); ev=me.evaluated_get(dg); m=ev.to_mesh()
    c=np.empty(len(m.vertices)*3); m.vertices.foreach_get('co',c); ev.to_mesh_clear(); return c
if int(sys.argv[3]) if len(sys.argv)>3 else 1:
    for md in me.modifiers: md.show_viewport=False
    s=me.modifiers.new('ss','SUBSURF'); s.levels=1; s.render_levels=1; s.boundary_smooth='PRESERVE_CORNERS'; s.uv_smooth='PRESERVE_BOUNDARIES'
    b2=mod_eval(np.zeros(n*3)); new={k:mod_eval(d)-b2 for k,d in shapes.items()}
    me.data.vertices.foreach_set('co',base); me.data.update()
    bpy.context.view_layer.objects.active=me; me.select_set(True)
    bpy.ops.object.modifier_move_to_index(modifier='ss',index=0)
    s.show_viewport=True
    bpy.ops.object.modifier_apply(modifier='ss')
    shapes=new; base=np.empty(len(me.data.vertices)*3); me.data.vertices.foreach_get('co',base)
    for md in me.modifiers: md.show_viewport=True
me.shape_key_add(name='Basis')
for k,d in shapes.items():
    d=np.where(np.abs(d)<2e-3,0,d)
    s=me.shape_key_add(name=k); s.data.foreach_set('co',base+d); s.value=0
for p in me.data.polygons: p.use_smooth=True
if me.data.has_custom_normals:
    bpy.context.view_layer.objects.active=me; bpy.ops.mesh.customdata_custom_splitnormals_clear()
for m in me.data.materials:
    m.use_nodes=True
bpy.ops.export_scene.gltf(filepath=f'{out}/{name}.glb',export_format='GLB',export_animations=False,export_morph=True,export_morph_normal=True,
    export_tangents=False,export_materials='EXPORT',export_image_format='NONE',export_skins=True,export_all_influences=False,export_yup=True)
print('verts',len(me.data.vertices),'tris',sum(len(p.vertices)-2 for p in me.data.polygons),os.path.getsize(f'{out}/{name}.glb')//1024,'KB')

# ---- textures. mask map: R = specular strength, G = roughness, B = skin
def tga(s):
    f=glob.glob(f'{SRC}/*_{s}.tga'); return Image.open(f[0]) if f else None
def web(im,n,q=88): im.save(f'{out}/{name}_{n}.webp',quality=q,method=6)
for part in('head','body'):
    c=tga(f'{part}_color').convert('RGB'); web(c,f'{part}_color')
    web(tga(f'{part}_normal').convert('RGB'),f'{part}_normal',92)
    a=np.asarray(c,np.float32)/255; sp=np.asarray(tga(f'{part}_specular').convert('L'),np.float32)/255
    r,g,b=a[...,0],a[...,1],a[...,2]; mx=a.max(-1); sat=(mx-a.min(-1))/(mx+1e-4)
    skin=((r>g*1.08)&(g>=b*.92)&(r>.3)&(sat>.14)&(sat<.62)).astype(np.float32)
    im=Image.fromarray((skin*255).astype(np.uint8))
    from PIL import ImageFilter
    skin=np.asarray(im.resize((512,512),Image.BILINEAR).filter(ImageFilter.MedianFilter(7)).filter(ImageFilter.GaussianBlur(3)).resize(c.size,Image.BILINEAR),np.float32)/255
    if part=='head':
        sn=sp/max(np.percentile(sp[sp>.01],98),1e-3); rough=np.clip(.62-.27*sn,.3,.75)
    else:
        sn=np.clip(sp*2.5,0,1); rough=np.clip(.92-.5*sn,.35,.95); rough=np.where(skin>.5,.55,rough)
    m=np.stack([np.clip(sn,0,1),rough,skin],-1)
    web(Image.fromarray((m*255).astype(np.uint8)).resize((1024,1024),Image.LANCZOS),f'{part}_mask',88)
h=tga('opacity_color')
if h: h.save(f'{out}/{name}_hair.webp',quality=88,method=6,exact=True)
print([(os.path.basename(f),os.path.getsize(f)//1024) for f in sorted(glob.glob(f'{out}/{name}*'))])
