/* La boîte sortie de l'étagère : jaquette, disque, ce qu'on connaît de l'épisode, et les façons de le regarder. */
import { afficherBilan } from './bilan';
import { anneau } from './composants';
import { cibleDe, demandeDe, etat, jaquette, motsNouveaux, partsDe, type Fiche, type Ouvrir } from './episodes';
import { $, el } from './outils';
import { heure } from './repliques';
import { preparer } from './taches';
import { vignette } from './vignettes';

const dialogue = $<HTMLDialogElement>('sortie');
/** La boîte restée vide sur l'étagère. */
let source: HTMLElement | null = null;

dialogue.addEventListener('close', () => {
  dialogue.classList.remove('rangement');
  dialogue.replaceChildren();
  source?.classList.remove('sorti');
  source = null;
});

function ranger() {
  if (dialogue.classList.contains('rangement')) return;
  dialogue.classList.add('rangement');
  window.setTimeout(() => dialogue.close(), 200);
}
dialogue.addEventListener('cancel', (e) => { e.preventDefault(); ranger(); });
dialogue.addEventListener('click', (e) => { if (!(e.target as Element).closest('.socle, .fiche-sortie')) ranger(); });

function bouton(texte: string, classe: string, action: () => void) {
  const b = el('button', texte, classe);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}

export function sortir(f: Fiche, depuis: HTMLElement, ouvrir: Ouvrir) {
  const video = f.episode.video;
  if (!video || dialogue.open) return;
  source = depuis;
  source.classList.add('sorti');

  const objet = el('div', '', 'objet-sorti');
  const face = jaquette(f);
  vignette(face, video);
  const disque = el('span', '', 'disque');
  disque.append(el('span', '', 'galette'));
  objet.append(disque, face, el('span', f.anime, 'tranche'));
  const socle = el('div', '', `socle teinte-${f.teinte}`);
  socle.setAttribute('aria-hidden', 'true');
  socle.append(objet);

  const details = el('div', '', 'fiche-sortie');
  const titre = el('h2', f.episode.titre);
  titre.id = 'titre-sortie';
  const ligne = [f.duree ? `${Math.round(f.duree / 60)} min` : '', etat(f) || 'Pas encore regardé'].filter(Boolean).join(' · ');
  const savoir = el('div', '', 'savoir-sortie');
  savoir.hidden = true;
  void partsDe([f]).then(([part]) => {
    if (!part) return;
    const texte = el('div');
    texte.append(el('strong', 'des mots entendus te sont connus'), el('small', motsNouveaux(part.nouveaux)));
    const rond = anneau(part.connus, `${part.connus} %`);
    rond.classList.add('grand');
    savoir.replaceChildren(rond, texte);
    savoir.hidden = false;
  });

  const lire = bouton(f.entame ? `Reprendre à ${heure(f.position)}` : f.fini ? 'Revoir l’épisode' : 'Lire l’épisode', 'principal', () => { dialogue.close(); ouvrir(video); });
  lire.autofocus = true;
  const autres = f.aSousTitres
    ? bouton('Vocabulaire', '', () => { dialogue.close(); void afficherBilan(cibleDe(f), ouvrir); })
    : bouton('Générer les sous-titres', '', () => { void preparer([demandeDe(f)]); ranger(); });
  const actions = el('div', '', 'gros-boutons');
  actions.append(lire, autres, bouton('Ranger la boîte', 'discret', ranger));
  details.append(el('span', f.serie, 'surtitre-cinema'), titre, el('p', ligne), savoir, actions, el('p', 'Entrée pour lire · Échap pour ranger', 'aide'));

  const scene = el('div', '', 'scene');
  scene.append(socle, details);
  dialogue.replaceChildren(scene);
  dialogue.showModal();
  lire.focus();
}
