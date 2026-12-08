const S=require('../src/sim.js'), J=require('../src/jury.js');
const N=+process.argv[2]||40, diff=process.argv[3]||'hard'; let tot=0, agree=0; const dis={}, samples=[];
for(let s=1;s<=N;s++){
  const r=S.createRace({seed:s*7919,bots:6,difficulty:diff,autoPlayer:true,rules:'umpire'});
  while(!r.over) S.step(r,0.1);
  for(const inc of r.incidents){ if(inc.other==null||inc.rule==='31') continue;
    const h=J.hear(r,inc), v=h.verdict; tot++;
    const key=`${inc.rule}->${v.fault==null?'clear':(v.fault===inc.fault?'same':'other')}:${v.rule}`;
    dis[key]=(dis[key]||0)+1; if(v.fault===inc.fault) agree++; else if(samples.length<12) samples.push({seed:s*7919,t:inc.t,on:inc.rule,onF:r.boats[inc.fault].name,jury:v.fault==null?'clear':r.boats[v.fault].name+' '+v.rule, kind:inc.kind, f:h.findings.map(f=>f.text)});
  }
}
console.log('incidents',tot,'agree',agree,(100*agree/tot).toFixed(0)+'%'); console.log(dis);
for(const x of samples) console.log(JSON.stringify(x,null,1));
