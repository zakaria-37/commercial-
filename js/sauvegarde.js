/* ============================================================
   MARIA BAG — Sauvegarde sur le disque de l'ordinateur
   - « Sauvegarder maintenant » : un fichier .json (toutes les données) + un classeur Excel
   - Logiciel Windows, ou dossier choisi dans Chrome / Edge : une copie par jour, sans rien faire,
     + le fichier « MariaBag_donnees_actuelles.json » réécrit après chaque changement
   - Les données sont lues dans la base locale du PC (js/local-db.js) :
     la sauvegarde marche aussi sans internet
   - « Restaurer » : recharge un fichier .json (n'efface rien, remet/ajoute les lignes)
   - Rappel si aucune sauvegarde depuis 7 jours
   ============================================================ */
(function () {
  'use strict';

  // Ordre important pour la restauration (les tables « parents » d'abord)
  var TABLES = ['contacts', 'ateliers', 'employes', 'modeles', 'stock_articles', 'composants',
                'productions', 'commandes', 'acomptes', 'pointages', 'charges',
                'produits', 'produit_lignes', 'stock_mouvements', 'charges_fixes', 'pf_mouvements', 'inventaires', 'inventaire_lignes', 'documents', 'document_lignes', 'paiements', 'parametres', 'remises_hs', 'paiements_ateliers', 'credits_employes', 'rendez_vous', 'notes_perso', 'zacksmart_messages', 'credits_tiers', 'caisse', 'bons_sortie', 'magasins', 'commandes_magasin', 'finitions_ateliers'];
  var LAST_KEY = 'mariabag_last_backup';
  var DIR_KEY = 'mariabag_copie_dossier';     // jour de la dernière copie datée dans le dossier
  var PC = window.mariabagPC && window.mariabagPC.sauvegarde;      // logiciel Windows (1.1 et plus)
  var KEEP_FILES = 30;                       // nombre de sauvegardes gardées dans le dossier
  var REMIND_DAYS = 7;
  var canFolder = !PC && 'showDirectoryPicker' in window;
  var LIVE_FILE = 'MariaBag_donnees_actuelles.json';   // toujours à jour, réécrit après chaque changement

  /* ---------- petits outils ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function stamp(d) { d = d || new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function stampTime() { var d = new Date(); return stamp(d) + '_' + pad(d.getHours()) + 'h' + pad(d.getMinutes()); }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function say(t) { try { if (typeof toast === 'function') return toast(t); } catch (e) {} alert(t); }
  function lastBackup() { try { return parseInt(localStorage.getItem(LAST_KEY) || '0', 10); } catch (e) { return 0; } }
  function setLast() { try { localStorage.setItem(LAST_KEY, String(Date.now())); } catch (e) {} }
  function fmt(ts) { if (!ts) return 'jamais'; var d = new Date(ts); return stamp(d) + ' à ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }

  // IndexedDB : mémorise le dossier choisi
  function idb(mode, fn) {
    return new Promise(function (res, rej) {
      var o = indexedDB.open('mariabag_backup', 1);
      o.onupgradeneeded = function () { o.result.createObjectStore('kv'); };
      o.onerror = function () { rej(o.error); };
      o.onsuccess = function () {
        var tx = o.result.transaction('kv', mode), st = tx.objectStore('kv'), r = fn(st);
        tx.oncomplete = function () { res(r && r.result); };
        tx.onerror = function () { rej(tx.error); };
      };
    });
  }
  function getHandle() {
    // délai maximum : si IndexedDB ne répond pas, on continue sans dossier mémorisé
    var t = new Promise(function (res) { setTimeout(function () { res(null); }, 1500); });
    var g = idb('readonly', function (s) { return s.get('dir'); }).catch(function () { return null; });
    return Promise.race([g, t]);
  }
  function setHandle(h) { return idb('readwrite', function (s) { return s.put(h, 'dir'); }); }
  function clearHandle() { return idb('readwrite', function (s) { return s.delete('dir'); }); }

  /* ---------- lecture de toute la base (par pages de 1000) ---------- */
  async function fetchAll(table) {
    var out = [], from = 0, size = 1000;
    for (;;) {
      var r = await sb.from(table).select('*').range(from, from + size - 1);
      if (r.error) {
        // table absente (module non installé) : on l'ignore, on ne bloque pas la sauvegarde
        if (/does not exist|schema cache|relation/i.test(r.error.message || '')) return null;
        throw new Error(table + ' : ' + r.error.message);
      }
      out = out.concat(r.data || []);
      if (!r.data || r.data.length < size) break;
      from += size;
    }
    return out;
  }
  async function snapshot() {
    if (window.LocalDB) {
      var loc = await LocalDB.snapshot();
      return { app: 'mariabag', version: 1, date: new Date().toISOString(), counts: loc.counts, tables: loc.tables };
    }
    var data = {}, counts = {};
    for (var i = 0; i < TABLES.length; i++) {
      var rows = await fetchAll(TABLES[i]);
      if (rows) { data[TABLES[i]] = rows; counts[TABLES[i]] = rows.length; }
    }
    return { app: 'mariabag', version: 1, date: new Date().toISOString(), counts: counts, tables: data };
  }

  /* ---------- téléchargement classique ---------- */
  function download(name, blob) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  function jsonBlob(snap) { return new Blob([JSON.stringify(snap, null, 1)], { type: 'application/json' }); }

  async function backupNow(withExcel) {
    var snap = await snapshot();
    download('MariaBag_sauvegarde_' + stampTime() + '.json', jsonBlob(snap));
    if (withExcel && window.XLSX) {
      var wb = XLSX.utils.book_new();
      Object.keys(snap.tables).forEach(function (t) {
        var rows = snap.tables[t].map(function (r) {
          var o = {}; Object.keys(r).forEach(function (k) { o[k] = (r[k] !== null && typeof r[k] === 'object') ? JSON.stringify(r[k]) : r[k]; });
          return o;
        });
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), t.slice(0, 31));
      });
      XLSX.writeFile(wb, 'MariaBag_donnees_' + stampTime() + '.xlsx');
    }
    setLast();
    var n = Object.keys(snap.counts).reduce(function (s, k) { return s + snap.counts[k]; }, 0);
    return n;
  }

  /* ---------- dossier automatique ---------- */
  async function writeToFolder(dir) {
    var snap = await snapshot();
    var fh = await dir.getFileHandle('MariaBag_sauvegarde_' + stamp() + '.json', { create: true });
    var w = await fh.createWritable(); await w.write(jsonBlob(snap)); await w.close();
    // ne garder que les KEEP_FILES plus récentes
    var names = [];
    for await (var e of dir.values()) { if (e.kind === 'file' && /^MariaBag_sauvegarde_.*\.json$/.test(e.name)) names.push(e.name); }
    names.sort();
    while (names.length > KEEP_FILES) { try { await dir.removeEntry(names.shift()); } catch (x) { break; } }
    setLast();
    return snap;
  }
  async function perm(dir, ask) {
    var o = { mode: 'readwrite' };
    if ((await dir.queryPermission(o)) === 'granted') return true;
    return ask ? (await dir.requestPermission(o)) === 'granted' : false;
  }
  /* ---------- enregistrement automatique (aucun bouton) ----------
     - Logiciel Windows : il écrit lui-même dans Documents\MARIA BAG\Sauvegardes, sans autorisation.
     - Chrome / Edge : écriture dans le dossier choisi. Après un redémarrage le navigateur retire souvent l'autorisation ;
       elle ne peut être redemandée qu'après un geste : on la redemande au premier clic, même si une copie a déjà été faite. */
  var attente = false, refuse = false, liveTimer = null, liveBusy = false, encore = false, probleme = '';
  function copieDuJourFaite() { try { return localStorage.getItem(DIR_KEY) === stamp(); } catch (e) { return false; } }
  async function writeLive() {
    if (liveBusy) { encore = true; return; }          // un changement pendant l'écriture : on réécrit juste après
    liveBusy = true;
    try {
      if (PC) {
        var r = await PC.ecrire(JSON.stringify(await snapshot()));
        if (r && r.erreur) throw new Error(r.erreur);
        if (r && !r.ignore) { probleme = ''; setLast(); }
      } else if (canFolder) {
        var dir = await getHandle();
        if (dir && await perm(dir, false)) {
          if (!copieDuJourFaite()) { await writeToFolder(dir); try { localStorage.setItem(DIR_KEY, stamp()); } catch (e) {} }
          var snap = await snapshot(), fh = await dir.getFileHandle(LIVE_FILE, { create: true });
          var w = await fh.createWritable(); await w.write(jsonBlob(snap)); await w.close();
          probleme = ''; setLast();
        } else if (dir) demanderAcces(dir);
      }
    } catch (e) {
      console.warn('Enregistrement automatique impossible', e);
      if (!probleme) say('⚠ Copie automatique sur le PC impossible : ' + (e.message || e) + '. Vos données restent enregistrées dans l’application.');
      probleme = String(e.message || e);
    }
    liveBusy = false;
    if (encore) { encore = false; planifier(); }
  }
  function planifier() { clearTimeout(liveTimer); liveTimer = setTimeout(writeLive, PC ? 2500 : 8000); }
  function demanderAcces(dir) {
    if (attente || refuse) return; attente = true;
    var geste = async function () {
      document.removeEventListener('pointerdown', geste, true); document.removeEventListener('keydown', geste, true);
      try {
        var ok = (await dir.requestPermission({ mode: 'readwrite' })) === 'granted'; attente = false;
        if (ok) writeLive();
        else { refuse = true; say('Copie automatique arrêtée : autorisez le dossier « ' + dir.name + ' » (bouton « Sauvegarde » en haut).'); }
      } catch (e) { attente = false; }
    };
    document.addEventListener('pointerdown', geste, true); document.addEventListener('keydown', geste, true);
  }
  if (window.LocalDB) LocalDB.onChange(planifier);

  /* ---------- restauration ---------- */
  async function restore(file) {
    var snap;
    try { snap = JSON.parse(await file.text()); } catch (e) { throw new Error('Fichier illisible (ce n\'est pas un .json valide)'); }
    if (!snap || snap.app !== 'mariabag' || !snap.tables) throw new Error('Ce fichier n\'est pas une sauvegarde Maria Bag');
    var total = 0, ordre = TABLES.concat(Object.keys(snap.tables).filter(function (t) { return TABLES.indexOf(t) < 0; }));
    for (var i = 0; i < ordre.length; i++) {
      var rows = snap.tables[ordre[i]]; if (!rows || !rows.length) continue;
      for (var k = 0; k < rows.length; k += 200) {
        var r = await sb.from(ordre[i]).upsert(rows.slice(k, k + 200), { onConflict: 'id' });
        if (r.error) throw new Error(ordre[i] + ' : ' + r.error.message);
      }
      total += rows.length;
    }
    return total;
  }

  /* ---------- fenêtre ---------- */
  var css = '#bkBg{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:300;display:flex;align-items:center;justify-content:center;padding:14px}' +
    '#bkBox{background:#fff;color:#111;border-radius:14px;max-width:520px;width:100%;max-height:92vh;overflow:auto;padding:20px 22px;font:14px/1.45 system-ui,sans-serif}' +
    '#bkBox h3{margin:0 0 4px;font-size:19px}#bkBox p{margin:6px 0;color:#555}' +
    '#bkBox .bk{display:block;width:100%;margin:10px 0 0;padding:11px;border-radius:10px;border:1px solid #000;background:#000;color:#fff;font-weight:700;font-size:14px;cursor:pointer}' +
    '#bkBox .bk.o{background:#fff;color:#000}#bkBox .bk:disabled{opacity:.5;cursor:wait}' +
    '#bkBox .st{background:#f5f1f2;border-radius:10px;padding:10px 12px;margin:12px 0}#bkMsg{margin-top:12px;font-weight:600}';
  var stEl = document.createElement('style'); stEl.textContent = css; document.head.appendChild(stEl);

  async function openBox() {
    if (document.getElementById('bkBg')) return;
    var pc = PC ? await PC.etat().catch(function () { return null; }) : null;
    var dir = canFolder ? await getHandle() : null, autorise = dir ? await perm(dir, false).catch(function () { return false; }) : false;
    var bg = document.createElement('div'); bg.id = 'bkBg';
    bg.innerHTML = '<div id="bkBox"><h3>Sauvegarde des données</h3>' +
      '<p>Vos données sont enregistrées <b>sur cet ordinateur</b> (l’application marche sans internet) et envoyées à la base en ligne dès que la connexion est là' +
      (window.LocalDB ? ' — <b>' + (LocalDB.pending() ? LocalDB.pending() + ' changement(s) en attente d’envoi' : 'tout est synchronisé') + '</b>' : '') + '.</p>' +
      '<div class="st" id="bkSt">' + (pc || autorise ? (probleme || (pc && pc.erreur) ? '<b style="color:#b00020">⚠ Copie automatique en échec : ' + esc(probleme || pc.erreur) + '</b>' : '<b style="color:#1a7f37">✔ Enregistrement automatique actif</b><br>Une copie est écrite sur le PC après chaque changement. Vous n’avez rien à faire.')
        : '<b style="color:#b00020">⚠ Copie automatique sur le disque : pas active</b>') + '<br>Dernière copie : <b>' + fmt(pc ? pc.dernier : lastBackup()) + '</b><br>' +
      (pc ? 'Dossier : <b>' + esc(pc.dossier) + '</b>' : '') +
      (canFolder ? 'Dossier automatique : <b>' + (dir ? dir.name : 'non choisi') + '</b>' + (dir ? (autorise ? ' <span style="color:#1a7f37">✔ autorisé</span>' : ' <span style="color:#b00020">⚠ autorisation à confirmer</span><br>Dans le message du navigateur, choisissez <b>« Autoriser à chaque visite »</b> : il ne le redemandera plus.') : '') : pc ? '' : 'Dossier automatique : indisponible (utilisez le logiciel Windows, Chrome ou Edge)') + '</div>' +
      (window.mariabagPC && !PC ? '<p>💡 La version <b>1.1.0</b> du logiciel Windows enregistre toute seule, sans autorisation. Installez-la une fois par-dessus celle-ci : vos données sont conservées.</p>' : '') +
      (dir && !autorise ? '<button class="bk" id="bkPerm">Autoriser le dossier « ' + dir.name + ' » et sauvegarder</button>' : '') +
      (canFolder ? '<button class="bk o" id="bkDir">' + (dir ? 'Changer le dossier automatique' : 'Choisir un dossier automatique (copie à chaque changement + 1 par jour)') + '</button>' : '') +
      (pc ? '<button class="bk o" id="bkOuv">Ouvrir le dossier des sauvegardes</button><button class="bk o" id="bkPcDir">Changer de dossier</button>' : '') +
      '<button class="bk o" id="bkNow">Copie à emporter (JSON + Excel, pour clé USB)</button>' +
      '<button class="bk o" id="bkRes">Restaurer depuis un fichier .json</button>' +
      (window.LocalDB && LocalDB.suspendreSync ? '<button class="bk o" id="bkSync">' + (LocalDB.syncSuspendue() ? '▶ Reprendre la synchronisation en ligne' : '⏸ Suspendre la synchronisation en ligne (travailler uniquement sur ce PC)') + '</button>' : '') +
      '<input type="file" id="bkFile" accept=".json,application/json" hidden>' +
      '<button class="bk o" id="bkClose">Fermer</button><div id="bkMsg"></div></div>';
    document.body.appendChild(bg);
    var $ = function (s) { return bg.querySelector(s); };
    var msg = function (t, err) { var m = $('#bkMsg'); m.textContent = t; m.style.color = err ? '#b00020' : '#1a7f37'; };
    var busy = function (b) { bg.querySelectorAll('.bk').forEach(function (x) { x.disabled = b; }); };
    var close = function () { bg.remove(); };
    $('#bkClose').onclick = close;
    if ($('#bkSync')) $('#bkSync').onclick = async function () {
      var off = !LocalDB.syncSuspendue();
      if (off && !confirm('Suspendre la synchronisation ?\n\nLe logiciel continue de fonctionner normalement sur ce PC. Vos changements restent en attente et seront envoyés quand vous reprendrez la synchronisation.')) return;
      await LocalDB.suspendreSync(off);
      $('#bkSync').textContent = off ? '▶ Reprendre la synchronisation en ligne' : '⏸ Suspendre la synchronisation en ligne (travailler uniquement sur ce PC)';
      msg(off ? 'Synchronisation suspendue : tout est enregistré sur ce PC.' : 'Synchronisation reprise.');
    };
    bg.addEventListener('click', function (e) { if (e.target === bg) close(); });

    if (pc) {
      $('#bkOuv').onclick = function () { PC.ouvrir(); };
      $('#bkPcDir').onclick = async function () { var r = await PC.choisir(); if (!r) return; await writeLive(); close(); openBox(); };
    }
    $('#bkNow').onclick = async function () {
      busy(true); msg('Sauvegarde en cours…');
      try {
        var n = await backupNow(true);
        var d = canFolder ? await getHandle() : null;
        if (PC || (d && await perm(d, true))) await writeLive();
        msg('✔ ' + n + ' enregistrements sauvegardés. Fichiers dans ' + (PC ? 'le dossier choisi.' : 'votre dossier Téléchargements.'));
      } catch (e) { msg('Échec : ' + e.message, true); }
      busy(false);
    };
    if (canFolder) $('#bkDir').onclick = async function () {
      try {
        var d = await window.showDirectoryPicker({ mode: 'readwrite', id: 'mariabag' });
        await setHandle(d); busy(true); msg('Première copie en cours…');
        refuse = false; await writeToFolder(d); await writeLive();
        msg('✔ Dossier « ' + d.name + ' » activé : le fichier ' + LIVE_FILE + ' est mis à jour après chaque changement, et une copie datée est faite chaque jour.');
        busy(false);
      } catch (e) { if (e.name !== 'AbortError') msg('Échec : ' + e.message, true); busy(false); }
    };
    if ($('#bkPerm')) $('#bkPerm').onclick = async function () {
      busy(true);
      try {
        if (!(await perm(dir, true))) { msg('Autorisation refusée : choisissez à nouveau le dossier avec « Changer le dossier automatique ».', true); busy(false); return; }
        refuse = false; await writeToFolder(dir); await writeLive();
        msg('✔ Dossier « ' + dir.name + ' » autorisé : copie du jour enregistrée.'); $('#bkPerm').remove();
      } catch (e) { msg('Échec : ' + e.message, true); }
      busy(false);
    };
    $('#bkRes').onclick = function () { $('#bkFile').click(); };
    $('#bkFile').onchange = async function (ev) {
      var f = ev.target.files[0]; if (!f) return;
      if (!confirm('Restaurer « ' + f.name + ' » ?\n\nRien n\'est supprimé : les lignes du fichier sont ajoutées ou remplacent celles qui ont le même identifiant. Elles seront aussi envoyées à la base en ligne.')) return;
      busy(true); msg('Restauration en cours…');
      try {
        var n = await restore(f);
        if (window.LocalDB) LocalDB.sync();          // envoi en ligne en arrière-plan (la file est gardée sur le PC)
        msg('✔ ' + n + ' enregistrements restaurés. Rechargement…'); setTimeout(function () { location.reload(); }, 1500);
      }
      catch (e) { msg('Échec : ' + e.message, true); busy(false); }
    };
  }

  /* ---------- bouton dans l'en-tête ---------- */
  function addButton() {
    var out = document.getElementById('bLogout');
    if (!out || document.getElementById('bSave')) return;
    var b = document.createElement('button');
    b.className = 'btn'; b.id = 'bSave'; b.type = 'button'; b.textContent = 'Sauvegarde';
    b.title = 'Copie de sécurité sur le disque de l\'ordinateur';
    out.parentNode.insertBefore(b, out); b.onclick = openBox;
    var s = document.createElement('style'); s.textContent = '@media(max-width:700px){#bSave{display:none}}'; document.head.appendChild(s);
  }
  addButton();

  /* ---------- sauvegarde auto + rappel ---------- */
  var connecte = function () { var app = document.getElementById('app'); return app && !app.classList.contains('hide'); };
  var lancer = function () { if (connecte()) writeLive(); };
  document.addEventListener('mariabag:authenticated', function () { setTimeout(lancer, 3000); });
  setTimeout(lancer, 6000);
  setInterval(lancer, 20 * 60000);                                // logiciel laissé ouvert : nouvelle copie au changement de jour
  document.addEventListener('visibilitychange', function () { if (document.hidden) { if (liveTimer && connecte()) { clearTimeout(liveTimer); writeLive(); } } else lancer(); });
  setTimeout(function () {
    if (!connecte()) return;
    var l = lastBackup();
    if (!l || Date.now() - l > REMIND_DAYS * 86400000) {
      if (window.innerWidth > 700) say('Pensez à sauvegarder vos données : bouton « Sauvegarde » en haut.');
    }
  }, 60000);
})();
