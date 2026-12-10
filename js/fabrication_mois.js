/* ============================================================
   MARIA BAG — Fabrication par mois
   Chaque sortie de matières pour une production (Production, fiche Produits, bon de sortie validé
   par le magasinier, fabrication saisie dans le stock simple) compte les pièces du modèle fabriqué.
   Tableau par mois (par modèle ou par atelier) pour comparer la fabrication pendant l'année.
   ============================================================ */
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = n => Math.round(n).toLocaleString('fr-FR').replace(/ | /g, ' ');
  const fd = s => s ? String(s).slice(0, 10).split('-').reverse().join('/') : '';
  const MOIS = ['Janv.', 'Févr.', 'Mars', 'Avr.', 'Mai', 'Juin', 'Juil.', 'Août', 'Sept.', 'Oct.', 'Nov.', 'Déc.'];
  let annee = new Date().getFullYear(), vue = 'modele';

  /* Lit le modèle, le nombre de pièces et l'atelier dans la note de la sortie */
  function lire(note) {
    note = String(note || '').trim(); let m;
    if ((m = note.match(/^Production (.+) × (\d+) pièces(?: → (.+))?$/))) return { modele: m[1], n: +m[2], atelier: m[3] || '' };
    if ((m = note.match(/^Bon de sortie \S+ — (.+) × (\d+)(?: → (.+?))?(?: \(validé par .*\))?$/))) return { modele: m[1], n: +m[2], atelier: m[3] || '' };
    if ((m = note.match(/^Fabrication de (\d+) × (.+)$/))) return { modele: m[2], n: +m[1], atelier: '' };
    return null;
  }
  /* Une production = une validation (même référence, même enregistrement) ; valider deux fois le même bon compte deux fois, comme dans le stock */
  function productions() {
    const mv = window.StockAPI ? StockAPI.mouvements() : [], G = new Map();
    mv.forEach(x => {
      if (x.type !== 'sortie' || x.source !== 'production') return;
      const k = (x.reference || '') + '|' + String(x.created_at || '').slice(0, 19) + '|' + (x.note || '');
      if (!G.has(k)) G.set(k, x);
    });
    const L = [];
    G.forEach(x => { const r = lire(x.note); if (r && r.n > 0) L.push({ date: String(x.date_mvt || '').slice(0, 10), ref: x.reference || '', modele: r.modele.trim(), atelier: r.atelier.trim() || 'Non précisé', n: r.n }); });
    return L.sort((a, b) => b.date.localeCompare(a.date));
  }

  function render() {
    const box = $('#fab-mois'); if (!box) return;
    const all = productions();
    const ans = [...new Set(all.map(p => +p.date.slice(0, 4)).filter(Boolean).concat([new Date().getFullYear()]))].sort((a, b) => b - a);
    if (!ans.includes(annee)) annee = ans[0];
    const L = all.filter(p => +p.date.slice(0, 4) === annee), prec = all.filter(p => +p.date.slice(0, 4) === annee - 1);
    const cle = p => vue === 'atelier' ? p.atelier : p.modele;
    const lignes = new Map(), tot = Array(12).fill(0), totPrec = Array(12).fill(0);
    L.forEach(p => { const m = +p.date.slice(5, 7) - 1; if (!lignes.has(cle(p))) lignes.set(cle(p), Array(12).fill(0)); lignes.get(cle(p))[m] += p.n; tot[m] += p.n; });
    prec.forEach(p => { totPrec[+p.date.slice(5, 7) - 1] += p.n; });
    const T = tot.reduce((a, b) => a + b, 0), TP = totPrec.reduce((a, b) => a + b, 0);
    const actifs = tot.filter(v => v > 0).length, best = tot.indexOf(Math.max(...tot)), max = Math.max(1, ...tot, ...totPrec);
    const rows = [...lignes.entries()].sort((a, b) => b[1].reduce((x, y) => x + y, 0) - a[1].reduce((x, y) => x + y, 0));
    const cell = v => '<td class="n">' + (v ? num(v) : '<span class="fm-0">·</span>') + '</td>';

    let h = '<div class="dh fm-head"><h2>Fabrication par mois</h2><div class="fm-tools">' +
      '<select id="fm-annee">' + ans.map(a => '<option' + (a === annee ? ' selected' : '') + '>' + a + '</option>').join('') + '</select>' +
      '<div class="fm-seg"><button type="button" data-fm="modele" class="' + (vue === 'modele' ? 'on' : '') + '">Par modèle</button><button type="button" data-fm="atelier" class="' + (vue === 'atelier' ? 'on' : '') + '">Par atelier</button></div></div></div>' +
      '<p class="pr-help">Pièces lancées en fabrication, comptées à chaque sortie des matières du stock pour un modèle (bon de sortie validé ou sortie directe).</p>';
    h += '<div class="ct-kpis fm-kpis"><div class="ct-kpi"><span>Pièces ' + annee + '</span><b>' + num(T) + '</b><small>' + L.length + ' production(s)' + (TP ? ' · ' + (annee - 1) + ' : ' + num(TP) : '') + '</small></div>' +
      '<div class="ct-kpi"><span>Moyenne par mois</span><b>' + num(actifs ? T / actifs : 0) + '</b><small>sur ' + actifs + ' mois avec fabrication</small></div>' +
      '<div class="ct-kpi"><span>Meilleur mois</span><b>' + (T ? MOIS[best] : '—') + '</b><small>' + (T ? num(tot[best]) + ' pièces' : '') + '</small></div></div>';
    // barres : total de chaque mois (et l'année précédente en clair)
    h += '<div class="fm-bars" role="img" aria-label="Pièces fabriquées par mois en ' + annee + '">' + tot.map((v, i) => '<div class="fm-b" title="' + MOIS[i] + ' ' + annee + ' : ' + num(v) + ' pièces' + (totPrec[i] ? ' · ' + (annee - 1) + ' : ' + num(totPrec[i]) : '') + '">' +
      '<b>' + (v ? num(v) : '') + '</b><div class="fm-col">' + (TP ? '<i class="fm-p" style="height:' + (totPrec[i] / max * 100) + '%"></i>' : '') + '<i class="fm-c" style="height:' + (v / max * 100) + '%"></i></div><span>' + MOIS[i] + '</span></div>').join('') + '</div>' +
      (TP ? '<div class="fm-leg"><span><i class="fm-c"></i>' + annee + '</span><span><i class="fm-p"></i>' + (annee - 1) + '</span></div>' : '');
    h += '<div class="at-scroll"><table class="fm-t"><thead><tr><th>' + (vue === 'atelier' ? 'Atelier' : 'Modèle') + '</th>' + MOIS.map(m => '<th class="n">' + m + '</th>').join('') + '<th class="n">Total</th></tr></thead><tbody>' +
      (rows.length ? rows.map(([k, v]) => '<tr><td><b>' + esc(k) + '</b></td>' + v.map(cell).join('') + '<td class="n"><b>' + num(v.reduce((a, b) => a + b, 0)) + '</b></td></tr>').join('') : '<tr><td colspan="14" class="at-empty">Aucune production en ' + annee + '.</td></tr>') +
      '</tbody>' + (rows.length ? '<tfoot><tr><td><b>Total</b></td>' + tot.map(v => '<td class="n"><b>' + (v ? num(v) : '') + '</b></td>').join('') + '<td class="n"><b>' + num(T) + '</b></td></tr></tfoot>' : '') + '</table></div>';
    if (L.length) h += '<details class="fm-det"><summary>Détail des ' + L.length + ' production(s) de ' + annee + '</summary><div class="at-scroll"><table><thead><tr><th>Date</th><th>Bon</th><th>Modèle</th><th>Atelier</th><th class="n">Pièces</th></tr></thead><tbody>' +
      L.map(p => '<tr><td>' + fd(p.date) + '</td><td>' + esc(p.ref) + '</td><td>' + esc(p.modele) + '</td><td>' + esc(p.atelier) + '</td><td class="n"><b>' + num(p.n) + '</b></td></tr>').join('') + '</tbody></table></div></details>';
    box.innerHTML = h;
  }

  document.addEventListener('click', e => { const b = e.target.closest('#fab-mois [data-fm]'); if (b) { vue = b.dataset.fm; render(); } });
  document.addEventListener('change', e => { if (e.target.id === 'fm-annee') { annee = +e.target.value; render(); } });
  document.addEventListener('mariabag:stock', render);
  window.renderFabricationMois = render;
})();
