/**
 * extras.mjs — plan, manifest, package, ledger, refcheck, build, anon, methods.
 * Zero deps, Node built-ins only. Wired into artdocs.mjs by `runExtras`.
 * Ideas taken from the design of K-Dense BYOK (frozen plans with recorded deviations,
 * automatic provenance, evidence packages, a ledger of verified/ruled-out findings).
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, appendFileSync } from 'node:fs';
import { join, dirname, basename, resolve, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const fileHash = (p) => sha256(readFileSync(p));
const now = () => new Date().toISOString();
const die = (m) => { console.error(m); process.exit(1); };
const readJsonl = (p) => existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
const safeId = (s) => { if (!s || !/^[A-Za-z0-9._-]+$/.test(s)) die('Give an id made of letters, digits, dot, dash or underscore.'); return s; };

/** Append-only JSONL where every entry carries the hash of the one before it. */
function chainAppend(path, entry) {
  mkdirSync(dirname(path), { recursive: true });
  const rows = readJsonl(path);
  const prev = rows.length ? rows[rows.length - 1].hash : '0'.repeat(64);
  const body = { seq: rows.length + 1, ts: now(), ...entry, prev };
  body.hash = sha256(JSON.stringify(body));
  appendFileSync(path, JSON.stringify(body) + '\n');
  return body;
}
function chainVerify(path) {
  const rows = readJsonl(path);
  let prev = '0'.repeat(64);
  for (const row of rows) {
    const { hash, ...rest } = row;
    if (rest.prev !== prev || sha256(JSON.stringify(rest)) !== hash) return { ok: false, badAt: row.seq };
    prev = hash;
  }
  return { ok: true, n: rows.length };
}

