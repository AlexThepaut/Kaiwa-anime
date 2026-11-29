/* Où se trouve le panneau (côté de la vidéo ou fenêtre à part) et sa taille. */
import { $, ecrire, lire } from './outils';

export type Ancrage = 'droite' | 'gauche' | 'haut' | 'bas';
export type Position = Ancrage | 'detache';

export const POSITIONS: [Position, string][] = [
  ['droite', 'À droite'], ['gauche', 'À gauche'], ['bas', 'En bas'], ['haut', 'En haut'], ['detache', 'Fenêtre séparée'],
];

export const position = () => lire<Position>('panneau-position', 'droite');
/** Côté utilisé quand le panneau est dans la fenêtre (même en mode détaché, pour les réglages). */
export const ancrage = () => lire<Ancrage>('panneau-ancrage', 'droite');

const enColonne = () => ancrage() === 'haut' || ancrage() === 'bas';
const borner = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));

function appliquer() {
  const lecteur = $('lecteur');
  lecteur.dataset.position = ancrage();
  for (const nom of ['panneau-largeur', 'panneau-hauteur']) {
    const taille = lire<number | null>(nom, null);
    if (taille) lecteur.style.setProperty(`--${nom}`, `${taille}px`);
    else lecteur.style.removeProperty(`--${nom}`);
  }
}

export function choisirPosition(p: Position) {
  ecrire('panneau-position', p);
  if (p !== 'detache') ecrire('panneau-ancrage', p);
  appliquer();
}

/** Taille demandée pour le panneau, en laissant toujours de la place à la vidéo. */
function redimensionner(pixels: number) {
  const { width, height } = $('lecteur').getBoundingClientRect();
  const nom = enColonne() ? 'panneau-hauteur' : 'panneau-largeur';
  const taille = Math.round(enColonne() ? borner(pixels, 140, height - 220) : borner(pixels, 280, width - 420));
  ecrire(nom, taille);
  appliquer();
}

/** Rend la poignée utilisable à la souris et au clavier ; `deplacee` est appelé quand la vidéo change de taille. */
export function installerPoignee(deplacee: () => void) {
  const poignee = $('poignee');
  const taillePanneau = () => $('panneau').getBoundingClientRect()[enColonne() ? 'height' : 'width'];
  poignee.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    poignee.setPointerCapture(e.pointerId);
    poignee.classList.add('tiree');
  });
  poignee.addEventListener('pointermove', (e) => {
    if (!poignee.hasPointerCapture(e.pointerId)) return;
    const r = $('lecteur').getBoundingClientRect();
    redimensionner({ droite: r.right - e.clientX, gauche: e.clientX - r.left, bas: r.bottom - e.clientY, haut: e.clientY - r.top }[ancrage()]);
    deplacee();
  });
  poignee.addEventListener('lostpointercapture', () => poignee.classList.remove('tiree'));
  // Double-clic : taille d'origine.
  poignee.addEventListener('dblclick', () => {
    localStorage.removeItem(enColonne() ? 'panneau-hauteur' : 'panneau-largeur');
    appliquer();
    deplacee();
  });
  poignee.addEventListener('keydown', (e) => {
    const sens = { droite: ['ArrowLeft', 'ArrowRight'], gauche: ['ArrowRight', 'ArrowLeft'], bas: ['ArrowUp', 'ArrowDown'], haut: ['ArrowDown', 'ArrowUp'] }[ancrage()];
    const i = sens.indexOf(e.key);
    if (i < 0) return;
    e.preventDefault();
    e.stopPropagation(); // sinon les flèches changeraient aussi de réplique
    redimensionner(taillePanneau() + (i === 0 ? 24 : -24));
    deplacee();
  });
  appliquer();
}
