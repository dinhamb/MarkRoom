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
// Verify the signed Access assertion, never trust an identity header alone.
function bytes(s){return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0))}
const parse=s=>JSON.parse(new TextDecoder().decode(bytes(s)));
let cachedKeys=null;
export async function authorized(req,env){
 try{
  const team=env.ACCESS_TEAM_DOMAIN, aud=env.ACCESS_AUD;
  if(typeof team!=='string'||!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team)||typeof aud!=='string'||!aud)return false;
  const token=req.headers.get('cf-access-jwt-assertion')||'';
  if(token.length>16384)return false;
  const [h,p,s,...rest]=token.split('.');if(!h||!p||!s||rest.length)return false;
  const header=parse(h),claims=parse(p),issuer='https://'+team,now=Date.now()/1000;
  if(header.alg!=='RS256'||typeof header.kid!=='string'||claims.iss!==issuer||!Array.isArray(claims.aud)||!claims.aud.includes(aud)||!Number.isFinite(claims.exp)||claims.exp<=now||(claims.nbf!=null&&(!Number.isFinite(claims.nbf)||claims.nbf>now)))return false;
  if(!cachedKeys||cachedKeys.team!==team||cachedKeys.until<Date.now()||!cachedKeys.keys.some(k=>k.kid===header.kid)){
   const r=await fetch(issuer+'/cdn-cgi/access/certs',{redirect:'error'});if(!r.ok)return false;
   const data=await r.json();if(!Array.isArray(data.keys))return false;
   cachedKeys={team,until:Date.now()+300000,keys:data.keys};
  }
  const jwk=cachedKeys.keys.find(k=>k.kid===header.kid&&k.kty==='RSA');if(!jwk)return false;
  const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  return crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,bytes(s),new TextEncoder().encode(h+'.'+p));
 }catch{return false}
}
export async function report(db,days,now=Date.now()){
 const since=now-days*DAY;
 const batch=await db.batch([
 db.prepare('SELECT event,COUNT(*) AS events,COUNT(DISTINCT visitor) AS browsers FROM events WHERE ts>=? AND ts<=? GROUP BY event ORDER BY event').bind(since,now),
 db.prepare("SELECT s.course,COUNT(DISTINCT s.attempt) AS starts,COUNT(DISTINCT c.attempt) AS finishes FROM events s LEFT JOIN events c ON c.attempt=s.attempt AND c.visitor=s.visitor AND c.event='race_complete' AND c.ts>=s.ts AND c.ts<=? WHERE s.event='race_start' AND s.ts>=? AND s.ts<=? GROUP BY s.course ORDER BY starts DESC").bind(now,since,now),
 db.prepare("SELECT s.drill,COUNT(DISTINCT s.attempt) AS starts,COUNT(DISTINCT c.attempt) AS completed,COUNT(DISTINCT CASE WHEN c.outcome='passed' THEN c.attempt END) AS passed FROM events s LEFT JOIN events c ON c.attempt=s.attempt AND c.visitor=s.visitor AND c.event='drill_complete' AND c.ts>=s.ts AND c.ts<=? WHERE s.event='drill_start' AND s.ts>=? AND s.ts<=? GROUP BY s.drill ORDER BY starts DESC").bind(now,since,now),
 db.prepare("WITH first_open AS (SELECT visitor,MIN(ts) AS first FROM events WHERE event='game_open' GROUP BY visitor), cohort AS (SELECT visitor,first FROM first_open WHERE first>=? AND (CAST(first/86400000 AS INTEGER)+8)*86400000<=?) SELECT COUNT(*) AS eligible,COALESCE(SUM(CASE WHEN EXISTS(SELECT 1 FROM events e WHERE e.visitor=cohort.visitor AND e.event='game_open' AND e.ts>=(CAST(cohort.first/86400000 AS INTEGER)+7)*86400000 AND e.ts<(CAST(cohort.first/86400000 AS INTEGER)+8)*86400000) THEN 1 ELSE 0 END),0) AS returned FROM cohort").bind(since,now),
 db.prepare("SELECT difficulty, fleet, rules, COUNT(*) AS starts FROM events WHERE event='race_start' AND ts>=? AND ts<=? GROUP BY difficulty,fleet,rules ORDER BY starts DESC").bind(since,now),
 db.prepare("SELECT date(ts/1000,'unixepoch') AS day,event,COUNT(*) AS events FROM events WHERE ts>=? AND ts<=? GROUP BY day,event ORDER BY day,event").bind(since,now),
 db.prepare("WITH landing AS (SELECT visitor,session,MIN(ts) AS first FROM events WHERE event='home_view' AND ts>=? AND ts<=? GROUP BY visitor,session) SELECT COUNT(*) AS visits,COALESCE(SUM(CASE WHEN EXISTS(SELECT 1 FROM events g WHERE g.visitor=landing.visitor AND g.session=landing.session AND g.event='game_open' AND g.ts>=landing.first AND g.ts<=?) THEN 1 ELSE 0 END),0) AS opened,COALESCE(SUM(CASE WHEN EXISTS(SELECT 1 FROM events g WHERE g.visitor=landing.visitor AND g.session=landing.session AND g.event='game_open' AND g.ts>=landing.first AND g.ts<=? AND EXISTS(SELECT 1 FROM events s WHERE s.visitor=g.visitor AND s.session=g.session AND s.event IN ('race_start','drill_start') AND s.ts>=g.ts AND s.ts<=?)) THEN 1 ELSE 0 END),0) AS played FROM landing").bind(since,now,now,now,now)
 ]);
 const [events,courses,drills,retention,settings,daily,funnel]=batch.map(x=>x.results);
 return {days,events,courses,drills,retention:retention[0],settings,daily,funnel:funnel[0]};
}
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pct=(a,b)=>b?(100*a/b).toFixed(1)+'%':'—';
function table(rows,cols){return '<table><thead><tr>'+cols.map(c=>'<th>'+esc(c[0])+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+cols.map(c=>'<td>'+esc(r[c[1]])+'</td>').join('')+'</tr>').join('')+'</tbody></table>'}
function dashboard(d){
 const count=e=>d.events.find(x=>x.event===e)?.events||0, people=e=>d.events.find(x=>x.event===e)?.browsers||0;
 const starts=d.courses.reduce((n,x)=>n+x.starts,0),fin=d.courses.reduce((n,x)=>n+x.finishes,0);
 const kpis=[['Landing → player',pct(d.funnel.played,d.funnel.visits)],['Game opens',count('game_open')],['Race-starting browsers',people('race_start')],['Race attempts',starts],['Race completion',pct(fin,starts)],['Day 7 return',pct(d.retention.returned,d.retention.eligible)],['Hearing completions',count('hearing_complete')]];
 return '<!doctype html><html lang="en-AU"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>MarkRoom Product Intelligence</title><style>body{font:15px/1.5 system-ui;color:#0e2a3b;background:#eef5f7;max-width:1050px;margin:2rem auto;padding:0 1rem}a{color:#123e75}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px}article{padding:16px;background:white;border-radius:10px}strong{display:block;font-size:30px}table{border-collapse:collapse;width:100%;background:white}th,td{text-align:left;border-bottom:1px solid #ddd;padding:8px}th{background:#123e75;color:white}.scroll{overflow:auto}</style><h1>MarkRoom Product Intelligence</h1><p>Private · consenting browsers only · UTC · last '+d.days+' days</p><p><a href="?days=7">7 days</a> · <a href="?days=30">30 days</a> · <a href="?days=90">90 days</a> · <a href="/admin/analytics.csv?days='+d.days+'">Export daily aggregate CSV</a></p><section>'+kpis.map(([a,b])=>'<article>'+esc(a)+'<strong>'+esc(b)+'</strong></article>').join('')+'</section><p>Day 7: '+d.retention.returned+' of '+d.retention.eligible+' eligible browsers, based on first observed game open within retained history. Race completion matches attempts started in the period to player finishes; recently started races may not have finished. Events are best-effort and can be blocked or fabricated. Cloudflare Web Analytics is separate.</p><h2>Landing funnel (same tab session)</h2><p>'+d.funnel.visits+' landing sessions → '+d.funnel.opened+' game opens → '+d.funnel.played+' race or drill starts. Direct game entries are excluded.</p><h2>Event activity</h2>'+table(d.events,[['Event','event'],['Events','events'],['Browsers','browsers']])+'<h2>Race courses</h2>'+table(d.courses,[['Course','course'],['Starts','starts'],['Finishes','finishes']])+'<h2>Drills</h2>'+table(d.drills,[['Drill','drill'],['Starts','starts'],['Completed','completed'],['Passed','passed']])+'<h2>Race settings</h2><div class="scroll">'+table(d.settings,[['Difficulty','difficulty'],['Fleet','fleet'],['Rules','rules'],['Starts','starts']])+'</div></html>';
}
export async function analyticsRoute(req,env){
 const u=new URL(req.url),path=u.pathname;
 if(path!=='/api/events'&&!path.startsWith('/admin/analytics'))return null;
 if(u.hostname!==HOST||u.protocol!=='https:')return empty(404);
 if(path==='/api/events')return ingest(req,env);
 if(!['/admin/analytics','/admin/analytics/','/admin/analytics.csv'].includes(path))return empty(404);
 if(req.method!=='GET')return empty(405);
 if(!await authorized(req,env))return empty(403);
 if(!env.ANALYTICS_DB)return empty(503);
 const days=[7,30,90].includes(Number(u.searchParams.get('days')))?Number(u.searchParams.get('days')):30;
 try{
  const d=await report(env.ANALYTICS_DB,days);
  if(path.endsWith('.csv'))return response('day,event,events\n'+d.daily.map(x=>[x.day,x.event,x.events].join(',')).join('\n')+'\n',200,{'content-type':'text/csv; charset=utf-8','content-disposition':'attachment; filename="markroom-analytics.csv"'});
  return response(dashboard(d),200,{'content-type':'text/html; charset=utf-8','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"});
 }catch{return empty(503)}
}
export async function prune(env){if(env.ANALYTICS_DB)await env.ANALYTICS_DB.prepare('DELETE FROM events WHERE ts<?').bind(Date.now()-180*DAY).run();}
