/* ============================================================
   RETARDS À L'ARRIVÉE, en minutes : heure d'arrivée pointée − début de journée habituel de CHAQUE employé.
   La pause 12h-13h n'est pas comptée (arrivée à 13h pour une journée de 8h = 240 min). Aucun retard un jour de repos ou d'absence.
   Affichage seulement : ce temps n'est déjà pas payé (la paie suit les heures travaillées), rien n'est déduit en plus.
   ============================================================ */
function retardMin(p, emp) {
  if (!p || p.absent || !p.heure_debut || !emp) return 0;
  const date = String(p.date_pointage).slice(0, 10), repos = $e('#pt-repos') ? Number($e('#pt-repos').value) : 5;
  if (jourSemaine(date) === repos) return 0;
  const norm = toMin(debutNormal(emp)), arr = Math.min(toMin(p.heure_debut), toMin(finNormale(emp)));
  return arr > norm ? arr - norm - pauseMin(norm, arr, date) : 0;
}
function retardsDe(emp, mois) {
  return POINT_ALL.filter(p => String(p.employe_id) === String(emp.id) && String(p.date_pointage).startsWith(mois || ''))
    .map(p => ({ date: String(p.date_pointage).slice(0, 10), arrivee: String(p.heure_debut || '').slice(0, 5), min: retardMin(p, emp) }))
    .filter(r => r.min > 0).sort((a, b) => a.date.localeCompare(b.date));
}
const totRetard = L => L.reduce((t, r) => t + r.min, 0);
/* Moins d'une heure : en minutes ; à partir de 60 min : en heures (480 → 8 h, 75 → 1 h 15 min) */
function fmtMin(m) { return m >= 60 ? fmtH(m / 60) : m > 0 ? m + ' min' : '\u2014'; }
function htmlRetard(m) { return m > 0 ? '<b style="color:#b3261e">' + fmtMin(m) + '</b>' : '\u2014'; }
function htmlJourRetard(r) { return '<div class="ret-j">' + JOURS[jourSemaine(r.date)] + ' ' + fdE(r.date) + ' : arrivée ' + r.arrivee + ' \u2192 ' + htmlRetard(r.min) + '</div>'; }
/* Ligne « Retards » de la carte d'un employé : total du mois, un clic montre les jours */
function carteRetards(emp, mois, ouvert) {
  const L = retardsDe(emp, mois), t = '<span>Retards à l\u2019arrivée</span>';
  if (!L.length) return '<div class="ep-ret">' + t + '<b class="ok">Aucun</b></div>';
  return '<details class="ep-ret ko" data-emp="' + emp.id + '"' + (ouvert ? ' open' : '') + '><summary>' + t + '<b>' + fmtMin(totRetard(L)) + '</b><small>' + L.length + ' jour' + (L.length > 1 ? 's' : '') + '</small></summary>' + L.map(htmlJourRetard).join('') + '</details>';
}

(function () {
  'use strict';
  const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const lbl = m => MOIS[Number(m.slice(5, 7)) - 1] + ' ' + m.slice(0, 4);
  const nomDe = e => (e.nom + ' ' + (e.prenom || '')).trim();
  const jr = n => n + ' jour' + (n > 1 ? 's' : '');

  window.renderRetards = function () {
    const box = document.getElementById('ret-box'); if (!box) return;
    const mois = curMonth(), ouverts = new Set([...box.querySelectorAll('details[open]')].map(d => d.dataset.emp));
    const L = EMPLOYES.map(e => ({ e, r: retardsDe(e, mois), tous: retardsDe(e) }));
    const M = L.filter(x => x.r.length).sort((a, b) => totRetard(b.r) - totRetard(a.r)), total = M.reduce((t, x) => t + totRetard(x.r), 0);
    let h = '<h3>' + lbl(mois) + ' : jour par jour</h3>';
    h += !M.length ? '<div class="at-empty">Aucun retard ce mois-ci.</div>' :
      '<div class="at-scroll"><table id="ret-mois" class="no-cards" style="min-width:0"><thead><tr><th>Employé</th><th>Jours en retard</th><th>Total du mois</th></tr></thead><tbody>' +
      M.map(x => '<tr><td><details data-emp="' + x.e.id + '"' + (ouverts.has(String(x.e.id)) ? ' open' : '') + '><summary><b>' + escE(nomDe(x.e)) + '</b> <small style="display:inline">(début ' + debutNormal(x.e) + ')</small></summary>' +
        x.r.map(htmlJourRetard).join('') +
        '</details></td><td>' + jr(x.r.length) + '</td><td>' + htmlRetard(totRetard(x.r)) + '</td></tr>').join('') +
      '<tr style="font-weight:700;background:var(--nb)"><td>Total</td><td>' + jr(M.reduce((t, x) => t + x.r.length, 0)) + '</td><td>' + fmtMin(total) + '</td></tr></tbody></table></div>';
    const A = L.filter(x => x.tous.length), ms = [...new Set(A.flatMap(x => x.tous.map(r => r.date.slice(0, 7))))].sort();
    if (A.length) h += '<h3>Mois par mois</h3><div class="at-scroll"><table id="ret-tous" style="min-width:0"><thead><tr><th>Employé</th>' + ms.map(m => '<th>' + lbl(m) + '</th>').join('') + '<th>Total</th></tr></thead><tbody>' +
      A.map(x => '<tr><td><b>' + escE(nomDe(x.e)) + '</b></td>' + ms.map(m => { const r = x.tous.filter(y => y.date.startsWith(m)); return '<td>' + (r.length ? fmtMin(totRetard(r)) + '<small>' + jr(r.length) + '</small>' : '\u2014') + '</td>'; }).join('') + '<td><b>' + fmtMin(totRetard(x.tous)) + '</b></td></tr>').join('') + '</tbody></table></div>';
    box.innerHTML = h;
  };
  window.lignesRetards = mois => EMPLOYES.flatMap(e => retardsDe(e, mois).map(r => ({ Nom: e.nom, 'Prénom': e.prenom || '', Date: fdE(r.date), Jour: JOURS[jourSemaine(r.date)], 'Début habituel': debutNormal(e), 'Arrivée': r.arrivee, 'Retard (min)': r.min, 'Retard': fmtMin(r.min) })));
})();
