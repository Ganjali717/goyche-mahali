import json,re,zipfile,numpy as np,collections,urllib.parse
v=lambda r,k:r.get(k,{}).get('value','')
L=lambda f:json.load(open('/tmp/osm/'+f))['results']['bindings']
A,B,C=L('a.json'),L('b.json'),{v(r,'s') for r in L('c.json')}
extra={'Yuxarı Alçalı (Göyçə)','Oğruca','Kiçik Qaraqoyunlu'}
import pyarrow.parquet as pq,shapely
b=pq.read_table('/tmp/osm/ov_building.parquet',columns=['geometry']);g=shapely.from_wkb(b['geometry'].to_numpy(zero_copy_only=False));cc=shapely.centroid(g);bx,by=shapely.get_x(cc),shapely.get_y(cc)
KX,KY=84.92,111.05
gn=[]
for l in zipfile.ZipFile('/tmp/geo/AM.zip').read('AM.txt').decode().split('\n'):
    f=l.split('\t')
    if len(f)>8 and f[6]=='P' and 44.7<float(f[5])<46.1 and 39.9<float(f[4])<40.8: gn.append((f[1],[f[1]]+f[3].split(','),float(f[4]),float(f[5])))
fold=lambda s:re.sub('[^a-z]','',s.lower().translate(str.maketrans('əğışçöüâ','agiscoua')).replace('ı','i'))
def rayon(lo,la):
    if la>40.63 and lo>45.0: return 'cemberek'
    if lo>45.15 and la>40.40 and not(lo<45.2 and la<40.48): return 'cemberek' if lo<45.51 else 'basarkecer'
    if lo<45.3 and la>40.475: return 'sevan'
    if lo<45.33 and la>40.225: return 'kever'
    if la>40.3: return 'basarkecer'
    if lo<45.557: return 'qaranliq'
    return 'basarkecer'
V={}
for r in A:
    q=v(r,'s')
    if not(q in C or v(r,'az') in extra) or not v(r,'az'): continue
    if q in V: continue
    lo,la=map(float,v(r,'c')[6:-1].split());n=re.sub(r' \((?!Qaraq).*\)','',v(r,'az'));en=v(r,'en')
    keys={fold(x) for x in [n,en.split(',')[0]]+v(r,'alts').split(';') if x};best=None
    for G in gn:
        d=np.hypot((G[3]-lo)*KX,(G[2]-la)*KY)
        if d<6 and keys&{fold(x) for x in G[1]}:
            s=d-(3 if fold(G[0])==fold(en.split(',')[0]) else 0)
            if best is None or s<best[0]: best=(s,G)
    al=set(v(r,'alts').split(';'))-{''}
    if best: lo,la=best[1][3],best[1][2]; al|={x.strip() for x in best[1][1] if re.fullmatch(r"[A-Za-zƏəĞğİıŞşÇçÖöÜüÀ-ÿ'’ .-]+",x.strip())}
    P={}
    for t in v(r,'pops').split(';'):
        if '@' in t:
            a,y=t.split('@')
            if y and int(y)<=1989: P[int(y)]=max(P.get(int(y),0),int(float(a)))
    # settle on the densest cluster of real buildings
    x0,y0=lo,la;nb=0
    for R in (1.6,1.0,.7):
        d=np.hypot((bx-x0)*KX,(by-y0)*KY)<R
        nb=int(d.sum())
        if nb<10: break
        x0,y0=float(np.median(bx[d])),float(np.median(by[d]))
    if nb<10 or np.hypot((x0-lo)*KX,(y0-la)*KY)>2: x0,y0=lo,la
    nb=int((np.hypot((bx-x0)*KX,(by-y0)*KY)<1.6).sum())
    V[q]=dict(q=q[31:],n=n,m='' if fold(en)==fold(n) else en.split(',')[0],lon=round(x0,5),lat=round(y0,5),r=rayon(lo,la),p=sorted(P.items()),al=sorted(al-{n,en})[:8],nb=nb,w=urllib.parse.unquote(v(r,'art')[30:]))
# merge duplicates by name + place
seen={}
for q,x in list(V.items()):
    k=x['n']
    if k in seen and np.hypot((V[seen[k]]['lon']-x['lon'])*KX,(V[seen[k]]['lat']-x['lat'])*KY)<3: 
        if len(x['p'])>len(V[seen[k]]['p']): del V[seen[k]];seen[k]=q
        else: del V[q]
    else: seen[k]=q
