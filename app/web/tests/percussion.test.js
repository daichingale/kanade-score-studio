const test=require('node:test'),assert=require('node:assert/strict'),P=require('../src/percussion.js'),C=require('../src/core.js');
test('percussion presets map every visible pad to a distinct voice and fall back predictably',()=>{
 assert.deepEqual(P.presets.map(p=>p.kind).sort(),['bass','cymbal','kit','snare','tenor']);
 for(const p of P.presets){assert.equal(P.preset(p.name),p);p.pads.forEach(([step,label,,octave=4],index)=>assert.deepEqual(P.voice(p.name,{step,octave,alter:0}),{kind:p.kind,index,label}));assert.equal(P.voice(p.name,{step:'B',octave:5,alter:1}).index,0);}
 assert.equal(P.voice('ピアノ',{step:'C'}),null);
});
test('marching instrument survives score serialization and immutable settings undo',()=>{
 const before=C.createScore();for(const p of P.presets){const next=C.withSettings(before,{instrument:p.name});assert.deepEqual(C.validateScore(JSON.parse(JSON.stringify(next))),[]);assert.equal(next.instrument,p.name);assert.equal(before.instrument,'ピアノ');assert.equal(next.measures[0],before.measures[0]);}
});

test('Stroke Lab uses one staff line for single-voice percussion and separates different pitches',()=>{
 const snare=C.withSettings(C.createScore(),{clef:'percussion',instrument:'マーチング・スネア',staffLines:5});
 const cymbal=C.withSettings(snare,{instrument:'マーチング・シンバル'});
 assert.equal(P.studioStaffLines(snare),1);
 assert.equal(P.studioStaffLines(cymbal),1);
 const note=(step,octave=4)=>C.makeNote({step,octave,alter:0});
 snare.measures[0].events=[note('C'),note('C')];
 assert.equal(P.studioStaffLines(snare),1);
 snare.measures[0].voice2=[note('C',5)];
 assert.equal(P.studioStaffLines(snare),5);
 assert.equal(snare.staffLines,5);
});
