import math,concurrent.futures as cf,urllib.request,numpy as np,cv2
W,E,N,S=44.65,46.15,40.80,39.80;z=12;n=2**z
fx=lambda o:(o+180)/360*n; fy=lambda a:(1-math.asinh(math.tan(math.radians(a)))/math.pi)/2*n
x0,x1,y0,y1=int(fx(W)),int(fx(E)),int(fy(N)),int(fy(S))
def g(t):
    x,y=t
    for k in range(4):
        try: return x,y,cv2.imdecode(np.frombuffer(urllib.request.urlopen(f'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2017_3857/default/g/{z}/{y}/{x}.jpg',timeout=30).read(),np.uint8),1)
        except Exception as e: err=e
    print(t,err); return x,y,np.zeros((256,256,3),np.uint8)
L=[(x,y) for x in range(x0,x1+1) for y in range(y0,y1+1)];print(len(L))
m=np.zeros(((y1-y0+1)*256,(x1-x0+1)*256,3),np.uint8)
with cf.ThreadPoolExecutor(6) as ex:
    for x,y,i in ex.map(g,L): m[(y-y0)*256:(y-y0+1)*256,(x-x0)*256:(x-x0+1)*256]=i
TW,TH=4096,3570
lon=np.linspace(W,E,TW);lat=np.linspace(N,S,TH)
mx=np.array([(fx(o)-x0)*256 for o in lon],np.float32);my=np.array([(fy(a)-y0)*256 for a in lat],np.float32)
o=cv2.remap(m,np.tile(mx,(TH,1)),np.tile(my[:,None],(1,TW)),cv2.INTER_AREA if 0 else cv2.INTER_LINEAR)
cv2.imwrite('/tmp/sat/sat.png',o);cv2.imwrite('/tmp/sat/p.jpg',cv2.resize(o,(1200,1046),interpolation=cv2.INTER_AREA))
