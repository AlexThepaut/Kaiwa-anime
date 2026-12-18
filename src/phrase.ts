import { invoke } from '@tauri-apps/api/core';
import { proposer } from './explication';
import { el } from './outils';
import type { Analyse, Bloc, Contexte, Point, Segment } from './types';

/** Familles de couleurs : la même sur la phrase et sur la fiche du mot. */
const FAMILLES: Record<string, [classe: string, nom: string]> = {
  nom: ['n-nom', 'nom'],
  verbe: ['n-verbe', 'verbe'],
  'adjectif en い': ['n-adjectif', 'adjectif'],
  adverbe: ['n-adverbe', 'adverbe'],
  particule: ['n-particule', 'particule'],
  auxiliaire: ['n-particule', 'particule'],
  tournure: ['n-tournure', 'tournure'],
};
const famille = (b: Bloc) => FAMILLES[b.nature]?.[0] ?? 'n-autre';
/** Particules et auxiliaires : une ligne suffit. */
const estOutil = (b: Bloc) => famille(b) === 'n-particule';

function japonais(balise: 'span' | 'strong' | 'p', texte: string, classe = '') {
  const e = el(balise, texte, classe);
  e.lang = 'ja';
  return e;
}

function fiche(bloc: Bloc) {
  const li = el('li', '', `${famille(bloc)}${estOutil(bloc) ? ' outil' : ''}`);
  const tete = el('div', '', 'entete');
  tete.append(japonais('strong', bloc.texte, 'jp'));
  if (bloc.lecture && !estOutil(bloc)) tete.append(japonais('span', bloc.lecture, 'kana'));
  if (!estOutil(bloc) && bloc.nature) tete.append(el('span', bloc.nature, 'nature'));
  li.append(tete);
  if (bloc.sens) {
    const sens = el('p', bloc.sens.texte, 'sens');
    if (bloc.sens.anglais) sens.prepend(el('small', 'anglais '));
    li.append(sens);
  }
  if (bloc.role) li.append(el('p', bloc.role, 'role'));
  if (bloc.base) {
    const base = el('p', 'Dictionnaire : ', 'base');
    base.append(japonais('span', bloc.base));
    li.append(base);
  }
  if (bloc.formes.length) {
    const formes = el('ul', '', 'formes');
    formes.append(...bloc.formes.map((f) => el('li', f)));
    li.append(formes);
  }
  return li;
}

/** Un mot de la phrase : sa lecture, le mot souligné de sa couleur, son sens en deux mots. */
function tuile(b: Bloc) {
  const t = el('button', '', `bout ${famille(b)}`);
  t.type = 'button';
  const lecture = japonais('span', b.lecture && b.lecture !== b.texte ? b.lecture : '', 'kana');
  // Le premier sens suffit ici, sans ses précisions ; le détail vient au survol.
  const court = b.sens?.texte.replace(/\s*\([^)]*\)/g, '').split(/[,;]/)[0].trim() ?? '';
  t.append(lecture, japonais('span', b.texte, 'jp'), el('small', estOutil(b) ? b.nature : court));
  return t;
}

/** Positions de chaque bloc dans la phrase (null s'il n'y est pas tel quel). */
function situer(texte: string, blocs: Bloc[]) {
  let reste = 0;
  return blocs.map((bloc) => {
    const debut = texte.indexOf(bloc.texte, reste);
    if (debut < 0) return null;
    reste = debut + bloc.texte.length;
    return { debut, fin: reste };
  });
}

/**
 * Blocs couverts par un extrait japonais, les espaces ne comptant pas. Un même extrait pouvant figurer plusieurs
 * fois (か dans 何か et en fin de phrase), on préfère des mots entiers, pas encore reliés.
 */
function couverts(texte: string, extrait: string, places: ReturnType<typeof situer>, deja: Set<number>) {
  const rangs: number[] = [];
  let compact = '';
  for (let i = 0; i < texte.length; i++) {
    if (/\s/.test(texte[i])) continue;
    compact += texte[i];
    rangs.push(i);
  }
  const voulu = extrait.replace(/\s/g, '');
  let meilleur: number[] = [];
  let note = -1;
  for (let i = voulu ? compact.indexOf(voulu) : -1; i >= 0; i = compact.indexOf(voulu, i + 1)) {
    const debut = rangs[i];
    const fin = rangs[i + voulu.length - 1] + 1;
    const blocs = places.flatMap((p, n) => (p && p.debut < fin && p.fin > debut ? [n] : []));
    const entiers = places.some((p) => p?.debut === debut) && places.some((p) => p?.fin === fin);
    const n = (entiers ? 2 : 0) + (blocs.some((b) => deja.has(b)) ? 0 : 1);
    if (blocs.length && n > note) [meilleur, note] = [blocs, n];
  }
  return meilleur;
}

/**
 * Relie la phrase japonaise, sa traduction et le détail d'un mot : survoler un bout l'éclaire partout,
 * cliquer le garde affiché.
 */
