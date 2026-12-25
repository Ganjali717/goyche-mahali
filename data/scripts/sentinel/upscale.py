import numpy as np,cv2,json,base64,math
def shock(img,sigma=7,ss=5,blend=.55,it=4):
    """Усиление краёв вдоль их направления (coherence-enhancing shock filter)."""
    h,w=img.shape[:2]
    for i in range(it):
        g=cv2.cvtColor(img,cv2.COLOR_BGR2GRAY);e=cv2.cornerEigenValsAndVecs(cv2.GaussianBlur(g,(0,0),1.5),ss*3,3).reshape(h,w,3,2);x,y=e[:,:,1,0],e[:,:,1,1]
        f=cv2.GaussianBlur(g,(0,0),1.6).astype(np.float32);xx=cv2.Sobel(f,cv2.CV_32F,2,0,ksize=5);xy=cv2.Sobel(f,cv2.CV_32F,1,1,ksize=5);yy=cv2.Sobel(f,cv2.CV_32F,0,2,ksize=5)
        v=x*x*xx+2*x*y*xy+y*y*yy;er=cv2.erode(img,None);di=cv2.dilate(img,None);t=np.clip(-v/(np.abs(v).mean()*1.5+1e-3)*.5+.5,0,1)[...,None]
        img=np.clip(img*(1-blend)+(er*(1-t)+di*t)*blend,0,255).astype(np.uint8)
    return img
def boxes(v,P,SZ=5.2,grow=0.):
    n=v['n'];b=base64.b64decode(v['b']);xy=np.frombuffer(b[:n*4],'<i2').reshape(-1,2);a=np.frombuffer(b[n*4:],np.uint8).reshape(-1,4);k=P/(SZ*1000);o=[]
    for (x,y),(l,w,an,_) in zip(xy,a):
        t=an/255*math.pi;hl,hw=l/4+grow,w/4+grow;c,s=math.cos(t),math.sin(t);o.append(np.array([[x+sx*hl*c-sy*hw*s,y+sx*hl*s+sy*hw*c] for sx,sy in((-1,-1),(1,-1),(1,1),(-1,1))])*k+P/2)
    return o
def village(bgr,v):   # bgr float 1024 -> uint8 2048
    P=2048;a=np.clip(bgr,0,255).astype(np.uint8);m=np.zeros((1024,1024),np.uint8)
    for b in boxes(v,1024,grow=6): cv2.fillConvexPoly(m,np.round(b*16).astype(np.int32),255,cv2.LINE_AA,4)
    k=1-(m/255.).astype(np.float32);s=a.astype(np.float32);W=cv2.GaussianBlur(k,(0,0),5)+1e-4;bg=cv2.GaussianBlur(s*k[...,None],(0,0),5)/W[...,None]
    W2=cv2.GaussianBlur(k,(0,0),25)+1e-4;b2=cv2.GaussianBlur(s*k[...,None],(0,0),25)/W2[...,None];q=np.clip(W*4,0,1)[...,None];bg=bg*q+b2*(1-q)
    soft=1-cv2.GaussianBlur(k,(0,0),.8)[...,None];s=s*(1-soft)+bg*soft
    u=cv2.resize(np.clip(s,0,255).astype(np.uint8),(P,P),interpolation=cv2.INTER_CUBIC)
    d=np.zeros((512,512),np.float32)
    for b in boxes(v,512,grow=22): cv2.fillConvexPoly(d,np.round(b*16).astype(np.int32),1.,cv2.LINE_AA,4)
    d=cv2.resize(cv2.GaussianBlur(d,(0,0),4),(P,P))[...,None]*.85;return np.clip(shock(u,blend=.5,it=3)*(1-d)+u*d,0,255).astype(np.uint8)
