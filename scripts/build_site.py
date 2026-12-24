"""Build the complete website into an output folder (default: _site/). Used by the GitHub workflow.

Steps
  1. Previous data: downloaded from the live site (<site_url>/data/), which is the state of the last
     successful publication. Nothing with personal data is stored in git or in caches.
     With --full the previous data is not needed: everything is read from the API (first run).
  2. update.py      - incremental update from the federation API (or full rebuild).
     teams.py       - one name per team over the seasons (spelling variants).
  3. privacy.py     - removal requests, youth initials, minimisation.
     eindstand.py   - official podium and awards (federation prize list).
  4. check_data.py  - validation against the previous publication. On failure: exit code 1 and
                      nothing is published, so the previous version stays online.
  5. Assemble the site: site/* + data/*.json + data/site.json (settings for the pages) +
     data/manifest.json (list of files, time of the update).

Usage: python3 scripts/build_site.py [--full] [--seizoenen 2012-13,...] [--out _site] [--site-url URL] [--prev-dir DIR]
  --prev-dir uses a local copy of a published data folder instead of downloading (tests / local use).
Environment: GITHUB_REPOSITORY (to derive the site URL), VERBORGEN_SPELERS (removal list).
"""
import argparse
import datetime
import hashlib
import json
import os
import shutil
import sys
import re
import tempfile
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import check_data  # noqa: E402
import eindstand  # noqa: E402
import fases  # noqa: E402
import privacy  # noqa: E402
import teams  # noqa: E402
import update  # noqa: E402
import werkpunten  # noqa: E402

try:
    from zoneinfo import ZoneInfo
    TZ = ZoneInfo("Europe/Brussels")
except Exception:  # pragma: no cover
    TZ = datetime.timezone.utc


# ---------------------------------------------------------------- data format version and migrations
# Raise SCHEMA when the structure of the published JSON changes, and add a function to MIGRATIONS that
# converts a data folder from the previous version (key = old version). If a migration is impossible,
# leave it out: the build then asks for a full rebuild ('Volledige opbouw').
SCHEMA = 1
MIGRATIONS = {
    # 1: migrate_1_to_2,   # example: def migrate_1_to_2(folder): ... (edit the files in place)
}

# The only files that may be published
SITE_FILES = {"index.html", "app.js", "privacy.html", "privacy.js", "werkpunten.html", "werkpunten.js", "robots.txt",
              "methodologie.html", "methodologie.js", "methodologie.json",
              "regels.json", "versies.json"}
DATA_FILE = re.compile(r"^(meta|matches|players|site|manifest|werkpunten|s\d{1,4})\.json$")


