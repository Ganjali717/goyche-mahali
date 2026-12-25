"""Дороги края из Overture Maps (OpenStreetMap, ODbL) двумя двоичными файлами: roads.bin (улицы и дороги) и tracks.bin (полевые дороги и тропы).

python3 05_roads.py <ov_segment.parquet> <design/engine>

Формат до сжатия (deflate-raw), всё little-endian:
  uint32 число дорог R, uint32 число точек P
  uint8[R] класс, uint8[R] покрытие (1 твёрдое), uint16[R] число точек дороги
  int32[R] x первой точки, int32[R] z первой точки (метры от центра сцены 45.4 / 40.3, z растёт на юг)
  dx, затем dz остальных точек (P-R штук): zigzag uint16, сначала все младшие байты, потом все старшие
Дороги идут от главных к тропам.
"""
import struct,sys,zlib,math
import numpy as np,pyarrow.parquet as pq,shapely
src,dst=sys.argv[1:3]
KX=1.5*111.32*math.cos(math.radians(40.3))/1.5*1000;KZ=111050
C=dict(trunk=0,motorway=0,primary=1,secondary=2,tertiary=3,unclassified=4,residential=5,living_street=6,pedestrian=6,service=7,unknown=7,track=8,path=9,footway=9)
t=pq.read_table(src,columns=['geometry','subtype','class','road_surface','road_flags']).to_pydict()
R=[]
for g,s,k,sf,fl in zip(t['geometry'],t['subtype'],t['class'],t['road_surface'],t['road_flags']):
    if s!='road' or k not in C or any('is_abandoned' in (f['values'] or []) for f in fl or []): continue
    q=shapely.get_coordinates(shapely.from_wkb(g));q=np.stack([(q[:,0]-45.4)*KX,(40.3-q[:,1])*KZ],1)
    q=shapely.get_coordinates(shapely.simplify(shapely.LineString(q),1.5 if C[k]<8 else 5));p=np.round(q).astype(np.int64)
    keep=np.r_[True,np.any(np.diff(p,axis=0)!=0,axis=1)];p=p[keep]
    if len(p)<2: continue
    d=np.abs(np.diff(p,axis=0)).max()
    if d>32000: raise SystemExit('слишком длинный отрезок')
    v=sf[0]['value'] if sf else None
    R.append((C[k],int(v in('paved','paving_stones') or v is None and C[k]<4),p))
R.sort(key=lambda r:(r[0],int(r[2][0,1]//4000),int(r[2][0,0]//4000)))
def save(name,R):
    n=[len(r[2]) for r in R];D=np.concatenate([np.diff(r[2],axis=0) for r in R])
    b=struct.pack('<II',len(R),sum(n))+bytes(r[0] for r in R)+bytes(r[1] for r in R)+np.array(n,'<u2').tobytes()
    b+=np.array([r[2][0,0] for r in R],'<i4').tobytes()+np.array([r[2][0,1] for r in R],'<i4').tobytes()
    for a in(D[:,0],D[:,1]):
        u=np.where(a<0,-2*a-1,2*a).astype(np.uint16);b+=(u&255).astype(np.uint8).tobytes()+(u>>8).astype(np.uint8).tobytes()
    z=zlib.compressobj(9,zlib.DEFLATED,-15);z=z.compress(b)+z.flush();open(f'{dst}/{name}.bin','wb').write(z);print(name,len(R),'дорог',sum(n),'точек',len(b),'->',len(z),'байт')
save('roads',[r for r in R if r[0]<8]);save('tracks',[r for r in R if r[0]>7])
