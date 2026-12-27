#!/usr/bin/env python3
"""Audit - et répare avec --apply - les clés de progression du site.

La progression est rangée dans localStorage['ifsi_progress'] sous une clé.
Quatre endroits doivent utiliser la MÊME clé :
  - la page module (hub)   : var SLUG = "..." ;
  - le quiz                : var QZ = "..." ;
  - la page UE (badge)     : data-slug='...' sur la ligne du module ;
  - l'accueil              : lit stats.json -> m.key (repli m.slug).

Clé = 'key' (ajouté à stats.json seulement si != slug). Par défaut key = slug.
Si plusieurs modules partagent le même slug (les « Ressources pédagogiques du
semestre 1 » existent dans 3 UE), la clé est préfixée de l'UE pour que cocher
une fiche n'en valide pas une autre.

Usage : python3 scripts/fix_progress_keys.py [--apply]
"""
import json, os, re, sys
from collections import Counter

SITE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def keys_for(cat):
    dup = {s for s, n in Counter(m["slug"] for m in cat).items() if n > 1}
    out = {}
    for m in cat:
        if m["slug"] in dup:
            out[(m["dslug"], m["uslug"], m["slug"])] = "-".join(m["uslug"].split("-")[:3]) + "-" + m["slug"]
        else:
            out[(m["dslug"], m["uslug"], m["slug"])] = m["slug"]
    return out


def row_pat(module_slug):
    return re.compile(
        r"(<a class='row' href='" + re.escape(module_slug) + r"/index\.html'>"
        r".*?data-slug=')([^']*)(')", re.S)


def main():
    apply = "--apply" in sys.argv
    cat_path = os.path.join(SITE, "stats.json")
    cat = json.load(open(cat_path, encoding="utf-8"))
    keys = keys_for(cat)
    todo = []   # (path, kind, old, new, module_slug)

    for m in cat:
        slug, us, ds = m["slug"], m["uslug"], m["dslug"]
        key = keys[(ds, us, slug)]
        hub = os.path.join(SITE, ds, us, slug, "index.html")
        quiz = os.path.join(SITE, "quiz", ds, us, slug, "index.html")
        ue = os.path.join(SITE, ds, us, "index.html")

        h = open(hub, encoding="utf-8").read()
        mm = re.search(r'var SLUG = "([^"]*)"', h)
        if mm and mm.group(1) != key:
            todo.append((hub, "hub SLUG", mm.group(1), key, None))

        if os.path.exists(quiz):
            q = open(quiz, encoding="utf-8").read()
            mm = re.search(r'var QZ = "([^"]*)"', q)
            if mm and mm.group(1) != key:
                todo.append((quiz, "quiz QZ", mm.group(1), key, None))

        u = open(ue, encoding="utf-8").read()
        mm = row_pat(slug).search(u)
        if mm and mm.group(2) != key:
            todo.append((ue, "UE data-slug", mm.group(2), key, slug))

    for f, what, old, new, _ in todo:
        print(f"[{what}] {os.path.relpath(f, SITE)}\n    {old!r} -> {new!r}")
    for k, v in keys.items():
        if k[2] != v:
            print(f"[clé dédiée] {k[1].split('-')[0]}-{k[1].split('-')[1]}-{k[1].split('-')[2]} / {k[2]} -> {v}")

    if not apply:
        print("\n(rien n'a été modifié — relancer avec --apply)")
        return

    for f, what, old, new, mslug in todo:
        s = open(f, encoding="utf-8").read()
        if what == "hub SLUG":
            s = s.replace(f'var SLUG = "{old}"', f'var SLUG = "{new}"', 1)
        elif what == "quiz QZ":
            s = s.replace(f'var QZ = "{old}"', f'var QZ = "{new}"', 1)
        elif what == "UE data-slug":
            s = row_pat(mslug).sub(lambda mm: mm.group(1) + new + mm.group(3), s, count=1)
        open(f, "w", encoding="utf-8").write(s)

    for m in cat:
        k = keys[(m["dslug"], m["uslug"], m["slug"])]
        if k != m["slug"]:
            m["key"] = k
        else:
            m.pop("key", None)
    json.dump(cat, open(cat_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    home = os.path.join(SITE, "index.html")
    s = open(home, encoding="utf-8").read()
    old = "var q = p[m.slug], read = p['__read__'+m.slug];"
    new = "var k = m.key || m.slug; var q = p[k], read = p['__read__'+k];"
    if old in s:
        open(home, "w", encoding="utf-8").write(s.replace(old, new))
    print("\nCorrections appliquées. Relancer sans --apply pour vérifier.")


if __name__ == "__main__":
    main()
