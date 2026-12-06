/* Adapted from jinkei/src/strike.js by the same project owner.
 * Non-IK hand envelope; absolute seconds are used as counts with spc=1.
 * Original function retained; IK-only branch is not used. */
(function(root){'use strict';
const jkSst = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
function jkHandState(list, t, spc, base, anc) {
  let lo = 0, hi = list.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].t > t + 1e-9) hi = m; else lo = m + 1; }
  const next = lo < list.length ? list[lo] : null, prev = lo > 0 ? list[lo - 1] : null;
  const o = {lift: 0, x: base, rim: 0, dp: 1e9, dn: 1e9, has: list.length > 0, p: null, n: null, f: null, b0: 0.3, arc: 0};
  if (prev) o.dp = Math.max(0, t - Math.max(prev.t, prev.te));
  if (next) o.dn = next.t - t;
  const ik = !!anc, pe = s => (s.buzz === 3 ? s.p1 : s.p);
  if (prev && prev.buzz && t <= prev.te) { // バズ・チョーク・ミュート・こすり: 打面に押しつけたまま（バズは細かく震える。こすりは接点が動く）
    o.lift = prev.buzz === 1 ? 0.05 + 0.035 * Math.sin(2 * Math.PI * 14 * t * spc) : prev.buzz === 3 ? 0.02 : 0; o.x = prev.x; o.rim = prev.rim; o.dp = 0;
    if (ik) {
      o.p = prev.buzz === 3 ? jvLerp(prev.p, prev.p1, jkSst((t - prev.t) / Math.max(1e-6, prev.te - prev.t))) : prev.p;
      o.n = prev.n; o.f = prev.f || jkFOf(o.p, o.n, anc); o.b0 = prev.b0;
    }
    return o;
  }
  const sg = prev ? (t - Math.max(prev.t, prev.te)) * spc : 1e9, tau = next ? (next.t - t) * spc : 1e9;
  let lift = 0;
  if (!next) { const x = sg / 0.32; lift = prev && x < 1 ? prev.H * 0.45 * Math.sin(Math.PI * x) : 0; }
  else {
    const P = next.H, g = sg + tau, f = Math.min(0.10 + 0.14 * P, 0.55 * g);
    if (tau <= f) lift = P * (1 - Math.pow(1 - tau / f, 1.7));
    else if (!prev) lift = tau < f + 0.18 ? P * Math.sin(Math.PI / 2 * (1 - (tau - f) / 0.18)) : 0;
    else if (g > f + 0.32) {
      const m = Math.min(P, 0.1 + 0.2 * P);
      if (tau < f + 0.10) lift = m + (P - m) * jkSst(1 - (tau - f) / 0.10);
      else if (sg < 0.12) lift = m * Math.sin(Math.PI / 2 * sg / 0.12);
      else lift = m;
    } else lift = P * Math.sin(Math.PI / 2 * Math.min(1, sg / (g - f)));
  }
  o.lift = lift;
  if (!ik) {
    if (prev && next) { const s = jkSst(sg / ((sg + tau) * 0.75)); o.x = prev.x + (next.x - prev.x) * s; o.rim = prev.rim + (next.rim - prev.rim) * s; }
    else if (next) { o.x = next.x; o.rim = next.rim; } else if (prev) { o.x = prev.x; o.rim = prev.rim; }
    return o;
  }
  if (prev && next) {
    // 前の打面から次の打面へ。次の音の手前（間の 75%）で着き、そのまま構えて振り下ろす。離れた打面の間は弧を描いて持ち上げる
    const s = jkSst(sg / ((sg + tau) * 0.75)), pp = pe(prev);
    o.p = jvLerp(pp, next.p, s); o.n = jvN(jvLerp(prev.n, next.n, s)); o.b0 = prev.b0 + (next.b0 - prev.b0) * s;
    o.arc = 0.22 * jvL(jvS(next.p, pp)) * Math.sin(Math.PI * s);
    o.f = prev.f || next.f ? jvN(jvLerp(prev.f || jkFOf(pp, prev.n, anc), next.f || jkFOf(next.p, next.n, anc), s)) : jkFOf(o.p, o.n, anc);
  } else if (next || prev) {
    const s0 = next || prev;
    o.p = next ? next.p : pe(prev); o.n = s0.n; o.b0 = s0.b0; o.f = s0.f || jkFOf(o.p, o.n, anc);
  }
  return o;
}

root.StrokeMotion={hand:(list,t,base=0)=>jkHandState(list,t,1,base,null)};
})(globalThis);
