import { invoke } from '@tauri-apps/api/core';
import { afficherBilan } from './bilan';
import { preferences } from './preferences';
import { $, ecrire, el, lire, lireReprise, nomDe } from './outils';
import { heure } from './repliques';
import type { Episode, Part, Serie } from './types';
import { aConvertir, avancement, preparer, quandTacheFinie, quandTachesChangent, type Demande } from './taches';
import { proposerExplications } from './ia';
import { vignette } from './vignettes';
import { icone } from './composants';

export const dossiers = () => lire<string[]>('dossiers', []);

export const retirerDossier = (dossier: string) => ecrire('dossiers', dossiers().filter((d) => d !== dossier));

export function ajouterDossier(dossier: string) {
  if (!dossiers().includes(dossier)) ecrire('dossiers', [...dossiers(), dossier]);
}

type Ouvrir = (video: string) => void;

interface Saison { nom: string; fiches: Fiche[] }
interface Anime { cle: string; nom: string; saisons: Saison[] }

/** Saison choisie par l'utilisateur, le temps de la session. */
const choisies = new Map<string, number>();

const toutes = (a: Anime) => a.saisons.flatMap((s) => s.fiches);

/** La saison à montrer : celle choisie, sinon celle de l'épisode à regarder. */
function saisonDe(a: Anime) {
  const suivante = aLaUne([toutes(a)]);
  const i = choisies.get(a.cle) ?? a.saisons.findIndex((s) => suivante && s.fiches.includes(suivante));
  return Math.min(Math.max(i, 0), a.saisons.length - 1);
}

function selecteur(a: Anime, changer: (i: number) => void) {
  const s = el('select', '', 'saison');
  s.setAttribute('aria-label', `Saison de ${a.nom}`);
  a.saisons.forEach((saison, i) => s.add(new Option(saison.nom, String(i))));
  s.value = String(saisonDe(a));
  s.addEventListener('change', () => {
    choisies.set(a.cle, Number(s.value));
    changer(Number(s.value));
  });
  return s;
}

interface Fiche {
  serie: string;
  episode: Episode;
  position: number;
  duree: number;
  /** Dernière lecture (millisecondes), 0 si jamais ouvert. */
  quand: number;
  /** Épisode regardé jusqu'au générique de fin. */
  fini: boolean;
  entame: boolean;
  aSousTitres: boolean;
}

function fiche(serie: string, episode: Episode): Fiche {
  const r = episode.video ? lireReprise(episode.video) : {};
  const { position = 0, duree = 0, quand = 0 } = r;
  const fini = duree > 0 && position > duree - 120;
  return {
    serie, episode, position, duree, quand, fini,
    entame: !fini && position > 5,
    aSousTitres: episode.sous_titres || !!r.sousTitres,
  };
}

function etat(f: Fiche) {
  if (!f.episode.video) return 'Vidéo absente';
  if (f.fini) return 'Regardé';
  if (f.entame) return `Reprendre à ${heure(f.position)}`;
  if (f.aSousTitres) return '';
  return aConvertir(f.episode.video) ? 'À préparer' : 'Pas de sous-titres';
}

/** Ce qu'il faudrait préparer avant de regarder : conversion d'un MKV, transcription faute de sous-titres. */
const aPreparer = (f: Fiche) => !!f.episode.video && (!f.aSousTitres || aConvertir(f.episode.video));
const demandeDe = (f: Fiche): Demande => ({ video: f.episode.video!, transcrire: f.aSousTitres ? 'non' : 'si-absent' });

function avance(f: Fiche) {
  const barre = el('span', '', 'avance');
  const part = el('i');
  part.style.width = `${f.fini ? 100 : Math.min(100, (f.position / f.duree) * 100)}%`;
  barre.append(part);
  return barre;
}

function bouton(texte: string, classe: string, action: () => void) {
  const b = el('button', texte, classe);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}

/** Le rond « lire » au centre d'une vignette. */
function jouer() {
  const rond = el('span', '', 'jouer');
  rond.append(icone('lire'));
  return rond;
}

