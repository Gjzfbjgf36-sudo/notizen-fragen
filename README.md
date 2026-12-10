# Notizen-Fragen

Eine Handschrift-Notiz-App für das iPad (läuft im Browser, nichts zu installieren) mit KI, die aus deinen Notizen gute **Fragen für den Unterricht** erzeugt.

- ✍️ Schreiben mit Apple Pencil, Radierer, Textmarker, Lasso, eigene Farben
- 📁 Bibliothek mit Ordnern, Favoriten, Papierkorb, Seitenleiste (wie GoodNotes)
- 📥 Import: PDF, Bilder, Textdateien und ZIP (Ordnerstruktur bleibt erhalten)
- ✨ KI-Fragen direkt neben der Seite (Niveau „Gut“ und „Sehr gut“)
- 💾 Alle Notizen bleiben **auf deinem Gerät** (IndexedDB), Backup als ZIP

## So nutzt du es mit deinem eigenen Konto (GitHub Pages)

1. Oben rechts auf **Fork** klicken.
2. In deinem Fork: **Actions** → „I understand my workflows, enable them“ klicken.
3. **Settings → Pages → Build and deployment → Source: „GitHub Actions“**.
4. **Actions → „Auf GitHub Pages veröffentlichen“ → Run workflow**. Nach 1–2 Minuten steht die Adresse unter **Settings → Pages**, meist `https://<dein-name>.github.io/<repo-name>/`.
5. Die Adresse in Safari auf dem iPad öffnen, **Teilen → Zum Home-Bildschirm** (dann läuft sie wie eine App).
6. Beim ersten Start führt dich das **Onboarding** durch die KI-Einrichtung.

### KI einrichten – zwei Wege

| | Eigener API-Schlüssel | Claude-Abo (Pro/Max) über eigenen Server |
|---|---|---|
| Läuft auf GitHub Pages | ✅ ja | ❌ nein, braucht einen eigenen Rechner/Server |
| Abrechnung | pro Nutzung bei Anthropic (wenige Cent pro Anfrage) | über dein Abo |
| Aufwand | 2 Minuten | etwas Technik |

**Warum geht das Abo nicht direkt im Browser?** Anthropic erlaubt die Anmeldung per Abo nur in den eigenen Apps und im Claude-Code-Programm, nicht in fremden Webseiten. Deshalb gibt es den Server-Modus unten.

#### Weg 1: eigener API-Schlüssel (empfohlen)

1. Auf <https://console.anthropic.com> anmelden → **API Keys** → Schlüssel erstellen.
2. Dort unter **Billing** Guthaben aufladen und ein **monatliches Limit** setzen (z. B. 5 €), damit nichts aus dem Ruder läuft.
3. In der App im Onboarding **„Eigener API-Schlüssel“** wählen, Schlüssel einfügen, eine **Passphrase** vergeben, „Testen & speichern“.

#### Weg 2: Server-Modus mit Claude-Abo

Für Leute mit Pro/Max-Abo, die einen eigenen Rechner oder Server betreiben (z. B. einen kleinen VPS).

```bash
npm install -g @anthropic-ai/claude-code      # Claude Code installieren
claude setup-token                            # langlebiges Token für dein Abo erzeugen
APP_PASSWORD='dein-langes-passwort' \
CLAUDE_CODE_OAUTH_TOKEN='<das Token>' \
python3 server.py                             # Port 8787
```

Hinter einem HTTPS-Proxy (z. B. Caddy) betreiben, ein Beispiel für systemd liegt in `deploy/notizen-fragen.service.example`. Das Token und das Passwort stehen nur in der Umgebung des Servers, nie im Code. Im Onboarding **„Eigener Server“** wählen und im ✨-Dialog das Server-Passwort eingeben.

## Sicherheit (bitte lesen)

Kurzfassung: **Im Code steht kein Schlüssel, und es gibt keinen Server, der fremde Schlüssel sammelt.**

