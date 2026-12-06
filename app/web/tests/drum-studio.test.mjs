import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
require('../src/symbols.js');
const C=require('../src/core.js');
const P=require('../src/percussion.js');
require('../src/notation.js');
const R=require('../src/renderer.js');
const Play=require('../src/playback.js');
const app=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
const block=app.slice(app.indexOf('  let drumGridDen=16'),app.indexOf('  function drumProgress('));
const setup=new Function('C','window',`
let score={...C.applyInstrumentStaves(C.createScore(),'drumSet'),clef:'percussion',instrument:'ドラムセット',sound:'ドラムセット'},voiceScope=null,staffScope=null;
function commit(next){score=next;}
${block}
function confirm(){return true;}
return {get score(){return score},rows:drumKitRows,toggle:toggleDrumGridHit,build:buildDrumPattern,pattern:drumPattern,slots:drumGridSlots,spec:drumGridSpec,options:drumGridOptions,setDen:v=>drumGridDen=v,setTool:v=>drumTool=v,setHand:v=>drumHand=v,setTech:v=>drumTechnique=v};
`);
test('drum grid preserves simultaneous hits, sticking and note/rest duration',()=>{
 const d=setup(C,{KanadePercussion:P});
 d.toggle(0,0,d.rows[0]);d.toggle(0,0,d.rows[7]);
 assert.equal(d.score.measures[0].events[0].pitches.length,2);
 assert.ok(d.score.measures[0].events[0].pitches.some(p=>p.sticking==='K'));
 d.setTool('stick');d.setHand('L');d.toggle(0,0,d.rows[0]);
 assert.ok(d.score.measures[0].events[0].pitches.some(p=>p.sticking==='L'));
 d.setTool('hit');d.toggle(0,0,d.rows[0]);d.toggle(0,0,d.rows[7]);
 assert.equal(d.score.measures[0].events[0].type,'rest');
 assert.deepEqual(C.validateScore(d.score),[]);
});
test('drum grid creates and edits 3, 5 and 6 tuplets without disturbing other groups',()=>{
 const d=setup(C,{KanadePercussion:P});
 for(const [i,actual] of [3,5,6].entries()){
  d.setDen(actual);
  const slot=d.slots(3840).find(s=>s.base===i*960&&s.slot===1);
  d.toggle(0,slot.tick,d.rows[6]);
  const event=()=>C.eventSpans(d.score,0,false).find(s=>s.start===slot.tick).event;
  assert.equal(event().tuplet.actual,actual);d.toggle(0,slot.tick,d.rows[6]);
  assert.equal(event().type,'rest');d.toggle(0,slot.tick,d.rows[6]);
 }
 assert.deepEqual(C.validateScore(d.score),[]);
 assert.match(R.render(d.score,null,R.MOBILE,0,'test'),/<svg/);
});
test('ghost notes are quieter and diddles make two attacks',()=>{
 const d=setup(C,{KanadePercussion:P});d.toggle(0,0,d.rows[6]);d.setTool('tech');d.setTech('ghost');d.toggle(0,0,d.rows[6]);
 assert.ok(Play.compile([d.score]).events[0].emphasis<.5);
 d.setTech('diddle');d.toggle(0,0,d.rows[6]);assert.equal(Play.compile([d.score]).events.length,2);
});
test('drum kit has unique pitch-to-pad mappings',()=>{
 const rows=P.rows('ドラムセット');
 assert.equal(rows.length,8);
 assert.deepEqual(rows.map(([step,octave])=>P.voice('ドラムセット',{step,octave}).index),[0,1,2,3,4,5,6,7]);
});