def sha256(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def migrate(folder, version):
    if version > SCHEMA:
        raise SystemExit(f"De gepubliceerde data heeft schemaversie {version}, deze code kent maar {SCHEMA}. "
                         "Werk de code bij of start een volledige opbouw.")
    while version < SCHEMA:
        step = MIGRATIONS.get(version)
        if not step:
            raise SystemExit(f"Geen migratie van schemaversie {version} naar {version + 1}: start een volledige opbouw.")
        step(folder)
        print(f"data gemigreerd van schemaversie {version} naar {version + 1}")
        version += 1


def write_manifest(data, built):
    files = {n: {"size": os.path.getsize(os.path.join(data, n)), "sha256": sha256(os.path.join(data, n))}
             for n in sorted(os.listdir(data)) if n != "manifest.json"}
    with open(os.path.join(data, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump({"schema": SCHEMA, "built": built, "files": files}, f, indent=0)
    return files


def site_url(cfg):
    if cfg.get("site_url"):
        return cfg["site_url"].rstrip("/") + "/"
    repo = os.environ.get("GITHUB_REPOSITORY", "")
    if "/" not in repo:
        return ""
    owner, name = repo.split("/", 1)
    if name.lower() == f"{owner.lower()}.github.io":
        return f"https://{owner.lower()}.github.io/"
    return f"https://{owner.lower()}.github.io/{name}/"


def fetch(url, attempts=4):
    """Download from our own site, with exponential backoff for temporary problems."""
    req = urllib.request.Request(url, headers={"User-Agent": "belgian-floorball-stats-build", "Cache-Control": "no-cache"})
    for i in range(attempts):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            e.close()  # an HTTPError holds the open response
            if e.code == 404 or i == attempts - 1:
                raise
        except Exception:
            if i == attempts - 1:
                raise
        time.sleep(float(os.environ.get("BFS_BACKOFF", "1")) * 5 * 2 ** i)


def download_previous(base, dest):
    """Download and verify the previously published data. A temporarily unreachable site is an error,
    never a reason for an automatic full rebuild."""
    try:
        manifest = json.loads(fetch(base + "data/manifest.json"))
    except urllib.error.HTTPError as e:
        if e.code == 404:
            raise SystemExit("Er is nog geen vorige publicatie (manifest niet gevonden). Is dit de eerste keer? "
                             "Start de workflow dan manueel met 'Volledige opbouw'.")
        raise SystemExit(f"De vorige publicatie is tijdelijk niet bereikbaar (HTTP {e.code}). Er is niets gewijzigd; "
                         "de volgende run probeert opnieuw.")
    except Exception as e:
        raise SystemExit(f"De vorige publicatie is tijdelijk niet bereikbaar ({type(e).__name__}). Er is niets gewijzigd; "
                         "de volgende run probeert opnieuw.")
    return verify_and_store(manifest, lambda name: fetch(base + "data/" + name), dest)


def verify_and_store(manifest, read, dest):
    if not isinstance(manifest, dict) or not isinstance(manifest.get("files"), dict):
        raise SystemExit("Het manifest van de vorige publicatie is ongeldig (oud formaat?). Start een volledige opbouw.")
    os.makedirs(dest, exist_ok=True)
    for name, info in manifest["files"].items():
        if not DATA_FILE.match(name) or name == "manifest.json":
            raise SystemExit(f"Onverwachte bestandsnaam in het manifest: {name!r}")
        data = read(name)
        if len(data) != info.get("size") or hashlib.sha256(data).hexdigest() != info.get("sha256"):
            raise SystemExit(f"{name} van de vorige publicatie is onvolledig of gewijzigd (controlegetal klopt niet).")
        json.loads(data)
        with open(os.path.join(dest, name), "wb") as f:
            f.write(data)
    with open(os.path.join(dest, "meta.json"), encoding="utf-8") as f:
        meta = json.load(f)
    missing = [n for n in ["matches.json", "players.json"] + [f"s{s}.json" for s in meta.get("evseasons", [])]
               if n not in manifest["files"]]
    if missing:
        raise SystemExit(f"De vorige publicatie is onvolledig: {', '.join(missing[:5])} ontbreekt.")
    migrate(dest, int(manifest.get("schema", 0)))
    print(f"vorige publicatie geladen en gecontroleerd: {len(manifest['files'])} bestanden, "
          f"schema {manifest.get('schema')}, data-update {manifest.get('built', '?')}")
    return manifest.get("built") or True


def permission_text(cfg):
    t = cfg.get("toestemming_federatie") or {}
    status = (t.get("status") or "niet aangevraagd").strip()
    s = {"gekregen": "Floorball Belgium heeft toestemming gegeven voor dit hergebruik van haar gegevens",
         "aangevraagd": "Toestemming voor het hergebruik van de gegevens is aangevraagd bij Floorball Belgium, maar nog niet verkregen",
         "niet aangevraagd": "Er is (nog) geen toestemming van Floorball Belgium voor het hergebruik van haar gegevens",
         "geweigerd": "Floorball Belgium heeft geen toestemming gegeven"}.get(status, f"Status toestemming Floorball Belgium: {status}")
    if t.get("datum"):
        s += f" ({t['datum']})"
    if t.get("toelichting"):
        s += f". {t['toelichting']}"
    return s + "."


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--full", action="store_true")
    ap.add_argument("--out", default=os.path.join(ROOT, "_site"))
    ap.add_argument("--site-url", default=None)
    ap.add_argument("--prev-dir", default=None)
    ap.add_argument("--config", default=os.path.join(ROOT, "config"))
    ap.add_argument("--seizoenen", default="", help="seizoenen volledig opnieuw ophalen, bv. 2012-13,2013-14")
    ap.add_argument("--zonder-update", action="store_true",
                    help="publiceer nieuwe code met de bestaande gepubliceerde data: geen enkel verzoek naar de federatie")
    a = ap.parse_args()
    with open(os.path.join(a.config, "instellingen.json"), encoding="utf-8") as f:
        cfg = json.load(f)
    _, hidden = privacy.load_config(a.config)  # validate VERBORGEN_SPELERS early
    if os.environ.get("GITHUB_ACTIONS") == "true":
        for pid in hidden:  # extra safety: GitHub then masks each separate id should it ever be printed
            print(f"::add-mask::{pid}")
    rebuild = [x.strip() for x in re.split(r"[,;\s]+", a.seizoenen) if x.strip()]
    if a.zonder_update:
        if a.full or rebuild:
            raise SystemExit("--zonder-update gaat niet samen met een volledige opbouw of het opnieuw ophalen van seizoenen")
        update.bff.OFFLINE[0] = True  # any request now fails loudly instead of reaching the federation
        print("publicatie zonder data-update: de gepubliceerde data wordt hergebruikt, geen verzoeken naar de federatie")

    work = tempfile.mkdtemp(prefix="bfs_")
    prev_built = None
    prev, data = os.path.join(work, "prev"), os.path.join(work, "data")
    if a.full:
        prev = None
        print("volledige opbouw: alle seizoenen worden opnieuw opgehaald (± 2,5 uur)")
    elif a.prev_dir:  # local tests: a folder with a published site (manifest + data)
        with open(os.path.join(a.prev_dir, "manifest.json"), encoding="utf-8") as f:
            man = json.load(f)
        def read_local(name):
            with open(os.path.join(a.prev_dir, name), "rb") as f:
                return f.read()
        prev_built = verify_and_store(man, read_local, prev)
    else:
        base = a.site_url or site_url(cfg)
        if not base:
            raise SystemExit("site-URL onbekend: zet 'site_url' in config/instellingen.json")
        prev_built = download_previous(base, prev)
    if prev:
        shutil.copytree(prev, data)
    if not a.zonder_update:
        update.update(data, full=a.full, rebuild=rebuild)
    with open(os.path.join(data, "meta.json"), encoding="utf-8") as f:
        meta = json.load(f)
    with open(os.path.join(data, "matches.json"), encoding="utf-8") as f:
        n_renamed = teams.unify(meta, json.load(f), a.config)
    n_fases = fases.apply(meta)
    with open(os.path.join(data, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))
    print(f"ploegnamen: {n_renamed} ploeg-seizoenen onder een eenvormige naam samengebracht")
    print("fases: " + ", ".join(f"{fases.TYPES[k]} {v}" for k, v in sorted(n_fases.items())))
    privacy.apply(data, a.config)
    with open(os.path.join(data, "meta.json"), encoding="utf-8") as f:
        meta = json.load(f)
    with open(os.path.join(data, "matches.json"), encoding="utf-8") as f:
        all_matches = json.load(f)
    with open(os.path.join(data, "players.json"), encoding="utf-8") as f:
        players = json.load(f)
    n_prijzen, n_moved = eindstand.apply(meta, all_matches, None if a.zonder_update else eindstand.fetch(update.bff), players,
                                         {pid: -(i + 1) for i, pid in enumerate(hidden)})
    with open(os.path.join(data, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))
    print(f"eindstand: {n_prijzen} officiële prijzen (podium, topschutter, beste keeper); "
          f"{n_moved} play-offronde(s) als promotie/degradatie herkend")
    errors, info = check_data.check(data, prev, a.config)
    for line in info:
        print("  " + line)
    if errors:
        print("::error::Controle mislukt, er wordt niets gepubliceerd; de vorige versie blijft online.")
        for e in errors:
            print("  - " + e)
        sys.exit(1)

    with open(os.path.join(data, "meta.json"), encoding="utf-8") as f:
        meta = json.load(f)
    # "built" is the time of the last data update: a publication without update keeps the previous one
    old = meta.get("built") or (prev_built if isinstance(prev_built, str) else None)
    built = old if a.zonder_update and old else datetime.datetime.now(TZ).isoformat(timespec="seconds")
    meta["built"] = built
    with open(os.path.join(data, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))
    site = {"built": built, "schema": SCHEMA, "aanvulling": meta.get("aanvulling"), "beheerder": cfg.get("beheerder", ""), "contact": cfg.get("contact", ""),
            "rechtsgrond": cfg.get("rechtsgrond", ""), "jeugdspelers": cfg.get("jeugdspelers", "initialen"),
            "toestemming_tekst": permission_text(cfg), "repo": os.environ.get("GITHUB_REPOSITORY", "")}
    with open(os.path.join(data, "site.json"), "w", encoding="utf-8") as f:
        json.dump(site, f, ensure_ascii=False)
    # production settings the privacy statement relies on (removal requests need a contact): warn, never invent
    missing = [k for k in ("beheerder", "contact") if not str(cfg.get(k, "")).strip()]
    if missing:
        print(f"::warning::config/instellingen.json: {', '.join(missing)} niet ingevuld. De privacyverklaring "
              "toont 'nog in te vullen' en verwijderingsverzoeken hebben geen contactadres.")
    werkpunten.build(a.config, data)
    for n in os.listdir(data):  # nothing but the expected data files is published
        if not DATA_FILE.match(n):
            os.remove(os.path.join(data, n))
    files = write_manifest(data, built)

    if os.path.exists(a.out):
        shutil.rmtree(a.out)
    os.makedirs(os.path.join(a.out, "data"))
    for n in SITE_FILES:  # allow-list: no scripts, config, tests or temporary files
        shutil.copy(os.path.join(ROOT, "site", n), os.path.join(a.out, n))
    for n in os.listdir(data):
        shutil.copy(os.path.join(data, n), os.path.join(a.out, "data", n))
    extra = sorted(set(os.listdir(a.out)) - SITE_FILES - {"data"})
    if extra:
        raise SystemExit(f"Onverwachte bestanden in de site: {extra}")
    shutil.rmtree(work, ignore_errors=True)
    size = sum(os.path.getsize(os.path.join(dp, n)) for dp, _, fs in os.walk(a.out) for n in fs)
    print(f"site klaar in {a.out}: {len(files)} databestanden, {size / 1e6:.1f} MB, data-update {built}"
          + (f"; verzoeken naar de federatie: {update.bff.stats.get('requests', 0)}" if a.zonder_update else ""))
    if not cfg.get("contact"):
        print("::warning::Er staat geen contactadres in config/instellingen.json (nodig voor verwijderingsverzoeken).")


if __name__ == "__main__":
    try:
        main()
    except update.bff.ApiError as e:
        print(f"::error::De federatie-API gaf een fout: {e}. Er is niets gepubliceerd; de vorige versie blijft online.")
        sys.exit(1)
    except SystemExit as e:
        if e.code not in (None, 0) and not isinstance(e.code, int):
            print(f"::error::{e.code}")
            sys.exit(1)
        raise
