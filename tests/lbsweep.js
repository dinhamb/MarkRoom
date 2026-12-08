const S=require('../src/sim.js'), J=require('../src/jury.js');
let enc=0,lb=0,clear=0;const ex=[];
for(let s=1;s<=+process.argv[2];s++){
  const r=S.createRace({seed:s*7919,bots:6,difficulty:process.argv[3]||'hard',autoPlayer:true,rules:'umpire'});
  const seen={};
  while(!r.over){S.step(r,0.1);
    if(Math.round(r.t*10)%10) continue;
    for(const A of r.boats)for(const B of r.boats){if(A.id>=B.id||A.finished||B.finished)continue;const d=S.hullDist(A.x,A.y,A.h,B.x,B.y,B.h).d;const k=A.id+'-'+B.id;
      if(d<1.5&&r.t>5&&(!seen[k]||r.t-seen[k]>30)){seen[k]=r.t;enc++;
        const inc={t:r.t,rule:'—',fault:null,other:B.id,protestor:A.id,kind:'protest',text:'',x:0,y:0};
        inc._race=r; ex.push({r,inc,s});}}}
  for(const e of ex.splice(0)){const h=J.hear(e.r,e.inc);if(h.verdict.fault==null)clear++;if(h.findings.some(f=>f.key==='luffroom')){lb++;}}
}
console.log('close encounters',enc,'clear',clear,'luffroom',lb);
