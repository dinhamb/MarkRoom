// Build the single-file game: src/template.html with sim.js, jury.js and ui.js inlined -> public/play/index.html
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..'), src = f => fs.readFileSync(path.join(root, 'src', f), 'utf8');
// split/join rather than replace(): the sources contain "$" sequences that replace() would interpret
const html = src('template.html').split('/*SIM*/').join(src('sim.js') + '\n' + src('jury.js')).split('/*UI*/').join(src('ui.js'));
const out = path.join(root, 'public', 'play', 'index.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log(`public/play/index.html: ${html.length.toLocaleString()} bytes`);
