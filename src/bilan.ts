import { invoke } from '@tauri-apps/api/core';
import { $, el, lireReprise } from './outils';
import { LIBELLES, preferences } from './preferences';
import type { Bilan, Savoir } from './types';

const LIMITE = 40;

function section(titre: string, mots: Bilan['mots']) {
  const s = el('section');
  s.append(el('h3', `${titre} (${mots.length})`));
  const ul = el('ul', '', 'mots');
  for (const m of mots.slice(0, LIMITE)) {
    const li = el('li');
    const jp = el('strong', m.base);
    jp.lang = 'ja';
    li.append(jp);
    if (m.lecture) li.append(el('small', m.lecture));
    if (m.sens) li.append(el('span', m.sens.anglais ? `(anglais) ${m.sens.texte}` : m.sens.texte));
    li.append(el('em', `×${m.fois}`));
    ul.append(li);
  }
  s.append(ul);
  if (mots.length > LIMITE) s.append(el('p', `Et ${mots.length - LIMITE} autres, plus rares.`, 'note'));
  return s;
}

let demande = 0;

export async function afficherBilan(titre: string, video: string, ouvrir: (video: string) => void) {
  const dialogue = $<HTMLDialogElement>('bilan');
  const numero = ++demande;
  const tete = el('div', '', 'tete');
  const croix = el('button', '×');
  croix.type = 'button';
  croix.title = 'Fermer (Échap)';
  croix.addEventListener('click', () => dialogue.close());
  tete.append(el('h2', titre), croix);
  const attente = el('p', 'Lecture des sous-titres…', 'note');
  dialogue.replaceChildren(tete, attente);
  dialogue.showModal();
  dialogue.scrollTop = 0;
  try {
    const b = await invoke<Bilan>('bilan', { video, choisis: lireReprise(video).sousTitres || null, seuil: preferences().seuil });
    if (numero !== demande) return;
    const part = (n: number) => (b.total ? Math.round((n / b.total) * 100) : 0);
    const resume = el('p', '', 'legende');
    const comptes: [Savoir, number][] = [['connu', b.connus], ['encours', b.encours], ['vu', b.vus], ['inconnu', b.inconnus]];
    resume.append(...comptes.map(([etat, n]) => el('span', `${LIBELLES[etat as keyof typeof LIBELLES]} ${part(n)} %`, `e-${etat}`)));
    const regarder = el('button', 'Regarder', 'principal');
    regarder.type = 'button';
    regarder.addEventListener('click', () => { dialogue.close(); ouvrir(video); });
    attente.replaceWith(
      el('p', `${b.total} mots prononcés, particules et noms propres mis à part.`, 'note'),
      resume,
      regarder,
      ...comptes.slice(1).flatMap(([etat]) => {
        const mots = b.mots.filter((m) => m.etat === etat);
        return mots.length ? [section(LIBELLES[etat as keyof typeof LIBELLES], mots)] : [];
      }),
    );
  } catch (e) {
    if (numero === demande) attente.textContent = String(e);
  }
}
