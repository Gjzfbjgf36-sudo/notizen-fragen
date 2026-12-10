'use strict';
const PW = 820, DPR = Math.min(window.devicePixelRatio || 1, 3);
const $ = (i) => document.getElementById(i);
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function needPdf() { if (typeof pdfjsLib === 'undefined') throw new Error('PDF-Bibliothek nicht geladen (offline?)'); if (!pdfjsLib.GlobalWorkerOptions.workerSrc) pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js'; return pdfjsLib; }

/* ---------- Speicher (IndexedDB) ---------- */
const DB = new Promise((res, rej) => {
  const r = indexedDB.open('notizen', 2);
  r.onupgradeneeded = () => { const d = r.result; ['items', 'pages', 'blobs', 'vault'].forEach((s) => { if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' }); }); };
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const tx = async (s, m, f) => { const d = await DB; return new Promise((res, rej) => { const t = d.transaction(s, m); const o = f(t.objectStore(s)); t.oncomplete = () => res(o.result); t.onerror = () => rej(t.error); }); };
const dbPut = (s, v) => tx(s, 'readwrite', (o) => o.put(v));
const dbGet = (s, id) => tx(s, 'readonly', (o) => o.get(id));
const dbDel = (s, id) => tx(s, 'readwrite', (o) => o.delete(id));
const dbAll = (s) => tx(s, 'readonly', (o) => o.getAll());
if (navigator.storage?.persist) navigator.storage.persist();

function toast(t, ms = 2500) { const e = $('toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(toast.t); if (ms) toast.t = setTimeout(() => e.style.display = 'none', ms); }
function dialog(html) { $('dlg').innerHTML = html; $('ov').classList.add('on'); return $('dlg'); }
function closeDlg() { $('ov').classList.remove('on'); }
$('ov').addEventListener('pointerdown', (e) => { if (e.target === $('ov') && !$('dlg').dataset.lock) closeDlg(); });

const COVERS = ['#2f6bff', '#e5484d', '#30a46c', '#f5a524', '#8e4ec6', '#12a594', '#e93d82', '#3a3f4b'];
const PAPERS = { blank: 'Blanko', lined: 'Liniert', grid: 'Kariert', dots: 'Punkte' };

/* ---------- Bibliothek ---------- */
let items = [], cwd = null, editMode = false;
async function loadItems() { items = await dbAll('items'); }
function pathOf(id) { const p = []; while (id) { const it = items.find((i) => i.id === id); if (!it) break; p.unshift(it); id = it.parent; } return p; }
let sec = 'docs', query = '';
const TITLES = { docs: 'Dokumente', fav: 'Favoriten', trash: 'Papierkorb' };
function renderLib() {
  const live = items.filter((i) => !i.trash);
  $('nDocs').textContent = live.filter((i) => i.type === 'notebook').length || '';
  $('nFav').textContent = live.filter((i) => i.fav).length || '';
  $('nTr').textContent = items.filter((i) => i.trash && !(items.find((p) => p.id === i.parent)?.trash)).length || '';
  document.querySelectorAll('#lsb button').forEach((b) => b.classList.toggle('on', b.dataset.sec === sec));
  const pth = sec === 'docs' ? pathOf(cwd) : [];
  $('libTitle').textContent = sec === 'docs' && pth.length ? pth[pth.length - 1].name : TITLES[sec];
  $('crumb').innerHTML = sec === 'docs' && pth.length ? '<a data-id="">Dokumente</a>' + pth.map((p) => ' › <a data-id="' + p.id + '">' + esc(p.name) + '</a>').join('') : '';
  $('crumb').querySelectorAll('a').forEach((a) => a.onclick = () => { cwd = a.dataset.id || null; renderLib(); });
  let list;
  if (query) list = live.filter((i) => i.name.toLowerCase().includes(query));
  else if (sec === 'fav') list = live.filter((i) => i.fav);
  else if (sec === 'trash') list = items.filter((i) => i.trash && !(items.find((p) => p.id === i.parent)?.trash));
  else list = live.filter((i) => (i.parent || null) === cwd);
  list.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, 'de', { numeric: true }) : a.type === 'folder' ? -1 : 1));
  const g = $('grid'); g.className = 'grid' + (editMode ? ' edit' : '');
  $('editBtn').textContent = editMode ? 'Fertig' : 'Auswählen';
  g.innerHTML = '';
  if (!list.length) g.innerHTML = '<div class="leer" style="grid-column:1/-1">' + (sec === 'trash' ? 'Papierkorb ist leer.' : sec === 'fav' ? 'Noch keine Favoriten.<br>Auswählen → Dokument antippen → „Favorit“.' : query ? 'Nichts gefunden.' : 'Noch leer.<br>Mit dem blauen ＋ Notizbuch, Ordner oder Import anlegen.') + '</div>';
  for (const it of list) {
    const d = document.createElement('div'); d.className = 'it';
    const n = items.filter((i) => i.parent === it.id && !i.trash).length;
    d.innerHTML = '<div class="rel">' + (it.fav ? '<span class="fav">★</span>' : '') +
      (it.type === 'folder' ? '<div class="fold" style="color:' + (it.color || '#f5a524') + '"><svg viewBox="0 0 64 52" width="96" height="78"><path d="M4 10a6 6 0 0 1 6-6h14l6 7h24a6 6 0 0 1 6 6v27a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6z" fill="currentColor"/><path d="M4 20h56v21a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6z" fill="#fff" fill-opacity=".28"/></svg></div>' : '<div class="cov" style="background:' + it.color + '"><span>' + esc(it.name) + '</span></div>') + '</div>' +
      '<b>' + esc(it.name) + '</b><small>' + (it.type === 'folder' ? n + ' Objekte' : (it.pages?.length || 0) + ' Seiten') + '</small>';
    d.onclick = () => {
      if (sec === 'trash') return trashMenu(it);
      if (editMode) return itemMenu(it);
      if (it.type === 'folder') { cwd = it.id; if (sec !== 'docs') sec = 'docs'; query = ''; $('q').value = ''; renderLib(); } else openNb(it.id);
    };
    let lp; d.addEventListener('pointerdown', () => { lp = setTimeout(() => { if (sec !== 'trash') itemMenu(it); }, 550); });
    ['pointerup', 'pointerleave', 'pointermove'].forEach((ev) => d.addEventListener(ev, () => clearTimeout(lp)));
    g.append(d);
  }
}
document.querySelectorAll('#lsb button').forEach((b) => b.onclick = () => { sec = b.dataset.sec; if (sec === 'docs') cwd = null; editMode = false; renderLib(); });
$('q').oninput = (e) => { query = e.target.value.trim().toLowerCase(); renderLib(); };
$('editBtn').onclick = () => { editMode = !editMode; renderLib(); };
$('plus').onclick = () => {
  const d = dialog('<h3>Neu</h3><div class="menu"><button id="m1">📓 &nbsp;Notizbuch</button><button id="m2">📁 &nbsp;Ordner</button><button id="m3">⬇︎ &nbsp;Importieren (PDF, Bilder, Text, ZIP)</button></div>');
  d.querySelector('#m1').onclick = () => { closeDlg(); $('newNb').click(); };
  d.querySelector('#m2').onclick = () => { closeDlg(); $('newFold').click(); };
  d.querySelector('#m3').onclick = () => { closeDlg(); $('impBtn').click(); };
};
function itemMenu(it) {
  const d = dialog('<h3>' + esc(it.name) + '</h3><div class="menu"><button id="a1">✏️ &nbsp;Umbenennen</button><button id="a4">🎨 &nbsp;Farbe ändern</button><button id="a2">' + (it.fav ? '☆ &nbsp;Aus Favoriten entfernen' : '★ &nbsp;Zu Favoriten') + '</button><button id="a3" style="color:#d11">🗑 &nbsp;In den Papierkorb</button></div>');
  d.querySelector('#a1').onclick = () => renameItem(it);
  d.querySelector('#a4').onclick = () => colorItem(it);
  d.querySelector('#a2').onclick = async () => { it.fav = !it.fav; await dbPut('items', it); closeDlg(); renderLib(); };
  d.querySelector('#a3').onclick = async () => { it.trash = true; await dbPut('items', it); closeDlg(); renderLib(); };
}
function colorItem(it) {
  const d = dialog('<h3>Farbe: ' + esc(it.name) + '</h3><div class="cols" id="cc"></div><label>Eigene Farbe</label><input id="cx" type="color" style="height:48px;padding:4px"><div class="acts"><button class="btn" id="c">Schließen</button></div>');
  const set = async (c) => { it.color = c; await dbPut('items', it); renderLib(); d.querySelectorAll('#cc .c').forEach((x) => x.classList.toggle('on', x.dataset.c === c)); };
  const cc = d.querySelector('#cc');
  COVERS.forEach((c) => { const s = document.createElement('div'); s.className = 'c' + (c === it.color ? ' on' : ''); s.dataset.c = c; s.style.background = c; s.onclick = () => set(c); cc.append(s); });
  const cx = d.querySelector('#cx'); cx.value = /^#[0-9a-f]{6}$/i.test(it.color || '') ? it.color : '#f5a524'; cx.onchange = () => set(cx.value);
  d.querySelector('#c').onclick = closeDlg;
}
function trashMenu(it) {
  const d = dialog('<h3>' + esc(it.name) + '</h3><div class="menu"><button id="a1">↩︎ &nbsp;Wiederherstellen</button><button id="a2" style="color:#d11">❌ &nbsp;Endgültig löschen</button></div>');
  d.querySelector('#a1').onclick = async () => { it.trash = false; if (it.parent && items.find((p) => p.id === it.parent)?.trash) it.parent = null; await dbPut('items', it); closeDlg(); renderLib(); };
  d.querySelector('#a2').onclick = () => { closeDlg(); delItem(it); };
}
async function delItem(it) {
  const kids = (id) => items.filter((i) => i.parent === id).flatMap((k) => [k, ...(k.type === 'folder' ? kids(k.id) : [])]);
  const all = [it, ...(it.type === 'folder' ? kids(it.id) : [])];
  if (!confirm('„' + it.name + '“' + (all.length > 1 ? ' und alles darin' : '') + ' endgültig löschen?')) return;
  for (const x of all) { if (x.type === 'notebook') { const bl = new Set(x.pdf ? [x.pdf] : []); for (const p of x.pages || []) { const pg = await dbGet('pages', p); if (pg?.bg?.pdf) bl.add(pg.bg.pdf); if (pg?.bg?.img) { bl.add(pg.bg.img); dropImg(pg.bg.img); } await dbDel('pages', p); } for (const b of bl) await dbDel('blobs', b); } if (x.type === 'notebook') for (const v of (await dbAll('vault')).filter((r) => r.nb === x.id)) await dbDel('vault', v.id); await dbDel('items', x.id); }
  await loadItems(); renderLib();
}
function renameItem(it) {
  const d = dialog('<h3>Umbenennen</h3><input id="rn" value="' + esc(it.name) + '"><div class="acts"><button class="btn" id="c">Abbrechen</button><button class="btn fill" id="o">Speichern</button></div>');
  d.querySelector('#c').onclick = closeDlg;
  d.querySelector('#o').onclick = async () => { it.name = d.querySelector('#rn').value.trim() || it.name; await dbPut('items', it); closeDlg(); renderLib(); };
}
$('newFold').onclick = () => {
  if (sec !== 'docs') { sec = 'docs'; cwd = null; }
  const d = dialog('<h3>Neuer Ordner</h3><input id="nm" placeholder="Name (z. B. Geschichte)"><div class="acts"><button class="btn" id="c">Abbrechen</button><button class="btn fill" id="o">Anlegen</button></div>');
  d.querySelector('#c').onclick = closeDlg; d.querySelector('#nm').focus();
  d.querySelector('#o').onclick = async () => { const n = d.querySelector('#nm').value.trim(); if (!n) return; await dbPut('items', { id: uid(), type: 'folder', parent: cwd, name: n, created: Date.now() }); closeDlg(); await loadItems(); renderLib(); };
};
$('newNb').onclick = () => {
  if (sec !== 'docs') { sec = 'docs'; cwd = null; }
  let col = COVERS[0], paper = 'lined';
  const d = dialog('<h3>Neues Notizbuch</h3><label>Name</label><input id="nm" placeholder="Titel"><label>Cover</label><div class="cols" id="cc"></div><label>Papier</label><div class="chips" id="pp"></div><div class="acts"><button class="btn" id="c">Abbrechen</button><button class="btn fill" id="o">Erstellen</button></div>');
  const cc = d.querySelector('#cc'), pp = d.querySelector('#pp');
  COVERS.forEach((c, i) => { const s = document.createElement('div'); s.className = 'c' + (i ? '' : ' on'); s.style.background = c; s.onclick = () => { col = c; cc.querySelectorAll('.c').forEach((x) => x.classList.toggle('on', x === s)); }; cc.append(s); });
  Object.entries(PAPERS).forEach(([k, v]) => { const s = document.createElement('span'); s.className = 'chip' + (k === paper ? ' on' : ''); s.textContent = v; s.onclick = () => { paper = k; pp.querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x === s)); }; pp.append(s); });
  d.querySelector('#c').onclick = closeDlg; d.querySelector('#nm').focus();
  d.querySelector('#o').onclick = async () => {
    const n = d.querySelector('#nm').value.trim() || 'Unbenannt';
    const pg = { id: uid(), bg: { kind: paper }, h: 1160, strokes: [], texts: [] };
    await dbPut('pages', pg);
    const nbk = { id: uid(), type: 'notebook', parent: cwd, name: n, color: col, paper, pages: [pg.id], created: Date.now() };
    await dbPut('items', nbk); closeDlg(); await loadItems(); openNb(nbk.id);
  };
};

/* ---------- Import (PDF + ZIP) ---------- */
$('impBtn').onclick = () => {
  const d = dialog('<h3>Importieren</h3><p><b>PDF, Bilder (JPG, PNG …), Textdateien (.txt, .md) und ZIP</b> werden unterstützt. Mehrere Bilder ergeben ein Notizbuch mit einer Seite pro Bild. Aus GoodNotes: Notizbuch oder Ordner auswählen → <b>Teilen/Exportieren → PDF</b> (bei einem Ordner entsteht eine ZIP). In einer ZIP bleibt die Ordnerstruktur erhalten. Word oder PowerPoint bitte vorher als PDF exportieren.</p><div class="acts"><button class="btn" id="c">Abbrechen</button><button class="btn fill" id="o">Dateien wählen …</button></div>');
  d.querySelector('#c').onclick = closeDlg; d.querySelector('#o').onclick = () => { closeDlg(); $('file').click(); };
};
$('file').onchange = async (e) => {
  const fs = [...e.target.files]; e.target.value = '';
  try {
    const loose = [], errs = [];
    for (const f of fs) {
      try {
        if (/\.zip$/i.test(f.name)) await importZip(f);
        else if (isPdf(f)) await importPdf(await f.arrayBuffer(), f.name.replace(/\.pdf$/i, ''), cwd);
        else if (isImg(f)) loose.push(f);
        else if (isTxt(f)) { const recs = await pagesFromFile(f); await makeNb(f.name.replace(/\.[^.]+$/, ''), cwd, recs); }
        else throw new Error('„' + f.name + '“: Dateityp nicht unterstützt (Word/PowerPoint bitte als PDF exportieren)');
      } catch (x) { console.error(x); errs.push(x.message); }
    }
    if (loose.length) {
      loose.sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }));
      const recs = []; let n = 0;
      for (const f of loose) { toast('Bild ' + (++n) + '/' + loose.length + ' …', 0); try { recs.push(...await pagesFromFile(f)); } catch (x) { errs.push(x.message); } }
      if (recs.length) await makeNb(loose.length === 1 ? loose[0].name.replace(/\.[^.]+$/, '') : 'Bilder ' + new Date().toLocaleDateString('de-DE'), cwd, recs);
    }
    await loadItems(); renderLib();
    if (errs.length) toast('Import mit Fehlern: ' + errs.join(' · ').slice(0, 300), 9000); else toast('Import fertig ✓');
  } catch (x) { console.error(x); toast('Import-Fehler: ' + x.message, 6000); await loadItems(); renderLib(); }
};
async function importZip(file) {
  toast('ZIP wird gelesen …', 0);
  if (typeof JSZip === 'undefined') throw new Error('ZIP-Bibliothek nicht geladen (offline?)');
  const zip = await JSZip.loadAsync(file);
  const ents = []; zip.forEach((p, en) => { if (!en.dir && /\.(pdf|jpe?g|png|gif|webp|heic|heif|bmp|txt|md)$/i.test(p) && !/(^|\/)(__MACOSX|\.)/.test(p)) ents.push([p, en]); });
  if (!ents.length) throw new Error('Keine PDFs, Bilder oder Textdateien in der ZIP gefunden');
  ents.sort((a, b) => a[0].localeCompare(b[0], 'de', { numeric: true }));
  const cache = {}; let i = 0;
  const base = file.name.replace(/\.zip$/i, '');
  // PDFs: je ein Notizbuch. Bilder/Texte: je Ordner in der ZIP ein Notizbuch mit einer Seite pro Datei.
  const pdfs = ents.filter(([p]) => /\.pdf$/i.test(p)), groups = new Map();
  for (const e of ents) if (!/\.pdf$/i.test(e[0])) { const dir = e[0].split('/').slice(0, -1).join('/'); if (!groups.has(dir)) groups.set(dir, []); groups.get(dir).push(e); }
  const flat = ents.every(([p]) => !p.includes('/'));
  let parent0 = cwd;
  if (flat && pdfs.length + groups.size > 1) parent0 = await mkFolder(base, cwd, cache);
  for (const [p, en] of pdfs) {
    const parts = p.split('/'); const name = parts.pop().replace(/\.pdf$/i, '');
    let par = parent0;
    for (const seg of parts) par = await mkFolder(seg, par, cache);
    toast('Importiere ' + (++i) + '/' + ents.length + ': ' + name, 0);
    await importPdf(await en.async('arraybuffer'), name, par);
  }
  for (const [dir, list] of groups) {
    const parts = dir ? dir.split('/') : []; const name = parts.pop() || base;
    let par = parent0;
    for (const seg of parts) par = await mkFolder(seg, par, cache);
    const recs = [];
    for (const [p, en] of list) {
      toast('Importiere ' + (++i) + '/' + ents.length + ': ' + p.split('/').pop(), 0);
      const nm = p.split('/').pop(), ty = /\.(txt|md)$/i.test(nm) ? 'text/plain' : (EXT_MIME[nm.split('.').pop().toLowerCase()] || 'image/jpeg');
      recs.push(...await pagesFromFile({ name: nm, type: ty, arrayBuffer: () => en.async('arraybuffer') }));
    }
    await makeNb(name, par, recs);
  }
}
/* Bilder und Text als Seiten */
const EXT_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', bmp: 'image/bmp' };
const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
const isImg = (f) => /^image\//.test(f.type) || /\.(jpe?g|png|gif|webp|heic|heif|bmp)$/i.test(f.name);
const isTxt = (f) => /^text\//.test(f.type) || /\.(txt|md)$/i.test(f.name);
const imgCache = new Map();   // id -> Promise<ImageBitmap>, höchstens 4 gleichzeitig (Speicher!)
function dropImg(id) { const p = imgCache.get(id); imgCache.delete(id); if (p) p.then((b) => b && b.close && b.close()).catch(() => {}); }
function getImg(id) {
  if (imgCache.has(id)) { const p = imgCache.get(id); imgCache.delete(id); imgCache.set(id, p); return p; }
  const p = (async () => { const b = await dbGet('blobs', id); return b ? createImageBitmap(new Blob([b.data], { type: b.type || 'image/jpeg' })) : null; })();
  imgCache.set(id, p); p.catch(() => imgCache.delete(id));
  while (imgCache.size > 4) dropImg(imgCache.keys().next().value);
  return p;
}
async function imagePage(f) {
  let buf = await f.arrayBuffer(), type = f.type || EXT_MIME[f.name.split('.').pop().toLowerCase()] || 'image/jpeg', bmp;
  try { bmp = await createImageBitmap(new Blob([buf], { type })); } catch { throw new Error('„' + f.name + '“: Bildformat wird von diesem Browser nicht gelesen'); }
  const big = Math.max(bmp.width, bmp.height);
  if (big > 3000 || buf.byteLength > 6e6) { // sehr große Fotos verkleinern, spart Speicher
    const k = Math.min(1, 3000 / big), c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
    const bl = await new Promise((r) => c.toBlob(r, 'image/jpeg', .9)); c.width = c.height = 0;
    if (bl) { buf = await bl.arrayBuffer(); type = 'image/jpeg'; bmp.close?.(); bmp = await createImageBitmap(bl); }
  }
  const id = uid(); await dbPut('blobs', { id, data: buf, type });
  const rec = { id: uid(), bg: { kind: 'img', img: id }, h: Math.round(PW * bmp.height / bmp.width), strokes: [], texts: [] };
  try { await dbPut('pages', rec); } catch (x) { await dbDel('blobs', id).catch(() => {}); throw x; } finally { bmp.close && bmp.close(); }
  return [rec];
}
function wrapText(text) {
  const c = document.createElement('canvas').getContext('2d'); c.font = TXT_FONT; const maxW = PW - 120, lines = [];
  for (const raw of text.replace(/\t/g, '    ').split(/\r?\n/)) {
    if (!raw.trim()) { lines.push(''); continue; }
    let cur = '';
    for (const w of raw.split(/(\s+)/)) { if (c.measureText(cur + w).width > maxW && cur.trim()) { lines.push(cur.trimEnd()); cur = w.trimStart(); } else cur += w; }
    lines.push(cur.trimEnd());
  }
  const pages = []; for (let i = 0; i < lines.length; i += TXT_PER) pages.push(lines.slice(i, i + TXT_PER));
  return pages.length ? pages : [['']];
}
const TXT_FONT = '20px -apple-system,system-ui,sans-serif', TXT_PER = 36, TXT_LH = 28;
async function textPages(f) {
  const recs = []; for (const lines of wrapText(await new Blob([await f.arrayBuffer()]).text())) { const rec = { id: uid(), bg: { kind: 'text', lines }, h: 1160, strokes: [], texts: [] }; await dbPut('pages', rec); recs.push(rec); }
  return recs;
}
async function pagesFromFile(f) {   // → fertige Seiten-Einträge (ohne Notizbuch)
  if (isPdf(f)) return (await importPdfPages(await f.arrayBuffer(), f.name.replace(/\.pdf$/i, ''))).recs;
  if (isImg(f)) return imagePage(f);
  if (isTxt(f)) return textPages(f);
  throw new Error('„' + f.name + '“: Dateityp nicht unterstützt (Word/PowerPoint bitte als PDF exportieren)');
}
async function makeNb(name, parent, recs) {
  await dbPut('items', { id: uid(), type: 'notebook', parent, name, color: COVERS[Math.floor(Math.random() * COVERS.length)], paper: 'blank', pages: recs.map((r) => r.id), created: Date.now() });
}
async function mkFolder(name, parent, cache) {
  const k = (parent || '') + '/' + name; if (cache[k]) return cache[k];
  const ex = (await dbAll('items')).find((i) => i.type === 'folder' && i.name === name && (i.parent || null) === (parent || null));
  if (ex) return cache[k] = ex.id;
  const f = { id: uid(), type: 'folder', parent, name, created: Date.now() }; await dbPut('items', f); return cache[k] = f.id;
}
async function importPdfPages(buf, name) {
  const pdfId = uid();
  const doc = await needPdf().getDocument({ data: new Uint8Array(buf.slice(0)), isEvalSupported: false }).promise;
  await dbPut('blobs', { id: pdfId, data: buf });
  const recs = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const pg = await doc.getPage(i); const v = pg.getViewport({ scale: 1 });
    const rec = { id: uid(), bg: { kind: 'pdf', pdf: pdfId, n: i }, h: PW * v.height / v.width, strokes: [], texts: [] };
    await dbPut('pages', rec); recs.push(rec);
    if (i % 10 === 0) toast(name + ': Seite ' + i + '/' + doc.numPages, 0);
  }
  pdfCache[pdfId] = doc;
  return { pdfId, recs };
}
async function importPdf(buf, name, parent) {
  const { pdfId, recs } = await importPdfPages(buf, name);
  await dbPut('items', { id: uid(), type: 'notebook', parent, name, color: COVERS[Math.floor(Math.random() * COVERS.length)], pdf: pdfId, paper: 'blank', pages: recs.map((r) => r.id), created: Date.now() });
}
const pdfCache = {};
async function getPdf(id) {
  if (pdfCache[id]) return pdfCache[id];
  const b = await dbGet('blobs', id); if (!b) return null;
  if (typeof pdfjsLib === 'undefined') { toast('PDF-Bibliothek nicht geladen – PDF-Seiten werden nicht angezeigt', 4000); return null; }
  return pdfCache[id] = await needPdf().getDocument({ data: new Uint8Array(b.data.slice(0)), isEvalSupported: false }).promise;
}

