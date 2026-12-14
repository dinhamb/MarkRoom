/* MarkRoom games collection.
   To add a game: put it in its own folder under /games/ (e.g. /games/my-game/index.html),
   add one entry to MR_GAMES below, and add this line to the game's page:
     <script src="/games/games.js" defer></script>
   The game gets a menu button automatically. To place the button yourself, add
     <button id="mr-menu" type="button" aria-label="Games menu"></button>
   where you want it; otherwise it floats in the top-left corner. */
window.MR_GAMES=[
  {title:'Outback Enquiries',href:'/games/outback-enquiries/',img:'/games/outback-enquiries/img/ulu.jpg',
   blurb:'Chase the Galah Gang town to town across Australia. Ask the locals, read the clues, get a warrant and nab the thief before Sunday 5 pm.',tags:['Geography','Detective','Kids']},
  {title:'MarkRoom',href:'/play/',img:'/og.png',
   blurb:'Race bots on the water, call fouls and argue your case in the protest room. Learn the Racing Rules of Sailing by playing them.',tags:['Sailing','Rules']}
];
(function(){
  if(document.querySelector('[data-games-hub]'))return; // the landing page lists games itself
  var G=window.MR_GAMES,here=location.pathname;
  var css='.mrg-btn{display:inline-grid;place-items:center;width:44px;height:44px;padding:0;border:1.5px solid currentColor;border-radius:12px;background:transparent;color:inherit;cursor:pointer}'+
  '.mrg-btn.mrg-float{position:fixed;top:12px;left:12px;z-index:9998;background:#0E2A3B;color:#fff;border-color:#0E2A3B;box-shadow:0 4px 14px rgba(0,0,0,.25)}'+
  '.mrg-btn i,.mrg-btn i:before,.mrg-btn i:after{display:block;width:20px;height:2.5px;border-radius:2px;background:currentColor;position:relative;content:""}'+
  '.mrg-btn i:before{position:absolute;top:-7px}.mrg-btn i:after{position:absolute;top:7px}'+
  '.mrg-btn:focus-visible,.mrg-d a:focus-visible,.mrg-x:focus-visible{outline:3px solid #FFC72C;outline-offset:2px}'+
  '.mrg-sh{position:fixed;inset:0;background:rgba(14,42,59,.45);z-index:9999;opacity:0;transition:opacity .2s}'+
  '.mrg-d{position:fixed;top:0;left:0;bottom:0;width:min(330px,86vw);background:#EEF5F7;color:#0E2A3B;z-index:10000;transform:translateX(-102%);transition:transform .22s ease-out;display:flex;flex-direction:column;font:16px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;box-shadow:4px 0 24px rgba(0,0,0,.2)}'+
  '.mrg-open .mrg-d{transform:none}.mrg-open .mrg-sh{opacity:1}'+
  '.mrg-h{display:flex;align-items:center;justify-content:space-between;padding:16px 16px 8px}.mrg-h b{font-size:20px}'+
  '.mrg-x{width:44px;height:44px;border:0;background:none;font-size:28px;line-height:1;color:inherit;cursor:pointer}'+
  '.mrg-l{list-style:none;margin:0;padding:4px 10px;overflow:auto;flex:1}.mrg-l a{display:block;padding:10px 12px;border-radius:12px;text-decoration:none;color:inherit}'+
  '.mrg-l a:hover{background:#CFE4EC}.mrg-l a[aria-current]{background:#0E2A3B;color:#fff}.mrg-l a span{display:block;font-size:13.5px;opacity:.75;margin-top:2px}'+
  '.mrg-f{padding:12px 22px 22px;border-top:1px solid #c9dbe2;display:flex;gap:18px;font-size:15px}.mrg-f a{color:inherit}'+
  '@media(prefers-reduced-motion:reduce){.mrg-d,.mrg-sh{transition:none}}';
  function init(){
    var st=document.createElement('style');st.textContent=css;document.head.appendChild(st);
    var btn=document.getElementById('mr-menu');
    if(!btn){btn=document.createElement('button');btn.className='mrg-float';document.body.appendChild(btn)}
    btn.classList.add('mrg-btn');btn.type='button';btn.setAttribute('aria-label','Games menu');btn.setAttribute('aria-expanded','false');btn.innerHTML='<i></i>';
    var wrap=document.createElement('div');wrap.hidden=true;
    wrap.innerHTML='<div class="mrg-sh"></div><nav class="mrg-d" role="dialog" aria-modal="true" aria-label="Games"><div class="mrg-h"><b>Games</b><button class="mrg-x" type="button" aria-label="Close menu">&times;</button></div><ul class="mrg-l"></ul><div class="mrg-f"><a href="/games/">All games</a><a href="/">MarkRoom home</a></div></nav>';
    var ul=wrap.querySelector('.mrg-l');
    G.forEach(function(g){var li=document.createElement('li'),a=document.createElement('a');a.href=g.href;a.textContent=g.title;var sp=document.createElement('span');sp.textContent=(g.tags||[]).join(' · ');a.appendChild(sp);if(here.indexOf(g.href)===0)a.setAttribute('aria-current','page');li.appendChild(a);ul.appendChild(li)});
    document.body.appendChild(wrap);
    function open(){wrap.hidden=false;requestAnimationFrame(function(){wrap.classList.add('mrg-open')});btn.setAttribute('aria-expanded','true');wrap.querySelector('.mrg-x').focus()}
    function close(){wrap.classList.remove('mrg-open');btn.setAttribute('aria-expanded','false');setTimeout(function(){wrap.hidden=true},230);btn.focus()}
    btn.addEventListener('click',open);wrap.querySelector('.mrg-x').addEventListener('click',close);wrap.querySelector('.mrg-sh').addEventListener('click',close);
    document.addEventListener('keydown',function(e){if(e.key==='Escape'&&!wrap.hidden)close()});
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
