import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { ancrage, choisirPosition, installerPoignee, position, type Position } from './disposition';
import { duPanneau, fermerFenetre, ouvrirFenetre, versPanneau, type OngletDetache } from './pont';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open } from '@tauri-apps/plugin-dialog';
import { episodeDe } from './accueil';
import { afficherBilan } from './bilan';
import { cibleDe, motsNouveaux, partsDe } from './episodes';
import { remplirFiche } from './fiche';
import { $, ecrire, ecrireReprise, el, lire, lireReprise, nomDe, titreFichier } from './outils';
import { quandDemandeIA } from './explication';
import { afficherPhrase } from './phrase';
import { afficherMot, legende, preferences, regler as preferer, type Furigana } from './preferences';
import { aLInstant, derniereCommencee, heure, laPlusProche, precedente, suivante } from './repliques';
import { proposerExplications } from './ia';
import { attendre, avancement, preparer, quandTacheFinie, quandTachesChangent } from './taches';
import { vignette } from './vignettes';
import type { Candidat, Contexte, Ligne, Mot, Ouverture } from './types';

const video = $<HTMLVideoElement>('video');
const cadre = $('cadre');
const zone = $('sous-titre');
const fiche = $('fiche');
const panneau = $('panneau');
const vuePhrase = $('phrase');
const liste = $('repliques');
const choix = $<HTMLSelectElement>('choix-st');
const barre = $<HTMLInputElement>('barre');
const volume = $<HTMLInputElement>('volume');
const taille = $<HTMLInputElement>('taille');

let cheminVideo = '';
/** Titre tiré du fichier : repère du cache de l'IA et des cartes, quel que soit le titre affiché. */
let nomVideo = '';
let lignes: Ligne[] = [];
let decalage = 0; // secondes ajoutées aux temps des sous-titres
let affichees = '';
let pauseParReplique = false;
let masque = false;
let revelee = -1; // début de la réplique dévoilée en mode masqué
let arretee = -1; // début de la réplique sur laquelle on s'est déjà arrêté
let reprendreApresFiche = false;
let inactivite = 0;
const VITESSES = [1, 0.9, 0.75, 0.6];
let vitesse = 1;
let repeter = false;
let repetee: Ligne | undefined; // réplique en cours de répétition
let attente = 0; // minuterie du silence entre deux répétitions
let discret = false; // reprise d'une répétition : l'habillage ne réapparaît pas
type Onglet = 'phrase' | 'repliques' | 'reglages';
const BOUTONS: Record<Onglet, string> = { phrase: 'btn-phrase', repliques: 'btn-repliques', reglages: 'btn-reglages' };
let onglet: Onglet | null = null; // onglet du panneau dans la fenêtre, null s'il est fermé
let externe: OngletDetache | null = null; // onglet de la fenêtre séparée, null si elle est fermée
let contexte: Contexte | null = null; // dernière réplique analysée
let analysee = -1; // début de la réplique analysée
let effacement = 0;
let demandee = ''; // vidéo qu'on veut voir, même pendant sa conversion
let enConversion = false;
let dejaRepris = ''; // vidéo rouverte après avoir constaté que son image ne s'affiche pas

const dire = (texte: string) => { $('message').textContent = texte; };
const maintenant = () => video.currentTime - decalage;

/** Confirme brièvement un réglage dont l'icône ne dit pas tout. */
function annoncer(texte: string) {
  $('annonce').textContent = texte;
  window.clearTimeout(effacement);
  effacement = window.setTimeout(() => { $('annonce').textContent = ''; }, 1600);
}

const montrerEtat = (lit: boolean) => $('lecture').classList.toggle('lit', lit);

function enregistrer() {
  if (!cheminVideo || video.readyState === 0) return;
  ecrireReprise(cheminVideo, { position: video.currentTime, duree: video.duration || 0, decalage, sousTitres: choix.value, quand: Date.now() });
}

/* ---- Habillage : il s'efface pendant la lecture ---- */
function reveiller() {
  cadre.classList.remove('inactif');
  window.clearTimeout(inactivite);
  inactivite = window.setTimeout(() => {
    const occupe = (video.paused && !attente) || !fiche.hidden || cadre.querySelector('.voile:hover');
    if (!occupe) cadre.classList.add('inactif');
  }, 2500);
}

