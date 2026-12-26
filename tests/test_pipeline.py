"""Offline tests of the data pipeline with a fake federation API (synthetic data, fictitious names).

Run: python3 -m unittest discover -s tests -v
Note: test_migration_runs prints one line about a migration; that is expected.
"""
import contextlib
import copy
import datetime
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "scripts"))
import bff  # noqa: E402
import build_site  # noqa: E402
import check_data  # noqa: E402
import convert  # noqa: E402
import eindstand  # noqa: E402
import privacy  # noqa: E402
import teams  # noqa: E402
import update  # noqa: E402

TODAY = datetime.date(2026, 12, 21)


def player(pid, first, last, team, goal=0, assist=0, gk=0, saves=None, conceded=None, private=0):
    return {"id": pid, "firstname": first, "lastname": last, "teamid": team, "goal": goal, "assist": assist,
            "isgoalkeeper": gk, "saves": saves, "goal_conceed": conceded, "mvp": 0, "number": pid % 90,
            "iscaptain": 0, "isprivate": private, "sex": "Male", "photo": "x" * 5000}


def goal(pid, team, period="1st", t="00:05:00", assist=0, code=""):
    return {"type": "Goal", "playerid1": pid, "playerid2": assist, "teamid": team, "period": period, "time": t,
            "penality": "0", "code": code, "codeName": None, "goalkeeperid": 0,
            "player1firstname": "F%d" % pid, "player1lastname": "L%d" % pid, "player1isprivate": 0,
            "player2firstname": "F%d" % assist if assist else None, "player2lastname": "L%d" % assist if assist else None,
            "player2isprivate": 0}


class FakeApi:
    """Answers the same requests as the real API, from an in-memory world."""

    def __init__(self):
        self.calls = []
        self.down = False
        ref = lambda i, f, l: {"id": i, "firstname": f, "lastname": l, "contact": f"PLAYER{i}"}  # noqa: E731
        # referees: 90 is only a referee, 14 is a player with a private profile, 31 a youth player
        self.refs = {1001: [ref(90, "Rita", "Ref"), ref(91, "Old", "Whistle")], 2001: [ref(90, "Rita", "Ref"), ref(14, "Priv", "Speler")],
                     2002: [ref(90, "Rita", "Ref"), {"info": "", "id": -1, "firstname": None, "lastname": None, "contact": "N/A"}],
                     2101: [ref(31, "Kim", "Kind")]}
        # season 1 (old, legacy format), season 2 (current)
        self.seasons = [{"id": 1, "name": "Season 2011-2012", "iscurrent": False},
                        {"id": 2, "name": "Season 2026-2027", "iscurrent": True}]
        self.tournaments = {1: [{"id": 11, "season_id": 1, "name": "Adults Division 1 [M / 2011-2012]"}],
                            2: [{"id": 21, "season_id": 2, "name": "Adults D1"}, {"id": 22, "season_id": 2, "name": "U16 League"}]}
        self.rounds = {11: [{"id": 111, "tournament_id": 11, "name": "Adults D1"}],
                       21: [{"id": 211, "tournament_id": 21, "name": "Adults D1"}],
                       22: [{"id": 221, "tournament_id": 22, "name": "U16 East"}]}
        self.lists = {
            111: [self.match(1001, 11, 111, "2011-10-01", 100, 101, 2, 1, "Lions", "Tigers")],
            211: [self.match(2001, 21, 211, "2026-10-04", 200, 201, 3, 1, "Alpha", "Bravo"),
                  self.match(2002, 21, 211, "2026-12-13", 201, 200, 28, 2, "Bravo", "Alpha", ff_home=True),
                  self.match(2003, 21, 211, "2027-01-10", 200, 201, None, None, "Alpha", "Bravo", played=False)],
            221: [self.match(2101, 22, 221, "2026-11-15", 210, 211, 4, 0, "Alpha U16", "Charlie U16")],
        }
        # legacy report: scorer in playerid2, separate Assist events, no team ids
        self.events = {
            1001: [{"type": "Goal", "playerid1": 0, "playerid2": 1, "teamid": None, "period": "", "time": "00:00:00", "penality": "0",
                    "player2firstname": "Ã…sa", "player2lastname": "BÃ¶rjesson", "player2isprivate": 0},
                   {"type": "Assist", "playerid1": 2, "playerid2": 0, "teamid": 0, "period": "", "time": "00:00:00", "penality": "0",
                    "player1firstname": "Bert", "player1lastname": "Oud", "player1isprivate": 0},
                   {"type": "Goal", "playerid1": 0, "playerid2": 1, "teamid": None, "period": "", "time": "00:00:00", "penality": "0",
                    "player2firstname": "Ã…sa", "player2lastname": "BÃ¶rjesson", "player2isprivate": 0},
                   {"type": "Goal", "playerid1": 0, "playerid2": 3, "teamid": None, "period": "", "time": "00:00:00", "penality": "0",
                    "player2firstname": "Cor", "player2lastname": "Tegen", "player2isprivate": 0}],
            2001: [goal(10, 200, assist=11), goal(12, 201, "2nd", "00:03:00"), goal(10, 200, "3rd", "00:10:00", code="PP"),
                   {"type": "Goal", "playerid1": 11, "playerid2": 0, "teamid": 200, "period": "3rd", "time": "00:15:00",
                    "penality": "B2", "code": "PS", "player1firstname": "Bo", "player1lastname": "Assist", "player1isprivate": 0},
                   {"type": "Other", "playerid1": 12, "teamid": 201, "period": "2nd", "time": "00:08:00", "penality": "B2",
                    "code": "201", "codeName": "Hit", "player1firstname": "Cas", "player1lastname": "Bravo", "player1isprivate": 0}],
            2002: [goal(12, 201)] * 28 + [goal(10, 200)] * 2,
            2101: [goal(30, 210)] * 4,
        }
        self.lineups = {
            1001: [player(1, "Ã…sa", "BÃ¶rjesson", 0, assist=2), player(2, "Bert", "Oud", 0), player(3, "Cor", "Tegen", 0)],
            2001: [player(10, "Ann", "Alpha", 200, 2, 0), player(11, "Bo", "Assist", 200, 1, 1), player(13, "Gina", "Keeper", 200, gk=1, saves=20, conceded=1),
                   player(12, "Cas", "Bravo", 201, 1, 0), player(14, "Priv", "Speler", 201, private=1)],
            2002: [player(10, "Ann", "Alpha", 200, 2, 0), player(12, "Cas", "Bravo", 201, 28, 0)],
            2101: [player(30, "Jonas", "Junior", 210, 4, 0), player(31, "Kim", "Kind", 211)],
        }

    @staticmethod
    def match(mid, comp, rid, date, h, a, hs, as_, hn, an, played=True, ff_home=False):
        return {"id": mid, "competition_id": comp, "round_id": rid, "date": date, "time": "14:00:00",
                "team_home_id": h, "team_away_id": a, "team_home_name": hn, "team_away_name": an,
                "score_home": hs, "score_away": as_, "is_played": played, "is_canceled": False,
                "is_forfait_home": ff_home, "is_forfait_away": False, "is_forfait_both": False,
                "description": "League Day 1", "sporthall_id": 5, "club_home_id": 1, "club_away_id": 2,
                "designated_referee": "Club Alpha (Jan Peeters / Piet Janssens)",
                "score1H": hs or 0, "score2H": 0, "score3H": 0, "scoreXTH": 0, "scorepenH": 0,
                "score1A": as_ or 0, "score2A": 0, "score3A": 0, "scoreXTA": 0, "scorepenA": 0}

    def get(self, endpoint, body=None, method="POST"):
        if self.down:
            raise bff.ApiError("onbereikbaar")
        self.calls.append((endpoint, json.dumps(body, sort_keys=True)))
        body = body or {}
        if endpoint == "public_season_getall.php":
            return copy.deepcopy(self.seasons)
        if endpoint == "public_tournament_get.php":
            return copy.deepcopy(self.tournaments.get(body["seasonid"], []))
        if endpoint == "public_round_get.php":
            return copy.deepcopy(self.rounds.get(body["tournament_id"], []))
        if endpoint == "public_mt_matchs_getlist.php":
            return {"list_match": copy.deepcopy(self.lists.get(body["id"], []))}
        if endpoint == "public_clubs_getall.php":
            return [{"id": 1, "name": "Club Alpha", "email": "secret@example.org", "phone": "000"}]
        if endpoint == "public_halls_getinfo.php":
            return [{"id": body["hall"], "name": "Sporthal Test"}]
        if endpoint == "public_prizelist_get.php":
            pz = lambda t, k, o, tid: {"type_object": k, "id_object": o, "winning_object": "TOURNAMENT",  # noqa: E731
                                       "winning_id": tid, "title": t, "name": "naam uit prijzenlijst"}
            return [pz("CHAMPIONSHIP_WINNER", "TEAM", 200, 21), pz("CHAMPIONSHIP_RUNNERUP", "TEAM", 201, 21),
                    pz("BEST_SCORER", "PLAYER", 10, 21), pz("BEST_GOALIE", "PLAYER", 13, 21),
                    pz("BEST_SCORER", "PLAYER", 30, 22), pz("BEST_SCORER", "PLAYER", 999, 21),
                    pz("CHAMPIONSHIP_WINNER", "TEAM", 5000, 99), pz("CHAMPIONSHIP_3RD", "TEAM", 210, 21)]
        if endpoint == "public_mt_match_get.php":
            if body["command"] == "referee":
                return copy.deepcopy(self.refs.get(body["id"], []))
            src = self.events if body["command"] == "event" else self.lineups
            return copy.deepcopy(src.get(body["id"], []))
        raise AssertionError("onverwacht endpoint " + endpoint)


