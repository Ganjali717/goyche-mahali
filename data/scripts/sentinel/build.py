import numpy as np,cv2,pickle,json,base64,os,sys,re,zlib,math
import tone,upscale as up,pyarrow.parquet as pq,shapely
D=os.environ.get('REPO','../..')+'/design/';L=pickle.load(open('lut.pkl','rb'));B64=lambda x:base64.b64encode(x).decode()
def grade(t):  # чуть меньше красного в пашне: в июле она рыжая, рядом с зелёным склоном режет глаз
    y=t.mean(2,keepdims=True);return np.clip(t*np.array([.95,1.0,.97],np.float32)+(t-y)*.02,0,255)
what=sys.argv[1]
if what=='tiles':
    W,H=12800,11264;m=np.load('mos.npy',mmap_mode='r')
    src=open(os.environ.get('REPO','../..')+'/data/scripts/01_terrain_base.py').read().split("s=cv2.imread")[0];src=src.replace("print('height',len(raw))","0");g={};exec(src,g)
    ao=g['ao'].astype(np.float32);AO=cv2.resize(ao,(W//4,H//4),interpolation=cv2.INTER_LINEAR)
    o=np.empty((H,W,3),np.uint8);p=16
    for y in range(0,H,512):
        a,b=max(0,y-p),min(H,y+512+p);x=grade(tone.tone(tone.rl(m[a:b],.62,7),L))
        k=cv2.resize(AO[max(0,y//4-1):y//4+129],None,fx=1,fy=1) if 0 else cv2.resize(AO[y//4:y//4+128],(W,512),interpolation=cv2.INTER_LINEAR)
        o[y:y+512]=np.clip(x[y-a:y-a+512]*(k**.6)[...,None],0,255)
    np.save('full.npy',o)
    os.makedirs(D+'detail',exist_ok=True);tot=0
    for l,(nx,nz) in enumerate([(25,22),(13,11)]):
        z=o if l==0 else cv2.copyMakeBorder(cv2.resize(o,(W//2,H//2),interpolation=cv2.INTER_AREA),0,0,0,256,cv2.BORDER_REPLICATE)
        for j in range(nz):
            for i in range(nx):
                t=z[j*512:j*512+512,i*512:i*512+512];e=cv2.imencode('.webp',t[...,::-1],[cv2.IMWRITE_WEBP_QUALITY,74])[1].tobytes();tot+=len(e);open(D+f'detail/{l}_{i}_{j}.webp','wb').write(e)
        print(l,tot)
    s=cv2.resize(o,(2048,1784),interpolation=cv2.INTER_AREA).astype(np.float32);s=np.clip(s+(s-cv2.GaussianBlur(s,(0,0),1.0))*.5,0,255).astype(np.uint8)
    jp=cv2.imencode('.jpg',s[...,::-1],[1,84])[1].tobytes();print('sat',len(jp))
    js=open(D+'engine/data.js').read();d=json.loads(js[js.index('{'):js.rindex('}')+1]);d['sat']=B64(jp);open(D+'engine/data.js','w').write('window.GOYCE_DATA='+json.dumps(d)+';\n')
else:
    KX,KY,SZ,P=84.92,111.05,5.2,1024;db={v['q']:v for v in json.load(open('db2.json'))['v']}
    r=pq.read_table('/tmp/osm/ov_segment.parquet',columns=['geometry','subtype','class']);ok=[a=='road' and c not in('path','footway','steps') for a,c in zip(r['subtype'].to_pylist(),r['class'].to_pylist())]
    G=shapely.from_wkb(r['geometry'].to_numpy(zero_copy_only=False))[np.array(ok)];SB=shapely.bounds(G);tot=0
    for f in sorted(os.listdir(D+'packs')):
        pk=json.load(open(D+'packs/'+f))
        for q,v in pk.items():
            c=db[q];im=tone.tone(tone.rl(np.load(f'v_{q}.npy'),1.2,9),L);im=grade(im);raw=im[...,::-1].astype(np.float32)
            v['s']=B64(cv2.imencode('.webp',up.village(raw,v),[cv2.IMWRITE_WEBP_QUALITY,76])[1].tobytes())
            a,b,s,n=c['lon']-SZ/2/KX,c['lon']+SZ/2/KX,c['lat']-SZ/2/KY,c['lat']+SZ/2/KY;mk=np.zeros((P,P),np.uint8)
            for k in np.nonzero((SB[:,0]<b)&(SB[:,2]>a)&(SB[:,1]<n)&(SB[:,3]>s))[0]:
                z=shapely.get_coordinates(G[k]);cv2.polylines(mk,[np.round(np.stack([(z[:,0]-a)/(b-a)*P,(n-z[:,1])/(n-s)*P],1)*16).astype(np.int32)],False,255,3,cv2.LINE_AA,4)
            N=v['n'];bb=base64.b64decode(v['b']);bl=np.frombuffer(bb[:N*4],'<i2').reshape(-1,2)
            for x,y in bl: cv2.circle(mk,(int((x/1000/SZ+.5)*P),int((y/1000/SZ+.5)*P)),2,255,-1)
            fl=cv2.GaussianBlur(raw,(0,0),1.0);ex=2*fl[...,1]-fl[...,0]-fl[...,2];lu=fl.mean(2);w=np.clip((ex-12)/24,0,1)*np.clip((84-lu)/36,0,1);w[lu<6]=0
            yy,xx=np.mgrid[0:P,0:P];rr=np.hypot(xx-P/2,yy-P/2)/P*SZ;w=w*np.clip(1.5-rr*.55,.12,1)*(mk<40);rng=np.random.default_rng(int(q[1:])%99991);t=[]
            if w.sum()>5:
                k=rng.choice(P*P,int(min(2600,w.sum()*.16)),p=(w/w.sum()).ravel());t=np.stack([(k%P+rng.random(len(k)))/P*SZ*1000-SZ*500,(k//P+rng.random(len(k)))/P*SZ*1000-SZ*500],1)
            gd=bl[np.hypot(bl[:,0].astype(float),bl[:,1])<1500][:900]
            if len(gd):
                u=rng.random((len(gd),3));gt=gd+np.stack([np.cos(u[:,0]*6.283),np.sin(u[:,0]*6.283)],1)*(11+u[:,2:]*9);px=((gt/1000/SZ+.5)*P).astype(int).clip(0,P-1);gt=gt[mk[px[:,1],px[:,0]]<40];t=np.vstack([t,gt]) if len(t) else gt
            v['t']=B64(np.round(np.array(t).reshape(-1,2)).astype('<i2').tobytes())
        s=json.dumps(pk,separators=(',',':'));tot+=len(s);open(D+'packs/'+f,'w').write(s)
    print('packs',tot)
