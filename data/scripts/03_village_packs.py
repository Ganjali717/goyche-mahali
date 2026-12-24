import gzip,numpy as np,cv2,base64,json,zlib,math,urllib.request,concurrent.futures as cf,os,collections
import pyarrow.parquet as pq,shapely
from scipy import ndimage as nd
db=json.load(open('db.json'));KX,KY=84.92,111.05;SZ=5.2;Z=14;N=2**Z
rd=lambda t:np.frombuffer(gzip.open(f'/tmp/geo/{t}.gz').read(),'>i2').reshape(3601,3601).astype(np.float32)
dem=np.vstack([np.hstack([rd('N40E044')[:,:-1],rd('N40E045')[:,:-1],rd('N40E046')])[:-1],np.hstack([rd('N39E044')[:,:-1],rd('N39E045')[:,:-1],rd('N39E046')])])
fx=lambda o:(o+180)/360*N;fy=lambda a:(1-np.arcsinh(np.tan(np.radians(a)))/np.pi)/2*N
os.makedirs('/tmp/sat14',exist_ok=True)
def tile(t):
    p=f'/tmp/sat14/{t[0]}_{t[1]}.jpg'
    if not os.path.exists(p):
        for k in range(4):
            try: open(p,'wb').write(urllib.request.urlopen(f'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2017_3857/default/g/{Z}/{t[1]}/{t[0]}.jpg',timeout=30).read());break
            except Exception as e: err=e
        else: print('miss',t,err);return
def box(v):
    dx,dy=SZ/2/KX,SZ/2/KY;return v['lon']-dx,v['lon']+dx,v['lat']-dy,v['lat']+dy
T=set()
for v in db['v']:
    a,b,c,d=box(v)
    T|={(x,y) for x in range(int(fx(a)),int(fx(b))+1) for y in range(int(fy(d)),int(fy(c))+1)}
