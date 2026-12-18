export type Savoir = 'connu' | 'encours' | 'vu' | 'inconnu' | 'outil';
export type Marque = 'connu' | 'ignore';
export interface Mot { texte: string; base: string; lecture: string; nature: string; cliquable: boolean; suru: boolean;
  ruby: { texte: string; lecture: string; maitrise: boolean }[];
  etat: Savoir | null; boite: number | null;
  marque: Marque | null; sens_kaiwa: string | null;
}
export interface Ligne { debut: number; fin: number; texte: string; lignes: Mot[][]; points: string[] }
export interface Ouverture { lecture: string | null; candidats: Candidat[] }
export interface Candidat { chemin: string; dossier: string; fichier: string }
export interface Sens { pos: string[]; misc: string[]; gloss: string[] }
export interface Entree { kanji: string[]; kana: string[]; fr: Sens[]; en: Sens[] }
export interface Resultat { potentielDe: string | null; entrees: Entree[] }
export interface Bloc {
  texte: string; lecture: string; base: string | null; nature: string; role: string; formes: string[];
  sens: { texte: string; anglais: boolean } | null;
}
export interface Point { nom: string; vu: boolean; unite: { id: string; titre: string; objectif: string } }
export interface Analyse { blocs: Bloc[]; lecons: Point[]; tournures: { nom: string; explication: string }[] }
export interface Episode { numero: number | null; titre: string; video: string | null; sous_titres: boolean }
export interface Serie { nom: string; saisons: { nom: string; episodes: Episode[] }[] }
export interface EtatKaiwa { configure: boolean; email: string | null }
export interface Segment { fr: string; ja: string }
export interface Explication { traduction: string; alignement?: Segment[]; points?: { japonais: string; explication: string }[]; nuance?: string }
/** `repere` : où l'on est dans l'épisode, pour l'affichage seulement. */
export interface Contexte { repere?: string; serie: string; avant: string[]; phrase: string; apres: string[] }
export interface Resume { le: number; cartes: number; connues: number; kanji: number }
export interface MotBilan {
  base: string; lecture: string; sens: { texte: string; anglais: boolean } | null; etat: Savoir; fois: number;
  formes: string[]; phrase: string; temps: number;
}
export interface Bilan {
  total: number; connus: number; encours: number; vus: number; inconnus: number; differents: number; nouveaux: number;
  mots: MotBilan[];
}
export interface Issue { statut: 'creee' | 'phrase_ajoutee' | 'deja_presente' | 'en_attente'; jp: string; erreur: string | null }
export interface Attente { nombre: number; erreur: string | null }
export interface Part { connus: number; familiers: number; nouveaux: number }
