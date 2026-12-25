"""src/의 파일을 index.html 하나로 합친다: python3 build.py"""
import re, pathlib
S = pathlib.Path(__file__).parent / 'src'
def mod(name, ns=None):
    t = (S / name).read_text()
    t = re.sub(r'^import .*?;\n', '', t, flags=re.M)
    names = re.findall(r'^export (?:async )?(?:function|const) (\w+)', t, flags=re.M)
    t = re.sub(r'^export ', '', t, flags=re.M)
    # 파일마다 이름이 겹치지 않게 함수로 감싼다
    return f'/* ===== {name} ===== */\nconst {ns or "{ " + ", ".join(names) + " }"} = (() => {{\n{t}\nreturn {{ {", ".join(names)} }};\n}})();\n' if names else f'/* ===== {name} ===== */\n{t}'
js = mod('engine.js') + mod('vision.js', 'V') + mod('finish.js') + mod('app.js')
h = (S / 'index.html').read_text()
h = h.replace('<link rel="stylesheet" href="style.css">', '<style>\n' + (S / 'style.css').read_text() + '</style>')
h = h.replace('<script type="module" src="app.js"></script>', '<script type="module">\n' + js + '</script>')
assert 'src="app.js"' not in h and 'style.css"' not in h
(S.parent / 'index.html').write_text(h)
