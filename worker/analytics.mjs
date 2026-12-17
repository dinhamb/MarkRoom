const HOST='markroom.com.au', ORIGIN='https://'+HOST, DAY=86400000;
const pages=['/','/drills/','/drills/mark-room/','/drills/race-starts/','/drills/windward-mark/','/drills/port-starboard/','/drills/room-to-tack/','/drills/windward-leeward/','/racing-rules/','/sailing-tactics/','/protest-room/','/coaches/','/boxing-day/'];
const basic=['home_view','game_open','outback_start','race_restart','protest_lodged','hearing_start','hearing_complete','protest_export'];
const raceFields=['course','difficulty','fleet','rules'];
const fields=Object.fromEntries([...basic.map(e=>[e,[]]),['guide_view',['page']],['play_click',['page']],['outback_open',['source']],['outback_finish',['outcome']],['race_start',raceFields],['race_complete',[...raceFields,'duration','outcome']],['drill_start',['drill']],['drill_complete',['drill','duration','outcome']],['game_error',['outcome']]]);
const enums={course:['WL','gate','offset','offsetgate','triangle','harbour','coast','river'],difficulty:['easy','normal','hard','pro'],rules:['protest','umpire'],drill:['portlay','barge','inside','leebow','shore','luff'],page:pages,source:['markroom','direct_unknown','google','bing','duckduckgo','reddit','facebook','instagram','youtube','external_other']};
export function validate(p){
 if(!p||typeof p!=='object'||Array.isArray(p)||!Object.hasOwn(fields,p.event)||typeof p.consent!=='boolean')return false;
 const optionalSource=['home_view','game_open'].includes(p.event)&&Object.hasOwn(p,'source');
 const required=['event','consent',...fields[p.event],...(optionalSource?['source']:[])];
 if(Object.keys(p).length!==required.length||required.some(k=>!Object.hasOwn(p,k)))return false;
 for(const [k,v] of Object.entries(enums))if(k in p&&!v.includes(p[k]))return false;
 if(p.event==='guide_view'&&p.page==='/')return false;
 if('fleet'in p&&(!Number.isInteger(p.fleet)||p.fleet<2||p.fleet>20))return false;
 if('duration'in p&&(!Number.isInteger(p.duration)||p.duration<0||p.duration>86400))return false;
 if('outcome'in p&&!({race_complete:['finished','disqualified'],drill_complete:['passed','failed'],game_error:['runtime','promise'],outback_finish:['won','lost']}[p.event]||[]).includes(p.outcome))return false;
 return true;
}
export function policy(req,env){
 if(req.headers.get('sec-gpc')==='1'||req.headers.get('dnt')==='1')return 'off';
 // Explicit deployment approval required. Only AU is eligible in this initial version.
 // Never trust client-provided country headers. Unknown country is consent-only.
 return env.ANALYTICS_DEFAULT_COUNTRIES==='AU'&&req.cf?.country==='AU'?'default':'consent';
}
function response(body,status=200,headers={}){return new Response(body,{status,headers:{'cache-control':'private, no-store','x-robots-tag':'noindex, nofollow','x-content-type-options':'nosniff',...headers}})}
const empty=status=>response(null,status);
async function readLimited(req){const reader=req.body?.getReader();if(!reader)throw Error('body');let n=0;const parts=[];while(true){const {value,done}=await reader.read();if(done)break;n+=value.byteLength;if(n>2048){await reader.cancel();throw Error('size')}parts.push(value)}const buf=new Uint8Array(n);let i=0;for(const part of parts){buf.set(part,i);i+=part.length}return JSON.parse(new TextDecoder().decode(buf));}
async function ingest(req,env){
 if(req.method!=='POST')return empty(405);
 if(req.headers.get('origin')!==ORIGIN||!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||'')||req.headers.get('sec-fetch-site')==='cross-site')return empty(403);
 const mode=policy(req,env);if(mode==='off')return empty(204);
 let p;try{p=await readLimited(req)}catch{return empty(400)}
 if(!validate(p))return empty(400);
 if(mode!=='default'&&!p.consent)return empty(204);
 if(!env.ANALYTICS_DB)return empty(503);
 const day=new Date().toISOString().slice(0,10);
 try{
  const summary=env.ANALYTICS_DB.prepare('INSERT INTO daily_statistics(day,event,page,course,difficulty,fleet,rules,drill,outcome,n,duration_total) VALUES(?,?,?,?,?,?,?,?,?,1,?) ON CONFLICT(day,event,page,course,difficulty,fleet,rules,drill,outcome) DO UPDATE SET n=n+1,duration_total=duration_total+excluded.duration_total').bind(day,p.event,p.page??'',p.course??'',p.difficulty??'',p.fleet??0,p.rules??'',p.drill??'',p.outcome??'',p.duration??0);
  if(p.event==='outback_open'||(['home_view','game_open'].includes(p.event)&&Object.hasOwn(p,'source'))){
   const game={outback_open:'outback-enquiries',home_view:'markroom-home',game_open:'markroom'}[p.event];
   // Atomic daily page-open and broad referrer-source totals. No raw hostname,
   // referer URL, player name or browser/session identifier is persisted.
   const source=env.ANALYTICS_DB.prepare("INSERT INTO daily_referrers(day,game,source,n) VALUES(?,?,?,1) ON CONFLICT(day,game,source) DO UPDATE SET n=n+1").bind(day,game,p.source);
   await env.ANALYTICS_DB.batch([summary,source]);
  }else await summary.run();
  return empty(204);
 }catch{return empty(503)}
}
export async function analyticsRoute(req,env){
 const u=new URL(req.url),path=u.pathname;
 if(path.startsWith('/admin/analytics'))return empty(404);
 if(path!=='/api/events'&&path!=='/api/analytics-policy')return null;
 if(u.hostname!==HOST||u.protocol!=='https:')return empty(404);
 if(path==='/api/analytics-policy')return req.method==='GET'?response(JSON.stringify({mode:policy(req,env)}),200,{'content-type':'application/json'}):empty(405);
 return ingest(req,env);
}
export async function prune(env){if(env.ANALYTICS_DB){await env.ANALYTICS_DB.prepare('DELETE FROM events WHERE ts<?').bind(Date.now()-180*DAY).run();await env.ANALYTICS_DB.prepare('DELETE FROM daily_statistics WHERE day<?').bind(new Date(Date.now()-180*DAY).toISOString().slice(0,10)).run();await env.ANALYTICS_DB.prepare('DELETE FROM daily_referrers WHERE day<?').bind(new Date(Date.now()-180*DAY).toISOString().slice(0,10)).run();}}
