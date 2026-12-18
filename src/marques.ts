import { invoke } from '@tauri-apps/api/core';
import { connaissancesChangees } from './connaissances';
import { el } from './outils';
import type { Marque, Mot } from './types';

/** « Je connais » / « Ignorer » : proposé pour un mot sans carte. Le choix reste dans l'app. */
export function choisir(mot: Mot, place: () => void): HTMLElement | null {
  if (!mot.marque && mot.etat !== 'inconnu' && mot.etat !== 'vu') return null;
  const zone = el('div', '', 'marques');
  const forme = mot.suru ? `${mot.base}する` : mot.base;

  const noter = async (marque: Marque | null) => {
    try {
      await invoke('marquer', { forme, marque });
    } catch (e) {
      zone.append(el('p', String(e), 'erreur'));
      return;
    }
    mot.marque = marque;
    // Après « Annuler », les boutons reviennent tels qu'au départ.
    if (!marque && mot.etat !== 'vu') mot.etat = 'inconnu';
    dessiner();
    // « Pas dans tes cartes… » n'a plus à s'afficher à côté du choix.
    zone.parentElement?.querySelector('.savoir')?.toggleAttribute('hidden', !!marque);
    connaissancesChangees();
    place();
  };

  const bouton = (texte: string, marque: Marque | null, titre: string) => {
    const b = el('button', texte);
    b.type = 'button';
    b.title = titre;
    b.dataset.marque = marque ?? 'aucune';
    b.addEventListener('click', () => void noter(marque));
    return b;
  };

  function dessiner() {
    if (mot.marque) {
      zone.replaceChildren(
        el('span', mot.marque === 'connu' ? 'Marqué comme connu' : 'Ignoré', 'note'),
        bouton('Annuler', null, 'Revenir à ce que dit Kaiwa'),
      );
    } else {
      zone.replaceChildren(
        bouton('Je le connais', 'connu', 'Compter ce mot comme connu, dans l’app seulement (K)'),
        bouton('Ignorer', 'ignore', 'Ne plus colorer ce mot, par exemple un nom (I)'),
      );
    }
  }
  dessiner();
  return zone;
}
