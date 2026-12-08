const S=require('../src/sim.js'), J=require('../src/jury.js'), fs=require('fs');
for (const p of process.argv.slice(2)) {
  const txt=fs.readFileSync(p,'utf8'), d=JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}')+1));
  const src={current:d.current||null, frames:d.frames, boats:d.boats.map((n,i)=>({id:i,name:n,isPlayer:i===0})), course:S.createRace({seed:1,course:d.course||'WL'}).course, timeScale:d.speed};
  const id=n=>n==null?null:d.boats.indexOf(n);
  const inc={t:d.incident.t, rule:d.incident.rule, fault:id(d.incident.fault), other:id(d.incident.other), protestor:d.incident.protestor?id(d.incident.protestor):null, text:'(on-water)', x:0,y:0};
  const h=J.hear(src,inc);
  console.log('\n== '+p.split('/').pop()+'  on-water: '+d.incident.fault+' '+d.incident.rule);
  for(const f of h.findings) console.log('  '+J.fmt(f.t)+'  '+f.text+(f.dispute?'\n        [dispute: '+f.dispute.label+'] '+f.dispute.text:''));
}
