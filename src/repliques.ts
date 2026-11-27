import type { Ligne } from './types';

/** Répliques à l'écran à l'instant t (temps du fichier de sous-titres). */
export const aLInstant = (lignes: Ligne[], t: number) => lignes.filter((l) => l.debut <= t && t < l.fin);

export const suivante = (lignes: Ligne[], t: number) => lignes.find((l) => l.debut > t + 0.1);

export const derniereCommencee = (lignes: Ligne[], t: number) => lignes.filter((l) => l.debut <= t).pop();

/** Réplique précédant la dernière commencée. */
export function precedente(lignes: Ligne[], t: number): Ligne | undefined {
  const commencees = lignes.filter((l) => l.debut <= t);
  const derniere = commencees[commencees.length - 1];
  if (!derniere) return undefined;
  // Entre deux répliques, « précédente » revient à la dernière entendue.
  return t >= derniere.fin ? derniere : commencees[commencees.length - 2] ?? derniere;
}

/** Réplique dont le début est le plus proche de t : sert à caler les sous-titres. */
export function laPlusProche(lignes: Ligne[], t: number): Ligne | undefined {
  return lignes.reduce<Ligne | undefined>((m, l) => (!m || Math.abs(l.debut - t) < Math.abs(m.debut - t) ? l : m), undefined);
}

export function heure(s: number): string {
  const t = Math.floor(s);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