- Das Repository enthält **keinerlei Zugangsdaten**. Jede Person trägt ihren eigenen Schlüssel erst in der App ein.
- Der Schlüssel wird mit **AES-GCM** (Schlüsselableitung PBKDF2, 600 000 Runden) und **deiner Passphrase** verschlüsselt im Browser deines Geräts gespeichert. Die Passphrase wird nirgends gespeichert. Beim Start der App wird sie abgefragt, der entschlüsselte Schlüssel liegt nur im Arbeitsspeicher.
- Der Schlüssel geht **ausschließlich an `https://api.anthropic.com`**. Das erzwingt zusätzlich eine **Content-Security-Policy** (`connect-src`), die alle anderen Verbindungen blockiert.
- Es werden **keine Fremdskripte** geladen: pdf.js und JSZip liegen unter `public/vendor/`, es gibt keinen Tracker und kein CDN.
- Eingaben werden vor der Anzeige maskiert, Inline-Skripte sind per CSP verboten. Das erschwert das Einschleusen von Schadcode, der den Schlüssel auslesen könnte.
- Deine Notizen liegen nur lokal. An Anthropic gehen die Seiten, für die du Fragen erzeugst, **und** Seiten, die die App im Hintergrund zum „Lesen“ der Handschrift abschickt, sobald die KI eingerichtet ist und du schreibst (Vault/✨-Fenster). Wer das nicht will, wählt „Erstmal ohne KI“. Im Direkt-Modus liegen die gelesenen Texte lokal; im Server-Modus werden Seitenbilder und gelesene Texte auf **deinem** Server gespeichert (`daten/vault`).
- Ein **Fork gibt niemandem Zugriff auf deinen Schlüssel**: Er liegt im Browser-Speicher deines Geräts, nicht im Repository und nicht in GitHub.

Grenzen, die du kennen solltest:

- Wer dein **entsperrtes Gerät** benutzt, kann die KI benutzen. Wähle eine gute Passphrase und setze ein **Ausgabenlimit** in der Anthropic-Console.
- Wenn du auf eine **fremde Fork-Adresse** gehst, läuft dort fremder Code. Trage deinen Schlüssel nur in deiner eigenen, selbst veröffentlichten Kopie ein.
- Die Passphrase ist Pflicht (mindestens 8 Zeichen). Nur wenn der Browser keine Verschlüsselung anbietet (Seite nicht über https), würde der Schlüssel unverschlüsselt liegen – die App warnt dann.
- **GitHub Pages teilt den Speicher pro Konto:** Alle Projektseiten unter `https://<name>.github.io/…` haben denselben Browser-Ursprung. Ein anderes Repo desselben Kontos könnte den gespeicherten (verschlüsselten) Schlüssel und deine Notizen lesen oder austauschen. Veröffentliche diese App deshalb **mit einem eigenen GitHub-Konto bzw. einer Organisation, die sonst keine fremden Seiten hostet**, oder mit eigener Domain (Settings → Pages → Custom domain).
- Löschst du in Safari die Website-Daten, sind Schlüssel **und Notizen** weg. Mach regelmäßig ein **Backup** (🔑 KI-Einrichtung → Backup erstellen). Das Backup enthält den Schlüssel nicht.

Sicherheitslücken bitte als privaten Hinweis melden (siehe `SECURITY.md`).

## Entwickeln

```bash
cd public && python3 -m http.server 8000     # http://localhost:8000
```

Dateien: `public/index.html` (Oberfläche), `public/app.js` (Bibliothek, Zeichnen, Import), `public/direct.js` (KI im Browser, Onboarding, Schlüssel-Ablage, Backup), `public/vault.js` und `public/live.js` (Seiten lesen, Fragen-Fenster), `server.py` (optionaler Server-Modus).

## Lizenz

MIT, siehe `LICENSE`. Bibliotheken in `public/vendor/` haben eigene Lizenzen (`LIZENZEN.md`).
