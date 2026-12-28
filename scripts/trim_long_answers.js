#!/usr/bin/env node
/*
 * Réduit l'effet « la bonne réponse est la plus longue ».
 * Quand la bonne option dépasse la plus longue des distracteurs, on retire sa
 * glose finale (parenthèse, incise après tiret cadratin, deux-points,
 * point-virgule ou virgule introduite par une préposition) et on la reverse
 * dans l'explication : aucune information n'est perdue.
 *
 * Ne touche que les bonnes réponses ; jamais les distracteurs ; jamais le fait.
 * Usage : node scripts/trim_long_answers.js [--check]
 */
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..', 'quiz');

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name === 'index.html') out.push(p);
  }
  return out;
}

const BAD_END = /(\b(le|la|les|un|une|des|du|de|au|aux|et|ou|ni|dans|sur|pour|avec|sans|par|en|à|a|qui|que|dont|selon|chez|entre|vers|comme|son|sa|ses|leur|leurs|ce|cet|cette|ces|mon|ton|notre|votre)\s*)$/i;
const BAD_START = /^(qui|que|qu'|dont|où|et|ou|ni|car|mais)\b/i;

function balanced(s) {
  let d = 0;
  for (const c of s) { if (c === '(') d++; else if (c === ')') { d--; if (d < 0) return false; } }
  return d === 0;
}

// retourne { core, tail } si l'option se termine par une glose retirable, sinon null
function peelGloss(opt) {
  let m;
  if ((m = opt.match(/^(.*?)\s*\(([^()]+)\)\s*$/)) && m[1].trim().length >= 25 &&
      !BAD_END.test(m[1].trim()) && balanced(m[1].trim())) {
    return { core: m[1].trim(), tail: m[2].trim() };
  }
  if ((m = opt.match(/^(.*?)\s+—\s+(.{8,})$/)) && m[1].trim().length >= 25 &&
      !BAD_END.test(m[1].trim()) && !BAD_START.test(m[2])) {
    return { core: m[1].trim(), tail: m[2].trim() };
  }
  if ((m = opt.match(/^(.*?)\s+:\s+(.{10,})$/)) && m[1].trim().length >= 25 && !BAD_END.test(m[1].trim())) {
    return { core: m[1].trim(), tail: m[2].trim() };
  }
  if ((m = opt.match(/^(.*?)\s*;\s*(.{10,})$/)) && m[1].trim().length >= 25 && !BAD_END.test(m[1].trim())) {
    return { core: m[1].trim(), tail: m[2].trim() };
  }
  if ((m = opt.match(/^(.*?),\s+((?:sans|sauf|avec|selon|pour|dans|après|avant|lors|chez|en|à|au|aux)\b.{8,})$/)) &&
      m[1].trim().length >= 25 && !BAD_END.test(m[1].trim()) && balanced(m[1].trim())) {
    return { core: m[1].trim(), tail: m[2].trim() };
  }
  return null;
}

// repère chaque question, son bloc opts et son champ a
function spans(html) {
  const m = /QUESTIONS\s*=\s*\[/.exec(html);
  if (!m) return null;
  const open = html.indexOf('[', m.index);
  let depth = 0, q = null, close = -1;
  for (let i = open; i < html.length; i++) {
    const c = html[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) { close = i; break; } }
  }
  if (close < 0) return null;
  const out = [];
  let i = open + 1;
  while (i < close) {
    if (html[i] === '{') {
      let d = 0, q2 = null, end = -1;
      for (let k = i; k < close; k++) {
        const c = html[k];
        if (q2) { if (c === '\\') k++; else if (c === q2) q2 = null; continue; }
        if (c === '"' || c === "'") q2 = c;
        else if (c === '{') d++;
        else if (c === '}') { d--; if (d === 0) { end = k; break; } }
      }
      if (end < 0) break;
      const obj = html.slice(i, end + 1);
      const oi = obj.search(/(?:"opts"|opts)\s*:\s*\[/);
      if (oi >= 0) {
        const ob = obj.indexOf('[', oi);
        let dd = 0, qq = null, cb = -1;
        for (let k = ob; k < obj.length; k++) {
          const c = obj[k];
          if (qq) { if (c === '\\') k++; else if (c === qq) qq = null; continue; }
          if (c === '"' || c === "'") qq = c;
          else if (c === '[') dd++;
          else if (c === ']') { dd--; if (dd === 0) { cb = k; break; } }
        }
        const am = /((?:"a"|a)\s*:\s*)(\d+)/.exec(obj);
        if (cb > 0 && am) out.push({ start: i, end: end + 1, obj, ob, cb, a: +am[2] });
      }
      i = end + 1;
    } else i++;
  }
  return { open, close, objs: out };
}

function splitOpts(inner) {
  const out = []; let d = 0, q = null, s = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '[' || c === '{' || c === '(') d++;
    else if (c === ']' || c === '}' || c === ')') d--;
    else if (c === ',' && d === 0) { out.push(inner.slice(s, i)); s = i + 1; }
  }
  out.push(inner.slice(s));
  return out.map(x => x.trim()).filter(Boolean);
}

