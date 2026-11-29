import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { deconnecter, synchroniser } from './connaissances';
import { ecrire, el, lire } from './outils';
import type { Contexte, EtatKaiwa, Explication } from './types';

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

function resultat(zone: HTMLElement, contexte: Contexte, r: Explication) {
  zone.replaceChildren(el('h4', 'Explication de l’IA'), el('p', r.traduction, 'traduction'));
  if (r.points?.length) {
    const ul = el('ul');
    for (const p of r.points) {
      const li = el('li');
      const jp = el('strong', p.japonais);
      jp.lang = 'ja';
      li.append(jp, ` : ${p.explication}`);
      ul.append(li);
    }
    zone.append(ul);
  }
  if (r.nuance) zone.append(el('p', r.nuance));
  const pied = el('p', 'Générée par IA : elle peut se tromper. ', 'note');
  void invoke<EtatKaiwa>('kaiwa_etat').then(({ email }) => {
    if (!email) return;
    pied.append(bouton('Se déconnecter de Kaiwa', async () => {
      await deconnecter();
      void proposer(zone, contexte);
    }, 'lien'));
  });
  zone.append(pied);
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

async function demander(zone: HTMLElement, contexte: Contexte) {
  zone.replaceChildren(el('p', 'L’IA réfléchit…', 'note'));
  try {
    const r = await invoke<Explication>('expliquer', { ...contexte, cacheSeul: false });
    resultat(zone, contexte, r);
  } catch (e) {
    const { configure, email } = await invoke<EtatKaiwa>('kaiwa_etat');
    if (!configure || !email) return connexion(zone, () => void demander(zone, contexte));
    zone.replaceChildren(el('p', String(e), 'erreur'), bouton('Réessayer', () => void demander(zone, contexte)));
  }
}

/** Montre l'explication déjà connue, sinon le bouton qui la demande. */
export async function proposer(zone: HTMLElement, contexte: Contexte) {
  const connue = await invoke<Explication | null>('expliquer', { ...contexte, cacheSeul: true });
  if (connue) return resultat(zone, contexte, connue);
  zone.replaceChildren(bouton('Expliquer avec l’IA', () => void demander(zone, contexte), 'principal'));
}
