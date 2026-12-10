/* Direkt-Modus: Die KI läuft komplett im Browser. Der eigene Anthropic-API-Schlüssel bleibt auf diesem Gerät
   (AES-GCM-verschlüsselt mit eigener Passphrase) und geht ausschließlich an https://api.anthropic.com.
   Kein Server, keine Weitergabe an Dritte. Der Schlüssel steht nirgends im Code. */
(() => {
  'use strict';
  const API = 'https://api.anthropic.com/v1/messages';
  const MODELS = { 'claude-sonnet-5-5': 'Sonnet 5.5 (empfohlen)', 'claude-haiku-5-5': 'Haiku 5.5 (günstig, schnell)', 'claude-opus-5-5': 'Opus 5.5 (stärkste, teuer)' };
  const LS = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };
  const _fetch = window.fetch.bind(window);
  let memKey = null;                 // entschlüsselter Schlüssel: nur im Arbeitsspeicher, nie in window/DOM
  let mode = LS.get('nf_mode');

  /* ---------- Schlüssel-Ablage (verschlüsselt) ---------- */
  const b64 = (u8) => { let s = ''; u8.forEach((c) => { s += String.fromCharCode(c); }); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const canCrypto = () => !!(window.crypto && crypto.subtle);
  async function derive(pass, salt) {
    const km = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function seal(key, pass) {
    if (!pass) return { v: 1, enc: false, key };
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await derive(pass, salt), new TextEncoder().encode(key)));
    return { v: 1, enc: true, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
  }
  async function unseal(rec, pass) {
    if (!rec.enc) return rec.key;
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(rec.iv) }, await derive(pass, unb64(rec.salt)), unb64(rec.ct));
    return new TextDecoder().decode(pt);
  }
  const rec = () => { try { return JSON.parse(LS.get('nf_key')); } catch { return null; } };

  /* ---------- Anthropic-Aufruf direkt aus dem Browser ---------- */
  const fail = (code, msg) => Object.assign(new Error(msg), { code });
  const getModel = () => (MODELS[LS.get('nf_model')] ? LS.get('nf_model') : 'claude-sonnet-5-5');
  async function claude(content, { max = 4096, timeout = 150000, key = memKey, model = getModel() } = {}) {
    if (mode === 'none' && key === memKey) throw fail(400, 'KI ist ausgeschaltet – unter „🔑 KI-Einrichtung“ einschalten.');
    if (!key) throw fail(400, rec() ? 'KI gesperrt – Seite neu laden und Passphrase eingeben.' : 'Noch kein KI-Schlüssel – unten links auf „🔑 KI-Einrichtung“ tippen.');
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), timeout);
    let r, j;
    try {
      r = await _fetch(API, {
        method: 'POST', signal: ctl.signal, referrerPolicy: 'no-referrer', credentials: 'omit',
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
        body: JSON.stringify({ model, max_tokens: max, messages: [{ role: 'user', content }] }),
      });
      j = await r.json().catch(() => ({}));
    } catch (e) { throw fail(502, e.name === 'AbortError' ? 'Claude hat zu lange gebraucht – weniger Seiten wählen.' : 'Keine Verbindung zu Anthropic (offline?).'); }
    finally { clearTimeout(to); }
    if (!r.ok) {
      const m = j && j.error && j.error.message || '';
      if (r.status === 401) throw fail(400, 'API-Schlüssel ungültig oder gelöscht – in der 🔑 KI-Einrichtung neu eintragen.');
      if (r.status === 403) throw fail(400, 'Der API-Schlüssel hat keine Berechtigung für dieses Modell.');
      if (r.status === 429) throw fail(429, 'Anthropic-Limit erreicht – kurz warten.');
      if (r.status === 400 && /credit|billing/i.test(m)) throw fail(400, 'Auf dem Anthropic-Konto ist kein Guthaben – unter console.anthropic.com aufladen.');
      throw fail(502, 'Claude-Fehler ' + r.status + (m ? ': ' + m.slice(0, 160) : ''));
    }
    return (j.content || []).map((c) => c.text || '').join('');
  }
  const parseJson = (t) => { const m = t.match(/\{[\s\S]*\}/); try { return JSON.parse(m ? m[0] : t); } catch { throw fail(502, 'Antwort nicht lesbar'); } };
  const img = (d) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: d } });

  /* ---------- Prompts (wie im Server-Modus) ---------- */
  const LEVELS = {
    gut: 'GUT (Anforderungsbereich II): Zusammenhänge erklären, Begründungen, Vergleiche, Ursache-Wirkung. Fragen, die zeigen, dass man das Thema verstanden hat, nicht nur auswendig kann.',
    sehrgut: "SEHR GUT (Anforderungsbereich III): Transfer, Bewertung, Kritik, Grenzen der Aussage, Übertragung auf neue Situationen, Widersprüche, 'Was wäre, wenn ...'. Fragen, mit denen man sich im Unterricht klar abhebt.",
  };
  function fragenPrompt(b, notizen, anzahlBilder) {
    const stufen = (Array.isArray(b.stufen) ? b.stufen : ['gut', 'sehrgut']).filter((s) => LEVELS[s]);
    const anzahl = Math.min(Math.max(parseInt(b.anzahl, 10) || 5, 1), 15);
    const quelle = notizen != null ? 'Seine eigenen Notizen (aus GoodNotes abgeschrieben) stehen hier:\n\n' + notizen + '\n' : 'Seine eigenen Notizen (Handschrift) liegen als ' + anzahlBilder + ' Bild(er) vor, die oben angehängt sind. Lies sie sorgfältig.\n';
    return `Du hilfst einem Schüler (Abiturjahrgang, Deutschland), im Unterricht mitzuarbeiten. ${quelle}
Fach/Thema (falls angegeben): ${String(b.fach || 'unbekannt, aus den Notizen ableiten').slice(0, 200)}
${b.fokus ? 'Besonderer Fokus: ' + String(b.fokus).slice(0, 300) : ''}
Formuliere Fragen, die der Schüler der LEHRKRAFT im Unterricht stellt, um sich mündlich besser zu beteiligen und positiv aufzufallen (Mitarbeitsnote). Die Fragen richten sich an die Lehrerin/den Lehrer: höflich und respektvoll, ohne direkte Anrede mit du oder Sie (z. B. 'Könnte man sagen, dass ...?', 'Wie lässt sich erklären, dass ...?', 'Inwiefern ...?', 'Gilt das auch für ...?'). Sie zeigen, dass der Schüler zugehört, mitgedacht und die Notizen verstanden hat, und sollen ein gutes Unterrichtsgespräch anstoßen, ohne die Lehrkraft vorzuführen oder zu belehren. Sie müssen sich klar auf den Inhalt der Notizen beziehen, dürfen nichts voraussetzen, was dort nicht steht, und müssen natürlich klingen, wie ein Schüler sie sagen würde (kein Lehrbuchdeutsch, nicht belehrend, nicht überheblich).

Niveaustufen:
${stufen.map((s) => '- ' + LEVELS[s]).join('\n')}

Erzeuge je Stufe genau ${anzahl} Fragen. Keine Dubletten, keine Ja/Nein-Fragen, keine reinen Wissensabfragen.
Antworte NUR mit gültigem JSON, ohne Markdown:
{"thema":"kurzes erkanntes Thema","fragen":[{"stufe":"gut"|"sehrgut","frage":"...","warum":"1 Satz: warum die Frage gut ankommt","antwort":"knappe erwartbare Antwort/Hinweis, 1-3 Sätze","bezug":"worauf in den Notizen sie sich stützt"}]}
Wenn die Notizen unleserlich oder zu dünn sind: {"thema":"","fragen":[],"hinweis":"..."}`;
  }

  /* ---------- „Server“ im Browser: Vault in IndexedDB ---------- */
  const ID = /^[A-Za-z0-9]{4,24}$/;
  const vrecs = async (nb) => (await dbAll('vault')).filter((r) => r.nb === nb);
  async function vaultInfo(b) {
    const nb = String(b.nb || ''); if (!ID.test(nb)) throw fail(400, 'Notizbuch-ID fehlt');
    let list = await vrecs(nb);
    if (b.ordnung && typeof b.ordnung === 'object') {
      for (const r of list) { const n = parseInt(b.ordnung[r.pid], 10); if (Number.isFinite(n) && r.n !== n) { r.n = n; await dbPut('vault', r); } }
    }
    const out = { seiten: Object.fromEntries(list.map((r) => [r.pid, { hash: r.hash, n: r.n }])) };
    if (b.voll) {
      const want = Array.isArray(b.ids) ? new Set(b.ids.map(String)) : null;
      out.markdown = list.filter((r) => !want || want.has(r.pid)).sort((x, y) => x.n - y.n).map((r) => '## Seite ' + r.n + '\n\n' + r.text).join('\n\n');
    }
    return out;
  }
  async function lesen(b) {
    const nb = String(b.nb || ''); if (!ID.test(nb)) throw fail(400, 'Notizbuch-ID fehlt');
    const seiten = (b.seiten || []).slice(0, 5).filter((x) => ID.test(String(x.id || '')) && x.daten);
    if (!seiten.length) throw fail(400, 'Keine Seiten');
    const content = [];
    seiten.forEach((x) => { content.push({ type: 'text', text: 'Seite mit ID ' + x.id + ':' }, img(x.daten)); });
    content.push({ type: 'text', text: `Das sind handschriftliche Schulnotizen eines Schülers (jeweils eine Seite pro Bild, die ID steht davor).
Schreibe den Inhalt jeder Seite möglichst originalgetreu als Markdown ab (Deutsch/Französisch/Englisch so wie geschrieben): Überschriften als #, Aufzählungen als -, Formeln als einfacher Text oder LaTeX, Tabellen als Markdown-Tabellen. Zeichnungen/Skizzen/Diagramme als [Skizze: kurze Beschreibung inkl. Beschriftungen]. Unleserliches als [?]. Nichts dazuerfinden, nichts erklären, nichts zusammenfassen.
Antworte NUR mit gültigem JSON: {"seiten":[{"id":"<ID der Seite>","text":"<Markdown>"}]}` });
    const res = parseJson(await claude(content, { max: 8000, timeout: 200000 }));
    const known = Object.fromEntries(seiten.map((x) => [x.id, x])), done = {};
    for (const r of res.seiten || []) {
      const x = known[String(r.id || '')]; if (!x) continue;
      const rec2 = { id: nb + ':' + x.id, nb, pid: x.id, hash: String(x.hash || '').slice(0, 64), n: parseInt(x.n, 10) || 0, text: String(r.text || '').slice(0, 40000), zeit: new Date().toISOString().slice(0, 10) };
      await dbPut('vault', rec2); done[x.id] = rec2.hash;
    }
    return { gelesen: done };
  }
  async function fragen(b) {
    if (Array.isArray(b.seitenIds) && b.seitenIds.length) {
      const nb = String(b.nb || ''), ids = b.seitenIds.map(String).filter((i) => ID.test(i)).slice(0, 40);
      const have = Object.fromEntries((ID.test(nb) ? await vrecs(nb) : []).map((r) => [r.pid, r]));
      const sel = ids.map((i) => have[i]).filter(Boolean).sort((x, y) => x.n - y.n);
      if (!sel.length) throw fail(400, 'Diese Seiten sind noch nicht gelesen.');
      const notizen = sel.map((r) => '--- Seite ' + r.n + ' ---\n' + r.text).join('\n\n').slice(0, 90000);
      return parseJson(await claude([{ type: 'text', text: fragenPrompt(b, notizen) }], { max: 6000, timeout: 200000 }));
    }
    const dat = (b.dateien || []).filter((d) => d && d.typ === 'image/jpeg' && d.daten).slice(0, 20);
    if (!dat.length) throw fail(400, 'Keine Seiten übergeben');
    return parseJson(await claude([...dat.map((d) => img(d.daten)), { type: 'text', text: fragenPrompt(b, null, dat.length) }], { max: 6000, timeout: 200000 }));
  }
  const reply = (code, o) => new Response(JSON.stringify(o), { status: code, headers: { 'content-type': 'application/json' } });
  function installShim() {
    window.fetch = async (u, o) => {
      const path = typeof u === 'string' ? u : (u && u.url) || '';
      if (!/^\/api\/(vault|lesen|fragen)$/.test(path)) return _fetch(u, o);
      let b = {}; try { b = JSON.parse((o && o.body) || '{}'); } catch {}
      try { return reply(200, await (path === '/api/vault' ? vaultInfo(b) : path === '/api/lesen' ? lesen(b) : fragen(b))); }
      catch (e) { return reply(e.code || 502, { fehler: e.message || 'Fehler' }); }
    };
  }

  /* ---------- Oberfläche: Entsperren, Onboarding, Einstellungen ---------- */
  const close = () => { const d = $('dlg'); delete d.dataset.lock; d.querySelectorAll('input').forEach((i) => { i.value = ''; }); closeDlg(); d.innerHTML = ''; };
  const lockDlg = (html) => { const d = dialog(html); d.dataset.lock = '1'; return d; };

  function unlockDlg() {
    return new Promise((resolve) => {
      const d = lockDlg('<h3>🔑 KI entsperren</h3><p>Dein API-Schlüssel ist mit einer Passphrase verschlüsselt. Sie wird nirgends gespeichert.</p><label>Passphrase</label><input id="pp" type="password" autocomplete="current-password"><div class="err" id="er"></div><div class="acts"><button class="btn" id="skip">Ohne KI weiter</button><button class="btn" id="reset">Schlüssel löschen</button><button class="btn fill" id="ok">Entsperren</button></div>');
      const pp = d.querySelector('#pp'), er = d.querySelector('#er'); pp.focus();
      const go = async () => {
        er.textContent = ''; d.querySelector('#ok').disabled = true;
        try { memKey = await unseal(rec(), pp.value); close(); resolve(true); }
        catch { er.textContent = 'Falsche Passphrase.'; d.querySelector('#ok').disabled = false; pp.select(); }
      };
      d.querySelector('#ok').onclick = go; pp.onkeydown = (e) => { if (e.key === 'Enter') go(); };
      d.querySelector('#skip').onclick = () => { close(); toast('KI bleibt gesperrt – Seite neu laden zum Entsperren', 4000); resolve(false); };
      d.querySelector('#reset').onclick = () => { if (confirm('Gespeicherten Schlüssel löschen?')) { LS.del('nf_key'); close(); resolve(false); setup(false); } };
    });
  }

  async function testKey(key, model) {
    const t = await claude([{ type: 'text', text: 'Antworte nur mit dem Wort OK.' }], { max: 8, timeout: 30000, key, model });
    return /ok/i.test(t);
  }

  function setup(first) {
    const r = rec(), hasKey = !!r;
    const d = lockDlg(
      '<h3>' + (first ? '👋 Willkommen – KI einrichten' : '🔑 KI-Einrichtung') + '</h3>' +
      '<p>Die App funktioniert ohne KI. Für die automatischen Unterrichtsfragen brauchst du Zugang zu Claude. Wähle, wie:</p>' +
      '<div class="menu">' +
      '<button id="mDirect"><span style="font-size:22px">🔐</span><span><b>Eigener API-Schlüssel</b><br><small style="color:var(--mut)">Einfachste Variante, läuft direkt im Browser (auch über GitHub Pages). Abrechnung pro Nutzung bei Anthropic.</small></span></button>' +
      '<button id="mServer"><span style="font-size:22px">🖥️</span><span><b>Eigener Server mit Claude-Abo</b><br><small style="color:var(--mut)">Für Pro/Max-Abo: du betreibst die App auf deinem eigenen Rechner/Server (Anleitung in der README).</small></span></button>' +
      '<button id="mNone"><span style="font-size:22px">✏️</span><span><b>Erstmal ohne KI</b><br><small style="color:var(--mut)">Nur Notizen. Einrichtung jederzeit unter „🔑 KI-Einrichtung“.</small></span></button>' +
      '</div>' + (hasKey ? '<hr><b>Gespeichert:</b> Schlüssel (' + (r.enc ? 'verschlüsselt' : '<span style="color:#d11">unverschlüsselt</span>') + ') · Modell: <select id="mdl" style="width:auto;display:inline-block">' + Object.entries(MODELS).map(([k, v]) => '<option value="' + k + '"' + (k === getModel() ? ' selected' : '') + '>' + v + '</option>').join('') + '</select><div class="acts"><button class="btn" id="bk">Backup erstellen</button><button class="btn" id="rs">Backup einspielen</button><button class="btn" id="del" style="color:#d11">Schlüssel löschen</button></div>' : '<div class="acts"><button class="btn" id="bk">Backup erstellen</button><button class="btn" id="rs">Backup einspielen</button></div>') +
      '<div class="acts"><button class="btn" id="cl">Schließen</button></div>');
    d.querySelector('#cl').onclick = () => { if (!LS.get('nf_mode')) { LS.set('nf_mode', 'none'); mode = 'none'; apply(); } close(); };
    d.querySelector('#mNone').onclick = () => { LS.set('nf_mode', 'none'); mode = 'none'; memKey = null; apply(); close(); toast('Ohne KI gestartet – Einrichtung später unter 🔑'); };
    d.querySelector('#mServer').onclick = () => {
      LS.set('nf_mode', 'server'); LS.del('nf_pw'); close();
      dialog('<h3>🖥️ Eigener Server</h3><p>Mit einem Claude-Abo (Pro/Max) läuft die KI nicht im Browser, sondern auf deinem eigenen Server (<code>server.py</code> aus diesem Projekt). Anthropic erlaubt keine Abo-Anmeldung direkt im Browser. Die Schritte stehen in der <b>README → „Server-Modus“</b>.</p><p>Wenn dein Server läuft, öffne diese App von dort und gib im ✨-Dialog das Server-Passwort ein.</p><div class="acts"><button class="btn fill" id="o">Verstanden</button></div>').querySelector('#o').onclick = () => location.reload();
    };
    d.querySelector('#mDirect').onclick = () => keyForm();
    d.querySelector('#bk')?.addEventListener('click', backup); d.querySelector('#rs')?.addEventListener('click', restore);
    d.querySelector('#mdl')?.addEventListener('change', (e) => { LS.set('nf_model', e.target.value); toast('Modell: ' + MODELS[e.target.value]); });
    d.querySelector('#del')?.addEventListener('click', () => { if (confirm('Gespeicherten API-Schlüssel von diesem Gerät löschen?')) { LS.del('nf_key'); memKey = null; close(); toast('Schlüssel gelöscht'); } });
  }

  function keyForm() {
    const crypt = canCrypto();
    const d = lockDlg(
      '<h3>🔐 API-Schlüssel eintragen</h3>' +
      '<ol style="padding-left:20px;margin:6px 0"><li>Auf <b>console.anthropic.com</b> anmelden → <b>API Keys</b> → neuen Schlüssel erstellen.</li><li>Dort unter <b>Billing</b> Guthaben aufladen und ein <b>monatliches Limit</b> setzen.</li><li>Schlüssel hier einfügen.</li></ol>' +
      '<label>API-Schlüssel (beginnt mit sk-ant-)</label><input id="ky" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="sk-ant-…">' +
      (crypt ? '<label>Passphrase zum Verschlüsseln (Pflicht)</label><input id="pp" type="password" autocomplete="new-password" placeholder="mindestens 8 Zeichen"><div class="hint">Wird bei jedem Neustart der App abgefragt. Ohne sie ist der Schlüssel nicht lesbar.</div>' : '<div class="hint" style="color:#d11">Dieser Browser erlaubt hier keine Verschlüsselung (nur über https). Der Schlüssel würde unverschlüsselt gespeichert.</div>') +
      '<div class="hint">🔒 Der Schlüssel wird <b>nur auf diesem Gerät</b> gespeichert und geht <b>nur an api.anthropic.com</b>. Notiz-Bilder gehen für die KI-Fragen ebenfalls nur dorthin.</div>' +
      '<div class="err" id="er"></div><div class="acts"><button class="btn" id="bk">Zurück</button><button class="btn fill" id="ok">Testen &amp; speichern</button></div>');
    const er = d.querySelector('#er');
    d.querySelector('#bk').onclick = () => setup(false);
    d.querySelector('#ok').onclick = async () => {
      const key = d.querySelector('#ky').value.trim(), pass = crypt ? d.querySelector('#pp').value : '';
      er.textContent = '';
      if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) { er.textContent = 'Das sieht nicht wie ein Anthropic-API-Schlüssel aus (sk-ant-…).'; return; }
      if (crypt && pass.length < 8) { er.textContent = 'Passphrase: mindestens 8 Zeichen.'; return; }
      const btn = d.querySelector('#ok'); btn.disabled = true; btn.textContent = 'Teste …';
      try {
        if (!(await testKey(key, getModel()))) throw fail(502, 'Unerwartete Antwort von Claude');
        LS.set('nf_key', JSON.stringify(await seal(key, pass))); memKey = key;
        LS.set('nf_mode', 'direct'); mode = 'direct'; apply(); close(); toast('KI ist eingerichtet ✓', 3500);
      } catch (e) { er.textContent = e.message || 'Fehler'; btn.disabled = false; btn.textContent = 'Testen & speichern'; }
      d.querySelector('#ky').value = '';
    };
  }

  /* ---------- Backup ---------- */
  async function backup() {
    if (typeof JSZip === 'undefined') return toast('ZIP-Bibliothek fehlt');
    toast('Backup wird erstellt …', 0);
    try {
      const z = new JSZip(), blobs = await dbAll('blobs'), meta = {};
      z.file('items.json', JSON.stringify(await dbAll('items'))); z.file('pages.json', JSON.stringify(await dbAll('pages'))); z.file('vault.json', JSON.stringify(await dbAll('vault')));
      blobs.forEach((b) => { z.file('blobs/' + b.id, b.data); meta[b.id] = b.type || ''; }); z.file('blobs.json', JSON.stringify(meta));
      const out = await z.generateAsync({ type: 'blob' }), a = document.createElement('a');
      a.href = URL.createObjectURL(out); a.download = 'notizen-backup-' + new Date().toISOString().slice(0, 10) + '.zip'; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000); toast('Backup erstellt ✓ (der API-Schlüssel ist nicht enthalten)', 5000);
    } catch (e) { toast('Backup-Fehler: ' + e.message, 6000); }
  }
  function restore() {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.zip,application/zip';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      try {
        const z = await JSZip.loadAsync(f), rd = async (n) => JSON.parse(await z.file(n).async('string'));
        const items = await rd('items.json'), pages = await rd('pages.json'), vault = z.file('vault.json') ? await rd('vault.json') : [], meta = z.file('blobs.json') ? await rd('blobs.json') : {};
        // Alles prüfen, bevor etwas geschrieben wird (ein manipuliertes Backup darf nichts halb überschreiben)
        const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9]{4,24}$/.test(v), arr = Array.isArray;
        const KINDS = ['blank', 'lined', 'grid', 'dots', 'pdf', 'img', 'text'];
        if (!arr(items) || !arr(pages) || !arr(vault) || items.length > 5000 || pages.length > 50000 || vault.length > 50000) throw new Error('Backup-Format ungültig');
        for (const i of items) if (!i || !okId(i.id) || !['folder', 'notebook'].includes(i.type) || typeof i.name !== 'string' || (i.parent != null && !okId(i.parent)) || (i.color != null && !/^#[0-9a-f]{6}$/i.test(i.color)) || (i.type === 'notebook' && (!arr(i.pages) || !i.pages.every(okId)))) throw new Error('Backup enthält ungültige Einträge');
        for (const p of pages) if (!p || !okId(p.id) || !p.bg || !KINDS.includes(p.bg.kind) || !(p.h > 100 && p.h < 20000) || !arr(p.strokes) || !arr(p.texts) || (p.bg.pdf != null && !okId(p.bg.pdf)) || (p.bg.img != null && !okId(p.bg.img))) throw new Error('Backup enthält ungültige Seiten');
        for (const v of vault) if (!v || typeof v.id !== 'string' || !okId(v.nb) || !okId(v.pid) || typeof v.text !== 'string') throw new Error('Backup enthält ungültige Lese-Daten');
        const bids = Object.keys(meta); if (!bids.every(okId) || bids.length > 20000) throw new Error('Backup enthält ungültige Dateien');
        const blobs = []; for (const id of bids) { const e = z.file('blobs/' + id); if (e) blobs.push({ id, data: await e.async('arraybuffer'), type: /^(image\/[a-z0-9.+-]+)?$/.test(meta[id] || '') ? (meta[id] || undefined) : undefined }); }
        if (!confirm(items.length + ' Einträge einspielen? Vorhandene mit gleicher ID werden überschrieben.')) return;
        for (const b of blobs) await dbPut('blobs', b);
        for (const p of pages) await dbPut('pages', p);
        for (const v of vault) await dbPut('vault', v);
        for (const i of items) await dbPut('items', i);   // Notizbücher zuletzt: Verweise zeigen nie ins Leere
        toast('Backup eingespielt ✓', 3000); setTimeout(() => location.reload(), 800);
      } catch (e) { toast('Backup-Fehler: ' + e.message, 6000); }
    };
    inp.click();
  }

  /* ---------- Start ---------- */
  function apply() {
    if (mode === 'server') { if (LS.get('nf_pw') === 'direkt') LS.del('nf_pw'); return; }
    LS.set('nf_pw', 'direkt');          // nur Marker, damit die vorhandenen Dialoge kein Server-Passwort verlangen
    installShim.done || (installShim(), installShim.done = true);
  }
  function addButton() {
    const nav = $('lsb'); if (!nav || $('keyBtn')) return;
    const b = document.createElement('button'); b.id = 'keyBtn'; b.style.marginTop = 'auto';
    b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3"/></svg><span>KI-Einrichtung</span>';
    b.onclick = () => setup(false); nav.append(b);
    const m = $('more'); if (m && !$('keyBtn2')) { const c = document.createElement('button'); c.id = 'keyBtn2'; c.textContent = '🔑  KI-Einrichtung'; c.onclick = () => setup(false); m.insertBefore(c, $('fingerBtn')); }
  }
  async function init() {
    addButton();
    if (!mode) {
      if (LS.get('nf_pw') && LS.get('nf_pw') !== 'direkt') mode = 'server';
      else { try { const r = await _fetch('/api/modus', { cache: 'no-store' }); if (r.ok && (await r.json()).modus === 'server') mode = 'server'; } catch {} }
      if (mode) LS.set('nf_mode', mode);
    }
    if (!mode) { setup(true); return; }
    apply();
    if (mode === 'direct' && rec() && !memKey) { if (rec().enc) await unlockDlg(); else memKey = rec().key; }
  }
  window.NFDirect = { setup, get mode() { return mode; } };   // bewusst ohne Zugriff auf den Schlüssel
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
