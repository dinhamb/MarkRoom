(function () {
'use strict';
const S = window.SIM, DEG = Math.PI / 180;
const $ = id => document.getElementById(id);
// Analytics is deliberately best effort; state lives outside the race engine.
const analytics = window.MarkRoomAnalytics;
function track(event, details) { try { analytics?.track(event, details); } catch {} }
let analyticsRace = null, analyticsDrill = null;
function raceData(r) { return { course: r.course.shape, difficulty: settings.difficulty, fleet: S.fleetOf(r).length, rules: r.rules }; }
function newAttempt() { try { return analytics?.attempt() || null; } catch { return null; } }
function elapsed(a) { return Math.min(86400, Math.max(0, Math.round((performance.now()-a.started)/1000))); }
function completeRace(r) {
  const a=analyticsRace;
  if(!a || a.race!==r || a.completed || !r.boats[0].finished) return;
  a.completed=true;
  track('race_complete',{...a.data,attempt:a.id,duration:elapsed(a),outcome:r.boats[0].dsq?'disqualified':'finished'});
}
const cv = $('cv'), ctx = cv.getContext('2d');
let VW = 0, VH = 0, DPR = 1;
function resize() { DPR = Math.min(2, window.devicePixelRatio || 1); VW = innerWidth; VH = innerHeight; cv.width = Math.round(VW * DPR); cv.height = Math.round(VH * DPR); cv.style.width = VW + 'px'; cv.style.height = VH + 'px'; }
addEventListener('resize', resize); resize();

const store = {
  get(k, d) { try { const v = localStorage.getItem('overlap.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('overlap.' + k, JSON.stringify(v)); } catch (e) { } }
};
const settings = Object.assign({ kites: 'on', course: 'random', flag: 'random', bots: 5, difficulty: 'normal', rules: 'protest', speed: 2, laylines: true, zones: true, shadows: false, helper: true }, store.get('settings', {}));
const saveSettings = () => store.set('settings', settings);

let race = null, demo = null, mode = 'menu', paused = false, steerIn = 0;
const cam = { x: 0, y: -10, z: 6, zm: 1 };
let evIdx = 0, finishSeenAt = null, resultsShown = false, lastHud = 0;
const flashes = [];
const streaks = []; for (let i = 0; i < 70; i++) streaks.push({ x: 0, y: 0, l: 3 + Math.random() * 5, init: false });

// ---------- audio ----------
let actx = null;
function beep(f, dur, vol) {
  try {
    if (!actx) return; const o = actx.createOscillator(), g = actx.createGain();
    o.type = 'sawtooth'; o.frequency.value = f; g.gain.value = vol || 0.06; o.connect(g); g.connect(actx.destination);
    const t = actx.currentTime; g.gain.setValueAtTime(vol || 0.06, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); o.start(t); o.stop(t + dur + 0.02);
  } catch (e) { }
}
const horn = () => beep(220, 0.9, 0.08);

// ---------- helpers ----------
const fmt = t => { const s = Math.abs(t), m = Math.floor(s / 60), r = Math.floor(s % 60); return (t < 0 ? '-' : '') + m + ':' + String(r).padStart(2, '0'); };
const ord = n => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function viewCenter() {
  if (mode === 'replay') { const pb = $('pbot').offsetHeight || 240; return { x: VW / 2, y: 60 + (VH - 60 - pb) / 2 }; }
  if (mode === 'race') return { x: VW / 2, y: 70 + (VH - 70 - 160) / 2 };
  return { x: VW / 2, y: VH / 2 };
}
function baseZoom() { return S.clamp(Math.min(VW, VH) / 58, 3.5, 12); }
function w2s(x, y) { const c = viewCenter(); return [c.x + (x - cam.x) * cam.z, c.y - (y - cam.y) * cam.z]; }

// ---------- state snapshot for rendering ----------
function liveState(r) {
  return {
    t: r.t, W: r.W, live: true, race: r, puffs: (r.puffs || []).map(p => [p.x, p.y, p.r, p.ds]),
    boats: r.boats.map(b => ({ id: b.id, name: b.name, color: b.color, isPlayer: b.isPlayer, x: b.x, y: b.y, h: b.h, v: b.v, twa: b.twa, pen: !!b.pen, ease: b.ease || 0, kite: b.kite ? 1 : b.kiteMove === 'up' ? Math.max(0.2, Math.min(1, (r.t - b.kiteT) / 4)) : b.kiteMove === 'down' ? Math.max(0, 1 - (r.t - b.kiteT) / 3.2) : 0, owed: b.penalties.length ? b.penalties[0].turns : 0, ret: b.returning, fin: b.finished, b }))
  };
}
function frameIndex(r, t) { const f = r.frames; let lo = 0, hi = f.length - 1; if (hi < 0) return -1; if (t <= f[0].t) return 0; if (t >= f[hi].t) return hi; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (f[m].t <= t) lo = m; else hi = m; } return lo; }
function replayState(r, t) {
  const f = r.frames, i = frameIndex(r, t), a = f[i], b = f[Math.min(i + 1, f.length - 1)];
  const k = b.t > a.t ? S.clamp((t - a.t) / (b.t - a.t), 0, 1) : 0;
  const W = a.W + S.norm(b.W - a.W) * k;
  return {
    t, W, live: false, race: r, fi: i, puffs: a.p || [],
    boats: r.boats.map((bt, j) => {
      const p = a.b[j], q = b.b[j], h = S.n360(p[2] + S.norm(q[2] - p[2]) * k), fl = p[4];
      return { id: bt.id, name: bt.name, color: bt.color, isPlayer: bt.isPlayer, x: p[0] + (q[0] - p[0]) * k, y: p[1] + (q[1] - p[1]) * k, h, v: p[3], pen: !!(fl & 1), owed: fl & 2 ? 1 : 0, ret: !!(fl & 4), fin: !!(fl & 8), kite: fl & 64 ? 1 : 0, twa: p[5] != null ? p[5] : S.norm(h - W) };
    })
  };
}

// ---------- drawing ----------
function drawWater(st, dt) {
  const g = ctx.createLinearGradient(0, 0, 0, VH); g.addColorStop(0, '#11466a'); g.addColorStop(1, '#0d3a58');
  ctx.fillStyle = g; ctx.fillRect(0, 0, VW, VH);
  for (const p of st.puffs || []) {
    if (Math.abs(p[0] - cam.x) > VW / cam.z + p[2] || Math.abs(p[1] - cam.y) > VH / cam.z + p[2]) continue;
    const [sx, sy] = w2s(p[0], p[1]), rr = p[2] * cam.z, a = Math.min(0.6, 0.16 + p[3] * 0.1);
    const pg = ctx.createRadialGradient(sx, sy, 0, sx, sy, rr); pg.addColorStop(0, `rgba(1,10,24,${a})`); pg.addColorStop(0.55, `rgba(1,10,24,${a * 0.6})`); pg.addColorStop(1, 'rgba(1,10,24,0)');
    ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(sx, sy, rr, 0, 7); ctx.fill();
  }
  const pr = st.race && st.race.wind && st.race.wind.pres;
  if (pr) {   // a side with more pressure all race: darker water that way
    const [ax] = w2s(-130, 0), [bx] = w2s(130, 0), gg = ctx.createLinearGradient(ax, 0, bx, 0), a = Math.min(0.22, Math.abs(pr) * 0.05);
    gg.addColorStop(0, `rgba(1,10,24,${pr < 0 ? a : 0})`); gg.addColorStop(0.5, 'rgba(1,10,24,0)'); gg.addColorStop(1, `rgba(1,10,24,${pr > 0 ? a : 0})`);
    ctx.fillStyle = gg; ctx.fillRect(0, 0, VW, VH);
  }
  const wt = S.dirv(st.W + 180), hw = VW / cam.z / 2 + 8, hh = VH / cam.z / 2 + 8;
  ctx.strokeStyle = 'rgba(200,230,255,0.10)'; ctx.lineWidth = 1.2; ctx.beginPath();
  for (const s of streaks) {
    if (!s.init || Math.abs(s.x - cam.x) > hw || Math.abs(s.y - cam.y) > hh) { s.x = cam.x + (Math.random() * 2 - 1) * hw; s.y = cam.y + (Math.random() * 2 - 1) * hh; s.init = true; }
    s.x += wt.x * 4 * dt; s.y += wt.y * 4 * dt;
    const [x1, y1] = w2s(s.x, s.y), [x2, y2] = w2s(s.x + wt.x * s.l, s.y + wt.y * s.l); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
  }
  ctx.stroke();
  // Current: little flecks drifting with the water, and a wake streaming off each mark (how you read it for real)
  const rc = st.race; if (!rc || !rc.current) return;
  ctx.fillStyle = 'rgba(170,235,220,0.28)';
  for (const f of flecks) {
    if (!f.init || Math.abs(f.x - cam.x) > hw || Math.abs(f.y - cam.y) > hh) { f.x = cam.x + (Math.random() * 2 - 1) * hw; f.y = cam.y + (Math.random() * 2 - 1) * hh; f.init = true; }
    const c = S.currentAt(rc, st.t, f.x, f.y); f.x += c.x * 6 * dt; f.y += c.y * 6 * dt;
    const [sx, sy] = w2s(f.x, f.y); ctx.fillRect(sx - 1, sy - 1, 2, 2);
  }
  const cm = rc.course; ctx.strokeStyle = 'rgba(220,245,255,.55)'; ctx.lineWidth = 1.5;
  for (const m of [...cm.marks, cm.pin]) {
    const c = S.currentAt(rc, st.t, m.x, m.y), sp = Math.hypot(c.x, c.y); if (sp < 0.03) continue;
    const ux = c.x / sp, uy = c.y / sp, len = 4 + sp * 22, px = -uy, py = ux;
    for (const k of [-1, 1]) line(m.x + px * k * 0.5, m.y + py * k * 0.5, m.x + ux * len + px * k * len * 0.28, m.y + uy * len + py * k * len * 0.28);
  }
}
const flecks = Array.from({ length: 70 }, () => ({}));
function line(x1, y1, x2, y2) { const a = w2s(x1, y1), b = w2s(x2, y2); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
function rayLine(x, y, brg, len) { const d = S.dirv(brg); line(x, y, x + d.x * len, y + d.y * len); }
function label(txt, sx, sy, col, bg, size) {
  ctx.font = `600 ${size || 11}px -apple-system,Segoe UI,Roboto,sans-serif`; const w = ctx.measureText(txt).width;
  if (bg) { ctx.fillStyle = bg; roundRect(sx - w / 2 - 5, sy - 8, w + 10, 16, 6); ctx.fill(); }
  ctx.fillStyle = col || '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(txt, sx, sy);
}
function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
function buoy(m, col, txt) {
  const [sx, sy] = w2s(m.x, m.y), r = Math.max(4, m.r * cam.z);
  ctx.fillStyle = col; ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(sx, sy, r, 0, 7); ctx.fill(); ctx.stroke();
  if (txt) label(txt, sx, sy - r - 10, '#ffe7b0', 'rgba(0,0,0,.35)', 11);
}
function drawShore(st) {
  const c = st.race.course;
  if (c.shore && !c.shores) {
    const sh = c.shore, far = sh.x + sh.side * 2000, [ax] = w2s(sh.x, 0), [bx] = w2s(far, 0);
    ctx.fillStyle = '#3d5a3a'; ctx.fillRect(Math.min(ax, bx), 0, Math.abs(bx - ax), VH);
    const [sx] = w2s(sh.x + sh.side * 2.5, 0); ctx.fillStyle = '#c9b27c'; ctx.fillRect(Math.min(ax, sx), 0, Math.abs(sx - ax), VH);   // beach
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(ax, 0); ctx.lineTo(ax, VH); ctx.stroke();
    for (let y = Math.floor((cam.y - VH / cam.z) / 40) * 40; y < cam.y + VH / cam.z; y += 40) { const [lx, ly] = w2s(sh.x + sh.side * 14, y); label('Shore', lx, ly, '#e8f0d8', 'rgba(0,0,0,.25)', 10); }
    return;
  }
  if (c.lands) drawLands(c);
  // Cliffs: sandstone face, bush on top, and the spectator fleet anchored off the rocks
  for (const sh of c.shores || []) {
    const p = sh.pts, poly = (off, far) => { ctx.beginPath(); p.forEach(([y, x], i) => { const [sx, sy] = w2s(x + sh.side * off, y); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); });
      for (let i = p.length - 1; i >= 0; i--) { const [sx, sy] = w2s(p[i][1] + sh.side * far, p[i][0]); ctx.lineTo(sx, sy); } ctx.closePath(); };
    ctx.fillStyle = sh.bank ? '#7d7a5c' : '#c99a62'; poly(0, sh.bank ? 4 : 9); ctx.fill();          // mud bank or sandstone
    ctx.fillStyle = sh.bank ? '#35502f' : '#3f5a37'; poly(sh.bank ? 3 : 6, 2000); ctx.fill();       // paddocks or bush
    ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = 1.5; ctx.beginPath(); p.forEach(([y, x], i) => { const [sx, sy] = w2s(x, y); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); }); ctx.stroke();
    for (let y = p[0][0] + 12; sh.spectators && y < p[p.length - 1][0] - 6; y += 22) {      // spectator boats, nosed in under the cliffs
      const xs = S.shoreXAt(sh, y); if (xs == null) continue; const k = Math.sin(y * 12.9898) * 43758.5453, f = k - Math.floor(k);
      if (Math.abs(y - cam.y) > VH / cam.z) continue;
      const x = xs + sh.side * (11 + f * 6), yy = y + (f - 0.5) * 8, [sx, sy] = w2s(x, yy), z = cam.z;
      ctx.save(); ctx.translate(sx, sy); ctx.rotate((f - 0.5) * 1.2 + (sh.side < 0 ? 0.3 : -0.3));
      ctx.fillStyle = ['#f4f1ea', '#e8e3d8', '#d9e4ee'][Math.floor(f * 3)]; ctx.fillRect(-1.3 * z, -3 * z, 2.6 * z, 6 * z);
      ctx.fillStyle = 'rgba(30,40,50,.5)'; ctx.fillRect(-0.9 * z, -1 * z, 1.8 * z, 1.6 * z); ctx.restore();
    }
    const lab = sh.spectators ? 'Cliffs · spectator fleet' : sh.bank ? 'Riverbank' : 'Coast';
    for (let i = 1; i < p.length; i += 2) { const [lx, ly] = w2s((p[i][1] + p[i - 1][1]) / 2 + sh.side * 24, (p[i][0] + p[i - 1][0]) / 2); label(lab, lx, ly, '#f3ead8', 'rgba(0,0,0,.3)', 10); }
    if (sh.head) { const tip = p[p.length - 1], [hx, hy] = w2s(tip[1] + sh.side * 16, tip[0] - 6); label(sh.head, hx, hy, '#fff6dc', 'rgba(0,0,0,.45)', 12); }
  }
}
// Land as polygons: bush, with a sandstone cliff band round the coast (clipped inside), the spectator fleet
// anchored off the cliffs, and names.
const FAR_EDGE = 300;
function landPath(ld) { ctx.beginPath(); ld.poly.forEach(([x, y], i) => { const [sx, sy] = w2s(x, y); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); }); ctx.closePath(); }
function coastEdges(ld) {   // the real coastline: every edge but the long ones that only close the polygon off-screen
  if (ld._coast) return ld._coast; const P = ld.poly, out = [];
  const bx = ld.box || [Math.min(...P.map(q => q[0])), Math.min(...P.map(q => q[1])), Math.max(...P.map(q => q[0])), Math.max(...P.map(q => q[1]))];
  const onBox = (a, b) => (a[0] === b[0] && (a[0] === bx[0] || a[0] === bx[2])) || (a[1] === b[1] && (a[1] === bx[1] || a[1] === bx[3]));
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > FAR_EDGE || onBox(a, b)) continue;
    let nx = (b[1] - a[1]) / l, ny = -(b[0] - a[0]) / l; const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    if (S.landNear(ld, mx + nx * 2, my + ny * 2).d < 0) { nx = -nx; ny = -ny; }   // normal pointing out to the water
    out.push({ a, b, l, nx, ny }); }
  return (ld._coast = out);
}
function drawLands(c) {
  for (const ld of c.lands) {
    ctx.save(); landPath(ld); ctx.fillStyle = ld.island ? '#4a6a3e' : '#3f5a37'; ctx.fill(); ctx.clip();
    ctx.strokeStyle = '#c99a62'; ctx.lineWidth = (ld.island ? 5 : 9) * 2 * cam.z; ctx.lineJoin = 'round'; ctx.beginPath();
    for (const e of coastEdges(ld)) { const [ax, ay] = w2s(e.a[0], e.a[1]), [bx, by] = w2s(e.b[0], e.b[1]); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); }
    ctx.stroke(); ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = 1.5; ctx.beginPath();
    for (const e of coastEdges(ld)) { const [ax, ay] = w2s(e.a[0], e.a[1]), [bx, by] = w2s(e.b[0], e.b[1]); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); }
    ctx.stroke();
    if (ld.spectators) for (const e of coastEdges(ld)) for (let u = 10; u < e.l - 6; u += 22) {   // spectator boats, nosed in under the cliffs
      const x0 = e.a[0] + (e.b[0] - e.a[0]) * u / e.l, y0 = e.a[1] + (e.b[1] - e.a[1]) * u / e.l, k = Math.sin((x0 * 7.1 + y0) * 12.9898) * 43758.5453, f = k - Math.floor(k);
      const x = x0 + e.nx * (11 + f * 6), y = y0 + e.ny * (11 + f * 6), [sx, sy] = w2s(x, y), z = cam.z;
      if (sx < -20 || sy < -20 || sx > VW + 20 || sy > VH + 20) continue;
      ctx.save(); ctx.translate(sx, sy); ctx.rotate(Math.atan2(e.nx, e.ny) + (f - 0.5) * 1.2);
      ctx.fillStyle = ['#f4f1ea', '#e8e3d8', '#d9e4ee'][Math.floor(f * 3)]; ctx.fillRect(-1.3 * z, -3 * z, 2.6 * z, 6 * z);
      ctx.fillStyle = 'rgba(30,40,50,.5)'; ctx.fillRect(-0.9 * z, -1 * z, 1.8 * z, 1.6 * z); ctx.restore();
    }
    if (ld.label) { const [lx, ly] = w2s(ld.label.x, ld.label.y); label(ld.name, lx, ly, '#f3ead8', 'rgba(0,0,0,.35)', 10); }
    for (const h of ld.heads || []) { const [hx, hy] = w2s(h.x + (h.dx || 0), h.y + (h.dy || 0)); label(h.name, hx, hy, '#fff6dc', 'rgba(0,0,0,.45)', 12); }
    if (ld.cliff && !ld.island) for (const e of coastEdges(ld)) if (e.l > 60) { const [lx, ly] = w2s((e.a[0] + e.b[0]) / 2 - e.nx * 24, (e.a[1] + e.b[1]) / 2 - e.ny * 24); label('Cliffs · spectator fleet', lx, ly, '#f3ead8', 'rgba(0,0,0,.3)', 10); }
  }
}
function drawFrontLine(c, t) {   // the big boats' start line, with a flag boat at each end
  const f = c.frontLine; if (!f) return;
  ctx.setLineDash([6, 8]); ctx.lineWidth = 1.6; ctx.strokeStyle = t < 0 ? 'rgba(200,170,255,.75)' : 'rgba(200,170,255,.35)'; line(f.a, f.y, f.b, f.y); ctx.setLineDash([]);
  buoy({ x: f.a, y: f.y, r: 0.8 }, '#b79cff'); buoy({ x: f.b, y: f.y, r: 0.8 }, '#b79cff', 'Big boats\' line');
}
function drawCourse(st) {
  const c = st.race.course, W = st.W, Z = S.ZONE;
  drawShore(st);
  if (settings.zones) {
    ctx.setLineDash([5, 6]); ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 1.2;
    for (const m of c.marks) { const [sx, sy] = w2s(m.x, m.y); ctx.beginPath(); ctx.arc(sx, sy, Z * cam.z, 0, 7); ctx.stroke(); }
    ctx.setLineDash([]);
  }
  ctx.setLineDash([8, 7]); ctx.lineWidth = 2; ctx.strokeStyle = st.t < 0 ? 'rgba(255,190,90,.8)' : 'rgba(255,255,255,.55)';
  line(c.pin.x, c.pin.y, c.cb.x, c.cb.y); ctx.setLineDash([]);
  drawFrontLine(c, st.t);
  if (c.finish) {   // a separate finish line, with a buoy at each end
    const f = c.finish; ctx.setLineDash([4, 6]); ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(160,230,255,.7)'; line(f.a.x, f.a.y, f.b.x, f.b.y); ctx.setLineDash([]);
    buoy({ x: f.a.x, y: f.a.y, r: 0.8 }, '#8fe3ff'); buoy({ x: f.b.x, y: f.b.y, r: 0.8 }, '#8fe3ff', 'Finish');
  }
  // committee boat
  const d = S.dirv(W), s = S.stbv(W), [cx, cy] = w2s(c.cb.x, c.cb.y);
  const pts = [[0, 3.4], [1.3, 1.2], [1.3, -3.2], [-1.3, -3.2], [-1.3, 1.2]].map(([r, f]) => w2s(c.cb.x + d.x * f + s.x * r, c.cb.y + d.y * f + s.y * r));
  ctx.fillStyle = '#cfd8de'; ctx.strokeStyle = '#7b8a94'; ctx.lineWidth = 1.5; ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#ff8a1f'; ctx.fillRect(cx - 1, cy - 14, 2, 14); ctx.fillRect(cx + 1, cy - 14, 9, 6);
  label('Committee', cx, cy + Math.max(14, 3.6 * cam.z), '#dfe7ec', 'rgba(0,0,0,.35)', 10);
  buoy(c.pin, '#ff8a1f', 'Pin');
  for (const m of c.marks) buoy(m, '#ffb020', (m.gate ? 'Gate' : m.id) + (m.sense < 0 ? ' ↻' : ' ↺'));
  // a gate: dotted line between the two marks
  for (const lg of c.legs) if (lg.marks.length > 1) { ctx.setLineDash([3, 6]); ctx.strokeStyle = 'rgba(255,200,120,.5)'; ctx.lineWidth = 1.2; line(lg.marks[0].x, lg.marks[0].y, lg.marks[1].x, lg.marks[1].y); ctx.setLineDash([]); }
}
function drawLaylines(st) {
  const c = st.race.course, b = st.race.boats[0], W0 = b.W != null ? b.W : st.W, CH = S.CH, DN = S.DN;
  // With current, a layline is where your track over the ground (heading plus drift) passes the mark.
  const rayLine = (x, y, brg, len) => {
    const sail = S.n360(brg + 180), cur = S.currentAt(st.race, st.t, x, y), v = S.polarAt(S.norm(sail - W0), b.tws || 12), d = S.dirv(sail);
    const gx = d.x * v + cur.x, gy = d.y * v + cur.y, g = Math.hypot(gx, gy) || 1; line(x, y, x - gx / g * len, y - gy / g * len);
  };
  const W = W0;
  ctx.lineWidth = 1.3; ctx.setLineDash([10, 8]);
  const lg = b.started ? c.legs[b.leg - 1] : c.legs[0];
  if (b.finished || !lg) { ctx.setLineDash([]); return; }
  if (!lg.finish && lg.kind === 'beat') for (const m of lg.marks) {
    ctx.strokeStyle = 'rgba(120,255,190,.4)'; rayLine(m.x, m.y, W + 180 - CH, 320);
    ctx.strokeStyle = 'rgba(255,140,140,.4)'; rayLine(m.x, m.y, W + 180 + CH, 320);
  } else if (!lg.finish && lg.kind === 'run') for (const m of lg.marks) {
    ctx.strokeStyle = 'rgba(120,255,190,.4)'; rayLine(m.x, m.y, W + (180 - DN), 320);
    ctx.strokeStyle = 'rgba(255,140,140,.4)'; rayLine(m.x, m.y, W - (180 - DN), 320);
  } else if (lg.finish && !c.finish) {
    ctx.strokeStyle = 'rgba(120,255,190,.35)'; rayLine(c.cb.x, c.cb.y, W + 180 - CH, 140); rayLine(c.pin.x, c.pin.y, W + 180 - CH, 140);
    ctx.strokeStyle = 'rgba(255,140,140,.35)'; rayLine(c.pin.x, c.pin.y, W + 180 + CH, 140); rayLine(c.cb.x, c.cb.y, W + 180 + CH, 140);
  }
  ctx.setLineDash([]);
}
function drawShadows(st) {
  const wt = S.dirv(st.W + 180), TWS = 12 * S.KN, Lb = S.L;
  for (const b of st.boats) {
    if (b.fin || Math.abs(b.x - cam.x) > 90 || Math.abs(b.y - cam.y) > 120) continue;
    const d = S.dirv(b.h); let ax = wt.x * TWS - d.x * b.v, ay = wt.y * TWS - d.y * b.v; const l = Math.hypot(ax, ay) || 1; ax /= l; ay /= l;
    const len = 7 * Lb, w = 1 + len * 0.22, px = -ay, py = ax;
    const p0 = w2s(b.x + px * 1, b.y + py * 1), p1 = w2s(b.x - px * 1, b.y - py * 1), p2 = w2s(b.x + ax * len - px * w, b.y + ay * len - py * w), p3 = w2s(b.x + ax * len + px * w, b.y + ay * len + py * w);
    const [sx, sy] = w2s(b.x, b.y), [ex, ey] = w2s(b.x + ax * len, b.y + ay * len);
    const g = ctx.createLinearGradient(sx, sy, ex, ey); g.addColorStop(0, 'rgba(0,8,20,.2)'); g.addColorStop(1, 'rgba(0,8,20,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p3[0], p3[1]); ctx.lineTo(p2[0], p2[1]); ctx.lineTo(p1[0], p1[1]); ctx.closePath(); ctx.fill();
  }
}
function drawTrails(st) {
  const r = st.race, f = r.frames; if (!f.length) return;
  const end = st.live ? f.length - 1 : st.fi, start = Math.max(0, end - 60);
  ctx.lineWidth = 1.5;
  for (let j = 0; j < st.boats.length; j++) {
    const b = st.boats[j]; if (Math.abs(b.x - cam.x) > 120 || Math.abs(b.y - cam.y) > 150) continue;
    ctx.strokeStyle = b.isPlayer ? 'rgba(255,230,140,.35)' : 'rgba(255,255,255,.14)'; ctx.beginPath();
    let first = true;
    for (let i = start; i <= end; i += 2) { const p = f[i].b[j], s = w2s(p[0], p[1]); if (first) { ctx.moveTo(s[0], s[1]); first = false; } else ctx.lineTo(s[0], s[1]); }
    const s = w2s(b.x, b.y); ctx.lineTo(s[0], s[1]); ctx.stroke();
  }
}
const HULL = [[0, 2.1], [0.6, 0.9], [0.7, -0.6], [0.58, -2.1], [-0.58, -2.1], [-0.7, -0.6], [-0.6, 0.9]];
function drawBoat(b, st, hl) {
  const d = S.dirv(b.h), s = S.stbv(b.h), tf = (r, f) => w2s(b.x + d.x * f + s.x * r, b.y + d.y * f + s.y * r);
  const [sx, sy] = w2s(b.x, b.y);
  if (sx < -60 || sy < -60 || sx > VW + 60 || sy > VH + 60) return;
  ctx.globalAlpha = b.fin && !b.isPlayer ? 0.45 : 1;
  if (b.isPlayer || hl) { ctx.strokeStyle = hl ? 'rgba(255,255,255,.85)' : 'rgba(255,230,140,.55)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(sx, sy, Math.max(12, 3.2 * cam.z), 0, 7); ctx.stroke(); }
  if (b.pen) { const a = performance.now() / 300; ctx.strokeStyle = '#ff6161'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(sx, sy, Math.max(14, 3.6 * cam.z), a, a + 4.2); ctx.stroke(); }
  ctx.fillStyle = b.color; ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 1.2; ctx.beginPath();
  HULL.forEach(([r, f], i) => { const p = tf(r, f); i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }); ctx.closePath(); ctx.fill(); ctx.stroke();
  // sail
  const at = Math.abs(b.twa), side = b.twa > 0 ? 1 : -1;
  let a = S.clamp(at * 0.5 - 4, 6, 85); if (at < 28) a = at * 0.9 + Math.sin(performance.now() / 70) * 4; else if (b.ease > 0.5) a = Math.min(88, at - 6) + Math.sin(performance.now() / 70 + b.id) * 5;
  const mf = 0.7, bl = 2.5, ex = -Math.cos(a * DEG) * bl, ey = side * Math.sin(a * DEG) * bl;
  const m0 = tf(0, mf), m1 = tf(ey, mf + ex), mid = tf(ey * 0.5 + side * 0.35, mf + ex * 0.5);
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1.6, 0.22 * cam.z); ctx.beginPath(); ctx.moveTo(m0[0], m0[1]); ctx.quadraticCurveTo(mid[0], mid[1], m1[0], m1[1]); ctx.stroke();
  ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(m0[0], m0[1], Math.max(1.5, 0.12 * cam.z), 0, 7); ctx.fill();
  if (b.kite > 0.05) {   // asymmetric spinnaker: tack at the bow, bellied out to leeward and ahead
    const k = b.kite, lw = -side, tk = tf(0, 2.3), cl = tf(lw * 2.6 * k, 0.2 + 2.6 * (1 - k)), bel = tf(lw * 3.6 * k, 3.2 * k + 1.2);
    ctx.globalAlpha *= 0.85; ctx.fillStyle = b.color; ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(tk[0], tk[1]); ctx.quadraticCurveTo(bel[0], bel[1], cl[0], cl[1]); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.globalAlpha = b.fin && !b.isPlayer ? 0.45 : 1;
  }
  // labels
  let tag = b.name; const rb = st.race.boats[b.id], big = rb && rb.maxi; const ly = sy - Math.max(18, 3.4 * cam.z);
  label(tag, sx, ly, b.isPlayer ? '#ffe58a' : big ? '#2a1f45' : '#fff', big ? 'rgba(205,185,255,.9)' : 'rgba(0,0,0,.4)', 11);   // big boats: lilac tags, like their start line
  let bx = sx, by = ly - 16;
  if (b.ret) label('OCS', bx, by, '#1a1200', '#ffb347', 10), by -= 16;
  if (b.owed && !b.pen) label(st.live ? (b.owed === 2 ? '2 turns' : '1 turn') : 'owes turns', bx, by, '#fff', '#c8323b', 10), by -= 16;
  if (b.fin && st.live && b.b) { const pl = place(st.race, b.b); if (pl) label(pl, bx, by, '#0d2', 'rgba(0,0,0,.5)', 10); }
  ctx.globalAlpha = 1;
}
function place(r, b) { if (!b.finished) return null; if (b.maxi) return b.dsq ? 'DSQ' : ord(r.boats.filter(o => o.maxi && o.finished && !o.dsq && o.finishT <= b.finishT).length) + ' (maxi)'; const s = S.scores(r).find(q => q.b === b); if (b.dsq) return b.flagPen || 'DSQ'; return ord(s.pts) + (s.code ? ' (' + s.code + ')' : ''); }
function drawHelper(st) {
  const r = st.race, me = r.boats[0]; if (me.finished) return;
  const near = r.boats.filter(o => o !== me && !o.finished && S.hyp(o, me) < 22).sort((a, b) => S.hyp(a, me) - S.hyp(b, me)).slice(0, 3);
  for (const o of near) {
    const h = S.rowHint(r, me, o);
    const col = h.mine ? '#3ddc97' : '#ff6161';
    ctx.strokeStyle = col; ctx.globalAlpha = 0.75; ctx.lineWidth = 1.6; ctx.setLineDash([4, 5]); line(me.x, me.y, o.x, o.y); ctx.setLineDash([]); ctx.globalAlpha = 1;
    let txt = h.mine ? 'Your ROW' : 'Keep clear';
    if (h.rule === '18.2') txt = h.mine ? 'Your mark-room' : 'Give mark-room';
    const [sx, sy] = w2s(o.x, o.y);
    label(`${txt} · ${h.rule}`, sx, sy + Math.max(18, 3.4 * cam.z), h.mine ? '#062' : '#fff', h.mine ? '#3ddc97' : '#c8323b', 10.5);
  }
}
function drawFlashes(st) {
  const now = st.t;
  for (const f of flashes) {
    const age = now - f.t; if (age < 0 || age > 2.5) continue;
    const [sx, sy] = w2s(f.x, f.y); ctx.strokeStyle = `rgba(255,97,97,${1 - age / 2.5})`; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(sx, sy, 10 + age * 18, 0, 7); ctx.stroke();
  }
}
function drawMinimap(st) {
  const w = 56, h = 96, x0 = VW - w - 12, y0 = (mode === 'replay' ? $('ptop').offsetHeight + 4 : $('topbtns').offsetTop + $('topbtns').offsetHeight + 10);
  const bb = st.race.course.bounds || { x0: -90, x1: 90, y0: -75, y1: 255 }, sc = Math.min(w / (bb.x1 - bb.x0), h / (bb.y1 - bb.y0)), cx0 = x0 + (w - (bb.x1 - bb.x0) * sc) / 2;
  const X = x => cx0 + (x - bb.x0) * sc, Y = y => y0 + (bb.y1 - y) * sc;
  ctx.fillStyle = 'rgba(4,14,22,.55)'; roundRect(x0, y0, w, h, 10); ctx.fill();
  const c = st.race.course;
  ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(X(c.pin.x), Y(0)); ctx.lineTo(X(c.cb.x), Y(0)); ctx.stroke();
  ctx.fillStyle = '#ffb020'; for (const m of c.marks) { ctx.beginPath(); ctx.arc(X(m.x), Y(m.y), 2.5, 0, 7); ctx.fill(); }
  if (c.shore && !c.shores) { const xs = Math.max(x0, Math.min(x0 + w, X(c.shore.x))); ctx.fillStyle = 'rgba(80,120,70,.8)'; c.shore.side < 0 ? ctx.fillRect(x0, y0 + 4, xs - x0, h - 8) : ctx.fillRect(xs, y0 + 4, x0 + w - xs, h - 8); }
  if (c.lands) { ctx.save(); roundRect(x0, y0, w, h, 10); ctx.clip(); ctx.fillStyle = 'rgba(110,130,80,.85)';
    for (const ld of c.lands) { ctx.beginPath(); ld.poly.forEach(([x, y], i) => i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))); ctx.closePath(); ctx.fill(); }
    ctx.restore(); }
  for (const sh of c.shores || []) { ctx.fillStyle = 'rgba(110,130,80,.85)'; ctx.beginPath(); sh.pts.forEach(([y, x], i) => i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y)));
    const edge = sh.side < 0 ? x0 : x0 + w; ctx.lineTo(edge, Y(sh.pts[sh.pts.length - 1][0])); ctx.lineTo(edge, Y(sh.pts[0][0])); ctx.closePath(); ctx.fill(); }
  if (c.finish) { ctx.strokeStyle = 'rgba(160,230,255,.8)'; ctx.beginPath(); ctx.moveTo(X(c.finish.a.x), Y(c.finish.a.y)); ctx.lineTo(X(c.finish.b.x), Y(c.finish.b.y)); ctx.stroke(); }
  for (const b of st.boats) { ctx.fillStyle = b.color; ctx.globalAlpha = b.fin && !b.isPlayer ? 0.4 : 1; ctx.beginPath(); ctx.arc(X(b.x), Y(b.y), b.isPlayer ? 3.2 : 2.2, 0, 7); ctx.fill(); }
  ctx.globalAlpha = 1;
  const wd = S.dirv(st.W + 180), cx = x0 + w / 2, cy = y0 + h + 16;
  ctx.strokeStyle = '#bfe3ff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx - wd.x * 10, cy + wd.y * 10); ctx.lineTo(cx + wd.x * 10, cy - wd.y * 10); ctx.stroke();
  const ax = cx + wd.x * 10, ay = cy - wd.y * 10, an = Math.atan2(-wd.y, wd.x);
  ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax - 6 * Math.cos(an - 0.5), ay - 6 * Math.sin(an - 0.5)); ctx.moveTo(ax, ay); ctx.lineTo(ax - 6 * Math.cos(an + 0.5), ay - 6 * Math.sin(an + 0.5)); ctx.stroke();
  label('wind ' + Math.round(S.n360(st.W)) + '°', cx, cy + 18, '#bfe3ff', null, 10);
  const rc = st.race; if (rc && rc.current) {
    const me = st.boats[0], c = S.currentAt(rc, st.t, me.x, me.y), sp = Math.hypot(c.x, c.y), y2 = cy + 44;
    if (sp > 0.02) { const ux = c.x / sp, uy = c.y / sp, L2 = 6 + sp * 18;
      ctx.strokeStyle = '#9fe8d4'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx - ux * L2, y2 + uy * L2); ctx.lineTo(cx + ux * L2, y2 - uy * L2); ctx.stroke();
      const an = Math.atan2(-uy, ux), ax = cx + ux * L2, ay = y2 - uy * L2;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax - 5 * Math.cos(an - 0.5), ay - 5 * Math.sin(an - 0.5)); ctx.moveTo(ax, ay); ctx.lineTo(ax - 5 * Math.cos(an + 0.5), ay - 5 * Math.sin(an + 0.5)); ctx.stroke(); }
    label('current ' + (sp / S.KN).toFixed(1) + ' kn', cx, y2 + 20, '#9fe8d4', null, 10);
  }
}
function drawReplayMarks(st) {
  const inc = rp.sel >= 0 ? race.incidents[rp.sel] : null; if (!inc) return;
  const dtI = st.t - inc.t;
  const A = st.boats[inc.fault != null ? inc.fault : inc.protestor], B = inc.other != null && st.boats[inc.other] !== A ? st.boats[inc.other] : null;
  if (B) {
    ctx.strokeStyle = Math.abs(dtI) < 1.5 ? '#ff6161' : 'rgba(255,255,255,.5)'; ctx.lineWidth = 2; ctx.setLineDash([4, 4]); line(A.x, A.y, B.x, B.y); ctx.setLineDash([]);
  }
  for (const b of [A, B]) {
    if (!b) continue; const [sx, sy] = w2s(b.x, b.y); const tack = Math.abs(b.twa) < 1 ? '' : (b.twa < 0 ? 'Stbd' : 'Port');
    label(tack, sx, sy + Math.max(18, 3.4 * cam.z), '#dff', 'rgba(0,0,0,.5)', 10);
  }
  if (dtI > -0.2 && dtI < 2.5) { const [sx, sy] = w2s(inc.x, inc.y); ctx.strokeStyle = `rgba(255,97,97,${1 - dtI / 2.5})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(sx, sy, 10 + dtI * 18, 0, 7); ctx.stroke(); }
}
function render(st, dt) {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  drawWater(st, dt);
  drawCourse(st);
  if (settings.laylines && st.live && st.race === race) drawLaylines(st);
  if (settings.shadows) drawShadows(st);
  drawTrails(st);
  const hlIds = mode === 'replay' && rp.sel >= 0 ? [race.incidents[rp.sel].fault, race.incidents[rp.sel].other] : [];
  for (let i = st.boats.length - 1; i >= 0; i--) drawBoat(st.boats[i], st, hlIds.includes(st.boats[i].id));
  if (mode === 'replay') { drawReplayMarks(st); drawHearing(st); } else drawBubbles(st);
  if (st.live && settings.helper && st.race === race) drawHelper(st);
  if (st.live) drawFlashes(st);
  if (mode !== 'menu') drawMinimap(st);
}

// ---------- camera ----------
cam.auto = 1;
function updateCam(tx, ty, dt) {
  const k = Math.min(1, dt * 4); cam.x += (tx - cam.x) * k; cam.y += (ty - cam.y) * k;
  const tz = baseZoom() * cam.zm * cam.auto; cam.z += (tz - cam.z) * Math.min(1, dt * 6);
}

// ---------- HUD ----------
function updateHud() {
  const r = race, me = r.boats[0], c = r.course;
  $('clock').textContent = fmt(r.t);
  let leg = '';
  if (me.finished) leg = me.flagPen ? `Finished — ${me.flagPen} (${me.flagPen === 'UFD' ? 'U' : 'black'} flag)` : me.dsq ? (me.dsqReason ? 'Finished — DSQ after a hearing' : 'Finished — DSQ (penalty not taken)') : 'Finished ' + place(r, me);
  else if (r.t < 0) leg = `${r.flag === 'black' ? 'Black' : r.flag} flag · ${me.iflag ? 'over in the last minute: round an end after the gun' : me.flagHit ? (me.flagHit === 'Z' ? 'in the triangle: 20% penalty' : 'in the triangle: disqualified') : 'be on the line at 0:00'}`;
  else if (!me.started) leg = me.roundEnd ? 'I flag: sail round an end of the line, then start' : me.returning ? 'OCS! Dip back below the line' : (S.bowY(me) > 0 ? 'Not started — return below the line' : 'Cross the line to start');
  else { const lg = c.legs[me.leg - 1], K = { beat: 'Beat', run: 'Run', reach: 'Reach' }[S.legKind(r, me)];
    leg = `${K} ${me.leg}/${c.legs.length} → ` + (S.viaOf(r, me) ? 'round the bend to the Heads' : lg.finish ? 'Finish line' : lg.marks.length > 1 ? 'Gate: round either mark' : `${lg.marks[0].name[0].toUpperCase() + lg.marks[0].name.slice(1)} (to ${lg.marks[0].sense < 0 ? 'starboard' : 'port'})`); }
  for (const ps of Object.values(r.pairs)) { const q = ps.r20; if (!q) continue;
    if (q.hailer === 0 && q.reply && q.reply !== 'none' && !q.done) leg = 'Tack now! (rule 20)';
    if (q.hailed === 0 && !q.reply) leg = 'Hailed for room to tack: tack, or YOU TACK'; }
  if (me.kite && !me.kiteMove && Math.abs(me.twa) < 80) leg = 'Kite collapsing! Bear away or drop it';
  else if (me.kite && !me.kiteMove) { const m = S.nextMark(r, me); const nl = c.legs[me.leg]; if (m && Math.hypot(m.x - me.x, m.y - me.y) < 25 && (!nl || nl.kind === 'beat' || nl.finish)) leg = 'Drop the kite before the mark'; }
  if (r.drill && !r.drillOver && !/Tack now|Hailed|Kite/.test(leg)) leg = 'Drill: ' + r.drill.title;
  $('leg').textContent = leg;
  const st = S.standings(r), pos = st.indexOf(me) + 1;
  $('pos').innerHTML = r.t < 0 ? `<small>${st.length} boats</small>` : `${pos}<small>/${st.length}</small>`;
  const kn = (me.v / S.KN).toFixed(1), tw = Math.round(Math.abs(me.twa)), tk = me.twa < 0 ? 'stbd' : 'port';
  let extra = '';
  const wLine = S.windField(r, r.t, 0, 0).dir;
  if (r.t < 0) {
    const bias = Math.round(S.norm(wLine)); extra = Math.abs(bias) < 1 ? '<span>Line square</span>' : `<span>Line bias: <b>${bias > 0 ? 'committee' : 'pin'} end +${Math.abs(bias)}°</b></span>`;
  } else if (Math.abs(me.twa) < 90 && !me.finished) {
    const sh = Math.round(me.twa < 0 ? S.norm(me.W - r.wind.base) : S.norm(r.wind.base - me.W));
    extra = sh >= 1 ? `<span class="lift">Lifted +${sh}°</span>` : sh <= -1 ? `<span class="head">Headed ${sh}° — tack?</span>` : '<span>On mean wind</span>';
  }
  const pf = me.tws - 12, puff = pf > 0.6 ? `<span class="lift">Puff +${pf.toFixed(1)} kn</span>` : '';
  const sh = me.shadow < 0.97 ? `<span class="head">Dirty air −${Math.round((1 - me.shadow) * 100)}%</span>` : '';
  $('r2').innerHTML = `<span><b class="mono">${kn}</b> kn</span><span><b class="mono">${tw}°</b> ${tk}${me.tacking ? ' (tacking)' : ''}</span>${extra}${puff}${sh}`;
  const owed = me.penalties.length && !me.pen, hailed = !owed && !me.pen && !me.finished ? S.openHailAgainst(r, me) : null;
  updateButtons(r, me, owed, hailed);
  const pb = $('penBanner');
  if (hailed) { const left = Math.max(0, Math.ceil((S.ACCEPT_WINDOW * (r.timeScale || 1) - (r.t - hailed.hailT)) / (r.timeScale || 1)));
    pb.hidden = false; pb.textContent = `${r.boats[hailed.protestor].name} protests you (rule ${hailed.rule}). Tap PENALTY within ${left}s to take your turns, or defend it at the hearing.`; }
  else if (owed && !me.finished) { const p = me.penalties[0]; pb.hidden = false; pb.textContent = `You owe a ${p.turns === 2 ? 'two-turns' : 'one-turn'} penalty (rule ${p.rule}). Get clear, then tap PENALTY, or tack and gybe yourself, turning the same way.`; }
  else if (me.pen) { const q = me.pen; pb.hidden = false; pb.textContent = `Penalty: tacks ${q.tacks}/${q.turns}, gybes ${q.gybes}/${q.turns}${q.auto ? '' : ' (steering by hand — keep turning the same way)'}. Keep clear of others (rule 21.2).`; }
  else pb.hidden = true;
  document.body.classList.toggle('pen', !pb.hidden);
  $('bTack').textContent = Math.abs(me.twa) < 90 ? 'TACK' : 'GYBE';
}
// ---------- contextual buttons ----------
let actNow = null, hailSeen = null;
function legUp(r, me) { if (!me.started) return true; return S.legKind(r, me) === 'beat'; }
function setBtn(id, cls, main, sub) { const b = $(id); b.className = cls; b.innerHTML = `<b>${main}</b><small>${sub || '&nbsp;'}</small>`; }
function updateButtons(r, me, owed, hailed) {
  if (kiteMode()) {
    const k = me.kiteMove === 'up' ? ['Hoisting…', 'kite going up'] : me.kiteMove === 'down' ? ['Dropping…', 'kite coming down'] : me.kite ? ['Drop kite', Math.abs(me.twa) < 80 ? 'collapsing!' : 'tap to drop'] : ['Hoist kite', 'tap to hoist'];
    setBtn('bLuff', me.kite && !me.kiteMove ? 'kite' + (Math.abs(me.twa) < 80 ? ' back' : '') : me.kiteMove ? 'on' : '', k[0], k[1]);
  } else if (luffPrev == null && /Hoist|Drop|Hoisting|Dropping/.test($('bLuff').textContent)) setBtn('bLuff', '', 'Luff', 'hold · longer backs');
  // Auto: the angle for this leg, lit while the boat is holding it
  const kind = me.started ? S.legKind(r, me) : 'beat';
  if (kind === 'reach') {
    const t = reachTwa(r, me), hold = t != null && me.ctl.mode === 'twa' && !me.ctl.man && Math.abs(me.ctl.twa - t) < 4 && luffPrev == null;
    setBtn('bAuto', hold ? 'on' : '', 'Auto →', hold ? 'holding' : 'to the mark');
  } else {
    const up = kind === 'beat', ang = up ? S.CH : me.kite ? S.DNK : S.DN, hold = me.ctl.mode === 'twa' && !me.ctl.man && Math.abs(Math.abs(me.ctl.twa) - ang) < 0.5 && luffPrev == null;
    setBtn('bAuto', hold ? 'on' : '', `Auto ${up ? '↑' : '↓'}`, hold ? 'holding' : up ? 'close-hauled' : 'best run');
  }
  // Action: penalty owed / live hail / protest
  let hail = me.finished ? null : S.hailOption(r, me);
  const now = performance.now();
  if (hail) hailSeen = { opt: hail, at: now }; else if (hailSeen && now - hailSeen.at < 1000 && !hailSeen.opt.o.finished) hail = hailSeen.opt;
  if (me.pen) actNow = { kind: 'busy', cls: 'off', main: 'Turning', sub: 'penalty' };
  else if (hail && !(r.hails || []).some(h => h.to === hail.o.id && r.t - h.t < 4)) actNow = { kind: 'hail', opt: hail, cls: 'hail', main: hail.label, sub: hail.o.name };
  else if (owed || hailed) actNow = { kind: 'pen', cls: 'owed', main: 'PENALTY', sub: hailed ? `${r.boats[hailed.protestor].name} protests` : `${me.penalties[0].turns === 2 ? 'two' : 'one'} turn${me.penalties[0].turns === 2 ? 's' : ''} owed` };
  else if (r.rules === 'protest' && !me.finished) actNow = { kind: 'protest', cls: 'prot', main: 'Protest', sub: 'last 15 s' };
  else actNow = { kind: 'none', cls: 'off', main: me.finished ? 'Finished' : 'Umpired', sub: '' };
  setBtn('bAct', actNow.cls, actNow.main, actNow.sub);
}
function doPenalty() { const me = meB(); if (!me || paused) return;
  if (!me.penalties.length && S.acceptPenalty(race, me)) { toast('<b>Penalty accepted</b>Doing your turns now. That settles the protest.', 'good', 3500); }
  if (!S.startPenalty(race, me)) toast(me.pen && me.pen.auto ? 'Already turning' : 'No penalty owed', '', 1500); }
function doProtest() { const me = meB(); if (!me || paused) return; const res = S.playerProtest(race, me);
  if (res.ok) { track('protest_lodged'); toast(`<b>“Protest!”</b>${esc(res.msg)}`, res.msg.includes('accepts') ? 'good' : '', 5000); horn(); bubble(0, 'Protest!'); } else toast(esc(res.msg), '', 3000); }
function doAction() {
  const me = meB(); if (!me || paused || !actNow) return;
  if (actNow.kind === 'hail') { const opt = actNow.opt, res = S.playerHail(race, me, opt); bubble(0, opt.label); beep(700, 0.08, 0.04); hailSeen = null;
    if (res.reply) setTimeout(() => { toast(esc(res.reply), res.reply.includes('No room') ? 'bad' : '', 3500); bubble(opt.o.id, res.reply.replace(/^[^:]+: /, '').replace(/"/g, '')); }, 700); updateHud(); }
  else if (actNow.kind === 'pen') doPenalty();
  else if (actNow.kind === 'protest') doProtest();
}
const bubbles = [];
function bubble(id, text) { bubbles.push({ id, text, until: performance.now() + 2200 }); }
function drawBubbles(st) {
  const now = performance.now();
  for (let i = bubbles.length - 1; i >= 0; i--) { const q = bubbles[i]; if (now > q.until) { bubbles.splice(i, 1); continue; }
    const b = st.boats[q.id]; if (!b) continue; const [sx, sy] = w2s(b.x, b.y);
    ctx.globalAlpha = Math.min(1, (q.until - now) / 400); label(q.text, sx, sy - Math.max(34, 6 * cam.z), '#1a1200', '#ffe58a', 12); ctx.globalAlpha = 1; }
}
function toast(html, cls, ms) {
  const el = document.createElement('div'); el.className = 'toast ' + (cls || ''); el.innerHTML = html;
  el.addEventListener('click', () => el.remove());
  const box = $('toasts'); box.prepend(el); while (box.children.length > 2) box.lastChild.remove();
  setTimeout(() => el.remove(), ms || 3500);
}
function handleEvents() {
  const r = race;
  while (evIdx < r.events.length) {
    const e = r.events[evIdx++];
    if (e.kind === 'gun') { toast('Start!', 'gun', 2000); horn(); continue; }
    if (e.kind === 'recall') { toast(`<b>General recall</b>${esc(e.text.replace(/^General recall \(first substitute\)\. /, ''))} ${esc(r.recallNote || '')}`, 'bad', 9000); horn(); setTimeout(horn, 700); lastCount = 60; continue; }
    const mine = e.ids[0] === 0, inv = e.ids.includes(0);
    if (e.kind === 'flag') { if (mine) { toast(`<b>${e.text.includes('recall') ? 'Over early' : 'Start flag'}</b>${esc(e.text.replace(/^Individual recall \(X flag\): You OCS — (.)/, (m, c) => 'Individual recall: you were over at the gun. ' + c.toUpperCase()))}`, 'bad', 7000); beep(440, 0.25, 0.05); } else if (S.hyp(r.boats[e.ids[0]], r.boats[0]) < 80) toast(esc(e.text), '', 3000); continue; }
    if (e.kind === 'foul') {
      const inc = r.incidents[r.incidents.length - 1];
      if (inc) flashes.push({ t: inc.t, x: inc.x, y: inc.y });
      if (mine) { toast(`<b>Penalty: rule ${esc(inc ? inc.rule : '')}</b>${esc(inc ? inc.text : e.text)}`, 'bad', 7000); try { navigator.vibrate && navigator.vibrate(120); } catch (x) { } beep(440, 0.25, 0.05); }
      else if (inv) toast(`<b>${esc(r.boats[e.ids[0]].name)} penalised</b>${esc(inc ? inc.text : e.text)}`, 'good', 6000);
      else if (S.hyp(r.boats[e.ids[0]], r.boats[0]) < 60) toast(esc(e.text), '', 2500);
    } else if (e.kind === 'phail') { continue;
    } else if (e.kind === 'bhail') { bubble(e.ids[0], e.text); beep(520, 0.08, 0.035);
      if (e.ids[1] === 0 && e.text === 'Room to tack!') toast(`<b>${esc(r.boats[e.ids[0]].name)} hails for room to tack</b>She has to tack to avoid the shore. Tack as soon as you can, or tap YOU TACK and then give her room to tack (rule 20).`, 'bad', 6000);
      if (e.ids[1] === 0 && e.text === 'You tack!') toast(`<b>${esc(r.boats[e.ids[0]].name)}: "You tack!"</b>Tack now. She has to give you room to tack and keep clear.`, '', 5000);
      if (e.ids[1] === 0 && e.text === 'Tacking!') toast(`<b>${esc(r.boats[e.ids[0]].name)} is tacking</b>Now you tack too, as soon as you can.`, '', 4000);
      continue;
    } else if (e.kind === 'hail' && inv) { bubble(e.ids[1], 'Protest!'); toast(`<b>${esc(r.boats[e.ids[1]].name)} protests you</b>${esc(e.text.replace(/^[^:]+: /, ''))}`, 'bad', 7000); try { navigator.vibrate && navigator.vibrate(120); } catch (x) { } beep(440, 0.25, 0.05);
      const inc = r.incidents[r.incidents.length - 1]; if (inc) flashes.push({ t: inc.t, x: inc.x, y: inc.y }); }
    else if (e.kind === 'reply' && inv) toast(esc(e.text), e.ids[0] === 0 ? '' : 'good', 5000);
    else if (e.kind === 'hearing') { if (inv) toast(`<b>Hearing</b>${esc(e.text.replace(/^Hearing: /, ''))}`, e.text.includes('You broke') ? 'bad' : 'good', 7000); }
    else if (inv && e.kind !== 'info') toast(esc(e.text), 'good', 4000);
    else if (inv) toast(esc(e.text), '', 3000);
  }
}

// ---------- drills ----------
// Set pieces you replay until you get them right. Steady wind from 0°, no current, one or two bots.
const DRILLS = [
  { id: 'portlay', title: 'Port tack at the windward mark', rules: 'Rules 10 and 18.3',
    goal: 'You\'re on port. A starboard boat is fetching the windward mark. Get round the mark without fouling her.',
    course: 'WL', t: 120, limit: 45,
    setup: (r, P) => { P(0, -1.4, 208.5, 44, 1); P(1, 20.8, 208.4, 316, 1); },
    success: r => r.boats[0].leg >= 2,
    win: 'Round cleanly. Ducking her stern, or tacking well below her before the zone, both work. Tacking onto starboard inside the zone in front of a boat that\'s fetching the mark breaks rule 18.3.',
    timeout: 'Out of time: you didn\'t get round the mark.' },
  { id: 'barge', title: 'Barging at the committee boat', rules: 'Rules 11 and 18.1',
    goal: 'Seven seconds to go. You\'re reaching in above a boat that\'s close-hauled for the committee boat end. Start within 12 seconds of the gun without fouling her or hitting the committee boat.',
    course: 'WL', t: -7.5, limit: 20,
    setup: (r, P) => { P(1, 41.6, -11, 316, 0, b => { b.ai = null; }); P(0, 44.5, -7.2, 300, 0); },
    success: r => r.boats[0].started && r.boats[0].startT < 12,
    win: 'There\'s no mark-room at a starting mark before the start (rule 18 doesn\'t apply there), so a windward boat that dives between the leeward boat and the committee boat has no rights. Go behind her, or start further down the line.',
    timeout: 'The gun went and you didn\'t start in time.' },
  { id: 'inside', title: 'Inside at the leeward mark', rules: 'Rule 18.2',
    goal: 'You\'re overlapped inside on the run. Round the leeward mark ahead of the outside boat, without fouling her.',
    course: 'WL', t: 220, limit: 40, kites: false,
    setup: (r, P) => { P(0, 3.4, -24, 192, 2); P(1, -0.6, -23, 192, 2); },
    success: r => r.boats[0].leg >= 3 && !(r.boats[1].leg >= 3 && r.boats[1].roundT2 < r.boats[0].roundT2),
    win: 'Overlapped inside when the first boat reached the zone, you were owed mark-room: room to sail to the mark and round it on your proper course. Swing wide on the way in and cut tight on the way out, so you come out ahead and to windward.',
    timeout: 'Out of time.' , lose: 'You got round, but the outside boat came out ahead.' },
  { id: 'leebow', title: 'Duck, cross or lee-bow', rules: 'Rules 10, 13 and 15',
    goal: 'Upwind on port, a starboard boat is on a collision course. Get past her without fouling.',
    course: 'WL', t: 120, limit: 25,
    setup: (r, P) => { P(0, -6, 120, 44, 1); P(1, 6, 120, 316, 1, b => { b.ai = null; }); },
    success: r => r.t > r.drillT0 + 14 && Math.hypot(r.boats[0].x - r.boats[1].x, r.boats[0].y - r.boats[1].y) > 6,
    win: 'Clear. Ducking costs a few metres; a lee-bow tack (tacking just to leeward and ahead of her) can gain them, as long as you’re close-hauled before she has to change course (rules 13 and 15).',
    timeout: 'Out of time.' },
  { id: 'shore', title: 'Room to tack at the shore', rules: 'Rule 20',
    goal: 'You\'re close-hauled heading for the shore with a boat to windward. Get out of there without running aground or fouling her.',
    course: 'WL', t: 140, limit: 30, shore: { side: -1, x: -80 },
    setup: (r, P) => { P(0, -58, 120, 316, 1); const sv = S.stbv(316); P(1, -58 + sv.x * 3.3 + 0.4, 120 + sv.y * 3.3 + 0.4, 316, 1, b => { b.ai.hold = true; }); },
    success: r => r.boats[0].tack === 'P' && !r.boats[0].tacking && r.boats[0].x > -70,
    win: 'Hail "Room to tack!" She has to tack, or reply "You tack" and give you room. Once she answers, tack straight away.',
    timeout: 'Out of time.' },
  { id: 'luff', title: 'Hold off a windward boat', rules: 'Rules 11 and 16.1',
    goal: 'On the reach, a faster boat is rolling over you to windward. Keep her behind you for 20 seconds without fouling her.',
    course: 'triangle', t: 260, limit: 20, kites: false,
    setup: (r, P) => { P(0, -45, 170, 222, 2); P(1, -46.6, 172.7, 222, 2, b => { b.speedF = 1.07; }); },
    success: r => r.t > r.drillT0 + 19.5 && progress(r, r.boats[0]) >= progress(r, r.boats[1]),
    win: 'As leeward boat you can luff her, but every time you change course you must give her room to keep clear (rule 16.1). Small, early luffs work; a sudden hard one breaks 16.1.',
    timeout: 'She got past.', lose: 'She got past you.' }
];
function progress(r, b) { const m = S.nextMark(r, b); return m ? -Math.hypot(m.x - b.x, m.y - b.y) : 0; }
const drillDone = store.get('drills', {});
function startDrill(def) {
  try { if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { actx = null; }
  const nb = 1;
  race = S.createRace({ bots: nb, difficulty: 'hard', rules: 'umpire', course: def.course, current: false, shore: false, kites: def.kites !== false, flag: 'P' });
  const r = race;
  Object.assign(r.wind, { base: 0, a1: 0, a2: 0, geo: 0, trend: 0, pres: 0 }); r.puffs = []; r.current = null; r.course.shore = def.shore || null;
  r.t = def.t; r.drill = def; r.drillT0 = def.t; r.recalls = 9;
  const P = (id, x, y, h, leg, extra) => { const b = r.boats[id]; const W = 0, twa = S.norm(h - W);
    Object.assign(b, { x, y, h, v: 2.2, px: x, py: y, pbx: x, pby: y, twa, prevTwa: twa, tack: twa < 0 ? 'S' : 'P', tacking: false, started: leg > 0, leg, startT: leg > 0 ? 0 : null, roundM: {}, penalties: [], pen: null, hist: [], W, tws: 12 });
    b.ctl = { mode: 'twa', twa, hdg: h, steer: 0, man: null }; for (let k = 1; k < leg; k++) b['roundT' + k] = def.t - 30;
    if (extra) extra(b); };
  def.setup(r, P);
  if (window.JURY) r.judge = JURY.hear;
  mode = 'race'; paused = false; evIdx = 0; finishSeenAt = null; resultsShown = false; flashes.length = 0; steerIn = 0;
  ['menu', 'help', 'pauseMenu', 'results', 'drills'].forEach(id => $(id).hidden = true); $('protest').hidden = true; $('toasts').innerHTML = '';
  setRaceUi(true); const me = r.boats[0]; cam.x = me.x; cam.y = me.y + 8;
  toast(`<b>${esc(def.title)}</b>${esc(def.goal)}`, '', 9000);
  pause(true); $('pauseMenu').hidden = true; drillIntro(def);
}
function drillIntro(def) {
  $('drillBody').innerHTML = `<h2>${esc(def.title)}</h2><div class="note">${esc(def.rules)}</div><p>${esc(def.goal)}</p><label style="display:block;font-size:13px;line-height:1.4;margin:12px 0"><input type="checkbox" data-analytics-consent disabled> Gameplay statistics <small>— counts only, no player identifiers. <a href="/privacy/">Privacy and settings</a></small></label><small data-analytics-status aria-live="polite"></small>`; window.MarkRoomAnalytics?.sync();
  $('drillBtns').innerHTML = '<button class="btn pri" id="bDgo">Go</button><button class="btn" id="bDlist">All drills</button>';
  $('drillCard').hidden = false;
  $('bDgo').onclick = () => { try { actx?.resume()?.catch(()=>{}); } catch {} $('drillCard').hidden = true; paused = false; setRaceUi(true); const id=newAttempt(); analyticsDrill=id?{id,started:performance.now(),race}:null; if(id)track('drill_start',{drill:def.id,attempt:id}); };
  $('bDlist').onclick = () => { $('drillCard').hidden = true; showDrills(); };
}
function drillTick() {
  const r = race; if (!r || !r.drill || r.drillOver) return;
  const def = r.drill, me = r.boats[0];
  // a foul by you, unless the jury looks closer and clears you
  const foul = r.incidents.find(i => { if (i.fault !== 0) return false; if (i.cleared == null) { i.cleared = false; try { if (i.other != null && window.JURY) i.cleared = JURY.hear(r, i).verdict.fault !== 0; } catch (e) { } } return !i.cleared; });
  const aground = me.agroundT != null && me.agroundT >= def.t;
  let res = null;
  if (foul) { let why = foul.text; try { if (foul.other != null && window.JURY) why = JURY.hear(r, foul).verdict.text || why; } catch (e) { } res = { ok: false, msg: why }; }
  else if (def.id === 'barge' && Math.hypot(me.x - r.course.cb.x, me.y - r.course.cb.y) < 4 && me.v < 0.4) res = { ok: false, msg: 'You got stuck on the committee boat.' };
  else if (aground) res = { ok: false, msg: 'You ran aground.' };
  else if (def.success(r)) res = { ok: true, msg: def.win };
  else if (r.t - def.t > def.limit) res = { ok: false, msg: def.lose && def.id === 'luff' ? def.lose : def.lose && me.leg >= 3 ? def.lose : def.timeout };
  if (!res) return;
  r.drillOver = true; paused = true;
  if(analyticsDrill?.race===r) { track('drill_complete',{drill:def.id,attempt:analyticsDrill.id,duration:elapsed(analyticsDrill),outcome:res.ok?'passed':'failed'}); analyticsDrill=null; }
  if (res.ok) { drillDone[def.id] = true; store.set('drills', drillDone); }
  const i = DRILLS.indexOf(def), next = DRILLS[i + 1];
  $('drillBody').innerHTML = `<h2>${res.ok ? 'Nailed it' : 'Not this time'}</h2><div class="note">${esc(def.title)} · ${esc(def.rules)}</div><p>${esc(res.msg)}</p>${!res.ok ? `<p class="note">${esc(def.win)}</p>` : ''}`;
  $('drillBtns').innerHTML = `<button class="btn pri" id="bDagain">Try again</button>${next ? '<button class="btn" id="bDnext">Next drill</button>' : ''}${r.incidents.length ? '<button class="btn" id="bDreplay">Replay it</button>' : ''}<button class="btn" id="bDlist">All drills</button>`;
  $('drillCard').hidden = false; (res.ok ? beep(880, 0.15, 0.05) : beep(330, 0.25, 0.05));
  $('bDagain').onclick = () => { $('drillCard').hidden = true; startDrill(def); };
  if (next) $('bDnext').onclick = () => { $('drillCard').hidden = true; startDrill(next); };
  if ($('bDreplay')) $('bDreplay').onclick = () => { $('drillCard').hidden = true; openProtest('drill'); };
  $('bDlist').onclick = () => { $('drillCard').hidden = true; showDrills(); };
}
function showDrills() {
  mode = 'menu'; race = null; setRaceUi(false); $('menu').hidden = true; $('drillCard').hidden = true;
  $('drillList').innerHTML = DRILLS.map((d, i) => `<button class="drl" data-i="${i}"><b>${drillDone[d.id] ? '✓ ' : ''}${esc(d.title)}</b><span>${esc(d.rules)}</span></button>`).join('');
  $('drills').hidden = false; newDemo();
  $('drillList').querySelectorAll('.drl').forEach(b => b.onclick = () => startDrill(DRILLS[+b.dataset.i]));
}
// ---------- debrief ----------
// Built from the recorded frames once you've finished: start, each leg, playing the shifts, roundings, kite work.
function debrief(r) {
  const me = r.boats[0], fr = r.frames, c = r.course, nL = c.legs.length; if (!me.finished || !fr.length || me.bfd) return null;
  const med = a => { const q = a.filter(v => v != null && isFinite(v)).sort((x, y) => x - y); return q.length ? q[q.length >> 1] : null; };
  const rows = [], tips = [], f1 = v => v.toFixed(1);
  // the start
  const ig = frameIndex(r, 0), g = fr[ig].b[0], gd = S.dirv(g[2]), behind = -(g[1] + gd.y * S.L / 2);
  const delays = r.boats.filter(b => b.startT != null).map(b => b.startT), myDelay = me.startT;
  const W0 = fr[ig].W, upEnd = Math.sin(W0 * Math.PI / 180) > 0 ? c.cb : c.pin, xs = g[0], third = (c.cb.x - c.pin.x) / 3;
  const zone = xs < c.pin.x + third ? 'pin end' : xs > c.cb.x - third ? 'committee end' : 'middle';
  rows.push(['Start', `${me.ocs ? 'Over early (OCS). ' : ''}At the gun you were ${f1(Math.max(0, behind))} m behind the line at ${(g[3] / S.KN).toFixed(1)} kn, at the ${zone}. You crossed ${myDelay != null ? f1(myDelay) + ' s' : '?'} after the gun (fleet median ${f1(med(delays) || 0)} s). The ${upEnd === c.cb ? 'committee' : 'pin'} end was favoured by ${Math.abs(Math.round(S.norm(W0)))}°.`]);
  if (myDelay != null && myDelay > (med(delays) || 0) + 3) tips.push(`Start: you crossed ${f1(myDelay - med(delays))} s after the typical boat. Be closer to the line, with speed, as the gun goes.`);
  // legs: time, place at each rounding, places gained
  let prevT = me.startT || 0, prevPl = null;
  for (let k = 1; k <= nL; k++) {
    const lg = c.legs[k - 1], tk = k < nL ? me['roundT' + k] : me.finishT; if (tk == null) break;
    const others = r.boats.map(b => k < nL ? b['roundT' + k] : (b.finished && !b.dsq ? b.finishT : null)), pl = 1 + others.filter(v => v != null && v < tk).length;
    const name = lg.finish ? 'finish' : lg.marks.length > 1 ? 'gate' : lg.marks[0].name;
    const K = { beat: 'Beat', run: 'Run', reach: 'Reach' }[lg.kind];
    let extra = '';
    if (lg.kind === 'beat') {   // time on the lifted tack: compare the wind with its 90 s average
      let lift = 0, tot = 0;
      for (let i = frameIndex(r, prevT); i < fr.length && fr[i].t < tk; i++) {
        const q = fr[i].b[0], twa = q[5] != null ? q[5] : S.norm(q[2] - fr[i].W); if (Math.abs(twa) > 60 || q[4] & 16) continue;
        let sw = 0, n = 0; for (let j = frameIndex(r, fr[i].t - 45); j < fr.length && fr[j].t < fr[i].t + 45; j += 3) { sw += S.norm(fr[j].W - fr[i].W); n++; }
        const dev = -sw / Math.max(1, n);   // this moment's wind relative to the local average (degrees, + = veered)
        if (Math.abs(dev) < 1) continue; tot++; if ((twa < 0 && dev > 0) || (twa > 0 && dev < 0)) lift++;
      }
      if (tot > 30) { const pc = Math.round(100 * lift / tot); extra = ` On the lifted tack ${pc}% of the time the wind was shifted.`; if (pc < 55) tips.push(`${K} ${k}: you were on the headed tack ${100 - pc}% of the time the wind was off its average. Tack when you're headed and you'll point closer to the mark.`); }
    }
    if (lg.kind !== 'beat' && r.kites) {   // kite: how long after the rounding before it was up, and how close to the next mark it came down
      let up = null, down = null, iEnd = frameIndex(r, tk);
      for (let i = frameIndex(r, prevT); i <= iEnd; i++) if (fr[i].b[0][4] & 64) { if (up == null) up = fr[i].t - prevT; down = i; }
      if (up == null) { extra += ' No kite.'; if (lg.kind === 'run') tips.push(`${K} ${k}: you didn't hoist the kite. On runs and broad reaches it's worth 15–30% more speed.`); }
      else { extra += ` Kite up ${f1(up)} s after the mark.`; if (up > 8) tips.push(`${K} ${k}: the kite went up ${f1(up)} s after rounding. Hoist as soon as you've borne away and the boat is clear.`);
        const m = lg.marks.length ? lg.marks.reduce((a, q) => Math.hypot(q.x - fr[iEnd].b[0][0], q.y - fr[iEnd].b[0][1]) < Math.hypot(a.x - fr[iEnd].b[0][0], a.y - fr[iEnd].b[0][1]) ? q : a) : null;
        if (m && down != null && down < iEnd) { const dd = Math.hypot(m.x - fr[down].b[0][0], m.y - fr[down].b[0][1]); extra += ` Down ${dd.toFixed(0)} m from the ${lg.marks.length > 1 ? 'gate' : 'mark'}.`; if (dd > 40) tips.push(`${K} ${k}: you dropped the kite ${dd.toFixed(0)} m out. Around 15–20 m is enough.`); } }
    }
    // the rounding at the end of this leg: time inside the zone, against the fleet
    if (!lg.finish) {
      const zt = b => { const T = b['roundT' + k]; if (T == null) return null; const id = b.id; let a = T, z = T;
        const near = i => lg.marks.some(m => Math.hypot(fr[i].b[id][0] - m.x, fr[i].b[id][1] - m.y) < S.ZONE);
        for (let i = frameIndex(r, T); i > 0 && near(i) && fr[i].t > T - 40; i--) a = fr[i].t;
        for (let i = frameIndex(r, T); i < fr.length && near(i) && fr[i].t < T + 40; i++) z = fr[i].t; return z - a; };
      const mine = zt(me), fleet = med(r.boats.map(zt));
      if (mine != null && fleet != null) { extra += ` ${f1(mine)} s inside the zone at the ${name} (fleet ${f1(fleet)} s).`; if (mine > fleet + 4) tips.push(`The ${name}: you spent ${f1(mine - fleet)} s longer in the zone than the typical boat. Come in wide and leave tight, and sort out your overlaps before the zone.`); }
    }
    const gain = prevPl == null ? null : prevPl - pl;
    rows.push([`${K} ${k}`, `${fmt(tk - prevT)} to the ${name}, ${ord(pl)} there${gain ? ` (${gain > 0 ? '+' : ''}${gain})` : ''}.${extra}`]);
    prevT = tk; prevPl = pl;
  }
  if (me.served) tips.push(`You did ${me.served} penalt${me.served > 1 ? 'ies' : 'y'}, roughly ${me.served * 12} s. Most fouls come from not seeing a boat with right of way in time; the laylines and the Keep clear tags help.`);
  return { rows, tips: tips.slice(0, 3) };
}
// ---------- results ----------
// Once you've finished, run the rest of the race at once so pending hearings don't keep you waiting.
function skipToEnd() {
  const r = race; if (!r || r.over || !r.boats[0].finished) return;
  r.timeScale = settings.speed; let n = 0;
  while (!r.over && n++ < 30000) S.step(r, 0.1);
  evIdx = r.events.length;
  const mine = r.incidents.filter(x => x.status === 'hail' && x.verdict && [x.fault, x.other, x.protestor].includes(0)).length;
  toast(`<b>Race complete</b>${mine ? `${mine} hearing${mine > 1 ? 's' : ''} involving you decided. Open the protest room to see ${mine > 1 ? 'them' : 'it'}.` : 'All boats are in.'}`, '', 5000);
  showResults();
}
function showResults() {
  resultsShown = true; const r = race, me = r.boats[0];
  const fl = S.fleetOf(r), sc = S.scores(r), order = r.over || fl.every(b => b.finished) ? sc.map(q => q.b) : S.standings(r);
  const rows = order.map((b, i) => { const q = sc.find(x => x.b === b);
    const notes = [];
    if (b.ocs) notes.push('OCS, returned'); if (b.served) notes.push(b.served + ' penalt' + (b.served > 1 ? 'ies' : 'y') + ' served');
    const inc = r.incidents.filter(x => x.fault === b.id).length; if (inc) notes.push(inc + ' foul' + (inc > 1 ? 's' : ''));
    if (b.dsqReason) notes.push('DSQ: ' + b.dsqReason + ' (hearing)');
    if (b.flagPen === 'UFD') notes.push('UFD: in the triangle under the U flag'); if (b.flagPen === 'BFD') notes.push('BFD: in the triangle under the black flag');
    if (b.zfp) notes.push('ZFP: 20% penalty (Z flag)'); if (b.iflag) notes.push('rounded an end (I flag)');
    const res = b.finished ? (b.dsq ? (b.flagPen || 'DSQ') : fmt(b.finishT)) : r.over ? 'DNF' : 'racing';
    return `<tr class="${b.isPlayer ? 'me' : ''}"><td class="n">${b.finished && !b.dsq ? q.pts : '–'}</td><td><span class="dot" style="background:${b.color}"></span>${esc(b.name)}<div class="note">${notes.join(' · ')}</div></td><td class="mono" style="text-align:right">${res}</td></tr>`;
  }).join('');
  const hs = r.incidents.filter(x => x.status === 'hail');
  const mx = r.boats.filter(b => b.maxi).sort((a, b) => (a.finished && !a.dsq ? a.finishT : 1e9) - (b.finished && !b.dsq ? b.finishT : 1e9));
  const mrows = mx.length ? `<tr><td colspan="3" style="padding-top:14px"><b>Big boats</b> <span class="note">(own start line, own race, not scored with yours)</span></td></tr>` + mx.map((b, i) => `<tr><td class="n">${b.finished && !b.dsq ? i + 1 : '–'}</td><td><span class="dot" style="background:${b.color}"></span>${esc(b.name)}</td><td class="mono" style="text-align:right">${b.finished ? (b.dsq ? 'DSQ' : fmt(b.finishT)) : r.over ? 'DNF' : 'racing'}</td></tr>`).join('') : '';
  $('resTable').innerHTML = rows + mrows + (hs.length ? `<tr><td colspan="3" style="padding-top:14px"><b>Hearings</b></td></tr>` + hs.map(x => `<tr><td colspan="3" class="note" style="color:#d3e0ea">${x.verdict ? esc(x.verdict.text) : esc(`${r.boats[x.protestor].name} v ${r.boats[x.protestor === x.fault ? x.other : (x.fault != null ? x.fault : x.other)].name}: waiting for both boats to finish.`)}</td></tr>`).join('') : '');
  const pl = place(r, me), mine = r.incidents.filter(x => x.fault === 0 && x.kind !== 'protest').length, vs = r.incidents.filter(x => x.other === 0 && x.fault != null).length;
  $('resTitle').textContent = r.over ? 'Results' : 'Results (boats still racing)';
  const pend = r.incidents.filter(x => x.status === 'hail' && !x.verdict).length, sk = $('bSkip');
  sk.hidden = r.over || !me.finished || !!r.drill; sk.textContent = pend ? `Finish the race now and hear ${pend} protest${pend > 1 ? 's' : ''}` : 'Finish the race now';
  $('resSum').textContent = (me.flagPen ? `${me.flagPen}: in the start triangle under the ${me.flagPen === 'UFD' ? 'U' : 'black'} flag.` : me.dsq ? (me.dsqReason ? `Disqualified after a hearing (${me.dsqReason}).` : 'Disqualified: you finished with a penalty owed.') : `You finished ${pl} of ${fl.length}.`) + ` ${mine} foul${mine === 1 ? '' : 's'} by you, ${vs} against you. Replay any incident in the protest room.`;
  const db = r.over || me.finished ? (r.debrief = r.debrief || debrief(r)) : null;
  $('debrief').innerHTML = db ? `<h3>Debrief</h3>${db.tips.length ? `<div class="tips">${db.tips.map(t => `<p>• ${esc(t)}</p>`).join('')}</div>` : '<div class="tips"><p>Clean race. Nothing obvious to work on.</p></div>'}${db.rows.map(([a, b]) => `<p><b>${esc(a)}.</b> ${esc(b)}</p>`).join('')}` : '';
  seriesPanel(r);
  $('results').hidden = false;
}

