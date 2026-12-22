"""Bring the data in a folder up to date with the public floorballbelgium.be API.

Incremental (default): the folder holds the previous data (downloaded from the live site by
build_site.py). Only the current season - plus a season that still has past matches without a
result - is re-read:
  * tournaments, rounds and match lists of that season (scores, schedule, forfeits);
  * match reports (events + line-ups) of played matches that are new, or that were played in the
    last RECENT_DAYS days, so that late corrections are picked up.
Full (--full): everything is read from scratch (about 13.500 requests, ~2.5 hours at 1.5 req/s in the workflow).

With rebuild=["2012-13", ...] those seasons are read again completely (e.g. after corrections of old
match reports at the federation).

Usage: python3 scripts/update.py <data-folder> [--full]
Only counts are printed, never names.
"""
import datetime
import json
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bff  # noqa: E402
import refclub  # noqa: E402
from convert import clean, convert_events, convert_lineup, infer_teams, num  # noqa: E402

RECENT_DAYS = 10
FIRST_REF_YEAR = 2013  # the federation registers referees from 2013-14 on; older matches only return 'N/A'


def norm_series(name):
    n = clean(re.sub(r"\[.*?\]", "", name))
    low = n.lower()
    if "cup" in low:
        return "Cup"
    if "women" in low:
        return "Women"
    m = re.search(r"\b(u\d{2})\b", low)
    if m:
        return m.group(1).upper()
    m = re.search(r"(?:division|div|d)\s*(\d)", low)
    if m:
        return f"Adults D{m.group(1)}{' West' if 'west' in low else ''}"
    if low.startswith("adults"):
        return "Adults D1"
    return n


