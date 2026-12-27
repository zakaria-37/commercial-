/* ============================================================
   MARIA BAG — Employés : salaire par POINTAGE (heures par jour)
   ============================================================ */

let EMPLOYES = [], ACOMPTES = [], POINTAGES = [], POINT_ALL = [], REMISES = [], CREDITS = [], hsForm = null, hsErr = '', crForm = null, crErr = '';
let curEmploye = null;
let selEmploye = null;
let curAcompte = null;

const $e = s => document.querySelector(s);
const JOURS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];

/* ---------- Utilitaires ---------- */
function escE(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function money(n) {
  return (Number(n) || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' DA';
}
function fmtH(n) {
  const t = Math.round((Number(n) || 0) * 60), h = Math.floor(t / 60), m = t % 60;
  return h + ' h' + (m ? ' ' + String(m).padStart(2, '0') + ' min' : '');
}
function isoE(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function fdE(s) { return s ? s.split('-').reverse().join('/') : ''; }
function curMonth() { return $e('#emp-mois').value || isoE(new Date()).slice(0, 7); }
function toastE(msg) {
  const e = $e('#toastE');
  if (!e) return;
  e.textContent = msg; e.style.display = 'block';
  clearTimeout(toastE.t); toastE.t = setTimeout(() => e.style.display = 'none', 6000);
}
function errMsgE(error) {
  const m = (error && error.message) || String(error);
  if (/schema cache|does not exist|Could not find|column/i.test(m))
    return 'Tables ou colonnes introuvables dans Supabase. Exécutez supabase/employes.sql puis supabase/employes_pointage.sql dans SQL Editor, puis rechargez la page. (' + m + ')';
  if (/row-level security|permission denied|policy/i.test(m))
    return 'Accès refusé par Supabase (RLS). Réexécutez supabase/employes_pointage.sql. (' + m + ')';
  return m;
}

/* ---------- Calendrier ---------- */
function joursDansMois(mois) { const [y, m] = mois.split('-').map(Number); return new Date(y, m, 0).getDate(); }
function jourSemaine(dateStr) { const [y, m, d] = dateStr.split('-').map(Number); return new Date(y, m - 1, d).getDay(); }
function semaineDuMois(dateStr) { return Math.ceil(Number(dateStr.slice(8, 10)) / 7); }
function labelSemaine(n, mois) {
  const fin = joursDansMois(mois);
  return 'Semaine ' + n + ' (' + ((n - 1) * 7 + 1) + '\u2013' + Math.min(n * 7, fin) + ')';
}

/* ---------- Calculs ---------- */
function acomptesDuMois(empId, mois) {
  return ACOMPTES
    .filter(a => String(a.employe_id) === String(empId) && (a.date_acompte || '').startsWith(mois))
    .sort((x, y) => x.date_acompte.localeCompare(y.date_acompte));
}
function pointagesDuMois(empId, mois) {
  return POINTAGES.filter(p => String(p.employe_id) === String(empId) && (p.date_pointage || '').startsWith(mois));
}
function totalAcomptes(empId, mois) { return round2(acomptesDuMois(empId, mois).reduce((s, a) => s + Number(a.montant || 0), 0)); }
function minutesEntre(deb, fin) {
  const [h1, m1] = deb.split(':').map(Number), [h2, m2] = fin.split(':').map(Number);
  return (h2 * 60 + m2) - (h1 * 60 + m1);
}
function toMin(t) { const [h, m] = String(t).slice(0, 5).split(':').map(Number); return h * 60 + m; }
/* Pause 12:00-13:00 : NON comptée dans les heures de travail (sauf le jour de repos) */
const PAUSE_DEB = 12 * 60, PAUSE_FIN = 13 * 60;
function pauseMin(deb, fin, dateStr) {
  const repos = $e('#pt-repos') ? Number($e('#pt-repos').value) : 5;
  if (dateStr && jourSemaine(String(dateStr).slice(0, 10)) === repos) return 0;
  return Math.max(0, Math.min(fin, PAUSE_FIN) - Math.max(deb, PAUSE_DEB));
}
function hrs(p) {
  if (p.heure_debut && p.heure_fin) {
    const deb = toMin(p.heure_debut), fin = toMin(p.heure_fin);
    const m = fin - deb - pauseMin(deb, fin, p.date_pointage);
    return m > 0 ? m / 60 : 0;
  }
  return Number(p.heures || 0);
}
/* Salaire mensuel (facultatif) : un mois complet (tous les jours ouvrés, de l'heure de début habituelle à la fin normale)
   donne exactement ce salaire ; un mois incomplet est payé au prorata des heures normales travaillées.
   Le taux horaire du mois = salaire mensuel ÷ heures prévues du mois. Sans salaire mensuel : taux horaire saisi. */
function heuresParJour(emp) {
  const deb = toMin(debutNormal(emp)), fin = toMin(finNormale(emp));
  return Math.max(0, fin - deb - Math.max(0, Math.min(fin, PAUSE_FIN) - Math.max(deb, PAUSE_DEB))) / 60;
}
function heuresPrevues(emp, mois) {
  const repos = $e('#pt-repos') ? Number($e('#pt-repos').value) : 5, [y, m] = mois.split('-').map(Number), n = new Date(y, m, 0).getDate();
  let j = 0; for (let d = 1; d <= n; d++) if (jourSemaine(mois + '-' + String(d).padStart(2, '0')) !== repos) j++;
  return j * heuresParJour(emp);
}
const estMensuel = emp => Number(emp && emp.salaire_mensuel) > 0;
/* HISTORIQUE DES SALAIRES : salaires_hist = [{ du: 'AAAA-MM', s: salaire }] → le salaire d'un mois est celui en vigueur ce mois-là.
   Une augmentation enregistrée pour décembre ne change pas la paie de novembre. Sans historique : salaire_mensuel. */
function histSal(emp) { return (Array.isArray(emp && emp.salaires_hist) ? emp.salaires_hist : []).filter(h => h && h.du && Number(h.s) > 0).slice().sort((a, b) => String(a.du).localeCompare(String(b.du))); }
function salaireDe(emp, mois) {
  const m = String(mois || isoE(new Date())).slice(0, 7), H = histSal(emp);
  let v = null; H.forEach(h => { if (String(h.du) <= m) v = Number(h.s); });
  return v != null ? v : Number(emp && emp.salaire_mensuel) || 0;
}
/* Paie du mois idéal = paie d'un mois complet (tous les jours ouvrés, journée entière) : salaire mensuel, ou taux horaire × heures prévues du mois */
function moisIdeal(emp, mois) { return estMensuel(emp) ? salaireDe(emp, mois) : round2(Number(emp.taux_horaire || 0) * heuresPrevues(emp, mois)); }
function tauxNormal(emp, mois) {
  if (!estMensuel(emp)) return Number(emp.taux_horaire || 0);
  const hp = heuresPrevues(emp, String(mois || isoE(new Date())).slice(0, 7));
  return hp > 0 ? salaireDe(emp, mois) / hp : Number(emp.taux_horaire || 0);
}
function tauxSup(emp) { return Number(emp.taux_heure_sup) > 0 ? Number(emp.taux_heure_sup) : Number(emp.taux_horaire || 0); }
function finNormale(emp) { return String(emp.heure_fin_normale || '19:00').slice(0, 5); }
/* Début de journée habituel PROPRE à chaque employé (ex : 10:00 pour une journée 10h – 17h) */
function debutNormal(emp) { return String((emp && emp.heure_debut_normale) || '08:00').slice(0, 5); }
function detail(p, emp) {
  if (p.heure_debut && p.heure_fin) {
    const deb = toMin(p.heure_debut), fin = toMin(p.heure_fin), lim = toMin(finNormale(emp));
    if (fin <= deb) return { norm: 0, sup: 0 };
    const finN = Math.min(fin, lim);
    const normMin = Math.max(0, finN - deb - pauseMin(deb, finN, p.date_pointage));
    return { norm: normMin / 60, sup: Math.max(0, fin - Math.max(deb, lim)) / 60 };
  }
  return { norm: Number(p.heures || 0), sup: 0 };
}
function gainPointage(p, emp) {
  const d = detail(p, emp);
  return d.norm * tauxNormal(emp, p.date_pointage) + d.sup * tauxSup(emp);
}
/* Jours d'absence : jour marqué « Absent » (même un jour de repos) + jour ouvré passé sans aucune heure pointée */
function joursAbsents(empId, du, au) {
  const repos = $e('#pt-repos') ? Number($e('#pt-repos').value) : 5, today = isoE(new Date());
  const mine = POINT_ALL.filter(p => String(p.employe_id) === String(empId) && p.date_pointage >= du && p.date_pointage <= au);
  const presents = new Set(mine.filter(p => hrs(p) > 0).map(p => p.date_pointage)), marques = new Set(mine.filter(p => p.absent).map(p => p.date_pointage));
  const out = [];
  for (let [y, m, d] = du.split('-').map(Number), cur = du; cur <= au; d++, cur = isoE(new Date(y, m - 1, d))) {
    if (presents.has(cur)) continue;
    if (marques.has(cur) || (cur <= today && jourSemaine(cur) !== repos)) out.push(cur);
  }
  return out;
}
function heuresDuMois(empId, mois) { return pointagesDuMois(empId, mois).reduce((s, p) => s + hrs(p), 0); }
function heuresNormales(emp, mois) { return pointagesDuMois(emp.id, mois).reduce((s, p) => s + detail(p, emp).norm, 0); }
function heuresSup(emp, mois) { return pointagesDuMois(emp.id, mois).reduce((s, p) => s + detail(p, emp).sup, 0); }
function joursTravailles(empId, mois) { return pointagesDuMois(empId, mois).filter(p => hrs(p) > 0).length; }
function salaireDuMois(emp, mois) { return round2(pointagesDuMois(emp.id, mois).reduce((s, p) => s + gainPointage(p, emp), 0)); }
/* Paie ordinaire (heures normales) et paie des heures supplémentaires, séparées :
   les acomptes se déduisent de la paie ordinaire ; les heures sup sont mises de côté et remises plus tard */
function paieOrdinaire(emp, mois) { return round2(pointagesDuMois(emp.id, mois).reduce((s, p) => s + detail(p, emp).norm * tauxNormal(emp, mois), 0)); }
function paieSup(emp, mois) { return round2(pointagesDuMois(emp.id, mois).reduce((s, p) => s + detail(p, emp).sup * tauxSup(emp), 0)); }
/* Crédit personnel : crédits accordés + soldes de départ − retenues sur salaire = reste dû par l'employé */
function opsCr(empId) { return CREDITS.filter(r => String(r.employe_id) === String(empId)).sort((a, b) => String(b.date_op).localeCompare(String(a.date_op))); }
function crSomme(empId, type) { return round2(opsCr(empId).filter(r => r.type === type).reduce((s, r) => s + Number(r.montant || 0), 0)); }
/* Remboursement direct : l'employé rend l'argent de la main à la main → le crédit diminue SANS toucher au salaire du mois */
function soldeCredit(empId) { return round2(crSomme(empId, 'credit') + crSomme(empId, 'report') - crSomme(empId, 'retenue') - crSomme(empId, 'remboursement')); }
function retenueMois(empId, mois) { return round2(opsCr(empId).filter(r => r.type === 'retenue' && String(r.date_op || '').startsWith(mois)).reduce((s, r) => s + Number(r.montant || 0), 0)); }
function resteSalaire(emp, mois) { return round2(paieOrdinaire(emp, mois) - totalAcomptes(emp.id, mois) - retenueMois(emp.id, mois)); }
/* Heures sup mises de côté, tous mois confondus : gagné + soldes de départ − remises déjà faites */
function supGagnee(emp) { return round2(POINT_ALL.filter(p => String(p.employe_id) === String(emp.id)).reduce((s, p) => s + detail(p, emp).sup * tauxSup(emp), 0)); }
function opsHS(empId) { return REMISES.filter(r => String(r.employe_id) === String(empId)).sort((a, b) => String(b.date_op).localeCompare(String(a.date_op))); }
function supReportee(empId) { return round2(opsHS(empId).filter(r => r.type === 'report').reduce((s, r) => s + Number(r.montant || 0), 0)); }
function supRemise(empId) { return round2(opsHS(empId).filter(r => r.type === 'remise').reduce((s, r) => s + Number(r.montant || 0), 0)); }
function soldeSup(emp) { return round2(supGagnee(emp) + supReportee(emp.id) - supRemise(emp.id)); }
function statut(reste) {
  if (reste > 0) return { txt: '\u00c0 payer', color: 'var(--g)' };
  if (reste === 0) return { txt: 'Sold\u00e9', color: '#555' };
  return { txt: 'Avance en trop', color: 'var(--r)' };
}

/* ---------- Supabase : chargement ---------- */
async function loadEmployes() {
  const e = await sb.from('employes').select('*').order('nom', { ascending: true });
  if (e.error) { showLoadError(e.error); return; }
  EMPLOYES = e.data || [];
  await loadMois();
}

async function loadMois() {
  const mois = curMonth();
  const d1 = mois + '-01', d2 = mois + '-' + String(joursDansMois(mois)).padStart(2, '0');
  const [a, p, pa, rm, cr] = await Promise.all([
    sb.from('acomptes').select('*').gte('date_acompte', d1).lte('date_acompte', d2).order('date_acompte', { ascending: true }),
    sb.from('pointages').select('*').gte('date_pointage', d1).lte('date_pointage', d2),
    sb.from('pointages').select('*'),
    sb.from('remises_hs').select('*'),
    sb.from('credits_employes').select('*')
  ]);
  if (a.error || p.error) { showLoadError(a.error || p.error); return; }
  ACOMPTES = a.data || [];
  POINTAGES = p.data || [];
  POINT_ALL = pa.error ? POINTAGES : (pa.data || []);
  hsErr = rm.error ? (/does not exist|relation|schema cache/i.test(rm.error.message) ? 'Table « remises_hs » introuvable : exécutez supabase/heures_sup.sql dans SQL Editor, puis rechargez la page.' : rm.error.message) : '';
  REMISES = rm.error ? [] : (rm.data || []);
  crErr = cr.error ? (/does not exist|relation|schema cache/i.test(cr.error.message) ? 'Table « credits_employes » introuvable : exécutez supabase/credits_employes.sql dans SQL Editor, puis rechargez la page.' : cr.error.message) : '';
  CREDITS = cr.error ? [] : (cr.data || []);
  renderEmployes();
}

function showLoadError(error) {
  const msg = errMsgE(error);
  toastE('Erreur : ' + msg);
  renderEmployes();
}

/* ---------- Affichage : liste des employés ---------- */
function renderEmployes() {
  const tb = $e('#emp-tbody');
  const q = ($e('#emp-q').value || '').toLowerCase().trim();
  const mois = curMonth();
  const list = EMPLOYES.filter(e =>
    !q ||
    (e.nom || '').toLowerCase().includes(q) ||
    (e.prenom || '').toLowerCase().includes(q) ||
    (e.poste || '').toLowerCase().includes(q)
  );

  renderCartes(list, mois);
  if (!list.length) {
    tb.innerHTML = '<tr><td colspan="10" class="at-empty">Aucun employ\u00e9. Cliquez sur \u00ab\u00a0+ Nouvel employ\u00e9\u00a0\u00bb.</td></tr>';
    renderPanel(false);
    if (typeof renderHSCumul === 'function') renderHSCumul();
  if (typeof renderRetards === 'function') renderRetards();
    return;
  }

  tb.innerHTML = list.map(e => {
    const hn = heuresNormales(e, mois), hs = heuresSup(e, mois), j = joursTravailles(e.id, mois);
    const po = paieOrdinaire(e, mois), ps = paieSup(e, mois), ac = totalAcomptes(e.id, mois), rt = retenueMois(e.id, mois), reste = round2(po - ac - rt), st = statut(reste), solde = soldeSup(e), cred = soldeCredit(e.id);
    return '<tr' + (String(e.id) === String(selEmploye) ? ' style="background:var(--nb)"' : '') + '>' +
      '<td><b>' + escE(e.nom) + '</b> ' + escE(e.prenom) + (e.poste ? '<small>' + escE(e.poste) + '</small>' : '') + '</td>' +
      '<td><b>' + money(moisIdeal(e, mois)) + '</b> / mois<small>' + money(tauxNormal(e, mois)) + ' / h \u00b7 ' + fmtH(heuresPrevues(e, mois)) + ' ce mois \u00b7 Sup : ' + money(tauxSup(e)) + ' / h</small></td>' +
      '<td><b>' + fmtH(hn) + '</b><small>' + j + ' jour' + (j > 1 ? 's' : '') + ' \u00b7 Sup : ' + (hs > 0 ? fmtH(hs) : '\u2014') + '</small></td>' +
      '<td>' + money(po) + '</td>' +
      '<td>' + (ps > 0 ? '<b style="color:#8a5a12">' + money(ps) + '</b><br><small>mise de côté</small>' : '\u2014') + '</td>' +
      '<td>' + money(ac) + (rt > 0 ? '<small style="color:#b3261e">Retenue cr\u00e9dit : ' + money(rt) + '</small>' : '') + '</td>' +
      '<td><b style="color:' + st.color + '">' + money(reste) + '</b><br><small style="color:' + st.color + '">' + st.txt + '</small></td>' +
      '<td>' + (cred > 0.004 ? '<b style="color:#b3261e">' + money(cred) + '</b><small>\u00e0 rembourser</small>' : (cred < -0.004 ? '<small>trop rembours\u00e9 ' + money(-cred) + '</small>' : '<small>\u2014</small>')) + '</td>' +
      '<td>' + (solde > 0.004 ? '<b style="color:#8a5a12">' + money(solde) + '</b>' : '<small>' + (solde < -0.004 ? 'avance ' + money(-solde) : '\u2014') + '</small>') + '</td>' +
      '<td class="emp-act">' +
        '<button class="btn s p" type="button" onclick="openAcomptes(\'' + e.id + '\',\'pointage\')">Pointage</button>' +
        '<button class="btn s" type="button" onclick="openAcomptes(\'' + e.id + '\',\'profil\')">Modifier</button>' +
        '<button class="btn s d" type="button" onclick="removeEmploye(\'' + e.id + '\')">Supprimer</button>' +
      '</td></tr>';
  }).join('') +
  '<tr style="font-weight:700;background:var(--nb)"><td colspan="2">Total</td><td>' +
    fmtH(list.reduce((s, e) => s + heuresNormales(e, mois), 0)) + '<small>' + (tj => tj + ' jour' + (tj > 1 ? 's' : ''))(list.reduce((s, e) => s + joursTravailles(e.id, mois), 0)) + ' \u00b7 Sup : ' + fmtH(list.reduce((s, e) => s + heuresSup(e, mois), 0)) + '</small></td><td>' +
    money(list.reduce((s, e) => s + paieOrdinaire(e, mois), 0)) + '</td><td>' +
    money(list.reduce((s, e) => s + paieSup(e, mois), 0)) + '</td><td>' +
    money(list.reduce((s, e) => s + totalAcomptes(e.id, mois), 0)) + '</td><td>' +
    money(list.reduce((s, e) => s + resteSalaire(e, mois), 0)) + '</td><td>' +
    money(list.reduce((s, e) => s + Math.max(0, soldeCredit(e.id)), 0)) + '</td><td>' +
    money(list.reduce((s, e) => s + Math.max(0, soldeSup(e)), 0)) + '</td><td></td></tr>';

  renderPanel(false);
  if (typeof renderHSCumul === 'function') renderHSCumul();
  if (typeof renderRetards === 'function') renderRetards();
}

/* ---------- Formulaire employé : afficher / cacher ---------- */
function showFormEmploye(id) {
  curEmploye = id || null;
  const emp = id ? EMPLOYES.find(x => String(x.id) === String(id)) : null;
  $e('#emp-form-title').textContent = emp ? 'Modifier l\u2019employ\u00e9' : 'Nouvel employ\u00e9';
  $e('#emp-nom').value       = emp ? (emp.nom || '') : '';
  $e('#emp-prenom').value    = emp ? (emp.prenom || '') : '';
  $e('#emp-poste').value     = emp ? (emp.poste || '') : '';
  $e('#emp-taux').value      = emp ? (emp.taux_horaire || '') : '';
  if ($e('#emp-salaire')) $e('#emp-salaire').value = emp ? (moisIdeal(emp, curMonth()) || '') : '';
  if ($e('#emp-sal-hist')) { const H = emp ? histSal(emp) : [], MO = m => m === '2000-01' ? 'avant' : m.split('-').reverse().join('/');
    $e('#emp-sal-hist').innerHTML = emp ? 'Un nouveau salaire s\u2019applique <b>\u00e0 partir du mois affich\u00e9 (' + curMonth().split('-').reverse().join('/') + ')</b> ; les mois pr\u00e9c\u00e9dents gardent l\u2019ancien salaire.' + (H.length > 1 ? ' Historique : ' + H.map(h => (h.du === '2000-01' ? 'avant' : '\u00e0 partir de ' + MO(h.du)) + ' ' + money(h.s)).join(' \u2192 ') : '') : ''; }
  lienSalaire();
  $e('#emp-taux-sup').value  = emp ? (emp.taux_heure_sup || '') : '';
  $e('#emp-fin-normale').value = emp ? (String(emp.heure_fin_normale || '19:00').slice(0, 5)) : '19:00';
  if ($e('#emp-debut-normal')) $e('#emp-debut-normal').value = emp ? debutNormal(emp) : '08:00';
  $e('#emp-notes').value     = emp ? (emp.notes || '') : '';
  $e('#emp-form').style.display = 'block';
  $e('#emp-nom').focus();
}

function hideFormEmploye() {
  curEmploye = null;
  $e('#emp-form').style.display = 'none';
  // formulaire ouvert dans le profil : on revient au résumé
  if ($e('#ep-form-slot') && $e('#ep-form-slot').contains($e('#emp-form'))) { epRendreForm(); epOnglet('resume'); }
}
// Alias utilisé par le bouton Annuler dans le HTML
function cancelFormEmploye() { hideFormEmploye(); }

/* Formulaire : « Paie du mois idéal » et « Taux horaire » sont liés (l'un calcule l'autre avec les heures prévues du mois affiché) */
function hpForm() { return heuresPrevues({ heure_debut_normale: ($e('#emp-debut-normal') && $e('#emp-debut-normal').value) || '08:00', heure_fin_normale: $e('#emp-fin-normale').value || '19:00' }, curMonth()); }
function lienSalaire(src) {
  const hp = hpForm(), sal = $e('#emp-salaire'), tx = $e('#emp-taux'), h = $e('#emp-sal-hint'); if (!sal || !tx) return;
  if (src === 'sal' && hp > 0) tx.value = sal.value ? round2(parseFloat(sal.value) / hp) : '';
  if (src === 'taux') sal.value = tx.value ? round2(parseFloat(tx.value) * hp) : '';
  if (h) h.textContent = 'Mois de ' + curMonth().split('-').reverse().join('/') + ' : ' + fmtH(hp) + ' prévues (tous les jours ouvrés, journée complète). Le salaire du mois idéal est payé en entier pour un mois complet, au prorata sinon.';
}
['emp-salaire', 'emp-taux', 'emp-fin-normale', 'emp-debut-normal'].forEach(id => { const el = document.getElementById(id); if (el) el.addEventListener('input', () => lienSalaire(id === 'emp-salaire' ? 'sal' : id === 'emp-taux' ? 'taux' : 'sal')); });

/* ---------- Sauvegarde employé ---------- */
async function saveEmploye() {
  const nom = $e('#emp-nom').value.trim();
  const prenom = $e('#emp-prenom').value.trim();
  const poste = $e('#emp-poste').value.trim();
  const salaire = parseFloat(($e('#emp-salaire') || {}).value) || 0;
  let taux = parseFloat($e('#emp-taux').value) || 0;
  const tauxS = parseFloat($e('#emp-taux-sup').value) || 0;   // 0 = utiliser le taux normal (colonne NOT NULL)
  const finNorm = $e('#emp-fin-normale').value || '19:00';
  const debNorm = ($e('#emp-debut-normal') && $e('#emp-debut-normal').value) || '08:00';
  if (toMin(finNorm) <= toMin(debNorm)) { toastE('La fin de journée doit être après le début.'); return; }
  const notes = $e('#emp-notes').value.trim();

  if (!nom) { toastE('Le nom est obligatoire.'); return; }
  // salaire du mois idéal : l'employé est payé au mois ; le taux enregistré est celui du mois affiché (il sert aux heures sup si leur taux est vide)
  if (salaire > 0) { const hp = heuresPrevues({ heure_debut_normale: debNorm, heure_fin_normale: finNorm }, curMonth()); if (hp > 0) taux = round2(salaire / hp); }
  if (taux <= 0) { toastE('Indiquez un taux horaire ou un salaire mensuel.'); return; }

  const payload = { nom, prenom, poste, salaire_mensuel: salaire, taux_horaire: taux, taux_heure_sup: tauxS, heure_fin_normale: finNorm, heure_debut_normale: debNorm, notes };
  // salaire changé : il s'applique À PARTIR du mois affiché, les mois d'avant gardent l'ancien salaire
  const ancien = curEmploye ? EMPLOYES.find(x => String(x.id) === String(curEmploye)) : null, moisA = curMonth();
  if (ancien && salaire > 0 && Math.abs(salaireDe(ancien, moisA) - salaire) > 0.004) {
    let H = histSal(ancien);
    if (!H.length && Number(ancien.salaire_mensuel) > 0) H = [{ du: '2000-01', s: Number(ancien.salaire_mensuel) }];
    H = H.filter(h => String(h.du) < moisA).concat([{ du: moisA, s: salaire }]);
    payload.salaires_hist = H;
    // le salaire « actuel » reste le dernier de l'historique (utile si on modifie un mois passé)
    payload.salaire_mensuel = salaire;
  }

  let res;
  if (curEmploye) {
    res = await sb.from('employes').update(payload).eq('id', curEmploye).select();
  } else {
    res = await sb.from('employes').insert([payload]).select();
  }

  if (res.error) { toastE('Erreur : ' + errMsgE(res.error)); return; }

  toastE(curEmploye ? 'Employ\u00e9 modifi\u00e9 avec succ\u00e8s.' : 'Employ\u00e9 ajout\u00e9 avec succ\u00e8s.');
  hideFormEmploye();
  await loadEmployes();
}

/* ---------- Suppression employé ---------- */
async function removeEmploye(id) {
  const emp = EMPLOYES.find(x => String(x.id) === String(id));
  if (!emp) return;
  if (!confirm('Supprimer l\u2019employ\u00e9 ' + emp.nom + ' ' + (emp.prenom || '') + ' ?\nTous ses pointages et acomptes seront aussi supprim\u00e9s.')) return;

  // Supprimer pointages et acomptes d'abord
  await sb.from('pointages').delete().eq('employe_id', id);
  await sb.from('acomptes').delete().eq('employe_id', id);
  const res = await sb.from('employes').delete().eq('id', id);
  if (res.error) { toastE('Erreur : ' + errMsgE(res.error)); return; }

  if (String(selEmploye) === String(id)) closeAcomptes();
  toastE('Employ\u00e9 supprim\u00e9.');
  await loadEmployes();
}

/* ---------- Panneau pointage + acomptes ---------- */
function openAcomptes(id, tab) {
  if (String(selEmploye) !== String(id)) { hsForm = null; crForm = null; }
  selEmploye = id; curAcompte = null;
  $e('#ac-montant').value = ''; $e('#ac-note').value = '';
  $e('#ac-submit').textContent = 'Ajouter l\u2019acompte';
  const mois = curMonth(), today = isoE(new Date());
  $e('#ac-date').value = today.startsWith(mois) ? today : mois + '-01';
  if ($e('#fp-du')) { const fin = mois + '-' + String(joursDansMois(mois)).padStart(2, '0'); $e('#fp-du').value = mois + '-01'; $e('#fp-au').value = today.startsWith(mois) ? today : fin; }
  const em = EMPLOYES.find(x => String(x.id) === String(id));
  if (em && $e('#pt-debut')) { $e('#pt-debut').value = debutNormal(em); $e('#pt-fin').value = finNormale(em); }
  document.body.classList.add('ep-on');
  renderEmployes();
  epOnglet(tab || 'resume');
}

function closeAcomptes() {
  epRendreForm(); $e('#emp-form').style.display = 'none'; curEmploye = null;
  selEmploye = null; curAcompte = null; hsForm = null; crForm = null;
  $e('#ac-panel').style.display = 'none';
  document.body.classList.remove('ep-on');
  renderEmployes();
}

/* ---------- PROFIL EMPLOYÉ (presque plein écran) : onglets ---------- */
let epTab = 'resume';
function epOnglet(t) {
  epTab = t;
  document.querySelectorAll('#ep-tabs [data-ept]').forEach(b => b.classList.toggle('on', b.dataset.ept === t));
  document.querySelectorAll('#ac-panel [data-epp]').forEach(p => p.classList.toggle('on', p.dataset.epp === t));
  if (t === 'profil' && selEmploye) {
    const slot = $e('#ep-form-slot'), f = $e('#emp-form');
    if (slot && f && !slot.contains(f)) slot.appendChild(f);
    showFormEmploye(selEmploye);
  } else if ($e('#ep-form-slot') && $e('#ep-form-slot').contains($e('#emp-form'))) { epRendreForm(); $e('#emp-form').style.display = 'none'; curEmploye = null; }
  if (t === 'acomptes') setTimeout(() => { const m = $e('#ac-montant'); if (m && !m.value) m.focus(); }, 60);
  if (t === 'pointage') setTimeout(() => { const r = document.getElementById('pd-' + isoE(new Date())); if (r) { r.closest('tr').classList.add('ep-today'); r.closest('tr').scrollIntoView({ block: 'center' }); } }, 60);
  const b = $e('#ac-panel .ep-body'); if (b && t !== 'pointage') b.scrollTop = 0;
}
// remet le formulaire employé à sa place d'origine (sous la barre d'outils)
function epRendreForm() { const f = $e('#emp-form'), st = $e('#emp-stats'); if (f && st && !st.nextElementSibling?.isSameNode(f)) st.after(f); }
function epMois(d) {
  const [y, m] = curMonth().split('-').map(Number), dt = new Date(y, m - 1 + d, 1);
  $e('#emp-mois').value = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0');
  loadMois();
}
document.addEventListener('click', ev => { const b = ev.target.closest('#ep-tabs [data-ept]'); if (b) epOnglet(b.dataset.ept); });
document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && document.body.classList.contains('ep-on') && !document.querySelector('.fm-bg,#pr-bg')) closeAcomptes(); });
$e('#ac-panel').addEventListener('click', ev => { if (ev.target.id === 'ac-panel') closeAcomptes(); });

