"""Лёгкий комплект края для телефонов и слабых компьютеров и сжатие рельефа. Запуск: python3 lite.py <design/engine>

Рельеф (deflate-raw): младшие байты, старшие байты высоты, затем расстояние до берега; всё предсказано по соседям
(слева + сверху - слева сверху). Высота: zigzag uint16, шаг 0,5 м от уровня озера; берег: байт, (v - 128) * 20 м.
"""
import base64,json,sys,zlib
import cv2,numpy as np
D=sys.argv[1];js=open(f'{D}/data.js').read();d=json.loads(js[js.index('{'):js.rindex('}')+1]);GX,GZ=d['gx'],d['gz'];n=GX*GZ
def pred(a): p=np.pad(a,((1,0),(1,0)));return a-(p[1:,:-1]+p[:-1,1:]-p[:-1,:-1])
def unpred(a): return np.cumsum(np.cumsum(a,0),1)
def pack(H,sd):
    e=pred(H);z=np.where(e<0,-2*e-1,2*e).astype(np.uint16);o=zlib.compressobj(9,zlib.DEFLATED,-15)
    return o.compress((z&255).astype(np.uint8).tobytes()+(z>>8).astype(np.uint8).tobytes()+(pred(sd)&255).astype(np.uint8).tobytes())+o.flush()
raw=np.frombuffer(zlib.decompress(base64.b64decode(d['h']),-15),np.uint8);lo,hi,q=(raw[i*n:(i+1)*n].reshape(GZ,GX).astype(np.int32) for i in range(3))
if d.get('v')==2:
    z=lo|hi<<8;H=unpred(np.where(z&1,-(z+1)//2,z//2));sd=unpred(q)&255
else:
    H=np.cumsum((lo|hi<<8).astype(np.uint16).astype(np.int16).astype(np.int32),1);H=np.round(H/2).astype(np.int32);sd=q
    d['h']=base64.b64encode(pack(H,sd)).decode();d['v']=2;open(f'{D}/data.js','w').write('window.GOYCE_DATA='+json.dumps(d)+';\n')
r=lambda a:np.round(cv2.resize(a.astype(np.float32),(512,446),interpolation=cv2.INTER_AREA)).astype(np.int32)
im=lambda k:cv2.imdecode(np.frombuffer(base64.b64decode(d[k]),np.uint8),1)
import os;os.makedirs(f'{D}/lite',exist_ok=True)
open(f'{D}/lite/relief.bin','wb').write(pack(r(H),r(sd)))
s=cv2.resize(im('sat'),(1280,1115),interpolation=cv2.INTER_AREA).astype(np.float32);s=np.clip(s+(s-cv2.GaussianBlur(s,(0,0),1.))*.4,0,255).astype(np.uint8);cv2.imwrite(f'{D}/lite/sat.jpg',s,[1,80])
cv2.imwrite(f'{D}/lite/shade.jpg',cv2.resize(im('aux'),(1024,892),interpolation=cv2.INTER_AREA),[1,76,cv2.IMWRITE_JPEG_SAMPLING_FACTOR,0x111111])
print({f:os.path.getsize(f'{D}/lite/{f}') for f in os.listdir(f'{D}/lite')},'h',len(d['h'])*3//4)
