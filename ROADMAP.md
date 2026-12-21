# Roadmap Belgian Floorball Stats

**v1.2.1 tot en met v1.7.0 zijn uitgevoerd (21/12/2026)**; open blijven meertaligheid, Elo, exports/PWA en enkele kleinere analyses (zie `config/startpunten.json`): zie `site/versies.json`. Belangrijkste correctie op deze roadmap: de federatie geeft wél de
scheidsrechters per match (`command: "referee"`, sinds 2002-03); v1.4.0 is dus volledig haalbaar.

Stand op 21/12/2026, na de externe review van versie 1.2.0. De werkpunten zelf staan in
`config/startpunten.json` en worden met de workflow *Startpunten aanmaken* GitHub Issues, met een
label per release (`v1.2.1`, `v1.3.0`, …) en per categorie.

## 1. Al in orde (nagekeken)

| Punt uit de review | Stand |
|---|---|
| Minimale workflowrechten, vastgepinde Actions, concurrency, artifact-retentie 1 dag | Aanwezig. |
| API-snelheid (2,5 verzoeken/s, 1,5/s bij volledige opbouw), stop bij 401/403/429 | Aanwezig, niet verhoogd. |
| Tijdelijk probleem met API of Pages leidt nooit tot een volledige opbouw | Aanwezig en getest: enkel een 404 van de vorige site vraagt om een manuele volledige opbouw. |
| Oude verslagen opnieuw ophalen per seizoen | Aanwezig: *Run workflow* → veld `seizoenen`. |
| KEEPALIVE standaard uit | Aanwezig (`vars.KEEPALIVE` moet `aan` zijn). Werking pas na 60 dagen te bevestigen. |
| Dependabot getest vóór samenvoegen | Dependabot opent een pull request; de workflow *Tests* draait daarop. Samenvoegen blijft manueel. |
| Geen persoonsgegevens in publieke issues | Formulier waarschuwt, label `verborgen`, de site toont enkel titel/soort/status. |
| Filters bewaard bij wisselen van tabblad en herladen | Aanwezig (lokaal in de browser). Delen via URL ontbreekt nog. |
| Melding wanneer een tabblad een filter negeert (Clubs) | Aanwezig. |
| Eerste goal en invloed op het resultaat, tijd per stand, head-to-head | Aanwezig (Ploegen → Wedstrijdverloop, Onderlinge duels; Arbitrage → Straffen naar stand). |
| Privacy jeugd (initialen = pseudonimisering), ook jeugd in seniorenreeksen, verwijdering overal, CSP, XSS-veilig | Aanwezig en getest. |
| Belgische getal- en datumnotatie | Aanwezig (nl-BE). |
| Vergelijking met de federatie | Gedaan voor alle 253 rondes (topschutters, klassementen, keepers); zie README §9. |

## 2. Bevestigde fouten (→ v1.2.1)

1. **Rangschikking bij gelijke punten.** Wij gebruiken doelsaldo; de federatie eerst het onderlinge
   resultaat. In 57 van de 185 rondes met een klassement wijkt de volgorde af (de aantallen zelf
   kloppen).
2. **Ploegidentiteit over categorieën.** Dezelfde ploegnaam in D1, jeugd en dames wordt één ploeg
   (Juventus 2026-27: 30 = 8 D1 + 22 andere categorieën).
3. **Datadekking.** "100%" in *Competitie per seizoen* = 208 van de 208 niet-forfaitmatchen; het
   overzicht toont 219 gespeeld inclusief 11 forfaits. Teller en noemer worden zichtbaar.
4. **Powerplay-benaming.** Het is "PP-goals per bankstraf", geen percentage geslaagde powerplays.
5. **Matchenlijst.** Toekomstige matchen staan van ver naar dichtbij.
6. **CI.** Publicatie wacht niet op de tests; enkel `app.js` krijgt een syntaxcontrole; ResourceWarnings
   (sockets) in de tests.
7. **SECURITY.md** ontbreekt.

## 3. Beperkingen van de brondata

| Gevraagd | Kan het? |
|---|---|
| Individuele scheidsrechters, duo's, profielen | **Ja** (gecorrigeerd): per match de twee scheidsrechters, sinds 2002-03. Opgehaald sinds v1.2.1. |
| Echte powerplays (overlap, 2+2, 5 min, goal beëindigt straf) | Slechts benaderend: geen eindtijd van straffen, geen vermelding of een straf door een goal eindigde. |
| Schoten op doel | Enkel reddingen + tegengoals uit de opstelling, sinds 2020-21 (volledig sinds 2022-23), niet in U10. Geen schotlocatie → geen "goals saved above expected". |
| Gemiddelde leeftijd | Nee: geen geboortedata (en niet wenselijk). |
| MVP | Veld bestaat, maar wordt maar in een deel van de matchen ingevuld; enkel met dekking tonen. |
| Neutrale locaties | Geen veld; enkel af te leiden uit de sporthal, onbetrouwbaar. |
| Oude seizoenen (vóór 2013-14) | Geen straffen, geen keeperstatistiek, ~5% goals zonder ploeg. |
| Bronfouten | Dubbel ingevoerde match, goals in de verkeerde kolom, matchstrafcodes bij 5-minutenstraffen: gecorrigeerd of gemarkeerd, en op de werkpuntenlijst voor de federatie. |

## 4. Releases

| Release | Inhoud |
|---|---|
| **v1.2.1** correctheid en betrouwbaarheid | De fouten uit §2, officieel klassement vs. analytische rangschikking, rollback met privacy, volledige opbouw in delen. |
| **v1.3.0** gebruiksgemak | Niveaufilter (senioren/jeugd/dames/beker), deelbare filters + reset, compacte hoofding en uitklapbare meldingen, mobiele weergave, tooltips, wedstrijdpagina met tijdlijn, dashboard-overzicht, klassement met pnt/M en winst %, architectuur voor meertaligheid. |
| **v1.4.0** arbitrage | Uitbreiding binnen de bestaande data (dekking, clubs per seizoen, niveaus, periode/minuut). Individuele scheidsrechters enkel als de federatie data levert én na een privacybeslissing. |
| **v1.5.0** profielen | Spelers (records, hattricks, reeksen, vorm, percentiel, per tegenstander, beslissende goals), keepers, ploegen en clubs, vergelijkingen; onderzoek echte powerplays. |
| **v1.6.0** historiek | Tijdreeksen met lijngrafieken, kampioenen en records, competitieve balans. |
| **v1.7.0** eindstand | Officieel podium (prijzenlijst federatie), eindrangschikking na play-offs, promotie/degradatie per ploeg, play-offschema's, reeksen vergelijken over de seizoenen. |
| **later** | Frans en Engels, Elo-rating, ICS, PNG/SVG-export, favoriete ploeg. |

## 5. Te beslissen vóór de bouw

- **Ploegidentiteit:** naam + categorie (voorstel), of naam + reeks? Categorie houdt D1 en D2 van
  dezelfde eerste ploeg samen over promoties en degradaties heen.
- **Scheidsrechters:** wat vraag je aan de federatie, en wat mag publiek? Voorstel: publiek enkel
  geaggregeerd (club, niveau, seizoen); individueel enkel intern voor het comité, en dan buiten deze
  publieke site.
- **Volledige opbouw in delen:** de eerste publicatie bevat dan tijdelijk niet alle seizoenen
  (met melding), of je publiceert pas na het laatste deel.
- **Spelersidentiteiten:** enkel federatie-id's gebruiken en mogelijke dubbele spelers alleen
  signaleren (voorstel), nooit automatisch samenvoegen.
