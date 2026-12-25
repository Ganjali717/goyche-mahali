import numpy as np,cv2
def rl(a,sig,n):   # восстановление резкости (Ричардсон — Люси, PSF спутника)
    a=np.clip(a,1,None).astype(np.float32);x=a.copy()
    for _ in range(n): x*=cv2.GaussianBlur(a/np.maximum(cv2.GaussianBlur(x,(0,0),sig),1),(0,0),sig)
    return np.clip(x,a*.55,a*1.7)
def fit(m,ref):    # монотонная кривая по квантилям: отражение -> яркость прежнего снимка, по каналам RGB
    q=np.linspace(.2,99.8,60);return [(np.percentile(m[:,c],q),np.percentile(ref[:,c],q)) for c in range(3)]
def tone(a,L): 
    o=np.empty(a.shape,np.float32)
    for c in range(3):
        x,y=L[c];k=(y[-1]-y[-6])/(x[-1]-x[-6]);o[...,c]=np.where(a[...,c]>x[-1],y[-1]+(a[...,c]-x[-1])*k*.6,np.interp(a[...,c],x,y))
    return np.clip(o,0,255)
