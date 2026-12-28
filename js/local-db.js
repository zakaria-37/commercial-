/* ============================================================
   MARIA BAG — Base de données LOCALE (hors ligne) + synchronisation
   - Toutes les données sont enregistrées d'abord SUR L'ORDINATEUR
     (base IndexedDB du navigateur / de l'application installée).
   - L'application fonctionne sans internet : ajout, modification,
     suppression, calculs, PDF, Excel…
   - Dès que la connexion revient, les changements sont envoyés à
     Supabase, puis les données des autres appareils sont récupérées.
   - Les autres fichiers JS n'ont pas changé : ils utilisent toujours
     sb.from('table').select()/insert()/update()/delete()/upsert(),
     mais « sb » lit et écrit maintenant dans la base locale.
   - Si SUPABASE_URL est vide dans config.js : mode 100 % local.
   ============================================================ */
(function () {
  'use strict';

  var DB_NAME = 'mariabag_local';
  var DB_VERSION = 1;
  var SYNC_EVERY_MS = 60 * 1000;          // synchronisation automatique toutes les minutes
  var PAGE = 1000;

  // Ordre = parents d'abord (important pour envoyer les nouvelles lignes à Supabase)
  var TABLES = ['contacts', 'ateliers', 'employes', 'modeles', 'stock_articles', 'composants', 'productions', 'commandes',
                'acomptes', 'pointages', 'charges', 'produits', 'produit_lignes', 'stock_mouvements', 'charges_fixes', 'pf_mouvements', 'inventaires', 'inventaire_lignes', 'documents', 'document_lignes', 'paiements', 'parametres', 'remises_hs', 'paiements_ateliers', 'credits_employes', 'rendez_vous', 'notes_perso', 'zacksmart_messages', 'credits_tiers', 'caisse', 'bons_sortie', 'magasins', 'commandes_magasin', 'finitions_ateliers'];

  // Valeurs par défaut (les mêmes que dans les fichiers supabase/*.sql)
  var DEFAULTS = {
    contacts: { nom: '', prenom: '', poste: '', societe: '', type: 'Client', statut: 'En attente', tel: '', email: '', ville: '',
                source: '', produits: '', notes: '', hist: [], derniere: null, relance: null },
    ateliers: { adresse: '', tel: '', email: '', responsable: '', capacite_journaliere: 0, statut: 'Actif', notes: '' },
    productions: { prix_facon: 0, quantite_lancee: 0, statut: 'En cours', notes: '', date_reception_reelle: null, delai_jours: null, produit_id: null },
    commandes: { contact_id: null, commande_numero: null, quantite_commandee: 0, quantite_recue: 0, date_reception_prevue: null,
                 statut: 'En attente', notes: '', prix_unitaire: 0, cout_unitaire: 0 },
    employes: { prenom: '', poste: '', salaire_mensuel: 0, taux_horaire: 0, taux_heure_sup: 0, heure_fin_normale: '19:00', heure_debut_normale: '08:00', salaires_hist: [], notes: '' },
    acomptes: { montant: 0, note: '' },
    pointages: { heures: 0, heure_debut: null, heure_fin: null, absent: false },
    charges: { montant: 0, employe_id: null, employe_nom: '', note: '' },
    modeles: { description: '' },
    composants: { unite: 'pcs', quantite: 0, perte_pct: 0, note: '', ordre: 0, article_id: null, type: 'matiere', prix_unitaire: 0 },
    charges_fixes: { categorie: 'Autre charge fixe', montant: 0, jours: 'travailles', date_debut: null, date_fin: null, actif: true, note: '' },
    stock_articles: { unite: 'm', cond_nom: '', cond_qte: 0, prix_achat: 0, seuil_alerte: 0, fournisseur: '', contact_id: null, marque: 'MARIA BAG', couleur: '', note: '' },
    stock_mouvements: { date_mvt: null, type: 'entree', prix_achat: null, fournisseur: '', contact_id: null, reference: '', note: '', source: 'manuel' },
    bons_sortie: { numero: '', date_bon: null, modele_id: null, modele_nom: '', quantite: 0, atelier: '', chef: '', lignes: [], statut: 'a_preparer', cree_par: '', valide_par: '', valide_le: null, message: '', stock_sorti: false, note: '' },
    magasins: { responsable: '', adresse: '', note: '' },
    commandes_magasin: { numero: '', magasin_id: null, magasin_nom: '', date_cmd: null, lignes: [], statut: 'envoyee', cree_par: '', prepare_par: '', valide_le: null, message: '', note: '', stock_sorti: false },
    produits: { description: '', modele_id: null, mo_date: null, mo_salaires: 0, mo_charges: 0, mo_pieces: 0, prix_vente: 0, prix_achat: 0, seuil_pf: 0, marque: 'MARIA BAG', gabarits: null, par_carton: 0 },
    pf_mouvements: { date_mvt: null, type: 'entree', contact_id: null, client_nom: '', commande_id: null, production_id: null, prix_vente: null, prix_achat: null, reference: '', note: '' },
    paiements_ateliers: { atelier_id: null, atelier_nom: '', production_id: null, type: 'paiement', date_paiement: null, mode: 'especes', reference: '', note: '' },
    finitions_ateliers: { atelier_id: null, atelier_nom: '', date_envoi: null, modele_nom: '', produit_id: null, quantite: 0, prix_piece: 0, quantite_recue: 0, date_retour: null, reference: '', note: '' },
    paiements: { date_paiement: null, contact_id: null, contact_nom: '', mode: 'especes', reference: '', note: '', document_id: null },
    documents: { date_doc: null, echeance: null, paiement: 'terme', contact_id: null, contact_nom: '', statut: 'brouillon', source_id: null, commande_id: null, tva_taux: 0, remise: 0, notes: '', ref_externe: '', mode_paiement: 'especes' },
    document_lignes: { produit_id: null, article_id: null, ref: '', designation: '', unite: 'pcs', quantite: 0, prix_unitaire: 0, quantite_recue: 0, ordre: 0 },
    parametres: { valeur: {} },
    remises_hs: { date_op: null, type: 'remise', note: '' },
    credits_employes: { date_op: null, type: 'credit', note: '' },
    zacksmart_messages: { proprietaire: 'partage', role: 'user' },
    caisse: { date_op: null, type: 'entree', montant: 0, theorique: null, ecart: null, libelle: '' },
    credits_tiers: { date_op: null, nature: 'pret_donne', contact_id: null, personne: '', categorie: 'Autre', montant: 0, mode: 'especes', echeance: null, reference: '', note: '' },
    notes_perso: { titre: '', categorie: 'À ne pas oublier', couleur: 'jaune', rappel: null, epingle: false, fait: false },
    rendez_vous: { heure: null, type: 'Client', contact_id: null, contact_nom: '', tel: '', lieu: '', objet: '', statut: 'Prévu', resultat: '', relance: null },
    inventaires: { annee: 0, date_inventaire: null, statut: 'brouillon', debut_periode: null, ventes: 0, achats: 0, valeur_nette: 0, stock_applique: false, notes: '', cloture_le: null },
    inventaire_lignes: { ref_id: null, libelle: '', detail: '', unite: '', quantite_theorique: null, quantite: null, prix_unitaire: 0, cond_nom: '', cond_qte: 0, prix_vente: 0, montant: 0, note: '', ordre: 0 },
    produit_lignes: { categorie: 'Autre outil', designation: '', unite: 'pcs', quantite: 0, prix_unitaire: 0, perte_pct: 0, note: '', ordre: 0, article_id: null, sous_produit_id: null, gabarits: null }
  };

  // Contraintes « unique » (pour afficher la même erreur que Supabase)
  var UNIQUE = {
    ateliers: [['nom']], modeles: [['nom']], produits: [['nom']], stock_articles: [['categorie', 'nom']],
    pointages: [['employe_id', 'date_pointage']], commandes: [['commande_numero']], inventaires: [['nom']], documents: [['type', 'numero']], parametres: [['cle']]
  };
  // Clé utilisée pour envoyer une ligne à Supabase
  var CONFLICT = { pointages: 'employe_id,date_pointage' };

  // Suppressions en cascade (comme « on delete cascade / set null » dans Supabase)
  var CASCADE = [
    ['modeles', 'composants', 'modele_id', 'cascade'], ['modeles', 'produits', 'modele_id', 'null'],
    ['produits', 'produit_lignes', 'produit_id', 'cascade'], ['produits', 'produit_lignes', 'sous_produit_id', 'cascade'],
    ['stock_articles', 'stock_mouvements', 'article_id', 'cascade'], ['stock_articles', 'composants', 'article_id', 'null'],
    ['stock_articles', 'produit_lignes', 'article_id', 'null'],
    ['produits', 'pf_mouvements', 'produit_id', 'cascade'], ['produits', 'productions', 'produit_id', 'null'],
    ['contacts', 'pf_mouvements', 'contact_id', 'null'], ['contacts', 'credits_tiers', 'contact_id', 'null'], ['commandes', 'pf_mouvements', 'commande_id', 'null'], ['productions', 'pf_mouvements', 'production_id', 'null'],
    ['ateliers', 'productions', 'atelier_id', 'cascade'], ['productions', 'commandes', 'production_id', 'cascade'],
    ['contacts', 'commandes', 'contact_id', 'null'],
    ['contacts', 'stock_articles', 'contact_id', 'null'], ['contacts', 'stock_mouvements', 'contact_id', 'null'],
    ['employes', 'pointages', 'employe_id', 'cascade'], ['employes', 'acomptes', 'employe_id', 'cascade'],
    ['employes', 'charges', 'employe_id', 'null'],
    ['inventaires', 'inventaire_lignes', 'inventaire_id', 'cascade'],
    ['contacts', 'paiements', 'contact_id', 'null'], ['ateliers', 'paiements_ateliers', 'atelier_id', 'null'], ['ateliers', 'finitions_ateliers', 'atelier_id', 'null'], ['produits', 'finitions_ateliers', 'produit_id', 'null'], ['productions', 'paiements_ateliers', 'production_id', 'null'],
    ['employes', 'remises_hs', 'employe_id', 'cascade'], ['employes', 'credits_employes', 'employe_id', 'cascade'], ['contacts', 'rendez_vous', 'contact_id', 'null'], ['documents', 'document_lignes', 'document_id', 'cascade'], ['contacts', 'documents', 'contact_id', 'null'], ['commandes', 'documents', 'commande_id', 'null'],
    ['produits', 'document_lignes', 'produit_id', 'null'], ['stock_articles', 'document_lignes', 'article_id', 'null'], ['documents', 'paiements', 'document_id', 'null']
  ];

  /* ---------- État ---------- */
  var MEM = {};                 // { table: Map(id -> ligne) }
  var OUTBOX = [];              // changements à envoyer : { op: 'upsert'|'delete', t, id }
  var REJECTED = [];            // changements refusés par Supabase (affichés dans l'indicateur)
  var ENVOI = [];               // changements en cours d'envoi (à ne pas confondre avec une modification faite pendant l'envoi)
  var META = { lastPull: 0, lastPush: 0 };
  var idb = null, remote = null, flushing = false, pulling = false, lastError = '';      // lastError : dernier problème d'envoi
  var recu = '', recuGrave = false;          // dernier problème de réception (effacé dès qu'une réception réussit)
  TABLES.forEach(function (t) { MEM[t] = new Map(); });
  function mem(t) { return MEM[t] || (MEM[t] = new Map()); }

  /* ---------- Outils ---------- */
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function now() { return new Date().toISOString(); }
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = new Uint8Array(16); crypto.getRandomValues(b);
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = Array.from(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }
  function isNetworkError(e) {
    var m = (e && (e.message || e.details)) || String(e || '');
    return !navigator.onLine || /fetch|network|load failed|timeout|ECONN|abort/i.test(m);
  }
  function isMissingTable(e) {
    var m = (e && e.message) || '';
    return /^(42P01|42703|PGRST204|PGRST205)$/.test((e && e.code) || '') || /schema cache|does not exist|Could not find the/i.test(m);
  }
  // Panne passagère du serveur (surcharge, maintenance, session à renouveler) : on garde le changement et on réessaie plus tard
  function isTransient(r) {
    var c = (r.error && r.error.code) || '', st = Number(r.status) || 0;
    if (/^(08|53|57|40)/.test(c) || /^PGRST(00|3)/.test(c) || /jwt/i.test((r.error && r.error.message) || '')) return true;
    if (/^[0-9A-Z]{5}$/.test(c)) return false;                                  // vrai refus de la base
    return st === 401 || st === 408 || st === 429 || st >= 500;
  }
  // Compare deux lignes sur le fond (pas le format) : 19:00 = 19:00:00, 5 = "5.00", dates de mise à jour ignorées
  function norm(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'string') {
      if (/^\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(v)) return v.slice(0, 5);
      if (/^\d{4}-\d\d-\d\dT/.test(v)) { var d = Date.parse(v); return isNaN(d) ? v : Math.floor(d / 1000); }
      if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
      return v;
    }
    if (typeof v === 'object') return JSON.stringify(v);
    return v;
  }
  function sameRow(a, b) {
    var keys = {};
    Object.keys(a || {}).concat(Object.keys(b || {})).forEach(function (k) { keys[k] = 1; });
    return Object.keys(keys).every(function (k) {
      return k === 'updated_at' || k === 'created_at' || norm(a[k]) === norm(b[k]);
    });
  }
  function err(message, code) { return { message: message, code: code || 'LOCAL' }; }

  /* ---------- IndexedDB (stockage sur le disque de l'ordinateur) ---------- */
  function openIdb() {
    return new Promise(function (res, rej) {
      var o = indexedDB.open(DB_NAME, DB_VERSION);
      o.onupgradeneeded = function () {
        var db = o.result;
        if (!db.objectStoreNames.contains('rows')) db.createObjectStore('rows');
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      o.onsuccess = function () { res(o.result); };
      o.onerror = function () { rej(o.error); };
    });
  }
  function key(t, id) { return t + '|' + id; }
  function idbAll() {
    return new Promise(function (res, rej) {
      var tx = idb.transaction(['rows', 'meta'], 'readonly'), rows = [], meta = {};
      var st = tx.objectStore('rows');
      st.openCursor().onsuccess = function (ev) {
        var c = ev.target.result; if (!c) return;
        var k = String(c.key), i = k.indexOf('|');
        rows.push([k.slice(0, i), c.value]); c.continue();
      };
      tx.objectStore('meta').openCursor().onsuccess = function (ev) {
        var c = ev.target.result; if (!c) return; meta[c.key] = c.value; c.continue();
      };
      tx.oncomplete = function () { res({ rows: rows, meta: meta }); };
      tx.onerror = function () { rej(tx.error); };
    });
  }
  // Écrit des lignes (puts) / en efface (dels) + la file d'attente, en une seule transaction
  var writeChain = Promise.resolve();
  function persist(puts, dels) {
    if (!idb) return Promise.resolve();
    var p = writeChain.then(function () {
      return new Promise(function (res) {
        var tx = idb.transaction(['rows', 'meta'], 'readwrite'), st = tx.objectStore('rows');
        (puts || []).forEach(function (x) { st.put(x[1], key(x[0], x[1].id)); });
        (dels || []).forEach(function (x) { st.delete(key(x[0], x[1])); });
        var m = tx.objectStore('meta');
        m.put(OUTBOX, 'outbox'); m.put(REJECTED, 'rejected'); m.put(META, 'info');
        tx.oncomplete = function () { res(); };
        tx.onerror = tx.onabort = function () { console.error('Enregistrement local impossible', tx.error); res(); };
      });
    });
    writeChain = p;
    return p;
  }

  /* ---------- Démarrage ---------- */
  var ready = (async function () {
    try {
      idb = await openIdb();
      var all = await idbAll();
      all.rows.forEach(function (r) { mem(r[0]).set(String(r[1].id), r[1]); });
      OUTBOX = (all.meta.outbox || []).filter(function (o) { return TABLES.indexOf(o.t) >= 0; });   // changements d'une table retirée de la plateforme : abandonnés
      REJECTED = all.meta.rejected || [];
      // changements refusés gardés sur ce PC : nouvel essai à chaque ouverture (le motif a pu disparaître)
      REJECTED = REJECTED.filter(function (r) {
        if (!r.garde || TABLES.indexOf(r.t) < 0) return !r.garde;
        if (mem(r.t).has(r.id) && !OUTBOX.some(function (o) { return o.t === r.t && o.id === r.id; })) OUTBOX.push({ op: 'upsert', t: r.t, id: r.id, solo: true });
        return false;
      }).slice(-50);
      META = Object.assign(META, all.meta.info || {});
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    } catch (e) {
      idb = null;
      console.error('Base locale indisponible', e);
      setTimeout(function () { say('⚠ Base locale indisponible sur ce navigateur (navigation privée ?) : les données ne seront pas gardées sur le PC.'); }, 1500);
    }
    // attendre que tous les scripts soient chargés (app.js crée la connexion Supabase)
    if (document.readyState === 'loading') await new Promise(function (r) { document.addEventListener('DOMContentLoaded', r); });
    // Premier lancement sur ce PC : on récupère tout depuis Supabase avant d'afficher
    var vide = TABLES.every(function (t) { return mem(t).size === 0; });
    if (vide && remote && navigator.onLine) {
      try { await withTimeout(pull(true), 20000); } catch (e) {}
    }
  })();
  function withTimeout(p, ms) { return Promise.race([p, new Promise(function (r) { setTimeout(r, ms); })]); }

  /* ---------- Moteur de requêtes (même syntaxe que supabase-js) ---------- */
  function cmp(a, b) {
    if (a == null && b == null) return 0;
    if (a == null) return 1;                 // valeurs vides à la fin (comme PostgreSQL en ordre croissant)
    if (b == null) return -1;
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return String(a).localeCompare(String(b), 'fr', { numeric: true, sensitivity: 'base' });
  }
  function parseJoins(sel) {
    var out = [], re = /(\w+)\s*\(([^)]*)\)/g, m;
    while ((m = re.exec(sel || ''))) out.push({ name: m[1], cols: m[2].split(',').map(function (s) { return s.trim(); }).filter(Boolean) });
    return out;
  }
  function withJoins(t, row, joins) {
    if (!joins.length) return row;
    joins.forEach(function (j) {
      var fk = j.name.replace(/s$/, '') + '_id';          // ateliers(nom) -> atelier_id
      var p = row[fk] != null ? mem(j.name).get(String(row[fk])) : null;
      if (!p) { row[j.name] = null; return; }
      if (!j.cols.length || j.cols.indexOf('*') >= 0) row[j.name] = clone(p);
      else { var o = {}; j.cols.forEach(function (c) { o[c] = p[c] === undefined ? null : p[c]; }); row[j.name] = o; }
    });
    return row;
  }
  function uniqueError(t, row, selfId, batch) {
    var rules = UNIQUE[t]; if (!rules) return null;
    for (var i = 0; i < rules.length; i++) {
      var cols = rules[i];
      if (cols.some(function (c) { return row[c] == null || row[c] === ''; })) continue;
      var same = function (o) { return String(o.id) !== String(selfId) && cols.every(function (c) { return String(o[c]) === String(row[c]); }); };
      var hit = false;
      mem(t).forEach(function (o) { if (!hit && same(o)) hit = true; });
      if (!hit && batch) hit = batch.some(same);
      if (hit) return err('duplicate key value violates unique constraint "' + t + '_' + cols.join('_') + '_key"', '23505');
    }
    return null;
  }

  function Query(t) {
    this.t = t; this.op = 'select'; this.sel = '*'; this.f = []; this.ord = []; this.rng = null;
    this.one = false; this.maybe = false; this.ret = false; this.vals = null; this.opts = {};
  }
  Query.prototype = {
    select: function (cols) { if (this.op === 'select') this.sel = cols || '*'; else this.ret = true; return this; },
    insert: function (v) { this.op = 'insert'; this.vals = v; return this; },
    update: function (v) { this.op = 'update'; this.vals = v; return this; },
    upsert: function (v, o) { this.op = 'upsert'; this.vals = v; this.opts = o || {}; return this; },
    delete: function () { this.op = 'delete'; return this; },
    eq: function (k, v) { this.f.push(function (r) { return r[k] != null && String(r[k]) === String(v); }); return this; },
    neq: function (k, v) { this.f.push(function (r) { return String(r[k]) !== String(v); }); return this; },
    gt: function (k, v) { this.f.push(function (r) { return r[k] != null && cmp(r[k], v) > 0; }); return this; },
    gte: function (k, v) { this.f.push(function (r) { return r[k] != null && cmp(r[k], v) >= 0; }); return this; },
    lt: function (k, v) { this.f.push(function (r) { return r[k] != null && cmp(r[k], v) < 0; }); return this; },
    lte: function (k, v) { this.f.push(function (r) { return r[k] != null && cmp(r[k], v) <= 0; }); return this; },
    in: function (k, arr) { var s = (arr || []).map(String); this.f.push(function (r) { return s.indexOf(String(r[k])) >= 0; }); return this; },
    is: function (k, v) { this.f.push(function (r) { return v === null ? r[k] == null : r[k] === v; }); return this; },
    ilike: function (k, p) {
      var re = new RegExp('^' + String(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$', 'i');
      this.f.push(function (r) { return re.test(String(r[k] == null ? '' : r[k])); }); return this;
    },
    order: function (k, o) { this.ord.push({ k: k, asc: !(o && o.ascending === false) }); return this; },
    range: function (a, b) { this.rng = [a, b]; return this; },
    limit: function (n) { this.rng = [0, n - 1]; return this; },
    single: function () { this.one = true; return this; },
    maybeSingle: function () { this.one = true; this.maybe = true; return this; },
    then: function (res, rej) { var self = this; return ready.then(function () { return run(self); }).then(res, rej); },
    catch: function (rej) { return this.then(null, rej); }
  };

  function matches(q) { var out = []; mem(q.t).forEach(function (r) { if (q.f.every(function (f) { return f(r); })) out.push(r); }); return out; }

  function finish(q, rows) {
    var joins = parseJoins(q.sel);
    var data = rows.map(function (r) { return withJoins(q.t, clone(r), joins); });
    if (q.one) {
      if (data.length === 1) return { data: data[0], error: null };
      if (!data.length && q.maybe) return { data: null, error: null };
      return { data: null, error: err('JSON object requested, multiple (or no) rows returned', 'PGRST116') };
    }
    return { data: data, error: null };
  }

  async function run(q) {
    var t = q.t, M = mem(t);
    if (q.op === 'select') {
      var rows = matches(q);
      if (q.ord.length) rows.sort(function (a, b) {
        for (var i = 0; i < q.ord.length; i++) { var o = q.ord[i], c = cmp(a[o.k], b[o.k]); if (c) return o.asc ? c : -c; }
        return 0;
      });
      if (q.rng) rows = rows.slice(q.rng[0], q.rng[1] + 1);
      return finish(q, rows);
    }

    var puts = [], dels = [], out = [];
    if (q.op === 'insert' || q.op === 'upsert') {
      var list = Array.isArray(q.vals) ? q.vals : [q.vals];
      var conflict = (q.op === 'upsert' ? (q.opts.onConflict || 'id') : 'id').split(',').map(function (s) { return s.trim(); });
      var batch = [];
      for (var i = 0; i < list.length; i++) {
        var v = clone(list[i]) || {}, existing = null;
        if (q.op === 'upsert' && conflict.every(function (c) { return v[c] != null; })) {
          M.forEach(function (o) { if (!existing && conflict.every(function (c) { return String(o[c]) === String(v[c]); })) existing = o; });
        }
        var row;
        if (existing) row = Object.assign({}, existing, v, { id: existing.id, updated_at: now() });
        else {
          if (q.op === 'insert' && v.id != null && M.has(String(v.id))) return { data: null, error: err('duplicate key value violates unique constraint "' + t + '_pkey"', '23505') };
          row = Object.assign({}, DEFAULTS[t] || {}, { created_at: now(), updated_at: now() }, v);
          if (row.id == null) row.id = uuid();
        }
        var ue = uniqueError(t, row, row.id, batch);
        if (ue) return { data: null, error: ue };
        batch.push(row);
      }
      batch.forEach(function (row) { M.set(String(row.id), row); puts.push([t, row]); queue('upsert', t, row.id); out.push(row); });
    } else if (q.op === 'update') {
      var targets = matches(q);
      for (var j = 0; j < targets.length; j++) {
        var nr = Object.assign({}, targets[j], clone(q.vals), { id: targets[j].id, updated_at: now() });
        var ue2 = uniqueError(t, nr, nr.id);
        if (ue2) return { data: null, error: ue2 };
        out.push(nr);
      }
      out.forEach(function (row) { M.set(String(row.id), row); puts.push([t, row]); queue('upsert', t, row.id); });
    } else if (q.op === 'delete') {
      matches(q).forEach(function (row) { removeRow(t, row.id, puts, dels, true); out.push(row); });
    }
    await persist(puts, dels);
    changed();
    status();
    scheduleFlush();
    return (q.ret || q.op === 'delete') ? finish(q, out) : { data: null, error: null };
  }

  // Supprime une ligne + cascade locale (Supabase fait lui-même sa cascade)
  function removeRow(t, id, puts, dels, enqueue) {
    var M = mem(t); id = String(id);
    if (!M.has(id)) return;
    M.delete(id); dels.push([t, id]);
    if (enqueue) queue('delete', t, id);
    CASCADE.forEach(function (c) {
      if (c[0] !== t) return;
      mem(c[1]).forEach(function (child) {
        if (String(child[c[2]]) !== id) return;
        if (c[3] === 'cascade') removeRow(c[1], child.id, puts, dels, false);
        else { child[c[2]] = null; puts.push([c[1], child]); }
      });
    });
  }

  /* ---------- File d'attente des changements ---------- */
  function queue(op, t, id) {
    id = String(id);
    if (op === 'upsert') {
      // déjà en attente : la version la plus récente partira — sauf si l'ancienne est justement en train de partir
      if (OUTBOX.some(function (o) { return o.op === 'upsert' && o.t === t && o.id === id && ENVOI.indexOf(o) < 0; })) return;
    } else {
      // la ligne est supprimée : inutile d'envoyer ses anciennes modifications
      OUTBOX = OUTBOX.filter(function (o) { return !(o.t === t && o.id === id); });
    }
    REJECTED = REJECTED.filter(function (r) { return !(r.garde && r.t === t && r.id === id); });   // ligne corrigée ou supprimée : l'ancien refus n'a plus d'objet
    OUTBOX.push({ op: op, t: t, id: id });
  }
  // Barrière d'accès : tant qu'aucun compte n'est connecté (mode « compte obligatoire »), on n'envoie ni ne télécharge rien.
  // Sans cela, une lecture sans compte renverrait des listes vides et effacerait les données locales.
  var gate = null;
  async function allowed() { if (!gate) return true; try { return !!(await gate()); } catch (e) { return false; } }
  var flushTimer = null;
  function scheduleFlush() { clearTimeout(flushTimer); flushTimer = setTimeout(function () { sync(false); }, 1500); }

  // Envoie les changements locaux à Supabase
  async function flush() {
    if (!OUTBOX.length && !flushing) lastError = '';            // plus rien à envoyer : l'ancienne erreur d'envoi n'a plus d'objet
    if (!remote || flushing || !OUTBOX.length) return;
    if (!navigator.onLine) { lastError = ''; return; }
    if (!(await allowed())) return;
    flushing = true; status();
    var blocked = {}, stop = false;
    var retirer = function (g) { OUTBOX = OUTBOX.filter(function (o) { return g.indexOf(o) < 0; }); };
    try {
      while (!stop) {
        var i = 0; while (i < OUTBOX.length && blocked[OUTBOX[i].t]) i++;
        if (i >= OUTBOX.length) break;
        var op = OUTBOX[i], group = [op], k = i + 1;
        // regroupe les envois consécutifs du même type sur la même table (jusqu'à 200)
        if (!op.solo) while (k < OUTBOX.length && group.length < 200 && OUTBOX[k].t === op.t && OUTBOX[k].op === op.op && !OUTBOX[k].solo) group.push(OUTBOX[k++]);
        var r; ENVOI = group;
        try {
          if (op.op === 'upsert') {
            var rows = group.map(function (g) { return mem(g.t).get(g.id); }).filter(Boolean);
            r = rows.length ? await remote.from(op.t).upsert(rows, { onConflict: CONFLICT[op.t] || 'id' }) : { error: null };
          } else {
            r = await remote.from(op.t).delete().in('id', group.map(function (g) { return g.id; }));
          }
        } catch (e) { r = { error: { message: String(e && e.message || e) } }; }
        finally { ENVOI = []; }

        if (r.error) {
          if (isNetworkError(r.error)) { lastError = 'Connexion impossible'; stop = true; break; }
          if (isTransient(r)) { lastError = 'Serveur momentanément indisponible : nouvel essai automatique'; stop = true; break; }
          if (isMissingTable(r.error)) {
            blocked[op.t] = true;
            lastError = 'Table « ' + op.t + ' » absente de Supabase : exécutez le fichier supabase/*.sql correspondant.';
            continue;
          }
          if (group.length > 1) { group.forEach(function (g) { g.solo = true; }); continue; }   // un élément pose problème : on réessaie un par un
          var vivant = OUTBOX.indexOf(op) >= 0;                                                  // supprimé ou remplacé pendant l'envoi ?
          retirer([op]);
          if (vivant && r.error.code === '23503' && op.op === 'upsert' && (op.essais || 0) < 3 && OUTBOX.length) {
            // la fiche liée n'est pas encore partie : cette ligne repasse derrière
            op.essais = (op.essais || 0) + 1; OUTBOX.push(op);
          } else if (vivant) {
            // la ligne refusée reste sur ce PC : à réessayer ou à abandonner depuis l'indicateur de synchronisation
            var garde = op.op === 'upsert' && mem(op.t).has(op.id) && !(op.t === 'composants' && r.error.code === '23505');   // composant déjà créé par un autre appareil : la version en ligne est reprise
            REJECTED = REJECTED.filter(function (x) { return !(x.t === op.t && x.id === op.id); });
            REJECTED.push({ op: op.op, t: op.t, id: op.id, row: clone(mem(op.t).get(op.id)) || null, error: r.error.message, code: r.error.code || '', date: now(), garde: garde });
            console.warn('Maria Bag — changement refusé par Supabase', REJECTED[REJECTED.length - 1]);
          }
        } else {
          retirer(group);
          META.lastPush = Date.now();
        }
        await persist([], []);
      }
      if (!stop && !Object.keys(blocked).length) lastError = '';
    } finally { flushing = false; status(); }
  }

  // Lit une table en ligne. Mode léger : seulement « id + date de modification », puis les lignes qui ont changé.
  async function lireTable(t, leger) {
    var lire = async function (cols) {
      var all = [], from = 0;
      for (;;) {
        var r;
        try { r = await remote.from(t).select(cols).order('id', { ascending: true }).range(from, from + PAGE - 1); }
        catch (e) { r = { error: { message: String(e && e.message || e) } }; }
        if (r.error) return r;
        all = all.concat(r.data || []);
        if (!r.data || r.data.length < PAGE) return { data: all };
        from += PAGE;
      }
    };
    var M = mem(t), ids = {}, i;
    if (leger && M.size > 60) {
      var l = await lire('id,updated_at');
      if (!l.error) {
        var voulu = [];
        l.data.forEach(function (x) {
          var id = String(x.id), o = M.get(id); ids[id] = 1;
          if (!o || !x.updated_at || Date.parse(o.updated_at) !== Date.parse(x.updated_at)) voulu.push(x.id);
        });
        if (voulu.length <= 400) {
          var rows = [];
          for (i = 0; i < voulu.length; i += 100) {
            var q; try { q = await remote.from(t).select('*').in('id', voulu.slice(i, i + 100)); } catch (e) { q = { error: { message: String(e && e.message || e) } }; }
            if (q.error) return q;
            rows = rows.concat(q.data || []);
          }
          return { rows: rows, ids: ids, total: l.data.length };
        }
      } else if (isNetworkError(l.error)) return l;
    }
    var c = await lire('*'); if (c.error) return c;
    ids = {}; c.data.forEach(function (x) { ids[String(x.id)] = 1; });
    return { rows: c.data, ids: ids, total: c.data.length };
  }

  // Récupère toutes les données de Supabase (les autres appareils)
  /* force = resynchronisation complète : la copie de l'appareil devient exactement celle de la base
     (seuls les changements de cet appareil pas encore envoyés sont gardés) */
  var pullEnCours = null, dernierComplet = 0;
  function pull(first, force) {
    if (pullEnCours) return force ? pullEnCours.then(function () { return pull(first, force); }) : pullEnCours;
    var p = pullReel(first, force);
    pullEnCours = p; var fin = function () { pullEnCours = null; }; p.then(fin, fin);
    return p;
  }
  // petite coupure : on réessaie vite (5 s, 10 s, 20 s) sans attendre la minute suivante
  var essaisReseau = 0, minuterieReseau = null;
  function reessayer() {
    if (essaisReseau >= 3) return;
    clearTimeout(minuterieReseau); minuterieReseau = setTimeout(function () { sync(true); }, 5000 * Math.pow(2, essaisReseau++));
  }
  /* Deux appareils ont créé en même temps le même modèle (même nom, identifiants différents) : la base refuse le deuxième.
     Le modèle en ligne est repris et les produits y sont rattachés. Si le modèle local a des composants ou un bon de sortie, ou si
     le produit contient d'autres changements non envoyés, rien n'est jeté : le choix reste à l'utilisateur. */
  async function fusionnerModeles() {
    var fait = false, L = REJECTED.filter(function (r) { return r.garde && r.t === 'modeles' && r.code === '23505'; });
    for (var i = 0; i < L.length; i++) {
      var id = String(L[i].id), loc = mem('modeles').get(id), enLigne = null; if (!loc) continue;
      mem('modeles').forEach(function (m, k) {
        if (k !== id && m.nom === loc.nom && !OUTBOX.concat(REJECTED).some(function (o) { return o.t === 'modeles' && String(o.id) === k; })) enLigne = m;
      });
      var utilise = false; ['composants', 'bons_sortie'].forEach(function (t) { mem(t).forEach(function (c) { if (String(c.modele_id) === id) utilise = true; }); });
      if (!enLigne || utilise) continue;
      var pr = []; mem('produits').forEach(function (p) { if (String(p.modele_id) === id) pr.push(p); });
      var q = { data: [] };
      if (pr.length) { try { q = await remote.from('produits').select('*').in('id', pr.map(function (p) { return p.id; })); } catch (e) { q = { error: e }; } }
      if (q.error) continue;
      var puts = [];
      pr.forEach(function (p) {
        var o = (q.data || []).find(function (x) { return String(x.id) === String(p.id); }), pid = String(p.id);
        var mien = Object.assign({}, p, { modele_id: enLigne.id });
        if (o && sameRow(Object.assign({}, mien, { modele_id: o.modele_id }), o)) {      // seul le lien vers le modèle changeait
          mien = o;
          REJECTED = REJECTED.filter(function (x) { return !(x.t === 'produits' && String(x.id) === pid); });
          OUTBOX = OUTBOX.filter(function (x) { return !(x.t === 'produits' && String(x.id) === pid); });
        }
        mem('produits').set(pid, mien); puts.push(['produits', mien]);
      });
      mem('modeles').delete(id);
      REJECTED = REJECTED.filter(function (x) { return !(x.t === 'modeles' && String(x.id) === id); });
      await persist(puts, [['modeles', id]]); fait = true;
    }
    return fait;
  }
  async function pullReel(first, force) {
    if (!remote || pulling || !navigator.onLine) return false;
    if (!(await allowed())) return false;
    pulling = true; status();
    var changedAny = false, protege = [];
    var complet = first || force || Date.now() - dernierComplet > 30 * 60000;     // relecture complète toutes les 30 min, légère entre-temps
    try {
      for (var ti = 0; ti < TABLES.length; ti++) {
        var t = TABLES[ti], lu = await lireTable(t, !complet);
        if (lu.error) {
          if (isNetworkError(lu.error)) { if (!recuGrave) recu = 'Connexion coupée pendant la réception : nouvel essai automatique.'; reessayer(); return changedAny; }
          continue;                                    // table absente ou illisible : on garde les données locales
        }
        // lignes modifiées sur ce PC pendant le téléchargement : la version locale est gardée
        var pending = {};
        OUTBOX.forEach(function (o) { if (o.t === t) pending[o.id] = o.op; });
        REJECTED.forEach(function (o) { if (o.garde && o.t === t) pending[o.id] = 'refus'; });
        var M = mem(t), seen = lu.ids, puts = [], dels = [];
        lu.rows.forEach(function (row) {
          var id = String(row.id);
          if (pending[id]) return;
          var old = M.get(id);
          if (old && JSON.stringify(old) === JSON.stringify(row)) return;
          if (!old || !sameRow(old, row)) changedAny = true;      // vrai changement (autre appareil) : écrans à rafraîchir
          M.set(id, row); puts.push([t, row]);                     // sinon : simple mise au format de Supabase
        });
        // PROTECTION : si la base en ligne renvoie beaucoup moins de lignes que ce PC (incident, projet restauré vide,
        // accès refusé…), on n'efface RIEN ici. Seules quelques suppressions faites sur un autre appareil sont reprises.
        var absents = []; M.forEach(function (row, id) { if (!seen[id] && !pending[id]) absents.push(id); });
        // Composants d'un produit qui a ses lignes de coût : recalculés depuis ces lignes. Garder d'anciennes copies absentes en ligne
        // empêcherait de les recréer (et l'appareil croirait la fiche complète) : on les retire, l'écran Production les refait et les envoie.
        if (t === 'composants' && absents.length) {
          var avecLignes = {}, recalc = {};
          mem('produit_lignes').forEach(function (l) { avecLignes[String(l.produit_id)] = 1; });
          mem('produits').forEach(function (p) { if (p.modele_id && avecLignes[String(p.id)]) recalc[String(p.modele_id)] = 1; });
          absents = absents.filter(function (id) {
            if (!recalc[String(M.get(id).modele_id)]) return true;
            M.delete(id); dels.push([t, id]); changedAny = true; return false;
          });
        }
        if (!force && absents.length && ((!lu.total) || (absents.length > 5 && absents.length > M.size * 0.3))) {
          protege.push(t + ' (' + absents.length + ')');
        } else absents.forEach(function (id) { M.delete(id); dels.push([t, id]); changedAny = true; });
        if (puts.length || dels.length) await persist(puts, dels);
      }
      if (await fusionnerModeles()) changedAny = true;
      META.lastPull = Date.now(); if (complet) dernierComplet = Date.now();
      recu = ''; recuGrave = false; essaisReseau = 0;
      if (protege.length) { recuGrave = true; recu = 'La base en ligne contient moins de données que ce PC — rien n’a été effacé sur ce PC (' + protege.join(', ') + ')'; console.warn('Maria Bag —', recu); }
      await persist([], []);
      if (!first && changedAny) refreshScreens();
      return changedAny;
    } finally { pulling = false; status(); }
  }

  /* L'administrateur peut demander à TOUS les appareils de se resynchroniser complètement
     (paramètre « resync » : date de la demande). Chaque appareil le fait une fois par demande. */
  var RESYNC_KEY = 'mariabag_resync_fait';
  async function resyncDemandee() {
    var p = null; mem('parametres').forEach(function (r) { if (r.cle === 'resync') p = r; });
    var dem = p && p.valeur && p.valeur.le ? String(p.valeur.le) : '';
    var fait = ''; try { fait = localStorage.getItem(RESYNC_KEY) || ''; } catch (e) {}
    if (!dem || dem <= fait) return false;
    await flush();
    await pull(false, true);
    try { localStorage.setItem(RESYNC_KEY, dem); } catch (e) {}
    say('Données resynchronisées avec la base de l’administrateur.');
    refreshScreens();
    return true;
  }
  async function resyncComplete() {
    if (!remote || !navigator.onLine) return { ok: false, raison: 'hors ligne' };
    await ready; if (syncing) await syncing;
    await flush();
    await pull(false, true);
    refreshScreens(); status();
    return { ok: true, attente: OUTBOX.length };
  }
  var syncing = null;
  var SYNC_OFF_KEY = 'mariabag_sync_suspendue';
  function syncOff() { try { return localStorage.getItem(SYNC_OFF_KEY) === '1'; } catch (e) { return false; } }
  function sync(withPull) {
    if (!remote || syncOff()) { status(); return Promise.resolve(); }
    if (syncing) return syncing;
    syncing = (async function () {
      try {
        await ready;
        if (pullEnCours) await pullEnCours;            // premier chargement en cours : on n'envoie pas en même temps
        await flush();
        if (withPull) await pull(false);               // les lignes encore en attente sur ce PC sont protégées
        await resyncDemandee();
      } catch (e) { console.error(e); }
      finally { syncing = null; status(); }
    })();
    return syncing;
  }

  /* ---------- Réaffichage après réception de nouvelles données ---------- */
  var refreshTimer = null, derniereTouche = 0;
  document.addEventListener('input', function () { derniereTouche = Date.now(); }, true);
  function refreshScreens() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () {
      var app = document.getElementById('app');
      if (!app || app.classList.contains('hide')) return;
      // fenêtre ouverte ou saisie en cours : on attend, sans oublier le rafraîchissement
      if (document.querySelector('#m.on, #m.show, #bkBg, #refusBg') || Date.now() - derniereTouche < 5000) { refreshTimer = setTimeout(refreshScreens, 3000); return; }
      ['loadContacts', 'loadAteliers', 'loadProductions', 'loadCommandes', 'loadEmployes', 'loadCharges', 'loadProduction', 'loadProduits', 'loadStock', 'loadPF', 'loadInventaire', 'loadPaiements', 'loadCommerce']
        .forEach(function (f) { try { if (typeof window[f] === 'function') window[f](); } catch (e) {} });
    }, 300);
  }
  var listeners = [];
  function changed() { listeners.forEach(function (f) { try { f(); } catch (e) {} }); }

  /* ---------- Indicateur dans l'en-tête ---------- */
  function say(t) { try { if (typeof toast === 'function') return toast(t); } catch (e) {} }
  function derniere() { return META.lastPull ? ' Dernière réception complète : ' + new Date(META.lastPull).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + '.' : ''; }
  function status() {
    if (typeof setSync !== 'function') return;
    var n = OUTBOX.length, txt = document.getElementById('sync');
    var title = 'Données enregistrées sur cet ordinateur.';
    if (!remote) { setSync('ok', 'Enregistré sur ce PC'); }
    else if (syncOff()) { setSync('warn', 'Local uniquement' + (n ? ' · ' + n + ' en attente' : '')); title += ' Synchronisation en ligne suspendue (Sauvegarde › Reprendre) : tout fonctionne sur ce PC.'; }
    else if (!navigator.onLine) { setSync('warn', 'Hors ligne' + (n ? ' · ' + n + ' en attente' : '')); title += ' Pas d’internet : les changements seront envoyés à la base en ligne au retour de la connexion.'; }
    else if (flushing || pulling) { setSync('warn', 'Synchronisation…'); }
    else if (REJECTED.some(function (r) { return r.garde; })) { setSync('err', REJECTED.filter(function (r) { return r.garde; }).length + ' refusé(s) — cliquez'); }
    else if (lastError && n) { setSync('err', n + ' non envoyé' + (n > 1 ? 's' : '')); title += ' ' + lastError; }
    else if (recuGrave) { setSync('err', 'À vérifier'); title += ' ' + recu; }
    else if (recu) { setSync('warn', 'Reconnexion…'); title += ' ' + recu + derniere(); }
    else if (n) { setSync('warn', n + ' en attente'); }
    else { setSync('ok', 'Synchronisé'); title += ' Copie en ligne à jour' + (META.lastPull ? ' (' + new Date(META.lastPull).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) + ')' : '') + '.'; }
    if (txt) txt.title = title + ' Cliquez pour synchroniser maintenant.';
  }

  /* ---------- Changements refusés par la base en ligne : réessayer ou abandonner ---------- */
  var NOMS = { contacts: 'Contact', ateliers: 'Atelier', employes: 'Employé', modeles: 'Modèle', stock_articles: 'Article de stock', composants: 'Composant', productions: 'Production', commandes: 'Commande', acomptes: 'Acompte', pointages: 'Pointage', charges: 'Charge', produits: 'Produit', produit_lignes: 'Ligne de produit', stock_mouvements: 'Mouvement de stock', charges_fixes: 'Charge fixe', pf_mouvements: 'Mouvement de produit fini', documents: 'Document', document_lignes: 'Ligne de document', paiements: 'Versement', credits_tiers: 'Crédit', credits_employes: 'Crédit employé', bons_sortie: 'Bon de sortie', magasins: 'Magasin', finitions_ateliers: 'Finition' };
  function motif(r) {
    var c = r.code || '', m = r.error || '';
    if (c === '23505' || /duplicate key/i.test(m)) return 'existe déjà en ligne (même nom ou même numéro)';
    if (c === '23503' || /foreign key/i.test(m)) return 'liée à une fiche qui n’existe plus en ligne';
    if (c === '42501' || /row-level security|permission/i.test(m)) return 'votre compte n’a pas le droit de faire ce changement';
    if (c === '23502' || c === '23514') return 'une information obligatoire est vide ou incorrecte';
    return m || 'motif inconnu';
  }
  function resume(r) {
    var o = r.row || {};
    var t = [o.numero || o.commande_numero || o.reference, o.nom || o.designation || o.contact_nom || o.client_nom || o.libelle || o.categorie, o.montant != null ? o.montant + ' DA' : (o.quantite != null ? 'qté ' + o.quantite : ''), o.date_doc || o.date_paiement || o.date_mvt || o.date_charge || o.date_pointage].filter(Boolean).join(' · ');
    return (NOMS[r.t] || r.t) + (t ? ' : ' + t : '');
  }
  function ouvrirRefus() {
    var L = REJECTED.filter(function (r) { return r.garde; });
    var old = document.getElementById('refusBg'); if (old) old.remove();
    if (!L.length) return;
    var h = function (x) { return String(x).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
    var bg = document.createElement('div'); bg.id = 'refusBg';
    bg.style.cssText = 'position:fixed;inset:0;z-index:1200;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:16px';
    bg.innerHTML = '<div role="dialog" aria-label="Changements non envoyés" class="card" style="max-width:560px;width:100%;max-height:85vh;overflow:auto;margin:0"><h3 style="margin:0 0 6px">Changements non envoyés</h3><p style="margin:0 0 10px;font-size:14px">Ces saisies sont gardées sur cet appareil, mais la base en ligne les a refusées. Les autres appareils ne les voient pas.</p>' +
      L.map(function (r, i) { return '<div style="border-top:1px solid var(--line,#ddd);padding:10px 0"><b>' + h(resume(r)) + '</b><div style="font-size:13px;margin:3px 0 8px">Motif : ' + h(motif(r)) + '</div><button type="button" class="btn" data-re="' + i + '">Réessayer</button> <button type="button" class="btn" data-ab="' + i + '">Abandonner</button></div>'; }).join('') +
      '<div style="text-align:right;margin-top:8px"><button type="button" class="btn" data-fermer>Fermer</button></div></div>';
    bg.addEventListener('click', async function (e) {
      if (e.target === bg || e.target.closest('[data-fermer]')) { bg.remove(); return; }
      var re = e.target.closest('[data-re]'), ab = e.target.closest('[data-ab]'); if (!re && !ab) return;
      var r = L[+(re ? re.dataset.re : ab.dataset.ab)];
      if (ab && !confirm('Abandonner cette saisie ? La version de la base en ligne la remplacera sur cet appareil (elle disparaît si elle n’existe pas en ligne).')) return;
      REJECTED = REJECTED.filter(function (x) { return x !== r; });
      if (re) queue('upsert', r.t, r.id);
      await persist([], []); bg.remove(); status();
      if (ab) await resyncComplete(); else await sync(true);
      if (REJECTED.some(function (x) { return x.garde; })) ouvrirRefus(); else say(re ? 'Changement envoyé.' : 'Saisie abandonnée.');
    });
    document.body.appendChild(bg);
  }

  /* ---------- Horloge de l'ordinateur décalée : protection contre les déconnexions ----------
     Si l'heure de l'ordinateur est fausse de plus d'une heure, la bibliothèque de connexion croit que la session est expirée à chaque
     requête et redemande un jeton en boucle jusqu'au blocage du serveur (429) : « Votre session a expiré ». On date donc la session
     avec l'horloge LOCALE (les durées restent exactes, seul le décalage disparaît), et un 429 n'efface plus la session. */
  function avertirHorloge(skew) {
    try {
      if (document.getElementById('skew-banner')) return;
      var min = Math.round(Math.abs(skew) / 60000), txt = (min >= 60 ? Math.floor(min / 60) + ' h ' + (min % 60 ? (min % 60) + ' min ' : '') : min + ' min ') + (skew > 0 ? 'en avance' : 'en retard');
      var b = document.createElement('div'); b.id = 'skew-banner';
      b.style.cssText = 'position:fixed;left:12px;right:12px;top:12px;z-index:3000;background:#fff4d6;color:#6b4a00;border:1px solid #e6c36a;border-radius:12px;padding:12px 14px;font-size:14px;line-height:1.45;max-width:640px;margin:0 auto;box-shadow:0 8px 30px rgba(0,0,0,.25)';
      b.innerHTML = '<b>⚠ L’horloge interne de cet ordinateur est décalée (' + txt + ').</b> Même si l’heure affichée semble juste, c’est souvent le <b>fuseau horaire</b> qui est faux (Algérie = UTC+01:00). Windows : Paramètres → Heure et langue → Date et heure → activez « Régler l’heure automatiquement » et « Régler le fuseau horaire automatiquement », puis « Synchroniser maintenant ». L’application fonctionne quand même. <button type="button" style="float:right;border:0;background:transparent;font-size:18px;cursor:pointer">×</button>';
      b.querySelector('button').onclick = function () { b.remove(); };
      document.body.appendChild(b);
    } catch (e) { /* sans importance */ }
  }
  // Délai maximal : un serveur Supabase bloqué ne doit jamais figer la synchronisation ni la connexion
  function avecDelai(input, init) {
    init = Object.assign({}, init || {});
    if (init.signal || typeof AbortController === 'undefined') return fetch(input, init);
    var c = new AbortController(), t = setTimeout(function () { c.abort(); }, 25000);
    init.signal = c.signal;
    return fetch(input, init).finally(function () { clearTimeout(t); });
  }
  function guardFetch(input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('/auth/v1/token') === -1) return avecDelai(input, init);
    return avecDelai(input, init).then(function (resp) {
      if (resp.status === 429) {                                         // trop de demandes : réponse « réessayez plus tard » (la session est gardée)
        return resp.text().then(function (t) { return new Response(t, { status: 503, statusText: 'Service Unavailable', headers: resp.headers }); });
      }
      if (!resp.ok) return resp;
      return resp.clone().json().then(function (j) {
        if (!j || !j.access_token || !j.expires_in) return resp;
        try {
          var pl = JSON.parse(atob(j.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
          if (pl.iat) { var skew = Date.now() - pl.iat * 1000; window.CLOCK_SKEW_MS = skew; if (Math.abs(skew) > 5 * 60000) avertirHorloge(skew); }
        } catch (e) { /* jeton illisible : ignoré */ }
        j.expires_at = Math.floor(Date.now() / 1000) + Number(j.expires_in);   // échéance calculée avec l'horloge locale
        var h = new Headers(resp.headers); h.delete('content-length'); h.set('content-type', 'application/json');
        return new Response(JSON.stringify(j), { status: resp.status, statusText: resp.statusText, headers: h });
      }).catch(function () { return resp; });
    });
  }

  /* ---------- Client exposé à l'application ---------- */
  function createClient(url, key) {
    try {
      if (url && key && window.supabase && window.supabase.createClient) remote = window.supabase.createClient(url, key, { global: { fetch: guardFetch } });
    } catch (e) { remote = null; }
    return { from: function (t) { return new Query(t); } };
  }

  window.LocalDB = {
    createClient: createClient,
    remote: function () { return remote; },
    setGate: function (f) { gate = f; },
    ready: ready,
    tables: TABLES,
    sync: function () { return sync(true); },
    resync: function () { return resyncComplete(); },
    // nombre de lignes par table sur cet appareil (pour comparer avec la base)
    compter: function () { return ready.then(function () { var c = {}; TABLES.forEach(function (t) { c[t] = mem(t).size; }); return c; }); },
    syncSuspendue: syncOff,
    suspendreSync: function (oui) { try { localStorage.setItem(SYNC_OFF_KEY, oui ? '1' : '0'); } catch (e) {} status(); if (!oui) return sync(true); },
    status: status,
    // la copie de cet appareil a été relue en ligne depuis l'ouverture (ou il n'y a pas de connexion)
    aJour: function () { return !remote || syncOff() || !navigator.onLine || (dernierComplet > 0 && !pulling); },
    pending: function () { return OUTBOX.length; },
    rejected: function () { return REJECTED.slice(); },
    onChange: function (f) { listeners.push(f); },
    // Toutes les données locales (pour la sauvegarde sur disque)
    snapshot: function () {
      return ready.then(function () {
        var tables = {}, counts = {};
        TABLES.forEach(function (t) { tables[t] = Array.from(mem(t).values()).map(clone); counts[t] = tables[t].length; });
        return { tables: tables, counts: counts };
      });
    }
  };

  /* ---------- Synchronisation automatique ---------- */
  window.addEventListener('online', function () { status(); sync(true); });
  window.addEventListener('offline', status);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') sync(true); });
  setInterval(function () { if (document.visibilityState === 'visible') sync(true); }, SYNC_EVERY_MS);
  document.addEventListener('DOMContentLoaded', function () {
    var s = document.getElementById('sync');
    if (s) { s.style.cursor = 'pointer'; s.addEventListener('click', function () { sync(true).then(function () { if (REJECTED.some(function (r) { return r.garde; })) return ouvrirRefus(); say(OUTBOX.length ? 'Synchronisation incomplète : ' + (lastError || 'réessai automatique') : syncOff() ? 'Synchronisation suspendue : tout est enregistré sur ce PC.' : !navigator.onLine ? 'Pas d’internet : tout est enregistré sur ce PC.' : recu ? recu + derniere() : 'Données synchronisées.'); }); }); }
  });
  ready.then(function () { status(); setTimeout(function () { sync(true); }, 2500); });
})();
