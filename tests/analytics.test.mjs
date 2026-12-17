import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {validate,analyticsRoute,policy,prune} from '../worker/analytics.mjs';
const origin='https://markroom.com.au';
const payload=(event,extra={})=>({event,consent:false,...extra});
const post=(p,country,host=origin,headers={})=>{const req=new Request(host+'/api/events',{method:'POST',headers:{origin,'content-type':'application/json',...headers},body:JSON.stringify(p)});if(country)Object.defineProperty(req,'cf',{value:{country}});return req;};
function db(){const sqlite=new DatabaseSync(':memory:');for(const p of ['0001_analytics.sql','0002_daily_statistics.sql','0003_outback_referrers.sql'])sqlite.exec(readFileSync(new URL('../migrations/'+p,import.meta.url),'utf8'));return {sqlite,prepare(sql){const s=sqlite.prepare(sql);return{bind(...args){return{run:async()=>s.run(...args)}}}},async batch(stmts){sqlite.exec('BEGIN');try{const result=[];for(const stmt of stmts)result.push(await stmt.run());sqlite.exec('COMMIT');return result;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};}
test('strict allowlist rejects identifiers and unexpected details',()=>{assert.equal(validate(payload('game_open')),true);for(const field of ['visitor','session','attempt','id','ip','email'])assert.equal(validate(payload('game_open',{[field]:'x'})),false);assert.equal(validate(payload('guide_view',{page:'/drills/mark-room/'})),true);assert.equal(validate(payload('guide_view',{page:'/arbitrary'})),false);assert.equal(validate(payload('toString')),false);assert.equal(validate(payload('race_complete',{course:'WL',difficulty:'hard',fleet:6,rules:'protest',duration:42,outcome:'finished'})),true);});
test('country policy, privacy overrides and daily aggregation',async()=>{const d=db(),env={ANALYTICS_DB:d,ANALYTICS_DEFAULT_COUNTRIES:'AU'},p=payload('game_open');assert.equal(policy(post(p,'AU'),{}),'consent');assert.equal(policy(post(p,'AU'),env),'default');assert.equal(policy(post(p,'GB'),env),'consent');assert.equal(policy(post(p,undefined,origin,{'cf-ipcountry':'AU'}),env),'consent');for(const country of [undefined,'GB','FR'])assert.equal((await analyticsRoute(post(p,country),env)).status,204);assert.equal(d.sqlite.prepare('SELECT COUNT(*) n FROM daily_statistics').get().n,0);for(let i=0;i<2;i++)assert.equal((await analyticsRoute(post(p,'AU'),env)).status,204);assert.equal((await analyticsRoute(post({...p,consent:true},'FR'),env)).status,204);assert.equal(d.sqlite.prepare('SELECT n FROM daily_statistics').get().n,3);assert.equal(d.sqlite.prepare('SELECT COUNT(*) n FROM events').get().n,0);for(const h of [{'sec-gpc':'1'},{dnt:'1'}])assert.equal((await analyticsRoute(post(p,'AU',origin,h),env)).status,204);assert.equal(d.sqlite.prepare('SELECT n FROM daily_statistics').get().n,3);assert.equal((await analyticsRoute(post(p,'AU','https://preview.workers.dev'),env)).status,404);assert.equal((await analyticsRoute(post(p,'AU',origin,{origin:'https://other.test'}),env)).status,403);assert.equal((await analyticsRoute(post({...p,extra:'x'.repeat(3000)},'AU'),env)).status,400);assert.equal((await analyticsRoute(new Request(origin+'/admin/analytics'),env)).status,404);});
test('daily and legacy retention',async()=>{const d=db();d.sqlite.exec("INSERT INTO daily_statistics(day,event,n) VALUES('2000-01-01','game_open',1);");await prune({ANALYTICS_DB:d});assert.equal(d.sqlite.prepare('SELECT COUNT(*) n FROM daily_statistics').get().n,0);});


test('Outback source allowlist rejects URLs, IDs, and arbitrary text',()=>{
  assert.equal(validate(payload('outback_open',{source:'google'})),true);
  assert.equal(validate(payload('outback_start')),true);
  assert.equal(validate(payload('outback_finish',{outcome:'won'})),true);
  assert.equal(validate(payload('outback_finish',{outcome:'lost'})),true);
  for(const bad of ['https://google.com/path?user=private','private.example','google.com','',null,'aus','google/visitors'])
    assert.equal(validate(payload('outback_open',{source:bad})),false,String(bad));
  for(const unwanted of ['visitor','session','player_name','case_id','referrer','referrer_host','query'])
    assert.equal(validate(payload('outback_open',{source:'reddit',[unwanted]:'sensitive'})),false,unwanted);
  assert.equal(validate(payload('outback_finish',{outcome:'arrested'})),false);
  assert.equal(validate(payload('outback_start',{source:'google'})),false);
});

test('Outback daily opens/sources and wins/losses aggregate atomically without visitor records',async()=>{
  const d=db(),env={ANALYTICS_DB:d,ANALYTICS_DEFAULT_COUNTRIES:'AU'};
  for(const source of ['reddit','reddit','markroom','direct_unknown']){
    assert.equal((await analyticsRoute(post(payload('outback_open',{source}), 'AU'),env)).status,204);
  }
  for(let i=0;i<3;i++)assert.equal((await analyticsRoute(post(payload('outback_start'),'AU'),env)).status,204);
  for(const outcome of ['won','lost','won']){
    assert.equal((await analyticsRoute(post(payload('outback_finish',{outcome}),'AU'),env)).status,204);
  }
  const events=d.sqlite.prepare("SELECT event,outcome,n FROM daily_statistics WHERE event LIKE 'outback_%' ORDER BY event,outcome").all();
  assert.deepEqual(events.map(x=>[x.event,x.outcome,x.n]),[
    ['outback_finish','lost',1],['outback_finish','won',2],['outback_open','',4],['outback_start','',3]
  ]);
  const sources=d.sqlite.prepare("SELECT game,source,n FROM daily_referrers ORDER BY source").all();
  assert.deepEqual(sources.map(x=>[x.game,x.source,x.n]),[
    ['outback-enquiries','direct_unknown',1],['outback-enquiries','markroom',1],['outback-enquiries','reddit',2]
  ]);
  assert.equal(d.sqlite.prepare('SELECT COUNT(*) n FROM events').get().n,0);
  // The default policy without explicit AU owner approval is opt-in only.
  assert.equal((await analyticsRoute(post(payload('outback_open',{source:'google'}),'AU'),{ANALYTICS_DB:d})).status,204);
  assert.equal(d.sqlite.prepare('SELECT SUM(n) n FROM daily_referrers').get().n,4);
  assert.equal((await analyticsRoute(post(payload('outback_open',{source:'google',consent:true}),'FR'),{ANALYTICS_DB:d})).status,204);
  assert.equal(d.sqlite.prepare('SELECT SUM(n) n FROM daily_referrers').get().n,5);
  for(const headers of [{'sec-gpc':'1'},{dnt:'1'}]){
    assert.equal((await analyticsRoute(post(payload('outback_open',{source:'google',consent:true}),'AU',origin,headers),env)).status,204);
  }
  assert.equal(d.sqlite.prepare('SELECT SUM(n) n FROM daily_referrers').get().n,5);
});

test('Outback source and game stats obey aggregate retention',async()=>{
  const d=db();
  d.sqlite.exec("INSERT INTO daily_referrers(day,game,source,n) VALUES('2000-01-01','outback-enquiries','google',2)");
  await prune({ANALYTICS_DB:d});
  assert.equal(d.sqlite.prepare('SELECT COUNT(*) n FROM daily_referrers').get().n,0);
});

 test('sailing and homepage sources are separate aggregate buckets; old clients remain supported',async()=>{
 const d=db(),env={ANALYTICS_DB:d,ANALYTICS_DEFAULT_COUNTRIES:'AU'};
 for(const [event,source] of [['home_view','google'],['game_open','markroom'],['game_open','reddit']]){
 assert.equal(validate(payload(event,{source})),true);
 assert.equal(validate(payload(event,{source:'https://private.example/path'})),false);
 assert.equal(validate(payload(event,{source,session:'private'})),false);
 assert.equal((await analyticsRoute(post(payload(event,{source}),'AU'),env)).status,204);
 }
 assert.equal((await analyticsRoute(post(payload('game_open'),'AU'),env)).status,204);
 assert.equal((await analyticsRoute(post(payload('home_view',{source:'bing'}),'GB'),env)).status,204);
 const rows=d.sqlite.prepare('SELECT game,source,n FROM daily_referrers ORDER BY game,source').all();
 assert.deepEqual(rows.map(x=>[x.game,x.source,x.n]),[['markroom','markroom',1],['markroom','reddit',1],['markroom-home','google',1]]);
 assert.equal(d.sqlite.prepare("SELECT n FROM daily_statistics WHERE event='game_open'").get().n,3);
 assert.equal(d.sqlite.prepare('SELECT COUNT(*) n FROM events').get().n,0);
 });
