import json,numpy as np,cv2,rasterio,warnings
from rasterio.vrt import WarpedVRT
from rasterio.transform import from_bounds
from rasterio.enums import Resampling as Rs
import mosaic as m
KX,KY,SZ,P=84.92,111.05,5.2,1024
O=[[rasterio.open(f'{i}_{b}.tif') for b in m.B]+[rasterio.open(f'{i}_scl.tif')] for i in m.ids]
for n,v in enumerate(json.load(open('db2.json'))['v']):
    d=SZ/2/KX,SZ/2/KY;g=SZ/(P-1)/2
    T=from_bounds(v['lon']-d[0]-g/KX,v['lat']-d[1]-g/KY,v['lon']+d[0]+g/KX,v['lat']+d[1]+g/KY,P,P);A=[]
    for o in O:
        kw=dict(crs='EPSG:4326',transform=T,width=P,height=P,nodata=0)
        with WarpedVRT(o[3],resampling=Rs.nearest,**kw) as q:s=q.read(1)
        if not s.any():continue
        a=np.zeros((P,P,3),np.float32)
        for k in range(3):
            with WarpedVRT(o[k],resampling=Rs.cubic,**kw) as q:a[...,k]=q.read(1)
        bad=cv2.dilate(np.isin(s,(0,1,3,8,9,10,11)).astype(np.uint8),np.ones((3,3),np.uint8),iterations=10);a[(bad>0)|(a[...,0]<=0)]=np.nan;A.append(a)
    with warnings.catch_warnings():
        warnings.simplefilter('ignore');r=np.nanmedian(np.stack(A),0)
    np.save(f"v_{v['q']}.npy",np.nan_to_num(r,nan=-1).astype(np.int16));print(n,v['n'],len(A),float(np.isnan(r).mean()),flush=True)
