/* Original offline marching percussion presets. Positions use C4–G4 in this preview. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;root.KanadePercussion=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const presets=[
    {name:'ドラムセット',icon:'snare',kind:'kit',pads:[['G','HI-HAT','hatClosed',5],['A','CRASH','cymbals',5],['F','RIDE','cymbals',5],['E','TOM 1','tenors',5],['D','TOM 2','tenors',5],['A','TOM 3','tenors',4],['C','SNARE','snare',5],['F','KICK','bass',4]]},
    {name:'マーチング・スネア',icon:'snare',kind:'snare',pads:[['C','センター'],['D','リムショット'],['E','スティック']]},
    {name:'マーチング・テナー',icon:'tenors',kind:'tenor',pads:[['C','ロー'],['D','ミッドロー'],['E','ミッド'],['F','ハイ'],['G','スポック']]},
    {name:'マーチング・バスドラム',icon:'bass',kind:'bass',pads:[['C','バス5・低'],['D','バス4'],['E','バス3'],['F','バス2'],['G','バス1・高']]},
    {name:'マーチング・シンバル',icon:'cymbals',kind:'cymbal',pads:[['C','ハイハット・オン（閉）','hatClosed'],['D','ハイハット・オフ（開）','hatOpen'],['E','クラッシュ','cymbals'],['F','チョーク','choke']]},
  ];
  const preset=name=>presets.find(p=>p.name===name)||null;
  function voice(name,pitch){const p=preset(name);if(!p)return null;const index=Math.max(0,p.pads.findIndex(([step,label,icon,octave])=>step===pitch.step&&(octave===undefined||octave===pitch.octave)));return {kind:p.kind,index,label:p.pads[index][1]};}
  const kitColors=['#d4ac22','#85858f','#d65c9d','#3181db','#34a958','#8059d8','#d84040','#ed8429'];
  const colors=['#df4646','#ef942c','#4ea76a','#4289dd','#8861d8'];
  function rows(name){const p=preset(name);return p?p.pads.map(([step,label,icon,octave=4],i)=>[step,octave,label,(p.kind==='kit'?kitColors:colors)[i%(p.kind==='kit'?kitColors:colors).length]]):[['C',4,'打面','#4186d8']];}
  function color(name,pitch){return rows(name).find(r=>r[0]===pitch.step&&r[1]===pitch.octave&&pitch.alter===0)?.[3]||null;}
  function sticking(event){return event.pitches?.some(p=>p.sticking)?event.pitches.map(p=>p.sticking||'–').join('+'):'';}
  function cross(name,pitch){const v=voice(name,pitch);return !!v&&(v.kind==='kit'&&v.index<3||v.kind==='cymbal');}
  return {presets,preset,voice,rows,color,sticking,cross};
});
