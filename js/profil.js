/* ============================================================
   PROFIL D'UN CLIENT OU D'UN FOURNISSEUR (bouton « Profil » dans Contacts)
   Tout ce qui concerne la personne, au même endroit :
   - résumé : ventes, achats, versements, solde, crédits ;
   - relevé de compte chronologique avec le solde après chaque opération (+ PDF) ;
   - ventes (livraisons), achats (entrées en stock, bons de réception), versements, crédits, documents (factures, bons, devis).
   Données : PartAPI.ops (ventes / achats), PayAPI (versements et soldes), CommerceAPI (documents), table credits_tiers.
   ============================================================ */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const money = n => (Number(n) || 0).toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + ' DA';
  const fd = s => s ? String(s).slice(0, 10).split('-').reverse().join('/') : '';
  const pdfT = s => String(s ?? '').replace(/œ/g, 'oe').replace(/Œ/g, 'OE').replace(/[\u00a0\u202f]/g, ' ');
  const say = t => { if (typeof toast === 'function') toast(t); };
  const contacts = () => (typeof D !== 'undefined' && Array.isArray(D)) ? D : [];
  const lbl = c => window.PartAPI ? PartAPI.label(c) : (c.societe || c.nom);
  const MODES = { especes: 'Espèces', cheque: 'Chèque', virement: 'Virement', autre: 'Autre' };
  const TDOC = { facture: 'Facture', bon_livraison: 'Bon de livraison', bon_reception: 'Bon de réception', devis: 'Devis', bon_commande: 'Bon de commande' };
  const NAT = { pret_donne: ['Prêt donné', 1], remb_recu: ['Remboursement reçu', -1], pret_recu: ['Prêt reçu', -1], remb_fait: ['Remboursement fait', 1] };

  let cur = null, onglet = 'releve', CR = [], P = null, perDu = '', perAu = '', VF = null;
  /* Période du relevé : les opérations avant « Du » sont regroupées en « Solde reporté » (le solde reste le vrai solde) */
  function periode(L) {
    if (!perDu && !perAu) return L;
    const avant = perDu ? L.filter(x => String(x.d).slice(0, 10) < perDu) : [];
    const out = L.filter(x => (!perDu || String(x.d).slice(0, 10) >= perDu) && (!perAu || String(x.d).slice(0, 10) <= perAu));
    if (perDu) { const s0 = avant.length ? avant[avant.length - 1].solde : 0; out.unshift({ d: perDu, op: 'Solde reporté au ' + fd(perDu) + ' (' + avant.length + ' opération' + (avant.length > 1 ? 's' : '') + ' avant)', ref: '', debit: 0, credit: 0, solde: s0, report: true }); }
    return out;
  }
  const txtPer = () => perDu || perAu ? (perDu && perAu ? 'du ' + fd(perDu) + ' au ' + fd(perAu) : perDu ? 'depuis le ' + fd(perDu) : "jusqu'au " + fd(perAu)) : '';

  /* Bénéfice avec un client : pour chaque pièce livrée (moins les retours) : prix de vente − coût de la pièce
     (prix d'achat ou de fabrication actuel), puis moins les remises des bons et factures. */
  function benefice(c, docs) {
    if (!window.PFAPI) return null;
    const prods = new Map(PFAPI.produits().map(p => [String(p.id), p])), nomC = norm(lbl(c)), lignes = [];
    let ben = 0, ca = 0, sansCout = 0;
    PFAPI.mouvements().forEach(m => {
      if (m.type !== 'livraison' && m.type !== 'retour') return;
      if (!(String(m.contact_id) === String(c.id) || (!m.contact_id && m.client_nom && norm(m.client_nom) === nomC))) return;
      const p = prods.get(String(m.produit_id)), n = -(Number(m.quantite) || 0), pv = m.prix_vente != null ? Number(m.prix_vente) : (p ? Number(p.prix_vente) || 0 : 0);
      const cout = p ? Number(PFAPI.coutProduit(p)) || 0 : 0;
      ca += pv * n;
      if (cout > 0) { const b = (pv - cout) * n; ben += b; lignes.push({ id: m.id, b, cout }); } else { sansCout++; lignes.push({ id: m.id, b: null, cout: 0 }); }
    });
    // remises des bons de livraison et factures qui ont sorti des pièces du stock
    const mv = PFAPI.mouvements();
    let remises = 0;
    (docs || []).forEach(d => {
      if (d.statut === 'annulee' || !['bon_livraison', 'facture'].includes(d.type)) return;
      const mk = d.type === 'facture' ? 'Facture ' + d.numero : 'Bon de livraison ' + d.numero;
      if (!mv.some(m => String(m.note || '') === mk || String(m.note || '').startsWith(mk + ' '))) return;
      remises += CommerceAPI.totaux(d, CommerceAPI.lignesDe(d.id)).remise || 0;
    });
    return { ben: r2(ben - remises), ca: r2(ca - remises), remises: r2(remises), sansCout, parMvt: new Map(lignes.map(x => [String(x.id), x])) };
  }
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

  async function charger(id) {
    const c = contacts().find(x => String(x.id) === String(id)); if (!c) return null;
    try { if (window.CommerceAPI) await CommerceAPI.load(!CommerceAPI.docs().length); } catch (e) {}      // toujours relu : un bon supprimé ou modifié disparaît aussitôt du compte
    try { if (window.PayAPI) await PayAPI.load(); } catch (e) {}
    try { if (window.PFAPI) await PFAPI.load(); else if (window.StockAPI) await StockAPI.load(); } catch (e) {}
    try { const r = await sb.from('credits_tiers').select('*').eq('contact_id', id); CR = r.error ? [] : (r.data || []); } catch (e) { CR = []; }
    const k = 'c:' + id, ops = (window.PartAPI ? PartAPI.ops({}) : []).filter(o => o.key === k);
    const ventes = ops.filter(o => o.sens === 'vente'), achats = ops.filter(o => o.sens === 'achat');
    const pays = (window.PayAPI ? PayAPI.list() : []).filter(p => String(p.contact_id) === String(id));
    const sc = window.PayAPI ? PayAPI.soldes('client').find(x => String(x.id) === String(id)) : null, sf = window.PayAPI ? PayAPI.soldes('fournisseur').find(x => String(x.id) === String(id)) : null;
    const docs = window.CommerceAPI ? CommerceAPI.docs().filter(d => String(d.contact_id) === String(id)).sort((a, b) => String(b.date_doc).localeCompare(String(a.date_doc))) : [];
    const cred = r2(CR.reduce((s, o) => s + NAT[o.nature][1] * Number(o.montant || 0), 0));
    const ben = benefice(c, docs);
    return { c, ventes, achats, pays, sc, sf, docs, cred, ben, client: /client/i.test(c.type || '') || ventes.length > 0, four: /fournisseur/i.test(c.type || '') || achats.length > 0 };
  }

  // les crédits vont dans le compte client (ou fournisseur si ce n'est pas un client)
  const avecCredits = sens => CR.length > 0 && (sens === 'client' ? P.client : !P.client);
  /* Total par modèle : nombre de pièces de chaque modèle sur la période affichée (livraisons moins retours) */
  function parModele(L, cl) {
    const g = new Map();
    L.filter(x => x.qte && x.n).forEach(x => {
      const nom = x.op.replace(/ \(retour\)$/, ''), u0 = String(x.qte).replace(/[\d\s.,\u00a0\u202f-]+/, '').trim(), u = /^pcs?$/i.test(u0) ? 'pcs' : u0, k = nom + '|' + u.replace(/[sx]$/, '');
      const m = g.get(k) || { nom, u, n: 0, nb: 0, t: 0 }; m.n += x.n; if (x.n > 0) m.nb++; m.t = r2(m.t + x.debit - x.credit); g.set(k, m);
    });
    const l = [...g.values()].sort((a, b) => b.t - a.t); if (!l.length) return '';
    const q = v => (Math.round(v * 100) / 100).toLocaleString('fr-FR'), meme = l.every(m => m.u === l[0].u);
    return '<h3>Total par ' + (cl ? 'modèle' : 'produit') + '</h3><div class="tw"><table class="iv-tbl pr-mod"><thead><tr><th>' + (cl ? 'Modèle' : 'Produit') + '</th><th class="n">Quantité totale</th><th class="n iv-opt">' + (cl ? 'Livraisons' : 'Réceptions') + '</th><th class="n iv-opt">Prix moyen</th><th class="n">Montant</th></tr></thead><tbody>' +
      l.map(m => '<tr><td><b>' + esc(m.nom) + '</b></td><td class="n"><b class="pr-q">' + q(m.n) + '</b> ' + esc(m.u) + '</td><td class="n iv-opt">' + m.nb + '</td><td class="n iv-opt">' + (m.n > 0 && m.t > 0 ? money(r2(m.t / m.n)) : '—') + '</td><td class="n">' + money(m.t) + '</td></tr>').join('') +
      (l.length > 1 ? '<tr class="pr-rep"><td><b>Total</b></td><td class="n">' + (meme ? '<b class="pr-q">' + q(l.reduce((x, m) => x + m.n, 0)) + '</b> ' + esc(l[0].u) : '') + '</td><td class="n iv-opt">' + l.reduce((x, m) => x + m.nb, 0) + '</td><td class="iv-opt"></td><td class="n"><b>' + money(l.reduce((x, m) => x + m.t, 0)) + '</b></td></tr>' : '') + '</tbody></table></div>';
  }
  // numéro du bon ou de la facture d'où vient la ligne : un clic l'ouvre
  const lienDoc = ref => { const d = ref && P.docs.find(x => x.numero === ref); return d ? ' <button type="button" class="pr-lien" data-prdoc="' + esc(d.id) + '" data-prtype="' + esc(d.type) + '" title="Ouvrir ' + esc(d.numero) + '">' + esc(d.numero) + '</button>' : ''; };
  // bons présents dans Commerce mais sans mouvement de stock : ils ne sont pas dans ce compte
  const alerteBons = () => { const l = window.CommerceAPI && CommerceAPI.sansStock ? P.docs.filter(CommerceAPI.sansStock) : []; return l.length ? '<div class="pr-alerte">⚠ <b>' + (l.length > 1 ? 'Ces bons ne sont' : 'Ce bon n’est') + ' pas compté' + (l.length > 1 ? 's' : '') + ' dans le compte</b>, car ' + (l.length > 1 ? 'leur' : 'son') + ' stock a été annulé :' + l.map(d => lienDoc(d.numero) + ' ' + fd(d.date_doc) + ' · ' + money(CommerceAPI.totaux(d, CommerceAPI.lignesDe(d.id)).ttc)).join(' ; ') + '. Ouvrez-le : supprimez-le s’il est faux, ou enregistrez-le pour remettre son stock.</div>' : ''; };
  /* Relevé : opérations datées ; « débit » augmente ce que la personne nous doit (client) ou ce que nous lui devons (fournisseur) */
  function releve(sens) {
    const cl = sens === 'client', L = [];
    // une ligne par modèle : nom du modèle, quantité, prix d'une unité, prix total
    (cl ? P.ventes : P.achats).forEach(o => { const n = o.nb != null ? o.nb : o.qte ? parseFloat(String(o.qte).replace(/[^\d,.-]/g, '').replace(',', '.')) || 0 : 0;
      L.push({ d: o.date, op: String(o.libelle).replace(/ \((BR|BL)-[^)]*\)$/, ''), n: o.montant < 0 || / \(retour\)$/.test(o.libelle) ? -n : n, qte: o.qte || '', pu: o.pu != null ? o.pu : n ? Math.abs(o.montant) / n : null, ref: o.ref || '', t: o.t || '', debit: o.montant > 0 ? o.montant : 0, credit: o.montant < 0 ? -o.montant : 0 }); });
    P.pays.filter(p => p.sens === (cl ? 'report_client' : 'report_fournisseur')).forEach(p => L.push({ d: p.date_paiement, op: 'Solde de départ', ref: p.reference || '', t: p.created_at || '', debit: Number(p.montant), credit: 0 }));
    P.pays.filter(p => p.sens === (cl ? 'encaissement' : 'reglement')).forEach(p => L.push({ d: p.date_paiement, op: (cl ? 'Versement reçu' : 'Versement fait') + ' (' + (MODES[p.mode] || p.mode || '') + ')' + (p.note ? ' · ' + p.note : ''), ref: p.reference || '', t: p.created_at || '', debit: 0, credit: Number(p.montant) }));
    // crédits (prêts) dans le compte principal : le solde = position globale après chaque opération
    if (avecCredits(sens)) CR.forEach(o => { const k = NAT[o.nature] || [o.nature, 0], m = Number(o.montant || 0), plus = cl ? k[1] > 0 : k[1] < 0;   // plus = augmente le solde de ce compte
      L.push({ d: o.date_op, op: '💳 ' + k[0] + (o.note ? ' · ' + o.note : ''), ref: o.reference || '', t: o.created_at || '', cred: true, debit: plus ? m : 0, credit: plus ? 0 : m }); });
    L.sort((a, b) => String(a.d).slice(0, 10).localeCompare(String(b.d).slice(0, 10)) || (a.t && b.t ? String(a.t).localeCompare(String(b.t)) : 0) || (b.debit - a.debit));
    let s = 0; L.forEach(x => { s = r2(s + x.debit - x.credit); x.solde = s; });
    return L;
  }


  /* ---------- Versement saisi directement dans le profil (client : reçu ; fournisseur : fait) ---------- */
  const sensDefaut = () => P.client && !P.four ? 'encaissement' : P.four && !P.client ? 'reglement' : (P.c.type === 'Fournisseur' ? 'reglement' : 'encaissement');
  const soldeVers = sens => r2(sens === 'encaissement' ? (P.sc ? P.sc.solde : 0) : (P.sf ? P.sf.solde : 0));
  function formVers() {
    if (!VF) return '';
    const cl = VF.sens === 'encaissement', deux = P.client && P.four;
    const docs = (P.docs || []).filter(d => (cl ? ['facture', 'bon_livraison'] : ['bon_commande', 'bon_reception']).includes(d.type) && d.statut !== 'annulee');
    const opt = (v, l, x) => '<option value="' + v + '"' + (x === v ? ' selected' : '') + '>' + l + '</option>';
    return '<form id="pr-vform" class="at-form pr-vform" style="display:block;margin-bottom:14px"><h3 style="margin-top:0">' + (cl ? 'Versement reçu de ' : 'Versement fait à ') + esc(lbl(P.c)) + '</h3><div class="at-fields">' +
      (deux ? '<label>Sens<select id="pr-vsens">' + opt('encaissement', 'Reçu du client', VF.sens) + opt('reglement', 'Fait au fournisseur', VF.sens) + '</select></label>' : '') +
      '<label>Montant (DA) *<input id="pr-vm" type="number" min="0" step="any" inputmode="decimal" value="' + esc(VF.montant || '') + '"></label>' +
      '<label>Date<input id="pr-vd" type="date" value="' + esc(VF.date) + '"></label>' +
      '<label>Mode<select id="pr-vmode">' + Object.keys(MODES).map(k => opt(k, MODES[k], VF.mode)).join('') + '</select></label>' +
      '<label>Référence<input id="pr-vr" maxlength="80" value="' + esc(VF.ref || '') + '" placeholder="N° de bon, chèque, reçu…"></label>' +
      (docs.length ? '<label>Lié au document<select id="pr-vdoc"><option value="">— aucun —</option>' + docs.map(d => opt(String(d.id), esc(d.numero) + ' · ' + fd(d.date_doc), String(VF.docId || ''))).join('') + '</select></label>' : '') +
      '<label style="grid-column:1/-1">Note<input id="pr-vnote" maxlength="200" value="' + esc(VF.note || '') + '" placeholder="Facultatif"></label></div>' +
      '<div id="pr-vhint" class="iv-help"></div>' +
      '<div class="at-actions"><button class="btn p" type="submit">Enregistrer le versement</button><button class="btn" type="button" data-pr="vno">Annuler</button></div></form>';
  }
  function lireVers() {
    if (!VF || !$('#pr-vm')) return;
    if ($('#pr-vsens')) VF.sens = $('#pr-vsens').value;
    VF.montant = $('#pr-vm').value; VF.date = $('#pr-vd').value; VF.mode = $('#pr-vmode').value; VF.ref = $('#pr-vr').value;
    VF.docId = $('#pr-vdoc') ? $('#pr-vdoc').value : ''; VF.note = $('#pr-vnote').value;
  }
  function hintVers() {
    const h = $('#pr-vhint'); if (!h || !VF) return; lireVers();
    const s = soldeVers(VF.sens), m = Number(String(VF.montant).replace(',', '.')) || 0, cl = VF.sens === 'encaissement';
    h.innerHTML = (cl ? 'Ce client vous doit actuellement ' : 'Vous devez actuellement à ce fournisseur ') + '<b>' + money(s) + '</b>' + (m > 0 ? ' → après ce versement : <b>' + money(r2(s - m)) + '</b>' + (s - m < -0.004 ? ' (avance)' : '') : '');
  }
  function ouvrirVers() {
    VF = { sens: sensDefaut(), date: new Date().toLocaleDateString('sv'), mode: 'especes', montant: '', ref: '', note: '', docId: '' };
    onglet = 'versements'; afficher(); hintVers();
    setTimeout(() => { const i = $('#pr-vm'); if (i) { i.scrollIntoView({ block: 'center', behavior: 'smooth' }); i.focus({ preventScroll: true }); } }, 60);
  }
  async function saveVers() {
    lireVers(); const m = r2(Number(String(VF.montant).replace(',', '.')) || 0), c = P.c;
    if (!(m > 0)) { say('Indiquez un montant supérieur à 0.'); $('#pr-vm') && $('#pr-vm').focus(); return; }
    const r = await sb.from('paiements').insert([{ date_paiement: VF.date || new Date().toLocaleDateString('sv'), sens: VF.sens, contact_id: c.id, contact_nom: lbl(c), montant: m, mode: VF.mode || 'especes', reference: String(VF.ref || '').trim(), note: String(VF.note || '').trim(), document_id: VF.docId || null }]);
    if (r.error) { say('Erreur : ' + r.error.message); return; }
    VF = null; if (window.PayAPI) await PayAPI.load();
    say('✔ Versement enregistré : ' + money(m));
    await ouvrir(cur, 'versements');
  }

  /* Case « Différence » : + = reste à payer, − = payé en plus (avance), 0 = soldé */
  function diff(v, plus, moins, sens) {
    v = r2(v); const z = Math.abs(v) < 0.005;
    return '<div class="ct-kpi"><span>Différence</span><b class="' + (z ? 'py-av' : v > 0 ? 'py-due' : 'pr-moins') + '">' + (z ? '0 DA' : (v > 0 ? '+ ' : '− ') + money(Math.abs(v))) + '</b><small>' + (z ? '✔ compte soldé' : v > 0 ? plus : moins) + '</small>' +
      (z || !sens ? '' : '<button type="button" class="btn s p pr-regler" data-pr="regler" data-sens="' + sens + '">⚖ Régler la différence</button>') + '</div>';
  }
  /* « Régler la différence » : remet le compte à 0 en une fois.
     + (il reste à payer) → un versement du montant restant ;
     − (payé en plus)     → d'abord on corrige les paiements « comptant » automatiques en trop (les plus récents d'abord),
                            puis, s'il reste une vraie avance, on l'enregistre comme remboursée. */
  async function regler(sens) {
    const cl = sens === 'client', s = cl ? P.sc : P.sf, v = r2(s ? s.solde : 0);
    if (Math.abs(v) < 0.005) return;
    const c = P.c, nom = lbl(c), sensPay = cl ? 'encaissement' : 'reglement', today = new Date().toLocaleDateString('sv');
    if (v > 0) {
      if (!confirm((cl ? 'Enregistrer un versement reçu de ' : 'Enregistrer un versement fait de ') + money(v) + ' (espèces) pour solder le compte de « ' + nom + ' » ?')) return;
      const r = await sb.from('paiements').insert([{ date_paiement: today, sens: sensPay, contact_id: c.id, contact_nom: nom, montant: v, mode: 'especes', reference: '', note: 'Règlement du solde' }]);
      if (r.error) { say('Erreur : ' + r.error.message); return; }
    } else {
      let reste = -v;
      const auto = P.pays.filter(p => p.sens === sensPay && p.document_id && /paiement comptant/i.test(p.note || '')).sort((a, b) => String(b.date_paiement).localeCompare(String(a.date_paiement)) || String(b.created_at).localeCompare(String(a.created_at)));
      const plan = [];
      for (const p of auto) { if (reste < 0.005) break; const m = Number(p.montant), x = Math.min(m, reste); plan.push([p, r2(m - x), x]); reste = r2(reste - x); }
      const txt = plan.map(([p, n, x]) => '• ' + (p.reference || 'paiement') + ' : ' + money(Number(p.montant)) + ' → ' + money(n) + ' (−' + money(x) + ')').join('\n');
      if (!confirm('« ' + nom + ' » a payé ' + money(-v) + ' de plus que ses ' + (cl ? 'achats' : 'ventes') + '.\n\n' +
        (plan.length ? 'Correction des paiements comptant enregistrés en trop (l’avance déjà versée n’avait pas été déduite) :\n' + txt + '\n' : '') +
        (reste > 0.005 ? '\nAvance restante ' + money(reste) + ' enregistrée comme remboursée ' + (cl ? 'au client' : 'par le fournisseur') + '.\n' : '') + '\nLe compte sera à 0 DA. Continuer ?')) return;
      for (const [p, n] of plan) {
        const r = n > 0.005 ? await sb.from('paiements').update({ montant: n, note: (p.note || '') + ' (avance de ' + money(Number(p.montant) - n) + ' déduite)' }).eq('id', p.id) : await sb.from('paiements').delete().eq('id', p.id);
        if (r.error) { say('Erreur : ' + r.error.message); return; }
      }
      if (reste > 0.005) {
        const r = await sb.from('paiements').insert([{ date_paiement: today, sens: cl ? 'report_client' : 'report_fournisseur', contact_id: c.id, contact_nom: nom, montant: reste, mode: 'especes', reference: '', note: cl ? 'Avance remboursée au client' : 'Avance remboursée par le fournisseur' }]);
        if (r.error) { say('Erreur : ' + r.error.message); return; }
      }
    }
    if (window.PayAPI) await PayAPI.load();
    say('✔ Compte de « ' + nom + ' » soldé : différence 0 DA.');
    await ouvrir(cur, onglet);
  }
  function html() {
    const c = P.c, tel = String(c.tel || '').split(/[\s\/,;-]+/).map(t => t.replace(/[^\d+]/g, '')).filter(t => t.length >= 9)[0] || '';
    const wa = tel.replace(/^\+/, '').replace(/^00/, '').replace(/^0/, '213');
    const sum = l => l.reduce((s, o) => s + o.montant, 0);
    const enc = P.pays.filter(p => p.sens === 'encaissement').reduce((s, p) => s + Number(p.montant), 0), reg = P.pays.filter(p => p.sens === 'reglement').reduce((s, p) => s + Number(p.montant), 0);
    let h = '<div class="pr-head"><div class="pr-av">' + esc((lbl(c) || '?').trim().charAt(0).toUpperCase()) + '</div><div class="pr-id"><h2>' + esc(lbl(c)) + '</h2>' +
      '<p>' + esc([c.type, c.poste, c.ville].filter(Boolean).join(' · ')) + '</p><p class="pr-co">' + (c.tel ? '☎ ' + esc(c.tel) : '') + (c.email ? ' · ✉ ' + esc(c.email) : '') + '</p></div>' +
      '<div class="pr-act">' + (tel ? '<a class="btn s" href="tel:' + esc(tel) + '">Appeler</a><a class="btn s" target="_blank" rel="noopener" href="https://wa.me/' + esc(wa) + '">WhatsApp</a>' : '') +
      '<button class="btn s p" type="button" data-pr="vers">+ Versement</button><button class="btn s" type="button" data-pr="edit">Modifier</button><button class="btn s p" type="button" data-pr="pdf">Relevé PDF</button><button class="btn s" type="button" data-pr="close" aria-label="Fermer">✕</button></div></div>';
    // chiffres clés
    h += '<div class="ct-kpis">';
    if (P.client) h += '<div class="ct-kpi"><span>Ventes (livraisons)</span><b>' + money(sum(P.ventes)) + '</b><small>' + P.ventes.length + ' opération(s)</small></div><div class="ct-kpi"><span>Versements reçus</span><b class="py-av">' + money(enc) + '</b><small>' + P.pays.filter(p => p.sens === 'encaissement').length + ' versement(s)</small></div>' +
      diff(P.sc ? P.sc.solde : 0, 'le client nous doit encore', 'le client a payé en plus (avance)', 'client');
    if (P.four) h += '<div class="ct-kpi"><span>Achats</span><b>' + money(sum(P.achats)) + '</b><small>' + P.achats.length + ' opération(s)</small></div><div class="ct-kpi"><span>Versements faits</span><b>' + money(reg) + '</b><small>' + P.pays.filter(p => p.sens === 'reglement').length + ' versement(s)</small></div>' +
      diff(P.sf ? P.sf.solde : 0, 'nous lui devons encore', 'nous avons payé en plus (avance chez lui)', 'fournisseur');
    if (P.client && P.ben && P.ventes.length) { const b = P.ben;
      h += '<div class="ct-kpi"><span>Bénéfice avec ce client <small style="display:inline;font-size:11px">(depuis le début)</small></span><b class="' + (b.ben < 0 ? 'py-due' : 'py-av') + '">' + money(b.ben) + '</b><small>' + (b.ca > 0 ? Math.round(b.ben / b.ca * 100) + ' % des ventes' : '') + (b.remises ? ' · remises déduites : ' + money(b.remises) : '') + (b.sansCout ? ' · ⚠ ' + b.sansCout + ' vente(s) sans coût renseigné' : '') + '</small></div>'; }
    h += '</div>';
    // Crédits : ce que nous lui avons prêté, ce qu'il nous a prêté, et la différence ; puis la position globale (crédits + compte commercial)
    if (CR.length) {
      const som = n => r2(CR.filter(o => o.nature === n).reduce((x, o) => x + Number(o.montant || 0), 0));
      const donne = r2(som('pret_donne') - som('remb_recu')), recu = r2(som('pret_recu') - som('remb_fait')), dc = r2(donne - recu);
      const com = P.four && !P.client ? -(P.sf ? P.sf.solde : 0) : (P.sc ? P.sc.solde : 0) - (P.sf ? P.sf.solde : 0);      // + = il nous doit
      const net = r2(dc + com), sg = v => (Math.abs(v) < 0.005 ? '0 DA' : (v > 0 ? '+ ' : '− ') + money(Math.abs(v)));
      h += '<h3 class="pr-sous">Crédits (prêts)</h3><div class="ct-kpis">' +
        '<div class="ct-kpi"><span>Nous lui avons prêté</span><b>' + money(donne) + '</b><small>prêts donnés' + (som('remb_recu') ? ' − remboursés ' + money(som('remb_recu')) : '') + '</small></div>' +
        '<div class="ct-kpi"><span>Il nous a prêté</span><b>' + money(recu) + '</b><small>prêts reçus' + (som('remb_fait') ? ' − remboursés ' + money(som('remb_fait')) : '') + '</small></div>' +
        '<div class="ct-kpi"><span>Différence des crédits</span><b class="' + (Math.abs(dc) < 0.005 ? 'py-av' : dc > 0 ? 'py-due' : 'pr-moins') + '">' + sg(dc) + '</b><small>' + (Math.abs(dc) < 0.005 ? '✔ crédits soldés' : dc > 0 ? 'il nous doit (prêts)' : 'nous lui devons (prêts)') + '</small></div>' +
        '<div class="ct-kpi pr-net"><span>Position globale</span><b class="' + (Math.abs(net) < 0.005 ? 'py-av' : net > 0 ? 'py-due' : 'pr-moins') + '">' + sg(net) + '</b><small>' + (Math.abs(net) < 0.005 ? '✔ tout est soldé' : net > 0 ? 'au total, il nous doit' : 'au total, nous lui devons') + ' (crédits ' + sg(dc) + ' et compte ' + sg(com) + ')</small></div></div>';
    }
    // onglets
    const T = [['releve', 'Relevé de compte'], P.client ? ['ventes', 'Ventes (' + P.ventes.length + ')'] : null, P.four ? ['achats', 'Achats (' + P.achats.length + ')'] : null, ['versements', 'Versements (' + P.pays.length + ')'], ['credits', 'Crédits (' + CR.length + ')'], ['docs', 'Documents (' + P.docs.length + ')']].filter(Boolean);
    if (!T.some(t => t[0] === onglet)) onglet = 'releve';
    h += '<div class="at-tabs pr-tabs">' + T.map(t => '<button type="button" data-prt="' + t[0] + '" class="' + (onglet === t[0] ? 'on' : '') + '">' + t[1] + '</button>').join('') + '</div><div class="pr-body">';
    const table = (head, rows, vide) => rows.length ? '<div class="tw"><table class="iv-tbl"><thead><tr>' + head.map(x => '<th' + (/^n:/.test(x) ? ' class="n"' : '') + '>' + x.replace(/^n:/, '') + '</th>').join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>' : '<div class="iv-empty">' + vide + '</div>';
    if (onglet === 'releve') {
      h += alerteBons() + '<div class="pr-per"><b>Période</b><label>Du <input type="date" id="pr-du" value="' + esc(perDu) + '"></label><label>Au <input type="date" id="pr-au" value="' + esc(perAu) + '"></label>' +
        (perDu || perAu ? '<button type="button" class="btn s" data-pr="tout">Tout afficher</button><small>Relevé ' + esc(txtPer()) + ' · le bouton « Relevé PDF » imprime seulement le détail du compte pour cette période</small>' : '<small>Choisissez une date pour un relevé à partir de ce jour (avec le solde reporté)</small>') + '</div>';
      [P.client ? 'client' : null, P.four ? 'fournisseur' : null].filter(Boolean).forEach(s => {
        const L = periode(releve(s)), cl = s === 'client';
        h += parModele(L, cl) + '<h3>' + (cl ? 'Compte client' : 'Compte fournisseur') + (avecCredits(s) ? ' <small class="pr-cr-n">— crédits (prêts) inclus : le solde est la position globale</small>' : '') + '</h3>' + table(['Date', (cl ? 'Modèle' : 'Produit') + ' / opération', 'n:Quantité', 'n:Prix unité', 'n:Prix total', 'n:' + (cl ? 'Versé' : 'Payé'), 'n:Solde'],
          L.map(x => x.report ? '<tr class="pr-rep"><td>' + fd(x.d) + '</td><td colspan="5"><i>' + esc(x.op) + '</i></td><td class="n"><b class="' + (x.solde > 0.004 ? 'py-due' : '') + '">' + money(x.solde) + '</b></td></tr>' : '<tr><td>' + fd(x.d) + '</td><td>' + (x.qte ? '<b>' + esc(x.op) + '</b>' : esc(x.op)) + lienDoc(x.ref) + '</td><td class="n">' + esc(x.qte || '') + '</td><td class="n">' + (x.pu != null ? money(x.pu) : '') + '</td><td class="n">' + (x.debit ? money(x.debit) : x.qte && x.credit ? '− ' + money(x.credit) : '') + '</td><td class="n">' + (x.credit && !x.qte ? '<span class="' + (x.cred ? 'pr-moins' : 'py-av') + '">' + money(x.credit) + '</span>' : '') + '</td><td class="n"><b class="' + (x.solde > 0.004 ? 'py-due' : '') + '">' + money(x.solde) + '</b></td></tr>'), 'Aucune opération.');
      });
      if (!P.client && !P.four) h += '<div class="iv-empty">Aucune vente ni achat pour ce contact.</div>';
    }
    if (onglet === 'ventes') {
      // bénéfice de chaque vente (prix de vente − coût de la pièce) ; les lignes « Remise » le diminuent
      const ventesB = venteBen();
      h += parModele(releve('client'), true) + (P.ventes.length ? '<h3>Détail des ventes</h3>' : '') + table(['Date', 'Produit', 'n:Quantité', 'n:Montant', 'n:Bénéfice', 'Réf.'], ventesB.sort((a, b) => String(b.o.date).localeCompare(String(a.o.date))).map(x => '<tr><td>' + fd(x.o.date) + '</td><td>' + esc(x.o.libelle) + '</td><td class="n">' + esc(x.o.qte || '') + '</td><td class="n"><b>' + money(x.o.montant) + '</b></td><td class="n">' + (x.b == null ? '<small>coût non renseigné</small>' : '<b class="' + (x.b < 0 ? 'py-due' : 'py-av') + '">' + money(x.b) + '</b>') + '</td><td>' + esc(x.o.ref || '') + '</td></tr>'), 'Aucune vente.');
      if (P.ben) h += '<p class="iv-help" style="margin-top:10px">Bénéfice total : <b>' + money(P.ben.ben) + '</b> = prix de vente − coût de chaque pièce (prix d’achat ou de fabrication, Stock › Produits finis) − remises. Le coût utilisé est le coût actuel du produit.</p>';
    }
    if (onglet === 'achats') h += table(['Date', 'Article', 'n:Quantité', 'n:Montant', 'Réf.'], P.achats.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).map(o => '<tr><td>' + fd(o.date) + '</td><td>' + esc(o.libelle) + '</td><td class="n">' + esc(o.qte || '') + '</td><td class="n"><b>' + money(o.montant) + '</b>' + (o.sansPrix ? '<small>sans prix</small>' : '') + '</td><td>' + esc(o.ref || '') + '</td></tr>'), 'Aucun achat.');
    if (onglet === 'versements') h += formVers() + table(['Date', 'Type', 'n:Montant', 'Mode', 'Réf.', 'Note'], P.pays.slice().sort((a, b) => String(b.date_paiement).localeCompare(String(a.date_paiement))).map(p => '<tr><td>' + fd(p.date_paiement) + '</td><td>' + ({ encaissement: 'Versement reçu', reglement: 'Versement fait', report_client: 'Solde de départ (client)', report_fournisseur: 'Solde de départ (fournisseur)' }[p.sens] || p.sens) + '</td><td class="n"><b>' + money(p.montant) + '</b></td><td>' + esc(MODES[p.mode] || p.mode || '') + '</td><td>' + esc(p.reference || '') + '</td><td>' + esc(p.note || '') + '</td></tr>'), 'Aucun versement.') +
      (VF ? '' : '<div class="at-actions"><button class="btn p" type="button" data-pr="vers">+ Nouveau versement</button></div>');
    if (onglet === 'credits') h += table(['Date', 'Opération', 'n:Montant', 'Mode', 'Échéance', 'Note'], CR.slice().sort((a, b) => String(b.date_op).localeCompare(String(a.date_op))).map(o => '<tr><td>' + fd(o.date_op) + '</td><td>' + NAT[o.nature][0] + '</td><td class="n"><b>' + money(o.montant) + '</b></td><td>' + esc(MODES[o.mode] || '') + '</td><td>' + fd(o.echeance) + '</td><td>' + esc(o.note || '') + '</td></tr>'), 'Aucun crédit avec ce contact.') +
      '<div class="at-actions"><button class="btn" type="button" data-pr="cred">Ouvrir les crédits</button></div>';
    if (onglet === 'docs') h += table(['Date', 'Document', 'N°', 'n:Total TTC', 'État'], P.docs.map(d => { const t = CommerceAPI.totaux(d, CommerceAPI.lignesDe(d.id)).ttc, e = d.type === 'facture' || d.type === 'bon_livraison' || d.type === 'bon_reception' ? CommerceAPI.etatFacture(d) : null;
      return '<tr class="row" data-prdoc="' + esc(d.id) + '" data-prtype="' + esc(d.type) + '"><td>' + fd(d.date_doc) + '</td><td>' + (TDOC[d.type] || d.type) + '</td><td><b>' + esc(d.numero) + '</b></td><td class="n">' + money(t) + '</td><td>' + (d.statut === 'annulee' ? 'Annulé' : e ? esc(e.l) : esc(d.statut)) + '</td></tr>'; }), 'Aucun document (facture, bon, devis) pour ce contact.');
    return h + '</div>';
  }

  // ventes du contact avec le bénéfice de chacune (même ordre que PartAPI.ops : par mouvement de stock, puis ajustements de documents)
  function venteBen() {
    const prods = window.PFAPI ? new Map(PFAPI.produits().map(p => [String(p.id), p])) : new Map();
    return P.ventes.map(o => {
      if (!o.qte) { const t = P.docs.find(d => d.numero === o.ref); const rem = t ? (CommerceAPI.totaux(t, CommerceAPI.lignesDe(t.id)).remise || 0) : 0; return { o, b: rem ? -rem : null }; }
      const p = [...prods.values()].sort((x, y) => y.nom.length - x.nom.length).find(x => o.libelle.startsWith(x.nom)), c = p ? Number(PFAPI.coutProduit(p)) || 0 : 0, n = parseFloat(String(o.qte).replace(/[^\d,.-]/g, '').replace(',', '.')) || 0;
      return { o, b: c > 0 && n ? r2(o.montant - c * n * (o.montant < 0 ? -1 : 1)) : null };
    });
  }
  function afficher() {
    let bg = $('#pr-bg');
    if (!bg) { bg = document.createElement('div'); bg.id = 'pr-bg'; bg.innerHTML = '<div id="pr-box"></div>'; document.body.appendChild(bg); bg.addEventListener('click', e => { if (e.target === bg) fermer(); }); }
    $('#pr-box').innerHTML = html(); document.body.classList.add('pr-open');
  }
  function fermer() { const bg = $('#pr-bg'); if (bg) bg.remove(); document.body.classList.remove('pr-open'); cur = null; VF = null; }

  async function ouvrir(id, tab) {
    if (cur !== id) { perDu = ''; perAu = ''; VF = null; }
    cur = id; onglet = tab || 'releve';
    P = await charger(id); if (!P) { say('Contact introuvable.'); return; }
    afficher();
  }

  /* Crédits (prêts) : totaux + position globale (crédits + compte commercial) ; + = il nous doit */
  function bilanCredits() {
    const som = n => r2(CR.filter(o => o.nature === n).reduce((x, o) => x + Number(o.montant || 0), 0));
    const donne = r2(som('pret_donne') - som('remb_recu')), recu = r2(som('pret_recu') - som('remb_fait')), dc = r2(donne - recu);
    const com = P.four && !P.client ? -(P.sf ? P.sf.solde : 0) : (P.sc ? P.sc.solde : 0) - (P.sf ? P.sf.solde : 0);
    return { som, donne, recu, dc, com: r2(com), net: r2(dc + com) };
  }

  /* RELEVÉ PDF COMPLET : coordonnées, résumé (compte, crédits, position globale), relevé du compte client
     et/ou fournisseur, crédits (prêts) avec solde, documents. Le bénéfice (interne) n'y figure pas. */
  function relevePdf() {
    if (!(window.jspdf && window.jspdf.jsPDF)) { say('Bibliothèque PDF non chargée.'); return; }
    const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' }), W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 14, c = P.c;
    const T = (t, x, y, o) => doc.text(pdfT(t), x, y, o);
    const sg = v => (Math.abs(v) < 0.005 ? '0 DA' : (v > 0 ? '+ ' : '- ') + money(Math.abs(v)));
    const tete = { fillColor: [0, 0, 0], textColor: 255 };
    if (typeof LOGO_PDF !== 'undefined' && LOGO_PDF) doc.addImage(LOGO_PDF, 'PNG', M, 9, 20, 20);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(16); T('RELEVE DE COMPTE', W - M, 16, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); T('Edite le ' + fd(new Date().toISOString()), W - M, 22, { align: 'right' });
    if (txtPer()) { doc.setFont('helvetica', 'bold'); T('Periode : ' + txtPer(), W - M, 27, { align: 'right' }); doc.setFont('helvetica', 'normal'); }
    // coordonnées
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); T(lbl(c), M, 38);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    const infos = [c.type || '', [c.societe && c.societe !== lbl(c) ? c.societe : '', c.poste].filter(Boolean).join(' - '), [c.tel && 'Tel : ' + c.tel, c.email].filter(Boolean).join('   '), c.ville].filter(Boolean);
    infos.forEach((l, i) => T(l, M, 43 + i * 4.5));
    let y = 43 + infos.length * 4.5 + 4;
    const titre = t => { if (y > H - 40) { doc.addPage(); y = 20; } doc.setFont('helvetica', 'bold'); doc.setFontSize(11.5); doc.setTextColor(0); T(t, M, y); y += 2; };
    const suite = () => { y = doc.lastAutoTable.finalY + 8; };

    // 1. résumé
    const R = [];
    const enc = P.pays.filter(p => p.sens === 'encaissement').reduce((x, p) => x + Number(p.montant), 0), reg = P.pays.filter(p => p.sens === 'reglement').reduce((x, p) => x + Number(p.montant), 0);
    const sum = l => l.reduce((x, o) => x + o.montant, 0);
    if (P.client) {
      R.push(['Compte client', 'Ventes (livraisons)', money(sum(P.ventes)), P.ventes.length + ' operation(s)']);
      if (P.sc && P.sc.report) R.push(['', 'Solde de depart', money(P.sc.report), '']);
      R.push(['', 'Versements recus', money(enc), P.pays.filter(p => p.sens === 'encaissement').length + ' versement(s)']);
      const v = P.sc ? P.sc.solde : 0; R.push(['', 'Difference', sg(v), Math.abs(v) < 0.005 ? 'compte solde' : v > 0 ? 'le client doit encore' : 'avance du client']);
    }
    if (P.four) {
      R.push(['Compte fournisseur', 'Achats', money(sum(P.achats)), P.achats.length + ' operation(s)']);
      if (P.sf && P.sf.report) R.push(['', 'Solde de depart', money(P.sf.report), '']);
      R.push(['', 'Versements faits', money(reg), P.pays.filter(p => p.sens === 'reglement').length + ' versement(s)']);
      const v = P.sf ? P.sf.solde : 0; R.push(['', 'Difference', sg(v), Math.abs(v) < 0.005 ? 'compte solde' : v > 0 ? 'reste a payer par MARIA BAG' : 'avance chez le fournisseur']);
    }
    const B = CR.length ? bilanCredits() : null;
    if (B) {
      R.push(['Credits (prets)', 'Prets donnes (nous lui avons prete)', money(B.donne), B.som('remb_recu') ? 'rembourses : ' + money(B.som('remb_recu')) : '']);
      R.push(['', 'Prets recus (il nous a prete)', money(B.recu), B.som('remb_fait') ? 'rembourses : ' + money(B.som('remb_fait')) : '']);
      R.push(['', 'Difference des credits', sg(B.dc), Math.abs(B.dc) < 0.005 ? 'credits soldes' : B.dc > 0 ? 'il nous doit (prets)' : 'nous lui devons (prets)']);
      R.push(['POSITION GLOBALE', 'Credits + compte', sg(B.net), Math.abs(B.net) < 0.005 ? 'tout est solde' : B.net > 0 ? 'au total, il doit a MARIA BAG' : 'au total, MARIA BAG lui doit']);
    }
    // période précise : seulement le détail du compte (pas de résumé, crédits, documents ni position globale)
    const seulDetail = !!(perDu || perAu);
    if (!seulDetail) {
    titre('Resume');
    doc.autoTable({ startY: y + 1, margin: { left: M, right: M }, theme: 'grid', styles: { fontSize: 9, cellPadding: 2 }, headStyles: tete,
      head: [['', 'Rubrique', 'Montant', 'Detail'].map(pdfT)], body: R.map(r => r.map(pdfT)),
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 36 }, 2: { halign: 'right', fontStyle: 'bold', cellWidth: 36 } },
      didParseCell: d => { if (d.section === 'body' && /^POSITION/.test(R[d.row.index][0])) { d.cell.styles.fillColor = [245, 236, 238]; d.cell.styles.fontStyle = 'bold'; } } });
    suite();
    }

    // 2. relevé du compte client / fournisseur
    [P.client ? 'client' : null, P.four ? 'fournisseur' : null].filter(Boolean).forEach(s => {
      const L = periode(releve(s)), cl = s === 'client';
      titre((cl ? 'Compte client - detail' : 'Compte fournisseur - detail') + (avecCredits(s) ? ' (credits inclus)' : ''));
      doc.autoTable({ startY: y + 1, margin: { left: M, right: M }, head: [['Date', 'Modele / operation', 'Qte', 'Prix unite', 'Prix total', cl ? 'Verse' : 'Paye', 'Solde'].map(pdfT)],
        body: (L.length ? L.map(x => [fd(x.d), x.op.replace('💳 ', '') + (x.ref && !/Versement/.test(x.op) ? ' (' + x.ref + ')' : ''), x.qte || '', x.pu != null ? money(x.pu) : '', x.debit ? money(x.debit) : x.qte && x.credit ? '- ' + money(x.credit) : '', x.credit && !x.qte ? money(x.credit) : '', money(x.solde)]) : [['', 'Aucune operation', '', '', '', '', '']]).map(r => r.map(pdfT)), theme: 'grid',
        styles: { fontSize: 8.5, cellPadding: 2 }, headStyles: tete, columnStyles: { 0: { cellWidth: 19 }, 2: { halign: 'right', cellWidth: 16 }, 3: { halign: 'right', cellWidth: 22 }, 4: { halign: 'right', cellWidth: 25 }, 5: { halign: 'right', cellWidth: 24 }, 6: { halign: 'right', cellWidth: 25 } } });
      suite();
      const fin = L.length ? L[L.length - 1].solde : 0;
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); T((cl ? (fin >= 0 ? 'Reste du a MARIA BAG : ' : 'Avance du client : ') : (fin >= 0 ? 'Reste a payer par MARIA BAG : ' : 'Avance au fournisseur : ')) + money(Math.abs(fin)), W - M, y - 2, { align: 'right' });
      y += 6;
    });

    // 3. crédits (prêts) avec solde
    if (CR.length && !seulDetail) {
      titre('Credits (prets)');
      let sc = 0;
      const lignes = CR.slice().sort((a, b) => String(a.date_op).localeCompare(String(b.date_op)) || String(a.created_at).localeCompare(String(b.created_at))).map(o => {
        const k = NAT[o.nature] || [o.nature, 0], m = Number(o.montant || 0); sc = r2(sc + k[1] * m);
        return [fd(o.date_op), k[0], k[1] > 0 ? money(m) : '', k[1] < 0 ? money(m) : '', MODES[o.mode] || o.mode || '', [o.reference, o.echeance ? 'echeance ' + fd(o.echeance) : '', o.note].filter(Boolean).join(' - '), sg(sc)];
      });
      doc.autoTable({ startY: y + 1, margin: { left: M, right: M }, theme: 'grid', styles: { fontSize: 8.5, cellPadding: 2 }, headStyles: tete,
        head: [['Date', 'Operation', 'Augmente (+)', 'Diminue (-)', 'Mode', 'Reference / note', 'Solde credits'].map(pdfT)], body: lignes.map(r => r.map(pdfT)),
        columnStyles: { 0: { cellWidth: 19 }, 2: { halign: 'right' }, 3: { halign: 'right' }, 6: { halign: 'right', fontStyle: 'bold' } } });
      suite();
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); T('Difference des credits : ' + sg(B.dc) + (B.dc > 0 ? ' (il nous doit)' : B.dc < 0 ? ' (nous lui devons)' : ''), W - M, y - 2, { align: 'right' }); y += 6;
    }

    // 4. documents
    if (!seulDetail && P.docs.length && window.CommerceAPI) {
      titre('Documents (factures, bons, devis)');
      doc.autoTable({ startY: y + 1, margin: { left: M, right: M }, theme: 'grid', styles: { fontSize: 8.5, cellPadding: 2 }, headStyles: tete,
        head: [['Date', 'Document', 'N°', 'Paiement', 'Total TTC', 'Etat'].map(pdfT)],
        body: P.docs.slice().sort((a, b) => String(a.date_doc).localeCompare(String(b.date_doc))).map(d => {
          const t = CommerceAPI.totaux(d, CommerceAPI.lignesDe(d.id)).ttc, e = ['facture', 'bon_livraison', 'bon_reception'].includes(d.type) && CommerceAPI.etatFacture ? CommerceAPI.etatFacture(d) : null;
          return [fd(d.date_doc), TDOC[d.type] || d.type, d.numero || '', d.paiement === 'cash' ? 'Comptant' : d.paiement === 'terme' ? 'A terme' : (d.paiement || ''), money(t), d.statut === 'annulee' ? 'Annule' : e ? e.l : (d.statut || '')].map(pdfT);
        }), columnStyles: { 4: { halign: 'right' } } });
      suite();
    }

    // 5. position finale + pied de page
    if (B && !seulDetail) { if (y > H - 30) { doc.addPage(); y = 20; } doc.setFont('helvetica', 'bold'); doc.setFontSize(12); T('POSITION GLOBALE : ' + sg(B.net) + (B.net > 0 ? ' (du a MARIA BAG)' : B.net < 0 ? ' (du par MARIA BAG)' : ' (tout est solde)'), W - M, y + 2, { align: 'right' }); }
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120); T('MARIA BAG - Releve de ' + lbl(c) + ' - page ' + i + ' / ' + n, W / 2, H - 8, { align: 'center' }); }
    doc.save('releve-' + String(lbl(c)).replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40) + (perDu ? '-depuis-' + perDu : '') + '.pdf');
  }

  document.addEventListener('click', async e => {
    const box = $('#pr-box'); if (!box || !box.contains(e.target)) return;
    const t = e.target.closest('[data-prt]'); if (t) { lireVers(); onglet = t.dataset.prt; afficher(); hintVers(); return; }
    const d = e.target.closest('[data-prdoc]'); if (d) { const id = d.dataset.prdoc; fermer(); if (typeof show === 'function') show('commerce'); setTimeout(() => { const tb = document.querySelector('#cm-tabs [data-t="' + d.dataset.prtype + '"]'); if (tb) tb.click(); setTimeout(() => { const r = document.querySelector('#cm-root tr[data-open="' + id + '"]'); if (r) r.click(); }, 150); }, 150); return; }
    const b = e.target.closest('[data-pr]'); if (!b) return;
    const a = b.dataset.pr;
    if (a === 'close') return fermer();
    if (a === 'pdf') return relevePdf();
    if (a === 'tout') { perDu = ''; perAu = ''; afficher(); return; }
    if (a === 'regler') { b.disabled = true; try { await regler(b.dataset.sens); } finally { b.disabled = false; } return; }
    if (a === 'edit') { const id = cur; fermer(); if (typeof edit === 'function') edit(id); return; }
    if (a === 'vers') { ouvrirVers(); return; }
    if (a === 'vno') { VF = null; afficher(); return; }
    if (a === 'cred') { fermer(); if (typeof show === 'function') show('commerce'); setTimeout(() => { const tb = document.querySelector('#cm-tabs [data-t="' + 'credits' + '"]'); if (tb) tb.click(); }, 150); return; }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#pr-bg')) fermer(); });
  document.addEventListener('submit', e => { if (e.target.id === 'pr-vform') { e.preventDefault(); const b = e.target.querySelector('button[type=submit]'); b.disabled = true; saveVers().finally(() => { if (document.contains(b)) b.disabled = false; }); } });
  document.addEventListener('input', e => { if (e.target.closest && e.target.closest('#pr-vform')) hintVers(); });
  document.addEventListener('change', e => { if (e.target.id === 'pr-vsens') { lireVers(); afficher(); hintVers(); return; } if (e.target.closest && e.target.closest('#pr-vform')) hintVers();
    if (e.target.id === 'pr-du' || e.target.id === 'pr-au') { if (e.target.id === 'pr-du') perDu = e.target.value; else perAu = e.target.value; afficher(); } });

  window.ouvrirProfil = ouvrir;
})();
