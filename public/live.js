/* Live-Fragen: Fragen-Fenster rechts neben der Seite. Erzeugt automatisch Fragen für die aktuelle Seite,
   sobald die Schreibpause (Vault-Sync) durch ist, und speichert sie pro Seite im Notizbuch (NB.seitenFragen). */
(function () {
  'use strict';
  const LS = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch {} return null; };
  let open = LS('nf_live') === '1', auto = LS('nf_auto') !== '0', busy = false, status = '', err = '', dwellT = null, pending = null;

  const st = document.createElement('style');
  st.textContent = `
#qpanel{position:absolute;right:0;top:calc(54px + env(safe-area-inset-top));bottom:0;width:340px;background:var(--bar);border-left:1px solid var(--bd);z-index:6;display:none;flex-direction:column;box-shadow:-6px 0 20px #0002}
#nb.qopen #qpanel{display:flex}
@media(min-width:900px){#nb.qopen #scroll{margin-right:340px}#qpanel{box-shadow:none}}
@media(max-width:899px){#qpanel{width:min(380px,88vw)}}
#qpanel header{padding:12px 14px 8px;border-bottom:1px solid var(--bd)}
#qpanel header b{font-size:16px;display:block}
#qpanel .ctl{display:flex;align-items:center;gap:8px;margin-top:8px;flex-wrap:wrap}
#qpanel .sw2{display:flex;align-items:center;gap:8px;font-size:14px;min-height:44px}
#qpanel .sw2 i{width:46px;height:28px;border-radius:14px;background:#b9bcc8;position:relative;transition:background .18s;flex:none}
#qpanel .sw2 i::after{content:"";position:absolute;top:3px;left:3px;width:22px;height:22px;border-radius:50%;background:#fff;transition:transform .18s}
#qpanel .sw2.on i{background:var(--ac)}#qpanel .sw2.on i::after{transform:translateX(18px)}
#qpanel .stat{font-size:13px;color:var(--mut);min-height:18px;margin-top:2px}
#qpanel .stat.err{color:#d11;font-weight:600}
#qpanel .qbody{flex:1;overflow:auto;padding:10px 12px 40px}
#qpanel .q{border-left:6px solid #0ea5a4;background:var(--card);border-radius:10px;padding:10px 12px;margin:0 0 10px}
#qpanel .q.sehrgut{border-left-color:#d97706}
#qpanel .q .tag{font-size:11px;font-weight:700;text-transform:uppercase;color:#0ea5a4}#qpanel .q.sehrgut .tag{color:#d97706}
#qpanel .q h4{margin:2px 0 6px;font-size:17px;line-height:1.35;font-weight:600}
#qpanel .q p{margin:4px 0;color:var(--mut);font-size:13px}
#qpanel .q details{font-size:14px;color:var(--mut)}#qpanel .q summary{color:var(--ac);font-weight:600;padding:6px 0;cursor:pointer}
#qpanel .q.star{background:#2f6bff1a}
#qpanel .q .row{display:flex;gap:8px;margin-top:6px;flex-wrap:wrap}
#qpanel .leer{color:var(--mut);text-align:center;margin-top:50px;line-height:1.6;padding:0 14px}
#qpanel .mini{min-height:44px;padding:0 14px;border-radius:10px;background:#2f6bff1f;color:var(--ac);font-weight:600}
@media(prefers-color-scheme:dark){#qpanel .q{background:#1b1c24}#qpanel .sw2 i{background:#555867}}
`;
  document.head.append(st);

  const panel = document.createElement('aside'); panel.id = 'qpanel'; $('nb').append(panel);
  const btn = document.createElement('button'); btn.className = 'ib'; btn.id = 'liveBtn'; btn.title = 'Fragen für diese Seite'; btn.setAttribute('aria-label', 'Fragen-Fenster');
  btn.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5M12 16.5h.01"/></svg>';
  $('vaultBtn').before(btn);

  const V = () => window.NFVault;
  const cur = () => pagesData[curIdx];
  const entry = () => { const pg = cur(); return pg && NB && NB.seitenFragen && NB.seitenFragen[pg.id]; };
  const persist = () => dbPut('items', NB).catch(() => toast('Fragen konnten nicht gespeichert werden'));
  const hhmm = (t) => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

  function render() {
    $('nb').classList.toggle('qopen', open && !!NB); btn.classList.toggle('on', open);
    if (!open || !NB) return;
    const pg = cur(), e = entry();
    panel.innerHTML = '<header><b>Fragen zu Seite ' + (curIdx + 1) + '</b><div class="ctl"><button class="sw2' + (auto ? ' on' : '') + '" id="qAuto" type="button" aria-pressed="' + auto + '"><i></i>Automatisch</button><button class="mini" id="qNew" type="button">Neu erzeugen</button><button class="mini" id="qClose" type="button" aria-label="Schließen">✕</button></div><div class="stat' + (err ? ' err' : '') + '" id="qStat"></div></header><div class="qbody" id="qBody"></div>';
    panel.querySelector('#qStat').textContent = err || status || (e ? 'Aktualisiert um ' + hhmm(e.zeit) : '');
    panel.querySelector('#qAuto').onclick = () => { auto = !auto; LS('nf_auto', auto ? '1' : '0'); render(); if (auto) generate(curIdx, false); };
    panel.querySelector('#qNew').onclick = () => generate(curIdx, true);
    panel.querySelector('#qClose').onclick = () => { open = false; LS('nf_live', '0'); render(); };
    const body = panel.querySelector('#qBody');
    if (!e || !e.fragen.length) { body.innerHTML = '<div class="leer">' + (pg && V() && V().hasContent(pg) ? (busy ? 'Einen Moment …' : 'Noch keine Fragen für diese Seite.<br>' + (auto ? 'Sie erscheinen automatisch, kurz nachdem du aufhörst zu schreiben.' : 'Tippe auf „Neu erzeugen“.')) : 'Schreib etwas auf die Seite – die Fragen erscheinen dann automatisch hier.') + '</div>'; return; }
    ['sehrgut', 'gut'].forEach((s) => e.fragen.filter((q) => q.stufe === s).forEach((q) => {
      const d = document.createElement('div'); d.className = 'q ' + s + (q.star ? ' star' : '');
      d.innerHTML = '<div class="tag">' + (s === 'sehrgut' ? 'Sehr gut' : 'Gut') + '</div><h4>' + esc(q.frage) + '</h4><p>' + esc(q.warum) + '</p><details><summary>Antwort-Hinweis</summary><p>' + esc(q.antwort) + '</p></details><div class="row"><button class="mini" type="button">' + (q.star ? '★ Gemerkt' : '☆ Merken') + '</button><button class="mini" type="button">Kopieren</button></div>';
      const [a, b] = d.querySelectorAll('.mini');
      a.onclick = () => { q.star = !q.star; persist(); render(); };
      b.onclick = () => { if (navigator.clipboard) navigator.clipboard.writeText(q.frage).then(() => { b.textContent = '✓ Kopiert'; }, () => {}); };
      body.append(d);
    }));
  }
  const setStatus = (t) => { status = t; const el = panel.querySelector('#qStat'); if (el && !err) el.textContent = t; };

  async function generate(i, force) {
    const v = V(), pg = pagesData[i], nb = NB;
    if (!nb || !pg || !v || !v.hasContent(pg) || !v.getPw() || !navigator.onLine) { if (open && v && !v.getPw()) { err = 'Passwort fehlt – einmal im ✨-Dialog eingeben.'; render(); } return; }
    const h = v.pageHash(pg), e = (nb.seitenFragen || {})[pg.id];
    if (e && e.hash === h && !force) return;
    if (e && !force && Date.now() - e.zeit < 60000) return;
    if (busy) { pending = [i, force]; return; }
    busy = true; err = ''; render(); setStatus('Lese Seite ' + (i + 1) + ' …');
    try {
      await v.syncVault([i]);
      setStatus('Erzeuge Fragen …');
      const j = await v.api('/api/fragen', { nb: nb.id, seitenIds: [pg.id], fach: nb.name || '', stufen: ['gut', 'sehrgut'], anzahl: 2 });
      if (!j.fragen || !j.fragen.length) throw new Error(j.hinweis || 'Noch zu wenig Text auf der Seite.');
      const keep = ((e && e.fragen) || []).filter((q) => q.star);
      nb.seitenFragen = nb.seitenFragen || {};
      nb.seitenFragen[pg.id] = { hash: h, zeit: Date.now(), thema: j.thema, fragen: [...keep, ...j.fragen.map((q) => ({ ...q, star: false }))] };
      await dbPut('items', nb).catch(() => {});
      status = '';
    } catch (x) { err = x.status === 401 ? 'Falsches Passwort – im ✨-Dialog neu eingeben.' : (x.message || 'Fehler'); status = ''; }
    busy = false; render();
    if (pending) { const [pi, pf] = pending; pending = null; generate(pi, pf); }
  }

  function onPage() {
    render(); clearTimeout(dwellT);
    if (!open || !auto || !NB) return;
    dwellT = setTimeout(() => generate(curIdx, false), 8000);   // Seite ruhig angesehen → Fragen vorbereiten
  }
  const upn = window.updatePnum;
  window.updatePnum = function () { const r = upn.apply(this, arguments); try { onPage(); } catch {} return r; };
  const sv = window.save;
  window.save = function (i) { const r = sv.apply(this, arguments); if (open && auto && i === curIdx && !busy) { err = ''; setStatus('Warte auf Schreibpause …'); } return r; };

  btn.onclick = () => { open = !open; LS('nf_live', open ? '1' : '0'); render(); if (open && auto) generate(curIdx, false); };
  window.NFLive = {
    afterSync(ids) { const pg = cur(); if (open && auto && pg && ids.includes(pg.id)) generate(curIdx, false); },
    render,
  };
  setInterval(() => { if (!NB) { $('nb').classList.remove('qopen'); } else if (open && !$('nb').classList.contains('qopen')) render(); }, 1000);
})();
