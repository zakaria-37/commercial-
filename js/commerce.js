/* ============================================================
   COMMERCE : devis, factures clients (avec prix), bons de commande fournisseurs et réceptions
   Tables : documents, document_lignes, parametres (supabase/commerce.sql)
   - Facture : lignes avec prix, TVA, remise, PDF, encaissements rattachés (solde, statut payée / en retard)
   - Devis : transformé en facture en un clic
   - Bon de commande : réception partielle ou totale → entrée en stock (prix, fournisseur) → dette fournisseur
   ============================================================ */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const r2 = x => Math.round((Number(x) + Number.EPSILON) * 100) / 100;
  const r4 = x => Math.round((Number(x) + Number.EPSILON) * 10000) / 10000;
  const nf = (n, d) => (Number(n) || 0).toLocaleString('fr-FR', { maximumFractionDigits: d == null ? 2 : d });
  const money = n => nf(n, 2) + ' DA';
  const fd = s => s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—';
  const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const today = () => iso(new Date());
  const say = t => { if (typeof toast === 'function') toast(t); };
  const num = v => { const x = parseFloat(String(v).replace(',', '.')); return isFinite(x) ? x : 0; };

  const TYPES = {
    facture: { l: 'Facture', lp: 'Factures', pre: 'FA', cible: 'Client', btn: '+ Nouvelle facture' },
    devis: { l: 'Devis', lp: 'Devis', pre: 'DV', cible: 'Client', btn: '+ Nouveau devis' },
    bon_commande: { l: 'Bon de commande', lp: 'Bons de commande', pre: 'BC', cible: 'Fournisseur', btn: '+ Nouveau bon de commande' },
    bon_livraison: { l: 'Bon de livraison', lp: 'Bons de livraison', pre: 'BL', cible: 'Client', btn: '+ Nouveau bon de livraison' },
    bon_reception: { l: 'Bon de réception', lp: 'Bons de réception', pre: 'BR', cible: 'Fournisseur', btn: '+ Nouveau bon de réception' }
  };
  /* Bons de livraison (sortie de produits finis vers un client) et de réception (entrée de produits finis ou d'éléments) :
     plusieurs lignes par bon ; le stock suit TOUJOURS le bon (recalculé à chaque enregistrement, remis comme avant à la suppression). */
  const isBon = t => t === 'bon_livraison' || t === 'bon_reception';
  const marqueBon = (type, numero) => (type === 'bon_livraison' ? 'Bon de livraison ' : 'Bon de réception ') + numero;
  function etatBon(doc) {
    if (doc.statut === 'annulee') return { l: 'Annulé', c: 'x' };
    if (doc.statut === 'facture') return { l: 'Facturé', c: 'g' };
    return doc.type === 'bon_livraison' ? { l: 'Livré', c: 'b' } : { l: 'Reçu', c: 'g' };
  }
  /* Bon qui n'a plus aucun mouvement de stock (suppression interrompue…) : il reste dans la liste mais ne compte ni dans le stock ni dans le compte du contact */
  function sansStock(d) {
    if (!isBon(d.type) || d.statut === 'annulee') return false;
    const mp = window.PFAPI ? PFAPI.mouvements() : [], ms = window.StockAPI ? StockAPI.mouvements() : [], mk = marqueBon(d.type, d.numero);
    const lg = lignesDe(d.id).filter(l => num(l.quantite) > 0 && (l.produit_id || l.article_id));
    if (!lg.length || (lg.some(l => l.produit_id) && !mp.length) || (lg.some(l => l.article_id) && !ms.length)) return false;      // stock pas encore chargé
    return !mp.some(m => m.note === mk) && !ms.some(m => m.note === mk);
  }
  const STATUTS_DEVIS = { brouillon: 'Brouillon', envoye: 'Envoyé', accepte: 'Accepté', refuse: 'Refusé', facture: 'Facturé' };

  let DOCS = [], LIGS = [], ENT = {}, ENTID = null, err = '';
  let tab = 'bon_livraison', ed = null, recForm = null, payForm = null, fromLiv = false, filtre = '';

  /* ---------- Chargement ---------- */
  async function load(force) {
    const root = $('#cm-root'); if (!root) return;
    const a = document.activeElement;
    if (!force && ed) return;
    if (!force && a && root.contains(a) && /INPUT|SELECT|TEXTAREA/.test(a.tagName)) return;
    const d = await sb.from('documents').select('*').order('date_doc', { ascending: false }).order('created_at', { ascending: false });
    if (d.error) { err = /does not exist|relation|schema cache/i.test(d.error.message) ? 'Tables « documents » introuvables dans Supabase. Exécutez supabase/commerce.sql dans SQL Editor, puis rechargez la page.' : d.error.message; DOCS = []; LIGS = []; render(); return; }
    const l = await sb.from('document_lignes').select('*').order('ordre', { ascending: true });
    const p = await sb.from('parametres').select('*').eq('cle', 'entreprise');
    err = ''; DOCS = d.data || []; LIGS = l.data || [];
    if (p.data && p.data[0]) { ENT = p.data[0].valeur || {}; ENTID = p.data[0].id; }
    if (window.PayAPI) await PayAPI.load();
    render();
  }
  const docById = id => DOCS.find(x => String(x.id) === String(id));
  const lignesDe = id => LIGS.filter(l => String(l.document_id) === String(id));
  const contacts = () => (typeof D !== 'undefined' && Array.isArray(D)) ? D : [];
  const cById = id => contacts().find(c => String(c.id) === String(id));
  const lbl = c => window.PartAPI ? PartAPI.label(c) : (c.societe || c.nom);
  const pays = () => window.PayAPI ? PayAPI.list() : [];
  // nom à jour du contact (s'il a été renommé dans Contacts), sinon le nom enregistré dans le document
  const nomDoc = d => { const c = d.contact_id ? cById(d.contact_id) : null; return c ? lbl(c) : (d.contact_nom || ''); };

  /* ---------- Calculs ---------- */
  function totaux(doc, lignes) {
    const sous = r2(lignes.reduce((s, l) => s + r2(num(l.quantite) * num(l.prix_unitaire)), 0));
    const remise = Math.min(sous, r2(num(doc.remise))), ht = r2(sous - remise), tva = r2(ht * num(doc.tva_taux) / 100), ttc = r2(ht + tva);
    return { sous, remise, ht, tva, ttc };
  }
  function payeDoc(doc) { return r2(pays().filter(p => String(p.document_id) === String(doc.id)).reduce((s, p) => s + Number(p.montant), 0)); }
  function etatFacture(doc) {
    if (doc.statut === 'annulee') return { l: 'Annulée', c: 'x' };
    const t = totaux(doc, lignesDe(doc.id)), p = payeDoc(doc), reste = r2(t.ttc - p);
    if (t.ttc > 0 && reste <= 0.004) return { l: 'Payée', c: 'g', reste: 0, p };
    if (p > 0) return { l: 'Partiellement payée', c: 'b', reste, p };
    return { l: doc.paiement === 'terme' ? 'À terme' : 'Non payée', c: 'o', reste, p };
  }
  function etatBC(doc) {
    const ls = lignesDe(doc.id).filter(l => num(l.quantite) > 0);
    if (!ls.length) return { l: 'Brouillon', c: 'x' };
    const tout = ls.every(l => num(l.quantite_recue) + 0.0001 >= num(l.quantite)), un = ls.some(l => num(l.quantite_recue) > 0);
    if (tout) return { l: 'Reçu', c: 'g' };
    if (un) return { l: 'Reçu partiellement', c: 'b' };
    return doc.statut === 'brouillon' ? { l: 'Brouillon', c: 'x' } : { l: 'Commandé', c: 'o' };
  }
  function nextNumero(type, date) {
    const an = String(date || today()).slice(0, 4), pre = TYPES[type].pre + '-' + an + '-';
    const mx = DOCS.filter(d => d.type === type && String(d.numero).startsWith(pre)).reduce((m, d) => Math.max(m, parseInt(String(d.numero).slice(pre.length), 10) || 0), 0);
    return pre + String(mx + 1).padStart(4, '0');
  }

  /* ---------- Montant en lettres (français) ---------- */
  const U = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
  const TT = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante'];
  function m100(n) {
    if (n < 20) return U[n];
    if (n < 70) { const t = Math.floor(n / 10), u = n % 10; return TT[t] + (u === 1 ? ' et un' : u > 1 ? '-' + U[u] : ''); }
    if (n < 80) { const r = n - 60; return 'soixante' + (r === 11 ? ' et onze' : '-' + U[r]); }
    const r = n - 80; return r === 0 ? 'quatre-vingts' : 'quatre-vingt-' + U[r];
  }
  function m1000(n) {
    const h = Math.floor(n / 100), r = n % 100;
    if (h === 0) return m100(r);
    if (h === 1) return 'cent' + (r ? ' ' + m100(r) : '');
    return U[h] + ' cent' + (r ? ' ' + m100(r) : 's');
  }
  const sansS = s => s.replace(/(cents|vingts)$/, m => m.slice(0, -1));
  function enLettres(n) {
    n = Math.floor(n); if (n === 0) return 'zéro';
    const mrd = Math.floor(n / 1e9), mil = Math.floor(n % 1e9 / 1e6), k = Math.floor(n % 1e6 / 1e3), r = n % 1e3, p = [];
    if (mrd) p.push(m1000(mrd) + ' milliard' + (mrd > 1 ? 's' : ''));
    if (mil) p.push(m1000(mil) + ' million' + (mil > 1 ? 's' : ''));
    if (k) p.push(k === 1 ? 'mille' : sansS(m1000(k)) + ' mille');
    if (r) p.push(m1000(r));
    return p.join(' ');
  }
  function montantLettres(x) {
    const e = Math.floor(x + 1e-9), c = Math.round((x - e) * 100);
    return enLettres(e) + (e >= 1e6 && e % 1e6 === 0 ? ' de' : '') + ' dinar' + (e > 1 ? 's' : '') + ' algérien' + (e > 1 ? 's' : '') + (c ? ' et ' + enLettres(c) + ' centime' + (c > 1 ? 's' : '') : '');
  }

  /* ---------- Affichage : listes ---------- */
  /* Bon en (presque) plein écran : tout visible sans faire défiler la page — les lignes défilent dans la case, le total reste affiché */
  const pleinEcran = () => { let v = null; try { v = localStorage.getItem('mariabag_bon_plein'); } catch (x) {} return v === null ? window.innerWidth >= 900 : v === '1'; };
  function render() {
    const root = $('#cm-root'); if (!root) return;
    if (err) { root.innerHTML = '<div class="card"><div class="iv-err">' + esc(err) + '</div></div>'; return; }
    if (ed) { root.innerHTML = editeur(); const fs = isBon(ed.doc.type) && pleinEcran(); root.classList.toggle('bp-fs', fs); document.body.classList.toggle('bp-fs-on', fs); return; }
    root.classList.remove('bp-fs'); document.body.classList.remove('bp-fs-on');
    let h = '<div class="hello"><span class="fl">&#10047;</span><div><h2>Commerce</h2><p>Bons de livraison (avec facture) et bons de réception, paiements, versements, crédits, journal des opérations et caisse.</p></div></div>';
    h += '<div class="at-tabs" id="cm-tabs">' + ['bon_livraison', 'bon_reception', 'facture', 'devis', 'bon_commande'].filter(t => isBon(t) || DOCS.some(d => d.type === t) || tab === t).map(t => '<button type="button" data-t="' + t + '" class="' + (tab === t ? 'on' : '') + '">' + TYPES[t].lp + '</button>').join('') +
      ['versements', 'credits', 'journal'].map(t => '<button type="button" data-t="' + t + '" class="' + (tab === t ? 'on' : '') + '">' + ({ versements: 'Versements', credits: 'Crédits', journal: 'Journal & caisse' })[t] + '</button>').join('') + '<button type="button" data-t="benefices" class="' + (tab === 'benefices' ? 'on' : '') + '">💰 Bénéfices</button><button type="button" data-t="entreprise" class="' + (tab === 'entreprise' ? 'on' : '') + '">Mon entreprise</button></div>';
    h += tab === 'benefices' ? (window.Benefices ? Benefices.html() : '') : tab === 'entreprise' ? paneEntreprise() : (tab === 'versements' || tab === 'credits' || tab === 'journal') ? (window.CommerceFin ? CommerceFin.html(tab) : '') : paneListe(tab);
    root.innerHTML = h;
    if (window.CommerceFin && tab === 'versements') CommerceFin.apres();
    if (window.Benefices && tab === 'benefices') Benefices.apres();
  }

  function paneListe(type) {
    const T = TYPES[type], liste = DOCS.filter(d => d.type === type && (!filtre || norm([d.numero, d.contact_nom, nomDoc(d)].join(' ')).includes(norm(filtre))));
    const tousType = DOCS.filter(d => d.type === type);
    let h = '';
    if (type === 'facture') {
      const fac = tousType.filter(d => d.statut !== 'annulee'), tot = fac.reduce((s, d) => s + totaux(d, lignesDe(d.id)).ttc, 0), pay = fac.reduce((s, d) => s + payeDoc(d), 0);
      const retard = fac.filter(d => etatFacture(d).l === 'À terme').length;
      h += '<div class="ct-kpis"><div class="ct-kpi"><span>Total facturé</span><b>' + money(tot) + '</b><small>' + fac.length + ' facture(s)</small></div><div class="ct-kpi"><span>Encaissé sur factures</span><b class="py-av">' + money(pay) + '</b><small>paiements rattachés</small></div><div class="ct-kpi"><span>Reste à encaisser</span><b class="py-due">' + money(tot - pay) + '</b><small>' + retard + ' facture(s) à terme</small></div></div>';
    }
    if (type === 'bon_commande') {
      const bc = tousType, tot = bc.reduce((s, d) => s + totaux(d, lignesDe(d.id)).ttc, 0);
      h += '<div class="ct-kpis"><div class="ct-kpi"><span>Total commandé</span><b>' + money(tot) + '</b><small>' + bc.length + ' bon(s)</small></div><div class="ct-kpi"><span>En attente de réception</span><b>' + bc.filter(d => etatBC(d).l !== 'Reçu' && d.statut !== 'annulee').length + '</b><small>bon(s) à réceptionner</small></div></div>';
    }
 if (isBon(type)) {
      const mois = today().slice(0, 7), ok = tousType.filter(d => d.statut !== 'annulee'), duMois = ok.filter(d => String(d.date_doc).startsWith(mois));
      const pcs = l => l.reduce((s, d) => s + lignesDe(d.id).reduce((x, y) => x + num(y.quantite), 0), 0);
      h += '<div class="ct-kpis"><div class="ct-kpi"><span>' + (type === 'bon_livraison' ? 'Livré ce mois' : 'Reçu ce mois') + '</span><b>' + money(duMois.reduce((s, d) => s + totaux(d, lignesDe(d.id)).ttc, 0)) + '</b><small>' + duMois.length + ' bon(s) · ' + nf(pcs(duMois), 0) + ' unité(s)</small></div>' +
        '<div class="ct-kpi"><span>Total des bons</span><b>' + money(ok.reduce((s, d) => s + totaux(d, lignesDe(d.id)).ttc, 0)) + '</b><small>' + ok.length + ' bon(s)</small></div>' +
        '<div class="ct-kpi"><span>' + (type === 'bon_livraison' ? 'Reste à encaisser' : 'Reste à payer') + '</span><b class="py-due">' + money(ok.reduce((s, d) => s + Math.max(0, etatFacture(d).reste || 0), 0)) + '</b><small>' + (type === 'bon_livraison' ? ok.filter(d => d.statut !== 'facture').length + ' bon(s) non facturé(s)' : 'paiements rattachés aux bons') + '</small></div></div>';
    }
    h += '<div class="card"><div class="at-actions" style="margin-top:0"><input id="cm-q" type="search" placeholder="Rechercher : numéro, nom…" value="' + esc(filtre) + '" style="padding:9px;border:1px solid #ccc;border-radius:8px;min-width:220px">' +
      '<span style="margin-left:auto"></span>' + (type === 'facture' ? '<button class="btn" type="button" id="cm-liv">Facturer des livraisons</button>' : '') + '<button class="btn p" type="button" id="cm-new">' + T.btn + '</button></div>';
    if (fromLiv && type === 'facture') h += formLivraisons();
    h += liste.length ? '<div class="tw"><table class="iv-tbl"><thead><tr><th>N°</th><th>Date</th><th>' + T.cible + '</th><th class="n">Total TTC</th>' + (type === 'facture' || isBon(type) ? '<th class="n iv-opt">Payé</th>' : '') + '<th>État</th></tr></thead><tbody>' +
      liste.map(d => { const t = totaux(d, lignesDe(d.id)), e = type === 'facture' ? etatFacture(d) : type === 'bon_commande' ? etatBC(d) : isBon(type) ? etatBon(d) : { l: STATUTS_DEVIS[d.statut] || d.statut, c: d.statut === 'accepte' || d.statut === 'facture' ? 'g' : d.statut === 'refuse' ? 'r' : 'o' };
        return '<tr class="row" data-open="' + esc(d.id) + '"><td><b>' + esc(d.numero) + '</b></td><td>' + fd(d.date_doc) + '</td><td>' + esc(nomDoc(d) || '—') + '</td><td class="n"><b>' + money(t.ttc) + '</b></td>' +
          (type === 'facture' || isBon(type) ? '<td class="n iv-opt">' + money(payeDoc(d)) + '</td>' : '') + '<td><span class="cm-bdg ' + e.c + '">' + e.l + '</span>' + (sansStock(d) ? ' <span class="cm-bdg r" title="Ce bon n’est ni dans le stock ni dans le compte du contact. Ouvrez-le : supprimez-le s’il est faux, ou enregistrez-le pour remettre son stock.">⚠ Sans stock</span>' : '') + (isBon(type) && d.statut !== 'annulee' && t.ttc > 0 ? ' <span class="cm-bdg ' + etatFacture(d).c + '">' + (etatFacture(d).l === 'Payée' ? 'Payé' : etatFacture(d).l === 'Partiellement payée' ? 'Partiellement payé' : 'Reste ' + money(etatFacture(d).reste)) + '</span>' : '') + '</td></tr>'; }).join('') + '</tbody></table></div>'
      : '<div class="iv-empty">Aucun document. Cliquez sur « ' + T.btn + ' ».</div>';
    return h + '</div>';
  }

  function paneEntreprise() {
    const f = (k, l, ph) => '<label>' + l + '<input data-ent="' + k + '" maxlength="120" value="' + esc(ENT[k] || '') + '" placeholder="' + (ph || '') + '"></label>';
    return '<div class="card"><h2 style="margin-top:0">Informations de l’entreprise</h2><p class="iv-help">Ces informations apparaissent sur vos devis, factures et bons de commande (PDF). Vérifiez avec votre comptable les mentions légales obligatoires (NIF, RC, NIS, AI, TVA…).</p>' +
      '<div class="at-fields">' + f('nom', 'Nom commercial', 'MARIA BAG') + f('forme', 'Raison sociale / forme juridique') + f('adresse', 'Adresse') + f('ville', 'Ville') + f('tel', 'Téléphone') + f('email', 'E-mail') + f('nif', 'NIF') + f('rc', 'N° du registre de commerce (RC)') + f('nis', 'NIS') + f('ai', 'Article d’imposition (AI)') + f('rib', 'RIB / compte bancaire') + f('pied', 'Pied de page des PDF', 'Merci pour votre confiance') + '</div>' +
      '<div class="at-actions"><button class="btn p" type="button" id="cm-ent-save">Enregistrer</button></div></div>';
  }

  function formLivraisons() {
    const cs = contacts().filter(c => c.type === 'Client').sort((a, b) => lbl(a).localeCompare(lbl(b), 'fr'));
    const d30 = new Date(); d30.setDate(d30.getDate() - 30);
    return '<form id="cm-livform" class="at-form" style="display:block"><h3 style="margin-top:0">Facturer des livraisons</h3><p class="iv-help">Regroupe par produit les livraisons (moins les retours) d’un client sur une période. <b>Attention</b> : la plateforme ne retient pas les livraisons déjà facturées, ne facturez pas deux fois la même période.</p>' +
      '<div class="at-fields"><label>Client *<select id="cm-lcl"><option value="">— choisir —</option>' + cs.map(c => '<option value="' + esc(c.id) + '">' + esc(lbl(c)) + '</option>').join('') + '</select></label><label>Du<input id="cm-ld1" type="date" value="' + iso(d30) + '"></label><label>Au<input id="cm-ld2" type="date" value="' + today() + '"></label></div>' +
      '<div class="at-actions"><button class="btn p" type="submit">Préparer la facture</button><button class="btn" type="button" id="cm-livno">Annuler</button></div></form>';
  }

  /* Stock actuel du produit (ou de l'élément) visé par la ligne : repère à chaque opération */
  function stockTxt(type, l) {
    if (type === 'bon_reception' && l.produit_id && window.PFAPI) return '<b>' + nf(PFAPI.qty(l.produit_id), 0) + '</b> pcs' + (num(l.quantite) - num(l.quantite_recue) ? '<small>' + (num(l.quantite) - num(l.quantite_recue) > 0 ? '+' : '') + nf(num(l.quantite) - num(l.quantite_recue), 0) + ' à l’enregistrement</small>' : '');
    if (type === 'bon_commande' || type === 'bon_reception') {
      const a = l.article_id && window.StockAPI ? StockAPI.byId(l.article_id) : null; if (!a) return '<small>—</small>';
      const f = StockAPI.fmtQty(a, StockAPI.qty(a.id));
      return '<b>' + esc(f.main) + '</b>' + (f.sub ? '<small>' + esc(f.sub) + '</small>' : '');
    }
    if (!l.produit_id || !window.PFAPI) return '<small>—</small>';
    const st = PFAPI.qty(l.produit_id), aLivrer = ed.lignes.filter(x => String(x.produit_id) === String(l.produit_id)).reduce((s, x) => s + Math.max(0, num(x.quantite) - num(x.quantite_recue)), 0), reste = st - aLivrer;
    return '<b>' + nf(st, 0) + '</b> pcs<small class="' + (reste < 0 ? 'cm-neg' : '') + '">' + (aLivrer <= 0 ? 'tout est déjà sorti du stock' : reste < 0 ? 'manque ' + nf(-reste, 0) + ' pour sortir ' + nf(aLivrer, 0) : 'restera ' + nf(reste, 0) + ' après sortie') + '</small>';
  }
  function majStocks() { document.querySelectorAll('#cm-lignes tr[data-i]').forEach(tr => { const l = ed.lignes[Number(tr.dataset.i)], c = tr.querySelector('.cm-st'), v = tr.querySelector('.cm-lv'); if (l && c) c.innerHTML = stockTxt(ed.doc.type, l); if (l && v) v.textContent = l.produit_id ? nf(l.quantite_recue || 0, 0) + ' / ' + nf(l.quantite || 0, 0) : '—'; }); }

  /* ---------- Éditeur ---------- */
  function nouveauDoc(type, base) {
    const date = today(), ech = new Date(); ech.setDate(ech.getDate() + (type === 'devis' ? 30 : type === 'facture' ? 30 : 15));
    ed = { doc: Object.assign({ id: null, type, numero: nextNumero(type, date), date_doc: date, echeance: type === 'facture' || isBon(type) ? null : iso(ech), paiement: 'terme', contact_id: null, contact_nom: '', statut: type === 'facture' || isBon(type) ? 'emise' : 'brouillon', source_id: null, commande_id: null, tva_taux: Number(ENT.tva_defaut) || 0, remise: 0, notes: '' }, base || {}), lignes: isBon(type) ? [ligneVide()] : [], supprimes: [] };
  }
  /* Bon de livraison : coût d'une pièce (prix d'achat ou de fabrication) et marge de la ligne — information interne, absente du PDF */
  const coutLigne = l => { if (!l.produit_id || !window.PFAPI) return null; const p = PFAPI.produits().find(x => String(x.id) === String(l.produit_id)); const c = p ? Number(PFAPI.coutProduit(p)) : 0; return c > 0 ? c : null; };
  function margeTxt(l) {
    const c = coutLigne(l), pu = num(l.prix_unitaire), q = num(l.quantite);
    if (c == null) return '<small>coût non renseigné</small>';
    if (!(pu > 0)) return '—';
    const m = r2((pu - c) * q), pct = Math.round((pu - c) / pu * 100);
    return '<b class="' + (pu < c ? 'py-due' : 'py-av') + '">' + money(m) + '</b><small>' + money(r2(pu - c)) + ' / pièce · ' + pct + ' %</small>';
  }
  function margeTotale(lignes) {
    let m = 0, ok = false; lignes.forEach(l => { const c = coutLigne(l); if (c != null && num(l.prix_unitaire) > 0) { ok = true; m += (num(l.prix_unitaire) - c) * num(l.quantite); } });
    return ok ? r2(m) : null;
  }
  const ligneVide = () => ({ id: null, produit_id: null, article_id: null, ref: '', designation: '', unite: 'pcs', quantite: 1, prix_unitaire: 0, quantite_recue: 0 });
  // empreinte d'un bon : le stock n'est recalculé que si les lignes, la date ou le contact ont changé
  const sigBon = (doc, lignes) => JSON.stringify([doc.date_doc, doc.contact_id || '', doc.numero, lignes.map(l => [l.produit_id || '', l.article_id || '', num(l.quantite), num(l.prix_unitaire), l.unite || ''])]);

  function optsRef(type, l) {
    if (type === 'bon_reception') {
      const prods = (window.PFAPI ? PFAPI.produits() : []).slice().sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
      const arts = (window.StockAPI ? StockAPI.list() : []).slice().sort((a, b) => (a.categorie + a.nom).localeCompare(b.categorie + b.nom, 'fr'));
      return '<option value="">— Produit fini ou élément —</option><optgroup label="Produits finis">' + prods.map(p => '<option value="p:' + esc(p.id) + '"' + (String(l.produit_id) === String(p.id) ? ' selected' : '') + '>' + esc(p.nom) + '</option>').join('') + '</optgroup>' +
        '<optgroup label="Éléments (matières, fournitures)">' + arts.map(a => '<option value="a:' + esc(a.id) + '"' + (String(l.article_id) === String(a.id) ? ' selected' : '') + '>' + esc(a.nom) + '</option>').join('') + '</optgroup>';
    }
    if (type === 'bon_commande') {
      const arts = (window.StockAPI ? StockAPI.list() : []).slice().sort((a, b) => (a.categorie + a.nom).localeCompare(b.categorie + b.nom, 'fr'));
      return '<option value="">— Élément du stock —</option>' + arts.map(a => '<option value="' + esc(a.id) + '"' + (String(l.article_id) === String(a.id) ? ' selected' : '') + '>' + esc(a.nom) + '</option>').join('');
    }
    const prods = (window.PFAPI ? PFAPI.produits() : []).slice().sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
    return '<option value="">— Produit —</option>' + prods.map(p => '<option value="' + esc(p.id) + '"' + (String(l.produit_id) === String(p.id) ? ' selected' : '') + '>' + esc(p.nom) + '</option>').join('');
  }

  /* ---------- BON (livraison / réception) : tout dans UNE seule case, saisie rapide au clavier ----------
     En-tête (client, n°, date, paiement), lignes de produits, total à payer. Entrée = case suivante ;
     Entrée sur le prix de la dernière ligne = nouvelle ligne. Ctrl+S = enregistrer. */
  function bonPro(doc, T, t, nouveau, br, cs) {
    const opt = (arr, v) => arr.map(o => '<option value="' + o[0] + '"' + (v === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('');
    const badge = nouveau ? '<span class="cm-bdg o">nouveau</span>' : '<span class="cm-bdg ' + etatBon(doc).c + '">' + etatBon(doc).l + '</span>';
    const c = doc.contact_id ? cById(doc.contact_id) : null;
    let h = '<div class="card bp' + (br ? ' bp-br' : '') + '">';
    h += '<div class="bp-head"><div class="bp-id"><span class="bp-kind">' + (br ? 'Bon de réception' : 'Bon de livraison') + '</span>' +
      '<div class="bp-num"><span>N°</span><input id="cm-num" value="' + esc(doc.numero) + '" maxlength="30" aria-label="Numéro">' + badge + '</div></div>' +
      '<div class="bp-meta"><label>Date<input id="cm-date" type="date" value="' + esc(doc.date_doc) + '"></label>' +
      '<label>Paiement<select id="cm-paie">' + opt([['cash', 'Cash (comptant)'], ['terme', 'À terme'], ['versement', 'Versement']], doc.paiement || 'terme') + '</select></label>' +
      '<label>Mode<select id="cm-modep">' + opt([['especes', 'Espèces'], ['cheque', 'Chèque'], ['virement', 'Virement'], ['autre', 'Autre']], doc.mode_paiement || 'especes') + '</select></label></div></div>';
    h += '<div class="bp-party"><label class="bp-cl">' + (br ? 'Fournisseur / provenance' : 'Client *') + '<select id="cm-contact"><option value="">' + (br ? '— Fabrication interne / atelier —' : '— choisir —') + '</option>' + cs.map(x => '<option value="' + esc(x.id) + '"' + (String(x.id) === String(doc.contact_id) ? ' selected' : '') + '>' + esc(lbl(x)) + '</option>').join('') + '</select></label>' +
      '<label>' + (br ? 'N° facture fournisseur' : 'Réf. client (bon de commande)') + '<input id="cm-refext" maxlength="60" value="' + esc(doc.ref_externe || '') + '" placeholder="Facultatif"></label>' +
      (c && (c.telephone || c.adresse) ? '<div class="bp-ci">' + (c.telephone ? '📞 ' + esc(c.telephone) : '') + (c.adresse ? '<br>📍 ' + esc(c.adresse) : '') + '</div>' : '') + '</div>';
    h += '<div class="tw bp-tw"><table class="bp-tbl no-cards"><thead><tr><th class="bp-n">#</th><th class="bp-pr">' + (br ? 'Produit fini ou élément' : 'Produit') + '</th><th>Réf.</th><th>Désignation</th>' + (br ? '<th>Unité</th>' : '') +
      '<th class="bp-r">Qté</th><th class="bp-r">Prix U. (DA)</th>' + (br ? '' : '<th class="bp-r">Coût · marge</th>') + '<th class="bp-r">Stock</th><th class="bp-r">Montant</th><th></th></tr></thead><tbody id="cm-lignes">' +
      ed.lignes.map((l, i) => '<tr data-i="' + i + '"><td class="bp-n">' + (i + 1) + '</td><td class="bp-pr"><select data-f="ref" data-cherche="1"' + (br ? ' data-creer="br" data-creer-txt="Nouveau produit fini ou élément…"' : '') + '>' + optsRef(doc.type, l) + '</select></td>' +
        '<td data-l="Réf."><input class="bp-in bp-ref" data-f="code" maxlength="40" value="' + esc(l.ref || '') + '" placeholder="Réf."></td><td data-l="Désignation" class="bp-des"><input class="bp-in" data-f="des" maxlength="200" value="' + esc(l.designation) + '" placeholder="Désignation"></td>' +
        (br ? '<td data-l="Unité"><input class="bp-in bp-uni" data-f="uni" maxlength="20" value="' + esc(l.unite) + '"></td>' : '') +
        '<td data-l="Qté"><input class="bp-in bp-q" data-f="qte" type="number" min="0" step="any" inputmode="decimal" value="' + (l.quantite || '') + '"></td><td data-l="Prix U."><input class="bp-in bp-p' + ((l.produit_id || l.article_id) && !num(l.prix_unitaire) ? ' bp-sansprix' : '') + '" data-f="pu" type="number" min="0" step="any" inputmode="decimal" placeholder="' + ((l.produit_id || l.article_id) && !num(l.prix_unitaire) ? 'Prix ?' : '') + '" value="' + (l.prix_unitaire || '') + '"></td>' +
        (br ? '' : '<td class="bp-r bp-mg" data-l="Coût · marge"><span class="cm-mg">' + margeTxt(l) + '</span><small class="cm-ct">' + (coutLigne(l) != null ? 'coût ' + money(coutLigne(l)) : '') + '</small></td>') +
        '<td class="bp-r cm-st" data-l="Stock">' + stockTxt(doc.type, l) + '</td><td class="bp-r cm-mt bp-mt" data-l="Montant">' + money(r2(num(l.quantite) * num(l.prix_unitaire))) + '</td><td class="bp-r"><button class="bp-x" type="button" data-rm="' + i + '" title="Supprimer la ligne">✕</button></td></tr>').join('') +
      '</tbody></table></div>';
    h += '<div class="bp-add"><button class="btn s" type="button" id="cm-addl">+ Ajouter une ligne</button><span>⏎ <b>Entrée</b> passe à la case suivante · sur le prix de la dernière ligne, une nouvelle ligne s’ouvre</span></div>';
    h += '<div class="bp-foot"><div class="bp-opts"><div class="bp-row"><label>TVA<select id="cm-tva">' + [0, 9, 19].map(v => '<option value="' + v + '"' + (Number(doc.tva_taux) === v ? ' selected' : '') + '>' + (v ? v + ' %' : 'Sans TVA') + '</option>').join('') + '</select></label>' +
      '<label>Remise (DA)<input id="cm-remise" type="number" min="0" step="any" inputmode="decimal" value="' + (Number(doc.remise) || '') + '" placeholder="0"></label></div>' +
      '<label>Note<input id="cm-notes" maxlength="300" value="' + esc(doc.notes || '') + '" placeholder="Facultatif : conditions, délai…"></label>' +
      (br ? '' : '<p class="cm-mgt" id="cm-mgt">' + mgtHtml() + '</p>') +
      '<p class="iv-help">' + (br ? 'À l’enregistrement, les quantités <b>entrent en stock</b>.' : 'À l’enregistrement, les pièces <b>sortent du stock</b> des produits finis.') + ' Si vous modifiez ou supprimez le bon, le stock suit automatiquement.</p></div>' +
      '<div class="cm-tot bp-tot" id="cm-tot">' + totHtml(t, doc) + '</div></div>';
    return h + '</div>';
  }

  /* Prix de vente proposé pour un produit : dernier prix vendu À CE CLIENT, sinon prix de la fiche produit,
     sinon dernier prix vendu (tous clients) */
  function prixPropose(p, clientId, sansDoc) {
    const ventes = LIGS.filter(l => String(l.produit_id) === String(p.id) && num(l.prix_unitaire) > 0).map(l => ({ l, d: docById(l.document_id) }))
      .filter(x => x.d && (x.d.type === 'bon_livraison' || x.d.type === 'facture') && x.d.statut !== 'annulee' && String(x.d.id) !== String(sansDoc || ''))
      .sort((a, b) => String(b.d.date_doc || '').localeCompare(String(a.d.date_doc || '')) || String(b.d.created_at || '').localeCompare(String(a.d.created_at || '')));
    const c = clientId ? ventes.find(x => String(x.d.contact_id) === String(clientId)) : null;
    if (c) return { prix: num(c.l.prix_unitaire), src: 'Dernier prix pour ce client (' + c.d.numero + ')' };
    if (Number(p.prix_vente) > 0) return { prix: Number(p.prix_vente), src: 'Prix de vente de la fiche produit' };
    if (ventes[0]) return { prix: num(ventes[0].l.prix_unitaire), src: 'Dernier prix vendu (' + ventes[0].d.numero + ')' };
    return { prix: 0, src: 'Aucun prix : tapez-le, il sera gardé dans la fiche produit' };
  }
  function editeur() {
    const doc = ed.doc, T = TYPES[doc.type], t = totaux(doc, ed.lignes), nouveau = !doc.id, bc = doc.type === 'bon_commande', fac = doc.type === 'facture', bon = isBon(doc.type), br = doc.type === 'bon_reception';
    const cs = contacts().filter(c => c.type === T.cible).sort((a, b) => lbl(a).localeCompare(lbl(b), 'fr'));
    const verrou = fac && !nouveau && etatFacture(doc).l === 'Annulée';
    let h = '<div class="at-actions bp-top" style="margin:0 0 10px"><button class="btn" type="button" id="cm-back">← Retour à la liste</button><span style="margin-left:auto" class="iv-save" id="cm-msg"></span>' + (bon ? '<button class="btn s" type="button" id="cm-plein" title="Afficher le bon en plein écran ou dans la page">' + (pleinEcran() ? '🗗 Réduire' : '⛶ Plein écran') + '</button>' : '') + '</div>';
    if (bon) h += bonPro(doc, T, t, nouveau, br, cs);
    else {
    h += '<div class="card"><div class="at-actions" style="margin-top:0"><h2 style="margin-right:auto">' + T.l + ' ' + esc(doc.numero) + (nouveau ? ' <span class="cm-bdg o">nouveau</span>' : fac ? ' <span class="cm-bdg ' + etatFacture(doc).c + '">' + etatFacture(doc).l + '</span>' : bc ? ' <span class="cm-bdg ' + etatBC(doc).c + '">' + etatBC(doc).l + '</span>' : bon ? ' <span class="cm-bdg ' + etatBon(doc).c + '">' + etatBon(doc).l + '</span>' : '') + '</h2></div>';
    h += '<div class="at-fields"><label>' + (br ? 'Fournisseur / provenance' : T.cible + ' *') + '<select id="cm-contact"><option value="">' + (br ? '— Fabrication interne / atelier —' : '— choisir —') + '</option>' + cs.map(c => '<option value="' + esc(c.id) + '"' + (String(c.id) === String(doc.contact_id) ? ' selected' : '') + '>' + esc(lbl(c)) + '</option>').join('') + '</select></label>' +
      '<label>Numéro<input id="cm-num" value="' + esc(doc.numero) + '" maxlength="30"></label><label>Date<input id="cm-date" type="date" value="' + esc(doc.date_doc) + '"></label>' +
      (fac || bon ? '' : '<label>' + (doc.type === 'devis' ? 'Valable jusqu’au' : 'Livraison prévue') + '<input id="cm-ech" type="date" value="' + esc(doc.echeance || '') + '"></label>') +
      (bon ? '<label>' + (br ? 'N° de facture du fournisseur' : 'Réf. du client (son bon de commande)') + '<input id="cm-refext" maxlength="60" value="' + esc(doc.ref_externe || '') + '" placeholder="Facultatif"></label>' : '') +
      (bon ? '<label>Mode de paiement<select id="cm-modep">' + [['especes', 'Espèces'], ['cheque', 'Chèque'], ['virement', 'Virement'], ['autre', 'Autre']].map(o => '<option value="' + o[0] + '"' + ((doc.mode_paiement || 'especes') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></label>' : '') +
      (fac || bc || bon ? '<label>Paiement<select id="cm-paie">' + [['cash', 'Cash (payé comptant)'], ['terme', 'À terme (paiement plus tard)'], ['versement', 'Versement (par tranches)']].map(o => '<option value="' + o[0] + '"' + ((doc.paiement || 'terme') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></label>' : '') +
      '<label>TVA<select id="cm-tva">' + [0, 9, 19].map(v => '<option value="' + v + '"' + (Number(doc.tva_taux) === v ? ' selected' : '') + '>' + (v ? v + ' %' : 'Sans TVA') + '</option>').join('') + '</select></label>' +
      '<label>Remise (DA)<input id="cm-remise" type="number" min="0" step="any" inputmode="decimal" value="' + (Number(doc.remise) || '') + '" placeholder="0"></label>' +
      (doc.type === 'devis' ? '<label>Statut<select id="cm-statut">' + Object.keys(STATUTS_DEVIS).map(k => '<option value="' + k + '"' + (doc.statut === k ? ' selected' : '') + '>' + STATUTS_DEVIS[k] + '</option>').join('') + '</select></label>' : '') +
      '<label style="grid-column:1/-1">Note<input id="cm-notes" maxlength="300" value="' + esc(doc.notes || '') + '" placeholder="Facultatif : conditions, délai…"></label></div></div>';
    if (false) h += '<div class="card" style="margin-top:12px"><h3 style="margin-top:0">' + (br ? 'Produits finis et éléments reçus' : 'Produits livrés') + '</h3><div class="tw"><table class="iv-tbl iv-in"><thead><tr><th>' + (br ? 'Produit fini ou élément' : 'Produit (stock)') + '</th><th>Réf.</th><th>Désignation</th>' + (br ? '<th>Unité</th>' : '') + '<th>Qté</th>' + (br ? '' : '<th class="n">Coût / pièce</th>') + '<th>Prix ' + (br ? 'unitaire' : 'de vente') + ' (DA)</th>' + (br ? '' : '<th class="n">Marge</th>') + '<th class="n">En stock</th><th class="n">Montant</th><th></th></tr></thead><tbody id="cm-lignes">' +
      ed.lignes.map((l, i) => '<tr data-i="' + i + '"><td><select data-f="ref"' + (br ? ' data-cherche="1" data-creer="br" data-creer-txt="Nouveau produit fini ou élément…"' : '') + '>' + optsRef(doc.type, l) + '</select></td><td><input class="iv-t" data-f="code" maxlength="40" style="width:90px" value="' + esc(l.ref || '') + '" placeholder="Réf."></td><td><input class="iv-t" data-f="des" maxlength="200" value="' + esc(l.designation) + '" placeholder="Désignation"></td>' +
        (br ? '<td><input class="iv-t" data-f="uni" maxlength="20" style="width:80px" value="' + esc(l.unite) + '"></td>' : '') + '<td><input class="iv-q" data-f="qte" type="number" min="0" step="any" inputmode="decimal" value="' + (l.quantite || '') + '"></td>' + (br ? '' : '<td class="n cm-ct">' + (coutLigne(l) != null ? money(coutLigne(l)) : '<small>—</small>') + '</td>') + '<td><input class="iv-p" data-f="pu" type="number" min="0" step="any" inputmode="decimal" value="' + (l.prix_unitaire || '') + '"></td>' +
        (br ? '' : '<td class="n cm-mg">' + margeTxt(l) + '</td>') + '<td class="n cm-st">' + stockTxt(doc.type, l) + '</td><td class="n cm-mt">' + money(r2(num(l.quantite) * num(l.prix_unitaire))) + '</td><td class="n"><button class="btn s d" type="button" data-rm="' + i + '">×</button></td></tr>').join('') + '</tbody></table></div>' +
      '<div class="at-actions"><button class="btn s" type="button" id="cm-addl">+ Ajouter une ligne</button></div>' +
      '<p class="iv-help">' + (br ? '<b>À l’enregistrement, les quantités entrent en stock</b> : produits finis (avec leur prix d’achat ou coût de fabrication) et éléments (avec leur prix d’achat et le fournisseur). '
        : '<b>À l’enregistrement, les pièces sortent du stock des produits finis</b> (livraison au client, historique mis à jour). ') + 'Si vous modifiez ou supprimez le bon, le stock suit automatiquement.</p>' +
      (br ? '' : '<p class="cm-mgt" id="cm-mgt">' + mgtHtml() + '</p>') +
      '<div class="cm-tot" id="cm-tot">' + totHtml(t, doc) + '</div></div>';
    else h += '<div class="card" style="margin-top:12px"><h3 style="margin-top:0">Lignes</h3><div class="tw"><table class="iv-tbl iv-in"><thead><tr><th>' + (bc ? 'Élément' : 'Produit') + '</th><th>Désignation</th><th>' + (bc ? 'Unité' : 'Qté') + '</th><th>' + (bc ? 'Qté' : 'Prix (DA)') + '</th>' + (bc ? '<th>Prix (DA)</th>' : '') + '<th class="n">En stock</th>' + (bc ? '' : '<th class="n">Livré</th>') + '<th class="n">Montant</th>' + (bc ? '<th class="n iv-opt">Reçu</th>' : '') + '<th></th></tr></thead><tbody id="cm-lignes">' +
      ed.lignes.map((l, i) => '<tr data-i="' + i + '"><td><select data-f="ref">' + optsRef(doc.type, l) + '</select></td><td><input class="iv-t" data-f="des" maxlength="200" value="' + esc(l.designation) + '" placeholder="Désignation"></td>' +
        (bc ? '<td><input class="iv-t" data-f="uni" maxlength="20" style="width:90px" value="' + esc(l.unite) + '"></td><td><input class="iv-q" data-f="qte" type="number" min="0" step="any" inputmode="decimal" value="' + (l.quantite || '') + '"></td><td><input class="iv-p" data-f="pu" type="number" min="0" step="any" inputmode="decimal" value="' + (l.prix_unitaire || '') + '"></td>'
          : '<td><input class="iv-q" data-f="qte" type="number" min="0" step="any" inputmode="decimal" value="' + (l.quantite || '') + '"></td><td><input class="iv-p" data-f="pu" type="number" min="0" step="any" inputmode="decimal" value="' + (l.prix_unitaire || '') + '"></td>') +
        '<td class="n cm-st">' + stockTxt(doc.type, l) + '</td>' + (bc ? '' : '<td class="n cm-lv">' + (l.produit_id ? nf(l.quantite_recue || 0, 0) + ' / ' + nf(l.quantite || 0, 0) : '—') + '</td>') + '<td class="n cm-mt">' + money(r2(num(l.quantite) * num(l.prix_unitaire))) + '</td>' + (bc ? '<td class="n iv-opt">' + nf(l.quantite_recue || 0, 2) + '</td>' : '') + '<td class="n"><button class="btn s d" type="button" data-rm="' + i + '">×</button></td></tr>').join('') + '</tbody></table></div>' +
      '<div class="at-actions"><button class="btn s" type="button" id="cm-addl">+ Ajouter une ligne</button></div>' +
      (bc ? '' : '<p class="iv-help">« En stock » = pièces finies réellement disponibles. <b>À l’enregistrement, la facture sort automatiquement les pièces du stock</b> (livraison au client, historique et commande mis à jour). Si vous modifiez, annulez ou supprimez la facture, le stock revient comme avant. « Livré » = pièces déjà sorties.</p>') +
      '<div class="cm-tot" id="cm-tot">' + totHtml(t, doc) + '</div></div>';
    }
    // paiement (factures et bons de commande) : cash, à terme ou versements
    if (!nouveau && (fac || bc || bon)) {
      const encais = fac || doc.type === 'bon_livraison';
      const ps = pays().filter(p => String(p.document_id) === String(doc.id)), paye = payeDoc(doc), reste = r2(t.ttc - paye), mode = doc.paiement || 'terme';
      const nomMode = { cash: 'Cash', terme: 'À terme', versement: 'Versement' }[mode];
      h += '<div class="card" style="margin-top:12px"><h3 style="margin-top:0">Paiement : ' + nomMode + '</h3>' +
        (mode === 'cash' ? '<p>Payé comptant : <b class="py-av">' + money(paye) + '</b> <small>(enregistré automatiquement avec ' + (fac ? 'la facture' : 'le bon') + ')</small></p>'
          : '<p>Total TTC <b>' + money(t.ttc) + '</b> · ' + (encais ? 'encaissé' : 'réglé') + ' <b class="py-av">' + money(paye) + '</b> · reste <b class="' + (reste > 0.004 ? 'py-due' : 'py-av') + '">' + money(Math.max(0, reste)) + '</b></p>') +
        (ps.length ? '<div class="tw"><table class="iv-tbl"><tbody>' + ps.map(p => '<tr><td>' + fd(p.date_paiement) + '</td><td>' + esc(({ especes: 'Espèces', cheque: 'Chèque', virement: 'Virement', autre: 'Autre' })[p.mode] || '') + '</td><td class="n"><b>' + money(p.montant) + '</b></td><td>' + esc(p.reference || '') + '</td>' + (mode === 'cash' ? '' : '<td class="n"><button class="btn s d" type="button" data-pdel="' + esc(p.id) + '">Supprimer</button></td>') + '</tr>').join('') + '</tbody></table></div>' : '') +
        (mode === 'cash' ? '' : (payForm ? formPaiement(doc, reste) : (reste > 0.004 ? '<div class="at-actions"><button class="btn p" type="button" id="cm-pay">' + (mode === 'versement' ? 'Ajouter un versement' : (encais ? 'Enregistrer le paiement' : 'Enregistrer le règlement')) + '</button></div>' : ''))) + '</div>';
    }
    if (!nouveau && bc && recForm) h += formReception(doc);
    // actions
    h += '<div class="at-actions' + (bon ? ' bp-bar' : '') + '" style="margin-top:12px">' + (verrou ? '' : '<button class="btn p" type="button" id="cm-save">' + (bon ? '💾 Enregistrer <small>Ctrl+S</small>' : 'Enregistrer') + '</button>');
    if (!nouveau) {
      h += '<button class="btn" type="button" id="cm-pdf">PDF</button>';
      if (doc.type === 'devis' && doc.statut !== 'facture') h += '<button class="btn" type="button" id="cm-tofac">Transformer en facture</button>';
      if (bc) h += '<button class="btn" type="button" id="cm-rec">Réceptionner</button>';
      if (doc.type === 'bon_livraison') h += '<button class="btn" type="button" id="cm-pdffac">PDF facture</button>';
      if (fac && etatFacture(doc).l !== 'Annulée' && ed.lignes.some(l => l.produit_id && num(l.quantite) > num(l.quantite_recue))) h += '<button class="btn p" type="button" id="cm-livrer">Sortir du stock</button>';
      if (fac && etatFacture(doc).l !== 'Annulée') h += '<button class="btn" type="button" id="cm-annul">Annuler la facture</button>';
      h += '<button class="btn d" type="button" id="cm-del">Supprimer</button>';
    }
    return h + '</div>';
  }
  function mgtHtml() { const m = margeTotale(ed.lignes), t = totaux(ed.doc, ed.lignes); return m == null ? '' : 'Marge du bon : <b class="' + (m - t.remise < 0 ? 'py-due' : 'py-av') + '">' + money(r2(m - t.remise)) + '</b>' + (t.remise ? ' <small>(après la remise de ' + money(t.remise) + ')</small>' : '') + ' <small>— visible seulement ici, pas sur le PDF</small>'; }
  function totHtml(t, doc) {
    return '<table class="cm-tt"><tr><td>Sous-total</td><td>' + money(t.sous) + '</td></tr>' + (t.remise ? '<tr><td>Remise</td><td>− ' + money(t.remise) + '</td></tr>' : '') + '<tr><td>Total HT</td><td>' + money(t.ht) + '</td></tr>' +
      (Number(doc.tva_taux) ? '<tr><td>TVA ' + nf(doc.tva_taux, 2) + ' %</td><td>' + money(t.tva) + '</td></tr>' : '') + '<tr class="cm-ttc"><td>' + (isBon(doc.type) ? 'NET À PAYER' : 'TOTAL TTC') + '</td><td>' + money(t.ttc) + '</td></tr></table>' + (isBon(doc.type) && ed ? '<div class="bp-cnt">' + ed.lignes.filter(l => l.produit_id || l.article_id || String(l.designation || '').trim()).length + ' ligne(s) · ' + nf(ed.lignes.reduce((a, l) => a + ((l.produit_id || l.article_id || String(l.designation || '').trim()) ? num(l.quantite) : 0), 0), 2) + ' unité(s)</div>' : '');
  }
  const encaisse = doc => doc.type === 'facture' || doc.type === 'bon_livraison';     // argent reçu ; sinon argent payé
  function formPaiement(doc, reste) {
    const fac = encaisse(doc);
    return '<form id="cm-payform" class="at-form" style="display:block"><div class="at-fields"><label>Montant (DA) *<input id="cm-pm" type="number" min="0" step="any" inputmode="decimal" value="' + (reste > 0 ? reste : '') + '"></label><label>Date<input id="cm-pd" type="date" value="' + today() + '"></label>' +
      '<label>Mode<select id="cm-pmode">' + [['especes', 'Espèces'], ['cheque', 'Chèque'], ['virement', 'Virement'], ['autre', 'Autre']].map(o => '<option value="' + o[0] + '"' + ((doc.mode_paiement || 'especes') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></label><label>Référence<input id="cm-pref" maxlength="80" placeholder="N° de chèque, reçu…"></label></div>' +
      '<div class="at-actions"><button class="btn p" type="submit">' + (fac ? 'Enregistrer l’encaissement' : 'Enregistrer le règlement') + '</button><button class="btn" type="button" id="cm-pno">Annuler</button></div></form>';
  }
  function formReception(doc) {
    const ls = lignesDe(doc.id).filter(l => l.article_id && num(l.quantite) > num(l.quantite_recue) + 0.0001);
    if (!ls.length) return '<div class="card" style="margin-top:12px"><div class="iv-empty">Toutes les lignes avec un élément du stock sont déjà reçues.</div></div>';
    return '<form id="cm-recform" class="card" style="margin-top:12px"><h3 style="margin-top:0">Réception de marchandise</h3><p class="iv-help">Indiquez ce que vous recevez <b>aujourd’hui</b> : l’entrée en stock est créée avec le prix du bon, le fournisseur et le numéro du bon (dette fournisseur mise à jour).</p>' +
      '<div class="at-fields"><label>Date de réception<input id="cm-rdate" type="date" value="' + today() + '"></label><label>Bon de livraison du fournisseur<input id="cm-rref" maxlength="60" placeholder="Facultatif"></label></div>' +
      '<div class="tw"><table class="iv-tbl iv-in"><thead><tr><th>Élément</th><th class="n">Commandé</th><th class="n">Déjà reçu</th><th>Reçu maintenant</th></tr></thead><tbody>' +
      ls.map(l => { const rest = r4(num(l.quantite) - num(l.quantite_recue)); return '<tr data-lid="' + esc(l.id) + '"><td><b>' + esc(l.designation) + '</b><small>' + esc(l.unite) + '</small></td><td class="n">' + nf(l.quantite, 2) + '</td><td class="n">' + nf(l.quantite_recue || 0, 2) + '</td><td><input class="iv-q" data-rq type="number" min="0" step="any" inputmode="decimal" value="' + rest + '"></td></tr>'; }).join('') + '</tbody></table></div>' +
      '<div class="at-actions"><button class="btn p" type="submit">Enregistrer la réception</button><button class="btn" type="button" id="cm-rno">Annuler</button></div></form>';
  }

  /* ---------- Sauvegarde ---------- */
  function lireEntete() {
    if (!ed || !$('#cm-contact')) return;
    const d = ed.doc, c = cById($('#cm-contact').value);
    d.contact_id = c ? c.id : null; d.contact_nom = c ? lbl(c) : '';
    d.numero = $('#cm-num').value.trim(); d.date_doc = $('#cm-date').value; if ($('#cm-ech')) d.echeance = $('#cm-ech').value || null; if ($('#cm-paie')) d.paiement = $('#cm-paie').value;
    d.tva_taux = num($('#cm-tva').value); d.remise = Math.max(0, num($('#cm-remise').value)); d.notes = $('#cm-notes').value.trim();
    if ($('#cm-statut')) d.statut = $('#cm-statut').value;
    if ($('#cm-refext')) d.ref_externe = $('#cm-refext').value.trim();
    if ($('#cm-modep')) d.mode_paiement = $('#cm-modep').value;
  }
  /* Facture : le stock des produits finis suit toujours la facture (sortie à l'enregistrement, retour si on diminue ou supprime une ligne) */
  async function synchroniserStock(infoSuppr) {
    const d = ed.doc; if (d.type !== 'facture' || d.statut === 'annulee' || !window.PFAPI) return null;
    const ops = [];
    ed.lignes.forEach(l => { if (!l.produit_id || !l.id) return; const delta = Math.round(num(l.quantite)) - Math.round(num(l.quantite_recue)); if (delta !== 0) ops.push({ l, produitId: l.produit_id, delta }); });
    (infoSuppr || []).forEach(x => { if (Math.round(x.q) > 0) ops.push({ l: null, produitId: x.produit_id, delta: -Math.round(x.q) }); });
    if (!ops.length) return null;
    const besoin = {}; ops.filter(o => o.delta > 0).forEach(o => { besoin[o.produitId] = (besoin[o.produitId] || 0) + o.delta; });
    const nom = pid => { const p = PFAPI.produits().find(x => String(x.id) === String(pid)); return p ? p.nom : 'Produit'; };
    const manques = Object.keys(besoin).filter(pid => PFAPI.qty(pid) < besoin[pid]);
    if (manques.length && !confirm('Stock insuffisant pour : ' + manques.map(pid => nom(pid) + ' (stock ' + nf(PFAPI.qty(pid), 0) + ', demandé ' + nf(besoin[pid], 0) + ')').join(', ') + '.\n\nOK = sortir du stock (il deviendra négatif : pensez à entrer la production).\nAnnuler = la facture reste enregistrée mais SANS sortie de stock : elle ne comptera pas dans le relevé ni le bénéfice tant que le stock n’est pas sorti (bouton « Sortir du stock »).')) return { passe: true };
    let sorti = 0, rendu = 0; const echecs = [];
    for (const o of ops) {
      const r = await PFAPI.saisir({ type: o.delta > 0 ? 'livraison' : 'retour', produitId: o.produitId, quantite: Math.abs(o.delta), clientId: d.contact_id, commandeId: d.commande_id || null, prix: o.l ? num(o.l.prix_unitaire) : 0, reference: d.numero, date: today(), note: 'Facture ' + d.numero + (o.delta < 0 ? ' : correction' : '') });
      if (r.error) { echecs.push(nom(o.produitId) + ' : ' + r.error.message); continue; }
      if (o.delta > 0) sorti += o.delta; else rendu += -o.delta;
      if (o.l) { o.l.quantite_recue = Math.round(num(o.l.quantite)); await sb.from('document_lignes').update({ quantite_recue: o.l.quantite_recue }).eq('id', o.l.id); }
    }
    return { sorti, rendu, echecs };
  }

  /* Avance disponible du contact AVANT ce document (ses ventes/achats et paiements, sans ceux de ce document) */
  function avanceHorsDoc(d, fac) {
    try {
      if (!window.PayAPI || !d.contact_id) return 0;
      const v = fac ? 'client' : 'fournisseur', x = PayAPI.soldes(v).find(s => String(s.id) === String(d.contact_id)); if (!x) return 0;
      if (!window.PartAPI || !PartAPI.ops({}).length) return 0;          // ventes pas encore chargées : prudence, pas de déduction
      const num_ = String(d.numero || ''), rep = v === 'client' ? 'report_client' : 'report_fournisseur';
      const ops = x.ops.filter(o => !num_ || String(o.ref || '') !== num_).reduce((s, o) => s + Number(o.montant || 0), 0);
      const payes = x.pays.filter(p => p.sens !== rep && String(p.document_id) !== String(d.id)).reduce((s, p) => s + Number(p.montant || 0), 0);
      return Math.max(0, -r2(x.report + ops - payes));
    } catch (e) { return 0; }
  }
  /* Paiement « Cash » : l'encaissement (ou le règlement) du total est enregistré automatiquement et suit le montant de la facture */
  async function synchroniserCash() {
    const d = ed.doc; if ((d.type !== 'facture' && d.type !== 'bon_commande' && !isBon(d.type)) || d.paiement !== 'cash' || d.statut === 'annulee') return;
    const total = totaux(d, ed.lignes).ttc, liees = pays().filter(p => String(p.document_id) === String(d.id)), paye = r2(liees.reduce((s, p) => s + Number(p.montant), 0));
    const c = cById(d.contact_id), fac = encaisse(d);
    // L'AVANCE du client (ou chez le fournisseur) est utilisée d'abord : on n'encaisse que ce qui manque.
    // (sinon le paiement comptant compte deux fois l'argent déjà versé → « payé en plus » faux)
    const ttc = r2(Math.max(0, total - avanceHorsDoc(d, fac)));
    if (Math.abs(ttc - paye) < 0.005) return;
    if (paye > ttc) for (const p of liees) await sb.from('paiements').delete().eq('id', p.id);
    const du = paye > ttc ? ttc : r2(ttc - paye);
    if (du > 0) await sb.from('paiements').insert([{ date_paiement: d.date_doc || today(), sens: fac ? 'encaissement' : 'reglement', contact_id: d.contact_id, contact_nom: c ? lbl(c) : d.contact_nom, montant: du, mode: d.mode_paiement || 'especes', reference: d.numero, note: TYPES[d.type].l + ' ' + d.numero + ' : paiement comptant', document_id: d.id }]);
    if (window.PayAPI) await PayAPI.load();
  }

  /* Bon de livraison / réception : on annule les mouvements de stock déjà créés par ce bon, puis on recrée ceux des lignes actuelles */
  /* Bon de livraison : produits dont le stock ne suffit pas (message prêt à afficher, ou '') */
  function manqueStockBl(ancienNumero) {
    const d = ed.doc; if (d.type !== 'bon_livraison' || !window.PFAPI) return '';
    const ancienne = marqueBon(d.type, ancienNumero), besoin = {}, deja = {};
    ed.lignes.forEach(l => { if (l.produit_id && num(l.quantite) > 0) besoin[l.produit_id] = (besoin[l.produit_id] || 0) + Math.round(num(l.quantite)); });
    PFAPI.mouvements().filter(m => m.note === ancienne).forEach(m => { deja[m.produit_id] = (deja[m.produit_id] || 0) - (Number(m.quantite) || 0); });
    const nom = pid => { const p = PFAPI.produits().find(x => String(x.id) === String(pid)); return p ? p.nom : 'Produit'; };
    const manques = Object.keys(besoin).filter(pid => PFAPI.qty(pid) + (deja[pid] || 0) < besoin[pid]);
    return manques.length ? 'Stock insuffisant pour : ' + manques.map(pid => nom(pid) + ' (stock ' + nf(PFAPI.qty(pid) + (deja[pid] || 0), 0) + ', livré ' + nf(besoin[pid], 0) + ')').join(', ') + '.' : '';
  }
  async function synchroniserBon(ancienNumero) {
    const d = ed.doc, bl = d.type === 'bon_livraison', ancienne = marqueBon(d.type, ancienNumero), marque = marqueBon(d.type, d.numero), echecs = [];
    if (bl) {
      const besoin = {}; ed.lignes.forEach(l => { if (l.produit_id && num(l.quantite) > 0) besoin[l.produit_id] = (besoin[l.produit_id] || 0) + Math.round(num(l.quantite)); });
      const deja = {}; (window.PFAPI ? PFAPI.mouvements() : []).filter(m => m.note === ancienne).forEach(m => { deja[m.produit_id] = (deja[m.produit_id] || 0) - (Number(m.quantite) || 0); });
      const nom = pid => { const p = PFAPI.produits().find(x => String(x.id) === String(pid)); return p ? p.nom : 'Produit'; };
      const manques = Object.keys(besoin).filter(pid => PFAPI.qty(pid) + (deja[pid] || 0) < besoin[pid]);
      // (le stock insuffisant est demandé AVANT l'enregistrement, dans enregistrer() : un bon enregistré sort toujours du stock)
    }
    if (window.PFAPI && PFAPI.mouvements().some(m => m.note === ancienne)) { const r = await PFAPI.annulerPar(m => m.note === ancienne); if (r.error) echecs.push(r.error.message); }
    if (window.StockAPI && StockAPI.mouvements().some(m => m.note === ancienne)) { const r = await StockAPI.annulerPar(m => m.note === ancienne); if (r.error) echecs.push(r.error.message); }
    const c = cById(d.contact_id); let n = 0;
    for (const l of ed.lignes) {
      const q = num(l.quantite); if (!(q > 0) || (!l.produit_id && !l.article_id)) continue;
      let r = null;
      if (l.produit_id && window.PFAPI) r = await PFAPI.saisir({ type: bl ? 'livraison' : 'entree', produitId: l.produit_id, quantite: Math.round(q), clientId: bl ? d.contact_id : null, prix: bl ? num(l.prix_unitaire) : 0, prixAchat: bl ? 0 : num(l.prix_unitaire), reference: d.numero, date: d.date_doc || today(), note: marque });
      else if (l.article_id && window.StockAPI && !bl) {
        const a = StockAPI.byId(l.article_id); if (!a) { echecs.push(l.designation + ' : élément introuvable'); continue; }
        const base = StockAPI.toBase(a, q, l.unite); if (base == null) { echecs.push(l.designation + ' : unité « ' + l.unite + ' » incompatible'); continue; }
        const pu = prixMouvement(a, l.unite, num(l.prix_unitaire));
        r = await StockAPI.mouvement({ article_id: a.id, type: 'entree', quantite: base, prix_achat: pu, fournisseur: c ? lbl(c) : d.contact_nom, contact_id: d.contact_id, reference: d.numero, note: marque, date: d.date_doc || today() });
        if (r && !r.error && pu > 0 && Math.abs(pu - Number(a.prix_achat)) > 0.0001) await StockAPI.setPrix(a.id, pu);
      }
      if (!r) continue;
      if (r.error) { echecs.push(l.designation + ' : ' + r.error.message); continue; }
      n++; l.quantite_recue = q; if (l.id) await sb.from('document_lignes').update({ quantite_recue: r4(q) }).eq('id', l.id);
    }
    return { n, echecs };
  }

  async function enregistrer(silencieux) {
    lireEntete();
    const d = ed.doc;
    if (!d.contact_id && d.type !== 'bon_reception') { say('Choisissez le ' + TYPES[d.type].cible.toLowerCase() + '.'); return false; }
    if (!d.contact_id && d.type === 'bon_reception') d.contact_nom = 'Fabrication interne';
    const avant = d.id ? docById(d.id) : null, sig0 = avant ? sigBon(avant, lignesDe(avant.id)) : '';
    if (!d.numero) { say('Le numéro est obligatoire.'); return false; }
    if (DOCS.some(x => x.type === d.type && x.numero === d.numero && String(x.id) !== String(d.id))) { say('Ce numéro existe déjà.'); return false; }
    const ls = ed.lignes.filter(l => String(l.designation || '').trim() || l.produit_id || l.article_id || (!isBon(d.type) && num(l.quantite) > 0));
    if (!ls.length) { say('Ajoutez au moins une ligne.'); return false; }
    if (ls.some(l => !String(l.designation).trim())) { say('Chaque ligne doit avoir une désignation.'); return false; }
    // bon de livraison : il est TOUJOURS une vente (relevé du client, bénéfice, solde). Stock insuffisant → on demande AVANT d'enregistrer.
    if (d.type === 'bon_livraison' && (!avant || sigBon(d, ls) !== sig0)) {
      const sav = ed.lignes; ed.lignes = ls; const mq = manqueStockBl(avant ? avant.numero : d.numero); ed.lignes = sav;
      if (mq && !confirm(mq + '\n\nOK = enregistrer le bon et sortir du stock (il deviendra négatif : pensez à entrer la production).\nAnnuler = revenir au bon sans rien enregistrer.')) { say('Bon non enregistré : corrigez les quantités ou entrez d’abord la production.'); return false; }
    }
    const row = { type: d.type, numero: d.numero, date_doc: d.date_doc, echeance: d.echeance, paiement: d.paiement || 'terme', contact_id: d.contact_id, contact_nom: d.contact_nom, statut: d.statut, source_id: d.source_id, commande_id: d.commande_id, tva_taux: d.tva_taux, remise: r2(d.remise), notes: d.notes, ref_externe: d.ref_externe || '', mode_paiement: d.mode_paiement || 'especes' };
    let id = d.id;
    if (id) { const u = await sb.from('documents').update(row).eq('id', id); if (u.error) { say('Erreur : ' + u.error.message); return false; } }
    else { const i = await sb.from('documents').insert([row]).select(); if (i.error || !i.data || !i.data[0]) { say('Erreur : ' + ((i.error && i.error.message) || 'enregistrement impossible')); return false; } id = i.data[0].id; d.id = id; }
    for (const sid of ed.supprimes) await sb.from('document_lignes').delete().eq('id', sid);
    const infoSuppr = ed.supprInfo || []; ed.supprimes = []; ed.supprInfo = [];
    for (let k = 0; k < ls.length; k++) {
      const l = ls[k], lr = { document_id: id, produit_id: l.produit_id || null, article_id: l.article_id || null, ref: String(l.ref || '').trim(), designation: String(l.designation).trim(), unite: l.unite || 'pcs', quantite: r4(num(l.quantite)), prix_unitaire: r4(num(l.prix_unitaire)), ordre: k };
      if (l.id) { const u = await sb.from('document_lignes').update(lr).eq('id', l.id); if (u.error) { say('Erreur ligne : ' + u.error.message); return false; } }
      else { lr.quantite_recue = r4(num(l.quantite_recue)); const i = await sb.from('document_lignes').insert([lr]).select(); if (i.error || !i.data) { say('Erreur ligne : ' + ((i.error && i.error.message) || '')); return false; } l.id = i.data[0].id; }
    }
    ed.lignes = ls;
    if (d.type === 'bon_livraison' && window.PFAPI) {          // produit sans prix de vente dans sa fiche : on garde le prix tapé
      for (const l of ls) { const p = l.produit_id && PFAPI.produits().find(x => String(x.id) === String(l.produit_id)); if (p && !(Number(p.prix_vente) > 0) && num(l.prix_unitaire) > 0) { const u = await sb.from('produits').update({ prix_vente: r2(num(l.prix_unitaire)) }).eq('id', p.id); if (!u.error) p.prix_vente = r2(num(l.prix_unitaire)); } }
    }
    const sb0 = isBon(d.type) && (!avant || sigBon(d, ls) !== sig0) ? await synchroniserBon(avant ? avant.numero : d.numero) : null;
    const st = await synchroniserStock(infoSuppr);
    await synchroniserCash();
    await load(true); ed = { doc: Object.assign({}, docById(id)), lignes: lignesDe(id).map(x => Object.assign({}, x)), supprimes: [] };
    if (!silencieux && sb0) say(TYPES[d.type].l + ' enregistré : ' + d.numero + (sb0.n ? ' · stock mis à jour (' + sb0.n + ' ligne(s))' : sb0.passe ? '' : ' · ⚠ stock non modifié : aucun produit du stock choisi dans les lignes') + (sb0.echecs.length ? ' · ⚠ ' + sb0.echecs.join(' ; ') : '') + (sb0.passe ? ' · stock non modifié' : ''));
    else if (!silencieux) say(TYPES[d.type].l + ' enregistré' + (d.type === 'facture' ? 'e' : '') + ' : ' + d.numero + (st && (st.sorti || st.rendu) ? ' · stock : ' + (st.sorti ? '−' + st.sorti + ' pcs sorties' : '') + (st.sorti && st.rendu ? ', ' : '') + (st.rendu ? '+' + st.rendu + ' pcs remises' : '') : '') + (st && st.echecs && st.echecs.length ? ' · ⚠ ' + st.echecs.join(' ; ') : '') + (st && st.passe ? ' · stock non modifié' : ''));
    render(); return true;
  }

  function ouvrir(id) {
    const d = docById(id); if (!d) return;
    ed = { doc: Object.assign({}, d), lignes: lignesDe(id).map(x => Object.assign({}, x)), supprimes: [] }; payForm = null; recForm = null; render(); window.scrollTo(0, 0);
  }

  /* ---------- Lignes : saisie ---------- */
  function majTotaux() { lireEntete(); const t = totaux(ed.doc, ed.lignes), e = $('#cm-tot'); if (e) e.innerHTML = totHtml(t, ed.doc); const g = $('#cm-mgt'); if (g) g.innerHTML = mgtHtml(); }
  function onInput(e) {
    const el = e.target, tr = el.closest('tr[data-i]');
    if (!ed) return;
    if (el.id === 'cm-remise' || el.id === 'cm-tva') { majTotaux(); return; }
    if (!tr) return;
    const l = ed.lignes[Number(tr.dataset.i)], f = el.dataset.f; if (!l || !f) return;
    if (f === 'code') { l.ref = el.value; return; }
    if (f === 'ref') {
      const doc = ed.doc;
      if (doc.type === 'bon_reception') {
        const v = el.value || '', id = v.slice(2);
        l.produit_id = v.startsWith('p:') ? id : null; l.article_id = v.startsWith('a:') ? id : null;
        const p = l.produit_id && window.PFAPI ? PFAPI.produits().find(x => String(x.id) === String(id)) : null, a = l.article_id && window.StockAPI ? StockAPI.byId(id) : null;
        if (p) { l.designation = p.nom; l.unite = 'pcs'; l.prix_unitaire = Math.round((Number(PFAPI.coutProduit(p)) || 0) * 100) / 100; }
        if (a) { const cd = StockAPI.aCond(a); l.designation = a.nom; l.unite = cd ? a.cond_nom : a.unite; l.prix_unitaire = Number(a.prix_achat) || 0; }
        if (p || a) { tr.querySelector('[data-f=des]').value = l.designation; tr.querySelector('[data-f=uni]').value = l.unite; tr.querySelector('[data-f=pu]').value = l.prix_unitaire || ''; }
      } else if (doc.type === 'bon_commande') {
        l.article_id = el.value || null; const a = l.article_id && window.StockAPI ? StockAPI.byId(l.article_id) : null;
        if (a) { const c = StockAPI.aCond(a); l.designation = a.nom; l.unite = c ? a.cond_nom : a.unite; l.prix_unitaire = Number(a.prix_achat) || 0; tr.querySelector('[data-f=des]').value = l.designation; tr.querySelector('[data-f=uni]').value = l.unite; tr.querySelector('[data-f=pu]').value = l.prix_unitaire || ''; }
      } else {
        l.produit_id = el.value || null; const p = l.produit_id && window.PFAPI ? PFAPI.produits().find(x => String(x.id) === String(l.produit_id)) : null;
        if (p) { lireEntete(); const pp = prixPropose(p, ed.doc.contact_id, ed.doc.id); l.designation = p.nom; l.prix_unitaire = pp.prix; const ip = tr.querySelector('[data-f=pu]'); tr.querySelector('[data-f=des]').value = l.designation; ip.value = l.prix_unitaire || ''; ip.title = pp.src; ip.classList.toggle('bp-sansprix', !pp.prix); ip.placeholder = pp.prix ? '' : 'Prix ?'; }
      }
    } else if (f === 'des') l.designation = el.value;
    else if (f === 'uni') l.unite = el.value;
    else if (f === 'qte') l.quantite = Math.max(0, num(el.value));
    else if (f === 'pu') { l.prix_unitaire = Math.max(0, num(el.value)); el.classList.toggle('bp-sansprix', !l.prix_unitaire && !!(l.produit_id || l.article_id)); }
    tr.querySelector('.cm-mt').textContent = money(r2(num(l.quantite) * num(l.prix_unitaire)));
    const ct = tr.querySelector('.cm-ct'), mg = tr.querySelector('.cm-mg'), mgt = $('#cm-mgt');
    if (ct) ct.innerHTML = ct.tagName === 'SMALL' ? (coutLigne(l) != null ? 'coût ' + money(coutLigne(l)) : '') : (coutLigne(l) != null ? money(coutLigne(l)) : '<small>—</small>');
    if (mg) mg.innerHTML = margeTxt(l);
    if (mgt) mgt.innerHTML = mgtHtml();
    majStocks(); majTotaux();
  }

  /* ---------- Création depuis une commande, des livraisons, un devis ---------- */
  async function facturerCommande(cmdId) {
    if (typeof show === 'function') show('commerce');
    await load(true);
    const r = await sb.from('commandes').select('*, productions(modele_nom, produit_id)').eq('id', cmdId).single();
    if (r.error || !r.data) { say('Commande introuvable.'); return; }
    const c = r.data, existante = DOCS.find(d => (d.type === 'facture' || d.type === 'bon_livraison') && String(d.commande_id) === String(cmdId) && d.statut !== 'annulee');
    if (existante && !confirm('Un bon de livraison existe déjà pour cette commande (' + existante.numero + ').\nEn créer une autre ?')) { ouvrir(existante.id); return; }
    const nom = (c.productions && c.productions.modele_nom) || 'Produit';
    const pf = window.PFAPI ? PFAPI.produits() : [];
    const prod = (c.productions && c.productions.produit_id && pf.find(p => String(p.id) === String(c.productions.produit_id))) || pf.find(p => norm(p.nom) === norm(nom)) || null;
    const ct = c.contact_id ? cById(c.contact_id) : null;
    tab = 'bon_livraison'; nouveauDoc('bon_livraison', { commande_id: cmdId, contact_id: ct ? ct.id : null, contact_nom: ct ? lbl(ct) : '', notes: 'Commande ' + (c.commande_numero || '') });
    ed.lignes = [{ id: null, produit_id: prod ? prod.id : null, article_id: null, designation: nom, unite: 'pcs', quantite: Number(c.quantite_commandee) || 1, prix_unitaire: Number(c.prix_unitaire) || (prod ? Number(prod.prix_vente) : 0) || 0, quantite_recue: 0 }];
    render();
  }
  function depuisLivraisons() {
    const cl = $('#cm-lcl').value, a = $('#cm-ld1').value, b = $('#cm-ld2').value;
    if (!cl) { say('Choisissez le client.'); return; }
    const prods = new Map((window.PFAPI ? PFAPI.produits() : []).map(p => [String(p.id), p]));
    const g = new Map();
    (window.PFAPI ? PFAPI.mouvements() : []).forEach(m => {
      if ((m.type !== 'livraison' && m.type !== 'retour') || String(m.contact_id) !== String(cl)) return;
      const d = String(m.date_mvt || ''); if ((a && d < a) || (b && d > b)) return;
      const p = prods.get(String(m.produit_id)), n = -(Number(m.quantite) || 0), pv = m.prix_vente != null ? Number(m.prix_vente) : (p ? Number(p.prix_vente) || 0 : 0);
      const k = String(m.produit_id) + '|' + pv, x = g.get(k) || { produit_id: m.produit_id, designation: p ? p.nom : 'Produit', q: 0, pu: pv }; x.q += n; g.set(k, x);
    });
    const ls = [...g.values()].filter(x => x.q > 0);
    if (!ls.length) { say('Aucune livraison pour ce client sur cette période.'); return; }
    const c = cById(cl); fromLiv = false;
    nouveauDoc('facture', { contact_id: cl, contact_nom: c ? lbl(c) : '', notes: 'Livraisons du ' + fd(a) + ' au ' + fd(b) });
    ed.lignes = ls.map(x => ({ id: null, produit_id: x.produit_id, article_id: null, designation: x.designation, unite: 'pcs', quantite: x.q, prix_unitaire: x.pu, quantite_recue: x.q }));      // déjà livrées : pas de nouvelle sortie
    render();
  }
  async function bonEnFacture() {
    if (!(await enregistrer(true))) return;
    const d = ed.doc;
    const base = { contact_id: d.contact_id, contact_nom: d.contact_nom, tva_taux: d.tva_taux, remise: d.remise, paiement: d.paiement || 'terme', notes: 'Bon de livraison ' + d.numero + (d.notes ? ' — ' + d.notes : ''), source_id: d.id };
    // pièces déjà sorties du stock par le bon : la facture ne les sort pas une deuxième fois
    const lig = ed.lignes.map(l => Object.assign({}, l, { id: null, quantite_recue: l.produit_id ? num(l.quantite) : 0 }));
    const src = d.id; tab = 'facture'; nouveauDoc('facture', base); ed.lignes = lig; render();
    if (!(await enregistrer(true))) return;
    await sb.from('documents').update({ statut: 'facture' }).eq('id', src);
    for (const x of pays().filter(y => String(y.document_id) === String(src))) await sb.from('paiements').update({ document_id: ed.doc.id }).eq('id', x.id);      // les versements du bon passent sur la facture
    if (window.PayAPI) await PayAPI.load();
    await load(true); say('Facture ' + ed.doc.numero + ' créée à partir du bon de livraison (le stock n’est pas sorti une deuxième fois).'); render();
  }
  async function devisEnFacture() {
    if (!(await enregistrer(true))) return;
    const d = ed.doc;
    const base = { contact_id: d.contact_id, contact_nom: d.contact_nom, tva_taux: d.tva_taux, remise: d.remise, notes: d.notes, source_id: d.id };
    const lig = ed.lignes.map(l => Object.assign({}, l, { id: null }));
    const src = d.id; tab = 'facture'; nouveauDoc('facture', base); ed.lignes = lig; render();      // affiche la nouvelle facture avant de l'enregistrer
    if (!(await enregistrer(true))) return;
    await sb.from('documents').update({ statut: 'facture' }).eq('id', src);
    await load(true); say('Facture créée à partir du devis.'); render();
  }

  /* ---------- Sortie du stock (livraison au client depuis la facture) ---------- */
  async function livrerFacture() {
    if (!(await enregistrer(true))) return;
    const doc = ed.doc, ls = ed.lignes.filter(l => l.produit_id && num(l.quantite) > num(l.quantite_recue) + 0.0001);
    if (!ls.length) { say('Tout est déjà sorti du stock.'); return; }
    const manques = ls.filter(l => PFAPI.qty(l.produit_id) < num(l.quantite) - num(l.quantite_recue));
    const resume = ls.map(l => '• ' + l.designation + ' : ' + nf(num(l.quantite) - num(l.quantite_recue), 0) + ' pcs (stock ' + nf(PFAPI.qty(l.produit_id), 0) + ')').join('\n');
    if (!confirm('Sortir du stock et livrer à ' + doc.contact_nom + ' ?\n\n' + resume + (manques.length ? '\n\n⚠ Stock insuffisant pour : ' + manques.map(l => l.designation).join(', ') + '.\nLe stock deviendra négatif.' : ''))) return;
    const echecs = [];
    for (const l of ls) {
      const q = Math.round(num(l.quantite) - num(l.quantite_recue));
      const r = await PFAPI.saisir({ type: 'livraison', produitId: l.produit_id, quantite: q, clientId: doc.contact_id, commandeId: doc.commande_id || null, prix: num(l.prix_unitaire), reference: doc.numero, date: today(), note: 'Facture ' + doc.numero });
      if (r.error) { echecs.push(l.designation + ' : ' + r.error.message); continue; }
      await sb.from('document_lignes').update({ quantite_recue: r4(num(l.quantite_recue) + q) }).eq('id', l.id);
    }
    await load(true); ouvrir(doc.id);
    say(echecs.length ? 'Sortie partielle : ' + echecs.join(' ; ') : 'Stock mis à jour : pièces sorties et livraison enregistrée.');
  }

  /* ---------- Paiement et réception ---------- */
  async function payer() {
    lireEntete();
    const doc = ed.doc, m = num($('#cm-pm').value), fac = encaisse(doc);
    if (!(m > 0)) { say('Indiquez un montant supérieur à 0.'); return; }
    const reste = r2(totaux(doc, ed.lignes).ttc - payeDoc(doc));
    if (m > reste + 0.004 && !confirm('Ce montant dépasse le reste à ' + (fac ? 'encaisser' : 'payer') + ' (' + money(reste) + '). Continuer ?')) return;
    const c = cById(doc.contact_id);
    const r = await sb.from('paiements').insert([{ date_paiement: $('#cm-pd').value || today(), sens: fac ? 'encaissement' : 'reglement', contact_id: doc.contact_id, contact_nom: c ? lbl(c) : doc.contact_nom, montant: r2(m), mode: $('#cm-pmode').value, reference: $('#cm-pref').value.trim() || doc.numero, note: TYPES[doc.type].l + ' ' + doc.numero, document_id: doc.id }]);
    if (r.error) { say('Erreur : ' + r.error.message); return; }
    payForm = null; if (window.PayAPI) await PayAPI.load(); say((fac ? 'Encaissement' : 'Règlement') + ' enregistré : ' + money(m)); render();
  }
  function prixMouvement(a, unite, pu) { if (StockAPI.aCond(a)) { if (unite === a.cond_nom) return pu; if (unite === a.unite) return pu * StockAPI.condQte(a); } return pu; }
  async function receptionner() {
    const doc = ed.doc, date = $('#cm-rdate').value || today(), ref = $('#cm-rref').value.trim();
    const saisies = [...document.querySelectorAll('#cm-recform tr[data-lid]')].map(tr => ({ id: tr.dataset.lid, q: num(tr.querySelector('[data-rq]').value) })).filter(x => x.q > 0);
    if (!saisies.length) { say('Indiquez au moins une quantité reçue.'); return; }
    const c = cById(doc.contact_id), echecs = [];
    for (const s of saisies) {
      const l = LIGS.find(x => String(x.id) === String(s.id)), a = l && l.article_id ? StockAPI.byId(l.article_id) : null; if (!l || !a) continue;
      const base = StockAPI.toBase(a, s.q, l.unite); if (base == null) { echecs.push(l.designation + ' : unité « ' + l.unite + ' » incompatible'); continue; }
      const pu = prixMouvement(a, l.unite, num(l.prix_unitaire));
      const r = await StockAPI.mouvement({ article_id: a.id, type: 'entree', quantite: base, prix_achat: pu, fournisseur: c ? lbl(c) : doc.contact_nom, contact_id: doc.contact_id, reference: ref || doc.numero, note: 'Réception ' + doc.numero, date });
      if (r.error) { echecs.push(l.designation + ' : ' + r.error.message); continue; }
      if (pu > 0 && Math.abs(pu - Number(a.prix_achat)) > 0.0001) await StockAPI.setPrix(a.id, pu);
      await sb.from('document_lignes').update({ quantite_recue: r4(num(l.quantite_recue) + s.q) }).eq('id', l.id);
    }
    await load(true);
    const d2 = docById(doc.id), e = etatBC(d2); await sb.from('documents').update({ statut: e.l === 'Reçu' ? 'recu' : e.l === 'Reçu partiellement' ? 'recu_partiel' : d2.statut }).eq('id', doc.id);
    recForm = null; await load(true); ouvrir(doc.id);
    say(echecs.length ? 'Réception partielle : ' + echecs.join(' ; ') : 'Réception enregistrée : le stock et la dette fournisseur sont à jour.');
  }

  /* ---------- PDF ---------- */
  const pdfT = s => String(s ?? '').replace(/œ/g, 'oe').replace(/Œ/g, 'OE').replace(/[  ]/g, ' ');
  /* ---------- PDF professionnel des bons (livraison, réception) et de la facture d'un bon ----------
     En-tête avec logo et coordonnées, cadre titre (n°, date), cadres client / détails, tableau à lignes alternées,
     total des pièces, totaux, montant en lettres, état du paiement, signatures, pied de page légal et pagination. */
  /* Ancien solde du client AVANT ce bon (ventes − versements − sans ce bon et sans ce qui est venu après) */
  function ancienSolde(d) {
    if (!d.contact_id || !window.PayAPI) return 0;
    const x = PayAPI.soldes('client').find(s => String(s.id) === String(d.contact_id)); if (!x) return 0;
    const jour = String(d.date_doc || '').slice(0, 10), cree = d.created_at || '';
    const avant = (dt, t) => { dt = String(dt || '').slice(0, 10); return dt < jour || (dt === jour && (!cree || !t || String(t) < String(cree))); };
    const ventes = x.ops.filter(o => String(o.ref || '') !== String(d.numero) && avant(o.date, o.t)).reduce((a, o) => a + o.montant, 0);
    const vers = x.pays.filter(p => p.sens === 'encaissement' && String(p.document_id || '') !== String(d.id || '-') && String(p.reference || '') !== String(d.numero) && avant(p.date_paiement, p.created_at)).reduce((a, p) => a + Number(p.montant), 0);
    const rep = x.pays.filter(p => p.sens === 'report_client' && avant(p.date_paiement, p.created_at)).reduce((a, p) => a + Number(p.montant), 0);
    return r2(rep + ventes - vers);
  }
  function pdfBon(asFacture) {
    if (!(window.jspdf && window.jspdf.jsPDF)) { say('Bibliothèque PDF non chargée.'); return; }
    lireEntete();
    const d = ed.doc, br = d.type === 'bon_reception', asF = !!asFacture && d.type === 'bon_livraison';
    const titre = asF ? 'FACTURE' : br ? 'BON DE RÉCEPTION' : 'BON DE LIVRAISON';
    const t = totaux(d, ed.lignes), c = cById(d.contact_id), lignes = ed.lignes.filter(l => String(l.designation).trim());
    const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' }), M = 14, W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
    const N = [17, 17, 17], ROSE = [217, 168, 178], GRIS = [110, 110, 110], FOND = [247, 243, 244];
    const T = s => pdfT(s).replace(/[  ]/g, ' ').replace(/\u2212/g, '-');
    const m2 = n => nf(n, 2).replace(/[  ]/g, ' ');
    // bandeau supérieur
    doc.setFillColor(...N); doc.rect(0, 0, W, 4, 'F'); doc.setFillColor(...ROSE); doc.rect(0, 4, W, 1.2, 'F');
    if (typeof LOGO_PDF !== 'undefined' && LOGO_PDF) doc.addImage(LOGO_PDF, 'PNG', M, 11, 24, 24);
    doc.setTextColor(...N); doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.text(T(ENT.nom || 'MARIA BAG'), M + 28, 17);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.3); doc.setTextColor(...GRIS);
    [ENT.forme, [ENT.adresse, ENT.ville].filter(Boolean).join(', '), [ENT.tel && 'Tél : ' + ENT.tel, ENT.email].filter(Boolean).join('   ·   ')].filter(Boolean).forEach((l, i) => doc.text(T(l), M + 28, 22.5 + i * 4.2));
    // cadre titre
    const bw = 74, bx = W - M - bw;
    doc.setFillColor(...N); doc.roundedRect(bx, 10, bw, 14, 2, 2, 'F');
    doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(titre.length > 16 ? 13 : 15); doc.text(T(titre), bx + bw / 2, 19, { align: 'center' });
    doc.setTextColor(...N); doc.setFontSize(10.5); doc.text(T('N° ' + d.numero), bx + bw / 2, 30, { align: 'center' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...GRIS); doc.text(T('Date : ' + fd(d.date_doc)), bx + bw / 2, 35, { align: 'center' });
    // cadres client / détails
    const y0 = 43, hb = 33, cw = (W - 2 * M - 6) / 2;
    const cadre = (x, lib) => { doc.setFillColor(...FOND); doc.setDrawColor(225); doc.roundedRect(x, y0, cw, hb, 2, 2, 'FD'); doc.setFillColor(...ROSE); doc.rect(x, y0 + 3, 1.3, hb - 6, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7.8); doc.setTextColor(...GRIS); doc.text(T(lib), x + 5, y0 + 6); };
    cadre(M, br ? 'FOURNISSEUR / PROVENANCE' : asF ? 'FACTURÉ À' : 'LIVRÉ À');
    doc.setTextColor(...N); doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
    const nom = c ? lbl(c) : (d.contact_nom || (br ? 'Fabrication interne' : ''));
    doc.text(doc.splitTextToSize(T(nom), cw - 9).slice(0, 2), M + 5, y0 + 12.5);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.8); doc.setTextColor(60);
    if (c) [c.poste, c.ville, c.tel && 'Tél : ' + c.tel, c.email].filter(Boolean).slice(0, 3).forEach((l, i) => doc.text(T(l), M + 5, y0 + (nom.length > 34 ? 23 : 19) + i * 4.4));
    const x2 = M + cw + 6; cadre(x2, 'DÉTAILS');
    const det = [['N° du document', d.numero], ['Date', fd(d.date_doc)], [br ? 'Facture fournisseur' : 'Réf. client', d.ref_externe || '—'],
      ['Paiement', ({ cash: 'Comptant', terme: 'À terme', versement: 'Par versements' })[d.paiement || 'terme'] + (d.paiement === 'cash' ? ' (' + ({ especes: 'espèces', cheque: 'chèque', virement: 'virement', autre: 'autre' })[d.mode_paiement || 'especes'] + ')' : '')]];
    det.forEach((r, i) => { const yy = y0 + 12 + i * 5.2; doc.setFontSize(8.6); doc.setTextColor(...GRIS); doc.text(T(r[0]), x2 + 5, yy); doc.setTextColor(...N); doc.setFont('helvetica', 'bold'); doc.text(T(r[1]), x2 + cw - 4, yy, { align: 'right' }); doc.setFont('helvetica', 'normal'); });
    // tableau
    const body = lignes.map((l, i) => [i + 1, l.ref || '', l.designation, nf(l.quantite, 2).replace(/[  ]/g, ' ') + ' ' + (br || l.unite !== 'pcs' ? l.unite : 'pcs'), m2(l.prix_unitaire), m2(r2(num(l.quantite) * num(l.prix_unitaire)))].map(T));
    doc.autoTable({ startY: y0 + hb + 6, margin: { left: M, right: M, bottom: 28 }, head: [['N°', 'Réf.', 'Désignation', 'Quantité', 'Prix unitaire', 'Montant (DA)'].map(T)], body, theme: 'plain',
      styles: { font: 'helvetica', fontSize: 9.3, cellPadding: { top: 3, bottom: 3, left: 2.5, right: 2.5 }, textColor: N, lineColor: [230, 226, 227], lineWidth: { bottom: 0.2 } },
      headStyles: { fillColor: N, textColor: 255, fontStyle: 'bold', fontSize: 8.8 }, alternateRowStyles: { fillColor: [250, 247, 248] },
      columnStyles: { 0: { cellWidth: 9, halign: 'center' }, 1: { cellWidth: 24 }, 3: { halign: 'right', cellWidth: 25 }, 4: { halign: 'right', cellWidth: 28 }, 5: { halign: 'right', cellWidth: 31, fontStyle: 'bold' } } });
    let y = doc.lastAutoTable.finalY + 5;
    if (y > H - 95) { doc.addPage(); y = 20; }
    // nombre de pièces + totaux
    const pcs = lignes.filter(l => (l.unite || 'pcs') === 'pcs').reduce((s, l) => s + num(l.quantite), 0);
    doc.setFontSize(9); doc.setTextColor(...GRIS); doc.text(T(lignes.length + ' ligne(s)' + (pcs ? ' · ' + nf(pcs, 0) + ' pièce(s) au total' : '')), M, y + 4);
    const tw = 76, tx = W - M - tw; let ty = y;
    const ligT = (a, b) => { doc.setFontSize(9.3); doc.setTextColor(70); doc.setFont('helvetica', 'normal'); doc.text(T(a), tx + 3, ty + 4); doc.setTextColor(...N); doc.text(T(b), tx + tw - 3, ty + 4, { align: 'right' }); ty += 6; };
    ligT('Sous-total', m2(t.sous) + ' DA'); if (t.remise) ligT('Remise', '− ' + m2(t.remise) + ' DA'); if (Number(d.tva_taux)) { ligT('Total HT', m2(t.ht) + ' DA'); ligT('TVA ' + nf(d.tva_taux, 2) + ' %', m2(t.tva) + ' DA'); }
    doc.setFillColor(...N); doc.roundedRect(tx, ty, tw, 10, 1.5, 1.5, 'F'); doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
    doc.text(T(Number(d.tva_taux) ? 'TOTAL TTC' : 'TOTAL'), tx + 3, ty + 6.6); doc.text(T(m2(t.ttc) + ' DA'), tx + tw - 3, ty + 6.6, { align: 'right' }); ty += 13;
    if (d.id) { const p = payeDoc(d); if (p > 0 || d.paiement !== 'cash') { const reste = Math.max(0, r2(t.ttc - p)); ligT(br ? 'Déjà réglé' : 'Déjà payé', m2(p) + ' DA'); doc.setFont('helvetica', 'bold'); ligT('Reste à payer', m2(reste) + ' DA'); } }
    // bon de livraison : situation du compte du client (ancien solde + ce bon = total dû)
    if (d.type === 'bon_livraison' && !asF) {
      const anc = ancienSolde(d), resteBon = r2(t.ttc - (d.id ? payeDoc(d) : 0)), total = r2(anc + resteBon);
      ty += 2; doc.setDrawColor(...ROSE); doc.setLineWidth(0.4); doc.setFillColor(...FOND); doc.roundedRect(tx, ty, tw, 27, 1.5, 1.5, 'FD');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7.8); doc.setTextColor(...GRIS); doc.text(T('COMPTE DU CLIENT'), tx + 3, ty + 4.6); ty += 5;
      ligT(anc < 0 ? 'Ancien solde (avance)' : 'Ancien solde', (anc < 0 ? '− ' : '') + m2(Math.abs(anc)) + ' DA');
      ligT('Ce bon (reste à payer)', m2(resteBon) + ' DA');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(...N); doc.text(T(total < 0 ? 'Avance du client' : 'Total dû'), tx + 3, ty + 4.6); doc.text(T(m2(Math.abs(total)) + ' DA'), tx + tw - 3, ty + 4.6, { align: 'right' }); ty += 8;
      doc.setFont('helvetica', 'normal'); doc.setLineWidth(0.2);
    }
    // montant en lettres
    const phrase = (asF ? 'Arrêtée la présente facture' : br ? 'Arrêté le présent bon de réception' : 'Arrêté le présent bon de livraison') + ' à la somme de : ' + montantLettres(t.ttc) + '.';
    const lw = tx - M - 6, lt = doc.splitTextToSize(T(phrase), lw - 8);
    doc.setFillColor(...FOND); doc.roundedRect(M, y + 8, lw, 6 + lt.length * 4.4, 1.5, 1.5, 'F'); doc.setFont('helvetica', 'italic'); doc.setFontSize(9); doc.setTextColor(50); doc.text(lt, M + 4, y + 13);
    if (d.notes) { doc.setFont('helvetica', 'normal'); doc.setFontSize(8.6); doc.setTextColor(...GRIS); doc.text(doc.splitTextToSize(T('Note : ' + d.notes), lw), M, y + 18 + lt.length * 4.4); }
    // signatures
    let ys = Math.max(ty, y + 26 + lt.length * 4.4) + 6; if (ys > H - 60) { doc.addPage(); ys = 20; }
    const sigs = asF ? ['Le client', 'Cachet et signature ' + (ENT.nom || 'MARIA BAG')] : br ? ['Remis par (fournisseur / atelier)', 'Contrôlé par', 'Réceptionné par (' + (ENT.nom || 'MARIA BAG') + ')'] : ['Préparé par', 'Livré par (chauffeur)', 'Reçu conforme par le client'];
    const sw = (W - 2 * M - (sigs.length - 1) * 5) / sigs.length;
    sigs.forEach((s, i) => { const sx = M + i * (sw + 5); doc.setDrawColor(200); doc.setLineWidth(0.25); doc.roundedRect(sx, ys, sw, 30, 1.5, 1.5);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...N); doc.text(T(s), sx + 3, ys + 5);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.3); doc.setTextColor(150); doc.text(T('Nom, date et signature' + (i === sigs.length - 1 && !br ? ' + cachet' : '')), sx + 3, ys + 27); });
    // pied de page légal + pagination, sur chaque page
    const legal = [[ENT.nif && 'NIF : ' + ENT.nif, ENT.rc && 'RC : ' + ENT.rc, ENT.nis && 'NIS : ' + ENT.nis, ENT.ai && 'AI : ' + ENT.ai].filter(Boolean).join('   ·   '), ENT.rib && 'RIB : ' + ENT.rib].filter(Boolean);
    const np = doc.internal.getNumberOfPages();
    for (let i = 1; i <= np; i++) {
      doc.setPage(i); doc.setDrawColor(...ROSE); doc.setLineWidth(0.5); doc.line(M, H - 17, W - M, H - 17);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.6); doc.setTextColor(...GRIS);
      legal.forEach((l, k) => doc.text(T(l), W / 2, H - 12.5 + k * 3.6, { align: 'center' }));
      doc.setFontSize(8); doc.text(T(ENT.pied || 'Merci pour votre confiance'), M, H - 5); doc.text(T('Page ' + i + ' / ' + np), W - M, H - 5, { align: 'right' });
    }
    doc.save((asF ? 'facture-' : br ? 'bon-de-reception-' : 'bon-de-livraison-') + String(d.numero).replace(/[^A-Za-z0-9-]/g, '') + '.pdf');
  }

  /* asFacture : le bon de livraison imprimé comme FACTURE (même numéro, mêmes lignes, paiement) */
  function pdf(asFacture) {
    if (!(window.jspdf && window.jspdf.jsPDF)) { say('Bibliothèque PDF non chargée.'); return; }
    lireEntete();
    const d = ed.doc, asF = !!asFacture && d.type === 'bon_livraison', T = asF ? Object.assign({}, TYPES[d.type], { l: 'Facture' }) : TYPES[d.type], t = totaux(d, ed.lignes), doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' }), M = 14, W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
    const c = cById(d.contact_id), fac = d.type === 'facture' || asF;
    if (typeof LOGO_PDF !== 'undefined' && LOGO_PDF) doc.addImage(LOGO_PDF, 'PNG', M, 9, 22, 22);
    doc.setTextColor(0); doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.text(pdfT(ENT.nom || 'MARIA BAG'), M + 26, 17);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(90);
    const info = [ENT.forme, [ENT.adresse, ENT.ville].filter(Boolean).join(', '), [ENT.tel && 'Tel : ' + ENT.tel, ENT.email].filter(Boolean).join('  -  '), [ENT.nif && 'NIF : ' + ENT.nif, ENT.rc && 'RC : ' + ENT.rc, ENT.nis && 'NIS : ' + ENT.nis, ENT.ai && 'AI : ' + ENT.ai].filter(Boolean).join('  -  ')].filter(Boolean);
    info.forEach((l, i) => doc.text(pdfT(l), M + 26, 22 + i * 4));
    doc.setTextColor(0); doc.setFont('helvetica', 'bold'); doc.setFontSize(17); doc.text(pdfT(T.l.toUpperCase()), W - M, 17, { align: 'right' });
    doc.setFontSize(11); doc.text(pdfT('N° ' + d.numero), W - M, 24, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.text(pdfT('Date : ' + fd(d.date_doc)), W - M, 30, { align: 'right' });
    if (fac || d.type === 'bon_commande' || isBon(d.type)) doc.text(pdfT('Paiement : ' + ({ cash: 'Cash', terme: 'A terme', versement: 'Versement' })[d.paiement || 'terme'] + (d.paiement === 'cash' && d.mode_paiement && d.mode_paiement !== 'especes' ? ' (' + ({ cheque: 'cheque', virement: 'virement', autre: 'autre' })[d.mode_paiement] + ')' : '')), W - M, d.echeance ? 40 : 35, { align: 'right' });
    if (d.echeance && !isBon(d.type)) doc.text(pdfT((d.type === 'devis' ? 'Valable jusqu\'au : ' : fac ? 'Echeance : ' : 'Livraison prevue : ') + fd(d.echeance)), W - M, 35, { align: 'right' });
    doc.setDrawColor(0); doc.setLineWidth(0.6); doc.line(M, 44, W - M, 44);
    const bonP = isBon(d.type), brP = d.type === 'bon_reception';
    doc.setFontSize(8.5); doc.setTextColor(90); doc.text(pdfT(asF ? 'FACTURE A / CLIENT' : d.type === 'bon_livraison' ? 'LIVRE A / CLIENT' : brP ? 'FOURNISSEUR / PROVENANCE' : T.cible === 'Client' ? 'FACTURE A / CLIENT' : 'FOURNISSEUR'), M, 50);
    doc.setTextColor(0); doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text(pdfT(c ? lbl(c) : d.contact_nom), M, 56);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); if (c) doc.text(pdfT([c.ville, c.tel].filter(Boolean).join('  -  ')), M, 61);
    const lignesP = ed.lignes.filter(l => String(l.designation).trim());
    const body = bonP ? lignesP.map((l, i) => [i + 1, l.ref || '', l.designation, nf(l.quantite, 2) + (brP || l.unite !== 'pcs' ? ' ' + l.unite : ' pcs'), nf(l.prix_unitaire, 2), nf(r2(num(l.quantite) * num(l.prix_unitaire)), 2)].map(pdfT))
      : lignesP.map((l, i) => [i + 1, l.designation, nf(l.quantite, 2) + (d.type === 'bon_commande' ? ' ' + l.unite : ''), nf(l.prix_unitaire, 2), nf(r2(num(l.quantite) * num(l.prix_unitaire)), 2)].map(pdfT));
    doc.autoTable({ startY: d.ref_externe ? 70 : 67, margin: { left: M, right: M, bottom: 30 }, head: [(bonP ? ['N°', 'Ref.', 'Designation', 'Quantite', 'Prix unitaire (DA)', 'Montant (DA)'] : ['N°', 'Designation', 'Quantite', 'Prix unitaire (DA)', 'Montant (DA)']).map(pdfT)], body, theme: 'grid',
      styles: { font: 'helvetica', fontSize: 9.5, cellPadding: 2.6, textColor: 0, lineColor: 120, lineWidth: 0.15 }, headStyles: { fillColor: [0, 0, 0], textColor: 255 },
      columnStyles: bonP ? { 0: { cellWidth: 10 }, 1: { cellWidth: 24 }, 3: { halign: 'right', cellWidth: 26 }, 4: { halign: 'right', cellWidth: 32 }, 5: { halign: 'right', cellWidth: 32 } }
        : { 0: { cellWidth: 10 }, 2: { halign: 'right', cellWidth: 28 }, 3: { halign: 'right', cellWidth: 36 }, 4: { halign: 'right', cellWidth: 34 } } });
    let y = doc.lastAutoTable.finalY + 6; if (y > H - 70) { doc.addPage(); y = 18; }
    const ligne = (l, v, bold) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(bold ? 11 : 9.5); doc.text(pdfT(l), W - M - 62, y); doc.text(pdfT(v), W - M, y, { align: 'right' }); y += bold ? 7 : 5.5; };
    ligne('Sous-total', nf(t.sous, 2) + ' DA'); if (t.remise) ligne('Remise', '- ' + nf(t.remise, 2) + ' DA'); ligne('Total HT', nf(t.ht, 2) + ' DA'); if (Number(d.tva_taux)) ligne('TVA ' + nf(d.tva_taux, 2) + ' %', nf(t.tva, 2) + ' DA');
    doc.setDrawColor(0); doc.line(W - M - 64, y - 3.5, W - M, y - 3.5); ligne('TOTAL TTC', nf(t.ttc, 2) + ' DA', true);
    if (d.ref_externe) { doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.text(pdfT((d.type === 'bon_reception' ? 'Facture fournisseur : ' : 'Ref. client : ') + d.ref_externe), M, 65.5); }
    if ((fac || isBon(d.type)) && d.id) { const p = payeDoc(d); if (p > 0) { ligne('Deja regle', nf(p, 2) + ' DA'); ligne('Reste a payer', nf(Math.max(0, r2(t.ttc - p)), 2) + ' DA', true); } }
    y += 3; doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
    const phrase = (fac ? 'Arretee la presente facture a la somme de : ' : d.type === 'devis' ? 'Arrete le present devis a la somme de : ' : d.type === 'bon_livraison' ? 'Arrete le present bon de livraison a la somme de : ' : brP ? 'Arrete le present bon de reception a la somme de : ' : 'Arrete le present bon de commande a la somme de : ') + montantLettres(t.ttc) + '.';
    doc.text(doc.splitTextToSize(pdfT(phrase), W - 2 * M), M, y); y += 12;
    if (d.notes) { doc.setFontSize(9); doc.setTextColor(90); doc.text(doc.splitTextToSize(pdfT('Note : ' + d.notes), W - 2 * M), M, y); y += 10; doc.setTextColor(0); }
    if (ENT.rib && fac) { doc.setFontSize(9); doc.text(pdfT('Reglement par virement : ' + ENT.rib), M, y); y += 6; }
    if (bonP && !asF) {     // cadres de signature
      if (y > H - 50) { doc.addPage(); y = 20; }
      const bw = (W - 2 * M - 10) / 2, gauche = brP ? 'Remis par (fournisseur / atelier)' : 'Livre par (MARIA BAG)', droite = brP ? 'Receptionne par (MARIA BAG)' : 'Recu conforme par le client (signature et cachet)';
      doc.setDrawColor(120); doc.setLineWidth(0.2); doc.rect(M, y + 2, bw, 28); doc.rect(M + bw + 10, y + 2, bw, 28);
      doc.setFontSize(8.5); doc.setTextColor(90); doc.text(pdfT(gauche), M + 3, y + 7); doc.text(pdfT(droite), M + bw + 13, y + 7); doc.setTextColor(0);
    }
    doc.setFontSize(8.5); doc.setTextColor(110); doc.text(pdfT(ENT.pied || 'Merci pour votre confiance'), W / 2, H - 8, { align: 'center' });
    doc.save((asF ? 'facture' : norm(T.l).replace(/ /g, '-')) + '-' + String(d.numero).replace(/[^A-Za-z0-9-]/g, '') + '.pdf');
  }

  /* ---------- Événements ---------- */
  document.addEventListener('click', async e => {
    const root = $('#cm-root'); if (!root || !root.contains(e.target)) return;
    const t = e.target;
    const tb = t.closest('#cm-tabs [data-t]'); if (tb) { tab = tb.dataset.t; filtre = ''; fromLiv = false; if (tab === 'journal' && window.CommerceFin) CommerceFin.invalider(); render(); return; }
    if (t.closest('#cm-new')) { nouveauDoc(tab); payForm = recForm = null; render(); return; }
    if (t.closest('#cm-liv')) { fromLiv = true; render(); return; }
    if (t.closest('#cm-livno')) { fromLiv = false; render(); return; }
    const op = t.closest('tr[data-open]'); if (op) { ouvrir(op.dataset.open); return; }
    if (t.closest('#cm-plein')) { try { localStorage.setItem('mariabag_bon_plein', pleinEcran() ? '0' : '1'); } catch (x) {} lireEntete(); render(); return; }
    if (t.closest('#cm-back')) { ed = null; payForm = recForm = null; await load(true); return; }
    if (t.closest('#cm-save')) { await enregistrer(); return; }
    if (t.closest('#cm-addl')) { if (isBon(ed.doc.type)) ajouterLigne(); else { lireEntete(); ed.lignes.push(ligneVide()); render(); } return; }
    const rm = t.closest('[data-rm]'); if (rm) { lireEntete(); const l = ed.lignes[Number(rm.dataset.rm)]; if (l && l.id) { if (ed.doc.type === 'bon_commande' && num(l.quantite_recue) > 0) { say('Cette ligne a déjà été reçue : impossible de la supprimer.'); return; } ed.supprimes.push(l.id); if (ed.doc.type === 'facture' && l.produit_id && num(l.quantite_recue) > 0) (ed.supprInfo = ed.supprInfo || []).push({ produit_id: l.produit_id, q: num(l.quantite_recue) }); } ed.lignes.splice(Number(rm.dataset.rm), 1); render(); return; }
    const pdl = t.closest('[data-pdel]'); if (pdl) { if (confirm('Supprimer ce paiement ?')) { const r = await sb.from('paiements').delete().eq('id', pdl.dataset.pdel); if (r.error) say('Erreur : ' + r.error.message); if (window.PayAPI) await PayAPI.load(); render(); } return; }
    if (t.closest('#cm-pdf')) { if (ed && isBon(ed.doc.type)) pdfBon(); else pdf(); return; }
    if (t.closest('#cm-pdffac')) { pdfBon(true); return; }
    if (t.closest('#cm-livrer')) { await livrerFacture(); return; }
    if (t.closest('#cm-tofac')) { await devisEnFacture(); return; }
    if (t.closest('#cm-blfac')) { await bonEnFacture(); return; }
    if (t.closest('#cm-pay')) { lireEntete(); payForm = true; render(); return; }
    if (t.closest('#cm-pno')) { payForm = null; render(); return; }
    if (t.closest('#cm-rec')) { if (!(await enregistrer(true))) return; recForm = true; render(); const f = $('#cm-recform'); if (f) f.scrollIntoView({ behavior: 'smooth' }); return; }
    if (t.closest('#cm-rno')) { recForm = null; render(); return; }
    if (t.closest('#cm-annul')) {
      const p = payeDoc(ed.doc);
      const d0 = ed.doc, mf0 = window.PFAPI ? PFAPI.mouvements().filter(m => m.reference === d0.numero && String(m.note || '').startsWith('Facture ' + d0.numero)) : [];
      if (!confirm('Annuler la facture ' + ed.doc.numero + ' ?' + (mf0.length ? '\n\nLes pièces sorties par cette facture reviennent en stock (livraisons annulées).' : '') + (p > 0 ? '\n\nLes paiements rattachés (' + money(p) + ') seront aussi supprimés : le solde du client est recalculé.' : ''))) return;
      if (p > 0) { for (const x of pays().filter(y => String(y.document_id) === String(d0.id))) await sb.from('paiements').delete().eq('id', x.id); if (window.PayAPI) await PayAPI.load(); }
      if (mf0.length) {
        const net = {}; mf0.forEach(m => { net[m.produit_id] = (net[m.produit_id] || 0) - (Number(m.quantite) || 0); });
        const r = await PFAPI.annulerPar(m => m.reference === d0.numero && String(m.note || '').startsWith('Facture ' + d0.numero)); if (r.error) { say('Erreur stock : ' + r.error.message); return; }
        for (const l of lignesDe(d0.id)) { const k = String(l.produit_id); if (l.produit_id && net[k] > 0) { const dec = Math.min(num(l.quantite_recue), net[k]); net[k] -= dec; await sb.from('document_lignes').update({ quantite_recue: r4(num(l.quantite_recue) - dec) }).eq('id', l.id); } }
      }
      const u = await sb.from('documents').update({ statut: 'annulee' }).eq('id', ed.doc.id); if (u.error) { say('Erreur : ' + u.error.message); return; }
      await load(true); ouvrir(ed.doc.id); return;
    }
    if (t.closest('#cm-del')) {
      const d = ed.doc, lp = d.type !== 'devis' ? pays().filter(x => String(x.document_id) === String(d.id)) : [], p = payeDoc(d);
      const mf = d.type === 'facture' && window.PFAPI ? PFAPI.mouvements().filter(m => m.reference === d.numero && String(m.note || '').startsWith('Facture ' + d.numero)) : [];
      const mk = isBon(d.type) ? marqueBon(d.type, d.numero) : null;
      const mb = mk ? [...(window.PFAPI ? PFAPI.mouvements().filter(m => m.note === mk) : []), ...(window.StockAPI ? StockAPI.mouvements().filter(m => m.note === mk) : [])] : [];
      const mr = d.type === 'bon_commande' && window.StockAPI ? StockAPI.mouvements().filter(m => m.note === 'Réception ' + d.numero) : [];
      const net = mf.reduce((s, m) => s - (Number(m.quantite) || 0), 0);
      const lg = lignesDe(d.id), detail = '\n\n' + [fd(d.date_doc), nomDoc(d)].filter(Boolean).join(' · ') + '\n' + lg.slice(0, 6).map(l => '• ' + l.designation + ' : ' + nf(num(l.quantite), 2) + ' × ' + money(l.prix_unitaire)).join('\n') + (lg.length > 6 ? '\n… et ' + (lg.length - 6) + ' autre(s) ligne(s)' : '') + '\nTotal : ' + money(totaux(d, lg).ttc);
      if (!confirm('Supprimer définitivement ' + TYPES[d.type].l.toLowerCase() + ' ' + d.numero + ' ?' + detail + (mf.length ? '\n\nLe stock revient comme avant : ' + nf(net, 0) + ' pièce(s) remises en stock et livraison(s) annulée(s).' : '') + (mr.length ? '\n\nLes ' + mr.length + ' réception(s) en stock seront annulées : le stock revient comme avant.' : '') + (mb.length ? '\n\nLes ' + mb.length + ' mouvement(s) de stock de ce bon seront annulés : le stock revient comme avant.' : '') + (lp.length ? '\n\nLes ' + lp.length + ' paiement(s) rattaché(s) (' + money(p) + ') seront aussi supprimés : le solde du contact est recalculé.' : ''))) return;
      for (const x of lp) { const r = await sb.from('paiements').delete().eq('id', x.id); if (r.error) { say('Erreur paiement : ' + r.error.message); return; } }
      if (lp.length && window.PayAPI) await PayAPI.load();
      if (mf.length) { const r = await PFAPI.annulerPar(m => m.reference === d.numero && String(m.note || '').startsWith('Facture ' + d.numero)); if (r.error) { say('Erreur stock : ' + r.error.message); return; } }
      if (mr.length) { const r = await StockAPI.annulerPar(m => m.note === 'Réception ' + d.numero); if (r.error) { say('Erreur stock : ' + r.error.message); return; } }
      if (mb.length) { if (window.PFAPI) { const r = await PFAPI.annulerPar(m => m.note === mk); if (r.error) { say('Erreur stock : ' + r.error.message); return; } } if (window.StockAPI) { const r = await StockAPI.annulerPar(m => m.note === mk); if (r.error) { say('Erreur stock : ' + r.error.message); return; } } }
      const x = await sb.from('documents').delete().eq('id', d.id); if (x.error) { say('Erreur : ' + x.error.message); return; }
      ed = null; await load(true); say(TYPES[d.type].l + ' supprimé' + (d.type === 'facture' ? 'e' : '') + (mf.length || mr.length || mb.length ? ' : stock remis comme avant.' : '.')); return;
    }
    if (t.closest('#cm-ent-save')) {
      const v = {}; root.querySelectorAll('[data-ent]').forEach(i => { v[i.dataset.ent] = i.value.trim(); }); v.tva_defaut = ENT.tva_defaut || 0;
      const r = ENTID ? await sb.from('parametres').update({ valeur: v }).eq('id', ENTID) : await sb.from('parametres').insert([{ cle: 'entreprise', valeur: v }]).select();
      if (r.error) { say('Erreur : ' + r.error.message); return; }
      say('Informations enregistrées.'); await load(true);
    }
  });
  document.addEventListener('submit', async e => {
    if (e.target.id === 'cm-livform') { e.preventDefault(); depuisLivraisons(); }
    else if (e.target.id === 'cm-payform') { e.preventDefault(); await payer(); }
    else if (e.target.id === 'cm-recform') { e.preventDefault(); await receptionner(); }
  });
  document.addEventListener('input', e => {
    const root = $('#cm-root'); if (!root || !root.contains(e.target)) return;
    if (e.target.id === 'cm-q') { filtre = e.target.value; const pos = e.target.selectionStart; render(); const q = $('#cm-q'); if (q) { q.focus(); q.setSelectionRange(pos, pos); } return; }
    if (ed) onInput(e);
  });
  document.addEventListener('change', e => {
    const root = $('#cm-root'); if (!root || !root.contains(e.target)) return;
    if (ed && e.target.closest && e.target.closest('tr[data-i]') && e.target.dataset.f === 'ref') onInput(e);
    // bon : produit choisi → on passe directement à la quantité
    if (ed && isBon(ed.doc.type) && e.target.dataset.f === 'ref' && e.target.value) { const q = e.target.closest('tr').querySelector('[data-f=qte]'); if (q) setTimeout(() => { q.focus(); q.select(); }, 30); }
    if (ed && (e.target.id === 'cm-tva')) majTotaux();
  });

  /* ---------- Bon : saisie au clavier (Entrée = case suivante, nouvelle ligne à la fin, Ctrl+S = enregistrer) ---------- */
  const focusLigne = (i, quoi) => setTimeout(() => {
    const tr = document.querySelector('#cm-lignes tr[data-i="' + i + '"]'); if (!tr) return;
    const el = quoi ? tr.querySelector(quoi) : (tr.querySelector('.ch-inp') || tr.querySelector('[data-f=ref]'));
    if (el) { el.focus(); if (el.select) try { el.select(); } catch (x) {} }
  }, 60);
  function ajouterLigne() { lireEntete(); ed.lignes.push(ligneVide()); render(); focusLigne(ed.lignes.length - 1); }
  document.addEventListener('keydown', e => {
    if (!ed || !isBon(ed.doc.type)) return;
    const root = $('#cm-root'); if (!root || !root.contains(e.target)) return;
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) { e.preventDefault(); const b = $('#cm-save'); if (b) b.click(); return; }
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    const tr = e.target.closest('#cm-lignes tr[data-i]'); if (!tr) return;
    if (e.target.classList.contains('ch-inp')) {          // case de recherche du produit : si la liste est fermée, Entrée = case suivante
      if (e.defaultPrevented) return;
      e.preventDefault(); const q = tr.querySelector('[data-f=qte]'); if (q) { q.focus(); q.select(); } return;
    }
    if (e.target.tagName !== 'INPUT') return;
    e.preventDefault();
    const champs = [...tr.querySelectorAll('input.bp-in')].filter(x => !x.disabled), k = champs.indexOf(e.target);
    // ordre rapide : quantité → prix → ligne suivante (réf. et désignation : Entrée va à la quantité)
    const q = tr.querySelector('[data-f=qte]'), pu = tr.querySelector('[data-f=pu]'), i = Number(tr.dataset.i);
    if (e.target === pu || k === champs.length - 1) {
      if (i === ed.lignes.length - 1) ajouterLigne(); else focusLigne(i + 1);
      return;
    }
    const suiv = e.target === q ? pu : (e.target.dataset.f === 'code' || e.target.dataset.f === 'des' || e.target.dataset.f === 'uni') ? (e.target.dataset.f === 'des' && tr.querySelector('[data-f=uni]') ? tr.querySelector('[data-f=uni]') : q) : champs[k + 1];
    if (suiv) { suiv.focus(); if (suiv.select) try { suiv.select(); } catch (x) {} }
  });
  ['mariabag:paiements', 'mariabag:stock', 'mariabag:pf'].forEach(ev => document.addEventListener(ev, () => { if (!ed && $('#v-commerce') && $('#v-commerce').classList.contains('on')) render(); }));
  document.addEventListener('mariabag:authenticated', () => load(true));

  /* Bon de réception : créer un produit fini ou un élément qui n'existe pas encore dans le stock,
     directement depuis la ligne (nom, type, réf, quantité, prix). Il est ajouté au Stock / aux Produits finis
     et la ligne est remplie ; la quantité entre en stock à l'enregistrement du bon, comme les autres lignes. */
  window.chCreer = window.chCreer || {};
  window.chCreer.br = (sel, nomTape) => new Promise(resolve => {
    const tr = sel.closest('tr[data-i]'), doc = ed && ed.doc;
    const cats = typeof STK_CATS !== 'undefined' ? STK_CATS : [{ k: 'Autre', unite: 'pcs' }];
    const bg = document.createElement('div'); bg.className = 'cm-nv-bg';
    bg.innerHTML = '<form class="cm-nv" autocomplete="off"><h3 style="margin:0 0 4px">Nouveau dans le stock</h3><p class="cm-nv-p">Il sera ajouté au stock avec ce bon de réception.</p>' +
      '<p class="cm-nv-p" style="color:var(--ink,#222);font-weight:600;margin-bottom:4px">C’est quoi ? *</p><div class="cm-nv-type"><label><input type="radio" name="nvt" value="p"> 👜 Produit fini<small>sac, cabas… que vous vendez (bon de livraison)</small></label><label><input type="radio" name="nvt" value="a"> 🧵 Élément<small>matière, fourniture pour fabriquer</small></label></div>' +
      '<div class="at-fields"><label style="grid-column:1/-1">Nom *<input id="nv-nom" required maxlength="120"></label>' +
      '<label>Réf.<input id="nv-ref" maxlength="40" placeholder="Facultatif"></label>' +
      '<label>Quantité reçue *<input id="nv-qte" type="number" min="0" step="any" inputmode="decimal" required value="1"></label>' +
      '<label class="nv-a">Catégorie<select id="nv-cat" data-nocherche="1">' + cats.map(c => '<option>' + esc(c.k) + '</option>').join('') + '</select></label>' +
      '<label class="nv-a">Unité<select id="nv-uni" data-nocherche="1">' + ['m', 'pcs', 'kg', 'bobine', 'rouleau', 'paquet', 'sachet', 'l'].map(u => '<option>' + u + '</option>').join('') + '</select></label>' +
      '<label>Prix unitaire d’achat (DA)<input id="nv-pu" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0"></label>' +
      '<label class="nv-p">Prix de vente (DA)<input id="nv-pv" type="number" min="0" step="0.01" inputmode="decimal" placeholder="Facultatif"></label></div>' +
      '<div id="nv-msg" class="cm-nv-p" style="color:#b00020"></div>' +
      '<div class="at-actions"><button class="btn p" type="submit">Ajouter au stock</button><button class="btn" type="button" id="nv-x">Annuler</button></div></form>';
    document.body.appendChild(bg);
    const $n = q => bg.querySelector(q), fermer = v => { bg.remove(); resolve(v); };
    $n('#nv-nom').value = nomTape || '';
    const majType = () => { const c = $n('input[name=nvt]:checked'), a = !!c && c.value === 'a'; bg.querySelectorAll('.nv-a').forEach(x => x.style.display = a ? '' : 'none'); $n('.nv-p').style.display = a ? 'none' : ''; };
    const majUni = () => { const c = cats.find(x => x.k === $n('#nv-cat').value); if (c && c.unite) $n('#nv-uni').value = c.unite; };
    bg.querySelectorAll('input[name=nvt]').forEach(r => r.addEventListener('change', majType)); $n('#nv-cat').addEventListener('change', majUni);
    $n('#nv-cat').value = cats.some(c => c.k === 'Autre') ? 'Autre' : cats[0].k; majUni(); majType();
    $n('#nv-x').onclick = () => fermer(null);
    bg.addEventListener('mousedown', e => { if (e.target === bg) fermer(null); });
    bg.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); fermer(null); } });
    setTimeout(() => { const n = $n('#nv-nom'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 30);
    $n('form').onsubmit = async e => {
      e.preventDefault();
      const typ = $n('input[name=nvt]:checked');
      if (!typ) { $n('#nv-msg').textContent = 'Choisissez : Produit fini (à vendre) ou Élément (matière).'; return; }
      const nom = $n('#nv-nom').value.trim().replace(/\s+/g, ' '), estA = typ.value === 'a';
      const qte = Math.max(0, num($n('#nv-qte').value)), pu = Math.max(0, num($n('#nv-pu').value)), ref = $n('#nv-ref').value.trim(), pv = Math.max(0, num($n('#nv-pv').value));
      if (!nom) { $n('#nv-msg').textContent = 'Indiquez le nom.'; return; }
      const btn = $n('button[type=submit]'); btn.disabled = true; $n('#nv-msg').textContent = '';
      try {
        let v;
        if (estA) {
          const ex = (window.StockAPI ? StockAPI.list() : []).find(x => norm(x.nom) === norm(nom));
          let id = ex && ex.id;
          if (!id) {
            const c = doc && doc.contact_id ? cById(doc.contact_id) : null;
            const r = await sb.from('stock_articles').insert([{ nom, categorie: $n('#nv-cat').value, unite: $n('#nv-uni').value, prix_achat: pu, contact_id: c ? c.id : null, fournisseur: c ? lbl(c) : '' }]).select();
            if (r.error) throw r.error; id = r.data[0].id;
            if (window.StockAPI) await StockAPI.load();
            document.dispatchEvent(new Event('mariabag:stock'));
          }
          v = { value: 'a:' + id, label: nom, groupe: 'optgroup[label^="Éléments"]' };
        } else {
          const ex = (window.PFAPI ? PFAPI.produits() : []).find(x => norm(x.nom) === norm(nom));
          let id = ex && ex.id;
          if (!id) {
            const r = await sb.from('produits').insert([Object.assign({ nom, prix_achat: pu }, pv ? { prix_vente: pv } : {})]).select();
            if (r.error) throw r.error; id = r.data[0].id;
          } else if (pv && Number(ex.prix_vente) !== pv) {        // produit déjà connu : le prix de vente saisi ici est repris
            const u = await sb.from('produits').update({ prix_vente: pv }).eq('id', id);
            if (u.error) throw u.error;
          }
          if (!ex || pv) {
            if (window.PFAPI) await PFAPI.load();
            document.dispatchEvent(new Event('mariabag:pf')); document.dispatchEvent(new Event('mariabag:produits'));
          }
          v = { value: 'p:' + id, label: nom, groupe: 'optgroup[label="Produits finis"]' };
        }
        // après le choix (désignation, unité, prix remplis) : on complète réf, quantité et prix saisis ici
        v.apres = () => {
          if (!tr) return;
          const put = (f, val) => { const x = tr.querySelector('[data-f=' + f + ']'); if (x) { x.value = val; x.dispatchEvent(new Event('input', { bubbles: true })); } };
          if (ref) put('code', ref);
          put('qte', String(qte));
          if (pu) put('pu', String(pu));
          const q = tr.querySelector('[data-f=qte]'); if (q) q.focus();
        };
        fermer(v);
      } catch (err) { btn.disabled = false; $n('#nv-msg').textContent = 'Erreur : ' + (err && err.message || err); }
    };
  });

  window.loadCommerce = load;
  window.cmRender = () => { if (!ed) render(); };
  window.CommerceAPI = { load, facturerCommande, montantLettres, totaux, etatFacture, docs: () => DOCS, lignesDe, sansStock };
})();
