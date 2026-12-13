/* Éléments du système de design partagés par les écrans. Même fichier dans Kaiwa Anime et Kaiwa Scan. */
import { el } from './outils';

const SVG = 'http://www.w3.org/2000/svg';

/** Icônes au trait, grille de 24. */
const TRACES = {
  fermer: 'M6 6l12 12M18 6L6 18',
  retour: 'M15 5l-7 7 7 7',
  suite: 'M9 5l7 7-7 7',
  lire: 'M8 5l11 7-11 7z',
  coche: 'M5 12.5l4.5 4.5L19 7.5',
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
    const ligne = el('div');
    ligne.append(dt, el('dd', effet));
    dl.append(ligne);
  }
  return dl;
}

/** Le tampon vermillon de l'app : 映 pour Anime, 読 pour Scan. */
export function tampon(kanji: string) {
  const t = el('span', kanji, 'tampon');
  t.lang = 'ja';
  t.setAttribute('aria-hidden', 'true');
  return t;
}

/** Anneau rempli à `part` %, avec un texte facultatif au centre. */
export function anneau(part: number, texte = '') {
  const a = el('span', '', 'anneau');
  a.style.setProperty('--part', `${Math.max(0, Math.min(100, part))}%`);
  a.append(el('span', texte));
  if (!texte) a.setAttribute('aria-hidden', 'true');
  return a;
}

/** Petit décor au bout d'une étagère : une plante, une lanterne ou des livres posés, à tour de rôle. */
export function decor(rang: number) {
  const nom = ['plante', 'lanterne', 'pile'][rang % 3];
  const d = el('span', '', `decor ${nom}`);
  d.setAttribute('aria-hidden', 'true');
  d.append(...(nom === 'pile' ? [el('i'), el('i'), el('i'), el('i')] : [el('i'), el('i'), el('i')]));
  return d;
}

export interface Volet { nom: string; contenu: HTMLElement[] }

/** Fenêtre à sommaire : les sections à gauche, celle choisie à droite. */
export function volets(titre: string, kanji: string, sections: Volet[], fermer: () => void) {
  const cadre = el('div', '', 'volets');
  const sommaire = el('nav');
  sommaire.setAttribute('aria-label', 'Sections');
  const tete = el('div', '', 'tete-volets');
  tete.append(tampon(kanji), el('span', titre));
  const page = el('div', '', 'volet');
  const entete = el('div', '', 'tete');
  const nom = el('h2');
  entete.append(nom, croix(fermer));
  const corps = el('div', '', 'corps-volet');
  page.append(entete, corps);
  const montrer = (choisie: Volet, bouton: HTMLElement) => {
    nom.textContent = choisie.nom;
    corps.replaceChildren(...choisie.contenu);
    corps.scrollTop = 0;
    for (const b of sommaire.querySelectorAll('button')) b.setAttribute('aria-current', b === bouton ? 'page' : 'false');
  };
  sommaire.append(tete, ...sections.map((s) => {
    const b = el('button', s.nom);
    b.type = 'button';
    b.addEventListener('click', () => montrer(s, b));
    return b;
  }));
  montrer(sections[0], sommaire.querySelector('button')!);
  cadre.append(sommaire, page);
  return cadre;
}

/** Bloc d'un réglage à brancher : nom, état en pastille, contenu. */
export function cartouche(nom: string, ...contenu: HTMLElement[]) {
  const bloc = el('div', '', 'cartouche');
  const tete = el('div', '', 'tete-cartouche');
  const etat = el('span', '', 'etat');
  tete.append(el('strong', nom), etat);
  bloc.append(tete, ...contenu);
  /** `bon` : vert ; sinon ambre, quelque chose reste à faire. */
  const dire = (texte: string, bon: boolean) => { etat.textContent = texte; etat.classList.toggle('a-faire', !bon); };
  return { bloc, dire };
}