/* « Présent aujourd'hui » directement depuis la carte (heures habituelles) */
async function epPresentAuj(id) {
  const em = EMPLOYES.find(x => String(x.id) === String(id)) || {};
  const today = isoE(new Date()), deb = debutNormal(em), fin = finNormale(em);
  const r = await sb.from('pointages').upsert([{ employe_id: id, date_pointage: today, heure_debut: deb, heure_fin: fin, heures: Math.min(24, round2(hrs({ date_pointage: today, heure_debut: deb, heure_fin: fin }))), absent: false }], { onConflict: 'employe_id,date_pointage' });
  if (r.error) { toastE('Erreur : ' + errMsgE(r.error)); return; }
  const e = EMPLOYES.find(x => String(x.id) === String(id));
  toastE('\u2714 ' + (e ? e.nom : '') + ' point\u00e9 pr\u00e9sent aujourd\u2019hui (' + deb + ' \u2013 ' + fin + ').');
  await loadMois();
}

/* ---------- Cartes des employés ---------- */
function renderCartes(list, mois) {
  const box = $e('#emp-cards'); if (!box) return;
  const today = isoE(new Date()), moisCourant = today.startsWith(mois);
  // chiffres du mois (tous les employés affichés)
  const st = $e('#emp-stats');
  if (st) {
    const tot = f => list.reduce((s, e) => s + f(e), 0);
    const pres = moisCourant ? list.filter(e => POINTAGES.some(p => String(p.employe_id) === String(e.id) && p.date_pointage === today && hrs(p) > 0)).length : null;
    st.innerHTML = '<div class="at-stat"><span>Employ\u00e9s</span><b>' + list.length + '</b>' + (pres != null ? '<small>' + pres + ' point\u00e9' + (pres > 1 ? 's' : '') + ' aujourd\u2019hui</small>' : '') + '</div>' +
      '<div class="at-stat"><span>Paie ordinaire du mois</span><b>' + money(tot(e => paieOrdinaire(e, mois))) + '</b></div>' +
      '<div class="at-stat"><span>Acomptes vers\u00e9s</span><b>' + money(tot(e => totalAcomptes(e.id, mois))) + '</b></div>' +
      '<div class="at-stat"><span>Reste \u00e0 payer</span><b style="color:var(--g)">' + money(tot(e => resteSalaire(e, mois))) + '</b></div>' +
      '<div class="at-stat"><span>H. sup \u00e0 remettre</span><b style="color:#8a5a12">' + money(tot(e => Math.max(0, soldeSup(e)))) + '</b></div>' +
      '<div class="at-stat"><span>Cr\u00e9dits perso \u00e0 rembourser</span><b style="color:#b3261e">' + money(tot(e => Math.max(0, soldeCredit(e.id)))) + '</b></div>';
  }
  if (!list.length) { box.innerHTML = '<div class="card at-empty">' + (EMPLOYES.length ? 'Aucun employ\u00e9 ne correspond \u00e0 la recherche.' : 'Aucun employ\u00e9. Cliquez sur \u00ab\u00a0+ Nouvel employ\u00e9\u00a0\u00bb.') + '</div>'; return; }
  const retOuv = new Set([...box.querySelectorAll('details.ep-ret[open]')].map(d => d.dataset.emp));
  box.innerHTML = list.map(e => {
    const hn = heuresNormales(e, mois), hs = heuresSup(e, mois), j = joursTravailles(e.id, mois);
    const po = paieOrdinaire(e, mois), ac = totalAcomptes(e.id, mois), rt = retenueMois(e.id, mois), reste = round2(po - ac - rt), stt = statut(reste), solde = soldeSup(e), cred = soldeCredit(e.id);
    const pa = POINTAGES.find(p => String(p.employe_id) === String(e.id) && p.date_pointage === today);
    const auj = !moisCourant ? '' : pa && pa.absent ? '<span class="ep-auj ko">\u2716 Absent aujourd\u2019hui</span>'
      : pa && hrs(pa) > 0 ? '<span class="ep-auj ok">\u2714 Point\u00e9 aujourd\u2019hui' + (pa.heure_debut ? ' \u00b7 ' + String(pa.heure_debut).slice(0, 5) + ' \u2013 ' + String(pa.heure_fin || '').slice(0, 5) : '') + '</span>'
      : '<button type="button" class="ep-auj go" onclick="epPresentAuj(\'' + e.id + '\')" title="Pointer pr\u00e9sent aujourd\u2019hui avec les heures habituelles">\u23f1 Pr\u00e9sent aujourd\u2019hui</button>';
    const nom = ((e.nom || '') + ' ' + (e.prenom || '')).trim();
    return '<div class="ep-card">' +
      '<div class="ep-ch" onclick="openAcomptes(\'' + e.id + '\')"><div class="ep-av">' + escE(nom.charAt(0).toUpperCase() || '?') + '</div><div class="ep-cn"><b>' + escE(nom) + '</b><small>' + escE(e.poste || 'Employ\u00e9') + ' \u00b7 ' + money(moisIdeal(e, mois)) + ' / mois</small></div><span class="ep-st" style="color:' + stt.color + '">' + stt.txt + '</span></div>' +
      auj +
      '<div class="ep-cg">' +
        '<div><span>Heures</span><b>' + fmtH(hn) + '</b><small>' + j + ' jour' + (j > 1 ? 's' : '') + (hs > 0 ? ' \u00b7 sup ' + fmtH(hs) : '') + '</small></div>' +
        '<div><span>Paie ordinaire</span><b>' + money(po) + '</b><small>sur ' + money(moisIdeal(e, mois)) + '</small></div>' +
        '<div><span>Acomptes</span><b>' + money(ac) + '</b>' + (rt > 0 ? '<small>+ retenue ' + money(rt) + '</small>' : '<small>&nbsp;</small>') + '</div>' +
        '<div class="ep-reste"><span>Reste \u00e0 payer</span><b style="color:' + stt.color + '">' + money(reste) + '</b></div>' +
        '<div><span>Cr\u00e9dit perso</span><b' + (cred > 0.004 ? ' style="color:#b3261e"' : '') + '>' + (Math.abs(cred) > 0.004 ? money(Math.abs(cred)) : '\u2014') + '</b>' + (cred < -0.004 ? '<small>trop rembours\u00e9</small>' : '') + '</div>' +
        '<div><span>H. sup \u00e0 remettre</span><b' + (solde > 0.004 ? ' style="color:#8a5a12"' : '') + '>' + (Math.abs(solde) > 0.004 ? money(Math.abs(solde)) : '\u2014') + '</b>' + (solde < -0.004 ? '<small>avance</small>' : '') + '</div>' +
      '</div>' +
      carteRetards(e, mois, retOuv.has(String(e.id))) +
      '<div class="ep-ca">' +
        '<button type="button" class="btn s p" onclick="openAcomptes(\'' + e.id + '\',\'pointage\')">\ud83d\udd52 Pointage</button>' +
        '<button type="button" class="btn s" onclick="openAcomptes(\'' + e.id + '\',\'acomptes\')">\ud83d\udcb5 Acompte</button>' +
        '<button type="button" class="btn s" onclick="openAcomptes(\'' + e.id + '\',\'credit\')">\ud83d\udcb3 Cr\u00e9dit</button>' +
        '<button type="button" class="btn s" onclick="openAcomptes(\'' + e.id + '\',\'hs\')">\u23f1 H. sup</button>' +
        '<button type="button" class="btn s" onclick="openAcomptes(\'' + e.id + '\',\'fiche\')">\ud83d\udcc4 Fiche de paie</button>' +
        '<button type="button" class="btn s" onclick="openAcomptes(\'' + e.id + '\',\'profil\')">\u270f\ufe0f Profil</button>' +
        '<button type="button" class="btn s ep-open" onclick="openAcomptes(\'' + e.id + '\')">Ouvrir le profil \u2192</button>' +
      '</div></div>';
  }).join('');
}

