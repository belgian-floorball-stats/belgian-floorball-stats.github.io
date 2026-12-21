"""Werkpunten (open questions, ideas, errors) for the page werkpunten.html.

Source: the GitHub Issues of this repository, read at build time with the workflow's own token (issues: read).
Only number, title, type, labels, status and dates are published - no authors and no issue text.
Without GitHub (local builds, the preview) the start list config/startpunten.json is shown instead.
"""
import json
import os
import re
import urllib.error
import urllib.request

TYPES = ["Input nodig", "Vraag", "Idee", "Fout in de data", "Fout op de site", "Privacy"]
HIDE = "verborgen"  # issues with this label are not shown on the site (spam, personal data)


def _type(body, labels):
    m = re.search(r"###\s*Soort\s*\n+\s*([^\n]+)", body or "")
    if m and m.group(1).strip() in TYPES:
        return m.group(1).strip()
    for t in TYPES:
        if t.lower() in (x.lower() for x in labels):
            return t
    return "Overig"


def from_github(repo, token, pages=5):
    items = []
    for page in range(1, pages + 1):
        req = urllib.request.Request(
            f"https://api.github.com/repos/{repo}/issues?state=all&per_page=100&page={page}&sort=created&direction=asc",
            headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
                     "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "belgian-floorball-stats-build"})
        with urllib.request.urlopen(req, timeout=30) as r:
            batch = json.loads(r.read())
        for i in batch:
            if "pull_request" in i:
                continue
            labels = [lb.get("name", "")[:40] for lb in i.get("labels") or [] if isinstance(lb, dict)]
            if HIDE in labels:
                continue
            items.append({
                "nr": int(i["number"]), "titel": str(i.get("title") or "")[:200],
                "soort": _type(i.get("body"), labels),
                "labels": [lb for lb in labels if lb not in ("werkpunt",) and lb not in TYPES][:6],
                "status": "afgewerkt" if i.get("state") == "closed" and i.get("state_reason") != "not_planned"
                else "niet uitgevoerd" if i.get("state") == "closed" else "open",
                "aangemaakt": (i.get("created_at") or "")[:10], "gesloten": (i.get("closed_at") or "")[:10],
            })
        if len(batch) < 100:
            break
    return items


def start_list(cfg_dir):
    path = os.path.join(cfg_dir, "startpunten.json")
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as f:
        pts = json.load(f)["punten"]
    return [{"nr": None, "titel": p["titel"], "soort": p["soort"], "labels": p.get("labels", []), "status": "open",
             "toelichting": p.get("toelichting", ""), "aangemaakt": "", "gesloten": ""} for p in pts]


def build(cfg_dir, data_dir, repo=None, token=None):
    """write data/werkpunten.json; a GitHub problem never stops the data update"""
    out = os.path.join(data_dir, "werkpunten.json")
    repo = repo if repo is not None else os.environ.get("GITHUB_REPOSITORY", "")
    token = token if token is not None else os.environ.get("GITHUB_TOKEN", "")
    doc = None
    if repo and token:
        try:
            doc = {"bron": "github", "repo": repo, "punten": from_github(repo, token)}
            print(f"werkpunten: {len(doc['punten'])} uit GitHub Issues")
        except (urllib.error.URLError, OSError, ValueError, KeyError) as e:
            if os.path.exists(out):
                print(f"::warning::Werkpunten konden niet uit GitHub gelezen worden ({type(e).__name__}); de vorige lijst blijft staan.")
                return
            print(f"::warning::Werkpunten konden niet uit GitHub gelezen worden ({type(e).__name__}); de startlijst wordt getoond.")
    if doc is None:
        doc = {"bron": "startlijst", "repo": repo, "punten": start_list(cfg_dir)}
    with open(out, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False)
