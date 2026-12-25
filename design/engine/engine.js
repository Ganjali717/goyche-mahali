(function () {
'use strict';
var KMX = 1.5 * 111.32 * Math.cos(40.3 * Math.PI / 180), KMZ = 111.05, VE = 2.0, LON = 45.4, LAT = 40.3, D2R = Math.PI / 180;
var SUN = (function () { var a = 112 * D2R, e = 17 * D2R; return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)]; })();
var H = '#version 300 es\nprecision highp float;precision highp sampler3D;precision highp int;\n';
var ATM = 'uniform vec3 S,C;uniform float T,Dn;\n' +
 'vec3 sunc(){return mix(vec3(1.9,.62,.28),vec3(3.5,2.75,1.95),Dn);}\n' +
 'vec3 sky(vec3 d){float m=max(dot(d,S),0.),y=max(d.y,0.);vec3 z=mix(vec3(.045,.075,.20),vec3(.026,.125,.38),Dn),h=mix(vec3(.52,.30,.30),vec3(.42,.60,.79),Dn);\n' +
 ' vec3 c=mix(h,z,1.-exp(-y*4.2));c+=mix(vec3(.9,.32,.10),vec3(.75,.46,.22),Dn)*(pow(m,5.)*.32*exp(-y*3.)+pow(m,60.)*.5);c+=sunc()*pow(m,1800.)*5.;return c;}\n' +
 'vec3 haze(vec3 c,vec3 p){vec3 v=p-C;float d=length(v);vec3 r=v/d;float k=.0088,b=.42;float a=k*exp(-max(C.y,0.)*b)*(abs(r.y)>.0005?(1.-exp(-d*r.y*b))/(r.y*b):d);float f=1.-exp(-max(a,0.));\n' +
 ' vec3 s=sky(normalize(vec3(r.x,.035+max(r.y,0.)*.4,r.z)));return mix(c,s*vec3(.86,.94,1.02),f);}\n';
var CLD = 'uniform sampler3D N;uniform float Cv;\n' +
 'float cloud(vec3 p,float lod){float h=(p.y-2.45)/1.75;if(h<0.||h>1.)return 0.;vec3 q=vec3(p.x+T*.035,p.y*1.4,p.z);vec4 a=textureLod(N,q/31.,lod);vec4 w=textureLod(N,q/83.+.37,0.);\n' +
 ' float b=a.r*.62+w.r*.55-.09;float open=smoothstep(30.,9.,length((p.xz-vec2(-4.,-4.))*vec2(.8,1.)))*.13;float d=b-(Cv+open)-h*h*.20-(1.-smoothstep(0.,.13,h))*.12;if(d<=0.)return 0.;\n' +
 ' vec4 e=textureLod(N,q/6.3,lod);d-=(1.-e.g)*.105+(1.-textureLod(N,q/1.9,lod).g)*.045;return clamp(d*5.5,0.,1.);}\n';
var QV = H + 'out vec2 u;void main(){u=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(u*2.-1.,.99999,1.);}';
var RAY = 'uniform vec3 X,Y,Z;uniform vec4 F;vec3 ray(vec2 u){vec2 q=(u*2.-1.-F.zw)/F.xy;return normalize(X*q.x+Y*q.y-Z);}\n';
var SKYF = H + ATM + RAY + 'uniform sampler3D N;in vec2 u;out vec4 o;void main(){vec3 d=ray(u);vec3 c=sky(d);if(d.y>.01){vec2 p=d.xz/(d.y+.12);float f=textureLod(N,vec3(p*.21+T*.0011,.3),0.).r*.6+textureLod(N,vec3(p.x*.8,p.y*.33,.7),0.).r*.4;float a=smoothstep(.50,.78,f)*smoothstep(.01,.22,d.y)*.42;c=mix(c,mix(vec3(.8,.45,.38),vec3(1.05,1.02,1.),Dn),a);}\n' +
 ' if(Dn<.6&&d.y>0.){vec3 g=floor(d*260.);float h=fract(sin(dot(g,vec3(12.98,78.2,37.7)))*43758.5);c+=step(.9985,h)*smoothstep(.6,.0,Dn)*smoothstep(.05,.4,d.y)*.8;}o=vec4(c,1.);}';
var TV = H + 'uniform sampler2D Hm;uniform mat4 V;uniform vec4 F;uniform vec2 Nf;uniform int St;uniform float Fl;out vec3 P;out vec2 k;out float sd;\n' +
 'void main(){int gx=' + 'GX' + ';ivec2 c=ivec2(gl_VertexID%gx,gl_VertexID/gx);vec2 h=texelFetch(Hm,c,0).rg;k=(vec2(c)+.5)/vec2(' + 'GX.,GZ.' + ');P=vec3((k.x-.5)*' + KMX.toFixed(4) + ',h.r,(k.y-.5)*' + KMZ.toFixed(4) + ');sd=h.g;vec4 v=V*vec4(P.x,P.y*Fl,P.z,1.);float w=-v.z;gl_Position=vec4(v.x*F.x+F.z*w,v.y*F.y+F.w*w,(w*(Nf.y+Nf.x)-2.*Nf.x*Nf.y)/(Nf.y-Nf.x),w);}';
var TF = H + ATM + CLD + 'in vec3 P;in vec2 k;in float sd;out vec4 o;uniform sampler2D Sat,Aux,Dt,Rw;uniform float Fl,Dr;uniform vec4 Pt,Dw;uniform vec2 Dk;\n' +
 'vec3 crisp(vec3 a,vec3 b,float k){const vec3 w=vec3(.3,.6,.1);float y=dot(a,w)+.02;a*=clamp(1.+k*(y/(dot(b,w)+.02)-1.),.55,1.6);return mix(vec3(dot(a,w)),a,.78);}\n' +
 'void main(){if(Fl<0.&&P.y<-.004)discard;vec2 pd=abs(P.xz-Pt.xy);if(Pt.w>.5&&max(pd.x,pd.y)<Pt.z-.07)discard;vec3 a=texture(Aux,k).rgb;vec2 n=(a.rg*255.-128.)/127.;float ny=sqrt(max(1.-dot(n,n),.03));float dist=length(P-C);vec2 dq=k*Dk-Dw.xy,dm=min(dq,4.-dq);float dw=Dw.z*smoothstep(0.,.35,min(dm.x,dm.y)),hd=dw,hk=dw*mix(.45,1.,Dw.w);\n' +
 ' float near=exp(-dist*.09);vec4 d1=texture(N,P*vec3(1.1,1.6,1.1)*.55),d2=texture(N,P*vec3(3.7,5.,3.7)*.7),d0=texture(N,P*.13);n+=(texture(N,P*11.).gb-.5)*.42*exp(-dist*.3);n+=((d1.gb-.5)*.75+(d2.gb-.5)*.6*near)*(.22+1.0*(1.-ny));vec3 nn=normalize(vec3(n.x,ny,n.y));\n' +
 ' vec3 sc=mix(texture(Sat,k).rgb,crisp(texture(Dt,k*Dk*.25).rgb,texture(Dt,k*Dk*.25,3.5).rgb,.7),dw);vec3 s=pow(sc,vec3(2.2))*1.75;s=mix(s,s*vec3(.62,.76,.62)/(1.+dot(s,vec3(.3,.6,.1))*1.5),hk);float l=dot(s,vec3(.3,.6,.1));float e=P.y/' + VE.toFixed(1) + '*1000.+1898.;float slope=1.-ny;\n' +
 ' vec3 g=mix(vec3(.034,.088,.018),vec3(.082,.146,.040),clamp(l*4.2+d1.r*.5-.25,0.,1.));float gr=smoothstep(.50,.16,slope)*smoothstep(3050.,2350.,e)*mix(.74,.16,hd);s=mix(s,g*(.72+l*2.3),gr);\n' +
 ' s*=mix(vec3(1.),vec3(.76,.88,.84),smoothstep(1.5,4.,C.y));s=mix(s,vec3(.105,.092,.080)*(.6+d1.r*.9),smoothstep(.27,.55,slope)*.75);float nr=exp(-dist*.28);vec4 d3=texture(N,P*vec3(13.,16.,13.));s*=.80+.42*d2.r*near+.2*d0.r;s*=1.+(d3.r-.5)*mix(1.1,.12,hd)*nr+(texture(N,P*47.).g-.5)*mix(.7,.8,hd)*exp(-dist*mix(.7,.42,hd))+hd*(texture(N,P*vec3(23.,30.,23.)).r-.5)*.35*exp(-dist*.3)+hd*((texture(N,P*vec3(131.,90.,131.)).g-.5)*.95*exp(-dist*.8)+(texture(N,P*vec3(331.,200.,331.)).r-.5)*.9*exp(-dist*1.6));float wood=smoothstep(.56,.70,d1.r*.55+d3.g*.45+(.10-l)*1.3)*smoothstep(.75,.2,slope)*gr*exp(-dist*.05);s=mix(s,vec3(.020,.050,.014)*(.6+d3.r),wood*mix(.75,.12,hd));\n' +
 ' vec2 re=mix(vec2(-Dr),(texture(Rw,dq*.25).rg-.5)*2.*Dr,step(.001,dw));\n' +
 ' vec3 px=dFdx(P),py=dFdy(P);float pm=max(sqrt(length(px)*length(py))*1000.,.3);vec2 rc=clamp((re+pm*mix(.75,.4,Dw.w))/pm+.5,0.,1.);float rs=clamp((re.x+1.8)/(pm+1.)+.5,0.,1.);\n' +
 ' s=mix(s,vec3(.165,.134,.090)*(.7+.6*d3.r),rc.y*.80);s=mix(s,vec3(.125,.105,.075),rs*.55);s=mix(s,mix(vec3(.30,.27,.20),vec3(.098,.098,.102)*(.85+.3*d2.r),Dw.w),rc.x*.92);nn=normalize(mix(nn,vec3(0.,1.,0.),max(rc.x,rc.y)*.35));\n' +
 ' float sn=smoothstep(-70.,110.,e-2660.-(d0.r-.5)*520.-(d1.r-.5)*330.-slope*330.+max(-nn.z,0.)*170.);s=mix(s,vec3(.86,.90,.96),sn);\n' +
 ' float beach=smoothstep(-.09,-.012,sd)*smoothstep(.03,.0,P.y);s=mix(s,vec3(.30,.27,.21),beach*.7);\n' +
 ' float vg=exp(-dist*.16);float sh=mix(a.b,max(a.b,.42),vg);vec3 cp=P+S*((3.1-P.y)/S.y);float cs=1.-.62*smoothstep(0.,.45,cloud(cp,2.));sh*=cs;\n' +
 ' float nd=max(dot(nn,S),0.);vec3 amb=mix(vec3(.17,.15,.22),vec3(.27,.38,.56),Dn)*(.42+.58*nn.y)+vec3(.10,.08,.05)*max(dot(nn,normalize(vec3(-S.x,.2,-S.z))),0.);\n' +
 ' vec3 c=s*(sunc()*1.18*nd*sh+amb*(1.05+.38*vg));c+=sn*sh*vec3(.02,.03,.05);o=vec4(haze(c,P),1.);}';
