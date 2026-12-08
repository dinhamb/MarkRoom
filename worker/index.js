// MarkRoom edge worker. Serves the static site from public/ (env.ASSETS) and keeps every host other than the
// canonical one out of search engines: preview URLs, workers.dev and anything else get X-Robots-Tag: noindex and a
// robots.txt that disallows everything. Also serves the IndexNow key file from the INDEX_NOW secret.
const CANONICAL_HOST = 'markroom.com.au';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const production = url.hostname === CANONICAL_HOST;

    if (production && env.INDEX_NOW && url.pathname === `/${env.INDEX_NOW}.txt`) {
      return new Response(env.INDEX_NOW, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
    }
    if (!production && url.pathname === '/robots.txt') {
      return new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain; charset=utf-8', 'x-robots-tag': 'noindex, nofollow' } });
    }

    const res = await env.ASSETS.fetch(request);
    if (production) return res;
    const out = new Response(res.body, res);
    out.headers.set('x-robots-tag', 'noindex, nofollow');
    return out;
  },
};
