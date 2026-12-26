"""Browser tests of the published site, run in CI before publication (and locally: python3 tests/browser_test.py).

The site is built with the fake API of test_pipeline (no network), names are replaced by XSS payloads, and a
headless Chromium checks: every tab draws without errors (desktop and phone, with the real Content Security
Policy), nothing injected runs, the same penalty figures on Overzicht, Straffen and Arbitrage, "not registered"
instead of 0 for a season without penalty registration, and the sub-pages (methodology, versions, privacy).
Needs: pip install playwright && python -m playwright install --with-deps chromium
"""
import functools
import http.server
import json
import os
import re
import sys
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import test_pipeline as tp  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

PAYLOADS = ['<img src=x onerror="window.__x=1">', '"><svg onload="window.__x=2">', "</script><script>window.__x=3</script>",
            "javascript:window.__x=4", "=HYPERLINK(\"http://x\")"]
TABS = ["overzicht", "klassement", "matchen", "ploegen", "clubs", "spelers", "keepers", "straffen", "arbitrage",
        "scheidsrechters", "speler", "historiek"]
results = []


def check(name, ok, info=""):
    results.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name, info if not ok else "", flush=True)


def build_site():
    t = tp.PipelineTest("test_published_files_allowlist")
    t.setUp()
    prev = t.published()
    out = os.path.join(t.tmp, "_site")
    argv = sys.argv
    try:
        sys.argv = ["build_site.py", "--prev-dir", prev, "--out", out, "--config", t.cfg]
        tp.quiet(tp.build_site.main)
    finally:
        sys.argv = argv
    # hostile names: every team and every player gets a payload
    d = os.path.join(out, "data")
    meta, pl = tp.read(d, "meta.json"), tp.read(d, "players.json")
    for i, k in enumerate(meta["teams"]):
        meta["teams"][k][0] = PAYLOADS[i % len(PAYLOADS)] + " ploeg" + k
    for i, k in enumerate(pl):
        if int(k) > 0:
            pl[k][0] = PAYLOADS[(i + 2) % len(PAYLOADS)] + " speler" + k
    for name, obj in (("meta.json", meta), ("players.json", pl)):
        with open(os.path.join(d, name), "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False)
    return t, out


def serve(folder):
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    h = functools.partial(Quiet, directory=folder)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), h)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_port}/"


def drawn(pg):
    pg.wait_for_selector("#main > :not(.load)", timeout=60000)
    pg.wait_for_timeout(400)


