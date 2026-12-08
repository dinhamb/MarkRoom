// How assertive are bots at the windward mark? Rounding tightness, how close they pass each other there, fouls.
const S=require('../src/sim.js'), diff=process.argv[2]||'hard', N=+process.argv[3]||16;
let rd=[], pass=[], fouls=0, wf=0, touch=0, legT=[], dsq=0, dnf=0, nb=0;
for(let seed=1;seed<=N;seed++){
  const r=S.createRace({seed:300+seed,bots:7,difficulty:diff}); const p=r.boats[0]; p.x=-400;p.y=-400;p.finished=true;
  const W=r.course.W, minW={}, pairMin={}, t1={};
  while(!r.over){ S.step(r,1/30);
    const bs=r.boats.slice(1);
    for(const b of bs){ if(b.leg===1||t1[b.id]==null){ const d=S.hyp(b,W); if(S.hyp(b,W)<16) minW[b.id]=Math.min(minW[b.id]??1e9,d);} if(b.leg>=2&&t1[b.id]==null) t1[b.id]=r.t; }
    for(let i=0;i<bs.length;i++)for(let j=i+1;j<bs.length;j++){ const a=bs[i],b=bs[j]; if(S.hyp(a,W)<14&&S.hyp(b,W)<14){ const k=a.id+'-'+b.id, d=S.hullDist(a.x,a.y,a.h,b.x,b.y,b.h).d; pairMin[k]=Math.min(pairMin[k]??1e9,d);} }
  }
  rd.push(...Object.values(minW)); pass.push(...Object.values(pairMin));
  for(const i of r.incidents){ fouls++; if(S.hyp(i,W)<20){wf++; if(i.rule==='31') touch++;} }
  for(const b of r.boats.slice(1)){ nb++; if(b.dsq) dsq++; if(!b.finished||b.dnf) dnf++; }
  const ts=Object.values(t1).sort((a,b)=>a-b); legT.push(ts[ts.length-1]-ts[0]);
}
const med=a=>{a=a.slice().sort((x,y)=>x-y);return a[a.length>>1]}, mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
console.log(diff, 'rounding dist med', med(rd).toFixed(2), '| pass dist med', med(pass).toFixed(2), 'p25', pass.sort((a,b)=>a-b)[pass.length>>2].toFixed(2),
 '| fouls/race', (fouls/N).toFixed(1), 'W-mark', (wf/N).toFixed(1), 'touches', (touch/N).toFixed(2), '| spread', mean(legT).toFixed(0)+'s', '| dsq/dnf %', (100*(dsq+dnf)/nb).toFixed(1));
