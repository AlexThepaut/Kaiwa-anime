/* Dialogue entre le lecteur et le panneau détaché dans sa propre fenêtre. */
import { emitTo } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow, WebviewWindow } from '@tauri-apps/api/webviewWindow';
import type { Contexte } from './types';

export type OngletDetache = 'phrase' | 'repliques';
export interface LigneDetachee { heure: string; texte: string }

/** Ce que le lecteur envoie au panneau. */
export interface VersPanneau {
  titre: string;
  onglet: OngletDetache;
  lignes: LigneDetachee[];
  courante: number;
  masque: boolean;
  analyse: Contexte | null;
}

/** Ce que le panneau demande au lecteur. */
export interface VersLecteur {
  pret: null;
  onglet: OngletDetache;
  aller: number;
  analyser: null;
  rattacher: null;
  touche: string;
  connaissances: null;
  pause: null;
}

const NOM = 'panneau';

export const versPanneau = <K extends keyof VersPanneau>(sujet: K, valeur: VersPanneau[K]) =>
  void emitTo(NOM, `panneau:${sujet}`, valeur).catch(() => {});

export const versLecteur = <K extends keyof VersLecteur>(sujet: K, valeur: VersLecteur[K]) =>
  void emitTo('main', `lecteur:${sujet}`, valeur).catch(() => {});

const ecouter = <T>(nom: string, action: (v: T) => void) => getCurrentWebviewWindow().listen<T>(nom, (e) => action(e.payload));

export const duPanneau = <K extends keyof VersLecteur>(sujet: K, action: (v: VersLecteur[K]) => void) => ecouter(`lecteur:${sujet}`, action);
export const duLecteur = <K extends keyof VersPanneau>(sujet: K, action: (v: VersPanneau[K]) => void) => ecouter(`panneau:${sujet}`, action);

/** Ouvre la fenêtre du panneau ; `fermee` est appelé quand elle disparaît, quelle qu'en soit la raison. */
export async function ouvrirFenetre(fermee: () => void) {
  // Déjà ouverte : on ne lui donne pas le clavier à chaque analyse.
  if (await WebviewWindow.getByLabel(NOM)) return;
  const fenetre = new WebviewWindow(NOM, { url: 'panneau.html', title: 'Analyse · Kaiwa Anime', width: 460, height: 760, minWidth: 320, minHeight: 320 });
  void fenetre.once('tauri://destroyed', fermee);
  await new Promise<void>((ok, echec) => {
    void fenetre.once('tauri://created', () => ok());
    void fenetre.once('tauri://error', (e) => echec(new Error(String(e.payload))));
  });
}

export async function fermerFenetre() {
  await (await WebviewWindow.getByLabel(NOM))?.close();
}
