# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Überblick

Rezept-Verwaltung (Node/Express + PostgreSQL, Vanilla-JS-Frontend), läuft als Docker-Stack auf der Synology (Portainer, Port 3020 → 3000, extern unter `APP_URL` hinter Reverse Proxy). Code, UI-Texte, Kommentare und Fehlermeldungen sind auf Deutsch, so beibehalten.

## Befehle

Es gibt kein Build, keinen Linter und keine Tests.

```bash
node .github/scripts/check-syntax.js         # Syntax-Check Backend + Inline-<script> der HTML-Seiten (läuft auch in CI)
cd app/backend && npm install && npm start   # node server.js, braucht erreichbare PostgreSQL (DB_HOST etc.)
```

## Deployment

Jeder Push auf `main`, der `app/` ändert, ist nach ca. 10 Minuten live:
1. `.github/workflows/docker.yml`: Job `check` (Syntax-Check), dann `build`: `app/Dockerfile` für linux/amd64 nach `ghcr.io/johannesscherbaum/rezepte` (Tags `latest`, `sha-<kurz>`). Nicht lokal auf dem Pi bauen.
2. Auf der NAS holt der Watchtower aus dem **Stallmanager-Stack** (nickfedor/watchtower, Label-Modus, alle 5 Min.) das neue Image und startet `rezepte-app` neu. Dafür trägt die App das Label `com.centurylinklabs.watchtower.enable=true`; die DB nicht. Keinen eigenen Watchtower in diesen Stack aufnehmen.

Der Code steckt im Image, gemountet wird nur `/data` (Bilder). Schemaänderungen in `initDb()` laufen beim Containerstart automatisch, deshalb müssen sie idempotent und abwärtskompatibel sein. Einen Syntaxfehler fängt CI ab, Laufzeitfehler nicht. Rollback: auf der NAS Watchtower im Stallmanager-Stack stoppen, dann `APP_TAG=sha-<kurz>` für den Rezepte-Stack setzen.

## Arbeitsweise mit Issues

Wie beim Stallmanager:
- Umgesetzt werden Issues mit Label `approved` (`gh issue list --label approved`), sofern sie noch nicht `in review` sind.
- Nach jeder abgeschlossenen Aufgabe ohne Rückfrage committen und auf `main` pushen. Commit-Stil: Conventional Commits auf Deutsch (`feat: …`, `fix: …`), kurzer Body, `Refs #<nr>`. Vor dem Push kurz zusammenfassen, was geändert wurde.
- Danach den CI-Lauf abwarten (`gh run watch`) und warten, bis die neue Version live ist (`/api/version` liefert den neuen Kurzhash). Dann im Issue einen Kommentar „## Umgesetzt: …“ schreiben (was sich ändert, aus Nutzersicht, plus Abschnitt „### So testest du“ mit nummerierten Schritten) und das Label `in review` setzen. Das Issue nicht schließen, das macht der Nutzer nach dem Test.
- Dem Nutzer Bescheid geben, dass das Issue umgesetzt und live ist (bei unbeaufsichtigten Läufen per Push-Benachrichtigung).
- Schlägt CI fehl: Fehler beheben und erneut pushen, kein Kommentar und kein Label vorher.

Secrets und instanzspezifische Werte (`SMTP_FROM`, `APP_URL`) kommen aus `app/.env` (Vorlage `app/.env.example`, nicht eingecheckt). Das Repo ist öffentlich: keine Passwörter, Mailadressen oder Domains in eingecheckte Dateien. `backup.sh` ist ein Synology-Task-Scheduler-Script (pg_dump per `docker exec` ohne Passwort, plus Bilder und Code nach `/volume1/Backups/rezepte`).

## Architektur

**Backend (`app/backend`)**
- `server.js` mountet alle Router. Mehrere Router teilen sich das Präfix `/api/recipes` (bulk, recipes, pdfImport, photoImport, markdownImport, rating); die Reihenfolge zählt (`bulk` steht vor `recipes`). Neue statische Pfade müssen vor einer `/:id`-Route registriert sein, sonst greift `/:id`. `/cook/*` liefert `cook.html`, alles andere `index.html` (SPA-Fallback). Bilder liegen unter `IMAGE_DIR` und werden als `/images` ausgeliefert.
- `db.js` → `initDb()` ist zugleich Schema und Migration: ein großer, idempotenter SQL-Block (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, Daten-Migrationen), der bei jedem Start läuft. Schemaänderungen dort anhängen und idempotent halten, es gibt kein Migrations-Tool. Beim ersten Start wird `admin` mit `ADMIN_PASSWORD` angelegt.
- Rohes SQL über den `pg`-Pool (`require('../db').pool`), kein ORM.

**Berechtigungsmodell (Multi-Tenancy über Gruppen)**
- Globale Rolle `users.role`: nur `admin` oder `member`. Die alten Rollen `readwrite`/`readonly` aus der README sind wegmigriert.
- Die eigentlichen Rechte hängen an `group_members.group_role` (`group_admin` | `readwrite` | `readonly`). `authMiddleware` (`middleware/auth.js`) prüft das JWT (Cookie `token` oder Bearer) und lädt bei jedem Request die Gruppe frisch aus der DB nach `req.user.group_id/group_role/group_name`. Pro User zählt effektiv nur eine Gruppe (`LIMIT 1`).
- Guards: `requireWriteAccess`, `requireAdminOrGroupAdmin`, `requireRole`, `optionalAuth` (für öffentliche Endpunkte).
- Sichtbarkeit von Rezepten: eigene `group_id` + per `recipe_shares` an die Gruppe geteilte Rezepte; nicht eingeloggt nur `is_public = TRUE`. Soft Delete über `recipes.deleted_at`, Queries müssen `deleted_at IS NULL` filtern. Kategorien sind pro Gruppe (`categories.group_id`, Slugs mit Suffix `-g<id>`).

**KI-Importe (Anthropic API)**
Direkte `axios`-Aufrufe an `https://api.anthropic.com/v1/messages`, kein SDK. Die Modell-IDs sind verstreut: `services/crawler.js` (URL-Import, fest verdrahtet), `routes/misc.js` (fest verdrahtet), `routes/pdfImport.js`, `photoImport.js`, `markdownImport.js` (über `CLAUDE_MODEL` mit Fallback). Bei einem Modellwechsel alle Stellen anpassen. Bildsuche über Pexels (`PEXELS_API_KEY`), Mails per SMTP/Brevo (`services/mailer.js`).

**Frontend (`app/frontend/public`)**
Kein Build, kein Framework. `index.html` ist die komplette SPA (~4000 Zeilen, CSS + ein `<script>`-Block mit globalem State `S` und Helper `api(path, opts)` für `/api`-Calls mit Cookies). `cook.html` ist die Kochansicht, `public.html` die öffentliche Rezeptansicht.
