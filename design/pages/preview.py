import http.server,threading,functools,os,re,sys
from playwright.sync_api import sync_playwright
V='/home/claude/goyce/';src=open('build.py').read();ids=re.search(r'IDS="([^"]+)"',src)[1].split()
B={i:f'v3/pack/p{k:02d}.json' for k,i in enumerate(ids)};B[open('eng.id').read().strip()]='v3/goyce.js';B['95073a9e3ec5f03d7b5db7187a09f3b4']='v3/kend.jpg'
B.update({'645db6f82bf9388c423f4f659fc5bae5':'v2/img/hero.jpg','c0c161bac874e1b86603ef55ebedf8f3':'v2/img/phone.jpg','87e2d418f394256f462782e8a4c2ad59':'v2/img/meadow.jpg','3ac21b15352d31fa8f6af00ddb06ae22':'v2/img/lake.jpg','225f5fc37238198a7cee09473df648a5':'v2/img/dusk.jpg'})
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(s,*a):pass
    def translate_path(s,p):
        m=re.search(r'_blob/([0-9a-f]{32})',p)
        if m:return V+B.get(m[1],'x')
        return '/opt/frame-emulator/run/type-ox6or2xd/artifact-type/dc-runtime.js' if p.endswith('support.js') else V+'project/'+p.split('/')[-1]
    def guess_type(s,p):return {'js':'text/javascript','json':'application/json','jpg':'image/jpeg'}.get(p.split('.')[-1],'text/html; charset=utf-8')
threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1',8765),Q).serve_forever,daemon=True).start()
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'])
    def P(f,w,h):
        c=b.new_context(viewport={'width':w,'height':h},reduced_motion='reduce');pg=c.new_page();pg.set_default_timeout(200000)
        pg.on('pageerror',lambda e:print('ERR',str(e)[:300]));pg.on('console',lambda m:m.type in('error','warning') and not re.search('path>|text>|Driver|svg>',m.text) and print(m.text[:300]))
        pg.goto(f'http://127.0.0.1:8765/{f}.dc.html');pg.wait_for_timeout(5000);print(f,w,pg.evaluate('[innerWidth,document.documentElement.scrollWidth,document.documentElement.scrollHeight]'));return pg
    pg=P('Main',1440,922);pg.screenshot(path='/tmp/b0.jpg',type='jpeg',quality=75,full_page=True)
    pg.fill('#axtar','ağkil');pg.click('text=Kəndimə apar');pg.wait_for_timeout(6000);pg.screenshot(path='/tmp/b1.jpg',type='jpeg',quality=85)
    pg.locator('#kend').screenshot(path='/tmp/b2.jpg',type='jpeg',quality=80)
    pg.locator('text=Rayona yuxarıdan bax').first.click();pg.wait_for_timeout(4000);pg.evaluate('scrollTo(0,0)');pg.wait_for_timeout(800);pg.screenshot(path='/tmp/b3.jpg',type='jpeg',quality=85)
    P('Kend',1440,900)
    pg=P('Telefon',390,844);pg.screenshot(path='/tmp/b5.jpg',type='jpeg',quality=75,full_page=True)
    pg=P('Main',390,844);pg.fill('#axtar','Toxl');pg.click('text=Kəndimə apar');pg.wait_for_timeout(6000);pg.screenshot(path='/tmp/b6.jpg',type='jpeg',quality=80)
