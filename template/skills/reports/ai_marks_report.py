"""Marks of AI-style writing, paragraph by paragraph; with --revised, also what was removed (red) and inserted (blue).

  python ai_marks_report.py paper.tex [--revised new.tex] -o report.pdf [--rules rules.json] [--lang pt]

The percentage is the share of words that sit in a sentence with at least one mark. It is not a probability of AI
authorship and does not predict Turnitin. rules.json: {"Label": "regular expression", ...}, added to the built-in list.
"""
import argparse, difflib, json, re
import report_common as c

RULES = [
    (('Frase que anuncia o próprio texto', 'Sentence that announces the text itself'),
     r"\bThis (?:paper|section|article) (?:presents|proposes|makes|introduces|aims)|\bremainder of this paper|\bSections? \S+ (?:presents|reviews|reports|discusses|examines|summarizes|describes)|\bIt is (?:important|worth) (?:to note|noting)|\b[EN]est[ea] (?:artigo|seção|trabalho) (?:apresenta|propõe|busca)|\b[ÉE] importante (?:ressaltar|destacar|notar)"),
    (('Palavra inflada ou de catálogo', 'Inflated or stock word'),
     r"\b(?:crucial|pivotal|delv\w+|tapestry|testament|landscape|intricate|meticulous\w*|vibrant|key (?:role|aspect)|highlight\w*|underscor\w*|showcas\w*|comprehensive|robust|leverag\w*|seamless\w*|groundbreaking|foster\w*|garner\w*|paradigm shift|fundamental para|papel (?:crucial|fundamental)|robust[oa]s?|abrangente|inovador\w*|destaca-se|potencializ\w+)\b"),
    (('Conectivo de encaixe', 'Filler connective'),
     r"\b(?:Conversely|Furthermore|Moreover|Additionally|Consequently|Notably|Importantly|Ademais|Outrossim|Além disso|Nesse sentido|Dessa forma)\b"),
    (('Contraste "não X, mas Y"', 'Contrast "not X but Y"'),
     r"\bnot (?:just|only|merely|simply)\b|\bIt(?:'s| is) not\b[^.;]*[,;] (?:but|it)|\brather than\b|, not (?:a|an|with|from|as|one)\b|\bnão (?:apenas|só|somente)\b"),
    (('Oração com -ing pendurada', 'Dangling -ing clause'),
     r", (?:highlighting|underscoring|emphasizing|ensuring|reflecting|contributing|enabling|showcasing|fostering|reinforcing) |, (?:destacando|evidenciando|reforçando|garantindo|ressaltando) "),
    (('Autoridade vaga', 'Vague authority'),
     r"\b(?:experts (?:argue|believe)|studies (?:show|suggest)|it is widely|many researchers|especialistas (?:afirmam|apontam)|estudos (?:mostram|apontam))\b(?![^.]*\[)"),
    (('Frase de efeito ou arremate', 'Punch line or closer'),
     r"\bmatters as much as\b|\b[Tt]hat is the real\b|\b[Aa]t its core\b|\bthe real question\b|\b[Ii]n (?:conclusion|summary|essence),|\bthe future (?:looks|is) bright|\bEm (?:suma|resumo|síntese),"),
    (('Travessão como conector', 'Dash as a connector'), r"\s?—\s?"),
]
sents = lambda t: re.split(r'(?<=[.;:?!])\s+(?=[A-ZÀ-Ý(\[“"])', t)


def score(t, rules):
    n = h = 0
    why = []
    for s in sents(t):
        w = len(s.split())
        n += w
        k = [a for a, r in rules if re.search(r, s)]
        if k:
            h += w
            why += k
    return n, h, list(dict.fromkeys(why))


def align(A, B):
    n, m = len(A), len(B)
    D = [[0] * (m + 1) for _ in range(n + 1)]
    T = {}
    band = 8 + abs(n - m)
    wa, wb = [x[1].split() for x in A], [x[1].split() for x in B]
    for i in range(n + 1):
        for j in range(m + 1):
            if i == j == 0:
                continue
            o = []
            if i:
                o.append((D[i - 1][j] - .02, 'd'))
            if j:
                o.append((D[i][j - 1] - .02, 'i'))
            if i and j and abs(i - j) < band and A[i - 1][0] == B[j - 1][0]:
                r = 1 if wa[i - 1] == wb[j - 1] else difflib.SequenceMatcher(None, wa[i - 1], wb[j - 1], autojunk=False).ratio()
                if r > .2:
                    o.append((D[i - 1][j - 1] + r + .05, 'm'))
            D[i][j], T[i, j] = max(o)
    P, i, j = [], n, m
    while i or j:
        k = T[i, j]
        i -= k in 'md'
        j -= k in 'mi'
        P.append((A[i] if k in 'md' else None, B[j] if k in 'mi' else None))
    return P[::-1]


def diff(a, b):
    x, y = a.split(), b.split()
    q = [[k != 'equal', x[i1:i2], y[j1:j2]]
         for k, i1, i2, j1, j2 in difflib.SequenceMatcher(None, x, y, autojunk=False).get_opcodes()]
    i = 1
    while i < len(q) - 1:  # joins edits split by one or two equal words
        if not q[i][0] and len(q[i][1]) <= 2 and q[i - 1][0] and q[i + 1][0]:
            q[i - 1][1] += q[i][1] + q[i + 1][1]
            q[i - 1][2] += q[i][2] + q[i + 1][2]
            del q[i:i + 2]
        else:
            i += 1
    r, rem, add = [], 0, 0
    for ch, o, w in q:
        if not ch:
            r.append(c.e(' '.join(o)))
            continue
        if o:
            r.append('<del>' + c.e(' '.join(o)) + '</del>')
        if w:
            r.append('<ins>' + c.e(' '.join(w)) + '</ins>')
        rem += len(o)
        add += len(w)
    return ' '.join(r), rem, add