// ---------- protest room ----------
const rp = { t: 0, playing: false, speed: 1, sel: -1, from: 'results' };
function openProtest(from) {
  rp.from = from; mode = 'replay'; rp.playing = false; $('toasts').innerHTML = '';
  $('results').hidden = true; $('pauseMenu').hidden = true; setRaceUi(false); $('protest').hidden = false;
  const f = race.frames; $('pslider').max = 1000;
  const incs = race.incidents;
  $('pcards').innerHTML = incs.length ? incs.map((x, i) => {
    const a = race.boats[x.fault != null ? x.fault : x.protestor], b = x.other != null && x.other !== (x.fault != null ? x.fault : x.protestor) ? race.boats[x.other] : null;
    return `<button class="pc ${x.fault === 0 || x.other === 0 ? 'mine' : ''}" data-i="${i}"><span class="rn">${esc(x.rule)}</span>${fmt(x.t)}<b>${esc(x.title)}</b>${esc(a.name)}${b ? ' vs ' + esc(b.name) : ''}</button>`;
  }).join('') : '<div class="empty">No incidents yet. Clean racing!</div>';
  const firstMine = incs.findIndex(x => x.fault === 0 || x.other === 0);
  selectInc(incs.length ? (firstMine >= 0 ? firstMine : 0) : -1);
  if (rp.sel < 0) rp.t = f.length ? f[0].t : 0;
}
function selectInc(i) {
  rp.sel = i; rp.hr = null; rp.stopAt = null;
  document.querySelectorAll('.pc').forEach(el => el.classList.toggle('sel', +el.dataset.i === i));
  const inc = race.incidents[i];
  if (inc) {
    rp.t = Math.max(race.frames[0].t, inc.t - 6); rp.playing = true;
    const el = document.querySelector(`.pc[data-i="${i}"]`); if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    const hidden = inc.status === 'hail' && !inc.verdict && !race.over;
    $('pexp').innerHTML = `<span class="rn">${esc(hidden ? '?' : inc.rule)}</span><b>${esc(hidden ? 'Protest pending' : inc.title)}</b> · ${fmt(inc.t)}<div style="margin-top:4px">${esc(hidden ? 'The jury hears this after both boats finish.' : inc.text)}${hidden && race.boats[0].finished ? ' <button class="pbtn" id="bSkipP">Finish the race now</button>' : ''}</div><div class="how">${esc(inc.how)}. ${esc(statusText(inc))}</div>${inc.ctx ? `<div class="how">${esc(inc.ctx)}</div>` : ''}<div class="hbtns">${hearBtn(inc, hidden)}<button class="pbtn" id="bAppeal">Appeal to Claude</button></div>`;
    $('bAppeal').addEventListener('click', () => appeal(inc));
    const sp = $('bSkipP'); if (sp) sp.addEventListener('click', () => { const k = rp.sel; skipToEnd(); openProtest(rp.from); selectInc(k); });
    const hb = $('bHear'); if (hb) hb.addEventListener('click', () => startHearing(inc));
  } else $('pexp').innerHTML = '<div class="empty">Scrub the timeline to replay the race.</div>';
  $('bPplay').textContent = rp.playing ? '❚❚' : '▶';
}
// ---------- hearing ----------
function hearBtn(inc, hidden) {
  if (!window.JURY || inc.other == null || inc.rule === '31') return '';
  if (hidden) return '<button class="hbtn" disabled>Hearing after both finish</button>';
  return `<button class="hbtn pri" id="bHear">${inc.status === 'hail' ? (inc.fault === 0 || inc.other === 0 || inc.protestor === 0 ? 'Attend the hearing' : 'Watch the hearing') : "Jury's view"}</button>`;
}
function startHearing(inc) {
  let h = inc.hearing; if (!h) { try { h = JURY.hear(race, inc); } catch (e) { toast('<b>The jury couldn\'t rebuild this one</b>' + esc(e.message), 'bad', 4000); return; } }
  rp.hr = { inc, h, step: 0, disp: false }; track('hearing_start'); showFinding();
}
function showFinding() {
  const hr = rp.hr, h = hr.h, n = h.findings.length, f = h.findings[hr.step], inc = hr.inc, B = i => race.boats[i].name;
  const binding = inc.status === 'hail', last = hr.step === n - 1;
  if(last && !hr.analyticsComplete){ hr.analyticsComplete=true; track('hearing_complete'); }
  const parties = h.ids.map(B).join(' v ');
  let body = '';
  if (hr.step === 0) body += `<div class="hint">${binding ? 'The jury goes through the facts from the recorded tracks, then decides.' : `Not a hearing (${inc.status === 'turns' || inc.status === 'umpire' ? 'a penalty was taken' : 'no one protested'}), but this is how the jury would see it.`} ${h.findings.some(x => x.dispute) ? 'Tap Dispute on any finding you think is wrong.' : ''}</div>`;
  body += `<div class="hf ${last ? 'dec' : ''}">${last ? '<b>Decision.</b> ' : ''}${esc(f.text)}</div>`;
  if (last) {
    const v = h.verdict, ow = v.onWater, changed = ow && ow.fault != null && (ow.fault !== v.fault || (v.fault != null && ow.rule !== v.rule));
    if (binding && inc.verdict && !hr.appealWon) body += `<div class="how">${esc(inc.verdict.text)}</div>`;
    if (changed) body += `<div class="how">On the water this was called against ${esc(B(ow.fault))} (rule ${esc(ow.rule)}). The jury looked closer.</div>`;
    if (hr.appealMsg) body += `<div class="hresp"><b>${hr.appealWon ? 'Appeal upheld.' : 'Appeal dismissed.'}</b> ${esc(hr.appealMsg)}</div>`;
  }
  if (hr.disp && f.dispute) body += `<div class="hresp"><b>The jury re-examines.</b> ${esc(f.dispute.text)}</div>`;
  $('pexp').innerHTML = `<div class="hhead"><span class="rn">J</span><b>${binding ? 'Hearing' : "Jury's view"}: ${esc(parties)}</b><span class="mute"> · ${last ? 'decision' : `finding ${hr.step + 1} of ${n - 1}`}</span><button class="ib sm" id="bHx" aria-label="End hearing">✕</button></div>${body}
    <div class="hbtns"><button class="hbtn" id="bHprev" ${hr.step ? '' : 'disabled'}>◀</button>${f.dispute && !hr.disp ? `<button class="hbtn dis" id="bHdis">Dispute: ${esc(f.dispute.label)}</button>` : ''}${last ? appealBtns(hr) + `<button class="hbtn" id="bHagain">From the start</button>` : `<button class="hbtn pri" id="bHnext">${hr.step === n - 2 ? 'Decision ▶' : 'Next ▶'}</button>`}</div>`;
  const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', e => { e.preventDefault(); fn(); }); };
  on('bHx', () => selectInc(rp.sel));
  on('bHprev', () => { hr.step--; hr.disp = false; showFinding(); });
  on('bHnext', () => { hr.step++; hr.disp = false; showFinding(); });
  on('bHagain', () => { hr.step = 0; hr.disp = false; showFinding(); });
  on('bHdis', () => { hr.disp = true; showFinding(); });
  on('bApObs', () => appeal2(hr, { obstacles: true }));
  on('bApCom', () => appeal2(hr, { compelled: true }));
  on('bApCrs', () => appeal2(hr, { course: true }));
  const tt = hr.disp && f.dispute && f.dispute.t != null ? f.dispute.t : f.t;
  const f0 = race.frames[0].t; rp.t = Math.max(f0, tt - 2.5); rp.stopAt = tt + 0.25; rp.playing = true; $('bPplay').textContent = '❚❚';
}
// Two arguments the jury doesn't raise by itself; the boat found at fault can put each once.
function appealBtns(hr) {
  const h = hr.h, v = h.verdict, me = 0;
  if (v.fault !== me || hr.inc.appealed) return '';
  let out = '';
  if (h.findings.some(f => (f.key === 'room' || f.key === 'room16') && /could have kept clear|still had room/.test(f.text))) out += '<button class="hbtn dis" id="bApObs">Appeal: another boat or the mark was in the way</button>';
  const fr = race.frames, t0 = v && h.findings.length ? h.findings[h.findings.length - 1].t : hr.inc.t, near = [];
  for (let i = frameIndex(race, t0 - 4); i < fr.length && fr[i].t <= t0; i++) for (let id = 1; id < race.boats.length; id++)
    if (!h.ids.includes(id) && Math.hypot(fr[i].b[id][0] - fr[i].b[me][0], fr[i].b[id][1] - fr[i].b[me][1]) < 10) near.push(id);
  if (near.length) out += '<button class="hbtn dis" id="bApCom">Appeal: I was keeping clear of another boat</button>';
  if (['10', '11', '12'].includes(v.rule)) out += '<button class="hbtn dis" id="bApCrs">Appeal: she changed course, I had no time to keep clear</button>';
  return out;
}
function appeal2(hr, args) {
  const inc = hr.inc, h2 = JURY.hear(race, inc, args), was = hr.h.verdict.fault;
  inc.appealed = true; hr.appealWon = h2.verdict.fault !== was;
  const ap = h2.findings.filter(f => f.key === 'appeal').pop();
  hr.appealMsg = (ap ? ap.text.replace(/^Appeal: /, '') : 'Nothing in the tracks supports that.');
  if (hr.appealWon) { if (inc.status === 'hail' && inc.verdict) S.reverseVerdict(race, inc, h2); else inc.hearing = h2; hr.h = h2; hr.step = h2.findings.length - 1; }
  if (ap && ap.overlay) { hr.h.findings[hr.step].overlay = ap.overlay; }
  showFinding();
}
function hearingOverlay() { const hr = rp.hr; if (!hr) return null; const f = hr.h.findings[hr.step]; if (!f) return null; return hr.disp && f.dispute && f.dispute.overlay ? f.dispute.overlay : f.overlay; }
function ghostHull(x, y, h, col) {
  const d = S.dirv(h), s = S.stbv(h); ctx.globalAlpha = 0.85; ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2; ctx.setLineDash([5, 4]); ctx.beginPath();
  HULL.forEach(([r, f], i) => { const p = w2s(x + d.x * f + s.x * r, y + d.y * f + s.y * r); i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }); ctx.closePath(); ctx.stroke();
  ctx.globalAlpha = 0.18; ctx.fill(); ctx.globalAlpha = 1; ctx.setLineDash([]);
}
function drawHearing(st) {
  const ov = hearingOverlay(); if (!ov) return;
  const fr = race.frames, col = ov.id != null ? race.boats[ov.id].color : '#fff';
  if (ov.kind === 'ghost') {
    const i = frameIndex(race, ov.t), q = fr[i].b[ov.id], t0 = fr[i].t, c = S.currentAt(race, t0, q[0], q[1]), d0 = S.dirv(q[2]), s = S.clamp(st.t - t0, 0, 9);
    const d = { x: d0.x + c.x / Math.max(0.3, q[3]), y: d0.y + c.y / Math.max(0.3, q[3]) };
    ctx.strokeStyle = col; ctx.globalAlpha = 0.6; ctx.lineWidth = 1.5; ctx.setLineDash([2, 5]); line(q[0], q[1], q[0] + d.x * q[3] * 9, q[1] + d.y * q[3] * 9); ctx.setLineDash([]); ctx.globalAlpha = 1;
    ghostHull(q[0] + d.x * q[3] * s, q[1] + d.y * q[3] * s, q[2], col);
    const [sx, sy] = w2s(q[0] + d.x * q[3] * s, q[1] + d.y * q[3] * s); label('if she held her course', sx, sy - Math.max(30, 5.4 * cam.z), '#fff', 'rgba(0,0,0,.55)', 10);
  } else if (ov.kind === 'path' && ov.path.length) {
    ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.setLineDash([2, 4]); ctx.beginPath();
    ov.path.forEach((p, i) => { const a = w2s(p[0], p[1]); i ? ctx.lineTo(a[0], a[1]) : ctx.moveTo(a[0], a[1]); }); ctx.stroke(); ctx.setLineDash([]);
    let p = ov.path[0]; for (const q of ov.path) if (q[3] <= st.t) p = q;
    if (st.t >= ov.path[0][3] - 0.01) { ghostHull(p[0], p[1], p[2], col); const [sx, sy] = w2s(p[0], p[1]); label('prompt response', sx, sy - Math.max(30, 5.4 * cam.z), '#fff', 'rgba(0,0,0,.55)', 10); }
  } else if (ov.kind === 'transom') {
    const b = st.boats[ov.of], d = S.dirv(b.h), s = S.stbv(b.h), cx = b.x - d.x * S.L / 2, cy = b.y - d.y * S.L / 2;
    ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); line(cx - s.x * 12, cy - s.y * 12, cx + s.x * 12, cy + s.y * 12); ctx.setLineDash([]);
    const [sx, sy] = w2s(cx + s.x * 12, cy + s.y * 12); label('abeam ' + (b.isPlayer ? 'your' : b.name + "'s") + ' stern', sx, sy, '#1a1200', '#ffd23f', 10);
  } else if (ov.kind === 'zone') {
    const inc = rp.hr.inc, c = race.course; if (!c.marks.length) return; const m = c.marks.reduce((a, q) => Math.hypot(inc.x - q.x, inc.y - q.y) < Math.hypot(inc.x - a.x, inc.y - a.y) ? q : a), [sx, sy] = w2s(m.x, m.y);
    ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(sx, sy, S.ZONE * cam.z, 0, 7); ctx.stroke();
    label('zone: 3 lengths', sx, sy - S.ZONE * cam.z - 10, '#1a1200', '#ffd23f', 10);
  }
}
function statusText(x) {
  const B = i => race.boats[i].name, F = x.fault != null ? B(x.fault) : null;
  if (x.status === 'umpire') return `Penalty: ${x.rule === '31' ? 'one turn' : 'two turns'} to ${F}.`;
  if (x.status === 'turns') return `${F} took a ${x.rule === '31' ? 'one-turn' : 'two-turns'} penalty.`;
  if (x.status === 'hail') return x.verdict ? x.verdict.text : `${B(x.protestor)} protested. To be heard after the race.`;
  if (x.status === 'open') return `${F} didn't take a penalty and no one protested.`;
  return 'No one protested.';
}
function appeal(inc) {
  track('protest_export'); // export requested; no incident data is sent
  const r = race, t0 = inc.t - 10, t1 = inc.t + 2, rd = v => Math.round(v * 100) / 100;
  const data = {
    app: 'overlap', v: 2, seed: r.seed, speed: settings.speed, difficulty: settings.difficulty,
    wind: { base: rd(r.wind.base), kind: r.wind.kind }, current: r.current || null, course: r.course.shape, incident: { t: rd(inc.t), rule: inc.rule, fault: inc.fault != null ? r.boats[inc.fault].name : null, status: inc.status, protestor: inc.protestor != null ? r.boats[inc.protestor].name : null, other: inc.other != null ? r.boats[inc.other].name : null, kind: inc.kind, ctx: inc.ctx },
    boats: r.boats.map(b => b.name), fields: 'x,y,heading,speed_ms,flags(1 turning,2 owes,4 returning,8 finished,16 tacking)',
    frames: r.frames.filter(f => f.t >= t0 && f.t <= t1).map(f => ({ t: rd(f.t), W: rd(f.W), b: f.b.map(q => [rd(q[0]), rd(q[1]), rd(q[2]), rd(q[3]), q[4]]) }))
  };
  const txt = 'MarkRoom protest — I think this ruling is wrong because: \n\n```json\n' + JSON.stringify(data) + '\n```';
  const done = () => toast('<b>Protest copied</b>Paste it to Claude with a line on why the ruling is wrong.', 'good', 5000);
  const fallback = () => { $('appealTxt').value = txt; $('appealBox').hidden = false; };
  try { navigator.clipboard.writeText(txt).then(done, fallback); } catch (e) { fallback(); }
}
function closeProtest() {
  $('protest').hidden = true; mode = 'race';
  if (rp.from === 'results') { $('results').hidden = false; paused = false; }
  else if (rp.from === 'drill') { paused = true; setRaceUi(true); $('drillCard').hidden = false; }
  else { paused = true; $('pauseMenu').hidden = false; setRaceUi(true); }
}

