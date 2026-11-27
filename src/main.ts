import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';
import '@fontsource/zen-maru-gothic/400.css';
import '@fontsource/zen-maru-gothic/700.css';
import '@fontsource/shippori-mincho/700.css';
import './style.css';
import { afficherAccueil, ajouterDossier } from './accueil';
import { choisirSousTitres, initialiser, ouvrirVideo, touches, videoOuverte } from './lecteur';
import { $ } from './outils';

const dire = (texte: string) => { $('message-accueil').textContent = texte; };

async function ouvrir(chemin: string) {
  try {
    dire('');
    await ouvrirVideo(chemin);
  } catch (e) {
    dire(String(e));
  }
}
const accueil = () => void afficherAccueil((v) => void ouvrir(v)).catch((e) => dire(String(e)));

async function ajouter(dossier: string) {
  ajouterDossier(dossier);
  accueil();
}

initialiser(accueil);

$('ajouter-dossier').addEventListener('click', async () => {
  const dossier = await open({ directory: true });
  if (dossier) await ajouter(dossier);
});
$('ouvrir-video').addEventListener('click', async () => {
  const chemin = await open({ filters: [{ name: 'Vidéo', extensions: ['mp4', 'm4v', 'mov', 'webm'] }] });
  if (chemin) await ouvrir(chemin);
});

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || $('lecteur').hidden) return;
  const action = touches[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (!action) return;
  e.preventDefault();
  (document.activeElement as HTMLElement | null)?.blur();
  action();
});

void getCurrentWebview().onDragDropEvent(async ({ payload }) => {
  if (payload.type !== 'drop' || !payload.paths[0]) return;
  const chemin = payload.paths[0];
  if (/\.srt$/i.test(chemin)) {
    if (videoOuverte()) await choisirSousTitres(chemin);
    else dire('Ouvre d’abord la vidéo, puis dépose les sous-titres.');
  } else if (/\.(mp4|m4v|mov|webm)$/i.test(chemin)) {
    await ouvrir(chemin);
  } else {
    await ajouter(chemin);
  }
});

accueil();
void invoke<[string, boolean] | null>('chemin_au_lancement').then((demande) => {
  if (!demande) return;
  const [chemin, dossier] = demande;
  void (dossier ? ajouter(chemin) : ouvrir(chemin));
});
