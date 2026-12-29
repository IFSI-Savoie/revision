#!/usr/bin/env node
/*
 * Recopie le tableau QUESTIONS du site (quiz/…/index.html) dans le fichier
 * quiz_*.html d'origine sur Proton Drive, pour que build_site.py régénère
 * le site à l'identique après un rebuild.
 *
 * La correspondance est faite par contenu (les énoncés des questions), pas par
 * le nom des fichiers : chaque quiz du site est relié au fichier Drive qui
 * partage le plus d'énoncés. Rien n'est écrit sans --apply.
 *
 * Usage : node scripts/sync_drive_quiz.js [--apply]
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const QUIZ = path.join(ROOT, 'quiz');

// chemin du Drive lu dans scripts/paths.py (non versionné)
function drivePath() {
  const p = path.join(__dirname, 'paths.py');
  if (!fs.existsSync(p)) return null;
  const m = /^DRIVE\s*=\s*["'](.+)["']\s*$/m.exec(fs.readFileSync(p, 'utf8'));
  return m ? m[1] : null;
}

function walk(dir, filter, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '.DS_Store') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, filter, out);
    else if (filter(e.name)) out.push(p);
  }
  return out;
}

// renvoie { start, end, literal, value } du tableau QUESTIONS ou null
function locate(html) {
  const m = /(?:var|let|const)?\s*(?:window\.)?QUESTIONS\s*=\s*(?:(?:window\.)?QUESTIONS\s*=\s*)?\[/.exec(html);
  if (!m) return null;
  const open = html.indexOf('[', m.index);
  let d = 0, q = null, close = -1;
  for (let i = open; i < html.length; i++) {
    const c = html[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '[') d++;
    else if (c === ']') { d--; if (d === 0) { close = i; break; } }
  }
  if (close < 0) return null;
  const literal = html.slice(open, close + 1);
  let value = null;
  try { const ctx = {}; vm.createContext(ctx); vm.runInContext('__Q=' + literal, ctx, { timeout: 3000 }); value = ctx.__Q; } catch (e) { /* ignore */ }
  return { start: open, end: close + 1, literal, value };
}

function norm(s) { return String(s).replace(/\s+/g, ' ').trim().toLowerCase(); }

function main() {
  const apply = process.argv.includes('--apply');
  const DRIVE = drivePath();
  if (!DRIVE || !fs.existsSync(DRIVE)) { console.error('DRIVE introuvable (scripts/paths.py)'); process.exit(2); }
  const siteFiles = walk(QUIZ, n => n === 'index.html').sort();
  // ignore les copies « Edit conflict » créées par Proton Drive
  const driveFiles = walk(DRIVE, n => /^quiz_.*\.html$/.test(n) && !/edit conflict/i.test(n));
  const drive = driveFiles.map(f => {
    const html = fs.readFileSync(f, 'utf8');
    return { f, html, loc: locate(html) };
  });
  const usable = drive.filter(d => d.loc && Array.isArray(d.loc.value));

  let synced = 0, skipped = 0, unmatched = 0;
  for (const sf of siteFiles) {
    const html = fs.readFileSync(sf, 'utf8');
    const loc = locate(html);
    if (!loc || !Array.isArray(loc.value)) { console.log('SKIP (site)', path.relative(ROOT, sf)); skipped++; continue; }
    const keys = new Set(loc.value.map(q => norm(q.q).slice(0, 70)));
    let best = null, bestScore = 0;
    for (const d of usable) {
      let sc = 0;
      for (const q of d.loc.value) if (keys.has(norm(q.q).slice(0, 70))) sc++;
      if (sc > bestScore) { bestScore = sc; best = d; }
    }
    if (!best || bestScore < Math.max(1, Math.floor(loc.value.length / 2))) {
      console.log('AUCUNE SOURCE DRIVE pour', path.relative(ROOT, sf));
      unmatched++; continue;
    }
    // le DRIVE garde sa déclaration (const/let/var, window.QUESTIONS = …) et son style d'indentation
    const newHtml = best.html.slice(0, best.loc.start) + loc.literal + best.html.slice(best.loc.end);
    if (newHtml === best.html) { skipped++; continue; }
    if (apply) fs.writeFileSync(best.f, newHtml);
    synced++;
    console.log((apply ? 'synchro ' : 'à écrire ') + path.basename(path.dirname(best.f)) + '/' + path.basename(best.f) + ' <- ' + path.basename(path.dirname(sf)));
  }
  console.log(synced, 'fichiers Drive ' + (apply ? 'mis à jour' : 'à mettre à jour'), ',', skipped, 'inchangés,', unmatched, 'sans source');
}

main();