// ---------- flow ----------
function setRaceUi(on) { $('hud').hidden = !on; $('controls').hidden = !on; $('topbtns').hidden = !on; if (!on) $('penBanner').hidden = true; }
// Special events: their own course and fleet, your other settings. 'Race again' keeps you in the event.
const EVENTS = {
  harbour: { course: 'harbour', bots: 11, stage: 1, name: 'The harbour start', title: 'Bluewater Special · Stage 1: the harbour start',
    brief: 'Up the harbour past Shark Island, round the bend and out through the Heads. Round the turning mark to starboard, then turn right down the coast to the finish. The big boats start from their own line further up the harbour: they are not in your race, but the rules still apply. Cliffs and the island: hail for room to tack if a boat pins you against them (rule 20).' },
  coast: { course: 'coast', bots: 11, stage: 2, name: 'Down the coast', title: 'Bluewater Special · Stage 2: down the coast',
    brief: 'One long beat into the southerly. The current runs with you offshore; the breeze is better under the coast. Pick your side, and mind the headlands.' },
  river: { course: 'river', bots: 11, stage: 3, name: 'The river finish', title: 'Bluewater Special · Stage 3: the river finish',
    brief: 'Light, patchy air up a winding river to the finish line. Chase the puffs, keep out of the ebb mid-river, and watch the banks.' }
};
const STAGES = ['harbour', 'coast', 'river'];
let currentEvent = null;
function startEvent(id) { currentEvent = EVENTS[id] ? id : null; startRace(); }