test('all seven straight note values, including quarter notes, can be entered',()=>{
 for(const den of C.DENOMS){
  const d=setup(C,{KanadePercussion:P});
  d.setDen(den);d.toggle(0,0,d.rows[6]);
  const event=d.score.measures[0].events[0];
  assert.equal(event.den,den);assert.equal(event.tuplet,undefined);
  assert.deepEqual(C.validateScore(d.score),[]);
 }
});
test('2–32 tuplets use independent grid modes, preserve timing, and remain editable',()=>{
 for(let actual=2;actual<=C.MAX_TUPLET_COUNT;actual++){
  const d=setup(C,{KanadePercussion:P});d.setDen('t'+actual);
  const spec=d.spec(),slots=d.slots(C.WHOLE).filter(slot=>slot.base===0);
  assert.equal(slots.length,actual);assert.equal(slots.at(-1).end,spec.group);
  for(const slot of slots)d.toggle(0,slot.tick,d.rows[6]);
  const events=d.score.measures[0].events;
  assert.equal(events.length,actual);
  assert.ok(events.every(e=>e.type==='note'&&e.tuplet.actual===actual));
  assert.equal(C.usedTicks(d.score.measures[0]),spec.group);
  assert.equal(Play.compile([d.score]).events.length,actual);
  d.toggle(0,slots.at(-1).tick,d.rows[6]);
  assert.equal(d.score.measures[0].events.at(-1).type,'rest');
  assert.deepEqual(C.validateScore(d.score),[]);
  assert.match(R.render(d.score,null,R.MOBILE,0,'test'),/<svg/);
 }
 const d=setup(C,{KanadePercussion:P});
 assert.equal(new Set(d.options().map(([value])=>value)).size,C.DENOMS.length+C.MAX_TUPLET_COUNT-1);
});

test('pad animation flashes at real attack times and turns off during sustained notes and rests',()=>{
 const score={...C.applyInstrumentStaves(C.createScore(),'drumSet'),clef:'percussion',instrument:'ドラムセット',sound:'ドラムセット',tempo:120};
 const snare={step:'C',octave:5,alter:0},kick={step:'F',octave:4,alter:0};
 const diddle={...C.makeNote(snare,4),articulations:['tremolo-1']};
 const chord=C.makeNote(kick,4);chord.pitches=C.normalizeChord([...chord.pitches,snare]);
 score.measures[0].events=[C.makeNote(snare,4),C.makeRest(4),diddle,chord];
 const plan=Play.region(Play.compile([score]));
 const hits=t=>Play.attackPulses(plan,t,score.id).map(p=>p.step).sort().join('');
 for(const [t,expected] of [[-.01,''],[0,'C'],[.05,'C'],[.1,''],[.49,''],[.7,''],[1,'C'],[1.1,''],[1.25,'C'],[1.35,''],[1.5,'CF'],[1.6,''],[2,'']])assert.equal(hits(t),expected);
 const dense={duration:.2,events:[0,.04,.08,.12].map(time=>({part:score.id,pitches:[snare],time,duration:.04}))};
 for(const [t,n] of [[.01,1],[.03,0],[.045,1],[.07,0],[.085,1],[.11,0]])assert.equal(Play.attackPulses(dense,t,score.id).length,n);
 assert.deepEqual(Play.attackPulses(plan,0,'another-part'),[]);
});

test('full and tap strokes preserve case and individual playback levels',()=>{
 const d=setup(C,{KanadePercussion:P});d.setHand('r');d.toggle(0,0,d.rows[6]);d.setHand('L');d.toggle(0,0,d.rows[0]);
 const pitches=d.score.measures[0].events[0].pitches;
 assert.deepEqual(pitches.map(p=>p.sticking).sort(),['L','r']);
 assert.equal(Play.strokeLevel(pitches.find(p=>p.sticking==='r')),.45);
 assert.equal(Play.strokeLevel(pitches.find(p=>p.sticking==='L')),1);
 assert.deepEqual(C.validateScore(d.score),[]);
});
test('all practice patterns generate valid notes, playback, and engraving for matching percussion parts',()=>{
 const d=setup(C,{KanadePercussion:P});
 for(const name of ['ドラムセット','マーチング・スネア','マーチング・テナー','マーチング・バスドラム','マーチング・シンバル']){
  for(const pattern of P.patterns){
   if(pattern.group==='ドラムセット'&&name!=='ドラムセット')continue;
   const part={...d.score,instrument:name,sound:name,instrumentKey:name==='ドラムセット'?'drumSet':'other',measures:[{...d.score.measures[0],events:[]}]};
   part.measures[0].events=d.build(part,0,pattern).events;
   assert.deepEqual(C.validateScore(part),[],pattern.id);
   assert.ok(Play.compile([part]).events.length,pattern.id);
   assert.match(R.render(part,null,R.MOBILE,0,'test'),/<svg/);
  }
 }
});
test('8 on a hand auto generation contains both hands across two measures',()=>{
 const d=setup(C,{KanadePercussion:P});d.pattern(0,'eight');
 assert.equal(d.score.measures.length,2);
 assert.deepEqual(d.score.measures.map(m=>m.events.map(e=>e.pitches[0].sticking)),[Array(8).fill('R'),Array(8).fill('L')]);
 assert.deepEqual(C.validateScore(d.score),[]);
});
