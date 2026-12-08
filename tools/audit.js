// Production audit: status codes, redirects, canonical URLs, robots/sitemap, preview noindex, DNSSEC and analytics.
// Env: SITE (default https://markroom.com.au), PREVIEW_URL (optional: a preview deployment to check),
//      INDEX_NOW (optional: checks the key file). Exits 1 if any check fails; warnings don't fail.
const fs = require('fs');
const SITE = (process.env.SITE || 'https://markroom.com.au').replace(/\/$/, '');
const HOST = new URL(SITE).host, rows = [];
const add = (status, check, detail) => { rows.push({ status, check, detail }); };
const pass = (c, d = '') => add('pass', c, d), fail = (c, d = '') => add('FAIL', c, d), warn = (c, d = '') => add('warn', c, d);
const req = (u, o = {}) => fetch(u, Object.assign({ redirect: 'manual', headers: { 'user-agent': 'MarkRoom-audit/1', 'cache-control': 'no-cache' } }, o));

async function expectRedirect(from, to, codes = [301, 308], soft = false) {
  try {
    const r = await req(from), loc = r.headers.get('location');
    const dest = loc ? new URL(loc, from).href : null;
    (codes.includes(r.status) && dest === to ? pass : soft ? warn : fail)(`${from} redirects`, `${r.status} → ${dest || 'none'} (want ${codes.join('/')} → ${to})`);
  } catch (e) { fail(`${from} redirects`, e.message); }
}
async function page(path, canonical, opts = {}) {
  const u = SITE + path;
  try {
    const r = await req(u), body = await r.text(), ct = r.headers.get('content-type') || '';
    if (r.status !== 200) return fail(`${path} returns 200`, `${r.status}`), null;
    pass(`${path} returns 200`, ct);
    if (canonical) {
      const c = (body.match(/<link rel="canonical" href="([^"]+)"/) || [])[1];
      (c === canonical ? pass : fail)(`${path} canonical`, c || 'missing');
    }
    const xr = r.headers.get('x-robots-tag') || '', mr = (body.match(/<meta name="robots" content="([^"]+)"/) || [])[1] || '';
    if (!opts.noindexOk) (/noindex/i.test(xr + mr) ? fail : pass)(`${path} indexable`, xr || mr ? `x-robots-tag: ${xr || '-'}, meta: ${mr || '-'}` : 'no noindex');
    return { r, body };
  } catch (e) { fail(`${path} returns 200`, e.message); return null; }
}
async function doh(name, type) {
  const r = await fetch(`https://dns.google/resolve?name=${name}&type=${type}&do=1`); return r.json();
}

