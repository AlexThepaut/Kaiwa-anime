import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { deconnecter, synchroniser } from './connaissances';
import { ecrire, el, lire } from './outils';
import type { Contexte, EtatKaiwa, Explication, Segment } from './types';

function bouton(texte: string, action: () => void, classe = '') {
  const b = el('button', texte, classe);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}

function champ(libelle: string, type: string, valeur = '') {
  const label = el('label', libelle);
  const input = el('input');
  input.type = type;
  input.value = valeur;
  input.autocomplete = 'off';
  input.spellcheck = false;
  label.append(input);
  return { label, input };
}

/** Où s'affiche la réponse : la traduction sous la phrase, le reste plus bas. */
export interface Zones {
  traduction: HTMLElement;
  details: HTMLElement;
  /** Colore la traduction selon l'alignement ; faux s'il est inexploitable. */
  colorier: (phrase: HTMLElement, alignement: Segment[]) => boolean;
}

function resultat(zones: Zones, contexte: Contexte, r: Explication) {
  const phrase = el('p', r.traduction, 'traduction');
  zones.traduction.replaceChildren(phrase);
  if (!zones.colorier(phrase, r.alignement ?? [])) {
    zones.traduction.append(bouton('Ajouter les couleurs (nouvelle demande à l’IA)', () => void demander(zones, contexte, true), 'lien'));
  }

  const blocs: HTMLElement[] = [el('h4', 'Explication de l’IA')];
  if (r.points?.length) {
    const ul = el('ul', '', 'cartes explications');
    for (const p of r.points) {
      const li = el('li');
      const jp = el('strong', p.japonais, 'jp');
      jp.lang = 'ja';
      li.append(jp, el('p', p.explication, 'role'));
      ul.append(li);
    }
    blocs.push(ul);
  }
  if (r.nuance) blocs.push(el('p', r.nuance, 'nuance'));
  const pied = el('p', 'Générée par IA : elle peut se tromper. ', 'note');
  void invoke<EtatKaiwa>('kaiwa_etat').then(({ email }) => {
    if (!email) return;
    pied.append(bouton('Se déconnecter de Kaiwa', async () => {
      await deconnecter();
      void proposer(zones, contexte);
    }, 'lien'));
  });
  zones.details.replaceChildren(...blocs, pied);
}

/** Formulaire de liaison puis de connexion ; `ensuite` est appelé une fois connecté. */
export async function connexion(zone: HTMLElement, ensuite: () => void) {
  const etat = await invoke<EtatKaiwa>('kaiwa_etat');
  const erreur = el('p', '', 'erreur');
  const tenter = async (action: () => Promise<unknown>) => {
    erreur.textContent = '';
    try {
      await action();
    } catch (e) {
      erreur.textContent = String(e);
    }
  };
  const formulaire = el('div', '', 'formulaire');
  zone.replaceChildren(el('h4', 'Connexion à Kaiwa'), formulaire);

  if (!etat.configure) {
    const url = champ('Adresse du projet Supabase', 'url');
    const cle = champ('Clé publique (anon ou publishable)', 'text');
    const suite = () => connexion(zone, ensuite);
    formulaire.append(
      el('p', 'Une seule fois sur cet ordinateur. Le plus simple : choisir le fichier .env.local de Kaiwa, dont seules l’adresse et la clé publique sont lues.', 'note'),
      bouton('Choisir le fichier .env.local', () => void tenter(async () => {
        // Les fichiers cachés ne se voient pas dans le sélecteur : Cmd+Maj+. les affiche sur macOS.
        const chemin = await open({ title: 'Fichier .env.local de Kaiwa' });
        if (!chemin) return;
        await invoke('kaiwa_configurer_depuis_env', { chemin });
        await suite();
      }), 'principal'),
      el('p', 'Fichier invisible dans la fenêtre ? Cmd+Maj+. affiche les fichiers cachés. Ou saisis les deux valeurs :', 'note'),
      url.label, cle.label,
      bouton('Enregistrer', () => void tenter(async () => {
        await invoke('kaiwa_configurer', { url: url.input.value, cle: cle.input.value });
        await suite();
      })),
      erreur,
    );
    return;
  }

  const email = champ('Ton e-mail Kaiwa', 'email', lire('kaiwa-email', ''));
  const saisie = champ('Lien (ou code) reçu par e-mail', 'text');
  const aide = el('p', 'Dans l’e-mail, ne clique pas sur le lien : fais un clic droit, « Copier le lien », puis colle-le ici. Un lien ouvert ne fonctionne plus.', 'note');
  const envoi = bouton('Recevoir l’e-mail', () => void tenter(async () => {
    envoi.disabled = true;
    try {
      await invoke('kaiwa_demander_lien', { email: email.input.value });
      ecrire('kaiwa-email', email.input.value.trim());
      envoi.textContent = 'E-mail envoyé';
    } catch (e) {
      envoi.disabled = false;
      throw e;
    }
  }), 'principal');
  formulaire.append(
    email.label, envoi, aide, saisie.label,
    bouton('Se connecter', () => void tenter(async () => {
      await invoke('kaiwa_verifier', { email: email.input.value, saisie: saisie.input.value });
      // Les couleurs suivront dès que la lecture de Kaiwa sera finie.
      void synchroniser().catch(() => {});
      ensuite();
    })),
    erreur,
  );
}

const abonnes: (() => void)[] = [];
/** Prévient quand l'utilisateur demande quelque chose à l'IA. */
export const quandDemandeIA = (f: () => void) => { abonnes.push(f); };

async function demander(zones: Zones, contexte: Contexte, refaire = false) {
  abonnes.forEach((f) => f());
  const zone = zones.traduction;
  zones.details.replaceChildren();
  zone.replaceChildren(el('p', 'L’IA traduit…', 'note'));
  try {
    const r = await invoke<Explication>('expliquer', { ...contexte, cacheSeul: false, refaire });
    resultat(zones, contexte, r);
  } catch (e) {
    const { configure, email } = await invoke<EtatKaiwa>('kaiwa_etat');
    if (!configure || !email) return connexion(zone, () => void demander(zones, contexte, refaire));
    zone.replaceChildren(el('p', String(e), 'erreur'), bouton('Réessayer', () => void demander(zones, contexte, refaire)));
  }
}

/** Montre la traduction déjà connue, sinon le bouton qui la demande. */
export async function proposer(zones: Zones, contexte: Contexte) {
  const connue = await invoke<Explication | null>('expliquer', { ...contexte, cacheSeul: true });
  if (connue) return resultat(zones, contexte, connue);
  zones.details.replaceChildren();
  const traduire = bouton('Traduire et expliquer avec l’IA', () => void demander(zones, contexte), 'traduire');
  const kanji = el('span', '訳');
  kanji.lang = 'ja';
  kanji.setAttribute('aria-hidden', 'true');
  traduire.prepend(kanji);
  zones.traduction.replaceChildren(traduire);
}