function renderPanel(skipGrid) {
  const panel = $e('#ac-panel');
  const emp = EMPLOYES.find(x => String(x.id) === String(selEmploye));
  if (!emp) { panel.style.display = 'none'; document.body.classList.remove('ep-on'); return; }
  panel.style.display = 'flex'; document.body.classList.add('ep-on');
  const mois = curMonth(), taux = tauxNormal(emp, mois);
  const items = acomptesDuMois(emp.id, mois);
  const jours = joursTravailles(emp.id, mois);
  const po = paieOrdinaire(emp, mois), ps = paieSup(emp, mois), ac = totalAcomptes(emp.id, mois), rt = retenueMois(emp.id, mois);
  const reste = round2(po - ac - rt), st = statut(reste);
  const nbSem = Math.ceil(joursDansMois(mois) / 7);
  const nbAbs = joursAbsents(emp.id, mois + '-01', mois + '-' + String(joursDansMois(mois)).padStart(2, '0')).length;

  $e('#ac-title').textContent = (emp.nom + ' ' + (emp.prenom || '')).trim();
  if ($e('#ep-av')) {
    $e('#ep-av').textContent = (emp.nom || '?').trim().charAt(0).toUpperCase();
    $e('#ep-sub').textContent = [emp.poste, money(moisIdeal(emp, mois)) + ' / mois', money(taux) + ' / h', 'journée ' + debutNormal(emp) + ' \u2013 ' + finNormale(emp) + ' (' + fmtH(heuresParJour(emp)) + ')'].filter(Boolean).join(' \u00b7 ');
    const MO = ['janvier', 'f\u00e9vrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'ao\u00fbt', 'septembre', 'octobre', 'novembre', 'd\u00e9cembre'], [yy, mm] = mois.split('-').map(Number);
    $e('#ep-mois-l').textContent = MO[mm - 1] + ' ' + yy;
    const rest = round2(paieOrdinaire(emp, mois) - totalAcomptes(emp.id, mois) - retenueMois(emp.id, mois)), stt = statut(rest), sl = soldeSup(emp), cr = soldeCredit(emp.id);
    $e('#ep-kpis').innerHTML = '<div><span>Heures du mois</span><b>' + fmtH(heuresNormales(emp, mois)) + '</b><small>' + jours + ' jour' + (jours > 1 ? 's' : '') + ' \u00b7 sup ' + (heuresSup(emp, mois) > 0 ? fmtH(heuresSup(emp, mois)) : '\u2014') + '</small></div>' +
      '<div><span>Paie ordinaire</span><b>' + money(paieOrdinaire(emp, mois)) + '</b><small>sur ' + money(moisIdeal(emp, mois)) + ' (' + fmtH(heuresPrevues(emp, mois)) + ' pr\u00e9vues)</small></div>' +
      '<div><span>Acomptes</span><b>' + money(totalAcomptes(emp.id, mois)) + '</b>' + (retenueMois(emp.id, mois) > 0 ? '<small>+ retenue cr\u00e9dit ' + money(retenueMois(emp.id, mois)) + '</small>' : '') + '</div>' +
      '<div class="ep-k1"><span>Reste \u00e0 payer</span><b style="color:' + stt.color + '">' + money(rest) + '</b><small>' + stt.txt + '</small></div>' +
      '<div><span>Cr\u00e9dit perso</span><b' + (cr > 0.004 ? ' style="color:#b3261e"' : '') + '>' + money(Math.abs(cr)) + '</b><small>' + (cr > 0.004 ? '\u00e0 rembourser' : cr < -0.004 ? 'trop rembours\u00e9' : 'aucun') + '</small></div>' +
      '<div><span>H. sup \u00e0 remettre</span><b style="color:#8a5a12">' + money(Math.abs(sl)) + '</b><small>' + (sl < -0.004 ? 'avance' : 'mises de c\u00f4t\u00e9') + '</small></div>';
  }

  const hn = heuresNormales(emp, mois), hs = heuresSup(emp, mois);
  let resume =
    '<div class="at-stat"><span>Taux horaire normal</span><b>' + money(taux) + '</b></div>' +
    '<div class="at-stat"><span>Taux heure sup</span><b>' + money(tauxSup(emp)) + '</b></div>' +
    '<div class="at-stat"><span>Heures normales (' + jours + ' jour' + (jours > 1 ? 's' : '') + ', jusqu\u2019\u00e0 ' + finNormale(emp) + ')</span><b>' + fmtH(hn) + '</b></div>' +
    '<div class="at-stat"><span>Heures suppl\u00e9mentaires</span><b>' + (hs > 0 ? fmtH(hs) : '\u2014') + '</b></div>' +
    '<div class="at-stat"><span>Jours d\u2019absence</span><b style="color:' + (nbAbs ? '#b3261e' : 'inherit') + '">' + nbAbs + '</b></div>' +
    (rs => '<div class="at-stat"><span>Retards \u00e0 l\u2019arriv\u00e9e' + (rs.length ? ' (' + rs.length + ' jour' + (rs.length > 1 ? 's' : '') + ')' : '') + '</span><b' + (rs.length ? ' style="color:#b3261e"' : '') + '>' + fmtMin(totRetard(rs)) + '</b></div>')(retardsDe(emp, mois)) +
    '<div class="at-stat"><span>Paie ordinaire du mois</span><b>' + money(po) + '</b></div>' +
    '<div class="at-stat"><span>Paie heures sup (mise de c\u00f4t\u00e9)</span><b style="color:#8a5a12">' + money(ps) + '</b></div>' +
    '<div class="at-stat"><span>Acomptes d\u00e9j\u00e0 vers\u00e9s</span><b>' + money(ac) + '</b></div>' +
    (rt > 0 ? '<div class="at-stat"><span>Retenue cr\u00e9dit personnel (ce mois)</span><b style="color:#b3261e">' + money(rt) + '</b></div>' : '') +
    '<div class="at-stat"><span>Reste \u00e0 payer (paie ordinaire) \u2014 ' + st.txt + '</span><b style="color:' + st.color + '">' + money(reste) + '</b></div>';
  if (taux === 0) resume += '<div class="at-stat" style="grid-column:1/-1;color:var(--r)">\u26a0 Le taux horaire est \u00e0 0\u00a0DA : cliquez sur \u00ab\u00a0Modifier\u00a0\u00bb pour l\u2019indiquer.</div>';
  if (hs > 0 && !(Number(emp.taux_heure_sup) > 0)) resume += '<div class="at-stat" style="grid-column:1/-1;color:var(--r)">\u26a0 Le taux des heures suppl\u00e9mentaires n\u2019est pas d\u00e9fini : elles sont pay\u00e9es au taux normal. Cliquez sur \u00ab\u00a0Modifier\u00a0\u00bb pour l\u2019indiquer.</div>';
  if (reste < 0) resume += '<div class="at-stat" style="grid-column:1/-1;color:var(--r)">\u26a0 L\u2019employ\u00e9 a re\u00e7u ' + money(-reste) + ' de plus que sa paie ordinaire du mois.</div>';
  $e('#ac-resume').innerHTML = resume;

  if (!skipGrid) renderGrid(emp, mois);

  // Récapitulatif par semaine
  let cumul = 0, rows = '', totHn = 0, totHs = 0, totG = 0, totS = 0, totA = 0;
  for (let s = 1; s <= nbSem; s++) {
    let hN = 0, hS = 0, gain = 0, gainS = 0;
    pointagesDuMois(emp.id, mois).filter(p => semaineDuMois(p.date_pointage) === s).forEach(p => {
      const d = detail(p, emp); hN += d.norm; hS += d.sup; gain += d.norm * tauxNormal(emp, p.date_pointage); gainS += d.sup * tauxSup(emp);
    });
    gain = round2(gain); gainS = round2(gainS);
    const a = round2(items.filter(x => semaineDuMois(x.date_acompte) === s).reduce((t, x) => t + Number(x.montant || 0), 0));
    cumul = round2(cumul + gain - a); totHn += hN; totHs += hS; totG += gain; totS += gainS; totA += a;
    rows += '<tr><td>' + labelSemaine(s, mois) + '</td><td>' + (hN ? fmtH(hN) : '\u2014') + '</td><td>' + (hS ? fmtH(hS) : '\u2014') + '</td><td>' + (gain ? money(gain) : '\u2014') + '</td><td>' + (gainS ? money(gainS) : '\u2014') + '</td><td>' + (a ? money(a) : '\u2014') + '</td><td>' + money(cumul) + '</td></tr>';
  }
  if (rt > 0) { cumul = round2(cumul - rt); totA += rt; rows += '<tr><td>Retenue cr\u00e9dit personnel</td><td></td><td></td><td></td><td></td><td>' + money(rt) + '</td><td>' + money(cumul) + '</td></tr>'; }
  rows += '<tr style="font-weight:700;background:var(--nb)"><td>Total du mois</td><td>' + fmtH(totHn) + '</td><td>' + fmtH(totHs) + '</td><td>' + money(totG) + '</td><td>' + money(totS) + '</td><td>' + money(totA) + '</td><td style="color:' + st.color + '">' + money(reste) + '</td></tr>';
  $e('#ac-semaines').innerHTML = rows;

  renderHS(emp, mois, ps);
  renderCredit(emp, mois);

  // Détail des acomptes
  $e('#ac-liste').innerHTML = items.length ? items.map(a =>
    '<tr><td><b>' + escE(emp.nom) + '</b></td><td>' + escE(emp.prenom) + '</td><td>' + fdE(a.date_acompte) + '</td><td>' + labelSemaine(semaineDuMois(a.date_acompte), mois).split(' (')[0] + '</td><td>' + money(a.montant) + '</td><td>' + escE(a.note) + '</td>' +
    '<td><button class="btn s" type="button" onclick="editAcompte(\'' + a.id + '\')">Modifier</button> ' +
    '<button class="btn s d" type="button" onclick="removeAcompte(\'' + a.id + '\')">Supprimer</button></td></tr>'
  ).join('') : '<tr><td colspan="7" class="at-empty">Aucun acompte ce mois-ci.</td></tr>';
}

/* ---------- Heures supplémentaires mises de côté ---------- */
function renderHS(emp, mois, psMois) {
  const box = $e('#hs-box'); if (!box) return;
  if (hsErr) { box.innerHTML = '<div class="at-stat" style="color:var(--r)">' + escE(hsErr) + '</div>'; return; }
  const gag = supGagnee(emp), rep = supReportee(emp.id), rem = supRemise(emp.id), solde = round2(gag + rep - rem), ops = opsHS(emp.id);
  let h = '<h2>Heures suppl\u00e9mentaires mises de c\u00f4t\u00e9</h2>' +
    '<p class="pr-help">La paie des heures sup n\u2019est <b>pas vers\u00e9e avec le salaire</b> : elle est gard\u00e9e pour l\u2019employ\u00e9, puis remise plus tard. Enregistrez ici chaque remise.</p>' +
    '<div class="at-stats">' +
      '<div class="at-stat"><span>Heures sup du mois</span><b style="color:#8a5a12">' + money(psMois) + '</b></div>' +
      '<div class="at-stat"><span>Total gagn\u00e9 (depuis le d\u00e9but)</span><b>' + money(gag) + '</b>' + (rep ? '<small>+ ' + money(rep) + ' mis de c\u00f4t\u00e9 avant la plateforme</small>' : '') + '</div>' +
      '<div class="at-stat"><span>D\u00e9j\u00e0 remis</span><b>' + money(rem) + '</b></div>' +
      '<div class="at-stat"><span>' + (solde < 0 ? 'Avance en trop' : 'Reste \u00e0 remettre') + '</span><b style="color:' + (solde < 0 ? 'var(--r)' : '#8a5a12') + '">' + money(Math.abs(solde)) + '</b></div></div>';
  if (hsForm) {
    h += '<form id="hs-form" class="at-form" style="display:block"><h3 style="margin-top:0">' + (hsForm.report ? 'Solde de d\u00e9part (d\u00e9j\u00e0 mis de c\u00f4t\u00e9 avant la plateforme)' : 'Remettre des heures sup \u00e0 ' + escE(emp.nom)) + '</h3>' +
      '<div class="at-fields"><label>Date<input id="hs-date" type="date" value="' + isoE(new Date()) + '"></label><label>Montant (DA) *<input id="hs-montant" type="number" min="0" step="0.01" inputmode="decimal" value="' + (hsForm.report ? '' : (solde > 0 ? solde : '')) + '" required></label><label>Note<input id="hs-note" maxlength="150" placeholder="Facultatif"></label></div>' +
      '<div class="at-actions"><button class="btn p" type="submit">Enregistrer</button><button class="btn" type="button" onclick="hsFermer()">Annuler</button></div></form>';
  } else {
    h += '<div class="at-actions"><button class="btn p" type="button" onclick="hsOuvrir(false)">Remettre des heures sup</button><button class="btn" type="button" onclick="hsOuvrir(true)">Solde de d\u00e9part</button></div>';
  }
  h += ops.length ? '<div class="at-scroll"><table style="min-width:0"><thead><tr><th>Date</th><th>Type</th><th>Montant</th><th>Note</th><th></th></tr></thead><tbody>' +
    ops.map(r => '<tr><td>' + fdE(r.date_op) + '</td><td>' + (r.type === 'report' ? 'Solde de d\u00e9part' : 'Remise') + '</td><td><b>' + money(r.montant) + '</b></td><td>' + escE(r.note || '') + '</td><td><button class="btn s d" type="button" onclick="hsSupprimer(\'' + r.id + '\')">Supprimer</button></td></tr>').join('') + '</tbody></table></div>' : '';
  box.innerHTML = h;
}
function hsOuvrir(report) { hsForm = { report: !!report }; const emp = EMPLOYES.find(x => String(x.id) === String(selEmploye)); if (emp) renderHS(emp, curMonth(), paieSup(emp, curMonth())); const m = $e('#hs-montant'); if (m) m.focus(); }
function hsFermer() { hsForm = null; renderPanel(true); }
async function hsEnregistrer() {
  const emp = EMPLOYES.find(x => String(x.id) === String(selEmploye)); if (!emp || !hsForm) return;
  const montant = parseFloat($e('#hs-montant').value) || 0, date = $e('#hs-date').value;
  if (montant <= 0) { toastE('Le montant doit \u00eatre sup\u00e9rieur \u00e0 0.'); return; }
  if (!date) { toastE('La date est obligatoire.'); return; }
  if (!hsForm.report && montant > soldeSup(emp) + 0.004 && !confirm('Ce montant (' + money(montant) + ') d\u00e9passe le reste \u00e0 remettre (' + money(Math.max(0, soldeSup(emp))) + ').\nContinuer ?')) return;
  const r = await sb.from('remises_hs').insert([{ employe_id: emp.id, date_op: date, type: hsForm.report ? 'report' : 'remise', montant: round2(montant), note: $e('#hs-note').value.trim() }]).select();
  if (r.error) { toastE('Erreur : ' + errMsgE(r.error)); return; }
  REMISES.push(r.data[0]); hsForm = null;
  toastE(hsForm === null && r.data[0].type === 'report' ? 'Solde de d\u00e9part enregistr\u00e9.' : 'Remise enregistr\u00e9e : ' + money(montant));
  renderPanel(true); renderEmployes();
}
async function hsSupprimer(id) {
  if (!confirm('Supprimer cette op\u00e9ration ? Le reste \u00e0 remettre sera recalcul\u00e9.')) return;
  const r = await sb.from('remises_hs').delete().eq('id', id);
  if (r.error) { toastE('Erreur : ' + errMsgE(r.error)); return; }
  REMISES = REMISES.filter(x => String(x.id) !== String(id)); renderPanel(true); renderEmployes();
}
document.addEventListener('submit', ev => { if (ev.target.id === 'hs-form') { ev.preventDefault(); hsEnregistrer(); } });

/* ---------- Crédit personnel de l'employé (hors travail) ---------- */
function renderCredit(emp, mois) {
  const box = $e('#cr-box'); if (!box) return;
  if (crErr) { box.innerHTML = '<div class="at-stat" style="color:var(--r)">' + escE(crErr) + '</div>'; return; }
  const cr = crSomme(emp.id, 'credit'), rep = crSomme(emp.id, 'report'), ret = crSomme(emp.id, 'retenue'), remb = crSomme(emp.id, 'remboursement'), solde = soldeCredit(emp.id), ops = opsCr(emp.id), rt = retenueMois(emp.id, mois);
  const T = { credit: 'Cr\u00e9dit accord\u00e9', retenue: 'Retenue sur salaire', report: 'Solde de d\u00e9part', remboursement: 'Remboursement direct (hors salaire)' };
  let h = '<h2>Cr\u00e9dit personnel</h2><p class="pr-help">Argent que vous avancez \u00e0 l\u2019employ\u00e9 <b>en dehors du travail</b> (mariage, urgence\u2026). Il se rembourse de deux fa\u00e7ons : la <b>retenue sur salaire</b> (d\u00e9duite du reste \u00e0 payer du mois) ou le <b>remboursement direct</b> (l\u2019employ\u00e9 rend l\u2019argent, le salaire n\u2019est pas touch\u00e9). Dans les deux cas, le cr\u00e9dit diminue automatiquement.</p>' +
    '<div class="at-stats"><div class="at-stat"><span>Cr\u00e9dits accord\u00e9s' + (rep ? ' (+ ' + money(rep) + ' avant la plateforme)' : '') + '</span><b>' + money(cr + rep) + '</b></div>' +
    '<div class="at-stat"><span>D\u00e9j\u00e0 rembours\u00e9</span><b>' + money(ret + remb) + '</b>' + (remb ? '<small>dont ' + money(ret) + ' sur salaire et ' + money(remb) + ' en direct</small>' : '') + '</div>' +
    '<div class="at-stat"><span>Retenue ce mois-ci</span><b>' + money(rt) + '</b></div>' +
    '<div class="at-stat"><span>' + (solde < 0 ? 'Trop rembours\u00e9' : 'Reste \u00e0 rembourser') + '</span><b style="color:' + (solde > 0.004 ? '#b3261e' : solde < -0.004 ? '#8a5a12' : '#1e6e32') + '">' + money(Math.abs(solde)) + '</b></div></div>';
  if (crForm) {
    const t = crForm.type, aff = escE(emp.nom), reste = round2(paieOrdinaire(emp, mois) - totalAcomptes(emp.id, mois) - rt);
    h += '<form id="cr-form" class="at-form" style="display:block"><h3 style="margin-top:0">' + (t === 'credit' ? 'Nouveau cr\u00e9dit pour ' + aff : t === 'retenue' ? 'Retenue sur le salaire de ' + aff + ' (' + mois.split('-').reverse().join('/') + ')' : t === 'remboursement' ? 'Remboursement direct de ' + aff + ' (sans toucher au salaire)' : 'Solde de d\u00e9part (cr\u00e9dit d\u00fb avant la plateforme)') + '</h3>' +
      '<div class="at-fields"><label>Date<input id="cr-date" type="date" value="' + (t === 'retenue' && !isoE(new Date()).startsWith(mois) ? mois + '-' + String(joursDansMois(mois)).padStart(2, '0') : isoE(new Date())) + '"></label>' +
      '<label>Montant (DA) *<input id="cr-montant" type="number" min="0" step="0.01" inputmode="decimal" required value="' + (t === 'retenue' && solde > 0 ? Math.min(solde, Math.max(0, reste)) : '') + '"></label>' +
      (t === 'remboursement' ? '<label>Mode<select id="cr-mode"><option>Esp\u00e8ces</option><option>Ch\u00e8que</option><option>Virement</option></select></label>' : '') +
      '<label>Note<input id="cr-note" maxlength="150" placeholder="' + (t === 'credit' ? 'Ex : mariage, urgence\u2026' : 'Facultatif') + '"></label></div>' +
      (t === 'remboursement' ? '<p class="pr-help" style="margin:4px 0">Cr\u00e9dit \u00e0 rembourser : <b>' + money(Math.max(0, solde)) + '</b>. Le salaire du mois reste inchang\u00e9.</p>' : '') +
      (t === 'retenue' ? '<p class="pr-help" style="margin:4px 0">Reste \u00e0 payer ce mois avant retenue : <b>' + money(reste + 0) + '</b> \u00b7 cr\u00e9dit \u00e0 rembourser : <b>' + money(Math.max(0, solde)) + '</b></p>' : '') +
      '<div class="at-actions"><button class="btn p" type="submit">Enregistrer</button><button class="btn" type="button" onclick="crFermer()">Annuler</button></div></form>';
  } else h += '<div class="at-actions"><button class="btn p" type="button" onclick="crOuvrir(\'credit\')">+ Accorder un cr\u00e9dit</button><button class="btn" type="button" onclick="crOuvrir(\'retenue\')">Retenue sur le salaire du mois</button><button class="btn" type="button" onclick="crOuvrir(\'remboursement\')">Remboursement direct</button><button class="btn" type="button" onclick="crOuvrir(\'report\')">Solde de d\u00e9part</button></div>';
  h += ops.length ? '<div class="at-scroll"><table style="min-width:0"><thead><tr><th>Date</th><th>Type</th><th>Montant</th><th>Note</th><th></th></tr></thead><tbody>' +
    ops.map(r => { const moins = r.type === 'retenue' || r.type === 'remboursement'; return '<tr><td>' + fdE(r.date_op) + '</td><td>' + (T[r.type] || r.type) + '</td><td><b style="color:' + (moins ? '#1e6e32' : '#b3261e') + '">' + (moins ? '\u2212 ' : '+ ') + money(r.montant) + '</b></td><td>' + escE(r.note || '') + '</td><td><button class="btn s d" type="button" onclick="crSupprimer(\'' + r.id + '\')">Supprimer</button></td></tr>'; }).join('') + '</tbody></table></div>' : '';
  box.innerHTML = h;
}
function crOuvrir(type) { crForm = { type }; const emp = EMPLOYES.find(x => String(x.id) === String(selEmploye)); if (emp) renderCredit(emp, curMonth()); const m = $e('#cr-montant'); if (m) { m.focus(); m.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }
function crFermer() { crForm = null; renderPanel(true); }
async function crEnregistrer() {
  const emp = EMPLOYES.find(x => String(x.id) === String(selEmploye)); if (!emp || !crForm) return;
  const montant = parseFloat($e('#cr-montant').value) || 0, date = $e('#cr-date').value, type = crForm.type;
  if (montant <= 0) { toastE('Le montant doit \u00eatre sup\u00e9rieur \u00e0 0.'); return; }
  if (!date) { toastE('La date est obligatoire.'); return; }
  if (type === 'remboursement' && montant > soldeCredit(emp.id) + 0.004 && !confirm('Ce remboursement (' + money(montant) + ') d\u00e9passe le cr\u00e9dit \u00e0 rembourser (' + money(Math.max(0, soldeCredit(emp.id))) + ').\nContinuer ?')) return;
  if (type === 'retenue' && montant > soldeCredit(emp.id) + 0.004 && !confirm('Cette retenue (' + money(montant) + ') d\u00e9passe le cr\u00e9dit \u00e0 rembourser (' + money(Math.max(0, soldeCredit(emp.id))) + ').\nContinuer ?')) return;
  const r = await sb.from('credits_employes').insert([{ employe_id: emp.id, date_op: date, type, montant: round2(montant), note: [type === 'remboursement' && $e('#cr-mode') ? $e('#cr-mode').value : '', $e('#cr-note').value.trim()].filter(Boolean).join(' \u00b7 ') }]).select();
  if (r.error) { toastE('Erreur : ' + errMsgE(r.error)); return; }
  CREDITS.push(r.data[0]); crForm = null;
  toastE(type === 'credit' ? 'Cr\u00e9dit enregistr\u00e9 : ' + money(montant) : type === 'retenue' ? 'Retenue enregistr\u00e9e : ' + money(montant) + ' \u2014 d\u00e9duite du salaire.' : type === 'remboursement' ? 'Remboursement enregistr\u00e9 : ' + money(montant) + ' \u2014 le salaire n\u2019est pas touch\u00e9.' : 'Solde de d\u00e9part enregistr\u00e9.');
  renderPanel(true); renderEmployes();
}
async function crSupprimer(id) {
  if (!confirm('Supprimer cette op\u00e9ration ? Le cr\u00e9dit et le reste \u00e0 payer seront recalcul\u00e9s.')) return;
  const r = await sb.from('credits_employes').delete().eq('id', id);
  if (r.error) { toastE('Erreur : ' + errMsgE(r.error)); return; }
  CREDITS = CREDITS.filter(x => String(x.id) !== String(id)); renderPanel(true); renderEmployes();
}
document.addEventListener('submit', ev => { if (ev.target.id === 'cr-form') { ev.preventDefault(); crEnregistrer(); } });

/* ---------- Grille de pointage ---------- */
function renderGrid(emp, mois) {
  const map = {};
  pointagesDuMois(emp.id, mois).forEach(p => { map[p.date_pointage] = p; });
  let html = '';
  for (let d = 1; d <= joursDansMois(mois); d++) {
    const date = mois + '-' + String(d).padStart(2, '0');
    const p = map[date], dt = p ? detail(p, emp) : { norm: 0, sup: 0 }, abs = !!(p && p.absent);
    const ancien = !!(p && !p.absent && !p.heure_debut && !p.heure_fin && Number(p.heures) > 0);   // heures saisies sans horaires (ancienne version)
    const deb = p && p.heure_debut ? String(p.heure_debut).slice(0, 5) : '';
    const fin = p && p.heure_fin ? String(p.heure_fin).slice(0, 5) : '';
    html += '<tr' + (jourSemaine(date) === 5 ? ' class="j-ven"' : '') + (abs ? ' style="background:#fdecea"' : ancien ? ' style="background:#fff4d6" title="Heures saisies sans horaires : indiquez le d\u00e9but et la fin, ou cliquez sur Effacer"' : '') + '><td>' + fdE(date) + '</td><td>' + JOURS[jourSemaine(date)] + '</td><td>S' + semaineDuMois(date) + '</td>' +
      '<td><input id="pd-' + date + '" type="time" value="' + deb + '" oninput="ptChange(\'' + date + '\')" onchange="ptChange(\'' + date + '\')" onblur="ptFlush(\'' + date + '\')"></td>' +
      '<td><input id="pf-' + date + '" type="time" value="' + fin + '" oninput="ptChange(\'' + date + '\')" onchange="ptChange(\'' + date + '\')" onblur="ptFlush(\'' + date + '\')"></td>' +
      '<td id="ret-' + date + '">' + htmlRetard(retardMin(p, emp)) + '</td>' +
      '<td id="norm-' + date + '">' + (abs ? '<b style="color:#b3261e">Absent</b>' : dt.norm > 0 ? fmtH(dt.norm) + (ancien ? '<small style="display:block;color:#8a5a12">sans horaires</small>' : '') : '\u2014') + '</td>' +
      '<td id="sup-' + date + '">' + (dt.sup > 0 ? fmtH(dt.sup) : '\u2014') + '</td>' +
      '<td id="gain-' + date + '">' + money(p ? round2(gainPointage(p, emp)) : 0) + '</td>' +
      '<td><button class="btn s" type="button" onclick="quickPointage(\'' + date + '\', true)">Pr\u00e9sent</button> ' +
      '<button class="btn s' + (abs ? ' d' : '') + '" type="button" onclick="absentPointage(\'' + date + '\')">Absent</button> ' +
      '<button class="btn s" type="button" onclick="quickPointage(\'' + date + '\', false)">Effacer</button></td></tr>';
  }
  $e('#pt-grid').innerHTML = html;
}

/* Marquer un jour « Absent » : enregistré (apparaît sur la fiche de paie), sans heures */
async function absentPointage(date) {
  if (!selEmploye) return;
  clearTimeout(PT_TIMERS[date]); delete PT_TIMERS[date];
  const existing = POINTAGES.find(p => String(p.employe_id) === String(selEmploye) && p.date_pointage === date);
  const payload = { employe_id: selEmploye, date_pointage: date, heure_debut: null, heure_fin: null, heures: 0, absent: true };
  let res;
  if (existing) {
    res = await sb.from('pointages').update(payload).eq('id', existing.id).select();
    if (!res.error && res.data && res.data[0]) { const i = POINTAGES.findIndex(p => String(p.id) === String(existing.id)); if (i !== -1) POINTAGES[i] = res.data[0]; }
  } else {
    res = await sb.from('pointages').insert([payload]).select();
    if (!res.error && res.data && res.data[0]) POINTAGES.push(res.data[0]);
  }
  if (res.error) { toastE('Erreur pointage : ' + errMsgE(res.error)); return; }
  POINT_ALL = POINT_ALL.filter(p => !(String(p.employe_id) === String(selEmploye) && p.date_pointage === date)); if (res.data && res.data[0]) POINT_ALL.push(res.data[0]);
  const emp = EMPLOYES.find(x => String(x.id) === String(selEmploye)); renderGrid(emp, curMonth()); renderPanel(true); renderEmployes();
  toastE('Absence enregistr\u00e9e le ' + fdE(date) + '.');
}

/* Saisie des heures : on n'enregistre pas à chaque chiffre tapé (« 1 » donne 01:00, une heure « reculée » qui faisait bugger),
   mais quand la saisie est terminée (1,5 s sans toucher, ou en quittant la case). */
const PT_TIMERS = {};
function ptChange(date) { clearTimeout(PT_TIMERS[date]); PT_TIMERS[date] = setTimeout(() => savePointage(date), 1500); }
function ptFlush(date) { if (PT_TIMERS[date]) { clearTimeout(PT_TIMERS[date]); delete PT_TIMERS[date]; savePointage(date); } }

/* ---------- Sauvegarde d'un pointage ---------- */
async function savePointage(date) {
  if (!selEmploye) return;
  const deb = $e('#pd-' + date) ? $e('#pd-' + date).value : '';
  const fin = $e('#pf-' + date) ? $e('#pf-' + date).value : '';
  const emp = EMPLOYES.find(x => String(x.id) === String(selEmploye));
  if (!emp) return;
  clearTimeout(PT_TIMERS[date]); delete PT_TIMERS[date];
  // fin avant le début : saisie en cours ou erreur, on n'enregistre pas (la valeur reste dans la case pour être corrigée)
  if (deb && fin && toMin(fin) <= toMin(deb)) { toastE('L\u2019heure de fin (' + fin + ') doit \u00eatre apr\u00e8s l\u2019heure de d\u00e9but (' + deb + ').'); return; }

  if (!deb && !fin) {
    // Supprimer le pointage si les deux champs sont vides
    await sb.from('pointages').delete().eq('employe_id', selEmploye).eq('date_pointage', date);
    const idx = POINTAGES.findIndex(p => String(p.employe_id) === String(selEmploye) && p.date_pointage === date);
    if (idx !== -1) POINTAGES.splice(idx, 1);
  } else {
    const existing = POINTAGES.find(p => String(p.employe_id) === String(selEmploye) && p.date_pointage === date);
    const payload = { employe_id: selEmploye, date_pointage: date, heure_debut: deb || null, heure_fin: fin || null, absent: false };
    let res;
    if (existing) {
      res = await sb.from('pointages').update(payload).eq('id', existing.id).select();
      if (!res.error && res.data && res.data[0]) {
        const idx = POINTAGES.findIndex(p => String(p.id) === String(existing.id));
        if (idx !== -1) POINTAGES[idx] = res.data[0];
      }
    } else {
      res = await sb.from('pointages').insert([payload]).select();
      if (!res.error && res.data && res.data[0]) POINTAGES.push(res.data[0]);
    }
    if (res.error) { toastE('Erreur pointage : ' + errMsgE(res.error)); return; }
  }

  { const cur = POINTAGES.find(p => String(p.employe_id) === String(selEmploye) && p.date_pointage === date); POINT_ALL = POINT_ALL.filter(p => !(String(p.employe_id) === String(selEmploye) && p.date_pointage === date)); if (cur) POINT_ALL.push(cur); }
  // Mise à jour en live de la ligne
  const updatedEmp = EMPLOYES.find(x => String(x.id) === String(selEmploye));
  const updatedP = POINTAGES.find(p => String(p.employe_id) === String(selEmploye) && p.date_pointage === date);
  const dt = updatedP ? detail(updatedP, updatedEmp) : { norm: 0, sup: 0 };
  if ($e('#ret-' + date)) $e('#ret-' + date).innerHTML = htmlRetard(retardMin(updatedP, updatedEmp));
  if ($e('#norm-' + date)) $e('#norm-' + date).textContent = updatedP && updatedP.absent ? 'Absent' : dt.norm > 0 ? fmtH(dt.norm) : '\u2014';
  if ($e('#sup-' + date)) $e('#sup-' + date).textContent = dt.sup > 0 ? fmtH(dt.sup) : '\u2014';
  if ($e('#gain-' + date)) $e('#gain-' + date).textContent = money(updatedP ? round2(gainPointage(updatedP, updatedEmp)) : 0);

  renderPanel(true);
  renderEmployes();
}

/* ---------- Pointage rapide ---------- */
async function quickPointage(date, present) {
  if (!selEmploye) return;
  if (!present) {
    // Effacer
    if ($e('#pd-' + date)) $e('#pd-' + date).value = '';
    if ($e('#pf-' + date)) $e('#pf-' + date).value = '';
    await savePointage(date);
    return;
  }
  // Remplir avec les heures habituelles
  const deb = $e('#pt-debut') ? ($e('#pt-debut').value || '08:00') : '08:00';
  const fin = $e('#pt-fin') ? ($e('#pt-fin').value || '19:00') : '19:00';
  if ($e('#pd-' + date)) $e('#pd-' + date).value = deb;
  if ($e('#pf-' + date)) $e('#pf-' + date).value = fin;
  await savePointage(date);
}

/* ---------- Remplir les jours vides jusqu'à aujourd'hui ---------- */
async function fillMois() {
  if (!selEmploye) { toastE('Ouvrez d\u2019abord le pointage d\u2019un employ\u00e9.'); return; }
  const mois = curMonth(), today = isoE(new Date());
  const deb = ($e('#pt-debut') && $e('#pt-debut').value) || '08:00';
  const fin = ($e('#pt-fin') && $e('#pt-fin').value) || '19:00';
  const repos = $e('#pt-repos') ? Number($e('#pt-repos').value) : 5;
  if (minutesEntre(deb, fin) <= 0) { toastE('Heures habituelles invalides.'); return; }

  // dernier jour à remplir : fin du mois si passé, aujourd'hui si mois courant, rien si futur
  const mAuj = today.slice(0, 7);
  const dernier = mois < mAuj ? joursDansMois(mois) : (mois === mAuj ? Number(today.slice(8, 10)) : 0);
  const deja = new Set(pointagesDuMois(selEmploye, mois).map(p => p.date_pointage));

  const rows = [];
  for (let d = 1; d <= dernier; d++) {
    const date = mois + '-' + String(d).padStart(2, '0');
    if (deja.has(date) || jourSemaine(date) === repos) continue;
    const h = hrs({ date_pointage: date, heure_debut: deb, heure_fin: fin });
    rows.push({ employe_id: selEmploye, date_pointage: date, heure_debut: deb, heure_fin: fin, heures: Math.min(24, round2(h)) });
  }
  if (!rows.length) { toastE('Aucun jour vide \u00e0 remplir.'); return; }

  const res = await sb.from('pointages').upsert(rows, { onConflict: 'employe_id,date_pointage' });
  if (res.error) { toastE('Erreur : ' + errMsgE(res.error)); return; }
  toastE(rows.length + ' jour(s) remplis.');
  await loadMois();
}

/* ---------- Acomptes ---------- */
async function saveAcompte() {
  if (!selEmploye) return;
  const date = $e('#ac-date').value;
  const montant = parseFloat($e('#ac-montant').value) || 0;
  const note = $e('#ac-note').value.trim();

  if (!date) { toastE('La date est obligatoire.'); return; }
  if (montant <= 0) { toastE('Le montant doit \u00eatre sup\u00e9rieur \u00e0 0.'); return; }

  const payload = { employe_id: selEmploye, date_acompte: date, montant, note };
  let res;
  if (curAcompte) {
    res = await sb.from('acomptes').update(payload).eq('id', curAcompte).select();
    if (!res.error && res.data && res.data[0]) {
      const idx = ACOMPTES.findIndex(a => String(a.id) === String(curAcompte));
      if (idx !== -1) ACOMPTES[idx] = res.data[0];
    }
  } else {
    res = await sb.from('acomptes').insert([payload]).select();
    if (!res.error && res.data && res.data[0]) ACOMPTES.push(res.data[0]);
  }

  if (res.error) { toastE('Erreur : ' + errMsgE(res.error)); return; }

  toastE(curAcompte ? 'Acompte modifi\u00e9.' : 'Acompte ajout\u00e9.');
  curAcompte = null;
  $e('#ac-montant').value = ''; $e('#ac-note').value = '';
  $e('#ac-submit').textContent = 'Ajouter l\u2019acompte';
  renderPanel(true);
  renderEmployes();
}

function editAcompte(id) {
  const a = ACOMPTES.find(x => String(x.id) === String(id));
  if (!a) return;
  curAcompte = id;
  $e('#ac-date').value = a.date_acompte || '';
  $e('#ac-montant').value = a.montant || '';
  $e('#ac-note').value = a.note || '';
  $e('#ac-submit').textContent = 'Modifier l\u2019acompte';
  $e('#ac-montant').focus();
}

async function removeAcompte(id) {
  if (!confirm('Supprimer cet acompte ?')) return;
  const res = await sb.from('acomptes').delete().eq('id', id);
  if (res.error) { toastE('Erreur : ' + errMsgE(res.error)); return; }
  const idx = ACOMPTES.findIndex(a => String(a.id) === String(id));
  if (idx !== -1) ACOMPTES.splice(idx, 1);
  if (String(curAcompte) === String(id)) {
    curAcompte = null;
    $e('#ac-montant').value = ''; $e('#ac-note').value = '';
    $e('#ac-submit').textContent = 'Ajouter l\u2019acompte';
  }
  toastE('Acompte supprim\u00e9.');
  renderPanel(true);
  renderEmployes();
}

/* ---------- Export Excel ---------- */
function exportEmployes() {
  if (typeof XLSX === 'undefined') { toastE('Biblioth\u00e8que Excel non charg\u00e9e.'); return; }
  const mois = curMonth(), nj = joursDansMois(mois), nbSem = Math.ceil(nj / 7);
  const rows = EMPLOYES.map(e => {
    const its = acomptesDuMois(e.id, mois);
    const r = { Nom: e.nom, 'Pr\u00e9nom': e.prenom || '', Poste: e.poste || '', 'Taux horaire': Number(e.taux_horaire || 0), 'Taux heure sup': tauxSup(e),
                'Jours travaill\u00e9s': joursTravailles(e.id, mois), 'Jours en retard': retardsDe(e, mois).length, 'Retard total (min)': totRetard(retardsDe(e, mois)), 'Retard total': fmtMin(totRetard(retardsDe(e, mois))), 'Heures normales': round2(heuresNormales(e, mois)), 'Heures sup': round2(heuresSup(e, mois)), 'Paie ordinaire': paieOrdinaire(e, mois), 'Paie heures sup (mise de c\u00f4t\u00e9)': paieSup(e, mois) };
    for (let s = 1; s <= nbSem; s++)
      r['Acompte S' + s] = round2(its.filter(a => semaineDuMois(a.date_acompte) === s).reduce((t, a) => t + Number(a.montant || 0), 0));
    r['Total acomptes'] = totalAcomptes(e.id, mois);
    r['Retenue cr\u00e9dit perso'] = retenueMois(e.id, mois);
    r['Cr\u00e9dit perso restant d\u00fb'] = soldeCredit(e.id);
    r['Reste \u00e0 payer'] = resteSalaire(e, mois);
    r['Statut'] = statut(r['Reste \u00e0 payer']).txt;
    r['Heures sup \u00e0 remettre (cumul)'] = soldeSup(e);
    return r;
  });
  const pts = EMPLOYES.map(e => {
    const r = { Nom: e.nom, 'Pr\u00e9nom': e.prenom || '' };
    const m = {}; pointagesDuMois(e.id, mois).forEach(p => { m[Number(p.date_pointage.slice(8, 10))] = round2(hrs(p)); });
    for (let d = 1; d <= nj; d++) r[String(d)] = m[d] ?? '';
    r['Total heures'] = round2(heuresDuMois(e.id, mois));
    return r;
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Salaires ' + mois);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pts), 'Pointage ' + mois);
  { const rt = lignesRetards(mois); if (rt.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rt), 'Retards ' + mois); }
  XLSX.writeFile(wb, 'MARIA-BAG_salaires_' + mois + '.xlsx');
}

/* ---------- Événements ---------- */
$e('#emp-mois').value = isoE(new Date()).slice(0, 7);
$e('#emp-mois').addEventListener('change', loadMois);
$e('#emp-q').addEventListener('input', () => renderEmployes());
$e('#ac-form').addEventListener('submit', ev => { ev.preventDefault(); saveAcompte(); });

document.addEventListener('mariabag:authenticated', loadEmployes);
if (!document.getElementById('app').classList.contains('hide')) loadEmployes();