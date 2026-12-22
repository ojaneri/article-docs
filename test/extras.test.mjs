import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, run, tempDir, CLI, inProject } from './helpers.mjs';

function project() {
  const dir = tempDir();
  run(CLI, ['init', dir, '--name', 'p'], dir);
  return dir;
}

describe('plan', () => {
  test('check refuses while a required measurement has no evidence, and passes with evidence or a deviation', () => {
    const dir = project();
    inProject(dir, ['plan', 'new', 'bench']);
    const f = join(dir, 'article-docs', 'plans', 'bench.plan.json');
    assert.equal(inProject(dir, ['plan', 'freeze', 'bench']).code, 1, 'TODO fields block the freeze');
    writeFileSync(f, JSON.stringify({ id: 'bench', objective: 'o', claims: [], stop_rule: 's', exclusions: 'e',
      measurements: [{ id: 'M1', what: 'masked decaps', required: true }, { id: 'M2', what: 'unprotected baseline', required: true }] }));
    assert.equal(inProject(dir, ['plan', 'freeze', 'bench']).code, 0);
    assert.equal(inProject(dir, ['plan', 'freeze', 'bench']).code, 1, 'cannot freeze twice');
    assert.equal(inProject(dir, ['plan', 'check', 'bench']).code, 1);
    writeFileSync(join(dir, 'm1.csv'), 'a,b\n1,2\n');
    assert.equal(inProject(dir, ['plan', 'done', 'bench', 'M1', '--evidence', join(dir, 'm1.csv')]).code, 0);
    const mid = inProject(dir, ['plan', 'check', 'bench']);
    assert.equal(mid.code, 1);
    assert.match(mid.stdout, /M2\s+MISSING/);
    assert.match(mid.stdout, /Do NOT dismantle/);
    assert.equal(inProject(dir, ['plan', 'deviate', 'bench', 'M2', '--reason', 'bench dismantled']).code, 0);
    assert.equal(inProject(dir, ['plan', 'check', 'bench']).code, 0);
    writeFileSync(join(dir, 'm1.csv'), 'changed\n');
    assert.equal(inProject(dir, ['plan', 'check', 'bench']).code, 1, 'evidence changed after being recorded');
  });
  test('editing the log breaks the chain', () => {
    const dir = project();
    inProject(dir, ['plan', 'new', 'x']);
    writeFileSync(join(dir, 'article-docs', 'plans', 'x.plan.json'), JSON.stringify({ id: 'x', objective: 'o', claims: [], stop_rule: 's', exclusions: 'e', measurements: [{ id: 'M1', what: 'w' }] }));
    inProject(dir, ['plan', 'freeze', 'x']);
    const p = join(dir, 'article-docs', 'plans', 'x.jsonl');
    writeFileSync(p, readFileSync(p, 'utf8').replace('"objective":"o"', '"objective":"changed"'));
    const r = inProject(dir, ['plan', 'check', 'x']);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /altered/);
  });
});

describe('manifest', () => {
  test('unmapped numbers and changed inputs are reported', () => {
    const dir = project();
    writeFileSync(join(dir, 'numbers.tex'), '\\newcommand{\\Pa}{1}\n\\newcommand{\\Pb}{2}\n');
    writeFileSync(join(dir, 'raw.csv'), 'x\n'); writeFileSync(join(dir, 'make.py'), 'print(1)\n');
    assert.equal(inProject(dir, ['manifest', 'check', join(dir, 'numbers.tex')]).code, 1);
    assert.equal(inProject(dir, ['manifest', 'map-numbers', join(dir, 'numbers.tex'), '--script', join(dir, 'make.py'), '--in', join(dir, 'raw.csv')]).code, 0);
    assert.equal(inProject(dir, ['manifest', 'check', join(dir, 'numbers.tex')]).code, 0);
    writeFileSync(join(dir, 'raw.csv'), 'y\n');
    const r = inProject(dir, ['manifest', 'check', join(dir, 'numbers.tex')]);
    assert.equal(r.code, 1);
    assert.match(r.stdout, /CHANGED since mapped: raw\.csv/);
  });
});