def quiet(fn, *a, **k):
    with contextlib.redirect_stdout(io.StringIO()):
        return fn(*a, **k)


def read(folder, name):
    with open(os.path.join(folder, name), encoding="utf-8") as f:
        return json.load(f)


class PipelineTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.cfg = os.path.join(self.tmp, "config")
        os.makedirs(self.cfg)
        shutil.copy(os.path.join(ROOT, "config", "instellingen.json"), self.cfg)
        self.api = FakeApi()
        self._orig = bff.get
        bff.get = self.api.get
        os.environ.pop("VERBORGEN_SPELERS", None)

    def tearDown(self):
        bff.get = self._orig
        os.environ.pop("VERBORGEN_SPELERS", None)
        shutil.rmtree(self.tmp)

    def build(self, folder, full):
        quiet(update.update, folder, full=full, today=TODAY)
        quiet(privacy.apply, folder, self.cfg)
        return check_data.check(folder, None, self.cfg)

    # ---------------------------------------------------------------- tests
    def test_referees_names_privacy_and_backfill(self):
        prev = os.path.join(self.tmp, "prev")
        self.assertEqual(self.build(prev, full=True)[0], [])
        s2, pl = read(prev, "s2.json"), read(prev, "players.json")
        self.assertEqual(sorted(s2["rf"]), [[2001, 90, 14], [2002, 90], [2101, 31]])
        self.assertEqual(pl["90"], ["Ref Rita", "R. R."], "scheidsrechter die geen speler is krijgt een naam")
        self.assertEqual(pl["14"][0], "P. S.", "speler met privéprofiel blijft initialen, ook als scheidsrechter")
        self.assertEqual(pl["31"][0], pl["31"][1], "mogelijk minderjarige scheidsrechter: initialen")
        self.assertNotIn("-1", pl, "plaatshouder 'geen scheidsrechter' (id -1) is geen persoon")
        # data published before v1.7.1 held that placeholder: the next run removes it
        d = read(prev, "s2.json"); d["rf"] = [x + [-1] if x[0] == 2002 else x for x in d["rf"]]
        with open(os.path.join(prev, "s2.json"), "w") as fh:
            json.dump(d, fh)
        pl["-1"] = ["Scheidsrechter -1", "Scheidsrechter -1"]
        with open(os.path.join(prev, "players.json"), "w") as fh:
            json.dump(pl, fh)
        quiet(update.update, prev, full=False, today=TODAY)
        self.assertIn([2002, 90], read(prev, "s2.json")["rf"])
        self.assertNotIn("-1", read(prev, "players.json"))
        # an older publication without referees gets them through normal updates, most recent first, in batches
        for f in ("s1.json", "s2.json"):
            d = read(prev, f); d.pop("rf", None)
            with open(os.path.join(prev, f), "w") as fh:
                json.dump(d, fh)
        self.api.calls.clear()
        os.environ["BFF_REF_BATCH"] = "1"
        try:
            quiet(update.update, prev, full=False, today=datetime.date(2027, 2, 1))
        finally:
            os.environ.pop("BFF_REF_BATCH")
        refcalls = [json.loads(b)["id"] for e, b in self.api.calls if e == "public_mt_match_get.php" and '"referee"' in b]
        self.assertEqual(len(refcalls), 1, "per run maximaal BFF_REF_BATCH oudere matchen")
        self.assertNotIn(1001, refcalls, "meest recente matchen eerst")
        quiet(update.update, prev, full=False, today=datetime.date(2027, 2, 1))
        self.assertEqual(sorted(read(prev, "s2.json")["rf"]), [[2001, 90, 14], [2002, 90], [2101, 31]], "na twee runs volledig")
        asked = [json.loads(b)["id"] for e, b in self.api.calls if e == "public_mt_match_get.php" and '"referee"' in b]
        self.assertNotIn(1001, asked, "seizoenen vóór 2013-14 hebben geen scheidsrechters: niet gevraagd")
        self.assertEqual(read(prev, "s1.json").get("rf", []), [])
        # a removal also applies to referees
        os.environ["VERBORGEN_SPELERS"] = "90"
        try:
            quiet(privacy.apply, prev, self.cfg)
            errors, _ = check_data.check(prev, None, self.cfg)
        finally:
            os.environ.pop("VERBORGEN_SPELERS")
        self.assertEqual(errors, [])
        self.assertNotIn(90, [i for f in ("s1.json", "s2.json") for x in read(prev, f).get("rf", []) for i in x[1:]])
        self.assertNotIn("Rita", json.dumps(read(prev, "players.json")))

    def test_removed_person_nowhere_in_published_files(self):
        # 11 = assist giver and lineup player, 90 = referee, 10 = best scorer (prize list)
        d = self.published("rm", hidden="11,90,10")
        self.assertEqual(check_data.check(d, None, self.cfg)[0], [])
        meta, pl = read(d, "meta.json"), read(d, "players.json")
        eindstand.apply(meta, read(d, "matches.json"), quiet(eindstand.fetch, bff), pl, {11: -1, 90: -2, 10: -3})
        with open(os.path.join(d, "meta.json"), "w") as fh:
            json.dump(meta, fh)
        blob = ""
        for n in os.listdir(d):
            if n.endswith(".json"):
                with open(os.path.join(d, n), encoding="utf-8") as fh:
                    blob += fh.read()
        for name in ("Assist Bo", "Ref Rita", "Alpha Ann"):  # names of the removed people, in no published file
            self.assertNotIn(name, blob)
        for k in ("11", "90", "10"):
            self.assertNotIn(k, pl, "geen spelersrecord")
        for n in os.listdir(d):
            if re.match(r"s\d+\.json$", n):
                sd = read(d, n)
                ids = {x for e in sd["ev"] for x in (e[5], e[6], e[7])} | {l[2] for l in sd["lu"]} | {i for x in sd.get("rf", []) for i in x[1:]}
                self.assertFalse(ids & {11, 90, 10}, n)
        self.assertFalse([x for x in meta.get("prijzen", []) if x[2] in (11, 90, 10)], "geen prijs op naam van een verwijderde persoon")
        # assists of the removed player still count for the scorer, under the pseudonym
        self.assertTrue(any(e[6] < 0 for n in os.listdir(d) if re.match(r"s\d+\.json$", n) for e in read(d, n)["ev"] if e[1] == "G"))

    def test_same_initials_numbered_and_stable(self):
        d = os.path.join(self.tmp, "d")
        self.build(d, full=True)
        pl = read(d, "players.json")
        # three people shown as "X. Y.": numbered, stable between runs, lone initials stay plain
        for k in ("701", "702", "703"):
            pl[k] = ["X. Y.", "X. Y."]
        pl["704"] = ["Q. Z.", "Q. Z."]
        with open(os.path.join(d, "players.json"), "w") as fh:
            json.dump(pl, fh)
        quiet(privacy.apply, d, self.cfg)
        pl = read(d, "players.json")
        self.assertEqual([pl[k][0] for k in ("701", "702", "703")], ["X. Y. (1)", "X. Y. (2)", "X. Y. (3)"])
        self.assertEqual(pl["704"][0], "Q. Z.")
        del pl["702"]  # one of them leaves: the others keep their number
        with open(os.path.join(d, "players.json"), "w") as fh:
            json.dump(pl, fh)
        quiet(privacy.apply, d, self.cfg)
        pl = read(d, "players.json")
        self.assertEqual((pl["701"][0], pl["703"][0]), ("X. Y. (1)", "X. Y. (3)"))
        self.assertNotIn("701", pl["701"][0])

    def test_official_prizes(self):
        d = os.path.join(self.tmp, "d")
        self.build(d, full=True)
        meta, ms, pl = read(d, "meta.json"), read(d, "matches.json"), read(d, "players.json")
        n, moved = eindstand.apply(meta, ms, quiet(eindstand.fetch, bff), pl)
        self.assertEqual(meta["prijzen"], [[21, "1", 200], [21, "2", 201], [21, "S", 10], [21, "G", 13], [22, "S", 30]],
                         "enkel bekende reeksen, ploegen die in die reeks speelden en spelers; namen nooit uit de prijzenlijst")
        self.assertNotIn("naam uit prijzenlijst", json.dumps(meta))
        self.assertEqual(pl["30"][0], pl["30"][1], "jeugdige prijswinnaar: initialen via het register")
        # removed player: the award points to the pseudonym; API down: the stored list stays
        eindstand.apply(meta, ms, quiet(eindstand.fetch, bff), pl, {10: -1})
        self.assertNotIn([21, "S", 10], meta["prijzen"])
        self.api.down = True
        before = list(meta["prijzen"])
        self.assertIsNone(quiet(eindstand.fetch, bff))
        eindstand.apply(meta, ms, None, pl)
        self.assertEqual(meta["prijzen"], before)
        # a "play-off" round without the champion is promotion/relegation
        meta["rounds"][0]["fase"] = "playoffs"
        meta["prijzen"].append([meta["rounds"][0]["tid"], "1", 201])
        meta["teams"]["201"] = ["Elders", "Elders"]
        _, moved = eindstand.apply(meta, ms, None, pl)
        self.assertEqual((moved, meta["rounds"][0]["fase"]), (1, "promdeg"))

    def test_full_build_and_conversion(self):
        d = os.path.join(self.tmp, "d")
        errors, _ = self.build(d, full=True)
        self.assertEqual(errors, [])
        players = read(d, "players.json")
        self.assertEqual(players["1"][0], "Börjesson Åsa", "dubbel gecodeerde naam hersteld")
        self.assertEqual(players["14"][0], "P. S.", "privéspeler enkel initialen")
        self.assertTrue(all(len(v) == 2 for v in players.values()), "enkel [naam, initialen]")
        s1 = read(d, "s1.json")
        goals = [e for e in s1["ev"] if e[1] == "G"]
        self.assertEqual(sorted(e[5] for e in goals), [1, 1, 3], "oud formaat: schutter uit playerid2")
        self.assertTrue(any(e[1] == "A" and e[5] == 2 for e in s1["ev"]), "oude assist apart bewaard")
        lu = {x[2]: x for x in s1["lu"]}
        self.assertEqual(lu[1][4], 2, "oude opstelling: goals uit het assist-veld")
        s2 = read(d, "s2.json")
        ps = [e for e in s2["ev"] if e[0] == 2001 and e[9] == "PS"]
        self.assertEqual(ps[0][1], "G", "strafslaggoal is een goal, geen straf")
        ms = {m[0]: m for m in read(d, "matches.json")}
        self.assertEqual(ms[2002][12], 1, "forfaitvlag thuisploeg bewaard")
        self.assertEqual((ms[2002][8], ms[2002][9]), (28, 2))
        self.assertNotIn("photo", json.dumps(read(d, "players.json")))
        meta = read(d, "meta.json")
        self.assertEqual(meta["clubs"], {"1": "Club Alpha"}, "enkel id en naam van clubs")
        self.assertEqual(meta["team_club"]["200"], 1)
        self.assertEqual(ms[2001][15], "Club Alpha", "enkel de aangeduide club, nooit namen van scheidsrechters")
        self.assertNotIn("Peeters", json.dumps(ms))

    def test_youth_initials(self):
        d = os.path.join(self.tmp, "d")
        self.build(d, full=True)
        players = read(d, "players.json")
        self.assertEqual(players["30"], ["J. J.", "J. J."], "jeugdspeler enkel initialen")
        self.assertEqual(players["10"][0], "Alpha Ann", "volwassene met naam")
        self.assertNotIn("Junior", json.dumps(players))

    def test_youth_full_name_in_no_published_file(self):
        # every published data file, not only players.json: lineups, referees, werkpunten, site meta, manifest
        d = os.path.join(self.tmp, "d")
        self.build(d, full=True)
        hits = []
        for root, _, files in os.walk(d):
            for fn in files:
                with open(os.path.join(root, fn), encoding="utf-8", errors="replace") as f:
                    if "Junior" in f.read():
                        hits.append(fn)
        self.assertEqual(hits, [], "volledige naam van een jeugdspeler in gepubliceerde bestanden")

    def test_youth_rule_senior_and_youth(self):
        """Who plays youth and senior in the same season may still be a minor."""
        self.api.lineups[2101].append(player(12, "Cas", "Bravo", 211))   # 12 also plays D1
        d = os.path.join(self.tmp, "d")
        errors, _ = self.build(d, full=True)
        self.assertEqual(errors, [])
        self.assertEqual(read(d, "players.json")["12"][0], "C. B.")

    def test_youth_rule_window(self):
        """A U-k appearance in season y counts while (current - y) + k < 22."""
        meta = {"series": [{"id": 1, "norm": "U19"}, {"id": 2, "norm": "U10"}, {"id": 3, "norm": "Adults D1"}],
                "seasons": [{"id": 1, "y": 2020}, {"id": 2, "y": 2023}, {"id": 3, "y": 2026, "cur": True}]}
        matches = [[1, 2, 1], [2, 1, 1], [3, 1, 2], [4, 3, 3], [5, 3, 1]]
        sd = {"ev": [], "lu": [[1, 0, 101], [2, 0, 102], [3, 0, 103], [4, 0, 104], [5, 0, 105]]}
        minors = privacy.possibly_minor_players(meta, matches, [sd])
        # 101: U19 in 2023 -> 3 + 19 = 22 -> no; 102: U19 in 2020 -> no; 103: U10 in 2020 -> 6 + 10 = 16 -> yes
        # 104: seniors only -> no; 105: U19 now -> 19 -> yes
        self.assertEqual(minors, {103, 105})

    def test_removal_everywhere(self):
        os.environ["VERBORGEN_SPELERS"] = "10, 12"
        d = os.path.join(self.tmp, "d")
        errors, _ = self.build(d, full=True)
        self.assertEqual(errors, [])
        blob = ""
        for n in os.listdir(d):
            with open(os.path.join(d, n), encoding="utf-8") as f:
                blob += f.read()
        self.assertNotIn("Alpha Ann", blob)
        self.assertNotIn("Bravo Cas", blob)
        for n in os.listdir(d):
            if n.startswith("s"):
                sd = read(d, n)
                ids = {e[i] for e in sd["ev"] for i in (5, 6, 7)} | {x[2] for x in sd["lu"]}
                self.assertFalse(ids & {10, 12}, "verborgen nummer komt nergens meer voor")
        players = read(d, "players.json")
        self.assertEqual(players["-1"][0], "Verborgen speler")
        self.assertNotIn("10", players)
        # the anonymous goals still count for the team
        s2 = read(d, "s2.json")
        self.assertEqual(sum(1 for e in s2["ev"] if e[0] == 2001 and e[1] == "G" and e[4] == 200), 3)

    def test_incremental_update(self):
        prev = os.path.join(self.tmp, "prev")
        self.build(prev, full=True)
        # new situation at the federation: match 2003 played, old match 2001 corrected (outside 10 days)
        self.api.lists[211][2].update(is_played=True, score_home=1, score_away=0, score1H=1)
        self.api.events[2003] = [goal(10, 200)]
        self.api.lineups[2003] = [player(10, "Ann", "Alpha", 200, 1, 0)]
        self.api.calls.clear()
        new = os.path.join(self.tmp, "new")
        shutil.copytree(prev, new)
        errors, _ = (quiet(update.update, new, full=False, today=datetime.date(2027, 1, 11)),
                     quiet(privacy.apply, new, self.cfg), check_data.check(new, prev, self.cfg))[2]
        self.assertEqual(errors, [])
        report_calls = [b for e, b in self.api.calls if e == "public_mt_match_get.php"]
        fetched = {json.loads(b)["id"] for b in report_calls}
        self.assertEqual(fetched, {2003}, "enkel het nieuwe verslag wordt opgehaald")
        self.assertFalse(any(e == "public_tournament_get.php" and '"seasonid": 1' in b for e, b in self.api.calls),
                         "oude seizoenen worden niet opnieuw opgevraagd")
        ms = {m[0]: m for m in read(new, "matches.json")}
        self.assertEqual((ms[2003][8], ms[2003][9], ms[2003][10]), (1, 0, 1))
        self.assertEqual(read(new, "s1.json"), read(prev, "s1.json"), "oud seizoen onaangeroerd")

    def test_recent_reports_refetched(self):
        prev = os.path.join(self.tmp, "prev")
        self.build(prev, full=True)
        self.api.calls.clear()
        new = os.path.join(self.tmp, "new")
        shutil.copytree(prev, new)
        quiet(update.update, new, full=False, today=TODAY)
        fetched = {json.loads(b)["id"] for e, b in self.api.calls if e == "public_mt_match_get.php"}
        self.assertEqual(fetched, {2002}, "match van 13/12 (< 10 dagen) wordt opnieuw gelezen voor correcties")

    def test_check_blocks_big_drop(self):
        prev = os.path.join(self.tmp, "prev")
        self.build(prev, full=True)
        new = os.path.join(self.tmp, "new")
        shutil.copytree(prev, new)
        ms = read(new, "matches.json")
        with open(os.path.join(new, "matches.json"), "w") as f:
            json.dump(ms[:2], f)
        errors, _ = check_data.check(new, prev, self.cfg)
        self.assertTrue(any("gedaald" in e for e in errors))

    def test_check_blocks_privacy_leak(self):
        d = os.path.join(self.tmp, "d")
        self.build(d, full=True)
        os.environ["VERBORGEN_SPELERS"] = "10"   # list changed but privacy pass not run
        errors, _ = check_data.check(d, None, self.cfg)
        self.assertTrue(any("verborgen speler" in e for e in errors))
        players = read(d, "players.json")
        players["30"] = ["Junior Jonas", "J. J."]
        with open(os.path.join(d, "players.json"), "w") as f:
            json.dump(players, f)
        os.environ.pop("VERBORGEN_SPELERS")
        errors, _ = check_data.check(d, None, self.cfg)
        self.assertTrue(any("minderjarige" in e for e in errors))

    def test_api_down_changes_nothing(self):
        prev = os.path.join(self.tmp, "prev")
        self.build(prev, full=True)
        before = {n: read(prev, n) for n in os.listdir(prev)}
        self.api.down = True
        with self.assertRaises(bff.ApiError):
            quiet(update.update, prev, full=False, today=TODAY)
        self.assertEqual({n: read(prev, n) for n in os.listdir(prev)}, before)

    def test_zero_in_removal_list_is_ignored(self):
        os.environ["VERBORGEN_SPELERS"] = "0"
        d = os.path.join(self.tmp, "d")
        errors, _ = self.build(d, full=True)
        self.assertEqual(errors, [])
        s2 = read(d, "s2.json")
        self.assertFalse(any(e[i] == -1 for e in s2["ev"] for i in (5, 6, 7)))

    def test_bad_removal_list(self):
        os.environ["VERBORGEN_SPELERS"] = "10,abc"
        with self.assertRaises(SystemExit):
            privacy.load_config(self.cfg)
        os.environ["VERBORGEN_SPELERS"] = "10,10"
        with self.assertRaises(SystemExit):
            privacy.load_config(self.cfg)

    def published(self, name="pub", hidden=""):
        """A folder that looks like the data of a publication (with manifest)."""
        d = os.path.join(self.tmp, name)
        if hidden:
            os.environ["VERBORGEN_SPELERS"] = hidden
        self.build(d, full=True)
        build_site.write_manifest(d, "2026-12-20T06:17:00+01:00")
        return d

    def run_build(self, prev, out, **env):
        e = dict(os.environ, BFF_BASE="http://127.0.0.1:9/", BFF_MIN_INTERVAL="0", BFF_BACKOFF="0", BFS_BACKOFF="0", **env)
        return subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "build_site.py"), "--prev-dir", prev,
                               "--out", out, "--config", self.cfg], env=e, capture_output=True, text=True, timeout=120)

    def test_build_site_failure_keeps_output(self):
        """With the API down: exit code 1, output folder untouched, no names in the logs."""
        prev = self.published()
        out = os.path.join(self.tmp, "_site")
        os.makedirs(out)
        open(os.path.join(out, "marker"), "w").close()
        r = self.run_build(prev, out)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("::error::", r.stdout)
        self.assertTrue(os.path.exists(os.path.join(out, "marker")), "uitvoer onaangeroerd bij fout")
        self.assertNotIn("Alpha Ann", r.stdout + r.stderr, "geen namen in de logs")

    def test_manifest_integrity(self):
        prev = self.published()
        with open(os.path.join(prev, "players.json"), "a") as f:
            f.write(" ")   # one byte changed
        r = self.run_build(prev, os.path.join(self.tmp, "_site"))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("controlegetal", r.stdout)

    def test_manifest_incomplete(self):
        prev = self.published()
        man = read(prev, "manifest.json")
        del man["files"]["s2.json"]
        with open(os.path.join(prev, "manifest.json"), "w") as f:
            json.dump(man, f)
        r = self.run_build(prev, os.path.join(self.tmp, "_site"))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("onvolledig", r.stdout)

    def test_schema_newer_than_code(self):
        prev = self.published()
        man = read(prev, "manifest.json")
        man["schema"] = build_site.SCHEMA + 1
        with open(os.path.join(prev, "manifest.json"), "w") as f:
            json.dump(man, f)
        r = self.run_build(prev, os.path.join(self.tmp, "_site"))
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("schemaversie", r.stdout)

    def test_migration_runs(self):
        calls = []
        build_site.MIGRATIONS[0] = lambda folder: calls.append(folder)
        try:
            build_site.migrate(self.tmp, 0)
        finally:
            del build_site.MIGRATIONS[0]
        self.assertEqual(calls, [self.tmp])
        with self.assertRaises(SystemExit):
            build_site.migrate(self.tmp, -5)   # no migration path

    def test_removed_players_cannot_return(self):
        prev = self.published(hidden="10")
        new = os.path.join(self.tmp, "new")
        shutil.copytree(prev, new)
        os.environ["VERBORGEN_SPELERS"] = ""          # secret accidentally emptied
        quiet(update.update, new, full=False, today=TODAY)
        quiet(privacy.apply, new, self.cfg)
        errors, _ = check_data.check(new, prev, self.cfg)
        self.assertTrue(any("zouden terugkomen" in e for e in errors))
        # with the list intact, the incremental update keeps the player hidden
        os.environ["VERBORGEN_SPELERS"] = "10"
        shutil.rmtree(new); shutil.copytree(prev, new)
        quiet(update.update, new, full=False, today=TODAY)   # re-reads match 2002 with the real id 10
        quiet(privacy.apply, new, self.cfg)
        errors, _ = check_data.check(new, prev, self.cfg)
        self.assertEqual(errors, [])
        self.assertNotIn('"10"', json.dumps(list(read(new, "players.json"))))

    def test_rebuild_old_season(self):
        prev = os.path.join(self.tmp, "prev")
        self.build(prev, full=True)
        self.api.events[1001].append({"type": "Goal", "playerid1": 0, "playerid2": 3, "teamid": None, "period": "",
                                      "time": "00:00:00", "penality": "0", "player2firstname": "Cor", "player2lastname": "Tegen"})
        self.api.calls.clear()
        quiet(update.update, prev, full=False, today=TODAY, rebuild=["2011-12"])
        fetched = {json.loads(b)["id"] for e, b in self.api.calls if e == "public_mt_match_get.php"}
        self.assertIn(1001, fetched)
        self.assertEqual(sum(1 for e in read(prev, "s1.json")["ev"] if e[1] == "G"), 4)
        with self.assertRaises(SystemExit):
            quiet(update.update, prev, full=False, today=TODAY, rebuild=["1999-00"])

    def test_published_files_allowlist(self):
        prev = self.published()
        out = os.path.join(self.tmp, "_site")
        argv = sys.argv
        try:  # build in-process, with the fake API
            sys.argv = ["build_site.py", "--prev-dir", prev, "--out", out, "--config", self.cfg]
            quiet(build_site.main)
        finally:
            sys.argv = argv
        top = sorted(os.listdir(out))
        self.assertEqual(top, sorted(build_site.SITE_FILES | {"data"}))
        for n in os.listdir(os.path.join(out, "data")):
            self.assertRegex(n, build_site.DATA_FILE)
        man = read(os.path.join(out, "data"), "manifest.json")
        self.assertEqual(man["schema"], build_site.SCHEMA)

    def test_publish_without_data_update(self):
        """A push publishes new code with the published data: not one request, same data, same update time."""
        prev = self.published()
        out = os.path.join(self.tmp, "_site")
        def refuse(*a, **k):
            raise AssertionError("verzoek naar de federatie in een publicatie zonder data-update")
        bff.get = refuse
        argv = sys.argv
        try:
            sys.argv = ["build_site.py", "--prev-dir", prev, "--out", out, "--config", self.cfg, "--zonder-update"]
            quiet(build_site.main)
        finally:
            sys.argv = argv
            bff.OFFLINE[0] = False
        d = os.path.join(out, "data")
        self.assertEqual(read(d, "meta.json").get("built"), "2026-12-20T06:17:00+01:00")  # time of the last data update
        for n in os.listdir(prev):
            if n == "matches.json" or re.match(r"s\d+\.json$", n):
                self.assertEqual(read(d, n), read(prev, n), n)
        with self.assertRaises(SystemExit):  # never together with fetching
            sys.argv = ["build_site.py", "--prev-dir", prev, "--out", out, "--config", self.cfg, "--zonder-update", "--full"]
            try:
                quiet(build_site.main)
            finally:
                sys.argv = argv
                bff.OFFLINE[0] = False

    def test_offline_guard_blocks_requests(self):
        bff.OFFLINE[0] = True
        try:
            with self.assertRaises(bff.ApiError):
                self._orig("public_season_getall.php", {"x": "geen-cache"})
        finally:
            bff.OFFLINE[0] = False

