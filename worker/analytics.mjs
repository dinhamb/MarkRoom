const HOST='markroom.com.au';
const ORIGIN='https://'+HOST;
const DAY=86400000;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const basic=['home_view','play_click','game_open','race_restart','protest_lodged','hearing_start','hearing_complete','protest_export'];
const raceFields=['course','difficulty','fleet','rules','attempt'];
const fields=Object.fromEntries([...basic.map(e=>[e,[]]),['race_start',raceFields],['race_complete',[...raceFields,'duration','outcome']],['drill_start',['drill','attempt']],['drill_complete',['drill','attempt','duration','outcome']],['game_error',['outcome']]]);
const enums={course:['WL','gate','offset','offsetgate','triangle'],difficulty:['easy','normal','hard','pro'],rules:['protest','umpire'],drill:['portlay','barge','inside','leebow','shore','luff']};
export function validate(p){
 if(!p||typeof p!=='object'||Array.isArray(p)||!Object.hasOwn(fields,p.event))return false;
 const required=['id','visitor','session','event',...fields[p.event]];
 if(Object.keys(p).length!==required.length||required.some(k=>!Object.hasOwn(p,k)))return false;
 for(const k of ['id','visitor','session','attempt'])if(k in p&&(typeof p[k]!=='string'||!UUID.test(p[k])))return false;
 for(const [k,v] of Object.entries(enums))if(k in p&&!v.includes(p[k]))return false;
 if('fleet'in p&&(!Number.isInteger(p.fleet)||p.fleet<2||p.fleet>20))return false;
 if('duration'in p&&(!Number.isInteger(p.duration)||p.duration<0||p.duration>86400))return false;
 if('outcome'in p&&!({race_complete:['finished','disqualified'],drill_complete:['passed','failed'],game_error:['runtime','promise']}[p.event]||[]).includes(p.outcome))return false;
 return true;
}
function response(body,status=200,headers={}){return new Response(body,{status,headers:{'cache-control':'private, no-store','x-robots-tag':'noindex, nofollow','x-content-type-options':'nosniff',...headers}})}
const empty=(status)=>response(null,status);
async function readLimited(req){const reader=req.body?.getReader();if(!reader)throw Error('body');let n=0;const parts=[];while(true){const {value,done}=await reader.read();if(done)break;n+=value.byteLength;if(n>2048){await reader.cancel();throw Error('size')}parts.push(value)}const buf=new Uint8Array(n);let i=0;for(const part of parts){buf.set(part,i);i+=part.length}return JSON.parse(new TextDecoder().decode(buf));}
async function ingest(req,env){
 if(req.method!=='POST')return empty(405);
 if(req.headers.get('origin')!==ORIGIN||!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||'')||req.headers.get('sec-fetch-site')==='cross-site')return empty(403);
 if(req.headers.get('sec-gpc')==='1'||req.headers.get('dnt')==='1')return empty(204);
 if(!env.ANALYTICS_DB)return empty(503);
 let p;try{p=await readLimited(req)}catch{return empty(400)}
 if(!validate(p))return empty(400);
 const now=Date.now();
 // Per-browser write cap; not authentication or a substitute for edge rate limiting.
 try{await env.ANALYTICS_DB.prepare('INSERT OR IGNORE INTO events(id,ts,visitor,session,event,course,difficulty,fleet,rules,drill,duration,outcome,attempt) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM events WHERE visitor=? AND ts>=?)<60').bind(p.id,now,p.visitor,p.session,p.event,p.course??null,p.difficulty??null,p.fleet??null,p.rules??null,p.drill??null,p.duration??null,p.outcome??null,p.attempt??null,p.visitor,now-60000).run();return empty(204)}catch{return empty(503)}
}
export async function analyticsRoute(req,env){
 const u=new URL(req.url),path=u.pathname;
 if(path.startsWith('/admin/analytics'))return empty(404);
 if(path!=='/api/events')return null;
 if(u.hostname!==HOST||u.protocol!=='https:')return empty(404);
 return ingest(req,env);
}
export async function prune(env){if(env.ANALYTICS_DB)await env.ANALYTICS_DB.prepare('DELETE FROM events WHERE ts<?').bind(Date.now()-180*DAY).run();}
