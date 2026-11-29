import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open } from '@tauri-apps/plugin-dialog';
import { remplirFiche } from './fiche';
import { $, ecrire, ecrireReprise, el, lire, lireReprise, nomDe } from './outils';
import { afficherPhrase } from './phrase';
import { afficherMot, legende, preferences, regler as preferer, type Furigana } from './preferences';
import { aLInstant, derniereCommencee, heure, laPlusProche, precedente, suivante } from './repliques';
import type { Candidat, Ligne, Mot } from './types';

const video = $<HTMLVideoElement>('video');
const cadre = $('cadre');
const zone = $('sous-titre');
const fiche = $('fiche');
const panneauPhrase = $('phrase');
const liste = $('repliques');
const reglages = $('reglages');
const choix = $<HTMLSelectElement>('choix-st');
const barre = $<HTMLInputElement>('barre');
const volume = $<HTMLInputElement>('volume');
const taille = $<HTMLInputElement>('taille');

let cheminVideo = '';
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

const dire = (texte: string) => { $('message').textContent = texte; };
const maintenant = () => video.currentTime - decalage;

function enregistrer() {
  if (!cheminVideo || video.readyState === 0) return;
  ecrireReprise(cheminVideo, { position: video.currentTime, duree: video.duration || 0, decalage, sousTitres: choix.value, quand: Date.now() });
}

