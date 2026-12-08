const S=require('../src/sim.js'), J=require('../src/jury.js');
let n=0, ob=0, co=0; const ex=[];
for(let s=1;s<=40;s++){ const r=S.createRace({seed:s*7919,bots:6,difficulty:'hard',autoPlayer:true,rules:'umpire'}); while(!r.over) S.step(r,0.1);
  for(const inc of r.incidents){ if(inc.other==null||inc.rule==='31') continue; const h=J.hear(r,inc); if(h.verdict.fault==null) continue; n++;
    const h1=J.hear(r,inc,{obstacles:true}), h2=J.hear(r,inc,{compelled:true});
    if(h1.verdict.fault!==h.verdict.fault){ob++; if(ex.length<3) ex.push(['OBST',h.verdict.text,h1.findings.filter(f=>f.key==='appeal').map(f=>f.text)]);}
    if(h2.verdict.fault!==h.verdict.fault){co++; if(ex.length<6) ex.push(['COMP',h.verdict.text,h2.findings.filter(f=>f.key==='appeal').map(f=>f.text)]);}
  }}
console.log('fouls',n,'obstacle appeals won',ob,'compelled appeals won',co); for(const e of ex) console.log(JSON.stringify(e));
