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
  function studioStaffLines(score) {
    const fallback = score.staffLines || 5;
    if (score.clef !== 'percussion' || score.staves?.length > 1) return fallback;
    const pitches = new Set();
    for (const bar of score.measures) {
      for (const event of [...bar.events, ...(bar.voice2 || [])]) {
        for (const pitch of [...(event.pitches || []), ...(event.graces || [])]) {
          pitches.add(`${pitch.step}:${pitch.octave}:${pitch.alter || 0}`);
          if (pitches.size > 1) return fallback === 1 ? 5 : fallback;
        }
      }
    }
    if (pitches.size === 1) return 1;
    const kind = preset(score.sound || score.instrument)?.kind;
    return kind === 'snare' || kind === 'cymbal' ? 1 : fallback;
  }
  // Original practice patterns. Lowercase is a tap, uppercase a full stroke.
  // Prefix f = flam, d = diddle; "-" is a rest. Each token is one written slot.
  const patterns=[
    ['基本','single','シングルストローク','R L',16],
    ['基本','single-tap','タップ・シングル','r l',16],
    ['基本','double','ダブルストローク','R R L L',16],
    ['基本','double-tap','タップ・ダブル','r r l l',16],
    ['基本','triple','トリプルストローク','R R R L L L', 't6'],
    ['基本','eight','8 on a hand','R R R R R R R R L L L L L L L L',8],
    ['基本','four','4 on a hand','R R R R L L L L',16],
    ['基本','two-one','2–1 ストローク','R R L L L R', 't6'],
    ['基本','rests','休符トレーニング','R l - r L r - l',16],
    ['アクセント・タップ','accent-one','アクセント・タップ 1','R l r l L r l r',16],
    ['アクセント・タップ','accent-two','アクセント・タップ 2','r L r l l R l r',16],
    ['アクセント・タップ','accent-three','アクセント・タップ 3','r l R l l r L r',16],
    ['アクセント・タップ','accent-four','アクセント・タップ 4','r l r L l r l R',16],
    ['アクセント・タップ','up-down','タップ→フル（rR / lL）','r R l L',16],
    ['アクセント・タップ','down-up','フル→タップ（Rr / Ll）','R r L l',16],
    ['アクセント・タップ','alternating-height','交互の高さ','R l R l L r L r',16],
    ['アクセント・タップ','three-one','3タップ＋1フル','r r r R l l l L',16],
    ['アクセント・タップ','two-two','2タップ＋2フル','r r R R l l L L',16],
    ['アクセント・タップ','accent-triplet','3連アクセント移動','R l r l R l r l R', 't3'],
    ['パラディドル','paradiddle','シングル・パラディドル','R l r r L r l l',16],
    ['パラディドル','paradiddle-even','パラディドル（均等）','R L R R L R L L',16],
    ['パラディドル','double-para','ダブル・パラディドル','R l r l r r L r l r l l','t6'],
    ['パラディドル','triple-para','トリプル・パラディドル','R l r l r l r r L r l r l r l l',16],
    ['パラディドル','inward','インワード・パラディドル','R l l r L r r l',16],
    ['パラディドル','reverse','リバース・パラディドル','R r l r L l r l',16],
    ['パラディドル','delayed','ディレイド・パラディドル','R l r l L r l r',16],
    ['パラディドル','para-diddle','パラディドル・ディドル','R l r r l l L r l l r r','t6'],
    ['ロール・ディドル','diddle','交互ディドル','dR dL',8],
    ['ロール・ディドル','diddle-tap','タップ・ディドル','dr dl',8],
    ['ロール・ディドル','diddle-mix','シングル＋ディドル','R dl L dr',16],
    ['ロール・ディドル','roll-five','5打ロール練習','dr dl R - dl dr L -',16],
    ['ロール・ディドル','roll-seven','7打ロール練習','dr dl dr L dl dr dl R',16],
    ['ロール・ディドル','roll-nine','9打ロール練習','dr dl dr dl R - - - dl dr dl dr L - - -',16],
    ['フラム','flam','交互フラム','fR fL',8],
    ['フラム','flam-tap','フラム・タップ','fR r fL l',16],
    ['フラム','flam-accent','フラム・アクセント','fR l r fL r l','t3'],
    ['フラム','flam-para','フラム・パラディドル','fR l r r fL r l l',16],
    ['フラム','flam-diddle','フラム＋ディドル','fR dl fL dr',16],
    ['連符','triplet','3連符シングル','R l r L r l','t3'],
    ['連符','quintuplet','5連符シングル','R l r l r L r l r l','t5'],
    ['連符','sextuplet','6連符ダブル','R r L l r r L l R r l l','t6'],
    ['連符','septuplet','7連符シングル','R l r l r l r L r l r l r l','t7'],
    ['連符','nonuplet','9連符シングル','R l r L r l R l r L r l R l r L r l','t9'],
    ['連符','fast-32','32分音符ダブル','R r L l',32],
    ['打面移動','around','全打面の順送り','R l r l',16,'around'],
    ['打面移動','around-reverse','全打面の往復','R l r l',16,'bounce'],
    ['打面移動','around-double','打面移動ダブル','R r L l',16,'double'],
    ['ドラムセット','snare-hat','8ビート（スネア＋ハイハット）','r l r l r l r l',8,'snare-hat'],
    ['ドラムセット','rock','8ビート（HH＋SD＋BD）','R l r l',8,'rock'],
    ['ドラムセット','sixteen','16ビート（HH＋SD＋BD）','R l r l',16,'sixteen']
  ].map(([group,id,label,steps,grid,route='center'])=>({group,id,label,steps:steps.split(' '),grid,route}));
  const pattern=id=>patterns.find(p=>p.id===id)||null;
  return {presets,preset,voice,rows,color,sticking,cross,studioStaffLines,patterns,pattern};
});