/* ---- Sous-titres ---- */
function dessiner(force = false, garderFiche = false) {
  const actives = aLInstant(lignes, maintenant());
  const signature = actives.map((l) => l.debut).join('|');
  if (!force && signature === affichees) return;
  affichees = signature;
  if (!garderFiche) fermerFiche(false);
  surligner();
  // L'analyse ouverte suit la réplique à l'écran ; entre deux répliques, la dernière reste affichée.
  if (!force && visible('phrase') && actives.length && actives.map((l) => l.texte).join('\n') !== contexte?.phrase) remplirAnalyse();
  if (masque && actives.length && !actives.some((l) => l.debut === revelee)) {
    const b = el('button', 'Voir le sous-titre (V)', 'voir');
    b.type = 'button';
    b.addEventListener('click', reveler);
    zone.replaceChildren(b);
    return;
  }
  zone.replaceChildren(...actives.flatMap((replique) => replique.lignes.map((mots) => {
    const p = el('p');
    const ligne = el('span', '', 'ligne');
    ligne.append(...mots.map((mot) => (mot.cliquable ? bouton(mot) : mot.texte)));
    p.append(ligne);
    return p;
  })));
  signaler(actives);
}

/** Rappel discret, au-dessus du sous-titre : la réplique emploie un point vu en leçon. */
function signaler(actives: Ligne[]) {
  const points = [...new Set(actives.flatMap((l) => l.points))];
  if (!points.length || !preferences().grammaire) return;
  const b = el('button', points.join(' · '), 'points');
  b.type = 'button';
  b.lang = 'ja';
  b.title = 'Vu en leçon : analyser la phrase (G)';
  b.addEventListener('click', () => { b.blur(); analyser(); });
  zone.prepend(b);
}

function bouton(mot: Mot) {
  const b = el('span', '', 'mot');
  afficherMot(b, mot);
  b.addEventListener('click', () => ouvrirFiche(mot, b));
  return b;
}

function reveler() {
  const courante = aLInstant(lignes, maintenant())[0] ?? derniereCommencee(lignes, maintenant());
  if (!courante) return;
  revelee = courante.debut;
  dessiner(true);
}

/* ---- Fiche d'un mot ---- */
function placerFiche(ancre: HTMLElement) {
  if (fiche.hidden || !ancre.isConnected) return;
  const c = cadre.getBoundingClientRect();
  const a = ancre.getBoundingClientRect();
  const largeur = fiche.offsetWidth;
  const gauche = Math.min(Math.max(8, a.left - c.left + a.width / 2 - largeur / 2), c.width - largeur - 8);
  const dessous = c.bottom - a.top + 10;
  fiche.style.left = `${gauche}px`;
  fiche.style.bottom = `${dessous}px`;
  fiche.style.maxHeight = `${Math.max(140, c.height - dessous - 8)}px`;
}

function ouvrirFiche(mot: Mot, ancre: HTMLElement) {
  const enSilence = annulerAttente();
  if (fiche.hidden) reprendreApresFiche = enSilence || !video.paused;
  video.pause();
  montrerEtat(false);
  zone.querySelector('.choisi')?.classList.remove('choisi');
  ancre.classList.add('choisi');
  reveiller();
  // L'habillage réapparaît et déplace le sous-titre : on place la fiche une fois la transition finie.
  const replique = aLInstant(lignes, maintenant()).find((l) => l.lignes.some((m) => m.includes(mot)));
  const ou = replique && {
    phrase: replique.texte.split('\n').join(' '),
    episode: nomVideo,
    temps: Math.max(0, replique.debut + decalage),
  };
  void remplirFiche(fiche, mot, () => fermerFiche(true), () => placerFiche(ancre), ou);
  window.setTimeout(() => placerFiche(ancre), 300);
}

function fermerFiche(reprendre: boolean) {
  if (fiche.hidden) return false;
  fiche.hidden = true;
  zone.querySelector('.choisi')?.classList.remove('choisi');
  if (reprendre && reprendreApresFiche) jouer();
  reprendreApresFiche = false;
  return true;
}

/* ---- Panneau : analyse, répliques, réglages ; sur un côté de la vidéo ou dans sa propre fenêtre ---- */
const visible = (vue: Onglet) => onglet === vue || externe === vue;

function marquerBoutons() {
  for (const [nom, bouton] of Object.entries(BOUTONS)) $(bouton).setAttribute('aria-pressed', String(visible(nom as Onglet)));
}

/** Affiche un onglet dans la fenêtre du lecteur (null : ferme). */
function ancrer(vue: Onglet | null) {
  // La vidéo change de taille : la fiche ne serait plus à sa place.
  if ((vue === null) !== (onglet === null)) fermerFiche(false);
  onglet = vue;
  panneau.hidden = vue === null;
  $('poignee').hidden = vue === null;
  fermerMenu();
  for (const nom of Object.keys(BOUTONS)) {
    $(nom).hidden = nom !== vue;
    $(`onglet-${nom}`).setAttribute('aria-selected', String(nom === vue));
  }
  marquerBoutons();
  if (vue === 'repliques') surligner();
  reveiller();
}

