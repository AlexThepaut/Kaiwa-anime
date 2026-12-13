import { invoke } from '@tauri-apps/api/core';
import { ask, open } from '@tauri-apps/plugin-dialog';
import { ajouterDossier, dossiers, retirerDossier } from './accueil';
import { connaissancesChangees, deconnecter, derniereErreur, quandConnaissancesChangent, resume, synchroniser } from './connaissances';
import { diagnostic } from './diagnostic';
import { connexion } from './explication';
import { chercherMiseAJour, versionActuelle } from './miseajour';
import { $, ecrire, el, lire } from './outils';
import { legende, preferences, regler, type Furigana } from './preferences';
import { cartouche, raccourcis, segments, volets } from './composants';
import { animationsReduites, choisirTheme, reduireAnimations, theme, type Theme } from './theme';
import type { Attente, EtatKaiwa } from './types';

interface Suites { dossiers: () => void; affichage: () => void }

function bouton(texte: string, action: () => void, classe = '') {
  const b = el('button', texte, classe);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}

function selection<T extends string>(libelle: string, valeur: T, options: [T, string][], changer: (v: T) => void) {
  const label = el('label', libelle);
  const s = el('select');
  for (const [v, nom] of options) s.add(new Option(nom, v));
  s.value = valeur;
  s.addEventListener('change', () => changer(s.value as T));
  label.append(s);
  return label;
}

function coche(libelle: string, valeur: boolean, changer: (v: boolean) => void) {
  const label = el('label', '', 'case');
  const c = el('input');
  c.type = 'checkbox';
  c.checked = valeur;
  c.addEventListener('change', () => changer(c.checked));
  label.append(c, ` ${libelle}`);
  return label;
}

async function compte(zone: HTMLElement) {
  const { email } = await invoke<EtatKaiwa>('kaiwa_etat');
  if (!email) {
    zone.replaceChildren(
      el('p', 'Relier Kaiwa permet de colorer les mots selon ce que tu connais, et de demander des explications à l’IA.', 'note'),
      bouton('Se connecter à Kaiwa', () => void connexion(zone, () => void compte(zone)), 'principal'),
    );
    return;
  }
  const lu = await resume();
  const attente = await invoke<Attente>('envois_en_attente');
  const erreur = el('p', derniereErreur, 'erreur');
  const actualiser = bouton('Actualiser', () => {
    actualiser.disabled = true;
    actualiser.textContent = 'Lecture de Kaiwa…';
    void synchroniser().catch(() => {}).then(() => compte(zone));
  });
  const encart = el('div', '', 'encart-vert');
  const rond = el('span', email[0].toUpperCase(), 'tampon');
  rond.setAttribute('aria-hidden', 'true');
  const texte = el('div');
  texte.append(el('strong', email), el('small', lu ? `${lu.cartes} cartes, dont ${lu.connues} connues · ${lu.kanji} kanji validés` : 'Relié à Kaiwa'));
  encart.append(rond, texte);
  zone.replaceChildren(
    encart,
    el('p', lu
      ? `Dernière lecture le ${new Date(lu.le * 1000).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}.`
      : 'Tes cartes n’ont pas encore été lues.', 'note'),
    erreur,
  );
  if (attente.nombre) {
    zone.append(el('p', `Flashcards en attente d’envoi : ${attente.nombre}.${attente.erreur ? ` ${attente.erreur}` : ' Elles partent au prochain lancement.'}`, 'encart-ambre'));
  }
  const actions = el('div', '', 'rangee');
  actions.append(actualiser, bouton('Se déconnecter', () => void deconnecter().then(() => compte(zone))));
  zone.append(actions, el('p', 'Seul l’ajout de cartes écrit dans Kaiwa, sans jamais écraser une carte existante.', 'note'));
}

const RACCOURCIS: [string[], string][] = [
  [['Espace'], 'Lecture / pause'], [['←', '→'], 'Réplique précédente, suivante'], [['R'], 'Réécouter la réplique'], [['B'], 'Répéter en boucle'],
  [['S'], 'Vitesse'], [['P'], 'Pause après chaque réplique'], [['M', 'V'], 'Masquer les sous-titres, les voir un instant'],
  [['G'], 'Analyser la phrase'], [['T'], 'Liste des répliques'], [['A'], 'Ajouter le mot ouvert aux cartes'], [['K', 'I'], 'Je connais le mot, l’ignorer'],
  [['F'], 'Plein écran'], [['Échap'], 'Fermer la fiche, le panneau, puis revenir aux épisodes'],
];

type Dire = (texte: string, bon: boolean) => void;

