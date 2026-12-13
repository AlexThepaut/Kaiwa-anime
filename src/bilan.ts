/* Le vocabulaire d'un épisode : aperçu avant de le regarder, bilan une fois fini. */
import { invoke } from '@tauri-apps/api/core';
import { jour } from './ajout';
import { anneau, croix, tampon } from './composants';
import { connaissancesChangees } from './connaissances';
import type { Cible, Ouvrir } from './episodes';
import { $, el, lireReprise, titreFichier } from './outils';
import { LIBELLES, preferences } from './preferences';
import type { Bilan, Issue, MotBilan } from './types';
import { vignette } from './vignettes';

const LIMITE = 40;
/** Mots proposés en cartes : les plus fréquents de ceux qu'on n'a jamais vus. */
const PROPOSES = 5;

function bouton(texte: string, classe: string, action: () => void) {
  const b = el('button', texte, classe);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}

function japonais(balise: 'strong' | 'small', texte: string) {
  const e = el(balise, texte);
  e.lang = 'ja';
  return e;
}

function section(titre: string, mots: MotBilan[]) {
  const s = el('section');
  s.append(el('h3', `${titre} (${mots.length})`));
  const ul = el('ul', '', 'mots');
  for (const m of mots.slice(0, LIMITE)) {
    const li = el('li');
    li.append(japonais('strong', m.base));
    if (m.lecture) li.append(el('small', m.lecture));
    if (m.sens) li.append(el('span', m.sens.anglais ? `(anglais) ${m.sens.texte}` : m.sens.texte));
    li.append(el('em', `×${m.fois}`));
    ul.append(li);
  }
  s.append(ul);
  if (mots.length > LIMITE) s.append(el('p', `Et ${mots.length - LIMITE} autres, plus rares.`, 'note'));
  return s;
}

function chiffre(classe: string, valeur: string, texte: string, devant?: HTMLElement) {
  const bloc = el('div', '', classe);
  const p = el('p');
  p.append(el('strong', valeur), texte);
  if (devant) bloc.append(devant);
  bloc.append(p);
  return bloc;
}

/** La liste à cocher, et l'envoi des cartes choisies dans Kaiwa. */
function aGarder(mots: MotBilan[], cible: Cible) {
  const zone = el('div', '', 'a-garder');
  const tete = el('div', '', 'titre-liste');
  tete.append(el('h3', 'Les plus fréquents à apprendre'), el('span', 'Les mots cochés deviennent des cartes dans Kaiwa.', 'note'));
  const message = el('p', '', 'note');
  message.setAttribute('role', 'status');
  const ajouter = bouton('', 'principal', () => void envoyer());
  const lignes = mots.map((mot) => {
    const label = el('label');
    const coche = el('input');
    coche.type = 'checkbox';
    coche.checked = true;
    coche.addEventListener('change', compter);
    const jp = el('span', '', 'mot-garde');
    jp.append(japonais('strong', mot.base));
    if (mot.lecture) jp.append(japonais('small', mot.lecture));
    const sens = el('span', mot.sens?.texte ?? '', 'sens-garde');
    sens.append(japonais('small', mot.phrase));
    label.append(coche, jp, sens, el('em', `×${mot.fois}`));
    return { mot, coche, label };
  });
  zone.append(tete, ...lignes.map((l) => l.label), message);

  function compter() {
    const n = lignes.filter((l) => l.coche.checked && !l.coche.disabled).length;
    ajouter.disabled = !n;
    ajouter.textContent = n ? `Ajouter ${n} carte${n > 1 ? 's' : ''}` : 'Ajouter des cartes';
  }

  async function envoyer() {
    const choisis = lignes.filter((l) => l.coche.checked && !l.coche.disabled);
    ajouter.disabled = true;
    ajouter.textContent = 'Envoi à Kaiwa…';
    message.className = 'note';
    message.textContent = '';
    for (const l of lignes) l.coche.disabled = true;
    const decalage = lireReprise(cible.video).decalage ?? 0;
    let envoyees = 0;
    let attente = 0;
    let erreur = '';
    const faites = new Set<(typeof lignes)[number]>();
    for (const ligne of choisis) {
      const { mot } = ligne;
      try {
        const issue = await invoke<Issue>('ajouter_carte', {
          carte: {
            jp: mot.base, lecture: mot.lecture, fr: mot.sens!.texte, formes: mot.formes, jour: jour(),
            phrase: mot.phrase, episode: titreFichier(cible.video), temps: Math.max(0, mot.temps + decalage),
          },
        });
        if (issue.statut === 'en_attente') attente++; else envoyees++;
        faites.add(ligne);
      } catch (e) {
        erreur = String(e);
        break;
      }
    }
    // Une carte envoyée reste cochée et figée ; les autres peuvent être retentées.
    for (const l of lignes) l.coche.disabled = faites.has(l);
    const dit = [
      envoyees ? `${envoyees} mot${envoyees > 1 ? 's' : ''} dans Kaiwa.` : '',
      attente ? `${attente} gardé${attente > 1 ? 's' : ''} sur cet ordinateur, envoi au prochain lancement.` : '',
      erreur,
    ];
    message.textContent = dit.filter(Boolean).join(' ');
    if (erreur) message.className = 'erreur';
    compter();
    if (envoyees) connaissancesChangees();
  }
  compter();
  return { zone, ajouter };
}