def marked(t, rules):
    """The text with every mark in red."""
    hit = sorted({(m.start(), m.end()) for _, r in rules for m in re.finditer(r, t)})
    out, pos = [], 0
    for a, b in hit:
        if a < pos:
            continue
        out += [c.e(t[pos:a]), '<mark>', c.e(t[a:b]), '</mark>']
        pos = b
    return ''.join(out) + c.e(t[pos:])


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('paper')
    ap.add_argument('--revised')
    ap.add_argument('--rules')
    ap.add_argument('-o', '--out', default='ai-marks-report.pdf')
    ap.add_argument('--title')
    ap.add_argument('--lang', choices=('pt', 'en'), default='en')
    a = ap.parse_args()
    c.start()
    c.LANG = a.lang
    tr = c.tr
    rules = [(tr(*n), r) for n, r in RULES]
    if a.rules:
        rules += list(json.loads(c.read(a.rules)).items())
    A = c.blocks(a.paper)
    B = c.blocks(a.revised) if a.revised else None
    pairs = align(A, B) if B else [(x, None) for x in A]
    rows, tot, changed = [], [0] * 6, 0
    pc = lambda h, n: round(100 * h / n) if n else 0
    for x, y in pairs:
        at, bt = x[1] if x else '', y[1] if y else ''
        body, rem, add = diff(at, bt) if B else (marked(at, rules), 0, 0)
        s0, s1 = score(at, rules), score(bt, rules)
        tot = [u + v for u, v in zip(tot, (s0[0], s0[1], s1[0], s1[1], rem, add))]
        changed += bool(rem + add)
        if (x or y)[0] == 'H':
            rows.append(c.heading(body))
            continue
        p0, p1 = pc(s0[1], s0[0]), pc(s1[1], s1[0])
        col = 'gray' if p0 == 0 else 'amber' if p0 < 30 else 'orange' if p0 < 70 else 'red'
        side = f'<div class=n>{p0}%</div>'
        if B:
            side += f'<div>{tr("depois", "after")} <b>{p1}%</b></div>' if y else f'<div>{tr("parágrafo retirado", "paragraph removed")}</div>'
            side += (f'<div class=e>&minus;{rem} / +{add} {tr("palavras", "words")}</div>' if rem + add
                     else f'<div class=e>{tr("sem mudança", "unchanged")}</div>')
        rows.append(c.row(body, side + '<ul>' + ''.join(f'<li>{c.e(w)}</li>' for w in s0[2]) + '</ul>', col))
    g0, g1 = 100 * tot[1] / max(tot[0], 1), 100 * tot[3] / max(tot[2], 1)
    n = lambda S, r: sum(bool(re.search(r, s)) for b in S for s in sents(b[1]))
    head = '<div class=box>' + tr(
        '<b>A porcentagem aqui não é do Turnitin</b> nem de outro detector. É a parcela das palavras que está em frases com pelo menos uma marca da lista abaixo, baseada no guia "Signs of AI writing" da Wikipédia. Ela mostra onde há vícios de estilo. Não mede a probabilidade de o texto ter sido escrito por IA e não prevê o resultado de nenhum detector.',
        '<b>This percentage does not come from Turnitin</b> or any other detector. It is the share of words in sentences with at least one mark from the list below, based on Wikipedia\'s "Signs of AI writing". It shows where the style habits are. It is not a probability of AI authorship and predicts no detector.') + '</div>'
    head += f'<table class=k style="width:auto"><tr><td><span class=big>{c.dec(g0)}%</span><br>{tr("texto original", "original text")}</td>'
    if B:
        head += (f'<td><span class=big>{c.dec(g1)}%</span><br>{tr("texto revisado", "revised text")}</td><td>'
                 + tr(f'Retiradas {tot[4]} palavras, inseridas {tot[5]}.<br>Mudaram {changed} de {len(pairs)} blocos.',
                      f'{tot[4]} words removed, {tot[5]} inserted.<br>{changed} of {len(pairs)} blocks changed.') + '</td>')
    head += '</tr></table>'
    head += c.table([tr('Marca', 'Mark'), tr('Frases', 'Sentences')] + ([tr('Depois', 'After')] if B else []),
                    [[c.e(k), n(A, r)] + ([n(B, r)] if B else []) for k, r in rules])
    head += '<p>' + (tr('<del>Vermelho riscado</del>: retirado. <ins>Azul sublinhado</ins>: inserido. ', '<del>Red strikethrough</del>: removed. <ins>Blue underline</ins>: inserted. ') if B
                     else tr('<mark>Vermelho</mark>: trecho marcado. ', '<mark>Red</mark>: marked words. '))
    head += tr('Tabelas, figuras, equações e referências ficam fora.', 'Tables, figures, equations and references are left out.') + '</p>'
    title = a.title or tr('Marcas de escrita por IA', 'Marks of AI-style writing')
    c.write(c.page(title, head + f'<table class=t>{"".join(rows)}</table>'), a.out)
    print(json.dumps({'original': round(g0, 1), 'revised': round(g1, 1) if B else None, 'removed': tot[4], 'inserted': tot[5],
                      'changed_blocks': changed, 'blocks': len(pairs)}))


if __name__ == '__main__':
    main()