async function transcription(zone: HTMLElement, dire: Dire) {
  const { chemin, dossier } = await invoke<{ chemin: string | null; dossier: string }>('modele_etat');
  const erreur = el('p', '', 'erreur');
  const choisir = bouton('Choisir le modèle…', () => void open({ title: 'Modèle whisper.cpp', filters: [{ name: 'Modèle', extensions: ['bin'] }] })
    .then(async (fichier) => {
      if (!fichier) return;
      await invoke('choisir_modele', { chemin: fichier });
      await transcription(zone, dire);
    })
    .catch((e) => { erreur.textContent = String(e); }));
  dire(chemin ? 'Prêt' : 'Modèle à choisir', !!chemin);
  zone.replaceChildren(
    el('p', chemin ? `Modèle : ${chemin}` : 'Aucun modèle trouvé.'),
    el('p', chemin
      ? 'La transcription se fait sur cet ordinateur, sans rien envoyer. Elle contient des erreurs.'
      : `Le modèle est fourni à part : télécharge ggml-large-v3-turbo-q5_0.bin (547 Mo) sur huggingface.co/ggerganov/whisper.cpp, puis choisis-le ou dépose-le dans ${dossier}.`, 'note'),
    choisir, erreur,
  );
}

interface EtatExtension { port: number | null; jeton: string }

/** Appairage de l'extension Chrome : adresse locale de l'app et jeton à coller une fois dans l'extension. */
async function extension(zone: HTMLElement, dire: Dire) {
  const e = await invoke<EtatExtension>('extension_etat').catch(() => null);
  dire(e?.port ? 'Prête à relier' : 'Indisponible', !!e?.port);
  if (!e) return zone.replaceChildren(el('p', 'État de l’extension indisponible.', 'erreur'));
  if (e.port === null) return zone.replaceChildren(el('p', 'Le serveur de l’extension n’a pas pu démarrer : aucun port libre (47653 à 47662).', 'erreur'));
  const jeton = el('input');
  Object.assign(jeton, { type: 'password', readOnly: true, value: e.jeton });
  jeton.setAttribute('aria-label', 'Jeton d’appairage');
  const copier = bouton('Copier le jeton', () => {
    void navigator.clipboard.writeText(e.jeton).then(() => { copier.textContent = 'Copié'; setTimeout(() => { copier.textContent = 'Copier le jeton'; }, 1500); });
  });
  const renouveler = bouton('Nouveau jeton', async () => {
    const oui = await ask('L’extension déjà appairée sera refusée tant que tu n’auras pas collé le nouveau jeton. Continuer ?', { title: 'Nouveau jeton', kind: 'warning' });
    if (oui) { await invoke('extension_renouveler'); void extension(zone, dire); }
  });
  const rangee = el('div', '', 'rangee');
  rangee.append(copier, renouveler);
  zone.replaceChildren(
    el('p', `L’extension Chrome parle à cette application sur 127.0.0.1, port ${e.port}. Colle ce jeton dans l’extension pour l’appairer ; il ne quitte pas cet ordinateur.`, 'note'),
    jeton, rangee,
  );
}

/** Clé d'API Jimaku : collée ici par l'utilisateur, jamais relue ni affichée ensuite. */
async function jimaku(zone: HTMLElement, dire: Dire) {
  const presente = await invoke<boolean>('jimaku_etat').catch(() => false);
  dire(presente ? 'Clé enregistrée' : 'Clé à coller', presente);
  if (presente) {
    return zone.replaceChildren(
      el('p', 'Clé d’API Jimaku enregistrée sur cet ordinateur.', 'note'),
      bouton('Retirer la clé', async () => { await invoke('jimaku_effacer'); void jimaku(zone, dire); }),
    );
  }
  const champ = el('input');
  Object.assign(champ, { type: 'password', placeholder: 'Clé d’API de ton compte jimaku.cc', autocomplete: 'off' });
  champ.setAttribute('aria-label', 'Clé d’API Jimaku');
  const message = el('p', '', 'erreur');
  const enregistrer = bouton('Enregistrer', async () => {
    try { await invoke('jimaku_configurer', { cle: champ.value }); void jimaku(zone, dire); } catch (e) { message.textContent = String(e); }
  }, 'principal');
  zone.replaceChildren(
    el('p', 'Jimaku propose des sous-titres japonais pour l’extension Chrome. Crée un compte sur jimaku.cc, génère une clé sur ta page de compte, puis colle-la ici.', 'note'),
    champ, enregistrer, message,
  );
}

/** Version installée et recherche manuelle d'une mise à jour. */
async function miseAJour(zone: HTMLElement) {
  const message = el('p', '', 'note');
  const chercher = bouton('Chercher une mise à jour', async () => {
    chercher.disabled = true;
    message.className = 'note';
    message.textContent = 'Recherche…';
    try { message.textContent = await chercherMiseAJour(); } catch (e) { message.className = 'erreur'; message.textContent = `Impossible de vérifier : ${String(e)}`; }
    chercher.disabled = false;
  });
  zone.replaceChildren(el('p', `Version installée : ${await versionActuelle() || 'inconnue'}. L’application cherche une mise à jour à chaque lancement.`, 'note'), chercher, message);
}