// ───────────────────────────── plan ─────────────────────────────
// A plan is frozen before measuring. `check` says whether it is safe to stop measuring
// (to dismantle the bench): every required measurement has evidence or a recorded deviation.
function planPath(ctx, id) { return join(ctx.ROOT, 'plans', safeId(id) + '.jsonl'); }
function planState(path) {
  const st = { frozen: null, items: new Map(), deviations: [] };
  for (const e of readJsonl(path)) {
    if (e.type === 'freeze') { st.frozen = e; for (const m of e.measurements) st.items.set(m.id, { ...m, evidence: null, deviation: null }); }
    if (e.type === 'evidence' && st.items.has(e.measurement)) st.items.get(e.measurement).evidence = e;
    if (e.type === 'deviation' && st.items.has(e.measurement)) { st.items.get(e.measurement).deviation = e; st.deviations.push(e); }
  }
  return st;
}
function cmdPlan(ctx, args, flag) {
  const sub = args[0], id = args[1];
  if (sub === 'new') {
    const dir = join(ctx.ROOT, 'claims');
    const claims = existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.md')).map(f => f.replace(/\.md$/, '')) : [];
    const out = join(ctx.ROOT, 'plans', safeId(id) + '.plan.json');
    if (existsSync(out)) die(`${relative(ctx.SITE_ROOT, out)} exists.`);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({
      id, objective: 'TODO', claims,
      measurements: [{ id: 'M1', what: 'TODO: one measurement a claim depends on, including each baseline and control', claim: claims[0] || 'TODO', required: true }],
      stop_rule: 'TODO: when to stop measuring', exclusions: 'TODO: what may be discarded, and why',
    }, null, 2) + '\n');
    console.log(`Wrote ${relative(ctx.SITE_ROOT, out)}. List every measurement, baselines and controls included, then: plan freeze ${id}`);
    return;
  }
  if (sub === 'freeze') {
    const src = join(ctx.ROOT, 'plans', safeId(id) + '.plan.json');
    if (!existsSync(src)) die(`Run: plan new ${id}`);
    const p = JSON.parse(readFileSync(src, 'utf8'));
    if (JSON.stringify(p).includes('TODO')) die('The plan still has TODO fields. Fill them, then freeze.');
    if (planState(planPath(ctx, id)).frozen) die('Already frozen. Record a deviation instead of editing.');
    const e = chainAppend(planPath(ctx, id), { type: 'freeze', plan_sha256: sha256(readFileSync(src)), objective: p.objective, measurements: p.measurements, stop_rule: p.stop_rule, exclusions: p.exclusions });
    console.log(`Frozen ${id}: ${p.measurements.length} measurements, hash ${e.hash.slice(0, 12)}`);
    return;
  }
  if (sub === 'done') {
    const m = args[2], ev = flag('--evidence');
    if (!m || !ev) die('plan done <id> <measurement> --evidence <file>');
    const abs = resolve(process.cwd(), ev);
    if (!existsSync(abs)) die(`No such evidence file: ${ev}`);
    if (!planState(planPath(ctx, id)).items.has(m)) die(`Measurement ${m} is not in the frozen plan.`);
    chainAppend(planPath(ctx, id), { type: 'evidence', measurement: m, file: relative(ctx.SITE_ROOT, abs).split(sep).join('/'), sha256: fileHash(abs), note: flag('--note') || '' });
    console.log(`Recorded evidence for ${m}.`);
    return;
  }
  if (sub === 'deviate') {
    const m = args[2], why = flag('--reason');
    if (!m || !why) die('plan deviate <id> <measurement> --reason "..."');
    if (!planState(planPath(ctx, id)).items.has(m)) die(`Measurement ${m} is not in the frozen plan.`);
    chainAppend(planPath(ctx, id), { type: 'deviation', measurement: m, reason: why });
    console.log(`Deviation recorded for ${m}. The claim that depended on it is now limited by this reason.`);
    return;
  }
  if (sub === 'check' || sub === 'status') {
    const path = planPath(ctx, id), st = planState(path);
    if (!st.frozen) die(`No frozen plan ${id}.`);
    const v = chainVerify(path);
    if (!v.ok) die(`The plan log was altered at entry ${v.badAt}.`);
    let open = 0;
    for (const m of st.items.values()) {
      let s = 'MISSING';
      if (m.evidence) {
        const abs = join(ctx.SITE_ROOT, m.evidence.file);
        s = existsSync(abs) && fileHash(abs) === m.evidence.sha256 ? 'done' : 'CHANGED/GONE';
      } else if (m.deviation) s = 'deviation: ' + m.deviation.reason;
      if (m.required !== false && s !== 'done' && !s.startsWith('deviation')) open++;
      console.log(`  ${m.id.padEnd(8)} ${s.padEnd(14)} ${m.what}`);
    }
    if (open) { console.log(`\n${open} required measurement(s) still open. Do NOT dismantle the bench.`); process.exit(1); }
    console.log('\nEvery required measurement has evidence or a recorded deviation. Safe to stop measuring.');
    return;
  }
  die('plan new <id> | freeze <id> | done <id> <m> --evidence <file> | deviate <id> <m> --reason "..." | check <id>');
}