class ApiClientTest(unittest.TestCase):
    """bff.get against a local HTTP server: backoff on temporary errors, immediate stop on refusal."""

    def serve(self, codes):
        import http.server
        import threading
        hits = []

        class H(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                code = codes[min(len(hits), len(codes) - 1)]
                hits.append(code)
                self.send_response(code)
                self.end_headers()
                if code == 200:
                    self.wfile.write(b'[{"ok": 1}]')

            def log_message(self, *a):
                pass
        srv = http.server.HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)  # cleanups run last-in-first-out: stop serving, then close the socket
        self.addCleanup(srv.shutdown)
        return f"http://127.0.0.1:{srv.server_port}/", hits

    def setUp(self):
        self.saved = (bff.BASE, bff.MIN_INTERVAL, bff.CACHE)
        bff.MIN_INTERVAL = 0
        bff._interval[0] = 0
        bff._fails[0] = 0
        bff.CACHE = tempfile.mkdtemp()
        bff._stopped[0] = False
        os.environ["BFF_BACKOFF"] = "0"

    def tearDown(self):
        bff.BASE, bff.MIN_INTERVAL, bff.CACHE = self.saved
        bff._stopped[0] = False
        os.environ.pop("BFF_BACKOFF", None)

    def test_stops_after_failures_in_a_row(self):
        bff.BASE, hits = self.serve([500] * 20)
        with self.assertRaises(bff.ApiError):
            bff.get("x.php", {"id": 1, "command": "event"})
        with self.assertRaisesRegex(bff.ApiError, "na elkaar"):
            bff.get("x.php", {"id": 2, "command": "event"})
        self.assertEqual(len(hits), bff.MAX_FAILS_IN_ROW, "na 8 mislukte verzoeken op rij geen enkel verzoek meer")
        with self.assertRaises(bff.ApiError):
            bff.get("x.php", {"id": 3, "command": "event"})
        self.assertEqual(len(hits), bff.MAX_FAILS_IN_ROW)
        self.assertIn("verzoeken", bff.report())
        self.assertIn("contact:", bff.USER_AGENT)

    def test_retry_then_success(self):
        bff.BASE, hits = self.serve([503, 502, 200])
        self.assertEqual(bff.get("x.php", {"id": 1, "command": "event"}), [{"ok": 1}])
        self.assertEqual(hits, [503, 502, 200])

    def test_stop_on_rate_limit(self):
        bff.BASE, hits = self.serve([429])
        with self.assertRaises(bff.ApiError) as cm:
            bff.get("x.php", {"id": 1, "command": "event"})
        self.assertIn("429", str(cm.exception))
        self.assertEqual(hits, [429], "geen herhaling bij rate limiting")
        with self.assertRaises(bff.ApiError):   # and every later request stops too
            bff.get("x.php", {"id": 2, "command": "event"})
        self.assertEqual(len(hits), 1)

    def test_give_up_after_attempts(self):
        bff.BASE, hits = self.serve([500])
        with self.assertRaises(bff.ApiError):
            bff.get("x.php", {"id": 1, "command": "event"})
        self.assertEqual(len(hits), bff.ATTEMPTS)