function envoyerTout() {
  if (!externe) return;
  versPanneau('titre', nomVideo);
  versPanneau('onglet', externe);
  versPanneau('lignes', lignesDetachees());
  versPanneau('masque', masque);
  versPanneau('courante', rangCourant());
  versPanneau('analyse', contexte);
}

async function detacher(vue: OngletDetache) {
  const nouvelle = externe === null;
  externe = vue;
  ancrer(null);
  try {
    // Une fenêtre neuve annonce elle-même qu'elle est prête à recevoir.
    await ouvrirFenetre(() => { externe = null; marquerBoutons(); });
    if (!nouvelle) envoyerTout();
  } catch (e) {
    externe = null;
    marquerBoutons();
    dire(`Fenêtre séparée impossible : ${e}`);
  }
}

/** Les réglages restent toujours à côté de la vidéo ; le reste suit la disposition choisie. */
function montrer(vue: Onglet | null) {
  if (vue && vue !== 'reglages' && position() === 'detache') void detacher(vue);
  else ancrer(vue);
}

function fermerExterne() {
  if (!externe) return;
  externe = null;
  marquerBoutons();
  void fermerFenetre();
}

function fermerPanneau() {
  if (externe) fermerExterne();
  else if (onglet) ancrer(null);
  else return false;
  return true;
}

/** Un second appui sur le même bouton referme ce qu'il a ouvert. */
function basculerPanneau(vue: Onglet) {
  if (onglet === vue) ancrer(null);
  else if (externe === vue) fermerExterne();
  else if (vue === 'phrase') analyser();
  else montrer(vue);
}

function placer(p: Position) {
  const vue = externe ?? onglet ?? 'phrase';
  fermerFiche(false);
  choisirPosition(p);
  majMenu();
  if (p === 'detache') {
    void detacher(vue === 'reglages' ? 'phrase' : vue);
  } else {
    fermerExterne();
    ancrer(vue);
  }
  if (vue === 'phrase') remplirAnalyse();
}

function fermerMenu() {
  if ($('menu-disposition').hidden) return false;
  $('menu-disposition').hidden = true;
  $('btn-disposition').setAttribute('aria-expanded', 'false');
  return true;
}

function majMenu() {
  for (const b of $('menu-disposition').querySelectorAll('button')) {
    const choisi = b.dataset.position === position();
    b.setAttribute('aria-checked', String(choisi));
    // Le bouton montre l'emplacement des réglages et du panneau dans la fenêtre.
    if (b.dataset.position === ancrage()) $('btn-disposition').innerHTML = b.querySelector('svg')!.outerHTML;
  }
}

/** La ou les répliques à l'écran, sinon la dernière entendue. */
function aAnalyser() {
  const actives = aLInstant(lignes, maintenant());
  return actives.length ? actives : [derniereCommencee(lignes, maintenant())].filter((l): l is Ligne => !!l);
}

function remplirAnalyse() {
  const cible = aAnalyser();
  analysee = cible[0]?.debut ?? -1;
  if (!cible.length) {
    contexte = null;
    vuePhrase.replaceChildren(el('p', lignes.length ? 'Aucune réplique à analyser pour l’instant.' : 'Pas de sous-titres chargés.', 'note'));
    return;
  }
  const premier = lignes.indexOf(cible[0]);
  const dernier = lignes.indexOf(cible[cible.length - 1]);
  const textes = (l: Ligne[]) => l.map((x) => x.texte);
  contexte = {
    repere: `Réplique ${premier + 1} · ${heure(Math.max(0, cible[0].debut + decalage))}`,
    serie: nomVideo,
    avant: textes(lignes.slice(Math.max(0, premier - 2), premier)),
    phrase: textes(cible).join('\n'),
    apres: textes(lignes.slice(dernier + 1, dernier + 3)),
  };
  if (externe) versPanneau('analyse', contexte);
  else void afficherPhrase(vuePhrase, contexte);
}

function analyser() {
  fermerFiche(false);
  annulerAttente();
  video.pause();
  montrerEtat(false);
  montrer('phrase');
  remplirAnalyse();
}

/** G et son bouton : ferme l'analyse si elle montre déjà la réplique en cours. */
function basculerAnalyse() {
  if (visible('phrase') && aAnalyser()[0]?.debut === analysee) basculerPanneau('phrase');
  else analyser();
}

/* ---- Liste des répliques ---- */
const lignesDetachees = () => lignes.map((l) => ({ heure: heure(Math.max(0, l.debut + decalage)), texte: l.texte }));

