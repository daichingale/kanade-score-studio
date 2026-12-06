/* Stroke Lab battery visualizer. Three.js r147 copied from jinkei; 
   strike envelope reused from jinkei's strike.js (stroke-motion.js).
   Models are lightweight original geometry, not jinkei's full human assets. */
(function(root){'use strict';
const C=root.KanadeCore,P=root.KanadePercussion,Play=root.KanadePlayback,R=root.KanadeRenderer;
const sections=[
 {key:'snare',name:'マーチング・スネア',short:'SD',count:7,color:0xf2f3f7},
 {key:'tenor',name:'マーチング・テナー',short:'TD',count:3,color:0x5bafe8},
 {key:'bass',name:'マーチング・バスドラム',short:'BD',count:5,color:0x9c79d0},
 {key:'cymbal',name:'マーチング・シンバル',short:'CY',count:2,color:0xe6be65}
];
const palette=[0xf6c95d,0x9e7cd4,0x68b8e1,0x73c7a8,0xf0a45d,0xd98cab,0x83c6d2];
function members(parts,counts){
 const out=[];
 for(const sec of sections){
  const part=parts.find(p=>C.soundName(p)===sec.name);if(!part)continue;
  const n=sec.key==='bass'?5:Math.max(0,Math.min(12,Number(counts[sec.key])||0));
  for(let i=0;i<n;i++)out.push({id:sec.short+String(sec.key==='bass'?5-i:i+1).padStart(2,'0'),section:sec.key,part:part.id,name:sec.name,bass:sec.key==='bass'?5-i:0,color:sec.key==='bass'?palette[i]:sec.key==='tenor'?palette[(i+2)%palette.length]:sec.color,index:i});
 }
 const gap=1.15;out.forEach((m,i)=>m.x=(i-(out.length-1)/2)*gap);return out;
}
function routeEvents(plan,list){
 const result=new Map(list.map(m=>[m.id,{R:[],L:[],attacks:[]}])),byPart=new Map(),rowCache=new Map();for(const m of list){if(!byPart.has(m.part))byPart.set(m.part,[]);byPart.get(m.part).push(m);}
 for(const event of plan.events){
  let rows=rowCache.get(event.instrument);if(!rows){rows=P.rows(event.instrument);rowCache.set(event.instrument,rows);}
  for(const [index,pitch] of event.pitches.entries()){
   const row=rows.findIndex(r=>r[0]===pitch.step&&r[1]===pitch.octave&&pitch.alter===0);
   if(row<0)continue;
   const hand=pitch.sticking?.toUpperCase()==='L'?'L':pitch.sticking?.toUpperCase()==='R'?'R':index%2?'L':'R';
   const weak=['r','l','k','rf','lf'].includes(pitch.sticking)||event.grace;
   for(const m of byPart.get(event.part)||[]){
    if((m.section==='bass'&&m.bass!==5-row))continue;
    const target=result.get(m.id),H=Math.min(1.2,(weak?.25:.8)*event.emphasis);
    const stroke={t:event.time,te:event.time,H,x:row,rim:0,buzz:0,row,hand};
    target.attacks.push(stroke);
    for(const h of m.section==='cymbal'?['R','L']:[hand])target[h].push(stroke);
   }
  }
 }
 for(const a of result.values())for(const hand of ['R','L'])a[hand].sort((a,b)=>a.t-b.t);
 return result;
}
// World axes: +Z forward, +X player's left. Bass heads face ±X.
function bassContact(depth,hand,lift=0){const sign=hand==='R'?-1:1;return [sign*(depth/2+.018+lift*.23),0,0];}
function gait(beat,hand,mode='mark'){const p=((beat+(hand==='R'?.5:0))%1+1)%1,a=2*Math.PI*p;return {z:mode==='mark'?0:Math.cos(a)*.21,y:Math.max(0,Math.sin(a))*(mode==='high'?.28:mode==='mark'?.10:.075),pitch:Math.sin(a)*.15};}
function cymbalPose(row,lift){const a=Math.max(0,Math.min(1,lift));return {gap:row===3?.028:row===0?.035:.035+.32*a,tilt:row===1?.38:.12*a};}
function drillPosition(m,sets,beat){const base={x:m.x,z:0,yaw:m.section==='bass'?Math.PI/2:0};if(!sets?.length)return base;let i=0;while(i+1<sets.length&&sets[i+1].beat<=beat)i++;const a=sets[i],b=sets[i+1],p=a.points?.[m.id]||base,q=b?.points?.[m.id]||p,u=b?Math.max(0,Math.min(1,(beat-a.beat)/(b.beat-a.beat))):0;return {x:p.x+(q.x-p.x)*u,z:p.z+(q.z-p.z)*u,yaw:base.yaw};}
function layout(H){const a=Math.round(H*.25),b=Math.round(H*.135),c=Math.round(H*.415);return [[0,a],[a,b],[a+b,c],[a+b+c,H-a-b-c]];}
function loadThree(){
 if(root.THREE)return Promise.resolve(root.THREE);
 return new Promise((resolve,reject)=>{const el=document.createElement('script');el.src='vendor/stroke-three.min.js';el.onload=()=>root.THREE?resolve(root.THREE):reject(Error('3Dライブラリが読み込めません'));el.onerror=()=>reject(Error('3Dライブラリの取得に失敗しました'));document.head.append(el);});
}
async function create(canvas){
 const T=await loadThree(),g=canvas.getContext('2d'),V=(x,y,z)=>new T.Vector3(x,y,z);
 const renderer=new T.WebGLRenderer({antialias:!(root.matchMedia?.('(pointer:coarse)').matches),alpha:false,preserveDrawingBuffer:false,powerPreference:'low-power'});renderer.setPixelRatio(1);
 const scene=new T.Scene();scene.background=new T.Color(0x172b35);
 scene.add(new T.HemisphereLight(0xffffff,0x475363,1.15));const sun=new T.DirectionalLight(0xffffff,1.5);sun.position.set(-5,9,8);scene.add(sun);
 const mats=new Map(),geo=new Map();function mat(c){if(!mats.has(c))mats.set(c,new T.MeshStandardMaterial({color:c,roughness:.7,metalness:.03}));return mats.get(c);}
 function geometry(key,fn){if(!geo.has(key))geo.set(key,fn());return geo.get(key);}
 function mesh(parent,shape,color,x,y,z){const m=new T.Mesh(shape,mat(color));m.position.set(x,y,z);parent.add(m);return m;}
 const sphere=geometry('sphere',()=>new T.SphereGeometry(1,12,10)),cyl=geometry('cyl',()=>new T.CylinderGeometry(1,1,1,16)),box=geometry('box',()=>new T.BoxGeometry(1,1,1));
 function ball(parent,c,x,y,z,sx,sy=sx,sz=sx){const m=mesh(parent,sphere,c,x,y,z);m.scale.set(sx,sy,sz);return m;}
 function block(parent,c,x,y,z,sx,sy,sz){const m=mesh(parent,box,c,x,y,z);m.scale.set(sx,sy,sz);return m;}
 function rod(parent,c,r){const m=mesh(parent,cyl,c,0,0,0);m.userData.r=r;return m;}
 function link(o,a,b){const d=b.clone().sub(a);o.position.copy(a).add(b).multiplyScalar(.5);o.quaternion.setFromUnitVectors(V(0,1,0),d.clone().normalize());o.scale.set(o.userData.r,d.length(),o.userData.r);}
 const floor=block(scene,0x24434c,0,-.035,0,60,.06,42);
 const grid=new T.GridHelper(40,40,0x708890,0x3a5961);grid.position.y=.003;scene.add(grid);
 const lineMat=new T.LineBasicMaterial({color:0xa6b5b8,transparent:true,opacity:.7});
 const fieldLines=[];for(let x=-15;x<=15;x+=5){fieldLines.push(new T.Vector3(x,.008,-14),new T.Vector3(x,.008,14));}
 for(let z=-10;z<=10;z+=5){fieldLines.push(new T.Vector3(-16,.008,z),new T.Vector3(16,.008,z));}
 scene.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(fieldLines),lineMat));
 const group=new T.Group();scene.add(group);const camera=new T.PerspectiveCamera(36,1,.1,150);
 let drill=[],movement='mark',quality='auto',lastFrameMs=0,scale3d=1,modelKey='',models=[],people=[],parts=[],counts={snare:7,tenor:3,cymbal:2},focus='bass',scoreFocus='focus',plan=null,attacks=new Map(),staffCache=new Map(),staffImages=new Map(),lastPlan=null,lastWidth=0,lastHeight=0,ready=false,disposed=false;
 function drum(parent,x,y,z,r,depth,vertical=false){
  const holder=new T.Group();holder.position.set(x,y,z);if(vertical)holder.rotation.z=Math.PI/2;parent.add(holder);
  const shell=mesh(holder,cyl,0x101820,0,0,0);shell.scale.set(r,depth,r);
  const head=mesh(holder,cyl,0xe7e6df,0,depth/2+.009,0);head.scale.set(r*.955,.018,r*.955);
  const rear=mesh(holder,cyl,0xd7d9da,0,-depth/2-.009,0);rear.scale.set(r*.955,.018,r*.955);
  for(const yy of [-depth/2,depth/2]){const rim=mesh(holder,geometry('rim',()=>new T.TorusGeometry(1,.035,7,32)),0xe5e8eb,0,yy,0);rim.rotation.x=Math.PI/2;rim.scale.set(r,r,r);}
  for(let i=0;i<6;i++){const a=i*Math.PI/3,l=mesh(holder,cyl,0x9daab5,Math.cos(a)*r,0,Math.sin(a)*r);l.scale.set(.012,depth+.03,.012);}
  return {holder,head,rear,rest:0xe7e6df,contact:V(x,y+(vertical?0:depth/2+.02),z),r,depth,vertical};
 }
 function makePerson(m){
  const p=new T.Group();p.position.x=m.x;p.rotation.y=m.section==='bass'?Math.PI/2:0;group.add(p);const skin=0xeac1a1,navy=0x19212b;
  const legs={};for(const h of ['R','L']){const x=h==='R'?-.135:.135;legs[h]={hip:V(x,.85,0),thigh:rod(p,navy,.105),shin:rod(p,navy,.083),knee:ball(p,navy,x,.45,0,.09),shoe:ball(p,0x15191f,x,.07,.07,.115,.07,.20),sole:block(p,0xe4e7ea,x,.025,.07,.21,.035,.33)};}
  ball(p,m.color,0,1.13,0,.28,.36,.18);block(p,navy,0,.85,0,.42,.12,.24);for(const x of [-.14,.14]){block(p,0x343d46,x,1.22,.17,.065,.40,.04);ball(p,m.color,x*1.9,1.32,0,.115);}
  ball(p,skin,0,1.62,.015,.195,.23,.185);ball(p,0x25202a,0,1.72,-.025,.20,.16,.19);
  for(const x of [-.065,.065])ball(p,0x292331,x,1.635,.177,.019);
  const drums=[],arms={};
  if(m.section==='snare')drums.push(drum(p,0,.95,.38,.27,.21));
  if(m.section==='tenor'){
   const pads=[[-.28,.91,.51,.19],[.28,.91,.51,.19],[-.19,1.0,.30,.16],[.19,1.0,.30,.16],[0,1.035,.69,.095]];
   for(const a of pads)drums.push(drum(p,...a,.15));
  }
  if(m.section==='bass'){
   const rad=.19+.041*m.bass,depth=.28+.025*m.bass;
   const d=drum(p,0,1.13,.24+rad,rad,depth,true);drums.push(d);
  }
  if(m.section==='cymbal'){
   for(const sign of [-1,1]){const holder=new T.Group();p.add(holder);const d=mesh(holder,cyl,0xd6b25b,0,0,0);d.scale.set(.23,.018,.23);d.rotation.z=Math.PI/2;const bell=ball(holder,0xe4c77a,sign*.025,0,0,.045,.085,.085);const strap=block(holder,0x29252a,sign*.066,0,0,.055,.11,.05);drums.push({holder,head:d,rest:0xd6b25b,contact:V(sign*.25,1.10,.42)});}
  }
  for(const h of ['R','L']){
   const sign=h==='R'?-1:1;
   arms[h]={shoulder:V(sign*.28,1.34,.01),upper:rod(p,m.color,.082),fore:rod(p,skin,.065),hand:ball(p,skin,0,0,0,.072),stick:rod(p,0xd9bb8a,.018),tip:ball(p,0xf1e6cc,0,0,0,.029)};
  }
  const shadow=mesh(p,geometry('shadow',()=>new T.CircleGeometry(.5,24)),0x1c3039,0,.011,0);shadow.rotation.x=-Math.PI/2;
  return {m,p,drums,arms,legs};
 }
 function rebuild(){
  for(const p of [...group.children]){p.traverse(o=>{if(o.userData.glowMaterial)o.material.dispose();});group.remove(p);}
  people=members(parts,counts);models=people.map(makePerson);lastPlan=null;
 }
 function setParts(next,newCounts=counts){parts=next;counts={...counts,...newCounts};const nextPeople=members(parts,counts),key=JSON.stringify(nextPeople.map(m=>[m.id,m.part,m.color]));if(key!==modelKey){rebuild();modelKey=key;}staffCache.clear();staffImages.clear();plan=Play.region(Play.compile(parts));lastPlan=null;ready=true;}
 function setMotion(mode,q='auto'){movement=mode;quality=q;if(q==='high')scale3d=1;else if(q==='low')scale3d=.55;else scale3d=root.matchMedia?.('(pointer:coarse)').matches?.65:.85;}
 function setFocus(f,s='focus'){focus=f;scoreFocus=s;}
 function pose(t,activePlan=plan){
  if(lastPlan!==activePlan){attacks=routeEvents(activePlan,people);lastPlan=activePlan;}
  const beat=Play.position(activePlan,Math.max(0,t)).absolute/C.TPQ,hitCache=new Map();
  for(const model of models){
   const {m,drums,arms,legs,p}=model,a=attacks.get(m.id)||{R:[],L:[],attacks:[]};
   let activeRows=hitCache.get(m.part);if(!activeRows){const rows=P.rows(m.name);activeRows=Play.attackPulses(activePlan,t,m.part).map(p=>rows.findIndex(r=>p.step===r[0]&&p.octave===r[1]));hitCache.set(m.part,activeRows);}
   const moving=t>=0&&movement!=='off',dp=drillPosition(m,drill,beat);p.position.x=dp.x;p.rotation.y=dp.yaw;p.position.z=drill.length?dp.z:moving&&(movement==='glide'||movement==='high')?2*Math.sin(beat*Math.PI/16):0;m.z=p.position.z;m.drawX=p.position.x;
   for(const h of ['R','L']){const l=legs[h],step=moving?gait(beat/2,h,movement):{z:0,y:0,pitch:0},ankle=V(l.hip.x,.09+step.y,step.z),knee=l.hip.clone().lerp(ankle,.5).add(V(0,0,.065+step.y*.5));link(l.thigh,l.hip,knee);link(l.shin,knee,ankle);l.knee.position.copy(knee);l.shoe.position.copy(ankle).add(V(0,-.02,.07));l.sole.position.copy(ankle).add(V(0,-.07,.07));l.shoe.rotation.x=step.pitch;l.sole.rotation.x=step.pitch;}
   for(const [i,d] of drums.entries()){
    const on=m.section==='bass'?activeRows.includes(5-m.bass):m.section==='snare'?activeRows.length>0:m.section==='cymbal'?activeRows.length>0:activeRows.includes(i);if(d.lastOn!==on){d.lastOn=on;for(const head of [d.head,d.rear].filter(Boolean)){if(!head.userData.glowMaterial){head.material=head.material.clone();head.userData.glowMaterial=true;}head.material.emissive.setHex(on?0xe7c479:0);head.material.emissiveIntensity=on?.85:0;}}
   }
   for(const h of ['R','L']){
    const o=arms[h],sign=h==='R'?-1:1,state=root.StrokeMotion.hand(a[h],t,0),row=Math.max(0,Math.min(drums.length-1,Math.round(state.x||0)));
    const d=drums[row]||drums[0],lift=Number.isFinite(state.lift)?state.lift:0;
    let tip=d?d.contact.clone():V(sign*.22,1,.45);let hand;
    if(m.section==='bass'){const off=bassContact(d.depth,h,lift);tip=d.contact.clone().add(V(...off));hand=tip.clone().add(V(sign*.19,-.12,-.20));}
    else if(m.section==='cymbal'){const pose=cymbalPose(row,lift),c=drums[h==='R'?0:1];c.holder.position.set(sign*(pose.gap/2+.009),1.15,.49);c.holder.rotation.set(0,sign*pose.tilt,0);hand=c.holder.position.clone().add(V(sign*.08,0,0));tip=hand.clone().add(V(0,0,.01));}
    else{tip.x+=sign*.045;tip.y+=lift*.43;hand=tip.clone().add(V(sign*.15,.13,-.28));}
    const elbow=o.shoulder.clone().lerp(hand,.53).add(V(sign*.09,-.10,0));
    link(o.upper,o.shoulder,elbow);link(o.fore,elbow,hand);o.hand.position.copy(hand);
    o.stick.visible=m.section!=='cymbal';o.tip.visible=o.stick.visible;link(o.stick,hand,tip);o.tip.position.copy(tip);
   }
  }
 }
 function view(w,h,mode){
  const subset=mode==='focus'&&focus!=='all'?people.filter(m=>m.section===focus):people;
  const visible=subset.length?subset:people,min=Math.min(...visible.map(m=>m.drawX??m.x),-1),max=Math.max(...visible.map(m=>m.drawX??m.x),1),center=(min+max)/2,span=Math.max(2,max-min+1.2),aspect=w/h;
  camera.aspect=aspect;camera.fov=35;
  const distance=Math.max(3.5,span/(2*Math.tan(35*Math.PI/360)*aspect)*1.16);
  if(mode==='wide')camera.position.set(center+distance*.25,Math.max(3.5,distance*.30),distance);
  else camera.position.set(center+distance*.20,1.6+distance*.055,distance);
  camera.lookAt(center,1.0,0);camera.updateProjectionMatrix();
  const rw=Math.max(1,Math.round(w*scale3d)),rh=Math.max(1,Math.round(h*scale3d)),bufferH=Math.max(rh,Math.round(canvas.height*.415*scale3d)+2);if(lastWidth!==rw||lastHeight!==bufferH){renderer.setSize(rw,bufferH,false);lastWidth=rw;lastHeight=bufferH;}renderer.setViewport(0,bufferH-rh,rw,rh);renderer.setScissor(0,bufferH-rh,rw,rh);renderer.setScissorTest(true);renderer.render(scene,camera);return [rw,rh];
 }
 function text(str,x,y,size=18,c='#f4f6f8',align='left'){g.fillStyle=c;g.font='700 '+size+'px system-ui,sans-serif';g.textAlign=align;g.fillText(str,x,y);}
 function staffPart(){return parts.find(p=>(focus==='all'?scoreFocus:sections.find(s=>s.key===focus)?.name)===C.soundName(p))||parts[0];}
 function staffImage(part,measure){
  const key=part.id+':'+measure;if(staffCache.has(key))return staffCache.get(key);
  const svg=R.render(part,null,R.MOBILE,Math.min(measure,part.measures.length-1),'battery-'+part.id+'-'+measure);
  const img=new Image(),url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml;charset=utf-8'}));
  const promise=new Promise((resolve,reject)=>{img.onload=()=>{URL.revokeObjectURL(url);staffImages.set(key,img);resolve(img);};img.onerror=()=>{URL.revokeObjectURL(url);reject(Error('楽譜の画像化に失敗'));};img.src=url;});
  staffCache.set(key,promise);promise.catch(()=>{});return promise;
 }
 async function prepareStaff(){const p=staffPart();if(p)await Promise.all(p.measures.map((_,i)=>staffImage(p,i)));}
 async function prepareCurrent(mi){const p=staffPart(),first=Math.floor(mi/2)*2;if(p)await Promise.all([first,first+1].filter(i=>i<p.measures.length).map(i=>staffImage(p,i)));}
 function drawStaff(y,h,measure,tick){
  const w=canvas.width;g.fillStyle='#ffffff';g.fillRect(0,y,w,h);
  const part=staffPart();if(!part)return;
  const first=Math.floor(measure/2)*2,indices=[first,first+1].filter(i=>i<part.measures.length),bw=w/indices.length;
  for(const [j,k] of indices.entries()){
   const key=part.id+':'+k,im=staffImages.get(key);if(!im)staffImage(part,k).catch(()=>{});
   text(sections.find(s=>s.name===C.soundName(part))?.short+'  '+(k+1),j*bw+10,y+18,13,'#29303b');
   if(im){const ratio=Math.min((bw-8)/im.width,(h-20)/im.height),dw=im.width*ratio,dh=im.height*ratio;g.drawImage(im,j*bw+(bw-dw)/2,y+19+(h-20-dh)/2,dw,dh);}
   else text('楽譜を準備中',j*bw+bw/2,y+h*.55,15,'#586775','center');
   if(k===measure){const progress=Math.max(0,Math.min(1,tick/C.barTicks(part,k)));g.fillStyle='#dd534b';g.fillRect(j*bw+bw*.13+progress*bw*.80,y+20,2,h-25);}
  }
 }
 function top(y,h,t,activePlan){
  const w=canvas.width,center=w/2,span=Math.max(4,(people.at(-1)?.x??2)-(people[0]?.x??-2)+2),scale=Math.min((w-40)/span,h/6);
  g.fillStyle='#203b45';g.fillRect(0,y,w,h);g.strokeStyle='#69848b';g.lineWidth=1;
  for(let x=-Math.ceil(span);x<=span;x++){const a=center+x*scale;g.globalAlpha=x%5===0?.75:.23;g.beginPath();g.moveTo(a,y);g.lineTo(a,y+h);g.stroke();}g.globalAlpha=1;
  g.beginPath();g.moveTo(0,y+h*.52);g.lineTo(w,y+h*.52);g.stroke();
  const cy=y+h*.55;
  for(const m of people){
   const x=center+(m.drawX??m.x)*scale,py=cy-(m.z||0)*scale,rows=P.rows(m.name),hits=Play.attackPulses(activePlan,t,m.part),on=hits.some(p=>m.section!=='bass'||rows.findIndex(r=>p.step===r[0]&&p.octave===r[1])===5-m.bass);
   g.fillStyle='#'+m.color.toString(16).padStart(6,'0');g.beginPath();g.arc(x,py,Math.max(3,scale*.19),0,Math.PI*2);g.fill();
   if(on){g.strokeStyle='#fff2a9';g.lineWidth=3;g.stroke();}
   text(m.id,x,py-scale*.38,Math.max(8,Math.min(15,scale*.25)),'#e2e9ec','center');
   g.fillStyle='#ffffff';g.beginPath();g.moveTo(x,py+scale*.45);g.lineTo(x-scale*.09,py+scale*.27);g.lineTo(x+scale*.09,py+scale*.27);g.fill();
  }
  text('TOP VIEW',12,y+19,13,'#c8d7dc');
 }
 function draw(t=0,activePlan=plan,measure=null,tick=null){
  if(!ready||disposed||!activePlan)return;
  const w=canvas.width,h=canvas.height,L=layout(h),pos=Play.position(activePlan,Math.max(0,t));measure=measure??pos.measure;tick=tick??pos.tick;
  pose(t,activePlan);
  for(const [index,mode] of [[0,'wide'],[2,'focus']]){
   const [y,hh]=L[index];const [rw,rh]=view(w,hh,mode);g.drawImage(renderer.domElement,0,0,rw,rh,0,y,w,hh);
   for(const m of people){
    if(mode==='focus'&&focus!=='all'&&m.section!==focus)continue;
    const p=V(m.drawX??m.x,1.98,m.z||0).project(camera);if(Math.abs(p.x)>1||Math.abs(p.y)>1||p.z>1)continue;
    text(m.id,(p.x+1)*w/2,y+(1-p.y)*hh/2,Math.max(10,Math.min(18,w/(people.length*3))),'#eff4f6','center');
   }
   g.fillStyle='#0811169a';g.fillRect(0,y+hh-32,w,32);
   const label=index===0?'3D DRUMLINE · FULL ENSEMBLE':(sections.find(s=>s.key===focus)?.short||'ALL')+' FOCUS';
   text(label,12,y+hh-10,18);
  }
  drawStaff(...L[1],measure,tick);top(...L[3],t,activePlan);
 }
 function progress(position,measure=0){if(!ready)return;const now=performance.now();if(position&&now-lastFrameMs<(quality==='low'?50:quality==='auto'&&scale3d<.8?32:24))return;lastFrameMs=now;const active=position?.attackPlan||plan;draw(position?.attackElapsed??-1,active,position?.measure??measure,position?.tick??0);}
 function dispose(){disposed=true;renderer.dispose();for(const m of mats.values())m.dispose();for(const d of geo.values())d.dispose();staffImages.clear();staffCache.clear();}
 return {setParts,setFocus,setMotion,setDrill:sets=>{drill=sets||[];},prepareStaff,prepareCurrent,draw,progress,dispose,get plan(){return plan;}};
}
root.StrokeBattery={sections,members,routeEvents,bassContact,gait,cymbalPose,drillPosition,layout,create};
})(globalThis);