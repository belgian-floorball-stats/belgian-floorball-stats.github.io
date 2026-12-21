"""Unify spellings of the same team over the years, so multi-season statistics are not split.

The federation uses a new team id every season, and the name of a team sometimes changes slightly
("FBC Stimulo Denderleeuw - Spartans" -> "FBC Stimulo Denderleeuw Spartans", "Panthers Hannut A" ->
"Les Panthers de Hannut A"). The page groups teams by name, so such variants would count as
different teams.

Automatic rule (conservative):
  * names are compared on a key without case, punctuation, articles (the/les/le/la/de/du/d),
    club words (fbc/fc/floorball/club) and a trailing "A"/"D1";
  * two names with the same key are only merged if they NEVER play in the same competition in the
    same season (otherwise they are really two teams of one club, e.g. an A and a B team);
  * the merged team gets the name it used most recently.
Manual corrections in config/ploegnamen.json:
  {"samenvoegen": {"oude naam": "naam om te gebruiken"}, "apart_houden": ["naam", ...]}
"""
import json
import os
import re
from collections import defaultdict

_DROP = {"the", "les", "le", "la", "de", "du", "d", "fbc", "fc", "floorball", "club"}


def team_key(name):
    n = name.lower().replace("\\'", "'")
    n = re.sub(r"\(([^)]*)\)", r" \1 ", n)
    n = re.sub(r"[^0-9a-zà-ÿ]+", " ", n)
    toks = [t for t in n.split() if t not in _DROP]
    while toks and toks[-1] in ("a", "d1"):
        toks.pop()
    return "".join(toks)  # without spaces: "Black Dragons" = "BlackDragons"


def load_overrides(cfg_dir):
    path = os.path.join(cfg_dir, "ploegnamen.json")
    if not os.path.exists(path):
        return {}, set()
    with open(path, encoding="utf-8") as f:
        cfg = json.load(f)
    return dict(cfg.get("samenvoegen", {})), set(cfg.get("apart_houden", []))


def category(series_norm):
    """Senioren (all men's divisions and the cup), Dames, or the youth category (U10 … U19)"""
    n = series_norm or ""
    if re.match(r"^U\d+", n):
        return re.match(r"^U\d+", n).group(0)
    return "Dames" if n == "Women" else "Senioren"


def unify(meta, matches, cfg_dir):
    """Rewrite meta['teams'] in place. Keeps the original name as second element. Returns #renamed ids."""
    manual, keep_apart = load_overrides(cfg_dir)
    year = {s["id"]: s.get("y", 0) for s in meta["seasons"]}
    teams = meta["teams"]
    orig = {tid: (v[1] if len(v) > 1 and isinstance(v[1], str) else v[0]) for tid, v in teams.items()}  # idempotent
    norm = {s["id"]: s.get("norm", "") for s in meta.get("series", [])}
    cat = {}                      # team id -> category; a team id never spans two categories
    for m in matches:
        for t in (m[6], m[7]):
            cat.setdefault(str(t), category(norm.get(m[2], "")))
    # a team is identified by name AND category: "Juventus Floorball Club" in D1 and in U16 are two teams
    orig = {tid: (n, cat.get(tid, "Senioren")) for tid, n in orig.items()}
    slots = defaultdict(set)      # (name, category) -> {(season, tournament)}
    last = defaultdict(int)       # name -> most recent season year
    count = defaultdict(int)
    for m in matches:
        for t in (m[6], m[7]):
            n = orig.get(str(t))
            if n and n[0]:
                slots[n].add((m[1], m[2]))
                last[n] = max(last[n], year.get(m[1], 0))
                count[n] += 1
    groups = defaultdict(list)
    for n in slots:
        if n[0] not in keep_apart and n[0] not in manual:
            groups[(n[1], team_key(n[0]))].append(n)
    rename = {}
    for names in groups.values():
        # canonical name: most recent; a name without a trailing "A"/"D1" is preferred
        names.sort(key=lambda n: (bool(re.search(r"\s(A|D1|\(A\))$", n[0])), -last[n], -count[n], n))
        clusters = []             # [canonical, set of slots]
        for n in names:
            for c in clusters:
                if not (slots[n] & c[1]):
                    c[1].update(slots[n]); rename[n] = c[0]; break
            else:
                clusters.append([n, set(slots[n])])
    changed = 0
    for tid, (n, c) in orig.items():
        new = rename.get((n, c), (n, c))[0]
        new = manual.get(n, manual.get(new, new))  # manual merges (also of a name that was already unified)
        tag = r"(dames|women|ladies|vrouwen|femmes)" if c == "Dames" else re.escape(c)
        shown = new if c == "Senioren" or re.search(rf"\b{tag}\b", new, re.I) else f"{new} ({c})"
        teams[tid] = [shown, n]
        changed += new != n
    return changed
