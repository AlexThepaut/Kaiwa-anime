import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { open } from '@tauri-apps/plugin-dialog';
import '@fontsource/zen-maru-gothic/400.css';
import '@fontsource/zen-maru-gothic/500.css';
import '@fontsource/zen-maru-gothic/700.css';
import '@fontsource/shippori-mincho/700.css';
import './tokens.css';
import './style.css';
import './cinema.css';
import { afficherAccueil, ajouterDossier, brancherAccueil, retourAccueil } from './accueil';
import { quandConnaissancesChangent, synchroniser } from './connaissances';
import { suivreTaches } from './taches';
import { appliquerPreferences, choisirSousTitres, initialiser, ouvrirVideo, recolorer, touches, videoOuverte } from './lecteur';
import { verifierAuLancement } from './miseajour';
import { ouvrirParametres } from './parametres';
import { $ } from './outils';
import { fermerAuVoile } from './composants';
import { suivreTheme } from './theme';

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

suivreTheme();
for (const d of document.querySelectorAll('dialog')) fermerAuVoile(d);
brancherAccueil();
initialiser(accueil);
void suivreTaches();
// Le décodage du HEVC et de l'AV1 dépend de la machine : sans lui, l'app réencode au lieu de recopier.
const lit = (codec: string) => document.createElement('video').canPlayType(`video/mp4; codecs="${codec}"`) !== '';
void invoke('declarer_codecs', { hevc: lit('hvc1.2.4.L93.B0'), av1: lit('av01.0.08M.10') });
quandConnaissancesChangent(() => void recolorer());
$('parametres-accueil').addEventListener('click', () => void ouvrirParametres({
  dossiers: accueil,
  affichage: appliquerPreferences,
}));
verifierAuLancement();
// Relit Kaiwa à chaque lancement si le compte est relié ; hors ligne, la dernière copie sert.
void invoke<{ email: string | null }>('kaiwa_etat').then(({ email }) => { if (email) void synchroniser().catch(() => {}); });

$('ajouter-dossier').addEventListener('click', async () => {
  const dossier = await open({ directory: true });
  if (dossier) await ajouter(dossier);
});
$('ouvrir-video').addEventListener('click', async () => {
  const chemin = await open({ filters: [{ name: 'Vidéo', extensions: ['mp4', 'm4v', 'mov', 'webm', 'mkv'] }] });
  if (chemin) await ouvrir(chemin);
});

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if ($('lecteur').hidden) {
    // Une boîte de dialogue ouverte se ferme d'elle-même avec Échap.
    if (e.key === 'Escape' && !document.querySelector('dialog[open]') && retourAccueil()) e.preventDefault();
    return;
  }
  // Une fenêtre ouverte par-dessus la vidéo garde ses propres touches.
  if (document.querySelector('dialog[open]')) return;
  if (e.target instanceof HTMLInputElement && e.target.type !== 'range' && e.key !== 'Escape') return;
  const action = touches[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (!action) return;
  e.preventDefault();
  (document.activeElement as HTMLElement | null)?.blur();
  action();
});

void getCurrentWebview().onDragDropEvent(async ({ payload }) => {
  if (payload.type !== 'drop' || !payload.paths[0]) return;
  const chemin = payload.paths[0];
  if (/\.(srt|ass|ssa|vtt)$/i.test(chemin)) {
    if (videoOuverte()) await choisirSousTitres(chemin);
    else dire('Ouvre d’abord la vidéo, puis dépose les sous-titres.');
  } else if (/\.(mp4|m4v|mov|webm|mkv)$/i.test(chemin)) {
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
