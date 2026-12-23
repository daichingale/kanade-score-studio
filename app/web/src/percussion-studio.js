(function(){'use strict';
const C=window.KanadeCore,P=window.KanadePercussion,R=window.KanadeRenderer,Play=window.KanadePlayback,$=id=>document.getElementById(id);
const KEY='stroke-lab.project.v1',BATTERY_KEY='stroke-lab.battery.v1',MAX_HISTORY=80;
const Battery=window.StrokeBattery;let drillSets=[],drillIndex=0;let battery=null,batteryDirty=true,batteryOpen=false,batteryRecording=false,batteryAbort=null,batteryParts={},batteryCounts={snare:7,tenor:3,cymbal:2};
const mix={master:100,room:4,tracks:{},mastering:{limiter:true}};
const transport={exportMix:()=>mix};
let score,mi=0,undo=[],redo=[],voiceScope=null,staffScope=null,playing=false,position=null,copyBar=null,selectedRow=0,patternGroup='すべて';
function fresh(name='ドラムセット'){
 const base=C.applyInstrumentStaves(C.createScore(),'drumSet');
 return {...base,title:'Untitled exercise',instrument:name,sound:name,instrumentKey:name==='ドラムセット'?'drumSet':'percussion',clef:'percussion',staffLines:5,tempo:100,drumColors:true};
}
function load(){try{const v=JSON.parse(localStorage.getItem(KEY));if(v&&v.clef==='percussion'&&!C.validateScore(v).length)return v;}catch(_){}return fresh();}
function loadBattery(){try{const value=JSON.parse(localStorage.getItem(BATTERY_KEY)||'{}');for(const [name,p] of Object.entries(value.parts||{}))if(P.preset(name)&&p.clef==='percussion'&&!C.validateScore(p).length)batteryParts[name]=p;batteryCounts={...batteryCounts,...value.counts};drillSets=cleanDrill(value.drill);}catch(_){}}
function marching(name){return Battery.sections.some(s=>s.name===name);}
function emptyPart(name,reference){const p=fresh(name);return {...p,title:reference.title,tempo:reference.tempo,time:{...reference.time},measures:reference.measures.map((bar,i)=>({id:C.uid(),events:[],time:{...C.timeAt(reference,i)},...(bar.tempo?{tempo:bar.tempo}:{})}))};}
function aligned(part,reference){
 const n=reference.measures.length;
 if(part.measures.slice(n).some(b=>b.events.some(e=>e.type==='note')))throw Error('他パートに音符があるため小節数を減らせません');
 const next={...part,title:reference.title,tempo:reference.tempo,time:{...reference.time},measures:Array.from({length:n},(_,i)=>{
  const bar=reference.measures[i],old=part.measures[i]||{id:C.uid(),events:[]},b={...old,time:{...C.timeAt(reference,i)}};delete b.tempo;if(bar.tempo)b.tempo=bar.tempo;return b;
 })};
 if(reference.meterTail)next.meterTail=C.copy(reference.meterTail);else delete next.meterTail;
 const errors=C.validateScore(next);if(errors.length)throw Error(part.instrument+'：'+errors[0]);return next;
}
function mergePart(next){
 const parts={...batteryParts,[next.instrument]:next};
 if(marching(next.instrument))for(const [name,p] of Object.entries(parts))if(name!==next.instrument&&marching(name))parts[name]=aligned(p,next);
 return parts;
}
function save(){batteryParts[score.instrument]=score;batteryDirty=true;try{localStorage.setItem(KEY,JSON.stringify(score));localStorage.setItem(BATTERY_KEY,JSON.stringify({parts:batteryParts,counts:batteryCounts,drill:drillSets}));$('saveState').textContent='端末に保存済み';}catch(_){$('saveState').textContent='自動保存できません';}}
function switchPart(name){
 if(name===score.instrument)return;
 stopAudio();batteryParts[score.instrument]=score;
 const ref=marching(score.instrument)?score:Object.values(batteryParts).find(p=>marching(p.instrument))||score;
 score=batteryParts[name]||(marching(name)?emptyPart(name,ref):fresh(name));
 undo=[];redo=[];mi=Math.min(mi,score.measures.length-1);save();patterns();renderDrumGrid();showToast('編集パート：'+name);
}
function getBatteryParts(){
 const reference=marching(score.instrument)?score:Object.values(batteryParts).find(p=>marching(p.instrument))||score;
 return Battery.sections.map(sec=>aligned(batteryParts[sec.name]||emptyPart(sec.name,reference),reference));
}
function ensureBattery(){
 if(!marching(score.instrument))switchPart(Battery.sections[0].name);
 batteryParts[score.instrument]=score;
 for(const sec of Battery.sections)if(!batteryParts[sec.name])batteryParts[sec.name]=emptyPart(sec.name,score);
 batteryParts=mergePart(score);save();
}
function showToast(msg,error=false){$('statusText').textContent=msg;$('statusText').classList.toggle('error',error);}
function attempt(fn){try{const r=fn();if(r?.catch)r.catch(e=>showToast(e.message,true));}catch(e){showToast(e.message,true);}}
function download(data,name,type){const blob=data instanceof Blob?data:new Blob([data],{type});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
function canonicalPart(){return score;}
function stopAudio(){sound.stop();position=null;}
function commit(next,label,id=null,measure=mi){const err=C.validateScore(next);if(err.length)throw Error(err[0]);const parts=mergePart(next);stopAudio();undo.push(score);if(undo.length>MAX_HISTORY)undo.shift();redo=[];batteryParts=parts;score=next;mi=Math.max(0,Math.min(measure,score.measures.length-1));save();renderDrumGrid();showToast(label);}
function restore(stack,other){if(!stack.length)return;const next=stack.at(-1),parts=mergePart(next);stopAudio();other.push(score);score=stack.pop();batteryParts=parts;mi=Math.min(mi,score.measures.length-1);save();renderDrumGrid();}
function nav(n){stopAudio();mi=Math.max(0,Math.min(n,score.measures.length-1));renderDrumGrid();}
const sound=new window.KanadeAudio.Engine(on=>{playing=on;if(!on){position=null;paintPlayback();} $('play').textContent=on?'■ 停止':'▶ 再生';});
sound.setMix(mix);
  let drumGridDen=16,drumGridPanel=null,drumHand='auto',drumTechnique='normal',drumTool='hit',drumPlaying=null,drumExporting=false,drumAbort=null,drumVideoCount='1',drumMobileFocus=true,drumPracticeOpen=false,drumPadsOpen=false,drumGridZoom='large',drumPatternLength='auto';
  const drumKitRows=window.KanadePercussion.rows('ドラムセット');
  function notationScore(part) {
    const staffLines = P.studioStaffLines(part);
    return staffLines === part.staffLines ? part : {...part, staffLines};
  }
  const drumGridRows=part=>window.KanadePercussion.rows(part.instrumentKey==='drumSet'?'ドラムセット':C.soundName(part));
  const drumPitchMatches=(p,row)=>p.step===row[0]&&p.octave===row[1]&&p.alter===0;
  // Distinguish straight note values from tuplets of the same number (e.g. 8 vs t8).
  function drumGridSpec(value=drumGridDen){
    const tagged=typeof value==='string'&&/^t\d+$/.test(value);
    const actual=tagged?Number(value.slice(1)):[3,5,6].includes(Number(value))?Number(value):0;
    if(actual){
      if(!Number.isInteger(actual)||actual<2||actual>C.MAX_TUPLET_COUNT)throw Error('連符の音数が範囲外です');
      const normal=C.TUPLETS[actual]??2**Math.floor(Math.log2(actual-1));
      const den=actual===2?8:actual===4?16:4*normal;
      const group=C.durationTicks(den)*normal;
      if(!C.validTupletRatio(actual,normal))throw Error('使用できない連符です');
      return {actual,normal,den,unit:group/actual,group};
    }
    const den=Number(value),unit=C.durationTicks(den);
    return {actual:0,den,unit,group:unit};
  }
  function drumGridOptions(){
    const labels={1:'全音符',2:'2分音符',4:'4分音符',8:'8分音符',16:'16分音符',32:'32分音符',64:'64分音符'};
    return [...C.DENOMS.map(den=>[String(den),labels[den]]),
      ...Array.from({length:C.MAX_TUPLET_COUNT-1},(_,i)=>{
        const actual=i+2,spec=drumGridSpec('t'+actual);
        return ['t'+actual,actual+'連符 ('+actual+':'+spec.normal+')'];
      })];
  }
  function drumGridSlots(cap,value=drumGridDen){
    const spec=drumGridSpec(value),out=[];
    for(let base=0;base<cap;base+=spec.group){
      const n=spec.actual||1;
      for(let i=0;i<n;i++){
        const tick=base+Math.round(i*spec.unit),end=base+Math.round((i+1)*spec.unit);
        if(tick<cap)out.push({tick,end,base,slot:i,full:spec.actual?base+spec.group<=cap:end<=cap});
      }
    }
    return out;
  }
  function drumNewPitch(row,slot,hand=drumHand){
    const foot=row[2]==='KICK';
    const auto=foot?'K':slot%2?'L':'R';
    const sticking=hand==='auto'?auto:hand==='auto-tap'?auto.toLowerCase():hand;
    return {step:row[0],octave:row[1],alter:0,...(hand==='none'?{}:{sticking})};
  }
  function drumWithTechnique(event,tech=drumTechnique){
    const result={...event,articulations:(event.articulations||[]).filter(m=>!['accent','drum-ghost','tremolo-1'].includes(m))};
    if(tech==='normal'){delete result.graces;return result;}
    if(tech!=='flam')delete result.graces;
    if(tech==='flam'){const pitch=event.pitches[0],hand=pitch.sticking?.toUpperCase();result.graces=[C.normalPitch({...pitch,id:undefined,sticking:hand==='R'?'l':hand==='L'?'r':undefined})];}
    else if(tech==='ghost'){result.articulations=[...new Set([...(event.articulations||[]).filter(m=>m!=='accent'&&m!=='marcato'),'drum-ghost'])];}
    else if(tech==='diddle'){result.articulations=[...new Set([...(event.articulations||[]).filter(m=>m!=='tremolo-1'&&m!=='tremolo-2'&&m!=='tremolo-3'),'tremolo-1'])];}
    else if(tech==='accent'){result.articulations=[...new Set([...(event.articulations||[]).filter(m=>m!=='drum-ghost'),'accent'])];}
    return result;
  }
  function toggleDrumGridHit(mi,tick,row){
    if(voiceScope||staffScope||score.clef!=='percussion')throw Error('第1声部の打楽器パートで編集してください');
    const spec=drumGridSpec(),slots=drumGridSlots(C.barTicks(score,mi)),index=slots.findIndex(s=>s.tick===tick),slot=slots[index];
    if(!slot?.full)throw Error('小節内に収まるグリッド位置を選んでください');
    const spans=C.eventSpans(score,mi,false),span=spans.find(s=>s.start<=tick&&tick<s.end);
    const pitch=drumNewPitch(row,index);
    if(span?.event.type==='note'){
      if(span.start!==tick||span.event.tieStart||span.event.tieStop)throw Error('持続音・タイは五線譜で編集してください');
      const old=span.event,exists=old.pitches.some(p=>drumPitchMatches(p,row));
      if(drumTool!=='hit'&&!exists)throw Error('先に打面を入力してください');
      let pitches=old.pitches;
      if(drumTool==='stick')pitches=old.pitches.map(p=>drumPitchMatches(p,row)?{...p,sticking:pitch.sticking}:p);
      else if(drumTool==='hit')pitches=exists?old.pitches.filter(p=>!drumPitchMatches(p,row)):C.normalizeChord([...old.pitches,pitch]);
      const rest={...C.makeRest(old.den,old.dots),id:old.id,...(old.tuplet?{tuplet:old.tuplet}:{})};
      const updated=pitches.length?(drumTool==='tech'||!exists&&drumTechnique!=='normal'?drumWithTechnique({...old,pitches}):{...old,pitches}):rest;
      const next=C.changeEvent(score,old.id,()=>updated);
      commit(next,'ドラムグリッド',pitches.length?old.id:null,mi,{mi,index:span.index});return;
    }
    if(drumTool!=='hit')throw Error('先に音符を入力してください');
    if(span?.event.tuplet){
      if(span.start!==tick)throw Error('連符の開始位置を選んでください');
      const old=span.event,hit=drumWithTechnique({...C.makeNote(pitch,old.den,old.dots),id:old.id,tuplet:old.tuplet});
      commit(C.changeEvent(score,old.id,()=>hit),'ドラム連符',hit.id,mi);return;
    }
    if(spec.actual){
      const stop=slot.base+spec.group;
      if(spans.some(s=>s.start<stop&&s.end>slot.base&&(s.event.type==='note'||s.event.tuplet)))throw Error('既存の音符と重なるため、空の拍から連符を入力してください');
      const hit=drumWithTechnique(C.makeNote(pitch,spec.den));
      const events=Array.from({length:spec.actual},(_,i)=>i===slot.slot?hit:C.makeRest(spec.den));
      const result=C.placeTuplet(score,mi,slot.base,spec.den,spec.actual,events,{normal:spec.normal,overwrite:false});
      commit(result.score,'ドラム連符',hit.id,mi);return;
    }
    const hit=drumWithTechnique(C.makeNote(pitch,spec.den));
    const next=C.placeEventAt(score,mi,tick,hit,{overwrite:false});
    commit(next.score,'ドラムグリッド',hit.id,mi);
  }
  function buildDrumPattern(part,mi,pattern,offset=0){
    const cap=C.barTicks(part,mi),rows=drumGridRows(part),spec=drumGridSpec(pattern.grid);
    const center=rows.find(r=>r[2]==='SNARE')||rows[0],slots=drumGridSlots(cap,pattern.grid).filter(slot=>slot.full);
    const events=[];
    for(const [i,slot] of slots.entries()){
      const index=offset+i,token=pattern.steps[index%pattern.steps.length];
      let event;
      if(token==='-')event=C.makeRest(spec.den);
      else{
        const hand=token.at(-1),tech=token.length>1?(token[0]==='f'?'flam':'diddle'):'normal';
        let row=center;
        if(pattern.route==='around')row=rows[index%rows.length];
        else if(pattern.route==='double')row=rows[Math.floor(index/2)%rows.length];
        else if(pattern.route==='bounce'&&rows.length>1){const cycle=2*(rows.length-1),p=index%cycle;row=rows[p<rows.length?p:cycle-p];}
        let pitches=[drumNewPitch(row,index,hand)];
        if(pattern.route==='rock'||pattern.route==='sixteen'||pattern.route==='snare-hat'){
          const hh=rows.find(r=>r[2]==='HI-HAT'),sn=rows.find(r=>r[2]==='SNARE'),bd=rows.find(r=>r[2]==='KICK');
          if(hh&&sn&&bd){
            const beat=Math.floor(slot.tick/C.TPQ),onset=slot.tick%C.TPQ===0;
            pitches=[drumNewPitch(hh,index,hand)];
            if(onset&&(beat%2||pattern.route!=='snare-hat'))pitches.push(drumNewPitch(beat%2?sn:bd,index,beat%2?'L':'K'));
          }
        }
        event=C.makeNote(pitches[0],spec.den);
        event.pitches=C.normalizeChord(pitches);
        if(tech!=='normal')event=drumWithTechnique(event,tech);
      }
      if(spec.actual)event.tuplet={actual:spec.actual,normal:spec.normal,unit:spec.den,index:slot.slot};
      events.push(event);
    }
    return {events,steps:slots.length};
  }
  function drumPattern(mi,id){
    if(voiceScope||staffScope)throw Error('第1声部で操作してください');
    const pattern=window.KanadePercussion.pattern(id);
    if(!pattern)throw Error('練習パターンが見つかりません');
    let next=score,offset=0,used=0;const replacements=new Map();
    const max=drumPatternLength==='auto'?32:Number(drumPatternLength);
    for(let k=0;k<max;k++){
      const index=mi+k;
      if(index>=next.measures.length)next=C.addMeasure(next);
      const {events,steps}=buildDrumPattern(next,index,pattern,offset);
      if(!steps)throw Error('この小節にはパターンの音価が収まりません');
      replacements.set(index,events);offset+=steps;used++;
      if(drumPatternLength==='auto'&&offset>=pattern.steps.length&&offset%pattern.steps.length===0)break;
    }
    if([...replacements.keys()].some(i=>score.measures[i]?.events.some(e=>e.type==='note'))&&!confirm(used+'小節の第1声部を練習パターンで置き換えますか？'))return;
    next={...next,measures:next.measures.map((b,i)=>replacements.has(i)?{...b,events:replacements.get(i)}:b)};
    const errors=C.validateScore(next);if(errors.length)throw Error(errors[0]);
    drumGridDen=pattern.grid;
    commit(next,'ルーディメンツ：'+pattern.label,replacements.get(mi)[0]?.id||null,mi);
  }

  async function exportDrumVideo(mi,count=1){
    if(drumExporting)return;
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio||!window.MediaRecorder||!HTMLCanvasElement.prototype.captureStream)throw Error('このブラウザは音付き動画出力に非対応です。PC版Chrome/Edgeなどでお試しください。');
    const original=C.copy(notationScore(canonicalPart())),rows=drumGridRows(original),clip={...original,
      tempo:C.tempoAt(original,mi),time:C.timeAt(original,mi),measures:original.measures.slice(mi,mi+count)};
    const P=window.KanadePlayback,plan=P.region(P.compile([clip]));
    if(!plan.events.length)throw Error('書き出す音符がありません');
    if(plan.duration>120)throw Error('動画は120秒以内の小節範囲を指定してください');
    stopAudio();
    const context=new Audio(),controller=new AbortController(),signal=controller.signal;
    drumExporting=true;drumAbort=controller;renderDrumGrid();
    let stream,recorder,source,frame=0,urls=[];
    const abort=()=>{if(recorder?.state==='recording')recorder.stop();try{source?.stop();}catch(_){}};
    signal.addEventListener('abort',abort,{once:true});
    const visible=()=>{if(document.hidden)controller.abort();};
    document.addEventListener('visibilitychange',visible);
    const check=()=>{if(signal.aborted)throw Error('動画出力を中止しました');};
    try{
      await context.resume();
      const engine=new window.KanadeAudio.Engine();
      const buffer=await engine.renderAudio([clip],transport.exportMix(),message=>{$('statusText').textContent=message;});
      check();
      const canv=document.createElement('canvas');canv.width=720;canv.height=1280;
      const g=canv.getContext('2d');if(!g)throw Error('動画用Canvasを作成できません');
      const pictures=[];
      for(let k=0;k<clip.measures.length;k++){
        const svg=R.render(clip,null,R.MOBILE,k,'drum-video-'+k);
        const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml;charset=utf-8'}));urls.push(url);
        const picture=new Image();
        await new Promise((resolve,reject)=>{picture.onload=resolve;picture.onerror=()=>reject(Error('楽譜画像を作成できません'));picture.src=url;});
        pictures.push(picture);check();
      }
      const gridValue=drumGridDen;
      const text=(label,x,y,size=20,color='#f1f1f3',align='left',weight=600)=>{
        g.font=weight+' '+size+'px system-ui, sans-serif';g.fillStyle=color;g.textAlign=align;g.fillText(String(label),x,y);
      };
      const round=(x,y,w,h,r,fill)=>{g.fillStyle=fill;g.beginPath();if(g.roundRect)g.roundRect(x,y,w,h,r);else g.rect(x,y,w,h);g.fill();};
      const frameAt=seconds=>{
        const position=P.position(plan,Math.min(plan.duration,Math.max(0,seconds))),k=position.measure;
        const tick=position.tick,slots=drumGridSlots(C.barTicks(clip,k),gridValue),spans=C.eventSpans(clip,k,false);
        const active=slots.findIndex(slot=>slot.tick<=tick&&tick<slot.end);
        const hits=P.attackPulses(plan,seconds,clip.id);
        g.fillStyle='#14161c';g.fillRect(0,0,720,1280);
        text('STROKE LAB / PRACTICE',28,48,23,'#e9c879');text(clip.title||'Drum practice',28,88,30);
        text((mi+k+1)+' 小節   /   '+C.tempoAt(clip,k)+' BPM',28,124,19,'#abb2c2');
        round(24,146,672,270,12,'#fff');
        const img=pictures[k]||pictures[0],scale=Math.min(650/img.width,245/img.height);
        g.drawImage(img,35,155+(245-img.height*scale)/2,img.width*scale,img.height*scale);
        const cursor=slots.length?Math.max(0,active)/slots.length:0;
        g.fillStyle='#e0584b';g.fillRect(150+cursor*510,154,3,245);
        text('RHYTHM GRID',28,451,18,'#e9c879');
        const map=new Map(spans.map(s=>[s.start,s.event])),labelWidth=114,w=(672-labelWidth)/Math.max(1,slots.length),h=Math.min(39,355/Math.max(1,rows.length));
        for(let col=0;col<slots.length;col++){
          if(col===active)round(24+labelWidth+col*w,458,w,h*rows.length+30,4,'#6c5a32');
          const slot=slots[col];if(slot.tick%C.TPQ===0)text(1+slot.tick/C.TPQ,24+labelWidth+(col+.5)*w,479,Math.min(13,w), '#e9c879','center');
        }
        rows.forEach((row,i)=>{
          const y=486+i*h;text(row[2],28,y+h*.65,12,row[3]);
          slots.forEach((slot,j)=>{
            const event=map.get(slot.tick),hit=event?.type==='note'&&event.pitches.find(p=>drumPitchMatches(p,row));
            round(24+labelWidth+j*w+1,y,Math.max(.5,w-2),h-3,3,hit?row[3]:'#2b303a');
            if(hit&&w>13)text(hit.sticking||'•',24+labelWidth+(j+.5)*w,y+h*.67,Math.min(16,w-3),'#fff','center');
          });
        });
        text('INSTRUMENT VIEW',28,854,18,'#e9c879');
        const locations=rows.length===8?[[150,932],[545,912],[575,1030],[290,930],[422,930],[526,1130],[280,1070],[365,1200]]:rows.map((_,i)=>[360+(i%3-1)*165,975+Math.floor(i/3)*155]);
        rows.forEach((row,i)=>{
          const [x,y]=locations[i],on=hits.some(p=>drumPitchMatches(p,row)),r=rows.length===8?49:55;
          g.beginPath();g.arc(x,y,on?r+6:r,0,Math.PI*2);g.fillStyle=on?row[3]:'#303440';g.fill();g.strokeStyle=row[3];g.lineWidth=on?5:2;g.stroke();
          text(row[2],x,y+5,13,on?'#fff':'#cbd1dc','center');
        });
        round(24,1256,672,5,2,'#303440');round(24,1256,672*Math.max(0,Math.min(1,seconds/plan.duration)),5,2,'#e9c879');
      };
      frameAt(-.001);
      const destination=context.createMediaStreamDestination();
      source=context.createBufferSource();source.buffer=buffer;source.connect(destination);
      stream=canv.captureStream(30);
      destination.stream.getAudioTracks().forEach(track=>stream.addTrack(track));
      const types=['video/mp4;codecs=avc1.42001E,mp4a.40.2','video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/mp4','video/webm'];
      const mime=types.find(type=>MediaRecorder.isTypeSupported?.(type));
      recorder=new MediaRecorder(stream,mime?{mimeType:mime,videoBitsPerSecond:3500000}:undefined);
      const chunks=[];
      const result=new Promise((resolve,reject)=>{
        recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
        recorder.onstop=()=>resolve(new Blob(chunks,{type:recorder.mimeType||mime||'video/webm'}));
        recorder.onerror=e=>reject(e.error||Error('動画の記録に失敗しました'));
      });
      recorder.start(500);const origin=context.currentTime+.05;source.start(origin);
      const draw=()=>{
        if(signal.aborted)return;
        const elapsed=Math.max(0,context.currentTime-origin);
        frameAt(elapsed-.025);$('statusText').textContent='練習動画 '+Math.min(100,Math.round(100*elapsed/buffer.duration))+'%';
        if(elapsed<buffer.duration+.1)frame=requestAnimationFrame(draw);else if(recorder.state==='recording')recorder.stop();
      };
      frame=requestAnimationFrame(draw);
      const blob=await result;check();
      if(!blob.size)throw Error('動画データを作成できませんでした');
      const ext=blob.type.includes('mp4')?'mp4':'webm';download(blob,'StrokeLab-'+(mi+1)+'.'+ext,blob.type);
      showToast('練習動画を書き出しました');
    }finally{
      cancelAnimationFrame(frame);abort();stream?.getTracks().forEach(track=>track.stop());
      urls.forEach(url=>URL.revokeObjectURL(url));document.removeEventListener('visibilitychange',visible);
      await context.close().catch(()=>{});drumExporting=false;drumAbort=null;renderDrumGrid();
    }
  }


function option(value,label){const o=document.createElement('option');o.value=String(value);o.textContent=label;return o;}
function fillSelect(id,options,value){const e=$(id);e.replaceChildren(...options.map(([v,t])=>option(v,t)));e.value=String(value);}
function paintPlayback(){
 const active=position?.measure===mi?drumGridSlots(C.barTicks(score,mi)).find(s=>s.tick<=position.tick&&position.tick<s.end):null;
 const hits=position?Play.attackPulses(position.attackPlan,position.attackElapsed,score.id):[];
 for(const b of $('grid').querySelectorAll('[data-tick]'))b.classList.toggle('current',!!active&&Number(b.dataset.tick)===active.tick);
 for(const b of $('pads').querySelectorAll('[data-pad]')){const row=drumGridRows(score)[Number(b.dataset.pad)];b.classList.toggle('hit',!!row&&hits.some(p=>drumPitchMatches(p,row)));}
 $('playhead').textContent=position?'再生 '+(position.measure+1)+'小節':'停止中';
 if(batteryOpen&&battery&&!batteryRecording){battery.progress(position,mi);$('batteryPlay').textContent=playing?'■ 停止':'▶ 全体再生';}
}
function renderDrumGrid(){
 const scroll=$('gridScroll'),left=scroll.scrollLeft;
 $('title').value=score.title;$('instrument').value=score.instrument;$('tempo').value=score.tempo;
 const t=C.timeAt(score,mi);$('meter').value=t.num+'/'+t.den;
 $('measure').textContent=(mi+1)+' / '+score.measures.length+' 小節';$('prev').disabled=mi===0;$('next').disabled=mi===score.measures.length-1;
 $('undo').disabled=!undo.length;$('redo').disabled=!redo.length;
 $('duration').value=String(drumGridDen);$('hand').value=drumHand;$('tool').value=drumTool;$('tech').value=drumTechnique;
 $('color').textContent=score.drumColors===false?'カラー譜':'白黒譜';
 $('video').textContent=drumExporting?'動画出力を中止':'縦型動画出力';
 const rows=drumGridRows(score),slots=drumGridSlots(C.barTicks(score,mi)),spans=C.eventSpans(score,mi,false),events=new Map(spans.map(s=>[s.start,s.event]));
 $('staff').innerHTML=R.render(notationScore(score),null,R.MOBILE,mi,'stroke-lab');
 const table=$('grid');table.replaceChildren();table.style.setProperty('--cols',String(slots.length));table.classList.toggle('compact',$('compact').checked);
 const make=(tag,txt,cls)=>{const e=document.createElement(tag);e.textContent=txt;if(cls)e.className=cls;return e;};
 table.append(make('span','打面','rowlabel'));
 for(const slot of slots){const label=make('span',slot.tick%C.TPQ===0?String(1+slot.tick/C.TPQ):drumGridSpec().actual?String(slot.slot+1):'·','beat');table.append(label);}
 rows.forEach((row,i)=>{
  const label=make('span',row[2],'rowlabel');label.style.color=row[3];table.append(label);
  for(const slot of slots){
   const event=events.get(slot.tick),hit=event?.type==='note'&&event.pitches.find(p=>drumPitchMatches(p,row));
   const b=make('button',hit?(hit.sticking||'●')+(event.articulations?.includes('accent')?'›':''):'','cell');
   b.style.setProperty('--pad',row[3]);b.dataset.tick=String(slot.tick);b.setAttribute('aria-pressed',String(!!hit));b.setAttribute('aria-label',row[2]+' '+(slot.tick/C.TPQ+1)+'拍');b.disabled=!slot.full;
   b.onclick=()=>attempt(()=>{selectedRow=i;toggleDrumGridHit(mi,slot.tick,row);const hit= C.eventSpans(score,mi,false).find(s=>s.start===slot.tick)?.event?.pitches?.find(p=>drumPitchMatches(p,row));if(hit)sound.audition([hit],C.soundName(score)).catch(()=>{});});
   table.append(b);
  }
 });
 const padHost=$('pads');padHost.replaceChildren(...rows.map((row,i)=>{const b=make('button',row[2],'pad');b.dataset.pad=String(i);b.style.setProperty('--pad',row[3]);b.onclick=()=>attempt(async()=>{b.classList.add('hit');setTimeout(()=>b.classList.remove('hit'),85);await sound.audition([C.normalPitch(drumNewPitch(row,0))],C.soundName(score));});return b;}));
 scroll.scrollLeft=left;paintPlayback();
 const spec=drumGridSpec();$('gridHint').textContent=spec.actual?spec.actual+'連符 ('+spec.actual+':'+spec.normal+') · 空の拍から入力':'音価を変更しながら入力できます。既存の音符は保持します。';
 $('bars').replaceChildren(...score.measures.map((bar,i)=>{const b=make('button',String(i+1),i===mi?'chosen':'');b.onclick=()=>nav(i);return b;}));
 if(batteryOpen&&battery&&!batteryRecording)refreshBattery();
}
function play(forceAll=false){if(batteryRecording)return;if(playing){stopAudio();return;}const ensemble=batteryOpen&&marching(score.instrument),parts=ensemble?getBatteryParts():[score],offsets=C.measureOffsets(parts[0]),range=forceAll?'once':$('loop').value,from=forceAll||range==='all'?0:offsets[mi],to=range==='bar'?offsets[mi+1]:offsets.at(-1);
 attempt(()=>sound.play(parts,{from,to,rate:Number($('rate').value),loop:range==='bar'||range==='all',allowEmpty:true,metronome:{enabled:$('metro').checked,tempo:score.tempo},onProgress:p=>{position=p;if(p.measure!==mi){mi=p.measure;renderDrumGrid();}else paintPlayback();}}));}
function patterns(){fillSelect('pattern',[['','練習パターンを選ぶ'],...P.patterns.filter(p=>(patternGroup==='すべて'||p.group===patternGroup)&&(p.group!=='ドラムセット'||score.instrument==='ドラムセット')).map(p=>[p.id,p.label])],'');}
function wire(){
 fillSelect('instrument',P.presets.map(p=>[p.name,p.name]),score.instrument);
 fillSelect('duration',drumGridOptions(),drumGridDen);
 fillSelect('hand',[['auto','自動 R L'],['auto-tap','自動 r l'],['R','R フル右'],['L','L フル左'],['r','r タップ右'],['l','l タップ左'],['K','K キック'],['k','k 弱いキック'],['RF','RF 右足'],['LF','LF 左足'],['rf','rf 弱い右足'],['lf','lf 弱い左足'],['none','手順なし']],drumHand);
 fillSelect('group',['すべて',...new Set(P.patterns.map(p=>p.group))].map(g=>[g,g]),patternGroup);patterns();
 $('title').onchange=()=>attempt(()=>commit(C.withSettings(score,{title:$('title').value.trim()||'Untitled exercise'}),'曲名を変更'));
 $('instrument').onchange=()=>attempt(()=>{if($('instrument').value==='ドラムセット'&&batteryOpen)closeBattery();switchPart($('instrument').value);});
 $('tempo').onchange=()=>attempt(()=>commit(C.withSettings(score,{tempo:Number($('tempo').value)}),'テンポを変更'));
 $('meter').onchange=()=>attempt(()=>{const [num,den]=$('meter').value.split('/').map(Number);commit(C.setMeter(score,mi,[{num,den}],1),'拍子を変更');});
 $('duration').onchange=()=>{const v=$('duration').value;drumGridDen=v.startsWith('t')?v:Number(v);renderDrumGrid();};
 $('hand').onchange=()=>drumHand=$('hand').value;$('tool').onchange=()=>drumTool=$('tool').value;$('tech').onchange=()=>drumTechnique=$('tech').value;
 $('group').onchange=()=>{patternGroup=$('group').value;patterns();};$('pattern').onchange=()=>attempt(()=>{const id=$('pattern').value;if(id)drumPattern(mi,id);$('pattern').value='';});
 $('patternLength').onchange=()=>drumPatternLength=$('patternLength').value;
 $('prev').onclick=()=>nav(mi-1);$('next').onclick=()=>nav(mi+1);$('add').onclick=()=>attempt(()=>commit(C.addMeasure(score),'小節追加',null,score.measures.length));
 $('dup').onclick=()=>attempt(()=>{const next=C.addMeasure(score);next.measures[next.measures.length-1]=C.cloneMeasure(score.measures[mi]);commit(next,'小節複製',null,next.measures.length-1);});
 $('clear').onclick=()=>attempt(()=>{if(confirm('現在の小節を消去しますか？'))commit({...score,measures:score.measures.map((b,i)=>i===mi?{...b,events:[]}:b)},'小節を消去');});
 $('undo').onclick=()=>restore(undo,redo);$('redo').onclick=()=>restore(redo,undo);
 $('compact').onchange=renderDrumGrid;$('color').onclick=()=>attempt(()=>commit(C.withSettings(score,{drumColors:score.drumColors===false}),'配色を変更'));
 $('play').onclick=()=>play();$('rate').onchange=()=>{if(playing){stopAudio();play();}};$('stop').onclick=stopAudio;
 $('new').onclick=()=>{if(confirm('編成を含めて新しい楽譜を開始しますか？')){closeBattery();batteryParts={};drillSets=[];drillIndex=0;undo=[];redo=[];score=fresh(score.instrument);mi=0;save();renderDrumGrid();}};
 $('save').onclick=()=>download(JSON.stringify({schema:'stroke-lab.project.v2',active:score.instrument,parts:batteryParts,counts:batteryCounts,drill:drillSets},null,2),'StrokeLab.json','application/json');
 $('open').onchange=()=>attempt(async()=>{const file=$('open').files[0];if(!file)return;const next=JSON.parse(await file.text());if(next.schema==='stroke-lab.project.v2'){const entries=Object.entries(next.parts||{});if(!entries.length||!next.parts[next.active]||entries.some(([name,p])=>!P.preset(name)||p.instrument!==name||p.clef!=='percussion'||C.validateScore(p).length))throw Error('プロジェクト形式が不正です');closeBattery();batteryParts=next.parts;batteryCounts={...batteryCounts,...next.counts};drillSets=cleanDrill(next.drill);drillIndex=0;score=next.parts[next.active];batteryParts=mergePart(score);undo=[];redo=[];mi=0;save();renderDrumGrid();showToast('編成を読み込みました');}else{if(next.clef!=='percussion'||!P.preset(C.soundName(next)))throw Error('対応する打楽器の楽譜を選んでください');commit(next,'読み込み完了',null,0);}patterns();$('open').value='';});
 $('xml').onclick=()=>attempt(()=>download(window.KanadeExport.musicXML(notationScore(score)),'StrokeLab.musicxml','application/xml'));
 $('syncPerformance').onclick=()=>attempt(()=>{
   const parts=marching(score.instrument)?getBatteryParts():[canonicalPart()];
   window.KanadeVideoSync.open(parts.map(notationScore),parts.findIndex(part=>part.instrument===score.instrument));
 });
 $('midi').onclick=()=>attempt(()=>download(window.KanadeMIDIExport.encode([score]),'StrokeLab.mid','audio/midi'));
 $('wav').onclick=()=>attempt(async()=>{const engine=new window.KanadeAudio.Engine();const buffer=await engine.renderAudio([score],mix,m=>showToast(m));download(window.KanadeAudioExport.wave(buffer),'StrokeLab.wav','audio/wav');showToast('WAV出力完了');});
 $('print').onclick=()=>attempt(()=>{const host=$('printScore');host.innerHTML=R.render(notationScore(score),null,R.PAGE,null,'print');window.print();});
 $('video').onclick=()=>attempt(()=>{if(drumExporting)drumAbort?.abort();else return exportDrumVideo(mi,score.measures.length-mi);});
 document.addEventListener('keydown',e=>{if(/INPUT|SELECT|TEXTAREA/.test(e.target.tagName))return;if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?restore(redo,undo):restore(undo,redo);}if(e.code==='Space'){e.preventDefault();play();}if(e.key==='ArrowLeft')nav(mi-1);if(e.key==='ArrowRight')nav(mi+1);});
}

function refreshBattery(){
 if(!battery||!batteryOpen||batteryRecording)return;
 if(batteryDirty){battery.setParts(getBatteryParts(),batteryCounts);batteryDirty=false;}
 battery.setFocus($('batteryFocus').value,score.instrument);battery.setDrill(drillSets);battery.setMotion($('batteryMotion').value,$('batteryPerformance').value);battery.progress(position,mi);
 // The SVG image decodes asynchronously. Redraw once when idle.
 if(!playing)battery.prepareCurrent(mi).then(()=>{if(batteryOpen&&!playing&&!batteryRecording)battery.progress(null,mi);}).catch(e=>$('batteryStatus').textContent=e.message);
}
async function openBattery(){
 if(batteryOpen)return;
 ensureBattery();$('batteryPanel').hidden=false;batteryOpen=true;$('batteryStatus').textContent='3Dを読み込み中';
 try{if(!battery)battery=await Battery.create($('batteryCanvas'));if(!batteryOpen)return;for(const [key,id] of [['snare','countSnare'],['tenor','countTenor'],['cymbal','countCymbal']])$(id).value=batteryCounts[key];batteryDirty=true;refreshBattery();$('batteryStatus').textContent='3Dバッテリー準備完了';$('batteryPanel').scrollIntoView({block:'start',behavior:'smooth'});}
 catch(e){closeBattery();showToast('3Dを起動できません：'+e.message,true);}
}
function closeBattery(){if(batteryRecording){batteryAbort?.abort();return;}if(!batteryOpen)return;stopAudio();batteryOpen=false;$('batteryPanel').hidden=true;}
async function recordBattery(){
 if(batteryRecording){batteryAbort?.abort();return;}
 if(!battery||!batteryOpen)throw Error('3Dバッテリーを開いてください');
 if(!window.MediaRecorder||!HTMLCanvasElement.prototype.captureStream)throw Error('このブラウザは動画出力に非対応です');
 const parts=getBatteryParts(),plan=Play.region(Play.compile(parts));if(!plan.events.length)throw Error('書き出す音符がありません');if(plan.duration>120)throw Error('動画は120秒以内にしてください');
 stopAudio();const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio)throw Error('音声出力に非対応です');
 const ctx=new Audio(),aborter=new AbortController(),signal=aborter.signal;let source,stream,recorder,raf=0,visibility;
 batteryRecording=true;batteryAbort=aborter;$('batteryRecord').textContent='録画を中止';
 const stop=()=>{if(recorder?.state==='recording')recorder.stop();try{source?.stop();}catch(_){}};
 signal.addEventListener('abort',stop,{once:true});
 visibility=()=>{if(document.hidden)aborter.abort();};document.addEventListener('visibilitychange',visibility);
 const canvas=$('batteryCanvas'),original=[canvas.width,canvas.height],size=Number($('batteryQuality').value);
 try{
  await ctx.resume();$('batteryStatus').textContent='音声・楽譜を準備中';
  battery.setParts(parts,batteryCounts);battery.setFocus($('batteryFocus').value,score.instrument);battery.setDrill(drillSets);battery.setMotion($('batteryMotion').value,'high');
  await battery.prepareStaff();
  const engine=new window.KanadeAudio.Engine(),buffer=await engine.renderAudio(parts,mix,m=>$('batteryStatus').textContent=m);
  if(signal.aborted)throw Error('録画を中止しました');
  canvas.width=size;canvas.height=Math.round(size*16/9);battery.draw(-.01,plan,0,0);
  const dest=ctx.createMediaStreamDestination();source=ctx.createBufferSource();source.buffer=buffer;source.connect(dest);stream=canvas.captureStream(30);for(const track of dest.stream.getAudioTracks())stream.addTrack(track);
  const mime=['video/mp4;codecs=avc1.42001E,mp4a.40.2','video/webm;codecs=vp8,opus','video/mp4','video/webm'].find(m=>MediaRecorder.isTypeSupported(m));
  recorder=new MediaRecorder(stream,mime?{mimeType:mime,videoBitsPerSecond:size===1080?6000000:3500000}:undefined);
  const chunks=[],done=new Promise((res,rej)=>{recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};recorder.onstop=()=>res(new Blob(chunks,{type:recorder.mimeType||mime||'video/webm'}));recorder.onerror=e=>rej(e.error||Error('録画に失敗'));});
  recorder.start(500);const origin=ctx.currentTime+.08;source.start(origin);
  const frame=()=>{if(signal.aborted)return;const elapsed=ctx.currentTime-origin;battery.draw(elapsed,plan);$('batteryStatus').textContent='録画中 '+Math.min(100,Math.max(0,Math.round(elapsed/buffer.duration*100)))+'%';if(elapsed<buffer.duration+.15)raf=requestAnimationFrame(frame);else stop();};raf=requestAnimationFrame(frame);
  const blob=await done;if(signal.aborted)throw Error('録画を中止しました');if(!blob.size)throw Error('動画データが空です');download(blob,'StrokeLab-Drumline.'+(blob.type.includes('mp4')?'mp4':'webm'),blob.type);$('batteryStatus').textContent='動画を出力しました';
 }finally{cancelAnimationFrame(raf);stop();stream?.getTracks().forEach(t=>t.stop());document.removeEventListener('visibilitychange',visibility);await ctx.close().catch(()=>{});canvas.width=original[0];canvas.height=original[1];batteryRecording=false;batteryAbort=null;$('batteryRecord').textContent='3D 縦型動画出力';batteryDirty=true;refreshBattery();}
}
function batteryDemo(){
 if(batteryRecording)return;
 if(Object.values(batteryParts).filter(p=>marching(p.instrument)).some(p=>p.measures.some(b=>b.events.some(e=>e.type==='note')))&&!confirm('バッテリー4パートを2小節のサンプル譜に置き換えますか？'))return;
 stopAudio();const base=fresh(Battery.sections[0].name);base.title='Battery split exercise';base.tempo=112;
 const reference=C.addMeasure(base),next={...batteryParts};
 for(const sec of Battery.sections){
  const p=emptyPart(sec.name,reference),rows=drumGridRows(p);
  for(let m=0;m<2;m++){
   if(sec.key==='snare')p.measures[m].events=buildDrumPattern(p,m,P.pattern('paradiddle'),m*16).events;
   else if(sec.key==='tenor')p.measures[m].events=buildDrumPattern(p,m,P.pattern('around'),m*16).events;
   else if(sec.key==='bass'){
    p.measures[m].events=Array.from({length:8},(_,i)=>{
     const indices=m===0?[i%5]:i%2?[0,1,2,3,4]:[4-i%5];
     const pitches=indices.map((j,k)=>drumNewPitch(rows[j],k,i%2?'L':'R')),n=C.makeNote(pitches[0],8);n.pitches=C.normalizeChord(pitches);return n;
    });
   }else p.measures[m].events=Array.from({length:4},(_,i)=>i%2===0?C.makeNote(drumNewPitch(rows[2],i,'R'),4):C.makeRest(4));
  }
  const errors=C.validateScore(p);if(errors.length)throw Error(errors[0]);next[p.instrument]=p;
 }
 batteryParts=next;score=next[Battery.sections[2].name];mi=0;undo=[];redo=[];$('batteryFocus').value='bass';save();patterns();renderDrumGrid();showToast('バッテリーのサンプル譜を生成しました');
}
function cleanDrill(value){if(!Array.isArray(value))return [];return value.slice(0,200).filter(s=>Number.isFinite(s.beat)&&s.beat>=0&&s.points&&typeof s.points==='object').map(s=>({beat:s.beat,points:Object.fromEntries(Object.entries(s.points).filter(([id,p])=>/^(SD|TD|BD|CY)\d{2}$/.test(id)&&Number.isFinite(p?.x)&&Number.isFinite(p?.z)).map(([id,p])=>[id,{x:Math.max(-15,Math.min(15,p.x)),z:Math.max(-10,Math.min(10,p.z))}]))})).sort((a,b)=>a.beat-b.beat).filter((s,i,a)=>i===0||s.beat>a[i-1].beat);}
function drillMembers(){return Battery.members(getBatteryParts(),batteryCounts);}
function drillInitial(){return {beat:0,points:Object.fromEntries(drillMembers().map(m=>[m.id,{x:m.x,z:0}]))};}
function drillChanged(){save();renderDrill();refreshBattery();}
function renderDrill(){
 if($('drillEditor').hidden)return;
 if(!drillSets.length)drillSets=[drillInitial()];
 drillIndex=Math.min(drillIndex,drillSets.length-1);
 const set=drillSets[drillIndex],list=drillMembers(),field=$('drillField'),NS='http://www.w3.org/2000/svg';
 fillSelect('drillSet',drillSets.map((s,i)=>[i,'Set '+(i+1)+' / '+s.beat+' count']),drillIndex);$('drillBeat').value=set.beat;$('drillBeat').disabled=drillIndex===0;$('drillDelete').disabled=drillSets.length===1;
 field.replaceChildren();
 const el=(tag,attrs)=>{const e=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);field.append(e);return e;};
 for(let x=-15;x<=15;x++)el('line',{x1:x,y1:-10,x2:x,y2:10,stroke:'#89a5ad','stroke-opacity':x%5===0?.6:.2,'stroke-width':.045});
 for(let z=-10;z<=10;z++)el('line',{x1:-15,y1:z,x2:15,y2:z,stroke:'#89a5ad','stroke-opacity':z%5===0?.6:.2,'stroke-width':.045});
 const snap=(n,max)=>Math.max(-max,Math.min(max,Math.round(n/.625)*.625));
 for(const m of list){
  const p=set.points[m.id]||(set.points[m.id]={x:m.x,z:0});
  const prev=drillSets[drillIndex-1]?.points[m.id];if(prev)el('line',{x1:prev.x,y1:-prev.z,x2:p.x,y2:-p.z,stroke:'#d9c37e','stroke-width':.055,'stroke-dasharray':'.2 .15'});
  const circle=el('circle',{cx:p.x,cy:-p.z,r:.43,fill:'#'+m.color.toString(16).padStart(6,'0'),stroke:'#101820','stroke-width':.06});
  const label=el('text',{x:p.x,y:-p.z-.58,fill:'#fff','font-size':.44,'text-anchor':'middle','pointer-events':'none'});label.textContent=m.id;
  circle.style.cursor='grab';circle.onpointerdown=e=>{e.preventDefault();stopAudio();circle.setPointerCapture(e.pointerId);};
  circle.onpointermove=e=>{if(!circle.hasPointerCapture(e.pointerId))return;const pt=field.createSVGPoint();pt.x=e.clientX;pt.y=e.clientY;const q=pt.matrixTransform(field.getScreenCTM().inverse());p.x=snap(q.x,15);p.z=snap(-q.y,10);circle.setAttribute('cx',p.x);circle.setAttribute('cy',-p.z);label.setAttribute('x',p.x);label.setAttribute('y',-p.z-.58);};
  circle.onpointerup=circle.onpointercancel=()=>drillChanged();
 }
}
function wireDrill(){
 $('drillToggle').onclick=()=>{if(batteryRecording)return;$('drillEditor').hidden=!$('drillEditor').hidden;if(!$('drillEditor').hidden){stopAudio();renderDrill();drillChanged();}};
 $('drillSet').onchange=()=>{drillIndex=Number($('drillSet').value);renderDrill();};
 $('drillAdd').onclick=()=>attempt(()=>{if(batteryRecording)return;const last=drillSets.at(-1)||drillInitial();drillSets.push({beat:last.beat+8,points:C.copy(last.points)});drillIndex=drillSets.length-1;drillChanged();});
 $('drillDelete').onclick=()=>{if(batteryRecording||drillSets.length<2)return;drillSets.splice(drillIndex,1);drillSets[0].beat=0;drillIndex=Math.max(0,drillIndex-1);drillChanged();};
 $('drillBeat').onchange=()=>{const v=Number($('drillBeat').value),min=(drillSets[drillIndex-1]?.beat??-1)+1,max=(drillSets[drillIndex+1]?.beat??Infinity)-1;if(Number.isFinite(v)&&v>=min&&v<=max)drillSets[drillIndex].beat=v;drillChanged();};
 $('drillLine').onclick=()=>{if(batteryRecording)return;drillSets[drillIndex].points=drillInitial().points;drillChanged();};
}
function wireBattery(){
 wireDrill();
 $('batteryDemo').onclick=()=>attempt(batteryDemo);
 $('batteryOpen').onclick=()=>attempt(openBattery);$('batteryClose').onclick=closeBattery;
 for(const id of ['batteryFocus','batteryMotion','batteryPerformance'])$(id).onchange=()=>{if(batteryRecording)return;refreshBattery();};
 for(const [key,id] of [['snare','countSnare'],['tenor','countTenor'],['cymbal','countCymbal']])$(id).onchange=()=>attempt(()=>{if(batteryRecording)return;stopAudio();batteryCounts[key]=Math.max(0,Math.min(12,Math.round(Number($(id).value)||0)));$(id).value=batteryCounts[key];save();refreshBattery();});
 $('batteryPlay').onclick=()=>play(true);$('batteryStop').onclick=stopAudio;$('batteryRecord').onclick=()=>attempt(recordBattery);
}

loadBattery();score=load();batteryParts[score.instrument]=score;wire();wireBattery();renderDrumGrid();save();window.__strokeLabReady=true;
})();
