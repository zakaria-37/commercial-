/* ============================================================
   MARIA BAG — FINITIONS EXTÉRIEURES (Ateliers › Finitions)
   Produits envoyés à un atelier pour la finition : modèle, quantité envoyée, prix de finition par pièce.
   Montant = quantité × prix. Récapitulatif du mois par atelier et par modèle + relevé PDF du mois.
   Le montant s'ajoute à ce qui est dû à l'atelier (onglet Paiements ateliers).
   Table : finitions_ateliers (supabase/finitions_ateliers.sql).
   ============================================================ */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const num = n => (Number(n) || 0).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
  const money = n => (Number(n) || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' DA';
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const fd = s => s ? String(s).slice(0, 10).split('-').reverse().join('/') : '';
  const pdfT = s => String(s ?? '').replace(/œ/g, 'oe').replace(/Œ/g, 'OE').replace(/[  ]/g, ' ');
  const say = t => { if (typeof toastA === 'function') toastA(t); };
  const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const txtMois = m => m ? MOIS[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4) : 'toutes les dates';

  let FIN = [], err = '', form = null, mois = iso(new Date()).slice(0, 7), filtreAt = '';
  const ateliers = () => (typeof ATELIERS !== 'undefined' ? ATELIERS : []);
  const nomAtelier = (id, copie) => { const a = ateliers().find(x => String(x.id) === String(id)); return a ? a.nom : (copie || '—'); };
  const montant = f => r2((Number(f.quantite) || 0) * (Number(f.prix_piece) || 0));
  const modeles = () => {
    const s = new Set();
    try { (typeof PRODUITS !== 'undefined' ? PRODUITS : []).forEach(p => p.nom && s.add(p.nom)); } catch (e) {}
    try { (window.PFAPI ? PFAPI.produits() : []).forEach(p => p.nom && s.add(p.nom)); } catch (e) {}
    FIN.forEach(f => f.modele_nom && s.add(f.modele_nom));
    return [...s].sort((a, b) => a.localeCompare(b, 'fr'));
  };
  /* dernier prix utilisé pour ce modèle (et cet atelier si possible) */
  const dernierPrix = (modele, at) => { const l = FIN.filter(f => f.modele_nom === modele && Number(f.prix_piece) > 0).sort((a, b) => String(b.date_envoi).localeCompare(String(a.date_envoi)));
    const x = l.find(f => String(f.atelier_id) === String(at)) || l[0]; return x ? Number(x.prix_piece) : 0; };

  async function load() {
    const r = await sb.from('finitions_ateliers').select('*').order('date_envoi', { ascending: false }).order('created_at', { ascending: false });
    if (r.error) { err = /does not exist|relation|schema cache/i.test(r.error.message) ? 'Table « finitions_ateliers » introuvable : exécutez supabase/finitions_ateliers.sql dans SQL Editor, puis rechargez la page.' : r.error.message; FIN = []; }
    else { err = ''; FIN = r.data || []; }
    render();
    document.dispatchEvent(new Event('mariabag:finitions'));
  }

  function refDefaut() {
    const t = iso(new Date()).replace(/-/g, '');
    return 'BF-' + t + '-' + String(FIN.filter(x => (x.reference || '').startsWith('BF-' + t)).length + 1).padStart(2, '0');
  }
  const duMois = () => FIN.filter(f => (!mois || String(f.date_envoi).slice(0, 7) === mois) && (!filtreAt || String(f.atelier_id) === filtreAt));

  /* Récapitulatif : atelier → modèle → { quantité, montant, prix } */
  function recap(L) {
    const A = new Map();
    L.forEach(f => {
      const k = String(f.atelier_id || f.atelier_nom || '');
      if (!A.has(k)) A.set(k, { id: f.atelier_id, nom: nomAtelier(f.atelier_id, f.atelier_nom), m: new Map(), q: 0, t: 0 });
      const a = A.get(k), mk = f.modele_nom || '—';
      if (!a.m.has(mk)) a.m.set(mk, { q: 0, t: 0, prix: new Set() });
      const x = a.m.get(mk); x.q += Number(f.quantite) || 0; x.t += montant(f); x.prix.add(Number(f.prix_piece) || 0);
      a.q += Number(f.quantite) || 0; a.t += montant(f);
    });
    return [...A.values()].sort((a, b) => b.t - a.t);
  }
  const prixTxt = s => [...s].sort((a, b) => a - b).map(v => money(v)).join(' / ');

  function render() {
    const root = $('#fin-root'); if (!root) return;
    if (err) { root.innerHTML = '<div class="card"><div class="ap-err">' + esc(err) + '</div></div>'; return; }
    const L = duMois(), R = recap(L), Q = L.reduce((s, f) => s + (Number(f.quantite) || 0), 0), T = r2(L.reduce((s, f) => s + montant(f), 0));
    let h = '<div class="card"><div class="at-actions" style="margin-top:0"><h2 style="margin-right:auto">Finitions extérieures</h2><button class="btn p" type="button" data-fin="new">+ Envoi en finition</button></div>' +
      '<p class="ap-help">Produits envoyés à un atelier pour la finition. Montant = quantité envoyée × prix de finition d’une pièce. Ce montant s’ajoute à ce qui est dû à l’atelier (onglet « Paiements ateliers »).</p>' +
      '<div class="tools fin-tools"><label>Mois <input id="fin-mois" type="month" value="' + esc(mois) + '"></label><button class="btn s" type="button" data-fin="tous">' + (mois ? 'Toutes les dates' : 'Ce mois') + '</button>' +
      '<select id="fin-at"><option value="">Tous les ateliers</option>' + ateliers().map(a => '<option value="' + esc(a.id) + '"' + (filtreAt === String(a.id) ? ' selected' : '') + '>' + esc(a.nom) + '</option>').join('') + '</select></div>' +
      '<div class="at-stats"><div class="at-stat"><span>Pièces envoyées · ' + esc(txtMois(mois)) + '</span><b>' + num(Q) + '</b></div><div class="at-stat"><span>Montant des finitions</span><b>' + money(T) + '</b></div><div class="at-stat"><span>Envois</span><b>' + L.length + '</b></div></div>';
    if (form) h += formHtml();
    // récapitulatif par atelier et modèle
    h += '<h3 style="margin:16px 0 6px">Récapitulatif ' + esc(txtMois(mois)) + ' par atelier et par modèle</h3><div class="at-scroll"><table class="ap-tbl fin-tbl"><thead><tr><th>Atelier</th><th>Modèle</th><th class="ap-n">Quantité</th><th class="ap-n">Prix / pièce</th><th class="ap-n">Montant</th><th></th></tr></thead><tbody>' +
      (R.length ? R.map(a => [...a.m.entries()].sort((x, y) => y[1].t - x[1].t).map(([mk, x], i) => '<tr>' + (i === 0 ? '<td rowspan="' + (a.m.size + 1) + '" class="fin-at"><b>' + esc(a.nom) + '</b></td>' : '') +
        '<td>' + esc(mk) + '</td><td class="ap-n">' + num(x.q) + '</td><td class="ap-n">' + prixTxt(x.prix) + '</td><td class="ap-n"><b>' + money(x.t) + '</b></td>' + (i === 0 ? '<td rowspan="' + (a.m.size + 1) + '" class="ap-act">' + (a.id ? '<button class="btn xs" type="button" data-fin="pdf" data-id="' + esc(a.id) + '">Relevé PDF</button>' : '') + '</td>' : '') + '</tr>').join('') +
        '<tr class="fin-sub"><td>Total ' + esc(a.nom) + '</td><td class="ap-n">' + num(a.q) + '</td><td></td><td class="ap-n"><b>' + money(a.t) + '</b></td></tr>').join('') +
        '</tbody><tfoot><tr><td colspan="2"><b>Total</b></td><td class="ap-n"><b>' + num(Q) + '</b></td><td></td><td class="ap-n"><b>' + money(T) + '</b></td><td></td></tr></tfoot>'
        : '<tr><td colspan="6" class="at-empty">Aucun envoi en finition ' + (mois ? 'en ' + esc(txtMois(mois)) : '') + '.</td></tr></tbody>') + '</table></div>';
    // envois
    h += '<h3 style="margin:16px 0 6px">Envois</h3><div class="at-scroll"><table class="ap-tbl"><thead><tr><th>Date</th><th>Atelier</th><th>Modèle</th><th class="ap-n">Quantité</th><th class="ap-n">Prix / pièce</th><th class="ap-n">Montant</th><th>Retour</th><th>Bon</th><th>Actions</th></tr></thead><tbody>' +
      (L.length ? L.map(f => { const rq = Number(f.quantite_recue) || 0, q = Number(f.quantite) || 0;
        return '<tr><td>' + fd(f.date_envoi) + '</td><td>' + esc(nomAtelier(f.atelier_id, f.atelier_nom)) + '</td><td><b>' + esc(f.modele_nom) + '</b>' + (f.note ? '<small>' + esc(f.note) + '</small>' : '') + '</td><td class="ap-n">' + num(q) + '</td><td class="ap-n">' + money(f.prix_piece) + '</td><td class="ap-n"><b>' + money(montant(f)) + '</b></td>' +
          '<td>' + (rq >= q && q > 0 ? '<span class="bd g">Reçu' + (f.date_retour ? ' ' + fd(f.date_retour) : '') + '</span>' : rq > 0 ? '<span class="bd o">' + num(rq) + ' / ' + num(q) + '</span>' : '<span class="bd n">En finition</span>') + '</td>' +
          '<td>' + esc(f.reference || '') + '</td><td class="ap-act"><button class="btn xs" type="button" data-fin="edit" data-id="' + esc(f.id) + '">Modifier</button> <button class="btn xs r" type="button" data-fin="suppr" data-id="' + esc(f.id) + '">Supprimer</button></td></tr>'; }).join('')
        : '<tr><td colspan="9" class="at-empty">Aucun envoi.</td></tr>') + '</tbody></table></div></div>';
    root.innerHTML = h; majMontant();
  }

  function formHtml() {
    const f = form;
    return '<form id="fin-form" class="at-form" style="display:block"><h3 style="margin-top:0">' + (f.id ? 'Modifier l’envoi en finition' : 'Envoi en finition') + '</h3><div class="at-fields">' +
      '<label>Atelier *<select id="fin-fat" required><option value="">— Choisir —</option>' + ateliers().map(a => '<option value="' + esc(a.id) + '"' + (String(f.atelier_id) === String(a.id) ? ' selected' : '') + '>' + esc(a.nom) + '</option>').join('') + '</select></label>' +
      '<label>Date d’envoi *<input id="fin-fdate" type="date" required value="' + esc(f.date_envoi) + '"></label>' +
      '<label>Modèle *<input id="fin-fmod" list="fin-mods" required maxlength="150" value="' + esc(f.modele_nom) + '" placeholder="Nom du modèle"><datalist id="fin-mods">' + modeles().map(m => '<option value="' + esc(m) + '">').join('') + '</datalist></label>' +
      '<label>Quantité envoyée *<input id="fin-fq" type="number" min="1" step="1" inputmode="numeric" required value="' + esc(f.quantite) + '"></label>' +
      '<label>Prix de finition d’une pièce (DA) *<input id="fin-fp" type="number" min="0" step="0.01" inputmode="decimal" required value="' + esc(f.prix_piece) + '"></label>' +
      '<label>Référence du bon<input id="fin-fref" maxlength="40" value="' + esc(f.reference) + '"></label>' +
      (f.id ? '<label>Quantité reçue (retour)<input id="fin-frq" type="number" min="0" step="1" value="' + esc(f.quantite_recue || '') + '"></label><label>Date de retour<input id="fin-fret" type="date" value="' + esc(f.date_retour || '') + '"></label>' : '') +
      '<label style="grid-column:1/-1">Note<input id="fin-fnote" maxlength="200" value="' + esc(f.note) + '" placeholder="Facultatif : type de finition, couleur…"></label></div>' +
      '<div id="fin-fmt" class="ap-help"></div>' +
      '<div class="at-actions"><button class="btn p" type="submit">Enregistrer</button><button class="btn" type="button" data-fin="annuler">Annuler</button></div></form>';
  }
  function lire() {
    if (!form || !$('#fin-fq')) return;
    form.atelier_id = $('#fin-fat').value; form.date_envoi = $('#fin-fdate').value; form.modele_nom = $('#fin-fmod').value; form.quantite = $('#fin-fq').value;
    form.prix_piece = $('#fin-fp').value; form.reference = $('#fin-fref').value; form.note = $('#fin-fnote').value;
    if ($('#fin-frq')) { form.quantite_recue = $('#fin-frq').value; form.date_retour = $('#fin-fret').value; }
  }
  function majMontant() {
    const h = $('#fin-fmt'); if (!h || !form) return;
    const q = parseFloat($('#fin-fq').value) || 0, p = parseFloat(String($('#fin-fp').value).replace(',', '.')) || 0;
    h.innerHTML = q > 0 && p > 0 ? 'Montant de la finition : <b>' + num(q) + ' × ' + money(p) + ' = ' + money(q * p) + '</b>' : 'Le montant se calcule avec la quantité et le prix d’une pièce.';
  }
  function ouvrir(o) {
    form = Object.assign({ id: null, atelier_id: filtreAt || '', date_envoi: iso(new Date()), modele_nom: '', quantite: '', prix_piece: '', reference: refDefaut(), note: '', quantite_recue: '', date_retour: '' }, o || {});
    render(); const m = $(form.id ? '#fin-fq' : '#fin-fat'); if (m) { m.scrollIntoView({ behavior: 'smooth', block: 'center' }); m.focus({ preventScroll: true }); }
  }
  async function enregistrer() {
    lire(); const f = form, q = Math.round(parseFloat(f.quantite) || 0), p = r2(parseFloat(String(f.prix_piece).replace(',', '.')) || 0);
    if (!f.atelier_id) { say('Choisissez l’atelier.'); return; }
    if (!String(f.modele_nom).trim()) { say('Indiquez le modèle.'); return; }
    if (!(q > 0)) { say('Indiquez la quantité envoyée.'); return; }
    const row = { atelier_id: f.atelier_id, atelier_nom: nomAtelier(f.atelier_id), date_envoi: f.date_envoi || iso(new Date()), modele_nom: String(f.modele_nom).trim(), quantite: q, prix_piece: p,
      reference: String(f.reference || '').trim(), note: String(f.note || '').trim() };
    try { const pr = (window.PFAPI ? PFAPI.produits() : []).find(x => String(x.nom).trim().toLowerCase() === row.modele_nom.toLowerCase()); if (pr) row.produit_id = pr.id; } catch (e) {}
    if (f.id) { row.quantite_recue = Math.max(0, Math.round(parseFloat(f.quantite_recue) || 0)); row.date_retour = f.date_retour || null; }
    const r = f.id ? await sb.from('finitions_ateliers').update(row).eq('id', f.id) : await sb.from('finitions_ateliers').insert([row]);
    if (r.error) { say('Erreur : ' + r.error.message); return; }
    mois = row.date_envoi.slice(0, 7);
    form = null; await load(); say((f.id ? 'Envoi modifié' : 'Envoi en finition enregistré') + ' : ' + num(q) + ' × ' + row.modele_nom + ' = ' + money(q * p));
  }
  async function supprimer(id) {
    const f = FIN.find(x => String(x.id) === String(id)); if (!f || !confirm('Supprimer l’envoi de ' + num(f.quantite) + ' « ' + f.modele_nom + ' » (' + fd(f.date_envoi) + ', ' + money(montant(f)) + ') ?')) return;
    const r = await sb.from('finitions_ateliers').delete().eq('id', id); if (r.error) { say('Erreur : ' + r.error.message); return; }
    await load(); say('Envoi supprimé.');
  }

  /* Relevé PDF des finitions d'un atelier pour le mois affiché */
  function relevePdf(atId) {
    if (!(window.jspdf && window.jspdf.jsPDF)) { say('Bibliothèque PDF non chargée.'); return; }
    const a = ateliers().find(x => String(x.id) === String(atId)); if (!a) return;
    const L = FIN.filter(f => String(f.atelier_id) === String(atId) && (!mois || String(f.date_envoi).slice(0, 7) === mois)).sort((x, y) => String(x.date_envoi).localeCompare(String(y.date_envoi)));
    const R = recap(L)[0], T = r2(L.reduce((s, f) => s + montant(f), 0)), Q = L.reduce((s, f) => s + (Number(f.quantite) || 0), 0);
    const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' }), M = 14, W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
    const Tx = (t, x, y, o) => doc.text(pdfT(t), x, y, o);
    if (typeof LOGO_PDF !== 'undefined' && LOGO_PDF) doc.addImage(LOGO_PDF, 'PNG', M, 8, 18, 18);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(15); Tx('FINITIONS EXTERIEURES', W - M, 15, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); Tx('Periode : ' + txtMois(mois), W - M, 21, { align: 'right' }); Tx('Edite le ' + fd(iso(new Date())), W - M, 26, { align: 'right' });
    doc.setDrawColor(180); doc.line(M, 31, W - M, 31);
    doc.setFontSize(8.5); doc.setTextColor(90); Tx('ATELIER', M, 38); doc.setTextColor(0); doc.setFont('helvetica', 'bold'); doc.setFontSize(12); Tx(a.nom, M, 44);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); Tx([a.responsable && 'Responsable : ' + a.responsable, a.tel && 'Tel : ' + a.tel].filter(Boolean).join('   -   '), M, 49);
    const st = { margin: { left: M, right: M, bottom: 20 }, theme: 'grid', styles: { fontSize: 9, cellPadding: 2 }, headStyles: { fillColor: [0, 0, 0], textColor: 255 } };
    doc.autoTable(Object.assign({ startY: 55, head: [['Modele', 'Quantite', 'Prix / piece', 'Montant']],
      body: (R ? [...R.m.entries()].map(([mk, x]) => [mk, num(x.q), prixTxt(x.prix), money(x.t)]) : [['Aucun envoi', '', '', '']]).concat([['TOTAL', num(Q), '', money(T)]]).map(r => r.map(pdfT)),
      didParseCell: d => { if (d.section === 'body' && d.row.index === d.table.body.length - 1) { d.cell.styles.fontStyle = 'bold'; d.cell.styles.fillColor = [245, 238, 240]; } },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } } }, st));
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); Tx('Detail des envois', M, doc.lastAutoTable.finalY + 8);
    doc.autoTable(Object.assign({ startY: doc.lastAutoTable.finalY + 11, head: [['Date', 'Bon', 'Modele', 'Quantite', 'Prix / piece', 'Montant']],
      body: L.map(f => [fd(f.date_envoi), f.reference || '', f.modele_nom + (f.note ? ' (' + f.note + ')' : ''), num(f.quantite), money(f.prix_piece), money(montant(f))]).map(r => r.map(pdfT)),
      columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } } }, st));
    let y = doc.lastAutoTable.finalY + 10; if (y > H - 45) { doc.addPage(); y = 25; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); Tx('MONTANT DES FINITIONS : ' + money(T), W - M, y, { align: 'right' });
    y = Math.max(y + 14, H - 38); doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(60); doc.setDrawColor(150);
    Tx('Signature MARIA BAG', M, y); Tx('Signature de l\'atelier', W - M - 62, y); doc.line(M, y + 16, M + 60, y + 16); doc.line(W - M - 62, y + 16, W - M, y + 16);
    doc.save(('Finitions_' + a.nom + '_' + (mois || 'tout')).replace(/[^\w-]+/g, '_') + '.pdf'); say('PDF généré.');
  }

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-fin]'); const root = $('#fin-root'); if (!b || !root || !root.contains(b)) return;
    const k = b.dataset.fin, id = b.dataset.id;
    if (k === 'new') ouvrir();
    else if (k === 'annuler') { form = null; render(); }
    else if (k === 'edit') { const f = FIN.find(x => String(x.id) === String(id)); if (f) ouvrir(Object.assign({}, f, { quantite_recue: Number(f.quantite_recue) || '', date_retour: f.date_retour || '' })); }
    else if (k === 'suppr') supprimer(id);
    else if (k === 'pdf') relevePdf(id);
    else if (k === 'tous') { lire(); mois = mois ? '' : iso(new Date()).slice(0, 7); render(); }
  });
  document.addEventListener('change', e => {
    if (e.target.id === 'fin-mois') { lire(); mois = e.target.value; render(); }
    else if (e.target.id === 'fin-at') { lire(); filtreAt = e.target.value; render(); }
    else if (e.target.id === 'fin-fmod' || e.target.id === 'fin-fat') { lire(); if (form && !form.id && !(parseFloat(form.prix_piece) > 0)) { const p = dernierPrix(form.modele_nom, form.atelier_id); if (p > 0) { $('#fin-fp').value = p; form.prix_piece = p; majMontant(); } } }
  });
  document.addEventListener('input', e => { if (e.target.id === 'fin-fq' || e.target.id === 'fin-fp') majMontant(); });
  document.addEventListener('submit', e => { if (e.target.id === 'fin-form') { e.preventDefault(); enregistrer(); } });
  document.addEventListener('mariabag:authenticated', () => { load(); });

  window.FinitionsAPI = {
    load, list: () => FIN, montant,
    /* total des finitions d'un atelier (dû à l'atelier) */
    du: id => r2(FIN.filter(f => String(f.atelier_id) === String(id)).reduce((s, f) => s + montant(f), 0)),
    de: id => FIN.filter(f => String(f.atelier_id) === String(id))
  };
  window.loadFinitions = load;
})();
