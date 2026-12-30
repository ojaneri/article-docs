"""Shared by merit_report.py, ai_marks_report.py and similarity_report.py: reads a paper, draws the page.

Standard library only. PDF output needs an installed Chrome, Edge or Chromium; PDF input needs pdftotext.
"""
import html, os, re, shutil, subprocess, sys, tempfile, zipfile
from pathlib import Path

e = html.escape
LANG = 'en'


def tr(pt, en):
    return pt if LANG == 'pt' else en


def dec(v, n=1):
    s = f'{v:.{n}f}'
    return s.replace('.', ',') if LANG == 'pt' else s


def read(p):
    raw = Path(p).read_bytes()
    for enc in ('utf-8-sig', 'cp1252'):
        try:
            return raw.decode(enc).replace('\r\n', '\n')
        except UnicodeDecodeError:
            pass
    return raw.decode('utf-8', 'replace')


def pdf_text(p):
    exe = shutil.which('pdftotext')
    if not exe:
        raise SystemExit(f'pdftotext not found; convert {p} to text first')
    r = subprocess.run([exe, '-enc', 'UTF-8', str(p), '-'], capture_output=True, timeout=120)
    if r.returncode:
        raise SystemExit(f'pdftotext failed on {p}: {r.stderr.decode("utf-8", "replace")[:200]}')
    return r.stdout.decode('utf-8', 'replace').replace('\r\n', '\n').replace('\f', '\n\n')


def docx_blocks(p):
    x = zipfile.ZipFile(p).read('word/document.xml').decode('utf-8')
    out = []
    for m in re.finditer(r'<w:p[ >].*?</w:p>', x, re.S):
        t = html.unescape(''.join(re.findall(r'<w:t(?: [^>]*)?>([^<]*)</w:t>', m[0]))).strip()
        if t:
            out.append(('H' if re.search(r'<w:pStyle w:val="(?:Heading|Ttulo|Title)', m[0]) else 'P', t))
    return out


def _expand(p, depth=0):
    """Source with comments removed and \\input files in place."""
    t = re.sub(r'(?<!\\)%.*', '', read(p))
    if depth > 5:
        return t

    def sub(m):
        q = Path(p).parent / m[1].strip()
        q = q if q.suffix else q.with_suffix('.tex')
        return _expand(q, depth + 1) if q.exists() else ''
    return re.sub(r'\\(?:input|include)\{([^}]*)\}', sub, t)


