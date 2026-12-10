#!/usr/bin/env python3
"""Notizen-Fragen: liefert die Web-App aus und beantwortet /api/fragen ueber das Claude-Abo
(Claude Code CLI, angemeldet per CLAUDE_CODE_OAUTH_TOKEN) - keine API-Abrechnung noetig.
Start: APP_PASSWORD=... CLAUDE_CODE_OAUTH_TOKEN=... python3 server.py"""
import base64, json, os, re, shutil, subprocess, tempfile, threading, hmac
from datetime import date
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler

HIER = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("PORT", "8787"))
PASSWORT = os.environ.get("APP_PASSWORD", "")
CLAUDE_BIN = os.environ.get("CLAUDE_BIN") or shutil.which("claude") or "/usr/bin/claude"
TOKEN = os.environ.get("CLAUDE_CODE_OAUTH_TOKEN", "")
MODELL = os.environ.get("MODELL", "sonnet")
LIMIT = int(os.environ.get("TAGESLIMIT", "60"))
DATEN = os.environ.get("DATEN", os.path.join(HIER, "daten"))
lock = threading.Lock(); nutzung = {}
lese_sem = threading.Semaphore(2)
VAULT = os.path.join(DATEN, 'vault')
class _FullMatch:
    def __init__(s, p): s.p = re.compile(p)
    def match(s, v): return s.p.fullmatch(v)
ID = _FullMatch(r'[A-Za-z0-9]{4,24}')
vlock = threading.Lock()   # Lese-/Schreibzugriffe auf die Vault-Dateien

def schreibe(pfad, obj):
    t = pfad + '.tmp'
    with open(t, 'w') as h: json.dump(obj, h, ensure_ascii=False)
    os.replace(t, pfad)

LEVELS = {
    "gut": "GUT (Anforderungsbereich II): Zusammenhaenge erklaeren, Begruendungen, Vergleiche, Ursache-Wirkung. Fragen, die zeigen, dass man das Thema verstanden hat, nicht nur auswendig kann.",
    "sehrgut": "SEHR GUT (Anforderungsbereich III): Transfer, Bewertung, Kritik, Grenzen der Aussage, Uebertragung auf neue Situationen, Widersprueche, 'Was waere, wenn ...'. Fragen, mit denen man sich im Unterricht klar abhebt.",
}

def prompt_bauen(b, dateien, notizen=None):
    stufen = [s for s in b.get("stufen", ["gut", "sehrgut"]) if s in LEVELS]
    try: anzahl = min(max(int(b.get("anzahl", 5)), 1), 15)
    except Exception: anzahl = 5
    bilder = "\n".join(f"- {d}" for d in dateien)
    quelle = (f"Seine eigenen Notizen (aus GoodNotes abgeschrieben) stehen hier:\n\n{notizen}\n" if notizen is not None else
              f"Seine eigenen Notizen (Handschrift aus GoodNotes) liegen als Bilder vor. Lies jedes dieser Bilder mit dem Read-Werkzeug:\n{bilder}\n")
    return f"""Du hilfst einem Schueler (Abiturjahrgang, Deutschland), im Unterricht mitzuarbeiten. {quelle}
Fach/Thema (falls angegeben): {str(b.get('fach') or 'unbekannt, aus den Notizen ableiten')[:200]}
{('Besonderer Fokus: ' + str(b['fokus'])[:300]) if b.get('fokus') else ''}
Formuliere Fragen, die der Schueler der LEHRKRAFT im Unterricht stellt, um sich muendlich besser zu beteiligen und positiv aufzufallen (Mitarbeitsnote). Die Fragen richten sich also an die Lehrerin/den Lehrer: hoeflich und respektvoll, ohne direkte Anrede mit du oder Sie (z. B. 'Koennte man sagen, dass ...?', 'Wie laesst sich erklaeren, dass ...?', 'Inwiefern ...?', 'Gilt das auch fuer ...?'). Sie zeigen, dass der Schueler zugehoert, mitgedacht und die Notizen verstanden hat, und sollen ein gutes Unterrichtsgespraech anstossen, ohne die Lehrkraft vorzufuehren oder zu belehren. Sie muessen sich klar auf den Inhalt der Notizen beziehen, duerfen nichts voraussetzen, was dort nicht steht, und muessen natuerlich klingen, wie ein Schueler sie sagen wuerde (kein Lehrbuchdeutsch, nicht belehrend, nicht ueberheblich).

Niveaustufen:
{chr(10).join('- ' + LEVELS[s] for s in stufen)}

Erzeuge je Stufe genau {anzahl} Fragen. Keine Dubletten, keine Ja/Nein-Fragen, keine reinen Wissensabfragen.
Antworte NUR mit gueltigem JSON, ohne Markdown:
{{"thema":"kurzes erkanntes Thema","fragen":[{{"stufe":"gut"|"sehrgut","frage":"...","warum":"1 Satz: warum die Frage gut ankommt","antwort":"knappe erwartbare Antwort/Hinweis, 1-3 Saetze","bezug":"worauf in den Notizen sie sich stuetzt"}}]}}
Wenn die Notizen unleserlich oder zu duenn sind: {{"thema":"","fragen":[],"hinweis":"..."}}"""


