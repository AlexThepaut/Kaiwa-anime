import { invoke } from '@tauri-apps/api/core';
import { afficherBilan } from './bilan';
import { $, ecrire, el, lire, lireReprise, nomDe } from './outils';
import { heure } from './repliques';
import type { Episode, Serie } from './types';

export const dossiers = () => lire<string[]>('dossiers', []);

export const retirerDossier = (dossier: string) => ecrire('dossiers', dossiers().filter((d) => d !== dossier));

export function ajouterDossier(dossier: string) {
  if (!dossiers().includes(dossier)) ecrire('dossiers', [...dossiers(), dossier]);
}

function carte(serie: string, episode: Episode, ouvrir: (video: string) => void) {
  const b = el('button', '', 'episode');
  b.type = 'button';
  b.append(el('strong', episode.titre));
  if (!episode.video) {
    b.disabled = true;
    b.append(el('small', 'Sous-titres prêts, vidéo absente'));
    return b;
  }
  const video = episode.video;
  const { position = 0, duree = 0 } = lireReprise(video);
  b.append(el('small', position > 5 ? `Reprendre à ${heure(position)}` : episode.sous_titres ? 'Prêt à regarder' : 'Pas de sous-titres .srt'));
  if (position > 5 && duree) {
    const avance = el('span', '', 'avance');
    const part = el('i');
    part.style.width = `${Math.min(100, (position / duree) * 100)}%`;
    avance.append(part);
    b.append(avance);
  }
  b.addEventListener('click', () => ouvrir(video));
  if (!episode.sous_titres && !lireReprise(video).sousTitres) return b;
  const bloc = el('div', '', 'carte');
  const bilan = el('button', 'Vocabulaire', 'lien');
  bilan.type = 'button';
  bilan.title = 'Aperçu des mots de l’épisode avant de le regarder';
  bilan.addEventListener('click', () => void afficherBilan(`${serie} · ${episode.titre}`, video, ouvrir));
  bloc.append(b, bilan);
  return bloc;
}

export async function afficherAccueil(ouvrir: (video: string) => void) {
  const blocs: HTMLElement[] = [];
  for (const dossier of dossiers()) {
    const series = await invoke<Serie[]>('bibliotheque', { dossier });
    const retirer = () => {
      const b = el('button', 'Retirer');
      b.type = 'button';
      b.title = `Retirer le dossier ${dossier} de la liste (aucun fichier n'est supprimé)`;
      b.addEventListener('click', () => {
        retirerDossier(dossier);
        void afficherAccueil(ouvrir);
      });
      return b;
    };
    if (!series.length) {
      const titre = el('div', '', 'titre-serie');
      titre.append(el('h2', nomDe(dossier)), retirer());
      blocs.push(titre, el('p', 'Aucune vidéo ni sous-titre trouvé dans ce dossier.', 'note'));
    }
    for (const serie of series) {
      const titre = el('div', '', 'titre-serie');
      titre.append(el('h2', serie.nom), retirer());
      const grille = el('div', '', 'grille');
      grille.append(...serie.episodes.map((e) => carte(serie.nom, e, ouvrir)));
      blocs.push(titre, grille);
    }
  }
  if (!blocs.length) {
    blocs.push(el('p', 'Ajoute le dossier où tu ranges tes séries, ou ouvre directement une vidéo.', 'note'));
  }
  $('series').replaceChildren(...blocs);
}
