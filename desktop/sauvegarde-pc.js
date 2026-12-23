/* ============================================================
   MARIA BAG — enregistrement automatique sur le disque du PC
   Le logiciel écrit lui-même les fichiers : aucune autorisation, aucun bouton.
   - MariaBag_donnees_actuelles.json : réécrit après chaque changement
   - MariaBag_sauvegarde_AAAA-MM-JJ.json : une copie par jour (les 30 dernières sont gardées)
   Dossier : Documents\MARIA BAG\Sauvegardes (peut être changé dans la fenêtre « Sauvegarde »)
   ============================================================ */
const fs = require('fs'), path = require('path');
const ACTUEL = 'MariaBag_donnees_actuelles.json', JOURS = 30;
const p2 = n => String(n).padStart(2, '0');
const jour = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());

module.exports = ({ dossierReglages, dossierDefaut }) => {
  const REGL = path.join(dossierReglages, 'sauvegarde.json');
  const lire = () => { try { return JSON.parse(fs.readFileSync(REGL, 'utf8')) || {}; } catch (e) { return {}; } };
  const garder = o => { fs.mkdirSync(dossierReglages, { recursive: true }); fs.writeFileSync(REGL, JSON.stringify({ ...lire(), ...o })); };
  const dossier = () => lire().dossier || dossierDefaut;
  const etat = () => { const r = lire(); return { dossier: dossier(), dernier: r.dernier || 0, erreur: r.erreur || '' }; };

  // écrit à côté puis remplace : une coupure de courant ne laisse jamais un fichier à moitié écrit
  function poser(f, txt) {
    const tmp = f + '.tmp', h = fs.openSync(tmp, 'w');
    try { fs.writeFileSync(h, txt); fs.fsyncSync(h); } finally { fs.closeSync(h); }
    try { fs.renameSync(tmp, f); } catch (e) { fs.copyFileSync(tmp, f); fs.rmSync(tmp, { force: true }); }      // fichier retenu par l'antivirus
  }
  const lignes = s => Object.values(s.tables).reduce((n, t) => n + (Array.isArray(t) ? t.length : 0), 0);

  function ecrire(txt) {
    try {
      const s = JSON.parse(txt); if (!s || s.app !== 'mariabag' || !s.tables) throw new Error('données inattendues');
      const n = lignes(s); if (!n) return { ...etat(), ignore: true };                                        // logiciel pas encore rempli : ne rien remplacer
      const d = dossier(), actuel = path.join(d, ACTUEL), now = new Date();
      fs.mkdirSync(d, { recursive: true });
      // beaucoup moins de données qu'avant : l'ancien fichier est mis de côté au lieu d'être remplacé
      const avant = lire().lignes || 0;
      if (avant > 100 && n < avant / 2 && fs.existsSync(actuel)) fs.copyFileSync(actuel, path.join(d, 'MariaBag_ancien_' + jour(now) + '_' + p2(now.getHours()) + 'h' + p2(now.getMinutes()) + '.json'));
      poser(actuel, txt);
      poser(path.join(d, 'MariaBag_sauvegarde_' + jour(now) + '.json'), txt);
      const l = fs.readdirSync(d).filter(f => /^MariaBag_sauvegarde_\d{4}-\d\d-\d\d\.json$/.test(f)).sort();
      while (l.length > JOURS) fs.rmSync(path.join(d, l.shift()), { force: true });
      garder({ dernier: Date.now(), lignes: n, erreur: '' });
    } catch (e) { try { garder({ erreur: String(e && e.message || e) }); } catch (x) { /* disque plein */ } return { ...etat(), erreur: String(e && e.message || e) }; }
    return etat();
  }
  return { ecrire, etat, choisir: d => { garder({ dossier: d, lignes: 0 }); return etat(); } };
};