# ---------- Vault: Handschrift einmal lesen, Text dauerhaft speichern ----------
def vdir(nb):
    d = os.path.join(VAULT, nb); os.makedirs(d, exist_ok=True); return d

def vlesen(nb):
    d = vdir(nb); out = {}
    for f in os.listdir(d):
        if f.endswith(".json") and not f.startswith("_"):
            try:
                with open(os.path.join(d, f)) as h: out[f[:-5]] = json.load(h)
            except Exception: pass
    return out

def claude_lauf(prompt, tmp=None, modell=None, timeout=280):
    home = os.path.join(DATEN, "claude-home"); os.makedirs(home, exist_ok=True)
    env = {"PATH": "/usr/local/bin:/usr/bin:/bin:" + os.path.dirname(CLAUDE_BIN), "HOME": home if TOKEN else os.environ.get("HOME", home)}
    if TOKEN: env["CLAUDE_CODE_OAUTH_TOKEN"] = TOKEN
    tools = ["--tools", "Read", "--allowedTools", f"Read({tmp}/**)", "--add-dir", tmp] if tmp else ["--tools", ""]
    try:
        p = subprocess.run([CLAUDE_BIN, "-p", "--output-format", "json", "--model", modell or MODELL, *tools],
                           input=prompt, capture_output=True, text=True, timeout=timeout, env=env, cwd=tmp or home)
    except subprocess.TimeoutExpired:
        return None, (504, "Claude hat zu lange gebraucht - weniger Seiten auf einmal.")
    try:
        data = json.loads(p.stdout); text = data.get("result") or ""
        if data.get("is_error") or not text: raise ValueError(text or "leer")
    except Exception:
        return None, (502, "Claude hat nicht geantwortet (Abo-Limit erreicht oder Anmeldung abgelaufen).")
    m = re.search(r"\{[\s\S]*\}", text)
    try: return json.loads(m.group(0) if m else text), None
    except Exception: return None, (502, "Antwort nicht lesbar")