/* ---- Habillage : il s'efface pendant la lecture ---- */
function reveiller() {
  cadre.classList.remove('inactif');
  window.clearTimeout(inactivite);
  inactivite = window.setTimeout(() => {
    const occupe = (video.paused && !attente) || !fiche.hidden || !reglages.hidden || cadre.querySelector('.voile:hover');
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
  reglages.hidden = true;
  zone.querySelector('.choisi')?.classList.remove('choisi');
  ancre.classList.add('choisi');
  reveiller();
  // L'habillage réapparaît et déplace le sous-titre : on place la fiche une fois la transition finie.
  const replique = aLInstant(lignes, maintenant()).find((l) => l.lignes.some((m) => m.includes(mot)));
  const ou = replique && {
    phrase: replique.texte.split('\n').join(' '),
    episode: $('titre').textContent ?? '',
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

/* ---- Analyse de la phrase ---- */
function analyser() {
  const actives = aLInstant(lignes, maintenant());
  const cible = actives.length ? actives : [derniereCommencee(lignes, maintenant())].filter((l): l is Ligne => !!l);
  if (!cible.length) return dire(lignes.length ? 'Aucune réplique à analyser pour l’instant.' : 'Pas de sous-titres chargés.');
  fermerFiche(false);
  annulerAttente();
  video.pause();
  dire('');
  const premier = lignes.indexOf(cible[0]);
  const dernier = lignes.indexOf(cible[cible.length - 1]);
  const textes = (l: Ligne[]) => l.map((x) => x.texte);
  const contexte = {
    serie: $('titre').textContent ?? '',
    avant: textes(lignes.slice(Math.max(0, premier - 2), premier)),
    phrase: textes(cible).join('\n'),
    apres: textes(lignes.slice(dernier + 1, dernier + 3)),
  };
  void afficherPhrase(panneauPhrase, contexte, () => { panneauPhrase.hidden = true; });
}

/* ---- Liste des répliques ---- */
function construireListe() {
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
  liste.querySelector('.courante')?.classList.remove('courante');
  const courante = derniereCommencee(lignes, maintenant());
  if (!courante) return;
  const b = liste.children[lignes.indexOf(courante)] as HTMLElement | undefined;
  b?.classList.add('courante');
  if (!liste.hidden) b?.scrollIntoView({ block: 'nearest' });
}

function basculerListe() {
  liste.hidden = !liste.hidden;
  surligner();
}

/* ---- Lecture ---- */
function majBarre() {
  barre.value = String(video.currentTime);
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
  $('lecture').textContent = '▶';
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
}
function basculerPause() {
  pauseParReplique = !pauseParReplique;
  // Activé sur la toute fin d'une réplique : ne pas s'arrêter aussitôt dessus.
  arretee = aLInstant(lignes, maintenant()).find((l) => l.fin - maintenant() <= 0.3)?.debut ?? -1;
  ecrire('mode-pause', pauseParReplique);
  majModes();
}
function basculerMasque() {
  masque = !masque;
  revelee = -1;
  ecrire('mode-masque', masque);
  majModes();
  dessiner(true);
}
function basculerReglages(ouvert = reglages.hidden) {
  reglages.hidden = !ouvert;
  if (ouvert) fermerFiche(false);
  $('btn-reglages').setAttribute('aria-expanded', String(ouvert));
  reveiller();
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
  if (!chemin) return dire('Pas de sous-titres : choisis un fichier .srt dans les réglages.');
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

export async function ouvrirVideo(chemin: string) {
  enregistrer();
  const candidats = await invoke<Candidat[]>('ouvrir_video', { chemin });
  const reprise = lireReprise(chemin);
  cheminVideo = '';
  $('accueil').hidden = true;
  $('lecteur').hidden = false;
  fiche.hidden = true;
  panneauPhrase.hidden = true;
  basculerReglages(false);

  choix.replaceChildren(new Option('Aucun', ''));
  for (const c of candidats) {
    const seul = candidats.filter((x) => x.dossier === c.dossier).length === 1;
    proposer(c.chemin, seul ? c.dossier : `${c.dossier} / ${c.fichier}`);
  }
  if (reprise.sousTitres) proposer(reprise.sousTitres, nomDe(reprise.sousTitres));
  choix.value = reprise.sousTitres || candidats[0]?.chemin || '';

  video.src = convertFileSrc(chemin);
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
  const nom = nomDe(chemin);
  $('titre').textContent = nom.replace(/\.[^.]+$/, '').replace(/[\[({][^\])}]*[\])}]/g, '').trim() || nom;
  document.title = `${$('titre').textContent} · Kaiwa Anime`;
  regler(reprise.decalage ?? 0);
  reveiller();
  await chargerSousTitres(choix.value);
}

export function fermerVideo() {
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
  $('accueil').hidden = false;
  document.title = 'Kaiwa Anime';
}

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
  g: analyser,
  t: basculerListe,
  p: basculerPause,
  m: basculerMasque,
  v: reveler,
  f: () => void pleinEcran(),
  Escape: () => {
    if (!reglages.hidden) basculerReglages(false);
    else if (fermerFiche(true)) return;
    else if (!panneauPhrase.hidden) panneauPhrase.hidden = true;
    else if (!liste.hidden) liste.hidden = true;
    else void pleinEcran(false);
  },
};

export function initialiser(retour: () => void) {
  $('retour').addEventListener('click', () => { fermerVideo(); retour(); });
  $('lecture').addEventListener('click', basculer);
  $('prec').addEventListener('click', touches.ArrowLeft);
  $('suiv').addEventListener('click', touches.ArrowRight);
  $('revoir').addEventListener('click', revoir);
  $('repeter').addEventListener('click', basculerRepetition);
  $('vitesse').addEventListener('click', changerVitesse);
  $('plein').addEventListener('click', touches.f);
  $('btn-phrase').addEventListener('click', analyser);
  $('btn-repliques').addEventListener('click', basculerListe);
  $('btn-reglages').addEventListener('click', () => basculerReglages());
  $('mode-pause').addEventListener('click', basculerPause);
  $('mode-masque').addEventListener('click', basculerMasque);
  $('caler').addEventListener('click', caler);
  $('plus-tot').addEventListener('click', () => regler(decalage - 0.5));
  $('plus-tard').addEventListener('click', () => regler(decalage + 0.5));
  $('sans-decalage').addEventListener('click', () => regler(0));
  $('ouvrir-st').addEventListener('click', async () => {
    const chemin = await open({ filters: [{ name: 'Sous-titres', extensions: ['srt'] }] });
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
  $('legende').replaceChildren(...legende());
  barre.addEventListener('input', () => { oublierRepetee(); arretee = -1; video.currentTime = Number(barre.value); });
  volume.addEventListener('input', () => { video.volume = Number(volume.value); });

  // Un clic sur l'image ferme d'abord ce qui est ouvert (et reprend la lecture), sinon lecture / pause.
  video.addEventListener('click', () => {
    if (!reglages.hidden) basculerReglages(false);
    else if (!fermerFiche(true)) basculer();
  });
  video.addEventListener('play', () => {
    window.clearTimeout(attente);
    attente = 0;
    $('lecture').textContent = '⏸';
    fermerFiche(false);
    panneauPhrase.hidden = true;
    if (!discret) reveiller();
    discret = false;
    requestAnimationFrame(boucle);
  });
  video.addEventListener('pause', () => {
    // Silence d'une répétition : rien ne bouge à l'écran, le sous-titre reste lisible.
    if (attente) return;
    $('lecture').textContent = '▶';
    enregistrer();
    reveiller();
  });
  video.addEventListener('timeupdate', () => { majBarre(); surveillerRepetition(); surveillerFin(); dessiner(); });
  video.addEventListener('seeked', () => dessiner());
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
