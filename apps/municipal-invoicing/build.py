"""Assemble the single offline HTML file into dist/: python3 build.py [output file name]."""
import base64, json, pathlib, sys
ROOT = pathlib.Path(__file__).parent
N = ROOT / 'node_modules'
src = lambda p: (ROOT / 'src' / p).read_text(encoding='utf-8')
b64 = lambda p: base64.b64encode((ROOT / 'fonts' / p).read_bytes()).decode()
fonts_css = '\n'.join(
    f"@font-face{{font-family:'Plex Arabic';font-weight:{w};font-style:normal;font-display:block;src:url(data:font/woff2;base64,{b64(f'ui-{w}.woff2')}) format('woff2');}}"
    for w in (400, 500, 700))
font_data = json.dumps({k: b64(v) for k, v in {
    'amiriR': 'pdf-amiri-regular.ttf', 'amiriB': 'pdf-amiri-bold.ttf',
    'carlitoR': 'pdf-carlito-regular.ttf', 'carlitoB': 'pdf-carlito-bold.ttf'}.items()})
example = (ROOT / 'config/example-settings.json').read_text(encoding='utf-8')
html = src('index.html')
def guard(js):  # a literal "</script" inside a bundle would end the tag early
    return js.replace('</script', '<\\/script')
parts = {
    '{{FONTS_CSS}}': fonts_css, '{{CSS}}': src('app.css'),
    '{{PDFLIB}}': guard((N / 'pdf-lib/dist/pdf-lib.min.js').read_text(encoding='utf-8')),
    '{{FONTKIT}}': guard((N / '@pdf-lib/fontkit/dist/fontkit.umd.min.js').read_text(encoding='utf-8')),
    '{{BIDI}}': guard((N / 'bidi-js/dist/bidi.min.js').read_text(encoding='utf-8')),
    '{{FONT_DATA}}': font_data, '{{EXAMPLE_SETTINGS}}': example,
    '{{CORE}}': src('core.js'), '{{DOCS}}': src('docs.js'), '{{UI}}': src('ui.js'),
}
for k, v in parts.items():
    assert html.count(k) == 1, k
    html = html.replace(k, v)
demo = ROOT / 'src' / 'demo.js'  # optional: in-memory demo mode, active only with ?demo in the URL
if demo.exists():
    head, _, tail = html.rpartition('</body>')
    html = head + '<script>' + guard(demo.read_text(encoding='utf-8')) + '</script>\n</body>' + tail
out = ROOT / 'dist' / (sys.argv[1] if len(sys.argv) > 1 else 'Municipal-Invoicing.html')
out.parent.mkdir(exist_ok=True)
out.write_text(html, encoding='utf-8')
print(out, round(out.stat().st_size / 1024), 'KB')
