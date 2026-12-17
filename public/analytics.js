(function () {
'use strict';
const key='markroom.analytics.preference.v2', legacy='markroom.analytics.v1', sid='markroom.analytics.session.v1';
let mode='off', ready=false, opened=false, preference=null, storageOK=true;
const permitted=()=>location.hostname==='markroom.com.au' && navigator.globalPrivacyControl!==true && navigator.doNotTrack!=='1';
try { preference=localStorage.getItem(key); const old=JSON.parse(localStorage.getItem(legacy)||'null'); if(preference===null&&old?.consent===false){preference='off';localStorage.setItem(key,'off');} localStorage.removeItem(legacy);sessionStorage.removeItem(sid); } catch {storageOK=false;}
const enabled=()=>permitted()&&storageOK&&ready&&mode!=='off'&&preference!=='off'&&(mode==='default'||preference==='on');
const pages=new Set(['/', '/drills/','/drills/mark-room/','/drills/race-starts/','/drills/windward-mark/','/drills/port-starboard/','/drills/room-to-tack/','/drills/windward-leeward/','/racing-rules/','/sailing-tactics/','/protest-room/','/coaches/','/boxing-day/']);
// Deliberately reduce the browser referrer to an enumerated source category.
// Never transmit the original hostname, referring page or query string.
function outbackSource(){
 try {
  if(!document.referrer)return 'direct_unknown';
  const u=new URL(document.referrer);
  if(u.protocol!=='http:'&&u.protocol!=='https:')return 'direct_unknown';
  const host=u.hostname.toLowerCase().replace(/^www\./,'');
  if(host==='markroom.com.au')return 'markroom';
  const from=domain=>host===domain||host.endsWith('.'+domain);
  if(host==='google.com'||host.startsWith('google.')||host.includes('.google.'))return 'google';
  if(from('bing.com'))return 'bing';
  if(from('duckduckgo.com'))return 'duckduckgo';
  if(from('reddit.com'))return 'reddit';
  if(from('facebook.com')||from('fb.com'))return 'facebook';
  if(from('instagram.com'))return 'instagram';
  if(from('youtube.com')||from('youtu.be'))return 'youtube';
  return 'external_other';
 }catch{return 'direct_unknown'}
}
function track(event,details={}) {try{if(!enabled())return false;const {attempt,...rest}=details;const body=JSON.stringify({event,...rest,consent:preference==='on'});fetch('/api/events',{method:'POST',headers:{'Content-Type':'application/json'},body,keepalive:true,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'}).catch(()=>{});return true;}catch{return false;}}
function open(){if(opened||!enabled())return;const p=location.pathname;if(p==='/play/')opened=track('game_open',{source:outbackSource()});else if(p==='/games/outback-enquiries/')opened=track('outback_open',{source:outbackSource()});else if(p==='/')opened=track('home_view',{source:outbackSource()});else if(pages.has(p))opened=track('guide_view',{page:p});}
function sync(){document.querySelectorAll('[data-analytics-consent]').forEach(el=>{el.checked=enabled();el.disabled=!ready||!permitted()||!storageOK||mode==='off';});document.querySelectorAll('[data-analytics-status]').forEach(el=>{el.textContent=!ready?'Checking settings…':enabled()?'Statistics on — switch off at any time.':'Statistics off.';});}
function choose(on){preference=on?'on':'off';try{localStorage.setItem(key,preference);}catch{storageOK=false;}sync();open();}
document.addEventListener('change',e=>{if(e.target.matches('[data-analytics-consent]'))choose(e.target.checked);});
document.addEventListener('click',e=>{const a=e.target.closest?.('a[href="/play/"],a[href^="/play/#"]');if(a&&pages.has(location.pathname))track('play_click',{page:location.pathname});});
window.addEventListener('storage',e=>{if(e.key===key||e.key===null){try{preference=localStorage.getItem(key);}catch{storageOK=false;}sync();open();}});
window.MarkRoomAnalytics={track,attempt:()=>enabled()?true:null,sync};
sync();
if(permitted()&&storageOK)fetch('/api/analytics-policy',{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'}).then(r=>r.ok?r.json():null).then(p=>{mode=['default','consent'].includes(p?.mode)?p.mode:'off';}).catch(()=>{}).finally(()=>{ready=true;sync();open();});else{ready=true;sync();}
if(location.pathname==='/play/'){window.addEventListener('error',e=>{if(e instanceof ErrorEvent)track('game_error',{outcome:'runtime'});});window.addEventListener('unhandledrejection',()=>track('game_error',{outcome:'promise'}));}
})();
