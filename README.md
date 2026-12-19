# V en V '68 2 — Coach-app

Opstelling maken, wedstrijd bijhouden en seizoensstatistieken, voor meerdere coaches tegelijk.
Statische PWA (GitHub Pages) met Supabase als gezamenlijke database en IndexedDB als offline cache.
Geen buildstap en geen pakketten in de app.

## Wedstrijdprogramma
`data/wedstrijden.json` en `icons/clubs/` komen van [venv68.nl](https://www.venv68.nl/256/uitslagen--programma/).
Handmatig bijwerken: `npm run wedstrijden`. Na publicatie doet `.github/workflows/wedstrijden.yml` dit elke dag,
zonder dat er een computer aan hoeft te staan. De app leest alleen het eigen bestand.

- Het officiële wedstrijdnummer is de sleutel: een nieuwe datum is een verplaatsing, geen nieuwe wedstrijd.
- Uitslagen komen van de clubsite en staan in de keuzelijst. Ze tellen niet mee in de spelerscijfers; die komen
  alleen uit jullie eigen registraties.
- Lukt ophalen niet, dan blijft het vorige bestand staan. De beveiliging van de clubsite (Cloudflare) weigert
  sommige programma's; vanaf GitHub is dat nog niet uitgeprobeerd. Start de workflow na publicatie één keer met de hand
  (tabblad **Actions** → *Run workflow*). Lukt het daar niet, draai dan af en toe `npm run wedstrijden` en push.
- Vraag de club even of dagelijks ophalen en het tonen van de clublogo's goed is.

- Voor coaches: [docs/handleiding.html](docs/handleiding.html)
- Eenmalige database-inrichting: [docs/SUPABASE.md](docs/SUPABASE.md)

Zolang `js/config.js` leeg is werkt de app zonder inloggen, met gegevens alleen op dat apparaat.

## Publiceren op GitHub Pages
Gebruik een **nieuwe** repository, zodat de bestaande opstellingspagina blijft staan.

1. Maak op GitHub een lege repository, bijvoorbeeld `vv68-coach`.
2. In deze map:
   ```sh
   git add .
   git commit -m "Coach-app"
   git remote add origin https://github.com/<gebruikersnaam>/vv68-coach.git
   git push -u origin main
   ```
3. Repository → **Settings** → **Pages** → *Deploy from a branch* → `main` / `(root)`.
4. Na een paar minuten staat de app op `https://<gebruikersnaam>.github.io/vv68-coach/`.

De spelersnamen in `js/model.js` zijn in een openbare repository voor iedereen zichtbaar, net als nu in de bestaande pagina.

Na een wijziging is opnieuw pushen genoeg; telefoons halen de nieuwe versie op zodra ze online zijn.
Voeg je een nieuw bestand toe, zet het dan ook in de lijst in `sw.js`.
Haal eerst op met `git pull`: de workflow voegt zelf wijzigingen toe.

## Lokaal draaien en testen
```sh
npm start              # http://localhost:8068
npm install            # alleen voor tests (PGlite: Postgres in WebAssembly)
npm test               # rekenregels, synchronisatie en database (RLS)
npm run test:browser   # Chrome: telefoon, desktop, offline, twee coaches
```

## Opbouw
| Bestand | Inhoud |
|---|---|
| `js/engine.js` | wedstrijdklok en herberekening uit gebeurtenissen |
| `js/planner.js` | slimme opstelling en wisselschema |
| `js/stats.js` | seizoenscijfers |
| `js/sync.js` | samenvoegen en conflicten |
| `js/store.js`, `js/cloud.js` | opslag, synchronisatie, inloggen |
| `js/fixtures.js`, `tools/wedstrijden.mjs` | wedstrijdprogramma koppelen en ophalen |
| `js/ui/` | schermen |
| `supabase/schema.sql` | tabellen, Row Level Security en functies |

## Hoe synchroniseren werkt
- Iedere speler, wedstrijd en gebeurtenis is een eigen record met een versienummer.
- Schrijven kan alleen via `push_changes`; die weigert een verouderde versie. De app voegt dan samen, of vraagt de coach te kiezen als beiden hetzelfde wijzigden.
- Opnieuw versturen is onschadelijk, dus een weggevallen verbinding geeft geen dubbele registraties.
- De app haalt elke 4 seconden (tijdens een wedstrijd) of 12 seconden wijzigingen op.

## Keuzes die je kunt aanpassen
- Startposities zijn afgeleid van de opstelling in de oude app. De vier bankspelers hebben nog geen positie.
- "4-3-3 aanvallend" is de 4-3-3B uit de oude app, "vlak" is de 4-3-3A; "verdedigend" (punt naar achteren) is nieuw.
- Blessuretijd telt niet mee voor speelminuten.
