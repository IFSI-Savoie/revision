#!/usr/bin/env python3
"""Génère le site statique des révisions IFSI.

Sources : Proton Drive (PDFs/fiches/quiz originaux, jamais modifiés) + JSON de suivi.
Sortie  : ~/Sites/ifsi-revisions (index.html, pages UE/modules, fiches/, quiz/, stats.json)

Le score des quiz est enregistré dans localStorage du navigateur (injection dans les
copies uniquement — les originaux du Drive restent intacts).
"""
import json, os, re, shutil, sys, time, unicodedata

try:
    from paths import DRIVE, STATUS
except ImportError:
    import sys, os
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from paths import DRIVE, STATUS
SITE = os.path.expanduser("~/Sites/ifsi-revisions")

# URL du worker Cloudflare qui agrège les visites. À renseigner après "wrangler deploy"
# (voir ~/Sites/ifsi-stats-worker/README.md). Laisser vide pour ne rien envoyer.
WORKER_URL = "https://ifsi-stats-worker.ifsi-savoie.workers.dev"

def slug(text):
    t = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-zA-Z0-9]+", "-", t).strip("-").lower()

def esc(s):
    return str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

QUIZ_INJECT = """<script>
(function(){
  var QZ = %s;
  function save(score, total){
    try {
      var p = JSON.parse(localStorage.getItem('ifsi_progress')||'{}');
      var prev = p[QZ] || {};
      p[QZ] = {best: Math.max(prev.best||0, score), last: score, total: total,
               attempts: (prev.attempts||0)+1, done: score/total >= 0.5};
      localStorage.setItem('ifsi_progress', JSON.stringify(p));
    } catch(e){}
  }
  window.addEventListener('load', function(){
    var _orig = window.finish;
    if (typeof _orig !== 'function') return;
    window.finish = function(){
      _orig.apply(this, arguments);
      try { save(window.score||0, (window.QUESTIONS&&window.QUESTIONS.length)||12); } catch(e){}
    };
  });
})();
</script>"""

THEME_HEAD = """<link rel="stylesheet" href="%sassets/theme.css">
<script src="%sassets/theme.js"></script>
"""


def theme_head(root):
    """Balises du thème clair/sombre (assets/theme.css + theme.js) pour une page."""
    return THEME_HEAD % (root, root)

BACK_UE = '<a class="back-ue" href="%s">← Retour vers l\'UE</a>'


def add_back_link(html, href):
    """Insère le bouton « Retour vers l'UE » en tête de la page quiz (dans .wrap)."""
    link = BACK_UE % href
    m = re.search(r'<div class="wrap">\n', html)
    if m:
        return html[:m.end()] + "  " + link + "\n" + html[m.end():]
    i = html.find("<body")
    if i != -1:
        j = html.find(">", i) + 1
        return html[:j] + link + "\n" + html[j:]
    return link + html


