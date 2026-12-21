"""Designated referees: keep only the CLUB that was assigned to referee a match.

The federation field `designated_referee` usually holds a club name ("Fireballs Tielt", "RDG"), but now
and then the names of the referees themselves ("RDG (Firstname Lastname / ...)"). Individual referees are
never published: anything between brackets is dropped, and a value that does not match a known club
(or RDG, the federation's referee group) is left empty.
"""
import re

from teams import team_key

RDG = "RDG"


def _aliases(clubs, teams, team_club):
    """club id -> set of name keys (club name + names of its teams)"""
    al = {}
    for cid, name in clubs.items():
        al.setdefault(int(cid), set()).add(team_key(name))
    for tid, cid in team_club.items():
        name = (teams.get(str(tid)) or [""])[0]
        if name and cid:
            al.setdefault(int(cid), set()).add(team_key(name))
    return {c: {k for k in ks if len(k) >= 4} for c, ks in al.items()}


def _club_label(cid, clubs, teams, team_club):
    """the club's own name; for a club no longer in the federation list, its most typical team name"""
    if str(cid) in clubs:
        return clubs[str(cid)]
    names = sorted({teams[str(t)][0] for t, c in team_club.items() if int(c) == cid and str(t) in teams})
    keys = [team_key(n) for n in names]
    score = lambda i: (sum(keys[i] in k for k in keys), -len(names[i]))  # noqa: E731
    return names[max(range(len(names)), key=score)] if names else ""


def label(raw, clubs, teams, team_club, _cache={}):
    """'RDG (A B / C D)' -> 'RDG'; 'FBC Stimulo' -> 'FBC Stimulo Denderleeuw'; person names -> ''"""
    if not raw:
        return ""
    s = re.sub(r"\(.*$", "", str(raw)).strip()  # drop "(names…", also when the bracket is not closed
    parts = [p.strip() for p in re.split(r"\s*(?:/|\+|&|\band\b|\ben\b|\bet\b)\s*", s) if p.strip()]
    key = id(clubs), len(clubs), len(team_club)
    if _cache.get("key") != key:
        _cache.clear()
        _cache.update(key=key, al=_aliases(clubs, teams, team_club))
    al = _cache["al"]
    out = []
    for p in parts:
        if p.upper() == RDG:
            out.append(RDG)
            continue
        k = team_key(p)
        if len(k) < 4:
            return ""
        # exact name first, then the club's own name, then the names of its teams
        own = {int(c): team_key(n) for c, n in clubs.items()}
        best, hits = 0, set()
        for c, ks in al.items():
            sc = 3 if k in ks else 2 if c in own and (k in own[c] or own[c] in k) else 1 if any(k in a or a in k for a in ks) else 0
            if sc > best:
                best, hits = sc, {c}
            elif sc and sc == best:
                hits.add(c)
        if len(hits) != 1:
            return ""  # unknown or ambiguous: rather nothing than a person's name or a wrong club
        out.append(_club_label(hits.pop(), clubs, teams, team_club))
    out = [o for o in dict.fromkeys(out) if o]
    return " + ".join(out)[:80]