// The Bluewater Special series: three stages, low points (place = points; DNF, DSQ or OCS = fleet + 1).
// Racing a stage again replaces that stage's score. Kept on this device only.
function seriesGet() { const v = store.get('bluewater', null); return v && v.v === 1 && Array.isArray(v.stages) ? v : { v: 1, stages: [] }; }
function seriesRecord(r) {
  const ev = EVENTS[r.event]; if (!ev || r.seriesDone || !r.over) return; r.seriesDone = true;
  const sr = seriesGet(), pts = {}; for (const q of S.scores(r)) pts[q.b.name] = q.pts;
  sr.stages[ev.stage - 1] = { pts, fleet: S.fleetOf(r).length };
  store.set('bluewater', sr);
}
function seriesTable(sr) {
  const names = new Set(); sr.stages.forEach(st => st && Object.keys(st.pts).forEach(n => names.add(n)));
  const rows = [...names].map(n => { const p = STAGES.map((_, i) => sr.stages[i] ? (sr.stages[i].pts[n] != null ? sr.stages[i].pts[n] : sr.stages[i].fleet + 1) : null);
    return { n, p, tot: p.reduce((a, x) => a + (x || 0), 0) }; });
  rows.sort((a, b) => a.tot - b.tot || (a.p[2] || 99) - (b.p[2] || 99) || (a.p[1] || 99) - (b.p[1] || 99));   // ties: the later stage decides
  return rows;
}
function seriesNext(sr) { const i = STAGES.findIndex((_, k) => !sr.stages[k]); return i < 0 ? null : STAGES[i]; }
function seriesPanel(r) {
  let el = $('series'); if (!el) { el = document.createElement('div'); el.id = 'series'; $('debrief').before(el); }
  const ev = EVENTS[r.event]; if (!ev) { el.innerHTML = ''; return; }
  if (!r.over) { el.innerHTML = `<h3>Bluewater Special</h3><p class="note">Your stage ${ev.stage} score goes into the series once every boat has finished.</p>`; return; }
  seriesRecord(r);
  const sr = seriesGet(), rows = seriesTable(sr), done = sr.stages.filter(Boolean).length, next = seriesNext(sr), me = rows.findIndex(x => x.n === 'You');
  const show = rows.filter((x, i) => i < 5 || x.n === 'You');
  el.innerHTML = `<h3>Bluewater Special: ${done === 3 ? 'series complete' : `after ${done} of 3 stages`}</h3>` +
    `<p class="sum">${done === 3 ? `You finished the series <b>${ord(me + 1)}</b> of ${rows.length}.` : `You're ${ord(me + 1)} overall.`}</p>` +
    `<table class="sertab"><tr><td></td><td></td>${STAGES.map((_, i) => `<td class="mono">S${i + 1}</td>`).join('')}<td class="mono"><b>Total</b></td></tr>` +
    show.map(x => { const i = rows.indexOf(x); return `<tr class="${x.n === 'You' ? 'me' : ''}"><td class="n">${i + 1}</td><td>${esc(x.n)}</td>${x.p.map(v => `<td class="mono">${v == null ? '–' : v}</td>`).join('')}<td class="mono"><b>${x.tot}</b></td></tr>`; }).join('') + '</table>' +
    (next ? `<button class="btn pri" id="bNextStage">Next: stage ${EVENTS[next].stage}, ${esc(EVENTS[next].name.toLowerCase())}</button>` : `<button class="btn" id="bNewSeries">Start a new series</button>`) +
    `<button class="btn" id="bShareSeries">Share your result</button>`;
  const nb = $('bNextStage'); if (nb) nb.onclick = () => startEvent(next);
  const ns = $('bNewSeries'); if (ns) ns.onclick = () => { store.set('bluewater', { v: 1, stages: [] }); startEvent('harbour'); };
  const sh = $('bShareSeries'); if (sh) sh.onclick = () => shareSeries(done === 3 ? `I finished ${ord(me + 1)} of ${rows.length} in the Boxing Day Bluewater Special on MarkRoom. Three stages: harbour start, down the coast, river finish.`
    : `I'm ${ord(me + 1)} of ${rows.length} after ${done} of 3 stages of the Boxing Day Bluewater Special on MarkRoom.`);
}
// Share with the phone's share sheet where there is one, otherwise copy to the clipboard. Nothing is sent to us.
function shareSeries(text) {
  const url = 'https://markroom.com.au/boxing-day/';
  if (navigator.share) { navigator.share({ title: 'Boxing Day Bluewater Special', text, url }).catch(() => { }); return; }
  const all = `${text} ${url}`;
  (navigator.clipboard ? navigator.clipboard.writeText(all) : Promise.reject()).then(() => toast('<b>Copied</b>Paste it wherever you like.', '', 3000), () => toast(`<b>Share this</b>${esc(all)}`, '', 8000));
}
// The menu card shows where you are in the series.
function seriesCard() {
  const sr = seriesGet(), next = seriesNext(sr), done = sr.stages.filter(Boolean).length, card = $('bEvent'); if (!card) return;
  const sub = card.querySelector('span:last-child');
  if (!done) sub.textContent = 'Three stages: the harbour start, down the coast, and the river finish. Twelve boats, scored as a series.';
  else if (next) sub.textContent = `Continue: stage ${EVENTS[next].stage} of 3, ${EVENTS[next].name.toLowerCase()}. You're ${ord(seriesTable(sr).findIndex(x => x.n === 'You') + 1)} overall.`;
  else sub.textContent = `Series complete: you finished ${ord(seriesTable(sr).findIndex(x => x.n === 'You') + 1)}. Tap to start a new series.`;
  let rs = $('bEventReset');
  if (!rs) { rs = document.createElement('button'); rs.id = 'bEventReset'; rs.className = 'evreset'; rs.textContent = 'Start the series again from stage 1'; card.after(rs);
    rs.addEventListener('click', () => { store.set('bluewater', { v: 1, stages: [] }); seriesCard(); }); }
  rs.hidden = !done || !next;
}
function eventButton() {
  const sr = seriesGet(), next = seriesNext(sr);
  if (!next) store.set('bluewater', { v: 1, stages: [] });
  startEvent(next || 'harbour');
}
function startRace() {
  try { if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch (e) { actx = null; }
  const ev = EVENTS[currentEvent];
  race = S.createRace({ bots: ev ? ev.bots : settings.bots, difficulty: settings.difficulty, rules: settings.rules, flag: settings.flag, course: ev ? ev.course : settings.course, kites: settings.kites !== 'off' });
  race.event = currentEvent;
  if (window.JURY) race.judge = JURY.hear;
  const aid=newAttempt(); analyticsRace=aid?{id:aid,race,started:performance.now(),data:raceData(race),completed:false}:null; if(aid)track('race_start',{...analyticsRace.data,attempt:aid});
  mode = 'race'; paused = false; evIdx = 0; finishSeenAt = null; resultsShown = false; flashes.length = 0; steerIn = 0;
  ['menu', 'help', 'pauseMenu', 'results'].forEach(id => $(id).hidden = true); $('protest').hidden = true; $('toasts').innerHTML = '';
  setRaceUi(true);
  const me = race.boats[0]; cam.x = me.x; cam.y = me.y + 8;
  // One briefing instead of three: what's different about today. The full text stays in the pause menu.
  const firstRace = !store.get('raced', false); store.set('raced', true);
  const first = x => (x || '').split(/(?<=\.)\s/)[0], clause = x => (x || '').split(/ \(|, |\. /)[0].replace(/\.$/, '') + '.';
  const brief = [firstRace ? 'Hold ◀ ▶ to steer. Be just behind the line, at speed, at 0:00.' : '', race.cond ? first(race.cond.tip) : '', race.cond ? clause(race.cond.ctip) : '',
    race.flag !== 'P' ? first(S.FLAG_TXT[race.flag].replace(/^[A-Za-z]+ flag: /, '')).replace(/^./, c => c.toUpperCase()) : '',
    ev ? ev.brief : race.course.shore ? `Shore on the ${race.course.shore.side < 0 ? 'left' : 'right'} (rule 20).` : ''].filter(Boolean).join(' ');
  toast(`<b>${esc(ev ? ev.title : race.course.shapeName)}${race.flag !== 'P' ? ` · ${race.flag === 'black' ? 'black' : race.flag} flag` : ''}</b>${esc(brief)}`, race.flag === 'P' ? '' : 'bad', firstRace ? 12000 : 8000);
  $('condTxt').textContent = race.cond ? `${race.course.shapeName}. ${race.cond.tip} ${race.cond.ctip}` : '';
  horn(); lastCount = 60;
}
function toMenu() {
  currentEvent = null;   // the menu's Start race is a normal race; the event has its own button
  mode = 'menu'; paused = false; race = null; setRaceUi(false);
  ['help', 'pauseMenu', 'results', 'drills', 'drillCard'].forEach(id => $(id).hidden = true); $('protest').hidden = true; $('toasts').innerHTML = '';
  $('menu').hidden = false; seriesCard(); newDemo();
}
function newDemo() { demo = S.createRace({ bots: 6, difficulty: 'pro', autoPlayer: true }); S.step(demo, 50); }
function pause(on) {
  if (mode !== 'race') return; if (on && resultsShown) return;
  paused = on; $('pauseMenu').hidden = !on; syncUi();
}

// ---------- input ----------
function hold(btn, v) {
  const down = e => { e.preventDefault(); steerIn = v; luffPrev = null; setBtn('bLuff', '', 'Luff', 'hold · longer backs'); if (race) race.boats[0].ctl.back = false; btn.classList.add('on'); if (race) race.boats[0].ctl.man = null; try { btn.setPointerCapture(e.pointerId); } catch (x) { } };
  const up = e => { if (steerIn === v) steerIn = 0; btn.classList.remove('on'); };
  btn.addEventListener('pointerdown', down); btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', up); btn.addEventListener('lostpointercapture', up);
  btn.addEventListener('contextmenu', e => e.preventDefault());
}
hold($('bL'), -1); hold($('bR'), 1);
let luffPrev = null;
function luffOn() {
  const me = race && race.boats[0]; if (!me || (me.pen && me.pen.auto) || paused || luffPrev != null) return;
  const cur = me.ctl.mode === 'twa' && !me.ctl.man ? me.ctl.twa : me.twa, s = me.twa < 0 ? -1 : 1;
  luffPrev = Math.abs(cur) < 30 ? s * S.CH : cur;
  me.ctl.man = null; me.ctl.mode = 'twa'; me.ctl.twa = s * 18; $('bLuff').classList.add('on'); luffT0 = performance.now();
}
let luffT0 = 0;
function luffTick() {   // called each frame: hold Luff long enough, once near head to wind, and the sails get backed
  const me = race && race.boats[0]; if (!me || luffPrev == null) return;
  const back = performance.now() - luffT0 > 1100 && Math.abs(me.twa) < 32;
  if (back !== !!me.ctl.back) { me.ctl.back = back; $('bLuff').classList.toggle('back', back); setBtn('bLuff', 'on' + (back ? ' back' : ''), back ? 'Backing' : 'Luff', back ? 'going astern' : 'hold · longer backs'); }
}
function luffOff() {
  setBtn('bLuff', '', 'Luff', 'hold · longer backs'); if (race) race.boats[0].ctl.back = false; if (luffPrev == null) return;
  const me = race && race.boats[0]; if (me && !(me.pen && me.pen.auto)) { const s = me.twa < 0 ? -1 : 1; me.ctl.man = null; me.ctl.mode = 'twa'; me.ctl.twa = s * Math.abs(luffPrev); }
  luffPrev = null;
}
function kiteMode() { const me = race && race.boats[0]; return !!(me && race.kites && me.started && !me.finished && (S.legKind(race, me) !== 'beat' || me.kite || me.kiteMove)); }
function doKite() { const me = meB(); if (!me || paused) return; if (S.kiteToggle(race, me)) { beep(560, 0.06, 0.03); updateHud(); } }
{ const b = $('bLuff');
  b.addEventListener('pointerdown', e => { e.preventDefault(); if (kiteMode()) { doKite(); return; } try { b.setPointerCapture(e.pointerId); } catch (x) { } luffOn(); });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => b.addEventListener(ev, luffOff));
  b.addEventListener('contextmenu', e => e.preventDefault()); }
const act = (id, fn) => $(id).addEventListener('click', e => { e.preventDefault(); fn(); });
const meB = () => race && race.boats[0];
function snapAngle(a) { const me = meB(); if (!me || (me.pen && me.pen.auto) || paused) return; if (a === S.DN && me.kite) a = S.DNK; const s = me.twa < 0 ? -1 : 1; me.ctl.man = null; me.ctl.mode = 'twa'; me.ctl.twa = s * a; }
act('bTack', () => { const me = meB(); if (me && !paused) S.tackOrGybe(race, me); });
function reachTwa(r, me) { const f = r.course.finish, lg = S.legOf(r, me), m = S.viaOf(r, me) || S.nextMark(r, me) || (f && lg && lg.finish ? { x: (f.a.x + f.b.x) / 2 - 6, y: (f.a.y + f.b.y) / 2 } : null); if (!m) return null; const t = S.norm(S.bearing(m.x - me.x, m.y - me.y) - me.W); return Math.abs(t) < S.CH ? null : Math.max(-S.DN, Math.min(S.DN, t)); }
act('bAuto', () => { const me = meB(); if (!me) return;
  if (me.started && S.legKind(race, me) === 'reach') { const t = reachTwa(race, me); if (t == null) snapAngle(S.CH); else if (!(me.pen && me.pen.auto) && !paused) { me.ctl.man = null; me.ctl.mode = 'twa'; me.ctl.twa = t; } }
  else snapAngle(legUp(race, me) ? S.CH : S.DN);
  updateHud(); });
act('bAct', doAction);
act('bPause', () => pause(true));
act('bResume', () => pause(false));
act('bZin', () => cam.zm = S.clamp(cam.zm * 1.35, 0.3, 3.5));
act('bZout', () => cam.zm = S.clamp(cam.zm / 1.35, 0.3, 3.5));
act('bStart', startRace);
act('bSkip', skipToEnd);
act('bRestart', () => { track('race_restart'); startRace(); }); act('bAgain', () => { track('race_restart'); startRace(); });
act('bMenu1', toMenu); act('bMenu2', toMenu); act('bDrills', showDrills); act('bDback', () => { $('drills').hidden = true; toMenu(); });
act('bHelp', () => { $('help').hidden = false; }); act('bHelp2', () => { $('help').hidden = false; });
act('bHelpClose', () => { $('help').hidden = true; });
act('bProtest1', () => openProtest('pause')); act('bProtest2', () => openProtest('results'));
act('bPclose', closeProtest);
act('bAppealClose', () => { $('appealBox').hidden = true; });
act('bPplay', () => { rp.stopAt = null; rp.playing = !rp.playing; const f = race.frames; if (rp.playing && rp.t >= f[f.length - 1].t - 0.1) rp.t = f[0].t; $('bPplay').textContent = rp.playing ? '❚❚' : '▶'; });
act('bPback', () => { rp.t = Math.max(race.frames[0].t, rp.t - 5); });
act('bPspeed', () => { rp.speed = rp.speed === 1 ? 2 : rp.speed === 2 ? 4 : rp.speed === 4 ? 0.5 : 1; $('bPspeed').textContent = rp.speed + '×'; });
$('pcards').addEventListener('click', e => { const el = e.target.closest('.pc'); if (el) selectInc(+el.dataset.i); });
$('pslider').addEventListener('input', e => { const f = race.frames; rp.t = f[0].t + (f[f.length - 1].t - f[0].t) * (+e.target.value / 1000); rp.playing = false; $('bPplay').textContent = '▶'; });
addEventListener('keydown', e => {
  if (mode !== 'race') { if (mode === 'replay' && e.key === ' ') { e.preventDefault(); $('bPplay').click(); } return; }
  const me = meB(); if (!me) return;
  if (e.key === 'Escape') { pause(!paused); return; }
  if (paused) return;
  if (e.key === 'ArrowLeft' || e.key === 'a') { steerIn = -1; me.ctl.man = null; e.preventDefault(); }
  else if (e.key === 'ArrowRight' || e.key === 'd') { steerIn = 1; me.ctl.man = null; e.preventDefault(); }
  else if (e.key === ' ' || e.key === 'w') { if (!e.repeat) S.tackOrGybe(race, me); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { snapAngle(S.CH); e.preventDefault(); }
  else if (e.key === 'ArrowDown') { snapAngle(S.DN); e.preventDefault(); }
  else if (e.key === 'p') doPenalty();
  else if (e.key === 'x') doProtest();
  else if (e.key === 'h' && !e.repeat) doAction();
  else if (e.key === 'l' && !e.repeat) luffOn();
  else if (e.key === 'k' && !e.repeat) doKite();
});
addEventListener('keyup', e => { if (e.key === 'l') luffOff(); if ((e.key === 'ArrowLeft' || e.key === 'a') && steerIn === -1) steerIn = 0; if ((e.key === 'ArrowRight' || e.key === 'd') && steerIn === 1) steerIn = 0; });
// pinch zoom on canvas
const pts = new Map(); let pinch0 = null;
cv.addEventListener('pointerdown', e => { pts.set(e.pointerId, [e.clientX, e.clientY]); if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), zm: cam.zm }; } });
cv.addEventListener('pointermove', e => { if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, [e.clientX, e.clientY]); if (pts.size === 2 && pinch0) { const [a, b] = [...pts.values()]; cam.zm = S.clamp(pinch0.zm * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch0.d, 0.3, 3.5); } });
const pu = e => { pts.delete(e.pointerId); if (pts.size < 2) pinch0 = null; };
cv.addEventListener('pointerup', pu); cv.addEventListener('pointercancel', pu);
cv.addEventListener('wheel', e => { e.preventDefault(); cam.zm = S.clamp(cam.zm * (e.deltaY < 0 ? 1.12 : 1 / 1.12), 0.3, 3.5); }, { passive: false });
document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'race' && !resultsShown) pause(true); });