STYLE = """  :root { --purple:#6d4aff; --purple-dark:#5233cc; --bg:#f6f5ff; --card:#fff; --text:#1c1b2e; --muted:#6b6890; --green:#2e9e5b; --gold:#e5b800; }
  * { box-sizing:border-box; margin:0; padding:0; }
  body { font-family:-apple-system,"Segoe UI",Roboto,Arial,sans-serif; background:var(--bg); color:var(--text); padding:24px 16px; }
  .wrap { max-width:960px; margin:0 auto; }
  header { text-align:center; margin-bottom:28px; }
  header h1 a { color:var(--purple); text-decoration:none; font-size:1.9rem; }
  header p { color:var(--muted); }
  .crumb { color:var(--muted); font-size:.88rem; margin-bottom:14px; }
  .crumb a { color:var(--purple); text-decoration:none; }
  h1.mod { color:var(--purple); font-size:1.5rem; margin-bottom:18px; }
  .progress-global { background:var(--card); border-radius:16px; box-shadow:0 4px 18px rgba(109,74,255,.10); padding:20px 24px; margin-bottom:24px; text-align:center; }
  .track { background:#edeaff; border-radius:999px; height:14px; overflow:hidden; margin:0 auto; max-width:520px; }
  .fill { background:linear-gradient(90deg,var(--purple),var(--green)); height:100%; border-radius:999px; width:0%%; transition:width .6s ease; }
  #prog-count { margin-top:8px; color:var(--muted); font-size:.9rem; }
  nav.cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(280px,1fr)); gap:16px; }
  .domain { background:var(--card); border-radius:16px; box-shadow:0 4px 18px rgba(109,74,255,.10); padding:20px; }
  .domain h3 { color:var(--purple); font-size:1rem; margin-bottom:12px; }
  a.row { display:flex; justify-content:space-between; align-items:center; color:var(--text); text-decoration:none; background:#f3f1ff; border-radius:10px; padding:10px 12px; margin-bottom:8px; font-size:.92rem; border:2px solid transparent; transition:border .15s; }
  a.row:hover { border-color:var(--purple); }
  a.row .cnt { color:var(--muted); font-size:.82rem; }
  .badge { display:inline-block; border-radius:999px; padding:3px 10px; font-weight:700; font-size:.78rem; }
  .badge.ok { background:#e5f6ec; color:var(--green); }
  .badge.read { background:#fffbe8; color:#9a7d00; }
  .badge.todo { background:#f3f1ff; color:var(--purple); }
  .status-row { display:flex; align-items:center; gap:14px; flex-wrap:wrap; background:var(--card); border-radius:16px; box-shadow:0 4px 18px rgba(109,74,255,.10); padding:18px 22px; margin-bottom:24px; }
  .score-best { color:var(--muted); font-size:.9rem; }
  button.mark { background:var(--purple); color:#fff; border:none; border-radius:10px; padding:10px 18px; font-weight:700; cursor:pointer; font-size:.9rem; }
  button.mark.done { background:var(--green); }
  .links { display:grid; grid-template-columns:repeat(auto-fit,minmax(240px,1fr)); gap:16px; margin-bottom:24px; }
  .link-card { background:var(--card); border-radius:16px; box-shadow:0 4px 18px rgba(109,74,255,.10); padding:22px; text-decoration:none; color:var(--text); border:2px solid transparent; transition:border .15s; }
  .link-card:hover { border-color:var(--purple); }
  .link-card h2 { font-size:1.05rem; margin-bottom:6px; color:var(--purple); }
  .link-card p { color:var(--muted); font-size:.9rem; }
  .up { display:block; margin-top:26px; color:var(--purple); text-decoration:none; font-size:.9rem; }"""

PAGE = """<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>%s — Révisions IFSI</title>
<style>%s</style>
%s</head>
<body><div class="wrap">%s%s
<script>%s</script>
</div></body></html>"""

JS_TRACK = """
var WORKER_URL = %s;
(function(){
  try {
    var path = decodeURIComponent(location.pathname).replace(/^.*\\/revision\\//,'').replace(/index\\.html$/,'').replace(/\\/$/,'');
    if (!path) path = '(accueil)';
    if (path === 'stats') return;
    var day = new Date().toISOString().slice(0,10);
    var mine = {};
    try { mine = JSON.parse(localStorage.getItem('ifsi_views')||'{}'); } catch(e){}
    mine[path] = mine[path] ? { n: mine[path].n+1, last: day } : { n:1, last:day };
    try { localStorage.setItem('ifsi_views', JSON.stringify(mine)); } catch(e){}
    send(path, day);
  } catch(e){}
  function send(path, day){
    var vid = null;
    try { vid = localStorage.getItem('ifsi_vid'); } catch(e){}
    if (!vid) {
      vid = Math.random().toString(36).slice(2,10) + Math.random().toString(36).slice(2,10);
      try { localStorage.setItem('ifsi_vid', vid); } catch(e){}
    }
    var payload = JSON.stringify({ path: path, visitorId: vid, day: day });
    try {
      navigator.sendBeacon && navigator.sendBeacon(WORKER_URL + '/visit', new Blob([payload], { type: 'application/json' }));
    } catch(e) {
      fetch(WORKER_URL + '/visit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true }).catch(function(){});
    }
  }
})();
"""

JS_PROGRESS_HOME = """
fetch('stats.json').then(r=>r.json()).then(function(cat){
  var p; try { p = JSON.parse(localStorage.getItem('ifsi_progress')||'{}'); } catch(e){ p={}; }
  var done = 0;
  cat.forEach(function(m){
    var k = m.key || m.slug; var q = p[k], read = p['__read__'+k];
    if ((q && q.done) || read) done++;
  });
  var pct = Math.round(done/cat.length*100);
  document.getElementById('prog-fill').style.width = pct+'%';
  document.getElementById('prog-count').textContent = done + ' / ' + cat.length + ' modules réalisés (' + pct + '%)';
});"""

