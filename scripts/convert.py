"""Conversion of raw API match reports into the compact rows used by the page.

Two report formats exist at floorballbelgium.be:
  * modern (2013-14 and later): a Goal event has the scorer in playerid1, the assist in playerid2
    and the team in teamid; lineups carry teamid, goals and assists.
  * legacy (up to 2012-13): a Goal event has the scorer in playerid2 and no team; assists are
    separate "Assist" events (assister in playerid1); lineups have teamid 0 and the player's
    goals in the "assist" field. Teams are inferred afterwards (infer_teams).

Event row: [match, kind, period, sec, team, p1, p2, goalkeeper, penalty, code]
  kind: G goal, O own goal, A legacy assist, P penalty, M missed penalty shot, T timeout, K goalie change
Lineup row: [match, team, player, number, goals, assists, is_gk, saves, conceded, mvp, captain]
"""
import re
from collections import defaultdict

PER = {"1st": 1, "2nd": 2, "3rd": 3}
TYPE = {"Goal": "G", "Own Goal": "O", "Timeout": "T", "Goalie changed": "K", "Set goalkeeper": "K", "Assist": "A"}


_MOJIBAKE = re.compile("Ã.|Â.|â€")


def num(v):
    """API values that must be numbers: anything else becomes 0 (defensive, also against injection)."""
    try:
        return int(v)
    except (TypeError, ValueError):
        return 0


def clean(s):
    """Normalise whitespace and repair names that were stored double-encoded (BÃ¶rjesson -> Börjesson)."""
    s = s or ""
    if _MOJIBAKE.search(s):  # repair before touching whitespace: \xa0 can be part of a UTF-8 sequence
        for enc in ("latin-1", "cp1252"):
            try:
                s = s.encode(enc).decode("utf-8")
                break
            except (UnicodeEncodeError, UnicodeDecodeError):
                pass
    return re.sub(r"\s+", " ", s).strip()


def is_legacy(events):
    return any(e.get("type") == "Goal" and not e.get("playerid1") and e.get("playerid2") for e in events) or \
        any(e.get("type") == "Assist" for e in events)


def convert_events(mid, events, codes, put_player):
    out = []
    legacy = is_legacy(events)
    for e in events:
        if not isinstance(e, dict):
            continue
        put_player(e.get("playerid1"), e.get("player1firstname"), e.get("player1lastname"), e.get("player1isprivate"))
        put_player(e.get("playerid2"), e.get("player2firstname"), e.get("player2lastname"), e.get("player2isprivate"))
        t = e.get("type") or ""
        pen = (e.get("penality") or "").strip()
        code = (e.get("code") or "").strip()
        p1, p2 = e.get("playerid1") or 0, e.get("playerid2") or 0
        if t in ("Goal", "Own Goal"):  # a goal can carry a penalty field (e.g. penalty-shot goals)
            kind, pen = TYPE[t], ""
        elif t == "Other" and code == "MPS":  # missed penalty shot; sometimes with a leftover penalty field
            kind, pen = "M", ""
        elif pen and pen not in ("N/A", "0"):
            kind = "P"
        elif t in TYPE:
            kind = TYPE[t]
        else:
            continue
        if kind == "G" and legacy and not p1 and p2:
            p1, p2 = p2, 0
        if kind == "A" and not p1:
            p1 = p2
        if code and e.get("codeName"):
            codes[clean(code)[:12]] = clean(e["codeName"])[:60]
        p = PER.get(e.get("period") or "", 4 if (e.get("period") or "").strip() else 0)
        hh, mm, ss = ([num(x) for x in str(e.get("time") or "0:0:0").split(":")] + [0, 0, 0])[:3]
        out.append([mid, kind, p, hh * 3600 + mm * 60 + ss, num(e.get("teamid")), num(p1), num(p2),
                    num(e.get("goalkeeperid")), clean(pen)[:12] if kind == "P" else "", clean(code)[:12]])
    # Some reports give the running match time (e.g. 34:12 in the 2nd period) instead of the time within the
    # period. Detected per match: a time beyond 20 minutes in the 2nd or 3rd period.
    if any(r[2] in (2, 3) and r[3] > 1200 for r in out):
        for r in out:
            if r[2] in (2, 3) and r[3] > (r[2] - 1) * 1200:
                r[3] -= (r[2] - 1) * 1200
    return out, legacy