function image(classe: string) {
  const cadre = el('span', '', classe);
  const img = el('img');
  img.alt = '';
  img.hidden = true;
  cadre.append(img);
  return cadre;
}

function vocabulaire(f: Fiche, ouvrir: Ouvrir, classe: string) {
  const b = bouton('Vocabulaire', classe, () => void afficherBilan(`${f.serie} · ${f.episode.titre}`, f.episode.video!, ouvrir));
  b.title = 'Aperçu des mots de l’épisode avant de le regarder';
  return b;
}

function carte(f: Fiche, ouvrir: Ouvrir) {
  const { video, numero, titre } = f.episode;
  const bloc = el('div', '', 'carte');
  const b = bouton('', 'episode', () => ouvrir(video!));
  const cadre = image('vignette');
  cadre.append(el('span', numero === null ? '会' : String(numero), 'numero'), jouer());
  if (video && f.duree && (f.entame || f.fini)) cadre.append(avance(f));
  b.append(cadre, el('strong', titre), el('small', etat(f)));
  bloc.append(b);
  if (!video) {
    b.disabled = true;
    return bloc;
  }
  vignette(cadre, video);
  if (f.aSousTitres) bloc.append(vocabulaire(f, ouvrir, 'vocabulaire'));
  return bloc;
}

/** L'épisode mis en avant : celui qu'on regardait, sinon le suivant, sinon le premier. */
function aLaUne(series: Fiche[][]): Fiche | undefined {
  const vus = series.flat().filter((f) => f.episode.video && f.quand + f.position > 0);
  // Les lectures d'avant l'horodatage ont `quand` à 0 : un épisode entamé passe alors devant.
  const dernier = vus.sort((a, b) => b.quand - a.quand || Number(b.entame) - Number(a.entame))[0];
  if (!dernier) return series.flat().find((f) => f.episode.video);
  if (!dernier.fini) return dernier;
  const liste = series.find((s) => s.includes(dernier))!;
  return liste.slice(liste.indexOf(dernier) + 1).find((f) => f.episode.video) ?? dernier;
}

function une(f: Fiche, ouvrir: Ouvrir, titre = f.episode.titre, surtitre = f.serie, ...enPlus: HTMLElement[]) {
  const video = f.episode.video!;
  const bloc = el('section', '', 'une');
  const fond = image('fond');
  vignette(fond, video, f.entame ? f.position : null, 1280);
  const texte = el('div', '', 'texte');
  texte.append(el('p', surtitre, 'surtitre'), el('h2', titre));
  if (f.entame) {
    const reste = Math.max(1, Math.round((f.duree - f.position) / 60));
    texte.append(el('p', `Tu t’es arrêté à ${heure(f.position)} · encore ${reste} min`), avance(f));
  } else {
    texte.append(el('p', f.aSousTitres ? 'Prêt à regarder' : 'Pas de sous-titres'));
  }
  const actions = el('div', '', 'actions');
  const regarder = bouton(f.entame ? 'Reprendre' : 'Regarder', 'jouer-une', () => ouvrir(video));
  regarder.prepend(icone('lire'));
  actions.append(regarder);
  if (f.aSousTitres) actions.append(vocabulaire(f, ouvrir, ''));
  else actions.append(bouton('Générer les sous-titres', '', () => void preparer([demandeDe(f)])));
  actions.append(...enPlus);
  texte.append(actions);
  bloc.append(fond, texte);
  return bloc;
}

