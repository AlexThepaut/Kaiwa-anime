/* Page de la fenêtre détachée : analyse et répliques. La vidéo et les réglages restent dans le lecteur. */
import { getCurrentWindow } from '@tauri-apps/api/window';
import '@fontsource/zen-maru-gothic/400.css';
import '@fontsource/zen-maru-gothic/500.css';
import '@fontsource/zen-maru-gothic/700.css';
import '@fontsource/shippori-mincho/700.css';
import './tokens.css';
import './style.css';
import './cinema.css';
import { quandConnaissancesChangent } from './connaissances';
import { quandDemandeIA } from './explication';
import { $, el } from './outils';
import { afficherPhrase } from './phrase';
import { duLecteur, versLecteur, type LigneDetachee, type OngletDetache } from './pont';
import { suivreTheme } from './theme';

const liste = $('repliques');
let courante = -1;

function montrer(onglet: OngletDetache) {
  for (const nom of ['phrase', 'repliques'] as const) {
    $(nom).hidden = nom !== onglet;
    $(`onglet-${nom}`).setAttribute('aria-selected', String(nom === onglet));
  }
  if (onglet === 'repliques') surligner(courante);
}

function surligner(i: number) {
  courante = i;
  liste.querySelector('.courante')?.classList.remove('courante');
  const b = liste.children[i] as HTMLElement | undefined;
  b?.classList.add('courante');
  if (!liste.hidden) b?.scrollIntoView({ block: 'nearest' });
}

function remplir(lignes: LigneDetachee[]) {
  liste.replaceChildren(...lignes.map((l, i) => {
    const b = el('button');
    b.type = 'button';
    const texte = el('span', l.texte);
    texte.lang = 'ja';
    b.append(el('time', l.heure), texte);
    b.addEventListener('click', () => { versLecteur('aller', i); b.blur(); });
    return b;
  }));
  surligner(courante);
}

async function demarrer() {
  await Promise.all([
    duLecteur('titre', (titre) => { document.title = `${titre} · Analyse`; void getCurrentWindow().setTitle(document.title).catch(() => {}); }),
    duLecteur('onglet', montrer),
    duLecteur('lignes', remplir),
    duLecteur('courante', surligner),
    duLecteur('masque', (masque) => liste.classList.toggle('masquees', masque)),
    duLecteur('analyse', (contexte) => { if (contexte) void afficherPhrase($('phrase'), contexte); }),
  ]);
  $('onglet-phrase').addEventListener('click', () => versLecteur('analyser', null));
  $('onglet-repliques').addEventListener('click', () => { montrer('repliques'); versLecteur('onglet', 'repliques'); });
  $('rattacher').addEventListener('click', () => versLecteur('rattacher', null));
  // Connexion à Kaiwa faite ici : le lecteur doit recolorer ses sous-titres.
  quandConnaissancesChangent(() => versLecteur('connaissances', null));
  quandDemandeIA(() => versLecteur('pause', null));
  // Les raccourcis du lecteur marchent aussi depuis cette fenêtre.
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLInputElement) return;
    if (e.key === 'Escape') return void getCurrentWindow().close();
    e.preventDefault();
    versLecteur('touche', e.key.length === 1 ? e.key.toLowerCase() : e.key);
  });
  montrer('phrase');
  versLecteur('pret', null);
}

suivreTheme();
void demarrer();
