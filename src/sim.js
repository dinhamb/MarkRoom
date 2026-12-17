/* MarkRoom — racing rules sim core (no DOM). Coordinates: x east, y north, metres. Headings compass degrees. */
(function (root) {
'use strict';
const DEG = Math.PI / 180;
const L = 4.2, BEAM = 1.4, R = 0.62, HS = L / 2 - R;
const ZONE = 3 * L, BUBBLE = 0.3, CH = 44, DN = 152, KN = 0.5144;
const TURN = 40, PENRATE = 42;
// Dinghy polar at ~12 kn TWS: [TWA deg, boat speed kn]
const POLAR = [[0,0],[25,0],[32,1.8],[38,3.6],[44,4.3],[52,4.6],[60,4.85],[75,5.2],[90,5.6],[110,5.9],[130,5.8],[140,5.65],[150,5.35],[165,4.75],[180,4.4]];
const TWS = 12 * KN;

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function norm(a) { a = ((a + 180) % 360 + 360) % 360 - 180; return a; }
function n360(a) { return ((a % 360) + 360) % 360; }
function dirv(h) { return { x: Math.sin(h * DEG), y: Math.cos(h * DEG) }; }
function stbv(h) { return { x: Math.cos(h * DEG), y: -Math.sin(h * DEG) }; }
function bearing(dx, dy) { return n360(Math.atan2(dx, dy) / DEG); }
function hyp(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function polar(a) {
  a = Math.abs(a);
  for (let i = 1; i < POLAR.length; i++) {
    if (a <= POLAR[i][0]) { const p = POLAR[i - 1], q = POLAR[i]; return (p[1] + (q[1] - p[1]) * (a - p[0]) / (q[0] - p[0])) * KN; }
  }
  return POLAR[POLAR.length - 1][1] * KN;
}
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// ---------- geometry ----------
function capsule(x, y, h) { const d = dirv(h); return [x + d.x * HS, y + d.y * HS, x - d.x * HS, y - d.y * HS]; }
function segSeg(p1x, p1y, q1x, q1y, p2x, p2y, q2x, q2y) {
  const d1x = q1x - p1x, d1y = q1y - p1y, d2x = q2x - p2x, d2y = q2y - p2y, rx = p1x - p2x, ry = p1y - p2y;
  const a = d1x * d1x + d1y * d1y, e = d2x * d2x + d2y * d2y, f = d2x * rx + d2y * ry;
  let s, t;
  if (a <= 1e-9 && e <= 1e-9) { s = t = 0; }
  else if (a <= 1e-9) { s = 0; t = clamp(f / e, 0, 1); }
  else {
    const c = d1x * rx + d1y * ry;
    if (e <= 1e-9) { t = 0; s = clamp(-c / a, 0, 1); }
    else {
      const b = d1x * d2x + d1y * d2y, den = a * e - b * b;
      s = den !== 0 ? clamp((b * f - c * e) / den, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); } else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
    }
  }
  const nx = (p1x + d1x * s) - (p2x + d2x * t), ny = (p1y + d1y * s) - (p2y + d2y * t);
  return { d: Math.hypot(nx, ny), nx, ny };
}
function hullDist(ax, ay, ah, bx, by, bh) {
  const A = capsule(ax, ay, ah), B = capsule(bx, by, bh);
  const r = segSeg(A[0], A[1], A[2], A[3], B[0], B[1], B[2], B[3]);
  return { d: r.d - 2 * R, nx: r.nx, ny: r.ny, cd: r.d };
}
function pointSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? clamp(((px - x1) * dx + (py - y1) * dy) / l2, 0, 1) : 0;
  const cx = x1 + dx * t, cy = y1 + dy * t;
  return { d: Math.hypot(px - cx, py - cy), cx, cy };
}
function hullPts(b) {
  const d = dirv(b.h), s = stbv(b.h);
  return [
    { x: b.x + d.x * L / 2, y: b.y + d.y * L / 2 }, { x: b.x - d.x * L / 2, y: b.y - d.y * L / 2 },
    { x: b.x + s.x * BEAM / 2, y: b.y + s.y * BEAM / 2 }, { x: b.x - s.x * BEAM / 2, y: b.y - s.y * BEAM / 2 }
  ];
}
function bowPt(b) { const d = dirv(b.h); return { x: b.x + d.x * L / 2, y: b.y + d.y * L / 2 }; }
function maxHullY(b) { let m = -1e9; for (const p of hullPts(b)) if (p.y > m) m = p.y; return m; }
// B is clear astern of A
function clearAstern(B, A) {
  const d = dirv(A.h), lim = -L / 2;
  for (const p of hullPts(B)) if ((p.x - A.x) * d.x + (p.y - A.y) * d.y >= lim) return false;
  return true;
}
function windwardVec(b) { const s = stbv(b.h); return b.tack === 'S' ? s : { x: -s.x, y: -s.y }; }
// X windward of Y (same tack)
function windwardOf(X, Y) {
  const wy = windwardVec(Y), wx = windwardVec(X);
  const sc = ((X.x - Y.x) * wy.x + (X.y - Y.y) * wy.y) - ((Y.x - X.x) * wx.x + (Y.y - X.y) * wx.y);
  return sc > 0;
}
function onPortOf(X, Y) { const s = stbv(Y.h); return (X.x - Y.x) * s.x + (X.y - Y.y) * s.y < 0; }

// ---------- race ----------
const NAMES = [['Red', '#e5484d'], ['Blue', '#3e63dd'], ['Green', '#2f9e66'], ['Violet', '#8e4ec6'], ['Orange', '#f76b15'], ['Teal', '#12a594'], ['Pink', '#d6409f'],
  // big-fleet events only
  ['Navy', '#2c3e9e'], ['Coral', '#ff8a70'], ['Lime', '#8cc63f'], ['Sky', '#4fb8e8'], ['Ruby', '#a8123e'], ['Slate', '#7a8aa0'], ['Mint', '#56d0a2'], ['Brown', '#9a6b4f']];
// The big boats in the harbour start: their own start line further up, their own race (not scored with yours).
const MAXIS = [['Black', '#23272d'], ['Silver', '#b9c2cc'], ['White', '#f4f6f7'], ['Bronze', '#b07d3a']];
const MAXI_SPEED = 1.2;

// Wind field: oscillating shifts that travel down the course (so the wind upwind of you is your future wind),
// a small persistent bias across the course, and puffs that drift downwind carrying extra pressure and a local shift.
const DRIFT = 5.5; // m/s the wind pattern moves down the course
// Each race gets its own character: how the wind behaves, and what the current is doing.
function makeConditions(rnd, w, opts) {
  const r = (a, b) => a + (b - a) * rnd(), pick = a => a[Math.floor(rnd() * a.length)];
  const kind = opts.windKind || pick(['osc', 'osc', 'persist', 'persist', 'pressure', 'bend', 'shifty']);
  w.kind = kind; w.trend = 0; w.pres = 0;
  const sr = rnd(), side = opts.windSide || (sr < 0.5 ? -1 : 1), sideW = side < 0 ? 'left' : 'right';
  let tip;
  if (kind === 'osc') tip = `Oscillating breeze: swings of about ${Math.round(w.a1)}° every minute or so. Tack on the headers.`;
  else if (kind === 'persist') { w.a1 *= 0.45; w.trend = side * r(0.045, 0.07); w.base -= w.trend * 150;
    tip = `Sea breeze filling: the wind keeps swinging ${sideW} through the race. Sail towards the new breeze: the ${sideW} side should pay.`; }
  else if (kind === 'pressure') { w.a1 *= 0.6; w.pres = side * r(2.5, 4);
    tip = `More pressure on the ${sideW}: darker water on that side all race. Strong boats will head there.`; }
  else if (kind === 'bend') { w.a1 *= 0.5; w.geo = side * r(6, 9);
    tip = `The breeze bends round the ${side < 0 ? 'western' : 'eastern'} shore. Sail into the bend: on the ${sideW} you get lifted towards the mark.`; }
  else { w.a1 = r(7, 10); w.p1 = r(30, 45); w.a2 = r(3, 4.5);
    tip = 'Shifty and puffy: big, fast shifts. Stay near the middle and keep your head out of the boat.'; }
  // Current: sometimes none, otherwise up to about a knot, from any direction, uniform or not, building or easing.
  let current = null, ctip = 'No current today.';
  if (opts.current !== false && (opts.current || rnd() > 0.25)) {
    const spd = opts.current && opts.current.spd != null ? opts.current.spd : r(0.08, 0.27);
    const rel = pick([180, 180, 0, 90, -90]) + r(-25, 25), dir = n360(w.base + rel);   // direction it flows towards
    const prof = pick(['uniform', 'uniform', 'channel', 'side']), cside = rnd() < 0.5 ? -1 : 1, trend = pick([0, 0, r(0.25, 0.4), -r(0.3, 0.5)]);
    current = { dir, spd, prof, side: cside, trend };
    const kn = (spd / KN).toFixed(1), what = rel > 135 || rel < -135 ? 'running downwind with the breeze (it helps on the runs, hurts upwind)' : Math.abs(rel) < 45 ? 'running upwind against the breeze (it lifts you up the beats; easy to be early at the start)' : `running across the course towards the ${norm(dir) > 0 ? 'right' : 'left'}`;
    ctip = `Current ${kn} kn ${what}` + (prof === 'channel' ? ', strongest in the middle of the course' : prof === 'side' ? `, strongest on the ${cside < 0 ? 'left' : 'right'}` : '') +
      (trend > 0 ? ', building through the race.' : trend < 0 ? ', easing through the race.' : '.');
  }
  return { kind, tip, current, ctip };
}
// The harbour: an ebb running out through the Heads (with the fleet, up the beat) or a flood running in,
// strongest mid-harbour and weak under the cliffs.
function harbourTide(rnd, cond, opts) {
  if (opts.current === false) { cond.current = null; cond.ctip = 'Slack water: no tide today.'; return; }
  const ebb = rnd() < 0.55, spd = 0.12 + rnd() * 0.12, kn = (spd / KN).toFixed(1);
  cond.current = { dir: ebb ? 0 : 180, ebb, spd, prof: 'harbour', trend: 0, axis: [[0, -150], [0, 110], [45, 158], [115, 180], [225, 170], [340, 168]] };
  cond.ctip = ebb ? `Ebb tide ${kn} kn running out round the bend and through the Heads, strongest mid-channel: it carries you up the harbour, so watch the laylines.`
    : `Flood tide ${kn} kn running in through the Heads and round the bend, strongest mid-channel: get out of it near the cliffs, but leave room to tack.`;
}
// Down the coast: a strong current band offshore running with you up the beat, nothing under the coast,
// where the breeze is better. Inshore or offshore is the race.
function coastCurrent(rnd, cond, opts) {
  if (opts.current === false) { cond.current = null; cond.ctip = 'No current today.'; return; }
  const spd = 0.18 + rnd() * 0.08, kn = (spd / KN).toFixed(1);
  cond.current = { dir: n360((rnd() - 0.5) * 12), spd, prof: 'band', cx: -110, cw: 50, side: -1, trend: 0 };
  cond.ctip = `A ${kn} kn current runs with you offshore on the left, in a band about 100 m out. Under the coast it's slack, but the breeze is better there.`;
}
// The river: light air and puffs, and a weak ebb against you, strongest mid-river.
function riverConditions(rnd, cond, opts, w) {
  cond.tip = `Light air, about ${Math.round(w.tws0)} kn, and patchy. ${cond.tip}`;
  if (opts.current === false) { cond.current = null; cond.ctip = 'No current today.'; return; }
  const spd = 0.05 + rnd() * 0.06;
  cond.current = { dir: n360(180 + (rnd() - 0.5) * 10), spd, prof: 'channel', side: -1, trend: 0 };
  cond.ctip = `A weak ebb runs down the river against you, strongest in the middle: in light air it matters.`;
}
// Current (water flow over the ground, m/s) at a point.
function currentAt(race, t, x, y) {
  const c = race.current; if (!c) return { x: 0, y: 0 };
  let k = 1;
  if (c.prof === 'harbour') {   // follows the channel round the bend; weak outside the Heads
    let bd = 1e18, ex = 0, ey = 1; const A = c.axis;
    for (let i = 1; i < A.length; i++) { const [x1, y1] = A[i - 1], [x2, y2] = A[i], dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy, u = clamp(((x - x1) * dx + (y - y1) * dy) / l2, 0, 1), d2 = (x - x1 - dx * u) ** 2 + (y - y1 - dy * u) ** 2; if (d2 < bd) { bd = d2; const l = Math.sqrt(l2); ex = dx / l; ey = dy / l; } }
    k = (1.2 - 0.75 * Math.min(1, Math.sqrt(bd) / 100)) * (x > 238 ? 0.3 : 1) * Math.max(0.15, 1 + c.trend * (t / 420));
    const s = c.ebb ? 1 : -1; return { x: ex * s * c.spd * k, y: ey * s * c.spd * k };
  }
  if (c.prof === 'channel') k = 1.2 - 0.75 * Math.min(1, Math.abs(x) / 110);
  else if (c.prof === 'side') k = 0.5 + 0.5 * clamp(c.side * x / 110, -1, 1);
  else if (c.prof === 'band') { const u = (x - c.cx) / c.cw; k = 0.05 + 1.15 * Math.exp(-u * u); }
  k *= Math.max(0.15, 1 + c.trend * (t / 420));
  const d = dirv(c.dir); return { x: d.x * c.spd * k, y: d.y * c.spd * k };
}
function windField(race, t, x, y) {
  const w = race.wind, tt = t + y / DRIFT;
  let dir = w.base + w.a1 * Math.sin(2 * Math.PI * tt / w.p1 + w.ph1) + w.a2 * Math.sin(2 * Math.PI * tt / w.p2 + w.ph2) + (w.geo || 0) * x / 100 + (w.trend || 0) * tt;
  let tws = (w.tws0 || 12) + (w.pres || 0) * clamp(x / 100, -1.3, 1.3);
  if (race.puffs) for (const p of race.puffs) {
    const dx = x - p.x, dy = y - p.y, d2 = dx * dx + dy * dy, r2 = p.r * p.r; if (d2 >= r2) continue;
    const k = 1 - d2 / r2, wgt = k * k; tws += p.ds * wgt; dir += p.dd * wgt;
  }
  return { dir, tws };
}
function windAt(race, t) { return windField(race, t, 0, 100).dir; }
function polarAt(twa, tws) { return polar(twa) * Math.pow(Math.max(4, tws) / 12, 0.65); }
// ---------- asymmetric spinnaker ----------
// Much quicker on broad reaches, collapses (and slows you right down) above about 75 degrees, partly blanketed
// dead downwind. Hoisting and dropping take a few seconds of crew work, and a gybe with it up costs a little more.
function kiteF(twa) {
  const a = Math.abs(twa);
  if (a < 70) return 0.55; if (a < 90) return 0.55 + (a - 70) / 20 * 0.6;
  if (a < 130) return 1.15 + (a - 90) / 40 * 0.15; if (a < 140) return 1.30 - (a - 130) / 10 * 0.03;
  if (a < 155) return 1.27 - (a - 140) / 15 * 0.19; return 1.08 - (a - 155) / 25 * 0.18;
}
const HOIST = 4, DROP = 3.2;
const DNK = (() => { let best = 140, bv = 0; for (let a = 110; a <= 178; a += 0.5) { const v = polar(a) * kiteF(a) * -Math.cos(a * DEG); if (v > bv) { bv = v; best = a; } } return best; })();
function kiteFactor(b, twa, t) {
  if (!b.kite && !b.kiteMove) return 1;
  const p = (t - b.kiteT) / (b.kiteMove === 'up' ? HOIST : DROP);
  if (b.kiteMove === 'up') return p < 0.6 ? 0.93 : 0.93 + (kiteF(twa) - 0.93) * Math.min(1, (p - 0.6) / 0.4);
  if (b.kiteMove === 'down') return p < 0.5 ? kiteF(twa) * 0.97 : 0.93;
  return kiteF(twa);
}
function kiteToggle(race, b) {
  if (!race.kites || b.finished || !b.started) return false;
  if (b.kiteMove) return false;                                   // already busy
  b.kiteMove = b.kite ? 'down' : 'up'; b.kiteT = race.t; return true;
}
function kiteTick(race, b) {
  if (!b.kiteMove) return;
  if (race.t - b.kiteT >= (b.kiteMove === 'up' ? HOIST : DROP)) { b.kite = b.kiteMove === 'up'; b.kiteMove = null; }
}
const dnA = b => b && b.kite ? DNK : DN;    // best running angle for this boat right now
function spawnPuff(race, y) {
  const r = race.rnd, R = (a, b) => a + (b - a) * r();
  const top = race.course && race.course.bounds ? race.course.bounds.y1 + 10 : 340;
  return { x: R(-150, 150), y: y != null ? y : R(-140, top), r: R(18, 40), ds: R(1.5, 4.5), dd: R(-5, 5) };
}
function updatePuffs(race, dt) {
  const wt = dirv(race.wind.base + 180);
  for (let i = 0; i < race.puffs.length; i++) {
    const p = race.puffs[i]; p.x += wt.x * DRIFT * dt; p.y += wt.y * DRIFT * dt;
    if (p.y < -170 || Math.abs(p.x) > 220) race.puffs[i] = spawnPuff(race, (race.course.bounds ? race.course.bounds.y1 + 20 : 350) + race.rnd() * 30);
  }
}

function makeBoat(id, name, color, isPlayer, x, y, h, skill) {
  return {
    id, name, color, isPlayer, x, y, h, v: 1.6, twa: 0, prevTwa: 0, tack: 'P', tacking: false,
    tackChangeT: -1e9, tackDoneT: -1e9, penDoneT: -1e9, leg: 0, started: false, startT: null, ocs: false, returning: false,
    finished: false, finishT: null, dsq: false, dnf: false, penalties: [], pen: null, penSince: null, served: 0, markCool: {},
    hist: [], zone: null, roundNet: 0, px: x, py: y, pbx: x, pby: y,
    speedF: isPlayer ? 1 : 0.955 + 0.045 * skill, skill,
    ctl: { mode: 'twa', twa: 90, hdg: h, steer: 0, man: null }, turnRate: 0, shadow: 1, avoiding: false, ai: null
  };
}

function makeAI(b, race, r) {
  const s = b.skill, c = race.course;
  const favX = race.wind.base > 0 ? c.cb.x - 8 : c.pin.x + 6;
  let sx = r(c.pin.x + 5, c.cb.x - 7);
  sx = sx * (1 - 0.45 * s) + favX * 0.45 * s;
  if (b.pro) sx = favX * 0.5 + sx * 0.5;
  return {
    pro: !!b.pro,
    next: -1e9, side: null, dside: null, wm: race.wind.base, shiftThresh: 9 - 6 * s, clr: 1.0 + (1 - s) * 1.6,
    interval: 0.32 - 0.18 * s, startErr: r(-1, 1) * (1 - s) * 3 + r(0.3, 1.5), sx, ly: r(-24, -13), lamp: r(6, 10), loiterDir: r(0, 1) < 0.5 ? -1 : 1,
    lastTack: -1e9, lastGybe: -1e9, rw: 0, rwLeg: -1, emergUntil: -1e9,
    lean: r(-1, 1),                       // which side of the course this sailor likes: spreads the fleet out
    os: b.pro ? r(1.4, 2.4) : r(0.6, 2.8), // how far past the layline she goes before tacking for the mark
    reads: s > 0.8, um: 1.22, dm: 1.15    // good sailors read puffs and shifts on the water ahead
  };
}
function proTune(ai, r) { ai.shiftThresh = 2.5; ai.startErr = r(0.15, 0.6); ai.interval = 0.12; ai.clr = 0.95; ai.um = 1.15; ai.dm = 1.08; return ai; }

function createRace(opts) {
  opts = opts || {};
  const seed = opts.seed != null ? opts.seed : (Math.random() * 1e9) | 0;
  const rnd = mulberry32(seed); const r = (a, b) => a + (b - a) * rnd();
  const nBots = clamp(opts.bots != null ? opts.bots : 5, 1, SHAPES[opts.course] && SHAPES[opts.course].event ? NAMES.length : 7);
  const diff = opts.difficulty || 'normal';
  const sk = diff === 'easy' ? [0.4, 0.62] : diff === 'hard' ? [0.84, 1] : diff === 'pro' ? [1, 1] : [0.62, 0.86];
  const course = makeCourse(opts.course && opts.course !== 'random' ? opts.course : ['WL', 'WL', 'gate', 'offset', 'offsetgate', 'triangle'][Math.floor(rnd() * 6)]);
  const shoreP = opts.shore === false ? 0 : opts.shore ? 1 : 0.35;
  if (!course.event && rnd() < shoreP) { const side = course.shape === 'triangle' ? 1 : rnd() < 0.5 ? -1 : 1; course.shore = { side, x: side * r(82, 100) }; }
  const wind = { base: r(-7, 7), a1: r(4, 7), p1: r(55, 85), ph1: r(0, 6.28), a2: r(1.5, 3), p2: r(18, 28), ph2: r(0, 6.28) };
  wind.geo = r(-3, 3);
  const evk = { harbour: ['persist', 'persist', 'bend', 'osc', 'shifty'], coast: ['pressure', 'bend', 'persist', 'pressure'], river: ['shifty', 'osc', 'pressure', 'shifty'] }[course.shape];
  if (course.shape === 'river') { wind.tws0 = 6.5 + rnd() * 1.5; wind.a1 *= 1.3; }   // light and patchy
  if (course.shape === 'harbour') wind.base = -45 + rnd() * 57;   // north-west to a touch east of north: a beat or a fetch up the harbour, a reach out through the Heads
  const cond = makeConditions(rnd, wind, evk ? Object.assign({ windKind: evk[Math.floor(rnd() * evk.length)], windSide: course.shape === 'coast' ? 1 : 0 }, opts, { current: false }) : opts);
  if (course.shape === 'harbour') harbourTide(rnd, cond, opts);
  if (course.shape === 'coast') { coastCurrent(rnd, cond, opts); if (!wind.pres) wind.pres = 2; }   // the breeze is always a little better inshore
  if (course.shape === 'river') riverConditions(rnd, cond, opts, wind);
  const flag = opts.flag && opts.flag !== 'random' ? opts.flag : ['P', 'P', 'I', 'Z', 'U', 'black'][Math.floor(rnd() * 6)];
  const race = { seed, t: -60, course, wind, rnd, kites: opts.kites !== false, current: cond.current, cond, flag, recalls: 0, startSafety: SAFETY[flag], rules: opts.rules === 'protest' ? 'protest' : 'umpire', boats: [], pairs: {}, incidents: [], events: [], frames: [], lastFrameT: -1e9, lastHistT: -1e9, over: false, W: 0, opts };
  race.boats.push(makeBoat(0, 'You', '#ffd23f', true, -6, -32, 90, 1));
  for (let i = 0; i < nBots; i++) {
    const s = r(sk[0], sk[1]); const nm = NAMES[i];
    let x, y, tries = 0;
    const xr = course.cb.x - 4, gap = nBots > 7 ? 8 : 10;
    do { x = r(-xr, xr); y = r(-42, -14); tries++; } while (tries < 200 && race.boats.some(o => Math.hypot(o.x - x, o.y - y) < gap));
    const b = makeBoat(i + 1, nm[0], nm[1], false, x, y, rnd() < 0.5 ? 90 : 270, s);
    b.pro = diff === 'pro' || (opts.proMask && opts.proMask[i]);
    if (b.pro) { b.skill = 1; b.speedF = 1; }
    b.ai = makeAI(b, race, r); if (b.pro) proTune(b.ai, r); race.boats.push(b);
  }
  if (course.frontLine && opts.maxis !== false) MAXIS.forEach((nm, i) => {
    const b = makeBoat(race.boats.length, nm[0], nm[1], false, 0, 0, 0, 0.95);
    b.maxi = true; b.slot = i; b.speedF = MAXI_SPEED; b.ai = makeAI(b, race, r); race.boats.push(b); parkMaxi(race, b);
  });
  if (opts.autoPlayer) { const p = race.boats[0]; p.skill = 0.9; p.ai = makeAI(p, race, r); }
  // Start aggression: some fleets are hungry (several boats push the line), and the odd boat is just early.
  // Strict flags (U, black) keep almost everyone honest.
  race.hungry = (flag === 'P' || flag === 'I' || flag === 'Z') && rnd() < 0.3;
  for (const b of race.boats) if (b.ai) {
    const pHungry = flag === 'U' || flag === 'black' ? 0.04 : race.hungry ? 0.55 : flag === 'Z' ? 0.08 : 0.12;
    if (rnd() < pHungry) b.ai.startErr -= r(0.8, 2.2) + (flag === 'P' || flag === 'I' ? 0.4 : 0);
  }
  race.puffs = []; for (let i = 0; i < (course.bounds ? Math.round(13 * (course.bounds.y1 + 140) / 480) : 13); i++) race.puffs.push(spawnPuff(race));
  const W = windAt(race, race.t); race.W = W;
  for (const b of race.boats) { const f = windField(race, race.t, b.x, b.y); b.W = f.dir; b.tws = f.tws; b.twa = norm(b.h - b.W); b.prevTwa = b.twa; b.ctl.twa = b.twa; b.tack = b.twa < 0 ? 'S' : 'P'; }
  return race;
}

// Before their gun a big boat waits on her own line, out of the way (and out of the rules).
function parkMaxi(race, b) {
  const f = race.course.frontLine, n = MAXIS.length;
  b.x = f.a + (f.b - f.a) * (b.slot + 0.5) / n; b.y = f.y - 4; b.h = n360(race.wind.base - CH); b.v = 0; b.started = false; b.leg = 0;
  b.px = b.pbx = b.x; b.py = b.pby = b.y;
}
function fleetOf(race) { return race.boats.filter(b => !b.maxi); }
function event(race, text, kind, ids) { race.events.push({ t: race.t, text, kind: kind || 'info', ids: ids || [] }); }
// Rule 31: a starting mark before starting, or a mark that begins, bounds or ends the leg she's on.
// Any other mark is just an obstruction (the pin on the run, the leeward mark on the first beat).
function legMark(b, m, c) {
  const line = m === c.pin || m === c.cb;
  if (!b.started) return line;
  const lg = c.legs[b.leg - 1], pv = c.legs[b.leg - 2]; if (!lg) return false;
  const begins = pv ? pv.marks.includes(m) : line, ends = lg.finish ? line : lg.marks.includes(m);
  return begins || ends;
}
// ---------- courses ----------
// A course is a list of legs; each leg ends at one mark (or a gate of two, round either) or at the finish line.
// Every mark has a rounding sense (+1 to port, -1 to starboard) and, per leg, an outward ray: crossing that ray
// the right way round is what counts as rounding it.
const SHAPES = {
  WL: { name: 'Windward-leeward', legs: [['beat', 'W'], ['run', 'L'], ['beat']] },
  gate: { name: 'Windward-leeward with a leeward gate', legs: [['beat', 'W'], ['run', 'G1', 'G2'], ['beat']] },
  offset: { name: 'Windward-leeward with an offset mark', legs: [['beat', 'W'], ['reach', 'O'], ['run', 'L'], ['beat']] },
  offsetgate: { name: 'Offset mark and leeward gate', legs: [['beat', 'W'], ['reach', 'O'], ['run', 'G1', 'G2'], ['beat']] },
  triangle: { name: 'Triangle: beat, two reaches, beat', legs: [['beat', 'W'], ['reach', 'X'], ['reach', 'L'], ['beat']] },
  // Special event (Boxing Day Bluewater Special, stage 1): a crowded start between the cliffs, a beat out to a
  // turning mark off the Heads, then a reach to the sea buoy finish. Not in the random rotation.
  harbour: { name: 'Harbour start: up the harbour, out through the Heads, turn right for sea', legs: [['reach', 'H'], ['run']], event: true },
  // Stage 2: one long beat down the coast into the southerly, the current offshore against the breeze inshore.
  coast: { name: 'Down the coast: one long beat into the southerly', legs: [['beat']], event: true },
  // Stage 3: a light, patchy beat up a winding river to the finish line.
  river: { name: 'The river finish: a light-air beat up the river', legs: [['beat']], event: true }
};
function makeCourse(shape) {
  const M = (id, name, x, y, sense, extra) => Object.assign({ id, name, x, y, r: 0.8, sense }, extra || {});
  const all = {
    W: M('W', 'windward mark', 0, 230, 1, { beat: true }), L: M('L', 'leeward mark', 0, -45, 1),
    G1: M('G1', 'gate mark (left, looking upwind)', -7, -45, -1, { gate: true }), G2: M('G2', 'gate mark (right, looking upwind)', 7, -45, 1, { gate: true }),
    O: M('O', 'offset mark', -13, 226, 1), X: M('X', 'wing mark', -118, 95, 1),
    H: M('H', 'turning mark', 285, 170, -1)   // off the Heads, left to starboard: out through the Heads, then turn right
  };
  const sh = SHAPES[shape] || SHAPES.WL, c = { shape: shape in SHAPES ? shape : 'WL', shapeName: sh.name,
    cb: { id: 'cb', name: 'committee boat', x: 36, y: 0, r: 2.4 }, pin: { id: 'pin', name: 'pin end mark', x: -36, y: 0, r: 0.8 }, legs: [], marks: [] };
  if (c.shape === 'harbour') {
    c.cb.x = 56; c.pin.x = -56;                                   // a longer line for a big fleet
    // The harbour runs north from the start, then bends right to the Heads, which open to the east. Land is
    // polygons of [x, y] points. The coast runs south from South Head: out through the Heads, round the turning
    // mark to starboard, and turn right down the coast to the finish.
    c.lands = [
      { name: 'North Head', cliff: true, spectators: true, heads: [{ name: 'North Head', x: 216, y: 206, dx: 4, dy: 16 }],
        poly: [[-100, -150], [-100, 130], [-78, 168], [-50, 190], [-5, 207], [40, 215], [100, 222], [150, 224], [190, 219], [216, 206], [230, 214], [236, 240], [238, 300], [-300, 300], [-300, -150]] },
      { name: 'South Head', cliff: true, spectators: true, heads: [{ name: 'South Head', x: 220, y: 130, dx: 6, dy: -16 }],
        poly: [[100, -150], [100, 60], [118, 82], [140, 95], [165, 106], [190, 117], [220, 130], [234, 118], [240, 60], [244, -40], [246, -150]] },
      { name: 'Shark Island', island: true, label: { x: 10, y: 95 },
        poly: [[-4, 88], [4, 83], [16, 84], [24, 92], [23, 102], [14, 108], [2, 107], [-5, 99]] }
    ];
    c.frontLine = { y: 52, a: -50, b: 50 };   // the big boats' start line, further up the harbour
    c.finish = { a: { x: 335, y: 40 }, b: { x: 262, y: 40 }, name: 'finish line' };   // crossed heading south, down the coast
    c.bounds = { x0: -125, x1: 350, y0: -70, y1: 262 };
    c.via = [{ leg: 0, x: 112, y: 164 }];   // round the bend, not across the land
  } else if (c.shape === 'coast') {
    c.cb.x = 56; c.pin.x = -56;
    // Heading south down the coast: the coast and two headlands on the right, open sea to the left.
    c.shores = [{ side: 1, name: 'coast', pts: [[-110, 125], [60, 100], [130, 62], [200, 95], [300, 105], [360, 66], [430, 98], [520, 96]] }];
    c.finish = { a: { x: -140, y: 470 }, b: { x: 70, y: 470 }, name: 'finish line' };   // crossed heading north (down the coast)
    c.bounds = { x0: -170, x1: 140, y0: -70, y1: 500 };
  } else if (c.shape === 'river') {
    c.cb.x = 52; c.pin.x = -52;
    // A river winding to the right then back, banks on both sides, the finish line across it.
    c.shores = [{ side: -1, name: 'riverbank', bank: true, pts: [[-110, -100], [70, -95], [150, -55], [230, -50], [310, -95], [450, -105]] },
                { side: 1, name: 'riverbank', bank: true, pts: [[-110, 100], [70, 105], [150, 135], [230, 135], [310, 75], [450, 60]] }];
    c.finish = { a: { x: -95, y: 400 }, b: { x: 55, y: 400 }, name: 'finish line' };
    c.bounds = { x0: -125, x1: 150, y0: -70, y1: 430 };
  }
  c.event = !!sh.event;
  for (const [kind, ...ids] of sh.legs) {
    const marks = ids.map(id => all[id]); c.legs.push({ kind, marks, finish: !ids.length });
    for (const m of marks) if (!c.marks.includes(m)) c.marks.push(m);
  }
  // outward rays: away from where the boats come from and where they go next
  const ctr = { x: 0, y: 0 };
  c.legs.forEach((lg, i) => {
    if (lg.finish) return;
    const cen = { x: lg.marks.reduce((s, m) => s + m.x, 0) / lg.marks.length, y: lg.marks.reduce((s, m) => s + m.y, 0) / lg.marks.length };
    const vp = (c.via || []).find(v => v.leg === i);
    const prev = vp ? vp : i === 0 ? ctr : c.legs[i - 1].marks.length ? centre(c.legs[i - 1].marks) : ctr, nx = c.legs[i + 1], next = nx && nx.marks.length ? centre(nx.marks) : nx && nx.finish && c.finish ? centre([c.finish.a, c.finish.b]) : ctr;
    const u1 = unit(cen.x - prev.x, cen.y - prev.y), u2 = unit(cen.x - next.x, cen.y - next.y), o = unit(u1.x + u2.x, u1.y + u2.y);
    lg.out = o; lg.inH = bearing(cen.x - prev.x, cen.y - prev.y); lg.outH = bearing(next.x - cen.x, next.y - cen.y);
  });
  // The first leg's mark, or for a course that's one beat to a finish line, the middle of that line.
  c.W = c.legs[0].marks[0] || (c.finish ? { id: 'F', name: 'finish line', x: (c.finish.a.x + c.finish.b.x) / 2, y: (c.finish.a.y + c.finish.b.y) / 2, r: 0.8 } : all.W); c.L = c.marks.includes(all.L) ? all.L : null;   // kept for older code paths
  return c;
}
function centre(ms) { return { x: ms.reduce((s, m) => s + m.x, 0) / ms.length, y: ms.reduce((s, m) => s + m.y, 0) / ms.length }; }
function unit(x, y) { const l = Math.hypot(x, y) || 1; return { x: x / l, y: y / l }; }
function legOf(race, b) { return b.started && b.leg >= 1 ? race.course.legs[b.leg - 1] || null : null; }
function legKind(race, b) {   // on the way to a waypoint, what the sailing to it actually is
  const lg = legOf(race, b); if (!lg) return 'beat';
  const v = viaOf(race, b); if (!v) return lg.kind;
  const tw = Math.abs(norm(bearing(v.x - b.x, v.y - b.y) - (b.W != null ? b.W : race.W)));
  return tw < CH + 8 ? 'beat' : tw > 140 ? 'run' : 'reach';
}
// A leg can have a waypoint to sail by first (round a bend in the harbour). Passed once she's within 22 m of it
// or level with it, looking along the way on to the mark.
function viaOf(race, b) {
  const vs = race.course.via; if (!vs || !b.started) return null;
  const v = vs.find(q => q.leg === b.leg - 1); if (!v) return null;
  const m = nextMark(race, b) || (race.course.finish ? centre([race.course.finish.a, race.course.finish.b]) : null); if (!m) return null;
  const u = unit(m.x - v.x, m.y - v.y);
  return hyp(b, v) < 22 || (b.x - v.x) * u.x + (b.y - v.y) * u.y > 0 ? null : v;
}
function nextMark(race, b) {
  const lg = legOf(race, b); if (!lg || lg.finish) return null;
  if (lg.marks.length === 1) return lg.marks[0];
  if (b.gateMark && lg.marks.includes(b.gateMark)) return b.gateMark;
  return lg.marks.reduce((m, q) => hyp(q, b) < hyp(m, b) ? q : m);   // a gate: the nearer of the two
}

// ---------- texts ----------
const TITLES = { '10': 'Port / starboard', '11': 'Windward / leeward', '12': 'Clear astern', '13': 'While tacking', '15': 'Acquiring right of way', '16.1': 'Changing course', '17': 'Proper course', '18.2': 'Mark-room', '18.3': 'Tacking in the zone', '21': 'Penalty, returning or backing', '31': 'Touching a mark', '20': 'Room to tack at an obstruction', '19.2(b)': 'Room at an obstruction', '19.2(c)': 'Pushing in at an obstruction' };
const TX = {
  '10': (k, r) => `${k.name} (port) failed to keep clear of ${r.name} (starboard). Rule 10: on opposite tacks, the port-tack boat keeps clear.`,
  '11': (k, r) => `${k.name} (windward) failed to keep clear of ${r.name} (leeward). Rule 11: on the same tack and overlapped, the windward boat keeps clear.`,
  '12': (k, r) => `${k.name} (clear astern) failed to keep clear of ${r.name} (clear ahead). Rule 12: on the same tack and not overlapped, the boat clear astern keeps clear.`,
  '13': (k, r) => `${k.name} failed to keep clear of ${r.name} while tacking. Rule 13: after passing head to wind, a boat keeps clear until on a close-hauled course.`,
  '13c': (f, s) => `${f.name} tacked and was still tacking when ${s.name} had to tack too to avoid her. Rule 13: ${f.name} had to keep clear. ${s.name} is exonerated under rule 43.1(b): she broke a rule only because ${f.name} broke one first.`,
  '15': (r, k) => `${r.name} acquired right of way too close to ${k.name}, leaving no room to keep clear. Rule 15: a boat that acquires right of way must initially give the other room to keep clear.`,
  '16.1': (r, k) => `${r.name} had right of way but changed course without giving ${k.name} room to keep clear. Rule 16.1.`,
  '17': (r, k) => `${r.name} became overlapped to leeward from clear astern within two lengths, then sailed above proper course and fouled ${k.name}. Rule 17.`,
  '18.2': (o, e, why) => `${o.name} failed to give ${e.name} mark-room. Rule 18.2: when the first boat reached the zone, ${e.name} ${e.isPlayer ? 'were' : 'was'} ${why === 'overlap' ? 'overlapped on the inside' : 'clear ahead'}, so the other boat must give room to sail to and round the mark.`,
  '20': (d, h) => `${d.name} answered ${h.name}'s hail for room to tack with "You tack", so had to give her room to tack and keep clear. Rule 20.2(c).`,
  '19.2(b)': (o, i) => `${o.name} didn't give ${i.name} room between her and the shore. Rule 19.2(b): passing an obstruction overlapped, the outside boat gives the inside boat room, even if she has right of way. ${i.name} ${i.isPlayer ? 'are' : 'is'} exonerated (rule 43.1(c)).`,
  '19.2(c)': (i, o) => `${i.name} pushed in between ${o.name} and the shore from clear astern when there wasn't room to pass between them. Rule 19.2(c): she isn't entitled to room and must keep clear; rules 10 and 11 don't apply.`,
  '18.3': (x, y) => `${x.name} tacked inside the zone and fouled ${y.name}, who had been on starboard since entering it. Rule 18.3.`,
  '21': (k, r) => `${k.name} failed to keep clear of ${r.name} while ${k.pen ? 'taking a penalty' : k.backing ? 'moving astern by backing a sail' : 'returning to start'}. Rule ${k.pen ? '21.2' : k.backing ? '21.3' : '21.1'}: such boats keep clear of boats that are not.`,
  '31': (b, m) => `${b.name} touched the ${m.name}. Rule 31: one-turn penalty (one tack and one gybe).`
};

// ---------- rules ----------
function baseRow(A, B, ps) {
  const aS = !!(A.pen || A.returning || A.backing), bS = !!(B.pen || B.returning || B.backing);
  if (aS !== bS) return aS ? { kc: A, row: B, rule: '21' } : { kc: B, row: A, rule: '21' };
  if (A.tacking !== B.tacking) return A.tacking ? { kc: A, row: B, rule: '13' } : { kc: B, row: A, rule: '13' };
  if (A.tacking && B.tacking) {
    // Both subject to rule 13: the one on the other's port side, or astern, keeps clear. Decided once, when the
    // second boat passes head to wind, so it doesn't flicker as the boats swing through the wind.
    let k = ps && ps.tb != null ? (ps.tb === A.id ? A : B) : null;
    if (!k) { if (clearAstern(A, B)) k = A; else if (clearAstern(B, A)) k = B; else k = onPortOf(A, B) ? A : B; if (ps) ps.tb = k.id; }
    return { kc: k, row: k === A ? B : A, rule: '13' };
  }
  if (A.tack !== B.tack) return A.tack === 'P' ? { kc: A, row: B, rule: '10' } : { kc: B, row: A, rule: '10' };
  const aAst = clearAstern(A, B), bAst = clearAstern(B, A);
  if (!aAst && !bAst) { const w = windwardOf(A, B) ? A : B; return { kc: w, row: w === A ? B : A, rule: '11' }; }
  const k = aAst ? A : B; return { kc: k, row: k === A ? B : A, rule: '12' };
}
// Rule 19: are these two boats passing a shore side by side? Both within three lengths of the same shore and
// sailing along it (within 55° of its line), not at it. Returns the shore and which boat is on the inside.
const ROOM19 = BEAM * 1.5 + 1.2;    // centre of the outside boat to the shore: space for another boat between
const SQZ19 = BEAM / 2 + 1.1;        // the inside boat this close to the shore has nowhere left to go
function obstruct19(race, A, B) {
  for (const ld of landsOf(race.course)) {
    if (!nearBox(ld, A.x, A.y, 3 * L)) continue;
    const gA = landNear(ld, A.x, A.y).d, gB = landNear(ld, B.x, B.y).d;
    if (!(gA < 3 * L && gB < 3 * L && gA > -1 && gB > -1)) continue;
    const ta = landNear(ld, (A.x + B.x) / 2, (A.y + B.y) / 2).tb, along = h => { const d = Math.abs(norm(h - ta)); return Math.min(d, 180 - d) < 55; };
    if (!along(A.h) || !along(B.h)) continue;
    return gA <= gB ? { land: ld, I: A, O: B } : { land: ld, I: B, O: A };
  }
  return null;
}
function pairOf(race, A, B) {
  const key = A.id < B.id ? A.id + '-' + B.id : B.id + '-' + A.id;
  let ps = race.pairs[key];
  if (!ps) ps = race.pairs[key] = { kc: null, acq: null, ov: false, astern: null, r17: null, mr: null, zonePrev: false, cool: -1e9 };
  return ps;
}
function histAt(b, t) { // oldest entry with time >= t
  const h = b.hist; for (let i = 0; i < h.length; i++) if (h[i].t >= t) return { e: h[i], i }; return null;
}
function courseChanged(b, t, win) {
  const r = histAt(b, t - win); if (!r) return 0;
  for (let i = r.i; i < b.hist.length; i++) if (b.hist[i].av) return 0;
  return Math.abs(norm(b.h - r.e.h));
}
function projClear(Rb, K, t, win) {
  const r = histAt(Rb, t - win); if (!r) return false;
  const e0 = r.e, d = dirv(e0.h); let min = 1e9;
  for (const k of K.hist) {
    if (k.t < e0.t) continue; const s = k.t - e0.t;
    const hd = hullDist(e0.x + d.x * e0.v * s, e0.y + d.y * e0.v * s, e0.h, k.x, k.y, k.h).d; if (hd < min) min = hd;
  }
  return min > BUBBLE + 0.35;
}
function abovePC(r) {
  const k = curRace ? legKind(curRace, r) : 'beat';
  if (k === 'run') return Math.abs(r.twa) < 128;
  if (k === 'beat') return Math.abs(r.twa) < 33;
  const m = viaOf(curRace, r) || nextMark(curRace, r); if (!m) return false;     // a reach: above the course to the next mark
  return Math.abs(r.twa) < Math.abs(norm(bearing(m.x - r.x, m.y - r.y) - r.W)) - 12;
}
// Time windows are in race seconds; a human needs real seconds, so scale their allowance by sim speed.
function isHuman(b) { return b.isPlayer && !b.ai; }
function grace15(race, k) { return isHuman(k) ? 2.5 + 1.3 * (race.timeScale || 1) : 3; }
function win16(race, k) { return isHuman(k) ? 2 + 0.8 * (race.timeScale || 1) : 2; }
function determineFault(race, A, B, forAI) {
  const ps = pairOf(race, A, B), t = race.t;
  const base = baseRow(A, B, ps), k = base.kc, r = base.row;
  const res = (fault, rule, text, extra) => Object.assign({ fault, other: fault === A ? B : A, rule, text }, extra || {});
  if (base.rule === '21') return res(k, '21', TX['21'](k, r));
  if (ps.r20 && ps.r20.reply === 'youtack' && t - ps.r20.replyT < 10) {
    const H = ps.r20.hailer === A.id ? A : B, D = H === A ? B : A;
    if (H.tacking || t - H.tackChangeT < 4) return res(D, '20', TX['20'](D, H));
  }
  if (ps.r19 && !forAI) {   // rule 19 at a continuing obstruction (the shore); rule 18 doesn't apply there
    const I = ps.r19.inside === A.id ? A : B, O = I === A ? B : A;
    if (!ps.r19.ent) return res(I, '19.2(c)', TX['19.2(c)'](I, O));
    if (k === I && shoreGap(race, I.x, I.y) < SQZ19) return res(O, '19.2(b)', TX['19.2(b)'](O, I), { exon: I.id });
  }
  for (const [X, Y] of [[A, B], [B, A]]) {
    if (X.zone && X.zone.tacked && Y.zone && Y.zone.stb && X.tack === 'S' && Y.tack === 'S' && !X.tacking) return res(X, '18.3', TX['18.3'](X, Y));
  }
  if (ps.mr && !ps.mr.none && !(ps.mr.mark.beat && (A.tack !== B.tack || A.tacking || B.tacking))) {
    const m = ps.mr.mark, E = ps.mr.ent === A.id ? A : B, O = E === A ? B : A;
    if (hyp(A, m) < ZONE * 1.7 && hyp(B, m) < ZONE * 1.7 && nextMark(race, E) === m) return res(O, '18.2', TX['18.2'](O, E, ps.mr.why), { mr: true });
  }
  if (base.rule === '13' && A.tacking && B.tacking && !forAI) {
    const first = A.tackChangeT <= B.tackChangeT ? A : B, second = first === A ? B : A;
    if (k === second && compelled(second, first, second.tackChangeT)) return res(first, '13', TX['13c'](first, second), { exon: second.id });
  }
  if (base.rule === '13' || forAI) return res(k, base.rule, TX[base.rule](k, r));
  if (ps.acq && ps.acq.by === r.id && t - ps.acq.t < grace15(race, k)) return res(r, '15', TX['15'](r, k));
  const nm = nextMark(race, r), w = win16(race, k);
  if (courseChanged(r, t, w) > 18 && !r.avoiding && t - r.tackChangeT > 3 && !(nm && hyp(r, nm) < ZONE * 1.5) && projClear(r, k, t, w - 0.4)) return res(r, '16.1', TX['16.1'](r, k));
  if (ps.r17 === r.id && t > 0 && abovePC(r)) return res(r, '17', TX['17'](r, k));
  return res(k, base.rule, TX[base.rule](k, r));
}
function penalize(race, b, turns, rule) {
  b.penalties.push({ turns, rule });
  if (b.penalties.length === 1 && !b.pen) b.penSince = race.t;
}
function triggerFoul(race, A, B, kind, avoider) {
  const ps = pairOf(race, A, B); if (race.t < ps.cool || ps.lock) return null;
  if (kind === 'avoid' && (avoider.v < 0.9 || (avoider === A ? B : A).v < 0.6)) return null;
  const f = determineFault(race, A, B, false);
  if (kind === 'avoid' && f.fault === avoider) return null;
  ps.cool = race.t + 6; ps.lock = true;
  const inc = {
    t: race.t, rule: f.rule, title: TITLES[f.rule], text: f.text, fault: f.fault.id, other: f.other.id, kind,
    x: (A.x + B.x) / 2, y: (A.y + B.y) / 2,
    d: Math.round(hullDist(A.x, A.y, A.h, B.x, B.y, B.h).d * 100) / 100,
    mr: ps.mr && !ps.mr.none ? { mark: ps.mr.mark.id, ent: ps.mr.ent, why: ps.mr.why, t: ps.mr.t } : null,
    how: kind === 'contact' ? 'Contact' : kind === 'avoid' ? `${f.other.name} had to alter course to avoid contact` : 'Near-collision (no room to keep clear)',
    ctx: ps.flipT != null && race.t - ps.flipT < 10 ? `Right of way last changed ${(race.t - ps.flipT).toFixed(1)}s before this (race time). Rule 15 protection lasts ${grace15(race, f.rule === '15' ? f.other : f.fault).toFixed(1)}s for the boat that must keep clear.` : ''
  };
  race.incidents.push(inc);
  if (race.rules === 'umpire') {
    inc.status = 'umpire'; penalize(race, f.fault, 2, f.rule);
    event(race, `${f.fault.name}: penalty — Rule ${f.rule} (${TITLES[f.rule]})`, 'foul', [f.fault.id, f.other.id]);
  } else selfPolice(race, inc, f.fault, f.other);
  return inc;
}
// ---------- protests (self-policed racing) ----------
const human = b => b.isPlayer && !b.ai;
// How often a bot reads an incident the same way the jury would.
// ---------- hails from the player ----------
// What can the player usefully hail right now? Right of way with a boat closing on her ("Starboard!", "Up!"),
// or mark-room she is owed ("Room!"). Returns the most urgent, or null.
function hailOption(race, me) {
  if (me.finished || me.pen) return null;
  // Rule 20 first: someone has hailed us for room to tack, or we need to hail.
  for (const ps of Object.values(race.pairs)) { const r = ps.r20;
    if (r && r.hailed === me.id && !r.reply) return { kind: 'youtack', o: race.boats[r.hailer], sc: 0, label: 'You tack!' }; }
  if (r20Need(race, me)) { const o = r20Blocker(race, me); if (o) return { kind: 'r2t', o, sc: 0, label: 'Room to tack!' }; }
  let best = null;
  for (const o of race.boats) {
    if (o === me || o.finished || hyp(o, me) > 22) continue;
    const ps = pairOf(race, me, o);
    if (ps.mr && !ps.mr.none && ps.mr.ent === me.id && hyp(o, me) < 12) {
      const sc = hyp(o, me); if (!best || sc < best.sc) best = { kind: 'room', o, sc, label: 'Room!' };
      continue;
    }
    if (ps.r19 && ps.r19.ent && ps.r19.inside === me.id && hyp(o, me) < 10 && shoreGap(race, me.x, me.y) < 2 * L) {
      const sc = hyp(o, me); if (!best || sc < best.sc) best = { kind: 'room19', o, sc, label: 'Room!' };
      continue;
    }
    const row = baseRow(me, o, ps); if (row.kc !== o || !(row.rule === '10' || row.rule === '11')) continue;
    const m = predictMin(me, me.h, me.v, o, 6, 0.25); if (m > 1.2) continue;
    const sc = hyp(o, me) * 0.5 + m; if (!best || sc < best.sc) best = { kind: row.rule === '10' ? 'starboard' : 'up', o, sc, label: row.rule === '10' ? 'Starboard!' : 'Up! Up!' };
  }
  return best;
}
function playerHail(race, me, opt) {
  if (opt.kind === 'r2t') { hailRoomToTack(race, me, opt.o); return { reply: null }; }
  if (opt.kind === 'youtack') { replyRoomToTack(race, me, 'youtack'); return { reply: null }; }
  const o = opt.o, t = race.t;
  (race.hails = race.hails || []).push({ t, from: me.id, to: o.id, kind: opt.kind, text: opt.label });
  let reply = null, heard = true;
  if (o.ai) {
    if (opt.kind === 'room19') reply = race.rnd() < judgement(o) ? `${o.name}: "Room, OK."` : (heard = false, `${o.name}: "You pushed in, no room!"`);
    else if (opt.kind === 'room') {
      // Most bots accept the call; some disagree and leave you to argue it in the protest room.
      if (race.rnd() > judgement(o) + 0.12) { heard = false; reply = `${o.name}: "No room, you weren't overlapped in time!"`; }
      else reply = `${o.name}: "Room, OK."`;
    } else if (race.rnd() < 0.4) reply = `${o.name}: "Hold your course!"`;
    if (heard) o.ai.heard = { from: me.id, until: t + 5 };
  }
  race.events.push({ t, kind: 'phail', ids: [me.id, o.id], text: opt.label, reply });
  return { reply };
}
function judgement(b) { return b.pro ? 1 : 0.7 + 0.28 * clamp(b.skill, 0, 1); }
function believes(race, b) { return race.rnd() < judgement(b); }
function selfPolice(race, inc, F, O) {
  inc.status = 'none'; inc.protestor = null;
  if (!human(F)) {
    if (believes(race, F)) { takeTurns(race, inc, F); return; }
    if (human(O)) { inc.status = 'open'; event(race, `${F.name} doesn't think that was her foul. Tap PROTEST to take it to the hearing.`, 'reply', [O.id, F.id]); return; }
    if (believes(race, O)) { hail(race, inc, O); event(race, `${O.name}: “Protest!” — ${F.name} refuses to take turns. Hearing after the race.`, 'info', [O.id, F.id]); }
    return;
  }
  // The human is at fault (as the jury would see it): the bot decides whether to protest.
  if (believes(race, O)) {
    hail(race, inc, O);
    event(race, `${O.name}: “Protest!” (rule ${inc.rule}). Take your penalty now, or defend it at the hearing.`, 'hail', [F.id, O.id]);
  }
}
function hail(race, inc, by) { inc.status = 'hail'; inc.protestor = by.id; inc.hailT = race.t; }
function takeTurns(race, inc, F) {
  inc.status = 'turns'; penalize(race, F, 2, inc.rule);
  event(race, `${F.name} takes a two-turns penalty (rule ${inc.rule})`, 'reply', [F.id, inc.other === F.id ? inc.fault : inc.other]);
}
const ACCEPT_WINDOW = 12;   // real seconds a human has to take their turns after being protested
function openHailAgainst(race, b) {
  const win = ACCEPT_WINDOW * (race.timeScale || 1);
  for (let i = race.incidents.length - 1; i >= 0; i--) {
    const x = race.incidents[i];
    if (x.status === 'hail' && x.fault === b.id && x.protestor !== b.id && race.t - x.hailT < win) return x;
  }
  return null;
}
function acceptPenalty(race, b) {
  const x = openHailAgainst(race, b); if (!x) return false;
  takeTurns(race, x, b); return true;
}
// Look back over the last 15 s for a close encounter between b and o, and judge it as a jury would.
function judgeEncounter(race, b, o) {
  const ps = pairOf(race, b, o), log = (ps.log || []).filter(e => race.t - e.t < 15);
  if (!log.length) return null;
  const closest = log.reduce((m, e) => e.d < m.d ? e : m, log[0]);
  if (closest.d > 3) return null;
  // Did one boat have to change course to avoid the other? Try each boat holding the course she had at several
  // moments before the closest point; if holding it would have meant contact, and she did turn, the other boat failed to keep clear.
  for (const [R, K] of [[b, o], [o, b]]) {
    for (const back of [1.2, 2, 3, 4, 5, 6]) {
      const tb = closest.t - back, be = log.filter(e => e.t <= tb).pop(); if (!be || be.kc !== K.id) continue;   // R had right of way then
      const r = histAt(R, tb); if (!r) continue;
      const e = r.e, d = dirv(e.h); let min = 1e9, maxTurn = 0;
      for (const k of K.hist) { if (k.t < e.t || k.t > closest.t + 1.5) continue; const s2 = k.t - e.t;
        const g = hullDist(e.x + d.x * e.v * s2, e.y + d.y * e.v * s2, e.h, k.x, k.y, k.h).d; if (g < min) min = g; }
      for (const q of R.hist) if (q.t >= e.t && q.t <= closest.t + 0.5) maxTurn = Math.max(maxTurn, Math.abs(norm(q.h - e.h)));
      if (min < BUBBLE && maxTurn > 12) return { t: closest.t, fault: K, other: R, rule: be.rule, x: (b.x + o.x) / 2, y: (b.y + o.y) / 2,
        text: `${K.name} failed to keep clear: ${R.name} had right of way (rule ${be.rule}) and had to change course to avoid contact.` };
    }
  }
  return { t: closest.t, fault: null, other: o, rule: null, x: (b.x + o.x) / 2, y: (b.y + o.y) / 2, text: `No rule broken: the boats came within ${closest.d.toFixed(1)} m but neither had to change course to avoid the other.` };
}
function playerProtest(race, b) {
  if (race.rules !== 'protest' || b.finished) return { ok: false, msg: 'Protests are off (umpired racing).' };
  // 1) an incident already logged with this boat in the last 20 s that nobody has taken turns for
  for (let i = race.incidents.length - 1; i >= 0; i--) {
    const x = race.incidents[i]; if (race.t - x.t > 20) break;
    if (x.other == null || (x.fault !== b.id && x.other !== b.id)) continue;
    const O = race.boats[x.fault === b.id ? x.other : x.fault];
    if (x.status === 'turns' || x.status === 'umpire') return { ok: false, msg: x.fault === b.id ? 'You already took a penalty for that incident.' : `${O.name} already took a penalty for that incident.` };
    if (x.protestor === b.id) return { ok: false, msg: `You've already protested ${O.name}. It goes to the hearing.` };
    if (x.status === 'hail' && x.protestor === O.id) return { ok: false, msg: `${O.name} has already protested you over that. It'll be heard after the race, and the jury decides either way.` };
    hail(race, x, b);
    if (x.fault === O.id && believes(race, O)) { takeTurns(race, x, O); return { ok: true, msg: `${O.name} accepts and takes a two-turns penalty.` }; }
    return { ok: true, msg: `${O.name} rejects your protest. It goes to the hearing after the race.` };
  }
  // 2) otherwise, the closest encounter with any boat in the last 15 s
  let best = null;
  for (const o of race.boats) { if (o === b) continue; const j = judgeEncounter(race, b, o); if (j && (!best || j.t > best.t)) best = j; }
  if (!best) return { ok: false, msg: 'No close encounter in the last 15 seconds to protest.' };
  const O = best.other === b ? best.fault : best.other;
  const inc = { t: best.t, rule: best.rule || '—', title: best.rule ? TITLES[best.rule] : 'No rule broken', text: best.text, fault: best.fault ? best.fault.id : null,
    other: best.fault ? best.other.id : O.id, kind: 'protest', x: best.x, y: best.y, how: `${b.name} protested ${O.name}`, ctx: '' };
  race.incidents.push(inc); hail(race, inc, b);
  if (best.fault === O && believes(race, O)) { takeTurns(race, inc, O); return { ok: true, msg: `${O.name} accepts and takes a two-turns penalty.` }; }
  return { ok: true, msg: `${O.name} rejects your protest. It goes to the hearing after the race.` };
}
// Hearings: once both parties have finished, the jury (the engine's ruling) decides. Rule 64: whichever boat
// broke the rule is penalised, protestor included, unless she already took her penalty.
function hearings(race) {
  for (const x of race.incidents) {
    if (x.status !== 'hail' || x.verdict) continue;
    const ids = [x.fault, x.other, x.protestor].filter(v => v != null), parties = ids.map(i => race.boats[i]);
    if (!race.over && !parties.every(p => p.finished)) continue;
    const pro = race.boats[x.protestor], other = race.boats[x.protestor === x.fault ? x.other : (x.fault != null ? x.fault : x.other)];
    // The jury (jury.js, when loaded) re-examines the recorded frames; otherwise the on-water call stands.
    let fault = x.fault, rule = x.rule, why = x.text;
    if (race.judge) { try { x.hearing = race.judge(race, x); const v = x.hearing.verdict; fault = v.fault; rule = v.rule; why = v.text; } catch (e) { x.hearing = null; } }
    applyVerdict(race, x, fault, rule, why);
    event(race, `Hearing: ${x.verdict.text}`, 'hearing', ids);
  }
}
function applyVerdict(race, x, fault, rule, why) {
  const pro = race.boats[x.protestor], other = race.boats[x.protestor === x.fault ? x.other : (x.fault != null ? x.fault : x.other)];
  if (fault == null) { x.verdict = { result: 'dismissed', text: `${pro.name} v ${other.name}: protest dismissed. ${why}` }; return; }
  const F = race.boats[fault];
  F.dsq = true; F.dsqReason = `rule ${rule}`; (F.dsqBy = F.dsqBy || []).push(x);
  x.verdict = { result: F === pro ? 'protestor' : 'upheld', rule, fault, text: F === pro
    ? `${pro.name} v ${other.name}: ${pro.name} broke rule ${rule} and ${pro.isPlayer ? 'are' : 'is'} disqualified (rule 64: the protestor can be penalised too).`
    : `${pro.name} v ${other.name}: protest upheld. ${F.name} broke rule ${rule}, didn't take a penalty, and ${F.isPlayer ? 'are' : 'is'} disqualified.` };
}
// A successful argument at the hearing replaces the decision: undo the old disqualification, apply the new one.
function reverseVerdict(race, x, h) {
  const old = x.verdict && x.verdict.fault;
  if (old != null) { const b = race.boats[old]; b.dsqBy = (b.dsqBy || []).filter(q => q !== x);
    if (!b.dsqBy.length) { b.dsq = !!b.dsqOwn; b.dsqReason = null; } else b.dsqReason = `rule ${b.dsqBy[b.dsqBy.length - 1].verdict.rule}`; }
  x.hearing = h; applyVerdict(race, x, h.verdict.fault, h.verdict.rule, h.verdict.text);
  event(race, `Hearing reopened: ${x.verdict.text}`, 'hearing', [x.fault, x.other, x.protestor].filter(v => v != null));
}
// Rule 43.1(b): would X have been hit if she had held the course she was on before her manoeuvre (from tBefore)?
function compelled(X, O, tManoeuvre) {
  const r = histAt(X, tManoeuvre - 1.5); if (!r) return false;
  const e = r.e, d = dirv(e.h); let min = 1e9;
  for (const o of O.hist) { if (o.t < e.t) continue; const s = o.t - e.t;
    const g = hullDist(e.x + d.x * e.v * s, e.y + d.y * e.v * s, e.h, o.x, o.y, o.h).d; if (g < min) min = g; }
  return min < BUBBLE;
}
function othCaused(race, acq, oth, t) {
  if (t - acq.tackChangeT < 2.5 || t - acq.tackDoneT < 2.5 || t - acq.penDoneT < 2.5) return false; // I tacked/gybed: my doing
  if (t - oth.tackChangeT < 2.5 || t - oth.tackDoneT < 2.5) return true;      // she tacked or gybed
  const r = histAt(oth, t - 1.5); if (!r) return false;
  const e = r.e, s = t - e.t, d = dirv(e.h), W = acq.W != null ? acq.W : race.W;
  if (Math.abs(norm(oth.h - e.h)) < 8) return false;                         // she didn't really change course
  const ghost = { id: oth.id, x: e.x + d.x * e.v * s, y: e.y + d.y * e.v * s, h: e.h, v: e.v, tack: norm(e.h - W) < 0 ? 'S' : 'P', tacking: false, pen: oth.pen, returning: oth.returning };
  return baseRow(acq, ghost).kc === acq;                                       // without her course change I'd still be keeping clear
}
function updatePair(race, A, B, ps, dist) {
  const t = race.t;
  if (!(A.tacking && B.tacking)) ps.tb = null;
  const base = baseRow(A, B, ps);
  if (ps.kc !== null && base.kc.id !== ps.kc && dist < 4 * L) {
    // A rapid flip is only geometric flicker if neither boat has just tacked, finished tacking or finished a penalty.
    const fresh = b => t - b.tackChangeT < 1.2 || t - b.tackDoneT < 1.2 || t - b.penDoneT < 1.2;
    const flap = t - (ps.flipT || -1e9) < 1.0 && !fresh(A) && !fresh(B); ps.flipT = t; ps.flipBy = ps.kc;
    const acq = ps.kc === A.id ? A : B, oth = acq === A ? B : A;
    if (!flap) {
    // Rule 15 exception: no protection is owed if right of way was acquired because of the other boat's actions.
    // Test it directly: had the other boat held her course and speed from 1.5 s ago, would the change still have happened?
    ps.acq = othCaused(race, acq, oth, t) ? null : { by: acq.id, t };
    }
  }
  ps.kc = base.kc.id;
  const same = A.tack === B.tack && !A.tacking && !B.tacking;
  const aAst = clearAstern(A, B), bAst = clearAstern(B, A), ov = !aAst && !bAst;
  if (same && ov && !ps.ov && ps.astern !== null && t > 0 && dist < 2 * L + 1.5) {
    const was = ps.astern === A.id ? A : B, oth = was === A ? B : A;
    if (!windwardOf(was, oth)) ps.r17 = was.id;
  }
  if (!same || !ov) ps.r17 = null;
  const prevOv = ps.ov, prevAst = ps.astern;
  ps.ov = ov; ps.astern = aAst ? A.id : bAst ? B.id : null;
  // Rule 19: overlapped boats passing a shore. The inside boat is owed room between the outside boat and the shore,
  // unless she pushed in from clear astern when there wasn't room for her (19.2(c)). Rule 20 covers boats sailing at it.
  const o19 = same && ov && t > -30 ? obstruct19(race, A, B) : null;
  if (o19 && !r20Need(race, A) && !r20Need(race, B)) {
    const I = o19.I, O = o19.O;
    if (!ps.r19 || ps.r19.inside !== I.id) {
      const pushedIn = !prevOv && prevAst === I.id && shoreGap(race, O.x, O.y, o19.land) < ROOM19;
      ps.r19 = { inside: I.id, outside: O.id, ent: !pushedIn, t };
    }
  } else ps.r19 = null;
  // mark-room
  const mA = nextMark(race, A), mB = nextMark(race, B);
  if (ps.mr) {
    const E = ps.mr.ent === A.id ? A : ps.mr.ent === B.id ? B : null, m = ps.mr.mark;
    if (E && hyp(E, m) < ZONE) ps.mr.entIn = true;
    const htw = (A.tacking && A.tackChangeT >= ps.mr.t) || (B.tacking && B.tackChangeT >= ps.mr.t);
    if (htw || (E && ps.mr.entIn && hyp(E, m) > ZONE + 0.5)) ps.mr = Object.assign({}, ps.mr, { none: true, ended: true });
    if ((E && nextMark(race, E) !== m) || (hyp(A, m) > ZONE * 2.2 && hyp(B, m) > ZONE * 2.2) || mA !== m && mB !== m) ps.mr = null;
  }
  if (mA && mA === mB) {
    const inZ = hyp(A, mA) < ZONE || hyp(B, mA) < ZONE;
    if (!ps.mr && inZ && !ps.zonePrev) {
      if (mA.beat && (A.tack !== B.tack || A.tacking || B.tacking)) ps.mr = { mark: mA, none: true, t };
      else if (ov) { const inside = (mA.sense < 0 ? !onPortOf(B, A) : onPortOf(B, A)) ? B : A; ps.mr = { mark: mA, ent: inside.id, why: 'overlap', t }; }
      else { const ahead = aAst ? B : A; ps.mr = { mark: mA, ent: ahead.id, why: 'ahead', t }; }
    }
    ps.zonePrev = inZ;
  } else ps.zonePrev = false;
}
function rules(race) {
  const bs = race.boats, t = race.t;
  for (const b of bs) {
    const W = nextMark(race, b);
    if (W && W.beat && W.sense > 0 && !b.finished) {   // rule 18.3 is for a windward mark left to port
      const d = hyp(b, W);
      if (d < ZONE) { if (!b.zone) b.zone = { stb: b.tack === 'S' && !b.tacking, tacked: false }; }
      else if (d > ZONE + 3) b.zone = null;
    } else b.zone = null;
  }
  for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
    const A = bs[i], B = bs[j]; if (A.finished || B.finished || (A.maxi && !A.started) || (B.maxi && !B.started)) continue;   // a big boat waiting for her gun is out of it
    const ps = pairOf(race, A, B), dist = hyp(A, B);
    if (ps.lock && dist > 2.5 * L) ps.lock = false;
    if (dist > 40) { ps.kc = null; ps.ov = false; ps.astern = null; ps.r17 = null; ps.zonePrev = false; continue; }
    updatePair(race, A, B, ps, dist);
    if ((human(A) || human(B)) && dist < 10 && t - (ps.logT || -1e9) >= 0.1) {
      ps.logT = t; const hd0 = hullDist(A.x, A.y, A.h, B.x, B.y, B.h).d, f0 = baseRow(A, B, ps);
      (ps.log = ps.log || []).push({ t, d: hd0, kc: f0.kc.id, rule: f0.rule, rh: { [A.id]: A.h, [B.id]: B.h } });
      while (ps.log.length && t - ps.log[0].t > 16) ps.log.shift();
    }
    if (dist < 8 && t > ps.cool && !ps.lock) {
      const hd = hullDist(A.x, A.y, A.h, B.x, B.y, B.h);
      if (hd.d < BUBBLE) triggerFoul(race, A, B, hd.d < 0.03 ? 'contact' : 'close');
    }
  }
}