/* ---------- Zeichnen / Rendern ---------- */
const PENS0 = ['#1c1c1e', '#2f6bff', '#e5484d', '#30a46c', '#f5a524', '#8e4ec6'];
const HLS0 = ['#ffe14a', '#6ee7a0', '#ff9ec7', '#7cc4ff'];
const lsGet = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return Array.isArray(v) && v.length ? v : d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
let PENS = lsGet('nf_pens', PENS0.slice()), HLS = lsGet('nf_hls', HLS0.slice());
const T = { tool: 'pen', pen: PENS[0], hl: HLS[0], w: { pen: 2.2, hl: 18, er: 16 }, finger: false, zoom: 1 };
const WIDTHS = { pen: [1.2, 2.2, 4], hl: [12, 18, 28] };
let NB = null, pagesData = [], els = [], undoS = [], redoS = [], curIdx = 0, renderQ = Promise.resolve();

function drawPaper(ctx, kind, h) {
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, PW, h);
  ctx.strokeStyle = '#c9d4e6'; ctx.lineWidth = 1; ctx.fillStyle = '#c3cde0';
  const S = 34;
  if (kind === 'lined') { for (let y = 100; y < h - 20; y += S) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(PW, y); ctx.stroke(); } ctx.strokeStyle = '#f0a5a5'; ctx.beginPath(); ctx.moveTo(78, 0); ctx.lineTo(78, h); ctx.stroke(); }
  if (kind === 'grid') { for (let y = S; y < h; y += S) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(PW, y); ctx.stroke(); } for (let x = S; x < PW; x += S) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); } }
  if (kind === 'dots') { for (let y = S; y < h; y += S) for (let x = S; x < PW; x += S) { ctx.beginPath(); ctx.arc(x, y, 1.6, 0, 7); ctx.fill(); } }
}
async function drawBg(ctx, pg, scale) { // scale = Canvas-Pixel pro Seiteneinheit
  ctx.save(); ctx.scale(scale, scale);
  if (pg.bg.kind === 'pdf') {
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, PW, pg.h); ctx.restore();
    const doc = await getPdf(pg.bg.pdf); if (!doc) return;
    const p = await doc.getPage(pg.bg.n); const v0 = p.getViewport({ scale: 1 });
    await p.render({ canvasContext: ctx, viewport: p.getViewport({ scale: PW * scale / v0.width }) }).promise;
  } else if (pg.bg.kind === 'img') {
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, PW, pg.h); ctx.restore();
    const bm = await getImg(pg.bg.img); if (bm) { ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; } if (bm) ctx.drawImage(bm, 0, 0, bm.width, bm.height, 0, 0, PW * scale, pg.h * scale);
  } else if (pg.bg.kind === 'text') {
    drawPaper(ctx, 'blank', pg.h); ctx.fillStyle = '#1c1c1e'; ctx.font = TXT_FONT; ctx.textBaseline = 'top';
    (pg.bg.lines || []).forEach((l, i) => ctx.fillText(l, 60, 60 + i * TXT_LH)); ctx.restore();
  } else { drawPaper(ctx, pg.bg.kind, pg.h); ctx.restore(); }
}
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
function seg(ctx, s, i) {
  const P = s.pts, b = P[i - 1], c = P[i], a = P[i - 2] || b;
  const st = i === 1 ? b : mid(a, b), en = mid(b, c);
  ctx.lineWidth = s.w * (0.55 + 0.9 * ((b[2] + c[2]) / 2));
  ctx.beginPath(); ctx.moveTo(st[0], st[1]); ctx.quadraticCurveTo(b[0], b[1], en[0], en[1]); ctx.stroke();
}
function drawStroke(ctx, s) {
  ctx.lineCap = ctx.lineJoin = 'round'; ctx.strokeStyle = s.c; ctx.fillStyle = s.c;
  const P = s.pts;
  if (P.length === 1) { ctx.beginPath(); ctx.arc(P[0][0], P[0][1], s.w / 2, 0, 7); ctx.fill(); return; }
  if (s.t === 'hl') { ctx.globalAlpha = .4; ctx.lineWidth = s.w; ctx.beginPath(); ctx.moveTo(P[0][0], P[0][1]); for (let i = 1; i < P.length; i++) { const m = mid(P[i - 1], P[i]); ctx.quadraticCurveTo(P[i - 1][0], P[i - 1][1], m[0], m[1]); } ctx.lineTo(P.at(-1)[0], P.at(-1)[1]); ctx.stroke(); ctx.globalAlpha = 1; return; }
  for (let i = 1; i < P.length; i++) seg(ctx, s, i);
  const m = mid(P[P.length - 2], P[P.length - 1]); ctx.lineWidth = s.w * 0.7; ctx.beginPath(); ctx.moveTo(m[0], m[1]); ctx.lineTo(P.at(-1)[0], P.at(-1)[1]); ctx.stroke();
}
function drawInk(ctx, pg, scale) {
  ctx.save(); ctx.scale(scale, scale);
  pg.strokes.filter((s) => s.t === 'hl').forEach((s) => drawStroke(ctx, s));
  pg.strokes.filter((s) => s.t !== 'hl').forEach((s) => drawStroke(ctx, s));
  for (const t of pg.texts) { ctx.fillStyle = t.c; ctx.font = t.s + 'px -apple-system,system-ui,sans-serif'; ctx.textBaseline = 'top'; t.t.split('\n').forEach((l, i) => ctx.fillText(l, t.x, t.y + i * t.s * 1.25)); }
  ctx.restore();
}
function redrawInk(i) {
  const e = els[i]; if (!e || !e.ink.width) return;
  const ctx = e.ink.getContext('2d', { desynchronized: true }); ctx.clearRect(0, 0, e.ink.width, e.ink.height); const sc = e.ink.width / PW; drawInk(ctx, pagesData[i], sc);
  if ((SEL && SEL.i === i) || (LASSO && LASSO.i === i)) {
    ctx.save(); ctx.scale(sc, sc); ctx.lineWidth = 1.5 / T.zoom; ctx.lineCap = ctx.lineJoin = 'round';
    if (SEL && SEL.i === i) { const b = SEL.box; ctx.setLineDash([7 / T.zoom, 5 / T.zoom]); ctx.strokeStyle = '#2f6bff'; ctx.fillStyle = '#2f6bff12'; ctx.fillRect(b[0], b[1], b[2] - b[0], b[3] - b[1]); ctx.strokeRect(b[0], b[1], b[2] - b[0], b[3] - b[1]); }
    if (LASSO && LASSO.i === i && LASSO.pts.length > 1) { ctx.setLineDash([6 / T.zoom, 5 / T.zoom]); ctx.strokeStyle = '#4a5370'; ctx.beginPath(); LASSO.pts.forEach((p, j) => j ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke(); }
    ctx.restore();
  }
}
let SEL = null, LASSO = null;
const selbar = () => $('selbar');
function clearSel() { const o = SEL ? SEL.i : LASSO ? LASSO.i : -1; SEL = null; LASSO = null; selbar().classList.remove('on'); if (o >= 0 && els[o]) redrawInk(o); }
function layout(i) {
  const e = els[i], pg = pagesData[i];
  e.div.style.width = PW * T.zoom + 'px'; e.div.style.height = pg.h * T.zoom + 'px';
}
const MAXPX = 8e6;   // iOS-Safari: Canvas-Flaeche begrenzen (sonst weiss/Absturz)
function canvasSize(pg) {
  let w = Math.round(PW * T.zoom * DPR), h = Math.round(pg.h * T.zoom * DPR);
  if (w * h > MAXPX) { const f = Math.sqrt(MAXPX / (w * h)); w = Math.round(w * f); h = Math.round(h * f); }
  return [Math.max(1, w), Math.max(1, h)];
}
function renderPage(i) {
  const e = els[i], pg = pagesData[i]; if (e.on && !e.stale) return; e.on = true; e.stale = false;
  const tok = e.tok = (e.tok || 0) + 1;
  renderQ = renderQ.then(async () => {
    if (!e.on || tok !== e.tok) return;
    const [w, h] = canvasSize(pg), sc = w / PW;
    const bg = document.createElement('canvas'); bg.width = w; bg.height = h;
    try { await drawBg(bg.getContext('2d'), pg, sc); } catch (x) { console.warn(x); }
    if (!e.on || tok !== e.tok) return;
    e.bg.width = w; e.bg.height = h; e.bg.getContext('2d').drawImage(bg, 0, 0);   // Tausch in einem Schritt: kein Aufblitzen
    e.ink.width = w; e.ink.height = h; e.cache = null; redrawInk(i);
  }).catch((x) => console.warn(x));
}
function releasePage(i) { const e = els[i]; if (!e.on) return; e.on = false; e.bg.width = e.bg.height = e.ink.width = e.ink.height = 0; }
let io;
async function openNb(id) {
  NB = items.find((x) => x.id === id);
  pagesData = (await Promise.all(NB.pages.map((p) => dbGet('pages', p)))).filter(Boolean);
  undoS = []; redoS = []; curIdx = 0; syncUndo(); SEL = null; LASSO = null;
  $('ttl').textContent = NB.name; $('lib').classList.remove('on'); $('nb').classList.add('on');
  T.zoom = Math.min(1.25, Math.max(.5, (innerWidth - 40) / PW)); if (innerWidth > 900) T.zoom = 1;
  buildPages(); $('side').classList.remove('on');
  const li = NB.last ? pagesData.findIndex((p) => p.id === NB.last) : -1;
  if (li > 0 && els[li]) { curIdx = li; $('scroll').scrollTop = Math.max(0, els[li].div.offsetTop - 18); updatePnum(); toast('Weiter bei Seite ' + (li + 1)); } else $('scroll').scrollTop = 0;
}
let lastT;
function saveLast() { const nb = NB, pg = pagesData[curIdx]; if (!nb || !pg || nb.last === pg.id) return; nb.last = pg.id; clearTimeout(lastT); lastT = setTimeout(() => dbPut('items', nb).catch(() => {}), 500); }
function buildPages() {
  SEL = null; LASSO = null; selbar().classList.remove('on');
  const box = $('pages'); box.innerHTML = ''; els = [];
  io?.disconnect();
  io = new IntersectionObserver((en) => {
    const sc = $('scroll').getBoundingClientRect(), mid = sc.top + sc.height / 2;
    en.slice().sort((a, b) => Math.abs(a.boundingClientRect.top + a.boundingClientRect.height / 2 - mid) - Math.abs(b.boundingClientRect.top + b.boundingClientRect.height / 2 - mid))
      .forEach((x) => { const i = +x.target.dataset.i; x.isIntersecting ? renderPage(i) : releasePage(i); });
  }, { root: $('scroll'), rootMargin: '600px 0px' });
  pagesData.forEach((pg, i) => {
    const div = document.createElement('div'); div.className = 'pg'; div.dataset.i = i;
    const bg = document.createElement('canvas'), ink = document.createElement('canvas'); ink.className = 'ink';
    div.append(bg, ink); box.append(div);
    els.push({ div, bg, ink, on: false }); layout(i); attachInk(i); io.observe(div);
  });
  const end = document.createElement('button'); end.id = 'addEnd'; end.type = 'button';
  end.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg> Neue Seite';
  end.onclick = () => pickPaper(pagesData.length - 1); box.append(end);
  updatePnum();
}
function updatePnum() { $('pnum').textContent = (curIdx + 1) + ' / ' + pagesData.length; }
$('scroll').addEventListener('scroll', () => {
  const sc = $('scroll'), mid = sc.scrollTop + sc.clientHeight / 3; let best = 0;
  for (let i = 0; i < els.length; i++) { if (els[i].div.offsetTop - sc.offsetTop <= mid) best = i; }
  if (best !== curIdx) { curIdx = best; updatePnum(); markThumb(); clearSel(); saveLast(); }
}, { passive: true });

const pend = new Map(); // Seiten-ID -> Timer
const saveErr = (x) => { console.error(x); toast('Speichern fehlgeschlagen: ' + (x && x.message || x), 6000); };
function save(i) { const pg = pagesData[i]; if (!pg) return; clearTimeout(pend.get(pg.id)); pend.set(pg.id, setTimeout(() => { pend.delete(pg.id); dbPut('pages', pg).catch(saveErr); }, 400)); }
function cancelSave(id) { clearTimeout(pend.get(id)); pend.delete(id); }
function pushUndo(a) { a.pid = pagesData[a.i] && pagesData[a.i].id; undoS.push(a); redoS = []; if (undoS.length > 200) undoS.shift(); syncUndo(); }
function syncUndo() { $('undo').disabled = !undoS.length; $('redo').disabled = !redoS.length; }
function shiftItems(items, dx, dy) { for (const it of items) { if (it.pts) it.pts.forEach((p) => { p[0] += dx; p[1] += dy; }); else { it.x += dx; it.y += dy; } } }
function apply(a, undo) {
  if (a.pid) { const k = pagesData.findIndex((p) => p.id === a.pid); if (k < 0) return; a.i = k; }
  const pg = pagesData[a.i]; if (!pg) return;
  clearSel();
  if (a.op === 'move') { shiftItems(a.items, undo ? -a.dx : a.dx, undo ? -a.dy : a.dy); redrawInk(a.i); save(a.i); return; }
  if (a.op === 'color') { a.items.forEach((x, k) => { x.c = (undo ? a.olds : a.news)[k]; }); redrawInk(a.i); save(a.i); return; }
  const arr = pg[a.k];
  if ((a.op === 'add') !== undo) arr.push(...a.items); else a.items.forEach((x) => { const j = arr.indexOf(x); if (j >= 0) arr.splice(j, 1); });
  redrawInk(a.i); save(a.i);
}
$('undo').onclick = () => { const a = undoS.pop(); if (!a) return; apply(a, true); redoS.push(a); syncUndo(); };
$('redo').onclick = () => { const a = redoS.pop(); if (!a) return; apply(a, false); undoS.push(a); syncUndo(); };

function inPoly(poly, x, y) { let c = false; for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) { const p = poly[a], q = poly[b]; if ((p[1] > y) !== (q[1] > y) && x < (q[0] - p[0]) * (y - p[1]) / (q[1] - p[1]) + p[0]) c = !c; } return c; }
const textBox = (t) => { const L = t.t.split('\n'); return [t.x, t.y, t.x + Math.max(...L.map((l) => l.length)) * t.s * .55, t.y + t.s * 1.25 * L.length]; };
function selBox(strokes, texts) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; const add = (a, b, c, d) => { x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, c); y1 = Math.max(y1, d); };
  strokes.forEach((s) => s.pts.forEach((p) => add(p[0] - s.w, p[1] - s.w, p[0] + s.w, p[1] + s.w))); texts.forEach((t) => add(...textBox(t)));
  return [x0 - 6, y0 - 6, x1 + 6, y1 + 6];
}
const G = { pts: new Map(), ign: new Set(), penActive: false, penUntil: 0, pinch: null };
const palm = () => G.penActive || performance.now() < G.penUntil;
const cancelDraw = () => els.forEach((e) => e.cancel && e.cancel());

