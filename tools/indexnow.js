// Submit the live sitemap's URLs to IndexNow once a deploy is live.
// Env: INDEX_NOW (the key; required), COMMIT (wait until /play/ reports this build; optional),
//      SITE (default https://markroom.com.au), WAIT_MINUTES (default 20).
const SITE = (process.env.SITE || 'https://markroom.com.au').replace(/\/$/, '');
const KEY = (process.env.INDEX_NOW || '').trim(), COMMIT = (process.env.COMMIT || '').trim();
const WAIT = +(process.env.WAIT_MINUTES || 20) * 60e3;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = async (u) => { const r = await fetch(u, { headers: { 'cache-control': 'no-cache' }, redirect: 'follow' }); return { status: r.status, text: await r.text() }; };

async function main() {
  if (!/^[a-zA-Z0-9-]{8,128}$/.test(KEY)) throw new Error('INDEX_NOW must be 8–128 characters of a-z, A-Z, 0-9 or "-".');

  if (COMMIT) {   // Workers Builds deploys asynchronously: wait for this commit's build to be served
    const until = Date.now() + WAIT;
    for (;;) {
      const r = await get(`${SITE}/play/?v=${Date.now()}`).catch(() => ({ status: 0, text: '' }));
      const live = (r.text.match(/<meta name="markroom-build" content="([0-9a-zA-Z]+)"/) || [])[1];
      if (live === COMMIT) { console.log(`Deploy ${COMMIT.slice(0, 12)} is live.`); break; }
      if (Date.now() > until) throw new Error(`Timed out waiting for ${COMMIT.slice(0, 12)} (live: ${live || 'unknown'}). Nothing submitted.`);
      console.log(`Waiting for deploy (live build: ${live ? live.slice(0, 12) : 'unknown'})…`); await sleep(20e3);
    }
  }

  const kf = await get(`${SITE}/${KEY}.txt`);
  if (kf.status !== 200 || kf.text.trim() !== KEY) throw new Error(`Key file ${SITE}/<key>.txt returned ${kf.status}${kf.status === 200 ? ' with the wrong content' : ''}. Add INDEX_NOW as a secret on the Worker.`);

  const sm = await get(`${SITE}/sitemap.xml`);
  if (sm.status !== 200) throw new Error(`sitemap.xml returned ${sm.status}.`);
  const urls = [...sm.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1]);
  if (!urls.length) throw new Error('sitemap.xml lists no URLs.');

  const host = new URL(SITE).host;
  const res = await fetch('https://api.indexnow.org/indexnow', { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host, key: KEY, keyLocation: `${SITE}/${KEY}.txt`, urlList: urls }) });
  console.log(`IndexNow: HTTP ${res.status} for ${urls.length} URL(s):\n  ${urls.join('\n  ')}`);
  if (res.status !== 200 && res.status !== 202) throw new Error(`IndexNow rejected the submission: ${res.status} ${await res.text()}`);
}
main().catch(e => { console.error(`::error::${e.message}`); process.exit(1); });
