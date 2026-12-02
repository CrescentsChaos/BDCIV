#!/usr/bin/env python3
"""Bundle index.html + style.css + app.js + data/*.json into ONE file you can double-click.

    python3 build_standalone.py            # writes bdciv-standalone.html
Re-run it after editing anything in data/ or the source files.
"""
import json, os, re

here = os.path.dirname(os.path.abspath(__file__))
rd = lambda p: open(os.path.join(here, p), encoding='utf-8').read()

names = ['meta', 'terrain', 'landmask', 'coastline', 'divisions', 'districts', 'cities', 'resources', 'lenses', 'rivers', 'hazards']
data = {n: json.load(open(os.path.join(here, 'data', n + '.json'), encoding='utf-8')) for n in names}
blob = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')

html = rd('index.html')
html = html.replace('<link rel="stylesheet" href="style.css">', '<style>\n' + rd('style.css') + '\n</style>')
html = re.sub(r'<script src="app.js"></script>',
              lambda m: '<script>window.BDCIV_DATA=' + blob + ';</script>\n<script>\n' + rd('app.js').replace('</script', '<\\/script') + '\n</script>', html)
out = os.path.join(here, 'bdciv-standalone.html')
open(out, 'w', encoding='utf-8').write(html)
print(f'wrote {out}  ({len(html)/1024:.0f} KB)')