var LV = H + 'uniform sampler2D Hm,Ph;uniform mat4 V;uniform vec4 F,Pt;uniform vec2 Nf;out vec3 P;out vec2 k;out float sd;\n' +
 'void main(){ivec2 c=ivec2(gl_VertexID%192,gl_VertexID/192);vec2 g=vec2(c)/191.;vec2 xz=Pt.xy+(g*2.-1.)*Pt.z;k=xz/vec2(' + KMX.toFixed(4) + ',' + KMZ.toFixed(4) + ')+.5;vec2 b=texture(Hm,k).rg;sd=b.g;float h=texelFetch(Ph,c,0).r;vec2 e2=min(g,1.-g);float e=smoothstep(.0,.075,min(e2.x,e2.y));h=mix(b.r,h,e);h=mix(max(h,.002),b.r,smoothstep(-.05,.0,sd));P=vec3(xz.x,h+.0004*e,xz.y);vec4 v=V*vec4(P,1.);float w=-v.z;gl_Position=vec4(v.x*F.x+F.z*w,v.y*F.y+F.w*w,(w*(Nf.y+Nf.x)-2.*Nf.x*Nf.y)/(Nf.y-Nf.x),w);}';
var LF = TF.replace('uniform vec4 Pt,Dw;', 'uniform vec4 Pt,Dw;uniform sampler2D Ph,Ps,Rv;').replace('if(Pt.w>.5&&max(pd.x,pd.y)<Pt.z-.07)discard;', 'vec2 pq=(P.xz-Pt.xy)/(2.*Pt.z)+.5;float pe=smoothstep(0.,.09,min(min(pq.x,1.-pq.x),min(pq.y,1.-pq.y)));').replace('hd=dw,hk=dw*mix(.45,1.,Dw.w);', 'hd=max(dw,pe),hk=max(dw*mix(.45,1.,Dw.w),pe);')
 .replace('float ny=sqrt(max(1.-dot(n,n),.03));', 'vec2 hq=(pq*191.+.5)/192.;float tx=1./192.;vec2 gd=vec2(texture(Ph,hq-vec2(tx,0.)).r-texture(Ph,hq+vec2(tx,0.)).r,texture(Ph,hq-vec2(0.,tx)).r-texture(Ph,hq+vec2(0.,tx)).r)/(4.*Pt.z/191.);vec3 pn=normalize(vec3(gd.x,1.,gd.y));n=mix(n,pn.xz,pe);float ny=sqrt(max(1.-dot(n,n),.03));')
 .replace('vec3 s=pow(sc,', 'sc=mix(sc,crisp(texture(Ps,pq).rgb,texture(Ps,pq,4.).rgb,.9),pe);vec3 s=pow(sc,').replace('vec3 px=dFdx(P)', 're=mix(re,(texture(Rv,pq).rg-.5)*28.,pe);vec3 px=dFdx(P)').replace('mix(.75,.4,Dw.w)', 'mix(.75,.4,max(Dw.w,pe))').replace('(.85+.3*d2.r),Dw.w)', '(.85+.3*d2.r),max(Dw.w,pe))');
var WV = H + 'uniform mat4 V;uniform vec4 F;uniform vec2 Nf;out vec3 P;void main(){vec2 q=vec2(gl_VertexID&1,gl_VertexID>>1);P=vec3((q.x-.5)*' + KMX.toFixed(4) + ',0.,(q.y-.5)*' + KMZ.toFixed(4) + ');vec4 v=V*vec4(P,1.);float w=-v.z;gl_Position=vec4(v.x*F.x+F.z*w,v.y*F.y+F.w*w,(w*(Nf.y+Nf.x)-2.*Nf.x*Nf.y)/(Nf.y-Nf.x),w);}';
var WF = H + ATM + CLD + 'in vec3 P;out vec4 o;uniform sampler2D Hm,Rf,Aux;uniform vec2 R;\n' +
 'void main(){vec2 k=P.xz/vec2(' + KMX.toFixed(4) + ',' + KMZ.toFixed(4) + ')+.5;float sd=texture(Hm,k).g;if(sd<0.)discard;vec3 v=P-C;float dist=length(v);v/=dist;\n' +
 ' vec2 q=P.xz;vec2 w=vec2(0.);float f1=exp(-dist*.9),f2=exp(-dist*.16),f3=exp(-dist*.03);\n' +
 ' w+=(texture(N,vec3(q*9.+T*vec2(.06,.035),T*.05)).gb-.5)*1.1*f1;w+=(texture(N,vec3(q*3.1-T*vec2(.022,.03),T*.035)).gb-.5)*1.0*f2;w+=(texture(N,vec3(q*.83+T*vec2(.007,-.005),T*.02)).gb-.5)*.8*f3;w+=(texture(N,vec3(q*.11,T*.006)).gb-.5)*.22;\n' +
 ' float calm=smoothstep(.40,.62,textureLod(N,vec3(q*.021+T*.0004,.2),0.).r);w*=mix(.45,1.15,calm);vec3 n=normalize(vec3(w.x*.17,1.,w.y*.17));\n' +
 ' float fr=.02+.98*pow(1.-max(dot(n,-v),0.),5.);vec2 u=gl_FragCoord.xy/R;u.y=u.y;vec3 rf=C.y>9.?sky(reflect(v,n)):texture(Rf,u+vec2(w.x*.030,-abs(w.y)*.055)*(.25+min(dist*.05,1.))).rgb;if(C.y<=9.){vec2 rq=u+vec2(w.x*.030,-abs(w.y)*.055)*(.25+min(dist*.05,1.));vec2 st=vec2(.0009,.0026);rf=rf*.34+(texture(Rf,rq+vec2(st.x,st.y)).rgb+texture(Rf,rq-vec2(st.x,st.y)).rgb+texture(Rf,rq+vec2(-st.x,st.y*2.)).rgb+texture(Rf,rq-vec2(-st.x,st.y*2.)).rgb)*.165;}\n' +
 ' float dp=1.-exp(-sd*1.15);vec3 body=mix(vec3(.024,.215,.215),vec3(.003,.046,.105),dp)*(mix(.45,1.,Dn));float sh=1.-.55*smoothstep(0.,.45,cloud(P+S*(3.1/S.y),2.));body*=.55+.55*sh;\n' +
 ' vec3 c=mix(body,rf,fr);vec3 h=normalize(S-v);float g=max(dot(normalize(vec3(w.x*.42,1.,w.y*.42)),h),0.);c+=sunc()*(pow(g,900.)*2.6+pow(g,140.)*.11)*sh;\n' +
 ' float foam=smoothstep(.055,.0,sd+(texture(N,vec3(q*2.7,T*.05)).r-.5)*.05);c=mix(c,vec3(.62,.70,.72)*Dn+.1,foam*.40*exp(-dist*.05));o=vec4(haze(c,P),1.);}';
var CF = H + ATM + CLD + RAY + 'in vec2 u;out vec4 o;uniform sampler2D Dp;uniform vec2 Nf;uniform float Fr;uniform int Ns;\n' +
 'void main(){vec3 d=ray(u);float z=texture(Dp,u).r*2.-1.;float w=2.*Nf.x*Nf.y/(Nf.y+Nf.x-z*(Nf.y-Nf.x));float mx=z>.9999?1e5:w/dot(d,-Z);\n' +
 ' float a=(2.45-C.y)/d.y,b=(4.2-C.y)/d.y;float t0=max(min(a,b),0.),t1=min(max(a,b),min(mx,115.));if(t1<=t0){o=vec4(0.,0.,0.,1.);return;}t1=min(t1,t0+46.);\n' +
 ' float n=float(Ns),st=(t1-t0)/n;float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+Fr*.618);float t=t0+st*j;float tr=1.;vec3 c=vec3(0.);float m=dot(d,S);float ph=.78+.9*pow(max(m,0.),6.)+.22*max(-m,0.);float td=0.,tw=0.;\n' +
 ' vec3 sc=sunc();for(int i=0;i<Ns;i++){vec3 p=C+d*t;float e=cloud(p,0.);if(e>.004){float l=cloud(p+S*.16,1.)*.16+cloud(p+S*.42,1.)*.3+cloud(p+S*1.0,2.)*.6;float h=clamp((p.y-2.45)/1.75,0.,1.);\n' +
 '  float li=exp(-l*4.0)*1.05+exp(-l*1.0)*.20;vec3 q=sc*li*ph*.52+mix(vec3(.20,.17,.24),vec3(.30,.42,.62),Dn)*(.50+.65*h);float ab=exp(-e*st*7.5);float k=tr*(1.-ab);c+=q*k;td+=t*k;tw+=k;tr*=ab;if(tr<.02)break;}t+=st;}\n' +
 ' if(tw>0.){vec3 p=C+d*(td/tw);c=haze(c/tw,p)*tw;}o=vec4(c,tr);}';
var CP = H + 'in vec2 u;out vec4 o;uniform sampler2D Ct;uniform vec2 R;void main(){vec2 p=1./R;o=(texture(Ct,u)*2.+texture(Ct,u+p*vec2(1.,.4))+texture(Ct,u+p*vec2(-.4,1.))+texture(Ct,u+p*vec2(-1.,-.4))+texture(Ct,u+p*vec2(.4,-1.)))/6.;}';
/* foreground, metres, in the frame of the final viewpoint */
var FG = 'uniform mat4 V;uniform vec4 F;uniform float T,Up;float hf(vec2 p){float f=-p.y;return -1.30-max(f,0.)*.024-f*f*.00135+.16*sin(p.x*.31+f*.17)+.10*sin(p.x*.83-f*.41)-p.x*p.x*.0016;}\n' +
 'vec4 pj(vec3 p){vec4 v=V*vec4(p,1.);float w=-v.z;return vec4(v.x*F.x+F.z*w,v.y*F.y+F.w*w,(w*(600.+.12)-2.*.12*600.)/(600.-.12),w);}\n' +
 'vec2 wind(vec2 p){float g=.5+.5*sin(p.x*.16+p.y*.11-T*1.15);g=g*g;return vec2(.55+g*1.25+.18*sin(T*3.1+p.x*2.3+p.y*1.7),.22*sin(T*1.9+p.x*1.1)+g*.35);}\n';
var GV = H + FG + 'out vec3 P;void main(){vec2 q=vec2(gl_VertexID%64,gl_VertexID/64)/63.;float f=mix(-3.,95.,q.y*q.y);vec2 p=vec2((q.x-.5)*(30.+max(f,0.)*3.),-f);P=vec3(p.x,hf(p)+Up,p.y);gl_Position=pj(P);}';
var GF = H + 'in vec3 P;out vec4 o;void main(){float f=clamp(-P.z/40.,0.,1.);o=vec4(mix(vec3(.018,.040,.010),vec3(.085,.135,.035),f),1.);}';
var BV = H + FG + 'in vec4 a;in vec4 b;out vec3 c;uniform vec3 S;void main(){float t=float(gl_VertexID/2)/4.;float sd=float(gl_VertexID&1)*2.-1.;if(gl_VertexID==8)sd=0.;float h=a.z;vec2 w=wind(a.xy)*h;vec2 dr=vec2(cos(b.x),sin(b.x));vec2 bend=dr*h*b.y+w*.42;vec3 p=vec3(a.x,hf(a.xy)+Up,a.y);p.xz+=bend*t*t;p.y+=h*t*(1.-.18*t*length(w)/max(h,.1)*.6);\n' +
 ' vec2 sdv=vec2(-dr.y,dr.x);p.xz+=sdv*sd*a.w*(1.-t*t*.9);vec3 g=mix(vec3(.060,.140,.022),vec3(.200,.240,.045),b.z);g=mix(g,vec3(.33,.27,.10),b.w*step(.86,b.z));float gl=pow(max(sin(a.x*.16+a.y*.11-T*1.15),0.),2.);c=g*mix(.16,1.,t)*(vec3(2.35,1.95,1.25)*(.55+.5*abs(dot(sdv,S.xz))+gl*.30*t)+vec3(.22,.32,.42));gl_Position=pj(p);}';