/** Zone du compte de la fenêtre ouverte, affichée ou non. */
let zoneCompte: HTMLElement | null = null;

export async function ouvrirParametres(suites: Suites) {
  const dialogue = $<HTMLDialogElement>('parametres');
  const p = preferences();
  const zoneJimaku = el('div', '', 'ia');
  const zoneExtension = el('div', '', 'ia');
  const zoneModele = el('div', '', 'ia');
  const zoneMiseAJour = el('div', '', 'ia');
  const premiere = !zoneCompte;
  const compteIci = zoneCompte = el('div', '', 'ia');
  const whisper = cartouche('Transcription (Whisper)', zoneModele);
  const sousTitresJimaku = cartouche('Sous-titres Jimaku', zoneJimaku);
  const chrome = cartouche('Extension Chrome', zoneExtension);

  const affichage = <T>(changer: (v: T) => void) => (v: T) => { changer(v); suites.affichage(); };
  const couleurs = el('p', '', 'legende');
  couleurs.append(...legende());
  const taille = el('label', 'Taille du texte');
  const curseur = el('input');
  Object.assign(curseur, { type: 'range', min: '0.7', max: '1.6', step: '0.1', value: String(lire('taille', 1)) });
  curseur.addEventListener('input', () => { ecrire('taille', Number(curseur.value)); suites.affichage(); });
  taille.append(curseur);

  const liste = el('ul', '', 'dossiers');
  const majDossiers = () => {
    liste.replaceChildren(...dossiers().map((d) => {
      const li = el('li');
      li.append(el('span', d), bouton('Retirer', () => { retirerDossier(d); majDossiers(); suites.dossiers(); }));
      return li;
    }));
    if (!dossiers().length) liste.append(el('li', 'Aucun dossier.', 'note'));
  };
  majDossiers();

  const titre = (texte: string) => el('h3', texte);
  dialogue.replaceChildren(volets('Paramètres', '映', [
    { nom: 'Compte Kaiwa', contenu: [compteIci] },
    { nom: 'Apparence', contenu: [
      segments<Theme>('Apparence', theme(), [['auto', 'Auto'], ['clair', 'Clair'], ['sombre', 'Sombre']], choisirTheme),
      el('p', 'Sombre par défaut. « Auto » suit l’ordinateur.', 'note'),
      coche('Réduire les animations', animationsReduites(), reduireAnimations),
      taille,
    ] },
    { nom: 'Mots et couleurs', contenu: [
      coche('Colorer les mots selon Kaiwa', p.couleurs, affichage<boolean>((v) => regler('couleurs', v))),
      couleurs,
      selection('Une carte compte comme connue à partir de la boîte', String(p.seuil), [['2', '2'], ['3', '3'], ['4', '4'], ['5', '5']],
        (v) => { regler('seuil', Number(v)); connaissancesChangees(); }),
      selection<Furigana>('Furigana', p.furigana, [['inconnus', 'Kanji pas encore validés'], ['toujours', 'Tous les kanji'], ['jamais', 'Aucun']],
        affichage<Furigana>((v) => regler('furigana', v))),
      coche('Signaler la grammaire de mes leçons', p.grammaire, affichage<boolean>((v) => regler('grammaire', v))),
      coche('Pause après chaque réplique', lire('mode-pause', false), affichage<boolean>((v) => ecrire('mode-pause', v))),
      coche('Masquer le texte (V pour voir)', lire('mode-masque', false), affichage<boolean>((v) => ecrire('mode-masque', v))),
    ] },
    { nom: 'Sous-titres et outils', contenu: [whisper.bloc, sousTitresJimaku.bloc, chrome.bloc] },
    { nom: 'Dossiers', contenu: [titre('Où sont tes séries'), liste, bouton('Ajouter un dossier', () => void open({ directory: true }).then((d) => {
      if (!d) return;
      ajouterDossier(d);
      majDossiers();
      suites.dossiers();
    })), diagnostic(dossiers)] },
    { nom: 'Mise à jour', contenu: [zoneMiseAJour] },
    { nom: 'Raccourcis', contenu: [el('p', 'Dans le lecteur', 'note'), raccourcis(RACCOURCIS)] },
  ], () => dialogue.close()));
  if (premiere) {
    // Un nouveau chiffre dès que la lecture de Kaiwa aboutit, sauf pendant la saisie de la connexion.
    quandConnaissancesChangent(() => {
      if (dialogue.open && zoneCompte && !zoneCompte.querySelector('.formulaire')) void compte(zoneCompte);
    });
  }
  dialogue.showModal();
  void transcription(zoneModele, whisper.dire);
  void miseAJour(zoneMiseAJour);
  void extension(zoneExtension, chrome.dire);
  void jimaku(zoneJimaku, sousTitresJimaku.dire);
  await compte(compteIci);
}