// settings UI
function syncUi() {
  for (const [id, k] of [['segRules', 'rules'], ['segRules2', 'rules'], ['segFlag', 'flag'], ['segCourse', 'course'], ['segKite', 'kites'], ['segBots', 'bots'], ['segDiff', 'difficulty'], ['segSpeed', 'speed'], ['segSpeed2', 'speed']]) {
    $(id).querySelectorAll('button').forEach(b => b.classList.toggle('on', String(settings[k]) === b.dataset.v));
  }
  document.querySelectorAll('.sw').forEach(s => s.classList.toggle('on', !!settings[s.dataset.k]));
}
for (const [id, k, num] of [['segRules', 'rules', 0], ['segRules2', 'rules', 0], ['segFlag', 'flag', 0], ['segCourse', 'course', 0], ['segKite', 'kites', 0], ['segBots', 'bots', 1], ['segDiff', 'difficulty', 0], ['segSpeed', 'speed', 1], ['segSpeed2', 'speed', 1]]) {
  $(id).addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; settings[k] = num ? +b.dataset.v : b.dataset.v; saveSettings(); syncUi(); });
}
document.querySelectorAll('.tg').forEach(t => t.addEventListener('click', () => { const s = t.querySelector('.sw'); settings[s.dataset.k] = !settings[s.dataset.k]; saveSettings(); syncUi(); }));
syncUi();