function processHtml(html) {
  const sp = spans(html);
  if (!sp) return { changed: 0, html };
  let edits = [], changed = 0;
  for (const o of sp.objs) {
    const rawOpts = splitOpts(o.obj.slice(o.ob + 1, o.cb));
    if (rawOpts.length !== 4) continue;
    let vals;
    try { vals = rawOpts.map(x => JSON.parse(x)); } catch (e) { continue; }
    const a = o.a;
    const sec = Math.max(...vals.map((v, k) => k === a ? -1 : v.trim().length));
    if (vals[a].trim().length <= sec) continue;
    let core = vals[a].trim();
    const tails = [];
    let guard = 0;
    while (core.length > sec && guard < 4) {
      const g = peelGloss(core);
      if (!g) break;
      tails.unshift(g.tail);
      core = g.core;
      guard++;
    }
    if (!tails.length) continue;
    vals[a] = core;
    const sep = o.obj.slice(o.ob + 1, o.cb).includes('", "') ? ', ' : ',';
    const newArr = '[' + vals.map(v => JSON.stringify(v)).join(sep) + ']';
    let newObj = o.obj.slice(0, o.ob) + newArr + o.obj.slice(o.cb + 1);
    const exm = /((?:"ex"|ex)\s*:\s*)("(?:[^"\\]|\\.)*")/.exec(newObj);
    if (exm) {
      let exTxt = JSON.parse(exm[2]);
      for (const t of tails) {
        if (!exTxt.toLowerCase().includes(t.toLowerCase())) exTxt = exTxt.replace(/\s*$/, '') + ' Rappel : ' + t + '.';
      }
      newObj = newObj.slice(0, exm.index) + exm[1] + JSON.stringify(exTxt) + newObj.slice(exm.index + exm[0].length);
    }
    edits.push([o.start, o.end, newObj]);
    changed++;
  }
  edits.sort((x, y) => y[0] - x[0]);
  for (const [s, e, rep] of edits) html = html.slice(0, s) + rep + html.slice(e);
  return { changed, html };
}

if (require.main === module) {
  const check = process.argv.includes('--check');
  const files = walk(ROOT, []).sort();
  let n = 0, ch = 0, bad = 0;
  for (const f of files) {
    const html = fs.readFileSync(f, 'utf8');
    let r;
    try { r = processHtml(html); } catch (e) { console.log('ERR', f, e.message); bad++; continue; }
    n++;
    if (r.changed) { ch += r.changed; if (!check) fs.writeFileSync(f, r.html); }
  }
  console.log(n, 'quiz,', ch, 'bonnes réponses raccourcies', check ? '(dry-run)' : '', bad ? ('— ' + bad + ' erreurs') : '');
}
module.exports = { processHtml, peelGloss };
