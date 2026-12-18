/* Apparence : sombre par défaut, claire ou celle du système ; et animations réduites. Même fichier dans Kaiwa Anime et Kaiwa Scan. */
import { emit, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ecrire, lire } from './outils';

export type Theme = 'auto' | 'clair' | 'sombre';

const systemeSombre = window.matchMedia('(prefers-color-scheme: dark)');

export const theme = () => lire<Theme>('theme', 'sombre');
export const animationsReduites = () => lire('animations-reduites', false);

function appliquer(choix: Theme) {
  document.documentElement.dataset.theme = choix === 'auto' ? (systemeSombre.matches ? 'sombre' : 'clair') : choix;
  // La barre de titre est celle du système : elle suit le même choix.
  void getCurrentWindow().setTheme(choix === 'auto' ? null : choix === 'sombre' ? 'dark' : 'light').catch(() => {});
}

export function choisirTheme(choix: Theme) {
  ecrire('theme', choix);
  appliquer(choix);
  // Les autres fenêtres de l'app suivent.
  void emit('theme', choix).catch(() => {});
}

const appliquerAnimations = (reduites: boolean) => document.documentElement.toggleAttribute('data-calme', reduites);

export function reduireAnimations(reduites: boolean) {
  ecrire('animations-reduites', reduites);
  appliquerAnimations(reduites);
  void emit('animations-reduites', reduites).catch(() => {});
}

/** À appeler au démarrage de chaque fenêtre. */
export function suivreTheme() {
  appliquer(theme());
  appliquerAnimations(animationsReduites());
  systemeSombre.addEventListener('change', () => appliquer(theme()));
  void listen<Theme>('theme', ({ payload }) => appliquer(payload)).catch(() => {});
  void listen<boolean>('animations-reduites', ({ payload }) => appliquerAnimations(payload)).catch(() => {});
}