// ---------- loop ----------
let last = performance.now(), lastCount = 60;
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  let st;
  if (mode === 'menu') {
    if (!demo || demo.over || demo.t > 400) newDemo();
    S.step(demo, dt * 2);
    st = liveState(demo);
    const lead = S.standings(demo)[0]; updateCam(lead.x, lead.y, dt);
    render(st, dt * 2);
  } else if (mode === 'race') {
    const me = race.boats[0];
    if (!paused) {
      me.ctl.steer = me.pen && me.pen.auto ? 0 : steerIn; luffTick();
      race.timeScale = settings.speed; const simDt = dt * settings.speed; S.step(race, simDt);
      handleEvents();
      if (race.t < 0) { const c = Math.ceil(-race.t); if (c !== lastCount) { lastCount = c; if (c === 30 || c === 10 || c <= 5) beep(c <= 5 ? 880 : 660, 0.12, 0.05); } }
      if (race.drill) drillTick();
      if (me.finished && finishSeenAt == null && !race.drill) { finishSeenAt = now; completeRace(race); }
      if (finishSeenAt != null && !resultsShown && now - finishSeenAt > 2500) showResults();
      if (resultsShown && now - lastHud > 1000 && !$('results').hidden) showResults();
      if (now - lastHud > 100) { lastHud = now; updateHud(); }
    }
    st = liveState(race);
    const nm = S.nextMark(race, me), d = S.dirv(me.h);
    let tx = me.x + d.x * 6, ty = me.y + d.y * 6, za = 1;
    if (nm) { const dd = S.hyp(me, nm); if (dd < 50) { const f = S.clamp((50 - dd) / 25, 0, 1); tx += (nm.x - tx) * 0.4 * f; ty += (nm.y - ty) * 0.4 * f; za = 1 - 0.32 * f; } }
    if (!me.started && !me.finished && race.t > -25 && Math.abs(me.y) < 40) { za = 0.72; tx = tx * 0.6 + S.clamp(me.x, -30, 30) * 0.4; ty = ty * 0.6 + (-6) * 0.4; }
    cam.auto += (za - cam.auto) * Math.min(1, dt * 1.5);
    updateCam(tx, ty, dt);
    render(st, paused ? 0 : dt * settings.speed);
  } else if (mode === 'replay') {
    const f = race.frames, t0 = f[0].t, t1 = f[f.length - 1].t;
    if (rp.playing) { rp.t += dt * rp.speed; if (rp.t >= t1) { rp.t = t1; rp.playing = false; $('bPplay').textContent = '▶'; }
      if (rp.stopAt != null && rp.t >= rp.stopAt) { rp.t = rp.stopAt; rp.stopAt = null; rp.playing = false; $('bPplay').textContent = '▶'; } }
    $('pslider').value = Math.round((rp.t - t0) / Math.max(1e-6, t1 - t0) * 1000);
    $('ptime').textContent = fmt(rp.t);
    st = replayState(race, rp.t);
    const inc = rp.sel >= 0 ? race.incidents[rp.sel] : null;
    let tx = st.boats[0].x, ty = st.boats[0].y;
    cam.auto += ((rp.hr ? 1.3 : 0.85) - cam.auto) * Math.min(1, dt * 1.5);
    if (inc) { const A = st.boats[inc.fault != null ? inc.fault : inc.protestor != null ? inc.protestor : 0], B = inc.other != null ? st.boats[inc.other] : A; tx = (A.x + B.x) / 2; ty = (A.y + B.y) / 2; }
    updateCam(tx, ty, dt);
    render(st, rp.playing ? dt * rp.speed : 0);
  }
  requestAnimationFrame(loop);
}
function openLinkedDrill(hash) {
  if (hash === '#drills') { showDrills(); return true; }
  const match = /^#drill=([a-z]+)$/.exec(hash);
  const def = match && DRILLS.find(d => d.id === match[1]);
  if (!def) return false;
  startDrill(def);
  return true;
}
newDemo();
openLinkedDrill(window.location.hash);
requestAnimationFrame(loop);
act('bEvent', eventButton);
seriesCard();
// Deep link: /play/#event=harbour starts the special event straight away.
{ const m = /^#event=([a-z]+)$/.exec(window.location.hash); if (m && Object.hasOwn(EVENTS, m[1])) startEvent(m[1]); }
window.__overlap = { get race() { return race; }, setRace(r) { race = r; }, restart() { startRace(); }, results() { showResults(); }, startRace, startEvent, openProtest, settings, cam, get mode() { return mode; } };
})();