hc=json.load(open('/tmp/osm/people.json'))
drop={'Stepan Mnatsakanyan','Arqişti Kərəmyan','Armenak Boryan','İşxan Sağatelyan','Parqev Vardanyan'}
def role(t):
    t=t.lower()
    for k,o in [('aşıq','Aşıq'),('aşığ','Aşıq'),('ozan','Aşıq'),('şair','Şair'),('bayatı','Şair'),('milli qəhrəman','Milli Qəhrəman'),('general','Hərbçi'),(' əsgəri','Hərbçi'),('hərbçi','Hərbçi'),('həkim','Həkim'),('tibb','Həkim'),('ortoped','Həkim'),('bəstəkar','İncəsənət'),('müğənni','İncəsənət'),('rejissor','İncəsənət'),('yazıçı','Yazıçı'),('jurnalist','Jurnalist'),('professor','Alim'),('alim','Alim'),('elmlər','Alim'),('akademik','Alim'),('filolo','Alim'),('coğraf','Alim'),('filosof','Alim'),('fəlsəf','Alim'),('ədəbiyyatş','Alim'),('dövlət xadimi','Dövlət xadimi'),('siyasətçi','Dövlət xadimi'),('diplomat','Dövlət xadimi'),('nazir','Dövlət xadimi'),('deputat','Dövlət xadimi'),('partiya','Dövlət xadimi'),('siyasi','Dövlət xadimi'),('aktyor','İncəsənət'),('teatr','İncəsənət'),('musiqi','Aşıq'),('mühəndis','Mühəndis'),('futbol','İdman'),('karate','İdman'),('кarate','İdman'),('hüquq','Hüquqşünas'),('vəkil','Hüquqşünas'),('xeyriyyə','Xeyriyyəçi'),('sufi','Şair'),('tərcümə','Yazıçı')]:
        if k in t: return o
    return ''
pe={}
for r in B:
    q=v(r,'s')
    if q not in V: 
        m=[k for k in V if V[k]['q']==q[31:]]
        if not m: continue
    n=re.sub(r' \(.*\)','',v(r,'pl')).strip()
    if n in drop or not n: continue
    i=v(r,'p')[31:];h=hc.get(i,{})
    t=v(r,'dsc')+' '+v(r,'occ')
    o=role(n+' '+t) if n.startswith(('Aşıq ','Şair ')) else (role(v(r,'dsc')) or role(v(r,'occ')))
    if n=='Miskin Abdal':o='Aşıq'
    x=dict(i=i,n=n,b=v(r,'b')[:4] if v(r,'b')[:1].isdigit() else '',d=v(r,'dd')[:4] if v(r,'dd')[:1].isdigit() else '',o=o,v=V[q]['q'] if q in V else '')
    k=(n,x['v'])
    if k in pe and (pe[k]['d'] or not x['d']): continue
    pe[k]=x
people=sorted(pe.values(),key=lambda x:(x['b'] or '9999'))
for x in people:
    if not x['d'] and x['b'] and int(x['b'])>1915: x['b']=''      # living: no birth year
    elif not x['d'] and x['b']: x['d']='?'
# family trees; living relatives only when they have their own encyclopedia article
name=lambda i:re.sub(r' \(.*\)','',hc[i]['n'])
kid=collections.defaultdict(list);same={}
for i,x in hc.items():
    f=x['f']
    if f and f in hc and (x['d'] or x['a']): kid[f].append(i)
roots=[f for f in kid if not(hc[f]['f'] in kid and f in kid[hc[f]['f']])]
home={x['i']:x['v'] for x in people}
def node(i,dep=0):
    x=hc[i];return dict(n=name(i),b=x['b'] if x['d'] else '',d=x['d'],v=home.get(i,''),c=[node(j,dep+1) for j in sorted(kid.get(i,[]),key=lambda j:hc[j]['b'] or '9')])
def size(t): return 1+sum(map(size,t['c']))
def depth(t): return 1+max([0]+[depth(c) for c in t['c']])
trees=[]
for r in roots:
    t=node(r);vs=[]
    def walk(t):
        if t['v']:vs.append(t['v'])
        for c in t['c']:walk(c)
    walk(t)
    if vs: trees.append(dict(v=collections.Counter(vs).most_common(1)[0][0],t=t,s=size(t),k=depth(t)))
trees.sort(key=lambda t:-t['s']*10-t['k'])
vs=sorted(V.values(),key=lambda x:x['n'])
json.dump(dict(v=vs,p=people,t=trees),open('db.json','w'),ensure_ascii=False)
print(len(vs),collections.Counter(x['r'] for x in vs),len(people),collections.Counter(x['o'] for x in people),len(trees))
for r in ('basarkecer','cemberek','kever','qaranliq','sevan'): print(r,[(x['n'],x['m'],x['nb'],len(x['p'])) for x in vs if x['r']==r])
print([(t['t']['n'],t['s'],t['k']) for t in trees]);print([x['n'] for x in people if not x['o']])
