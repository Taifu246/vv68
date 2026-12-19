# Supabase eenmalig inrichten

Ongeveer een kwartier werk. Menunamen kunnen iets afwijken als Supabase zijn dashboard wijzigt.

## 1. Project maken
1. Ga naar https://supabase.com, maak een account en kies **New project** (gratis plan).
2. Naam bijvoorbeeld `vv68-coach`, regio in Europa. Bewaar het databasewachtwoord in een wachtwoordmanager; de app heeft het niet nodig.

## 2. Database aanmaken
1. Open **SQL Editor** → **New query**.
2. Plak de hele inhoud van `supabase/schema.sql` en klik **Run**. Onderaan hoort `Success` te staan.

## 3. Openbaar aanmelden uitzetten
**Authentication** → **Sign In / Providers**: zet **Allow new users to sign up** uit. E-mail als provider blijft aan.

## 4. Coaches uitnodigen
Voor iedere coach twee stappen:

1. In de SQL Editor:
   ```sql
   select public.invite_coach('coach@voorbeeld.nl', 'Voornaam');
   ```
2. **Authentication** → **Users** → **Add user** → **Create new user**: hetzelfde e-mailadres, een tijdelijk wachtwoord, en **Auto Confirm User** aan.

Geef de coach het tijdelijke wachtwoord. Wijzigen kan in de app: *tandwiel → Account → Wachtwoord wijzigen*.
Er worden geen e-mails verstuurd, dus een eigen mailserver is niet nodig.

## Zonder inloggen: de teamlink
In plaats van een account per coach (stap 4) kan één gezamenlijk account:

1. `select public.invite_coach('team@vv68.example.com', 'Coach');`
2. **Add user** met dat e-mailadres, **Auto Confirm User** aan, en als wachtwoord een lange teamcode (minstens 20 letters en cijfers).
3. Stuur de coaches `https://<gebruikersnaam>.github.io/<repository>/#team=<teamcode>`. Openen is genoeg.
   Vanaf het beginscherm (iPhone) kan de app de link nog een keer vragen: plak hem dan in het veld.

Wie de link heeft, kan bij de teamgegevens. Zet hem daarom nooit op GitHub of een openbare plek.
Uitgelekt of een coach gestopt? Voer uit, met een nieuwe code, en stuur de nieuwe link rond:
```sql
update auth.users set encrypted_password = extensions.crypt('NIEUWE-CODE', extensions.gen_salt('bf')) where email = 'team@vv68.example.com';
delete from auth.sessions where user_id = (select id from auth.users where email = 'team@vv68.example.com');
```
Telefoons met de oude koppeling houden hooguit nog een uur toegang.

## 5. De app koppelen
1. Kopieer in Supabase onder **Project Settings** de **Project URL** (`https://….supabase.co`) en onder **API Keys** de **Publishable key** (`sb_publishable_…`).
2. Vul beide in `js/config.js` in.

De publishable key mag openbaar zijn. **Zet nooit de secret- of service_role-key in de app of in GitHub.**

## 6. Controleren
1. Log op je eigen telefoon **als eerste** in. De gegevens van dat apparaat worden dan de teamgegevens.
2. Log op een tweede toestel in als andere coach: je ziet dezelfde spelers.
3. Wijzig de tegenstander op het ene toestel; binnen een kwart minuut staat hij op het andere.

Heb je de app al zonder koppeling gebruikt en wil je die gegevens houden, log dan op dát toestel als eerste in.
Is de database al gevuld, dan neemt een nieuw toestel de teamgegevens over (maak eerst een back-up als er lokaal iets staat dat je wilt houden).

## Beheer
| Wat | Hoe |
|---|---|
| Toegang intrekken | `select public.remove_coach('coach@voorbeeld.nl');` en daarna de gebruiker verwijderen onder Authentication → Users |
| Wachtwoord vergeten | `update auth.users set encrypted_password = extensions.crypt('tijdelijk-wachtwoord', extensions.gen_salt('bf')) where email = 'coach@voorbeeld.nl';` |
| Wie deed wat | In de app bij de wedstrijd, of tabel `changes` |

## Goed om te weten
- **Gratis projecten worden gepauzeerd** na ongeveer een week zonder gebruik (winterstop, zomer). Je krijgt vooraf een e-mail.
  In het dashboard kun je het project weer activeren. De app blijft ondertussen op de telefoons werken en synchroniseert daarna.
  Zie https://supabase.com/docs/guides/platform/free-project-pausing
- Het gratis plan is geen back-updienst: maak zelf af en toe een back-up in de app.
- Een ingetrokken coach kan niets meer ophalen of wijzigen. Wat al op diens telefoon stond, blijft daar tot diegene uitlogt.
- De inlogsessie staat in de browseropslag van het webadres. Andere pagina's op hetzelfde `gebruikersnaam.github.io`-adres kunnen daarbij; publiceer daar alleen code die je vertrouwt.
- De database bevat namen en speelgegevens van teamleden. Zet er niet meer persoonsgegevens in dan nodig.
