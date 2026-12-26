# Roadmap Belgian Floorball Stats

Stand op 22/12/2026. Uitgevoerd: v1.2.1 tot en met **v1.7.2** (zie `site/versies.json`).
Open werkpunten staan in `config/startpunten.json`; de workflow *Startpunten aanmaken* maakt er
GitHub Issues van (label per release en per categorie, met acceptatiecriteria). Bestaande issues
met dezelfde titel worden niet dubbel aangemaakt.

**Werkwijze vanaf nu (afgesproken na de review van v1.7.1):** eerst correctheid, consistentie en
reproduceerbaarheid; nieuwe functies pas daarna, in kleine releases. Geen volledige heropbouw van
de historische data zonder duidelijke noodzaak.

## 1. Review v1.7.1 (22/12/2026): status per punt

Legende: ✅ klaar · 🟡 deels · 📋 gepland (release) · ℹ️ verklaard, geen actie.

| § | Punt | Status |
|---|---|---|
| 1.1 | Toekomstige forfaits als recente uitslag | ✅ 1.7.2: een forfait dat vóór de matchdatum geregistreerd is, telt mee in het klassement, maar niet in laatste speeldag, vorm en recente uitslagen; in Matchen staat het bij de kalender als "forfait, vooraf geregistreerd"; niet in de .ics. Gespeeld/administratief/uitgesteld/afgelast als aparte status: 📋 1.7.3 (de bron kent geen veld "uitgesteld"; enkel afleidbaar). |
| 1.2 | Inconsistente strafcijfers tussen tabbladen | ✅ 1.7.2: één definitie (`penTotals`): alle straffen in matchen met strafregistratie, forfaits mét verslag inbegrepen. Overzicht, Straffen en Arbitrage geven nu hetzelfde aantal straffen en matchen (D1+D2: 5.868 in 1.629). Verklaarde verschillen: per periode telt nu ook verlenging en "zonder tijdstip" (som = totaal); *Straffen naar stand* gebruikt enkel matchen met tijdstippen; Scheidsrechters telt gespeelde matchen zonder forfait; Overzicht "gespeeld" bevat forfaits. Automatische test toegevoegd. |
| 1.3 | Ontbrekende data als 0 | ✅ 1.7.2 voor Overzicht, Straffen en de spelerstabel (Str., PIM, PPG, SHG, GWG, MVP: "–" als het niet geregistreerd werd; per match gedeeld door de matchen waarin het wél geregistreerd werd). 📋 1.7.3: keeper- en scheidsrechtersprofielen, Historiek, CSV-exports nalopen. |
| 1.4 | Jeugdspelers met identieke initialen | ✅ 1.7.3/1.8.0: vast volgnummer enkel bij gelijke initialen (bv. "S. V. (2)"), ploeg en seizoen in de zoekresultaten. Nooit het federatienummer als publiek pseudoniem. |
| 1.5 | Karaktercodering | 🟡 dubbel gecodeerde namen worden al hersteld (bv. "Ã©" → "é"). 📋 1.7.3: zoeken zonder accenten, lijst van namen met "?" uit de bron, correctielijst in config (enkel bevestigde correcties). |
| 2 | Centrale definitielaag en methodologiepagina | 🟡 begonnen in 1.7.2 (straffen, bankstraf, beschikbaarheid per statistiek). 📋 1.7.3: alle maatstaven centraal + pagina "Methodologie". Gewogen gemiddelden zijn de standaard (bv. straffen/match = totaal ÷ matchen). |
| 3 | Filters en navigatie | ✅ 1.8.0: gekozen reeksen en ploegen staan op de filterknop (tot 3 namen), zoekterm/minimum/sortering/strafcode/club in de link, een omgekeerde periode wordt omgewisseld. ℹ️ Gegroepeerde navigatie: getest, de tabbladen blijven (op gsm scrollt de tabbalk; een extra laag menu maakt elk tabblad een tik verder). 📋 later: eigen datumveld — het datumveld volgt de taal van de browser (bv. mm/dd/jjjj), niet die van de site. |
| 4 | Overzicht | ✅ "Ploegen in vorm" en "Topschutters per reeks" tonen het meest recente seizoen (1.7.1). ✅ 1.8.0: KPI's zijn links naar het tabblad met dezelfde filters. 📋 later: vergelijking met vorig seizoen; goals per 60 minuten bij verschillende speelduur (speelduur jeugd eerst bevestigen). |
| 5 | Klassementen | ✅ eindstanden met officieel/afgeleid/onvolledig (1.7.0). 📋 1.7.3: de 6 afwijkende fases documenteren (COVID-seizoenen 2019-20 en 2020-21 en lopende fases); strafpunten/bonuspunten bestaan niet in de bron. ✅ 2.4.0/2.5.0: positie doorheen het seizoen, analytische rangschikkingen, onderlinge resultaten, resterende punten. |
| 6 | Matchverslag | ✅ 1.8.0: scoregrafiek met tijdas (0-20-40-60′), verschil op de y-as, periodes en verlenging, goals en straffen als markers met details bij aanraken; deelbare link per match (`m=`); vooruitblik voor nog te spelen matchen (vorm, punten en goals per match, eerdere duels; geen winstkansen). Test: tijd voor/gelijk/achter telt op tot de speeltijd. |
| 7 | Ploegen en clubs | ✅ "Deelname" heet nu geregistreerde deelname (met uitleg). ✅ 1.8.0: scatterplot goals voor tegenover tegen per match. ✅ 2.1.0: ploegdashboard en vergelijking van 2-4 ploegen met percentielen. ✅ 2.2.0-2.5.0: special teams, wedstrijdverloop met comebacks, tijdsanalyse, spelers binnen de ploeg, clubevolutie. 📋 3.0.0: Elo, prestaties tegen sterke/zwakke tegenstanders. |
| 8 | Spelersprofielen | 🟡 records, vorm, per tegenstander, vergelijking (1.5.0). 📋 2.0.0: percentielen binnen reeks en seizoen, lijngrafiek per seizoen, regulier vs. play-offs, kiesbare minimumsteekproef. |
| 9 | Keepers | 🟡 shutouts, vorm, per tegenstander (1.5.0). 📋 2.0.0: scatterplot schotvolume vs. reddingspercentage met steekproefgrootte; keeperwissels apart (bestaand werkpunt). Geen statistiek per 60 minuten zonder speelminuten. |
| 10 | Straffen en spelregels | ✅ 1.7.2: per strafcode wie (spelers) en welke ploegen het grootste aandeel hebben. ✅ PP-goals per straf als verhouding. ✅ 1.9.0: heatmap per seizoen (vergelijkbare categorieën of de 12 meest gegeven codes; per 100 matchen of aantal), evolutielijnen per 100 matchen, nieuwe spelregeledities gemarkeerd. Categorieën: kleine bankstraf, grote bankstraf (B5/B2+2), persoonlijke straf, matchstraf 1/technische, matchstraf 2-3/matchstraf (MP1 vóór 2022 bij technisch: benadering, zo vermeld). Codelijsten 2010 en 2026: bestaande werkpunten. |
| 11 | Arbitrage en scheidsrechters | ✅ verouderde zin vervangen. ✅ 1.9.0: verwacht per match (zelfde seizoen én reeks, gewogen) naast straffen per match, absoluut verschil naast relatief, waarschuwing onder 20 matchen met strafregistratie, lijngrafiek per seizoen tegenover verwacht, duo-profielen met deelbare link, CSV-export (scheidsrechters en duo's) voor het comité. Geen rangschikking of biasoordeel. |
| 12 | Historiek | ✅ reeksen vergelijken (1.7.0); ontbrekende seizoenen worden niet verbonden. 📋 1.7.3: lopend seizoen markeren bij totalen, meer jaartallen op de as, tooltip met aantal matchen. ℹ️ 34 seizoenen in de API tegenover 25 gepubliceerd: de seizoenen vóór 2002-03 hebben geen matchgegevens (enkel prijzen). |
| 13 | Design en toegankelijkheid | ✅ 1.8.0: aanklikbare rijen met Enter/spatie, zichtbare focus, globale zoekbalk als toegankelijke keuzelijst, details bij aanraken (niet enkel tooltip). Automatische controle met axe-core (WCAG 2 A/AA) op alle hoofdtabbladen in licht en donker: geen fouten. 📋 later: consistente decimalen in alle KPI-kaarten. |
| 14 | Privacy | ✅ ZIP overschrijft `config/instellingen.json` niet meer; de build waarschuwt als beheerder/contact leeg zijn; de privacyverklaring verzint geen rechtsgrond zonder JavaScript. ✅ jeugdregel geldt ook voor scheidsrechters; verwijdering geldt voor scheidsrechters (weggelaten) en duo's. **Actie beheerder:** beheerder, projectcontactadres en toestemmingsstatus invullen (bestaand werkpunt). 📋 1.7.3: verwijderingstest uitbreiden naar assistpartners, duo's en matchverslagen. |
| 15 | GitHub en architectuur | ✅ CSV-injectie afgevangen (cellen die met = + - @ beginnen). 🟡 versie, laatste update en build staan al apart; 📋 1.7.3: schemaversie en laatste historische aanvulling tonen. Geen persoonlijk e-mailadres in commits: instelling bij GitHub (zie antwoord 22/12). |
| 16 | Performantie | ✅ seizoensdata lui en één keer geladen; trage weergave overschrijft geen nieuwere link. ℹ️ Gemeten (gzip, zoals GitHub Pages): eerste bezoek ±410 kB (app 75 kB, matchen 115 kB, één seizoen ±150 kB). 📋 later: virtualisatie van zeer grote tabellen en Lighthouse-meting op een echte gsm. |
| 17 | Belasting federatieserver | ✅ 1.7.2: één verzoek tegelijk, max. 1/s (ook bij volledige opbouw), langere pauze als de server traag is, Retry-After, stop bij 401/403/407/429 of 8 fouten op rij, User-Agent met projectadres, logregel met aantallen en antwoordtijden. Dagelijks max. 300 historische matchen; grotere aanvulling enkel manueel (max. 4.000 per run). Elke match wordt één keer gevraagd; "geen scheidsrechters" wordt bewaard. |
| 18 | Tests | 🟡 1.7.2: consistentietest tussen tabbladen, nul vs. ontbrekend, vooraf geregistreerde forfaits, CSV. 📋 1.7.3: deze browsertests in de CI (nu enkel lokaal), referentiedatasets met handmatig bevestigde uitkomsten. |
| 19 | Werkpunten en changelog | 📋 1.7.3: changelog per soort (nieuw, bugfix, statistische correctie, technisch, privacy) en per release de uitgevoerde tests en bekende beperkingen. Labels: zie `config/startpunten.json`. |

## 2. Releases

| Release | Focus |
|---|---|
| **1.7.2** ✅ | Per strafcode spelers en ploegen; statistische fouten uit de review; privacyconfiguratie; belasting van de federatieserver. |
| **1.7.3** | Centrale definities + methodologiepagina, nul vs. ontbrekend overal, regressietests in de CI, documentatie afwijkende fases, karaktercodering, changelog per soort. Geen nieuwe functies. |
| **1.8.0** ✅ | Zoeken (globaal, accentongevoelig), identieke initialen, deelbare match- en persoonslinks, betere filters en navigatie op gsm, matchgrafiek, scatterplot goals voor/tegen. |
| **1.9.0** ✅ | Arbitrage: evolutie strafcodes per 100 matchen met spelregeledities, scheidsrechter tegenover gewogen competitiegemiddelde met steekproefgrootte, duo-profielen, export voor het comité. |
| **2.0.0** ✅ | Fundament (plan 23/12/2026, pakket A): publicatie zonder data-update bij een push, gedeelde rekenlaag per match (schoten op doel, scoretoestand, numerieke sterkte, getoetst aan de PP/SH-markering), dekking n/N per cijfer. |
| **2.1.0** ✅ | Ploegdashboard met onderdelen, ploegvergelijking met percentielen, aanval/verdediging, evolutie, scatter schoten tegen × reddingspercentage, instelbare minima. |
| **2.2.0 + 2.3.0** ✅ | Pakket B: powerplay- en boxplaypercentage (vanaf 2021-22, 95-97% overeenstemming met de markering), scoretoestand per ploeg, comebacks, wedstrijdfiche; vooruitblik en scouting, observaties, tijdsanalyse, printbaar rapport. |
| **2.4.0 + 2.5.0** ✅ | Pakket C: opstellingen, spelersbijdrage, assistnetwerk, keepers binnen de ploeg; analytische klassementen, head-to-headmatrix, club, werkbelasting scheidsrechters, records. |
| **2.5.1** ✅ | Review van 26/12/2026, P1: datum in de vooruitblik, noemers schoten, ploeg- tegenover duelcijfers, selectie vooruitblik, onderlinge overwinningen (BFF 4.4.2), klein veld (BFF 10.4), extra tests. |
| **2.6.0** | Startkaart 'Mijn ploeg' met 'Bereid deze match voor', beknopt voorbereidingsrapport (± 2 A4), visueel ploegprofiel (horizontale percentielbalken), aanvallende scatter. |
| **2.7.0** | Sterkte van het programma (SoS), daarna Elo na validatie, tegenstander-gecorrigeerde prestaties. |
| **2.8.0** | Consistentie (kwartielen, boven/onder eigen gemiddelde) en druk (1 goal verschil in de slotfase, tijd tot volgende goal, punten t.o.v. stand na 2 periodes). |
| **3.0.0** | Elo-rating en kalendersterkte (na validatie), speellocaties; eventueel Frans/Engels. |

Volledige audit en plan: het document "Belgian Floorball Stats – audit en ontwikkelplan 2.x" (23/12/2026). Beslissingen: publicatie zonder data-update; spelersanalyses (met/zonder, netwerken, scouting) enkel volwassenen; minima instelbaar (5 matchen per groep, 50 schoten, 10 PP-kansen, 20 matchen scheidsrechters); scheidsrechtersplanning uitgesteld (extra verzoeken); levering in drie pakketten. 26/12/2026: geen bezoekersstatistieken (Cloudflare Web Analytics niet ingebouwd; de site blijft zonder externe verzoeken).

## 3. Archief: review van v1.2.0 (21/12/2026)

Stand op 21/12/2026, na de externe review van versie 1.2.0. De werkpunten zelf staan in
`config/startpunten.json` en worden met de workflow *Startpunten aanmaken* GitHub Issues, met een
label per release (`v1.2.1`, `v1.3.0`, …) en per categorie.

### A1. Al in orde (nagekeken)

| Punt uit de review | Stand |
|---|---|
| Minimale workflowrechten, vastgepinde Actions, concurrency, artifact-retentie 1 dag | Aanwezig. |
| API-snelheid | Sinds v1.7.2: één verzoek tegelijk, max. 1/s (zie review v1.7.1, §17). |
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

### 2. Bevestigde fouten (→ v1.2.1)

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

### 3. Beperkingen van de brondata

| Gevraagd | Kan het? |
|---|---|
| Individuele scheidsrechters, duo's, profielen | **Ja**: per match de twee scheidsrechters, geregistreerd vanaf 2013-14 (vroeger enkel "N/A"; gecorrigeerd in v1.7.1). |
| Echte powerplays (overlap, 2+2, 5 min, goal beëindigt straf) | Slechts benaderend: geen eindtijd van straffen, geen vermelding of een straf door een goal eindigde. |
| Schoten op doel | Enkel reddingen + tegengoals uit de opstelling, sinds 2020-21 (volledig sinds 2022-23), niet in U10. Geen schotlocatie → geen "goals saved above expected". |
| Gemiddelde leeftijd | Nee: geen geboortedata (en niet wenselijk). |
| MVP | Veld bestaat, maar wordt maar in een deel van de matchen ingevuld; enkel met dekking tonen. |
| Neutrale locaties | Geen veld; enkel af te leiden uit de sporthal, onbetrouwbaar. |
| Oude seizoenen (vóór 2013-14) | Geen straffen, geen keeperstatistiek, ~5% goals zonder ploeg. |
| Bronfouten | Dubbel ingevoerde match, goals in de verkeerde kolom, matchstrafcodes bij 5-minutenstraffen: gecorrigeerd of gemarkeerd, en op de werkpuntenlijst voor de federatie. |

### 4. Releases

| Release | Inhoud |
|---|---|
| **v1.2.1** correctheid en betrouwbaarheid | De fouten uit §2, officieel klassement vs. analytische rangschikking, rollback met privacy, volledige opbouw in delen. |
| **v1.3.0** gebruiksgemak | Niveaufilter (senioren/jeugd/dames/beker), deelbare filters + reset, compacte hoofding en uitklapbare meldingen, mobiele weergave, tooltips, wedstrijdpagina met tijdlijn, dashboard-overzicht, klassement met pnt/M en winst %, architectuur voor meertaligheid. |
| **v1.4.0** arbitrage | Uitbreiding binnen de bestaande data (dekking, clubs per seizoen, niveaus, periode/minuut). Individuele scheidsrechters enkel als de federatie data levert én na een privacybeslissing. |
| **v1.5.0** profielen | Spelers (records, hattricks, reeksen, vorm, percentiel, per tegenstander, beslissende goals), keepers, ploegen en clubs, vergelijkingen; onderzoek echte powerplays. |
| **v1.6.0** historiek | Tijdreeksen met lijngrafieken, kampioenen en records, competitieve balans. |
| **v1.7.0** eindstand | Officieel podium (prijzenlijst federatie), eindrangschikking na play-offs, promotie/degradatie per ploeg, play-offschema's, reeksen vergelijken over de seizoenen. |
| **later** | Frans en Engels, Elo-rating, ICS, PNG/SVG-export, favoriete ploeg. |

### 5. Te beslissen vóór de bouw

- **Ploegidentiteit:** naam + categorie (voorstel), of naam + reeks? Categorie houdt D1 en D2 van
  dezelfde eerste ploeg samen over promoties en degradaties heen.
- **Scheidsrechters:** wat vraag je aan de federatie, en wat mag publiek? Voorstel: publiek enkel
  geaggregeerd (club, niveau, seizoen); individueel enkel intern voor het comité, en dan buiten deze
  publieke site.
- **Volledige opbouw in delen:** de eerste publicatie bevat dan tijdelijk niet alle seizoenen
  (met melding), of je publiceert pas na het laatste deel.
- **Spelersidentiteiten:** enkel federatie-id's gebruiken en mogelijke dubbele spelers alleen
  signaleren (voorstel), nooit automatisch samenvoegen.
