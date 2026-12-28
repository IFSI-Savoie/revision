#!/usr/bin/env node
/* Audit des quiz : positions de la bonne réponse, longueurs, doublons, parsing JS.
 * Usage : node scripts/audit_quiz.js [--json]
 */
const fs = require('fs'), path = require('path'), vm = require('vm');

const ROOT = path.resolve(__dirname, '..', 'quiz');

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name === 'index.html') out.push(p);
  }
  return out;
}

function scriptsOf(html) {
  return [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
}

function syntaxErrors(html) {
  const errs = [];
  scriptsOf(html).forEach((s, i) => {
    try { new vm.Script(s); } catch (e) { errs.push('script#' + i + ': ' + e.message); }
  });
  return errs;
}

function extractQuestions(html) {
  const sc = scriptsOf(html).find(s => /(?:var|let|const|window\.)\s*QUESTIONS\b/.test(s) && /\[\s*\{/.test(s));
  if (!sc) return null;
  const i = sc.search(/QUESTIONS\s*=\s*\[/);
  const j = sc.indexOf('];', i);
  if (i < 0 || j < 0) return null;
  const literal = sc.slice(sc.indexOf('[', i), j + 2);
  try {
    const ctx = {}; vm.createContext(ctx);
    vm.runInContext('__Q = ' + literal.replace(/,\s*\]$/, ']') , ctx, { timeout: 2000 });
    return ctx.__Q;
  } catch (e) { return { error: e.message }; }
}

function norm(s) { return String(s).toLowerCase().replace(/\s+/g, ' ').trim(); }

function audit() {
  const files = walk(ROOT, []).sort();
  const res = { files: [], positions: [0, 0, 0, 0], total: 0, longest: 0, longestTies: 0, dupOpts: [], malformed: [], parseErrors: [] };
  for (const f of files) {
    const rel = path.relative(path.resolve(__dirname, '..'), f);
    const html = fs.readFileSync(f, 'utf8');
    const errs = syntaxErrors(html);
    const Q = extractQuestions(html);
    const rec = { file: rel, count: 0, pos: [0, 0, 0, 0], longest: 0, errs, qerr: null };
    if (Q && Q.error) { rec.qerr = Q.error; res.parseErrors.push(rel + ': ' + Q.error); res.files.push(rec); continue; }
    if (!Array.isArray(Q)) { rec.qerr = 'QUESTIONS introuvable'; res.files.push(rec); continue; }
    if (errs.length) res.parseErrors.push(rel + ': ' + errs.join('; '));
    Q.forEach((q, qi) => {
      rec.count++; res.total++;
      const a = Number(q.a);
      if (Number.isInteger(a) && a >= 0 && a < 4) { rec.pos[a]++; res.positions[a]++; }
      else res.malformed.push(rel + ' Q' + (qi + 1) + ': a hors bornes (' + q.a + ')');
      const opts = q.opts || [];
      if (opts.length !== 4) res.malformed.push(rel + ' Q' + (qi + 1) + ': ' + opts.length + ' options');
      const lens = opts.map(o => String(o).trim().length);
      if (lens.length) {
        const mx = Math.max(...lens);
        const winners = lens.map((l, k) => l === mx ? k : -1).filter(k => k >= 0);
        if (winners.length === 1 && winners[0] === a) { rec.longest++; res.longest++; }
        else if (winners.length > 1 && winners.includes(a)) { res.longestTies++; }
      }
      const seen = {};
      opts.forEach((o, k) => { const n = norm(o); if (seen[n] !== undefined) res.dupOpts.push(rel + ' Q' + (qi + 1) + ': doublon options ' + seen[n] + '/' + k); else seen[n] = k; });
      if (!q.q || !String(q.q).trim()) res.malformed.push(rel + ' Q' + (qi + 1) + ': question vide');
      if (!q.ex || !String(q.ex).trim()) res.malformed.push(rel + ' Q' + (qi + 1) + ': explication vide');
    });
    res.files.push(rec);
  }
  return res;
}

if (require.main === module) {
  const r = audit();
  if (process.argv.includes('--json')) { console.log(JSON.stringify(r)); process.exit(0); }
  console.log('Fichiers :', r.files.length, '— questions :', r.total);
  console.log('Positions de a :', r.positions.map(x => x + ' (' + (100 * x / r.total).toFixed(1) + '%)').join('  '));
  console.log('Bonne réponse = option la plus longue (unique) :', r.longest, '(' + (100 * r.longest / r.total).toFixed(1) + '%)');
  console.log('Doublons :', r.dupOpts.length, '— malformées :', r.malformed.length, '— erreurs de parsing :', r.parseErrors.length);
  for (const e of r.parseErrors) console.log('  PARSE', e);
  for (const e of r.dupOpts) console.log('  DUP', e);
  for (const e of r.malformed) console.log('  MAL', e);
  for (const f of r.files) {
    if (f.qerr) console.log('  QERR', f.file, f.qerr);
  }
  const bad = r.files.filter(f => f.count && Math.max(...f.pos) / f.count > 0.4);
  console.log('Quiz déséquilibrés (>40 % sur une position) :', bad.length);
  for (const f of bad) console.log('  ', path.basename(path.dirname(path.dirname(f.file))) + '/' + path.basename(path.dirname(f.file)), f.pos.join('/'));
}
module.exports = { audit, extractQuestions, syntaxErrors, walk, scriptsOf };
