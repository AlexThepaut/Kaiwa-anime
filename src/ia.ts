/* Explication IA de toutes les répliques d'un épisode : confirmation avec le budget, puis tâche en arrière-plan. */
import { invoke } from '@tauri-apps/api/core';
import { $, el, lire, nomDe } from './outils';
import { preparer } from './taches';
import type { Candidat } from './types';

interface Apercu {
  sous_titres: string | null;
  total: number;
  deja: number;
  a_faire: number;
  depense: number | null;
  plafond: number | null;
}

const ESSAI = 10;

export const argent = (x: number) => `${x.toFixed(x < 0.1 ? 3 : 2).replace('.', ',')} $`;
/** Coût par réplique mesuré au dernier passage de ce niveau (voir taches.ts). */
export const coutParReplique = (tier: string) => lire<number | null>(`ia-cout-ligne:${tier}`, null);

const TIERS: [string, string, string][] = [
  ['quick', 'Rapide', 'moins cher, un peu moins fin'],
  ['default', 'Précis', 'plus cher, explications plus fines'],
];

/** Ouvre la fenêtre de confirmation. `sousTitres` : ceux choisis dans le lecteur, sinon les mieux placés. */
export async function proposerExplications(video: string, sousTitres: string | null) {
  const dialogue = $<HTMLDialogElement>('dialogue-ia');
  const croix = el('button', '×');
  croix.type = 'button';
  croix.title = 'Fermer (Échap)';
  croix.addEventListener('click', () => dialogue.close());
  const tete = el('div', '', 'tete');
  tete.append(el('h2', 'Expliquer tout l’épisode avec l’IA'), croix);
  dialogue.replaceChildren(tete, el('p', 'Lecture des sous-titres…', 'note'));
  dialogue.showModal();

  // Les sous-titres choisis dans le lecteur passent en premier, même s'ils viennent d'ailleurs.
  const propositions = await invoke<Candidat[]>('ia_sous_titres', { video }).catch(() => [] as Candidat[]);
  if (sousTitres && !propositions.some((c) => c.chemin === sousTitres)) {
    propositions.unshift({ chemin: sousTitres, dossier: '', fichier: nomDe(sousTitres) });
  }
  const etiquette = (c: Candidat) => `${c.chemin === sousTitres ? '★ ' : ''}${c.dossier ? `${c.dossier} / ` : ''}${c.fichier}`;
  const depart = sousTitres ?? propositions[0]?.chemin ?? null;
  if (!depart) return dialogue.replaceChildren(tete, el('p', 'Aucun sous-titre à expliquer pour cet épisode.', 'note'));
  await afficher(depart);

  async function afficher(chemin: string) {
  let apercu: Apercu;
  try {
    apercu = await invoke<Apercu>('ia_apercu', { video, sousTitres: chemin });
  } catch (e) {
    return dialogue.replaceChildren(tete, el('p', String(e), 'erreur'));
  }
  if (!apercu.sous_titres) return dialogue.replaceChildren(tete, el('p', 'Aucun sous-titre à expliquer pour cet épisode.', 'note'));

  const liste = el('select');
  liste.setAttribute('aria-label', 'Sous-titres à expliquer');
  for (const c of propositions) {
    const o = el('option', etiquette(c));
    o.value = c.chemin;
    o.selected = c.chemin === chemin;
    liste.append(o);
  }
  liste.addEventListener('change', () => void afficher(liste.value));
  const source = el('label', 'Expliquer les sous-titres : ', 'source');
  source.append(liste);

  const titre = el('p', nomDe(video), 'note');
  const lignes = el('p', `${apercu.total} répliques, dont ${apercu.deja} déjà expliquées : il en reste ${apercu.a_faire} à demander.`);
  const budget = el('p', apercu.depense !== null && apercu.plafond !== null
    ? `Ce mois-ci : ${argent(apercu.depense)} dépensés sur ${argent(apercu.plafond)} de plafond.`
    : 'Dépense du mois indisponible (Kaiwa injoignable ?).', 'note');

  const choix = el('fieldset', '', 'tiers');
  let tier = 'quick';
  const estimation = el('p', '', 'estimation');
  const majEstimation = () => {
    const par = coutParReplique(tier);
    estimation.textContent = par === null
      ? `Coût inconnu : l’essai sur ${ESSAI} répliques le mesure vraiment, avant de tout lancer.`
      : `Environ ${argent(par * apercu.a_faire)} pour les ${apercu.a_faire} répliques (d’après ton dernier essai de ce niveau).`;
  };
  for (const [valeur, nom, detail] of TIERS) {
    const label = el('label', '', 'case');
    const radio = el('input');
    radio.type = 'radio';
    radio.name = 'tier-ia';
    radio.checked = valeur === tier;
    radio.addEventListener('change', () => { tier = valeur; majEstimation(); });
    label.append(radio, ` ${nom} : ${detail}`);
    choix.append(label);
  }
  majEstimation();

  const lancer = (limite: number | null) => {
    void preparer([{ video, transcrire: 'non', ia: { tier, limite, sous_titres: apercu.sous_titres } }]);
    dialogue.close();
  };
  const actions = el('div', '', 'rangee');
  if (apercu.a_faire > ESSAI) {
    const essai = el('button', `Essai : ${ESSAI} répliques`);
    essai.type = 'button';
    essai.addEventListener('click', () => lancer(ESSAI));
    actions.append(essai);
  }
  const tout = el('button', apercu.a_faire ? 'Tout expliquer' : 'Rien à demander', 'principal');
  tout.type = 'button';
  tout.disabled = apercu.a_faire === 0;
  tout.addEventListener('click', () => lancer(null));
  actions.append(tout);

  dialogue.replaceChildren(
    tete, titre, source, lignes, budget, choix, estimation, actions,
    el('p', 'Les réponses sont gardées sur cet ordinateur : l’onglet Analyse les affiche ensuite sans rien redemander. Tu peux annuler en cours de route ; ce qui est fait reste acquis.', 'note'),
  );
  }
}