function liveHl(i, cur) { // Textmarker live: statische Ebene gecacht, nur der laufende Strich wird neu gezeichnet
  const e = els[i], cv = e.ink; if (!cv.width) return; const sc = cv.width / PW;
  if (!e.cache || e.cache.width !== cv.width || e.cache.height !== cv.height) {
    const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height; const pg = pagesData[i];
    drawInk(c.getContext('2d'), { strokes: pg.strokes.filter((x) => x !== cur), texts: pg.texts }, sc); e.cache = c;
  }
  const ctx = cv.getContext('2d'); ctx.clearRect(0, 0, cv.width, cv.height); ctx.drawImage(e.cache, 0, 0);
  ctx.save(); ctx.scale(sc, sc); drawStroke(ctx, cur); ctx.restore();
}
function attachInk(i) {
  const e = els[i], cv = e.ink; let cur = null, erased = null, lastPt = null, lassoing = false, drag = null, holdT = 0;
  const pos = (ev) => { const r = cv.getBoundingClientRect(); return [(ev.clientX - r.left) / T.zoom, (ev.clientY - r.top) / T.zoom]; };
  const allowed = (ev) => ev.pointerType !== 'touch' || (T.finger && G.pts.size === 1 && G.pts.has(ev.pointerId) && !G.ign.has(ev.pointerId) && !palm());
  const ctx2 = () => cv.getContext('2d');
  cv.addEventListener('touchstart', (ev) => ev.preventDefault(), { passive: false });
  cv.addEventListener('pointerdown', (ev) => {
    if (!allowed(ev)) return; ev.preventDefault();
    const pg = pagesData[i], [x, y] = pos(ev);
    if (T.tool === 'tx') { addText(i, x, y); return; }
    try { cv.setPointerCapture(ev.pointerId); } catch {}
    if (T.tool === 'lasso') {
      if (SEL && SEL.i === i && x >= SEL.box[0] && x <= SEL.box[2] && y >= SEL.box[1] && y <= SEL.box[3]) { drag = { x, y, dx: 0, dy: 0 }; return; }
      clearSel(); LASSO = { i, pts: [[x, y]] }; lassoing = true; return;
    }
    if (T.tool === 'er') { erased = []; eraseAt(i, x, y, erased); return; }
    cur = { t: T.tool, c: T.tool === 'hl' ? T.hl : T.pen, w: T.w[T.tool], pts: [[x, y, ev.pressure || .5]] };
    pg.strokes.push(cur); lastPt = 1;
    const ctx = ctx2(); ctx.save(); ctx.scale(cv.width / PW, cv.width / PW); drawStroke(ctx, cur); ctx.restore();
  });
  const snap = () => {
    if (!cur || cur.t !== 'pen' || cur.snap || cur.pts.length <= 5) return;
    const a = cur.pts[0], b = cur.pts.at(-1); cur.pts = [[a[0], a[1], .5], [b[0], b[1], .5]]; cur.snap = true; redrawInk(i);
  };
  cv.addEventListener('pointermove', (ev) => {
    if (!cur && !erased && !lassoing && !drag) return; ev.preventDefault();
    if (ev.pointerType === 'touch' && (!G.pts.has(ev.pointerId) || G.pts.size !== 1)) return;
    const evs = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [ev];
    for (const q of (evs.length ? evs : [ev])) {
      const [x, y] = pos(q);
      if (erased) { eraseAt(i, x, y, erased); continue; }
      if (lassoing) { LASSO.pts.push([x, y]); continue; }
      if (drag) { const dx = x - drag.x, dy = y - drag.y; shiftItems([...SEL.strokes, ...SEL.texts], dx, dy); SEL.box = [SEL.box[0] + dx, SEL.box[1] + dy, SEL.box[2] + dx, SEL.box[3] + dy]; drag.dx += dx; drag.dy += dy; drag.x = x; drag.y = y; continue; }
      if (cur.snap) { cur.pts[1] = [x, y, .5]; continue; }
      { // Eingabe glätten: Zittern wegfiltern, Druck weich verlaufen lassen (saubere, ruhige Linie)
        const L = cur.pts[cur.pts.length - 1], k = cur.t === 'hl' ? .5 : .62, pr = q.pressure || .5;
        cur.raw = [x, y, pr];
        const sx = L[0] + (x - L[0]) * k, sy = L[1] + (y - L[1]) * k, sp = L[2] + (pr - L[2]) * .3;
        if (Math.hypot(sx - L[0], sy - L[1]) < .3) continue;
        cur.pts.push([sx, sy, sp]);
      }
      if (cur.t === 'pen') { const ctx = ctx2(); ctx.save(); const s = cv.width / PW; ctx.scale(s, s); ctx.lineCap = ctx.lineJoin = 'round'; ctx.strokeStyle = cur.c; seg(ctx, cur, cur.pts.length - 1); ctx.restore(); }
    }
    if (cur && cur.t === 'hl' && !cur.snap) liveHl(i, cur);
    else if (lassoing || drag || (cur && cur.snap)) redrawInk(i);
    if (cur && cur.t === 'pen' && !cur.snap) { clearTimeout(holdT); holdT = setTimeout(snap, 450); }
  });
  const end = (ev) => {
    clearTimeout(holdT); e.cache = null;
    if (cur) {
      if (cur.raw && !cur.snap) { const L = cur.pts[cur.pts.length - 1]; if (Math.hypot(cur.raw[0] - L[0], cur.raw[1] - L[1]) > .4) cur.pts.push([cur.raw[0], cur.raw[1], L[2]]); }
      delete cur.raw; pushUndo({ op: 'add', i, k: 'strokes', items: [cur] }); redrawInk(i); save(i); cur = null;
    }
    if (erased) { if (erased.strokes.length) pushUndo({ op: 'del', i, k: 'strokes', items: erased.strokes }); if (erased.texts.length) pushUndo({ op: 'del', i, k: 'texts', items: erased.texts }); save(i); erased = null; }
    if (drag) { if (drag.dx || drag.dy) { pushUndo({ op: 'move', i, items: [...SEL.strokes, ...SEL.texts], dx: drag.dx, dy: drag.dy }); save(i); } drag = null; redrawInk(i); }
    if (lassoing) {
      lassoing = false; const poly = LASSO.pts; LASSO = null; const pg = pagesData[i];
      let ss = [], tt = [];
      if (poly.length > 3) { ss = pg.strokes.filter((s) => s.pts.filter((p) => inPoly(poly, p[0], p[1])).length >= s.pts.length * .5); tt = pg.texts.filter((t) => inPoly(poly, t.x, t.y)); }
      if (ss.length || tt.length) { SEL = { i, strokes: ss, texts: tt, box: selBox(ss, tt) }; selbar().classList.add('on'); }
      redrawInk(i);
    }
  };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  e.cancel = () => { // laufende Geste verwerfen (zweiter Finger / Handballen)
    clearTimeout(holdT); e.cache = null;
    if (cur) { const pg = pagesData[i]; const j = pg.strokes.indexOf(cur); if (j >= 0) pg.strokes.splice(j, 1); cur = null; redrawInk(i); }
    if (erased) { const pg = pagesData[i]; pg.strokes.push(...(erased.strokes || [])); pg.texts.push(...(erased.texts || [])); erased = null; redrawInk(i); }
    if (drag) { shiftItems([...SEL.strokes, ...SEL.texts], -drag.dx, -drag.dy); SEL.box = [SEL.box[0] - drag.dx, SEL.box[1] - drag.dy, SEL.box[2] - drag.dx, SEL.box[3] - drag.dy]; drag = null; redrawInk(i); }
    if (lassoing) { lassoing = false; LASSO = null; redrawInk(i); }
  };
  cv.addEventListener('contextmenu', (ev) => ev.preventDefault());
  cv.addEventListener('selectstart', (ev) => ev.preventDefault());
  cv.addEventListener('dragstart', (ev) => ev.preventDefault());
}
/* Gesten: ein Finger = verschieben, zwei Finger = Pinch-Zoom; Handballen-Ablehnung */
(function () {
  const sc = $('scroll'), pages = $('pages');
  const dist = () => { const [a, b] = [...G.pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; };
  const midp = () => { const [a, b] = [...G.pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  let raf = 0, mom = 0;
  const vel = { x: 0, y: 0, t: 0 };
  const stopMom = () => { cancelAnimationFrame(mom); mom = 0; };
  function momentum() {   // Auslaufen nach dem Wischen
    stopMom();
    let vx = vel.x, vy = vel.y, last = performance.now();
    const step = (now) => {
      const dt = Math.min(48, now - last); last = now;
      sc.scrollLeft -= vx * dt; sc.scrollTop -= vy * dt;
      const f = Math.pow(0.94, dt / 16); vx *= f; vy *= f;
      if (Math.hypot(vx, vy) > 0.02 && !G.pts.size) mom = requestAnimationFrame(step); else mom = 0;
    };
    mom = requestAnimationFrame(step);
  }
  /* Pinch: live nur per CSS-Transform (kein Neu-Layout, kein Neuzeichnen) – erst beim Loslassen wird der Zoom übernommen */
  function paintPinch() {
    raf = 0; const P = G.pinch; if (!P) return;
    const s = P.z / P.z0, tx = P.mx - P.O.x - s * (P.m0.x - P.O.x), ty = P.my - P.O.y - s * (P.m0.y - P.O.y);
    pages.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + s + ')';
  }
  function startPinch() {
    cancelDraw(); stopMom(); const m = midp(), R = pages.getBoundingClientRect();
    G.pinch = { d0: dist(), m0: m, z0: T.zoom, z: T.zoom, mx: m.x, my: m.y, A: anchorAt(m.x, m.y), O: { x: R.left, y: R.top } };
    pages.style.transformOrigin = '0 0'; pages.style.willChange = 'transform';
  }
  function endPinch() {
    const P = G.pinch; if (!P) return; G.pinch = null; cancelAnimationFrame(raf); raf = 0;
    pages.style.transform = ''; pages.style.willChange = '';
    if (Math.abs(P.z - P.z0) < 0.005) return;
    zoomLive(P.z, P.A, P.mx, P.my); zoomSettle();
  }
  G.stopMom = stopMom; let wt = 0;
  sc.addEventListener('wheel', (ev) => { if (!ev.ctrlKey) return; ev.preventDefault(); const A = anchorAt(ev.clientX, ev.clientY); zoomLive(T.zoom * Math.exp(-ev.deltaY * 0.01), A, ev.clientX, ev.clientY); clearTimeout(wt); wt = setTimeout(zoomSettle, 160); }, { passive: false });
  sc.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType === 'touch') stopMom();
    if (ev.pointerType === 'pen') {
      stopMom(); G.penActive = true; cancelDraw(); endPinch();
      G.pts.forEach((_, id) => G.ign.add(id)); G.pts.clear(); return;
    }
    if (ev.pointerType !== 'touch') return;
    if (palm()) { G.ign.add(ev.pointerId); return; }
    G.pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (G.pts.size === 2) startPinch();
    else if (G.pts.size > 2) G.ign.add(ev.pointerId);
  }, true);
  window.addEventListener('pointermove', (ev) => {
    if (ev.pointerType !== 'touch') return;
    const p = G.pts.get(ev.pointerId); if (!p || G.ign.has(ev.pointerId) || palm()) return;
    const ox = p.x, oy = p.y; p.x = ev.clientX; p.y = ev.clientY;
    if (G.pinch) {
      if (G.pts.size !== 2) return; const P = G.pinch, m = midp(); ev.preventDefault();
      P.z = Math.min(3, Math.max(.4, P.z0 * dist() / P.d0)); P.mx = m.x; P.my = m.y;
      if (!raf) raf = requestAnimationFrame(paintPinch);
      return;
    }
    if (G.pts.size === 1 && (!T.finger || G.panOnly)) {
      sc.scrollLeft -= p.x - ox; sc.scrollTop -= p.y - oy; ev.preventDefault();
      const now = performance.now(), dt = Math.max(1, now - (vel.t || now - 16));
      vel.x = 0.6 * vel.x + 0.4 * (p.x - ox) / dt; vel.y = 0.6 * vel.y + 0.4 * (p.y - oy) / dt; vel.t = now; G.panning = true;
    }
  }, { passive: false });
  const up = (ev) => {
    if (ev.pointerType === 'pen') { G.penActive = false; G.penUntil = performance.now() + 350; return; }
    if (ev.pointerType !== 'touch') return;
    G.ign.delete(ev.pointerId);
    if (!G.pts.delete(ev.pointerId)) return;
    if (G.pinch) { endPinch(); G.panOnly = G.pts.size > 0; vel.x = vel.y = 0; vel.t = 0; }
    if (!G.pts.size) {
      G.panOnly = false;
      if (G.panning && ev.type === 'pointerup' && performance.now() - vel.t < 90 && Math.hypot(vel.x, vel.y) > 0.15) momentum();
      G.panning = false; vel.x = vel.y = 0; vel.t = 0;
    }
  };
  window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((n) => document.addEventListener(n, (e) => e.preventDefault()));
  document.addEventListener('contextmenu', (e) => { if (e.target.closest && e.target.closest('#scroll')) e.preventDefault(); });
})();
$('selDel').onclick = () => { if (!SEL) return; const { i, strokes, texts } = SEL, pg = pagesData[i]; clearSel(); pg.strokes = pg.strokes.filter((s) => !strokes.includes(s)); pg.texts = pg.texts.filter((t) => !texts.includes(t)); if (strokes.length) pushUndo({ op: 'del', i, k: 'strokes', items: strokes }); if (texts.length) pushUndo({ op: 'del', i, k: 'texts', items: texts }); redrawInk(i); save(i); };
$('selDup').onclick = () => {
  if (!SEL) return; const { i, strokes, texts } = SEL, pg = pagesData[i];
  const ns = strokes.map((s) => ({ ...s, snap: undefined, pts: s.pts.map((p) => [p[0] + 20, p[1] + 20, p[2]]) })), nt = texts.map((t) => ({ ...t, x: t.x + 20, y: t.y + 20 }));
  pg.strokes.push(...ns); pg.texts.push(...nt);
  if (ns.length) pushUndo({ op: 'add', i, k: 'strokes', items: ns }); if (nt.length) pushUndo({ op: 'add', i, k: 'texts', items: nt });
  SEL = { i, strokes: ns, texts: nt, box: selBox(ns, nt) }; redrawInk(i); save(i);
};
$('selX').onclick = clearSel;
function eraseAt(i, x, y, rec) {
  if (!rec.strokes) { rec.strokes = []; rec.texts = []; Object.defineProperty(rec, 'length', { value: 0 }); }
  const pg = pagesData[i], r = T.w.er; let ch = false;
  const near = (s) => s.pts.some((p, j) => Math.hypot(p[0] - x, p[1] - y) < r + s.w / 2 || (j && Math.hypot((p[0] + s.pts[j - 1][0]) / 2 - x, (p[1] + s.pts[j - 1][1]) / 2 - y) < r));
  pg.strokes = pg.strokes.filter((s) => { if (near(s)) { rec.strokes.push(s); ch = true; return false; } return true; });
  pg.texts = pg.texts.filter((t) => { const w = Math.max(...t.t.split('\n').map((l) => l.length)) * t.s * .55, h = t.s * 1.25 * t.t.split('\n').length; if (x > t.x - r && x < t.x + w + r && y > t.y - r && y < t.y + h + r) { rec.texts.push(t); ch = true; return false; } return true; });
  if (ch) redrawInk(i);
}
function addText(i, x, y) {
  const d = dialog('<h3>Text einfügen</h3><textarea id="tt" rows="4" placeholder="Text …"></textarea><div class="acts"><button class="btn" id="c">Abbrechen</button><button class="btn fill" id="o">Einfügen</button></div>');
  d.querySelector('#tt').focus(); d.querySelector('#c').onclick = closeDlg;
  d.querySelector('#o').onclick = () => { const v = d.querySelector('#tt').value; closeDlg(); if (!v.trim()) return; const t = { x, y, t: v, c: T.pen, s: 22 }; pagesData[i].texts.push(t); pushUndo({ op: 'add', i, k: 'texts', items: [t] }); redrawInk(i); save(i); };
}

