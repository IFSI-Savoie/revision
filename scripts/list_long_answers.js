#!/usr/bin/env node
/* Liste les questions où la bonne réponse dépasse le plus long distracteur
 * de plus de SEUIL caractères. Usage : node scripts/list_long_answers.js [seuil=40]
 */
const fs = require('fs'), path = require('path');
const { walk, extractQuestions } = require('./audit_quiz');
const ROOT = path.resolve(__dirname, '..');
const seuil = +(process.argv[2] || 40);
const rows = [];
for (const f of walk(path.join(ROOT, 'quiz'), []).sort()) {
  const Q = extractQuestions(fs.readFileSync(f, 'utf8'));
  if (!Array.isArray(Q)) { console.error('parse KO', f); continue; }
  Q.forEach((q, i) => {
    const L = q.opts.map(x => String(x).trim().length);
    const sec = Math.max(...L.filter((_, k) => k !== q.a));
    if (L[q.a] - sec > seuil) rows.push({ f: path.relative(ROOT, f), i, gap: L[q.a] - sec, q });
  });
}
rows.sort((a, b) => b.gap - a.gap);
for (const r of rows) {
  console.log(`\n=== ${r.f}  Q${r.i + 1}  a=${r.q.a}  écart=${r.gap}`);
  console.log('Q: ' + r.q.q);
  r.q.opts.forEach((o, k) => console.log(`  ${k === r.q.a ? '*' : ' '}${k} [${String(o).length}] ${o}`));
  console.log('EX: ' + r.q.ex);
}
console.log(`\n${rows.length} question(s) avec un écart > ${seuil}`);
