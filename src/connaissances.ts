import { invoke } from '@tauri-apps/api/core';
import { preferences } from './preferences';
import type { Resume } from './types';

const abonnes: (() => void)[] = [];
/** Prévient quand ce qui est connu a pu changer. */
export const quandConnaissancesChangent = (f: () => void) => { abonnes.push(f); };
export const connaissancesChangees = () => abonnes.forEach((f) => f());

export let derniereErreur = '';

export const resume = () => invoke<Resume | null>('connaissances_resume', { seuil: preferences().seuil });

/** Relit Kaiwa (lecture seule). */
export async function synchroniser() {
  try {
    await invoke<Resume>('kaiwa_synchroniser', { seuil: preferences().seuil });
    derniereErreur = '';
    connaissancesChangees();
  } catch (e) {
    derniereErreur = String(e);
    throw e;
  }
}

export async function deconnecter() {
  await invoke('kaiwa_deconnecter');
  derniereErreur = '';
  connaissancesChangees();
}
