export interface Mot { texte: string; base: string; lecture: string; nature: string; cliquable: boolean; suru: boolean }
export interface Ligne { debut: number; fin: number; texte: string; lignes: Mot[][] }
export interface Candidat { chemin: string; dossier: string; fichier: string }
export interface Sens { pos: string[]; misc: string[]; gloss: string[] }
export interface Entree { kanji: string[]; kana: string[]; fr: Sens[]; en: Sens[] }
export interface Resultat { potentielDe: string | null; entrees: Entree[] }
export interface Bloc {
  texte: string; lecture: string; base: string | null; nature: string; role: string; formes: string[];
  sens: { texte: string; anglais: boolean } | null;
}
export interface Analyse { blocs: Bloc[]; tournures: { nom: string; explication: string }[] }
export interface Episode { numero: number | null; titre: string; video: string | null; sous_titres: boolean }
export interface Serie { nom: string; episodes: Episode[] }