/** Une série : rangée à faire défiler. `voir` ouvre la page de la série ; `choix` sert à changer de saison. */
function rangee(titre: string, fiches: Fiche[], ouvrir: Ouvrir, courante?: Fiche, voir?: () => void, choix?: HTMLElement) {
  const bloc = el('section', '', 'serie');
  const bande = el('div', '', 'bande');
  bande.append(...fiches.map((f) => carte(f, ouvrir)));
  const defiler = (sens: number) => bande.scrollBy({ left: sens * bande.clientWidth * 0.85, behavior: 'smooth' });
  const gauche = bouton('', 'fleche gauche', () => defiler(-1));
  gauche.append(icone('retour'));
  gauche.setAttribute('aria-label', 'Épisodes précédents');
  const droite = bouton('', 'fleche droite', () => defiler(1));
  droite.append(icone('suite'));
  droite.setAttribute('aria-label', 'Épisodes suivants');
  const tete = el('div', '', 'titre-serie');
  const nom = el('h3');
  if (voir) {
    const lien = bouton(titre, 'vers-serie', voir);
    lien.append(icone('suite'));
    nom.append(lien);
  } else nom.append(titre);
  tete.append(nom, ...(choix ? [choix] : []), el('span', `${fiches.length} épisode${fiches.length > 1 ? 's' : ''}`, 'note'));
  const piste = el('div', '', 'piste');
  piste.append(gauche, bande, droite);
  bloc.append(tete, piste);

  const majFleches = () => {
    gauche.hidden = bande.scrollLeft < 8;
    droite.hidden = bande.scrollLeft + bande.clientWidth > bande.scrollWidth - 8;
  };
  bande.addEventListener('scroll', majFleches, { passive: true });
  new ResizeObserver(majFleches).observe(bande);
  // La rangée s'ouvre sur l'épisode en cours.
  const i = courante ? fiches.indexOf(courante) : -1;
  if (i > 0) requestAnimationFrame(() => { bande.scrollLeft = (bande.children[i] as HTMLElement).offsetLeft - bande.offsetLeft - 40; });
  return bloc;
}

/** Une ligne de la liste d'épisodes d'une série. */
function ligne(f: Fiche, ouvrir: Ouvrir) {
  const { video, numero, titre } = f.episode;
  const li = el('li');
  const b = bouton('', 'ligne-episode', () => ouvrir(video!));
  const cadre = image('vignette');
  cadre.append(jouer());
  if (video && f.duree && (f.entame || f.fini)) cadre.append(avance(f));
  const texte = el('span', '', 'description');
  const detail = f.entame ? `Reprendre à ${heure(f.position)} · encore ${Math.max(1, Math.round((f.duree - f.position) / 60))} min`
    : etat(f) || 'Pas encore regardé';
  const suivi = el('small', video ? avancement(video) : '', 'suivi');
  suivi.dataset.video = video ?? '';
  texte.append(el('strong', titre), el('small', detail), el('small', '', 'part'), suivi);
  b.append(el('span', numero === null ? '会' : String(numero), 'numero'), cadre, texte);
  li.append(b);
  if (!video) b.disabled = true;
  else {
    vignette(cadre, video);
    if (aPreparer(f)) li.append(bouton('Préparer', 'vocabulaire-ligne', () => void preparer([demandeDe(f)])));
    if (f.aSousTitres) {
      li.append(vocabulaire(f, ouvrir, 'vocabulaire-ligne'));
      const ia = bouton('Expliquer (IA)', 'vocabulaire-ligne', () => void proposerExplications(video, lireReprise(video).sousTitres || null));
      ia.title = 'Demander à l’IA d’expliquer toutes les répliques de l’épisode (consomme ton plafond mensuel)';
      li.append(ia);
    }
  }
  return li;
}

/** Ajoute à chaque ligne la part du vocabulaire déjà connue, une fois calculée. */
async function afficherParts(liste: HTMLElement, fiches: Fiche[]) {
  const avec = fiches.map((f, i) => ({ f, ligne: liste.children[i] })).filter(({ f }) => f.episode.video && f.aSousTitres);
  if (!avec.length) return;
  const episodes = avec.map(({ f }) => ({ video: f.episode.video!, choisis: lireReprise(f.episode.video!).sousTitres || null }));
  const parts = await invoke<(Part | null)[]>('parts', { episodes, seuil: preferences().seuil });
  avec.forEach(({ ligne }, i) => {
    const part = parts[i];
    const zone = ligne.querySelector('.part');
    if (part && zone) zone.textContent = `Vocabulaire : ${part.connus} % connu, ${part.familiers} % en cours ou vu en leçon`;
  });
}

