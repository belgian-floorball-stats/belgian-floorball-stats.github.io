"""Competition phases. The federation hangs every phase of a competition under its series: the regular league,
east/west groups, top/bottom second phases, qualification games, title play-offs, promotion/relegation games
and cup rounds. Each round gets a phase type (meta.rounds[].fase) and, for groups, a group label (groep), so
the site can show and filter them. Recomputed on every build from the round name (idempotent).
"""
import re

TYPES = {
    "regulier": "Reguliere competitie",
    "groep": "Groepsfase (oost/west)",
    "tweede": "Tweede fase (top/bottom)",
    "kwalificatie": "Kwalificatie",
    "playoffs": "Play-offs (titel)",
    "promdeg": "Promotie/degradatie",
    "beker": "Beker",
}


def classify(round_name, series_norm=""):
    """-> (type, group label or '')"""
    n = re.sub(r"\s*\[[^\]]*\]\s*", " ", round_name or "").strip().lower()
    if series_norm == "Cup" or re.search(r"\bcup\b", n):
        return "beker", ""
    if re.search(r"promotion|relegation|d\d\s*[/-]\s*d\d", n):
        return "promdeg", ""
    if "play-off" in n or "playoff" in n:
        return "playoffs", ""
    if "qualification" in n or n == "replay":
        return "kwalificatie", ""
    m = re.search(r"\b(east|west)\b", n)
    if m:
        return "groep", {"east": "Oost", "west": "West"}[m.group(1)]
    m = re.search(r"\b(top|bottom)\b", n)
    if m:
        return "tweede", {"top": "Top", "bottom": "Bottom"}[m.group(1)]
    return "regulier", ""


def apply(meta):
    series = {s["id"]: s for s in meta.get("series", [])}
    counts = {}
    for r in meta.get("rounds", []):
        t, g = classify(r.get("name", ""), series.get(r.get("tid"), {}).get("norm", ""))
        r["fase"], r["groep"] = t, g
        counts[t] = counts.get(t, 0) + 1
    meta["fases"] = TYPES
    return counts