def load(folder, name, default):
    p = os.path.join(folder, name)
    if not os.path.exists(p):
        return default
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def dump(folder, name, obj):
    with open(os.path.join(folder, name), "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))


def drop_double_entries(matches):
    """The federation sometimes enters one match twice (same round, date, teams and score), once flagged as a
    forfeit. Its own standings count it once: keep the copy without the forfeit flag."""
    groups = {}
    for r in matches:
        if r[10] and r[8] is not None:
            groups.setdefault((r[3], r[4], r[6], r[7], r[8], r[9]), []).append(r)
    drop = set()
    for rows in groups.values():
        if len(rows) > 1:
            rows.sort(key=lambda r: (bool(r[12]), r[0]))
            drop.update(r[0] for r in rows[1:])
    if drop:
        print(f"dubbel ingevoerde matchen weggelaten: {len(drop)}")
    return [r for r in matches if r[0] not in drop]


def update(folder, full=False, today=None, rebuild=()):
    """rebuild: season names (e.g. "2012-13") to read again completely, also when they are old."""
    today = today or datetime.date.today()
    today_i = int(today.strftime("%Y%m%d"))
    recent = int((today - datetime.timedelta(days=RECENT_DAYS)).strftime("%Y%m%d"))
    os.makedirs(folder, exist_ok=True)
    meta = load(folder, "meta.json", None) if not full else None
    if meta is None and not full:
        raise SystemExit("Geen vorige data in de map: gebruik --full voor een volledige opbouw.")
    meta = meta or {"seasons": [], "series": [], "rounds": [], "teams": {}, "halls": {}, "codes": {}, "evseasons": []}
    matches = load(folder, "matches.json", []) if not full else []
    players = load(folder, "players.json", {}) if not full else {}
    prev_played = {r[0] for r in matches if r[10]}

    # ---------- seasons
    season_list = bff.get("public_season_getall.php", None, "GET")
    if not isinstance(season_list, list) or not season_list:
        raise SystemExit("De API gaf geen geldige seizoenslijst terug; er is niets gewijzigd.")
    seasons = {}
    for s in season_list:
        m = re.search(r"(\d{4})-(\d{4})", s.get("name") or "")
        if m:
            seasons[s["id"]] = dict(id=s["id"], name=f"{m.group(1)}-{m.group(2)[2:]}", y=int(m.group(1)), cur=bool(s.get("iscurrent")))
    by_name = {v["name"]: k for k, v in seasons.items()}
    unknown = [n for n in rebuild if n not in by_name]
    if unknown:
        raise SystemExit(f"Onbekend seizoen: {', '.join(unknown)}. Gebruik de vorm 2012-13.")
    rebuild_ids = {by_name[n] for n in rebuild}
    if full:
        targets = set(seasons)
    else:
        targets = {sid for sid, s in seasons.items() if s["cur"]}
        targets |= {r[1] for r in matches if not r[10] and r[4] and today_i - 10000 < int(r[4]) < today_i}
        targets |= rebuild_ids
    print(f"seizoenen bij te werken: {len(targets)}", flush=True)

    series = {s["id"]: s for s in meta["series"]}
    rounds = {r["id"]: r for r in meta["rounds"]}
    teams, halls, codes = meta["teams"], meta.get("halls", {}), meta.get("codes", {})
    team_club, clubs = meta.get("team_club", {}), meta.get("clubs", {})
    new_rows = {}
    for sid in sorted(targets):
        for t in bff.get("public_tournament_get.php", {"seasonid": sid, "command": "getall"}) or []:
            series[t["id"]] = dict(id=t["id"], season=t["season_id"], name=clean(t["name"]), norm=norm_series(t["name"]))
            for r in bff.get("public_round_get.php", {"tournament_id": t["id"], "command": "getall"}) or []:
                rounds[r["id"]] = dict(id=r["id"], tid=r["tournament_id"], name=clean(r["name"]))
                ml = bff.get("public_mt_matchs_getlist.php", {"command": "round", "id": r["id"], "federation": True})
                for m in ((ml or {}).get("list_match") or []) if isinstance(ml, dict) else []:
                    if m.get("is_canceled") or m["competition_id"] not in series:
                        continue
                    for side in ("home", "away"):
                        i = m[f"team_{side}_id"]
                        if i:
                            teams[str(i)] = [clean(m.get(f"overridename{side}") or m[f"team_{side}_name"]) or f"Ploeg {i}"]
                            if m.get(f"club_{side}_id"):
                                team_club[str(i)] = int(m[f"club_{side}_id"])
                    played = 1 if m.get("is_played") else 0
                    per = [m.get(k) or 0 for k in ("score1H", "score2H", "score3H", "scoreXTH", "scorepenH",
                                                     "score1A", "score2A", "score3A", "scoreXTA", "scorepenA")]
                    ff = 1 if m.get("is_forfait_home") else 2 if m.get("is_forfait_away") else 3 if m.get("is_forfait_both") else 0
                    day = re.search(r"Day (\d+)", m.get("description") or "")
                    new_rows[m["id"]] = [m["id"], series[m["competition_id"]]["season"], m["competition_id"], m["round_id"],
                                         (m["date"] or "").replace("-", ""), (m["time"] or "")[:5], m["team_home_id"], m["team_away_id"],
                                         m["score_home"] if played else None, m["score_away"] if played else None,
                                         played, per, ff, int(day.group(1)) if day else 0, m.get("sporthall_id") or 0,
                                         clean(m.get("designated_referee") or "")[:60]]
                    hid = m.get("sporthall_id")
                    if hid and str(hid) not in halls:
                        h = bff.get("public_halls_getinfo.php", {"hall": hid})
                        h = h[0] if isinstance(h, list) and h else h
                        if isinstance(h, dict) and h.get("name"):
                            halls[str(hid)] = clean(h["name"])
    # club names (only id and name are kept)
    for c in bff.get("public_clubs_getall.php", {}) or []:
        if isinstance(c, dict) and c.get("id") and c.get("name"):
            clubs[str(c["id"])] = clean(c["name"])[:80]
    # designated referee: only the assigned club is kept, never the names of referees
    for row in new_rows.values():
        row[15] = refclub.label(row[15], clubs, teams, team_club)
    if not new_rows:
        raise SystemExit("Geen enkele matchlijst ontvangen (API onbereikbaar?); er is niets gewijzigd.")
    upd = {r[1] for r in new_rows.values()}
    matches = [r for r in matches if r[1] not in upd] + list(new_rows.values())
    matches = drop_double_entries(matches)
    matches.sort(key=lambda r: (r[4], r[5], r[0]))
    order = {r[0]: i for i, r in enumerate(matches)}

    # ---------- match reports
    def put_player(pid, first, last, private, sex=None):
        if not pid:
            return
        first, last = clean(first), clean(last)
        initials = " ".join(f"{x[0]}." for x in (first, last) if x) or f"Speler {pid}"
        disp = initials if private else (f"{last} {first}".strip() or f"Speler {pid}")
        if str(pid) not in players or not disp.startswith("Speler"):
            players[str(pid)] = [disp, initials]

    def put_referees(mid, raw):
        """[mid, referee ids…]; referees are persons from the same register as players. A referee who is
        already known (e.g. as a player with a private profile) keeps that entry."""
        ids = []
        for x in raw if isinstance(raw, list) else []:
            if isinstance(x, dict) and (num(x.get("id")) or 0) > 0:  # id -1 = "N/A": no (second) referee
                rid = num(x["id"])
                ids.append(rid)
                if str(rid) not in players:
                    first, last = clean(x.get("firstname")), clean(x.get("lastname"))
                    initials = " ".join(f"{c[0]}." for c in (first, last) if c) or f"Scheidsrechter {rid}"
                    players[str(rid)] = [f"{last} {first}".strip() or initials, initials]
        return [mid, *ids[:4]]

    def fetch_ref(r):
        if seasons.get(r[1], {}).get("y", 9999) < FIRST_REF_YEAR:
            return None  # not registered: no request, no entry
        return bff.get("public_mt_match_get.php", {"id": r[0], "command": "referee"}) or []

    n_fetch = 0
    for sid in sorted(upd):
        again = full or sid in rebuild_ids
        sd = load(folder, f"s{sid}.json", {"ev": [], "lu": []}) if not again else {"ev": [], "lu": []}
        rf = [x for x in sd.get("rf", [])]
        todo = [r for r in new_rows.values() if r[1] == sid and r[10] and r[0] in order
                and (again or r[0] not in prev_played or int(r[4] or 0) >= recent)]
        redo = {r[0] for r in todo}
        ev = [e for e in sd["ev"] if e[0] not in redo]
        lu = [x for x in sd["lu"] if x[0] not in redo]
        todo.sort(key=lambda r: order[r[0]])

        rf = [x for x in rf if x[0] not in redo]

        def fetch(r):  # network only; the shared limiter in bff keeps the total at 2.5 requests/s
            return (bff.get("public_mt_match_get.php", {"id": r[0], "command": "event"}) or [],
                    bff.get("public_mt_match_get.php", {"id": r[0], "command": "player"}) or [],
                    fetch_ref(r))
        with ThreadPoolExecutor(max_workers=1) as pool:
            for r, (raw_ev, raw_lu, raw_rf) in zip(todo, pool.map(fetch, todo)):
                new_ev, legacy = convert_events(r[0], raw_ev, codes, put_player)
                ev += new_ev
                lu += convert_lineup(r[0], raw_lu, legacy, put_player)
                if raw_rf is not None:
                    rf.append(put_referees(r[0], raw_rf))
                n_fetch += 1
            if n_fetch % 250 == 0:
                print(f"  {n_fetch} matchverslagen opgehaald", flush=True)
        minfo = {r[0]: (r[6], r[7], r[8], r[9], teams.get(str(r[6]), [""])[0], teams.get(str(r[7]), [""])[0])
                 for r in matches if r[1] == sid}
        infer_teams(ev, lu, minfo)
        ev.sort(key=lambda e: order.get(e[0], 0))  # stable: keeps the report order within a match
        lu.sort(key=lambda x: order.get(x[0], 0))
        rf.sort(key=lambda x: order.get(x[0], 0))
        dump(folder, f"s{sid}.json", {"ev": ev, "lu": lu, "rf": rf})

    # ---------- referees of older matches: filled in step by step (BFF_REF_BATCH per run, most recent first)
    # so that an existing publication gets them through the normal updates, without a full rebuild
    try:
        # small daily budget; a larger historical backfill is started by hand (workflow input), at most 4000
        batch = max(0, min(4000, int(os.environ.get("BFF_REF_BATCH", "300").strip() or 300)))
    except ValueError:
        batch = 300
    n_ref = 0
    # clean-up of data published before v1.7.1: the API's placeholder "id -1, N/A" (no second referee) was
    # stored as a referee and shown as "Scheidsrechter -1"; removed referees are left out, not pseudonymised
    n_fix = 0
    for sid in sorted({*meta.get("evseasons", []), *upd}):
        sd = load(folder, f"s{sid}.json", None)
        if sd and any(i <= 0 for x in sd.get("rf", []) for i in x[1:]):
            sd["rf"] = [[x[0], *[i for i in x[1:] if i > 0]] for x in sd["rf"]]
            dump(folder, f"s{sid}.json", sd); n_fix += 1
    for k in [k for k, v in players.items() if int(k) <= 0 and str(v[0]).startswith("Scheidsrechter ")]:
        del players[k]; n_fix += 1
    if n_fix:
        print(f"scheidsrechters: plaatshouder 'geen scheidsrechter' (id -1) verwijderd ({n_fix} bestanden/records)")
    if batch > 0:
        have = {}
        for sid in sorted({*meta.get("evseasons", []), *upd}):
            sd = load(folder, f"s{sid}.json", None)
            if sd is not None:
                have[sid] = (sd, {x[0] for x in sd.get("rf", [])})
        # the federation registers referees from 2013-14 on: older seasons are not asked for
        todo = [r for r in reversed(matches) if r[10] and r[1] in have and r[0] not in have[r[1]][1]
                and seasons.get(r[1], {}).get("y", 9999) >= FIRST_REF_YEAR][:batch]
        touched = set()
        with ThreadPoolExecutor(max_workers=1) as pool:
            for r, raw in zip(todo, pool.map(fetch_ref, todo)):
                have[r[1]][0].setdefault("rf", []).append(put_referees(r[0], raw))
                touched.add(r[1]); n_ref += 1
                if n_ref % 500 == 0:
                    print(f"  scheidsrechters: {n_ref} matchen aangevuld", flush=True)
        for sid in touched:
            sd = have[sid][0]
            sd["rf"].sort(key=lambda x: order.get(x[0], 0))
            dump(folder, f"s{sid}.json", sd)
        left = sum(1 for r in matches if r[10] and r[1] in have and r[0] not in have[r[1]][1]
                   and seasons.get(r[1], {}).get("y", 9999) >= FIRST_REF_YEAR) - n_ref
        if n_ref or left:
            print(f"scheidsrechters: {n_ref} oudere matchen aangevuld, nog {left} te gaan", flush=True)
        if n_ref:  # shown on the site: when the historical backfill last ran and how much is left
            meta["aanvulling"] = {"datum": str(today), "opgehaald": n_ref, "resterend": max(0, left)}
        elif "aanvulling" in meta:
            meta["aanvulling"]["resterend"] = max(0, left)

    used = sorted({r[1] for r in matches}, key=lambda s: seasons.get(s, {}).get("y", 0))
    old = {s["id"]: s for s in meta["seasons"]}
    meta.update(seasons=[seasons.get(s) or old[s] for s in used if s in seasons or s in old],
                series=[series[k] for k in sorted(series)], rounds=list(rounds.values()),
                teams=teams, halls=halls, codes=codes, team_club=team_club, clubs=clubs,
                evseasons=sorted({*meta.get("evseasons", []), *upd}))
    dump(folder, "meta.json", meta)
    dump(folder, "matches.json", matches)
    dump(folder, "players.json", players)
    print(f"bijgewerkt: {len(upd)} seizoen(en), {len(new_rows)} matchen, {n_fetch} matchverslagen; "
          f"API-verzoeken {bff.stats['requests']}", flush=True)
    print(bff.report(), flush=True)
    return {"seasons": sorted(upd), "matches": len(new_rows), "reports": n_fetch}


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    update(sys.argv[1], full="--full" in sys.argv)