JS_MODULE = """
var SLUG = %s;
function P(){ try { return JSON.parse(localStorage.getItem('ifsi_progress')||'{}'); } catch(e){ return {}; } }
function save(p){ try { localStorage.setItem('ifsi_progress', JSON.stringify(p)); } catch(e){} }
function refresh(){
  var p = P(), q = p[SLUG], read = p['__read__'+SLUG], quizOk = q && q.done;
  var b = document.getElementById('badge');
  if (read && quizOk) { b.className='badge ok'; b.textContent='Réalisé'; }
  else if (read || quizOk) { b.className='badge read'; b.textContent=(read?'Fiche lue':'Quiz réussi')+' — presque !'; }
  else { b.className='badge todo'; b.textContent='À faire'; }
  document.getElementById('best').textContent = q
    ? ('Meilleur score : '+q.best+'/'+q.total+' ('+q.attempts+' tentative'+(q.attempts>1?'s':'')+')')
    : 'Pas encore de score enregistré';
  var btn = document.getElementById('markBtn');
  btn.className = read ? 'mark done' : 'mark';
  btn.textContent = read ? 'Fiche lue' : 'Marquer la fiche comme lue';
}
document.getElementById('markBtn').onclick = function(){
  var p = P(); p['__read__'+SLUG] = !p['__read__'+SLUG]; save(p); refresh();
};
refresh();"""


def module_slug(m):
    """Slug d'un module : « slug » explicite du STATUS, sinon dérivé du nom.

    Certains modules gardent un slug historique court (ex. « psychologie »)
    différent de slug(module) ; un rebuild doit le conserver, sinon les
    dossiers et les clés de progression changent.
    """
    return m.get("slug") or slug(m["module"])


def progress_keys(mods):
    """Clé localStorage par module : le slug, sauf collision entre modules.

    Deux modules de même nom (ex. « Ressources pédagogiques du semestre 1 »
    présent dans 3 UE) partageaient le même slug et donc la même progression.
    Dans ce cas la clé est préfixée par l'UE.
    """
    from collections import Counter
    def key_parts(m):
        parts = [x for x in m["relpath"].split("/") if x.strip()]
        uslug = m.get("uslug") or (slug(parts[1]) if len(parts) > 1 else "sans-ue")
        return (slug(parts[0]), uslug, module_slug(m))
    cnt = Counter(k[2] for k in (key_parts(m) for m in mods))
    out = {}
    for m in mods:
        ds, us, sl = key_parts(m)
        out[(ds, us, sl)] = (us.split("-")[0] + "-" + us.split("-")[1] + "-" + us.split("-")[2] + "-" + sl) if cnt[sl] > 1 else sl
    return out

def home_page(domains, ue_slugs=None):
    body = ["<header><h1><a href='index.html'>Révisions IFSI</a></h1>",
            "<p>Fiches et quiz de révision — Cours 2026-2029</p></header>",
            "<div class='progress-global'><div class='track'><div class='fill' id='prog-fill'></div></div>",
            "<div id='prog-count'>Chargement…</div></div>", "<nav class='cards'>"]
    for d, ues in domains.items():
        body.append("<div class='domain'><h3>%s</h3>" % esc(d))
        for u, mods in ues.items():
            ndone = sum(1 for m in mods if m["status"] == "DONE")
            us = (ue_slugs or {}).get((d, u)) or slug(u)
            body.append("<a class='row' href='%s'>%s<span class='cnt'>%d/%d</span></a>"
                        % (slug(d) + "/" + us + "/index.html", esc(u), ndone, len(mods)))
        body.append("</div>")
    body.append("</nav>")
    return PAGE % ("Accueil", STYLE, theme_head(""), "\n".join(body), "", JS_TRACK % json.dumps(WORKER_URL) + "\n" + JS_PROGRESS_HOME)

def ue_page(domains, ue_slugs=None):
    pages = {}
    for d, ues in domains.items():
        for u, mods in ues.items():
            root = "../../"
            body = ["<header><h1><a href='" + root + "index.html'>Révisions IFSI</a></h1>",
                    "<p>%s</p></header>" % esc(u),
                    "<div class='crumb'><a href='%sindex.html'>Accueil</a> › %s</div>" % (root, esc(d)),                    "<nav class='cards'><div class='domain'>"]
            for m in mods:
                body.append("<a class='row' href='%s/index.html'>%s<span class='badge todo' data-slug='%s'>?</span></a>"
                            % (m["slug"], esc(m["module"]), m.get("key") or m["slug"]))
            body.append("</div></nav>")
            js = """
fetch('../../stats.json').then(r=>r.json()).then(function(cat){
  var p; try { p = JSON.parse(localStorage.getItem('ifsi_progress')||'{}'); } catch(e){ p={}; }
  document.querySelectorAll('[data-slug]').forEach(function(el){
    var s = el.dataset.slug, q = p[s], read = p['__read__'+s], quizOk = q && q.done;
    if (read && quizOk) { el.className='badge ok'; el.textContent='Réalisé'; }
    else if (read || quizOk) { el.className='badge read'; el.textContent=read?'Lue':'Quiz'; }
    else { el.className='badge todo'; el.textContent='À faire'; }
  });
});"""
            us = (ue_slugs or {}).get((d, u)) or slug(u)
            pages[(slug(d), us)] = PAGE % (u, STYLE, theme_head(root), "\n".join(body), "", JS_TRACK % json.dumps(WORKER_URL) + "\n" + js)
    return pages

