#!/usr/bin/env node
/*
 * Rééquilibre la position de la bonne réponse dans tous les quiz.
 * - réordonne les options de chaque question (la bonne réponse va sur une
 *   position cible) ;
 * - met à jour « a » ;
 * - ne touche à aucun texte (ni q, ni opts, ni ex).
 * Déterministe : le même fichier donne toujours le même résultat (hash du chemin).
 *
 * Usage : node scripts/rebalance_quiz.js [--check]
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

function hashStr(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function shuffle(arr, rnd) { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; }

function findArray(start, text) { // start = index of '['
  let depth = 0, q = null;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

function splitTopLevel(inner) { // contenu d'un tableau : découpe sur les virgules de niveau 0
  const out = []; let depth = 0, q = null, s = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '[' || c === '{' || c === '(') depth++;
    else if (c === ']' || c === '}' || c === ')') depth--;
    else if (c === ',' && depth === 0) { out.push(inner.slice(s, i)); s = i + 1; }
  }
  out.push(inner.slice(s));
  return out.map(x => x.trim()).filter(x => x.length);
}

function parseQuestionsSpan(html) {
  const m = /QUESTIONS\s*=\s*\[/.exec(html);
  if (!m) return null;
  const open = html.indexOf('[', m.index);
  const close = findArray(open, html);
  if (close < 0) return null;
  const inner = html.slice(open + 1, close);
  const chunks = splitTopLevel(inner);
  const objs = [];
  for (const ch of chunks) {
    if (!ch.startsWith('{')) continue;
    const optsAt = ch.search(/(?:"opts"|opts)\s*:\s*\[/);
    if (optsAt < 0) continue;
    const ob = ch.indexOf('[', optsAt);
    const cb = findArray(ob, ch);
    if (cb < 0) continue;
    const rawOpts = splitTopLevel(ch.slice(ob + 1, cb));
    const am = /(?:"a"|a)\s*:\s*(\d+)/.exec(ch);
    if (!am || rawOpts.length !== 4) continue;
    objs.push({ chunk: ch, ob, cb, rawOpts, a: +am[1] });
  }
  return { open, close, objs };
}

function evalString(raw) {
  const v = raw.trim();
  if (!/^["']/.test(v)) throw new Error('pas une chaîne: ' + v.slice(0, 40));
  return vm.runInNewContext('(' + v + ')', {}, { timeout: 500 });
}

function reorder(html, seedKey) {
  const sp = parseQuestionsSpan(html);
  if (!sp) return { changed: 0, error: 'QUESTIONS introuvable' };
  const n = sp.objs.length;
  const rnd = mulberry32(hashStr(seedKey));
  // positions cibles : répartition la plus égale possible, motif mélangé
  const base = Math.floor(n / 4), rem = n % 4;
  const targets = [];
  for (let k = 0; k < 4; k++) for (let c = 0; c < base + (k < rem ? 1 : 0); c++) targets.push(k);
  shuffle(targets, rnd);
  // sérialisation : on reconstruit le texte des options en gardant le style de séparateur
  const edits = [];
  sp.objs.forEach((o, i) => {
    const t = targets[i];
    const correct = o.rawOpts[o.a].trim();
    const distract = o.rawOpts.filter((_, k) => k !== o.a).map(x => x.trim());
    const newOpts = new Array(4);
    newOpts[t] = correct;
    let di = 0;
    for (let k = 0; k < 4; k++) if (k !== t) newOpts[k] = distract[di++];
    if (newOpts.join('\u0000') === o.rawOpts.map(x => x.trim()).join('\u0000')) return; // déjà en place
    const sep = o.chunk.slice(o.ob + 1, o.cb).includes('", "') ? ', ' : ',';
    const newArr = '[' + newOpts.join(sep) + ']';
    // remplacement dans le chunk (coordonnées relatives au chunk)
    const newChunk = o.chunk.slice(0, o.ob) + newArr + o.chunk.slice(o.cb + 1);
    const am = /((?:"a"|a)\s*:\s*)(\d+)/;
    const newChunk2 = newChunk.replace(am, (mm, p1) => p1 + t);
    const startInHtml = html.indexOf(o.chunk);
    edits.push([startInHtml, startInHtml + o.chunk.length, newChunk2]);
  });
  edits.sort((a, b) => b[0] - a[0]);
  let out = html;
  for (const [s, e, rep] of edits) out = out.slice(0, s) + rep + out.slice(e);
  return { changed: edits.length, html: out };
}

if (require.main === module) {
  const check = process.argv.includes('--check');
  const files = walk(ROOT, []).sort();
  let total = 0, changed = 0, bad = 0;
  for (const f of files) {
    const html = fs.readFileSync(f, 'utf8');
    const rel = path.relative(path.dirname(ROOT), f);
    let r;
    try { r = reorder(html, rel); } catch (e) { console.log('ERR', rel, e.message); bad++; continue; }
    if (r.error) { console.log('ERR', rel, r.error); bad++; continue; }
    total++;
    if (r.changed) {
      changed++;
      if (!check) fs.writeFileSync(f, r.html);
    }
  }
  console.log(total, 'quiz traités,', changed, 'modifiés,', bad, 'erreurs' + (check ? ' (dry-run)' : ''));
}
module.exports = { reorder, parseQuestionsSpan, evalString };
