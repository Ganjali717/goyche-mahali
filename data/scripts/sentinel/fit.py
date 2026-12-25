import numpy as np,cv2,pickle,sys,tone
m=np.load('mos.npy',mmap_mode='r');H=int(sys.argv[1])*256
s=np.clip(cv2.resize(m[:H].astype(np.float32),(3200,H//4),interpolation=cv2.INTER_AREA),0,None)
r=cv2.imread('/tmp/sat/sat.png')[...,::-1];r=cv2.resize(r[:int(3570*H/11264)],(3200,H//4),interpolation=cv2.INTER_AREA).astype(np.float32)
ok=(s[...,0]>150)&(r.mean(2)>25);L=tone.fit(s[ok],r[ok]);pickle.dump(L,open('lut.pkl','wb'));t=tone.tone(s,L)
print(np.abs(t-r)[ok].mean(0),[ (x[0][[0,30,59]].round(),x[1][[0,30,59]].round()) for x in L])
cv2.imwrite('cmp.jpg',np.vstack([r[200:700,1000:2400],t[200:700,1000:2400]])[...,::-1])
