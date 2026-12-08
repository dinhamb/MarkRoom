const S=require('../src/sim.js');
for(const flag of ['P','I','Z','U','black']){ let rec=0, ocs=0, pen={ZFP:0,UFD:0,BFD:0}, iround=0, nb=0, dnf=0;
  for(let s=1;s<=20;s++){ const r=S.createRace({seed:500+s,bots:7,difficulty:'normal',flag}); const p=r.boats[0]; p.x=-400;p.y=-400;p.finished=true;
    while(!r.over) S.step(r,0.1); rec+=r.recalls;
    for(const b of r.boats.slice(1)){ nb++; if(b.ocs) ocs++; if(b.zfp) pen.ZFP++; if(b.flagPen) pen[b.flagPen]++; if(!b.finished) dnf++; }
    iround += r.events.filter(e=>/round an end/.test(e.text||'')&&/has sailed/.test(e.text||'')).length; }
  console.log(flag,'recalls/race',(rec/20).toFixed(2),'OCS %',(100*ocs/nb).toFixed(1),JSON.stringify(pen),'rounded ends',iround,'DNF',dnf); }