let demande = 0;

export async function afficherBilan(cible: Cible, ouvrir: Ouvrir) {
  const dialogue = $<HTMLDialogElement>('bilan');
  const numero = ++demande;
  const fermer = () => dialogue.close();
  const { suivant } = cible;

  const banniere = el('div', '', `banniere teinte-${cible.teinte}`);
  const img = el('img');
  img.alt = '';
  img.hidden = true;
  banniere.append(img);
  vignette(banniere, cible.video);
  const tete = el('div', '', 'tete');
  const titres = el('div');
  const titre = el('h2', cible.fini ? 'Épisode terminé' : 'Vocabulaire de l’épisode');
  titres.append(el('span', [...new Set([cible.serie, cible.titre])].join(' · '), 'surtitre-cinema'), titre);
  tete.append(tampon('映'), titres, croix(fermer));
  const attente = el('p', 'Lecture des sous-titres…', 'note');
  const actions = el('div', '', 'gros-boutons');
  const suite = cible.fini
    ? [bouton('Plus tard', '', fermer), ...(suivant ? [bouton(`${suivant.episode.titre} →`, 'discret suivant', () => { fermer(); ouvrir(suivant.episode.video!); })] : [])]
    : [bouton('Regarder l’épisode', '', () => { fermer(); ouvrir(cible.video); })];
  actions.append(...suite);
  dialogue.replaceChildren(banniere, tete, attente, actions);
  if (!dialogue.open) dialogue.showModal();
  dialogue.scrollTop = 0;
  suite[0].focus();

  try {
    const b = await invoke<Bilan>('bilan', { video: cible.video, choisis: lireReprise(cible.video).sousTitres || null, seuil: preferences().seuil });
    if (numero !== demande) return;
    const part = b.total ? Math.round((b.connus / b.total) * 100) : 0;
    const chiffres = el('div', '', 'chiffres');
    chiffres.append(
      chiffre('', String(b.differents), 'mots différents'),
      chiffre('connus', `${part} %`, 'des mots entendus déjà connus', anneau(part)),
      chiffre('nouveaux', String(b.nouveaux), b.nouveaux > 1 ? 'mots nouveaux' : 'mot nouveau'),
    );
    const apprendre = b.mots.filter((m) => m.etat === 'inconnu' && m.sens && !m.sens.anglais).slice(0, PROPOSES);
    const contenu: HTMLElement[] = [chiffres];
    if (apprendre.length) {
      const { zone, ajouter } = aGarder(apprendre, cible);
      contenu.push(zone);
      actions.prepend(ajouter);
    }
    attente.replaceWith(...contenu);

    const listes = (['inconnu', 'encours', 'vu'] as const).flatMap((etat) => {
      const mots = b.mots.filter((m) => m.etat === etat);
      return mots.length ? [section(LIBELLES[etat], mots)] : [];
    });
    if (listes.length) {
      const tous = el('details', '', 'tous-les-mots');
      tous.append(el('summary', 'Voir tous les mots pas encore connus'), ...listes);
      actions.after(tous);
    }
  } catch (e) {
    if (numero === demande) attente.textContent = String(e);
  }
}
