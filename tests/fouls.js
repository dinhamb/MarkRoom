const S=require('../src/sim.js'), diff=process.argv[2]||'hard', N=+process.argv[3]||16;
const by={}, ph={}; let tot=0;
for(let seed=+(process.argv[4]||1);seed<=N+(+(process.argv[4]||1))-1;seed++){
  const r=S.createRace({seed:300+seed,bots:7,difficulty:diff}); const p=r.boats[0]; p.x=-400;p.y=-400;p.finished=true;
  while(!r.over) S.step(r,1/30);
  for(const i of r.incidents){ tot++; by[i.rule+(i.kind==='avoid'?'a':'')]=(by[i.rule+(i.kind==='avoid'?'a':'')]||0)+1;
    const c=r.course, nearW=S.hyp(i,c.W)<20, nearL=c.marks.some(m=>m!==c.W&&S.hyp(i,m)<20), pre=i.t<0, start=i.t>=0&&i.t<25;
    const k=pre?'prestart':start?'start':nearW?'W mark':nearL?'L mark':'open water'; ph[k]=(ph[k]||0)+1; }
}
console.log(diff,'fouls/race',(tot/N).toFixed(1),JSON.stringify(by)); console.log('  where',JSON.stringify(ph));