function rangCourant() {
  const courante = derniereCommencee(lignes, maintenant());
  return courante ? lignes.indexOf(courante) : -1;
}

function construireListe() {
  if (externe) versPanneau('lignes', lignesDetachees());
  liste.replaceChildren(...lignes.map((l) => {
    const b = el('button');
    b.type = 'button';
    const texte = el('span', l.texte);
    texte.lang = 'ja';
    b.append(el('time', heure(Math.max(0, l.debut + decalage))), texte);
    b.addEventListener('click', () => { aller(l.debut); b.blur(); });
    return b;
  }));
  surligner();
}

function surligner() {
  if (externe) versPanneau('courante', rangCourant());
  liste.querySelector('.courante')?.classList.remove('courante');
  const courante = derniereCommencee(lignes, maintenant());
  if (!courante) return;
  const b = liste.children[lignes.indexOf(courante)] as HTMLElement | undefined;
  b?.classList.add('courante');
  if (onglet === 'repliques') b?.scrollIntoView({ block: 'nearest' });
}

/* ---- Lecture ---- */
function majBarre() {
  barre.value = String(video.currentTime);
  barre.parentElement!.style.setProperty('--part', String(video.duration ? video.currentTime / video.duration : 0));
  $('bulle-temps').textContent = heure(video.currentTime);
  $('temps').textContent = `${heure(video.currentTime)} / ${heure(video.duration || 0)}`;
}

function surveillerFin() {
  // La répétition a la priorité sur la pause après chaque réplique.
  if (!pauseParReplique || repeter || video.paused) return;
  const t = maintenant();
  // Dernière image de la réplique : on s'arrête avant qu'elle disparaisse.
  const l = aLInstant(lignes, t).find((x) => x.fin - t <= 0.15);
  if (l && arretee !== l.debut) {
    arretee = l.debut;
    video.pause();
  }
}

/* ---- Répéter une réplique ---- */
const finie = (l: Ligne) => maintenant() >= l.fin - 0.15;

/** Interrompt le silence entre deux répétitions ; vrai s'il y en avait un. */
function annulerAttente() {
  if (!attente) return false;
  window.clearTimeout(attente);
  attente = 0;
  montrerEtat(false);
  return true;
}

function oublierRepetee() {
  annulerAttente();
  repetee = undefined;
}

/** À la fin de la réplique : un silence de sa durée, pour la redire, puis on la rejoue. */
function surveillerRepetition() {
  if (!repeter || video.paused || video.seeking) return;
  repetee ??= aLInstant(lignes, maintenant())[0];
  if (!repetee || !finie(repetee)) return;
  const ligne = repetee;
  attente = window.setTimeout(() => {
    attente = 0;
    discret = true;
    video.currentTime = Math.max(0, ligne.debut + decalage + 0.01);
    void video.play();
  }, Math.max(800, ((ligne.fin - ligne.debut) / video.playbackRate) * 1000));
  video.pause();
}

/** Lecture ; en répétition, une réplique arrivée au bout repart du début. */
function jouer() {
  if (repeter && repetee && finie(repetee)) video.currentTime = Math.max(0, repetee.debut + decalage + 0.01);
  void video.play();
}

function majRepetition() {
  $('repeter').setAttribute('aria-pressed', String(repeter));
}

function basculerRepetition() {
  repeter = !repeter;
  const enSilence = annulerAttente();
  repetee = undefined;
  majRepetition();
  annoncer(repeter ? 'Répétition de la réplique' : 'Répétition arrêtée');
  if (!repeter) {
    if (enSilence) void video.play();
    return;
  }
  // La réplique à l'écran, ou la dernière entendue.
  repetee = aLInstant(lignes, maintenant())[0] ?? derniereCommencee(lignes, maintenant());
  if (repetee && video.paused) {
    fermerFiche(false);
    jouer();
  } else if (repetee && finie(repetee)) {
    video.currentTime = Math.max(0, repetee.debut + decalage + 0.01);
  }
}

/* ---- Vitesse ---- */
function appliquerVitesse() {
  video.defaultPlaybackRate = vitesse;
  video.playbackRate = vitesse;
  $('vitesse').textContent = `${String(vitesse).replace('.', ',')}×`;
}

function changerVitesse() {
  vitesse = VITESSES[(VITESSES.indexOf(vitesse) + 1) % VITESSES.length];
  ecrire('vitesse', vitesse);
  appliquerVitesse();
  annoncer(`Vitesse ${$('vitesse').textContent}`);
  reveiller();
}

function boucle() {
  surveillerRepetition();
  surveillerFin();
  dessiner();
  if (!video.paused) requestAnimationFrame(boucle);
}

