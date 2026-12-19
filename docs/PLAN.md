# Plan V en V '68 2 — Coach-app

## Uit de bestaande app (behouden)
- Spelers: Rimmer, Lippe, Wieberen, Harmen, Auke Jan, Melle, Sieger, Jaap, Herman, Kees, Pieter; bank: Sjoerd, Oege, Stefan, Dyann.
- Formaties, verslepen/ruilen, bank, leiders, tegenstander, score, doelpunt, wissel, tijdlijn.
- Uitstraling: navy verloop, gestreept veld, blauw shirt met witte mouwen, rood keepersshirt, Montserrat, clublogo.

## Techniek
Statische site zonder buildstap of pakketten (ES-modules), IndexedDB, service worker.
- `js/model.js` posities, formaties, standaardgegevens
- `js/engine.js` klok + herberekening uit gebeurtenissen (puur)
- `js/stats.js` seizoenscijfers (puur)
- `js/planner.js` opstellingsgenerator en wisselschema (puur)
- `js/store.js` opslag, ongedaan maken, back-up
- `js/ui/*` schermen

## Rekenregels
- Alleen gebeurtenissen zijn de waarheid; minuten en score worden er steeds uit herberekend.
- Hele wedstrijdminuten. Blessuretijd telt niet mee voor speelminuten (45+2 = 45).
- Geplande wissels staan los van gebeurtenissen.
- Speeltijdpercentage = minuten / beschikbare minuten van wedstrijden waarbij de speler aanwezig was.