print('tiles',len(T))
with cf.ThreadPoolExecutor(6) as ex:list(ex.map(tile,T))
b=pq.read_table('/tmp/osm/ov_building.parquet',columns=['geometry','height','num_floors']);G=shapely.from_wkb(b['geometry'].to_numpy(zero_copy_only=False));C=shapely.centroid(G);BX,BY=shapely.get_x(C),shapely.get_y(C)
s=pq.read_table('/tmp/osm/ov_segment.parquet',columns=['geometry','subtype','class']);sub=s['subtype'].to_pylist();cl=s['class'].to_pylist();SG=shapely.from_wkb(s['geometry'].to_numpy(zero_copy_only=False));SB=shapely.bounds(SG)
W={'motorway':16,'trunk':14,'primary':12,'secondary':10,'tertiary':8,'residential':6,'unclassified':6,'living_street':5,'service':4,'track':3.2,'path':2,'footway':2}
B64=lambda x:base64.b64encode(x).decode()
P=1024;out={};tot=0
for v in db['v']:
    a,bb,c,d=box(v);lon=np.linspace(a,bb,P);lat=np.linspace(d,c,P)
    x0,x1,y0,y1=int(fx(a)),int(fx(bb)),int(fy(d)),int(fy(c));m=np.zeros(((y1-y0+1)*256,(x1-x0+1)*256,3),np.uint8)
    for x in range(x0,x1+1):
        for y in range(y0,y1+1):
            i=cv2.imread(f'/tmp/sat14/{x}_{y}.jpg')
            if i is not None: m[(y-y0)*256:(y-y0+1)*256,(x-x0)*256:(x-x0+1)*256]=i
    mx=((fx(lon)-x0)*256).astype(np.float32);my=((fy(lat)-y0)*256).astype(np.float32)
    im=cv2.remap(m,np.tile(mx,(P,1)),np.tile(my[:,None],(1,P)),cv2.INTER_CUBIC).astype(np.float32)
    im=np.clip(im+(im-cv2.GaussianBlur(im,(0,0),1.6))*.55,0,255)
    raw=im.copy()
    # roads
    mk=np.zeros((P,P),np.uint8);ppm=P/(SZ*1000)
    for k in np.nonzero((SB[:,0]<bb)&(SB[:,2]>a)&(SB[:,1]<d)&(SB[:,3]>c))[0]:
        if sub[k]!='road': continue
        w=W.get(cl[k],4);q=shapely.get_coordinates(SG[k]);q=np.stack([(q[:,0]-a)/(bb-a)*P,(d-q[:,1])/(d-c)*P],1)
        t=np.zeros_like(mk) if 0 else mk;cv2.polylines(t,[np.round(q*16).astype(np.int32)],False,int(110+min(w,10)*13),max(1,round(w*ppm*1.0)),cv2.LINE_AA,4)
    al=(cv2.GaussianBlur(mk,(0,0),.6)/255.*.8)[...,None];im=im*(1-al)+np.array([128,150,163.])*al
    jp=cv2.imencode('.jpg',np.clip(im,0,255).astype(np.uint8),[1,83])[1].tobytes()
    # terrain 27 m
    H=192;r=((41-np.linspace(d,c,H))*3600);q=((np.linspace(a,bb,H)-44)*3600);R,Q=np.meshgrid(r,q,indexing='ij')
    r0,q0=int(r[0])-8,int(q[0])-8;crop=dem[r0:int(r[-1])+9,q0:int(q[-1])+9];h=nd.map_coordinates(nd.gaussian_filter(crop,1.0),[R-r0,Q-q0],order=3)
    hi=np.round((h-1898)*8).astype(np.int32);dd=np.diff(hi,axis=1,prepend=0).astype(np.int16).view(np.uint16)
    z=zlib.compressobj(9,zlib.DEFLATED,-15);hz=z.compress((dd&255).astype(np.uint8).tobytes()+(dd>>8).astype(np.uint8).tobytes())+z.flush()
    # buildings: x,z (m), half length, half width (dm), angle, height (dm)
    X=(BX-v['lon'])*KX*1000;Y=-(BY-v['lat'])*KY*1000;I=np.nonzero((abs(X)<2450)&(abs(Y)<2450))[0];I=I[np.argsort(np.hypot(X[I],Y[I]))][:4200];bl=[]
    for k in I:
        rc=shapely.get_coordinates(shapely.minimum_rotated_rectangle(G[k]))
        if len(rc)<4: continue
        p=np.stack([(rc[:,0]-v['lon'])*KX*1000,-(rc[:,1]-v['lat'])*KY*1000],1);e1,e2=p[1]-p[0],p[2]-p[1];l1,l2=np.hypot(*e1),np.hypot(*e2)
        if l1<l2: e1,l1,l2=e2,l2,l1
        if l1<3.5 or l1>140: continue
        an=math.atan2(e1[1],e1[0])%math.pi;ht=b['height'][int(k)].as_py() or (b['num_floors'][int(k)].as_py() or 0)*3 or (3.4 if l1<14 else 4.2 if l1<30 else 6)
        ct=p[:4].mean(0);bl.append([round(ct[0]),round(ct[1]),min(255,round(l1*2)),min(255,round(l2*2)),round(an/math.pi*255),min(255,round(ht*10))])
    bl=np.array(bl or np.zeros((0,6)),np.int32).reshape(-1,6)
    # trees where the satellite shows dark green
    f=cv2.GaussianBlur(raw,(0,0),1.0);ex=2*f[...,1]-f[...,0]-f[...,2];lu=f.mean(2);w=np.clip((ex-14)/26,0,1)*np.clip((92-lu)/40,0,1)
    w[lu<6]=0;yy,xx=np.mgrid[0:P,0:P];rr=np.hypot(xx-P/2,yy-P/2)/P*SZ;w=w*np.clip(1.5-rr*.55,.12,1)*(mk<40)
    rng=np.random.default_rng(len(out)+5);t=[]
    if w.sum()>5:
        n=int(min(2600,w.sum()*.16));k=rng.choice(P*P,n,p=(w/w.sum()).ravel());t=np.stack([(k%P+rng.random(n))/P*SZ*1000-SZ*500,(k//P+rng.random(n))/P*SZ*1000-SZ*500],1)
    # garden trees beside houses
    gd=bl[(np.hypot(bl[:,0],bl[:,1])<1500)][:900,:2]
    if len(gd): 
        u=rng.random((len(gd),2))*6.283;gt=gd+np.stack([np.cos(u[:,0]),np.sin(u[:,0])],1)*(11+rng.random((len(gd),1))*9);t=np.vstack([t,gt]) if len(t) else gt
    t=np.round(np.array(t).reshape(-1,2)).astype('<i2')
    c_=lambda L,A,O:float(np.interp(0,[0,1],[0,1]))
    out[v['q']]=dict(h=B64(hz),s=B64(jp),b=B64(bl[:,:2].astype('<i2').tobytes()+bl[:,2:].astype(np.uint8).tobytes()),n=len(bl),t=B64(t.tobytes()),e=round(float(h[H//2,H//2])))
    v['e']=round(float(h[H//2-4:H//2+4,H//2-4:H//2+4].mean()));tot+=len(json.dumps(out[v['q']]))
# distance to the lake
sys_l=np.abs(dem-1898)<=2;lab,_=nd.label(nd.binary_opening(sys_l,iterations=2));lk=lab==lab[int((41-40.35)*3600),int(1.4*3600)];ds=nd.distance_transform_edt(~lk[::4,::4],sampling=(KY/900,KX/900))
for v in db['v']: v['ld']=round(float(ds[int((41-v['lat'])*900),int((v['lon']-44)*900)]),1)
# bundles of near neighbours
left=sorted(db['v'],key=lambda v:(v['r'],v['lon']));B=[];
while left:
    f=left.pop(0);left.sort(key=lambda v:np.hypot((v['lon']-f['lon'])*KX,(v['lat']-f['lat'])*KY)+(0 if v['r']==f['r'] else 20));g=[f]+left[:3];left=left[3:];left.sort(key=lambda v:(v['r'],v['lon']));B.append(g)
for f in os.listdir('pack'):os.remove('pack/'+f)
for i,g in enumerate(B):
    s=json.dumps({v['q']:out[v['q']] for v in g},separators=(',',':'));open(f'pack/p{i:02d}.json','w').write(s)
    for v in g:v['k']=i
json.dump(db,open('db2.json','w'),ensure_ascii=False);print(len(B),'packs',tot//1e6,'MB',max(os.path.getsize('pack/'+f) for f in os.listdir('pack'))//1000,'KB max')
print([(v['n'],v['e'],v['ld'],out[v['q']]['n']) for v in db['v']][:12])
