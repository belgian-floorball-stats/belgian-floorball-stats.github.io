"""Validation of a freshly built data folder. A failure stops the workflow before anything is
published, so the previous version stays online.

Checks
  * all files parse and every season file listed in meta.json exists;
  * no big drop versus the previously published data (matches -5%, match reports per season -5%);
  * in the current season the match reports agree with the scores in >= 90% of the matches;
  * privacy: no id from VERBORGEN_SPELERS occurs anywhere; youth players (if enabled) only have
    initials; players.json holds nothing but [name, initials]; the removal list never shrinks.

Usage: python3 scripts/check_data.py <new-data-folder> [<previous-data-folder>] [<config-folder>]
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from privacy import HIDDEN_NAME, load_config, possibly_minor_players  # noqa: E402


def _load(folder, name):
    with open(os.path.join(folder, name), encoding="utf-8") as f:
        return json.load(f)


def check(new, prev=None, cfg_dir=None):
    cfg_dir = cfg_dir or os.path.join(HERE, "..", "config")
    errors, info = [], []
    try:
        meta, matches, players = _load(new, "meta.json"), _load(new, "matches.json"), _load(new, "players.json")
        seasons = {sid: _load(new, f"s{sid}.json") for sid in meta["evseasons"]}
    except (OSError, ValueError, KeyError) as e:
        return [f"databestanden onvolledig of ongeldig: {type(e).__name__}"], info
    info.append(f"{len(matches)} matchen, {len(players)} spelers, {len(seasons)} seizoenen met verslagen")

    # --- no big drop versus the previous publication
    if prev and os.path.exists(os.path.join(prev, "matches.json")):
        pm = _load(prev, "matches.json")
        if len(matches) < 0.95 * len(pm):
            errors.append(f"aantal matchen gedaald van {len(pm)} naar {len(matches)}")
        pmeta = _load(prev, "meta.json")
        for sid in pmeta.get("evseasons", []):
            try:
                before = len(_load(prev, f"s{sid}.json")["ev"])
            except OSError:
                continue
            after = len(seasons.get(sid, {"ev": []})["ev"])
            if after < 0.95 * before:
                errors.append(f"seizoen {sid}: gebeurtenissen gedaald van {before} naar {after}")

    # --- reports agree with scores in the current season
    for s in meta["seasons"]:
        if not s.get("cur") or s["id"] not in seasons:
            continue
        goals = {}
        for e in seasons[s["id"]]["ev"]:
            if e[1] in ("G", "O") and e[4]:
                goals.setdefault(e[0], []).append(e)
        ok = n = 0
        for m in matches:
            if m[1] == s["id"] and m[10] and m[8] is not None and m[0] in goals and not m[12]:
                g = goals[m[0]]
                home = sum(1 for e in g if (e[1] == "G") == (e[4] == m[6]))
                n += 1
                ok += (home, len(g) - home) == (m[8], m[9])
        info.append(f"seizoen {s['name']}: {ok}/{n} verslagen kloppen met de score")
        if n >= 20 and ok / n < 0.9:
            errors.append(f"seizoen {s['name']}: verslagen kloppen met de score in maar {ok}/{n} matchen")

    # --- privacy
    settings, hidden = load_config(cfg_dir)
    hidden_set = set(hidden)
    leaks = sum(1 for k in players if int(k) in hidden_set)
    for sd in seasons.values():
        leaks += sum(1 for e in sd["ev"] for i in (5, 6, 7) if e[i] in hidden_set)
        leaks += sum(1 for x in sd["lu"] if x[2] in hidden_set)
        leaks += sum(1 for x in sd.get("rf", []) for i in x[1:] if i in hidden_set)
    leaks += sum(1 for x in meta.get("prijzen", []) if x[1] in "SG" and x[2] in hidden_set)
    orphan = sum(1 for x in meta.get("prijzen", []) if x[1] in "SG" and str(x[2]) not in players)
    if orphan:
        errors.append(f"privacy: {orphan} prijswinnaar(s) zonder naam in het spelersregister")
    if leaks:
        errors.append(f"privacy: {leaks} verwijzing(en) naar een verborgen speler gevonden")
    bad_shape = sum(1 for v in players.values() if not (isinstance(v, list) and len(v) == 2 and all(isinstance(x, str) for x in v)))
    if bad_shape:
        errors.append(f"privacy: {bad_shape} spelersrecords met onverwachte velden")
    if settings.get("jeugdspelers", "initialen") == "initialen":
        minors = possibly_minor_players(meta, matches, seasons.values())
        named = sum(1 for p in minors if str(p) in players and players[str(p)][0].split(' (')[0] != players[str(p)][1])  # 'S. V. (2)' is still initials
        if named:
            errors.append(f"privacy: {named} mogelijk minderjarige speler(s) met volledige naam")
    # removed players must never come back: the removal list may only grow
    if prev and os.path.exists(os.path.join(prev, "players.json")):
        before = sum(1 for k, v in _load(prev, "players.json").items() if int(k) < 0 and v and v[0] == HIDDEN_NAME)
        if len(hidden) < before:
            errors.append(f"privacy: de vorige publicatie had {before} verborgen speler(s), de lijst VERBORGEN_SPELERS "
                          f"bevat er nu {len(hidden)}. Verwijderde spelers zouden terugkomen.")
    return errors, info


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    errs, inf = check(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] != "-" else None,
                      sys.argv[3] if len(sys.argv) > 3 else None)
    for line in inf:
        print("  " + line)
    if errs:
        print("CONTROLE MISLUKT:")
        for e in errs:
            print("  - " + e)
        sys.exit(1)
    print("controle ok")