export function basculer() {
  if (!video.src) return;
  // Pendant le silence d'une répétition, la touche met en pause.
  if (annulerAttente()) return reveiller();
  if (video.paused) jouer(); else video.pause();
}

function aller(t: number | undefined) {
  if (t === undefined || !video.src) return;
  const enSilence = annulerAttente();
  repetee = undefined;
  arretee = -1;
  video.currentTime = Math.max(0, t + decalage + 0.01);
  if (enSilence) void video.play();
}

function revoir() {
  const courante = derniereCommencee(lignes, maintenant());
  if (!courante) return;
  aller(courante.debut);
  void video.play();
}

async function pleinEcran(actif?: boolean) {
  const fenetre = getCurrentWindow();
  await fenetre.setFullscreen(actif ?? !(await fenetre.isFullscreen()));
}

/* ---- Réglages ---- */
function regler(valeur: number) {
  decalage = Math.round(valeur * 10) / 10;
  $('decalage').textContent = `${decalage > 0 ? '+' : ''}${decalage.toFixed(1).replace('.', ',')} s`;
  construireListe();
  dessiner(true);
  enregistrer();
}

function caler() {
  const l = laPlusProche(lignes, maintenant());
  if (l) regler(video.currentTime - l.debut);
}

function majModes() {
  $('mode-pause').setAttribute('aria-pressed', String(pauseParReplique));
  $('mode-masque').setAttribute('aria-pressed', String(masque));
  liste.classList.toggle('masquees', masque);
  if (externe) versPanneau('masque', masque);
}
function basculerPause() {
  pauseParReplique = !pauseParReplique;
  // Activé sur la toute fin d'une réplique : ne pas s'arrêter aussitôt dessus.
  arretee = aLInstant(lignes, maintenant()).find((l) => l.fin - maintenant() <= 0.3)?.debut ?? -1;
  ecrire('mode-pause', pauseParReplique);
  annoncer(pauseParReplique ? 'Pause après chaque réplique' : 'Lecture continue');
  majModes();
}
function basculerMasque() {
  masque = !masque;
  revelee = -1;
  ecrire('mode-masque', masque);
  annoncer(masque ? 'Sous-titres masqués (V pour voir)' : 'Sous-titres affichés');
  majModes();
  dessiner(true);
}
/** Reprend les préférences, modifiables ici comme depuis l'accueil. */
export function appliquerPreferences() {
  const p = preferences();
  pauseParReplique = lire('mode-pause', false);
  masque = lire('mode-masque', false);
  taille.value = String(lire('taille', 1));
  cadre.style.setProperty('--taille', taille.value);
  cadre.classList.toggle('couleurs', p.couleurs);
  $<HTMLSelectElement>('furigana').value = p.furigana;
  $<HTMLInputElement>('couleurs').checked = p.couleurs;
  $<HTMLInputElement>('grammaire').checked = p.grammaire;
  $('legende').hidden = !p.couleurs;
  majModes();
  dessiner(true);
}

/* ---- Chargement ---- */
export async function chargerSousTitres(chemin: string) {
  oublierRepetee();
  lignes = [];
  construireListe();
  dessiner(true);
  if (!chemin) return dire('Pas de sous-titres : choisis un fichier (.srt, .ass, .vtt) dans les réglages.');
  dire('Analyse des sous-titres…');
  try {
    lignes = await invoke<Ligne[]>('charger_sous_titres', { chemin, seuil: preferences().seuil });
    dire(lignes.length ? '' : 'Aucune réplique trouvée dans ce fichier.');
  } catch (e) {
    dire(String(e));
  }
  construireListe();
  dessiner(true);
}

function proposer(chemin: string, nom: string) {
  if (![...choix.options].some((o) => o.value === chemin)) choix.add(new Option(nom, chemin));
}

/** Après une lecture de Kaiwa ou un changement de seuil : recolore sans toucher à la lecture. */
export async function recolorer() {
  const chemin = choix.value;
  if (!videoOuverte() || !chemin) return;
  const nouvelles = await invoke<Ligne[]>('charger_sous_titres', { chemin, seuil: preferences().seuil }).catch(() => null);
  if (!nouvelles || choix.value !== chemin) return;
  lignes = nouvelles;
  construireListe();
  dessiner(true, true);
}

export async function choisirSousTitres(chemin: string) {
  proposer(chemin, nomDe(chemin));
  choix.value = chemin;
  await chargerSousTitres(chemin);
  enregistrer();
}

export const videoOuverte = () => cheminVideo !== '';