/* Werkzeugleiste */
function buildBar() {
  $('dotPen').style.background = T.pen; $('dotHl').style.background = T.hl; $('wdsT').style.display = T.tool === 'er' ? 'none' : 'block';
  $('cols').parentElement.querySelector('small').textContent = T.tool === 'er' ? 'RADIERER' : 'FARBE';
  const cols = $('cols'); cols.innerHTML = '';
  const isHl = T.tool === 'hl', list = isHl ? HLS : PENS, curC = isHl ? T.hl : T.pen;
  list.forEach((c) => {
    const b = document.createElement('button'); b.className = 'sw' + (c === curC ? ' on' : ''); b.style.background = c; let lp = 0, long = false;
    b.onpointerdown = () => { long = false; lp = setTimeout(() => { long = true; if (list.length > 1) { list.splice(list.indexOf(c), 1); lsSet(isHl ? 'nf_hls' : 'nf_pens', list); if (curC === c) { if (isHl) T.hl = list[0]; else T.pen = list[0]; } toast('Farbe entfernt'); buildBar(); } }, 650); };
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((n) => b.addEventListener(n, () => clearTimeout(lp)));
    b.onclick = () => { if (long) return; if (isHl) T.hl = c; else { T.pen = c; if (T.tool === 'er') setTool('pen'); } buildBar(); };
    cols.append(b);
  });
  const add = document.createElement('label'); add.className = 'sw add'; add.title = 'Eigene Farbe'; add.innerHTML = '＋<input type="color" aria-label="Eigene Farbe wählen">';
  const ci = add.querySelector('input'); ci.value = /^#[0-9a-f]{6}$/i.test(curC) ? curC : '#2f6bff';
  ci.oninput = () => { if (isHl) T.hl = ci.value; else T.pen = ci.value; $('dotPen').style.background = T.pen; $('dotHl').style.background = T.hl; };
  ci.onchange = () => { const v = ci.value; if (!list.includes(v)) { list.push(v); lsSet(isHl ? 'nf_hls' : 'nf_pens', list); } if (isHl) T.hl = v; else T.pen = v; buildBar(); };
  cols.append(add);
  const w = $('wds'); w.innerHTML = '';
  const k = T.tool === 'hl' ? 'hl' : 'pen';
  if (T.tool === 'er') { const l = document.createElement('span'); l.textContent = 'Strich-Radierer'; l.style.cssText = 'font-size:13px;color:var(--mut);padding:0 6px;white-space:nowrap'; w.append(l); return; }
  WIDTHS[k].forEach((v, j) => { const b = document.createElement('button'); b.className = 'wd' + (T.w[k] === v ? ' on' : ''); b.innerHTML = '<i style="width:' + (6 + j * 5) + 'px;height:' + (6 + j * 5) + 'px"></i>'; b.onclick = () => { T.w[k] = v; buildBar(); }; w.append(b); });
}
function setTool(t) { clearSel(); T.tool = t; document.querySelectorAll('[data-t]').forEach((b) => b.classList.toggle('on', b.dataset.t === t)); buildBar(); }
const pop = $('pop');
$('resetCols').onclick = () => { PENS = PENS0.slice(); HLS = HLS0.slice(); lsSet('nf_pens', PENS); lsSet('nf_hls', HLS); if (!PENS.includes(T.pen)) T.pen = PENS[0]; if (!HLS.includes(T.hl)) T.hl = HLS[0]; buildBar(); toast('Standardfarben'); };
$('selCol').onclick = () => {
  if (!SEL) return; const { i, strokes, texts } = SEL, items = [...strokes, ...texts];
  const olds = items.map((x) => x.c), news = items.map((x) => (x.pts && x.t === 'hl') ? T.hl : T.pen);
  items.forEach((x, k) => { x.c = news[k]; }); pushUndo({ op: 'color', i, items, olds, news }); redrawInk(i); save(i); toast('Farbe geändert');
};
document.querySelectorAll('[data-t]').forEach((b) => b.onclick = (e) => {
  e.stopPropagation(); $('more').classList.remove('on');
  const same = T.tool === b.dataset.t;
  setTool(b.dataset.t);
  if (b.dataset.t === 'tx') return pop.classList.remove('on');
  if (same) { const r = b.getBoundingClientRect(); pop.style.left = Math.min(innerWidth - 150, Math.max(150, r.left + r.width / 2)) + 'px'; pop.classList.toggle('on'); } else pop.classList.remove('on');
});
$('moreBtn').onclick = (e) => { e.stopPropagation(); pop.classList.remove('on'); $('more').classList.toggle('on'); };
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#pop,#more,[data-t],#moreBtn')) { pop.classList.remove('on'); $('more').classList.remove('on'); } });
$('more').addEventListener('click', () => $('more').classList.remove('on'));
$('fingerBtn').onclick = () => { T.finger = !T.finger; document.body.classList.toggle('finger', T.finger); $('fingerBtn').style.color = T.finger ? 'var(--ac)' : ''; toast(T.finger ? 'Finger zeichnet (zwei Finger: Scrollen und Zoom)' : 'Nur Pencil zeichnet – Finger scrollt'); };
/* Zoom mit Anker: der Inhaltspunkt unter dem Anker landet danach genau unter dem Ziel – ohne Springen */
function anchorAt(ax, ay) {
  const sc = $('scroll'), R = sc.getBoundingClientRect();
  if (ax == null) { ax = R.left + R.width / 2; ay = R.top + R.height / 2; }
  const cy = sc.scrollTop + ay - R.top, cx = sc.scrollLeft + ax - R.left;
  let k = els.length - 1;
  for (let n = 0; n < els.length; n++) { const d = els[n].div; if (cy < d.offsetTop + d.offsetHeight + 8) { k = n; break; } }
  const d0 = els[k] && els[k].div;
  return { k, offY: d0 ? (cy - d0.offsetTop) / T.zoom : 0, offX: d0 ? (cx - d0.offsetLeft) / T.zoom : 0, ax, ay };
}
function zoomLive(z, A, dx, dy) {   // nur Layout, kein Neuzeichnen (Bitmaps werden gestreckt)
  G.stopMom && G.stopMom();
  const sc = $('scroll'), R = sc.getBoundingClientRect(), d0 = els[A.k] && els[A.k].div;
  T.zoom = Math.min(3, Math.max(.4, z)); els.forEach((e, n) => layout(n));
  if (!d0) return;
  sc.scrollTop = d0.offsetTop + A.offY * T.zoom - (dy - R.top);
  sc.scrollLeft = d0.offsetLeft + A.offX * T.zoom - (dx - R.left);
}
function zoomSettle() {   // scharf neu rendern (alte Bitmaps bleiben bis die neuen fertig sind)
  els.forEach((e) => { e.stale = true; e.cache = null; });
  io.disconnect(); els.forEach((e) => io.observe(e.div));
}
function zoomTo(z, ax, ay, dx, dy) {
  const A = anchorAt(ax, ay); zoomLive(z, A, dx == null ? A.ax : dx, dy == null ? A.ay : dy); zoomSettle();
}
$('zIn').onclick = () => zoomTo(T.zoom * 1.2); $('zOut').onclick = () => zoomTo(T.zoom / 1.2);
$('back').onclick = async () => {
  const arr = pagesData; arr.forEach((p) => cancelSave(p.id)); clearSel(); saveLast(); clearTimeout(lastT); if (NB) dbPut('items', NB).catch(() => {});
  io?.disconnect(); $('nb').classList.remove('on'); $('lib').classList.add('on'); NB = null;
  try { await Promise.all(arr.map((p) => dbPut('pages', p))); } catch (x) { saveErr(x); }
  await loadItems(); renderLib();
};
$('pdfAdd').onclick = () => { if (NB) $('file2').click(); };
$('file2').onchange = async (e) => {
  const fs = [...e.target.files]; e.target.value = ''; const nb = NB, arr = pagesData; if (!nb || !fs.length) return;
  let at = curIdx, added = 0;
  try {
    for (const f of fs) {
      toast('„' + f.name + '“ wird eingefügt …', 0);
      const recs = await pagesFromFile(f);
      arr.splice(at + 1, 0, ...recs); at += recs.length; added += recs.length;
      nb.pages = arr.map((p) => p.id); await dbPut('items', nb);
    }
  } catch (x) { toast('Fehler: ' + x.message, 6000); }
  if (NB !== nb || pagesData !== arr || !added) return;
  const first = curIdx + 1; buildPages(); curIdx = first; updatePnum();
  setTimeout(() => els[first]?.div.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50);
  toast(added + ' Seiten eingefügt ✓');
};
async function addPageAfter(ci, kind) {
  const nb = NB, arr = pagesData; if (!nb) return;
  const cur = arr[ci];
  const pg = { id: uid(), bg: { kind: kind || (cur && cur.bg.kind !== 'pdf' ? cur.bg.kind : nb.paper) || 'blank' }, h: 1160, strokes: [], texts: [] };
  try { await dbPut('pages', pg); arr.splice(ci + 1, 0, pg); nb.pages = arr.map((p) => p.id); await dbPut('items', nb); } catch (x) { return saveErr(x); }
  if (NB !== nb || pagesData !== arr) return;
  buildPages(); curIdx = ci + 1; updatePnum();
  setTimeout(() => els[ci + 1]?.div.scrollIntoView({ block: 'start', behavior: 'smooth' }), 50);
  toast('Neue Seite ' + (ci + 2));
}
function pickPaper(ci) {
  const cur = pagesData[ci], same = cur && cur.bg.kind !== 'pdf' ? cur.bg.kind : (NB.paper || 'blank');
  const d = dialog('<h3>Neue Seite</h3><div class="chips" id="pk"></div><p class="hint" style="margin-top:14px">Antippen legt die Seite sofort hinter Seite ' + (ci + 1) + ' an.</p><div class="acts"><button class="btn" id="c">Abbrechen</button></div>');
  const box = d.querySelector('#pk');
  [[same, 'Wie diese Seite'], ...Object.entries(PAPERS)].forEach(([k, v], n) => {
    const b = document.createElement('button'); b.className = 'chip' + (n === 0 ? ' on' : ''); b.textContent = v + (n === 0 ? ' (' + PAPERS[same] + ')' : '');
    b.onclick = () => { closeDlg(); addPageAfter(ci, k); }; box.append(b);
  });
  d.querySelector('#c').onclick = closeDlg;
}
$('addPg').onclick = () => { if (NB) pickPaper(curIdx); };
$('clrPg').onclick = () => {
  const i = curIdx, pg = pagesData[i]; if (!NB || !pg) return;
  if (!pg.strokes.length && !pg.texts.length) return toast('Seite ist schon leer');
  if (!confirm('Alle Striche und Texte auf Seite ' + (i + 1) + ' entfernen? (Rückgängig ist möglich)')) return;
  clearSel(); const ss = pg.strokes, tt = pg.texts; pg.strokes = []; pg.texts = [];
  if (ss.length) pushUndo({ op: 'del', i, k: 'strokes', items: ss }); if (tt.length) pushUndo({ op: 'del', i, k: 'texts', items: tt });
  redrawInk(i); save(i); toast('Seite geleert');
};
$('delPg').onclick = async () => {
  const nb = NB, arr = pagesData, ci = curIdx; if (!nb) return;
  if (arr.length < 2) return toast('Letzte Seite kann nicht gelöscht werden');
  if (!confirm('Seite ' + (ci + 1) + ' löschen?')) return;
  const [p] = arr.splice(ci, 1); cancelSave(p.id); nb.pages = arr.map((x) => x.id);
  try { await dbDel('pages', p.id); await dbPut('items', nb); } catch (x) { return saveErr(x); }
  if (NB !== nb || pagesData !== arr) return;
  curIdx = Math.min(ci, arr.length - 1); undoS = []; redoS = []; syncUndo(); buildPages();
};
/* Seitenleiste */
$('sideBtn').onclick = () => {
  const s = $('side'); s.classList.toggle('on'); $('sideBtn').classList.toggle('on', s.classList.contains('on'));
  if (!s.classList.contains('on')) return;
  s.innerHTML = '';
  pagesData.forEach((pg, i) => {
    const c = document.createElement('canvas'); c.width = 260; c.height = Math.round(260 * pg.h / PW); c.dataset.i = i; s.append(c);
    const l = document.createElement('small'); l.textContent = i + 1; s.append(l);
    c.onclick = () => { els[i].div.scrollIntoView({ block: 'start' }); };
    renderQ = renderQ.then(async () => { const ctx = c.getContext('2d'); try { await drawBg(ctx, pg, 260 / PW); } catch {} drawInk(ctx, pg, 260 / PW); });
  });
  markThumb();
};
function markThumb() { document.querySelectorAll('#side canvas').forEach((c) => c.classList.toggle('cur', +c.dataset.i === curIdx)); }