def convert_lineup(mid, rows, legacy, put_player):
    out = []
    rows = [p for p in rows or [] if isinstance(p, dict) and p.get("id")]
    if not legacy and rows and all(not p.get("teamid") and not p.get("goal") for p in rows) and any(p.get("assist") for p in rows):
        legacy = True  # legacy lineup without a match report
    for p in rows:
        put_player(p.get("id"), p.get("firstname"), p.get("lastname"), p.get("isprivate"), p.get("sex"))
        gk = 1 if p.get("isgoalkeeper") else 0
        try:
            sv = int(p.get("saves") or 0)
        except ValueError:
            sv = 0
        g, a = num(p.get("goal")), num(p.get("assist"))
        if legacy:  # legacy lineups keep goals in "assist"
            g, a = a, 0
        out.append([mid, num(p.get("teamid")), num(p["id"]), num(p.get("number")), g, a, gk,
                    sv if gk else 0, num(p.get("goal_conceed")) if gk else 0, 1 if p.get("mvp") else 0,
                    1 if p.get("iscaptain") else 0])
    return out


def infer_teams(ev, lu, minfo):
    """Fill team 0 in legacy events/lineups. minfo[match] = (home_id, away_id, home_score, away_score,
    home_name, away_name). Returns the number of rows fixed.
    1. A player's team is the one team NAME present in all his matches of the season (team ids
       differ between league and cup, names do not). Needs two different opponents.
    2. Per match, goals still without a team are given to a side only when the score leaves no
       other possibility (the other side's known goals already equal its score)."""
    seen = defaultdict(set)
    for l in lu:
        if l[0] in minfo:
            seen[l[2]].add(l[0])
    for e in ev:
        if e[0] in minfo and e[5] and e[1] in "GA":
            seen[e[5]].add(e[0])
    team_of = {}
    for pid, mids in seen.items():
        cand = None
        for m in mids:
            pair = {minfo[m][4], minfo[m][5]}
            cand = pair if cand is None else cand & pair
            if not cand:
                break
        if cand and len(cand) == 1:
            team_of[pid] = next(iter(cand))

    def tid(m, name):
        i = minfo[m]
        return i[0] if i[4] == name else i[1] if i[5] == name else 0

    fixed = 0
    for l in lu:
        if not l[1] and l[0] in minfo and l[2] in team_of:
            l[1] = tid(l[0], team_of[l[2]]); fixed += bool(l[1])
    for e in ev:
        if not e[4] and e[1] in "GA" and e[0] in minfo and e[5] in team_of:
            e[4] = tid(e[0], team_of[e[5]]); fixed += bool(e[4])
    # 2. score-based completion
    by = defaultdict(list)
    for e in ev:
        if e[1] in "GO":
            by[e[0]].append(e)
    lu_by = defaultdict(list)
    for l in lu:
        lu_by[l[0]].append(l)
    for m, goals in by.items():
        if m not in minfo or minfo[m][2] is None:
            continue
        h, a, hs, as_ = minfo[m][:4]
        unk = [e for e in goals if not e[4] and e[1] == "G"]
        if not unk or any(e[1] == "O" for e in goals):
            continue
        gh = sum(1 for e in goals if e[4] == h)
        ga = sum(1 for e in goals if e[4] == a)
        side = h if (ga == as_ and gh + len(unk) == hs) else a if (gh == hs and ga + len(unk) == as_) else 0
        if side:
            for e in unk:
                e[4] = side; fixed += 1
                for l in lu_by[m]:
                    if l[2] == e[5] and not l[1]:
                        l[1] = side
    return fixed
