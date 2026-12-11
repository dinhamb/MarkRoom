import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const ui=read('src/ui.js'), drillIds=[...ui.matchAll(/\{ id: '([a-z]+)', title:/g)].map(m=>m[1]);
test('deep links launch the actual allowlisted drill; invalid links keep menu',()=>{
 const a=ui.indexOf('function openLinkedDrill(hash)'),b=ui.indexOf('\nnewDemo();',a);
 assert.ok(a>=0&&b>a);
 const DRILLS=drillIds.map(id=>({id})),launched=[];
 const sandbox={DRILLS,startDrill:d=>launched.push(d.id),showDrills:()=>launched.push('list')};
 runInNewContext(ui.slice(a,b),sandbox);
 for(const id of drillIds)assert.equal(sandbox.openLinkedDrill('#drill='+id),true);
 assert.equal(sandbox.openLinkedDrill('#drills'),true);
 for(const invalid of ['','#drill=unknown','#drill=inside&foo=x','#drill=__proto__','#DRILL=inside'])assert.equal(sandbox.openLinkedDrill(invalid),false);
 assert.deepEqual(launched,[...drillIds,'list']);
 assert.match(ui,/newDemo\(\);\s*openLinkedDrill\(window\.location\.hash\);\s*requestAnimationFrame\(loop\)/);
});
test('indexable pages have unique canonical URLs, titles, descriptions and valid drill links',()=>{
 const sitemap=read('public/sitemap.xml');
 const urls=[...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]);
 assert.equal(new Set(urls).size,urls.length);
 const titles=new Set(),linked=new Set();
 for(const url of urls){
  const path=new URL(url).pathname;
  const html=path==='/play/'?read('src/template.html'):read('public'+path+'index.html');
  assert.ok(html.includes('<link rel="canonical" href="'+url+'"'),url);
  assert.doesNotMatch(html,/<meta name="robots" content="[^"]*noindex/i);
  const title=html.match(/<title>([^<]+)<\/title>/)?.[1];assert.ok(title&&!titles.has(title),url);titles.add(title);
  assert.match(html,/<meta name="description" content="[^"]+"/);
  for(const m of html.matchAll(/href="\/play\/#drill=([a-z]+)"/g)){assert.ok(drillIds.includes(m[1]),m[1]);linked.add(m[1]);}
  for(const m of html.matchAll(/href="(\/(?:drills|racing-rules|sailing-tactics|protest-room|coaches)\/[^"#?]*)"/g))assert.ok(existsSync(new URL('../public'+m[1]+'index.html',import.meta.url)),m[1]);
 }
 assert.deepEqual([...linked].sort(),[...drillIds].sort());
 assert.match(read('public/index.html'),/<h1>Free online sailing simulator<\/h1>/);
});