class TeamNamesTest(unittest.TestCase):
    def setUp(self):
        self.cfg = tempfile.mkdtemp()
        self.meta = {"seasons": [{"id": 1, "y": 2021}, {"id": 2, "y": 2022}, {"id": 3, "y": 2023}],
                     "teams": {"1": ["FBC Stimulo Denderleeuw - Spartans"], "2": ["FBC Stimulo Denderleeuw Spartans"],
                               "3": ["Panthers Hannut A"], "4": ["Les Panthers de Hannut B"], "5": ["Les Panthers de Hannut"],
                               "6": ["Club X"], "7": ["Club X A"], "8": ["Andere"]}}
        # matches: [id, season, tournament, round, date, time, home, away]
        self.matches = [[1, 1, 10, 0, "", "", 1, 8], [2, 2, 20, 0, "", "", 2, 8], [3, 1, 10, 0, "", "", 3, 4],
                        [4, 3, 30, 0, "", "", 5, 4], [5, 2, 20, 0, "", "", 6, 7]]

    def tearDown(self):
        shutil.rmtree(self.cfg)

    def test_variants_merged_teams_of_one_club_kept_apart(self):
        teams.unify(self.meta, self.matches, self.cfg)
        t = {k: v[0] for k, v in self.meta["teams"].items()}
        self.assertEqual(t["1"], "FBC Stimulo Denderleeuw Spartans", "spellingvariant samengebracht")
        self.assertEqual(t["3"], "Les Panthers de Hannut", "oude naam met A -> huidige naam")
        self.assertEqual(t["4"], "Les Panthers de Hannut B", "B-ploeg blijft apart")
        self.assertEqual((t["6"], t["7"]), ("Club X", "Club X A"), "A en hoofdploeg in dezelfde competitie blijven apart")
        self.assertEqual(self.meta["teams"]["1"][1], "FBC Stimulo Denderleeuw - Spartans", "originele naam bewaard")
        before = json.dumps(self.meta)
        teams.unify(self.meta, self.matches, self.cfg)
        self.assertEqual(json.dumps(self.meta), before, "idempotent")

    def test_manual_overrides(self):
        with open(os.path.join(self.cfg, "ploegnamen.json"), "w") as f:
            json.dump({"samenvoegen": {"Andere": "Nieuwe naam"}, "apart_houden": ["FBC Stimulo Denderleeuw - Spartans"]}, f)
        teams.unify(self.meta, self.matches, self.cfg)
        t = {k: v[0] for k, v in self.meta["teams"].items()}
        self.assertEqual(t["8"], "Nieuwe naam")
        self.assertEqual(t["1"], "FBC Stimulo Denderleeuw - Spartans")


