(function () {
'use strict';
const key='markroom.analytics.v1', sidKey='markroom.analytics.session.v1';
let opened=false;
const allowed=()=>location.hostname==='markroom.com.au' && navigator.globalPrivacyControl!==true && navigator.doNotTrack!=='1';
function read(){try{return JSON.parse(localStorage.getItem(key)||'null')}catch{return null}}
function uuid(){return crypto.randomUUID()}
function session(){let s=sessionStorage.getItem(sidKey);if(!s){s=uuid();sessionStorage.setItem(sidKey,s)}return s}
function enabled(){try{return allowed()&&read()?.consent===true&&typeof read()?.visitor==='string'}catch{return false}}
function track(event,details={}){try{
  if(!enabled())return false;
  const p=read(), body=JSON.stringify({id:uuid(),visitor:p.visitor,session:session(),event,...details});
  fetch('/api/events',{method:'POST',headers:{'Content-Type':'application/json'},body,keepalive:true,credentials:'same-origin',cache:'no-store'}).catch(()=>{});
  return true;
}catch{return false}}
function open(){if(opened||!enabled())return;const event=location.pathname==='/play/'?'game_open':location.pathname==='/'?'home_view':null;if(event)opened=track(event);}
function sync(){document.querySelectorAll('[data-analytics-consent]').forEach(el=>{el.checked=enabled();el.disabled=!allowed();});}
function consent(on){try{
 if(on&&allowed()){const existing=read();localStorage.setItem(key,JSON.stringify({consent:true,visitor:existing?.consent&&existing.visitor?existing.visitor:uuid()}));open();}
 else{localStorage.setItem(key,JSON.stringify({consent:false}));sessionStorage.removeItem(sidKey);opened=false;}
}catch{}sync();}
document.querySelectorAll('[data-analytics-consent]').forEach(el=>el.addEventListener('change',()=>consent(el.checked)));
if(location.pathname==='/')document.querySelectorAll('a[href="/play/"],a[href^="/play/#"]').forEach(el=>el.addEventListener('click',()=>track('play_click')));
window.addEventListener('storage',e=>{if(e.key===key){sync();if(!enabled())opened=false;else open();}});
window.MarkRoomAnalytics={track,attempt(){try{return enabled()?uuid():null}catch{return null}}};
sync();open();
if(location.pathname==='/play/'){
 window.addEventListener('error',e=>{if(e instanceof ErrorEvent)track('game_error',{outcome:'runtime'});});
 window.addEventListener('unhandledrejection',()=>track('game_error',{outcome:'promise'}));
}
})();