function proposerTout(candidats: Candidat[]) {
  for (const c of candidats) {
    const seul = candidats.filter((x) => x.dossier === c.dossier).length === 1;
    proposer(c.chemin, seul ? c.dossier : `${c.dossier} / ${c.fichier}`);
  }
}

/** Titre en haut de l'image, et rappel de l'épisode en tête du panneau. */
function presenter(chemin: string) {
  const f = episodeDe(chemin)?.fiche;
  $('titre').textContent = f?.anime ?? nomVideo;
  $('episode').textContent = f ? (f.serie === f.anime ? f.episode.titre : `${f.serie.slice(f.anime.length + 3)} · ${f.episode.titre}`) : '';
  const rappel = $('rappel');
  const image = el('span', '', `mini-jaquette teinte-${f?.teinte ?? 0}`);
  const img = el('img');
  img.alt = '';
  img.hidden = true;
  image.append(img);
  vignette(image, chemin);
  const texte = el('div');
  const savoir = el('small');
  texte.append(el('strong', f ? `${f.anime} · ${f.episode.titre}` : nomVideo), savoir);
  rappel.replaceChildren(image, texte);
  if (f) void partsDe([f]).then(([part]) => {
    if (part) savoir.textContent = `${part.connus} % des mots connus · ${motsNouveaux(part.nouveaux)}`;
  });
}

/** Générique passé : ce que l'épisode a apporté, et le suivant. */
function terminer() {
  if (!cheminVideo || repeter) return;
  const trouve = episodeDe(cheminVideo);
  const cible = trouve ? cibleDe(trouve.fiche) : { video: cheminVideo, serie: nomVideo, titre: nomVideo, teinte: 0 };
  void afficherBilan({ ...cible, fini: true, suivant: trouve?.suivant }, (v) => void ouvrirVideo(v).catch((e) => dire(String(e))));
}

export async function ouvrirVideo(chemin: string) {
  enregistrer();
  demandee = chemin;
  let ouverture = await invoke<Ouverture>('ouvrir_video', { chemin });
  cheminVideo = '';
  video.pause();
  video.removeAttribute('src');
  video.load();
  lignes = [];
  dessiner(true);
  $('accueil').hidden = true;
  $('lecteur').hidden = false;
  // L'avancement des préparations se range dans la barre du haut, hors des commandes.
  $('haut').append($('taches'));
  fiche.hidden = true;
  analysee = -1;
  contexte = null;
  vuePhrase.replaceChildren();
  ancrer(null);
  nomVideo = titreFichier(chemin);
  presenter(chemin);
  if (externe) versPanneau('titre', nomVideo);
  document.title = `${nomVideo} · Kaiwa Anime`;
  reveiller();

  if (!ouverture.lecture) {
    // MKV, ou codec que cette machine ne décode pas : conversion d'abord, devant le reste de la file.
    enConversion = true;
    dire('Conversion de la vidéo…');
    const fin = attendre(chemin);
    await preparer([{ video: chemin, transcrire: 'non' }], true);
    const { erreur, annulee } = await fin;
    if (demandee !== chemin) return;
    enConversion = false;
    if (erreur || annulee) return dire(erreur ?? 'Conversion annulée.');
    ouverture = await invoke<Ouverture>('ouvrir_video', { chemin });
    if (!ouverture.lecture) return dire('La vidéo convertie est introuvable.');
    dire('');
  }
  enConversion = false;
  const { lecture, candidats } = ouverture;
  const reprise = lireReprise(chemin);

  choix.replaceChildren(new Option('Aucun', ''));
  proposerTout(candidats);
  if (reprise.sousTitres) proposer(reprise.sousTitres, nomDe(reprise.sousTitres));
  choix.value = reprise.sousTitres || candidats[0]?.chemin || '';

  // La fenêtre a annoncé savoir lire, mais aucune image ne vient : on convertit.
  const sansImage = async () => {
    if (dejaRepris === chemin || demandee !== chemin) return;
    dejaRepris = chemin;
    await invoke('declarer_codecs', { hevc: false, av1: false });
    await ouvrirVideo(chemin);
  };
  video.addEventListener('loadedmetadata', () => { if (!video.videoWidth) void sansImage(); }, { once: true });
  video.src = convertFileSrc(lecture!);
  repeter = false;
  majRepetition();
  oublierRepetee();
  appliquerVitesse();
  video.addEventListener('loadedmetadata', () => {
    cheminVideo = chemin;
    barre.max = String(video.duration);
    if (reprise.position && reprise.position < video.duration - 10) video.currentTime = reprise.position;
    majBarre();
    enregistrer();
  }, { once: true });
  regler(reprise.decalage ?? 0);
  reveiller();
  await chargerSousTitres(choix.value);
}

