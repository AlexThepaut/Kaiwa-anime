export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function el<K extends keyof HTMLElementTagNameMap>(balise: K, texte = '', classe = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(balise);
  if (texte) e.textContent = texte;
  if (classe) e.className = classe;
  return e;
}

export const nomDe = (chemin: string) => chemin.split(/[\\/]/).pop() ?? chemin;

/** Titre tiré du nom de fichier, sans les mentions entre crochets. Il sert de repère dans le cache de l'IA et sur les cartes : ne pas changer la règle. */
export const titreFichier = (chemin: string) => {
  const nom = nomDe(chemin);
  return nom.replace(/\.[^.]+$/, '').replace(/[\[({][^\])}]*[\])}]/g, '').trim() || nom;
};

/** Lecture / écriture tolérante dans le stockage local. */
export function lire<T>(cle: string, defaut: T): T {
  try {
    const v = localStorage.getItem(cle);
    return v === null ? defaut : (JSON.parse(v) as T);
  } catch {
    return defaut;
  }
}
export const ecrire = (cle: string, valeur: unknown) => localStorage.setItem(cle, JSON.stringify(valeur));

export interface Reprise { position: number; duree: number; decalage: number; sousTitres: string; quand?: number }
export const lireReprise = (video: string) => lire<Partial<Reprise>>(`reprise:${video}`, {});
export const ecrireReprise = (video: string, r: Reprise) => ecrire(`reprise:${video}`, r);