function relier(texte: string, blocs: Bloc[], detail: HTMLElement) {
  const places = situer(texte, blocs);
  const lies: HTMLElement[][] = blocs.map(() => []);
  let choisi: number | null = null;

  const montrer = (i: number | null) => {
    if (i === null) detail.replaceChildren(el('p', 'Survole un mot pour son détail, clique pour le garder.', 'note'));
    else detail.replaceChildren(fiche(blocs[i]));
  };
  const eclairer = (indices: number[], actif: boolean) => {
    for (const e of indices.flatMap((i) => lies[i])) e.classList.toggle('vise', actif);
  };
  /** Rend un élément sensible : il désigne un ou plusieurs blocs. */
  const brancher = (element: HTMLElement, indices: number[]) => {
    // Le mot qui porte le sens plutôt que la particule qui l'accompagne.
    const principal = indices.find((i) => !estOutil(blocs[i])) ?? indices[0];
    for (const i of indices) lies[i].push(element);
    element.addEventListener('mouseenter', () => { eclairer(indices, true); montrer(principal); });
    element.addEventListener('mouseleave', () => { eclairer(indices, false); montrer(choisi); });
    element.addEventListener('focus', () => montrer(principal));
    element.addEventListener('click', () => { choisi = choisi === principal ? null : principal; montrer(choisi ?? principal); });
    return principal;
  };

  /** Ponctuation entre deux mots ; un retour à la ligne en commence une nouvelle. */
  const entre = (t: string) => t.split('\n').flatMap((morceau, i) => [
    ...(i ? [el('span', '', 'a-la-ligne')] : []), ...(morceau.trim() ? [japonais('span', morceau.trim(), 'entre')] : []),
  ]);

  montrer(null);
  return {
    /** La phrase japonaise ; ponctuation et espaces restent tels quels. */
    japonaise(zone: HTMLElement) {
      const morceaux: (string | Node)[] = [];
      let reste = 0;
      places.forEach((place, i) => {
        if (!place) return;
        const span = tuile(blocs[i]);
        brancher(span, [i]);
        morceaux.push(...entre(texte.slice(reste, place.debut)), span);
        reste = place.fin;
      });
      morceaux.push(...entre(texte.slice(reste)));
      zone.replaceChildren(...morceaux);
    },
    /** La traduction, d'après les correspondances données par l'IA. */
    francaise(zone: HTMLElement, alignement: Segment[]) {
      const traduction = zone.textContent ?? '';
      const morceaux: (string | Node)[] = [];
      let reste = 0;
      const deja = new Set<number>();
      for (const { fr, ja } of alignement) {
        const debut = fr ? traduction.indexOf(fr, reste) : -1;
        const indices = couverts(texte, ja ?? '', places, deja);
        if (debut < 0 || !indices.length) continue;
        const span = el('span', fr, 'bout');
        span.classList.add(famille(blocs[brancher(span, indices)]));
        morceaux.push(traduction.slice(reste, debut), span);
        reste = debut + fr.length;
        for (const i of indices) deja.add(i);
      }
      if (!deja.size) return false;
      morceaux.push(traduction.slice(reste));
      zone.replaceChildren(...morceaux);
      return true;
    },
  };
}

function lecon(p: Point) {
  const li = el('li');
  const tete = el('div', '', 'entete');
  tete.append(japonais('strong', p.nom, 'jp'), el('span', p.unite.id, 'unite'));
  li.append(tete, el('p', p.unite.titre, 'sens'));
  if (p.unite.objectif) li.append(el('p', p.unite.objectif, 'role'));
  return li;
}

function section(titre: string, ...contenu: HTMLElement[]) {
  const s = el('section');
  s.append(el('h4', titre), ...contenu);
  return s;
}

function liste(classe: string, elements: HTMLElement[]) {
  const ul = el('ul', '', classe);
  ul.append(...elements);
  return ul;
}

/** Points de grammaire : ceux des leçons vues, puis les suivants repliés. */
function lecons(points: Point[]) {
  const vus = points.filter((p) => p.vu);
  const suite = points.filter((p) => !p.vu);
  const blocs: HTMLElement[] = [];
  if (vus.length) blocs.push(section('Dans tes leçons', liste('cartes lecons', vus.map(lecon))));
  if (suite.length) {
    const d = el('details', '', 'a-venir');
    d.append(el('summary', `Plus tard dans Kaiwa (${suite.length})`), liste('cartes lecons', suite.map(lecon)));
    blocs.push(d);
  }
  return blocs;
}

let demande = 0;

export async function afficherPhrase(panneau: HTMLElement, contexte: Contexte) {
  const texte = contexte.phrase;
  const numero = ++demande;
  const original = el('div', '', 'original');
  // L'ancienne analyse reste affichée jusqu'à ce que la nouvelle soit prête : pas de clignotement.
  try {
    const r = await invoke<Analyse>('analyser_phrase', { texte });
    if (numero !== demande) return;
    const traduction = el('div', '', 'ia');
    const detail = el('ul', '', 'cartes detail');
    const explication = el('div', '', 'ia');
    const liens = relier(texte, r.blocs, detail);
    liens.japonaise(original);

    const legende = el('p', '', 'familles');
    const presentes = new Map(r.blocs.map((b) => [famille(b), FAMILLES[b.nature]?.[1] ?? 'autre']));
    legende.append(...[...presentes].map(([classe, nom]) => el('span', nom, classe)));

    panneau.replaceChildren(...(contexte.repere ? [el('p', contexte.repere, 'repere')] : []), original, traduction, legende, detail, ...lecons(r.lecons));
    panneau.scrollTop = 0;
    if (r.tournures.length) {
      panneau.append(section('Tournures repérées', liste('cartes tournures', r.tournures.map((t) => {
        const li = el('li');
        li.append(japonais('strong', t.nom, 'jp'), el('p', t.explication, 'sens'));
        return li;
      }))));
    }
    panneau.append(explication, el('p', 'Analyse automatique par règles : elle peut se tromper.', 'note'));
    void proposer({ traduction, details: explication, colorier: liens.francaise }, contexte);
  } catch (e) {
    if (numero === demande) panneau.replaceChildren(japonais('p', texte, 'jp'), el('p', String(e), 'note'));
  }
}