var BF = H + 'in vec3 c;out vec4 o;void main(){o=vec4(c,1.);}';
var PV = H + FG + 'in vec4 a;in vec4 b;uniform vec3 X,Y;out vec2 q;flat out float ty;flat out float rn;void main(){vec2 w=wind(a.xy)*a.z;vec3 p=vec3(a.x+w.x*.36+b.y*.1,hf(a.xy)+Up+a.z*.97,a.y+w.y*.36);vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;q=c;ty=b.x;rn=b.w;float r=a.w;vec2 e=ty<.5?vec2(.55,1.35):(ty<1.5?vec2(1.,.80):vec2(1.,.72));vec2 z=c*e*r;float tl=b.y;z=vec2(z.x*cos(tl)-z.y*sin(tl),z.x*sin(tl)+z.y*cos(tl));gl_Position=pj(p+X*z.x+Y*z.y);}';
var PF = H + 'in vec2 q;flat in float ty;flat in float rn;out vec4 o;float h(vec2 p){return fract(sin(dot(p,vec2(12.9,78.2))+rn*9.)*43758.5);}void main(){vec3 c;float l=.72+.45*(q.y*.6-q.x*.5);if(ty<.5){float w=1.-pow(abs(q.y),2.6);if(abs(q.x)>w*.9)discard;vec2 g=q*vec2(4.,8.)+vec2(mod(floor(q.y*8.),2.)*.5,0.);vec2 f=fract(g)-.5;float r=length(f);if(r>.5&&abs(q.x)>w*.62)discard;c=mix(vec3(.88,.17,.34),vec3(1.,.55,.66),h(floor(g))*.6+.4*q.y*.5)*(1.15-r*.7);}\n' +
 ' else if(ty<1.5){float a=atan(q.y,q.x)+rn;float r=length(q);float e=.80+.16*abs(cos(a*2.5));if(r>e)discard;c=mix(vec3(.93,.045,.03),vec3(1.,.20,.07),r)*(.80+.28*cos(a*5.)*r);if(r<.2)c=vec3(.03,.02,.03);}\n' +
 ' else if(ty<2.5){float a=atan(q.y,q.x)+rn;float r=length(q);if(r>.74+.24*abs(cos(a*2.5)))discard;c=mix(vec3(1.,.55,.02),vec3(1.,.80,.06),r);}\n' +
 ' else {float a=atan(q.y,q.x)+rn;float r=length(q);if(r>.62+.36*pow(abs(cos(a*6.)),.6))discard;c=r<.3?vec3(1.,.62,.04):vec3(.92,.93,.97);}o=vec4(c*l*1.75,1.);}';
var BIV = H + FG + 'in vec4 a;in vec4 b;in vec4 m;uniform vec4 Fk;out vec3 c;uniform vec3 S;void main(){float ph=T*5.1+b.w*6.;float gl=smoothstep(.2,.9,sin(T*.33+b.w*4.));float fl=sin(ph)*mix(1.,.22,gl);float x=abs(a.x);float s=sign(a.x);float w1=fl*.62+.10,w2=w1+sin(ph-.85)*mix(.55,.12,gl);float x1=min(x,.55),x2=max(x-.55,0.);vec3 p=vec3(s*(x1*cos(w1)+x2*cos(w2)),a.y+x1*sin(w1)+x2*sin(w2),a.z);p.y-=fl*.10;p*=1.25;float ca=cos(Fk.w),sa=sin(Fk.w);p+=b.xyz;p=vec3(p.x*ca+p.z*sa,p.y,-p.x*sa+p.z*ca)+Fk.xyz;c=m.rgb*(.55+.75*clamp(.5+a.y*2.+.4*s*sign(S.x),0.,1.));gl_Position=pj(p);}';
var HV = H + ATM + 'in vec4 a;in vec4 b;in vec4 m;uniform mat4 V;uniform vec4 F;uniform vec2 Nf;uniform float Sh;out vec3 P;out vec3 q;flat out vec4 k;void main(){k=m;q=a.xyz;float tr=step(100.,m.w),cr=cos(b.w),sr=sin(b.w);vec3 p;if(tr>.5)p=a.xyz*vec3(m.x,m.y,m.x);else{float rh=min(m.y*.62,.0030)*(m.x>.016?.22:1.);p=vec3(a.x*m.x,a.y<=1.?(a.y*.5+.5)*m.z-(a.y<0.?.004:0.):m.z+(a.y-1.)*rh,a.z*m.y);}\n' +
 ' vec3 w3=vec3(p.x*cr-p.z*sr,p.y*1.45,p.x*sr+p.z*cr);if(Sh>.5){float h=max(w3.y,0.);w3=vec3(w3.x-S.x/S.y*h*.62,.0007,w3.z-S.z/S.y*h*.62);}P=w3+b.xyz;vec4 v=V*vec4(P,1.);float w=-v.z;gl_Position=vec4(v.x*F.x+F.z*w,v.y*F.y+F.w*w,(w*(Nf.y+Nf.x)-2.*Nf.x*Nf.y)/(Nf.y-Nf.x),w);}';
var HF = H + ATM + 'in vec3 P;in vec3 q;flat in vec4 k;uniform float Sh;out vec4 o;void main(){if(Sh>.5){o=vec4(.012,.022,.030,.50*exp(-length(P-C)*.05));return;}vec3 n;vec3 c;if(k.w>=100.){n=normalize(vec3(q.x,(q.y-.42)*1.1,q.z));float sd=k.w-100.;c=mix(vec3(.016,.042,.012),vec3(.062,.098,.026),clamp(q.y*.8+sd*.35-.1,0.,1.));}else{n=normalize(cross(dFdx(P),dFdy(P)));if(dot(n,C-P)<0.)n=-n;float r=fract(k.w*7.13);if(q.y>.999)c=(r<.30?vec3(.40,.11,.065):(r<.62?vec3(.36,.37,.38):(r<.76?vec3(.50,.49,.46):(r<.88?vec3(.30,.20,.14):vec3(.12,.25,.33)))))*(.85+.3*fract(k.w*31.7));else{c=mix(vec3(.50,.38,.31),vec3(.72,.69,.63),fract(k.w*17.3));float L=abs(q.x)>.99?k.y:k.x;float u=(abs(q.x)>.99?q.z:q.x)*L/.0028;vec2 w=abs(vec2(fract(u+.5)-.5,fract(q.y*k.z/.0034+.1)-.5));float near=exp(-length(P-C)*1.6);if(w.x<.20&&w.y<.22&&q.y>0.)c=mix(c*.72,vec3(.05,.07,.10),near);}}\n' +
 ' c*=sunc()*1.12*max(dot(n,S),0.)+mix(vec3(.17,.15,.22),vec3(.36,.45,.60),Dn)*(.62+.48*n.y)+vec3(.05,.05,.03);o=vec4(haze(c,P),1.);}';
/* дороги: расстояние до края полотна; R твёрдое покрытие, G грунт */
var RV = H + 'in vec4 a;in vec4 b;uniform vec4 Bx;uniform float Rg;out vec2 p;flat out vec4 s;flat out vec2 w;void main(){vec2 d=a.zw-a.xy;float l=length(d);d=l>0.?d/l:vec2(1.,0.);float m=b.x+Rg;vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1);p=mix(a.xy-d*m,a.zw+d*m,c.x)+vec2(-d.y,d.x)*(c.y*2.-1.)*m;s=a;w=b.xy;gl_Position=vec4(p/Bx.xy*2.-1.,0.,1.);}';
var RF = H + 'in vec2 p;flat in vec4 s;flat in vec2 w;uniform float Rg;out vec4 o;void main(){vec2 q=p-s.xy,d=s.zw-s.xy;float t=clamp(dot(q,d)/max(dot(d,d),1e-9),0.,1.);float e=clamp(.5+(w.x-length(q-d*t))*.5/Rg,0.,1.);o=vec4(w.y>.5?vec2(e,0.):vec2(0.,e),0.,1.);}';
var PO = H + 'in vec2 u;out vec4 o;uniform sampler2D M;uniform float T,Fd;uniform vec2 R;vec3 ac(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}void main(){vec3 c=texture(M,u).rgb;vec3 b=vec3(0.);for(int i=0;i<12;i++){float a=float(i)*2.4;vec2 q=u+vec2(cos(a),sin(a))*sqrt(float(i)+.5)*.0085*vec2(R.y/R.x,1.);b+=max(textureLod(M,q,0.).rgb-1.05,0.);}c+=b*.045;c=ac(c*.80);c=mix(vec3(dot(c,vec3(.3,.59,.11))),c,1.20);c=pow(c,vec3(1./2.2));c=mix(c,c*c*(3.-2.*c),.42);vec2 v=u-.5;c*=1.-dot(v,v)*.42;c+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.98,78.23))+T)*43758.5)-.5)*.013;o=vec4(c*Fd,1.);}';