/** Propose « Préparer » sur les vidéos que cette machine ne lirait pas telles quelles. */
async function signalerConversions(liste: HTMLElement, fiches: Fiche[]) {
  const aVoir = fiches.map((f, i) => ({ f, ligne: liste.children[i] })).filter(({ f }) => f.episode.video && !aPreparer(f));
  if (!aVoir.length) return;
  const reponses = await invoke<boolean[]>('a_convertir', { videos: aVoir.map(({ f }) => f.episode.video!) });
  aVoir.forEach(({ f, ligne }, i) => {
    if (!reponses[i]) return;
    const b = bouton('Préparer', 'vocabulaire-ligne', () => void preparer([demandeDe(f)]));
    b.title = 'Convertir d’avance : cette vidéo ne se lirait pas telle quelle';
    ligne.querySelector('.ligne-episode')?.after(b);
  });
}

const TRANCHE = 10;

/** La liste des épisodes d'une saison, par tranches de dix. */
function listeEpisodes(fiches: Fiche[], ouvrir: Ouvrir, vedette: Fiche | undefined, entete: HTMLElement[]) {
  const tete = el('div', '', 'titre-serie');
  tete.append(el('h3', 'Épisodes'), ...entete);
  const restants = fiches.filter(aPreparer);
  if (restants.length) {
    const tout = bouton(`Préparer ${restants.length} épisode${restants.length > 1 ? 's' : ''}`, '', () => void preparer(restants.map(demandeDe)));
    tout.title = 'Convertir les MKV et transcrire les épisodes sans sous-titres, à la suite';
    tete.append(tout);
  }
  const liste = el('ol', '', 'episodes');
  const tranches = el('div', '', 'tranches');
  const montrer = (debut: number) => {
    const tranche = fiches.slice(debut, debut + TRANCHE);
    liste.replaceChildren(...tranche.map((f) => ligne(f, ouvrir)));
    // Sans compte relié, la liste reste telle quelle.
    void afficherParts(liste, tranche).catch(() => {});
    void signalerConversions(liste, tranche).catch(() => {});
    for (const [i, b] of [...tranches.children].entries()) b.setAttribute('aria-pressed', String(i * TRANCHE === debut));
  };
  if (fiches.length > TRANCHE) {
    for (let i = 0; i < fiches.length; i += TRANCHE) {
      const tranche = fiches.slice(i, i + TRANCHE);
      const repere = (f: Fiche, rang: number) => f.episode.numero ?? rang;
      tranches.append(bouton(`${repere(tranche[0], i + 1)}–${repere(tranche[tranche.length - 1], i + tranche.length)}`, '', () => montrer(i)));
    }
    tete.append(tranches);
  }
  // La liste s'ouvre sur la tranche de l'épisode en cours.
  const courant = vedette ? fiches.indexOf(vedette) : -1;
  montrer(courant > 0 ? Math.floor(courant / TRANCHE) * TRANCHE : 0);
  return [tete, liste];
}

/** Page d'une série : bandeau, choix de la saison, épisodes. */
function pageSerie(a: Anime, ouvrir: Ouvrir) {
  const blocs: HTMLElement[] = [];
  const retour = bouton('Accueil', 'retour-accueil', () => void retourAccueil());
  retour.prepend(icone('retour'));
  retour.title = 'Retour à l’accueil (Échap)';
  blocs.push(retour);
  const vedette = aLaUne([toutes(a)]);
  if (vedette) {
    const n = a.saisons.length;
    const saison = a.saisons.find((s) => s.fiches.includes(vedette))?.nom;
    const resume = [saison, vedette.episode.titre, n > 1 ? `${n} saisons` : `${toutes(a).length} épisodes`].filter(Boolean).join(' · ');
    const bandeau = une(vedette, ouvrir, a.nom, resume);
    bandeau.classList.add('bandeau');
    blocs.push(bandeau);
  } else {
    blocs.push(el('h2', a.nom, 'titre-page'));
  }
  const zone = el('div', '', 'saison-episodes');
  const montrer = () => {
    const choix = a.saisons.length > 1 ? [selecteur(a, montrer)] : [];
    zone.replaceChildren(...listeEpisodes(a.saisons[saisonDe(a)].fiches, ouvrir, vedette, choix));
  };
  montrer();
  blocs.push(zone);
  return blocs;
}

