const S=require('../src/sim.js');
for(const course of ['WL','gate','offset','offsetgate','triangle']){ let nb=0,dnf=0,touch=0,fin=[],stuck=[], gates={};
  for(let s=1;s<=14;s++){ const r=S.createRace({seed:700+s,bots:7,difficulty:'hard',course,current:false}); const p=r.boats[0]; p.x=-400;p.y=-400;p.finished=true;
    while(!r.over) S.step(r,0.1);
    for(const b of r.boats.slice(1)){ nb++; if(!b.finished){dnf++; if(stuck.length<4) stuck.push(`${s}:${b.name} leg${b.leg} (${b.x.toFixed(0)},${b.y.toFixed(0)})`);} else fin.push(b.finishT); }
    for(const i of r.incidents) if(i.rule==='31'){ touch++; const k=i.text.match(/the (.*?)\./)[1]; gates[k]=(gates[k]||0)+1; } }
  const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
  console.log(course.padEnd(10),'DNF',dnf+'/'+nb,'touch/race',(touch/14).toFixed(1),JSON.stringify(gates),'finish',mean(fin).toFixed(0), stuck.join(' ')); }