// ---------- motion ----------
function shadowFactor(race, b, W) { return shadowAt(race, b.x, b.y, b, W); }
function shadowAt(race, X, Y, b, W) {
  let f = 1; const wt = dirv(W + 180);
  for (const o of race.boats) {
    if (o === b || o.finished) continue;
    const rx = X - o.x, ry = Y - o.y; if (rx * rx + ry * ry > 900) continue;
    const ow = dirv((o.W != null ? o.W : W) + 180), ot = (o.tws || 12) * KN;
    const od = dirv(o.h); let ax = ow.x * ot - od.x * o.v, ay = ow.y * ot - od.y * o.v; const al = Math.hypot(ax, ay) || 1; ax /= al; ay /= al;
    const along = rx * ax + ry * ay; if (along <= 0.5 || along > 7 * L) continue;
    const lat = Math.abs(rx * ay - ry * ax), w = 1.0 + along * 0.22; if (lat > w) continue;
    f *= 1 - 0.2 * (1 - along / (7 * L)) * (1 - lat / w);
  }
  return f;
}
// Rule 44.2: the required number of turns in the same direction, each including one tack and one gybe.
// The penalty is complete at the final tack or gybe. The auto-turn picks the direction that makes the final
// crossing closest to where the boat started (bear away first, which tested fastest at every angle), then
// settles back onto the angle the boat was sailing before, on the same tack.
// Quickest penalty: try each way of turning (bear away first / head up first) and each way of coming out
// (back on the old angle, or on the best VMG angle for this leg), simulate the boat alone for 35 s, and keep
// whichever leaves it furthest up (or down) the course. You always come out on your original tack: an even
// number of tacks and gybes guarantees that.
function planPenalty(race, b, fixedDir) {
  const W = b.W, twa = norm(b.h - W), s = twa >= 0 ? 1 : -1, up = Math.abs(twa) < 90;
  const downLeg = b.started && legKind(race, b) !== 'beat', u = dirv(downLeg ? W + 180 : W);
  const exits = [up ? s * Math.max(Math.abs(twa), CH) : twa, s * (downLeg ? DN : CH)];
  const dirs = fixedDir ? [fixedDir] : [s, -s], H = 35, dt = 0.05;
  let best = null;
  for (const dir of dirs) for (const ex of exits) {
    const c = Object.assign({}, b, { ctl: { mode: 'twa', twa: b.twa, hdg: b.h, steer: 0, man: null }, penalties: b.penalties.slice(0, 1).map(q => Object.assign({}, q)),
      zone: null, hist: [], ai: null, isPlayer: false, finished: false, ease: 0 });
    const prog = b.pen ? { tacks: b.pen.tacks, gybes: b.pen.gybes } : { tacks: 0, gybes: 0 };
    c.pen = Object.assign({ auto: true, turns: b.penalties[0].turns, rule: b.penalties[0].rule, dir, twa0: ex, rot: 0, last: race.t }, prog);
    const mini = { t: race.t, boats: [c], events: [], puffs: [], wind: race.wind };
    for (let k = 0; k < H / dt; k++) { mini.t += dt; moveBoat(mini, c, dt, W); }
    const score = (c.x - b.x) * u.x + (c.y - b.y) * u.y - (c.pen ? 1e6 : 0);
    if (!best || score > best.score) best = { dir, ex, score };
  }
  return best;
}
function startPenalty(race, b) {
  if ((b.pen && b.pen.auto) || !b.penalties.length || b.finished) return false;
  if (b.kite && !b.kiteMove) { b.kiteMove = 'down'; b.kiteT = race.t; }
  const plan = planPenalty(race, b, b.pen ? b.pen.dir : null);
  if (b.pen) { b.pen.auto = true; b.pen.twa0 = plan.ex; }   // finish a penalty the player started by hand, same direction
  else b.pen = { auto: true, turns: b.penalties[0].turns, rule: b.penalties[0].rule, tacks: 0, gybes: 0, dir: plan.dir, twa0: plan.ex, rot: 0, last: race.t };
  b.ctl.man = null; b.ctl.steer = 0; return true;
}
function completePenalty(race, b) {
  const done = b.pen, c = b.ctl; b.pen = null; b.penalties.shift(); b.served++; b.penDoneT = race.t;
  b.penSince = b.penalties.length ? race.t : null;
  if (done.auto) { c.man = null; c.mode = 'twa'; c.twa = done.twa0; c.hdg = b.W + done.twa0; }
  event(race, `${b.name} completed a ${done.turns === 2 ? 'two-turns' : 'one-turn'} penalty`, 'info', [b.id]);
}
function penaltyCrossing(race, b, isTack, rotDir) {
  if (b.finished || !b.penalties.length) return;
  let p = b.pen;
  if (!p) {
    if (!(b.isPlayer && !b.ai)) return;            // a human can do the turns by hand; bots use the auto-turn
    p = b.pen = { auto: false, turns: b.penalties[0].turns, rule: b.penalties[0].rule, tacks: 0, gybes: 0, dir: rotDir, twa0: null, rot: 0, last: race.t };
  } else if (!p.auto && rotDir !== p.dir) {      // turned the other way: start counting again from here
    Object.assign(p, { tacks: 0, gybes: 0, dir: rotDir });
  }
  if (isTack) p.tacks++; else p.gybes++;
  p.last = race.t;
  if (p.tacks >= p.turns && p.gybes >= p.turns) completePenalty(race, b);
}
function tackOrGybe(race, b) {
  if ((b.pen && b.pen.auto) || b.finished && !b.isPlayer) return;
  const twa = norm(b.h - b.W), s = twa >= 0 ? 1 : -1;
  if (Math.abs(twa) < 90) b.ctl.man = { targetTwa: -s * Math.max(Math.abs(twa), CH), dir: -s };
  else b.ctl.man = { targetTwa: -twa, dir: s };
}
function moveBoat(race, b, dt, W) {
  const prevH = b.h, c = b.ctl;
  const rate = TURN * clamp(0.6 + b.v / 2.6, 0.6, 1);
  if (b.pen && !b.pen.auto && race.t - b.pen.last > 15) b.pen = null;  // a hand-steered penalty must be made promptly
  if (b.pen && b.pen.auto) {
    let pr = PENRATE * clamp(0.6 + b.v / 3, 0.6, 1) * dt;
    if (race.boats && race.boats.length > 1 && race.t - (b.pen.chk || -1e9) > 0.25) {
      b.pen.chk = race.t; b.pen.hold = false;
      for (const o of race.boats) { if (o === b || o.finished || hyp(o, b) > 14) continue;
        if (predictMin(b, b.h + b.pen.dir * 25, Math.max(0.8, b.v), o, 1.5, 0.25) < 1.2) { b.pen.hold = true; break; } }
    }
    // Wait for traffic, but not forever: two boats both waiting for each other would sail off the course together.
    if (b.pen.hold && race.t < (b.pen.force || -1e9)) b.pen.hold = false;
    if (b.pen.hold) { b.pen.held = (b.pen.held || 0) + dt; if (b.pen.held > 3) { b.pen.force = race.t + 4; b.pen.held = 0; } pr = 0; }
    else b.pen.held = 0;
    b.h += b.pen.dir * pr; b.pen.rot += pr;
  } else if (c.man) {
    const cur = norm(b.h - W), want = c.man.targetTwa;
    const rem = c.man.dir > 0 ? n360(want - cur) : n360(cur - want), st = rate * dt;
    if (rem <= st || rem > 300) { b.h = W + want; c.mode = 'twa'; c.twa = want; c.hdg = b.h; c.man = null; }
    else b.h += c.man.dir * st;
  } else if (c.steer) {
    b.h += c.steer * rate * 0.7 * dt; c.twa = norm(b.h - W); c.hdg = b.h;
  } else {
    const tgt = c.mode === 'twa' ? W + c.twa : c.hdg, d = norm(tgt - b.h), s = Math.min(Math.abs(d), rate * dt);
    b.h += Math.sign(d) * s;
  }
  b.h = n360(b.h);
  const turned = Math.abs(norm(b.h - prevH)) / dt; b.turnRate = turned; b.turnRateS = norm(b.h - prevH) / dt;
  const twa = norm(b.h - W), p = b.prevTwa;
  if (twa !== 0 && Math.sign(twa) !== Math.sign(p) && Math.abs(twa) > 90 && (b.kite || b.kiteMove)) b.v *= 0.9;
  if (twa !== 0 && Math.sign(twa) !== Math.sign(p)) {
    if (Math.abs(twa) < 90 && Math.abs(p) < 90) { b.tacking = true; if (b.zone) { b.zone.tacked = true; b.zone.stb = false; } }
    else b.tacking = false;
    b.tackChangeT = race.t; b.tack = twa < 0 ? 'S' : 'P';
    penaltyCrossing(race, b, Math.abs(twa) < 90 && Math.abs(p) < 90, Math.sign(norm(b.h - prevH)) || 1);
  }
  if (b.tacking && (Math.abs(twa) >= CH - 3 || Math.abs(twa) > 90 || (race.t - b.tackChangeT > 3 && Math.abs(twa) > 25))) { b.tacking = false; b.tackDoneT = race.t; }
  b.prevTwa = twa; b.twa = twa;
  if (b.pen && b.pen.auto && b.pen.rot > 1000) completePenalty(race, b);   // safety net
  b.shadow = b.finished ? 1 : shadowFactor(race, b, W);
  kiteTick(race, b);
  const tgt = polarAt(twa, b.tws) * b.speedF * b.shadow * (1 - 0.88 * (b.ease || 0)) * (b.finished && !b.isPlayer ? 0.6 : 1) * kiteFactor(b, twa, race.t);
  if (c.back && Math.abs(twa) < 50 && !b.pen) {
    // Sails pushed out against the wind: the boat stops, then gathers sternway.
    b.v += (-0.6 - b.v) * Math.min(1, dt / (b.v > 0 ? 1.6 : 2.6));
  } else {
    b.v += (tgt - b.v) * Math.min(1, dt / (tgt > b.v ? 4.0 : (Math.abs(twa) < 32 ? 3.6 : 2.4)));
    if (b.v < 0) b.v = Math.min(0, b.v + 0.8 * dt);
  }
  b.v -= b.v * 0.16 * (turned / TURN) * dt;
  b.backing = b.v < -0.05;
  const d = dirv(b.h), cc = currentAt(race, race.t, b.x, b.y); b.px = b.x; b.py = b.y; b.x += (d.x * b.v + cc.x) * dt; b.y += (d.y * b.v + cc.y) * dt;
}
function physics(race, dt) {
  const bs = race.boats, c = race.course, t = race.t;
  for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
    const A = bs[i], B = bs[j]; if (A.finished || B.finished) continue;
    if (Math.abs(A.x - B.x) > 6 || Math.abs(A.y - B.y) > 6) continue;
    const hd = hullDist(A.x, A.y, A.h, B.x, B.y, B.h);
    if (hd.d < 0) {
      const l = hd.cd || 1e-6, nx = hd.nx / l, ny = hd.ny / l, push = -hd.d / 2 + 0.01;
      A.x += nx * push; A.y += ny * push; B.x -= nx * push; B.y -= ny * push;
      A.v *= 1 - 1.5 * dt; B.v *= 1 - 1.5 * dt;
    }
  }
  const marks = [...c.marks, c.pin, c.cb];
  for (const b of bs) {
    if (b.finished) continue;
    const cap = capsule(b.x, b.y, b.h);
    for (const m of marks) {
      if (b.markCool[m.id] && hyp(m, b) > 7) b.markCool[m.id] = false;
      if (Math.abs(m.x - b.x) > 8 || Math.abs(m.y - b.y) > 8) continue;
      const ps = pointSeg(m.x, m.y, cap[0], cap[1], cap[2], cap[3]), gap = ps.d - R - m.r;
      if (gap < 0) {
        const l = ps.d || 1e-6; b.x += (ps.cx - m.x) / l * (-gap + 0.01); b.y += (ps.cy - m.y) / l * (-gap + 0.01); b.v *= 1 - 2 * dt;
        if (!b.markCool[m.id] && legMark(b, m, c)) {
          b.markCool[m.id] = true; penalize(race, b, 1, '31');
          race.incidents.push({ t, rule: '31', title: TITLES['31'], text: TX['31'](b, m), fault: b.id, other: null, kind: 'mark', x: m.x, y: m.y, how: 'Contact with a mark', status: 'turns' });
          event(race, `${b.name}: penalty — Rule 31 (${TITLES['31']})`, 'foul', [b.id]);
        }
      }
    }
  }
  for (const ld of landsOf(c)) for (const b of bs) {   // land: you can't sail through it, and running aground stops you dead
    if (b.finished || !nearBox(ld, b.x, b.y, L)) continue;
    let worst = null; for (const p of hullPts(b)) { const q = landNear(ld, p.x, p.y); if (q.d < 0 && (!worst || q.d < worst.d)) worst = Object.assign(q, { px: p.x, py: p.y }); }
    if (worst) {
      const dx = worst.qx - worst.px, dy = worst.qy - worst.py, l = Math.hypot(dx, dy) || 1, k = (l + 0.01) / l;
      b.x += dx * k; b.y += dy * k; b.v *= 1 - 3 * dt;
      if (t - (b.agroundT || -1e9) > 6) { b.agroundT = t; event(race, `${b.name} ran aground`, 'info', [b.id]); }
    }
  }
}
// Land is a list of polygons ([x, y] points). A course can define them directly (c.lands), or have one straight
// shore (c.shore: { side, x }) or shores as polylines of [y, x] points (c.shores), which become polygons here.
const FAR = 3000;
function landsOf(c) {
  if (c._lands && c._landsFor === c.shore) return c._lands;
  const out = (c.lands || []).slice();
  for (const sh of shoresOf(c)) {
    if (!sh.pts) out.push({ name: 'Shore', straight: true, src: sh, poly: [[sh.x, -FAR], [sh.x, FAR], [sh.x + sh.side * FAR, FAR], [sh.x + sh.side * FAR, -FAR]] });
    else { const p = sh.pts.map(([y, x]) => [x, y]), a = p[0], z = p[p.length - 1];
      out.push({ name: sh.name, src: sh, spectators: sh.spectators, bank: sh.bank, heads: sh.head ? [{ name: sh.head, x: z[0], y: z[1] }] : null, edge: p, poly: [...p, [z[0] + sh.side * FAR, z[1]], [a[0] + sh.side * FAR, a[1]]] }); }
  }
  for (const ld of out) if (!ld.box) { const xs = ld.poly.map(q => q[0]), ys = ld.poly.map(q => q[1]); ld.box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; ld.edge = ld.edge || ld.poly.concat([ld.poly[0]]); }
  c._lands = out; c._landsFor = c.shore; return out;
}
function nearBox(ld, x, y, m) { const b = ld.box; return x > b[0] - m && x < b[2] + m && y > b[1] - m && y < b[3] + m; }
// Nearest point of a land's coastline to (x, y): signed distance (negative on land), the point, and the coast's
// direction there (a bearing).
function landNear(ld, x, y) {
  const P = ld.poly, n = P.length; let best = 1e18, qx = 0, qy = 0, tb = 0, inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [x1, y1] = P[j], [x2, y2] = P[i];
    if ((y2 > y) !== (y1 > y) && x < (x1 - x2) * (y - y2) / (y1 - y2) + x2) inside = !inside;
    const ex = x2 - x1, ey = y2 - y1, l2 = ex * ex + ey * ey || 1, u = clamp(((x - x1) * ex + (y - y1) * ey) / l2, 0, 1), px = x1 + ex * u, py = y1 + ey * u, d2 = (x - px) * (x - px) + (y - py) * (y - py);
    if (d2 < best) { best = d2; qx = px; qy = py; tb = bearing(ex, ey); }
  }
  const d = Math.sqrt(best); return { d: inside ? -d : d, qx, qy, tb };
}
// How far along a heading before hitting land (up to max).
function rayLand(race, x, y, d, max) {
  let best = max;
  for (const ld of landsOf(race.course)) {
    if (!nearBox(ld, x, y, max)) continue;
    const P = ld.poly, n = P.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [x1, y1] = P[j], [x2, y2] = P[i], ex = x2 - x1, ey = y2 - y1, den = d.x * ey - d.y * ex; if (Math.abs(den) < 1e-9) continue;
      const tt = ((x1 - x) * ey - (y1 - y) * ex) / den, u = ((x1 - x) * d.y - (y1 - y) * d.x) / den;
      if (tt >= 0 && u >= 0 && u <= 1 && tt < best) best = tt;
    }
  }
  return best;
}
// Shores: a course has either one straight shore ({ side, x }) or a list of shores, each a polyline of [y, x]
// points with water on the -side of it. side -1: the shore is on the left (land at smaller x).
function shoresOf(c) { return c.shores || (c.shore ? [c.shore] : []); }
function shoreXAt(sh, y) {
  if (!sh.pts) return sh.x;
  const p = sh.pts; if (y < p[0][0] || y > p[p.length - 1][0]) return null;
  for (let i = 1; i < p.length; i++) if (y <= p[i][0]) { const f = (y - p[i - 1][0]) / ((p[i][0] - p[i - 1][0]) || 1); return p[i - 1][1] + (p[i][1] - p[i - 1][1]) * f; }
  return p[p.length - 1][1];
}
// Distance from (x, y) to the nearest land (negative on land), or to one particular land.
function shoreGap(race, x, y, only) {
  let g = 1e9; for (const ld of landsOf(race.course)) { if (only && ld !== only) continue; if (!nearBox(ld, x, y, Math.min(g, 60))) continue; g = Math.min(g, landNear(ld, x, y == null ? 0 : y).d); }
  return g;
}
// ---------- rule 20: room to tack at an obstruction ----------
// A close-hauled boat that must tack soon to avoid the shore, but can't because a boat on the same tack is in the
// way, may hail "Room to tack!". The hailed boat must either tack as soon as possible, or reply "You tack" and then
// give the hailer room to tack and keep clear of her. Once answered, the hailer must tack as soon as possible.
function r20Need(race, b) {   // close-hauled, heading for the shore, and soon out of water
  if (b.tacking || Math.abs(b.twa) > CH + 6 || !b.started && race.t >= 0) return false;
  const d = dirv(b.h), reach = 5 + Math.max(1, b.v) * 7;
  return rayLand(race, b.x, b.y, d, reach) < reach;
}
function r20Blocker(race, b) {
  const newH = b.W - Math.sign(b.twa) * CH;
  let best = null, bd = 1e9;
  for (const o of race.boats) {
    if (o === b || o.finished || o.tack !== b.tack || o.tacking || hyp(o, b) > 14) continue;
    if (predictMin(b, newH, Math.max(1, b.v * 0.7), o, 5, 0.25) > 1.5) continue;
    const d = hyp(o, b); if (d < bd) { bd = d; best = o; }
  }
  return best;
}
function hailRoomToTack(race, H, D) {
  const ps = pairOf(race, H, D); if (ps.r20 && race.t - ps.r20.t < 12) return false;
  ps.r20 = { hailer: H.id, hailed: D.id, t: race.t, reply: null, replyT: null, delay: D.ai ? (D.skill > 0.8 ? 0.6 : 1 + (1 - D.skill) * 1.5) : null };
  (race.hails = race.hails || []).push({ t: race.t, from: H.id, to: D.id, kind: 'r2t', text: 'Room to tack!' });
  race.events.push({ t: race.t, kind: H.ai ? 'bhail' : 'phail', ids: [H.id, D.id], text: 'Room to tack!', r20: true });
  return true;
}
function replyRoomToTack(race, D, how) {
  for (const ps of Object.values(race.pairs)) {
    const r = ps.r20; if (!r || r.hailed !== D.id || r.reply) continue;
    r.reply = how; r.replyT = race.t;
    if (how === 'youtack') { race.events.push({ t: race.t, kind: D.ai ? 'bhail' : 'phail', ids: [D.id, r.hailer], text: 'You tack!' }); (race.hails = race.hails || []).push({ t: race.t, from: D.id, to: r.hailer, kind: 'youtack', text: 'You tack!' }); }
    return true;
  }
  return false;
}
function ruleFoul(race, F, O, rule, text, how) {
  const ps = pairOf(race, F, O); if (race.t < (ps.cool || -1e9)) return;
  ps.cool = race.t + 6;
  const inc = { t: race.t, rule, title: TITLES[rule], text, fault: F.id, other: O.id, kind: 'procedure', x: (F.x + O.x) / 2, y: (F.y + O.y) / 2, how, ctx: '' };
  race.incidents.push(inc);
  if (race.rules === 'umpire') { inc.status = 'umpire'; penalize(race, F, 2, rule); event(race, `${F.name}: penalty — Rule ${rule} (${TITLES[rule]})`, 'foul', [F.id, O.id]); }
  else selfPolice(race, inc, F, O);
}
function r20Tick(race) {
  const t = race.t, sc = race.timeScale || 1;
  for (const ps of Object.values(race.pairs)) {
    const r = ps.r20; if (!r) continue;
    const H = race.boats[r.hailer], D = race.boats[r.hailed];
    if (t - r.t > 15 || H.finished || D.finished) { ps.r20 = null; continue; }
    if (!r.reply) {
      if (D.tackChangeT > r.t) { r.reply = 'tack'; r.replyT = t; }
      else if (D.ai && t - r.t >= r.delay) {
        const newH = D.W - Math.sign(D.twa) * CH, tackOK = turnOK(D, newH, D.W, 1.5, 4, H);
        const youTack = !tackOK || race.rnd() < (D.skill > 0.8 ? 0.3 : 0.15);
        if (youTack) replyRoomToTack(race, D, 'youtack');
        else { r.reply = 'tack'; r.replyT = t; D.ai.side = -Math.sign(norm(D.h - D.W)) || 1; D.ai.lastTack = t; D.ai.forceTack = t; race.events.push({ t, kind: 'bhail', ids: [D.id, H.id], text: 'Tacking!' }); }
      } else if (!D.ai && t - r.t > 2.5 * sc) {
        ruleFoul(race, D, H, '20', `${D.name} didn't respond to ${H.name}'s hail for room to tack: tack as soon as possible, or reply "You tack" and give her room. Rule 20.2(c).`, 'No response to a hail for room to tack');
        r.reply = 'none'; r.replyT = t;
      }
    } else if (r.reply !== 'none' && !r.done) {
      if (H.tackChangeT > r.replyT || H.tacking) { r.done = true; continue; }
      if (H.ai) { H.ai.side = -Math.sign(norm(H.h - H.W)) || 1; H.ai.lastTack = t; H.ai.forceTack = t; }
      else if (t - r.replyT > 3 * sc) { r.done = true; ruleFoul(race, H, D, '20', `${H.name} hailed for room to tack, got an answer, then didn't tack as soon as possible. Rule 20.2(d).`, 'Hailed for room to tack, then didn\'t tack'); }
    }
  }
}
// ---------- start flags (rules 29, 30) ----------
// P: over at the gun -> individual recall, return and start. I: over the line or its extensions in the last minute
// -> must round an end. Z: in the triangle (line ends + first mark) in the last minute -> 20% scoring penalty.
// U: same triangle -> disqualified, unless there's a general recall. Black: disqualified even after a general recall.
const SAFETY = { P: 0.6, I: 0.9, Z: 1.1, U: 1.4, black: 1.6 };
const FLAG_TXT = {
  P: 'P flag: if you\'re over at the gun, return below the line and start.',
  I: 'I flag: if any part of you is over the line or its extensions in the last minute, you must sail round an end to start.',
  Z: 'Z flag: in the triangle (line ends and windward mark) in the last minute costs you a 20% scoring penalty.',
  U: 'U flag: in the triangle (line ends and windward mark) in the last minute and you\'re disqualified, unless there\'s a general recall.',
  black: 'Black flag: in the triangle in the last minute and you\'re disqualified, even if there\'s a general recall.'
};
function inTriangle(race, b) {
  const c = race.course, W = c.W;
  for (const p of hullPts(b)) { if (p.y <= 0) continue;
    const s1 = (W.x - c.pin.x) * (p.y - c.pin.y) - (W.y - c.pin.y) * (p.x - c.pin.x), s2 = (c.cb.x - W.x) * (p.y - W.y) - (c.cb.y - W.y) * (p.x - W.x);
    if (s1 <= 0 && s2 <= 0) return true; }
  return false;
}
function flagWatch(race) {   // every substep before the gun
  if (race.t < -60 || race.t >= 0) return;
  for (const b of race.boats) {
    if (b.finished || b.maxi) continue;
    if (race.flag === 'I' && !b.iflag && maxHullY(b) > 0) { b.iflag = true; event(race, `${b.name} ${b.isPlayer ? 'were' : 'was'} over the line in the last minute (I flag): must round an end`, 'flag', [b.id]); }
    if ((race.flag === 'Z' || race.flag === 'U' || race.flag === 'black') && !b.flagHit && inTriangle(race, b)) {
      b.flagHit = race.flag; event(race, `${b.name} ${b.isPlayer ? 'were' : 'was'} in the triangle in the last minute (${race.flag === 'black' ? 'black' : race.flag} flag): ${race.flag === 'Z' ? '20% scoring penalty' : 'disqualified'}${race.flag === 'U' ? ' unless there\'s a general recall' : ''}`, 'flag', [b.id]);
    }
  }
}
function generalRecall(race) {
  race.recalls++;
  const was = race.flag, next = { P: 'Z', I: 'Z', Z: 'U', U: 'black', black: 'black' }[was];
  for (const b of race.boats) {
    if (b.maxi) { parkMaxi(race, b); Object.assign(b, { penalties: [], pen: null, served: 0, markCool: {}, hist: [], kite: false, kiteMove: null }); continue; }
    if (b.flagHit === 'black' && !b.bfd) { b.bfd = true; b.finished = true; b.dsq = true; b.dsqOwn = true; b.flagPen = 'BFD'; b.x = -500 - b.id * 20; b.y = -500; b.v = 0; continue; }
    if (b.flagHit === 'Z') b.zfp = true;           // Z penalty stands even after a general recall
    if (b.bfd) continue;
    Object.assign(b, { started: false, leg: 0, startT: null, ocs: false, returning: false, iflag: false, flagHit: null, penalties: [], pen: null, served: 0, markCool: {}, hist: [], kite: false, kiteMove: null, agroundT: null });
    if (b.ai) {
      b.ai.spotPicked = false; b.ai.going = false; b.ai.startErr = Math.abs(b.ai.startErr) * 0.5 + 0.2;   // chastened
      // The clock goes back to -100: clear every timer the AI keeps, or it stays frozen until race time catches up.
      Object.assign(b.ai, { next: -1e9, lastTack: -1e9, lastGybe: -1e9, lastHail: -1e9, emergUntil: -1e9, unstickUntil: null, forceTack: null,
        slowSince: null, nearMkT: null, rw3T: null, gateT: null, kiteWant: null, sideLock: -1e9, heard: null, rw: 0 });
    }
  }
  race.flag = next; race.startSafety = SAFETY[next];
  race.t = -100; race.frames = []; race.lastFrameT = -1e9; race.lastHistT = -1e9; race.incidents = []; race.pairs = {}; race.hails = [];
  event(race, `General recall (first substitute). New start in 1 minute 40${next !== was ? `, now under the ${next === 'black' ? 'black' : next} flag` : ''}.`, 'recall');
  race.recallNote = FLAG_TXT[next];
}
function gun(race) {
  const c = race.course;
  for (const b of race.boats) {
    if (b.finished || b.maxi) continue;
    if (maxHullY(b) > 0 && b.x > c.pin.x - 6 && b.x < c.cb.x + 6) b.ocs = true;
  }
  // Too many over early to identify: general recall (at most twice, then the committee just gets on with it).
  const n = race.boats.filter(b => !b.finished && !b.maxi).length, over = race.boats.filter(b => b.ocs).length;
  if (race.recalls < 2 && over >= Math.max(3, Math.ceil(n * 0.4))) { generalRecall(race); return; }
  const mx = race.boats.filter(b => b.maxi);
  for (const b of mx) {   // the big boats go at the same gun, from their own line, already up to speed
    b.started = true; b.leg = 1; b.startT = race.t; b.roundNet = 0; b.h = n360(b.W - CH); b.v = polarAt(CH, b.tws) * b.speedF;
    if (b.ai) Object.assign(b.ai, { side: -1, lastTack: race.t });
  }
  if (mx.length) event(race, 'The big boats start from the front line, further up the harbour', 'info', mx.map(b => b.id));
  for (const b of race.boats) {
    if (b.ocs) { b.returning = true; event(race, `Individual recall (X flag): ${b.name} OCS — ${b.iflag ? 'round an end' : 'return below the line'}`, 'flag', [b.id]); }
    if (b.iflag && !b.ocs) { b.returning = true; b.ocs = true; }
    if (b.iflag) b.roundEnd = true;
    if (b.flagHit === 'Z') b.zfp = true;
    if (b.flagHit === 'U' || b.flagHit === 'black') { b.flagPen = b.flagHit === 'U' ? 'UFD' : 'BFD'; b.dsq = true; b.dsqOwn = true; }
  }
  event(race, 'Start!', 'gun');
}
// A finish line other than the start line, crossed from the right-hand side of a→b to the left.
function crossedFinish(f, x0, y0, x1, y1) {
  if (x0 == null) return false;
  const ex = f.b.x - f.a.x, ey = f.b.y - f.a.y, side = (x, y) => ex * (y - f.a.y) - ey * (x - f.a.x);
  if (!(side(x0, y0) < 0 && side(x1, y1) >= 0)) return false;
  const u = ((x1 - f.a.x) * ex + (y1 - f.a.y) * ey) / (ex * ex + ey * ey); return u >= 0 && u <= 1;
}
function progress(race, b) {
  const c = race.course, bow = bowPt(b);
  if (b.finished) return;
  if (race.t >= 0) {
    if (!b.started) {
      if (b.returning) {
        if (b.roundEnd) { if (b.py >= 0 && b.y < 0 && (b.x < c.pin.x || b.x > c.cb.x)) { b.roundEnd = false; b.returning = false; event(race, `${b.name} has sailed round an end`, 'info', [b.id]); } }
        else if (maxHullY(b) < 0) { b.returning = false; event(race, `${b.name} has returned below the line`, 'info', [b.id]); }
      }
      else if (b.pby < 0 && bow.y >= 0 && bow.x >= c.pin.x && bow.x <= c.cb.x) { b.started = true; b.leg = 1; b.startT = race.t; b.roundNet = 0; }
    } else if (!c.legs[b.leg - 1].finish) {
      // Rounded = crossed the mark's outward ray the right way round (and not undone by crossing back).
      const lg = c.legs[b.leg - 1], o = lg.out; b.roundM = b.roundM || {};
      for (const m of lg.marks) {
        const side = (x, y) => m.sense * (o.x * (y - m.y) - o.y * (x - m.x)), on = (x, y) => (x - m.x) * o.x + (y - m.y) * o.y > 0 && hyp({ x, y }, m) < 25;
        if (on(b.x, b.y) && on(b.px, b.py)) { const s0 = side(b.px, b.py), s1 = side(b.x, b.y);
          if (s0 < 0 && s1 >= 0) b.roundM[m.id] = (b.roundM[m.id] || 0) + 1; else if (s0 >= 0 && s1 < 0) b.roundM[m.id] = (b.roundM[m.id] || 0) - 1; }
        if ((b.roundM[m.id] || 0) >= 1) { b.roundM = {}; b['roundT' + b.leg] = race.t; b.leg++; b.roundNet = 0; b.gateMark = null; break; }
      }
      b.roundNet = Math.max(...lg.marks.map(m => (b.roundM && b.roundM[m.id]) || 0));
    } else {
      if (c.finish ? crossedFinish(c.finish, b.pbx, b.pby, bow.x, bow.y) : b.pby < 0 && bow.y >= 0 && bow.x >= c.pin.x && bow.x <= c.cb.x) {
        b.finished = true; b.finishT = race.t; b.pen = null;
        if (b.penalties.length) { b.dsq = true; b.dsqOwn = true; }
        event(race, `${b.name} finished${b.dsq ? ' — DSQ (penalty not taken)' : ''}`, 'finish', [b.id]);
      }
    }
  }
  b.pbx = bow.x; b.pby = bow.y;
}

