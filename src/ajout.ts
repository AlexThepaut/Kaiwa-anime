import { invoke } from '@tauri-apps/api/core';
import { connaissancesChangees } from './connaissances';
import { el } from './outils';
import type { Entree, Issue } from './types';

/** Où le mot a été entendu. */
export interface Occurrence { phrase: string; episode: string; temps: number }

/** Le mot tel qu'il sera sur la carte (forme du dictionnaire). */
export interface Cible { jp: string; suru: boolean; boite: number | null }

/** La date du jour sur cette machine, comme Kaiwa l'attend. */
export const jour = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const MESSAGES: Record<Issue['statut'], (jp: string) => string> = {
  creee: (jp) => `Carte « ${jp} » créée dans Kaiwa, à réviser dès aujourd’hui.`,
  phrase_ajoutee: (jp) => `Tu as déjà la carte « ${jp} » : la phrase y est ajoutée, ta progression ne change pas.`,
  deja_presente: (jp) => `Cette phrase est déjà sur la carte « ${jp} ».`,
  en_attente: () => 'Gardé sur cet ordinateur, envoi au prochain lancement ou avec « Actualiser ».',
};

/** Bouton « ＋ flashcard » d'une entrée du dictionnaire. `place` : la fiche a changé de taille. */
export function ajout(entree: Entree, cible: Cible, ou: Occurrence, place: () => void) {
  const zone = el('div', '', 'ajout');
  const jp = cible.jp + (cible.suru ? 'する' : '');
  const lecture = /[一-鿿㐀-䶿々]/.test(jp) ? entree.kana[0] + (cible.suru ? 'する' : '') : '';
  const francais = entree.fr[0]?.gloss.slice(0, 3).join(', ') ?? '';

  const envoyer = async (fr: string) => {
    zone.replaceChildren(el('p', 'Envoi à Kaiwa…', 'note'));
    try {
      const issue = await invoke<Issue>('ajouter_carte', {
        carte: { jp, lecture, fr, formes: entree.kanji, jour: jour(), ...ou },
      });
      zone.replaceChildren(el('p', MESSAGES[issue.statut](issue.jp), 'note'));
      if (issue.erreur) zone.append(el('p', issue.erreur, 'erreur'));
      if (issue.statut === 'creee') connaissancesChangees();
    } catch (e) {
      zone.replaceChildren(el('p', String(e), 'erreur'));
    }
    place();
  };

  const saisir = () => {
    const formulaire = el('form');
    const champ = el('input');
    champ.type = 'text';
    champ.value = francais;
    champ.placeholder = 'Sens en français';
    champ.setAttribute('aria-label', 'Sens écrit sur la carte');
    champ.required = true;
    const valider = el('button', 'Ajouter', 'principal');
    formulaire.append(champ, valider);
    formulaire.addEventListener('submit', (e) => {
      e.preventDefault();
      if (champ.value.trim()) void envoyer(champ.value.trim());
    });
    zone.replaceChildren(formulaire);
    place();
    champ.focus();
  };

  // Mot qui a déjà sa carte : rien à saisir, son sens ne sera pas modifié.
  const existe = cible.boite !== null;
  const bouton = el('button', existe ? '＋ Ajouter la phrase à la carte' : '＋ Flashcard · A', existe ? '' : 'principal');
  bouton.type = 'button';
  bouton.title = 'Raccourci : A';
  bouton.addEventListener('click', () => {
    if (existe) void envoyer(francais || entree.en[0]?.gloss[0] || jp);
    else saisir();
  });
  zone.append(bouton);
  return zone;
}
