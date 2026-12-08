import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {validate,analyticsRoute,prune} from '../worker/analytics.mjs';
const origin='https://markroom.com.au', uuid=()=>crypto.randomUUID(),visitor=uuid(),session=uuid();
const payload=(event,extra={})=>({id:uuid(),visitor,session,event,...extra});
const post=(p,host=origin,headers={})=>new Request(host+'/api/events',{method:'POST',headers:{origin,'content-type':'application/json',...headers},body:JSON.stringify(p)});
function db(){
 const sqlite=new DatabaseSync(':memory:');sqlite.exec(readFileSync(new URL('../migrations/0001_analytics.sql',import.meta.url),'utf8'));
 const prepare=sql=>{const s=sqlite.prepare(sql);return{bind(...args){return {run:async()=>s.run(...args),all:async()=>({results:s.all(...args)})}}}};
 return {sqlite,prepare,batch:async stmts=>Promise.all(stmts.map(s=>s.all()))};
}
test('strict allowlist and rejects data leakage',()=>{
 assert.equal(validate(payload('game_open')),true);
 assert.equal(validate(payload('game_open',{email:'private'})),false);
 assert.equal(validate(payload('toString')),false);
 assert.equal(validate(payload('race_complete',{course:'WL',difficulty:'hard',fleet:6,rules:'protest',attempt:uuid(),duration:42,outcome:'finished'})),true);
 assert.equal(validate(payload('race_start',{course:'bad',difficulty:'hard',fleet:6,rules:'protest',attempt:uuid()})),false);
 for(const course of ['WL','gate','offset','offsetgate','triangle'])assert.equal(validate(payload('race_start',{course,difficulty:'hard',fleet:6,rules:'protest',attempt:uuid()})),true);
});
test('production ingest dedupes, denies previews and cross-origin, honors privacy signals',async()=>{
 const d=db(),env={ANALYTICS_DB:d},p=payload('game_open');
 assert.equal((await analyticsRoute(post(p),env)).status,204);
 assert.equal((await analyticsRoute(post(p),env)).status,204);
 assert.equal(d.sqlite.prepare('SELECT COUNT(*) n FROM events').get().n,1);
 assert.equal((await analyticsRoute(post(p,'https://preview.workers.dev'),env)).status,404);
 assert.equal((await analyticsRoute(post(p,origin,{origin:'https://other.test'}),env)).status,403);
 assert.equal((await analyticsRoute(post(payload('game_open'),origin,{'sec-gpc':'1'}),env)).status,204);
 assert.equal(d.sqlite.prepare('SELECT COUNT(*) n FROM events').get().n,1);
 assert.equal((await analyticsRoute(post({...p,extra:'x'.repeat(3000)}),env)).status,400);
 assert.equal((await analyticsRoute(new Request(origin+'/admin/analytics'),env)).status,404);
 assert.equal((await analyticsRoute(new Request(origin+'/admin/analytics.csv'),env)).status,404);
 assert.equal(await analyticsRoute(new Request(origin+'/play/'),env),null);
});
test('retention cleanup deletes only records older than 180 days',async()=>{
 const d=db(),env={ANALYTICS_DB:d},day=86400000;
 const insert=d.sqlite.prepare('INSERT INTO events(id,ts,visitor,session,event) VALUES(?,?,?,?,?)');
 insert.run(uuid(),Date.now()-181*day,visitor,session,'home_view');
 insert.run(uuid(),Date.now()-179*day,visitor,session,'home_view');
 await prune(env);
 assert.equal(d.sqlite.prepare('SELECT COUNT(*) n FROM events').get().n,1);
 assert.equal(d.sqlite.prepare('SELECT COUNT(*) n FROM events WHERE ts<?').get(Date.now()-180*day).n,0);
});
