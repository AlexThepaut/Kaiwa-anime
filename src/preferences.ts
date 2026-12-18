import { ecrire, el, lire } from './outils';
import type { Mot, Savoir } from './types';

export type Furigana = 'inconnus' | 'toujours' | 'jamais';
export interface Preferences { furigana: Furigana; couleurs: boolean; seuil: number; grammaire: boolean }

export const preferences = (): Preferences => ({
  furigana: lire<Furigana>('furigana', 'inconnus'),
  couleurs: lire('couleurs', true),
  seuil: lire('seuil-connu', 4),
  grammaire: lire('grammaire', true),
});

export const regler = <K extends keyof Preferences>(cle: K, valeur: Preferences[K]) =>
  ecrire(cle === 'seuil' ? 'seuil-connu' : cle, valeur);

/** Remplit un mot du sous-titre : furigana choisis et classe de couleur. */
export function afficherMot(element: HTMLElement, mot: Mot) {
  const { furigana } = preferences();
  if (mot.etat) element.classList.add(`e-${mot.etat}`);
  element.append(...mot.ruby.map((r) => {
    if (!r.lecture || furigana === 'jamais' || (furigana === 'inconnus' && r.maitrise)) return r.texte;
    const ruby = el('ruby', r.texte);
    ruby.append(el('rt', r.lecture));
    return ruby;
  }));
}

export const LIBELLES: Record<Exclude<Savoir, 'outil'>, string> = {
  connu: 'Connu', encours: 'En cours', vu: 'Vu en leçon', inconnu: 'Inconnu',
};

/** Ce que veut dire le trait sous chaque mot du sous-titre. */
export const legende = () => [
  el('span', 'nouveau', 'e-inconnu'), el('span', 'en cours', 'e-encours'), el('span', 'vu en leçon', 'e-vu'), el('span', 'sans trait : connu'),
];