// ───────────────────────── manifest (provenance) ─────────────────────────
function cmdManifest(ctx, args, flag) {
  const log = join(ctx.ROOT, 'provenance', 'log.jsonl');
  const map = join(ctx.ROOT, 'provenance', 'numbers.map.json');
  const list = (v) => (v || '').split(',').map(s => s.trim()).filter(Boolean);
  const treeHash = (d) => sha256(walk(d).map(f => f + ':' + fileHash(join(d, f))).join('\n'));
  const hashes = (files) => files.map(f => { const abs = resolve(process.cwd(), f); if (!existsSync(abs)) die(`No such file: ${f}`); return { file: relative(ctx.SITE_ROOT, abs).split(sep).join('/'), sha256: statSync(abs).isDirectory() ? treeHash(abs) : fileHash(abs), ...(statSync(abs).isDirectory() ? { directory: true } : {}) }; });
  const sub = args[0];
  if (sub === 'record') {
    const cmd = flag('--cmd'), ins = list(flag('--in')), outs = list(flag('--out'));
    if (!cmd || !outs.length) die('manifest record --cmd "<command>" --in a,b --out c');
    const e = chainAppend(log, { cmd, inputs: hashes(ins), outputs: hashes(outs) });
    console.log(`Recorded step ${e.seq}: ${outs.join(', ')}`);
    return;
  }
  if (sub === 'map-numbers') {
    const tex = args[1], script = flag('--script'), ins = list(flag('--in'));
    if (!tex || !script || !ins.length) die('manifest map-numbers <numbers.tex> --script <script> --in raw1,raw2');
    const keys = [...readFileSync(resolve(process.cwd(), tex), 'utf8').matchAll(/\\newcommand\{\\([A-Za-z]+)\}/g)].map(m => m[1]);
    const prev = existsSync(map) ? JSON.parse(readFileSync(map, 'utf8')) : {};
    const entry = { script: hashes([script])[0], inputs: hashes(ins), numbers_file: hashes([tex])[0], at: now() };
    for (const k of keys) prev[k] = entry;
    mkdirSync(dirname(map), { recursive: true });
    writeFileSync(map, JSON.stringify(prev, null, 1) + '\n');
    console.log(`Mapped ${keys.length} numbers to ${script} and ${ins.length} input file(s).`);
    return;
  }
  if (sub === 'check') {
    const tex = args[1];
    const m = existsSync(map) ? JSON.parse(readFileSync(map, 'utf8')) : {};
    let bad = 0;
    if (tex) {
      const keys = [...readFileSync(resolve(process.cwd(), tex), 'utf8').matchAll(/\\newcommand\{\\([A-Za-z]+)\}/g)].map(x => x[1]);
      const un = keys.filter(k => !m[k]);
      if (un.length) { bad++; console.log(`UNMAPPED (${un.length}): ${un.slice(0, 12).join(', ')}${un.length > 12 ? ' …' : ''}`); }
    }
    const seen = new Set();
    for (const [k, e] of Object.entries(m)) {
      for (const f of [e.script, ...e.inputs]) {
        const key = f.file + f.sha256; if (seen.has(key)) continue; seen.add(key);
        const abs = join(ctx.SITE_ROOT, f.file);
        if (!existsSync(abs)) { bad++; console.log(`GONE: ${f.file} (used by ${k})`); }
        else if ((f.directory ? treeHash(abs) : fileHash(abs)) !== f.sha256) { bad++; console.log(`CHANGED since mapped: ${f.file} (used by ${k})`); }
      }
    }
    const v = chainVerify(log);
    if (!v.ok) { bad++; console.log(`Provenance log altered at entry ${v.badAt}.`); }
    console.log(bad ? `\n${bad} problem(s). Numbers in the PDF may not match the data.` : `\nEvery number traces to a script and to raw files that are unchanged (${Object.keys(m).length} keys).`);
    if (bad) process.exit(1);
    return;
  }
  die('manifest record --cmd … --in … --out … | map-numbers <numbers.tex> --script … --in … | check [numbers.tex]');
}

