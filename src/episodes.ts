/* Un épisode de la vidéothèque : où on en est, ce qu'on en connaît, sa jaquette. */
import { invoke } from '@tauri-apps/api/core';
import { quandConnaissancesChangent } from './connaissances';
import { el, lireReprise } from './outils';
import { preferences } from './preferences';
import { heure } from './repliques';
import { aConvertir, type Demande } from './taches';
import type { Episode, Part } from './types';

export type Ouvrir = (video: string) => void;

export interface Fiche {
  /** Nom de la série, et le même suivi de la saison. */
  anime: string;
  serie: string;
  episode: Episode;
  /** Couleur de la série sur l'étagère (classe `teinte-n`). */
  teinte: number;
  position: number;
  duree: number;
  /** Dernière lecture (millisecondes), 0 si jamais ouvert. */
  quand: number;
  /** Épisode regardé jusqu'au générique de fin. */
  fini: boolean;
  entame: boolean;
  aSousTitres: boolean;
}

/** Ce que le bilan a besoin de savoir d'un épisode, même ouvert hors de la vidéothèque. */
export interface Cible { video: string; serie: string; titre: string; teinte: number; fini?: boolean; suivant?: Fiche }
export const cibleDe = (f: Fiche): Cible => ({ video: f.episode.video!, serie: f.serie, titre: f.episode.titre, teinte: f.teinte });

const TEINTES = 6;

export function fiche(anime: string, saison: string, episode: Episode, rang: number): Fiche {
  const r = episode.video ? lireReprise(episode.video) : {};
  const { position = 0, duree = 0, quand = 0 } = r;
  const fini = duree > 0 && position > duree - 120;
  return {
    anime, serie: saison ? `${anime} · ${saison}` : anime, episode, teinte: rang % TEINTES, position, duree, quand, fini,
    entame: !fini && position > 5,
    aSousTitres: episode.sous_titres || !!r.sousTitres,
  };
}

export function etat(f: Fiche) {
  if (!f.episode.video) return 'Vidéo absente';
  if (f.fini) return 'Regardé';
  if (f.entame) return `Reprendre à ${heure(f.position)}`;
  if (f.aSousTitres) return '';
  return aConvertir(f.episode.video) ? 'À préparer' : 'Pas de sous-titres';
}

export const resteDe = (f: Fiche) => Math.max(1, Math.round((f.duree - f.position) / 60));

/** Ce qu'il faudrait préparer avant de regarder : conversion d'un MKV, transcription faute de sous-titres. */
export const aPreparer = (f: Fiche) => !!f.episode.video && (!f.aSousTitres || aConvertir(f.episode.video));
export const demandeDe = (f: Fiche): Demande => ({ video: f.episode.video!, transcrire: f.aSousTitres ? 'non' : 'si-absent' });

/** Repère court d'un épisode : son numéro, ou 会 pour un film ou un bonus. */
export const repere = (f: Fiche) => (f.episode.numero === null ? '会' : String(f.episode.numero));

const parts = new Map<string, Part>();
quandConnaissancesChangent(() => parts.clear());

/** Part du vocabulaire connue pour chaque épisode ; rien sans sous-titres ou sans compte relié. */
export async function partsDe(fiches: Fiche[]): Promise<(Part | undefined)[]> {
  const voulus = fiches.map((f) => {
    const video = f.aSousTitres ? f.episode.video : null;
    const choisis = (video && lireReprise(video).sousTitres) || null;
    return video ? { video, choisis, cle: `${video}\n${choisis}` } : null;
  });
  const aLire = voulus.filter((v) => v !== null).filter((v) => !parts.has(v.cle));
  if (aLire.length) {
    const lues = await invoke<(Part | null)[]>('parts', { episodes: aLire.map(({ video, choisis }) => ({ video, choisis })), seuil: preferences().seuil }).catch(() => []);
    lues.forEach((part, i) => { if (part) parts.set(aLire[i].cle, part); });
  }
  return voulus.map((v) => (v ? parts.get(v.cle) : undefined));
}

export const motsNouveaux = (n: number) => `${n} mot${n > 1 ? 's' : ''} nouveau${n > 1 ? 'x' : ''}`;

export const enJaponais = (texte: string) => /[぀-ヿ㐀-鿿]/.test(texte);

/** La jaquette : une image de l'épisode sous le titre. L'image est posée par `vignette`. */
export function jaquette(f: Fiche) {
  const j = el('span', '', 'jaquette');
  const img = el('img');
  img.alt = '';
  img.hidden = true;
  const nom = f.episode.numero === null ? f.episode.titre : f.anime;
  const titre = el('span', nom, 'titre-jaquette');
  if (enJaponais(nom)) {
    titre.lang = 'ja';
    titre.classList.toggle('vertical', nom.length <= 14);
  }
  // Le mot le plus long tient sur une ligne : le titre rapetisse s'il le faut.
  else titre.style.setProperty('--long', String(Math.max(...nom.split(/\s+/).map((m) => m.length))));
  j.append(img, titre);
  if (f.episode.numero !== null) {
    const numero = el('span', `第${f.episode.numero}話`, 'numero-jaquette');
    numero.lang = 'ja';
    j.append(numero);
  }
  return j;
}