describe('package', () => {
  test('requires credits and writes checksums, RO-Crate and verify.sh', () => {
    const dir = project();
    const d = join(dir, 'pkg'); mkdirSync(d); writeFileSync(join(d, 'a.txt'), 'hello');
    assert.equal(inProject(dir, ['package', d]).code, 1);
    assert.equal(inProject(dir, ['package', d, '--credits', 'Thanks to the lab.']).code, 0);
    for (const f of ['SHA256SUMS', 'ro-crate-metadata.json', 'verify.sh', 'CREDITS.md']) assert.ok(existsSync(join(d, f)), f);
    assert.match(readFileSync(join(d, 'SHA256SUMS'), 'utf8'), /2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824  a\.txt/);
  });
});

describe('review ledger', () => {
  test('a rejection needs a reason, similar findings are recognised, stop-check separates text from experiments', () => {
    const dir = project();
    assert.equal(inProject(dir, ['review', 'ledger', 'add', 'rho 1.90 contradicts table', '--verdict', 'rejected-misread']).code, 1);
    assert.equal(inProject(dir, ['review', 'ledger', 'add', 'rho 1.90 contradicts table', '--verdict', 'rejected-misread', '--reason', 'columns misread', '--round', 'M1']).code, 0);
    assert.match(inProject(dir, ['review', 'ledger', 'seen', 'the rho of 1.90 contradicts the table values']).stdout, /F001.*rejected-misread/s);
    inProject(dir, ['review', 'ledger', 'add', 'only one board measured', '--verdict', 'needs-experiment']);
    assert.equal(inProject(dir, ['review', 'ledger', 'stop-check']).code, 0);
    inProject(dir, ['review', 'ledger', 'add', 'abstract overclaims', '--verdict', 'open']);
    assert.equal(inProject(dir, ['review', 'ledger', 'stop-check']).code, 1);
  });
});

describe('refcheck, anon, methods', () => {
  test('context lists each cited key with its sentence', () => {
    const dir = project();
    writeFileSync(join(dir, 'r.bib'), '@article{k1, title={A Title}, author={Doe, Jane}, year={2020}, doi={10.1/x}}\n@article{k2, title={Other}, author={Roe, R.}, year={2019}}\n');
    writeFileSync(join(dir, 'm.tex'), 'We rely on prior work~\\cite{k1} here.\n');
    assert.equal(inProject(dir, ['refcheck', 'context', join(dir, 'r.bib'), join(dir, 'm.tex')]).code, 0);
    const t = readFileSync(join(dir, 'article-docs', 'references', 'refs_to_check.md'), 'utf8');
    assert.match(t, /### \[1\] k1/); assert.doesNotMatch(t, /k2/);
  });
  test('anon removes names and reports no leak', () => {
    const dir = project();
    writeFileSync(join(dir, 'p.txt'), 'Title\nJane Doe and Roe\njane@x.org\nAbstract text by nobody\n');
    const r = inProject(dir, ['anon', join(dir, 'p.txt'), '--names', 'Jane Doe,jane@x.org', '--out', join(dir, 'o.txt')]);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const t = readFileSync(join(dir, 'o.txt'), 'utf8');
    assert.doesNotMatch(t, /Jane|jane@/); assert.match(t, /Abstract text/);
  });
  test('methods marks unmeasured work as planned', () => {
    const dir = project();
    inProject(dir, ['plan', 'new', 'z']);
    writeFileSync(join(dir, 'article-docs', 'plans', 'z.plan.json'), JSON.stringify({ id: 'z', objective: 'o', claims: [], stop_rule: 's', exclusions: 'e', measurements: [{ id: 'M1', what: 'never measured' }] }));
    inProject(dir, ['plan', 'freeze', 'z']);
    assert.equal(inProject(dir, ['methods', '--out', join(dir, 'm.md')]).code, 0);
    assert.match(readFileSync(join(dir, 'm.md'), 'utf8'), /M1: never measured — \*\*planned, not yet measured\*\*/);
  });
});