def main():
    t, out = build_site()
    srv, url = serve(out)
    try:
        with sync_playwright() as p:
            b = p.chromium.launch(args=["--no-sandbox"])
            # 1. every tab, desktop and phone, real CSP: no errors, no CSP violations, nothing injected
            for vw, vh in ((1280, 900), (390, 844)):
                pg = b.new_page(viewport={"width": vw, "height": vh})
                errs, csp, dialogs = [], [], []
                pg.on("pageerror", lambda e: errs.append(str(e)))
                pg.on("console", lambda m: csp.append(m.text) if "Content Security Policy" in m.text else None)
                pg.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
                pg.goto(url + "index.html#overzicht?s=1%2C2")
                drawn(pg)
                for tab in TABS:
                    pg.goto(url + f"index.html#{tab}?s=1%2C2")
                    pg.reload()
                    drawn(pg)
                    for sel in ("#main .mrow", "#main tr.click"):  # open a match or profile: the dialog must be clean too
                        try:
                            pg.locator(sel).first.click(timeout=2000)
                            pg.wait_for_timeout(300)
                            bad = pg.query_selector_all("#dlg-c img, #dlg-c [onerror], #dlg-c [onload], #dlg-c script")
                            if bad:
                                check(f"{vw}px {tab}: dialoog zonder geïnjecteerde elementen", False, len(bad))
                            pg.keyboard.press("Escape")
                        except Exception:  # nothing to click on this tab, or the click redrew the view
                            pass
                    bad = pg.query_selector_all("#main img, #main script, #main iframe, #main [onerror], #main [onload], #dlg-c img, #dlg-c [onerror], a[href^='javascript']")
                    check(f"{vw}px {tab}: geen geïnjecteerde elementen", not bad, len(bad))
                # team dashboard (one team selected): every part, with XSS team and player names
                pg.goto(url + "index.html#ploegen?s=1%2C2")
                pg.reload()
                drawn(pg)
                pg.locator("#main tr.click").first.click()
                pg.wait_for_selector(".subtabs", timeout=20000)
                for k in ("overzicht", "aanval", "verdediging", "st", "verloop", "tijd", "spelers", "evolutie", "kalender", "tegenstanders", "historiek"):
                    pg.click(f"[data-dt={k}]")
                    pg.wait_for_timeout(300)
                    bad = pg.query_selector_all("#main img, #main script, #main iframe, #main [onerror], #main [onload]")
                    if bad:
                        check(f"{vw}px ploegprofiel {k}: geen geïnjecteerde elementen", False, len(bad))
                check(f"{vw}px ploegprofiel: alle onderdelen getekend", pg.locator("[data-dt=historiek][aria-selected=true]").count() == 1)
                # favourite team: stored in this browser, shown on the Ploegen page
                pg.click("#dfav")
                pg.wait_for_timeout(300)
                check(f"{vw}px favoriete ploeg bewaard", pg.locator("#dfav[aria-pressed=true]").count() == 1)
                # comparison of two teams
                pg.click("#dall")
                pg.wait_for_selector("#cmpcard", timeout=20000)
                pg.select_option("#cmpcard [data-ci='0']", index=1)
                pg.wait_for_timeout(300)
                pg.select_option("#cmpcard [data-ci='1']", index=2)
                pg.wait_for_timeout(300)
                check(f"{vw}px vergelijking: tabel met twee ploegen", pg.locator("#cmpcard table.cmpt").count() == 1)
                check(f"{vw}px Ploegen: kaart met jouw ploeg", pg.locator(".favs .favgo").count() >= 1)
                bad = pg.query_selector_all("#main img, #main script, #main [onerror], #main [onload]")
                check(f"{vw}px vergelijking: geen geïnjecteerde elementen", not bad, len(bad))
                pg.goto(url + "index.html#klassement?s=2")
                pg.reload()
                drawn(pg)
                check(f"{vw}px klassement: analytische rangschikking en onderlinge resultaten", pg.locator("#arank").count() == 1)
                bad = pg.query_selector_all("#main img, #main script, #main [onerror], #main [onload]")
                check(f"{vw}px klassement-extra's: geen geïnjecteerde elementen", not bad, len(bad))
                ov = pg.evaluate("""(() => { const W = innerWidth, d = document.documentElement.scrollWidth - W; if (d <= 0) return d;
                  return [d, [...document.querySelectorAll('#main *')].filter(e => e.getBoundingClientRect().right > W + 1 && !e.closest('.scroll, .tw, svg')).slice(0, 4).map(e => e.tagName + '.' + e.className + '#' + e.id)]; })()""")
                check(f"{vw}px: geen JS-fouten", not errs, errs[:3])
                check(f"{vw}px: geen CSP-meldingen", not csp, csp[:2])
                check(f"{vw}px: geen dialogen of uitgevoerde payload", not dialogs and not pg.evaluate("window.__x"), dialogs)
                if vw < 500:
                    check("gsm: geen horizontaal scrollen van de pagina", not isinstance(ov, list) and ov <= 0, ov)
                pg.close()
            # 2. the same figures on every tab, missing is not zero (hooks: needs CSP bypass for evaluate)
            ctx = b.new_context(viewport={"width": 1280, "height": 900}, bypass_csp=True)
            pg = ctx.new_page()

            def text(h):
                pg.goto(url + "index.html#" + h)
                pg.reload()
                drawn(pg)
                return pg.inner_text("#main")
            ov = re.search(r"([\d.]+)\nstraffen · [\d,]+ per match \(([\d.]+) matchen", text("overzicht?s=2"))
            st = re.search(r"([\d.]+)\nstraffen in ([\d.]+) matchen", text("straffen?s=2"))
            ar = re.search(r"straffen per match \(([\d.]+) matchen", text("arbitrage?s=2"))
            check("zelfde straffen en matchen in Overzicht, Straffen, Arbitrage", ov and st and ar and ov.groups() == st.groups()
                  and ar.group(1) == st.group(2), (ov and ov.groups(), st and st.groups(), ar and ar.group(1)))
            check("2011-12: straffen niet geregistreerd (geen 0)", "niet geregistreerd" in text("straffen?s=1"))
            text("spelers?s=1")
            col = pg.evaluate("(() => { const h = [...document.querySelectorAll('#main table thead th')].map(x => x.innerText.trim()); const i = h.indexOf('PIM'); return [...document.querySelectorAll('#main table tbody tr')].map(r => r.children[i].innerText.trim()); })()")
            check("2011-12 spelers: PIM als – (niet geregistreerd)", col and all(v == "–" for v in col), col)
            text("ploegen?s=2")
            cons = pg.evaluate("""(() => { const ms = __fb.filtered(), tt = __fb.teamTable(ms, false); let bad = [];
              for (const t of tt) { const A = __fb.aggGames(__fb.teamGames(t.name, ms));
                if (A.gp !== t.gp || A.w !== t.w || A.d !== t.d || A.l !== t.l || A.pts !== t.pts) bad.push(t.name);
                const ffGames = __fb.teamGames(t.name, ms).filter(g => !g.sport); const fGf = ffGames.reduce((a, g) => a + g.gf, 0), fGa = ffGames.reduce((a, g) => a + g.ga, 0);
                if (A.gf + fGf !== t.gf || A.ga + fGa !== t.ga) bad.push(t.name + ' goals'); }
              return [tt.length, bad]; })()""")
            check("ploegprofiel: W-G-V, punten en goals gelijk aan de ploegentabel (forfaits apart)", cons[0] > 0 and not cons[1], cons)
            inv = pg.evaluate("""(() => { let n = 0, bad = 0; for (const m of __fb.played(__fb.D.matches)) { const st = __fb.strength(m); if (!st) continue; n++;
                let t = 0; for (const g of st.segs) { if (g.from !== t || g.h < st.base - st.cap || g.h > st.base || g.a < st.base - st.cap || g.a > st.base) bad++; t = g.to; } if (Math.abs(t - st.end) > 0) bad++; }
              return [n, bad]; })()""")
            check("numerieke sterkte: aaneensluitend van begin tot einde, binnen het aantal veldspelers van de categorie", inv[0] > 0 and inv[1] == 0, inv)
            # reconstruction of the numerical strength on constructed matches (rules: IFF 2026 bench penalties, BFF 10.4 small field)
            cases = pg.evaluate("""(() => { const F = __fb, D = F.D; const base = F.played(D.matches).find(m => D.penSeason.has(m.s) && F.fieldRule(m.t).base === 5 && D.loaded.has(m.s));
              if (!base) return null; F.serMap.set(-77, { id: -77, norm: 'U10' }); let id = -9100; const H = base.h, A = base.a;
              const P = (per, sec, team, typ) => [0, 'P', per, sec, team, 0, 0, 0, typ, '201'], G = (per, sec, team) => [0, 'G', per, sec, team, 0, 0, 0, '', ''];
              const run = (evs, t) => { const m = Object.assign({}, base, { id: --id, t: t ?? base.t, per: [], ff: false, pl: true });
                const ev = evs.map(e => { const x = e.slice(); x[0] = m.id; return x; }); m.hs = ev.filter(e => e[1] === 'G' && e[4] === H).length; m.as = ev.filter(e => e[1] === 'G' && e[4] === A).length;
                D.ev.set(m.id, ev); const st = F.strength(m); D.ev.delete(m.id); if (!st) return 'geen';
                return { segs: st.segs.filter(g => g.h !== g.a || g.h !== st.base).map(g => `${g.from}-${g.to}:${g.h}v${g.a}`).join(' '), pp: st.ppOpp.join('/'), ppG: st.ppG.join('/'), shG: st.shG.join('/'), goals: st.goals.map(g => g.st).join(',') }; };
              return {
                een: run([P(1, 60, A, 'B2')]),
                vijfdrie: run([P(1, 60, A, 'B2'), P(1, 90, A, 'B2'), G(1, 100, H)]),
                derde: run([P(1, 60, A, 'B2'), P(1, 70, A, 'B2'), P(1, 80, A, 'B2')]),
                tweeplustwee: run([P(1, 60, A, 'B2+2'), G(1, 100, H)]),
                vijf: run([P(1, 60, A, 'B5'), G(1, 100, H)]),
                zelfdesec: run([P(1, 60, A, 'B2'), G(1, 60, H)]),
                tegelijk: run([P(1, 60, H, 'B2'), P(1, 60, A, 'B2')]),
                ondertal: run([P(1, 60, A, 'B2'), G(1, 100, A)]),
                kleinveld: run([P(1, 60, A, 'B2'), P(1, 70, A, 'B2')], -77) }; })()""")
            exp = {"een": {"segs": "60-180:5v4", "pp": "1/0", "ppG": "0/0", "shG": "0/0", "goals": ""},
                   "vijfdrie": {"segs": "60-90:5v4 90-100:5v3 100-210:5v4", "pp": "1/0", "ppG": "1/0", "shG": "0/0", "goals": "PP"},
                   "derde": {"segs": "60-70:5v4 70-190:5v3 190-300:5v4", "pp": "1/0", "ppG": "0/0", "shG": "0/0", "goals": ""},
                   "tweeplustwee": {"segs": "60-220:5v4", "pp": "1/0", "ppG": "1/0", "shG": "0/0", "goals": "PP"},
                   "vijf": {"segs": "60-360:5v4", "pp": "1/0", "ppG": "1/0", "shG": "0/0", "goals": "PP"},
                   "zelfdesec": {"segs": "", "pp": "1/0", "ppG": "1/0", "shG": "0/0", "goals": "PP"},
                   "tegelijk": {"segs": "60-180:4v4", "pp": "0/0", "ppG": "0/0", "shG": "0/0", "goals": ""},
                   "ondertal": {"segs": "60-180:5v4", "pp": "1/0", "ppG": "0/0", "shG": "0/1", "goals": "SH"},
                   "kleinveld": {"segs": "60-300:4v3", "pp": "1/0", "ppG": "0/0", "shG": "0/0", "goals": ""}}
            for k, v in exp.items():
                check(f"numerieke sterkte, geconstrueerd geval '{k}'", cases is not None and cases.get(k) == v, cases and cases.get(k))
            # dates: the calendar year of the match itself (a January match of 2025-26 is 2026, never "/25")
            dt = pg.evaluate("[__fb.dshortY(20260104), __fb.dshortY(20260104, 20270110), __fb.dshortY(20261220, 20270110), __fb.dshortY(20270110, 20261226), __fb.dshortY(20250915, 20270110)]")
            check("datums: kalenderjaar van de match, ook rond nieuwjaar", dt == ["04/01/26", "04/01/26", "20/12", "10/01", "15/09/25"], dt)
            # final ranking: equal points and wins, then the mutual games: points, mutual wins, goal difference (BFF 4.4.2)
            tb = pg.evaluate("""(() => { const F = __fb, D = F.D; const ids = [...new Set(F.played(D.matches).flatMap(m => [m.h, m.a]))].filter((x, i, a) => a.findIndex(y => F.teamName(y) === F.teamName(x)) === i).slice(0, 4);
              if (ids.length < 4) return null; const [A, B, C, X] = ids, b = F.played(D.matches)[0]; let id = -9200, d = 20200105;
              const M = (h, a, hs, as) => Object.assign({}, b, { id: --id, h, a, hs, as, per: [], ff: false, pl: true, d: d++ });
              const ms = [M(A, B, 2, 2), M(B, A, 1, 1), M(A, C, 1, 0), M(C, A, 10, 0), M(B, C, 3, 3), M(C, B, 0, 0), M(B, X, 3, 0), M(A, X, 1, 1), M(X, A, 2, 2), M(C, X, 0, 0), M(X, C, 1, 1)];
              return [F.officialSort(F.teamTable(ms, false), ms).slice(0, 3).map(r => r.name), [C, A, B].map(F.teamName)]; })()""")
            check("eindrangschikking: gewonnen onderlinge duels vóór onderling doelsaldo", tb is not None and tb[0] == tb[1], tb)
            check("schoten op doel enkel waar keepertegengoals kloppen", pg.evaluate("""__fb.played(__fb.D.matches).every(m => { const s = __fb.shotsOnGoal(m); if (!s) return true;
              return [0, 1].every(k => s.sog[1 - k] == null || s.ga[k] === (k ? m.hs : m.as) || s.ga[k] <= (k ? m.hs : m.as)); })"""))
            st_sum = pg.evaluate("""(() => { const rows = __fb.compTeams(__fb.filtered({ team: false })); let pp = 0, pk = 0, o1 = 0, o2 = 0, secsBad = 0;
              for (const r of rows) for (const g of r.gs) { if (g.ppOpp != null) { pp += g.ppG; pk += g.pkGA; o1 += g.ppOpp; o2 += g.pkOpp; } if (g.secs && g.secs[0] + g.secs[1] + g.secs[2] !== 3 * g.L) secsBad++; }
              return [pp, pk, o1, o2, secsBad]; })()""")
            check("special teams: PP-goals = PP-tegengoals en kansen kloppen over alle ploegen; tijd per toestand = speelduur", st_sum[0] == st_sum[1] and st_sum[2] == st_sum[3] and st_sum[4] == 0, st_sum)
            check("CSV: formule geneutraliseerd", pg.evaluate("__fb.csvSafe('=1+1')") == "'=1+1")
            text("straffen?s=2")
            pe = pg.evaluate("(() => { const ms = __fb.filtered(), S = __fb.penEvo(ms), PT = __fb.penTotals(ms); let n = 0, m = 0, cat = 0; for (const o of S.values()) { n += o.n; m += o.m; for (const v of o.cat.values()) cat += v; } return [n, m, cat, PT.n, PT.matches]; })()")
            check("strafcategorieën: zelfde totaal en basis als de andere tabbladen", pe[0] == pe[2] == pe[3] and pe[1] == pe[4], pe)
            check("strafcategorieën: soorten van voor en na 2022", pg.evaluate("[__fb.penCat('B5'), __fb.penCat('B2+2'), __fb.penCat('MP1', '301'), __fb.penCat('MP', '301'), __fb.penCat('MP', '302'), __fb.penCat('MP2', '302')].join()") == "major,major,tmp,tmp,mp,mp")
            rs = pg.evaluate("(() => { const R = __fb.refStats(__fb.filtered()).refs.filter(r => r.em); return [R.length, R.filter(r => Math.abs(r.diff - (r.pm - r.expm)) > 1e-9 || r.small !== (r.em < 20)).length]; })()")
            check("scheidsrechters: verschil = straffen/M - verwacht/M, 'klein' onder 20", rs[0] > 0 and rs[1] == 0, rs)
            # 3. sub-pages
            pg.goto(url + "methodologie.html")
            pg.wait_for_selector(".def")
            check("methodologie: definities getoond", pg.locator(".def").count() > 20)
            pg.goto(url + "werkpunten.html")
            pg.wait_for_timeout(800)
            check("versies: versie-informatie getoond", "Schemaversie" in pg.inner_text("body"))
            pg.goto(url + "privacy.html")
            pg.wait_for_timeout(800)
            check("privacy: disclaimer en instellingen", "Geen garantie" in pg.inner_text("body") and "JavaScript nodig" not in pg.inner_text("body"))
            b.close()
    finally:
        srv.shutdown()
        srv.server_close()
        t.doCleanups()
        t.tearDown()
    print(f"\n{sum(results)} / {len(results)} geslaagd")
    sys.exit(0 if all(results) else 1)


if __name__ == "__main__":
    main()
