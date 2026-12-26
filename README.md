# Belgian Floorball Stats

Een **onafhankelijk, niet-officieel** statistiekenplatform voor de Belgische floorballcompetities.
Je vindt er klassementen, uitslagen, matchverslagen en statistieken per ploeg, speler en keeper, plus
een strafoverzicht, voor alle reeksen sinds 2002-03. Alles is te filteren op seizoen, reeks, ploeg en
periode.

> Dit is **geen** website van Floorball Belgium (Belgian Floorball Federation, BFF) of van een club.
> Databron: de publieke wedstrijdgegevens op [floorballbelgium.be](https://www.floorballbelgium.be).
> Bij verschillen geldt altijd de federatie.

Website: `https://belgian-floorball-stats.github.io/` (na installatie)

---

## Inhoud
1. [Architectuur](#1-architectuur)
2. [Installatie (stappenplan)](#2-installatie-stappenplan)
3. [Configuratie](#3-configuratie)
4. [Privacy en gegevensbescherming](#4-privacy-en-gegevensbescherming)
5. [Vindbaarheid (noindex)](#5-vindbaarheid-noindex)
6. [Onderhoud](#6-onderhoud)
7. [Troubleshooting](#7-troubleshooting)
8. [Offline halen, pauzeren of verwijderen](#8-offline-halen-pauzeren-of-verwijderen)
9. [Over de data](#9-over-de-data)
10. [Beveiliging](#10-beveiliging)
11. [Werkpunten en versies](#11-werkpunten-en-versies)

---

## 1. Architectuur

```
 GitHub-repository (publiek)              GitHub Actions (dagelijks)                    GitHub Pages
 ─────────────────────────────            ─────────────────────────────────────        ─────────────────────
 site/      website (HTML/JS)    ──┐      1. vorige data downloaden van de live site ◄── data/*.json
 scripts/   Python, geen extra     ├────► 2. nieuwe uitslagen ophalen (federatie-API)
            libraries               │      3. privacy toepassen (verbergen, initialen)
 config/    instellingen           │      4. controleren; bij fout: STOP
 tests/     offline tests          │      5. site + data samen publiceren ───────────────► nieuwe versie
 .github/   workflows             ─┘
            (GEEN data met persoonsgegevens in git)
```

- **Broncode in git, data niet.** De repository bevat alleen code, instellingen en documentatie, met
  de volledige geschiedenis. De JSON-bestanden met spelersnamen worden tijdens de workflow
  gemaakt en meteen als GitHub Pages-deployment gepubliceerd. Ze komen nooit in een commit
  (`.gitignore` sluit ze ook uit).
- **De live site is het geheugen.** Voor een incrementele update downloadt de workflow eerst de data
  van de huidige publicatie. Daarna haalt hij alleen het lopende seizoen opnieuw op: nieuwe
  uitslagen, nieuwe matchverslagen, en matchverslagen van de laatste 10 dagen voor correcties.
  Er is dus geen cache, database of tweede repository nodig.
- **De vorige data wordt eerst gecontroleerd.** `data/manifest.json` bevat een schemaversie en van
  elk bestand de grootte en een SHA-256-controlegetal. Ontbreekt er een bestand, klopt een
  controlegetal niet of is de schemaversie onbekend, dan stopt de run.
- **Een onbereikbare live site start nooit vanzelf een volledige opbouw.** De run probeert enkele
  keren opnieuw (exponentiële backoff) en stopt dan zonder iets te wijzigen. Een volledige opbouw
  start je enkel zelf, manueel.
- **Bij een fout wordt er niets gepubliceerd.** Mislukt het ophalen, de controle of de privacystap,
  dan stopt de workflow vóór de publicatie en blijft de vorige versie online.
- **Geen force-push, geen geschiedenis herschrijven.** De workflow schrijft niets naar de
  repository (enkel leesrechten), dus branch protection op `main` is mogelijk.
- **Volledig gratis:** publieke repository + GitHub Actions + GitHub Pages. Geen servers, databases
  of abonnementen, en geen actieve Claude-sessie nodig.

| Map / bestand | Inhoud |
|---|---|
| `site/index.html`, `site/app.js` | De website. Alle berekeningen gebeuren in de browser van de bezoeker. |
| `site/privacy.html` | Privacyverklaring. Contact en status worden ingevuld uit `config/instellingen.json`. |
| `site/robots.txt` | Instructies voor zoekmachines (zie §5). |
| `scripts/build_site.py` | Stuurt het geheel aan: vorige data → update → privacy → controle → site. |
| `scripts/update.py` | Incrementele (of volledige) update vanuit de federatie-API. |
| `scripts/bff.py` | API-client: enkel leesverzoeken, één tegelijk, max. 1 per seconde (trager als de server traag antwoordt), tijdelijke cache per run. |
| `scripts/teams.py` | Brengt spellingvarianten van dezelfde ploeg samen (zie §9). |
| `scripts/convert.py` | Zet de verslagen om, ook het oude formaat van vóór 2013-14, en herstelt verkeerd gecodeerde namen. |
| `scripts/privacy.py` | Verwijderingsverzoeken, initialen voor jeugdspelers, dataminimalisatie. |
| `scripts/check_data.py` | Validatie vóór publicatie. |
| `site/regels.json` | Officiële Engelse IFF-namen van de strafcodes per spelregeleditie, plus de belangrijkste wijzigingen. |
| `site/privacy.js` | Vult de privacypagina in, enkel met veilige DOM-methodes. |
| `site/werkpunten.html`, `site/werkpunten.js` | Pagina met open werkpunten, afgewerkte punten en het versielog (zie §11). |
| `site/versies.json` | Versielog: bij elke nieuwe versie bovenaan een blok toevoegen. |
| `scripts/werkpunten.py` | Leest bij elke build de GitHub Issues (enkel titel, soort, labels, status, datums). |
| `SECURITY.md` | Hoe je een beveiligingsprobleem vertrouwelijk meldt. |
| `ROADMAP.md` | Stand van de review en geplande releases. |
| `scripts/fases.py` | Bepaalt de fase van elke ronde (regulier, oost/west, top/bottom, play-offs, …). |
| `scripts/refclub.py` | Houdt van de aangeduide scheidsrechters enkel de club over, nooit namen van personen. |
| `config/startpunten.json` | Startlijst van werkpunten, eenmalig om te zetten naar issues. |
| `.github/ISSUE_TEMPLATE/werkpunt.yml` | Formulier om een werkpunt toe te voegen. |
| `.github/workflows/startpunten.yml` | Eenmalig, manueel: zet de startlijst om naar issues. |
| `config/instellingen.json` | Instellingen (beheerder, contact, jeugdspelers, toestemming, …). |
| `config/ploegnamen.json` | Manuele correcties op het samenbrengen van ploegnamen. |
| `tests/` | Offline tests met een nagebootste API en fictieve namen. |
| `.github/workflows/publish.yml` | Opbouwen en publiceren (dagelijks, in het weekend 's avonds, manueel, en bij wijzigingen). |
| `.github/workflows/tests.yml` | Tests bij elke wijziging en pull request. |
| `.github/dependabot.yml` | Stelt maandelijks updates voor van de vastgepinde Actions. |

---

## 2. Installatie (stappenplan)

### A. Organisatie en repository
1. Log in op GitHub met je persoonlijke account.
2. Klik rechtsboven op je avatar → **Your organizations** → **New organization** → plan **Free**.
   - Organization name: `belgian-floorball-stats`
   - Contact email: het afzonderlijke adres dat je voor dit project gebruikt.
   - *This organization belongs to:* **My personal account**.
3. In de organisatie: **New repository**
   - Name: **`belgian-floorball-stats.github.io`** (precies zo, dan staat de site op
     `https://belgian-floorball-stats.github.io/` zonder extra pad)
   - **Public**. GitHub Pages is gratis voor publieke repositories.
   - Geen README, .gitignore of licentie aanvinken → **Create repository**.

### B. Bestanden uploaden
4. Pak de ZIP uit. Maak verborgen bestanden zichtbaar: in Windows via Verkenner → *Beeld* →
   *Verborgen items*, op een Mac met Cmd+Shift+. in Finder.
5. Klik in de lege repository op **uploading an existing file**. Selecteer **de inhoud** van de
   uitgepakte map (dus `.github`, `config`, `scripts`, `site`, `tests`, `.gitignore`, `LICENSE` en
   `README.md`) en sleep alles in het venster → **Commit changes**.
6. Controleer dat `.github/workflows/publish.yml` en `.github/workflows/tests.yml` er staan. Ontbreekt
   `.github`, maak de bestanden dan aan via *Add file → Create new file* met exact die naam, en plak
   de inhoud uit de ZIP erin.

### C. Instellingen van de repository
7. **Settings → Pages** → *Build and deployment* → *Source*: **GitHub Actions**.
8. **Settings → Actions → General**:
   - *Actions permissions*: **Allow belgian-floorball-stats, and select non-belgian-floorball-stats,
     actions and reusable workflows**. Vink **Allow actions created by GitHub** aan. Meer is niet nodig.
   - *Workflow permissions*: **Read repository contents and packages permissions** (de standaard).
     De workflows vragen zelf de beperkte rechten die ze nodig hebben.
   - *Fork pull request workflows*: **Require approval for all external contributors**.
9. **Settings → Actions → General → Artifact and log retention**: zet dit op **1 dag**. In een
   publieke repository zijn logs publiek; ze bevatten enkel aantallen, geen namen.
10. *(Pas nodig bij het eerste verwijderingsverzoek)* **Settings → Secrets and variables → Actions →
    Secrets → New repository secret**, met als naam `VERBORGEN_SPELERS`. Zolang niemand verborgen
    moet worden, hoeft dit secret niet te bestaan. Zie §6.
11. *(Aangeraden)* **Settings → Rules → Rulesets → New branch ruleset** voor `main`: *Restrict
    deletions*, *Block force pushes*, en eventueel *Require a pull request before merging*.
12. *(Aangeraden)* **Settings → Code security**: zet *Secret scanning* en *Push protection* aan.

### D. Configuratie invullen
13. Open `config/instellingen.json` → potloodje. Vul `beheerder`, `contact` (een projectadres, geen
    persoonlijk adres) en `toestemming_federatie.status` in (zie §3) → **Commit changes**.

### E. Eerste publicatie (eenmalig, volledige opbouw)
14. Tabblad **Actions** → klik op de groene knop als GitHub vraagt om workflows toe te laten.
15. Links **Site bijwerken en publiceren** → **Run workflow** → vink **Volledige opbouw** aan →
    **Run workflow**. Doe dit liefst 's avonds of 's nachts. Dit haalt eenmalig alle seizoenen op:
    ± 13.500 verzoeken aan maximaal 1 per seconde om de server van de federatie te sparen,
    samen ongeveer 4 uur. Weigert de federatie (HTTP 403/429), dan stopt de opbouw meteen.
16. Als beide jobs (*build* en *deploy*) groen zijn: de link staat bij de *deploy*-job, en de site
    staat op `https://belgian-floorball-stats.github.io/`.
17. Controleer op de site: bovenaan staat "Laatste data-update: …", en onderaan links naar de
    privacyverklaring, de werkpunten en de disclaimer.
18. Optioneel: *Actions → Startpunten aanmaken → Run workflow* zet de startlijst van werkpunten
    om naar GitHub Issues (zie §11). Daarna mag je `.github/workflows/startpunten.yml` verwijderen.

Daarna loopt alles automatisch: elke ochtend rond 06:17 en op zaterdag- en zondagavond rond 22:47
(Belgische tijd, zomer- en wintertijd inbegrepen). Ook elke wijziging aan `site/`, `scripts/` of
`config/` op `main` leidt tot een nieuwe publicatie.

### F. Beheer overdragen of delen
- **Mede-beheerder toevoegen:** *Organization → People → Invite member*, rol **Owner** voor een
  volwaardige mede-beheerder.
- **Overdragen:** maak de nieuwe beheerder Owner en verlaat daarna zelf de organisatie. De
  repository, de link en de instellingen blijven ongewijzigd.

---

## 3. Configuratie

`config/instellingen.json` (publiek, in git):

| Sleutel | Betekenis |
|---|---|
| `beheerder` | Wie verantwoordelijk is (naam of "Belgian Floorball Stats – beheerder X"). Verschijnt in de privacyverklaring. |
| `contact` | Adres voor vragen en verwijderingsverzoeken. Gebruik een **projectadres**, geen persoonlijk adres: dit bestand is publiek. |
| `jeugdspelers` | `"initialen"` (standaard) of `"volledig"`. Zie §4. |
| `rechtsgrond` | Tekst over de rechtsgrond voor de verwerking (AVG). Bevestig of pas aan. |
| `toestemming_federatie.status` | `"niet aangevraagd"`, `"aangevraagd"`, `"gekregen"` of `"geweigerd"`. Kies enkel `"gekregen"` als je de toestemming effectief hebt. |
| `toestemming_federatie.datum` / `toelichting` | Optioneel, bv. `"2027-01-15"` en `"per e-mail, voor niet-commercieel gebruik"`. |
| `site_url` | Leeg laten. Enkel nodig bij een eigen domeinnaam (bv. `"https://stats.voorbeeld.be/"`). |

**Secret `VERBORGEN_SPELERS`** (niet in git): spelersnummers van wie op verzoek verborgen moet
worden, gescheiden door komma's, bv. `1000616,1002345`. Zie §6.

---

## 4. Privacy en gegevensbescherming

**Wat er gepubliceerd wordt**
- Naam en wedstrijdgegevens per speler: ploeg, matchen, doelpunten, assists, straffen, reddingen,
  MVP, rugnummer, aanvoerder. Alleen gegevens die publiek op floorballbelgium.be staan en nodig zijn
  voor de statistieken.
- **Niet:** foto's, geboortedata, adressen, e-mailadressen, telefoonnummers, geslacht.
- Spelers die bij de federatie privé staan, verschijnen enkel met initialen.
- Bezoekers: geen cookies, geen tracking, geen externe lettertypes of scripts. De site laadt niets
  van andere domeinen.

**Minderjarigen.** We kennen geen leeftijden, enkel leeftijdscategorieën. Wie in seizoen *y* in
U-*k* speelde, was toen jonger dan *k*. Een categorie omvat ongeveer 3 geboortejaren, dus is hij nu
minstens ongeveer *k* − 3 + (huidig seizoen − *y*) jaar oud. Met 1 jaar marge geldt een speler als
**mogelijk minderjarig** zolang (huidig seizoen − *y*) + *k* < 22. Bijvoorbeeld: een U19-speler de
laatste 3 seizoenen, een U16-speler 6 seizoenen, een U10-speler 12 seizoenen.
- Ook wie tegelijk in een seniorenploeg speelt, valt eronder: dat maakt niemand volwassen.
- Die spelers worden gepubliceerd met **initialen**, en hun volledige naam staat niet in de
  databestanden. `check_data.py` controleert dit en blokkeert de publicatie als het niet klopt.
- Initialen zijn **pseudonimisering, geen anonimisering**: samen met ploeg en matchen kan iemand die
  de ploeg kent de speler soms herkennen. Voor volledige verwijdering: zie hieronder.
- **Beperking:** minderjarigen die nooit in een jeugdreeks speelden (bv. enkel in Women of Cup)
  worden niet herkend. Gebruik daarvoor het verwijderingsmechanisme.
- `jeugdspelers` staat op `"initialen"`, de meest privacyvriendelijke stand. Verander dat enkel na
  een bewuste afweging.

**Verwijderingsverzoeken.** Het spelersnummer gaat in het secret `VERBORGEN_SPELERS`, niet in git:
een nummer is via de federatiesite tot een naam te herleiden, en git-geschiedenis vergeet niets. Bij
de volgende publicatie:
- verdwijnen naam en nummer uit **alle** databestanden (niet enkel uit de weergave);
- wordt het nummer vervangen door een anoniem nummer (−1, −2, …) en de naam door "Verborgen speler";
- blijven de wedstrijdcijfers anoniem meetellen in de ploeg- en matchstatistieken;
- controleert `check_data.py` dat het nummer nergens meer voorkomt. Zo niet, dan stopt de publicatie.

**Verborgen spelers komen niet terug:**
- *Incrementele update:* nieuw opgehaalde verslagen worden opnieuw door dezelfde lijst gefilterd.
- *Volledige opbouw:* idem.
- *Lijst per ongeluk leeggemaakt of ingekort:* de controle vergelijkt met de vorige publicatie. Zijn
  er minder verborgen spelers dan voorheen, dan wordt er niets gepubliceerd.
- *Logs:* de nummers komen nooit in de logs. Het secret wordt door GitHub gemaskeerd, en elk nummer
  apart ook (`::add-mask::`). De scripts loggen enkel aantallen.

**Bewaring en toegankelijkheid**

| Waar | Wat | Hoe lang / wie |
|---|---|---|
| Git-repository | Enkel code en instellingen, geen spelersdata | Permanent, publiek |
| GitHub Pages (live site) | Actuele data | Tot de volgende publicatie, publiek via de link |
| Pages-deploymentpakket | Kopie van de site | 1 dag (`retention-days: 1`) |
| Workflow-logs | Enkel aantallen en foutmeldingen, geen namen of spelersnummers | Zoals ingesteld (aangeraden: 1 dag); publiek bij een publieke repository |
| API-cache | Tijdelijke map op de runner | Enkel tijdens de run, daarna gewist met de runner |
| Secret `VERBORGEN_SPELERS` | Spelersnummers | Versleuteld, niet leesbaar, ook niet in de logs |

**Toestemming vs. rechtsgrond.** Dit zijn twee verschillende zaken:
1. **Hergebruik van de brondata:** de databank is van de federatie. Haar toestemming regelt of je
   die gegevens mag overnemen en herpubliceren. De status staat in `config/instellingen.json` en
   wordt letterlijk zo op de site getoond. Er wordt niets gesuggereerd dat niet zo is.
2. **Verwerking van persoonsgegevens (AVG/GDPR):** daarvoor heb je als beheerder een eigen
   rechtsgrond nodig, bv. gerechtvaardigd belang, met een afweging, en extra voorzichtigheid voor
   minderjarigen. Toestemming van de federatie vervangt die rechtsgrond niet.

*Deze README en de privacyverklaring zijn een praktisch vertrekpunt, geen juridisch advies.*

---

## 5. Vindbaarheid (noindex)

- **HTML-pagina's** dragen `<meta name="robots" content="noindex, nofollow, noarchive">`.
  Zoekmachines mogen die pagina's wel bezoeken: anders zien ze de noindex-tag nooit, en kunnen ze
  het adres toch opnemen.
- **JSON-bestanden** kunnen geen noindex-tag dragen, en GitHub Pages laat geen eigen HTTP-headers toe
  (zoals `X-Robots-Tag`). Daarom staat in `robots.txt` `Disallow: /data/`.
- `robots.txt` werkt enkel in de **root** van een domein. Ook daarom heet de repository
  `belgian-floorball-stats.github.io`.
- **Beperkingen:** robots.txt is een verzoek, geen garantie. Een adres onder `/data/` dat ergens
  gelinkt wordt, kan zonder inhoud in zoekresultaten verschijnen. En noindex is **geen
  toegangsbeveiliging**: wie de link heeft, ziet alles.

---

## 6. Onderhoud

| Taak | Hoe |
|---|---|
| Manueel bijwerken | *Actions → Site bijwerken en publiceren → Run workflow* (zonder vinkje). |
| Speler verbergen | *Settings → Secrets and variables → Actions → `VERBORGEN_SPELERS` → Update*. Geef de **volledige** lijst opnieuw in, met het nieuwe nummer **achteraan**, bv. `1000616,1002345`. Start daarna de workflow manueel. Hou de lijst ook zelf ergens privé bij, want een secret kan je niet teruglezen. Verander de volgorde niet: die bepaalt het anonieme nummer. |
| Website aanpassen | Wijzig `site/…` en commit. De site wordt automatisch opnieuw gepubliceerd **met de bestaande data**: een push doet geen enkel verzoek naar de federatie (`--zonder-update`, sinds 2.0.0). Nieuwe data komt via het schema of de manuele knop. |
| Wijziging terugdraaien | Open de commit → *Revert* (of via een pull request). Bij de volgende publicatie is de oude versie terug. |
| Actions-updates | Dependabot opent maandelijks een pull request met nieuwe vastgepinde versies. Kijk na of de tests groen zijn → *Merge*. |
| Toestemming bijgewerkt | Pas `toestemming_federatie` aan in `config/instellingen.json`. |
| Werkpunt afwerken | Sluit het issue op GitHub als *Completed* (of *Not planned*). Bij de volgende run staat het afgevinkt. Vermeld het nummer bij de versie in `site/versies.json`. |
| Nieuwe versie | Voeg bovenaan `site/versies.json` een blok toe (versie, datum, wijzigingen, issuenummers). |
| Oude seizoenen opnieuw ophalen | Bv. na correcties van oude verslagen bij de federatie: *Run workflow* → vul bij **seizoenen** bv. `2012-13,2013-14` in. Alleen die seizoenen worden volledig opnieuw gelezen. |
| Datastructuur wijzigen (ontwikkelaars) | Verhoog `SCHEMA` in `scripts/build_site.py` en voeg een functie toe aan `MIGRATIONS` die de vorige versie omzet. Zonder migratie vraagt de run om een volledige opbouw. |

**Een vorige versie van de website herstellen.** GitHub Pages bewaart geen oude versies die je kan
terugzetten: het publicatiepakket verdwijnt na 1 dag, en er staat bewust geen data in git.
- **Code of uiterlijk:** draai de commit terug (*Revert*). De volgende run publiceert de oude code
  met de actuele data.
- **Data:** een oude stand van de data bestaat niet meer en kan je dus niet terugzetten. Bij
  foutieve data herbouw je de betrokken seizoenen (*seizoenen*-veld) of alles (*Volledige opbouw*).
- **Gevolg voor verwijderde personen:** gunstig. Elke publicatie wordt opnieuw opgebouwd met de
  huidige verwijderlijst, dus ook een teruggezette codeversie brengt geen verwijderde speler terug.
- **Stappen bij een rollback:**
  1. *Revert* de foutieve commit op `main` (of zet de vorige versie van het bestand terug).
  2. Controleer dat het secret `VERBORGEN_SPELERS` nog alle verwijderde personen bevat. Haal er
     nooit een nummer uit: de controle blokkeert de publicatie als de lijst korter wordt.
  3. Start *Site bijwerken en publiceren* manueel. De tests draaien eerst; daarna worden de
     privacyfilters (verwijderingen, initialen voor mogelijk minderjarigen) opnieuw op alle data
     toegepast, ook op scheidsrechters.
  4. Was de data zelf fout, herbouw dan de betrokken seizoenen via het veld *seizoenen*.
  5. Een oude Claude-artifact of oude zip kan nog namen bevatten die intussen verwijderd zijn:
     verwijder die kopieën.

**Geplande workflows uitgeschakeld (na 60 dagen zonder activiteit).** GitHub schakelt geplande
workflows uit in een publieke repository als er 60 dagen geen commit is geweest. Omdat de data niet
meer gecommit wordt, gebeurt dat hier wél. Je krijgt vooraf een mail. Er zijn drie mogelijkheden:

1. **Manueel (standaard):** klik na de mail in *Actions → Site bijwerken en publiceren* op
   **Enable workflow**. Eén klik, ongeveer om de 2 maanden.
2. **Automatisch, zonder commits of extra tokens (optioneel):** maak de repository-variabele
   `KEEPALIVE` met waarde `aan` aan (*Settings → Secrets and variables → Actions → Variables*). Een
   aparte job roept dan bij geplande runs `gh workflow enable publish.yml` aan, met het eigen
   workflow-token en enkel het smalle recht `actions: write`. Dat zet de 60-dagenteller terug.
   - *Nadeel:* GitHub schakelt inactieve workflows bewust uit, dus dit omzeilt een bedoeld
     mechanisme. Het is technisch toegelaten, maar zet het enkel aan als je dat aanvaardbaar vindt.
   - *Nog na te kijken:* of het in jouw repository effectief werkt, zie je pas na 60 dagen.
3. **Een kleine echte commit** om de 2 maanden, bv. de datum van de laatste controle in deze
   README bijwerken.

De site blijft intussen online, alleen met verouderde data. Bovenaan verschijnt dan "mogelijk
verouderd" in het geel zodra de laatste update meer dan 2 dagen oud is.

---

## 7. Troubleshooting

Een mislukte run zie je in *Actions* (rood kruis), en GitHub mailt je. Klik op de run en open de
rode stap. De belangrijkste meldingen:

| Melding | Betekenis en oplossing |
|---|---|
| `Er is nog geen vorige publicatie` | Eerste keer, of de site staat offline (manifest geeft 404). Start de workflow met **Volledige opbouw**. |
| `De vorige publicatie is tijdelijk niet bereikbaar` | GitHub Pages had even een probleem. Er is niets gewijzigd; de volgende run probeert opnieuw. Start **geen** volledige opbouw. |
| `… onvolledig of gewijzigd (controlegetal klopt niet)` / `onvolledig: … ontbreekt` | De gepubliceerde data is beschadigd of niet volledig geladen. Probeer de run opnieuw; blijft het falen, start dan een volledige opbouw. |
| `schemaversie` | De code en de gepubliceerde data passen niet bij elkaar. Na een structuurwijziging zonder migratie: start een volledige opbouw. |
| `de API weigert of beperkt de toegang (HTTP 403/429)` | De federatie blokkeert of remt de verzoeken. De run is meteen gestopt. Wacht een dag; blijft het, neem dan contact op met de federatie en schakel de workflow intussen uit. |
| `Verwijderde spelers zouden terugkomen` | Het secret `VERBORGEN_SPELERS` bevat minder nummers dan bij de vorige publicatie. Zet de volledige lijst terug. |
| `De federatie-API gaf een fout` | De site van de federatie is onbereikbaar of veranderd. Er is niets gepubliceerd. Wacht tot de volgende run; blijft het falen, dan is de API vermoedelijk gewijzigd en moet `update.py` aangepast worden. |
| `Controle mislukt … aantal matchen gedaald` | De federatie gaf veel minder data terug dan vorige keer. Dat is uit voorzorg geblokkeerd. Kijk op floorballbelgium.be of daar iets mis is. Is de daling terecht (bv. een geschrapte reeks), start dan één keer met **Volledige opbouw**. |
| `Controle mislukt … verslagen kloppen met de score` | Veel matchverslagen zijn inconsistent. Meestal een tijdelijk probleem bij de bron: wacht een run af. |
| `privacy: … verborgen speler` / `mogelijk minderjarige speler(s) met volledige naam` | Er zou een naam gepubliceerd worden die niet mag. Er is niets gepubliceerd. Meld dit als bug. |
| `VERBORGEN_SPELERS mag enkel spelersnummers bevatten` | Tikfout in het secret: enkel cijfers en komma's. |
| *deploy*-job faalt | Kijk na of bij *Settings → Pages → Source* **GitHub Actions** staat. |
| Run start niet op het geplande uur | GitHub kan geplande runs bij drukte enkele minuten tot een uur uitstellen, of uitzonderlijk overslaan. Start de run manueel. |

**Lokaal testen** (Python 3.10+, geen extra pakketten):
```bash
python3 -m unittest discover -s tests -v                   # offline tests
python3 scripts/build_site.py --site-url https://belgian-floorball-stats.github.io/ --out _site
python3 -m http.server -d _site 8000                       # bekijk op http://localhost:8000
```

---

## 8. Offline halen, pauzeren of verwijderen

| Doel | Hoe |
|---|---|
| **Automatische updates pauzeren** | *Actions → Site bijwerken en publiceren → ⋯ → Disable workflow*. De site blijft online. Hervatten met *Enable workflow*. |
| **Site tijdelijk offline** | *Settings → Pages → Unpublish site* (of *Source* op *None*). Terug online: *Source* op **GitHub Actions** zetten en de workflow met **Volledige opbouw** starten, want de vorige data is dan weg. |
| **Repository privé maken** | Kan niet zonder de site te verliezen: GitHub Pages voor privérepositories vraagt een betaald plan. |
| **Alles verwijderen** | 1) *Settings → Pages → Unpublish*; 2) *Settings → General → Delete this repository*; 3) eventueel *Organization → Settings → Delete this organization*. Daarmee verdwijnen site, logs, deployments en secrets. |

---

## 9. Over de data

- **Klassementen:** 2 punten voor winst, 1 voor gelijk; forfaits als 0-5, zoals in het officiële
  klassement.
- **Totalen of per match:** in Overzicht, Ploegen, Spelers, Keepers en Straffen kies je tussen
  *Totalen* en *Per match*. Per match deelt door het aantal gespeelde matchen in de selectie, en
  overwinningen worden een percentage. Dat is eerlijker over meerdere seizoenen, als niet elke ploeg
  of speler alles meespeelde.
  - Extra kolommen: *Seiz.* (aantal seizoenen in de selectie), *Pnt %* (behaalde punten ÷ maximum),
    en voor spelers *Deelname* (matchen van de speler ÷ matchen van zijn ploeg(en)).
  - In "per match" geldt standaard een minimum van 5 matchen, om uitschieters te vermijden.
- **Strafcodes en spelregeledities:** straffen worden getoond met de **officiële Engelse naam van
  het IFF-wedstrijdblad**, volgens de editie van de IFF Rules of the Game die gold op de matchdatum:
  2010, 2014, 2018 en 2022 (telkens vanaf 1 juli) en 2026 (vanaf 1 juli 2026).
  - Waar een code van naam veranderde, toont *Soort fout* "oud → nieuw".
  - Een selectie over meerdere edities krijgt een melding.
  - Onderaan *Straffen* staat een tabel met per code de naam en het regelnummer per editie, plus de
    belangrijkste wijzigingen. Bijvoorbeeld: 5-minute bench penalty → major bench penalty (2+2) in
    2022, en code 302 betekent vóór juli 2022 "Match penalty 2" en daarna "Match penalty".
  - De lijsten van 2014, 2018 en 2022 komen uit officiële wedstrijdbladen. Die van **2010 en 2026
    zijn nog niet bevestigd**: daar gelden voorlopig de namen van 2014 en 2022 (aangeduid met *).
  - **Aanvullen:** in `site/regels.json` vul je bij de editie `codes` in (`"code": ["naam",
    "regel"]`), zet je `status` op `bevestigd` en verwijder je `erft_van`.
- **Eén naam per ploeg:** de federatie geeft elke ploeg elk seizoen een nieuw nummer en schrijft de
  naam soms anders ("FBC Stimulo Denderleeuw - Spartans" / "… Spartans", "Panthers Hannut A" /
  "Les Panthers de Hannut").
  - `scripts/teams.py` brengt zulke varianten samen onder de meest recente naam, maar alleen als ze
    nooit in dezelfde competitie van hetzelfde seizoen speelden. Zo blijven bv. een A- en B-ploeg
    van één club apart.
  - Bijsturen kan in `config/ploegnamen.json`: `samenvoegen` (oude naam → naam) en `apart_houden`.
  - De originele naam blijft in de data bewaard.
- **Onduidelijke forfaits (⚠):** bij sommige matchen staat in de federatiedata `is_forfait_home`,
  `is_forfait_away` of `is_forfait_both = true`, terwijl de matchpagina een gespeelde score toont
  (bv. 28-2). Het officiële klassement telt dan het forfait. De site toont zo'n match met
  *forfait? ⚠* en uitleg; in het klassement kan je kiezen hoe ze tellen. Het veld `is_confirmed`
  staat bij alle matchen op `false` en zegt dus niets.
- **Oudere seizoenen:** straffen pas vanaf 2013-14, reddingen vanaf 2020-21 (volledig vanaf
  2022-23). Verslagen van vóór 2013-14 hebben een ander formaat, zonder tijdstippen en zonder ploeg
  per speler. De ploeg wordt afgeleid uit de matchen die iemand speelde (±95%). De site meldt dit
  zelf met een gele melding.
- **Fases:** de federatie hangt alle fases onder de reeks: reguliere competitie, groepen oost/west,
  tweede fase top/bottom, kwalificatie, play-offs, promotie/degradatie en beker. `scripts/fases.py`
  leidt de fase af uit de naam van de ronde; op de site kan je erop filteren. Promotie/degradatie-
  matchen staan bij de hogere reeks maar bevatten ook ploegen van de lagere reeks.
- **Jeugdcategorieën:** tot en met 2011-12 U12, U15 en U18; vanaf 2012-13 U13, U16 en U19. Ze
  blijven aparte reeksen; selecteer beide om een leeftijdsgroep over die grens te volgen.
- **Correcties op de bron:** een match die twee keer ingevoerd is (zelfde ronde, datum, ploegen en
  score) telt één keer, zonder de forfaitkopie, zoals in het klassement van de federatie; een lege
  dubbele kopie van een gespeelde match wordt verborgen; tijdstippen ingevoerd als lopende matchtijd
  worden omgerekend; gemiste strafslagen met een achtergebleven straftype tellen niet als straf.
- **Tabbladen (v1.6.0):** Overzicht (met laatste speeldag, vorm, datadekking), Klassement (officieel
  per fase; thuis/uit en eigen periode = analytische rangschikking), Matchen (+ kalender .ics),
  Ploegen (bij één ploeg: ploegdashboard met Overzicht, Aanval, Verdediging, Special teams, Wedstrijdverloop, Tijd, Spelers, Evolutie, Kalender, Tegenstanders en Historiek, favoriete ploeg en afdrukken; anders ook Ploegen vergelijken), Clubs, Spelers, Keepers, Straffen, Arbitrage,
  Scheidsrechters (lijst, duo's, profielen), Spelersprofiel (records, tegenstanders, vergelijken)
  en Historiek (trends, reeksen vergelijken, kampioenen, titels, records over alle seizoenen).
  Klassement toont per reeks eerst de eindstand (v1.7.0). Straffen toont per strafcode welke spelers
  en ploegen het grootste aandeel hebben (v1.7.2), en per seizoen vergelijkbare strafcategorieën of
  strafcodes per 100 matchen met de IFF-spelregeledities gemarkeerd (v1.9.0). Scheidsrechters tonen
  verwacht per match, het verschil, een waarschuwing onder 20 matchen, duo-profielen en een CSV-export
  voor het scheidsrechterscomité (v1.9.0). Bovenaan staat een globale zoekbalk (v1.8.0).
- **Deelbare links:** het tabblad en de filters staan in het adres, bv.
  `#klassement?s=29&r=Adults%20D1`; ook een open match (`m=`), een profiel (`p=`, `sr=`, `duo=`),
  de zoekterm (`q=`), het minimum (`min=`), de sortering (`o=`), de strafcode (`code=`) en de club
  (`club=`). *Kopieer link* zet dat adres op het klembord; *Wis filters* zet alles terug op het
  huidige seizoen.
- **Niveau:** Senioren (alle herenreeksen), Jeugd (U-reeksen), Dames, Beker. Een selectie over
  meerdere niveaus krijgt een melding.
- **Eindstand en kampioenen (v1.7.0):** elke build haalt met één leesverzoek de prijzenlijst van de
  federatie op (`public_prizelist_get`, kampioen, tweede, derde, topschutter, beste keeper per
  reeks; dezelfde gegevens als "Trophies & Achievements" op floorballbelgium.be). Die staat compact
  in `meta.json` (`prijzen`: reeks-id, code, ploeg- of speler-id); namen komen altijd uit het eigen
  register, dus de privacyregels gelden ook voor prijswinnaars. Een prijs voor een ploeg die niet in
  die reeks speelde (fout in de lijst) wordt genegeerd en gelogd. Ontbreekt de lijst of een plaats,
  dan leidt de site af uit de uitslagen (play-offschema of klassement) en zegt dat erbij.
  Antwoordt de API niet, dan blijft de vorige lijst staan.
- **Eindrangschikking:** officieel podium, dan de overige play-offploegen, dan de reguliere
  competitie. Play-offs en promotie/degradatie met vier ploegen over twee speeldagen worden als
  schema getoond (halve finales, finale, match om de 3e plaats).
- **Volgend seizoen (promotie/degradatie):** vastgesteld uit de reeks waarin de ploeg het volgende
  seizoen effectief speelt (↑ hoger, ↓ lager, = zelfde, → herindeling als een reeks verdwijnt,
  "niet ingeschreven"). Promotie/degradatie-, beker- en kwalificatiematchen tellen daarvoor niet.
  Een ploeg die van naam verandert, lijkt te stoppen: voeg spellingvarianten toe in
  `config/ploegnamen.json`.
- **Fasecorrectie:** een ronde die "Play-offs" heet maar de officiële kampioen niet bevat (bv.
  2017-18), is promotie/degradatie.
- **Ploegidentiteit:** een ploeg is een naam **binnen een categorie** (Senioren, Dames, U19, U16,
  U13, U10; de beker hoort bij de senioren). Een jeugd- of damesploeg met dezelfde naam als de
  eerste ploeg krijgt de categorie erbij, bv. "Juventus Floorball Club (U16)". De eerste ploeg blijft
  één ploeg over promoties en degradaties heen.
- **Klassement:** officieel klassement per fase, met dezelfde volgorde als de federatie: punten,
  overwinningen, onderling resultaat (als de betrokken ploegen even vaak tegen elkaar speelden),
  doelsaldo, gemaakte goals. Getoetst aan de volgorde van de federatie: 179 van de 185 fases
  identiek; de rest zijn de onderbroken seizoenen 2019-20 en 2020-21 en fases die nog bezig zijn.
  Met een periode of "gespeelde score bij forfait" is het een analytische rangschikking.
- **Scheidsrechters:** per match de twee scheidsrechters (`command: "referee"`; de federatie
  registreert ze pas vanaf 2013-14, en ook daarna niet bij elke match) en de
  aangeduide club. Een bestaande publicatie krijgt ze stapsgewijs: elke dagelijkse run vult 300
  oudere matchen aan (meest recente eerst, enkel vanaf 2013-14); een grotere historische aanvulling
  start je manueel met het veld *scheidsrechters_aanvullen* (max. 4.000 per run). Een match die al
  opgehaald werd (ook zonder scheidsrechters) wordt nooit opnieuw gevraagd. Scheidsrechters komen uit hetzelfde register als spelers: dezelfde
  privacyregels gelden (initialen voor mogelijk minderjarigen, privéprofiel); een verwijderde
  persoon wordt als scheidsrechter weggelaten. De API geeft "id -1, N/A" als er geen (tweede)
  scheidsrechter is: dat is geen persoon en wordt niet bewaard (vóór v1.7.1 wel, als
  "Scheidsrechter -1"; de volgende run ruimt dat op). "RDG" bij de aangeduide club is de
  scheidsrechtersgroep van de federatie, geen club.
- **Powerplay:** "PP-goals per straf" = powerplaygoals gedeeld door de 2- en 5-minutenstraffen van de
  tegenstander. Dat is géén percentage geslaagde powerplays: de bron zegt niet wanneer een straf
  eindigt of of een goal ze beëindigde.
- **Datadekking:** Overzicht → *Datadekking per seizoen* toont per soort gegevens het aantal matchen
  waarvoor ze bestaan (verslag, opstelling, tijden, keepers, scheidsrechters, club). Ontbrekende
  gegevens tellen nergens als nul.
- **Clubs:** de club van elke ploeg komt uit de wedstrijdgegevens (`club_home_id`/`club_away_id`),
  de clubnaam uit de clublijst van de federatie (enkel id en naam worden bewaard). Clubs die niet meer
  in die lijst staan, krijgen de meest typische naam van hun ploegen. Het tabblad *Clubs* negeert de
  ploegfilter.
- **Arbitrage:** sinds 2022-23 vermeldt de federatie per match de club die aangeduid werd om te
  fluiten (`designated_referee`). Soms staan daar ook namen van scheidsrechters; `scripts/refclub.py`
  houdt enkel de club (of RDG) over en laat een onbekende waarde leeg. *Straffen naar stand* rekent
  de speeltijd per stand uit de tijdstippen van de goals, enkel voor matchen waarvan alle goals met
  tijdstip en ploeg bekend zijn; de periodeduur per reeks wordt afgeleid uit de verslagen.
- **Wedstrijdverloop en onderlinge duels (Ploegen):** eerste goal, stand na 2 periodes (uit de
  periodescores), nipte matchen (eindscore ≤ 1 goal verschil) en goals in de laatste 5 minuten.
  Forfaits tellen hier niet mee, behalve in de onderlinge duels (als 0-5).
- **Gecombineerde goalcodes** (bv. `PP+WG`) tellen voor elk deel mee (hier: powerplaygoal).
- **Gecontroleerd tegen de federatie (21/12/2026, alle reeksen en seizoenen):**
  - topschutters: 17.404 regels in 253 rondes; op 7 na identiek of enkel verschillend door een eigen
    eigenaardigheid van de federatie (oude seizoenen: goals in de assistkolom). De 7: 6 door de dubbel
    ingevoerde match hierboven (de federatie telt die dubbel), 1 verwisselde goal/assist in de bron;
  - klassementen: 1.420 regels in 192 rondes, 1.340 identiek. De rest: kwalificatie- en play-
    offrondes waarvoor de federatie geen klassement berekent, haar L-kolom die forfaits dubbel telt,
    één forfait van 13/12/2026 dat zij nog niet verwerkte, en één match met goals in de verkeerde kolom;
  - keepers (sinds 2020-21): 1.126 regels, 1.027 identiek; de rest verschilt meestal 1-3 tegengoals
    tussen de opstelling en de keeperslijst van de federatie zelf.

**API-gebruik:**
- Enkel de leesverzoeken die floorballbelgium.be zelf ook doet. De bodies bevatten enkel `id`,
  `command` en dergelijke; er wordt geen login gebruikt en geen persoonsgegevens verstuurd.
- Snelheid: één verzoek tegelijk, maximaal 1 per seconde. Antwoordt de server trager dan 2 s, dan
  wordt de pauze groter (tot 10 s). Retry-After wordt gerespecteerd; bij 401/403/407/429 of 8 mislukte
  verzoeken op rij stopt de run. De User-Agent noemt het project en zijn GitHub-adres. Elke run logt
  het aantal verzoeken, fouten en antwoordtijden (zonder ids of inhoud).
- Normale dagelijkse update: enkel nieuwe en recente matchen (± enkele tientallen verzoeken) plus
  maximaal 300 matchen historische aanvulling. Grote aanvullingen enkel manueel.
- Tijdelijke fouten (time-out, 5xx) worden opnieuw geprobeerd met exponentiële backoff: 2, 4, 8 en
  16 s.
- Bij 401, 403 of 429 stopt de hele run meteen.
- Omvang: een gewone update telt ± 90 tot 150 verzoeken, de eenmalige volledige opbouw ± 13.500.

---

## 10. Beveiliging

- **Minimale rechten:**
  - standaard `permissions: {}`;
  - *build*: enkel `contents: read` en `issues: read` (werkpunten lezen). De build draait eerst alle
    tests en syntaxcontroles; faalt er één, dan wordt niets gepubliceerd;
  - *deploy*: enkel `pages: write` en `id-token: write`;
  - *tests*: enkel `contents: read`;
  - *startpunten* (eenmalig, manueel): `contents: read` en `issues: write`.
  De workflows schrijven nooit naar de code van de repository.
- **Vastgepinde Actions:** enkel officiële `actions/*`, vastgepind op een commit-SHA (met de
  versie in commentaar): `checkout`, `upload-pages-artifact`, `deploy-pages`. Python en Node komen
  van de runner zelf, zonder extra pakketten.
- `persist-credentials: false` bij checkout: het token blijft niet achter op de runner.
- **XSS:** alle tekst uit de API wordt bij het tonen ge-escaped (centrale functie `esc()`), en
  getallen worden zowel bij de omzetting als in de browser naar echte getallen gedwongen. Getest met
  kwaadaardige ploeg-, speler-, zaal-, reeks- en codenamen in alle weergaven: niets wordt uitgevoerd
  of als HTML ingevoegd, ook niet zonder CSP.
- **Content Security Policy** (via een meta-tag, want GitHub Pages laat geen headers toe):
  - `default-src 'none'`
  - `script-src 'self'`: geen inline scripts, niets van buiten
  - `connect-src 'self'`
  - `style-src 'self' 'unsafe-inline'`: nodig voor de staafgrafieken; stijlen voeren geen code uit
  - `base-uri 'none'`, `form-action 'none'`, `object-src 'none'`

  Daarnaast staat `referrer` op `no-referrer`.
- **Enkel de bedoelde bestanden worden gepubliceerd:** een vaste lijst (`index.html`, `app.js`,
  `privacy.html`, `privacy.js`, `werkpunten.html`, `werkpunten.js`, `robots.txt`, `regels.json`,
  `versies.json`) plus databestanden die aan een vast naamschema
  voldoen. Scripts, configuratie, tests en tijdelijke bestanden worden nooit gepubliceerd, en de
  build controleert dat.
- **Geen geheimen in de repository.** Het enige secret is `VERBORGEN_SPELERS`, en dat bevat geen
  wachtwoorden of tokens.
- **Pull requests van forks** krijgen geen secrets en publiceren niets. Alleen de tests draaien,
  na jouw goedkeuring.
- **Toegang voor hulpmiddelen** (bv. Claude): geef enkel toegang tot deze ene repository. Bij de
  GitHub-app kies je *Only select repositories*, en nooit *All repositories*.

---

## 11. Werkpunten en versies

De pagina **Werkpunten, vragen en versies** (`werkpunten.html`, link onderaan de site) toont wat
nog uit te klaren is, waar input voor nodig is, wat afgewerkt is en wat elke versie veranderde.

- **Bron = GitHub Issues** van deze repository. Bij elke build leest de workflow de issues met het
  eigen token (enkel `issues: read`) en publiceert alleen nummer, titel, soort, labels, status en
  datums. De naam van de indiener en de tekst van het issue komen niet op de site.
- **Toevoegen:** de knop *Nieuw werkpunt op GitHub* opent het formulier (soort + beschrijving). Een
  gratis GitHub-account is nodig. Zonder account mailt men naar het contactadres; de beheerder maakt
  het issue dan aan.
- **Afvinken:** een issue sluiten als *Completed* = afgewerkt (✓), als *Not planned* = niet
  uitgevoerd. Zichtbaar na de volgende run (dagelijks, of start de workflow manueel).
- **Verbergen:** geef een issue het label `verborgen` (spam, persoonsgegevens); het verdwijnt dan
  van de site. Verwijderen kan op GitHub zelf.
- **Startlijst:** zolang er geen koppeling is (lokale build, voorbeeld), toont de pagina
  `config/startpunten.json`. De workflow *Startpunten aanmaken* zet die lijst eenmalig om naar
  issues; titels die al bestaan worden overgeslagen.
- **Versielog:** `site/versies.json`, nieuwste versie bovenaan. Het nummer van de nieuwste versie
  staat ook onderaan de site.
- **Is GitHub onbereikbaar** tijdens een run, dan blijft de vorige lijst staan; de data-update gaat
  gewoon door.
- Issues worden niet bij elke wijziging opnieuw gepubliceerd (dat zou bij spam telkens de
  federatie-API belasten); de lijst volgt het gewone updateschema.

---

*Licentie: de code valt onder de MIT-licentie (zie `LICENSE`). De wedstrijdgegevens vallen daar
niet onder; die blijven eigendom van Floorball Belgium.*
