const S=require('../src/sim.js'); let nb=0,dnf=0,ag=0,h=0,yt=0,tk=0,f20=0,fin=[];
for(let s=1;s<=20;s++){ const r=S.createRace({seed:400+s,bots:7,difficulty:'hard',shore:true}); const p=r.boats[0]; p.x=-400;p.y=-400;p.finished=true;
 while(!r.over) S.step(r,0.1);
 for(const b of r.boats.slice(1)){ nb++; if(!b.finished) dnf++; else fin.push(b.finishT); }
 ag+=r.events.filter(e=>/aground/.test(e.text||'')).length; h+=(r.hails||[]).filter(x=>x.kind==='r2t').length; yt+=(r.hails||[]).filter(x=>x.kind==='youtack').length;
 tk+=r.events.filter(e=>e.text==='Tacking!').length; f20+=r.incidents.filter(i=>i.rule==='20').length; }
console.log('DNF',dnf,'/',nb,'aground/race',(ag/20).toFixed(1),'r2t hails/race',(h/20).toFixed(1),'you tack',yt,'tacked',tk,'rule20 fouls',f20,'mean fin',(fin.reduce((a,b)=>a+b,0)/fin.length).toFixed(0));
