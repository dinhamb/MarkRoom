// Races every course shape with bots (and the player on autopilot) and fails if a race doesn't finish,
// a boat doesn't finish, or the jury throws on any incident.
const S = require('../src/sim.js'), J = require('../src/jury.js');
let fail = 0;
for (const course of ['WL', 'gate', 'offset', 'offsetgate', 'triangle', 'harbour', 'coast', 'river']) for (const seed of [11, 4242]) {
  const r = S.createRace({ seed, course, bots: S.SHAPES[course].event ? 11 : 5, difficulty: 'hard', autoPlayer: true, rules: 'protest' });
  let n = 0; while (!r.over && n++ < 20000) S.step(r, 0.1);
  const fin = r.boats.filter(b => b.finished).length;
  let jerr = 0; for (const inc of r.incidents) if (inc.other != null) { try { J.hear(r, inc); } catch (e) { jerr++; console.error(e); } }
  const ok = r.over && fin === r.boats.length && !jerr;
  if (!ok) fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${course.padEnd(10)} seed ${seed}: ${fin}/${r.boats.length} finished, ${r.incidents.length} incidents${jerr ? `, ${jerr} hearing errors` : ''}`);
}
if (fail) process.exit(1);