def tex_blocks(p):
    p = Path(p)
    t = _expand(p)
    mac = {m[1]: m[2] for m in re.finditer(
        r'\\(?:newcommand|renewcommand|def)\*?\{?\\([A-Za-z]+)\}?\{((?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*)\}', t)}
    aux = p.with_suffix('.aux')
    bbl = p.with_suffix('.bbl')
    labels = dict(re.findall(r'\\newlabel\{([^}@]*)\}\{\{(.*?)\}\{\d+\}', read(aux))) if aux.exists() else {}
    num = {k: i + 1 for i, k in enumerate(re.findall(r'\\bibitem(?:\[[^\]]*\])?\{([^}]*)\}', read(bbl)))} if bbl.exists() else {}

    def ref(k):
        return re.sub(r'\\[a-zA-Z]+|[{}$ ]', '', labels.get(k, '')) or '?'

    def clean(s):
        for _ in range(4):
            s = re.sub(r'\\([A-Za-z]+)(\{\})?', lambda m: mac.get(m[1], m[0]), s)
        s = re.sub(r'\\IEEEPARstart\{(.)\}\{(.*?)\}', r'\1\2', s)
        s = re.sub(r'\\(?:cite|citep|citet|parencite|textcite)\*?(?:\[[^\]]*\])*\{([^}]*)\}',
                   lambda m: ', '.join(f'[{num.get(k.strip(), k.strip())}]' for k in m[1].split(',')), s)
        s = re.sub(r'\\eqref\{([^}]*)\}', lambda m: '(' + ref(m[1]).strip('()') + ')', s)
        s = re.sub(r'\\(?:ref|autoref|cref|Cref)\{([^}]*)\}', lambda m: ref(m[1]), s)
        s = re.sub(r'\\(?:label|bstctlcite|vspace|hspace|includegraphics)\*?(?:\[[^\]]*\])?\{[^}]*\}', '', s)
        s = re.sub(r'\\(?:begin|end)\{[^}]*\}(?:\[[^\]]*\])?|\\item\b|\\(?:noindent|maketitle|centering|small|par)\b', '', s)
        for a, b in ((r'\si{\micro\second}', 'µs'), (r'\ensuremath', ''), (r'\tau', 'τ'), (r'\times', '×'), (r'\mu', 'µ'),
                     (r'\,', ' '), ('~', ' '), ('---', '—'), ('--', '–'), (r'\_', '_'), (r'\%', '%'), (r'\&', '&'),
                     (r'\~{n}', 'ñ'), ('``', '“'), ("''", '”'), (r'\ ', ' ')):
            s = s.replace(a, b)
        for _ in range(3):
            s = re.sub(r'\\[A-Za-z]+\*?\{([^{}]*)\}', r'\1', s)
        return re.sub(r'\s+', ' ', re.sub(r'[${}\\]', '', s)).strip()

    i = t.find('\\begin{abstract}')
    i = i if i >= 0 else max(t.find('\\begin{document}'), 0)
    ends = [x for x in (t.find(k, i) for k in ('\\bibliographystyle', '\\bibliography{', '\\begin{thebibliography}',
                                             '\\printbibliography', '\\end{document}')) if x > 0]
    a = t[i:min(ends)] if ends else t[i:]
    a = re.sub(r'\\begin\{(table\*?|figure\*?|algorithm\*?|lstlisting|verbatim)\}.*?\\end\{\1\}', '', a, flags=re.S)
    a = re.sub(r'\\begin\{(equation\*?|align\*?|gather\*?)\}.*?\\end\{\1\}', tr('[equação]', '[equation]'), a, flags=re.S)
    a = re.sub(r'\\item\b', r'\n\n\\item', a)
    a = re.sub(r'(\\(?:sub)*section\*?\{[^\n]*)\n', r'\n\n\1\n\n', a)
    out = []
    for b in re.split(r'\n\s*\n', a):
        m = re.match(r'\s*\\(?:sub)*section\*?\{((?:[^{}]|\{[^{}]*\})*)\}', b)
        s = clean(m[1] if m else b)
        if s:
            out.append(('H' if m else 'P', s))
    return out


def text_blocks(t, pdf=False):
    m = list(re.finditer(r'^\s*#*\s*(?:references|bibliography|referências(?: bibliográficas)?)\s*$', t, re.I | re.M))
    if m:
        t = t[:m[-1].start()]
    if pdf:
        t = re.sub(r'(\w)-\n(\w)', r'\1\2', t)
    out = []
    for b in re.split(r'\n\s*\n|\n(?=#)|(?<=\n)(?=\s*[-*] )', t):
        b = b.strip()
        if not b or b == '---':
            continue
        h = re.match(r'#{1,6}\s+(.*)', b)
        if h:
            out.append(('H', h[1].strip()))
            b = b[h.end():].strip()
        if b:
            out.append(('P', re.sub(r'\s+', ' ', b)))
    return out


def blocks(p):
    """[(kind, text)], kind 'H' for a heading and 'P' for a paragraph or list item."""
    s = Path(p).suffix.lower()
    if s == '.tex':
        r = tex_blocks(p)
    elif s == '.docx':
        r = docx_blocks(p)
    elif s == '.pdf':
        r = text_blocks(pdf_text(p), True)
    else:
        r = text_blocks(read(p))
    if not r:
        raise SystemExit(f'no text found in {p}')
    return r


