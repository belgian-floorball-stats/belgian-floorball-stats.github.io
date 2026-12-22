"""Privacy pass on a data folder, run on every build before anything is published.

1. Removal requests (GitHub Actions secret VERBORGEN_SPELERS): every listed player id is replaced, in all files, by a
   pseudonymous negative id and the name "Verborgen speler". The real id and name no longer occur
   anywhere in the published data, so the player cannot be looked up via the federation site either.
   The pseudonym is the position in the list (-1, -2, ...): only ADD ids at the end, never remove or
   reorder them, otherwise pseudonyms shift. The list is kept out of git on purpose.
2. Possibly minor players (config/instellingen.json, "jeugdspelers": "initialen"): see
   possibly_minor_players(). They are published with initials only; the full name is not stored in
   the published files. Initials are pseudonymisation, not anonymisation.
3. Data minimisation: players.json keeps only [display name, initials]; nothing else is published.

Usage: python3 scripts/privacy.py <data-folder> [config-folder]
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
HIDDEN_NAME = "Verborgen speler"


def _load(path, default):
    if not os.path.exists(path):
        return default
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _dump(path, obj):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))


def load_config(cfg_dir):
    """Settings come from config/instellingen.json (public, in git). The list of removed players is
    NOT kept in git (an id can be traced back to a name): it comes from the GitHub Actions *secret*
    VERBORGEN_SPELERS, e.g. "1000616,1002345" (order matters: only append at the end). A secret and
    not a variable, because variables are printed in the (public) workflow logs."""
    settings = _load(os.path.join(cfg_dir, "instellingen.json"), {})
    raw = os.environ.get("VERBORGEN_SPELERS", "")
    ids = []
    for x in re.split(r"[\s,;]+", raw.strip()):
        if not x:
            continue
        if not x.isdigit():
            raise SystemExit("VERBORGEN_SPELERS mag enkel spelersnummers bevatten, gescheiden door komma's.")
        if int(x) > 0:  # 0 is never a player id
            ids.append(int(x))
    if len(set(ids)) != len(ids):
        raise SystemExit("VERBORGEN_SPELERS: een speler staat er dubbel in.")
    return settings, ids


def youth_limit(norm):
    """U16 -> 16; None for non-youth series."""
    m = re.fullmatch(r"U(\d{2})", norm or "")
    return int(m.group(1)) if m else None


def possibly_minor_players(meta, matches, seasons_data):
    """Players who may still be minors. We know no ages, only the age categories they played in.
    Whoever played in a youth series U-k in season y was younger than k then. Categories cover about
    3 birth years, so his age now is at least about (k - 3) + (Y - y), with Y the current season.
    With one extra year of margin he counts as possibly minor while (Y - y) + k < 22. Examples: U19 the
    current and 2 previous seasons, U16 the last 6 seasons, U10 the last 12 seasons. Playing in a
    senior team at the same time does NOT make someone an adult."""
    norm = {x["id"]: x.get("norm") for x in meta["series"]}
    year = {x["id"]: x.get("y", 0) for x in meta["seasons"]}
    cur = max([x.get("y", 0) for x in meta["seasons"] if x.get("cur")] or [max(year.values() or [0])])
    minfo = {}
    for m in matches:
        k = youth_limit(norm.get(m[2]))
        if k:
            minfo[m[0]] = (cur - year.get(m[1], 0)) + k
    out = set()
    for sd in seasons_data:
        for x in sd["lu"]:
            if x[0] in minfo and minfo[x[0]] < 22:
                out.add(x[2])
        for e in sd["ev"]:
            if e[0] in minfo and minfo[e[0]] < 22:
                out.update(p for p in (e[5], e[6], e[7]) if p)
    return {p for p in out if p and p > 0}


def apply(folder, cfg_dir):
    settings, hidden = load_config(cfg_dir)
    alias = {pid: -(i + 1) for i, pid in enumerate(hidden)}
    meta = _load(os.path.join(folder, "meta.json"), None)
    if meta is None:
        raise SystemExit("privacy: geen meta.json gevonden.")
    matches = _load(os.path.join(folder, "matches.json"), [])
    players = _load(os.path.join(folder, "players.json"), {})

    # --- 1. pseudonymise removed players everywhere
    remapped = 0
    loaded = []
    for sid in meta.get("evseasons", []):
        path = os.path.join(folder, f"s{sid}.json")
        sd = _load(path, None)
        if sd is None:
            continue
        for e in sd["ev"]:
            for i in (5, 6, 7):
                if e[i] in alias:
                    e[i] = alias[e[i]]; remapped += 1
        for x in sd["lu"]:
            if x[2] in alias:
                x[2] = alias[x[2]]; remapped += 1
        for x in sd.get("rf", []):  # referees come from the same register: a removed person is left out entirely
            keep = [i for i in x[1:] if i not in alias]
            remapped += len(x) - 1 - len(keep)
            x[1:] = keep
        _dump(path, sd)
        loaded.append(sd)
    for pid in hidden:
        players.pop(str(pid), None)
    for i in range(len(hidden)):
        players[str(-(i + 1))] = [HIDDEN_NAME, HIDDEN_NAME]

    # --- 1b. confirmed name corrections (config/naamcorrecties.json): only for full names, never invented
    corr = (_load(os.path.join(cfg_dir, "naamcorrecties.json"), {}) or {}).get("correcties", {})
    for k, name in corr.items():
        v = players.get(str(k))
        if v and isinstance(name, str) and name.strip() and v[0] != (v[1] if len(v) > 1 else v[0]):
            players[str(k)] = [name.strip(), v[1] if len(v) > 1 else v[0]]
    # numbers already given to people who share the same initials (kept between runs)
    prev_no = {}
    for k, v in players.items():
        mt = re.match(r"^(.*) \((\d+)\)$", str(v[0]))
        if mt and len(v) > 1 and mt.group(1) == v[1]:
            prev_no[k] = int(mt.group(2))

    # --- 2. possibly minor players by initials only (pseudonymisation, not anonymisation)
    youth = 0
    minors = possibly_minor_players(meta, matches, loaded)
    if settings.get("jeugdspelers", "initialen") == "initialen":
        for pid in minors:
            entry = players.get(str(pid))
            if not entry:
                continue
            ini = entry[1] if len(entry) > 1 else entry[0]
            youth += entry[0] != ini
            players[str(pid)] = [ini, ini]

    # --- 3. minimisation
    for k, v in list(players.items()):
        players[k] = [v[0], v[1] if len(v) > 1 else v[0]]

    # --- 4. people shown by the same initials get a number, "S. V. (2)", so they can be told apart. The number
    # stays the same between runs; it is not the federation id and says nothing about the person
    groups = {}
    for k, v in players.items():
        if int(k) > 0 and v[0].split(" (")[0] == v[1] and re.match(r"^(\S\. ?)+$", v[1].replace("-", "")):
            groups.setdefault(v[1], []).append(k)
    numbered = 0
    for ini, ks in groups.items():
        if len(ks) < 2:
            players[ks[0]] = [ini, ini]
            continue
        used, todo = set(), []
        for k in sorted(ks, key=int):
            n = prev_no.get(k)
            if n and n not in used:
                used.add(n); players[k] = [f"{ini} ({n})", ini]
            else:
                todo.append(k)
        nxt = 1
        for k in todo:
            while nxt in used:
                nxt += 1
            used.add(nxt); players[k] = [f"{ini} ({nxt})", ini]
        numbered += len(ks)
    _dump(os.path.join(folder, "players.json"), players)
    print(f"privacy: {len(hidden)} verborgen speler(s), {remapped} verwijzingen vervangen, "
          f"{len(minors)} mogelijk minderjarige speler(s) met initialen ({youth} nieuw), "
          f"{numbered} met een volgnummer bij gelijke initialen", flush=True)
    return {"hidden": len(hidden), "minors": len(minors)}


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    apply(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, "..", "config"))
