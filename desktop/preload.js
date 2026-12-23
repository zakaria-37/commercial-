/* Pont minimal et sûr entre la page et le logiciel :
   - rendre le clavier à la page (défaut de Windows : après confirm() / alert(), on ne peut plus écrire dans les cases)
   - enregistrer automatiquement une copie des données dans le dossier des sauvegardes (noms de fichiers fixés par le logiciel) */
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('mariabagPC', {
  rendreClavier: () => ipcRenderer.send('rendre-clavier'),
  sauvegarde: {
    ecrire: txt => ipcRenderer.invoke('sauv-ecrire', txt),
    etat: () => ipcRenderer.invoke('sauv-etat'),
    choisir: () => ipcRenderer.invoke('sauv-choisir'),
    ouvrir: () => ipcRenderer.invoke('sauv-ouvrir')
  }
});