async function main() {
  // HTTPS and host redirects
  await expectRedirect(`http://${HOST}/`, `${SITE}/`, [301, 308]);
  await expectRedirect(`https://www.${HOST}/`, `${SITE}/`, [301, 308]);
  await expectRedirect(`http://www.${HOST}/`, `${SITE}/`, [301, 308], true);   // a two-hop chain is acceptable
  await expectRedirect(`${SITE}/play`, `${SITE}/play/`, [301, 307, 308]);
  await expectRedirect(`${SITE}/index.html`, `${SITE}/`, [301, 307, 308]);

  // Pages
  const home = await page('/', `${SITE}/`), play = await page('/play/', `${SITE}/play/`);
  for (const [p, x] of [['/', home], ['/play/', play]]) if (x) {
    const beacon = /static\.cloudflareinsights\.com\/beacon(\.min)?\.js/.test(x.body);
    (beacon ? pass : warn)(`${p} analytics beacon`, beacon ? 'Cloudflare Web Analytics beacon present' : 'no beacon in HTML: confirm page views are arriving in the Web Analytics dashboard');
  }
  try { const r = await req(`${SITE}/this-page-does-not-exist-${Date.now()}`); (r.status === 404 ? pass : fail)('Unknown path returns 404', `${r.status}`); } catch (e) { fail('Unknown path returns 404', e.message); }

  // robots.txt and sitemap.xml
  try {
    const r = await req(`${SITE}/robots.txt`), t = await r.text();
    (r.status === 200 && /Sitemap:\s*https:\/\/markroom\.com\.au\/sitemap\.xml/i.test(t) && !/Disallow:\s*\/\s*$/m.test(t) ? pass : fail)('robots.txt', `${r.status}${/Disallow:\s*\/\s*$/m.test(t) ? ', disallows everything' : ''}`);
  } catch (e) { fail('robots.txt', e.message); }
  try {
    const r = await req(`${SITE}/sitemap.xml`), t = await r.text(), urls = [...t.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1]);
    (r.status === 200 && urls.length ? pass : fail)('sitemap.xml', `${r.status}, ${urls.length} URL(s)`);
    for (const u of urls) {
      const x = await req(u), b = await x.text(), c = (b.match(/<link rel="canonical" href="([^"]+)"/) || [])[1];
      (x.status === 200 && c === u ? pass : fail)(`sitemap URL ${new URL(u).pathname}`, `${x.status}, canonical ${c || 'missing'}`);
    }
  } catch (e) { fail('sitemap.xml', e.message); }

  // IndexNow key file
  if (process.env.INDEX_NOW) {
    const k = process.env.INDEX_NOW.trim();
    try { const r = await req(`${SITE}/${k}.txt`), t = (await r.text()).trim(); (r.status === 200 && t === k ? pass : fail)('IndexNow key file', `${r.status}${r.status === 200 && t !== k ? ', wrong content' : ''}`); }
    catch (e) { fail('IndexNow key file', e.message); }
  } else warn('IndexNow key file', 'INDEX_NOW not provided, not checked');

  // Preview deployments
  if (process.env.PREVIEW_URL) {
    const pu = process.env.PREVIEW_URL.replace(/\/$/, '');
    try {
      const r = await req(pu + '/'), xr = r.headers.get('x-robots-tag') || '';
      const access = r.status === 401 || r.status === 403 || (r.status === 302 && /cloudflareaccess\.com/.test(r.headers.get('location') || ''));
      (access ? pass : warn)('Preview protected by Cloudflare Access', access ? `${r.status}` : `${r.status}: not behind Access`);
      if (!access) (/noindex/i.test(xr) ? pass : fail)('Preview has noindex', xr || 'no x-robots-tag');
    } catch (e) { fail('Preview reachable', e.message); }
  } else warn('Preview deployments', 'PREVIEW_URL not provided, not checked');

  // DNSSEC: a DS record at the parent, and a validating resolver marks answers authenticated
  try {
    const ds = await doh(HOST, 'DS'), a = await doh(HOST, 'A');
    (ds.Answer && ds.Answer.some(x => x.type === 43) ? pass : fail)('DNSSEC: DS record at .com.au', ds.Answer ? `${ds.Answer.length} record(s)` : 'none');
    (a.AD === true && a.Status === 0 ? pass : fail)('DNSSEC: answers validate (AD flag)', `AD=${a.AD}, status ${a.Status}`);
  } catch (e) { fail('DNSSEC', e.message); }

  const width = Math.max(...rows.map(r => r.check.length));
  for (const r of rows) console.log(`${r.status.padEnd(4)}  ${r.check.padEnd(width)}  ${r.detail}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const md = ['| | Check | Detail |', '|---|---|---|', ...rows.map(r => `| ${r.status === 'pass' ? '✅' : r.status === 'warn' ? '⚠️' : '❌'} | ${r.check} | ${r.detail.replace(/\|/g, '\\|')} |`)].join('\n');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Production audit: ${SITE}\n\n${md}\n`);
  }
  const failed = rows.filter(r => r.status === 'FAIL').length;
  console.log(`\n${rows.length - failed} of ${rows.length} checks passed or warned; ${failed} failed.`);
  if (failed) process.exit(1);
}
main();