def module_page(m):
    root = "../../../"
    body = ["<div class='crumb'><a href='%sindex.html'>Accueil</a> › %s › %s</div>"
            % (root, esc(m["domaine"]), esc(m["ue"])),
            "<h1 class='mod'>%s</h1>" % esc(m["module"]),
            "<div class='status-row'><span class='badge todo' id='badge'>À faire</span>",
            "<span class='score-best' id='best'></span>",
            "<button class='mark' id='markBtn'>Marquer la fiche comme lue</button></div>",
            "<div class='links'>"]
    if m["fiche"]:
        body.append("<a class='link-card' href='%sindex.html'><h2>Fiche de révision</h2><p>Synthèse du cours, tableaux, impératifs par cœur. Imprimable.</p></a>" % (root + m["fiche"]))
    if m["quiz"]:
        body.append("<a class='link-card' href='%sindex.html'><h2>Quiz</h2><p>12 questions difficiles avec explication des pièges. Le score s'enregistre automatiquement.</p></a>" % (root + m["quiz"]))
    body.append("</div><a class='up' href='%s%s/%s/index.html'>Retour à l'UE</a>"
                % (root, m["dslug"], m["uslug"]))
    return PAGE % (m["module"], STYLE, theme_head(root), "\n".join(body), "", JS_TRACK % json.dumps(WORKER_URL) + "\n" + JS_MODULE % json.dumps(m.get("key") or m["slug"]))

def init_analytics():
    """Crée/réinitialise analytics.json (instantané vide si première publication)."""
    apath = os.path.join(SITE, "analytics.json")
    if os.path.exists(apath):
        return  # données déjà là, on garde le cumul
    json.dump({"started": time.strftime("%Y-%m-%d"),
               "visits_7d": 0, "pageviews_7d": 0, "visits_today": 0,
               "top_pages": [], "domains": []},
              open(apath, "w"), ensure_ascii=False, indent=1)

def orphan_modules(catalog, mods):
    """Modules présents sur le site (stats.json) mais absents de STATUS.

    Le générateur fait shutil.rmtree sur fiches/ et quiz/ : un module du site
    qui n'est pas dans STATUS (ex. les 4 modules de l'UE B.2, ajoutés à la
    main) disparaîtrait au rebuild sans avertissement. On refuse de démarrer
    dans ce cas, sauf avec --force.
    """
    known = {(slug(m["module"]),) for m in mods}
    known_rel = set()
    for m in mods:
        parts = [p for p in m["relpath"].split("/") if p.strip()]
        if len(parts) > 1:
            known_rel.add((slug(parts[0]),
                           m.get("uslug") or slug(parts[1]),
                           module_slug(m)))
    out = []
    for e in catalog:
        if (e.get("dslug"), e.get("uslug"), e.get("slug")) not in known_rel:
            out.append(e)
    return out