def lesen(b):
    nb = str(b.get("nb", ""))
    if not ID.match(nb): return 400, {"fehler": "Notizbuch-ID fehlt"}
    seiten = [x for x in (b.get("seiten") or [])[:5] if ID.match(str(x.get("id", ""))) and x.get("daten")]
    if not seiten: return 400, {"fehler": "Keine Seiten"}
    tmp = tempfile.mkdtemp(prefix="nf-", dir=DATEN if os.path.isdir(DATEN) else None)
    try:
        for x in seiten:
            try: raw = base64.b64decode(x["daten"])
            except Exception: return 400, {"fehler": "Bilddaten ungueltig"}
            with open(os.path.join(tmp, x["id"] + ".jpg"), "wb") as f: f.write(raw)
        liste = "\n".join(f"- {os.path.join(tmp, x['id'] + '.jpg')}" for x in seiten)
        prompt = f"""Lies jedes dieser Bilder mit dem Read-Werkzeug. Es sind handschriftliche Schulnotizen (GoodNotes) eines Schuelers:
{liste}

Schreibe den Inhalt jeder Seite moeglichst originalgetreu als Markdown ab (Deutsch/Franzoesisch/Englisch so wie geschrieben): Ueberschriften als #, Aufzaehlungen als -, Formeln als einfacher Text oder LaTeX, Tabellen als Markdown-Tabellen. Zeichnungen/Skizzen/Diagramme als [Skizze: kurze Beschreibung inkl. Beschriftungen]. Unleserliches als [?]. Nichts dazuerfinden, nichts erklaeren, nichts zusammenfassen.
Antworte NUR mit gueltigem JSON: {{"seiten":[{{"id":"<Dateiname ohne .jpg>","text":"<Markdown>"}}]}}"""
        with lese_sem:
            res, err = claude_lauf(prompt, tmp, timeout=280)
        if err: return err[0], {"fehler": err[1]}
        d = vdir(nb); name = str(b.get("nbName", ""))[:120]
        with open(os.path.join(d, "_meta.json"), "w") as f: json.dump({"name": name}, f)
        bekannt = {x["id"]: x for x in seiten}; fertig = {}
        for r in res.get("seiten", []):
            x = bekannt.get(str(r.get("id", "")))
            if not x: continue
            rec = {"hash": str(x.get("hash", ""))[:64], "n": int(x.get("n", 0)), "text": str(r.get("text", ""))[:40000], "zeit": date.today().isoformat()}
            with vlock: schreibe(os.path.join(d, x["id"] + ".json"), rec)
            fertig[x["id"]] = rec["hash"]
        return 200, {"gelesen": fertig}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

def vault_info(b):
    nb = str(b.get("nb", ""))
    if not ID.match(nb): return 400, {"fehler": "Notizbuch-ID fehlt"}
    d = vdir(nb)
    ordnung = b.get("ordnung")
    if isinstance(ordnung, dict):
        for sid, n in list(ordnung.items())[:500]:
            sid = str(sid); p = os.path.join(d, sid + ".json")
            if not ID.match(sid) or not os.path.isfile(p): continue
            try:
                n = int(n)
                with vlock:
                    with open(p) as h: rec = json.load(h)
                    if rec.get("n") != n:
                        rec["n"] = n
                        schreibe(p, rec)
            except Exception: pass
    v = vlesen(nb)
    out = {"seiten": {k: {"hash": r.get("hash", ""), "n": r.get("n", 0)} for k, r in v.items()}}
    if b.get("voll"):
        ids = b.get("ids")
        wanted = {str(i) for i in ids} if isinstance(ids, list) else None
        sel = sorted([r for k, r in v.items() if wanted is None or k in wanted], key=lambda r: r.get("n", 0))
        out["markdown"] = "\n\n".join(f"## Seite {r.get('n', 0)}\n\n{r.get('text', '')}" for r in sel)
    return 200, out

def fragen_aus_vault(b):
    nb = str(b.get("nb", "")); ids = [str(i) for i in (b.get("seitenIds") or []) if ID.match(str(i))][:40]
    v = vlesen(nb) if ID.match(nb) else {}
    sel = sorted([v[i] for i in ids if i in v], key=lambda r: r["n"])
    if not sel: return 400, {"fehler": "Diese Seiten sind noch nicht gelesen."}
    heute = date.today().isoformat()
    with lock:
        if nutzung.get(heute, 0) >= LIMIT: return 429, {"fehler": f"Tageslimit von {LIMIT} Anfragen erreicht."}
        if heute not in nutzung: nutzung.clear()
        nutzung[heute] = nutzung.get(heute, 0) + 1
    notizen = "\n\n".join(f"--- Seite {r['n']} ---\n{r['text']}" for r in sel)[:90000]
    prompt = prompt_bauen(b, [], notizen)
    res, err = claude_lauf(prompt, None, timeout=200)
    if err: return err[0], {"fehler": err[1]}
    return 200, res

