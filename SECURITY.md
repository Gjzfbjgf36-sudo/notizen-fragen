# Sicherheit

## Lücke melden
Bitte nicht öffentlich als Issue. Nutze auf GitHub **Security → Report a vulnerability** (private Meldung). Wenn du aus Versehen einen API-Schlüssel irgendwo veröffentlicht hast: sofort in der Anthropic-Console widerrufen.

## Grundsätze
- Kein Schlüssel, Token oder Passwort im Repository (`.gitignore` schließt `.env`, `*.key`, `daten/` aus).
- API-Schlüssel nur verschlüsselt (AES-GCM + PBKDF2) im Browser des Nutzers, Verbindung nur zu `api.anthropic.com` (Content-Security-Policy).
- Keine Fremdskripte, alle Bibliotheken liegen in `public/vendor/`.
- Server-Modus: Passwort-Vergleich zeitkonstant, Geheimnisse nur über Umgebungsvariablen.

## Vor jedem Commit prüfen
```bash
git grep -nE "sk-ant-[A-Za-z0-9_-]{20,}|CLAUDE_CODE_OAUTH_TOKEN=[A-Za-z0-9]"
```
Der Befehl darf nichts Echtes finden.
