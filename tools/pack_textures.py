"""Packs CC0 scans into the two-texture layers the surface shaders read.
 X_c : colour (or luma / height / roughness for layers that get repainted)   X_n : normal.xy + roughness"""
import os,numpy as np,concurrent.futures as cf
from PIL import Image
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); A=R+'/assets-src'; O=R+'/public/assets/tex'; os.makedirs(O,exist_ok=True)
def L(p,s,m='RGB'): return np.asarray(Image.open(p).convert(m).resize((s,s),Image.LANCZOS),np.float32)/255
def S(n,a,q): Image.fromarray((np.clip(a,0,1)*255+.5).astype(np.uint8)).save(f'{O}/{n}.webp',quality=q,method=5); return n,os.path.getsize(f'{O}/{n}.webp')//1024
def norm(h): lo,hi=np.percentile(h,[.5,99.5]); return np.clip((h-lo)/(hi-lo),0,1)
def job(n,src,size,repaint):
    if src.startswith('acg:'):
        i=src[4:]; b=f'{A}/ambientcg/{i}/{i}_2K-JPG_'; col=L(b+'Color.jpg',size); nor=L(b+'NormalGL.jpg',size); ro=L(b+'Roughness.jpg',size,'L'); h=L(b+'Displacement.jpg',size,'L')
    else:
        b=f'{A}/polyhaven/{src}/'; col=L(b+'Diffuse.jpg',size); nor=L(b+'nor_gl.jpg',size); ro=L(b+'arm.jpg',size)[...,1]; h=L(b+'Displacement.jpg',size,'L')
    if repaint: l=col@np.array([.3,.59,.11],np.float32); c=np.stack([l/np.median(l)*.5,norm(h),ro],-1)
    else: c=col
    return S(n+'_c',c,86),S(n+'_n',np.stack([nor[...,0],nor[...,1],ro],-1),90)
J=[('paint','peeling_painted_wall',2048,1),('plaster','rough_plaster_broken',2048,0),('tilebed','worn_tile_floor',2048,0),('lino','linoleum_brown',1024,1),('steel','acg:Metal054A',1024,1),('rubber','rubber_tiles',1024,0),('door','green_metal_rust',1024,1)]
if __name__=='__main__':
    with cf.ProcessPoolExecutor(7) as ex:
        for r in ex.map(job,*zip(*J)): print(r)
