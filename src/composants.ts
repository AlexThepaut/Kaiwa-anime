/* Éléments du système de design partagés par les écrans. Même fichier dans Kaiwa Anime et Kaiwa Scan. */
import { el } from './outils';

const SVG = 'http://www.w3.org/2000/svg';

/** Icônes au trait, grille de 24. */
const TRACES = {
  fermer: 'M6 6l12 12M18 6L6 18',
  retour: 'M15 5l-7 7 7 7',
  suite: 'M9 5l7 7-7 7',
  lire: 'M8 5l11 7-11 7z',
};

export function icone(nom: keyof typeof TRACES) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'trait');
  svg.setAttribute('aria-hidden', 'true');
  const trace = document.createElementNS(SVG, 'path');
  trace.setAttribute('d', TRACES[nom]);
  svg.append(trace);
  return svg;
}

/** La croix d'une fiche ou d'un dialogue. */
export function croix(fermer: () => void) {
  const b = el('button', '', 'icone');
  b.type = 'button';
  b.title = 'Fermer (Échap)';
  b.setAttribute('aria-label', 'Fermer');
  b.append(icone('fermer'));
  b.addEventListener('click', fermer);
  return b;
}

/** Ferme aussi le dialogue quand on appuie sur le voile, en dehors de son cadre. */
export function fermerAuVoile(dialogue: HTMLDialogElement) {
  dialogue.addEventListener('pointerdown', (e) => {
    if (e.target !== dialogue) return;
    const r = dialogue.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialogue.close();
  });
}

/** Choix exclusif entre quelques options courtes. */
export function segments<T extends string>(libelle: string, valeur: T, options: [T, string][], changer: (v: T) => void) {
  const groupe = el('div', '', 'segments');
  groupe.setAttribute('role', 'group');
  groupe.setAttribute('aria-label', libelle);
  for (const [v, nom] of options) {
    const b = el('button', nom);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(v === valeur));
    b.addEventListener('click', () => {
      for (const autre of groupe.children) autre.setAttribute('aria-pressed', String(autre === b));
      changer(v);
    });
    groupe.append(b);
  }
  return groupe;
}

/** Tableau des raccourcis : les touches d'un même effet, puis l'effet. */
export function raccourcis(liste: [string[], string][]) {
  const dl = el('dl', '', 'raccourcis');
  for (const [touches, effet] of liste) {
    const dt = el('dt');
    dt.append(...touches.map((t) => el('kbd', t)));
    dl.append(dt, el('dd', effet));
  }
  return dl;
}
