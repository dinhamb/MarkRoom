// Build the single-file game: src/template.html with sim.js, jury.js and ui.js inlined -> public/play/index.html
// Also stamps the commit into <meta name="markroom-build"> so tooling can tell when a deploy has gone live.
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');
const root = path.resolve(__dirname, '..'), src = f => fs.readFileSync(path.join(root, 'src', f), 'utf8');
let commit = process.env.WORKERS_CI_COMMIT_SHA || '';
if (!commit) { try { commit = execSync('git rev-parse HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (e) { commit = 'local'; } }
// split/join rather than replace(): the sources contain "$" sequences that replace() would interpret
const html = src('template.html')
  .split('<head>').join(`<head>\n<meta name="markroom-build" content="${commit.replace(/[^0-9a-zA-Z]/g, '')}">`)
  .split('/*SIM*/').join(src('sim.js') + '\n' + src('jury.js')).split('/*ANALYTICS*/').join(fs.readFileSync(path.join(root, 'public/analytics.js'), 'utf8')).split('/*UI*/').join(src('ui.js'));
const out = path.join(root, 'public', 'play', 'index.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log(`public/play/index.html: ${html.length.toLocaleString()} bytes, build ${commit.slice(0, 12)}`);
