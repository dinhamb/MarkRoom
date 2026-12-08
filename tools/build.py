"""Build the single-file game: src/template.html with sim.js, jury.js and ui.js inlined -> public/play/index.html"""
from pathlib import Path
root = Path(__file__).resolve().parent.parent
src = root / 'src'
t = (src / 'template.html').read_text()
t = t.replace('/*SIM*/', (src / 'sim.js').read_text() + '\n' + (src / 'jury.js').read_text()).replace('/*UI*/', (src / 'ui.js').read_text())
out = root / 'public' / 'play' / 'index.html'
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(t)
print(f'{out.relative_to(root)}: {len(t):,} bytes')