// ---------- AI ----------
let curRace = null;
// Is it OK to put the bow down on this new heading? Boats I'd have to keep clear of need a proper margin.
// Boats I'd have right of way over only need time to respond (rule 13/15): good sailors use that, timid ones don't.
function turnOK(b, h, W, kcGap, horizon, skip) {
  const r = curRace; if (!r) return true;
  const tw = norm(h - W), ghost = Object.assign({}, b, { h, tack: Math.abs(tw) < 1 ? b.tack : tw < 0 ? 'S' : 'P', tacking: false }), bold = b.skill > 0.8;
  for (const o of r.boats) {
    if (o === b || o === skip || o.finished || hyp(o, b) > 30) continue;
    const m = predictMin(b, h, Math.max(1, b.v * 0.7), o, horizon, 0.25);
    const iRow = bold && baseRow(ghost, o).kc === o;
    if (iRow ? (m < 0.9 || hyp(o, b) < 2.2 * L) : m < kcGap) return false;
  }
  return true;
}
function sideClear(b, newSide, W) { return turnOK(b, W + newSide * CH, W, 2.2, 5); }
// Aim off for the current: sail towards where the target will be, seen from the moving water, when we get there.
function lead(b, P) {
  const r = curRace; if (!r || !r.current) return P;
  const c = currentAt(r, r.t, b.x, b.y), d = hyp(b, P), T = d / Math.max(1.1, 0.7 * polarAt(CH, b.tws || 12));
  return { x: P.x - c.x * T, y: P.y - c.y * T };
}
// Direction a boat actually travels over the ground on heading h (heading plus current), as a heading.
function trackH(race, b, h) {
  const c = currentAt(race, race.t, b.x, b.y), v = polarAt(norm(h - b.W), b.tws || 12) * (b.speedF || 1), d = dirv(h);
  return bearing(d.x * v + c.x, d.y * v + c.y);
}
function steer(b, P, W, rounding) {
  P = lead(b, P);
  const ai = b.ai, brg = bearing(P.x - b.x, P.y - b.y), tw = norm(brg - W), cur = norm(b.h - W), cs = cur < 0 ? -1 : 1;
  if (Math.abs(tw) < CH) {
    if (ai.side == null || Math.abs(cur) > 100) ai.side = Math.sign(tw) || cs;
    if (rounding && Math.abs(tw) > 12 && Math.sign(tw) !== ai.side && !(rounding === 'W' && ai.now < (ai.sideLock || -1e9)) && (ai.side == null || sideClear(b, Math.sign(tw), W))) { ai.side = Math.sign(tw); ai.sideLock = ai.now + 5; }
    return W + ai.side * CH;
  }
  const dn = dnA(b);
  if (Math.abs(tw) > dn) {
    if (rounding === 'gen' && hyp(b, P) < 14) return brg;          // close to a mark: sail straight at the waypoint, even dead downwind
    if (ai.dside == null || Math.abs(cur) < 80) ai.dside = Math.sign(tw) || cs;
    if (rounding && Math.abs(tw) < 168) ai.dside = Math.sign(tw);
    return W + ai.dside * dn;
  }
  ai.side = Math.sign(tw) || cs; ai.dside = ai.side;
  return brg;
}
// Pro: read the water. Estimate VMG toward the target along each tack/gybe, sampling the wind the boat will meet
// (the pattern drifts downwind, so wind further upwind now is the wind that will arrive later).
function lookVMG(race, b, side, P, up) {
  const ang = up ? CH : dnA(b), brg = up ? race.wind.base : race.wind.base + 180, wu = dirv(race.wind.base);
  let x = b.x, y = b.y, tt = 0, sum = 0, ws = 0;
  for (let k = 0; k < 6; k++) {
    const f = windField(race, race.t, x + wu.x * DRIFT * tt, y + wu.y * DRIFT * tt);
    const h = f.dir + side * ang, v = polarAt(ang, f.tws) * (!up && b.kite ? kiteF(ang) : 1) * (k < 4 ? shadowAt(race, x, y, b, f.dir) : 1), cc = currentAt(race, race.t, x, y), bd = dirv(brg);
    const vmg = v * Math.cos(norm(h - brg) * DEG) + cc.x * bd.x + cc.y * bd.y;
    const wgt = k === 0 ? 1.5 : 1; sum += vmg * wgt; ws += wgt;
    const d = dirv(h); x += d.x * 9; y += d.y * 9; tt += 9 / Math.max(1, v);
  }
  return sum / ws;
}
function clearToTurn(race, b, newH) { curRace = race; return turnOK(b, newH, b.W, 3.5, 6); }
function upwindStrategy(race, b, P) {
  const ai = b.ai, t = race.t, W = b.W, cur = norm(b.h - W);
  if (Math.abs(cur) > 90 || b.tacking || t - ai.lastTack < (ai.pro ? 7 : 9)) return;
  if (race.boats.some(o => o !== b && !o.finished && hyp(o, b) < (b.skill > 0.8 ? 1.6 : 2.5) * L)) return;
  const s = cur < 0 ? -1 : 1, dy = P.y - b.y; if (dy < 25) return;
  const header = s < 0 ? norm(ai.wm - W) : norm(W - ai.wm);
  const lat = b.x - P.x, corr0 = Math.max(18, (ai.pro ? 0.8 : 0.45) * Math.abs(dy)), corr = s > 0 ? corr0 * (1 + 0.5 * ai.lean) : corr0 * (1 - 0.5 * ai.lean);
  let tk;
  if (ai.pro || ai.reads) {
    const cur = lookVMG(race, b, s, P, true), oth = lookVMG(race, b, -s, P, true);
    tk = oth > cur * (ai.um || 1.07) || (s > 0 && lat > corr) || (s < 0 && lat < -corr);
  } else tk = header > ai.shiftThresh || (s > 0 && lat > corr) || (s < 0 && lat < -corr);
  if (tk && ((-s > 0 && lat > corr * 0.9) || (-s < 0 && lat < -corr * 0.9))) tk = false;
  if (ai.pro && !tk && dy > 35) {
    const mark = P, myD = hyp(b, mark);
    // Loose cover: if the nearest boat behind us just tacked away, tack to stay between her and the mark.
    const rival = race.boats.filter(o => o !== b && !o.finished && o.leg === b.leg && hyp(o, mark) > myD + 4 && hyp(o, b) < 45)
      .sort((x, y) => hyp(x, b) - hyp(y, b))[0];
    if (rival && t - rival.tackChangeT < 2.5 && !rival.tacking && rival.tack !== b.tack) {
      const oth = lookVMG(race, b, -s, P, true), cur = lookVMG(race, b, s, P, true);
      if (oth > cur * 0.94) tk = true;
    }
    // Lee-bow: on port, facing a starboard boat we can't cross, tack onto her leeward bow instead of ducking.
    if (!tk && s > 0) {
      for (const o of race.boats) {
        if (o === b || o.finished || o.tack !== 'S' || o.tacking) continue;
        const dd = hyp(o, b); if (dd < 12 || dd > 30) continue;
        if (predictMin(b, b.h, b.v, o, 8, 0.3) > 2.5) continue;        // we'd cross or miss anyway
        const nh = W - CH, nd = dirv(nh);
        // after tacking we should be ahead and to leeward of her, with room (rule 15) and clear of her
        const rx = b.x - o.x, ry = b.y - o.y, od = dirv(o.h), ahead = rx * od.x + ry * od.y;
        if (ahead > 2 && predictMin({ x: b.x + nd.x * 2, y: b.y + nd.y * 2, h: nh, v: 1.2 }, nh, 1.6, o, 8, 0.3) > 3.2) { tk = true; ai.leeBow = t; }
        break;
      }
    }
  }
  if (tk && !clearToTurn(race, b, W - s * CH) && !(ai.leeBow === t)) tk = false;
  if (tk) { ai.side = -s; ai.lastTack = t; }
}
function downwindStrategy(race, b, P) {
  const ai = b.ai, t = race.t, W = b.W, cur = norm(b.h - W);
  if (Math.abs(cur) < 120 || t - ai.lastGybe < (ai.pro ? 8 : 10)) return;
  if (race.boats.some(o => o !== b && !o.finished && hyp(o, b) < 2.5 * L)) return;
  const s = cur < 0 ? -1 : 1, dy = b.y - P.y; if (dy < 25) return;
  const lat = b.x - P.x, corr = Math.max(20, (ai.pro ? 0.75 : 0.4) * dy);
  let gy = (s > 0 && lat > corr) || (s < 0 && lat < -corr);
  if (ai.pro && !gy) {
    const cur = lookVMG(race, b, s, P, false), oth = lookVMG(race, b, -s, P, false);
    if (oth > cur * (ai.dm || 1.05)) gy = true;
    if (gy && ((-s > 0 && lat > corr * 0.9) || (-s < 0 && lat < -corr * 0.9))) gy = false;
  }
  if (gy && !clearToTurn(race, b, W - s * dnA(b))) gy = false;
  if (gy) { ai.dside = -s; ai.lastGybe = t; }
}
function prestartHeading(race, b) {
  const ai = b.ai, t = race.t, W = b.W, T = -t, c = race.course;
  const P = { x: ai.sx, y: -1.2 }, bow = bowPt(b);
  const loiter = () => { const H = { x: ai.sx + ai.loiterDir * ai.lamp, y: ai.ly }; if (hyp(H, b) < 5) ai.loiterDir *= -1; return steer(b, H, W, false); };
  // Every bot picks its own spot on the line at about T-44: weighing the favoured end (more so the better the
  // sailor) against boats that have already claimed spots nearby, so the fleet spreads along the line.
  if (T < 44 && !ai.spotPicked) {
    ai.spotPicked = true;
    const wl = windField(race, race.t, 0, 0).dir, others = race.boats.filter(o => o !== b && !o.finished);
    const gw = ai.pro ? 1.3 : 1.2 * b.skill;
    let best = ai.sx, bs = -1e9;
    for (let x = c.pin.x + 10; x <= c.cb.x - 7; x += 1.5) {
      const gain = x * Math.sin(wl * DEG);              // metres upwind gained by starting here vs mid-line
      let crowd = 0; for (const o of others) { const claimed = o.ai && o.ai.spotPicked, ox = claimed ? o.ai.sx : o.x, d = Math.abs(ox - x), R = claimed ? 11 : 6; if (d < R) crowd += (R - d) * (claimed ? 2 : 0.6); }
      const sc = gain * gw - crowd; if (sc > bs) { bs = sc; best = x; }
    }
    ai.sx = best;
  }
  if (T > 40) return loiter();
  // Final approach: get to a holding spot just below the line, stall there, then bear away at the moment
  // the boat's acceleration curve gets its bow to the line at the gun (plus this bot's timing error).
  const cy = currentAt(race, t, b.x, b.y).y, drift = cy * 7;                 // metres the current moves her towards the line in ~7 s
  const hCH = W - CH, Hs = { x: ai.sx + 4, y: -6.5 - Math.max(0, drift) };
  if (T > 12 && hyp(b, Hs) > 7) return steer(b, Hs, W, false);
  const D = Math.max(0, -bow.y) / Math.max(0.5, Math.cos(norm(hCH) * DEG));
  const vT = polarAt(CH, b.tws) * b.speedF * Math.max(0.85, b.shadow), tau = 4, Tg = Math.max(0, T + ai.startErr + (race.startSafety != null ? race.startSafety : 0.6));
  const reach = vT * Tg - (vT - b.v) * tau * (1 - Math.exp(-Tg / tau)) + cy * Tg;
  if (ai.going && reach < D + 1.2) return hCH;          // committed: only abort if clearly early
  ai.going = reach <= D + 0.3;
  if (ai.going) return hCH;
  // Hold: sail along the line with sails eased (how real boats park on the line), edging away if too close.
  // If the current has carried her well back, sail up to the holding spot first.
  const yb = bow.y + Math.max(0, drift);
  if (yb < -11) return steer(b, Hs, W, false);
  b.ease = 1;
  return W - (yb > -3 ? 110 + (cy > 0.15 ? 25 : 0) : yb < -9 ? 70 : 90);
}
// Pick a gate mark: the one that sends us the way we want to go up the next beat, unless it's crowded or much further.
function chooseGate(race, b, lg) {
  const ai = b.ai, d = hyp(b, centre(lg.marks));
  if (b.gateMark && (d < 30 || race.t - (ai.gateT || 0) < 8)) return;
  ai.gateT = race.t;
  let best = null, bs = -1e9;
  for (const m of lg.marks) {
    const crowd = race.boats.filter(o => o !== b && !o.finished && hyp(o, m) < 14 && o.leg === b.leg).length;
    const wantRight = ai.lean > 0, side = m.sense > 0 ? 1 : -1;   // rounding to port sends you off to the right
    let sc = -hyp(b, m) * 0.6 - crowd * 3 + (side > 0 === wantRight ? 2 + Math.abs(ai.lean) * 3 : 0);
    if (ai.pro || ai.reads) sc += 6 * (lookVMG(race, { x: m.x, y: m.y, W: b.W, tws: b.tws }, side, race.course.W, true) - lookVMG(race, { x: m.x, y: m.y, W: b.W, tws: b.tws }, -side, race.course.W, true));
    if (sc > bs) { bs = sc; best = m; }
  }
  b.gateMark = best;
}
function strategicHeading(race, b) {
  const c = race.course, W = b.W, ai = b.ai;
  if (race.t < 0) return prestartHeading(race, b);
  if (!b.started) {
    // (First: a boat that must sail round an end. The ends' keep-off rules below would otherwise send her
    // back inside the committee boat every time she tried to get round it.)
    if (b.roundEnd) {   // out past the nearer end on the course side, then down across the extension
      const e = b.x < 0 ? c.pin.x - 7 : c.cb.x + 7, outside = b.x < c.pin.x - 2 || b.x > c.cb.x + 2;
      return steer(b, outside && b.y > -1 ? { x: e, y: -8 } : { x: e, y: 4 }, W, true);
    }
    if (b.x > c.cb.x - 3 && b.y > -7) return steer(b, { x: c.cb.x - 2, y: -9 }, W, true);
    if (b.x < c.pin.x + 2 && b.y > -5) return steer(b, { x: c.pin.x + 3, y: -7 }, W, true);
    if (b.returning || bowPt(b).y > 0) return steer(b, { x: clamp(b.x * 0.92, c.pin.x + 4, c.cb.x - 6), y: -10 }, W, true);
    return steer(b, { x: clamp(b.x, c.pin.x + 3, c.cb.x - 5), y: 8 }, W, false);
  }
  if (ai.rwLeg !== b.leg) { ai.rw = 0; ai.rwLeg = b.leg; }
  const lg = legOf(race, b);
  if (lg && !lg.finish && lg.marks.length > 1) chooseGate(race, b, lg);
  const nm = nextMark(race, b), vp = viaOf(race, b);
  if (vp) { if (vp.y - b.y > 25) upwindStrategy(race, b, lead(b, vp)); return steer(b, vp, W, false); }
  if (lg && lg.kind === 'beat' && nm && nm.beat) {
    // sg +1: mark left to port (lay it on starboard, bear away round it to the left); -1: the mirror image
    const m = nm, sg = m.sense < 0 ? -1 : 1, sideV = h => { const v = stbv(h); return { x: v.x * sg, y: v.y * sg }; };
    if (hyp(b, m) < 26) {
      const hs = trackH(race, b, W - sg * CH), d = dirv(hs), sv = sideV(hs);
      const ro = ai.pro ? 3.1 : 3.2 + (1 - b.skill) * 1.4, bo = ro + 1.9;
      const A = { x: m.x + sv.x * ro, y: m.y + sv.y * ro }, Q = { x: A.x - d.x * 8 + sv.x, y: A.y - d.y * 8 + sv.y };
      const Bp = { x: m.x + dirv(W - sg * 55).x * bo, y: m.y + dirv(W - sg * 55).y * bo };
      const off = (b.x - A.x) * sv.x + (b.y - A.y) * sv.y, along = (b.x - A.x) * d.x + (b.y - A.y) * d.y;
      if (ai.rw === 0 && off >= 0 && along < 0) ai.rw = 1;
      if (ai.rw === 1 && off < -3 && along < -4) ai.rw = 0;
      if (ai.rw >= 1 && ai.rw < 3 && off < -1.5 && b.roundNet <= 0) ai.rw = 0;          // fell below the mark (bore away for traffic): go back and lay it again
      if (ai.rw === 1 && off >= -0.5 && (along > -1 || hyp(b, A) < 2)) ai.rw = 2;
      if (ai.rw === 2 && (hyp(b, Bp) < 2.5 || b.roundNet < 0)) ai.rw = 0;
      return steer(b, ai.rw === 0 ? Q : ai.rw === 1 ? A : Bp, W, 'W');
    }
    if (hyp(b, m) >= 26 && hyp(b, m) < 45 && b.y < m.y - 8) {
      // Lay the mark on starboard: stay on port until just past the starboard layline (by this sailor's own margin),
      // tack when the water is clear, then sail to just outside the mark and bear away around it.
      // (The layline is where the starboard track over the ground, current included, passes the mark.)
      const hs = trackH(race, b, W - sg * CH), d = dirv(hs), sv = sideV(hs);
      const ro = ai.pro ? 3.1 : 3.2 + (1 - b.skill) * 1.4, bo = ro + 1.9;
      const A = { x: m.x + sv.x * ro, y: m.y + sv.y * ro };
      const Bp = { x: m.x + dirv(W - sg * 60).x * bo, y: m.y + dirv(W - sg * 60).y * bo };
      const off = (b.x - A.x) * sv.x + (b.y - A.y) * sv.y, along = (b.x - A.x) * d.x + (b.y - A.y) * d.y;
      if (race.t - ai.lastTack < 4 && ai.side != null) return W + ai.side * CH;   // finish the tack we started
      const canTack = t => race.t - ai.lastTack > 4 && sideClear(b, t, W);
      if (b.twa * sg > 0) {                                              // on the tack away from the layline
        if (off < ai.os && along < -2) return W + sg * CH;               // not yet on the layline
        if (canTack(-sg)) { ai.lastTack = race.t; ai.side = -sg; return W - sg * CH; }
        return W + sg * CH;
      }
      if (off < -1.0 && canTack(sg)) { ai.lastTack = race.t; ai.side = sg; return W + sg * CH; } // can't fetch: go back out
      if (off < -1.0) return hyp(b, m) < 9 ? W - sg * (CH + 25) : W - sg * CH;   // stuck below it near the mark: bear off to pass astern
      ai.side = -sg; return steer(b, A, W, 'W');
    }
    upwindStrategy(race, b, lead(b, m)); return steer(b, m, W, false);
  }
  if (lg && !lg.finish && nm && (lg.kind !== 'run' || nm !== c.L || lg.marks.length > 1 || c.legs[b.leg] && !c.legs[b.leg].finish || race.kites)) {
    // Any other mark (offset, wing, gate, or a leeward mark not followed by the final beat): generic rounding.
    const m = nm, h1 = lg.inH, h2 = lg.outH, s1 = m.sense, sv1 = stbv(h1), sv2 = stbv(h2), d1 = dirv(h1), d2 = dirv(h2), ro = ai.pro ? 2.6 : 2.9 + (1 - b.skill);
    if (hyp(b, m) < 22) {
      const shortLeg = lg.kind === 'reach' && b.leg >= 2 && race.course.legs[b.leg - 2].marks.some(q => hyp(q, m) < 25), aw = shortLeg ? 3 : 4.5, ax = shortLeg ? ro : ro + 0.8;
      const A = { x: m.x - d1.x * aw + s1 * sv1.x * ax, y: m.y - d1.y * aw + s1 * sv1.y * ax };
      const A2 = { x: m.x + lg.out.x * (ro + 0.2) + s1 * sv1.x * 1.7, y: m.y + lg.out.y * (ro + 0.2) + s1 * sv1.y * 1.7 };   // outside the mark, still on the approach side
      const Bp = { x: m.x + s1 * sv2.x * (ro + 0.3) - d2.x * 0.8 + lg.out.x * 0.8, y: m.y + s1 * sv2.y * (ro + 0.3) - d2.y * 0.8 + lg.out.y * 0.8 };
      const pastA = (b.x - A.x) * d1.x + (b.y - A.y) * d1.y > 0;
      // wrong side of the mark on the way in (outside a gate mark, say): go back up and come in properly
      const lat = s1 * ((b.x - m.x) * sv1.x + (b.y - m.y) * sv1.y), alongM = (b.x - m.x) * d1.x + (b.y - m.y) * d1.y;
      if (ai.rw <= 1 && lat < -0.3 && alongM > -6 && alongM < 2) { ai.rw = 0; return steer(b, { x: m.x - d1.x * 6 + s1 * sv1.x * (ro + 1.5), y: m.y - d1.y * 6 + s1 * sv1.y * (ro + 1.5) }, W, 'gen'); }
      if (ai.rw === 0 && (hyp(b, A) < 3 || pastA)) ai.rw = 1;
      if (ai.rw === 1 && (hyp(b, A2) < 2.5 || b.roundNet > 0 || (b.x - A2.x) * lg.out.x + (b.y - A2.y) * lg.out.y > 1)) ai.rw = 2;
      if (ai.rw === 2 && hyp(b, Bp) < 2.5) { ai.rw = 3; ai.rw3T = race.t; }   // carry on out along the next leg
      const C = { x: m.x + d2.x * 8 + s1 * sv2.x * (ro + 0.5), y: m.y + d2.y * 8 + s1 * sv2.y * (ro + 0.5) };
      if (ai.rw === 3 && (hyp(b, C) < 3 || race.t - ai.rw3T > 7)) ai.rw = 0;      // still not round it: go round again
      return steer(b, ai.rw === 0 ? A : ai.rw === 1 ? A2 : ai.rw === 2 ? Bp : C, W, 'gen');
    }
    if (lg.kind === 'run') downwindStrategy(race, b, lead(b, m));
    else if (lg.kind === 'beat') upwindStrategy(race, b, lead(b, m));
    return steer(b, m, W, false);
  }
  if (lg && lg.kind === 'run' && nm) {
    const m = nm;
    if (hyp(b, m) < 26) {
      const wf = (dx, dy) => { const u = dirv(W), rt = stbv(W); return { x: m.x + rt.x * dx + u.x * dy, y: m.y + rt.y * dx + u.y * dy }; };
      const A = ai.pro ? wf(-3.0, 2.5) : wf(-3.2, 1.5), A2 = ai.pro ? wf(-0.9, -2.9) : wf(-1.0, -3.2), Bp = ai.pro ? wf(2.2, -2.8) : wf(2.6, -3.0);
      if (ai.rw === 0 && b.x > m.x + 0.5 && b.y < m.y + 4) return steer(b, wf(4.5, 7), W, true); // wrong side: go back up and round properly
      if (ai.rw === 0 && (hyp(b, A) < 3 || (b.y < m.y + 1.5 && b.x < m.x))) ai.rw = 1;
      if (ai.rw === 1 && (hyp(b, A2) < 2.5 || b.y < m.y - 2.5)) ai.rw = 2;
      if (ai.rw === 2 && (hyp(b, Bp) < 2.5 || b.roundNet < 0)) ai.rw = 0;
      return steer(b, ai.rw === 0 ? A : ai.rw === 1 ? A2 : Bp, W, true);
    }
    downwindStrategy(race, b, lead(b, m)); return steer(b, m, W, false);
  }
  if (lg && lg.finish && c.finish) {   // a separate finish line: sail through the middle of it
    const f = c.finish, ex = f.b.x - f.a.x, ey = f.b.y - f.a.y, l = Math.hypot(ex, ey), u = clamp(((b.x - f.a.x) * ex + (b.y - f.a.y) * ey) / (l * l), 0.3, 0.7);
    // Past the line without crossing it (round an end)? Come back to the course side of it first.
    const past = ex * (b.y - f.a.y) - ey * (b.x - f.a.x) >= 0;
    const P = past ? { x: f.a.x + ex * 0.5 + ey / l * 10, y: f.a.y + ey * 0.5 - ex / l * 10 } : { x: f.a.x + ex * u - ey / l * 8, y: f.a.y + ey * u + ex / l * 8 };   // 8 m past it
    if (lg.kind === 'beat') upwindStrategy(race, b, lead(b, P));
    return steer(b, P, W, false);
  }
  const P = { x: clamp(b.x * 0.6, c.pin.x + 5, c.cb.x - 7), y: 3 };
  upwindStrategy(race, b, lead(b, P)); return steer(b, P, W, false);
}
// A right-of-way boat's swerve only counts against the other boat if it was genuinely needed:
// she was holding her course (not luffing or bearing away herself, rule 16.1), and the other boat,
// carrying on exactly as she was (including any turn she was already making), would actually have hit her.
function avoidFoulWarranted(race, R, K) {
  if (R.v < 0.9 || K.v < 0.6) return false;
  if (courseChanged(R, race.t, 1.5) > 12 || Math.abs(R.turnRateS || 0) > 8) return false;
  const rate = clamp(K.turnRateS || 0, -45, 45);
  const proj = rr => {   // R turning at rr deg/s (0 = holding her course) against K carrying on as she is
    let kx = K.x, ky = K.y, kh = K.h, rx = R.x, ry = R.y, rh = R.h, min = 1e9;
    for (let s = 0; s <= 1.6 + 1e-6; s += 0.1) {
      const g = hullDist(rx, ry, rh, kx, ky, kh).d; if (g < min) min = g;
      kh += rate * 0.1; const dk = dirv(kh); kx += dk.x * K.v * 0.1; ky += dk.y * K.v * 0.1;
      rh += rr * 0.1; const dr = dirv(rh); rx += dr.x * R.v * 0.1; ry += dr.y * R.v * 0.1;
    }
    return min;
  };
  // Close to her mark, R is about to round it (to port) anyway: only a swerve if the rounding would hit too.
  const nm = nextMark(race, R), rounding = nm && hyp(R, nm) < ZONE * 1.1;
  return proj(0) < 0.05 && (!rounding || proj(-25) < 0.05);
}
function predictMin(b, h, v, o, T, st) {
  const d = dirv(h), od = dirv(o.h); let min = 1e9;
  for (let s = 0; s <= T + 1e-6; s += st) {
    const hd = hullDist(b.x + d.x * v * s, b.y + d.y * v * s, h, o.x + od.x * o.v * s, o.y + od.y * o.v * s, o.h).d;
    if (hd < min) min = hd;
  }
  return min;
}
const CANDS = [0, 8, -8, 15, -15, 24, -24, 34, -34, 48, -48, 65, -65];
function avoid(race, b, hD) {
  const t = race.t, W = b.W, ai = b.ai;
  b.avoiding = t < ai.emergUntil;
  const kcOf = [], rowOf = [];
  for (const o of race.boats) {
    if (o === b || o.finished || hyp(o, b) > 28) continue;
    const ps = pairOf(race, b, o), fresh = ps.acq && ps.acq.by === b.id && t - ps.acq.t < grace15(race, o) + 0.5;
    const df = determineFault(race, b, o, true);
    const gaveYouTack = ps.r20 && ps.r20.hailed === b.id && ps.r20.reply === 'youtack' && t - ps.r20.replyT < 10;
    // Rule 19: the outside boat gives the inside boat room at the shore; a boat that pushed in keeps clear.
    const r19 = ps.r19 && ((ps.r19.ent && ps.r19.outside === b.id) || (!ps.r19.ent && ps.r19.inside === b.id));
    if (fresh || df.fault === b || gaveYouTack || r19) { kcOf.push(o); continue; }
    rowOf.push(o);
    // A sailor with right of way lets you know about it.
    if (o.isPlayer && !o.ai && df.fault === o && t - (ai.lastHail || -1e9) > 7 && hyp(o, b) < 16) {
      const say = df.rule === '18.2' ? 'Room!' : df.rule === '10' ? 'Starboard!' : df.rule === '11' ? 'Up! Up!' : null;
      if (say && predictMin(b, b.h, b.v, o, 5, 0.25) < 1.2) { ai.lastHail = t; race.events.push({ t, kind: 'bhail', ids: [b.id, o.id], text: say }); }
    }
  }
  // Rule 16.1: if I'm about to change course, I must not turn into boats I currently hold right of way over.
  // A tack or gybe is different: once through the wind I'm the one keeping clear (rules 13, 15), so every nearby
  // boat needs full clearance, not just room. Before the start, with boats milling about, leave a bigger margin.
  let h = hD;
  const c = race.course, mk = [...c.marks, c.pin, c.cb].filter(m => hyp(m, b) < 16);
  // (Not at a mark, where rules 18 and 31 shape the tacks and rounding wins over margin.)
  const pre = t < 0, across = !mk.length && !b.tacking && Math.abs(norm(hD - b.h)) > 30 && Math.sign(norm(hD - W)) !== Math.sign(b.twa);
  const giveRoom = across || Math.abs(norm(hD - b.h)) > 10 ? kcOf.concat(rowOf.filter(o => !(o.pen && !o.isPlayer))) : kcOf;
  const need = ai.clr + (pre && !mk.length ? 0.6 : 0) + (across ? 0.4 : 0), hz = pre ? 5 : 4;
  // A bot doing her turns can't keep clear of anyone: she broke rule 21.2, but rule 14 says avoid her if you can.
  const penB = rowOf.filter(o => o.pen && !o.isPlayer && hyp(o, b) < 15);
  const nearShore = shoreGap(race, b.x, b.y) < 20;
  if (giveRoom.length || mk.length || penB.length || nearShore) {
    const ev = (off) => {
      const hh = hD + off, tw = norm(hh - W);
      if (b.tacking && Math.sign(tw) !== Math.sign(b.twa) && Math.abs(tw) < 60) return { h: hh, ok: false, score: -1e9, cost: 1e9 }; // committed: don't swing back through the wind
      let vc = b.v * 0.65 + polar(tw) * b.speedF * 0.35; if (Math.abs(tw) < 30) vc = b.v * 0.45;
      let min = 1e9;
      const flips = Math.sign(tw) !== Math.sign(b.twa);
      for (const o of giveRoom) {
        let m = predictMin(b, hh, vc, o, hz, 0.25);
        if (ai.heard && ai.heard.from === o.id && t < ai.heard.until) m -= 0.6 * ai.clr;
        if (!kcOf.includes(o) && !flips) m = m * need / 0.5;   // right-of-way boat turning: room is enough, no cushion
        if (m < min) min = m;
      }
      let mm = 1e9; const dd = dirv(hh), cc = currentAt(race, t, b.x, b.y);   // marks don't drift; she does
      if (landsOf(race.course).length) for (let s2 = 0; s2 <= 3; s2 += 0.5) mm = Math.min(mm, shoreGap(race, b.x + (dd.x * vc + cc.x) * s2, b.y + (dd.y * vc + cc.y) * s2) - L / 2 - 0.4);
      for (const m of mk) for (let s2 = 0; s2 <= 3; s2 += 0.25) {
        const x = b.x + (dd.x * vc + cc.x) * s2, y = b.y + (dd.y * vc + cc.y) * s2, cp = capsule(x, y, hh), g = pointSeg(m.x, m.y, cp[0], cp[1], cp[2], cp[3]).d - R - m.r; if (g < mm) mm = g;
      }
      const mc = 0.75;
      let mp = 1e9; for (const o of penB) mp = Math.min(mp, predictMin(b, hh, vc, o, 3, 0.25));
      const ok = min >= need && mm >= mc && mp >= 0.6;
      return { h: hh, ok, score: Math.min(min / need, mm / mc), cost: Math.abs(off) + (Math.abs(tw) < 28 ? 12 : 0) };   // a boat doing turns never outranks a mark or a right-of-way boat
    };
    const e0 = ev(0);
    if (!e0.ok) {
      let best = null, any = null;
      for (const off of CANDS) { const e = ev(off); if (e.ok && (!best || e.cost < best.cost)) best = e; if (!any || e.score > any.score) any = e; }
      h = (best || any).h;
    }
  }
  for (const o of rowOf) {
    if (o.pen && !o.isPlayer) continue;
    if (predictMin(b, b.h, b.v, o, 1.4, 0.2) < 0.35) { // judged on the course I'm actually sailing, not one I plan to turn onto
      let best = null;
      for (const off of CANDS) { const m = predictMin(b, b.h + off, b.v * 0.8, o, 1.6, 0.2); if (!best || m > best.min) best = { h: b.h + off, min: m }; }
      if (avoidFoulWarranted(race, b, o)) triggerFoul(race, b, o, 'avoid', b);
      h = best.h; ai.emergUntil = t + 1.5; b.avoiding = true; break;
    }
  }
  return h;
}
function aiUpdate(race, b, dt) {
  curRace = race;
  const ai = b.ai, t = race.t, W = b.W;
  ai.now = t;
  ai.wm += norm(W - ai.wm) * Math.min(1, dt / 40);
  b.ctl.steer = 0;
  if (b.finished) { if (!b.isPlayer) { b.ctl.mode = 'hdg'; b.ctl.hdg = W + 95; b.ctl.man = null; } return; }
  if (b.penalties.length && !b.pen) {
    const waited = t - b.penSince, rad = b.leg === 3 ? (b.y > -25 || waited > 8 ? 0 : 4) : waited > 15 ? 6 : (ai.pro ? 8 : 12); // short last beat: don't run out of race
    const near = race.boats.some(o => o !== b && !o.finished && (hyp(o, b) < rad || (waited < 20 && rad > 0 && predictMin(b, b.h, Math.min(b.v, 1), o, 6, 0.5) < rad * 0.6)));
    const c = race.course, nearMark = [...c.marks, c.pin, c.cb].some(m => hyp(m, b) < 9);
    if (!near && (!nearMark || (legOf(race, b) && legOf(race, b).finish && b.y > -12))) startPenalty(race, b);
  }
  if (b.pen || t < ai.next) return;
  ai.next = t + ai.interval;
  b.ease = 0;
  const cc = race.course, nearMk = [...cc.marks, cc.pin, cc.cb].find(m => hyp(m, b) < m.r + 5);
  const lands = landsOf(cc), nearLand = lands.length ? lands.map(ld => landNear(ld, b.x, b.y)).find(q => q.d < L * 1.2) : null;
  const crowd = nearMk || nearLand || race.boats.some(o => o !== b && !o.finished && hyp(o, b) < 9);
  if (b.v > 0.5 || !crowd) ai.slowSince = t; else if (ai.slowSince == null) ai.slowSince = t;
  if (t - ai.slowSince > 4.5 && !(t < 0 && -t > 3 && bowPt(b).y > -3)) {
    let nb = null, nd = 1e9; for (const o of race.boats) { if (o === b || o.finished) continue; const d = hyp(o, b); if (d < nd) { nd = d; nb = o; } }
    let side = norm(b.h - W) < 0 ? -1 : 1;
    if (nearMk) { const away = norm(bearing(b.x - nearMk.x, b.y - nearMk.y) - W); side = away < 0 ? -1 : 1; }
    else if (nearLand) { const away = norm(bearing(b.x - nearLand.qx, b.y - nearLand.qy) - W); side = away < 0 ? -1 : 1; }
    else if (nb && nd < 12) { const rel = norm(bearing(nb.x - b.x, nb.y - b.y) - W); side = rel > 0 ? -1 : 1; }
    ai.unstickUntil = t + 3.5; ai.unstickH = W + side * 105; ai.slowSince = t + 3.5;
  }
  if (t < (ai.unstickUntil || -1e9)) { b.ctl.mode = 'hdg'; b.ctl.hdg = avoid(race, b, ai.unstickH); b.ctl.man = null; return; }
  if (t - (ai.forceTack || -1e9) < 2.5) { b.ctl.mode = 'hdg'; b.ctl.hdg = avoid(race, b, b.W + (ai.side || 1) * CH); b.ctl.man = null; return; }
  if (ai.hold) { b.ctl.mode = 'hdg'; b.ctl.hdg = avoid(race, b, b.W + (Math.sign(b.twa) || 1) * CH); b.ctl.man = null; return; }   // drills: sail on, but keep the rules
  if (r20Need(race, b)) {
    const newH = b.W - Math.sign(b.twa) * CH, blk = r20Blocker(race, b);
    if (blk) hailRoomToTack(race, b, blk);
    else if (turnOK(b, newH, b.W, 2.2, 5) && t - ai.lastTack > 2) { ai.side = -Math.sign(b.twa) || 1; ai.lastTack = t; }
  }
  if (b.started && Math.abs(b.twa) > 100 && t - (ai.lastGybe || -1e9) > 3 && rayLand(race, b.x, b.y, dirv(b.h), 10 + b.v * 5) < 10 + b.v * 5) {
    ai.dside = -Math.sign(b.twa) || 1; ai.lastGybe = t;                 // running at the shore: gybe away
  }
  const nmk = nextMark(race, b);
  if (nmk && hyp(b, nmk) < 12) { if (ai.nearMkT == null || ai.nearMk !== nmk) { ai.nearMkT = t; ai.nearMk = nmk; } else if (t - ai.nearMkT > 30 && b.roundM && b.roundM[nmk.id] < 0) { b.roundM[nmk.id] = 0; ai.nearMkT = t; ai.rw = 0; } }
  else ai.nearMkT = null;
  const hD = strategicHeading(race, b);
  b.ctl.mode = 'hdg'; b.ctl.hdg = avoid(race, b, hD); b.ctl.man = null;
  botKite(race, b);
}
// Bots fly the kite on runs and broad reaches: up a little after bearing away, down before the next mark.
function botKite(race, b) {
  if (!race.kites || !b.started || b.pen || b.kiteMove) return;
  const ai = b.ai, lg = legOf(race, b), m = nextMark(race, b), t = race.t, a = Math.abs(b.twa);
  const dropAt = ai.pro ? 14 : 16 + (1 - b.skill) * 18;
  const nextLeg = race.course.legs[b.leg], keepAround = nextLeg && nextLeg.kind !== 'beat' && Math.abs(norm(nextLeg.outH - b.W)) > 100;   // e.g. offset to run: leave it up
  const pv = race.course.legs[b.leg - 2], clearOfLast = !pv || !pv.marks.length || pv.marks.every(q => hyp(q, b) > 11);
  const want = lg && !lg.finish && lg.kind !== 'beat' && a > 95 && clearOfLast && (!m || hyp(b, m) > dropAt || keepAround);
  if (want && !b.kite) { if (ai.kiteWant == null) ai.kiteWant = t + (ai.pro ? 1.5 : 2 + (1 - b.skill) * 6); if (t >= ai.kiteWant) { kiteToggle(race, b); ai.kiteWant = null; } }
  else if (!want) { ai.kiteWant = null; if (b.kite && (a < 88 || !lg || lg.kind === 'beat' || (m && hyp(b, m) <= dropAt && !keepAround))) kiteToggle(race, b); }
}

