// The 3D office page. docs/office/build.mjs puts this script and the data (studio.json + each game's file) into one HTML file.
// Desks, floor size and game tables follow the data: add a person or a game there, not here.
{
const $=id=>document.getElementById(id);
const el=(tag,props={},...kids)=>{const e=Object.assign(document.createElement(tag),props);e.append(...kids);return e};
const calm=matchMedia('(prefers-reduced-motion:reduce)');
const SHORT={'game-designer':'Oyun dizayneri','gameplay-engineer':'Gameplay','frontend-engineer':'Frontend','ai-engineer':'AI','level-designer':'Level','qa-engineer':'QA','mobile-engineer':'Mobil','monetization-designer':'Monetizasiya'};
const short=t=>SHORT[t.id]||t.name;
// Fixed seats under the board and in the glass room (x, z of the chair, facing +z); everyone else sits in rows of five.
const FIXED={producer:[-1.9,-6.3],'devils-advocate':[1.9,-6.3],stakeholder:[8.6,-7]};
const ORDER=['game-designer','level-designer','gameplay-engineer','ai-engineer','frontend-engineer','qa-engineer','mobile-engineer','tech-artist','publisher','monetization-designer'];
const LOOK={'devils-advocate':['#e9b08a','#2a1416','horns'],producer:['#f0c39b','#3a2a20','short'],stakeholder:['#eebd95','#241a16','short'],'game-designer':['#f6d2b3','#8a4a25','bun'],'level-designer':['#c98e63','#1f1a1a','long'],
 'gameplay-engineer':['#8d5a3b','#17120f','short'],'ai-engineer':['#f3cba8','#d9a441','short'],'frontend-engineer':['#e6b189','#2b1d18','long'],'qa-engineer':['#f6d2b3','#5b2f1c','phones'],
 'mobile-engineer':['#a86f49','#17120f','cap'],'tech-artist':['#f0c39b','#b8447a','bun'],publisher:['#f6d2b3','#c96a2e','long'],'monetization-designer':['#d9a078','#55565c','short']};

let data,latest=0,sel=null,tasks=[];
const dayOf=s=>+(/Gün (\d+)/.exec(s||'')||[])[1]||0;
const lastDay=t=>dayOf((t.recent||[])[0]);
const busy=t=>!t.you&&lastDay(t)===latest;
const mark=t=>t.you?'you':busy(t)?'on':'';
const stateText=t=>t.you?t.status:busy(t)?`Son iş günündə işlədi (gün ${latest})`:lastDay(t)?`Gözləyir, son işi gün ${lastDay(t)}`:t.status;

/* ---------- panel ---------- */
const panel=$('panel');
const person=id=>data.team.find(t=>t.id===id);
const game=id=>data.games.find(g=>g.id===id);
const open=i=>i.day!=='bağlı';
const swatch=g=>{const e=el('span',{className:'sw'});e.style.background=g.color;return e};
const gameButtons=ids=>el('div',{className:'who'},...ids.map(game).filter(Boolean).map(g=>el('button',{onclick:()=>pick('game:'+g.id)},swatch(g),g.name)));
const decision=d=>el('li',{},el('b',{textContent:d.t+' '}),el('span',{className:'dim',textContent:d.date}),el('div',{textContent:d.why}));
const whoButtons=ids=>el('div',{className:'who'},...ids.map(person).filter(Boolean).map(t=>el('button',{textContent:short(t),onclick:()=>pick(t.id)})));
const closeBtn=()=>el('button',{className:'x',textContent:'×',ariaLabel:'Bağla',onclick:()=>pick(null)});
const task=(it,who)=>el('li',{},el('b',{textContent:it.id+' '}),el('span',{className:'dim',textContent:(it.p==='you'?'':it.p.toUpperCase()+', ')+it.day}),el('div',{textContent:it.t}),...(who?[whoButtons(it.own)]:[]));
function showPerson(t){
 const mine=tasks.filter(i=>i.own.includes(t.id)&&open(i));
 const step=d=>{const a=data.team,i=a.indexOf(t);pick(a[(i+d+a.length)%a.length].id)};
 panel.replaceChildren(closeBtn(),el('h2',{textContent:t.name}),el('p',{textContent:t.role}),
  el('p',{className:'st '+mark(t),textContent:stateText(t)}),el('p',{textContent:t.does}),...(t.games.length?[gameButtons(t.games)]:[]),
  ...(t.id==='devils-advocate'?[el('h3',{textContent:'Qərarları'}),el('ul',{},...data.decisions.map(decision))]:[]),
  el('h3',{textContent:'Son işləri'}),el('ul',{},...t.recent.map(r=>{const m=/^(Gün \d+): ?(.*)$/s.exec(r);return m?el('li',{},el('b',{textContent:m[1]+' '}),m[2]):el('li',{textContent:r})})),
  el('h3',{textContent:`Açıq tapşırıqları: ${mine.length}`}),el('ul',{},...mine.map(i=>task(i))),
  el('h3',{textContent:'Nəyə cavabdehdir'}),el('ul',{},...t.owns.map(o=>el('li',{textContent:o}))),
  el('div',{className:'nav'},el('button',{className:'b',textContent:'Əvvəlki',onclick:()=>step(-1)}),el('button',{className:'b',textContent:'Növbəti',onclick:()=>step(1)})));
}
function showBoard(){
 panel.replaceChildren(closeBtn(),el('h2',{textContent:'İş lövhəsi'}),el('p',{textContent:when()+' vəziyyəti'}),
  el('h3',{textContent:"İşlərin sırası"}),el('p',{className:'dim',textContent:"Sıranı Devil's Advocate müəyyən edir."}),
  el('ol',{},...data.order.map(o=>el('li',{},el('b',{textContent:o.id+' '}),swatch(game(o.game)||{color:'#888'}),el('span',{className:'dim',textContent:game(o.game)?.name||o.game}),el('div',{textContent:o.t}),el('div',{className:'dim',textContent:o.why}),whoButtons(o.own)))),
  el('h3',{textContent:'Son qərarlar'}),el('ul',{},...data.decisions.map(decision)),
  el('h3',{textContent:'Oyunların tapşırıqları'}),gameButtons(data.games.map(g=>g.id)));
}
function showGame(g){
 panel.replaceChildren(closeBtn(),el('h2',{textContent:g.name}),el('p',{textContent:g.stage}),el('p',{className:'dim',textContent:g.updated+' vəziyyəti'}),
  el('div',{className:'nums'},...g.stats.flatMap(s=>[el('b',{textContent:s.b}),el('span',{textContent:s.s})])),
  el('h3',{textContent:'Üzərində işləyənlər'}),whoButtons(data.team.filter(t=>t.games.includes(g.id)).map(t=>t.id)),
  ...g.backlog.flatMap(b=>[el('h3',{textContent:b.title}),...(b.note?[el('p',{className:'dim',textContent:b.note})]:[]),el('ul',{},...b.items.map(i=>task(i,true)))]));
}
const when=()=>data.when;
function pick(id){
 sel=id;panel.hidden=!id;const gm=id?.startsWith('game:')&&game(id.slice(5));document.body.dataset.view=!id?'all':id==='board'?'board':gm?'game':'one';
 if(id==='board')showBoard();else if(gm)showGame(gm);else if(id)showPerson(person(id));
 panel.scrollTop=0;
 for(const c of $('team').children){const on=c.dataset.id===id;c.ariaPressed=String(on);if(on){const b=$('team');b.scrollTo({left:c.offsetLeft-b.clientWidth/2+c.clientWidth/2,behavior:calm.matches?'auto':'smooth'})}}
 if(scene3)scene3.focus(id);
}

/* ---------- 3D ---------- */
let scene3=null;
function build(){
 const T=THREE,V=(x,y,z)=>new T.Vector3(x,y,z);
 const stage=$('stage'),r=new T.WebGLRenderer({antialias:true,alpha:true});
 r.setPixelRatio(Math.min(devicePixelRatio,2));r.shadowMap.enabled=true;r.shadowMap.type=T.PCFSoftShadowMap;stage.append(r.domElement);
 const sc=new T.Scene(),cam=new T.PerspectiveCamera(32,1,1,300);
 const hemi=new T.HemisphereLight('#fff','#e0b070',1.9),sun=new T.DirectionalLight('#fff',2.4);
 sun.position.set(10,20,14);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);sun.shadow.bias=-.0006;sun.shadow.normalBias=.03;
 const SH=16;Object.assign(sun.shadow.camera,{left:-SH-2,right:SH+2,top:SH,bottom:-SH,far:90});sc.add(hemi,sun);

 const mats={},M=c=>mats[c]||(mats[c]=new T.MeshLambertMaterial({color:c}));
 const geos={},G=(k,f)=>geos[k]||(geos[k]=f());
 const add=(p,geo,mat,x=0,y=0,z=0,o={})=>{const m=new T.Mesh(geo,typeof mat==='string'?M(mat):mat);m.position.set(x,y,z);m.castShadow=o.cast!==false;m.receiveShadow=true;if(o.rx)m.rotation.x=o.rx;if(o.ry)m.rotation.y=o.ry;if(o.rz)m.rotation.z=o.rz;p.add(m);return m};
 const box=(p,w,h,d,c,x,y,z,o)=>add(p,G(`b${w},${h},${d}`,()=>new T.BoxGeometry(w,h,d)),c,x,y,z,o);
 const cyl=(p,a,b,h,c,x,y,z,o)=>add(p,G(`c${a},${b},${h}`,()=>new T.CylinderGeometry(a,b,h,20)),c,x,y,z,o);
 const ball=(p,q,c,x,y,z,o)=>add(p,G(`s${q}`,()=>new T.SphereGeometry(q,20,14)),c,x,y,z,o);
 const cap=(p,q,l,c,x,y,z,o)=>add(p,G(`k${q},${l}`,()=>new T.CapsuleGeometry(q,l,6,14)),c,x,y,z,o);
 const slab=(p,w,h,d,q,c,x,y,z,o)=>add(p,G(`r${w},${h},${d},${q}`,()=>{const s=new T.Shape(),a=w/2,b=d/2;s.moveTo(-a+q,-b);s.lineTo(a-q,-b);s.quadraticCurveTo(a,-b,a,-b+q);s.lineTo(a,b-q);s.quadraticCurveTo(a,b,a-q,b);s.lineTo(-a+q,b);s.quadraticCurveTo(-a,b,-a,b-q);s.lineTo(-a,-b+q);s.quadraticCurveTo(-a,-b,-a+q,-b);
  const g=new T.ExtrudeGeometry(s,{depth:h,bevelEnabled:false,curveSegments:6});g.rotateX(-Math.PI/2);return g}),c,x,y,z,o);
 const tex=(w,h,draw)=>{const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');draw(g,w,h);const t=new T.CanvasTexture(c);t.colorSpace=T.SRGBColorSpace;t.anisotropy=8;t.redraw=()=>{draw(g,w,h);t.needsUpdate=true};return t};
 const flat=t=>new T.MeshBasicMaterial({map:t});
 let night=false;

 const crowd=data.team.filter(t=>!FIXED[t.id]).sort((a,b)=>(ORDER.indexOf(a.id)+1||99)-(ORDER.indexOf(b.id)+1||99));
 const rows=Math.max(2,Math.ceil(crowd.length/5)),seat=t=>FIXED[t.id]||(i=>[-8+i%5*4,-2.3+4.5*(i/5|0)])(crowd.indexOf(t));
 const LZ=-2.1+4.5*rows,gRows=Math.max(1,Math.ceil(data.games.length/4)),Z1=LZ+2.1+(gRows-1)*3.4,ZL=Z1+9,ZC=(Z1-9)/2;
 const off=new T.Group(),back=new T.Group(),left=new T.Group();sc.add(off);off.add(back,left);
 // floor
 slab(off,25,.5,ZL+1,.6,'#8a5a34',0,-.56,ZC,{cast:false});
 const wood=tex(1024,768,(g,w,h)=>{const c=['#e8bd86','#e2b57c','#edc592','#dfb077'];for(let y=0,i=0;y<h;y+=32,i++)for(let x=-(i*97%200);x<w;x+=200){g.fillStyle=c[(i*7+x*3+900)%4|0]||c[0];g.fillRect(x,y,199,31)}});
 wood.wrapT=T.RepeatWrapping;wood.repeat.set(1,ZL/18);add(off,new T.PlaneGeometry(24,ZL),new T.MeshLambertMaterial({map:wood}),0,-.04,ZC,{rx:-Math.PI/2,cast:false});
 for(let i=0;i<rows;i++)slab(off,19.5,.04,3.6,.5,['#2f8f9d','#e8674a','#7c5cbf','#6b8e23'][i%4],0,-.03,-1.7+4.5*i,{cast:false});
 slab(off,8,.04,3.2,.5,'#3f6fb5',0,-.03,-5.7,{cast:false});
 // walls
 box(back,24.3,5.6,.3,'#fdf3e0',0,2.75,-9.1);box(back,24.3,1,.06,'#2f7fa8',0,.5,-8.93,{cast:false});
 box(left,.3,5.6,ZL+.3,'#f7e6c8',-12.1,2.75,ZC);box(left,.06,1,ZL,'#2f7fa8',-11.93,.5,ZC,{cast:false});
 // view from the windows: the game's own towers on the hills
 const view=tex(512,320,(g,w,h)=>{const s=g.createLinearGradient(0,0,0,h);s.addColorStop(0,night?'#141a4a':'#58b9e8');s.addColorStop(1,night?'#5a4a9a':'#d8f3f4');g.fillStyle=s;g.fillRect(0,0,w,h);
  g.fillStyle=night?'#ffe9a8':'#fff6c8';g.beginPath();g.arc(410,70,30,0,7);g.fill();
  if(night){g.fillStyle='#fff';for(let i=0;i<40;i++)g.fillRect(i*83%w,i*47%180,2,2)}
  const hill=(c,y,a)=>{g.fillStyle=c;g.beginPath();g.moveTo(0,h);for(let x=0;x<=w;x+=8)g.lineTo(x,y+Math.sin(x/a)*18);g.lineTo(w,h);g.fill()};
  hill(night?'#2f3f7a':'#9ad3a0',215,70);
  const tower=(x,y,k,c)=>{g.fillStyle=c;g.fillRect(x-16*k,y-70*k,32*k,80*k);for(let i=-1;i<2;i++)g.fillRect(x+i*15*k-6*k,y-84*k,12*k,16*k);g.fillStyle=night?'#ffd766':'#3b3b4a';g.fillRect(x-4*k,y-50*k,8*k,16*k)};
  tower(110,240,1.1,'#3f7fd6');tower(300,232,.9,'#d9503f');hill(night?'#22305f':'#5fb56e',262,48);tower(215,285,.8,'#9aa0a8')});
 const vm=flat(view);
 const win=(p,w,h,x,y,z,ry)=>{const g=new T.Group();g.position.set(x,y,z);g.rotation.y=ry||0;p.add(g);box(g,w+.3,h+.3,.12,'#fff',0,0,0,{cast:false});add(g,new T.PlaneGeometry(w,h),vm,0,0,.08,{cast:false});box(g,.09,h,.06,'#fff',0,0,.1,{cast:false});box(g,w+.5,.12,.4,'#fff',0,-h/2-.15,.15)};
 win(back,3.6,2.1,-9.2,3.8,-8.9);win(back,4.2,2.4,8.6,3.6,-8.9);for(let z=-1.6;z<Z1-3;z+=6.2)win(left,4.6,2.6,-11.9,3.1,z,Math.PI/2);
 // wall board with the real numbers
 const F=(g,s,w=900)=>g.font=`${w} ${s}px Nunito,sans-serif`;
 const wrap=(g,t,x,y,w,lh,n)=>{let l='';const L=[];for(const q of t.split(' ')){if(g.measureText(l+q).width>w&&l){L.push(l);l=''}l+=q+' '}L.push(l);L.slice(0,n).forEach((s,i)=>g.fillText(i===n-1&&L.length>n?s.trim()+'…':s,x,y+i*lh))};
 const boardT=tex(1400,560,(g,w,h)=>{g.fillStyle='#fff';g.fillRect(0,0,w,h);g.fillStyle='#1e2a33';F(g,54);g.fillText('İşlərin sırası, '+when(),36,70);
  const q8=data.order.slice(0,8),cw=(w-72)/4;
  q8.forEach((o,i)=>{const x=36+i%4*cw,y=105+(i>>2)*222,W=cw-18;g.save();g.beginPath();g.rect(x,y,W,205);g.clip();g.fillStyle='#fff3cf';g.fillRect(x,y,W,205);g.fillStyle=game(o.game)?.color||'#888';g.fillRect(x,y,W,44);g.fillStyle='#fff';F(g,26);g.fillText(`${i+1}. ${o.id}`,x+12,y+32);g.fillStyle='#1e2a33';F(g,23,700);wrap(g,o.t,x+12,y+78,W-24,28,4);g.restore()})});
 const bg=new T.Group();back.add(bg);box(bg,8.3,3.5,.14,'#6b4526',0,3.6,-8.88);const boardMesh=add(bg,new T.PlaneGeometry(8,3.2),flat(boardT),0,3.6,-8.79,{cast:false});boardMesh.userData.id='board';
 // props
 const plant=(x,z,k=1)=>{const g=new T.Group();g.position.set(x,0,z);g.scale.setScalar(k);off.add(g);cyl(g,.38,.28,.6,'#fff',0,.3,0);for(let i=0;i<7;i++){const a=i*.9,l=add(g,G('leaf',()=>{const q=new T.SphereGeometry(.5,10,8);q.scale(.32,1,.12);q.translate(0,.5,0);return q}),i%2?'#2f9e5c':'#3fb56e',0,.55,0);l.rotation.set(.45+i%3*.15,a,0,'YXZ');l.scale.setScalar(1+i%3*.25)}};
 plant(-11.1,Z1-1,1.5);plant(11.2,Z1-1,1.5);plant(4.9,-8.2,1.2);plant(-5.6,-8.3,1.1);plant(-11.1,1.6,1.1);
 // kitchen
 box(off,4.4,1.05,1,'#2f7fa8',-9.4,.52,-8.35);box(off,4.6,.1,1.1,'#fff',-9.4,1.1,-8.35);
 box(off,.8,.95,.6,'#c23a34',-9.5,1.62,-8.45);box(off,.5,.1,.5,'#333',-9.5,1.25,-8.2);cyl(off,.14,.11,.22,'#fff',-9.5,1.4,-8.15);
 [-10.8,-10.45,-8.3].forEach((x,i)=>cyl(off,.13,.1,.22,['#ffc94a','#e8674a','#3f6fb5'][i],x,1.26,-8.2));ball(off,.16,'#e8674a',-7.8,1.28,-8.3);ball(off,.16,'#ffb52e',-7.55,1.28,-8.15);
 // glass office of the stakeholder
 const glass=new T.MeshLambertMaterial({color:'#bfeaf5',transparent:true,opacity:.28,depthWrite:false});
 add(off,new T.BoxGeometry(.08,2.6,4.4),glass,5.6,1.3,-6.8,{cast:false});add(off,new T.BoxGeometry(4,2.6,.08),glass,10,1.3,-4.6,{cast:false});
 for(const[x,z]of[[5.6,-4.6],[8,-4.6]])box(off,.12,2.7,.12,'#fff',x,1.35,z);box(off,.12,.12,4.4,'#fff',5.6,2.65,-6.8);box(off,6.4,.12,.12,'#fff',8.8,2.65,-4.6);slab(off,5.6,.04,3.7,.4,'#7c5cbf',8.8,-.03,-6.8,{cast:false});
 // lounge
 const sofa=(x,z,ry,c)=>{const g=new T.Group();g.position.set(x,0,z);g.rotation.y=ry;off.add(g);slab(g,3,.45,1.2,.2,c,0,.12,0);slab(g,3,.95,.35,.15,c,0,.15,-.5);for(const s of[-1,1])slab(g,.35,.7,1.2,.12,c,s*1.45,.12,0);slab(g,.6,.5,.2,.08,'#ffc94a',-.8,.57,-.2)};
 slab(off,6,.04,3.2,.6,'#fdf3e0',-7.4,-.03,LZ,{cast:false});sofa(-9.3,LZ,Math.PI/2,'#7c5cbf');sofa(-5.5,LZ,-Math.PI/2,'#d4536b');cyl(off,.7,.7,.1,'#fff',-7.4,.55,LZ);cyl(off,.1,.3,.5,'#8a5a34',-7.4,.27,LZ);
 // one table per game, with a model of that game on it
 const castle=(p,x,y,z,k,c)=>{const g=new T.Group();g.position.set(x,y,z);g.scale.setScalar(k);p.add(g);cyl(g,.3,.36,.8,c,0,.4,0);cyl(g,.4,.34,.18,c,0,.87,0);for(let i=0;i<6;i++)box(g,.14,.16,.12,c,Math.cos(i*1.047)*.33,1.03,Math.sin(i*1.047)*.33,{ry:-i*1.047});box(g,.14,.24,.1,'#26303a',0,.3,.33);return g};
 const animal=(p,x,z,k,c,kind)=>{const g=new T.Group();g.position.set(x,1.12,z);g.scale.setScalar(k);p.add(g);const e=(px,py,pz)=>{for(const s of[-1,1])ball(g,.04,'#1c1c22',px+s*.1,py,pz)};
  if(kind==='duck'){ball(g,.3,c,0,.3,0).scale.set(1,.8,1.25);ball(g,.2,c,0,.68,.18);box(g,.16,.06,.18,'#f08a24',0,.64,.42);e(0,.72,.36);return}
  cap(g,.27,.3,c,0,.55,0,{rx:Math.PI/2});for(const a of[-.16,.16])for(const b of[-.22,.22])cyl(g,.07,.07,.35,c,a,.17,b);ball(g,.24,c,0,.82,.42);ball(g,.13,'#ffc9b8',0,.74,.6);e(0,.88,.62);
  for(const s of[-1,1])kind==='cow'?(ball(g,.08,'#7a4a2a',s*.26,.86,.38),cyl(g,.02,.05,.16,'#f3e6c8',s*.12,1.08,.4)):ball(g,.1,'#f0a0b0',s*.17,1.03,.4);if(kind==='cow'){ball(g,.14,'#3a2a20',.17,.66,-.05);ball(g,.12,'#3a2a20',-.18,.6,-.25)}};
 const MODEL={castle(g){castle(g,-.5,1.1,.2,.6,'#3f7fd6');castle(g,.5,1.1,-.25,.6,'#d9503f');castle(g,0,1.1,-.45,.42,'#aab0b8')},
  animals(g){animal(g,-.45,-.15,.75,'#fffaf0','cow');animal(g,.4,-.3,.6,'#f4a6b4','pig');animal(g,.25,.4,.55,'#ffcf3f','duck')},
  cube(g,c){box(g,.6,.6,.6,c,0,1.42,0,{ry:.6});ball(g,.18,'#fff',0,1.88,0)}};
 const tables={};
 data.games.forEach((m,i)=>{const n=Math.min(4,data.games.length-(i>>2)*4),gap=Math.min(5,13/n),g=new T.Group(),x=3.7+(i%4-(n-1)/2)*gap,z=LZ+(i>>2)*3.4;g.position.set(x,0,z);off.add(g);
  slab(g,Math.min(gap-.3,4.4),.04,3.2,.5,m.color,0,-.03,0,{cast:false});cyl(g,1.25,1.25,.12,'#fff',0,1,0);cyl(g,.2,.7,.95,m.color,0,.48,0);slab(g,1.7,.06,1.5,.3,'#5fb56e',0,1.06,0);(MODEL[m.model]||MODEL.cube)(g,m.color);
  for(const a of n<4?[.5,2.6]:[]){cyl(g,.38,.38,.12,'#ffc94a',Math.cos(a)*1.75,.62,Math.sin(a)*1.1);cyl(g,.06,.22,.58,'#555',Math.cos(a)*1.75,.29,Math.sin(a)*1.1)}
  tables['game:'+m.id]={x,z}});

 /* desks */
 const prop={
  'devils-advocate'(g){cyl(g,.03,.03,.8,'#c9962e',.8,1.45,0);cyl(g,.18,.22,.06,'#c9962e',.8,1.07,0);box(g,.8,.04,.04,'#c9962e',.8,1.82,0,{rz:.16});for(const s of[-1,1]){cyl(g,.17,.1,.07,'#e8b84a',.8+s*.38,1.5+s*.06,0);cyl(g,.008,.008,.28,'#8a5a34',.8+s*.38,1.67+s*.06,0)}},
  producer(g){box(g,.55,.75,.06,'#8a5a34',.85,1.4,.1,{rx:-.2});box(g,.45,.6,.04,'#fff',.85,1.41,.14,{rx:-.2,cast:false})},
  'game-designer'(g){for(const[x,z,c]of[[.7,.1,'#fff'],[1,.25,'#e8674a']])box(g,.22,.22,.22,c,x,1.16,z,{ry:x});for(let i=0;i<3;i++)box(g,.2,.02,.3,['#ffc94a','#8fd6e8','#ffb39c'][i],.6+i*.2,1.07+i*.01,-.25,{ry:i*.3})},
  'level-designer'(g){slab(g,.8,.05,.7,.1,'#5fb56e',.8,1.05,0);castle(g,.6,1.1,.1,.28,'#3f7fd6');castle(g,1.05,1.1,-.15,.28,'#d9503f');box(g,.4,.03,.08,'#edc592',.82,1.12,0,{ry:.5})},
  'gameplay-engineer'(g){castle(g,.85,1.05,0,.6,'#2f9e5c');ball(g,.09,'#333',.5,1.13,.25)},
  'ai-engineer'(g){box(g,.4,.35,.3,'#cfd6dc',.85,1.3,0);box(g,.34,.26,.26,'#cfd6dc',.85,1.63,0);for(const s of[-1,1])ball(g,.045,'#c9453d',.85+s*.08,1.65,.13);cyl(g,.015,.015,.2,'#555',.85,1.85,0);ball(g,.05,'#ffc94a',.85,1.96,0)},
  'frontend-engineer'(g){box(g,.5,.75,.05,'#26303a',.8,1.42,0,{rx:-.2});box(g,.42,.64,.02,'#ffb39c',.8,1.43,.035,{rx:-.2,cast:false});box(g,.3,.1,.02,'#fff',.8,1.3,.075,{rx:-.2,cast:false})},
  'qa-engineer'(g){add(g,G('ring',()=>new T.TorusGeometry(.2,.04,8,24)),'#26303a',.85,1.45,0);cyl(g,.035,.035,.35,'#8a5a34',.85,1.2,0);ball(g,.12,'#d9503f',.55,1.1,.2);ball(g,.06,'#222',.55,1.12,.32)},
  'tech-artist'(g){for(const s of[-1,1])cyl(g,.03,.03,1,'#8a5a34',.85+s*.22,1.5,0,{rz:-s*.12});box(g,.75,.55,.04,'#fff',.85,1.6,.05,{rx:-.1});ball(g,.1,'#d4536b',.7,1.62,.05);ball(g,.08,'#3f7fd6',.95,1.7,.05);ball(g,.09,'#ffc94a',.98,1.5,.07)},
  'mobile-engineer'(g){[['#26303a',.6],['#fff',.88],['#3f6fb5',1.13]].forEach(([c,x],i)=>{box(g,.22,.44,.05,c,x,1.27,0,{rx:-.25});box(g,.17,.34,.02,'#8fd6e8',x,1.28,.03,{rx:-.25,cast:false})})},
  publisher(g){box(g,.55,.4,.45,'#d9a066',.85,1.25,0);box(g,.12,.41,.46,'#fff',.85,1.25,0);box(g,.35,.28,.3,'#d9a066',.85,1.59,0,{ry:.3})},
  'monetization-designer'(g){[[.6,4],[.85,7],[1.1,3]].forEach(([x,n])=>{for(let i=0;i<n;i++)cyl(g,.12,.12,.05,i%2?'#ffc02e':'#e09a12',x,1.08+i*.055,.1)});add(g,G('gem',()=>new T.OctahedronGeometry(.17)),'#b06be0',1.05,1.25,-.25)},
  stakeholder(g){box(g,.24,.46,.05,'#26303a',.7,1.28,0,{rx:-.25});box(g,.2,.38,.02,'#ffc94a',.7,1.29,.03,{rx:-.25,cast:false});cyl(g,.12,.09,.2,'#fff',1.05,1.15,.1)}};
 const people={},hits=[boardMesh];
 function desk(t,x,z){
  const g=new T.Group();g.position.set(x,0,z+1.05);off.add(g);
  slab(g,2.8,.09,1.15,.14,t.you?'#8a5a34':'#fff8ea',0,.95,0);for(const a of[-1.2,1.2])for(const b of[-.42,.42])cyl(g,.05,.05,.95,'#8a5a34',a,.47,b);
  box(g,2.3,.55,.05,t.color,0,.66,.46);
  const on=busy(t)||t.you;
  box(g,1.05,.68,.07,'#26303a',-.42,1.52,.3);box(g,.95,.58,.02,t.color,-.42,1.52,.345,{cast:false});box(g,.1,.3,.08,'#26303a',-.42,1.15,.3);box(g,.45,.04,.3,'#26303a',-.42,1.06,.3);
  const s=tex(256,160,(c,w,h)=>{c.fillStyle=on?'#18263a':'#2c3440';c.fillRect(0,0,w,h);if(on)for(let i=0;i<9;i++){c.fillStyle=[t.color,'#8fd6e8','#ffd45e','#fff'][i%4];c.fillRect(14+i*13%40,12+i*16,50+i*53%130,7)}});
  add(g,new T.PlaneGeometry(.95,.58),flat(s),-.42,1.52,.262,{ry:Math.PI,cast:false});
  box(g,.75,.04,.25,'#dfe4e8',-.1,1.06,-.28);(prop[t.id]||(q=>{for(let i=0;i<4;i++)box(q,.5,.08,.36,['#ffc94a','#2f8f9d','#e8674a','#7c5cbf'][i],.85,1.09+i*.08,0,{ry:i*.2})}))(g);
  const ch=new T.Group();ch.position.set(x,0,z);off.add(ch);slab(ch,.8,.12,.75,.2,t.color,0,.52,0);slab(ch,.75,.85,.12,.05,t.color,0,.75,-.42);cyl(ch,.06,.06,.45,'#555',0,.3,0);cyl(ch,.36,.4,.07,'#444',0,.08,0);
 }
 function human(t,x,z){
  const[skin,hair,style]=LOOK[t.id]||['#eebd95','#3a2a20','short'],g=new T.Group();g.position.set(x,0,z);off.add(g);
  const b=new T.Group();g.add(b);cap(b,.29,.36,t.color,0,.42,0);
  const h=new T.Group();h.position.y=1.12;b.add(h);ball(h,.36,skin,0,0,0);
  const eyes=new T.Group();h.add(eyes);for(const s of[-1,1])ball(eyes,.045,'#1c1c22',s*.13,.03,.33,{cast:false});
  add(h,G('smile',()=>new T.TorusGeometry(.09,.018,6,12,Math.PI)),'#8a3a2a',0,-.09,.325,{rz:Math.PI,cast:false});
  add(h,G('hair',()=>new T.SphereGeometry(.4,20,12,0,Math.PI*2,0,Math.PI*.52)),style==='cap'?t.color:hair,0,.04,-.05,{rx:-.32});
  if(style==='bun')ball(h,.18,hair,0,.4,-.18);
  if(style==='horns')for(const s of[-1,1])add(h,G('horn',()=>new T.ConeGeometry(.075,.24,12)),'#d92b35',s*.2,.42,.1,{rz:-s*.35});
  if(style==='long'){cap(h,.3,.32,hair,0,-.12,-.17)}
  if(style==='cap')slab(h,.5,.05,.35,.12,t.color,0,.16,.38);
  if(style==='phones'){add(h,G('band',()=>new T.TorusGeometry(.41,.04,8,20,Math.PI)),'#26303a',0,.02,0);for(const s of[-1,1])cyl(h,.12,.12,.1,'#e8674a',s*.4,0,0,{rz:Math.PI/2})}
  const limb=(px,py,len,q,c,end)=>{const p=new T.Group();p.position.set(px,py,0);b.add(p);cap(p,q,len,c,0,-len/2,0);if(end)ball(p,q*1.15,end,0,-len-.05,0);return p};
  const aL=limb(-.34,.66,.42,.095,t.color,skin),aR=limb(.34,.66,.42,.095,t.color,skin);
  const leg=s=>{const p=limb(s*.15,.1,.28,.115,'#33475b');const k=new T.Group();k.position.y=-.33;p.add(k);cap(k,.105,.24,'#33475b',0,-.12,0);slab(k,.2,.12,.34,.08,'#fff',0,-.36,.06);p.knee=k;return p};
  const lL=leg(-1),lR=leg(1);
  const mug=cyl(aR,.09,.075,.17,'#fff',0,-.55,.1);mug.visible=false;
  const hit=new T.Mesh(G('hit',()=>new T.BoxGeometry(2.8,2.6,2.4)),new T.MeshBasicMaterial({visible:false}));hit.position.set(x,1.3,z+.7);hit.userData.id=t.id;off.add(hit);hits.push(hit);
  return{t,g,b,h,eyes,aL,aR,lL,lR,mug,x,z,on:busy(t),walk:null,k:hits.length};
 }
 for(const t of data.team){const s=seat(t);desk(t,...s);people[t.id]=human(t,...s)}
 const ring=add(sc,new T.RingGeometry(1.75,1.95,48),new T.MeshBasicMaterial({color:'#fff',transparent:true,opacity:.95}),0,.05,0,{rx:-Math.PI/2,cast:false});ring.visible=false;

 for(const id in tables){const q=tables[id],m=new T.Mesh(G('ghit',()=>new T.BoxGeometry(2.6,2.4,2.6)),new T.MeshBasicMaterial({visible:false}));m.position.set(q.x,1.2,q.z);m.userData.id=id;off.add(m);hits.push(m)}

 /* poses */
 const sit=p=>{p.b.position.y=.62;for(const l of[p.lL,p.lR]){l.rotation.x=-1.5;l.knee.rotation.x=1.5}};
 function pose(p,s){
  const q=p.k*1.7;
  p.eyes.scale.y=(s+q)%4.3<.13?.1:1;
  if(p.walk){walkStep(p,s);return}
  sit(p);p.g.position.set(p.x,0,p.z);p.g.rotation.y=0;p.mug.visible=false;
  if(p.on){p.b.rotation.x=.08;p.aL.rotation.x=-1.05+Math.sin(s*13+q)*.09;p.aR.rotation.x=-1.05+Math.sin(s*11+q+2)*.09;p.h.rotation.set(.12+Math.sin(s*1.3+q)*.03,Math.sin(s*.7+q)*.12,0)}
  else{p.b.rotation.x=-.07;p.aL.rotation.x=-.85;const sip=Math.max(0,Math.sin(s*.5+q)-.75)*4;p.aR.rotation.x=-.85-sip*.95;p.mug.visible=true;p.mug.rotation.x=.85+sip*.5;p.h.rotation.set(Math.sin(s*.6+q)*.05,Math.sin(s*.35+q)*.45,Math.sin(s*.4+q)*.05)}
 }
 // Waiting workers take turns going for coffee.
 let next=5,turn=0;
 function startWalk(s){const idle=Object.values(people).filter(p=>!p.on&&!p.t.you&&p.t.id!==sel);if(!idle.length)return;const p=idle[turn++%idle.length],a=p.z-1;
  const pts=[[p.x,p.z],[p.x,a],[-10.4,a],[-10.4,-7],[-9.5,-7.3]];let d=0;const legs=pts.slice(1).map((e,i)=>{const f=pts[i],l=Math.hypot(e[0]-f[0],e[1]-f[1]);d+=l;return{f,e,l}});p.walk={s,legs,d,v:2.1,stay:5}}
 function walkStep(p,s){const w=p.walk,go=w.d/w.v,e=s-w.s;let u,dir=1,moving=true;
  if(e<go)u=e*w.v;else if(e<go+w.stay){u=w.d;moving=false}else{u=w.d-(e-go-w.stay)*w.v;dir=-1;if(u<=0){p.walk=null;next=s+4;return}}
  let i=0,k=u;while(i<w.legs.length-1&&k>w.legs[i].l)k-=w.legs[i++].l;const L=w.legs[i],f=Math.min(1,k/L.l);
  p.g.position.set(L.f[0]+(L.e[0]-L.f[0])*f,0,L.f[1]+(L.e[1]-L.f[1])*f);
  const want=moving?Math.atan2((L.e[0]-L.f[0])*dir,(L.e[1]-L.f[1])*dir):Math.PI;let da=want-p.g.rotation.y;da=Math.atan2(Math.sin(da),Math.cos(da));p.g.rotation.y+=da*.15;
  const c=moving?Math.sin(s*9)*.55:0;p.b.position.y=.73+(moving?Math.abs(Math.cos(s*9))*.04:0);p.b.rotation.x=0;p.h.rotation.set(0,0,0);
  p.lL.rotation.x=c;p.lR.rotation.x=-c;p.lL.knee.rotation.x=Math.max(0,-c);p.lR.knee.rotation.x=Math.max(0,c);
  p.mug.visible=dir<0;p.aL.rotation.x=-c*.8;p.aR.rotation.x=dir<0?-1.1:moving?c*.8:-1.2;p.mug.rotation.x=1.1}

 /* camera */
 const now={x:0,y:1,z:0,r:40,th:.6,ph:1,ox:0,oy:0},to={...now};let W=1,H=1;
 const place=c=>{cam.position.set(c.x+c.r*Math.sin(c.ph)*Math.sin(c.th),c.y+c.r*Math.cos(c.ph),c.z+c.r*Math.sin(c.ph)*Math.cos(c.th));cam.lookAt(c.x,c.y,c.z);cam.updateMatrixWorld()};
 const small=()=>innerWidth<=640;
 function insets(){const o=!panel.hidden;to.ox=o&&!small()?188:0;to.oy=o&&small()?innerHeight*.25:small()?-10:-6}
 function overview(){insets();Object.assign(to,{x:0,y:1.2,z:ZC,th:W/H<.8?.95:.5,ph:W/H<.8?.8:.95});
  const c={...to},pts=[];for(const x of[-12.3,12.3])for(const z of[-9.2,Z1+.3])for(const y of[-.5,z<0||x<0?5.6:0])pts.push(V(x,y,z));
  cam.clearViewOffset();cam.aspect=W/H;cam.updateProjectionMatrix();const top=small()?.66:.8;
  for(c.r=18;c.r<160;c.r+=.5){place(c);if(pts.every(p=>{const q=p.clone().project(cam);return Math.abs(q.x)<.97&&q.y<top&&q.y>-.8}))break}to.r=c.r}
 function focus(id){ring.visible=false;insets();
  if(!id)return overview();
  if(id==='board')return Object.assign(to,{x:0,y:3.2,z:-8,r:W/H<.8?24:17,th:0,ph:1.35});
  const p=people[id]||tables[id];Object.assign(to,{x:p.x,y:1.2,z:p.z+.6,r:small()?11.5:10,th:.42,ph:1.1});ring.visible=true;ring.position.set(p.x,.05,p.z+.6)}
 function size(){W=stage.clientWidth||1;H=stage.clientHeight||1;r.setSize(W,H);focus(sel)}
 const ro=new ResizeObserver(size);
 /* input */
 const ptr=new Map();let moved=0,gap=0;
 const zoom=k=>to.r=Math.min(140,Math.max(6,to.r*k));
 const pan=(dx,dy)=>{const k=to.r/H*.6;to.x-=(dx*Math.cos(to.th)+dy*Math.sin(to.th))*k;to.z-=(-dx*Math.sin(to.th)+dy*Math.cos(to.th))*k;to.x=Math.max(-12,Math.min(12,to.x));to.z=Math.max(-9,Math.min(Z1,to.z))};
 stage.addEventListener('pointerdown',e=>{stage.setPointerCapture(e.pointerId);ptr.set(e.pointerId,[e.clientX,e.clientY]);if(ptr.size===1)moved=0;gap=0});
 stage.addEventListener('pointermove',e=>{const o=ptr.get(e.pointerId);if(!o)return;const dx=e.clientX-o[0],dy=e.clientY-o[1];ptr.set(e.pointerId,[e.clientX,e.clientY]);moved+=Math.abs(dx)+Math.abs(dy);if(moved<6)return;
  if(ptr.size===2){const[a,b]=[...ptr.values()],d=Math.hypot(a[0]-b[0],a[1]-b[1]);if(gap)zoom(gap/d);gap=d;pan(dx/2,dy/2)}
  else if(e.buttons&2||e.shiftKey)pan(dx,dy);else{to.th-=dx*.006;to.ph=Math.max(.15,Math.min(1.45,to.ph-dy*.005))}});
 const up=e=>{if(!ptr.delete(e.pointerId))return;gap=0;if(e.type==='pointerup'&&moved<6&&!ptr.size&&e.button===0){const id=at(e);if(id)pick(id)}if(ptr.size)moved=99};
 stage.addEventListener('pointerup',up);stage.addEventListener('pointercancel',up);stage.addEventListener('contextmenu',e=>e.preventDefault());
 stage.addEventListener('wheel',e=>{e.preventDefault();zoom(Math.exp(Math.max(-80,Math.min(80,e.deltaY))*.002))},{passive:false});
 const ray=new T.Raycaster(),at=e=>{ray.setFromCamera(new T.Vector2(e.clientX/W*2-1,1-e.clientY/H*2),cam);return ray.intersectObjects(hits.filter(h=>h!==boardMesh||back.visible))[0]?.object.userData.id};
 /* name tags */
 const tags=data.team.map(t=>{const b=el('button',{className:'tag',tabIndex:-1,onclick:()=>pick(t.id)},el('i',{className:mark(t)}),short(t));$('tags').append(b);return{b,p:people[t.id],w:0,h:0}});
 for(const m of data.games){const id='game:'+m.id,b=el('button',{className:'tag game',tabIndex:-1,textContent:m.name,onclick:()=>pick(id)});b.style.background=`color-mix(in srgb,${m.color},#000 28%)`;$('tags').append(b);tags.unshift({b,p:{t:{id},g:{position:V(tables[id].x,0,tables[id].z)},b:{position:{y:.75}}},w:0,h:0})}
 const v=V(0,0,0);let sinceTags=9;
 function drawTags(dt){sinceTags+=dt;const check=sinceTags>.25;if(check)sinceTags=0;const used=[];
  if(check){const hr=document.querySelector('header').getBoundingClientRect();used.push([hr.left,hr.top,Math.min(hr.right,hr.left+260),hr.bottom])}
  const list=check?[...tags].sort((a,b)=>(b.p.t.id===sel)-(a.p.t.id===sel)):tags;
  for(const g of list){if(!g.w){g.w=g.b.offsetWidth;g.h=g.b.offsetHeight}v.copy(g.p.g.position);v.y=g.p.b.position.y+1.7;v.project(cam);const x=(v.x+1)/2*W-g.w/2,y=(1-v.y)/2*H-g.h;g.b.style.transform=`translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
   if(check){const q=[x,y,x+g.w,y+g.h],bad=v.z>1||used.some(u=>q[0]<u[2]&&q[2]>u[0]&&q[1]<u[3]&&q[3]>u[1]);g.b.style.visibility=bad?'hidden':'';g.b.classList.toggle('sel',g.p.t.id===sel);if(!bad)used.push(q)}}}
 /* day and night follow the viewer's theme */
 const dark=matchMedia('(prefers-color-scheme:dark)');
 function theme(){const d=document.documentElement.dataset.theme;night=d?d==='dark':dark.matches;hemi.color.set(night?'#aab4ff':'#ffffff');hemi.groundColor.set(night?'#6a5a8a':'#e0b070');hemi.intensity=night?1.5:1.9;sun.color.set(night?'#ffd9a0':'#fff4dc');sun.intensity=night?1.5:2.4;view.redraw()}
 dark.addEventListener('change',theme);const mo=new MutationObserver(theme);mo.observe(document.documentElement,{attributeFilter:['data-theme']});theme();
 document.fonts?.load('900 40px Nunito','Əş').then(()=>{boardT.redraw();tags.forEach(t=>t.w=0)}).catch(()=>{});

 let last=0,clock=0;
 function frame(ms){requestAnimationFrame(frame);const dt=Math.min(.05,(ms-last)/1000||0);last=ms;
  const still=calm.matches;if(!still)clock+=dt;
  const k=still?1:1-Math.exp(-dt*5);for(const n in now)now[n]+=(to[n]-now[n])*k;
  cam.aspect=W/H;cam.setViewOffset(W,H,now.ox,now.oy,W,H);cam.updateProjectionMatrix();place(now);
  back.visible=cam.position.z>-8.9;left.visible=cam.position.x>-11.9;
  if(!still&&clock>next&&!Object.values(people).some(p=>p.walk)){startWalk(clock);next=1e9}
  for(const i in people)pose(people[i],clock);
  drawTags(dt);r.render(sc,cam)}
 size();Object.assign(now,to,{r:to.r*1.25,th:to.th+.5});ro.observe(stage);requestAnimationFrame(frame);
 return{focus};
}

/* ---------- start ---------- */
addEventListener('keydown',e=>{if(!data)return;if(e.key==='Escape')pick(null);
 if((e.key==='ArrowRight'||e.key==='ArrowLeft')&&!e.altKey&&!e.metaKey){const a=data.team,i=a.findIndex(t=>t.id===sel),d=e.key==='ArrowRight'?1:-1;pick(a[i<0?0:(i+d+a.length)%a.length].id)}});
$('home').onclick=()=>pick(null);$('board').onclick=()=>pick('board');
try{
 data=JSON.parse($('data').textContent);latest=Math.max(...data.team.map(lastDay));
 tasks=data.games.flatMap(g=>g.backlog.flatMap(b=>b.items));
 $('sub').textContent=`${data.team.filter(t=>!t.you).length} agent, ${data.games.length} oyun, ${when()} vəziyyəti`;
 $('acts').append(...data.games.map(g=>el('button',{className:'b',onclick:()=>pick('game:'+g.id)},swatch(g),g.name)));
 $('team').replaceChildren(...data.team.map(t=>{const b=el('button',{className:'chip',onclick:()=>pick(t.id)},el('i',{className:mark(t)}),short(t));b.dataset.id=t.id;b.ariaPressed='false';return b}));
 $('msg').textContent='';
 try{scene3=build()}catch(e){console.error(e);$('msg').textContent='Bu brauzerdə 3D açılmır. Komandanı aşağıdakı siyahıdan aça bilərsən.'}
}catch(e){console.error(e);$('msg').textContent='Komanda məlumatı oxunmadı.'}
}