export function fermerVideo() {
  demandee = '';
  enConversion = false;
  ancrer(null);
  fermerExterne();
  oublierRepetee();
  enregistrer();
  video.pause();
  cheminVideo = '';
  video.removeAttribute('src');
  video.load();
  lignes = [];
  dessiner(true);
  void pleinEcran(false);
  $('lecteur').hidden = true;
  $('lecteur').after($('taches'));
  $('accueil').hidden = false;
  document.title = 'Kaiwa Anime';
}

/** Revient aux épisodes ; défini par `initialiser`. */
let quitter = () => {};

/** Raccourci d'un bouton de la fiche ouverte. */
function dansFiche(selecteur: string) {
  if (!fiche.hidden) fiche.querySelector<HTMLButtonElement>(selecteur)?.click();
}

export const touches: Record<string, () => void> = {
  ' ': basculer,
  ArrowLeft: () => aller(precedente(lignes, maintenant())?.debut),
  ArrowRight: () => aller(suivante(lignes, maintenant())?.debut),
  r: revoir,
  b: basculerRepetition,
  s: changerVitesse,
  a: () => dansFiche('.ajout > button'),
  k: () => dansFiche('[data-marque=connu]'),
  i: () => dansFiche('[data-marque=ignore]'),
  g: basculerAnalyse,
  t: () => basculerPanneau('repliques'),
  p: basculerPause,
  m: basculerMasque,
  v: reveler,
  f: () => void pleinEcran(),
  // Échap recule d'un pas : fiche, panneau, plein écran, puis la liste des épisodes.
  Escape: () => {
    if (fermerMenu() || fermerFiche(true) || fermerPanneau()) return;
    void getCurrentWindow().isFullscreen().then((plein) => { if (plein) void pleinEcran(false); else quitter(); });
  },
};