function b64(s) { var b = atob(s), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
/* страница не должна замирать, пока готовится сцена */
function breathe() { return new Promise(function (r) { setTimeout(r, 0); }); }
async function noise3(n) {
  var P = [4, 8, 16, 32], out = new Uint8Array(n * n * n * 4), seed = 7, rnd = function () { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  function lattice(p) { var a = new Float32Array(p * p * p); for (var i = 0; i < a.length; i++) a[i] = rnd(); return a; }
  function val(o) { var r = new Float32Array(n * n * n), amp = .5, i = 0; o.forEach(function (p) { var L = lattice(p); i = 0; for (var z = 0; z < n; z++) { var fz = z / n * p, z0 = fz | 0, tz = fz - z0, z1 = (z0 + 1) % p; tz = tz * tz * (3 - 2 * tz); for (var y = 0; y < n; y++) { var fy = y / n * p, y0 = fy | 0, ty = fy - y0, y1 = (y0 + 1) % p; ty = ty * ty * (3 - 2 * ty); var a = (z0 * p + y0) * p, b = (z0 * p + y1) * p, c = (z1 * p + y0) * p, d = (z1 * p + y1) * p; for (var x = 0; x < n; x++, i++) { var fx = x / n * p, x0 = fx | 0, tx = fx - x0, x1 = (x0 + 1) % p; tx = tx * tx * (3 - 2 * tx); var u = (L[a + x0] * (1 - tx) + L[a + x1] * tx) * (1 - ty) + (L[b + x0] * (1 - tx) + L[b + x1] * tx) * ty, v = (L[c + x0] * (1 - tx) + L[c + x1] * tx) * (1 - ty) + (L[d + x0] * (1 - tx) + L[d + x1] * tx) * ty; r[i] += amp * (u * (1 - tz) + v * tz); } } } amp *= .5; }); return r; }
  async function worley(p) { var pt = [], O = [0, -1, 1]; for (var i = 0; i < p * p * p; i++) pt.push(rnd(), rnd(), rnd()); var r = new Float32Array(n * n * n), i = 0; for (var z = 0; z < n; z++) { if (z % 8 === 7) await breathe(); for (var y = 0; y < n; y++) for (var x = 0; x < n; x++, i++) { var fx = x / n * p, fy = y / n * p, fz = z / n * p, cx = fx | 0, cy = fy | 0, cz = fz | 0, m = 9; for (var q = 0; q < 3; q++) { var c = cz + O[q], ez = q === 0 ? 0 : q === 1 ? fz - cz : cz + 1 - fz; ez *= ez; if (ez >= m) continue; for (var w = 0; w < 3; w++) { var b = cy + O[w], ey = w === 0 ? 0 : w === 1 ? fy - cy : cy + 1 - fy; ey = ez + ey * ey; if (ey >= m) continue; for (var e = 0; e < 3; e++) { var a = cx + O[e], ex = e === 0 ? 0 : e === 1 ? fx - cx : cx + 1 - fx; if (ey + ex * ex >= m) continue; var k = (((c + p) % p) * p + (b + p) % p) * p + (a + p) % p, dx = a + pt[k * 3] - fx, dy = b + pt[k * 3 + 1] - fy, dz = c + pt[k * 3 + 2] - fz, d = dx * dx + dy * dy + dz * dz; if (d < m) m = d; } } } r[i] = 1 - Math.min(1, Math.sqrt(m)); } } return r; }
  var v = val(P); await breathe(); var w1 = await worley(5), w2 = await worley(11), v2 = val([8, 16, 32]); await breathe();
  for (var i = 0; i < v.length; i++) { var wf = w1[i] * .66 + w2[i] * .34; out[i * 4] = Math.max(0, Math.min(255, ((v[i] - .47) * 1.55 + .5) * .62 * 255 + wf * .5 * 255)); out[i * 4 + 1] = Math.min(255, wf * 1.25 * 255); out[i * 4 + 2] = Math.max(0, Math.min(255, (v2[i] / .875 - .5) * 1.9 * 127 + 128)); out[i * 4 + 3] = 255; }
  return out;
}
async function mount(canvas, opt) {
  var bytesI = 0, DT = window.GOYCE_DATA, gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  if (!gl || !DT || !DT.h) return null;
  var fl = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'); gl.getExtension('OES_texture_float_linear');
  var small = opt.small != null ? opt.small : Math.min(window.innerWidth, screen.width || 9999) < 760, Q = opt.q || (small ? 0 : 1), GX = DT.gx, GZ = DT.gz, dead = false;
  /* data */
  var raw = new Uint8Array(await new Response(new Blob([b64(DT.h)]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  /* высота и берег предсказаны по соседям слева, сверху и слева сверху: формат в data/scripts/sentinel/lite.py */
  var n = GX * GZ, hs = new Float32Array(n * 2), pH = new Int32Array(GX), pS = new Int32Array(GX), i = 0;
  for (var gz = 0; gz < GZ; gz++) { var aH = 0, aS = 0; for (var gx = 0; gx < GX; gx++, i++) { var v = raw[i] | raw[n + i] << 8; aH += v & 1 ? -(v + 1) / 2 : v / 2; aS += raw[2 * n + i]; pH[gx] += aH; pS[gx] = pS[gx] + aS & 255; hs[i * 2] = pH[gx] / 2 / 1000 * VE; hs[i * 2 + 1] = (pS[gx] - 128) * .02; } }
  var bm = function (s, w, h) { var o = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }; if (small && GX > 600) { o.resizeWidth = w; o.resizeHeight = h; o.resizeQuality = 'high'; } return createImageBitmap(new Blob([b64(s)], { type: 'image/jpeg' }), o); };
  var im = await Promise.all([bm(DT.sat, 1536, 1339), bm(DT.aux, 1024, 892)]), texB = [im[0].width * im[0].height, im[1].width * im[1].height]; raw = null; DT = window.GOYCE_DATA = { used: true, gx: GX, gz: GZ }; if (dead) return null;
  function prog(v, f) { v = v.replace(/GX\.,GZ\./g, GX + '.,' + GZ + '.').replace(/GX/g, GX); var p = gl.createProgram();[[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]].forEach(function (s) { var o = gl.createShader(s[0]); gl.shaderSource(o, s[1]); gl.compileShader(o); gl.attachShader(p, o); });['a', 'b', 'm'].forEach(function (a, i) { gl.bindAttribLocation(p, i, a); }); gl.linkProgram(p); return { p: p }; }
  function links(o) { var p = o.p; if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { gl.getAttachedShaders(p).forEach(function (x) { console.error(gl.getShaderInfoLog(x)); }); console.error(gl.getProgramInfoLog(p)); return false; } gl.getAttachedShaders(p).forEach(function (x) { gl.deleteShader(x); }); var u = {}, k = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (var i = 0; i < k; i++) { var a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); } o.u = u; return true; }
  var par0 = gl.getExtension('KHR_parallel_shader_compile');
  var pg = { sky: prog(QV, SKYF), land: prog(TV, TF), water: prog(WV, WF), cl: prog(QV, CF), cp: prog(QV, CP), gr: prog(GV, GF), bl: prog(BV, BF), fw: prog(PV, PF), bi: prog(BIV, BF), ho: prog(HV, HF), pt: prog(LV, LF), rd: prog(RV, RF), po: prog(QV, PO) };
  function tex(unit, tgt, f) { var t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(tgt, t); f(); return t; }
  var par = function (t, a, b, w) { gl.texParameteri(t, gl.TEXTURE_MIN_FILTER, a); gl.texParameteri(t, gl.TEXTURE_MAG_FILTER, b); [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R].slice(0, t === gl.TEXTURE_3D ? 3 : 2).forEach(function (x) { gl.texParameteri(t, x, w); }); };
  tex(0, gl.TEXTURE_2D, function () { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, GX, GZ, 0, gl.RG, gl.FLOAT, hs); par(gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE); });
  var an = gl.getExtension('EXT_texture_filter_anisotropic');
  [im[0], im[1]].forEach(function (b, i) { tex(1 + i, gl.TEXTURE_2D, function () { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, b); gl.generateMipmap(gl.TEXTURE_2D); par(gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE); if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, 8); }); if (b.close) b.close(); });
  await breathe(); var nz = await noise3(64); if (dead) return null;
  tex(3, gl.TEXTURE_3D, function () { gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 64, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, nz); nz = null; gl.generateMipmap(gl.TEXTURE_3D); par(gl.TEXTURE_3D, gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR, gl.REPEAT); });
  function index(st) { var w = Math.floor((GX - 1) / st) + 1, h = Math.floor((GZ - 1) / st), a = new Uint32Array(h * (w * 2 + 1)), k = 0; for (var z = 0; z < h; z++) { for (var x = 0; x < w; x++) { a[k++] = (z * GX + x) * st; a[k++] = ((z + 1) * GX + x) * st; } a[k++] = 4294967295; } var va = gl.createVertexArray(); gl.bindVertexArray(va); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, a, gl.STATIC_DRAW); bytesI += k * 4; return { v: va, n: k }; }
  var mesh = index(small && GX > 600 ? 3 : 1), low = index(GX > 600 ? small ? 6 : 4 : 3), none = gl.createVertexArray();
  var gi = (function () { var a = [], z, x; for (z = 0; z < 63; z++) for (x = 0; x < 63; x++) { var o = z * 64 + x; a.push(o, o + 1, o + 64, o + 64, o + 1, o + 65); } var va = gl.createVertexArray(); gl.bindVertexArray(va); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(a), gl.STATIC_DRAW); return { v: va, n: a.length }; })();
  function inst(arrs) { var va = gl.createVertexArray(); gl.bindVertexArray(va); arrs.forEach(function (r, i) { gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(r[0]), gl.STATIC_DRAW); gl.enableVertexAttribArray(r[2]); gl.vertexAttribPointer(r[2], 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(r[2], r[1]); }); return va; }
  var sd = 11, R = function () { sd = (sd * 16807) % 2147483647; return sd / 2147483647; };
  var NB = opt.fine ? 90000 : small ? 16000 : 46000, NF = opt.fine ? 3600 : small ? 1300 : 3600, A = [], B = [];
  for (i = 0; i < NB; i++) { var f = 1.6 + Math.pow(R(), 1.45) * 42, x = (R() - .5) * (3.2 + f * 1.55); A.push(x, -f, (.20 + R() * .26) * (1 + f * .008), .0042 + f * .00085); B.push(R() * 6.283, .15 + R() * .5, R(), R()); }
  var vB = inst([[A, 1, 0], [B, 1, 1]]); A = []; B = [];
  for (i = 0; i < NF; i++) { f = 2.6 + Math.pow(R(), 1.35) * 40; x = (R() - .5) * (3 + f * 1.55); var cl = Math.sin(x * .55 + f * .33) + Math.sin(x * .21 - f * .5), ty = cl > .75 ? 0 : cl > -.1 ? (R() < .5 ? 1 : 0) : cl > -.9 ? 2 : 3; if (R() < .22) ty = Math.floor(R() * 4); A.push(x, -f, .30 + R() * .22 + (ty === 0 ? .08 : 0), (ty === 0 ? .046 : ty === 1 ? .052 : ty === 2 ? .028 : .033) * (1 + f * .012)); B.push(ty, (R() - .5) * .7, R(), R() * 6.28); }
  var vF = inst([[A, 1, 0], [B, 1, 1]]);
  /* crane: x = wing, z = length (nose at -z) */
  var bt = [], bc = [], tri = function (a, b, c, col) { [a, b, c].forEach(function (p) { bt.push(p[0], p[1], p[2], 0); bc.push(col[0], col[1], col[2], 1); }); }, gy = [.42, .43, .46], dk = [.045, .045, .055], rd = [.45, .10, .07];
  [-1, 1].forEach(function (s) { tri([0, 0, -.18], [s * .55, 0, -.20], [0, 0, .20], gy); tri([s * .55, 0, -.20], [s * .55, 0, .15], [0, 0, .20], gy); tri([s * .55, 0, -.20], [s * 1.08, 0, -.02], [s * .55, 0, .15], dk); tri([s * .55, 0, -.20], [s * 1.18, 0, -.10], [s * 1.08, 0, -.02], dk); tri([s * .05, .0, -.2], [0, .055, 0], [0, -.05, 0], gy); tri([s * .05, 0, -.2], [0, -.05, 0], [0, 0, .36], gy); tri([s * .028, .01, -.2], [0, .025, -.62], [0, -.015, -.2], [.30, .31, .34]); tri([s * .02, .02, -.6], [0, .03, -.80], [0, .005, -.6], dk); tri([s * .018, 0, .3], [0, .0, .74], [0, -.018, .3], dk); });
  var NC = 13, off = []; for (i = 0; i < NC; i++) { var sdn = i % 2 ? 1 : -1, rk = Math.ceil(i / 2); if (i > 9) { rk = i - 4.5; } off.push(sdn * rk * 1.75 + (R() - .5) * .5, rk * .10 + (R() - .5) * .4, rk * 1.65 + (R() - .5) * .6, R()); }
  var vC = inst([[bt, 0, 0], [off, 1, 1], [bc, 0, 2]]), nCr = bt.length / 4;

  /* a village at true scale: 27 m terrain, 2.5 m picture (10 m source), real footprints */
  var hm = [], quad = function (a, b, c, d) { [a, b, c, a, c, d].forEach(function (p) { hm.push(p[0], p[1], p[2], 0); }); }, e1 = 1.06;
  quad([-1, -1, 1], [1, -1, 1], [1, .99, 1], [-1, .99, 1]); quad([1, -1, -1], [-1, -1, -1], [-1, .99, -1], [1, .99, -1]); quad([1, -1, 1], [1, -1, -1], [1, .99, -1], [1, .99, 1]); quad([-1, -1, -1], [-1, -1, 1], [-1, .99, 1], [-1, .99, -1]);
  quad([-e1, 1.001, e1], [e1, 1.001, e1], [e1, 2, 0], [-e1, 2, 0]); quad([e1, 1.001, -e1], [-e1, 1.001, -e1], [-e1, 2, 0], [e1, 2, 0]);[-1, 1].forEach(function (s) { hm.push(s, 1.001, 1, 0, s, 1.001, -1, 0, s, 1.96, 0, 0); });
  var tm = [], ring = 7, rr = [.10, .74, 1, .80, 0], ry = [0, .20, .48, .82, 1.04]; for (var u = 0; u < 4; u++) for (var q = 0; q < ring; q++) { var a0 = q / ring * 6.283, a1 = (q + 1) / ring * 6.283, A0 = [Math.cos(a0) * rr[u], ry[u], Math.sin(a0) * rr[u]], A1 = [Math.cos(a1) * rr[u], ry[u], Math.sin(a1) * rr[u]], B0 = [Math.cos(a0) * rr[u + 1], ry[u + 1], Math.sin(a0) * rr[u + 1]], B1 = [Math.cos(a1) * rr[u + 1], ry[u + 1], Math.sin(a1) * rr[u + 1]];[A0, B0, B1, A0, B1, A1].forEach(function (p) { tm.push(p[0], p[1], p[2], 0); }); }
  var tmpl = [hm, tm].map(function (x) { var b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(x), gl.STATIC_DRAW); return b; });
  var vil = null, HALF = 2.6, seq = 0, pix = (function () { var a = [], z, x; for (z = 0; z < 191; z++) { for (x = 0; x < 192; x++) a.push(z * 192 + x, (z + 1) * 192 + x); a.push(65535); } var va = gl.createVertexArray(); gl.bindVertexArray(va); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(a), gl.STATIC_DRAW); return { v: va, n: a.length }; })();
  function drop() { seq++; if (!vil) return; vil.b.forEach(function (b) { gl.deleteBuffer(b); }); gl.deleteVertexArray(vil.h); gl.deleteVertexArray(vil.t); vil.tx.forEach(function (t) { gl.deleteTexture(t); }); vil = null; }
  async function patch(d, x, z) {
    drop(); var my = seq, raw = new Uint8Array(await new Response(new Blob([b64(d.h)]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()), im = await createImageBitmap(new Blob([b64(d.s)], { type: 'image/webp' }), small ? { premultiplyAlpha: 'none', colorSpaceConversion: 'none', resizeWidth: 1024, resizeHeight: 1024, resizeQuality: 'high' } : { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    if (dead || my !== seq) { im.close(); return false; }
    var N = 192, n = N * N, h = new Float32Array(n), acc = 0, i; for (i = 0; i < n; i++) { if (i % N === 0) acc = 0; var v = raw[i] | raw[n + i] << 8; if (v > 32767) v -= 65536; acc += v; h[i] = acc / 8 / 1000 * VE; }
    var lf = gl.getExtension('OES_texture_float_linear'), t1 = tex(9, gl.TEXTURE_2D, function () { gl.texImage2D(gl.TEXTURE_2D, 0, lf ? gl.R32F : gl.R16F, N, N, 0, gl.RED, gl.FLOAT, h); par(gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE); }), t2 = tex(10, gl.TEXTURE_2D, function () { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, im); gl.generateMipmap(gl.TEXTURE_2D); par(gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE); if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, 8); }); im.close();
    vil = { x: x, z: z, H: h, tx: [t1, t2], b: [] };
    var bb = b64(d.b), xy = new Int16Array(bb.buffer.slice(0, d.n * 4)), at = bb.subarray(d.n * 4), B = new Float32Array(d.n * 4), M = new Float32Array(d.n * 4), sd0 = 77, rn = function () { sd0 = (sd0 * 16807) % 2147483647; return sd0 / 2147483647; }, ds = [];
    for (i = 0; i < d.n; i++) { var px = x + xy[i * 2] / 1000, pz = z + xy[i * 2 + 1] / 1000, L = at[i * 4] / 4000, Wd = at[i * 4 + 1] / 4000; B.set([px, ground(px, pz), pz, at[i * 4 + 2] / 255 * Math.PI], i * 4); M.set([L, Wd, at[i * 4 + 3] / 10000, rn()], i * 4); ds.push(Math.hypot(xy[i * 2], xy[i * 2 + 1]) / 1000); }
    var dry = function (a, b) { var i = Math.round((a / KMX + .5) * GX - .5), j = Math.round((b / KMZ + .5) * GZ - .5); return hs[(j * GX + i) * 2 + 1] < -.03; };
    var tb = b64(d.t), tr = new Int16Array(tb.buffer), nt = small ? Math.min(1300, tr.length >> 1) : tr.length >> 1, off0 = (tr.length >> 1) - nt, TB = new Float32Array(nt * 4), TM = new Float32Array(nt * 4);
    for (i = 0; i < nt; i++) { px = x + tr[(i + off0) * 2] / 1000; pz = z + tr[(i + off0) * 2 + 1] / 1000; var wet = !dry(px, pz), pop = rn() < .22, hh = pop ? .010 + rn() * .006 : .0048 + rn() * .0040; TB.set([px, ground(px, pz) - .0004, pz, rn() * 6], i * 4); if (wet) hh = 0; TM.set([pop ? hh * .15 : hh * (.36 + rn() * .16), hh, 0, 100 + rn() * .99], i * 4); }
    var mk2 = function (ti, b, c) { var va = gl.createVertexArray(); gl.bindVertexArray(va); [[null, 0], [b, 1], [c, 1]].forEach(function (r, i) { var bf = tmpl[ti]; if (r[0]) { bf = gl.createBuffer(); vil.b.push(bf); } gl.bindBuffer(gl.ARRAY_BUFFER, bf); if (r[0]) gl.bufferData(gl.ARRAY_BUFFER, r[0], gl.STATIC_DRAW); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(i, r[1]); }); gl.bindVertexArray(null); return va; };
    vil.h = mk2(0, B, M); vil.nh = d.n; vil.t = mk2(1, TB, TM); vil.nt = nt; ds.sort(function (a, b) { return a - b; }); vil.ext = (function () { var c = ds.filter(function (v) { return v < 1.15; }); return c.length > 12 ? c[Math.floor(c.length * .72)] : .5; })(); return true;
  }
  /* детали вокруг цели: 4x4 плитки снимка (уровень 0: 10 м, 20 км; уровень 1: 20 м, 40 км) и дороги */
  var TP = small ? 384 : 512, RS = small ? 1024 : 2048, HWD = [5.5, 4.5, 4, 3.3, 2.7, 2.6, 2.3, 1.9, 1.4, .7], NT = [[25, 22, 25, 22], [12.5, 11, 13, 11]];
  var blank = [11, 12, 13].map(function (u) { return tex(u, gl.TEXTURE_2D, function () { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); par(gl.TEXTURE_2D, gl.NEAREST, gl.NEAREST, gl.CLAMP_TO_EDGE); }); });
  var det = { t: null, r: null, k: '', l: 0, o: [0, 0], w: 0, seq: 0 }, rdP = [];
  function roads(i) {
    return rdP[i] || (rdP[i] = opt.detail.roads(i).then(async function (z) {
      var u = new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()), v = new DataView(u.buffer), R = v.getUint32(0, true), P = v.getUint32(4, true), M = P - R, at = 8 + R * 4, X = at, Z = at + R * 4, D = Z + R * 4, xy = new Float32Array(P * 2), off = new Uint32Array(R + 1), box = new Float32Array(R * 4), o = 0, m = 0;
      var dl = function (q, i) { var a = u[q + i] | u[q + M + i] << 8; return a & 1 ? -(a + 1) / 2 : a / 2; };
      for (var r = 0; r < R; r++) { var c = v.getUint16(8 + R * 2 + r * 2, true), x = v.getInt32(X + r * 4, true), y = v.getInt32(Z + r * 4, true), b = [x, y, x, y]; off[r] = o; for (var j = 0; j < c; j++) { if (j) { x += dl(D, m); y += dl(D + M * 2, m); m++; } xy[o * 2] = x / 1000; xy[o * 2 + 1] = y / 1000; o++; b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)]; } box.set([b[0] / 1000, b[1] / 1000, b[2] / 1000, b[3] / 1000], r * 4); }
      off[R] = o; return { n: R, c: u.subarray(8, 8 + R), p: u.subarray(8 + R, 8 + R * 2), xy: xy, off: off, box: box };
    }).catch(function (e) { rdP[i] = null; throw e; }));
  }
  /* sets: наборы дорог; x, z, w, h: окно в км; rg: дальность поля в км; top: последний класс */
  function field(unit, sets, x, z, w, h, rg, top) {
    var A = [], B = [], slim = w / RS * .3; sets.forEach(function (s) { for (var r = 0; r < s.n; r++) { if (s.c[r] > top || s.box[r * 4] > x + w + rg || s.box[r * 4 + 2] < x - rg || s.box[r * 4 + 1] > z + h + rg || s.box[r * 4 + 3] < z - rg) continue; for (var i = s.off[r]; i < s.off[r + 1] - 1; i++) { A.push(s.xy[i * 2] - x, s.xy[i * 2 + 1] - z, s.xy[i * 2 + 2] - x, s.xy[i * 2 + 3] - z); B.push(Math.max(HWD[s.c[r]] / 1000, slim), s.p[r], 0, 0); } } });
    var t = tex(unit, gl.TEXTURE_2D, function () { gl.texStorage2D(gl.TEXTURE_2D, Math.log2(RS) + 1, gl.RG8, RS, RS); par(gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE); if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, 8); }), f = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, null); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.viewport(0, 0, RS, RS); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    if (A.length) { var bs = [A, B].map(function (a) { var b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(a), gl.STATIC_DRAW); return b; }), va = gl.createVertexArray(); gl.bindVertexArray(va); bs.forEach(function (b, i) { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(i, 1); }); gl.useProgram(pg.rd.p); gl.uniform4f(pg.rd.u.Bx, w, h, 0, 0); gl.uniform1f(pg.rd.u.Rg, rg); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendEquation(gl.MAX); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, A.length / 4); gl.blendEquation(gl.FUNC_ADD); gl.disable(gl.BLEND); gl.deleteVertexArray(va); bs.forEach(function (b) { gl.deleteBuffer(b); }); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(f); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.generateMipmap(gl.TEXTURE_2D); return t;
  }
  async function focus(x, z, l) {
    if (!opt.detail) return false;
    var T = NT[l], ox = Math.max(0, Math.min(T[2] - 4, Math.round((x / KMX + .5) * T[0] - 2))), oz = Math.max(0, Math.min(T[3] - 4, Math.round((z / KMZ + .5) * T[1] - 2))), key = l + '/' + ox + '/' + oz, my = ++det.seq, im = [];
    if (key === det.k) return false;
    try {
      var all = []; for (var i = 0; i < 16; i++) all.push([ox + i % 4, oz + (i >> 2)]);
      var got = Promise.all(all.map(function (c, i) { return opt.detail.tile(l, c[0], c[1]).then(function (b) { var o = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }; if (small) { o.resizeWidth = o.resizeHeight = TP; o.resizeQuality = 'high'; } return createImageBitmap(new Blob([b], { type: 'image/webp' }), o); }).then(function (b) { im[i] = b; }); })), sets = await Promise.all([roads(0)].concat(l ? [] : [roads(1)])); await got;
      if (dead || my !== det.seq) return false;
      if (!det.t) det.t = tex(11, gl.TEXTURE_2D, function () { gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(TP * 4)) + 1, gl.RGB8, TP * 4, TP * 4); par(gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR, gl.REPEAT); if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, 8); });
      gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, det.t); all.forEach(function (c, i) { gl.texSubImage2D(gl.TEXTURE_2D, 0, c[0] % 4 * TP, c[1] % 4 * TP, gl.RGB, gl.UNSIGNED_BYTE, im[i]); }); gl.generateMipmap(gl.TEXTURE_2D);
      if (det.r) gl.deleteTexture(det.r); var w = KMX / T[0] * 4, h = KMZ / T[1] * 4; det.g = l ? 60 : 36; det.r = field(12, sets, (ox / T[0] - .5) * KMX, (oz / T[1] - .5) * KMZ, w, h, det.g / 1000, l ? 4 : 9);
      det.k = key; det.o = [ox, oz]; det.l = l; det.w = 0; return true;
    } finally { im.forEach(function (b) { if (b) b.close(); }); }
  }
  async function streets() {
    var v = vil; if (!opt.detail || !v) return false; var s = await Promise.all(small ? [roads(0)] : [roads(0), roads(1)]); if (dead || v !== vil) return false;
    v.rv = field(13, s, v.x - HALF, v.z - HALF, 2 * HALF, 2 * HALF, .014, 9); v.tx.push(v.rv); return true;
  }
  /* пока грузились данные и текстуры, драйвер собирал шейдеры */
  for (var key in pg) { while (par0 && !gl.isContextLost() && !gl.getProgramParameter(pg[key].p, par0.COMPLETION_STATUS_KHR)) { await new Promise(function (r) { setTimeout(r, 8); }); if (dead) return null; } if (!links(pg[key])) return null; }
  /* targets */
  var full = gl.getExtension('EXT_color_buffer_float'), CI = full ? gl.R11F_G11F_B10F : fl ? gl.RGBA16F : gl.RGBA8, sz = { w: 0, h: 0 }, fb = {};
  function mk(name, w, h, dep, unit, dunit) { var o = fb[name] || (fb[name] = { f: gl.createFramebuffer(), t: gl.createTexture(), d: dep ? gl.createTexture() : null }); o.w = w; o.h = h; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, o.t); var al = name === 'cl' && fl; gl.texImage2D(gl.TEXTURE_2D, 0, al ? gl.RGBA16F : CI, w, h, 0, al || !full ? gl.RGBA : gl.RGB, fl ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null); par(gl.TEXTURE_2D, gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE); gl.bindFramebuffer(gl.FRAMEBUFFER, o.f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, o.t, 0); if (dep) { gl.activeTexture(gl.TEXTURE0 + dunit); gl.bindTexture(gl.TEXTURE_2D, o.d); gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null); par(gl.TEXTURE_2D, gl.NEAREST, gl.NEAREST, gl.CLAMP_TO_EDGE); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, o.d, 0); } }
  var ms = null, SM = Math.min(opt.fine ? 4 : 2, gl.getParameter(gl.MAX_SAMPLES));
  function size(w, h) { SM = Math.min(opt.fine ? 4 : 2, gl.getParameter(gl.MAX_SAMPLES)); sz = { w: w, h: h }; mk('main', w, h, true, 4, 5); mk('ref', Math.max(2, w >> 1), Math.max(2, h >> 1), true, 6, 8); var cd = opt.fine ? 1 : small ? 3 : 2; mk('cl', Math.max(2, Math.round(w / cd)), Math.max(2, Math.round(h / cd)), false, 7); if (!ms) ms = { f: gl.createFramebuffer(), c: gl.createRenderbuffer(), d: gl.createRenderbuffer() }; gl.bindFramebuffer(gl.FRAMEBUFFER, ms.f); gl.bindRenderbuffer(gl.RENDERBUFFER, ms.c); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, SM, CI, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, ms.c); gl.bindRenderbuffer(gl.RENDERBUFFER, ms.d); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, SM, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, ms.d); }

  /* world helpers */
  var wx = function (lon) { return (lon - LON) / 1.5 * KMX; }, wz = function (lat) { return (LAT - lat) * KMZ; };
  function ground(x, z) { if (vil && Math.abs(x - vil.x) < 2.3 && Math.abs(z - vil.z) < 2.3) { var a1 = (x - vil.x + HALF) / (2 * HALF) * 191, b1 = (z - vil.z + HALF) / (2 * HALF) * 191, i1 = a1 | 0, j1 = b1 | 0, s1 = a1 - i1, t1 = b1 - j1, P = vil.H, o1 = j1 * 192 + i1; return Math.max(0, (P[o1] * (1 - s1) + P[o1 + 1] * s1) * (1 - t1) + (P[o1 + 192] * (1 - s1) + P[o1 + 193] * s1) * t1); } var u = Math.max(0, Math.min(GX - 1.01, (x / KMX + .5) * GX - .5)), v = Math.max(0, Math.min(GZ - 1.01, (z / KMZ + .5) * GZ - .5)), a = u | 0, b = v | 0, s = u - a, t = v - b, g = function (i, j) { return hs[((b + j) * GX + a + i) * 2]; }; return Math.max(hs[(Math.round(v) * GX + Math.round(u)) * 2 + 1] > 0 ? 0 : -9, (g(0, 0) * (1 - s) + g(1, 0) * s) * (1 - t) + (g(0, 1) * (1 - s) + g(1, 1) * s) * t); }
  var cam = { p: [0, 5, 0], yaw: 0, pitch: 0, fov: 34, dn: 1, up: -9, cv: .5, birds: 0 };
  var ease = function (v) { v = Math.max(0, Math.min(1, v)); return v * v * v * (v * (v * 6 - 15) + 10); }, mix = function (a, b, t) { return a + (b - a) * t; };

  function draw(t, c, W, Hh, ox, oy) {
    if (W !== sz.w || Hh !== sz.h) size(W, Hh);
    var cy = Math.cos(c.yaw), sy = Math.sin(c.yaw), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
    /* yaw 0 looks north (-z), positive turns east */
    var X = [cy, 0, sy], Zb = [-sy * cp, -sp, cy * cp], Y = [Zb[1] * X[2] - Zb[2] * X[1], Zb[2] * X[0] - Zb[0] * X[2], Zb[0] * X[1] - Zb[1] * X[0]];
    var view = function (X, Y, Z, e) { var m = new Float32Array(16); [X, Y, Z].forEach(function (v, i) { m[i] = v[0]; m[4 + i] = v[1]; m[8 + i] = v[2]; m[12 + i] = -(v[0] * e[0] + v[1] * e[1] + v[2] * e[2]); }); m[15] = 1; return m; };
    var asp = W / Hh, fy = 1 / Math.tan(c.fov * D2R / 2), F = [fy / asp, fy, ox || 0, oy || 0], e = c.p, nf = [Math.max(.004, Math.min(.5, e[1] * .06)), 260];
    var V = view(X, Y, Zb, e), flip = function (v) { return [v[0], -v[1], v[2]]; };
    var use = function (p, o) { o = o || {}; gl.useProgram(p.p); var u = p.u, bs = o.b || [X, Y, Zb], C = o.C || e; if (u.V) gl.uniformMatrix4fv(u.V, false, o.V || V); if (u.F) gl.uniform4fv(u.F, o.F || F); if (u.Nf) gl.uniform2fv(u.Nf, nf); if (u.S) gl.uniform3fv(u.S, SUN); if (u.C) gl.uniform3fv(u.C, C); if (u.T) gl.uniform1f(u.T, t); if (u.Dn) gl.uniform1f(u.Dn, c.dn); if (u.Cv) gl.uniform1f(u.Cv, c.cv); if (u.X) gl.uniform3fv(u.X, bs[0]); if (u.Y) gl.uniform3fv(u.Y, bs[1]); if (u.Z) gl.uniform3fv(u.Z, bs[2]); if (u.Hm) gl.uniform1i(u.Hm, 0); if (u.Sat) gl.uniform1i(u.Sat, 1); if (u.Aux) gl.uniform1i(u.Aux, 2); if (u.N) gl.uniform1i(u.N, 3); if (u.M) gl.uniform1i(u.M, 4); if (u.Dp) gl.uniform1i(u.Dp, 5); if (u.Rf) gl.uniform1i(u.Rf, 6); if (u.Ct) gl.uniform1i(u.Ct, 7); if (u.Dt) { bind(11, det.t || blank[0]); bind(12, det.r || blank[1]); gl.uniform1i(u.Dt, 11); gl.uniform1i(u.Rw, 12); gl.uniform4f(u.Dw, det.o[0], det.o[1], det.w, det.l ? 0 : 1); gl.uniform2f(u.Dk, NT[det.l][0], NT[det.l][1]); gl.uniform1f(u.Dr, det.g || 1); } if (u.Rv) { bind(13, vil && vil.rv || blank[2]); gl.uniform1i(u.Rv, 13); } if (u.Fl) gl.uniform1f(u.Fl, o.fl || 1); if (u.Up) gl.uniform1f(u.Up, c.up); if (u.R) gl.uniform2f(u.R, o.R ? o.R[0] : W, o.R ? o.R[1] : Hh); };
    gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.clearColor(0, 0, 0, 1);
    var unb = function (u) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, null); }, bind = function (u, x) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, x); };
    /* reflection: same rays, world mirrored in y */
    if (e[1] < 9) {
      unb(6); unb(8); gl.bindFramebuffer(gl.FRAMEBUFFER, fb.ref.f); gl.viewport(0, 0, fb.ref.w, fb.ref.h); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.bindVertexArray(none); gl.depthMask(false); use(pg.sky, { b: [flip(X), flip(Y), flip(Zb)] }); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthMask(true);
      use(pg.land, { fl: -1, C: [e[0], -e[1], e[2]] }); gl.uniform4f(pg.land.u.Pt, 0, 0, 0, 0); gl.bindVertexArray(low.v); gl.drawElements(gl.TRIANGLE_STRIP, low.n, gl.UNSIGNED_INT, 0);
    }
    bind(6, fb.ref.t);
    gl.bindFramebuffer(gl.FRAMEBUFFER, ms.f); gl.viewport(0, 0, W, Hh); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.bindVertexArray(none); gl.depthMask(false); use(pg.sky); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthMask(true);
    use(pg.land); if (vil && vil.h) gl.uniform4f(pg.land.u.Pt, vil.x, vil.z, HALF, 1); else gl.uniform4f(pg.land.u.Pt, 0, 0, 0, 0); gl.bindVertexArray(mesh.v); gl.drawElements(gl.TRIANGLE_STRIP, mesh.n, gl.UNSIGNED_INT, 0);
    if (vil && vil.h) {
      bind(9, vil.tx[0]); bind(10, vil.tx[1]); use(pg.pt); gl.uniform1i(pg.pt.u.Ph, 9); gl.uniform1i(pg.pt.u.Ps, 10); gl.uniform4f(pg.pt.u.Pt, vil.x, vil.z, HALF, 1); gl.bindVertexArray(pix.v); gl.drawElements(gl.TRIANGLE_STRIP, pix.n, gl.UNSIGNED_SHORT, 0);
      if (Math.hypot(e[0] - vil.x, e[1], e[2] - vil.z) < 14) {
        var lots = function () { gl.bindVertexArray(vil.h); gl.drawArraysInstanced(gl.TRIANGLES, 0, hm.length / 4, vil.nh); gl.bindVertexArray(vil.t); gl.drawArraysInstanced(gl.TRIANGLES, 0, tm.length / 4, vil.nt); };
        use(pg.ho); gl.uniform1f(pg.ho.u.Sh, 1); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1.5, -3); gl.depthFunc(gl.LESS); lots(); gl.disable(gl.POLYGON_OFFSET_FILL); gl.disable(gl.BLEND); gl.depthFunc(gl.LEQUAL); gl.uniform1f(pg.ho.u.Sh, 0); lots();
      }
    }
    use(pg.water); gl.bindVertexArray(none); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    unb(4); unb(5); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, ms.f); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb.main.f); gl.blitFramebuffer(0, 0, W, Hh, 0, 0, W, Hh, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    bind(5, fb.main.d); unb(7); gl.bindFramebuffer(gl.FRAMEBUFFER, fb.cl.f); gl.viewport(0, 0, fb.cl.w, fb.cl.h); gl.disable(gl.DEPTH_TEST);
    use(pg.cl); gl.uniform1f(pg.cl.u.Fr, 0); gl.uniform1i(pg.cl.u.Ns, opt.fine ? 80 : small ? 20 : 36); gl.drawArrays(gl.TRIANGLES, 0, 3); bind(7, fb.cl.t);
    gl.bindFramebuffer(gl.FRAMEBUFFER, ms.f); gl.viewport(0, 0, W, Hh); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.SRC_ALPHA); use(pg.cp, { R: [fb.cl.w, fb.cl.h] }); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST); gl.clear(gl.DEPTH_BUFFER_BIT);
    if (c.up > -8 || c.birds) {
      /* metres; the meadow is fixed to the final heading */
      var y0 = c.fyaw || 0, c0 = Math.cos(y0), s0 = Math.sin(y0), loc = function (v) { return [v[0] * c0 + v[2] * s0, v[1], -v[0] * s0 + v[2] * c0]; }, bs = [loc(X), loc(Y), loc(Zb)], fv = view(bs[0], bs[1], bs[2], [0, 0, 0]), o = { V: fv, b: bs };
      var sl = loc(SUN), us = function (p) { use(p, o); if (p.u.S) gl.uniform3fv(p.u.S, sl); };
      if (c.birds) { us(pg.bi); gl.uniform4fv(pg.bi.u.Fk, c.birds); gl.bindVertexArray(vC); gl.drawArraysInstanced(gl.TRIANGLES, 0, nCr, NC); }
      if (c.up > -8) { us(pg.gr); gl.bindVertexArray(gi.v); gl.drawElements(gl.TRIANGLES, gi.n, gl.UNSIGNED_SHORT, 0); us(pg.bl); gl.bindVertexArray(vB); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 9, NB); us(pg.fw); gl.bindVertexArray(vF); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, NF); }
    }
    unb(4); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, ms.f); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb.main.f); gl.blitFramebuffer(0, 0, W, Hh, 0, 0, W, Hh, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    bind(4, fb.main.t); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, Hh); gl.disable(gl.DEPTH_TEST); gl.bindVertexArray(none); use(pg.po); gl.uniform1f(pg.po.u.Fd, c.fade == null ? 1 : c.fade); gl.drawArrays(gl.TRIANGLES, 0, 3);
    return { X: X, Y: Y, Z: Zb, F: F, e: e };
  }
  function mem() { var m = function (o) { return o ? o.w * o.h : 0; }, px = sz.w * sz.h, b = texB[0] * 5.33 + texB[1] * 5.33 + n * 4 + 1.4e6 + bytesI + px * 8 * SM + m(fb.main) * 8 + m(fb.ref) * 8 + m(fb.cl) * 8 + (vil ? RS * RS * 5.33 + 3e5 : 0) + (vil && vil.rv ? RS * RS * 2.67 : 0) + (det.t ? TP * TP * 16 * 5.33 + RS * RS * 2.67 : 0); return Math.round(b / 1048576); }
  function rest() { if (sz.w > 2) { size(2, 2); sz = { w: 0, h: 0 }; canvas.width = canvas.height = 2; } }
  canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); if (!dead && opt.on) opt.on('lost'); });
  return { focus: focus, streets: streets, sharpen: function (dt) { if (!det.t || det.w === 1) return; det.w = Math.min(1, det.w + dt); }, mem: mem, rest: rest, patch: patch, drop: drop, vil: function () { return vil; }, coarse: function () { mesh = low; }, draw: draw, ground: ground, wx: wx, wz: wz, cam: cam, gl: gl, ease: ease, mix: mix, small: small, kill: function () { dead = true; var l = gl.getExtension('WEBGL_lose_context'); if (l) l.loseContext(); } };
}

