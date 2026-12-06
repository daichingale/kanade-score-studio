(function(root,factory){
  const api=factory(root.KanadeCore||(typeof require==='function'?require('./core.js'):null));
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.KanadeEditing=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(C){
  'use strict';
  function check(score){const errors=C.validateScore(score);if(errors.length)throw new Error(errors[0]);return score;}
  function slot(score,caret){
    const span=C.eventSpans(score,caret.mi)[caret.index];
    if(!span)throw new Error('選択位置が不正です');
    const base=C.measureOffsets(score)[caret.mi];
    return {...span,mi:caret.mi,start:base+span.start,end:base+span.end};
  }
  function entries(score,start,end,implicit=true){
    const offsets=C.measureOffsets(score),out=[];
    if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<=start||end>offsets.at(-1))throw new Error('選択範囲が不正です');
    for(let mi=C.locateTick(offsets,start).mi;mi<=C.locateTick(offsets,end-1).mi;mi++)
      for(const span of C.eventSpans(score,mi,implicit)){
        const from=offsets[mi]+span.start,to=offsets[mi]+span.end;
        if(from<end&&to>start)out.push({...span,mi,start:from,end:to});
      }
    return out;
  }
  function transform(score,ids,fn){
    const pending=new Set(ids);if(!pending.size)return score;
    const next={...score,measures:score.measures.slice()};
    score.measures.forEach((m,mi)=>{
      let events=null;
      m.events.forEach((event,index)=>{
        if(!pending.has(event.id))return;
        pending.delete(event.id);const edited=fn(C.copy(event));
        if(!edited||edited.id!==event.id)throw new Error('イベントIDの変更はできません');
        if(!events)events=m.events.slice();events[index]=edited;
      });
      if(events)next.measures[mi]={...m,events};
    });
    if(pending.size)throw new Error('選択した音符が見つかりません');
    return check(next);
  }
  function transpose(score,ids,amount,chromatic=false){
    return transform(score,ids,event=>{
      if(event.type!=='note')return event;
      event.pitches=C.normalizeChord(event.pitches.map(p=>{
        if(!chromatic){const n=C.diatonicNumber(p)+amount;return {...p,step:C.STEPS[((n%7)+7)%7],octave:Math.floor(n/7)-1};}
        if(![-1,1].includes(amount))throw new Error('半音の移動量が不正です');
        if(Math.abs(p.alter+amount)<=2)return {...p,alter:p.alter+amount};
        const midi=C.pitchMidi(p)+amount,pc=((midi%12)+12)%12;
        const step=(amount>0?['C','C','D','D','E','F','F','G','G','A','A','B']:['C','D','D','E','E','F','G','G','A','A','B','B'])[pc];
        return {...p,step,octave:Math.floor(midi/12)-1,alter:pc-(C.pitchMidi({step,octave:0,alter:0})-12)};
      }));return event;
    });
  }
  function clearRange(score,start,end){
    const spans=entries(score,start,end,false);
    const notes=spans.filter(s=>s.event.type==='note');
    if(notes.some(s=>s.start<start||s.end>end))throw new Error('音符全体を選択してください');
    const offsets=C.measureOffsets(score);
    const fullBars=new Set(spans.filter(span=>start<=offsets[span.mi]&&end>=offsets[span.mi+1]).map(span=>span.mi));
    const next=transform(score,notes.filter(span=>!fullBars.has(span.mi)).map(span=>span.event.id),
      event=>({...C.restFor(event),id:event.id}));
    if(!fullBars.size)return next;
    return check({...next,measures:next.measures.map((bar,mi)=>fullBars.has(mi)?{...bar,events:[]}:bar)});
  }
  function freshEvent(event){
    const next=C.copy(event);next.id=C.uid();
    next.pitches=next.pitches.map(p=>({...p,id:C.uid()}));
    delete next.noteBackup;
    if(event.type==='rest'&&event.noteBackup?.type==='note'){
      next.noteBackup=C.copy(event.noteBackup);next.noteBackup.id=next.id;
      next.noteBackup.pitches=next.noteBackup.pitches.map(p=>({...p,id:C.uid()}));delete next.noteBackup.noteBackup;
    }
    return next;
  }
  function copyRange(score,start,end){
    const events=[];
    for(const s of entries(score,start,end)){
      if(s.start<start||s.end>end)throw new Error('コピーする音符・休符全体を選択してください');
      events.push({offset:s.start-start,event:C.copy(s.event)});
    }
    const first=events[0]?.event,last=events.at(-1)?.event;
    if(first?.tuplet?.index>0||last?.tuplet&&C.tupletEnd(last)!==last.tuplet.actual)
      throw new Error('コピーする連符全体を選択してください');
    return {schema:'kanade.clip.v1',duration:end-start,events,
      source:{transposition:score.transposition||'concert',unpitched:score.clef==='percussion'}};
  }
  function pastePitch(pitch,from,to,key){
    const midi=C.pitchMidi(pitch)+from.chromatic+12*from.octave-to.chromatic-12*to.octave;
    const diatonic=C.diatonicNumber(pitch)+from.diatonic+7*from.octave-to.diatonic-7*to.octave;
    const spelling=n=>{
      const step=C.STEPS[((n%7)+7)%7],octave=Math.floor(n/7)-1;
      return {...pitch,step,octave,alter:midi-C.pitchMidi({step,octave,alter:0})};
    };
    const valid=p=>p.octave>=0&&p.octave<=8&&Math.abs(p.alter)<=2;
    const preferred=spelling(diatonic);
    if(valid(preferred))return preferred;
    const options=[-2,-1,1,2].map(delta=>spelling(diatonic+delta)).filter(valid);
    options.sort((a,b)=>Math.abs(a.alter-C.keyAlter(a.step,key))-Math.abs(b.alter-C.keyAlter(b.step,key)));
    if(!options.length)throw Error('貼り付ける音が記譜できる音域を超えています');
    return options[0];
  }
  function convertClipboardEvent(event,source,score){
    const next=freshEvent(event);
    if(!source)return next;
    const from=C.TRANSPOSITIONS[source.transposition],to=C.transposition(score);
    const unpitched=score.clef==='percussion';
    if(!from||typeof source.unpitched!=='boolean')throw Error('コピー元の移調設定が不正です');
    if(source.unpitched!==unpitched&&(next.pitches.length||next.noteBackup))
      throw Error('音程のある譜表と無音程打楽器の間では音符を貼り付けられません');
    if(unpitched||from===to)return next;
    for(const item of [next,next.noteBackup].filter(Boolean))
      item.pitches=C.normalizeChord(item.pitches.map(pitch=>pastePitch(pitch,from,to,score.key)));
    return next;
  }
  function restSpans(start,length){
    let cursor=start;return C.fillRests(length).map(r=>{const span={start:cursor,event:C.makeRest(r.den,r.dots)};cursor+=C.durationTicks(r.den,r.dots);return span;});
  }
  function pasteRange(score,fragment,at,{protectNotes=false,splitNotes=false}={}){
    if(fragment?.schema!=='kanade.clip.v1'||!Number.isInteger(fragment.duration)||fragment.duration<=0||!Array.isArray(fragment.events)||fragment.events.length>20000||!Number.isInteger(at)||at<0)throw new Error('貼り付けデータが不正です');
    const end=at+fragment.duration;
    let next=score;
    const offsets=C.measureOffsets(next);
    while(offsets.at(-1)<end){
      next=C.addMeasure(next);
      offsets.push(offsets.at(-1)+C.barTicks(next,next.measures.length-1));
    }
    let cursor=0;
    const placed=new Map();let firstId=null;
    for(const item of fragment.events){
      const length=C.eventTicks(item.event);
      if(item.offset!==cursor||!['note','rest'].includes(item.event.type))throw new Error('貼り付けデータの拍位置が不正です');
      cursor+=length;if(cursor>fragment.duration)throw new Error('貼り付けデータの長さが不正です');
      let from=at+item.offset,remaining=length;
      const target=C.locateTick(offsets,from).mi;
      if((item.event.tuplet||item.event.type==='note'&&!splitNotes)&&from+length>offsets[target+1])throw new Error('音符が小節線を越えます。小節の先頭など、音価が収まる位置へ貼り付けてください');
      const converted=convertClipboardEvent(item.event,fragment.source,score);
      while(remaining){
        const mi=C.locateTick(offsets,from).mi,size=Math.min(remaining,offsets[mi+1]-from);
        let pieces;
        if(size===length)pieces=[{start:from,event:converted}];
        else if(item.event.type==='rest')pieces=restSpans(from,size);
        else{
          let tick=from;
          pieces=C.exactDurations(size).map(({den,dots})=>{
            const onset=tick,first=onset===at+item.offset;
            const event={...(first?converted:freshEvent(converted)),den,dots,
              tieStop:!first||!!converted.tieStop,
              tieStart:onset+C.durationTicks(den,dots)<at+item.offset+length||!!converted.tieStart};
            if(!first){delete event.articulations;delete event.lyric;delete event.beamBreak;}
            tick+=C.durationTicks(den,dots);
            return {start:onset,event};
          });
        }
        if(!placed.has(mi))placed.set(mi,[]);
        placed.get(mi).push(...pieces);if(!firstId)firstId=pieces[0].event.id;
        from+=size;remaining-=size;
      }
    }
    if(cursor!==fragment.duration)throw new Error('貼り付けデータの長さが不正です');
    next={...next,measures:next.measures.slice()};
    for(let mi=C.locateTick(offsets,at).mi;mi<=C.locateTick(offsets,end-1).mi;mi++){
      const spans=[...(placed.get(mi)||[])];
      for(const s of C.eventSpans(next,mi,false)){
        const from=offsets[mi]+s.start,to=offsets[mi]+s.end;
        if(to<=at||from>=end){spans.push({start:from,event:s.event});continue;}
        if(protectNotes&&(s.event.type==='note'||s.event.tuplet))throw Error('貼り付け先に音符や連符があります。空いている位置を選んでください');
        if((s.event.type==='note'||s.event.tuplet)&&(from<at||to>end))throw new Error('貼り付け先の音符の途中で範囲が切れます。音符全体に収まる位置を選んでください');
        if(from<at)spans.push(...restSpans(from,at-from));
        if(to>end)spans.push(...restSpans(end,to-end));
      }
      spans.sort((a,b)=>a.start-b.start);let tick=offsets[mi];const events=[];
      for(const s of spans){
        if(s.start<tick)throw new Error('貼り付けの音符が重なっています');
        if(s.start>tick)events.push(...restSpans(tick,s.start-tick).map(s=>s.event));
        events.push(s.event);tick=s.start+C.eventTicks(s.event);
      }
      next.measures[mi]={...next.measures[mi],events};
    }
    return {score:check(next),firstId,start:at,end};
  }
  function insertMeasures(score,index,count=1){
    if(!Number.isInteger(index)||index<0||index>score.measures.length||!Number.isInteger(count)||count<1||score.measures.length+count>500)throw new Error('挿入する小節数・位置が不正です');
    if(index===score.measures.length){
      let next=score;
      for(let i=0;i<count;i++)next=C.addMeasure(next);
      return check(next);
    }
    const time=C.timeAt(score,index);
    const measures=Array.from({length:count},()=>({id:C.uid(),events:[],...(!C.sameTime(time,score.time)?{time}:{})}));
    return check({...score,measures:[...score.measures.slice(0,index),...measures,...score.measures.slice(index)]});
  }
  function duplicateMeasures(score,first,last){
    if(!Number.isInteger(first)||!Number.isInteger(last)||first<0||last<first||last>=score.measures.length||score.measures.length+last-first+1>500)throw new Error('複製する小節数・位置が不正です');
    const copies=score.measures.slice(first,last+1).map(C.cloneMeasure);
    return check({...score,measures:[...score.measures.slice(0,last+1),...copies,...score.measures.slice(last+1)]});
  }
  function removeMeasures(score,first,last){
    if(!Number.isInteger(first)||!Number.isInteger(last)||first<0||last<first||last>=score.measures.length)throw new Error('削除する小節の位置が不正です');
    const measures=[...score.measures.slice(0,first),...score.measures.slice(last+1)];
    return check({...score,measures:measures.length?measures:[{id:C.uid(),events:[]}]});
  }
  function measureHasNotes(bar){return !!bar?.events?.some(event=>event.type==='note');}
  function replaceMeasure(score,mi,bar){
    const measures=score.measures.slice();
    measures[mi]=bar;
    return {...score,measures};
  }
  function collapseToWholeRest(score,mi){
    const bar=score.measures[mi];
    if(!bar||measureHasNotes(bar)||!bar.events.length)return score;
    return replaceMeasure(score,mi,{...bar,events:[]});
  }
  function deleteWritten(score,mi,index){
    const event=score.measures[mi]?.events[index];
    if(!event)throw new Error('削除する音符・休符がありません');
    let next=C.deleteEvent(score,event.id);
    if(event.type==='note'&&!measureHasNotes(next.measures[mi]))next=collapseToWholeRest(next,mi);
    return {score:check(next),event};
  }
  function caretAfterDelete(score,mi,index,forward,type){
    const events=score.measures[mi].events;
    if(!events.length)return {mi,index:0,selectedId:null};
    if(type==='note'&&!forward){
      let previous=Math.min(index-1,events.length-1);
      while(previous>=0&&events[previous].type!=='note')previous--;
      if(previous>=0)return {mi,index:previous,selectedId:events[previous].id};
    }
    if(type==='note'&&forward){
      const nextNote=events.findIndex((event,at)=>at>=index&&event.type==='note');
      if(nextNote>=0)return {mi,index:nextNote,selectedId:events[nextNote].id};
    }
    const spans=C.eventSpans(score,mi);
    const at=Math.min(Math.max(index,0),Math.max(spans.length-1,0));
    return {mi,index:at,selectedId:events[at]?.id||null};
  }
  function noteIndexFrom(events,forward){
    if(forward)return events.findIndex(event=>event.type==='note');
    for(let index=events.length-1;index>=0;index--)if(events[index].type==='note')return index;
    return -1;
  }
  function crossDelete(score,mi,forward){
    const dir=forward?1:-1;
    let target=mi+dir;
    while(target>=0&&target<score.measures.length&&!measureHasNotes(score.measures[target]))target+=dir;
    if(target<0||target>=score.measures.length)return {score,mi,index:0,selectedId:null,crossed:false};
    const index=noteIndexFrom(score.measures[target].events,forward);
    const removed=deleteWritten(score,target,index);
    return {...caretAfterDelete(removed.score,target,index,forward,'note'),score:removed.score,crossed:true};
  }
  // One Delete/Backspace step. An empty or rest-only measure continues into the next or previous measure.
  function deleteStep(score,mi,index,{forward=false}={}){
    if(!score.measures[mi])throw new Error('小節がありません');
    const events=score.measures[mi].events||[];
    if(!measureHasNotes(score.measures[mi]))return crossDelete(score,mi,!!forward);
    if(events[index]){
      const removed=deleteWritten(score,mi,index);
      return {...caretAfterDelete(removed.score,mi,index,!!forward,removed.event.type),score:removed.score,crossed:false};
    }
    if(forward){
      const nextNote=events.findIndex((event,at)=>at>=index&&event.type==='note');
      if(nextNote>=0)return deleteStep(score,mi,nextNote,{forward:true});
      const spans=C.eventSpans(score,mi);
      return {score,mi,index:Math.max(0,spans.length-1),selectedId:null,crossed:false};
    }
    let previous=Math.min(index,events.length)-1;
    while(previous>=0&&events[previous].type!=='note'&&events[previous].type!=='rest')previous--;
    if(previous>=0)return deleteStep(score,mi,previous,{forward:false});
    return crossDelete(score,mi,false);
  }
  function bounds(score,first,last){
    if(!Number.isInteger(first)||!Number.isInteger(last)||first<0||last<first||last>=score.measures.length)
      throw new Error('小節の範囲を確認してください');
  }
  function repeatForward(score,first,last){
    bounds(score,first,last);
    const count=last-first+1;
    if(last+1+count>500)throw new Error('小節数の上限です');
    let next=score;
    while(next.measures.length<last+1+count)next=C.addMeasure(next);
    const measures=next.measures.slice();
    for(let i=0;i<count;i++){
      const cloned=C.cloneMeasure(next.measures[first+i]);
      const dest=measures[last+1+i];
      const bar={...dest,events:cloned.events};
      if(cloned.voice2?.length)bar.voice2=cloned.voice2;else delete bar.voice2;
      if(cloned.staff2?.length)bar.staff2=cloned.staff2;else delete bar.staff2;
      if(cloned.staff2Voice?.length)bar.staff2Voice=cloned.staff2Voice;else delete bar.staff2Voice;
      measures[last+1+i]=bar;
    }
    return check({...next,measures});
  }
  function fillWithRests(score,first,last){
    bounds(score,first,last);
    if(!score.measures.slice(first,last+1).some(bar=>bar.events.length))return score;
    const measures=score.measures.slice();
    for(let mi=first;mi<=last;mi++)if(measures[mi].events.length)measures[mi]={...measures[mi],events:[]};
    return check({...score,measures});
  }
  function respellPitch(pitch){
    const midi=C.pitchMidi(pitch),options=[];
    for(const step of C.STEPS)for(const alter of [-2,-1,0,1,2])for(const octave of [pitch.octave-1,pitch.octave,pitch.octave+1]){
      if(octave<0||octave>8)continue;
      if(C.pitchMidi({step,alter,octave})!==midi)continue;
      if(!options.some(item=>item.step===step&&item.alter===alter&&item.octave===octave))options.push({step,alter,octave});
    }
    const simple=options.filter(item=>Math.abs(item.alter)<=1);
    const pool=simple.length>1?simple:options;
    const index=pool.findIndex(item=>item.step===pitch.step&&item.alter===pitch.alter&&item.octave===pitch.octave);
    const next=pool[(index+1)%pool.length]||pool[0];
    if(!next)return pitch;
    return {...pitch,step:next.step,alter:next.alter,octave:next.octave};
  }
  function pitchRank(event){
    return event.pitches.map((pitch,index)=>({pitch,index,midi:C.pitchMidi(pitch)}))
      .sort((a,b)=>a.midi-b.midi||a.index-b.index);
  }
  function filteredIndexes(event,mode){
    if(event.type!=='note')return [];
    if(mode!=='top'&&mode!=='bottom'||event.pitches.length<2)return event.pitches.map((_,index)=>index);
    const ranked=pitchRank(event);
    return [mode==='top'?ranked.at(-1).index:ranked[0].index];
  }
  function respell(score,ids,mode){
    return transform(score,ids,event=>{
      if(event.type!=='note')return event;
      const chosen=new Set(filteredIndexes(event,mode));
      event.pitches=C.normalizeChord(event.pitches.map((pitch,index)=>chosen.has(index)?respellPitch(pitch):pitch));
      if(!mode&&event.graces)event.graces=event.graces.map(respellPitch);
      return event;
    });
  }
  function shiftPitches(pitches,amount,chromatic){
    const carrier={schema:'kanade.web.v1',id:'filter',title:'',composer:'',instrument:'',clef:'treble',
      time:{num:4,den:4},key:0,tempo:100,measures:[{id:'m',events:[{id:'n',type:'note',den:4,dots:0,pitches:pitches.map(pitch=>({...pitch}))}]}]};
    return transpose(carrier,['n'],amount,chromatic).measures[0].events[0].pitches;
  }
  function transposeFiltered(score,ids,amount,chromatic,mode){
    if(mode!=='top'&&mode!=='bottom')return transpose(score,ids,amount,chromatic);
    return transform(score,ids,event=>{
      if(event.type!=='note')return event;
      const indexes=filteredIndexes(event,mode);
      const moved=new Map(indexes.map(index=>[index,shiftPitches([event.pitches[index]],amount,chromatic)[0]]));
      event.pitches=C.normalizeChord(event.pitches.map((pitch,index)=>moved.has(index)?{...moved.get(index),id:pitch.id}:pitch));
      return event;
    });
  }
  function deleteFiltered(score,start,end,mode){
    if(mode!=='top'&&mode!=='bottom')return clearRange(score,start,end);
    const spans=entries(score,start,end,false).filter(span=>span.event.type==='note');
    return transform(score,spans.map(span=>span.event.id),event=>{
      if(event.pitches.length<2)return {...C.restFor(event),id:event.id};
      const drop=filteredIndexes(event,mode)[0];
      event.pitches=C.normalizeChord(event.pitches.filter((_,index)=>index!==drop));
      return event;
    });
  }
  function beatSize(time){return C.WHOLE/time.den*(time.den===8&&time.num>=6&&time.num%3===0?3:1);}
  function rebeam(score,first,last){
    bounds(score,first,last);
    const measures=score.measures.slice();
    let changed=false;
    for(let mi=first;mi<=last;mi++){
      const beat=beatSize(C.timeAt(score,mi));
      let tick=0,local=false;
      const events=measures[mi].events.map(event=>{
        const start=tick;tick+=C.eventTicks(event);
        return {event:C.copy(event),start};
      });
      const groups=new Map();
      for(const item of events){
        const event=item.event;
        if(event.type!=='note'||event.den<8||event.tuplet)continue;
        const bucket=Math.floor(item.start/beat);
        if(!groups.has(bucket))groups.set(bucket,[]);
        groups.get(bucket).push(event);
      }
      for(const group of groups.values()){
        if(group.length<2)continue;
        const directions=new Set(group.map(event=>event.stemDirection).filter(Boolean));
        for(const event of group){
          if(event.beamBreak){delete event.beamBreak;local=true;}
          if(directions.size>1&&event.stemDirection){delete event.stemDirection;local=true;}
        }
      }
      if(local){measures[mi]={...measures[mi],events:events.map(item=>item.event)};changed=true;}
    }
    return changed?check({...score,measures}):score;
  }
  function soundingMidi(pitch,part){return C.pitchMidi(pitch)+(part.clef==='percussion'?0:C.soundingOffset(part));}
  function writtenFromSounding(midi,part){
    if(part.clef==='percussion')throw new Error('無音程の打楽器とは和音を分けたりまとめたりできません');
    const written=midi-C.soundingOffset(part);
    return C.transposePitch({id:C.uid(),step:'C',octave:4,alter:0},written-C.pitchMidi({step:'C',octave:4,alter:0}),(part.key||0)<0);
  }
  function partCopies(document){
    return C.scoreParts(document).map(part=>({...part,measures:part.measures.slice()}));
  }
  function assemble(document,parts,from,to){
    let next=document;
    for(let index=from;index<=to;index++)next=C.replaceScorePart(next,index,check(parts[index]));
    return next;
  }
  function explode(document,partIndex,first,last){
    const parts=partCopies(document);
    bounds(parts[partIndex],first,last);
    if(parts[partIndex].clef==='percussion')throw new Error('無音程の打楽器とは和音を分けたりまとめたりできません');
    let width=1;
    for(let mi=first;mi<=last;mi++)for(const event of parts[partIndex].measures[mi].events)
      if(event.type==='note')width=Math.max(width,event.pitches.length);
    if(width<2)throw new Error('分ける和音がこの範囲にありません');
    if(partIndex+width>parts.length)throw new Error('受け取るパートが足りません。先にパートを追加してください');
    for(let index=partIndex;index<partIndex+width;index++)if(parts[index].clef==='percussion')
      throw new Error('無音程の打楽器とは和音を分けたりまとめたりできません');
    for(let index=partIndex+1;index<partIndex+width;index++)for(let mi=first;mi<=last;mi++)
      if(parts[index].measures[mi].events.some(event=>event.type==='note'))
        throw new Error('受け取るパートの小節に音符があります。空の小節を選んでください');
    for(let mi=first;mi<=last;mi++){
      const layers=Array.from({length:width},()=>[]);
      for(const event of parts[partIndex].measures[mi].events){
        if(event.type!=='note'||event.pitches.length<2){
          layers[0].push(C.copy(event));
          for(let layer=1;layer<width;layer++)layers[layer].push(C.makeRest(event.den,event.dots));
          continue;
        }
        const ranked=event.pitches.map(pitch=>({pitch,midi:soundingMidi(pitch,parts[partIndex])}))
          .sort((a,b)=>b.midi-a.midi||C.diatonicNumber(b.pitch)-C.diatonicNumber(a.pitch));
        ranked.forEach((item,layer)=>{
          const note=C.copy(event);
          note.id=layer?C.uid():event.id;
          const pitch=layer?writtenFromSounding(item.midi,parts[partIndex+layer]):C.copy(item.pitch);
          note.pitches=[{...pitch,id:layer?C.uid():item.pitch.id}];
          if(layer){delete note.lyric;delete note.articulations;delete note.graces;delete note.stemDirection;delete note.beamBreak;}
          layers[layer].push(note);
        });
        for(let layer=ranked.length;layer<width;layer++)layers[layer].push(C.makeRest(event.den,event.dots));
      }
      for(let layer=0;layer<width;layer++)
        parts[partIndex+layer].measures[mi]={...parts[partIndex+layer].measures[mi],events:layers[layer]};
    }
    return assemble(document,parts,partIndex,partIndex+width-1);
  }
  function reduce(document,partIndex,first,last){
    const parts=partCopies(document);
    bounds(parts[partIndex],first,last);
    if(parts[partIndex].clef==='percussion')throw new Error('無音程の打楽器とは和音を分けたりまとめたりできません');
    let end=partIndex;
    for(let index=partIndex+1;index<parts.length;index++){
      let has=false;
      for(let mi=first;mi<=last&&!has;mi++)has=parts[index].measures[mi].events.some(event=>event.type==='note');
      if(!has)break;
      if(parts[index].clef==='percussion')throw new Error('無音程の打楽器とは和音を分けたりまとめたりできません');
      end=index;
    }
    if(end===partIndex)throw new Error('下のパートにまとめる音符がありません');
    for(let mi=first;mi<=last;mi++){
      let tick=0;
      const slots=parts[partIndex].measures[mi].events.map(event=>{
        const start=tick,length=C.eventTicks(event);tick+=length;
        return {event,start,length};
      });
      for(let index=partIndex+1;index<=end;index++){
        let other=0;
        for(const event of parts[index].measures[mi].events){
          const start=other,length=C.eventTicks(event);other+=length;
          if(event.type!=='note')continue;
          const slot=slots.find(item=>item.start===start&&item.length===length);
          if(!slot||slot.event.type!=='note')throw new Error('リズムが揃っていない小節はまとめられません');
        }
      }
      const events=slots.map(slot=>{
        if(slot.event.type!=='note')return C.copy(slot.event);
        const pitches=slot.event.pitches.map(pitch=>({...pitch}));
        for(let index=partIndex+1;index<=end;index++){
          let at=0;
          for(const event of parts[index].measures[mi].events){
            const start=at,length=C.eventTicks(event);at+=length;
            if(event.type==='note'&&start===slot.start&&length===slot.length)
              for(const pitch of event.pitches)pitches.push({...writtenFromSounding(soundingMidi(pitch,parts[index]),parts[partIndex]),id:C.uid()});
          }
        }
        return {...C.copy(slot.event),pitches:C.normalizeChord(pitches)};
      });
      parts[partIndex].measures[mi]={...parts[partIndex].measures[mi],events};
      for(let index=partIndex+1;index<=end;index++)
        parts[index].measures[mi]={...parts[index].measures[mi],events:[]};
    }
    return {document:assemble(document,parts,partIndex,end),count:end-partIndex};
  }
  return {slot,entries,transform,transpose,clearRange,copyRange,pasteRange,convertClipboardEvent,insertMeasures,duplicateMeasures,removeMeasures,deleteStep,repeatForward,fillWithRests,respellPitch,respell,transposeFiltered,deleteFiltered,rebeam,explode,reduce};
});
