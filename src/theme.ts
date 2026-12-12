/* Apparence : automatique (celle du système), claire ou sombre. Même fichier dans Kaiwa Anime et Kaiwa Scan. */
import { emit, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ecrire, lire } from './outils';

export type Theme = 'auto' | 'clair' | 'sombre';

const systemeSombre = window.matchMedia('(prefers-color-scheme: dark)');

export const theme = () => lire<Theme>('theme', 'auto');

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

/** À appeler au démarrage de chaque fenêtre. */
export function suivreTheme() {
  appliquer(theme());
  systemeSombre.addEventListener('change', () => appliquer(theme()));
  void listen<Theme>('theme', ({ payload }) => appliquer(payload)).catch(() => {});
}
