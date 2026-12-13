import { invoke } from '@tauri-apps/api/core';
import { afficherBilan } from './bilan';
import { aPreparer, cibleDe, demandeDe, enJaponais, etat, fiche, jaquette, motsNouveaux, partsDe, repere, resteDe, type Fiche, type Ouvrir } from './episodes';
import { $, ecrire, el, lire, lireReprise, nomDe } from './outils';
import { heure } from './repliques';
import { sortir } from './sortie';
import type { Serie } from './types';
import { avancement, preparer, quandTacheFinie, quandTachesChangent } from './taches';
import { proposerExplications } from './ia';
import { vignette } from './vignettes';
import { anneau, decor, icone } from './composants';

export const dossiers = () => lire<string[]>('dossiers', []);

export const retirerDossier = (dossier: string) => ecrire('dossiers', dossiers().filter((d) => d !== dossier));

export function ajouterDossier(dossier: string) {
  if (!dossiers().includes(dossier)) ecrire('dossiers', [...dossiers(), dossier]);
}

interface Saison { nom: string; fiches: Fiche[] }
interface Anime { cle: string; nom: string; teinte: number; saisons: Saison[] }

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
  const b = bouton('Vocabulaire', classe, () => void afficherBilan(cibleDe(f), ouvrir));
  b.title = 'Aperçu des mots de l’épisode avant de le regarder';
  return b;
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

/** L'affiche du haut : l'épisode à regarder, sa boîte posée à droite. */
function une(f: Fiche, ouvrir: Ouvrir, ...enPlus: HTMLElement[]) {
  const video = f.episode.video!;
  const bloc = el('section', '', `une teinte-${f.teinte}`);
  const fond = image('fond');
  vignette(fond, video, f.entame ? f.position : null, 1280);
  const texte = el('div', '', 'texte');
  const seul = f.episode.numero === null;
  const tag = el('p', '', 'surtitre');
  tag.append(el('b', f.entame ? 'Reprendre' : f.quand ? 'À suivre' : 'À regarder'), seul ? f.serie : `${f.serie === f.anime ? '' : `${f.serie.slice(f.anime.length + 3)} · `}${f.episode.titre}`);
  const titre = el('h2', seul ? f.episode.titre : f.anime);
  if (enJaponais(titre.textContent!)) titre.lang = 'ja';
  const infos = el('p', '', 'infos');
  if (f.entame) infos.append(el('span', `${resteDe(f)} min restantes`));
  else if (!f.aSousTitres) infos.append(el('span', 'Pas de sous-titres'));
  void partsDe([f]).then(([part]) => {
    if (part) infos.append(el('span', `${part.connus} % des mots connus`, 'juste'), el('span', motsNouveaux(part.nouveaux), 'neuf'));
  });
  texte.append(tag, titre, infos);
  if (f.entame) texte.append(avance(f));
  const actions = el('div', '', 'actions');
  const regarder = bouton(f.entame ? `Reprendre à ${heure(f.position)}` : 'Regarder', 'jouer-une', () => ouvrir(video));
  regarder.prepend(icone('lire'));
  actions.append(regarder);
  if (f.aSousTitres) actions.append(vocabulaire(f, ouvrir, ''));
  else actions.append(bouton('Générer les sous-titres', '', () => void preparer([demandeDe(f)])));
  actions.append(...enPlus);
  texte.append(actions);
  const pose = jaquette(f);
  pose.setAttribute('aria-hidden', 'true');
  vignette(pose, video);
  bloc.append(fond, texte, pose);
  return bloc;
}

