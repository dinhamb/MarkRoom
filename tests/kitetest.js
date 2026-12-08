const S=require('../src/sim.js');
for(const kites of [false,true]){ let fin=[],dnf=0,nb=0,touch=0,hoists=0; const legT={};
 for(let s=1;s<=14;s++){ const r=S.createRace({seed:600+s,bots:7,difficulty:'hard',kites,current:false}); const p=r.boats[0]; p.x=-400;p.y=-400;p.finished=true;
  while(!r.over){ S.step(r,0.1); for(const b of r.boats) if(b.kiteMove==='up'&&!b._h){b._h=1;hoists++;} else if(!b.kiteMove) b._h=0; }
  for(const b of r.boats.slice(1)){ nb++; if(!b.finished) dnf++; else fin.push(b.finishT); }
  touch += r.incidents.filter(i=>i.rule==='31').length; }
 const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
 console.log('kites',kites,'mean finish',mean(fin).toFixed(0),'DNF',dnf,'touch/race',(touch/14).toFixed(1),'hoists/boat',(hoists/nb).toFixed(1)); }
