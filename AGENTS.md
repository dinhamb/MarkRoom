# AGENTS.md

Guidance for anyone, human or agent, changing MarkRoom. Read this before opening a pull request.

## What this is

MarkRoom (https://markroom.com.au) is a browser game for learning the Racing Rules of Sailing 2025–2028. Players race bots, protest fouls and defend their case in a protest hearing rebuilt from the recorded tracks. The game is one self-contained HTML page with no runtime dependencies, no accounts; gameplay is client-side, with a separate optional analytics backend.

## Architecture

```
src/                 the game (plain browser JavaScript, no framework, no bundler)
  sim.js             physics, wind, current, courses, bots, on-water rule calls. No DOM. Runs in Node too.
  jury.js            protest hearings: rebuilds an incident from recorded frames and decides it. No DOM.
  ui.js              canvas rendering, controls, menus, hearings UI, drills, debrief
  template.html      page shell and CSS; /*SIM*/ and /*UI*/ are where the build inlines the scripts
tools/
  build.js           inlines src/ into public/play/index.html and stamps <meta name="markroom-build">
  indexnow.js        submits the live sitemap to IndexNow once a deploy is live
  audit.js           production audit (status codes, redirects, canonicals, robots, sitemap, DNSSEC, analytics)
worker/index.js      Cloudflare Worker in front of the static assets (see below)
public/              everything served. play/index.html is generated and not committed.
tests/
  regress.js         rehears every file in tests/protests/ and compares with expected.json
  smoke.js           races every course shape and fails on a DNF or a hearing error
  protests/          protest exports from real play, used as regression cases
  *.js               analysis harnesses (jsweep, fouls, push…), run by hand
wrangler.jsonc       Worker and assets configuration
```

`sim.js` and `jury.js` are shared by the browser and the Node tests, so keep them free of DOM access.

## Build and test

Node 22 (`.nvmrc`). The only dependency is Wrangler, pinned exactly in `package.json` and `package-lock.json`.

```
npm ci
npm run build          # public/play/index.html
npm test               # protest regressions + course smoke test
npm run deploy:check   # wrangler dry run
```

If a change is meant to alter a hearing outcome, run `npm run test:update`, check the diff of `tests/protests/expected.json`, and explain each changed verdict in the pull request. An unexplained verdict change is a bug.

When a protest export (the JSON a player copies from the game) shows a wrong ruling, save it as `tests/protests/<id>.json` and add its corrected verdict to `expected.json` in the same pull request as the fix.

## Hosting and deployment

- Hosted on Cloudflare Workers with static assets. Canonical origin: `https://markroom.com.au`. `www` and `http` redirect to it (configured in Cloudflare, not in this repo).
- Workers Builds deploys automatically. Production branch `main`; build command `npm run build`; deploy command `npx wrangler deploy` (resolves to the locked Wrangler version).
- Wrangler also runs `node tools/build.js` itself before every deploy or preview (`build.command` in `wrangler.jsonc`), so the game page exists even when a build has no build command.
- Other branches get a Workers Preview (`npx wrangler preview`) at `<branch>-markroom.<subdomain>.workers.dev`. That command requires the `previews` block in `wrangler.jsonc`. Previews don't inherit production vars or secrets.
- `worker/index.js` runs on every request (`run_worker_first`). It serves assets unchanged on `markroom.com.au`. On every other host (preview URLs, `workers.dev`) it adds `X-Robots-Tag: noindex, nofollow` and serves a `robots.txt` that disallows everything. It also serves the IndexNow key file at `/<key>.txt` from the Worker secret `INDEX_NOW`, on the canonical host only.
- Preview URLs are public by default. Protect them with Cloudflare Access (it can cover all of this Worker's Previews). The worker's noindex is the fallback, not the protection.
- `public/404.html` is served with status 404 for unknown paths (`not_found_handling: 404-page`). Paths redirect to their trailing-slash form (`/play` → `/play/`).

## Search and indexing

- Every indexable page has an absolute `<link rel="canonical">` on `https://markroom.com.au/…`, a description, and Open Graph tags (image `public/og.png`, 1200×630).
- Add each new indexable page to `public/sitemap.xml`. Pages that shouldn't be indexed get `<meta name="robots" content="noindex">` and stay out of the sitemap.
- IndexNow (`.github/workflows/indexnow.yml`) runs after pushes to `main` once the repository variable `INDEXNOW_ENABLED` is `true`. It waits until `/play/` reports the pushed commit in `markroom-build`, checks the key file, then submits the sitemap's URLs. It needs the `INDEX_NOW` key both as a GitHub Actions secret and as a Worker secret, with the same value.
- The owner submits the sitemap to Google Search Console and Bing Webmaster Tools by hand, once the content is ready to be indexed.
- Rule explanations on the site are written in our own words. Don't copy text or diagrams from the Racing Rules of Sailing, the Case Book or other publications; link to World Sailing's official rules page instead.

## Branches and pull requests

- `main` is protected and always deployable: it deploys to production on every merge. Don't push to it directly.
- Work on a short-lived branch and open a pull request. CI (`.github/workflows/ci.yml`) must pass: install from the lockfile, build, built-page check, `npm test`, Wrangler dry run.
- Branches are deleted automatically after merge.
- Keep pull requests to one concern, and say in the description what the player will notice, if anything.
- Check the preview deployment on a phone-sized screen before merging anything that touches the UI.

## Things not to break

- The game stays a single self-contained page: no CDNs, web fonts, trackers or runtime dependencies. Cloudflare Web Analytics measures aggregate site traffic. Optional first-party gameplay analytics are permitted through public/analytics.js and worker/analytics.mjs only; no third-party trackers. See docs/analytics.md.
- Saved settings and drill progress live in `localStorage` under the `overlap.` prefix, and protest exports carry `"app": "overlap"`. Both predate the MarkRoom name. Keep them, or players lose their progress and old exports stop loading in the test harness.
- The game must stay playable on a phone in portrait.
- Avoid new dependencies. If one is truly needed, pin it exactly and explain why in the pull request.