/** Une boîte rangée : on en voit la tranche ; au survol elle pivote et montre sa jaquette. */
function boite(f: Fiche, ouvrir: Ouvrir) {
  const { video, titre } = f.episode;
  const b = bouton('', `range-objet teinte-${f.teinte}`, () => sortir(f, b, ouvrir));
  b.setAttribute('aria-label', [f.serie, titre, etat(f)].filter(Boolean).join(', '));
  b.tabIndex = -1;
  const objet = el('span', '', 'objet');
  const dos = el('span', '', 'dos');
  const nom = el('span', f.episode.numero === null ? titre : f.anime, 'nom');
  if (enJaponais(nom.textContent!)) nom.lang = 'ja';
  const rang = el('span', '', 'rang');
  if (f.fini || f.entame) rang.append(el('i', '', `pastille ${f.fini ? 'vu' : 'encours'}`));
  rang.append(repere(f));
  dos.append(el('i', '', 'filet'), nom, rang);
  const face = jaquette(f);
  face.classList.add('face');
  objet.append(dos, face);
  b.append(objet);
  if (!video) {
    b.disabled = true;
    return b;
  }
  // L'image n'est cherchée que si l'on s'arrête sur la boîte : une étagère peut en compter cinquante.
  let attente = 0;
  const viser = () => { attente = window.setTimeout(() => vignette(face, video), 120); };
  b.addEventListener('pointerenter', viser);
  b.addEventListener('focus', viser);
  for (const fin of ['pointerleave', 'blur']) b.addEventListener(fin, () => window.clearTimeout(attente));
  return b;
}

interface Presentation { voir?: () => void; choix?: HTMLElement; courante?: Fiche; rang?: number; suivi?: boolean }

/** Une étagère. `voir` ouvre la page de la série ; `choix` sert à changer de saison ; `suivi` dit combien sont vus. */
function etagere(titre: string, fiches: Fiche[], ouvrir: Ouvrir, { voir, choix, courante, rang = 0, suivi = false }: Presentation = {}) {
  const bloc = el('section', '', 'etagere');
  const tete = el('div', '', 'titre-etagere');
  const nom = el('h3');
  if (voir) {
    const lien = bouton(titre, 'vers-serie', voir);
    lien.title = 'Tous les épisodes';
    lien.append(icone('suite'));
    nom.append(lien);
  } else nom.append(titre);
  if (enJaponais(titre)) nom.lang = 'ja';
  tete.append(nom);
  if (choix) tete.append(choix);
  if (suivi) {
    const vus = fiches.filter((f) => f.fini).length;
    const zone = el('span', '', 'suivi-etagere');
    zone.append(anneau((vus / fiches.length) * 100), vus === fiches.length ? 'Tout vu' : `${vus} / ${fiches.length} vus`);
    tete.append(zone);
  }

  const rayon = el('div', '', 'rayon');
  const boites = fiches.map((f) => boite(f, ouvrir));
  rayon.append(...boites, el('span', '', 'vide-rayon'), decor(rang));
  // Une seule boîte par étagère dans le parcours au clavier ; les flèches passent de l'une à l'autre.
  const actives = boites.filter((b) => !b.disabled);
  const depart = courante ? boites[fiches.indexOf(courante)] : undefined;
  const premiere = depart && !depart.disabled ? depart : actives[0];
  if (premiere) premiere.tabIndex = 0;
  rayon.addEventListener('focusin', (e) => {
    for (const b of actives) b.tabIndex = b === e.target ? 0 : -1;
  });
  rayon.addEventListener('keydown', (e) => {
    const ici = actives.indexOf(document.activeElement as HTMLButtonElement);
    const vers = { ArrowRight: ici + 1, ArrowLeft: ici - 1, Home: 0, End: actives.length - 1 }[e.key];
    if (ici < 0 || vers === undefined || !actives[vers]) return;
    e.preventDefault();
    actives[vers].focus();
  });

  const defiler = (sens: number) => rayon.scrollBy({ left: sens * rayon.clientWidth * 0.85, behavior: 'smooth' });
  const gauche = bouton('', 'fleche gauche', () => defiler(-1));
  gauche.append(icone('retour'));
  gauche.setAttribute('aria-label', 'Épisodes précédents');
  const droite = bouton('', 'fleche droite', () => defiler(1));
  droite.append(icone('suite'));
  droite.setAttribute('aria-label', 'Épisodes suivants');
  const meuble = el('div', '', 'meuble');
  meuble.append(gauche, rayon, droite, el('div', '', 'planche'));
  bloc.append(tete, meuble);

  const majFleches = () => {
    gauche.hidden = rayon.scrollLeft < 8;
    droite.hidden = rayon.scrollLeft + rayon.clientWidth > rayon.scrollWidth - 8;
  };
  rayon.addEventListener('scroll', majFleches, { passive: true });
  new ResizeObserver(majFleches).observe(rayon);
  // L'étagère s'ouvre sur l'épisode en cours.
  if (depart) requestAnimationFrame(() => { rayon.scrollLeft = depart.offsetLeft - 120; });
  return bloc;
}

