"""Text shared with other documents, highlighted by source, in the manner of a similarity report.

  python similarity_report.py paper.tex --sources folder_or_files... -o report.pdf [--words 6] [--skip-quotes] [--lang pt]

A word counts as similar when it belongs to a run of at least --words equal words. Only the files given are compared:
there is no web or publisher database behind this. Sources: .tex .docx .pdf .md .txt. The reference list is left out.
"""
import argparse, json, re
from pathlib import Path
import report_common as c

COL = ['#c00000', '#0040c8', '#1b7f3b', '#8a3ab9', '#a84f00', '#00737a', '#b0236f', '#5b6b00']
EXT = {'.tex', '.docx', '.pdf', '.md', '.txt'}
toks = lambda t: [(m[0].lower(), m.start(), m.end()) for m in re.finditer(r'\w+', t)]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('paper')
    ap.add_argument('--sources', nargs='+', required=True)
    ap.add_argument('--words', type=int, default=6)
    ap.add_argument('--skip-quotes', action='store_true')
    ap.add_argument('-o', '--out', default='similarity-report.pdf')
    ap.add_argument('--title')
    ap.add_argument('--lang', choices=('pt', 'en'), default='en')
    a = ap.parse_args()
    if a.words < 3:
        ap.error('--words must be at least 3')
    c.start()
    c.LANG = a.lang
    tr = c.tr
    N = a.words
    files = []
    for s in map(Path, a.sources):
        if not s.exists():
            ap.error(f'source not found: {s}')
        files += sorted(f for f in s.rglob('*') if f.suffix.lower() in EXT) if s.is_dir() else [s]
    me = Path(a.paper).resolve()
    files = [f for f in dict.fromkeys(f.resolve() for f in files) if f != me]
    grams, names, skipped = {}, [], []
    for f in files:
        try:
            bl = c.blocks(f)
        except (SystemExit, Exception) as x:
            skipped.append((f.name, str(x)))
            continue
        i = len(names)
        names.append(f'{f.parent.name}/{f.name}')
        for _, t in bl:
            w = [x[0] for x in toks(t)]
            for k in range(len(w) - N + 1):
                grams.setdefault(tuple(w[k:k + N]), set()).add(i)
    if not names:
        raise SystemExit('no source could be read')
    P = c.blocks(a.paper)
    cover, total = [], 0
    hits = [0] * len(names)
    for kind, t in P:
        w = toks(t)
        cv = [set() for _ in w]
        q = [m.span() for m in re.finditer(r'“[^”]*”|"[^"]*"', t)] if a.skip_quotes else []
        inq = [any(x <= s and e <= y for x, y in q) for _, s, e in w]
        if kind == 'P':
            for k in range(len(w) - N + 1):
                g = grams.get(tuple(x[0] for x in w[k:k + N]))
                if g:
                    for j in range(k, k + N):
                        if not inq[j]:
                            cv[j] |= g
            total += len(w)
            for s in cv:
                for i in s:
                    hits[i] += 1
        cover.append((w, cv))
    order = sorted(range(len(names)), key=lambda i: -hits[i])
    rank = {i: r for r, i in enumerate(order)}
    rows, sim, first = [], 0, [0] * len(names)
    for (kind, t), (w, cv) in zip(P, cover):
        if kind == 'H':
            rows.append(c.heading(c.e(t)))
            continue
        own = [min(s, key=rank.get) if s else None for s in cv]
        out, pos, k = [], 0, 0
        while k < len(w):
            j = k
            while j + 1 < len(w) and own[j + 1] == own[k]:
                j += 1
            if own[k] is not None:
                r = rank[own[k]]
                out += [c.e(t[pos:w[k][1]]), f'<span style="color:{COL[r % len(COL)]};border-bottom:1px solid">{c.e(t[w[k][1]:w[j][2]])}<sup>{r + 1}</sup></span>']
                pos = w[j][2]
                first[own[k]] += j - k + 1
            k = j + 1
        n = sum(o is not None for o in own)
        sim += n
        p = round(100 * n / len(w)) if w else 0
        by = sorted({rank[o] for o in own if o is not None})
        side = f'<div class=n>{p}%</div><div class=e>{n} {tr("de", "of")} {len(w)} {tr("palavras", "words")}</div>'
        side += ''.join(f'<div style="color:{COL[r % len(COL)]}"><b>{r + 1}</b> {c.e(names[order[r]][-34:])}</div>' for r in by[:5])
        rows.append(c.row(''.join(out) + c.e(t[pos:]), side,
                          'gray' if p == 0 else 'green' if p < 25 else 'amber' if p < 50 else 'orange' if p < 75 else 'red'))
    g = 100 * sim / max(total, 1)
    head = '<div class=box>' + tr(
        f'<b>Este índice não é do Turnitin.</b> O texto foi comparado só com os {len(names)} arquivos listados abaixo, sem busca na web nem em bases de editoras. Conta como semelhante a palavra que está em uma sequência de pelo menos {N} palavras iguais. Paráfrase não é detectada, e semelhança não é o mesmo que plágio: citação, termo técnico e texto do próprio autor também aparecem.',
        f'<b>This index does not come from Turnitin.</b> The text was compared only with the {len(names)} files listed below, with no search of the web or of publisher databases. A word counts as similar when it is in a run of at least {N} equal words. Paraphrase is not detected, and similarity is not plagiarism: quotations, technical terms and the author\'s own earlier text also show up.') + '</div>'
    head += (f'<table class=k style="width:auto"><tr><td><span class=big>{c.dec(g)}%</span><br>{tr("semelhança total", "overall similarity")}</td>'
             f'<td>{sim} {tr("de", "of")} {total} {tr("palavras", "words")}<br>{tr("citações entre aspas excluídas", "quotations excluded") if a.skip_quotes else tr("citações entre aspas incluídas", "quotations included")}<br>{tr("referências excluídas", "references excluded")}</td></tr></table>')
    head += f'<h3>{tr("Fontes", "Sources")}</h3>' + c.table(
        ['Nº' if a.lang == 'pt' else 'No.', tr('Arquivo', 'File'), tr('Coincide com', 'Matches'), tr('Atribuído no texto', 'Shown in the text')],
        [[f'<b style="color:{COL[r % len(COL)]}">{r + 1}</b>', c.e(names[i]), c.dec(100 * hits[i] / max(total, 1)) + '%', c.dec(100 * first[i] / max(total, 1)) + '%']
         for r, i in enumerate(order) if hits[i]])
    none = [names[i] for i in order if not hits[i]]
    if none:
        head += '<p>' + tr('Sem trecho em comum: ', 'No shared text: ') + c.e(', '.join(none)) + '.</p>'
    if skipped:
        head += '<p><mark>' + tr('Não lidos, portanto não comparados: ', 'Could not be read, so not compared: ') + c.e(', '.join(x for x, _ in skipped)) + '.</mark></p>'
    head += '<p>' + tr('Um trecho presente em várias fontes é pintado com a cor da fonte de maior coincidência.', 'Text found in several sources takes the colour of the source with the largest match.') + '</p>'
    title = a.title or tr('Relatório de similaridade', 'Similarity report')
    c.write(c.page(title, head + f'<table class=t>{"".join(rows)}</table>'), a.out)
    print(json.dumps({'similarity': round(g, 1), 'words': total, 'top': [[names[i], round(100 * hits[i] / max(total, 1), 1)] for i in order[:5]],
                      'skipped': skipped}, ensure_ascii=False))


if __name__ == '__main__':
    main()