def main():
    force = "--force" in sys.argv
    catalog_path = os.path.join(SITE, "stats.json")
    catalog_exists = os.path.exists(catalog_path)
    status = json.load(open(STATUS))
    mods = status if isinstance(status, list) else status.get("modules", status)
    keys = progress_keys(mods)
    if catalog_exists and not force:
        try:
            prev = json.load(open(catalog_path, encoding="utf-8"))
        except Exception:
            prev = []
        missing = orphan_modules(prev, mods)
        if missing:
            print("ABANDON : %d module(s) du site ne figurent pas dans le STATUS." % len(missing))
            for e in missing:
                print("  -", e.get("module"), "(%s/%s)" % (e.get("uslug"), e.get("slug")))
            print("Les ajouter au STATUS, ou relancer avec --force pour les supprimer.")
            return 1
    for sub in ["fiches", "quiz"]:
        shutil.rmtree(os.path.join(SITE, sub), ignore_errors=True)
        os.makedirs(os.path.join(SITE, sub))
    catalog, skipped, domains = [], [], {}
    ue_slugs = {}
    for m in mods:
        src_dir = os.path.join(DRIVE, m["relpath"])
        if not os.path.isdir(src_dir):
            skipped.append((m["module"], "dossier introuvable")); continue
        # tri stable et exclusion des copies « Edit conflict » (Proton Drive)
        def _src(prefix):
            return sorted(f for f in os.listdir(src_dir)
                          if f.startswith(prefix) and f.endswith(".html")
                          and "edit conflict" not in f.lower())
        fiches = _src("fiche_")
        quizs = _src("quiz_")
        if m.get("fiche"):
            fiches = [f for f in fiches if f == m["fiche"]]
        if m.get("quiz"):
            quizs = [f for f in quizs if f == m["quiz"]]
        if not fiches and not quizs:
            skipped.append((m["module"], "pas de fiche/quiz")); continue
        parts = [p for p in m["relpath"].split("/") if p.strip()]
        entry = {"module": m["module"], "domaine": parts[0],
                 "ue": m.get("ue") or (parts[1] if len(parts) > 1 else ""),
                 "slug": module_slug(m), "dslug": slug(parts[0]),
                 "uslug": m.get("uslug") or (slug(parts[1]) if len(parts) > 1 else "sans-ue"),
                 "status": m.get("status", ""), "fiche": None, "quiz": None}
        _k = keys.get((entry["dslug"], entry["uslug"], entry["slug"]))
        if _k and _k != entry["slug"]:
            entry["key"] = _k
        fd = os.path.join(SITE, "fiches", entry["dslug"], entry["uslug"], entry["slug"])
        qd = os.path.join(SITE, "quiz", entry["dslug"], entry["uslug"], entry["slug"])
        if fiches:
            os.makedirs(fd, exist_ok=True)
            fh = open(os.path.join(src_dir, fiches[0]), encoding="utf-8").read()
            inject = "<script>" + JS_TRACK % json.dumps(WORKER_URL) + "</script>\n" + theme_head("../../../../")
            if "</head>" in fh:
                fh = fh.replace("</head>", inject + "</head>", 1)
            else:
                fh = inject + fh
            open(os.path.join(fd, "index.html"), "w", encoding="utf-8").write(fh)
            entry["fiche"] = "fiches/%s/%s/%s/" % (entry["dslug"], entry["uslug"], entry["slug"])
        if quizs:
            os.makedirs(qd, exist_ok=True)
            html = open(os.path.join(src_dir, quizs[0]), encoding="utf-8").read()
            html = html.replace("let cur=0, score=0", "var cur=0, score=0")
            html = html.replace("const QUESTIONS =", "var QUESTIONS =", 1)
            inject = "<script>" + JS_TRACK % json.dumps(WORKER_URL) + "</script>\n" + QUIZ_INJECT % json.dumps(entry.get("key") or entry["slug"])
            html = html.replace("</head>", inject + "\n" + theme_head("../../../../") + "</head>", 1)
            html = add_back_link(html, "../../../../%s/%s/index.html" % (entry["dslug"], entry["uslug"]))
            open(os.path.join(qd, "index.html"), "w", encoding="utf-8").write(html)
            entry["quiz"] = "quiz/%s/%s/%s/" % (entry["dslug"], entry["uslug"], entry["slug"])
        catalog.append(entry)
        domains.setdefault(entry["domaine"], {}).setdefault(entry["ue"] or "(sans UE)", []).append(entry)
        ue_slugs[(entry["domaine"], entry["ue"] or "(sans UE)")] = entry["uslug"]
    # pages statiques
    open(os.path.join(SITE, "index.html"), "w", encoding="utf-8").write(home_page(domains, ue_slugs))
    for (ds, us), html in ue_page(domains, ue_slugs).items():
        d = os.path.join(SITE, ds, us); os.makedirs(d, exist_ok=True)
        open(os.path.join(d, "index.html"), "w", encoding="utf-8").write(html)
    for e in catalog:
        d = os.path.join(SITE, e["dslug"], e["uslug"], e["slug"]); os.makedirs(d, exist_ok=True)
        open(os.path.join(d, "index.html"), "w", encoding="utf-8").write(module_page(e))
    json.dump(catalog, open(os.path.join(SITE, "stats.json"), "w"), ensure_ascii=False, indent=1)
    init_analytics()
    for name, why in skipped: print("ignoré:", name, "—", why)
    print("OK —", len(catalog), "modules,", len(domains), "domaines")

if __name__ == "__main__":
    main()