def frage(b):
    heute = date.today().isoformat()
    with lock:
        if nutzung.get(heute, 0) >= LIMIT: return 429, {"fehler": f"Tageslimit von {LIMIT} Anfragen erreicht."}
        nutzung.clear() if heute not in nutzung else None
        nutzung[heute] = nutzung.get(heute, 0) + 1
    os.makedirs(DATEN, exist_ok=True)
    tmp = tempfile.mkdtemp(prefix="nf-", dir=DATEN)
    try:
        namen = []
        for i, d in enumerate((b.get("dateien") or [])[:20]):
            if d.get("typ") != "image/jpeg": continue
            pfad = os.path.join(tmp, f"seite{i+1}.jpg")
            with open(pfad, "wb") as f: f.write(base64.b64decode(d.get("daten", "")))
            namen.append(pfad)
        if not namen: return 400, {"fehler": "Keine Seiten uebergeben"}
        home = os.path.join(DATEN, "claude-home"); os.makedirs(home, exist_ok=True)
        env = {"PATH": "/usr/local/bin:/usr/bin:/bin:" + os.path.dirname(CLAUDE_BIN), "HOME": home if TOKEN else os.environ.get("HOME", home)}
        if TOKEN: env["CLAUDE_CODE_OAUTH_TOKEN"] = TOKEN
        try:
            p = subprocess.run([CLAUDE_BIN, "-p", "--output-format", "json", "--model", MODELL,
                                "--tools", "Read", "--allowedTools", f"Read({tmp}/**)", "--add-dir", tmp],
                               input=prompt_bauen(b, namen), capture_output=True, text=True, timeout=280, env=env, cwd=tmp)
        except subprocess.TimeoutExpired:
            return 504, {"fehler": "Claude hat zu lange gebraucht - weniger Seiten waehlen."}
        try:
            data = json.loads(p.stdout); text = data.get("result") or ""
            if data.get("is_error") or not text: raise ValueError(text or "leer")
        except Exception:
            return 502, {"fehler": "Claude hat nicht geantwortet (Abo-Limit erreicht oder Anmeldung abgelaufen)."}
        m = re.search(r"\{[\s\S]*\}", text)
        try: return 200, json.loads(m.group(0) if m else text)
        except Exception: return 502, {"fehler": "Antwort nicht lesbar"}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=os.path.join(HIER, "public"), **k)
    def log_message(self, *a): pass
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache"); self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY"); self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()
    def do_GET(self):
        if self.path.split("?")[0] == "/api/modus": return self.antwort(200, {"modus": "server"})   # Erkennung für das Onboarding
        super().do_GET()
    def do_POST(self):
        if self.path not in ("/api/fragen", "/api/lesen", "/api/vault"): return self.send_error(404)
        try:
            n = int(self.headers.get("content-length", 0))
            if n <= 0 or n > 40 * 1024 * 1024: raise ValueError
            self.connection.settimeout(60)
            b = json.loads(self.rfile.read(n))
            if not isinstance(b, dict): raise ValueError
        except Exception: return self.antwort(400, {"fehler": "Ungueltige Anfrage"})
        if not PASSWORT or not hmac.compare_digest(str(b.get("passwort", "")).encode("utf-8"), PASSWORT.encode("utf-8")):
            return self.antwort(401, {"fehler": "Falsches Passwort"})
        if self.path == "/api/lesen": return self.antwort(*lesen(b))
        if self.path == "/api/vault": return self.antwort(*vault_info(b))
        if b.get("seitenIds"): return self.antwort(*fragen_aus_vault(b))
        self.antwort(*frage(b))
    def antwort(self, code, obj):
        d = json.dumps(obj).encode(); self.send_response(code)
        self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(d))); self.end_headers(); self.wfile.write(d)

if __name__ == "__main__":
    if not PASSWORT: raise SystemExit("APP_PASSWORD fehlt")
    ThreadingHTTPServer(("0.0.0.0", PORT), H).serve_forever()
