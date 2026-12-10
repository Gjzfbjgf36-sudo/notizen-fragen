/* Vault-Client: Handschrift einmal vom Server lesen lassen, Text speichern, Fragen daraus erzeugen.
   Nutzt die Globals aus index.html (NB, pagesData, curIdx, $, dialog, closeDlg, toast, esc, pageJpeg, save, showQs). */
(function () {
  'use strict';
  const BATCH = 4;
  const getPw = () => { try { return localStorage.getItem('nf_pw') || ''; } catch { return ''; } };
  const setPw = (v) => { try { localStorage.setItem('nf_pw', v); } catch {} };

  /* ---------- (a) Helfer ---------- */
  function djb2(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
  function pageHash(pg) {
    let np = 0, sum = 0;
    const strokes = pg.strokes || [];
    for (const s of strokes) for (const p of (s.pts || [])) {
      np++;
      if (Array.isArray(p)) sum += Math.round(p[0]) + Math.round(p[1]) * 3;
      else if (p) sum += Math.round(p.x || 0) + Math.round(p.y || 0) * 3;
    }
    return djb2(JSON.stringify(pg.bg || {}) + '|' + strokes.length + '|' + np + '|' + sum + '|' + JSON.stringify(pg.texts || []));
  }
  const hasInk = (pg) => !!((pg.strokes && pg.strokes.length) || (pg.texts && pg.texts.length));
  const hasContent = (pg) => hasInk(pg) || (pg.bg && (pg.bg.kind === 'pdf' || pg.bg.kind === 'img' || pg.bg.kind === 'text'));

  async function api(path, body) {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passwort: getPw(), ...body }) });
    let j = {}; try { j = await r.json(); } catch {}
    if (!r.ok) { const e = new Error(j.fehler || ('Fehler ' + r.status)); e.status = r.status; throw e; }
    return j;
  }

  /* ---------- Status ---------- */
  const vstat = (t) => { const e = $('vstat'); if (e) e.textContent = t; };
  async function fetchInfo() {
    const ordnung = {}; pagesData.forEach((p, i) => { ordnung[p.id] = i + 1; });
    return api('/api/vault', { nb: NB.id, ordnung });
  }
  function counts(info) {
    let total = 0, done = 0;
    for (const pg of pagesData) {
      if (!hasContent(pg)) continue; total++;
      const s = info.seiten[pg.id]; if (s && s.hash === pageHash(pg)) done++;
    }
    return { total, done };
  }
  async function refreshStatus() {
    if (!NB || !getPw() || !navigator.onLine) { vstat(''); return null; }
    try { const info = await fetchInfo(); const c = counts(info); vstat('📖 ' + c.done + '/' + c.total); return { info, ...c }; }
    catch (e) { vstat(e.status === 401 ? '📖 Passwort?' : ''); return null; }
  }

  /* ---------- (b) Sync, nie parallel ---------- */
  let chain = Promise.resolve(), running = false;
  function syncVault(idxList, opts) {
    const p = chain.then(() => doSync(idxList, opts || {}));
    chain = p.catch(() => {});
    return p;
  }
  async function doSync(idxList, opts) {
    running = true;
    try {
      if (!NB) return { gelesen: 0, offen: 0 };
      const nbId = NB.id, nbName = NB.name || '';
      const info = await fetchInfo();
      const todo = [];
      for (const i of idxList) {
        const pg = pagesData[i]; if (!pg) continue;
        if (!(opts.onlyInk ? hasInk(pg) : hasContent(pg))) continue;
        const h = pageHash(pg), s = info.seiten[pg.id];
        if (!s || s.hash !== h) todo.push({ pg, i, h });
      }
      let done = 0;
      const prog = (n) => { vstat('📖 liest ' + n + '/' + todo.length + ' …'); if (opts.onProgress) opts.onProgress(n, todo.length); };
      if (todo.length) prog(0);
      for (let k = 0; k < todo.length; k += BATCH) {
        const part = todo.slice(k, k + BATCH), seiten = [];
        for (const t of part) {
          prog(done + 1 > todo.length ? todo.length : done + seiten.length + 1);
          seiten.push({ id: t.pg.id, n: t.i + 1, hash: t.h, daten: await pageJpeg(t.pg, 1400) });
        }
        if (!NB || NB.id !== nbId) break;
        await api('/api/lesen', { nb: nbId, nbName, seiten });
        done += part.length; prog(done);
      }
      running = false;
      await refreshStatus();
      return { gelesen: done, offen: todo.length - done };
    } catch (e) {
      running = false; refreshStatus(); throw e;
    } finally { running = false; }
  }

  /* ---------- (c) Auto-Sync ---------- */
  const dirty = new Set(); let autoT = null;
  const origSave = window.save;
  window.save = function (i) {
    const r = origSave.apply(this, arguments);
    try { const pg = pagesData[i]; if (pg) dirty.add(pg.id); } catch {}
    clearTimeout(autoT); autoT = setTimeout(autoSync, 25000);
    return r;
  };
  async function autoSync() {
    if (!NB || !getPw() || !navigator.onLine || !dirty.size) return;
    const ids = new Set(dirty); dirty.clear();
    const idx = []; pagesData.forEach((p, i) => { if (ids.has(p.id) && hasInk(p)) idx.push(i); });
    if (!idx.length) return;
    try { await syncVault(idx, { onlyInk: true }); if (window.NFLive) window.NFLive.afterSync(idx.map((i) => pagesData[i] && pagesData[i].id).filter(Boolean)); }
    catch (e) { idx.forEach((i) => pagesData[i] && dirty.add(pagesData[i].id)); }
  }
  window.NFVault = { api, getPw, pageHash, hasInk, hasContent, syncVault };
  // Notizbuch geoeffnet / Seitenzahl geaendert: nur Status anzeigen
  let lastKey = '';
  setInterval(() => {
    const key = NB ? NB.id + ':' + pagesData.length : '';
    if (key === lastKey) return; lastKey = key;
    if (!NB) { vstat(''); return; }
    if (!running) refreshStatus();
  }, 1500);

  /* ---------- Seitenwahl-Helfer ---------- */
  function pageChooser(n) {
    return '<label>Welche Seiten?</label><div class="chips" id="sc"><span class="chip on" data-m="cur">Diese Seite</span><span class="chip" data-m="range">Bereich</span><span class="chip" data-m="all">Alle</span></div>' +
      '<div id="rg" style="display:none;margin-top:8px">von <input id="from" type="number" min="1" max="' + n + '" value="' + (curIdx + 1) + '" style="width:90px;display:inline-block"> bis <input id="to" type="number" min="1" max="' + n + '" value="' + Math.min(n, curIdx + 3) + '" style="width:90px;display:inline-block"></div>';
  }
  function wireChooser(d) {
    let mode = 'cur';
    d.querySelectorAll('#sc .chip').forEach((c) => c.onclick = () => { mode = c.dataset.m; d.querySelectorAll('#sc .chip').forEach((x) => x.classList.toggle('on', x === c)); d.querySelector('#rg').style.display = mode === 'range' ? 'block' : 'none'; });
    return () => {
      const n = pagesData.length; let idx = [curIdx];
      if (mode === 'all') idx = pagesData.map((_, i) => i);
      if (mode === 'range') { const a = Math.max(1, +d.querySelector('#from').value || 1), b = Math.min(n, +d.querySelector('#to').value || a); idx = []; for (let k = a; k <= b; k++) idx.push(k - 1); }
      return idx.filter((i) => pagesData[i] && hasContent(pagesData[i])).slice(0, 40);
    };
  }

  /* ---------- (d) ✨-Dialog ---------- */
  function buildPrompt(o, md) {
    const L = { gut: 'GUT (Anforderungsbereich II): Zusammenhänge erklären, Begründungen, Vergleiche, Ursache-Wirkung. Fragen, die zeigen, dass man das Thema verstanden hat, nicht nur auswendig kann.', sehrgut: 'SEHR GUT (Anforderungsbereich III): Transfer, Bewertung, Kritik, Grenzen der Aussage, Übertragung auf neue Situationen, Widersprüche, „Was wäre, wenn …“. Fragen, mit denen man sich im Unterricht klar abhebt.' };
    return 'Du hilfst einem Schüler (Abiturjahrgang, Deutschland), im Unterricht mitzuarbeiten. Seine eigenen Notizen (aus GoodNotes abgeschrieben) stehen unten.\n\n' +
      'Fach/Thema: ' + (o.fach || 'unbekannt, aus den Notizen ableiten') + '\n' + (o.fokus ? 'Besonderer Fokus: ' + o.fokus + '\n' : '') + '\n' +
      'Formuliere Fragen, die der Schüler der LEHRKRAFT im Unterricht stellt, um sich mündlich besser zu beteiligen und positiv aufzufallen (Mitarbeitsnote). Die Fragen richten sich an die Lehrerin/den Lehrer: höflich und respektvoll, ohne direkte Anrede mit du oder Sie (z. B. „Könnte man sagen, dass …?“, „Wie lässt sich erklären, dass …?“, „Inwiefern …?“, „Gilt das auch für …?“). Sie zeigen, dass der Schüler zugehört, mitgedacht und die Notizen verstanden hat, und sollen ein gutes Unterrichtsgespräch anstoßen, ohne die Lehrkraft vorzuführen oder zu belehren. Sie müssen sich klar auf den Inhalt der Notizen beziehen, dürfen nichts voraussetzen, was dort nicht steht, und müssen natürlich klingen, wie ein Schüler sie sagen würde (kein Lehrbuchdeutsch, nicht belehrend, nicht überheblich).\n\n' +
      'Niveaustufen:\n' + o.stufen.map((s) => '- ' + L[s]).join('\n') + '\n\n' +
      'Erzeuge je Stufe genau ' + o.anzahl + ' Fragen. Keine Dubletten, keine Ja/Nein-Fragen, keine reinen Wissensabfragen.\n' +
      'Gib zu jeder Frage an: die Stufe, einen Satz, warum die Frage gut ankommt, eine knappe erwartbare Antwort (1-3 Sätze) und worauf in den Notizen sie sich stützt. Wenn die Notizen zu dünn sind, sag das kurz.\n\n' +
      '=== NOTIZEN ===\n' + md + '\n=== ENDE ===';
  }
  function copyText(text, ta) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(() => true, () => fallbackCopy(ta));
    return Promise.resolve(fallbackCopy(ta));
  }
  function fallbackCopy(ta) { try { ta.focus(); ta.select(); ta.setSelectionRange(0, ta.value.length); return document.execCommand('copy'); } catch { return false; } }

  /* ---------- Gespeicherte Fragen (bleiben im Notizbuch, werden nicht neu erzeugt) ---------- */
  function setKey(p) { return JSON.stringify({ i: p.idx.map((i) => pagesData[i].id), h: p.idx.map((i) => pageHash(pagesData[i])), f: (p.o.fach || '').trim(), k: (p.o.fokus || '').trim(), s: [...p.o.stufen].sort(), a: p.o.anzahl }); }
  function saveSet(rec) {
    NB.fragen = [rec, ...(NB.fragen || []).filter((x) => x.id !== rec.id && x.key !== rec.key)].slice(0, 30);
    return dbPut('items', NB).catch(() => toast('Fragen konnten nicht gespeichert werden'));
  }
  const fmtDate = (t) => new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' ' + new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

  $('aiBtn').onclick = () => {
    if (!NB) return;
    const n = pagesData.length, needPw = !getPw();
    const d = dialog('<h3>✨ Fragen aus diesem Notizbuch</h3><div id="saved"></div>' + pageChooser(n) +
      '<label>Fach / Thema</label><input id="fach" value="' + esc(NB.name || '') + '"><label>Besonderer Fokus (optional)</label><input id="fokus" placeholder="z. B. Ursachen, Quellenkritik">' +
      '<label>Niveau</label><div class="chips" id="st"><span class="chip on" data-s="gut">Gut</span><span class="chip on" data-s="sehrgut">Sehr gut</span></div>' +
      '<label>Fragen pro Niveau</label><select id="an"><option>3</option><option selected>5</option><option>8</option><option>12</option></select>' +
      (needPw ? '<label>Passwort</label><input id="pw" type="password" placeholder="Zugangspasswort">' : '') +
      '<div class="err" id="er"></div>' +
      '<div class="acts"><button class="btn" id="c">Schließen</button><button class="btn" id="gpt">Für ChatGPT</button><button class="btn fill" id="o">Fragen erzeugen</button></div><div id="res"></div>');
    const pick = wireChooser(d), er = d.querySelector('#er'), res = d.querySelector('#res');
    let force = false;
    const showSet = (rec) => { showQs(res, { thema: rec.thema, fragen: rec.fragen }, (qs) => { rec.fragen = qs; saveSet(rec); }); };
    const renderSaved = () => {
      const box = d.querySelector('#saved'), list = NB.fragen || []; box.innerHTML = '';
      if (!list.length) return;
      box.innerHTML = '<label>Gespeicherte Fragen</label>';
      list.forEach((rec) => {
        const row = document.createElement('div'); row.className = 'q';
        row.innerHTML = '<h4 style="font-size:16px;margin:0 0 4px">' + esc(rec.thema || rec.fach || 'Fragen') + '</h4><p>' + fmtDate(rec.zeit) + ' · Seite ' + esc((rec.seiten || []).join(', ').slice(0, 40)) + ' · ' + rec.fragen.length + ' Fragen</p><div class="chips" style="margin-top:6px"><span class="chip">Öffnen</span><span class="chip">Löschen</span></div>';
        const [o, x] = row.querySelectorAll('.chip');
        o.onclick = () => { showSet(rec); };
        x.onclick = async () => { NB.fragen = (NB.fragen || []).filter((r) => r.id !== rec.id); await dbPut('items', NB).catch(() => {}); renderSaved(); };
        box.append(row);
      });
    };
    renderSaved();
    d.querySelectorAll('#st .chip').forEach((c) => c.onclick = () => c.classList.toggle('on'));
    d.querySelector('#c').onclick = closeDlg;
    const opts = () => ({ fach: d.querySelector('#fach').value, fokus: d.querySelector('#fokus').value, stufen: [...d.querySelectorAll('#st .chip.on')].map((c) => c.dataset.s), anzahl: +d.querySelector('#an').value });
    const prep = () => {
      er.textContent = '';
      const pw = d.querySelector('#pw'); if (pw && pw.value) setPw(pw.value);
      if (!getPw()) { er.textContent = 'Bitte Passwort eingeben.'; return null; }
      const o = opts(); if (!o.stufen.length) { er.textContent = 'Mindestens ein Niveau wählen.'; return null; }
      const idx = pick(); if (!idx.length) { er.textContent = 'Die gewählten Seiten sind leer.'; return null; }
      return { o, idx };
    };
    const lock = (on) => { d.querySelector('#o').disabled = on; d.querySelector('#gpt').disabled = on; };
    const syncSel = async (idx, btn) => {
      const old = btn.textContent;
      try { await syncVault(idx, { onProgress: (k, t) => { btn.textContent = 'Lese Seite ' + Math.min(k + 1, t) + '/' + t + ' …'; } }); }
      finally { btn.textContent = old; }
    };
    d.querySelector('#o').onclick = async () => {
      const p = prep(); if (!p) return; const btn = d.querySelector('#o'), old = btn.textContent; lock(true);
      const key = setKey(p), hit = (NB.fragen || []).find((x) => x.key === key);
      if (hit && !force) { showSet(hit); force = true; btn.textContent = 'Neu erzeugen'; toast('Gespeicherte Fragen vom ' + fmtDate(hit.zeit)); lock(false); return; }
      try {
        await syncSel(p.idx, btn);
        btn.textContent = 'Erzeuge Fragen …';
        const j = await api('/api/fragen', { nb: NB.id, seitenIds: p.idx.map((i) => pagesData[i].id), fach: p.o.fach, fokus: p.o.fokus, stufen: p.o.stufen, anzahl: p.o.anzahl });
        if (!j.fragen || !j.fragen.length) throw new Error(j.hinweis || 'Keine Fragen erzeugt – Seiten zu leer oder unleserlich.');
        const rec = { id: uid(), key, zeit: Date.now(), seiten: p.idx.map((i) => i + 1), thema: j.thema, fach: p.o.fach, fragen: j.fragen.map((q) => ({ ...q, star: false })) };
        await saveSet(rec); showSet(rec); renderSaved(); force = true; btn.textContent = 'Neu erzeugen';
      } catch (x) { er.textContent = x.message; btn.textContent = old; }
      lock(false);
    };
    d.querySelector('#gpt').onclick = async () => {
      const p = prep(); if (!p) return; const btn = d.querySelector('#gpt'), old = btn.textContent; lock(true);
      try {
        await syncSel(p.idx, btn);
        btn.textContent = 'Hole Text …';
        const j = await api('/api/vault', { nb: NB.id, voll: true, ids: p.idx.map((i) => pagesData[i].id) });
        if (!j.markdown || !j.markdown.trim()) throw new Error('Kein Text gefunden.');
        const prompt = buildPrompt(p.o, j.markdown);
        res.innerHTML = '<hr style="border:0;border-top:1px solid var(--bd);margin:16px 0"><b>Prompt für ChatGPT</b><p style="color:var(--mut);font-size:14px;margin:6px 0">Erst „Kopieren“, dann „ChatGPT öffnen“ und dort einfügen. Funktioniert mit dem Gratis-Plan.</p>' +
          '<textarea id="pt" rows="10" readonly style="font-size:13px"></textarea><div class="acts"><button class="btn" id="cp">Kopieren</button><button class="btn fill" id="og">ChatGPT öffnen</button></div>';
        const ta = res.querySelector('#pt'); ta.value = prompt;
        res.querySelector('#cp').onclick = async (e) => { const ok = await copyText(prompt, ta); e.target.textContent = ok ? '✓ Kopiert' : 'Text markieren & kopieren'; };
        res.querySelector('#og').onclick = () => { window.open('https://chatgpt.com/', '_blank'); };
        res.scrollIntoView({ behavior: 'smooth' });
      } catch (x) { er.textContent = x.message; }
      btn.textContent = old; lock(false);
    };
  };

  /* ---------- (f) Vault-Dialog ---------- */
  $('vaultBtn').onclick = async () => {
    if (!NB) return;
    const d = dialog('<h3>📖 Vault</h3><div id="vs" style="margin-bottom:8px">Lade …</div>' +
      (getPw() ? '' : '<label>Passwort</label><input id="pw" type="password" placeholder="Zugangspasswort">') +
      '<p style="color:var(--mut);font-size:14px;margin:6px 0">Der Vault speichert die abgeschriebene Handschrift als Text. „Alle Seiten lesen“ liest jede Seite, die neu oder geändert ist, und braucht dafür Claude-Kontingent (besonders bei PDF-Seiten).</p>' +
      '<div class="err" id="er"></div><div class="acts"><button class="btn" id="c">Schließen</button><button class="btn fill" id="all">Alle Seiten lesen</button></div>' +
      '<label>Abgeschriebene Seiten (Markdown)</label><textarea id="md" rows="12" style="font-size:13px"></textarea><div class="acts"><button class="btn" id="cp">Kopieren</button></div>');
    const vs = d.querySelector('#vs'), er = d.querySelector('#er'), md = d.querySelector('#md');
    d.querySelector('#c').onclick = closeDlg;
    const load = async () => {
      const pw = d.querySelector('#pw'); if (pw && pw.value) setPw(pw.value);
      if (!getPw()) { vs.textContent = 'Passwort nötig.'; return; }
      try {
        const info = await fetchInfo(); const c = counts(info);
        vs.innerHTML = '<b>' + c.done + ' von ' + c.total + '</b> Seiten gelesen' + (c.total - c.done ? ' (' + (c.total - c.done) + ' neu oder geändert)' : '') + '.';
        const j = await api('/api/vault', { nb: NB.id, voll: true });
        md.value = j.markdown || '(noch nichts gelesen)';
      } catch (x) { vs.textContent = ''; er.textContent = x.message; }
    };
    d.querySelector('#all').onclick = async (e) => {
      er.textContent = ''; const btn = e.target, old = btn.textContent; btn.disabled = true;
      const pw = d.querySelector('#pw'); if (pw && pw.value) setPw(pw.value);
      try {
        await syncVault(pagesData.map((_, i) => i), { onProgress: (k, t) => { btn.textContent = 'Lese Seite ' + Math.min(k + 1, t) + '/' + t + ' …'; } });
        toast('Vault aktuell');
      } catch (x) { er.textContent = x.message; }
      btn.textContent = old; btn.disabled = false; load();
    };
    d.querySelector('#cp').onclick = async (e) => { const ok = await copyText(md.value, md); e.target.textContent = ok ? '✓ Kopiert' : 'Text markieren & kopieren'; };
    load();
  };

  window.vaultSync = syncVault;
})();
