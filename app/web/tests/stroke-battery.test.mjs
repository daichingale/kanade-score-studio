import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
require('../src/symbols.js');
const C=require('../src/core.js');
const P=require('../src/percussion.js');
require('../src/notation.js');
require('../src/renderer.js');
const Play=require('../src/playback.js');
require('../src/stroke-motion.js');
require('../src/stroke-battery.js');
const B=globalThis.StrokeBattery,M=globalThis.StrokeMotion;
const fresh=name=>({...C.applyInstrumentStaves(C.createScore(),'drumSet'),instrument:name,sound:name,instrumentKey:'percussion',clef:'percussion',staffLines:5,tempo:112});
test('battery members route split and unison bass notes to the right performers',()=>{
 const parts=B.sections.map(s=>fresh(s.name)),bass=parts[2],rows=P.rows(bass.instrument);
 const pitches=rows.map(([step,octave],i)=>({step,octave,alter:0,sticking:i%2?'l':'R'}));
 const chord=C.makeNote(pitches[0],4);chord.pitches=C.normalizeChord(pitches);
 bass.measures[0].events=[C.makeNote(pitches[0],4),chord,C.makeRest(2)];
 assert.deepEqual(C.validateScore(bass),[]);
 const plan=Play.region(Play.compile(parts)),people=B.members(parts,{snare:7,tenor:3,cymbal:2});
 assert.equal(people.length,17);
 const routes=B.routeEvents(plan,people),bs=people.filter(m=>m.section==='bass');
 assert.deepEqual(bs.filter(m=>routes.get(m.id).attacks.some(a=>a.t===0)).map(m=>m.bass),[5]);
 const unison=plan.events[1].time;
 assert.equal(bs.filter(m=>routes.get(m.id).attacks.some(a=>Math.abs(a.t-unison)<1e-8)).length,5);
 for(const m of people)for(const h of ['R','L'])for(let t=0;t<plan.duration;t+=.017){
  const state=M.hand(routes.get(m.id)[h],t);
  assert.ok(Number.isFinite(state.lift));assert.ok(Number.isFinite(state.x));
 }
});
test('four reel bands cover the entire vertical frame',()=>{
 for(const h of [1280,1920]){const l=B.layout(h);assert.equal(l[0][0],0);assert.equal(l.at(-1)[0]+l.at(-1)[1],h);for(let i=1;i<l.length;i++)assert.equal(l[i][0],l[i-1][0]+l[i-1][1]);}
});
