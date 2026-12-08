const S=require('../src/sim.js'); const spd=+process.argv[2], N=+process.argv[3]||24;
let ocs=0, nb=0, dnf=0, touch=0, fin=[], over=0, under=0;
for(let s=1;s<=N;s++){ const r=S.createRace({seed:900+s,bots:7,difficulty:'hard',current: spd>0?{spd}:false}); const p=r.boats[0]; p.x=-400;p.y=-400;p.finished=true;
  const near={}; while(!r.over){ S.step(r,0.1); }
  for(const b of r.boats.slice(1)){ nb++; if(b.ocsEver||b.wasOCS) ocs++; if(!b.finished) dnf++; else fin.push(b.finishT); }
  for(const i of r.incidents) if(i.rule==='31') touch++;
  ocs += r.events.filter(e=>/OCS|over early|recall/i.test(e.text||'')).length;
}
const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
console.log('current',spd,'| OCS events/race',(ocs/N).toFixed(2),'| mark touches/race',(touch/N).toFixed(2),'| DNF %',(100*dnf/nb).toFixed(1),'| mean finish',mean(fin).toFixed(0));