class ConvertTest(unittest.TestCase):
    def test_clean(self):
        self.assertEqual(convert.clean("Å\xa0imÄ\x8dÃ\xadk  Martin "), "Šimčík Martin")
        self.assertEqual(convert.clean("  Gewone   naam "), "Gewone naam")




class MissedShotTest(unittest.TestCase):
    def test_missed_penalty_shot_is_no_penalty(self):
        import convert
        ev = [{"type": "Other", "code": "MPS", "codeName": "Missed Penalty Shot", "penality": "MP", "playerid1": 5,
               "teamid": 1, "period": "1st", "time": "00:10:00"},
              {"type": "Penalty", "code": "302", "penality": "MP", "playerid1": 6, "teamid": 1, "period": "1st", "time": "00:11:00"}]
        out, _ = convert.convert_events(1, ev, {}, lambda *a: None)
        self.assertEqual([(r[1], r[8]) for r in out], [("M", ""), ("P", "MP")])


class RunningTimeTest(unittest.TestCase):
    def test_running_match_time_converted(self):
        import convert
        ev = [{"type": "Goal", "playerid1": 1, "teamid": 1, "period": "1st", "time": "00:05:00"},
              {"type": "Goal", "playerid1": 1, "teamid": 1, "period": "2nd", "time": "00:31:45"},
              {"type": "Goal", "playerid1": 1, "teamid": 1, "period": "3rd", "time": "00:59:59"}]
        out, _ = convert.convert_events(1, ev, {}, lambda *a: None)
        self.assertEqual([r[3] for r in out], [300, 705, 1199])


