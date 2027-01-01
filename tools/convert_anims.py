"""Rocketbox motion clips -> one GLB holding only a skeleton and named clips.
usage: convert_anims.py out.glb clip[=newname] ..."""
import bpy,sys,os
from mathutils import Quaternion
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out=sys.argv[1]; bpy.ops.wm.read_factory_settings(use_empty=True); keep=None; acts=[]; restK={}
def rest(a): return {b.name:((b.parent.matrix_local.inverted()@b.matrix_local) if b.parent else b.matrix_local).to_quaternion() for b in a.data.bones}
bpy.context.scene.render.fps=30
for spec in sys.argv[2:]:
    src,_,nm=spec.partition('='); nm=nm or src
    before=set(bpy.data.objects); ba=set(bpy.data.actions)
    bpy.ops.import_scene.fbx(filepath=f'{ROOT}/assets-src/rocketbox/anims/{src}.fbx')
    new=[o for o in bpy.data.objects if o not in before]; arm=next(o for o in new if o.type=='ARMATURE')
    act=arm.animation_data.action; act.name=nm; act.use_fake_user=True; acts.append(act)
    for a in [a for a in bpy.data.actions if a not in ba and a is not act]: bpy.data.actions.remove(a)
    R=rest(arm)
    if not keep: restK=R
    # keys are stored relative to each file's own rest pose: re-express them against the first skeleton's
    worst=0
    for b in R:
        if b not in restK: continue
        c=restK[b].inverted()@R[b]; worst=max(worst,min(c.angle,6.2832-c.angle))
        fcs=[act.fcurves.find(f'pose.bones["{b}"].rotation_quaternion',index=i) for i in range(4)]
        if None in fcs: continue
        for ks in zip(*(f.keyframe_points for f in fcs)):
            q=c@Quaternion([k.co[1] for k in ks])
            for k,v in zip(ks,q): k.co[1]=v; k.interpolation='LINEAR'
    print(nm,'rest differs by up to',round(worst*57.3,1),'deg, frames',act.frame_range[:])
    for o in new:
        if o is not arm or keep: bpy.data.objects.remove(o)
    if not keep: keep=arm; keep.name='Bip01'
    # scale and pure-offset channels are constant: drop them. face bones are driven by shapes instead
    for fc in list(act.fcurves):
        dp=fc.data_path
        if dp.endswith('scale') or ('pose.bones' in dp and dp.endswith('location')) or 'Nub' in dp: act.fcurves.remove(fc)
keep.animation_data.action=None
for t in list(keep.animation_data.nla_tracks): keep.animation_data.nla_tracks.remove(t)
for a in acts:
    t=keep.animation_data.nla_tracks.new(); t.name=a.name; s=t.strips.new(a.name,0,a); s.extrapolation='NOTHING'
    try: s.action_slot=a.slots[0]
    except Exception as e: print('slot',e)
bpy.ops.object.select_all(action='DESELECT'); keep.select_set(True)
bpy.ops.export_scene.gltf(filepath=out,export_format='GLB',use_selection=True,export_animations=True,export_animation_mode='NLA_TRACKS',export_optimize_animation_size=True,export_force_sampling=True,export_yup=True)
print([(a.name,a.frame_range[:]) for a in acts],os.path.getsize(out)//1024,'KB')
