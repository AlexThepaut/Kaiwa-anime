import { invoke } from '@tauri-apps/api/core';
import { proposer } from './explication';
import { el } from './outils';
import type { Analyse, Bloc, Contexte } from './types';

function rangee(bloc: Bloc) {
  const tr = el('tr');
  const gauche = el('td', bloc.texte);
  gauche.lang = 'ja';
  if (bloc.lecture) gauche.append(el('small', bloc.lecture));
  const droite = el('td');
  const entete = [bloc.nature, bloc.base].filter(Boolean).join(' · ');
  if (entete) droite.append(el('p', entete, 'forme'));
  if (bloc.role) droite.append(el('p', bloc.role));
  if (bloc.sens) droite.append(el('p', bloc.sens.anglais ? `(anglais) ${bloc.sens.texte}` : bloc.sens.texte));
  for (const f of bloc.formes) droite.append(el('p', f, 'formes'));
  tr.append(gauche, droite);
  return tr;
}

let demande = 0;

export async function afficherPhrase(panneau: HTMLElement, contexte: Contexte, fermer: () => void) {
  const texte = contexte.phrase;
  const numero = ++demande;
  const tete = el('div', '', 'tete');
  const original = el('p', texte, 'original');
  original.lang = 'ja';
  const croix = el('button', '×');
  croix.type = 'button';
  croix.title = 'Fermer (Échap)';
  croix.addEventListener('click', fermer);
  tete.append(original, croix);
  const ia = el('div', '', 'ia');
  panneau.replaceChildren(tete, ia);
  panneau.scrollTop = 0;
  panneau.hidden = false;
  void proposer(ia, contexte);
  try {
    const { blocs, tournures } = await invoke<Analyse>('analyser_phrase', { texte });
    if (numero !== demande) return;
    const table = el('table');
    table.append(...blocs.map(rangee));
    panneau.append(table);
    if (tournures.length) {
      const ul = el('ul');
      for (const t of tournures) {
        const li = el('li');
        li.append(el('strong', t.nom), ` : ${t.explication}`);
        ul.append(li);
      }
      panneau.append(el('h4', 'Tournures repérées'), ul);
    }
    panneau.append(el('p', 'Analyse automatique par règles : elle ne traduit pas la phrase et peut se tromper.', 'note'));
  } catch (e) {
    if (numero === demande) panneau.append(el('p', String(e), 'note'));
  }
}