class DoubleEntryTest(unittest.TestCase):
    def test_forfeit_copy_dropped(self):
        import update
        a = [1, 21, 1, 7, "20181118", "13:00", 10, 11, 8, 0, 1, [], 1, 3, 0, ""]
        b = [2, 21, 1, 7, "20181118", "13:00", 10, 11, 8, 0, 1, [], 0, 3, 0, ""]
        c = [3, 21, 1, 7, "20181125", "13:00", 10, 11, 8, 0, 1, [], 0, 3, 0, ""]
        self.assertEqual([r[0] for r in quiet(update.drop_double_entries, [a, b, c])], [2, 3])


class RefClubTest(unittest.TestCase):
    def test_labels(self):
        import refclub
        clubs = {"1": "FBC Stimulo Denderleeuw", "2": "Les Panthers de Hannut", "3": "FC Kraainem Tigers"}
        teams = {"10": ["Stimulo Denderleeuw"], "20": ["Panthers Hannut"], "30": ["Union Tigers Hannut"]}
        tc = {"10": 1, "20": 2, "30": 3}
        L = lambda r: refclub.label(r, clubs, teams, tc)  # noqa: E731
        self.assertEqual(L("FBC Stimulo"), "FBC Stimulo Denderleeuw")
        self.assertEqual(L("RDG (Jan Peeters / Piet Janssens)"), "RDG")
        self.assertEqual(L("Stimulo (Jan Peeters"), "FBC Stimulo Denderleeuw")
        self.assertEqual(L("FC Hannut"), "Les Panthers de Hannut")
        self.assertEqual(L("Jan Peeters and Piet Janssens"), "")
        self.assertEqual(L("TBD"), "")
        self.assertEqual(L("RDG / Panthers Hannut"), "RDG + Les Panthers de Hannut")


