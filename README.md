# MarkRoom

A browser sailing simulator for learning the Racing Rules of Sailing (2025–2028) and racing tactics. You race against bots, protest them, and argue your case in a protest room where the jury rebuilds each incident from the recorded tracks.

Play it at [markroom.com.au](https://markroom.com.au).

## Layout

```
src/            game source
  sim.js        physics, wind and current, courses, bots, on-water rule calls
  jury.js       protest-room hearings, rebuilt from recorded frames
  ui.js         rendering, controls, menus, drills, debrief
  template.html page shell and CSS
tools/build.js  inlines the source into one file
public/         what gets deployed (static)
  index.html    landing page (redirects to /play/ for now)
  play/         the built game (generated: don't edit by hand)
tests/          Node harnesses (no dependencies)
  protests/     protest files exported from the game, used as regression cases
```

## Build and test

```
npm run build                       # writes public/play/index.html
node tests/jtest.js tests/protests/*.json   # rehear every saved protest
node tests/jsweep.js 30 hard        # jury vs on-water calls over 30 bot races
node tests/fouls.js hard 16         # foul rates by rule
node tests/coursetest.js            # every course shape finishes
```

Cloudflare rebuilds `public/play/index.html` on every deploy, so `src/` is the source of truth. The built file is also committed so the repo works without a build.

## Deploying

Deployed as a Cloudflare Worker serving static assets from `public/` (see `wrangler.jsonc`). Workers Builds settings: build command `npm run build`, deploy command `npx wrangler deploy`, root `/`, production branch `main`. The build needs only Node, no dependencies.
