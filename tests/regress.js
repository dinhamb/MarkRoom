// Rehears every saved protest and checks the jury's verdict against tests/protests/expected.json.
// An entry may also list appeals, e.g. "appeals": { "course": { "fault": "You", "rule": "11" } }: the verdict after
// that appeal (JURY.hear with { course: true }). Appeals are kept through --update and re-baselined with it.
// Run with --update to accept the current verdicts as the new baseline (review the diff before committing).
const fs = require('fs'), path = require('path');
const S = require('../src/sim.js'), J = require('../src/jury.js');
const dir = path.join(__dirname, 'protests'), expFile = path.join(__dirname, 'protests', 'expected.json');
const expected = fs.existsSync(expFile) ? JSON.parse(fs.readFileSync(expFile, 'utf8')) : {};
const got = {}; let fail = 0;
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json') && f !== 'expected.json').sort()) {
  const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const id = n => n == null ? null : d.boats.indexOf(n);
  const src = { current: d.current || null, frames: d.frames, boats: d.boats.map((n, i) => ({ id: i, name: n, isPlayer: i === 0 })),
    course: S.createRace({ seed: 1, course: d.course || 'WL' }).course, timeScale: d.speed };
  const inc = { t: d.incident.t, rule: d.incident.rule, fault: id(d.incident.fault), other: id(d.incident.other),
    protestor: id(d.incident.protestor), text: '(on-water)', x: 0, y: 0 };
  const name = v => ({ fault: v.fault == null ? null : d.boats[v.fault], rule: v.rule || null });
  const r = name(J.hear(src, inc).verdict);
  got[f] = Object.assign({}, r);
  const e = expected[f], ok = e && e.fault === r.fault && e.rule === r.rule;
  if (!ok) fail++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${f}  ${r.fault || 'no foul'} ${r.rule || ''}${ok ? '' : `   (expected ${e ? (e.fault || 'no foul') + ' ' + (e.rule || '') : 'nothing: new file'})`}`);
  for (const [arg, ea] of Object.entries((e && e.appeals) || {})) {
    const ra = name(J.hear(src, inc, { [arg]: true }).verdict), aok = ea.fault === ra.fault && ea.rule === ra.rule;
    (got[f].appeals = got[f].appeals || {})[arg] = ra;
    if (!aok) fail++;
    console.log(`${aok ? 'ok  ' : 'FAIL'} ${f}  after ${arg} appeal: ${ra.fault || 'no foul'} ${ra.rule || ''}${aok ? '' : `   (expected ${ea.fault || 'no foul'} ${ea.rule || ''})`}`);
  }
}
if (process.argv.includes('--update')) { fs.writeFileSync(expFile, JSON.stringify(got, null, 2) + '\n'); console.log('baseline updated'); }
else if (fail) { console.error(`\n${fail} verdict(s) changed. If intended, run: npm run test:update`); process.exit(1); }