class WerkpuntenTest(unittest.TestCase):
    def test_github_fields_and_fallback(self):
        import io
        import urllib.error
        from unittest import mock
        import werkpunten
        issues = [
            {"number": 1, "title": "Codes 2010", "state": "open", "labels": [{"name": "werkpunt"}, {"name": "spelregels"}],
             "body": "### Soort\n\nInput nodig\n\n### Beschrijving\n\nmail me: jan@example.org", "user": {"login": "jan"},
             "created_at": "2026-12-01T10:00:00Z", "closed_at": None},
            {"number": 2, "title": "Klaar", "state": "closed", "state_reason": "completed", "labels": [], "body": "",
             "created_at": "2026-12-02T10:00:00Z", "closed_at": "2026-12-05T10:00:00Z"},
            {"number": 3, "title": "Spam", "state": "open", "labels": [{"name": "verborgen"}], "body": ""},
            {"number": 4, "title": "PR", "state": "open", "pull_request": {}, "labels": [], "body": ""},
        ]
        class R(io.BytesIO):
            def __enter__(self): return self
            def __exit__(self, *a): return False
        with tempfile.TemporaryDirectory() as d, mock.patch("urllib.request.urlopen", return_value=R(json.dumps(issues).encode())):
            quiet(werkpunten.build, d, d, repo="org/repo", token="t")
            doc = read(d, "werkpunten.json")
        self.assertEqual(doc["bron"], "github")
        self.assertEqual([p["nr"] for p in doc["punten"]], [1, 2], "verborgen issues en pull requests vallen weg")
        self.assertEqual(doc["punten"][0]["soort"], "Input nodig")
        self.assertEqual(doc["punten"][0]["labels"], ["spelregels"])
        self.assertEqual(doc["punten"][1]["status"], "afgewerkt")
        self.assertNotIn("jan", json.dumps(doc), "geen tekst of auteur van issues gepubliceerd")
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "werkpunten.json"), "w") as f:
                json.dump({"bron": "github", "punten": [{"nr": 9}]}, f)
            with mock.patch("urllib.request.urlopen", side_effect=urllib.error.URLError("down")):
                quiet(werkpunten.build, d, d, repo="org/repo", token="t")
            self.assertEqual(read(d, "werkpunten.json")["punten"], [{"nr": 9}], "GitHub onbereikbaar: vorige lijst blijft")


if __name__ == "__main__":
    unittest.main()