let demande = 0;
/** Série dont la page est ouverte, ou `null` sur l'accueil. */
let page: string | null = null;
let dernierOuvrir: Ouvrir | null = null;
let defilementAccueil = 0;

const montrerPage = (cle: string) => {
  defilementAccueil = $('accueil').scrollTop;
  page = cle;
  void afficherAccueil(dernierOuvrir!).then(() => { $('accueil').scrollTop = 0; });
};

/** Revient de la page d'une série ; faux si l'on était déjà sur l'accueil. */
export function retourAccueil() {
  if (page === null) return false;
  page = null;
  void afficherAccueil(dernierOuvrir!).then(() => { $('accueil').scrollTop = defilementAccueil; });
  return true;
}

export async function afficherAccueil(ouvrir: Ouvrir) {
  const numero = ++demande;
  dernierOuvrir = ouvrir;
  const listes = await Promise.all(dossiers().map(async (d) => ({ dossier: d, series: await invoke<Serie[]>('bibliotheque', { dossier: d }) })));
  if (numero !== demande) return;
  const series: Anime[] = listes.flatMap((l) => l.series.map((s) => ({
    cle: `${l.dossier}\n${s.nom}`,
    nom: s.nom,
    saisons: s.saisons.map((saison) => ({
      nom: saison.nom,
      fiches: saison.episodes.map((e) => fiche(saison.nom ? `${s.nom} · ${saison.nom}` : s.nom, e)),
    })),
  })));
  const ouverte = series.find((s) => s.cle === page);
  if (ouverte) {
    $('series').replaceChildren(...pageSerie(ouverte, ouvrir));
    return;
  }
  page = null;
  const vedette = aLaUne(series.map(toutes));
  const blocs: HTMLElement[] = [];
  if (vedette) {
    const serie = series.find((s) => toutes(s).includes(vedette))!;
    blocs.push(une(vedette, ouvrir, undefined, undefined, bouton('Tous les épisodes', '', () => montrerPage(serie.cle))));
  }
  const autres = series.flatMap(toutes).filter((f) => f.entame && f !== vedette).sort((a, b) => b.quand - a.quand);
  // Hors de leur série, les épisodes disent d'où ils viennent.
  const nommes = autres.map((f) => ({ ...f, episode: { ...f.episode, titre: `${f.serie} · ${f.episode.titre}` } }));
  if (nommes.length) blocs.push(rangee('À reprendre', nommes, ouvrir));
  const rangeeDe = (a: Anime): HTMLElement => {
    const choix = a.saisons.length > 1 ? selecteur(a, () => bloc.replaceWith(rangeeDe(a))) : undefined;
    const bloc: HTMLElement = rangee(a.nom, a.saisons[saisonDe(a)].fiches, ouvrir, vedette, () => montrerPage(a.cle), choix);
    return bloc;
  };
  blocs.push(...series.map(rangeeDe));
  for (const l of listes.filter((l) => !l.series.length)) {
    blocs.push(el('p', `Aucune vidéo ni sous-titre trouvé dans « ${nomDe(l.dossier)} ».`, 'note'));
  }
  if (!dossiers().length) {
    const vide = el('div', '', 'vide');
    const kanji = el('span', '会', 'kanji-vide');
    kanji.lang = 'ja';
    vide.append(kanji, el('h2', 'Ta vidéothèque commence ici'),
      el('p', 'Ajoute le dossier où tu ranges tes séries, ou ouvre directement une vidéo.', 'note'));
    blocs.push(vide);
  }
  $('series').replaceChildren(...blocs);
}

// L'avancement se met à jour sur place ; la liste n'est reconstruite qu'à la fin d'une préparation.
quandTachesChangent(() => {
  for (const zone of document.querySelectorAll<HTMLElement>('.suivi')) zone.textContent = avancement(zone.dataset.video ?? '');
});
quandTacheFinie(() => {
  if (dernierOuvrir && !$('accueil').hidden) void afficherAccueil(dernierOuvrir);
});