CSS = '''@page{size:A4;margin:16mm 12mm 15mm;@bottom-center{content:counter(page) " / " counter(pages);font:8pt Arial}}
body{font:10pt/1.42 Georgia,serif;color:#1a1a1a;margin:0} h1{font:bold 17pt Arial;margin:0 0 3mm} h2{font:bold 11.5pt Arial;margin:3mm 0 1mm}
h3{font:bold 12.5pt Arial;margin:6mm 0 1.5mm;break-after:avoid} p{font:9.5pt/1.45 Arial;margin:1.5mm 0}
del,mark{background:none;color:#c00000} del{text-decoration:line-through} ins{color:#0040c8;text-decoration:none;border-bottom:.6px solid #0040c8}
table.t{border-collapse:collapse;width:100%} .t>tbody>tr>td{vertical-align:top;padding:1.6mm 0} .t td:first-child{padding-right:5mm!important} tr.h{break-after:avoid}
td.s{width:42mm;font:8pt/1.35 Arial;border-left:3px solid #bbb;padding-left:3mm!important} .n{font:bold 14pt Arial} .e{color:#555;font-size:.92em} td.s ul{margin:1mm 0 0;padding-left:3.5mm}
.green{border-color:#1b7f3b!important}.green .n{color:#1b7f3b}.lime{border-color:#5a9e2f!important}.lime .n{color:#47801f}.gray{border-color:#9aa!important}.gray .n{color:#667}
.amber{border-color:#d9a400!important}.amber .n{color:#8a6800}.orange{border-color:#e06c00!important}.orange .n{color:#a84f00}.red{border-color:#c00000!important}.red .n{color:#c00000}
sup{font:bold 7pt Arial} .prop{font:8.8pt/1.4 Arial;margin:1.5mm 0 0;padding-left:3mm;border-left:2px solid #0040c8;break-inside:avoid} .new{color:#0040c8} .id{font:bold 8pt Arial;color:#888}
.k{font:8.8pt/1.35 Arial;border-collapse:collapse;margin:1mm 0 3mm;width:100%} .k td,.k th{border-bottom:1px solid #ccc;padding:1.1mm 3mm 1.1mm 0;text-align:left;vertical-align:top} .k tr{break-inside:avoid} .k thead{display:table-header-group}
.box{font:9.5pt/1.45 Arial;border:1px solid #999;padding:3mm 4mm;margin:3mm 0} .big{font:bold 22pt Arial}'''


def page(title, body, css=''):
    return (f'<!doctype html><html lang={"pt-BR" if LANG == "pt" else "en"}><meta charset=utf-8><title>{e(title)}</title>'
            f'<style>{CSS}{css}</style><body><h1>{e(title)}</h1>{body}</body></html>')


def row(text, side, color):
    return f'<tr><td>{text}</td><td class="s {color}">{side}</td></tr>'


def heading(t):
    return f'<tr class=h><td><h2>{t}</h2></td><td></td></tr>'


def table(head, rows):
    return ('<table class=k><thead><tr>' + ''.join(f'<th>{h}</th>' for h in head) + '</tr></thead><tbody>'
            + ''.join('<tr>' + ''.join(f'<td>{c}</td>' for c in r) + '</tr>' for r in rows) + '</tbody></table>')


def browser():
    env = os.environ.get('REPORT_BROWSER')
    cands = [env] if env else []
    for base in (os.environ.get(k) for k in ('ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA')):
        if base:
            cands += [base + r'\Google\Chrome\Application\chrome.exe', base + r'\Microsoft\Edge\Application\msedge.exe']
    cands += ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    cands += [shutil.which(x) for x in ('google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge')]
    return next((c for c in cands if c and os.path.exists(c)), None)


def write(doc, out):
    """Writes .html, or .pdf (keeping the .html beside it)."""
    out = Path(out).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    h = out.with_suffix('.html')
    h.write_text(doc, encoding='utf-8')
    if out.suffix.lower() != '.pdf':
        print(h)
        return
    b = browser()
    if not b:
        raise SystemExit(f'no Chrome/Edge/Chromium found; open {h} and print it to PDF')
    if out.exists():
        out.unlink()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
        subprocess.run([b, '--headless=new', '--disable-gpu', f'--user-data-dir={d}', '--no-pdf-header-footer',
                        f'--print-to-pdf={out}', h.as_uri()], capture_output=True, timeout=120)
    if not out.exists():
        raise SystemExit(f'the browser wrote no PDF; open {h} and print it')
    print(out)


def start():
    """Console in UTF-8 on Windows."""
    for s in (sys.stdout, sys.stderr):
        s.reconfigure(encoding='utf-8')
