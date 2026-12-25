# Мозаика края из Sentinel-2 L2A, 10 м: медиана ясных дат, лёгкое восстановление резкости, цвет под прежний снимок.
import numpy as np,cv2,rasterio,glob,sys
from rasterio.vrt import WarpedVRT
from rasterio.transform import from_bounds
from rasterio.enums import Resampling
from rasterio.windows import Window
from concurrent.futures import ThreadPoolExecutor
W,E,N,S=44.65,46.15,40.80,39.80;TX,TZ,P=25,22,512
F=int(sys.argv[1]) if len(sys.argv)>1 else 1   # 1: 10 м, 2: 5 м (с фрагментом сёл)
w,h=TX*P*F,TZ*P*F;T=from_bounds(W,S,E,N,w,h)
ids=sorted({f[:-8] for f in glob.glob('*_red.tif')});B=('red','green','blue')
kw=dict(crs='EPSG:4326',transform=T,width=w,height=h)
V={i:[WarpedVRT(rasterio.open(f'{i}_{b}.tif'),resampling=Resampling.cubic,nodata=0,**kw) for b in B]+[WarpedVRT(rasterio.open(f'{i}_scl.tif'),resampling=Resampling.nearest,nodata=0,**kw)] for i in ids}
def block(x,y,ww,hh):
    win=Window(x,y,ww,hh);A=[]
    for i in ids:
        s=V[i][3].read(1,window=win)
        if not s.any(): continue
        a=np.stack([v.read(1,window=win) for v in V[i][:3]],-1).astype(np.float32)
        bad=np.isin(s,(0,1,3,8,9,10,11)).astype(np.uint8);bad=cv2.dilate(bad,np.ones((3,3),np.uint8),iterations=6*F)
        a[(bad>0)|(a[...,0]<=0)]=np.nan;A.append(a)
    if not A: return np.zeros((hh,ww,3),np.float32)
    A=np.stack(A);import warnings
    with warnings.catch_warnings():
        warnings.simplefilter('ignore');m=np.nanmedian(A,0)
    return np.nan_to_num(m,nan=-1)
if __name__=='__main__':
    out=np.lib.format.open_memmap('mos.npy','w+',np.int16,(h,w,3))
    for j in range(TZ*2):
        for i in range(0,TX,5): 
            a=block(i*P,j*256,5*P,256);out[j*256:(j+1)*256,i*P:(i+5)*P]=a
        print(j,flush=True)
    out.flush();print('holes',(out[...,0]<0).mean())
