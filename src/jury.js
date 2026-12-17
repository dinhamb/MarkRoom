// MarkRoom jury: a deterministic protest hearing built from the recorded frames.
// It finds the facts a jury would (who had to keep clear, when right of way changed, how long the other boat had,
// when she reacted, whether any prompt manoeuvre would have kept her clear), then decides.
(function (root) {
const S = typeof module !== 'undefined' && module.exports ? require('./sim.js') : root.SIM;
const { L, ZONE, CH, norm, dirv, hyp, hullDist, baseRow, clearAstern, TITLES } = S;
const BUBBLE = 0.3, TURN = 40;
const ROOM = 0.5;        // a boat keeping clear needs to pass at least this far off (m)
const CLOSE_M = 0.45;    // overlap measurements inside this band are a close call
const fmt = t => { const s = Math.abs(t), m = Math.floor(s / 60), r = s - m * 60; return (t < 0 ? '−' : '') + m + ':' + (r < 10 ? '0' : '') + r.toFixed(1); };
// water flow at a point (boats drift with it; ghosts must too)
const curAt = (src, t, x, y) => src.current && S.currentAt ? S.currentAt(src, t, x, y) : { x: 0, y: 0 };
const f1 = v => v.toFixed(1), deg = v => Math.round(Math.abs(v)) + '°';

// ---------- frames ----------
function idxAt(fr, t) { let lo = 0, hi = fr.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (fr[m].t < t) lo = m + 1; else hi = m; } return lo; }
function stAt(fr, i, id) {
  const f = fr[i], q = f.b[id], twa = q[5] != null ? q[5] : norm(q[2] - f.W);
  return { id, t: f.t, x: q[0], y: q[1], h: q[2], v: q[3], twa, tack: twa < 0 ? 'S' : 'P', tacking: !!(q[4] & 16), pen: !!(q[4] & 1), returning: !!(q[4] & 4), fin: !!(q[4] & 8), backing: !!(q[4] & 32) };
}
// how far B is clear astern of A (m); negative means B's hull reaches forward of A's transom line
function asternGap(B, A) {
  const d = dirv(A.h), s = { x: Math.cos(B.h * Math.PI / 180), y: -Math.sin(B.h * Math.PI / 180) }, db = dirv(B.h);
  let mx = -1e9;
  for (const p of [{ x: B.x + db.x * L / 2, y: B.y + db.y * L / 2 }, { x: B.x - db.x * L / 2, y: B.y - db.y * L / 2 }, { x: B.x + s.x * 0.7, y: B.y + s.y * 0.7 }, { x: B.x - s.x * 0.7, y: B.y - s.y * 0.7 }])
    mx = Math.max(mx, (p.x - A.x) * d.x + (p.y - A.y) * d.y);
  return -L / 2 - mx;
}
function series(src, a, b, t0, t1) {
  const fr = src.frames, out = []; const ps = { tb: null };
  for (let i = idxAt(fr, t0); i < fr.length && fr[i].t <= t1; i++) {
    const A = stAt(fr, i, a), B = stAt(fr, i, b);
    if (!(A.tacking && B.tacking)) ps.tb = null;
    const row = baseRow(A, B, ps);
    out.push({ i, t: fr[i].t, A, B, d: hullDist(A.x, A.y, A.h, B.x, B.y, B.h).d, kc: row.kc.id, rule: row.rule });
  }
  return out;
}
function tackEvents(src, id, t0, t1) {
  const fr = src.frames, ev = []; let p = null;
  for (let i = Math.max(0, idxAt(fr, t0) - 1); i < fr.length && fr[i].t <= t1; i++) {
    const s = stAt(fr, i, id);
    if (p) {
      if (Math.sign(s.twa) !== Math.sign(p.twa) && s.twa !== 0) ev.push({ t: s.t, kind: Math.abs(s.twa) < 90 && Math.abs(p.twa) < 90 ? 'tack' : 'gybe', to: s.tack });
      if (p.tacking && !s.tacking) ev.push({ t: s.t, kind: 'done', to: s.tack });
    }
    p = s;
  }
  return ev;
}
// the closest distance boat id would have come to other if she had held heading and speed from time t
function ghostMin(src, id, other, t, t1) {
  const fr = src.frames, i0 = idxAt(fr, t), e = stAt(fr, i0, id), d = dirv(e.h), c = curAt(src, t, e.x, e.y); let min = 1e9, at = t;
  for (let i = i0; i < fr.length && fr[i].t <= t1; i++) {
    const o = stAt(fr, i, other), s = fr[i].t - e.t;
    const g = hullDist(e.x + (d.x * e.v + c.x) * s, e.y + (d.y * e.v + c.y) * s, e.h, o.x, o.y, o.h).d; if (g < min) { min = g; at = fr[i].t; }
  }
  return { min, at, from: e };
}
function maxTurn(src, id, t0, t1) {
  const fr = src.frames, h0 = stAt(fr, idxAt(fr, t0), id).h; let m = 0;
  for (let i = idxAt(fr, t0); i < fr.length && fr[i].t <= t1; i++) m = Math.max(m, Math.abs(norm(stAt(fr, i, id).h - h0)));
  return m;
}
// First moment after t that boat id visibly responds: turns more than 6°, or slows by a fifth.
function reaction(src, id, t, t1) {
  const fr = src.frames, i0 = idxAt(fr, t), s0 = stAt(fr, i0, id);
  for (let i = i0 + 1; i < fr.length && fr[i].t <= t1; i++) {
    const s = stAt(fr, i, id);
    if (Math.abs(norm(s.h - s0.h)) > 6) return { t: s.t, how: `${norm(s.h - s0.h) * (s.tack === 'S' ? -1 : 1) > 0 ? 'bore away' : 'headed up'}` };
    if (s.v < s0.v * 0.8) return { t: s.t, how: 'slowed' };
  }
  return null;
}
// Could boat K, acting from time ts, have kept clear of R? Tries turning either way by up to 70°, with and
// without slowing, at the rate boats turn in the sim. R either sails as recorded or holds her course from ts.
// kHold: while she is reacting, K holds the course and speed she had when right of way changed, instead of
// sailing on as recorded. (A turn of her own towards R in that time isn't something R failed to give room for.)
function roomTest(src, K, R, tA, ts, t1, rHold, obst, kHold) {
  const fr = src.frames, iA = idxAt(fr, tA), i0 = idxAt(fr, ts), kA = stAt(fr, iA, K), rA = stAt(fr, iA, R), rd = dirv(rA.h), kd = dirv(kA.h);
  const cR = curAt(src, tA, rA.x, rA.y), cKA = curAt(src, tA, kA.x, kA.y);
  const kAt = (i, t) => kHold ? { x: kA.x + (kd.x * kA.v + cKA.x) * (t - kA.t), y: kA.y + (kd.y * kA.v + cKA.y) * (t - kA.t), h: kA.h, v: kA.v, t } : stAt(fr, i, K);
  const k0 = kAt(i0, fr[i0].t), cK = curAt(src, ts, k0.x, k0.y);
  const rAt = (i, t) => rHold ? { x: rA.x + (rd.x * rA.v + cR.x) * (t - rA.t), y: rA.y + (rd.y * rA.v + cR.y) * (t - rA.t), h: rA.h } : stAt(fr, i, R);
  let pre = 1e9;   // while she is still reacting she sails on as recorded (or as she was, with kHold)
  for (let i = iA; i < i0; i++) { const kk = kAt(i, fr[i].t), r = rAt(i, fr[i].t); pre = Math.min(pre, hullDist(kk.x, kk.y, kk.h, r.x, r.y, r.h).d); }
  if (ts >= t1 - 0.3) return { clear: pre, off: 0, slow: 0, path: [], from: ts, late: true };
  let best = { clear: -1e9 };
  for (let off = -70; off <= 70; off += 10) for (const slow of [0, 1]) {
    let x = k0.x, y = k0.y, h = k0.h, v = k0.v, tp = k0.t, min = 1e9, path = [];
    for (let i = i0; i < fr.length && fr[i].t <= t1; i++) {
      const dt = fr[i].t - tp; tp = fr[i].t;
      const rate = TURN * Math.max(0.6, Math.min(1, 0.6 + v / 2.6)), dh = norm(k0.h + off - h);
      h += Math.sign(dh) * Math.min(Math.abs(dh), rate * dt);
      if (slow) v -= v * 0.35 * dt; v -= v * 0.16 * (Math.abs(dh) > 0.5 ? 1 : 0) * dt;
      const d = dirv(h); x += (d.x * v + cK.x) * dt; y += (d.y * v + cK.y) * dt; path.push([x, y, h, tp]);
      const r = rAt(i, tp);
      let g = hullDist(x, y, h, r.x, r.y, r.h).d;
      if (obst) {   // other boats as sailed, and the marks: an escape that runs into them isn't room
        for (const id of obst.boats) { const o = stAt(fr, i, id); g = Math.min(g, hullDist(x, y, h, o.x, o.y, o.h).d); }
        for (const m of obst.marks) g = Math.min(g, hyp({ x, y }, m) - 1.3);
      }
      if (g < min) min = g;
    }
    min = Math.min(min, pre);
    const c = { clear: min, off, slow, path, from: k0.t };
    // report the smallest manoeuvre that gives room (what a jury would point to); failing that, the best try
    const ok = x => x.clear >= ROOM + 0.3, size = x => Math.abs(x.off) + (x.slow ? 15 : 0);
    if (best.clear === -1e9 || (ok(c) && (!ok(best) || size(c) < size(best))) || (!ok(c) && !ok(best) && c.clear > best.clear)) best = c;
  }
  return best;
}
// Definition Keep clear (b): when overlapped, the right-of-way boat must be able to change course either way
// without immediately making contact. Turns R towards K at the rate boats turn, K sailing on as recorded.
// Returns the time to contact (s) and R's path, or null if she could turn for dur seconds without touching.
function luffTest(src, R, K, t, dur) {
  const fr = src.frames, i0 = idxAt(fr, t), r = stAt(fr, i0, R), k = stAt(fr, i0, K), c = curAt(src, t, r.x, r.y);
  const side = (k.x - r.x) * Math.cos(r.h * Math.PI / 180) - (k.y - r.y) * Math.sin(r.h * Math.PI / 180), dir = side >= 0 ? 1 : -1;
  let x = r.x, y = r.y, h = r.h, v = r.v; const path = [];
  for (let i = i0 + 1; i < fr.length && fr[i].t <= t + dur + 1e-6; i++) {
    const dt = fr[i].t - fr[i - 1].t, n = 4;
    for (let s = 0; s < n; s++) { h += dir * TURN * Math.max(0.6, Math.min(1, 0.6 + v / 2.6)) * dt / n; v -= v * 0.16 * dt / n; const d = dirv(h); x += (d.x * v + c.x) * dt / n; y += (d.y * v + c.y) * dt / n; }
    path.push([x, y, h, fr[i].t]);
    const o = stAt(fr, i, K);
    if (hullDist(x, y, h, o.x, o.y, o.h).d < 0.03) return { tc: fr[i].t - t, path, dir };
  }
  return null;
}
function turnWord(K, off, base) {
  if (!off) return base ? 'hold her course' : 'holding her course';
  const away = (K.tack === 'S' ? -1 : 1) * off < 0; // starboard tack: turning to port (negative) bears away
  return `${away ? (base ? 'bear away' : 'bearing away') : (base ? 'head up' : 'heading up')} ${Math.abs(off)}°`;
}
// Was this boat's turn simply her rounding of a mark? A rounding turns the mark's way (to port for most marks),
// starting near the zone, and a boat with room rounds within about a length and a half of the mark.
function rounding(src, id, t0, t1) {
  const fr = src.frames, i0 = idxAt(fr, t0), s0 = stAt(fr, i0, id), m = nearestMark(src, s0.x, s0.y);
  if (hyp(s0, m) > ZONE * 1.3) return null;
  let rd = 1e9, turn = 0, ph = s0.h;
  for (let i = i0; i < fr.length && fr[i].t <= t1; i++) { const s = stAt(fr, i, id); rd = Math.min(rd, hyp(s, m)); turn += norm(s.h - ph); ph = s.h; }
  const sg = m.sense < 0 ? -1 : 1, tw = -turn * sg;                  // positive = turning the mark's way
  return { m, rd, turn: tw, port: tw > 8, ok: tw > 8 && rd <= 1.5 * L + 0.8 };
}
function nearestMark(src, x, y) {
  const ms = src.course.marks || [src.course.W, src.course.L].filter(Boolean);
  if (!ms.length) return { id: 'none', name: 'no mark', x: 1e6, y: 1e6, r: 0, sense: 1 };   // a course that's one beat to a finish line
  return ms.reduce((m, q) => hyp({ x, y }, q) < hyp({ x, y }, m) ? q : m);
}

// Mark-room between two boats at time tc: who is entitled (rule 18.2), from the engine's snapshot if we have it,
// otherwise worked out from the frames: when the first boat reached the zone, overlapped inside or clear ahead.
function mrFacts(src, a, b, tc, inc) {
  if (tc < 0) return null;
  const fr = src.frames, i1 = idxAt(fr, tc), A1 = stAt(fr, i1, a), B1 = stAt(fr, i1, b);
  const m = nearestMark(src, (A1.x + B1.x) / 2, (A1.y + B1.y) / 2), inZ = (i, id) => hyp(stAt(fr, i, id), m) < ZONE;
  if (!inZ(i1, a) && !inZ(i1, b)) return null;
  if (m.beat && (A1.tack !== B1.tack || A1.tacking || B1.tacking)) return { none: 'tacks', m };
  let E, why, t, gap, known = true;
  if (inc && inc.mr && inc.mr.ent != null && (inc.mr.ent === a || inc.mr.ent === b) && inc.mr.t != null && inc.mr.t >= fr[0].t) {
    E = inc.mr.ent; why = inc.mr.why; t = inc.mr.t;
    const i = idxAt(fr, t), A = stAt(fr, i, a), Bq = stAt(fr, i, b); gap = Math.max(asternGap(A, Bq), asternGap(Bq, A));
  } else {
    let j = i1; while (j > 0 && fr[j - 1].t >= tc - 45 && (inZ(j - 1, a) || inZ(j - 1, b))) j--;
    known = j > 0 && fr[j - 1].t >= tc - 45;
    const A = stAt(fr, j, a), Bq = stAt(fr, j, b), ga = asternGap(A, Bq), gb = asternGap(Bq, A); t = fr[j].t;
    if (ga > 0) { E = b; why = 'ahead'; gap = ga; } else if (gb > 0) { E = a; why = 'ahead'; gap = gb; }
    else {
      // the inside boat is the one further towards the mark's side across the boats' heading (port for most marks)
      const hx = Math.sin(A.h * Math.PI / 180) + Math.sin(Bq.h * Math.PI / 180), hy = Math.cos(A.h * Math.PI / 180) + Math.cos(Bq.h * Math.PI / 180);
      const sg = m.sense < 0 ? -1 : 1, px = -hy * sg, py = hx * sg; E = (A.x * px + A.y * py) > (Bq.x * px + Bq.y * py) ? a : b; why = 'overlap'; gap = Math.max(ga, gb);
    }
  }
  const O = E === a ? b : a;
  // mark-room ends when she leaves the zone, or (windward mark) passes head to wind
  if (!inZ(i1, E)) return { none: 'left', m, E, O };
  if (m.beat) { const ev = tackEvents(src, E, t, tc).filter(e => e.kind === 'tack'); if (ev.length) return { none: 'htw', m, E, O, at: ev[0].t }; }
  return { E, O, why, t, gap, known, m };
}
// ---------- the hearing ----------
function hear(src, inc, opt) {
  opt = opt || {};
  const B = i => src.boats[i], N = i => B(i).name, you = i => B(i).isPlayer, was = i => you(i) ? 'were' : 'was', she = i => you(i) ? 'you' : 'she', her = i => you(i) ? 'your' : 'her';
  const ids = [...new Set([inc.fault, inc.other, inc.protestor].filter(v => v != null))];
  const findings = [], F = (t, text, extra) => { const x = Object.assign({ t, text }, extra || {}); findings.push(x); return x; };
  const obstFor = (Kid, Rid, t) => { const i = idxAt(src.frames, t), k0 = stAt(src.frames, i, Kid);
    return { boats: src.boats.map(b => b.id).filter(id => id !== Kid && id !== Rid && !stAt(src.frames, i, id).fin && hyp(stAt(src.frames, i, id), k0) < 25), marks: (src.course.marks || [src.course.W, src.course.L]).filter(m => m && hyp(m, k0) < 25) }; };
  let appealUsed = false;
  // Argument 1 (only if a party raises it): the escape the jury found would have hit another boat or the mark.
  const reroom = (Kid, Rid, tA, ts, t1, rt, rHold) => {
    if (!opt.obstacles) return rt;
    appealUsed = true;
    const ob = obstFor(Kid, Rid, ts), r2 = roomTest(src, Kid, Rid, tA, ts, t1, rHold, ob);
    // name only what actually sat in the way of the escape the jury first found
    const near = (pt, i) => ob.boats.filter(id => { const o = stAt(fr, idxAt(fr, pt[3]), id); return hullDist(pt[0], pt[1], pt[2], o.x, o.y, o.h).d < ROOM + 0.6; });
    const hitB = new Set(), hitM = new Set(); for (const pt of rt.path || []) { near(pt).forEach(id => hitB.add(id)); ob.marks.forEach(m => { if (hyp({ x: pt[0], y: pt[1] }, m) - 1.3 < ROOM + 0.6) hitM.add(m); }); }
    const names = [...hitB].map(N).concat([...hitM].map(m => 'the ' + m.name));
    if (r2.clear < ROOM + 0.3) { F(ts, `Appeal: counting ${names.length ? names.join(' and ') : 'other boats and the marks'}, every escape ${N(Kid)} had would have hit something: the best passes ${f1(Math.max(0, r2.clear))} m off. So there was no room to keep clear. The jury reopens its decision.`, { key: 'appeal', overlay: r2.path.length ? { kind: 'path', id: Kid, path: r2.path, t: ts } : null }); r2.appealWon = true; return r2; }
    F(ts, `Appeal: even counting ${names.length ? names.join(' and ') : 'other boats and the marks'}, ${N(Kid)} could have kept clear by ${turnWord(stAt(src.frames, idxAt(src.frames, ts), Kid), r2.off)}${r2.slow ? ' and slowing' : ''}, passing ${f1(r2.clear)} m from everything. Appeal dismissed.`, { key: 'appeal', overlay: { kind: 'path', id: Kid, path: r2.path, t: ts } });
    return rt;
  };
  const tw = (st, off, base) => turnWord(st, off, base).replace('her course', you(st.id) ? 'your course' : 'her course');
  const react = id => B(id).isPlayer && !B(id).ai ? 0.7 + 0.6 * (src.timeScale || 1) : 1.2;
  // Was K, overlapped to windward, so close that R couldn't luff without immediately hitting her?
  function luffBlock() {
    if (rule0 !== '11') return null;
    // A leeward boat that came from clear astern within two lengths can't luff above her proper course (rule 17).
    const back = series(src, a, b, tc - 25, tc), last12 = back.filter(e => e.rule === '12').pop();
    if (last12 && last12.kc === R && last12.d < 2 * L) return null;
    let run = [], best = null;
    for (const e of ser) {
      if (e.t < tc - 5 || e.t > tc + 0.5) continue;
      const rr = R === a ? e.A : e.B;
      const ok = e.kc === K && e.rule === '11' && !rr.tacking && !rr.pen && maxTurn(src, R, e.t - 2, e.t) < 10 && e.d < 2.5;
      const lt = ok ? luffTest(src, R, K, e.t, react(K)) : null;
      if (lt) { run.push(Object.assign({ t: e.t, gap: e.d }, lt)); if (run.length >= 3 && (!best || run.length > best.n)) best = { n: run.length, first: run[0], all: run.slice() }; }
      else run = [];
    }
    if (!best) return null;
    const pick = best.all.reduce((m, q) => q.tc < m.tc ? q : m), gaps = best.all.map(q => q.gap);
    return { t: pick.t, tc: pick.tc, path: pick.path, gap: gaps.reduce((s, g) => s + g, 0) / gaps.length, dur: best.all[best.all.length - 1].t - best.first.t + 0.2 };
  }
  const done = (fault, rule, text, extra) => ({ ids, findings, verdict: Object.assign({ fault, rule, text, onWater: { fault: inc.fault, rule: inc.rule } }, extra || {}) });

  if (ids.length < 2 || inc.rule === '31') { F(inc.t, inc.text); return done(inc.fault, inc.rule, inc.text); }
  const a = ids[0], b = ids[1], fr = src.frames;
  const ser = series(src, a, b, inc.t - 14, inc.t + 2.5);
  if (!ser.length) { F(inc.t, inc.text); return done(inc.fault, inc.rule, inc.text); }
  const near = ser.filter(e => e.t >= inc.t - 2.5 && e.t <= inc.t + 1), pool = near.length ? near : ser;
  let cl = pool.find(e => e.d < 0.03) || pool.reduce((m, e) => e.d < m.d ? e : m);
  // The race engine measures every 0.05 s; frames are 0.2 s apart. Trust its measurement at the moment it fired.
  if (inc.d != null && (inc.kind === 'contact' || inc.kind === 'close')) { const e = ser.filter(q => q.t <= inc.t + 0.01).pop(); if (e) cl = Object.assign({}, e, { d: Math.min(e.d, inc.d, inc.kind === 'close' ? BUBBLE - 0.01 : 0.02) }); }
  const tc = cl.t;
  // who had to keep clear, judged just before the boats met
  const pre = ser.filter(e => e.t <= tc).slice(-2)[0] || cl;
  const K = pre.kc, R = K === a ? b : a, rule0 = pre.rule;
  const k = K === a ? pre.A : pre.B, r = K === a ? pre.B : pre.A;
  const tk = s => s.tack === 'S' ? 'starboard' : 'port';

  // --- finding 1: right of way at the time ---
  let f1t;
  if (rule0 === '21') f1t = `${N(K)} ${was(K)} ${k.pen ? 'taking a penalty' : k.backing ? 'moving astern by backing a sail' : 'returning to start'}, so had to keep clear of ${N(R)} (rule ${k.pen ? '21.2' : k.backing ? '21.3' : '21.1'}).`;
  else if (rule0 === '13') f1t = `${N(K)} had passed head to wind and ${was(K)} still tacking (${deg(k.twa)} off the wind; close-hauled is about ${CH}°), so had to keep clear (rule 13).`;
  else if (rule0 === '10') f1t = `${N(K)} ${you(K) ? 'were' : 'was'} on port and ${N(R)} on starboard, so ${N(K)} had to keep clear (rule 10).`;
  else {
    const g = Math.max(asternGap(k, r), asternGap(r, k));
    f1t = rule0 === '11' ? `Both on ${tk(k)} and overlapped (by ${f1(-g)} m). ${N(K)}, to windward, had to keep clear (rule 11).`
      : `Both on ${tk(k)}. ${N(K)} ${you(K) ? 'were' : 'was'} clear astern (by ${f1(g)} m) and had to keep clear (rule 12).`;
  }
  const g1 = rule0 === '11' || rule0 === '12' ? Math.max(asternGap(k, r), asternGap(r, k)) : null;
  F(pre.t, f1t, { key: 'row', boats: [K, R], dispute: you(K) ? disputeRow() : null, overlay: rule0 === '11' || rule0 === '12' ? { kind: 'transom', of: rule0 === '12' ? R : (asternGap(k, r) > asternGap(r, k) ? R : K), t: pre.t } : null });
  function disputeRow() {
    if (rule0 === '10') return { label: 'I was on starboard', text: `${N(K)}: ${deg(k.twa)} off the wind with it on ${k.twa < 0 ? 'starboard' : 'port'} side${k.tacking ? ', mid-tack' : ''}. ${N(R)}: ${deg(r.twa)} on starboard. The finding stands.`, t: pre.t };
    if (rule0 === '13') { const closeCall = Math.abs(k.twa) > CH - 7;
      return { label: 'I had finished tacking', t: pre.t, text: closeCall
        ? `${N(K)} ${was(K)} ${deg(k.twa)} off the wind, within a few degrees of close-hauled. That's a close call; a boat claiming to have completed a tack has to show it, so the jury finds ${she(K)} ${was(K)} still tacking.`
        : `${N(K)} ${was(K)} only ${deg(k.twa)} off the wind. Rule 13 lasts until close-hauled (about ${CH}°), so ${she(K)} ${was(K)} still tacking. The finding stands.` }; }
    if (rule0 === '21') return null;
    const cc = Math.abs(g1) < CLOSE_M;
    return { label: rule0 === '11' ? "We weren't overlapped" : 'We were overlapped', t: pre.t, overlay: { kind: 'transom', of: rule0 === '12' ? R : K, t: pre.t },
      text: cc ? `It was within ${f1(Math.abs(g1))} m of the line abeam the other boat's stern. Too close to be sure, so the jury keeps the state that existed before (no overlap obtained or broken without clear evidence): the finding stands.`
        : `The replay shows the line abeam the stern. ${rule0 === '11' ? `${you(K) ? 'Your' : N(K) + "'s"} hull was ${f1(-g1)} m forward of it, so they were overlapped.` : `${you(K) ? 'Your' : N(K) + "'s"} bow was ${f1(g1)} m behind it, so ${N(K)} ${was(K)} clear astern.`} The finding stands.` };
  }

  // hails between the two boats shortly before
  for (const hl of (src.hails || [])) if (ids.includes(hl.from) && ids.includes(hl.to) && hl.t <= tc + 0.2 && hl.t >= tc - 8)
    F(hl.t, `${N(hl.from)} hailed "${hl.text}" at ${fmt(hl.t)}, ${f1(Math.max(0, tc - hl.t))} s before the boats met.`, { key: 'hail' });
  // --- finding 2: did K fail to keep clear? ---
  let tFail = tc, breach = { kind: cl.d < 0.03 ? 'contact' : 'close', d: cl.d };
  if (cl.d < 0.03) F(tc, `Contact at ${fmt(tc)}.`, { key: 'contact' });
  else if (cl.d < BUBBLE) F(tc, `The boats came within ${f1(Math.max(0, cl.d))} m at ${fmt(tc)}: no room for ${N(R)} to sail her course safely, so ${N(K)} didn't keep clear.`, { key: 'close' });
  else {
    let hit = null, rnd = null;
    for (const back of [1.2, 2, 3, 4, 5]) {
      const t = tc - back; if (t < ser[0].t) break;
      const e = ser.find(q => q.t >= t); if (!e || e.kc !== K) continue;
      const gm = ghostMin(src, R, K, t, tc + 1.5), turn = maxTurn(src, R, t, tc + 0.5);
      const rr = R === a ? e.A : e.B, kk = R === a ? e.B : e.A, rel = norm(Math.atan2(kk.x - rr.x, kk.y - rr.y) * 180 / Math.PI - rr.h);
      if (gm.min < BUBBLE && turn > 12 && Math.abs(rel) < 110 && cl.d > gm.min + 0.2) {
        const rr2 = rounding(src, R, t, tc + 3);
        if (rr2 && rr2.ok) { rnd = rr2; continue; }   // she was rounding the mark, not dodging
        hit = { t, gm, turn, rnd: rr2 }; break;
      }
    }
    const lb = !hit && !rnd ? luffBlock() : null;
    if (lb) {
      tFail = lb.t; breach = { kind: 'luffroom', d: cl.d };
      F(lb.t, `${N(K)} sat ${f1(lb.gap)} m to windward of ${N(R)} for ${f1(lb.dur)} s. Keeping clear also means the leeward boat can change course either way without immediate contact (definition Keep clear (b)). Had ${N(R)} luffed at ${fmt(lb.t)}, ${she(R)}'d have hit ${N(K)} ${f1(lb.tc)} s later, sooner than the ${f1(react(K))} s ${N(K)} needed to respond.`,
        { key: 'luffroom', overlay: { kind: 'path', id: R, path: lb.path, t: lb.t }, dispute: you(K) ? { label: 'She could luff, I was ready', t: lb.t, overlay: { kind: 'path', id: R, path: lb.path, t: lb.t },
          text: `The dotted track is ${N(R)} luffing at a normal rate from ${fmt(lb.t)}. It touches you after ${f1(lb.tc)} s, before anyone could respond (the jury allows ${f1(react(K))} s at ${src.timeScale || 1}× sim speed). A windward boat has to stay far enough off that the leeward boat is free to luff. The finding stands.` } : null });
    }
    if (!hit && !lb) {
      const gm = ghostMin(src, R, K, tc - 3, tc + 1.5), e3 = ser.find(q => q.t >= tc - 3) || pre, rr = R === a ? e3.A : e3.B, kk = R === a ? e3.B : e3.A;
      const rel = norm(Math.atan2(kk.x - rr.x, kk.y - rr.y) * 180 / Math.PI - rr.h);
      const why = rnd ? `${N(R)} turned ${deg(rnd.turn)} to round the ${rnd.m.name}, passing ${f1(rnd.rd)} m from it. That was her rounding, not avoiding action, and ${N(K)} stayed ${f1(cl.d)} m clear.`
        : gm.min >= BUBBLE ? `Had ${N(R)} held her course from ${fmt(tc - 3)}, she'd have passed ${f1(gm.min)} m clear, so she didn't need to change course to avoid ${N(K)}.`
        : Math.abs(rel) >= 110 ? `${N(R)} changed course, but not to avoid ${N(K)}, who was behind her.`
        : `${N(R)}'s change of course didn't open the gap, so it wasn't avoiding action.`;
      F(tc, `Closest approach ${f1(cl.d)} m at ${fmt(tc)}. ${why}`, { key: 'clear', overlay: rnd ? { kind: 'zone', t: tc } : gm.min >= BUBBLE ? { kind: 'ghost', id: R, t: tc - 3 } : null });
      const text = rnd ? `No rule broken: ${N(R)} had room to round the mark and ${N(K)} kept clear.` : `No rule broken: ${N(K)} kept clear of ${N(R)}. Tight, but no contact and no avoiding action was needed.`;
      F(tc, text, { key: 'decision' });
      return done(null, null, text, { result: 'clear' });
    }
    if (hit) { tFail = hit.t; breach = { kind: 'avoid', d: cl.d, hit };
    F(hit.t, `${N(R)} changed course ${deg(hit.turn)} after ${fmt(hit.t)}. Holding her course would have brought her within ${f1(Math.max(0, hit.gm.min))} m of ${N(K)}, so she had to take avoiding action.`,
      { key: 'avoid', overlay: { kind: 'ghost', id: R, t: hit.t }, dispute: you(K) && hit.rnd ? { label: 'She was just rounding the mark', t: hit.t, overlay: { kind: 'zone', t: hit.t },
        text: hit.rnd.port ? `A boat with room rounds within about ${f1(1.5 * L)} m of the mark. ${N(R)} was pushed out to ${f1(hit.rnd.rd)} m, so her turn included keeping clear of ${she(K)}. The finding stands.`
          : `${N(R)}'s turn was away from the direction of the rounding, so it was avoiding action. The finding stands.` } : you(K) ? { label: "She didn't need to change course", t: hit.t, overlay: { kind: 'ghost', id: R, t: hit.t },
        text: `The faint hull shows ${N(R)} holding her course from ${fmt(hit.t)}: it comes within ${f1(Math.max(0, hit.gm.min))} m of ${N(K)} (closer than ${BUBBLE} m counts as a collision course). The finding stands.` } : null }); }
  }

  // --- exceptions, in the order a jury takes them ---
  if (rule0 === '21') return decide(K, '21', `${N(K)} broke rule ${k.pen ? '21.2' : k.backing ? '21.3' : '21.1'} (keeping clear while ${k.pen ? 'taking a penalty' : k.backing ? 'backing a sail' : 'returning to start'}).`);
  const mrf = mrFacts(src, a, b, tc, inc), mrOn = mrf && !mrf.none;
  if (inc.rule === '20' && ids.includes(inc.fault)) { F(inc.t, inc.text, { key: 'r20' }); return decide(inc.fault, '20', inc.text, []); }
  // Rule 19 at the shore: the engine saw who was inside, who pushed in and how much space was left; follow its call.
  if (inc.rule === '19.2(b)' && ids.includes(inc.fault)) { F(inc.t, inc.text, { key: 'r19' }); return decide(inc.fault, '19.2(b)', inc.text, [inc.other]); }
  if (inc.rule === '19.2(c)' && ids.includes(inc.fault)) { F(inc.t, inc.text, { key: 'r19' }); return decide(inc.fault, '19.2(c)', inc.text, []); }
  if (inc.rule === '18.3' && ids.includes(inc.fault)) { F(inc.t, inc.text, { key: 'zone' }); return decide(inc.fault, '18.3', inc.text, [inc.other]); }
  if (mrf && mrf.none === 'htw') F(mrf.at, `${N(mrf.E)} passed head to wind at ${fmt(mrf.at)}, which ended her mark-room (rule 18.2(c)).`, { key: 'zone' });
  if (mrf && mrf.none === 'tacks' && (inc.rule === '18.2')) F(tc, `Mark-room doesn't apply here: at the windward mark it isn't owed between boats on opposite tacks or while one is tacking (rule 18.1).`, { key: 'zone' });
  if (mrOn && K === mrf.E) {
    // She had to keep clear by the basic rules, but she's owed mark-room: fine as long as she's sailing to or round the mark.
    let turn = 0, ph = null; for (let i = idxAt(fr, tc - 2.5); i < fr.length && fr[i].t <= tc; i++) { const q = stAt(fr, i, K); if (ph != null) turn += norm(q.h - ph); ph = q.h; }
    const away = turn * (mrf.m.sense < 0 ? -1 : 1);       // degrees turned against the rounding direction
    if (away <= 15) return markRoom(mrf);
    F(tc - 2.5, `${N(K)} turned ${deg(turn)} to ${turn > 0 ? 'starboard' : 'port'}, away from the rounding, so she wasn't sailing within her mark-room.`, { key: 'outmr' });
  }
  // rule 13, both tacking: 43.1(b) for the boat that had to tack because of the other
  if (rule0 === '13' && k.tacking && r.tacking) {
    const ea = tackEvents(src, a, tc - 6, tc).filter(e => e.kind === 'tack').pop(), eb = tackEvents(src, b, tc - 6, tc).filter(e => e.kind === 'tack').pop();
    if (ea && eb) {
      const first = ea.t <= eb.t ? a : b, second = first === a ? b : a, t2 = (second === a ? ea : eb).t;
      F(t2, `Both boats were tacking. ${N(first)} passed head to wind first (${fmt(Math.min(ea.t, eb.t))}), ${N(second)} at ${fmt(t2)}.`, { key: 'both13' });
      if (K === second) {
        const gm = ghostMin(src, second, first, t2 - 1.5, tc + 1.5);
        if (gm.min < BUBBLE) {
          F(t2 - 1.5, `Had ${N(second)} held her course instead of tacking, she'd have hit ${N(first)}: she tacked because ${N(first)} was tacking into her.`, { key: 'compelled', overlay: { kind: 'ghost', id: second, t: t2 - 1.5 } });
          return decide(first, '13', `${N(first)} broke rule 13 (tacking). ${N(second)} broke it only because of that and is exonerated (rule 43.1(b)).`, [second]);
        }
      }
    }
  }
  if (rule0 === '13') return decide(K, '13', `${N(K)} broke rule 13: after passing head to wind a boat keeps clear until close-hauled.`);

  // rule 15: did R acquire right of way shortly before?
  let j = ser.findIndex(e => e.t >= pre.t); if (j < 0) j = ser.length - 1;
  let iA = j; while (iA > 0 && ser[iA - 1].kc === K) iA--;
  // ignore sub-second flicker of the geometry
  while (iA > 0) { let m = iA - 1; while (m > 0 && ser[m - 1].kc === R) m--; if (ser[iA - 1].t - ser[m].t < 0.8 && m > 0 && ser[m - 1].kc === K) { iA = m - 1; while (iA > 0 && ser[iA - 1].kc === K) iA--; } else break; }
  const acqT = iA > 0 ? ser[iA].t : null;
  if (acqT != null && tc - acqT < 10) {
    const before = ser[iA - 1], after = ser[iA];
    const how = howChanged(before, after);
    // Who caused this particular change? Judge it by what changed at that moment, not by any earlier manoeuvre.
    const kb = K === a ? before.A : before.B, ka = K === a ? after.A : after.B, rb = R === a ? before.A : before.B, ra = R === a ? after.A : after.B;
    let caused = null, kAct = 'change of course';
    if (before.rule === '13' && before.kc === R) caused = 'R';              // she finished her tack
    else if (after.rule === '13') { caused = 'K'; kAct = 'tack'; }         // he passed head to wind
    else if (rb.tack !== ra.tack) caused = 'R';
    else if (kb.tack !== ka.tack) { caused = 'K'; kAct = Math.abs(ka.twa) < 90 ? 'tack' : 'gybe'; }
    else {
      const i1 = idxAt(fr, acqT - 1.5), e = stAt(fr, i1, K), s = acqT - e.t, d = dirv(e.h);
      if (Math.abs(norm(ka.h - e.h)) >= 8) {
        // Had he held his course, would she still have gained right of way within the next 1.5 s by her own
        // speed and course? Then it's her doing. Only if she wouldn't have is it his.
        caused = 'K';
        for (let i = idxAt(fr, acqT); i < fr.length && fr[i].t <= acqT + 1.5; i++) {
          const q = fr[i].t - e.t, cc = curAt(src, e.t, e.x, e.y), ghost = { id: K, x: e.x + (d.x * e.v + cc.x) * q, y: e.y + (d.y * e.v + cc.y) * q, h: e.h, v: e.v, tack: e.tack, tacking: false, pen: e.pen, returning: e.returning };
          if (baseRow(stAt(fr, i, R), ghost).kc.id === K) { caused = null; break; }
        }
      }
      if (!caused) caused = 'R';
    }
    F(acqT, `Right of way changed at ${fmt(acqT)}, ${f1(tc - acqT)} s before the boats met: ${how}`, { key: 'acq' });
    if (caused === 'K') {
      F(acqT, `That change came from ${N(K)}'s own ${kAct}, so ${N(R)} owed no extra room (rule 15 doesn't apply when right of way is gained because of the other boat's actions).`, { key: 'caused' });
    } else {
      const rx = reaction(src, K, acqT, tc), ts = acqT + react(K);
      // If she changed course afterwards, test both her actual track and her holding course: avoiding action by her
      // doesn't count as room, and a turn towards the other boat counts against her.
      let rt = roomTest(src, K, R, acqT, ts, tc + 2, false);
      if (maxTurn(src, R, acqT, tc + 0.5) > 12) { const h2 = roomTest(src, K, R, acqT, ts, tc + 2, true); if (h2.clear < rt.clear) rt = h2; }
      // And if he turned while he was still reacting, test from his course as it was: room is judged on what he
      // could have done, and a turn of his own towards her doesn't show she didn't give it.
      let kTurned = false;
      if (maxTurn(src, K, acqT, Math.min(ts, tc)) > 12) { const k2 = roomTest(src, K, R, acqT, ts, tc + 2, maxTurn(src, R, acqT, tc + 0.5) > 12, null, true); if (k2.clear > rt.clear) { rt = k2; kTurned = true; } }
      if (!rt.late && ts < tc - 0.1 && rt.clear >= ROOM + 0.3) rt = reroom(K, R, acqT, ts, tc + 2, rt, false);
      F(rx ? rx.t : acqT, rx ? `${N(K)} ${rx.how} ${f1(rx.t - acqT)} s after right of way changed.` : `${N(K)} didn't change course or slow before the boats met.`, { key: 'react' });
      const allow = `Allowing ${f1(react(K))} s to react`;
      if (rt.late || ts >= tc - 0.1) {
        F(acqT, `${N(K)} had ${f1(tc - acqT)} s before the boats met: less than the ${f1(react(K))} s the jury allows to see it and react.`, { key: 'room' });
        return decide(R, '15', `${N(R)} broke rule 15: ${she(R)} acquired right of way too close for ${N(K)} to keep clear. ${N(K)} ${you(K) ? 'are' : 'is'} exonerated (rule 43.1(c)).`, [K]);
      }
      if (rt.clear < ROOM + 0.3) {
        const cc = rt.clear >= ROOM;
        F(ts, `${allow}, the best ${N(K)} could then do was ${tw(K === a ? after.A : after.B, rt.off, true)}${rt.slow ? ' and slow down' : ''}, passing ${rt.clear < 0.03 ? 'into contact' : f1(Math.max(0, rt.clear)) + ' m off'}. ${cc ? "That's marginal; the boat acquiring right of way has to show she gave room, so the jury finds she didn't." : `Not enough room to keep clear.`}`,
          { key: 'room', overlay: { kind: 'path', id: K, path: rt.path, t: ts } });
        return decide(R, '15', `${N(R)} broke rule 15: ${she(R)} acquired right of way and didn't give ${N(K)} room to keep clear. ${N(K)} ${you(K) ? 'are' : 'is'} exonerated (rule 43.1(c)).`, [K]);
      }
      F(ts, `${kTurned ? `${N(K)} changed course within ${f1(react(K))} s, too soon to be a response to the change, and that turn closed the gap. ` + (rt.off === 0 && !rt.slow ? `Had ${she(K)} held ${her(K)} course, ${she(K)}'d have passed ${f1(rt.clear)} m off` : `Had ${she(K)} held ${her(K)} course and then, a${allow.slice(1)}, ${tw(K === a ? after.A : after.B, rt.off)}${rt.slow ? ' and slowed' : ''}, ${she(K)}'d have passed ${f1(rt.clear)} m off`) : `${allow}, ${N(K)} could have kept clear by ${tw(K === a ? after.A : after.B, rt.off)}${rt.slow ? ' and slowing' : ''}, passing ${f1(rt.clear)} m off`}. ${N(R)} gave room.`,
        { key: 'room', overlay: { kind: 'path', id: K, path: rt.path, t: ts }, dispute: you(K) ? { label: "I didn't have time", t: ts, overlay: { kind: 'path', id: K, path: rt.path, t: ts },
          text: `The dotted track is that manoeuvre, starting ${f1(react(K))} s after right of way changed (allowance scaled for ${src.timeScale || 1}× sim speed). It clears by ${f1(rt.clear)} m, more than the ${ROOM + 0.3} m the jury needs to call it room. ${rx ? `You ${rx.how} after ${f1(rx.t - acqT)} s` : "You didn't respond"}${rx && rx.t - acqT > react(K) + 0.3 ? ', later than a prompt response' : ''}. The finding stands.` } : null });
    }
  }
  // rule 16.1: R changed course into K
  const rr16 = rounding(src, R, tc - 3, tc), roundingOK = rr16 && rr16.port && (!mrOn || mrf.E === R);
  if (!roundingOK && !tackEvents(src, R, tc - 3.5, tc).length) {
    const t0 = tc - 3, turn = maxTurn(src, R, t0, tc);
    if (turn > 15) {
      const gm = ghostMin(src, R, K, t0, tc + 1.5);
      if (gm.min > ROOM) {
        let tCh = t0; for (let i = idxAt(fr, t0); i < fr.length && fr[i].t <= tc; i++) if (Math.abs(norm(stAt(fr, i, R).h - stAt(fr, idxAt(fr, t0), R).h)) > 4) { tCh = fr[i].t; break; }
        F(tCh, `${N(R)} changed course ${deg(turn)} from ${fmt(tCh)}. Had she held her course she'd have passed ${f1(gm.min)} m clear.`, { key: 'change', overlay: { kind: 'ghost', id: R, t: t0 } });
        if (mrOn && mrf.E === R) F(tCh, `${N(R)} was owed mark-room, but this turn was away from the mark, so mark-room doesn't cover it.`, { key: 'mr16' });
        const ts = tCh + react(K); let rt = roomTest(src, K, R, tCh, ts, tc + 2, false);
        if (ts < tc - 0.1 && rt.clear >= ROOM + 0.3) rt = reroom(K, R, tCh, ts, tc + 2, rt, false);
        if (ts >= tc - 0.1) {
          F(tCh, `${N(K)} had ${f1(tc - tCh)} s from ${N(R)}'s course change to the boats meeting: less than the ${f1(react(K))} s the jury allows to react.`, { key: 'room16' });
          return decide(R, '16.1', `${N(R)} broke rule 16.1: ${she(R)} changed course without giving ${N(K)} room to keep clear. ${N(K)} ${you(K) ? 'are' : 'is'} exonerated (rule 43.1(c)).`, [K]);
        }
        if (rt.clear < ROOM + 0.3) {
          F(ts, `Allowing ${f1(react(K))} s to react, ${N(K)}'s best response (${tw(k, rt.off)}${rt.slow ? ', slowing' : ''}) passes ${f1(Math.max(0, rt.clear))} m off: not enough room.`, { key: 'room16', overlay: { kind: 'path', id: K, path: rt.path, t: ts } });
          return decide(R, '16.1', `${N(R)} broke rule 16.1: ${she(R)} changed course without giving ${N(K)} room to keep clear. ${N(K)} ${you(K) ? 'are' : 'is'} exonerated (rule 43.1(c)).`, [K]);
        }
        F(ts, `${N(K)} still had room to respond (${tw(k, rt.off)} passes ${f1(rt.clear)} m off).`, { key: 'room16', overlay: { kind: 'path', id: K, path: rt.path, t: ts } });
      }
    }
  }
  if (inc.rule === '17' && inc.fault === R) {
    F(tc, `${N(R)} became overlapped to leeward from clear astern within two lengths, then sailed above her proper course (${deg(r.twa)} off the wind).`, { key: 'r17' });
    return decide(R, '17', `${N(R)} broke rule 17 (proper course). ${N(K)} is exonerated.`, [K]);
  }
  if (mrOn && K === mrf.O) return markRoom(mrf);
  if (breach.kind === 'luffroom') return decide(K, '11', `${N(K)} broke rule 11: overlapped to windward, ${she(K)} didn't leave ${N(R)} room to luff without immediate contact, so ${she(K)} didn't keep clear.`);
  const base = { '10': 'port/starboard', '11': 'windward boat', '12': 'boat clear astern' }[rule0];
  return decide(K, rule0, `${N(K)} broke rule ${rule0} (${base}): ${she(K)} had to keep clear and didn't.`);

  function howChanged(bf, af) {
    const kb = K === a ? bf.A : bf.B, ka = K === a ? af.A : af.B, rb = R === a ? bf.A : bf.B, ra = R === a ? af.A : af.B;
    if (bf.rule === '13' && bf.kc === R) return `${N(R)} completed her tack onto ${tk(ra)}.`;
    if (af.rule === '13') return `${N(K)} passed head to wind.`;
    if (rb.tack !== ra.tack) return `${N(R)} ${Math.abs(ra.twa) < 90 ? 'tacked' : 'gybed'} onto ${tk(ra)}.`;
    if (kb.tack !== ka.tack) return `${N(K)} ${Math.abs(ka.twa) < 90 ? 'tacked' : 'gybed'} onto ${tk(ka)}.`;
    if (bf.rule === '12' && af.rule === '11') return `${N(R)} became overlapped to leeward from clear astern.`;
    if (bf.rule === '11' && af.rule === '12') return `the overlap broke, leaving ${N(K)} clear astern.`;
    if (bf.rule === '12' && af.rule === '12') return `${N(K)} dropped clear astern.`;
    return `${N(K)} became the keep-clear boat (rule ${af.rule}).`;
  }
  function markRoom(mf) {
    const E = mf.E, O = mf.O, m = mf.m, g = mf.gap, cc = Math.abs(g) < CLOSE_M;
    F(mf.t, `${mf.known ? `The first boat reached the zone (three lengths from the ${m.name}) at ${fmt(mf.t)}.` : `Both boats were already near the ${m.name} when the record starts (${fmt(mf.t)}).`} ${mf.why === 'overlap' ? `${N(E)} was overlapped inside ${N(O)} (by ${f1(-g)} m)` : `${N(E)} was clear ahead (by ${f1(g)} m)`}, so ${N(O)} had to give her mark-room (rule 18.2).`,
      { key: 'zone', overlay: { kind: 'zone', t: mf.t }, dispute: you(O) ? { label: mf.why === 'overlap' ? "She wasn't overlapped at the zone" : 'I was overlapped at the zone', t: mf.t, overlay: { kind: 'transom', of: mf.why === 'overlap' ? O : E, t: mf.t },
        text: cc ? `At the zone it was within ${f1(Math.abs(g))} m: a close call. Rule 18.2(d): if there's reasonable doubt that a boat obtained or broke an overlap in time, it's presumed she didn't. The jury keeps the state from just before, so the finding stands.`
          : `At ${fmt(mf.t)} the gap was ${f1(Math.abs(g))} m, clear of any doubt. The finding stands.` } : null });
    const eS = E === a ? cl.A : cl.B, dm = hyp(eS, m);
    const what = breach.kind === 'avoid'
      ? (breach.hit.rnd && breach.hit.rnd.port ? `${N(E)} was pushed out to ${f1(breach.hit.rnd.rd)} m from the mark (a boat with room rounds within about ${f1(1.5 * L)} m)` : `${N(E)} had to turn ${deg(breach.hit.turn)} to stay clear of ${N(O)}`)
      : `the boats ${breach.kind === 'contact' ? 'touched' : `came within ${f1(Math.max(0, breach.d))} m`} while ${N(E)} was ${f1(dm)} m from the mark`;
    F(tc, `Mark-room means room to sail to the mark and round it on her proper course. Here ${what}, so ${N(O)} didn't give it.`,
      { key: 'mr', overlay: { kind: 'zone', t: tc }, dispute: you(O) ? { label: 'I gave her mark-room', t: tc, overlay: breach.kind === 'avoid' ? { kind: 'ghost', id: E, t: breach.hit.t } : { kind: 'zone', t: tc },
        text: breach.kind === 'avoid' ? `The faint hull shows ${N(E)} carrying on from ${fmt(breach.hit.t)}: it comes within ${f1(Math.max(0, breach.hit.gm.min))} m of ${N(O)}. ${breach.hit.rnd && breach.hit.rnd.port ? `She did turn to round, but ${f1(breach.hit.rnd.rd)} m off the mark is wider than a boat with room needs.` : "Her turn wasn't the shape of a rounding."} The finding stands.`
          : `With the boats ${breach.kind === 'contact' ? 'touching' : f1(Math.max(0, breach.d)) + ' m apart'} ${f1(dm)} m from the mark, ${N(E)} had no room to round without ${N(O)} in the way. The finding stands.` } : null });
    return decide(O, '18.2', `${N(O)} broke rule 18.2: ${she(O)} didn't give ${N(E)} mark-room.${K === E ? ` ${N(E)} is exonerated (rule 43.1(c)).` : ''}`, K === E ? [E] : []);
  }
  function compelledBy(Kf, Of) {
    for (const X of src.boats.map(b => b.id)) {
      if (X === Kf || X === Of) continue;
      for (const back of [1.5, 2.5, 3.5]) {
        const t0 = tc - back, i0 = idxAt(fr, t0), kx = stAt(fr, i0, Kf), xx = stAt(fr, i0, X);
        if (xx.fin || hyp(kx, xx) > 9 || baseRow(kx, xx).kc.id !== X) continue;     // X had to keep clear of Kf
        const gx = ghostMin(src, Kf, X, t0, tc + 1), gO = ghostMin(src, Kf, Of, t0, tc + 1);
        if (!(gx.min < 0.1 && gO.min >= ROOM + 0.3)) continue;                       // on collision course with X, clear of Of
        if (maxTurn(src, Kf, t0, t0 + 1.5) < 8) continue;                            // she reacted to X straight away
        let act = 1e9; for (let i = i0; i < fr.length && fr[i].t <= tc + 1; i++) { const p = stAt(fr, i, Kf), q = stAt(fr, i, X); act = Math.min(act, hullDist(p.x, p.y, p.h, q.x, q.y, q.h).d); }
        if (act < gx.min + 0.4) continue;                                            // and the turn was away from X
        return { X, t0, gx, gO, rule: baseRow(kx, xx).rule };
      }
    }
    return null;
  }
  // Argument 3 (only if a party raises it): the right-of-way boat changed course and left no time to keep clear (rule 16.1).
  function courseAppeal() {
    // The change has to come before K failed to keep clear: R's own avoiding action afterwards doesn't count.
    const tEnd = Math.min(tc, tFail) - 0.2;
    const t0 = Math.max(fr[0].t, tc - 10); let best = null, bestGhost = -1e9, heldClear = false;
    for (let i = idxAt(fr, t0); i < fr.length && fr[i].t <= tEnd - 0.2; i++) {
      const t = fr[i].t, gm = ghostMin(src, R, K, t, tc + 1.5);
      bestGhost = Math.max(bestGhost, gm.min);
      if (gm.min < ROOM + 0.3) continue;                       // holding this course she'd still have come too close
      const h0 = stAt(fr, i, R).h; let tCh = null, turn = 0;
      for (let j = i + 1; j < fr.length && fr[j].t <= tEnd; j++) { const dh = Math.abs(norm(stAt(fr, j, R).h - h0)); if (dh > 4 && tCh == null) tCh = fr[j].t; turn = Math.max(turn, dh); }
      if (tCh == null) { heldClear = true; continue; }
      // only a change that made things worse for K counts: not a tack (rule 13/15 cover that), not her rounding,
      // and her actual track came closer to K than holding her course would have
      if (tackEvents(src, R, tCh - 1, tc).some(e => e.kind === 'tack')) continue;
      const rr = rounding(src, R, tCh - 0.5, tc); if (rr && rr.port) continue;
      let actMin = 1e9; for (let j = idxAt(fr, tCh); j < fr.length && fr[j].t <= tc + 1.5; j++) { const p = stAt(fr, j, R), q = stAt(fr, j, K); actMin = Math.min(actMin, hullDist(p.x, p.y, p.h, q.x, q.y, q.h).d); }
      if (actMin > gm.min - 0.3) continue;
      best = { t, tCh, gm, turn, gap: hullDist(stAt(fr, idxAt(fr, tCh), K).x, stAt(fr, idxAt(fr, tCh), K).y, stAt(fr, idxAt(fr, tCh), K).h, stAt(fr, idxAt(fr, tCh), R).x, stAt(fr, idxAt(fr, tCh), R).y, stAt(fr, idxAt(fr, tCh), R).h).d };
    }
    if (!best && heldClear) return { won: false, t: Math.max(fr[0].t, tc - 3), overlay: { kind: 'ghost', id: R, t: Math.max(fr[0].t, tc - 3) },
      text: `Appeal: ${N(R)} didn't change course by more than a few degrees before the boats met, so rule 16.1 doesn't come into it. Appeal dismissed.` };
    if (!best) return { won: false, t: Math.max(fr[0].t, tc - 10), overlay: { kind: 'ghost', id: R, t: Math.max(fr[0].t, tc - 3) },
      text: `Appeal: had ${N(R)} held her course from any moment in the last ${f1(tc - t0)} s, ${N(K)} would still have come within ${f1(Math.max(0, bestGhost))} m of her. The gap closed because of ${her(K)} course, not a change of hers. Appeal dismissed.` };
    const ts = best.tCh + react(K), lead = `${N(R)} changed course ${deg(best.turn)} from ${fmt(best.tCh)}, when the boats were ${f1(best.gap)} m apart. Holding her course she'd have passed ${f1(best.gm.min)} m clear.`;
    if (ts >= tc - 0.1) return { won: true, t: best.tCh, overlay: { kind: 'ghost', id: R, t: best.t },
      text: `Appeal: ${lead} ${N(K)} had ${f1(tc - best.tCh)} s before the boats met, less than the ${f1(react(K))} s the jury allows to react. The jury reopens its decision.` };
    let rt = roomTest(src, K, R, best.tCh, ts, tc + 2, false);
    if (rt.clear < ROOM + 0.3) return { won: true, t: ts, overlay: { kind: 'path', id: K, path: rt.path, t: ts },
      text: `Appeal: ${lead} Allowing ${f1(react(K))} s to react, ${her(K)} best response (${tw(stAt(fr, idxAt(fr, ts), K), rt.off)}${rt.slow ? ', slowing' : ''}) passes only ${f1(Math.max(0, rt.clear))} m off. ${N(R)} didn't give room to keep clear. The jury reopens its decision.` };
    return { won: false, t: ts, overlay: { kind: 'path', id: K, path: rt.path, t: ts },
      text: `Appeal: ${lead} But ${N(K)} had ${f1(tc - best.tCh)} s before the boats met. Allowing ${f1(react(K))} s to react, ${tw(stAt(fr, idxAt(fr, ts), K), rt.off)}${rt.slow ? ' and slowing' : ''} would have kept ${she(K) === 'you' ? 'you' : 'her'} ${f1(rt.clear)} m clear. That was room to keep clear. Appeal dismissed.` };
  }
  function decide(fault, rule, text, exon) {
    if (opt.course && fault != null && fault === K && ['10', '11', '12'].includes(rule)) {
      appealUsed = true;
      const ca = courseAppeal();
      F(ca.t, ca.text, { key: 'appeal', overlay: ca.overlay });
      if (ca.won) {
        const tx = `${N(R)} broke rule 16.1: ${she(R)} changed course without giving ${N(K)} room to keep clear. ${N(K)} ${you(K) ? 'are' : 'is'} exonerated (rule 43.1(c)).`;
        F(tc, tx, { key: 'decision' });
        return done(R, '16.1', tx, { exon: [K], result: 'foul', title: TITLES['16.1'], appeal: true });
      }
    }
    if (opt.compelled && fault != null) {
      appealUsed = true;
      const c = compelledBy(fault, fault === a ? b : a);
      if (c) {
        F(c.t0, `Appeal: ${N(c.X)} had to keep clear of ${N(fault)} (rule ${c.rule}) and didn't. Holding ${her(fault)} course from ${fmt(c.t0)}, ${N(fault)} would have hit ${N(c.X)} but passed ${f1(c.gO.min)} m clear of ${N(fault === a ? b : a)}.`, { key: 'appeal', overlay: { kind: 'ghost', id: fault, t: c.t0 } });
        const tx = `${N(fault)} broke rule ${rule} only because ${N(c.X)} broke a rule first, so ${she(fault)} ${you(fault) ? 'are' : 'is'} exonerated (rule 43.1(b)). Protest dismissed.`;
        F(tc, tx, { key: 'decision' });
        return done(null, null, tx, { result: 'exonerated', exon: [fault], appeal: true });
      }
      F(tc, `Appeal: no other boat that had to keep clear of ${N(fault)} forced ${her(fault)} course in the last few seconds. Appeal dismissed.`, { key: 'appeal' });
    }
    F(tc, text, { key: 'decision' });
    return done(fault, rule, text, { exon: exon || [], result: 'foul', title: TITLES[rule], appeal: appealUsed });
  }
}
const api = { hear, roomTest, series, asternGap, fmt };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.JURY = api;
})(typeof window !== 'undefined' ? window : globalThis);
