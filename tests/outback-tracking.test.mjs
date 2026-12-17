import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Script} from 'node:vm';

const file=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const html=file('public/games/outback-enquiries/index.html');
const analytics=file('public/analytics.js');

test('game intro provides opt-in and runtime only reports case start and finish',()=>{
  assert.match(html,/data-analytics-consent disabled/);
  assert.match(html,/data-analytics-status aria-live="polite"/);
  assert.match(html,/<script src="\/analytics\.js" defer>/);
  assert.match(html,/function newCase\(\)\{[\s\S]*?trackGame\('outback_start'\);/);
  assert.match(html,/function end\(win,why,p\)\{[\s\S]*?trackGame\('outback_finish',\{outcome:win\?'won':'lost'\}\)/);
  assert.match(html,/function trackGame\(event,details\)\{try\{window\.MarkRoomAnalytics\?\.track/);
  // Outback's inline game remains valid without any new dependency.
  const scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
    .map(m=>m[1]).filter(Boolean);
  for(const script of scripts)assert.doesNotThrow(()=>new Script(script));
});

test('Outback referrer classification is coarse and never transmits a raw URL',()=>{
  const start=analytics.indexOf('function outbackSource(){'),end=analytics.indexOf('function track(event',start);
  assert.ok(start>=0&&end>start);
  const code=analytics.slice(start,end);
  const from=ref=>new Function('document','URL',code+'return outbackSource();')({referrer:ref},URL);
  for(const [url,source] of [
    ['','direct_unknown'],
    ['https://markroom.com.au/games/?player=Alex','markroom'],
    ['https://www.google.com/search?q=privacy','google'],
    ['https://l.facebook.com/l.php?u=abc','facebook'],
    ['https://www.reddit.com/r/sailing/','reddit'],
    ['https://bing.com/search?q=outback','bing'],
    ['https://duckduckgo.com/?q=x','duckduckgo'],
    ['https://instagram.com/p/1','instagram'],
    ['https://youtube.com/watch?v=abc','youtube'],
    ['https://private.example/user/erica?key=secret','external_other'],
    ['not a url','direct_unknown']
  ])assert.equal(from(url),source,url);
  assert.match(analytics,/track\('outback_open',\{source:outbackSource\(\)\}\)/);
  assert.doesNotMatch(code,/localStorage|sessionStorage|document\.cookie/);
});

test('homepage and sailing opens send only coarse source',()=>{
 assert.match(analytics,/track\('home_view',\{source:outbackSource\(\)\}\)/);
 assert.match(analytics,/track\('game_open',\{source:outbackSource\(\)\}\)/);
});
