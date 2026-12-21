"""Official end-of-season results from the federation's prize list ("Trophies & Achievements").

One read-only call (public_prizelist_get, command "archive") returns, per tournament (= series of one season),
the champion, runner-up and 3rd team and the best scorer and best goalie. The site uses it as the official
podium and champions list; positions it cannot get from there are derived from the results and labelled so.

Stored compactly in meta["prijzen"] as [series id, code, object id], code: 1 champion, 2 runner-up, 3 third,
S best scorer, G best goalie. Team ids are federation team ids (meta["teams"]); player ids point into
players.json, so the privacy rules (initials for possible minors, removals) apply to award winners as well.

The prize list also fixes one phase classification: a round called simply "Play-offs" is sometimes the
promotion/relegation round (2017-18). A title play-off always contains the official champion; a play-off round
of a series with a known champion that does not contain that team is reclassified as promotion/relegation.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

TITLES = {"CHAMPIONSHIP_WINNER": "1", "CHAMPIONSHIP_RUNNERUP": "2", "CHAMPIONSHIP_3RD": "3",
          "BEST_SCORER": "S", "BEST_GOALIE": "G"}
ORDER = {"1": 0, "2": 1, "3": 2, "S": 3, "G": 4}


def _num(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def fetch(bff):
    """The whole prize list in one request; None when the API does not answer (the previous list is kept)."""
    try:
        data = bff.get("public_prizelist_get.php", {"command": "archive"})
    except bff.ApiError as e:
        print(f"::warning::prijzenlijst niet opgehaald ({e}); de vorige eindstanden blijven behouden.")
        return None
    return data if isinstance(data, list) else None


def apply(meta, matches, prizes, players, alias=None):
    """Fill meta['prijzen'] from the raw prize list and reclassify promotion/relegation rounds.
    prizes None -> keep the stored list. Returns (number of prizes, number of reclassified rounds)."""
    alias = alias or {}
    series = {s["id"] for s in meta.get("series", [])}
    # compared by (unified) team name: in old seasons the same team has another id in each phase
    name = lambda tid: (meta.get("teams", {}).get(str(tid)) or [None])[0]  # noqa: E731
    played_in = {}
    for m in matches:
        played_in.setdefault(m[2], set()).update((name(m[6]), name(m[7])))
    skipped = 0
    if prizes is not None:
        out = set()
        for p in prizes:
            if not isinstance(p, dict):
                continue
            code = TITLES.get(p.get("title"))
            tid, obj = _num(p.get("winning_id")), _num(p.get("id_object"))
            if not code or p.get("winning_object") != "TOURNAMENT" or tid not in series or obj is None:
                continue
            kind = p.get("type_object")
            if kind == "TEAM" and code in "123":
                if str(obj) not in meta.get("teams", {}):
                    continue
                if name(obj) not in played_in.get(tid, set()):  # an obvious error in the list (e.g. the first team of
                    skipped += 1                                 # the club instead of its B team): not shown
                    continue
            elif kind == "PLAYER" and code in "SG":
                obj = alias.get(obj, obj)
                if str(obj) not in players:  # no name we may show (not in the published register)
                    continue
            else:
                continue
            out.add((tid, code, obj))
        meta["prijzen"] = [list(x) for x in sorted(out, key=lambda x: (x[0], ORDER[x[1]], x[2]))]
        if skipped:
            print(f"eindstand: {skipped} prijs/prijzen genegeerd: de ploeg speelde niet in die reeks (fout in de prijzenlijst)")
    prijzen = meta.get("prijzen", [])
    champion = {tid: name(obj) for tid, code, obj in prijzen if code == "1"}
    teams = {}
    for m in matches:
        teams.setdefault(m[3], set()).update((name(m[6]), name(m[7])))
    moved = 0
    for r in meta.get("rounds", []):
        w = champion.get(r.get("tid"))
        if r.get("fase") == "playoffs" and w and r["id"] in teams and w not in teams[r["id"]]:
            r["fase"] = "promdeg"
            moved += 1
    return len(prijzen), moved
