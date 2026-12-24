import gzip,numpy as np,cv2,base64,json,zlib
from scipy import ndimage as nd
W,E,N,S=44.65,46.15,40.80,39.80
rd=lambda t:np.frombuffer(gzip.open(f'/tmp/geo/{t}.gz').read(),'>i2').reshape(3601,3601).astype(np.float32)
row=lambda la:np.hstack([rd(f'N{la}E044')[:,:-1],rd(f'N{la}E045')[:,:-1],rd(f'N{la}E046')])
m=np.vstack([row(40)[:-1],row(39)]) # lat 41..39
c=m[int(.2*3600):int(1.2*3600)+1,int(.65*3600):int(2.15*3600)+1].copy()
c[c<-100]=np.nan; c=np.where(np.isnan(c),1000,c)
H,WW=c.shape;print(c.shape,c.min(),c.max())
KMX=1.5*111.32*np.cos(np.radians(40.3));KMZ=111.05
flat=np.abs(c-1898)<=2;lab,_=nd.label(nd.binary_opening(flat,iterations=2))
lake=nd.binary_fill_holes(nd.binary_dilation(lab==lab[int((N-40.35)*3600),int((45.4-W)*3600)],iterations=2))
px=KMZ/H*1000
sd=(nd.distance_transform_edt(lake)-nd.distance_transform_edt(~lake))*px  # m, + in the lake
sd=nd.gaussian_filter(sd,1.6)
h=np.where(lake,1898,nd.gaussian_filter(c,.8))
bed=np.where(sd>0,1898-np.clip(sd*.09,0,70)-2,np.where((h>1880)&(sd>-3000),np.maximum(h,1898.3+np.clip(-sd*.02,0,1.5)),h))
rs=lambda a,w,hh:cv2.resize(a.astype(np.float32),(w,hh),interpolation=cv2.INTER_AREA)
GX,GZ=1024,892
g=np.round((rs(bed,GX,GZ)-1898)*4).astype(np.int16)
q=np.clip(np.round(rs(np.clip(sd,-2540,2540),GX,GZ)/20)+128,0,255).astype(np.uint8)
d=np.diff(g.astype(np.int32),axis=1,prepend=0).astype(np.int16)
lo=(d.astype(np.uint16)&255).astype(np.uint8);hi=(d.astype(np.uint16)>>8).astype(np.uint8)
z=zlib.compressobj(9,zlib.DEFLATED,-15);raw=z.compress(lo.tobytes()+hi.tobytes()+q.tobytes())+z.flush();print('height',len(raw))
# aux: normal + sun shadow + ao at 2048
AX,AZ=2048,1784;a=rs(h,AX,AZ);VE=2.0;sx=KMX*1000/AX;sz=KMZ*1000/AZ
nx=-nd.sobel(a,1)/8/sx*VE;nz=-nd.sobel(a,0)/8/sz*VE;l=np.sqrt(nx*nx+nz*nz+1)
AZI,ELE=np.radians(112),np.radians(17)
dx,dz=np.sin(AZI),-np.cos(AZI);y=a*VE;sh=np.zeros_like(y);zz,xx=np.mgrid[0:AZ,0:AX].astype(np.float32)
t=1.5
while t<190:
    q2=cv2.remap(y.astype(np.float32),(xx+dx*t*50/sx).astype(np.float32),(zz+dz*t*50/sz).astype(np.float32),cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
    sh=np.maximum(sh,(q2-y-t*50*np.tan(ELE))/(6+t*1.2));t*=1.06
shadow=1-np.clip(sh,0,1);shadow[rs(lake,AX,AZ)>.5]=1
ao=np.clip(1-(nd.gaussian_filter(a,9)-a)/110-(nd.gaussian_filter(a,30)-a)/420,.45,1.1)
aux=np.stack([shadow*255,nz/l*127+128,nx/l*127+128],-1) # B,G,R
aux=np.clip(aux,0,255).astype(np.uint8)
s=cv2.imread('/tmp/sat/sat.png').astype(np.float32);k=4096/1200
def patch(x0,y0,x1,y1,ox,oy):
    x0,y0,x1,y1=[int(v*k) for v in(x0,y0,x1,y1)];ox=int(ox*k);oy=int(oy*k)
    mk=np.zeros(s.shape[:2],np.float32);mk[y0:y1,x0:x1]=1;mk=cv2.GaussianBlur(mk,(0,0),12)[...,None]
    s[:]=s*(1-mk)+np.roll(s,(-oy,-ox),(0,1))*mk
patch(366,104,428,162,-75,8);patch(1186,104,1200,160,-30,0)
s*=(cv2.resize(ao.astype(np.float32),(s.shape[1],s.shape[0]))**.6)[...,None]
def wr(n,w,hh,Q):
    i=cv2.resize(s,(w,hh),interpolation=cv2.INTER_AREA);b=cv2.GaussianBlur(i,(0,0),1.2);i=np.clip(i+(i-b)*.6,0,255).astype(np.uint8)
    b=cv2.imencode('.jpg',i,[1,Q])[1].tobytes();print(n,len(b));return base64.b64encode(b).decode()
B=lambda x:base64.b64encode(x).decode()
au=cv2.imencode('.jpg',aux,[1,86,cv2.IMWRITE_JPEG_SAMPLING_FACTOR,0x111111])[1].tobytes();print('aux',len(au))
open('data.js','w').write('window.GOYCE_DATA='+json.dumps(dict(gx=GX,gz=GZ,h=B(raw),aux=B(au),sat=wr('sat',3072,2678,80)))+';\n')