/** Une ligne de la liste d'épisodes d'une série. */
function ligne(f: Fiche, ouvrir: Ouvrir) {
  const { video, titre } = f.episode;
  const li = el('li');
  const b = bouton('', 'ligne-episode', () => ouvrir(video!));
  const cadre = image('vignette');
  cadre.append(jouer());
  if (video && f.duree && (f.entame || f.fini)) cadre.append(avance(f));
  const texte = el('span', '', 'description');
  const detail = f.entame ? `Reprendre à ${heure(f.position)} · encore ${resteDe(f)} min`
    : etat(f) || 'Pas encore regardé';
  const suivi = el('small', video ? avancement(video) : '', 'suivi');
  suivi.dataset.video = video ?? '';
  texte.append(el('strong', titre), el('small', detail), el('small', '', 'part'), suivi);
  b.append(el('span', repere(f), 'numero'), cadre, texte);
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
  const lignes = [...liste.children];
  (await partsDe(fiches)).forEach((part, i) => {
    const zone = lignes[i].querySelector('.part');
    if (part && zone) zone.textContent = `Vocabulaire : ${part.connus} % connu, ${part.familiers} % en cours ou vu en leçon, ${motsNouveaux(part.nouveaux)}`;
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
    void afficherParts(liste, tranche);
    void signalerConversions(liste, tranche).catch(() => {});
    for (const [i, b] of [...tranches.children].entries()) b.setAttribute('aria-pressed', String(i * TRANCHE === debut));
  };
  if (fiches.length > TRANCHE) {
    for (let i = 0; i < fiches.length; i += TRANCHE) {
      const tranche = fiches.slice(i, i + TRANCHE);
      const borne = (f: Fiche, rang: number) => f.episode.numero ?? rang;
      tranches.append(bouton(`${borne(tranche[0], i + 1)}–${borne(tranche[tranche.length - 1], i + tranche.length)}`, '', () => montrer(i)));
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
    blocs.push(une(vedette, ouvrir));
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

type Vue = 'etageres' | 'recents' | 'finir';
let vue: Vue = 'etageres';
let recherche = '';
let animes: Anime[] = [];

/** Sans accents ni casse, pour la recherche. */
const simple = (texte: string) => texte.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Un épisode de la vidéothèque d'après sa vidéo, et celui qui le suit. */
export function episodeDe(video: string) {
  const liste = animes.map(toutes).find((l) => l.some((f) => f.episode.video === video));
  if (!liste) return null;
  const i = liste.findIndex((f) => f.episode.video === video);
  return { fiche: liste[i], suivant: liste.slice(i + 1).find((f) => f.episode.video) };
}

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
  let rang = 0;
  animes = listes.flatMap((l) => l.series.map((s) => {
    const teinte = rang++;
    return {
      cle: `${l.dossier}\n${s.nom}`,
      nom: s.nom,
      teinte,
      saisons: s.saisons.map((saison) => ({ nom: saison.nom, fiches: saison.episodes.map((e) => fiche(s.nom, saison.nom, e, teinte)) })),
    };
  }));
  dessinerAccueil(listes.filter((l) => !l.series.length).map((l) => l.dossier));
}

let vides: string[] = [];

/** Redessine d'après la dernière lecture des dossiers. `sansVideo` : dossiers où rien n'a été trouvé. */
function dessinerAccueil(sansVideo = vides) {
  vides = sansVideo;
  const ouvrir = dernierOuvrir!;
  for (const b of $('vues').querySelectorAll<HTMLElement>('[data-vue]')) b.setAttribute('aria-pressed', String(page === null && b.dataset.vue === vue));
  const ouverte = animes.find((s) => s.cle === page);
  if (ouverte) {
    $('series').replaceChildren(...pageSerie(ouverte, ouvrir));
    return;
  }
  page = null;
  const cherche = simple(recherche.trim());
  const trouvees = animes.filter((a) => simple(a.nom).includes(cherche));
  const fiches = trouvees.flatMap(toutes);
  const blocs: HTMLElement[] = [];
  const rien = (texte: string) => blocs.push(el('p', texte, 'note rien'));

  if (vue !== 'etageres') {
    const choisies = fiches.filter((f) => f.episode.video && (vue === 'finir' ? f.entame : f.entame || f.fini)).sort((a, b) => b.quand - a.quand).slice(0, 60);
    if (choisies.length) blocs.push(etagere(vue === 'finir' ? 'À finir' : 'Regardés récemment', choisies, ouvrir));
    else rien(cherche ? `Rien ici pour « ${recherche.trim()} ».` : vue === 'finir' ? 'Aucun épisode commencé.' : 'Aucun épisode regardé pour l’instant.');
  } else {
    const vedette = aLaUne(animes.map(toutes));
    if (vedette && !cherche) {
      const serie = animes.find((s) => toutes(s).includes(vedette))!;
      blocs.push(une(vedette, ouvrir, bouton('Tous les épisodes', '', () => montrerPage(serie.cle))));
    }
    if (trouvees.length) {
      const videos = fiches.filter((f) => f.episode.video).length;
      const tete = el('div', '', 'titre-videotheque');
      tete.append(el('h2', 'Ma DVDthèque'), el('span', `${trouvees.length} série${trouvees.length > 1 ? 's' : ''} · ${videos} vidéo${videos > 1 ? 's' : ''} · survole une boîte, clique pour la sortir`, 'note'));
      blocs.push(tete);
    } else if (cherche) rien(`Aucune série ne correspond à « ${recherche.trim()} ».`);
    const etagereDe = (a: Anime): HTMLElement => {
      const choix = a.saisons.length > 1 ? selecteur(a, () => bloc.replaceWith(etagereDe(a))) : undefined;
      const bloc: HTMLElement = etagere(a.nom, a.saisons[saisonDe(a)].fiches, ouvrir,
        { voir: () => montrerPage(a.cle), choix, courante: aLaUne([toutes(a)]), rang: a.teinte, suivi: true });
      return bloc;
    };
    blocs.push(...trouvees.map(etagereDe));
  }
  for (const d of vides) blocs.push(el('p', `Aucune vidéo ni sous-titre trouvé dans « ${nomDe(d)} ».`, 'note'));
  if (!dossiers().length) {
    const vide = el('div', '', 'vide');
    const kanji = el('span', '映', 'kanji-vide');
    kanji.lang = 'ja';
    vide.append(kanji, el('h2', 'Ta DVDthèque commence ici'),
      el('p', 'Ajoute le dossier où tu ranges tes séries, ou ouvre directement une vidéo.', 'note'));
    blocs.push(vide);
  }
  $('series').replaceChildren(...blocs);
}

/** Étagères, récents ou à finir ; et la recherche d'une série. */
export function brancherAccueil() {
  for (const b of $('vues').querySelectorAll<HTMLElement>('[data-vue]')) {
    b.addEventListener('click', () => {
      vue = b.dataset.vue as Vue;
      page = null;
      dessinerAccueil();
      $('accueil').scrollTop = 0;
    });
  }
  const champ = $<HTMLInputElement>('recherche');
  champ.addEventListener('input', () => {
    recherche = champ.value;
    page = null;
    dessinerAccueil();
  });
}

// L'avancement se met à jour sur place ; la liste n'est reconstruite qu'à la fin d'une préparation.
quandTachesChangent(() => {
  for (const zone of document.querySelectorAll<HTMLElement>('.suivi')) zone.textContent = avancement(zone.dataset.video ?? '');
});
quandTacheFinie(() => {
  if (dernierOuvrir && !$('accueil').hidden) void afficherAccueil(dernierOuvrir);
});
