"""Downloads the source assets (MIT Rocketbox avatars, CC0 Poly Haven and ambientCG) into assets-src/."""
import json,os,sys,urllib.request,concurrent.futures as cf,urllib.parse
ROOT=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),'assets-src')
UA={'User-Agent':'asset-fetch/1.0'}
def get(u):
    return urllib.request.urlopen(urllib.request.Request(u,headers=UA),timeout=120).read()
def save(u,p):
    if os.path.exists(p) and os.path.getsize(p)>0: return p,'cached'
    os.makedirs(os.path.dirname(p),exist_ok=True)
    for i in range(3):
        try:
            d=get(u); open(p,'wb').write(d); return p,len(d)
        except Exception as e: err=e
    return p,'FAILED %r'%err
TEX=sys.argv[1].split(',') if len(sys.argv)>1 and sys.argv[1] else []
MOD=sys.argv[2].split(',') if len(sys.argv)>2 and sys.argv[2] else []
HDR=sys.argv[3].split(',') if len(sys.argv)>3 and sys.argv[3] else []
ACG=sys.argv[4].split(',') if len(sys.argv)>4 and sys.argv[4] else []
AV=sys.argv[5].split(',') if len(sys.argv)>5 and sys.argv[5] else []
AN=sys.argv[6].split(',') if len(sys.argv)>6 and sys.argv[6] else []
jobs=[]
def files(i): return json.loads(get('https://api.polyhaven.com/files/'+i))
with cf.ThreadPoolExecutor(12) as ex:
    for i,f in zip(TEX,ex.map(files,TEX)):
        for k in ('Diffuse','nor_gl','arm','Displacement'):
            if k in f: jobs.append((f[k]['2k']['jpg']['url'],f'{ROOT}/polyhaven/{i}/{k}.jpg'))
    for i,f in zip(MOD,ex.map(files,MOD)):
        r='1k'; g=f['gltf'][r]['gltf']
        jobs.append((g['url'],f'{ROOT}/models/{i}/{i}.gltf'))
        for n,v in g['include'].items(): jobs.append((v['url'],f'{ROOT}/models/{i}/{n}'))
    for i,f in zip(HDR,ex.map(files,HDR)):
        jobs.append((f['hdri']['4k']['hdr']['url'],f'{ROOT}/hdri/{i}_4k.hdr'))
    for i in ACG: jobs.append((f'https://ambientcg.com/get?file={i}_2K-JPG.zip',f'{ROOT}/ambientcg/{i}/{i}.zip'))
    if AV or AN:
        t=json.loads(get('https://api.github.com/repos/microsoft/Microsoft-Rocketbox/git/trees/master?recursive=1'))['tree']
        for x in t:
            p=x['path']
            if x['type']!='blob': continue
            for a in AV:
                if p.startswith('Assets/Avatars/') and f'/{a}/' in p and not p.endswith('.meta') and not p.endswith(f'{a}.fbx'):
                    jobs.append(('https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/master/'+urllib.parse.quote(p),f'{ROOT}/rocketbox/{a}/{os.path.basename(p)}'))
            for a in AN:
                if p.startswith('Assets/Animations/') and p.endswith('/'+a+'.max.fbx'):
                    jobs.append(('https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/master/'+urllib.parse.quote(p),f'{ROOT}/rocketbox/anims/{a}.fbx'))
    bad=0;tot=0
    for p,r in ex.map(lambda j:save(*j),jobs):
        if isinstance(r,int): tot+=r
        elif 'FAILED' in r: bad+=1;print(p,r)
print(len(jobs),'files',tot//1000000,'MB new',bad,'failed')
