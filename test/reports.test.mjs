import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const REPORTS = join(dirname(fileURLToPath(import.meta.url)), '..', 'template', 'skills', 'reports');
const PY = ['python3', 'python'].find(p => spawnSync(p, ['-c', 'import sys; sys.exit(sys.version_info < (3, 10))']).status === 0);
const py = (script, ...args) => spawnSync(PY, ['-B', join(REPORTS, script), ...args], { encoding: 'utf8' });
const lastJson = r => { assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop()); };

describe('reports', { skip: PY ? false : 'Python 3.10+ not installed' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'artdocs-reports-'));
  const paper = join(d, 'paper.tex');
  writeFileSync(join(d, 'n.tex'), '\\newcommand{\\speed}{15.5}\n');
  writeFileSync(paper, `\\input{n}\\begin{document}\\begin{abstract}
The device is \\speed{} times faster than the first version we built. % secret note
Moreover, this is a crucial result for everyone.
\\end{abstract}
\\section{Method}
We measured one board in a quiet room on a single day of the year.
\\bibliographystyle{x}\\end{document}`);

  test('ai marks: macros resolved, comments dropped, marks counted, edits shown', () => {
    const rev = join(d, 'rev.md');
    writeFileSync(rev, 'The device is 15.5 times faster than the first version we built. This result matters to us.\n\n# Method\n\nWe measured one board in a quiet room on a single day of the year.\n');
    const out = join(d, 'ai.html');
    const r = lastJson(py('ai_marks_report.py', paper, '--revised', rev, '-o', out));
    assert.ok(r.original > 0);
    assert.equal(r.revised, 0);
    const h = readFileSync(out, 'utf8');
    assert.match(h, /15\.5 times/);
    assert.match(h, /<del>[^<]*crucial/);
    assert.doesNotMatch(h, /secret note/);
  });

  test('similarity: only runs of N words count, and an unreadable source is reported', () => {
    const src = join(d, 'src');
    mkdirSync(src);
    writeFileSync(join(src, 'same.md'), 'Elsewhere we measured one board in a quiet room, twice.');
    writeFileSync(join(src, 'other.md'), 'Nothing in common with the board.');
    writeFileSync(join(src, 'bad.docx'), 'not a zip');
    const r = lastJson(py('similarity_report.py', paper, '--sources', src, '-o', join(d, 'sim.html')));
    assert.match(r.top[0][0], /same\.md$/);
    assert.equal(Math.round(r.similarity * r.words / 100), 8);
    assert.equal(r.top[1][1], 0);
    assert.equal(r.skipped.length, 1);
  });

  test('merit: verdict by rule, unchecked findings announced, rejected ones ignored', () => {
    const w = join(d, 'work');
    assert.equal(py('merit_report.py', 'prepare', paper, w, '--venue', 'X').status, 0);
    writeFileSync(join(w, 'reviews', 'R0.json'), JSON.stringify({ verdict: 'Weak Reject', confidence: 4, ratings: { P01: 2, P02: 4 },
      findings: [{ p: 'P01', quote: '15.5 times faster', severity: 'S1', issue: 'no baseline', fix: 'name it', needs_new_data: false }] }));
    assert.equal(py('merit_report.py', 'collect', w).status, 0);
    const out = join(d, 'merit.html');
    let r = lastJson(py('merit_report.py', 'report', w, '-o', out));
    assert.deepEqual([r.verdict, r.open, r.quote_not_found], ['Weak Reject', 1, []]);
    assert.match(readFileSync(out, 'utf8'), /NOT CHECKED/);
    assert.notEqual(py('merit_report.py', 'collect', w).status, 0, 'collect must not overwrite the lead\'s checks');
    const f = JSON.parse(readFileSync(join(w, 'findings.json'), 'utf8'));
    f[0].status = 'rejected';
    writeFileSync(join(w, 'findings.json'), JSON.stringify(f));
    r = lastJson(py('merit_report.py', 'report', w, '-o', out));
    assert.equal(r.verdict, 'Strong Accept');
  });
});