// ---------- step ----------
function flags(b) { return (b.pen ? 1 : 0) | (b.penalties.length ? 2 : 0) | (b.returning ? 4 : 0) | (b.finished ? 8 : 0) | (b.tacking ? 16 : 0) | (b.backing ? 32 : 0) | (b.kite || b.kiteMove === 'up' ? 64 : 0); }
function substep(race, dt) {
  const prevT = race.t; race.t += dt; const t = race.t; curRace = race;
  const W = windAt(race, t); race.W = W;
  updatePuffs(race, dt);
  for (const b of race.boats) { const f = windField(race, t, b.x, b.y); b.W = f.dir; b.tws = f.tws; }
  const parked = b => b.maxi && !b.started;
  for (const b of race.boats) if (b.ai && !parked(b)) aiUpdate(race, b, dt);
  for (const b of race.boats) if (parked(b)) { b.h = n360(b.W - CH); b.twa = norm(b.h - b.W); b.v = 0; } else moveBoat(race, b, dt, b.W);
  physics(race, dt);
  if (t < 0) flagWatch(race);
  if (prevT < 0 && t >= 0) { gun(race); if (race.t < 0) return; }
  for (const b of race.boats) progress(race, b);
  rules(race);
  if (t - race.lastHistT >= 0.1) {
    race.lastHistT = t;
    for (const b of race.boats) { b.hist.push({ t, x: b.x, y: b.y, h: b.h, v: b.v, av: b.avoiding }); if (b.hist.length > 150) b.hist.shift(); }
  }
  if (t - race.lastFrameT >= 0.2) {
    race.lastFrameT = t;
    race.frames.push({ t, W, b: race.boats.map(b => [b.x, b.y, b.h, b.v, flags(b), b.twa]), p: race.puffs.map(p => [Math.round(p.x), Math.round(p.y), Math.round(p.r), Math.round(p.ds * 10) / 10]) });
  }
  r20Tick(race);
  if (race.rules === 'protest') hearings(race);
  if (!race.over) {
    const first = race.boats.reduce((m, b) => b.finished && !b.maxi && b.finishT < m ? b.finishT : m, 1e9);
    const lim = race.course.event ? Math.max(600, Math.min(first + 300, 1000)) : Math.max(540, Math.min(first + 240, 900));   // light-air event stages run long
    if (race.boats.every(b => b.finished) || t > lim) {
      for (const b of race.boats) if (!b.finished) b.dnf = true;
      race.over = true; event(race, 'Race complete', 'info');
    }
  }
}
function step(race, dt) {
  let rem = dt;
  while (rem > 1e-6) { const h = Math.min(rem, 0.05); substep(race, h); rem -= h; }
}
function progressScore(race, b) {
  if (b.finished) return 1e7 - b.finishT;
  if (!b.started) return -hyp(b, { x: b.x, y: 0 });
  const lgp = legOf(race, b), m = nextMark(race, b) || (lgp && lgp.finish && race.course.finish ? centre([race.course.finish.a, race.course.finish.b]) : { x: 0, y: 0 });
  const v = viaOf(race, b); return b.leg * 1e4 - (v ? hyp(b, v) + hyp(v, m) : hyp(b, m));
}
// Final scoring: finishing order, with Z-flag boats pushed back 20% of the fleet (rule 30.2).
function scores(race) {
  const fl = fleetOf(race), n = fl.length, zp = Math.max(1, Math.round(0.2 * n));
  const fin = fl.filter(b => b.finished && !b.dsq).sort((a, b) => a.finishT - b.finishT);
  const sc = fin.map((b, i) => ({ b, pts: Math.min(n + 1, i + 1 + (b.zfp ? zp : 0)), code: b.zfp ? 'ZFP' : '' }));
  sc.sort((x, y) => x.pts - y.pts || x.b.finishT - y.b.finishT);
  for (const b of fl) if (!fin.includes(b)) sc.push({ b, pts: n + 1, code: b.flagPen || (b.dsq ? 'DSQ' : b.finished ? '' : 'DNF') });
  return sc;
}
function standings(race, all) {
  return (all ? race.boats.slice() : fleetOf(race)).sort((a, b) => {
    const fa = a.finished && !a.dsq, fb = b.finished && !b.dsq;
    if (a.finished && b.finished) { if (a.dsq !== b.dsq) return a.dsq ? 1 : -1; return a.finishT - b.finishT; }
    return progressScore(race, b) - progressScore(race, a) || (fb - fa);
  });
}
function rowHint(race, me, o) {
  const f = determineFault(race, me, o, true);
  return { mine: f.fault !== me, rule: f.rule };
}

const api = {
  L, BEAM, ZONE, CH, DN, KN, POLAR, TITLES,
  clamp, norm, n360, dirv, stbv, bearing, polar, hyp,
  createRace, step, windAt, fleetOf, MAXIS, playerProtest, acceptPenalty, openHailAgainst, hearings, ACCEPT_WINDOW, _int: { updatePair: (...a) => updatePair(...a), pairOf: (...a) => pairOf(...a), determineFault: (...a) => determineFault(...a), baseRow: (...a) => baseRow(...a) }, completePenalty, hailRoomToTack, replyRoomToTack, r20Need, r20Blocker, viaOf, shoreGap, shoresOf, shoreXAt, landsOf, landNear, rayLand, crossedFinish, kiteToggle, kiteF, DNK, currentAt, legOf, legKind, SHAPES, scores, FLAG_TXT, inTriangle, hailOption, playerHail, reverseVerdict, _avoidFoulWarranted: avoidFoulWarranted, windField, polarAt, bowY: b => bowPt(b).y, startPenalty, tackOrGybe, standings, rowHint, nextMark, hullDist, baseRow, clearAstern
};
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SIM = api;
})(typeof window !== 'undefined' ? window : globalThis);
