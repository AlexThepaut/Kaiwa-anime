/* Préparation des épisodes (conversion des MKV, transcription) : suivi et bandeau discret. */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { $, ecrire, el, nomDe } from './outils';

export type Transcrire = 'non' | 'si-absent' | 'toujours';
export interface DemandeIa { tier: string; limite: number | null; sous_titres: string | null }
export interface Demande { video: string; transcrire: Transcrire; ia?: DemandeIa }
interface Taches { en_cours: { video: string; etape: string; fraction: number } | null; attente: string[] }
export interface Fin {
  video: string;
  erreur: string | null;
  annulee: boolean;
  ia: { tier: string; faites: number; cout: number | null; interrompu: string | null } | null;
}

let etat: Taches = { en_cours: null, attente: [] };
let echec = '';
/** Message sans gravité : résultat d'une explication IA. */
let info = '';
const changements: (() => void)[] = [];
const fins: ((f: Fin) => void)[] = [];

export const quandTachesChangent = (f: () => void) => { changements.push(f); };
export const quandTacheFinie = (f: (fin: Fin) => void) => { fins.push(f); };

export const aConvertir = (video: string) => /\.mkv$/i.test(video);

export const preparer = (demandes: Demande[], devant = false) => {
  echec = '';
  info = '';
  return invoke<void>('preparer', { demandes, devant });
};

const ETAPES: Record<string, string> = { attente: 'Préparation', conversion: 'Conversion', son: 'Extraction du son', transcription: 'Transcription', traduction: 'Explication IA' };

/** « Conversion 45 % » ou « En attente », vide si rien n'est prévu pour cette vidéo. */
export function avancement(video: string) {
  const c = etat.en_cours;
  if (c?.video === video) return `${ETAPES[c.etape] ?? c.etape} ${Math.round(c.fraction * 100)} %`;
  return etat.attente.includes(video) ? 'En attente de préparation' : '';
}

/** Résout à la fin de la préparation de cette vidéo. */
export const attendre = (video: string) => new Promise<Fin>((resoudre) => {
  const guetter = (fin: Fin) => {
    if (fin.video !== video) return;
    fins.splice(fins.indexOf(guetter), 1);
    resoudre(fin);
  };
  fins.push(guetter);
});

const titre = (video: string) => nomDe(video).replace(/\.[^.]+$/, '').replace(/[\[({][^\])}]*[\])}]/g, '').trim() || nomDe(video);

function bouton(texte: string, action: () => void) {
  const b = el('button', texte);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}

function dessiner() {
  const bandeau = $('taches');
  const c = etat.en_cours;
  bandeau.hidden = !c && !echec && !info;
  if (bandeau.hidden) return;
  if (!c) {
    bandeau.replaceChildren(el('span', echec || info, echec ? 'erreur' : ''), bouton('Fermer', () => { echec = ''; info = ''; dessiner(); }));
    return;
  }
  const texte = el('span', `${avancement(c.video)} · ${titre(c.video)}${etat.attente.length ? ` (${etat.attente.length} en attente)` : ''}`);
  const barre = el('progress');
  barre.max = 1;
  barre.value = c.fraction;
  const actions = [bouton('Annuler', () => void invoke('annuler_taches', { video: c.video }))];
  if (etat.attente.length) actions.push(bouton('Tout annuler', () => void invoke('annuler_taches', { video: null })));
  bandeau.replaceChildren(texte, barre, ...actions);
}

function recevoir(nouveau: Taches) {
  etat = nouveau;
  dessiner();
  changements.forEach((f) => f());
}

export async function suivreTaches() {
  await listen<Taches>('taches', (e) => recevoir(e.payload));
  await listen<Fin>('tache-finie', (e) => {
    if (e.payload.erreur) echec = `${titre(e.payload.video)} : ${e.payload.erreur}`;
    const ia = e.payload.ia;
    if (ia) {
      // Le coût mesuré sert d'estimation la prochaine fois.
      if (ia.cout !== null && ia.faites > 0) ecrire(`ia-cout-ligne:${ia.tier}`, ia.cout / ia.faites);
      const cout = ia.cout === null ? '' : `, ${ia.cout.toFixed(ia.cout < 0.1 ? 3 : 2).replace('.', ',')} $`;
      info = `${titre(e.payload.video)} : ${ia.faites} répliques expliquées${cout}${ia.interrompu ? ` — interrompu : ${ia.interrompu}` : ''}.`;
    }
    dessiner();
    [...fins].forEach((f) => f(e.payload));
  });
  recevoir(await invoke<Taches>('etat_taches'));
}