export function initialiser(retour: () => void) {
  quitter = () => { fermerVideo(); retour(); };
  $('retour').addEventListener('click', () => quitter());
  $('lecture').addEventListener('click', basculer);
  $('prec').addEventListener('click', touches.ArrowLeft);
  $('suiv').addEventListener('click', touches.ArrowRight);
  $('revoir').addEventListener('click', revoir);
  $('repeter').addEventListener('click', basculerRepetition);
  $('vitesse').addEventListener('click', changerVitesse);
  $('plein').addEventListener('click', touches.f);
  $('btn-phrase').addEventListener('click', basculerAnalyse);
  $('btn-repliques').addEventListener('click', () => basculerPanneau('repliques'));
  $('btn-reglages').addEventListener('click', () => basculerPanneau('reglages'));
  $('onglet-phrase').addEventListener('click', analyser);
  installerPoignee(() => fermerFiche(false));
  majMenu();
  $('btn-disposition').addEventListener('click', () => {
    $('menu-disposition').hidden = !$('menu-disposition').hidden;
    $('btn-disposition').setAttribute('aria-expanded', String(!$('menu-disposition').hidden));
  });
  for (const b of $('menu-disposition').querySelectorAll('button')) {
    b.addEventListener('click', () => { fermerMenu(); placer(b.dataset.position as Position); });
  }
  document.addEventListener('pointerdown', (e) => {
    if (!(e.target as Element).closest('.disposition')) fermerMenu();
  });
  $('expliquer-tout').addEventListener('click', () => {
    if (cheminVideo) void proposerExplications(cheminVideo, choix.value || null);
  });
  $('transcrire').addEventListener('click', () => {
    if (!cheminVideo) return;
    void preparer([{ video: cheminVideo, transcrire: 'toujours' }]);
    annoncer('Transcription demandée : elle prend plusieurs minutes');
  });
  quandTachesChangent(() => {
    if (enConversion) dire(avancement(demandee) || 'Conversion de la vidéo…');
  });
  // Sous-titres tout juste générés pour l'épisode ouvert : on les propose, et on les charge s'il n'y en avait pas.
  quandTacheFinie(async ({ video: finie, erreur, annulee }) => {
    if (finie !== cheminVideo || erreur || annulee) return;
    const { candidats } = await invoke<Ouverture>('ouvrir_video', { chemin: finie });
    proposerTout(candidats);
    const genere = candidats.find((c) => c.dossier === 'whisper');
    if (genere && (!choix.value || choix.value === genere.chemin)) await choisirSousTitres(genere.chemin);
    else if (genere) annoncer('Sous-titres générés : à choisir dans les réglages');
  });
  // Demander une traduction met en pause : la réplique ne doit pas défiler pendant que l'IA répond.
  const arreter = () => { annulerAttente(); video.pause(); montrerEtat(false); };
  quandDemandeIA(arreter);
  void duPanneau('pause', arreter);
  // Demandes de la fenêtre séparée.
  void duPanneau('pret', envoyerTout);
  void duPanneau('onglet', (vue) => { externe = vue; marquerBoutons(); versPanneau('courante', rangCourant()); });
  void duPanneau('analyser', analyser);
  void duPanneau('aller', (i) => aller(lignes[i]?.debut));
  void duPanneau('rattacher', () => placer(ancrage()));
  void duPanneau('touche', (touche) => touches[touche]?.());
  void duPanneau('connaissances', () => void recolorer());
  $('onglet-repliques').addEventListener('click', () => montrer('repliques'));
  $('onglet-reglages').addEventListener('click', () => montrer('reglages'));
  $('fermer-panneau').addEventListener('click', fermerPanneau);
  // Une case ou une liste qui garde le focus capterait les raccourcis du lecteur.
  $('reglages').addEventListener('change', (e) => (e.target as HTMLElement).blur());
  $('mode-pause').addEventListener('click', basculerPause);
  $('mode-masque').addEventListener('click', basculerMasque);
  $('caler').addEventListener('click', caler);
  $('plus-tot').addEventListener('click', () => regler(decalage - 0.5));
  $('plus-tard').addEventListener('click', () => regler(decalage + 0.5));
  $('sans-decalage').addEventListener('click', () => regler(0));
  $('ouvrir-st').addEventListener('click', async () => {
    const chemin = await open({ filters: [{ name: 'Sous-titres', extensions: ['srt', 'ass', 'ssa', 'vtt'] }] });
    if (chemin) await choisirSousTitres(chemin);
  });
  choix.addEventListener('change', async () => { await chargerSousTitres(choix.value); enregistrer(); choix.blur(); });
  taille.addEventListener('input', () => { ecrire('taille', Number(taille.value)); appliquerPreferences(); });
  $<HTMLSelectElement>('furigana').addEventListener('change', (e) => {
    preferer('furigana', (e.target as HTMLSelectElement).value as Furigana);
    appliquerPreferences();
  });
  $('couleurs').addEventListener('change', (e) => {
    preferer('couleurs', (e.target as HTMLInputElement).checked);
    appliquerPreferences();
  });
  $('grammaire').addEventListener('change', (e) => {
    preferer('grammaire', (e.target as HTMLInputElement).checked);
    appliquerPreferences();
  });
  $('legende').replaceChildren(...legende());
  barre.addEventListener('input', () => { oublierRepetee(); arretee = -1; video.currentTime = Number(barre.value); });
  const majSon = () => $('muet').classList.toggle('coupe', video.muted || video.volume === 0);
  new ResizeObserver(() => cadre.style.setProperty('--hauteur-bas', `${$('bas').offsetHeight}px`)).observe($('bas'));
  volume.addEventListener('input', () => { video.muted = false; video.volume = Number(volume.value); });
  $('muet').addEventListener('click', () => { video.muted = !video.muted; });
  video.addEventListener('volumechange', majSon);

  // Un clic sur l'image ferme la fiche d'un mot (et reprend la lecture), sinon lecture / pause.
  // Le panneau, lui, reste jusqu'à ce qu'on le ferme.
  video.addEventListener('click', () => {
    if (!fermerFiche(true)) basculer();
  });
  video.addEventListener('play', () => {
    window.clearTimeout(attente);
    attente = 0;
    montrerEtat(true);
    fermerFiche(false);
    if (!discret) reveiller();
    discret = false;
    requestAnimationFrame(boucle);
  });
  video.addEventListener('pause', () => {
    // Silence d'une répétition : rien ne bouge à l'écran, le sous-titre reste lisible.
    if (attente) return;
    montrerEtat(false);
    enregistrer();
    reveiller();
  });
  video.addEventListener('timeupdate', () => { majBarre(); surveillerRepetition(); surveillerFin(); dessiner(); });
  video.addEventListener('seeked', () => dessiner());
  video.addEventListener('ended', terminer);
  video.addEventListener('error', () => {
    if (video.getAttribute('src')) dire('Cette vidéo ne se lit pas : codec ou conteneur non pris en charge.');
  });
  cadre.addEventListener('mousemove', reveiller);
  window.addEventListener('resize', () => fermerFiche(false));
  window.addEventListener('beforeunload', enregistrer);
  setInterval(() => { if (!video.paused) enregistrer(); }, 5000);
  vitesse = lire('vitesse', 1);
  if (!VITESSES.includes(vitesse)) vitesse = 1;
  appliquerVitesse();
  majRepetition();
  appliquerPreferences();
}
