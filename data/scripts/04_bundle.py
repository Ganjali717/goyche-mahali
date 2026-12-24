import json
d=json.load(open('db2.json'));fresh=json.load(open('db.json'));d['p']=fresh['p'];d['t']=fresh['t']
db=dict(v=[[x['q'],x['n'],x['m'],x['lon'],x['lat'],x['r'],x['k'],x['e'],x['ld'],x['p'],x['al'],x['w']] for x in d['v']],p=[[x['n'],x['b'],x['d'],x['o'],x['v']] for x in d['p']],t=[[t['v'],t['t']] for t in d['t']])
s='window.GOYCE_DB='+json.dumps(db,ensure_ascii=False,separators=(',',':'))+';\n';print(len(s))
open('goyce.js','w').write(s+open('data.js').read()+open('engine.js').read())