// ───────────────────────────── package ─────────────────────────────
function walk(dir, base = dir, acc = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n), s = statSync(p);
    if (s.isDirectory()) walk(p, base, acc); else acc.push(relative(base, p).split(sep).join('/'));
  }
  return acc.sort();
}
function cmdPackage(ctx, args, flag) {
  const dir = args[0] ? resolve(process.cwd(), args[0]) : null;
  if (!dir || !existsSync(dir)) die('package <dir> [--credits "text"|--credits-file f] [--title t] [--license l] [--tar out.tar]');
  const credits = flag('--credits-file') ? readFileSync(resolve(process.cwd(), flag('--credits-file')), 'utf8') : flag('--credits');
  if (credits) writeFileSync(join(dir, 'CREDITS.md'), '# Credits\n\n' + credits.trim() + '\n');
  else if (!existsSync(join(dir, 'CREDITS.md'))) die('No CREDITS.md. Pass --credits "…" (data providers often make their credit a condition of redistribution).');
  const title = flag('--title') || basename(dir), license = flag('--license') || 'CC-BY-4.0';
  writeFileSync(join(dir, 'verify.sh'), '#!/bin/sh\ncd "$(dirname "$0")" && sha256sum -c SHA256SUMS\n');
  const files = walk(dir).filter(f => f !== 'SHA256SUMS' && f !== 'ro-crate-metadata.json');
  writeFileSync(join(dir, 'ro-crate-metadata.json'), JSON.stringify({
    '@context': 'https://w3id.org/ro/crate/1.1/context',
    '@graph': [
      { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork', about: { '@id': './' }, conformsTo: { '@id': 'https://w3id.org/ro/crate/1.1' } },
      { '@id': './', '@type': 'Dataset', name: title, license, datePublished: now().slice(0, 10), hasPart: files.map(f => ({ '@id': f })) },
      ...files.map(f => ({ '@id': f, '@type': 'File' })),
    ],
  }, null, 2) + '\n');
  const all = walk(dir).filter(f => f !== 'SHA256SUMS');
  writeFileSync(join(dir, 'SHA256SUMS'), all.map(f => `${fileHash(join(dir, f))}  ${f}`).join('\n') + '\n');
  console.log(`Package ${dir}: ${all.length} files, SHA256SUMS, RO-Crate metadata, verify.sh, CREDITS.md.`);
  if (flag('--tar')) {
    const out = resolve(process.cwd(), flag('--tar'));
    execFileSync('tar', ['-cf', out, '-C', dirname(dir), basename(dir)]);
    console.log(`Wrote ${out} (${(statSync(out).size / 1e6).toFixed(1)} MB). Nothing was uploaded or published.`);
  }
}

// ───────────────────────────── ledger ─────────────────────────────
const VERDICTS = ['applied', 'rejected-misread', 'rejected-other', 'needs-experiment', 'open'];
const tokens = (s) => new Set(s.toLowerCase().replace(/[^a-z0-9% .]/g, ' ').split(/\s+/).filter(w => w.length > 3));
const jaccard = (a, b) => { const i = [...a].filter(x => b.has(x)).length; return i / (a.size + b.size - i || 1); };
function cmdLedger(ctx, args, flag) {
  const path = join(ctx.ROOT, 'reviews', 'ledger.jsonl');
  const rows = readJsonl(path);
  const sub = args[0];
  if (sub === 'add') {
    const text = args[1], verdict = flag('--verdict');
    if (!text || !VERDICTS.includes(verdict)) die(`ledger add "<finding>" --verdict ${VERDICTS.join('|')} --round M2 [--sev S1] [--reviewer R2] [--model m] [--producer-model m] [--reason "…"] [--fix "…"]`);
    if (verdict.startsWith('rejected') && !flag('--reason')) die('A rejection needs --reason, so the next round does not reopen it.');
    const id = 'F' + String(rows.length + 1).padStart(3, '0');
    appendFileSync(path, (existsSync(path) ? '' : '') + JSON.stringify({ id, ts: now(), round: flag('--round') || '', sev: flag('--sev') || '', reviewer: flag('--reviewer') || '', model: flag('--model') || '', producer_model: flag('--producer-model') || '', finding: text, verdict, reason: flag('--reason') || '', fix: flag('--fix') || '' }) + '\n');
    console.log(`${id} recorded as ${verdict}.`);
    return;
  }
  if (sub === 'seen') {
    const t = tokens(args[1] || ''), hits = rows.map(r => ({ r, s: jaccard(t, tokens(r.finding)) })).filter(x => x.s >= 0.35).sort((a, b) => b.s - a.s).slice(0, 5);
    if (!hits.length) { console.log('No similar finding in the ledger.'); return; }
    for (const { r, s } of hits) console.log(`${r.id} (${(s * 100).toFixed(0)}% similar) ${r.verdict}${r.reason ? ' — ' + r.reason : ''}\n   ${r.finding.slice(0, 140)}`);
    return;
  }
  if (sub === 'list') {
    const only = flag('--verdict');
    for (const r of rows.filter(x => !only || x.verdict === only)) console.log(`${r.id} ${r.round.padEnd(4)} ${r.sev.padEnd(3)} ${r.verdict.padEnd(17)} ${r.finding.slice(0, 100)}`);
    return;
  }
  if (sub === 'stop-check') {
    const open = rows.filter(r => r.verdict === 'open'), exp = rows.filter(r => r.verdict === 'needs-experiment');
    console.log(`${rows.length} findings: ${open.length} open, ${exp.length} need an experiment, ${rows.length - open.length - exp.length} closed.`);
    if (open.length) { console.log('Keep going: findings that text can resolve are still open.'); process.exit(1); }
    console.log(exp.length ? 'STOP the loop: only findings that need new experiments remain. Plan them (plan new) instead of reviewing again.' : 'Nothing open.');
    return;
  }
  die('ledger add | seen "<text>" | list [--verdict v] | stop-check');
}

// ───────────────────────────── refcheck ─────────────────────────────
function parseBib(text) {
  const out = [];
  const re = /@(\w+)\s*\{\s*([^,\s]+)\s*,/g;
  let m;
  const starts = [];
  while ((m = re.exec(text))) starts.push({ type: m[1].toLowerCase(), key: m[2], at: m.index, end: re.lastIndex });
  starts.forEach((s, i) => {
    const body = text.slice(s.end, i + 1 < starts.length ? starts[i + 1].at : text.length);
    const field = (n) => { const r = new RegExp('(?:^|[\\s,])' + n + '\\s*=\\s*(\\{((?:[^{}]|\\{[^{}]*\\})*)\\}|"([^"]*)"|(\\d+))', 'i').exec(body); return r ? (r[2] ?? r[3] ?? r[4]).replace(/[{}]/g, '').replace(/\s+/g, ' ').trim() : ''; };
    out.push({ key: s.key, type: s.type, title: field('title'), author: field('author'), year: field('year'), doi: field('doi'), url: field('url') });
  });
  return out;
}
const norm = (s) => s.toLowerCase().replace(/\\[a-z]+|[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
async function cmdRefcheck(ctx, args, flag) {
  const sub = args[0];
  const bibPath = resolve(process.cwd(), args[1] || '');
  if (!['run', 'context', 'report'].includes(sub)) die('refcheck run <refs.bib> | context <refs.bib> <main.tex> | report');
  const out = join(ctx.ROOT, 'references', 'refcheck.json');
  if (sub === 'report') {
    if (!existsSync(out)) die('Run: refcheck run <refs.bib>');
    const j = JSON.parse(readFileSync(out, 'utf8'));
    for (const [k, v] of Object.entries(j.entries)) console.log(`${k.padEnd(22)} ${v.status.padEnd(11)} ${v.notes.join('; ')}`);
    return;
  }
  if (!existsSync(bibPath)) die(`No such file: ${args[1]}`);
  const entries = parseBib(readFileSync(bibPath, 'utf8'));
  if (sub === 'context') {
    const tex = readFileSync(resolve(process.cwd(), args[2] || ''), 'utf8');
    const lines = [];
    entries.forEach((e, i) => {
      const ctxs = [...tex.matchAll(new RegExp('\\\\cite[a-z]*\\{[^}]*\\b' + e.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b[^}]*\\}', 'g'))].map(m => tex.slice(Math.max(0, m.index - 260), m.index + m[0].length + 60).replace(/\s+/g, ' '));
      if (!ctxs.length) return;
      lines.push(`### [${i + 1}] ${e.key}\nTITLE: ${e.title}\nAUTHORS: ${e.author}\nYEAR: ${e.year} DOI: ${e.doi}\nCONTEXT:\n${ctxs.slice(0, 2).map(c => '- ' + c).join('\n')}\n`);
    });
    const dst = join(ctx.ROOT, 'references', 'refs_to_check.md');
    mkdirSync(dirname(dst), { recursive: true });
    writeFileSync(dst, lines.join('\n'));
    console.log(`Wrote ${relative(ctx.SITE_ROOT, dst)} (${lines.length} cited references) for a checking agent: existence, metadata and whether each work supports its sentence.`);
    return;
  }
  const res = { checked_at: now(), source: 'Crossref', entries: {} };
  let bad = 0;
  for (const e of entries) {
    const notes = []; let status = 'unverified';
    try {
      if (e.doi) {
        const r = await fetch('https://api.crossref.org/works/' + encodeURIComponent(e.doi), { headers: { 'User-Agent': 'article-docs refcheck' } });
        if (r.status === 404) {
          // Not every DOI is registered at Crossref (TCHES before 2021 is at DataCite): ask the DOI resolver itself.
          const h = await fetch('https://doi.org/api/handles/' + encodeURIComponent(e.doi).replace(/%2F/g, '/'));
          const hj = h.ok ? await h.json() : null;
          if (hj && hj.responseCode === 1) { status = 'ok'; notes.push('DOI resolves (not at Crossref, so title/author not compared)'); }
          else { status = 'BAD-DOI'; notes.push('DOI does not resolve'); }
        }
        else if (!r.ok) notes.push('Crossref HTTP ' + r.status);
        else {
          const m = (await r.json()).message;
          const t = norm((m.title || [''])[0]), bt = norm(e.title);
          const ta = new Set(t.split(' ')), tb = new Set(bt.split(' '));
          const small = ta.size < tb.size ? ta : tb, big = ta.size < tb.size ? tb : ta;
          const contained = [...small].filter(x => big.has(x)).length / (small.size || 1);
          const sim = Math.max(jaccard(ta, tb), contained >= 0.9 && small.size >= 3 ? 1 : 0); // truncated or subtitle-less titles
          const yr = m.issued?.['date-parts']?.[0]?.[0];
          const fam = new Set((m.author || []).map(a => norm(a.family || '')));
          const bibFirst = norm((e.author.split(' and ')[0] || '').split(',')[0]);
          status = 'ok';
          if (sim < 0.6) { status = 'MISMATCH'; notes.push(`title differs: "${(m.title || [''])[0].slice(0, 70)}"`); }
          if (yr && e.year && String(yr) !== e.year) { status = status === 'ok' ? 'CHECK' : status; notes.push(`year ${e.year} vs ${yr}`); }
          if (bibFirst && e.author.includes(',') && fam.size && ![...fam].some(f => f === bibFirst || f.includes(bibFirst))) { status = status === 'ok' ? 'CHECK' : status; notes.push('first author not in record'); }
        }
      } else notes.push(e.url ? 'no DOI; has URL, check by hand' : 'no DOI and no URL');
    } catch (err) { notes.push('network: ' + err.message); }
    if (['BAD-DOI', 'MISMATCH'].includes(status)) bad++;
    res.entries[e.key] = { status, notes };
    await new Promise(r => setTimeout(r, 120));
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(res, null, 1) + '\n');
  const c = Object.values(res.entries).reduce((a, v) => (a[v.status] = (a[v.status] || 0) + 1, a), {});
  console.log('refcheck:', JSON.stringify(c), '→ references/refcheck.json (run `refcheck report` for details). Existence is checked here; whether a work supports its sentence needs a reader: use `refcheck context`.');
  if (bad) process.exit(1);
}

// ───────────────────────────── build ─────────────────────────────
function cmdBuild(ctx, args, flag) {
  const texArg = args[0];
  if (!texArg) die('build <main.tex> [--pages-max N] [--texbin dir]');
  const tex = resolve(process.cwd(), texArg), dir = dirname(tex), stem = basename(tex, '.tex');
  const env = { ...process.env };
  const bin = flag('--texbin') || process.env.ARTDOCS_TEXBIN;
  if (bin) env.PATH = bin + (process.platform === 'win32' ? ';' : ':') + env.PATH;
  const run = (cmd, a) => spawnSync(cmd, a, { cwd: dir, env, encoding: 'utf8' });
  const probe = run('pdflatex', ['--version']);
  if (probe.error) die('pdflatex not found. Pass --texbin <dir> or set ARTDOCS_TEXBIN (a pinned TinyTeX avoids missing-package surprises).');
  for (const [c, a] of [['pdflatex', ['-interaction=nonstopmode', '-halt-on-error', stem]], ['bibtex', [stem]], ['pdflatex', ['-interaction=nonstopmode', stem]], ['pdflatex', ['-interaction=nonstopmode', stem]]]) {
    const r = run(c, a);
    if (c === 'pdflatex' && r.status !== 0 && !existsSync(join(dir, stem + '.pdf'))) die(`pdflatex failed:\n${(r.stdout || '').split('\n').filter(l => l.startsWith('!')).slice(0, 5).join('\n')}`);
  }
  const log = readFileSync(join(dir, stem + '.log'), 'utf8');
  const pages = +(/Output written on .*\((\d+) pages?/.exec(log) || [])[1] || 0;
  const errors = log.split('\n').filter(l => l.startsWith('!'));
  const undef = [...new Set([...log.matchAll(/(?:Citation|Reference) `([^']+)' .*undefined/g)].map(m => m[1]))];
  console.log(`${stem}.pdf: ${pages} pages, ${errors.length} errors, ${undef.length} undefined references/citations`);
  let max = flag('--pages-max') ? +flag('--pages-max') : null;
  if (max == null) {
    const vdir = join(ctx.ROOT, 'venue');
    if (existsSync(vdir)) for (const f of readdirSync(vdir).filter(x => x.endsWith('.md'))) {
      const m = /pages?[^\n]{0,40}?(?:max|limit|up to|≤)[^\d\n]{0,12}(\d+)|(?:max|limit)[^\n]{0,30}?(\d+)\s*pages/i.exec(readFileSync(join(vdir, f), 'utf8'));
      if (m) { max = +(m[1] || m[2]); break; }
    }
  }
  let bad = errors.length || undef.length;
  if (max && pages > max) {
    bad = 1;
    const t = spawnSync('pdftotext', ['-f', String(pages), '-l', String(pages), '-layout', join(dir, stem + '.pdf'), '-'], { encoding: 'utf8' });
    const spill = t.status === 0 ? t.stdout.split('\n').filter(l => l.trim()).length - 1 : '?';
    console.log(`OVER the limit: ${pages} pages, venue allows ${max}. About ${spill} line(s) spill onto page ${pages}.`);
  } else if (max) console.log(`Within the ${max}-page limit.`);
  if (undef.length) console.log('Undefined: ' + undef.join(', '));
  if (bad) process.exit(1);
}

// ───────────────────────────── anon ─────────────────────────────
function cmdAnon(ctx, args, flag) {
  const src = args[0], names = (flag('--names') || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!src || !names.length) die('anon <paper.pdf|paper.txt> --names "First Last,other@mail.com,Institution" [--out file.txt]');
  const abs = resolve(process.cwd(), src);
  let text = abs.endsWith('.pdf')
    ? (() => { const r = spawnSync('pdftotext', ['-enc', 'UTF-8', abs, '-'], { encoding: 'utf8' }); if (r.status !== 0) die('pdftotext (poppler) is needed for PDFs.'); return r.stdout; })()
    : readFileSync(abs, 'utf8');
  const lines = text.split('\n'), keep = [];
  let removed = 0, hit = [];
  for (const l of lines) {
    const low = l.toLowerCase();
    if (names.some(n => low.includes(n.toLowerCase())) || /[\w.+-]+@[\w-]+\.[\w.]+/.test(l)) { removed++; if (removed <= 1 || !keep.includes('[Authors removed for review]')) keep.push('[Authors removed for review]'); continue; }
    keep.push(l);
  }
  const outText = keep.join('\n');
  const leaks = names.filter(n => outText.toLowerCase().includes(n.toLowerCase()) || outText.toLowerCase().includes(n.split(' ').pop().toLowerCase()));
  const outPath = resolve(process.cwd(), flag('--out') || basename(src).replace(/\.\w+$/, '') + '.anon.txt');
  writeFileSync(outPath, outText);
  console.log(`Removed ${removed} line(s). Wrote ${outPath}.`);
  if (leaks.length) { console.log('STILL PRESENT (check by hand): ' + leaks.join(', ')); process.exit(1); }
  console.log('No remaining occurrence of the given names, surnames or e-mails.');
}

// ───────────────────────────── methods ─────────────────────────────
function cmdMethods(ctx, args, flag) {
  const out = [];
  out.push('# Methods (draft assembled from the recorded memory)', '', '> Generated by `artdocs methods`. Planned work that has no evidence is listed as planned, never as done.', '');
  const pdir = join(ctx.ROOT, 'plans');
  const plans = existsSync(pdir) ? readdirSync(pdir).filter(f => f.endsWith('.jsonl')) : [];
  for (const f of plans) {
    const st = planState(join(pdir, f)); if (!st.frozen) continue;
    out.push(`## ${f.replace('.jsonl', '')}`, `Objective: ${st.frozen.objective}. Plan frozen ${st.frozen.ts.slice(0, 10)} (hash ${st.frozen.hash.slice(0, 12)}). Stop rule: ${st.frozen.stop_rule}. Exclusions allowed: ${st.frozen.exclusions}.`, '');
    for (const m of st.items.values()) {
      const state = m.evidence ? `done, evidence \`${m.evidence.file}\` (sha256 ${m.evidence.sha256.slice(0, 12)})` : m.deviation ? `**not done** — deviation: ${m.deviation.reason}` : '**planned, not yet measured**';
      out.push(`- ${m.id}: ${m.what} — ${state}`);
    }
    out.push('');
  }
  const prov = readJsonl(join(ctx.ROOT, 'provenance', 'log.jsonl'));
  if (prov.length) { out.push('## Processing steps', ''); for (const p of prov) out.push(`- ${p.ts.slice(0, 10)}: \`${p.cmd}\` → ${p.outputs.map(o => '`' + o.file + '`').join(', ')}`); out.push(''); }
  const edir = join(ctx.ROOT, 'experiments');
  if (existsSync(edir)) for (const f of readdirSync(edir).filter(x => x.endsWith('.md'))) out.push(`## Experiment: ${f.replace('.md', '')}`, '', readFileSync(join(edir, f), 'utf8').trim(), '');
  const dst = resolve(process.cwd(), flag('--out') || join(ctx.ROOT, '.generated', 'methods-draft.md'));
  mkdirSync(dirname(dst), { recursive: true });
  writeFileSync(dst, out.join('\n'));
  console.log(`Wrote ${relative(process.cwd(), dst)}.`);
}

export const EXTRAS_USAGE = `  plan new|freeze|done|deviate|check <id>   Freeze what must be measured before measuring; check says if the bench may be dismantled
  manifest record|map-numbers|check         Provenance: number -> script -> raw capture, with hashes (hash-chained log)
  package <dir> --credits "…" [--tar f]     SHA256SUMS, RO-Crate, verify.sh, CREDITS.md; never uploads
  review ledger add|seen|list|stop-check    Findings ledger across review rounds; says when only experiments remain
  refcheck run|context|report <refs.bib>    Crossref existence/metadata check; context file for a reading agent
  build <main.tex> [--pages-max N]          Compile with a pinned TeX, count pages, show spill, list undefined refs
  anon <paper.pdf> --names "A,B"            Remove author lines for external reviewers and report leaks
  methods [--out f]                         Methods draft from frozen plans, provenance and experiments`;

export async function runExtras(cmd, rest, ctx) {
  const flag = (name) => { const i = rest.indexOf(name); return i >= 0 && i + 1 < rest.length ? rest[i + 1] : null; };
  const pos = (n) => { const o = []; for (let i = n; i < rest.length; i++) { if (rest[i].startsWith('--')) { i++; continue; } o.push(rest[i]); } return o; };
  const valued = rest.filter((a, i) => !a.startsWith('--') && !(i > 0 && rest[i - 1].startsWith('--')));
  if (cmd === 'plan') return cmdPlan(ctx, valued, flag);
  if (cmd === 'manifest') return cmdManifest(ctx, valued, flag);
  if (cmd === 'package') return cmdPackage(ctx, valued, flag);
  if (cmd === 'refcheck') return await cmdRefcheck(ctx, valued, flag);
  if (cmd === 'build') return cmdBuild(ctx, valued, flag);
  if (cmd === 'anon') return cmdAnon(ctx, valued, flag);
  if (cmd === 'methods') return cmdMethods(ctx, valued, flag);
  if (cmd === 'review' && rest[0] === 'ledger') { const r2 = rest.slice(1); const f2 = (name) => { const i = r2.indexOf(name); return i >= 0 && i + 1 < r2.length ? r2[i + 1] : null; }; return cmdLedger(ctx, r2.filter((a, i) => !a.startsWith('--') && !(i > 0 && r2[i - 1].startsWith('--'))), f2); }
  return false;
}
