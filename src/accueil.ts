import { invoke } from '@tauri-apps/api/core';
import { afficherBilan } from './bilan';
import { preferences } from './preferences';
import { $, ecrire, el, lire, lireReprise, nomDe } from './outils';
import { heure } from './repliques';
import type { Episode, Part, Serie } from './types';
import { aConvertir, avancement, preparer, quandTacheFinie, quandTachesChangent, type Demande } from './taches';
import { vignette } from './vignettes';

export const dossiers = () => lire<string[]>('dossiers', []);

export const retirerDossier = (dossier: string) => ecrire('dossiers', dossiers().filter((d) => d !== dossier));

export function ajouterDossier(dossier: string) {
  if (!dossiers().includes(dossier)) ecrire('dossiers', [...dossiers(), dossier]);
}

type Ouvrir = (video: string) => void;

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
  cadre.append(el('span', numero === null ? '会' : String(numero), 'numero'), el('span', '▶', 'jouer'));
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
  actions.append(bouton(f.entame ? '▶ Reprendre' : '▶ Regarder', 'jouer-une', () => ouvrir(video)));
  if (f.aSousTitres) actions.append(vocabulaire(f, ouvrir, ''));
  else actions.append(bouton('Générer les sous-titres', '', () => void preparer([demandeDe(f)])));
  actions.append(...enPlus);
  texte.append(actions);
  bloc.append(fond, texte);
  return bloc;
}

/** Une série : rangée à faire défiler. `voir` ouvre la page de la série. */
function rangee(titre: string, fiches: Fiche[], ouvrir: Ouvrir, courante?: Fiche, voir?: () => void) {
  const bloc = el('section', '', 'serie');
  const bande = el('div', '', 'bande');
  bande.append(...fiches.map((f) => carte(f, ouvrir)));
  const defiler = (sens: number) => bande.scrollBy({ left: sens * bande.clientWidth * 0.85, behavior: 'smooth' });
  const gauche = bouton('‹', 'fleche gauche', () => defiler(-1));
  gauche.setAttribute('aria-label', 'Épisodes précédents');
  const droite = bouton('›', 'fleche droite', () => defiler(1));
  droite.setAttribute('aria-label', 'Épisodes suivants');
  const tete = el('div', '', 'titre-serie');
  const nom = el('h3');
  nom.append(voir ? bouton(`${titre} ›`, 'vers-serie', voir) : titre);
  tete.append(nom, el('span', `${fiches.length} épisode${fiches.length > 1 ? 's' : ''}`, 'note'));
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
  cadre.append(el('span', '▶', 'jouer'));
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
    if (f.aSousTitres) li.append(vocabulaire(f, ouvrir, 'vocabulaire-ligne'));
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

const TRANCHE = 10;

/** Page d'une série : bandeau, puis les épisodes par tranches de dix. */
function pageSerie(nom: string, fiches: Fiche[], ouvrir: Ouvrir) {
  const blocs: HTMLElement[] = [];
  const retour = bouton('← Accueil', 'retour-accueil', () => void retourAccueil());
  retour.title = 'Retour à l’accueil (Échap)';
  blocs.push(retour);
  const vedette = aLaUne([fiches]);
  if (vedette) {
    const lisibles = fiches.filter((f) => f.episode.video).length;
    const bandeau = une(vedette, ouvrir, nom, `${vedette.episode.titre} · ${lisibles} vidéo${lisibles > 1 ? 's' : ''} sur ${fiches.length} épisodes`);
    bandeau.classList.add('bandeau');
    blocs.push(bandeau);
  } else {
    blocs.push(el('h2', nom, 'titre-page'));
  }
  const tete = el('div', '', 'titre-serie');
  tete.append(el('h3', 'Épisodes'));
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
  montrer(vedette ? Math.floor(fiches.indexOf(vedette) / TRANCHE) * TRANCHE : 0);
  blocs.push(tete, liste);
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
  const series = listes.flatMap((l) => l.series.map((s) => ({
    cle: `${l.dossier}\n${s.nom}`, nom: s.nom, fiches: s.episodes.map((e) => fiche(s.nom, e)),
  })));
  const ouverte = series.find((s) => s.cle === page);
  if (ouverte) {
    $('series').replaceChildren(...pageSerie(ouverte.nom, ouverte.fiches, ouvrir));
    return;
  }
  page = null;
  const vedette = aLaUne(series.map((s) => s.fiches));
  const blocs: HTMLElement[] = [];
  if (vedette) {
    const serie = series.find((s) => s.fiches.includes(vedette))!;
    blocs.push(une(vedette, ouvrir, undefined, undefined, bouton('Tous les épisodes', '', () => montrerPage(serie.cle))));
  }
  const autres = series.flatMap((s) => s.fiches).filter((f) => f.entame && f !== vedette).sort((a, b) => b.quand - a.quand);
  if (autres.length) blocs.push(rangee('À reprendre', autres, ouvrir));
  blocs.push(...series.map((s) => rangee(s.nom, s.fiches, ouvrir, vedette, () => montrerPage(s.cle))));
  for (const l of listes.filter((l) => !l.series.length)) {
    blocs.push(el('p', `Aucune vidéo ni sous-titre trouvé dans « ${nomDe(l.dossier)} ».`, 'note'));
  }
  if (!dossiers().length) {
    const vide = el('div', '', 'vide');
    vide.append(el('span', '会', 'sceau'), el('h2', 'Rien à regarder pour l’instant'),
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