async function film(canvas, opt) {
  var g = await mount(canvas, opt); if (!g) return null;
  var stage = opt.stage || canvas, tags = opt.tags, mq = window.matchMedia('(prefers-reduced-motion: reduce)'), R = D2R, dead = false, raf = 0, seen = true, last = 0, time = 7, ft = 0, mode = 'film', vt = 0, from = null, tgt = null, orb = 200 * R, off = [0, 0], offT = [0, 0], scale = opt.scale || (g.small ? 1 : 1.25), cap = scale, acc = 0, cnt = 0, paused = false, zoomK = 1;
  /* still: устройство не успевает рисовать, показываем готовый кадр, как при prefers-reduced-motion */
  var still = !!opt.still, lag = 0, drawn = 0;
  function calm() { return mq.matches || still; }
  var fseq = 0, rT = 0, idle = 0, FY = 200 * R, HX = g.wx(45.548), HZ = g.wz(40.352), HY = g.ground(HX, HZ) + .05, END = 18.5;
  /* t, lon, lat, y km, yaw, pitch, fov, daylight, cloud cover */
  var K = [[0, 45.37, 40.36, 60, -16, -89, 48, 1, .50], [3.6, 45.36, 40.40, 33, 12, -84, 48, .95, .49], [6.8, 45.13, 40.605, 8.6, 100, -44, 48, .85, .47], [9.2, 45.155, 40.545, 2.0, 132, -12, 46, .82, .48], [12.2, 45.245, 40.435, .34, 146, -4, 42, .86, .49], [15.4, 45.43, 40.372, .20, 176, -1.6, 34, .92, .50], [END, 0, 0, 0, 200, -.9, 22, .96, .50]].map(function (k) { return k[0] === END ? [END, HX, HZ, HY, 200, k[5], k[6], k[7], k[8]] : [k[0], g.wx(k[1]), g.wz(k[2])].concat(k.slice(3)); });
  function at(t) { t = Math.max(0, Math.min(END, t)); var i = 0; while (i < K.length - 2 && t > K[i + 1][0]) i++; var a = K[Math.max(0, i - 1)], b = K[i], c = K[i + 1], d = K[Math.min(K.length - 1, i + 2)], h = c[0] - b[0], u = (t - b[0]) / h, o = []; for (var j = 1; j < 9; j++) { var f = j === 3 ? Math.log : function (x) { return x; }, m0 = i === 0 ? 0 : (f(c[j]) - f(a[j])) / (c[0] - a[0]) * h, m1 = i === K.length - 2 ? 0 : (f(d[j]) - f(b[j])) / (d[0] - b[0]) * h, u2 = u * u, u3 = u2 * u, v = (2 * u3 - 3 * u2 + 1) * f(b[j]) + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * f(c[j]) + (u3 - u2) * m1; o.push(j === 3 ? Math.exp(v) : v); } return o; }
  function pose() {
    var c = { fyaw: FY, birds: null, up: -9 }, tall = canvas.offsetWidth / Math.max(1, canvas.offsetHeight) < .8;
    if (mode === 'film' || mode === 'home') {
      var k = at(ft), sway = calm() ? 0 : ease2((ft - END) / 6); c.p = [k[0], Math.max(k[2], g.ground(k[0], k[1]) + .05), k[1]]; c.yaw = k[3] * R + Math.sin(time * .07) * .012 * sway; c.pitch = k[4] * R + Math.sin(time * .11) * .003 * sway; c.fov = k[5]; c.dn = k[6]; c.cv = k[7]; c.up = -9 + 9 * ease2((ft - END + 4.2) / 4.2);
      if (c.up < -7.5) c.up = -9; if (tall) { c.fov += 7 * ease2((ft - 10) / 8); c.pitch += .8 * R * ease2((ft - 10) / 8); }
      if (ft > 8.6) { var a = c.yaw - FY, s = ft - 16.2, D, sd, y; if (s < 0) { D = 46 - 8 * Math.sin(ft * .5); sd = 7 - (16.2 - ft) * .5; y = 4.6 + Math.sin(ft * .8) * .5; D += Math.max(0, 11 - ft) * 30; } else { var q = s % 64, n = s >= 64; D = n ? 30 + q * 8 : 46 + 8 * .3 + q * 8.5; sd = n ? -34 + q * 1.35 : 7 + q * .55; y = n ? 9 + q * .10 : 4.6 + q * .42; } var fx = Math.sin(a), fz = -Math.cos(a), rx = Math.cos(a), rz = Math.sin(a); if (s >= 0) a = 0.0, fx = 0, fz = -1, rx = 1, rz = 0; if (D < 560) c.birds = [fx * D + rx * sd, y, fz * D + rz * sd, -a - (s > 0 ? .12 : 0)]; }
    } else {
      var e = g.ease(vt / 6.5), rad = tgt.r * zoomK, yaw = orb, tx = tgt.x, tz = tgt.z, py = tgt.y + rad * tgt.k, px = tx - Math.sin(yaw) * rad, pz = tz + Math.cos(yaw) * rad; py = Math.max(py, g.ground(px, pz) + Math.min(.22, rad * .12)); var pt = -Math.atan2(py - tgt.y - .1, rad), dy = ((yaw - from.yaw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI, dist = Math.hypot(px - from.p[0], pz - from.p[2]);
      var x = g.mix(from.p[0], px, e), z = g.mix(from.p[2], pz, e), y1 = g.mix(from.p[1], py, e) + Math.sin(Math.PI * e) * Math.min(4.2, .5 + dist * .11); c.p = [x, Math.max(y1, g.ground(x, z) + .12), z]; c.yaw = from.yaw + dy * e; c.pitch = g.mix(from.pitch, pt, e) - Math.sin(Math.PI * e) * .13; c.fov = g.mix(from.fov, tall ? 50 : 40, e); c.dn = g.mix(from.dn, .97, e); c.cv = g.mix(from.cv, .60, e); c.up = from.up - 12 * vt / 1.2; if (c.up < -7.5) c.up = -9;
    }
    c.yaw += off[0]; c.pitch = Math.max(-1.56, Math.min(.3, c.pitch + off[1])); return c;
  }
  /* подробный снимок и дороги приходят после первого кадра и проявляются за секунду */
  function near(x, z, l) { return g.focus(x, z, l).then(function (ok) { if (ok && !dead) kick(); }).catch(function (e) { if (!dead) console.warn('detail', e); }); }
  function around() { return near(g.wx(45.42), g.wz(40.30), 1); }
  function ease2(v) { v = Math.max(0, Math.min(1, v)); return v * v * (3 - 2 * v); }
  var cur = null, told = '';
  function tell() { var s = mode === 'film' && ft >= END ? 'home' : mode; if (s === 'home') mode = 'home'; if (s !== told) { told = s; if (opt.on) opt.on(s); } }
  function frame(now, once) {
    raf = 0; if (dead) return; var rest = !once && !drag && now - busy > (g.small ? 20000 : 60000) && mode !== 'film';
    /* не чаще 60 кадров на быстрых экранах; если читатель давно ничего не трогал, 30: бережём батарею */
    if (!once && last && now - last < (rest ? 30 : 13)) { raf = requestAnimationFrame(frame); return; }
    if (rest) acc = cnt = 0; var was = last, dt = Math.min(opt.maxdt || .05, Math.max(0, (now - (last || now)) / 1000)); if (last) { acc += now - last; cnt++; if (++drawn > 1) lag = now - last > 250 ? lag + (now - last > 1000 ? 2 : 1) : 0; } last = now; if (paused && !once) return;
    g.sharpen(calm() ? 1 : dt * .9);
    if (calm()) { ft = END; vt = 99; } else { time += dt; if (mode === 'film' || mode === 'home') ft += dt; else { vt += dt; if (rT && tgt.r < 6) tgt.r += (rT - tgt.r) * Math.min(1, dt * 1.6); if (!drag) orb += dt * .022 * ease2((vt - 5) / 3); } }
    /* три кадра подряд дольше 250 мс: сразу самое простое качество; не помогло или кадр дольше секунды: останавливаемся */
    if (!opt.scale && !calm() && (lag > 2 || cnt >= 24 && scale <= .45 && acc / cnt > 150)) {
      if (scale > .45 && now - was < 1000) { scale = .45; g.coarse(true); lag = acc = cnt = 0; }
      else { still = true; scale = Math.max(scale, .8); ft = END; vt = 99; if (rT) tgt.r = rT; if (opt.on) opt.on('still'); }
    }
    if (!opt.scale && cnt >= 24) { var ms = acc / cnt; acc = cnt = 0; if (ms > 27 && scale > .45) scale *= .82; else if (ms > 34) g.coarse(true); else if (ms < 14 && scale < cap) scale = Math.min(cap, scale * 1.12); }
    off[0] += (offT[0] - off[0]) * Math.min(1, dt * 7); off[1] += (offT[1] - off[1]) * Math.min(1, dt * 7);
    var cw = canvas.offsetWidth || 1, ch = canvas.offsetHeight || 1, k = Math.min(scale, (window.devicePixelRatio || 1) * 1.25, Math.sqrt((g.small ? 1.1e6 : 2.3e6) / (cw * ch))), W = Math.max(2, Math.round(cw * k)), Hh = Math.max(2, Math.round(ch * k));
    if (canvas.width !== W || canvas.height !== Hh) { canvas.width = W; canvas.height = Hh; }
    var side = 0, top = .16, sh = mode === 'village' ? g.ease(vt / 6.5) : 0; cur = pose(); var v = g.draw(time, cur, W, Hh, side * sh, top * sh); if (tags) label(v, cw, ch); tell();
    if (!raf && seen && !calm() && !paused) raf = requestAnimationFrame(frame);
  }
  var memo = new Map(), pins = [], sizes = new WeakMap(), sight = new WeakMap(), hid = new WeakSet(), nf = 0;
  function label(v, cw, ch) {
    nf++; if (pins.length !== tags.childElementCount || pins.length && !pins[0].isConnected || nf % 60 === 0) { pins = Array.prototype.slice.call(tags.querySelectorAll('[data-lon]')); sizes = new WeakMap(); }
    var els = pins, used = [], show = mode === 'village' ? ease2((vt - 4.4) / 1.2) : 0, hit = function (a, b) { return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]; }, poles = [], list = [];
    if (show < .02) { els.forEach(hide); return; }
    els.forEach(function (el, n) { var x = g.wx(+el.dataset.lon), z = g.wz(+el.dataset.lat), sel = el.getAttribute('aria-pressed') === 'true', y = g.ground(x, z) + .02, d = [x - v.e[0], y - v.e[1], z - v.e[2]], w = -(d[0] * v.Z[0] + d[1] * v.Z[1] + d[2] * v.Z[2]); if (show < .02 || w < .4 || (!sel && (w > (tgt.r > 6 ? 44 : 16) || w < tgt.r * (tgt.r > 6 ? .2 : .62)))) { hide(el); return; } var X = (d[0] * v.X[0] + d[1] * v.X[1] + d[2] * v.X[2]) * v.F[0] / w + v.F[2], Y = (d[0] * v.Y[0] + d[1] * v.Y[1] + d[2] * v.Y[2]) * v.F[1] / w + v.F[3]; var vis = sel; if (!vis) { vis = calm() || (nf + n) % 6 === 0 ? undefined : sight.get(el); if (vis === undefined) { vis = true; for (var i = 1; i < 14; i++) { var s = i / 14; if (g.ground(v.e[0] + d[0] * s, v.e[2] + d[2] * s) > v.e[1] + d[1] * s + .05) { vis = false; break; } } sight.set(el, vis); } } if (!vis) { hide(el); return; } list.push([el, (X + 1) / 2 * cw, (1 - Y) / 2 * ch, w, sel]); });
    list.sort(function (a, b) { return b[4] - a[4] || a[3] - b[3]; });
    list.forEach(function (l) { var el = l[0], x = l[1], y = l[2], box = sizes.get(el) || (sizes.set(el, [el.offsetWidth, el.offsetHeight]), sizes.get(el)), bw = box[0], bh = box[1], opts = l[4] ? [74] : tgt.r > 6 ? [18, 54, 90, 126, 162] : [26, 64, 104], was = memo.get(el), ok = null; if (was != null && opts.indexOf(was) >= 0) opts = [was].concat(opts.filter(function (o) { return o !== was; })); for (var i = 0; i < opts.length && ok === null; i++) { var o = opts[i], b = [x - bw / 2 - 5, y - o - bh - 4, x + bw / 2 + 5, y - o + 4], p = [x - 5, y - o, x + 5, y]; if (l[4] || (b[0] > 6 && b[2] < cw - 6 && b[1] > (cw > 900 ? 100 : 190) && !(b[0] < cw * .46 && b[1] < 290) && y < ch - 250 && !used.some(function (u) { return hit(b, u) || hit(p, u); }) && !poles.some(function (q) { return hit(b, q); }))) { ok = o; used.push(b); poles.push(p); } } if (ok === null) { hide(el); return; } memo.set(el, ok); hid.delete(el); el.style.visibility = 'visible'; el.style.opacity = show; el.style.transform = 'translate(' + (x - bw / 2).toFixed(1) + 'px,' + (y - ok - bh).toFixed(1) + 'px)'; el.style.setProperty('--pole', ok + 'px'); });
  }
  function hide(el) { if (hid.has(el)) return; hid.add(el); memo.delete(el); el.style.visibility = 'hidden'; el.style.opacity = 0; }
  function kick() { busy = performance.now(); if (dead) return; if (calm() || paused) { last = 0; frame(performance.now(), true); return; } if (!raf) { last = 0; raf = requestAnimationFrame(frame); } }
  var drag = null, busy = performance.now();
  function down(e) { busy = performance.now(); drag = [e.clientX, e.clientY, offT[0], offT[1], orb]; if (stage.setPointerCapture) stage.setPointerCapture(e.pointerId); stage.style.cursor = 'grabbing'; }
  function move(e) { if (!drag) return; var dx = e.clientX - drag[0], dy = e.clientY - drag[1]; if (mode === 'village') orb = drag[4] + dx * .005; else { offT[0] = Math.max(-1.1, Math.min(1.1, drag[2] - dx * .0011)); if (e.pointerType !== 'touch') offT[1] = Math.max(-.12, Math.min(.2, drag[3] + dy * .0008)); } if (calm() || paused) { off = offT.slice(); kick(); } }
  function end() { drag = null; busy = performance.now(); stage.style.cursor = 'grab'; }
  var evs = [['pointerdown', down], ['pointermove', move], ['pointerup', end], ['pointercancel', end]]; evs.forEach(function (x) { stage.addEventListener(x[0], x[1]); });
  var io = new IntersectionObserver(function (en) { seen = en[en.length - 1].isIntersecting; clearTimeout(idle); if (seen) kick(); else idle = setTimeout(function () { if (!seen && !dead) g.rest(); }, 4000); }, { rootMargin: '80px' }); io.observe(canvas);
  /* вкладку убрали: отдаём видеопамять кадра, при возврате она создаётся заново */
  function away() { clearTimeout(idle); if (document.hidden) idle = setTimeout(function () { if (document.hidden && !dead) g.rest(); }, 4000); else if (seen) kick(); }
  document.addEventListener('visibilitychange', away);
  var ro = new ResizeObserver(function () { kick(); }); ro.observe(canvas); mq.addEventListener('change', kick);
  if (opt.start === 'home') ft = END; kick(); setTimeout(function () { if (!dead && fseq === 0) around(); }, 1200);
  return {
    scene: g,
    fly: function (lon, lat, o) { o = o || {}; from = cur || pose(); var x = g.wx(lon), z = g.wz(lat), my = ++fseq; g.drop(); rT = 0; tgt = { x: x, z: z, y: g.ground(x, z), r: o.r || 1.9, k: o.r > 6 ? .95 : .36 }; var a = Math.atan2(x - from.p[0], -(z - from.p[2])); orb = Math.hypot(x - from.p[0], z - from.p[2]) > 9 ? a : from.yaw; mode = 'village'; vt = 0; zoomK = 1; off = [0, 0]; offT = [0, 0]; paused = false; memo.clear(); kick(); setTimeout(kick, 80);
      if (o.data) Promise.resolve(o.data).then(function (d) { if (d && !dead && my === fseq) return g.patch(d, x, z).then(function (ok) { if (ok && my === fseq) { rT = Math.max(1.0, Math.min(2.3, .62 + g.vil().ext * 1.2)); if (calm() || paused) tgt.r = rT; tgt.y = g.ground(x, z); kick(); return g.streets().then(function (s) { if (s && !dead) kick(); }); } }); }).catch(function (e) { if (!dead) console.warn('patch', e); }); Promise.resolve(o.data).then(function () { if (!dead && my === fseq) return near(x, z, o.r > 6 || g.small ? 1 : 0); }, function () {}); },
    zoom: function (k) { zoomK = Math.max(.45, Math.min(2.4, zoomK * k)); kick(); }, mem: g.mem,
    home: function () { fseq++; g.drop(); mode = 'home'; ft = END; off = [0, 0]; offT = [0, 0]; kick(); around(); }, replay: function () { fseq++; g.drop(); mode = 'film'; ft = 0; told = ''; off = [0, 0]; offT = [0, 0]; paused = false; kick(); around(); },
    turn: function (a) { if (mode === 'village') orb += a; else offT[0] = Math.max(-1.1, Math.min(1.1, offT[0] + a * .5)); if (calm() || paused) { off = offT.slice(); kick(); } },
    pause: function (p) { paused = p; kick(); },
    debug: function (m, t) { paused = true; if (m === 'film') { mode = 'film'; ft = t; } else { vt = t; } time = 7 + t; last = 0; frame(0, true); },
    destroy: function () { dead = true; cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); mq.removeEventListener('change', kick); document.removeEventListener('visibilitychange', away); clearTimeout(idle); evs.forEach(function (x) { stage.removeEventListener(x[0], x[1]); }); g.kill(); }
  };
}
window.GoyceScene = { mount: mount, film: film };
})();
