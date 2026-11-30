/* Diagnostic des dossiers, dans les paramètres : ce que la bibliothèque ignore, confond ou ne sait pas lire. */
import { invoke } from '@tauri-apps/api/core';
import { el, nomDe } from './outils';

interface Constat { niveau: 'probleme' | 'info'; ou: string; message: string; fichiers: string[] }
interface Rapport { dossier: string; series: number; videos: number; constats: Constat[] }

const LIMITE = 30;

const compter = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`;
const entete = (r: Rapport) => `${compter(r.series, 'série')}, ${compter(r.videos, 'vidéo')}`;

/** Version texte complète, à coller dans un message. */
const enTexte = (rapports: Rapport[]) => rapports.map((r) => [
  `${r.dossier} : ${entete(r)}`,
  ...r.constats.flatMap((c) => [
    `- [${c.niveau === 'probleme' ? 'à corriger' : 'à savoir'}] ${c.ou ? `${c.ou} : ` : ''}${c.message}`,
    ...c.fichiers.map((f) => `    ${f}`),
  ]),
  ...(r.constats.length ? [] : ['- Rien à signaler.']),
].join('\n')).join('\n\n');

function constat(c: Constat) {
  const d = el('details', '', `constat ${c.niveau}`);
  const titre = el('summary');
  if (c.ou) titre.append(el('strong', c.ou), ' ');
  titre.append(c.message);
  if (c.fichiers.length) titre.append(el('em', ` ${compter(c.fichiers.length, 'fichier')}`));
  d.append(titre);
  const ul = el('ul');
  ul.append(...c.fichiers.slice(0, LIMITE).map((f) => el('li', f)));
  if (c.fichiers.length > LIMITE) ul.append(el('li', `et ${c.fichiers.length - LIMITE} autres (voir le rapport copié)`));
  if (c.fichiers.length) d.append(ul);
  return d;
}

function resultats(zone: HTMLElement, rapports: Rapport[]) {
  const blocs = rapports.flatMap((r) => {
    const titre = el('p', `${nomDe(r.dossier)} : ${entete(r)}`, 'dossier-examine');
    titre.title = r.dossier;
    return [titre, ...(r.constats.length ? r.constats.map(constat) : [el('p', 'Rien à signaler.', 'note')])];
  });
  const copier = el('button', 'Copier le rapport');
  copier.type = 'button';
  copier.addEventListener('click', () => {
    void navigator.clipboard.writeText(enTexte(rapports)).then(
      () => { copier.textContent = 'Rapport copié'; },
      () => { copier.textContent = 'Copie impossible'; },
    );
  });
  zone.replaceChildren(...blocs, copier);
}

/** Bouton de vérification et zone des résultats. */
export function diagnostic(dossiers: () => string[]) {
  const bloc = el('div', '', 'diagnostic');
  const zone = el('div', '', 'resultats');
  const lancer = el('button', 'Vérifier les dossiers');
  lancer.type = 'button';
  lancer.addEventListener('click', async () => {
    if (!dossiers().length) return zone.replaceChildren(el('p', 'Aucun dossier à vérifier.', 'note'));
    lancer.disabled = true;
    zone.replaceChildren(el('p', 'Vérification en cours…', 'note'));
    try {
      resultats(zone, await invoke<Rapport[]>('diagnostiquer', { dossiers: dossiers() }));
    } catch (e) {
      zone.replaceChildren(el('p', String(e), 'erreur'));
    }
    lancer.disabled = false;
  });
  bloc.append(lancer, zone);
  return bloc;
}