/* ---------- KI-Fragen ---------- */
async function pageJpeg(pg, w = 1400) {
  const c = document.createElement('canvas'); c.width = w; c.height = Math.round(w * pg.h / PW); const ctx = c.getContext('2d');
  await drawBg(ctx, pg, w / PW); drawInk(ctx, pg, w / PW);
  const out = c.toDataURL('image/jpeg', .85).split(',')[1]; c.width = c.height = 0; return out;
}
$('aiBtn').onclick = () => {
  let pw = '', fach = NB.name; try { pw = localStorage.getItem('nf_pw') || ''; } catch {}
  const n = pagesData.length, stufen = { gut: true, sehrgut: true };
  const d = dialog('<h3>✨ Fragen aus diesem Notizbuch</h3>' +
    '<label>Welche Seiten?</label><div class="chips" id="sc"><span class="chip on" data-m="cur">Diese Seite</span><span class="chip" data-m="range">Bereich</span><span class="chip" data-m="all">Alle (max. 20)</span></div>' +
    '<div id="rg" style="display:none;margin-top:8px"><div class="cols" style="gap:8px"><input id="from" type="number" min="1" max="' + n + '" value="' + (curIdx + 1) + '" style="width:90px"> bis <input id="to" type="number" min="1" max="' + n + '" value="' + Math.min(n, curIdx + 3) + '" style="width:90px"></div></div>' +
    '<label>Fach / Thema</label><input id="fach" value="' + esc(fach) + '"><label>Besonderer Fokus (optional)</label><input id="fokus" placeholder="z. B. Ursachen, Quellenkritik">' +
    '<label>Niveau</label><div class="chips" id="st"><span class="chip on" data-s="gut">Gut</span><span class="chip on" data-s="sehrgut">Sehr gut</span></div>' +
    '<label>Fragen pro Niveau</label><select id="an"><option>3</option><option selected>5</option><option>8</option><option>12</option></select>' +
    '<label>Passwort</label><input id="pw" type="password" value="' + esc(pw) + '" placeholder="Zugangspasswort">' +
    '<div class="err" id="er"></div><div class="acts"><button class="btn" id="c">Schließen</button><button class="btn fill" id="o">Fragen erzeugen</button></div><div id="res"></div>');
  let mode = 'cur';
  d.querySelectorAll('#sc .chip').forEach((c) => c.onclick = () => { mode = c.dataset.m; d.querySelectorAll('#sc .chip').forEach((x) => x.classList.toggle('on', x === c)); d.querySelector('#rg').style.display = mode === 'range' ? 'block' : 'none'; });
  d.querySelectorAll('#st .chip').forEach((c) => c.onclick = () => c.classList.toggle('on'));
  d.querySelector('#c').onclick = closeDlg;
  d.querySelector('#o').onclick = async () => {
    const er = d.querySelector('#er'), btn = d.querySelector('#o'); er.textContent = '';
    let idx = [curIdx];
    if (mode === 'all') idx = pagesData.map((_, i) => i).slice(0, 20);
    if (mode === 'range') { const a = Math.max(1, +d.querySelector('#from').value || 1), b = Math.min(n, +d.querySelector('#to').value || a); idx = []; for (let k = a; k <= b && idx.length < 20; k++) idx.push(k - 1); }
    const st = [...d.querySelectorAll('#st .chip.on')].map((c) => c.dataset.s); if (!st.length) return er.textContent = 'Mindestens ein Niveau wählen.';
    try { localStorage.setItem('nf_pw', d.querySelector('#pw').value); } catch {}
    btn.disabled = true; btn.textContent = 'KI liest die Notizen …';
    try {
      const dateien = []; for (const k of idx) dateien.push({ name: 'S' + (k + 1), typ: 'image/jpeg', daten: await pageJpeg(pagesData[k]) });
      const r = await fetch('/api/fragen', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ passwort: d.querySelector('#pw').value, dateien, fach: d.querySelector('#fach').value, fokus: d.querySelector('#fokus').value, stufen: st, anzahl: d.querySelector('#an').value }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.fehler || 'Fehler');
      if (!j.fragen?.length) throw new Error(j.hinweis || 'Keine Fragen erzeugt – Seiten zu leer oder unleserlich.');
      showQs(d.querySelector('#res'), j);
    } catch (x) { er.textContent = x.message; }
    btn.disabled = false; btn.textContent = 'Nochmal erzeugen';
  };
};
function showQs(box, j, onChange) {
  const qs = j.fragen.map((q) => ({ ...q, star: !!q.star })); let only = false;
  box.innerHTML = '<hr style="border:0;border-top:1px solid var(--bd);margin:16px 0"><b>Thema:</b> ' + esc(j.thema || '–') + '<div class="chips" style="margin:10px 0"><span class="chip" id="os">⭐ Nur gemerkte</span><span class="chip" id="ca">Alle kopieren</span></div><div id="ql"></div>';
  const draw = () => { const l = box.querySelector('#ql'); l.innerHTML = '';
    ['sehrgut', 'gut'].forEach((s) => qs.filter((q) => q.stufe === s && (!only || q.star)).forEach((q) => {
      const e = document.createElement('div'); e.className = 'q ' + s + (q.star ? ' star' : '');
      e.innerHTML = '<div class="tag">' + (s === 'sehrgut' ? 'Sehr gut' : 'Gut') + '</div><h4>' + esc(q.frage) + '</h4><p>💡 ' + esc(q.warum) + '</p><details><summary>Antwort-Hinweis</summary><p>' + esc(q.antwort) + '</p><p><i>Notizen: ' + esc(q.bezug) + '</i></p></details><div class="chips" style="margin-top:8px"><span class="chip">' + (q.star ? '★ Gemerkt' : '☆ Merken') + '</span><span class="chip">Kopieren</span></div>';
      const [a, b] = e.querySelectorAll('.chip'); a.onclick = () => { q.star = !q.star; draw(); if (onChange) onChange(qs); }; b.onclick = () => { navigator.clipboard?.writeText(q.frage); b.textContent = '✓ Kopiert'; };
      l.append(e); })); };
  box.querySelector('#os').onclick = (e) => { only = !only; e.target.classList.toggle('on', only); draw(); };
  box.querySelector('#ca').onclick = (e) => { navigator.clipboard?.writeText(qs.filter((q) => !only || q.star).map((q) => '• ' + q.frage).join('\n')); e.target.textContent = '✓ Kopiert'; };
  draw(); box.scrollIntoView({ behavior: 'smooth' });
}

/* Start */
buildBar();
loadItems().then(renderLib);
