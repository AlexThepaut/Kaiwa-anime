import { invoke } from '@tauri-apps/api/core';
import { ajout, type Occurrence } from './ajout';
import { croix } from './composants';
import { choisir } from './marques';
import { el } from './outils';
import type { Entree, Mot, Resultat, Sens } from './types';

const NATURES: Record<string, string> = {
  名詞: 'nom', 動詞: 'verbe', 形容詞: 'adjectif en い', 副詞: 'adverbe', 助詞: 'particule', 助動詞: 'auxiliaire',
  感動詞: 'interjection', 連体詞: 'déterminant', 接続詞: 'conjonction', 接頭詞: 'préfixe', 表現: 'expression',
};

function liste(sens: Sens[]) {
  const ol = el('ol');
  for (const s of sens.slice(0, 4)) ol.append(el('li', s.gloss.slice(0, 4).join(', ')));
  return ol;
}

function article(entree: Entree) {
  const a = el('article');
  const titre = el('h4', entree.kanji[0] ?? entree.kana[0]);
  titre.lang = 'ja';
  if (entree.kanji.length) titre.append(el('small', entree.kana.slice(0, 2).join('・')));
  a.append(titre);
  if (entree.fr.length) {
    a.append(liste(entree.fr));
  } else {
    a.append(el('p', 'En anglais (pas de sens français) :', 'note'));
    const en = liste(entree.en);
    en.lang = 'en';
    a.append(en);
  }
  return a;
}

function savoir({ etat, boite, marque }: Mot) {
  if (marque) return ''; // le choix fait dans l'app est dit à côté du bouton « Annuler »
  if (etat === 'connu') return `Carte connue (boîte ${boite})`;
  if (etat === 'encours') return `Carte en cours (boîte ${boite})`;
  if (etat === 'vu') return 'Vu en leçon, sans carte';
  return etat === 'inconnu' ? 'Pas dans tes cartes ni tes leçons' : '';
}

let demande = 0;

/** Remplit la fiche d'un mot. `place` est rappelé après chaque ajout pour la repositionner. */
export async function remplirFiche(fiche: HTMLElement, mot: Mot, fermer: () => void, place: () => void, ou?: Occurrence) {
  const numero = ++demande;
  const base = mot.suru ? `${mot.base}する` : mot.base;

  const tete = el('div', '', 'tete');
  const titre = el('div');
  const h = el('h3', mot.texte);
  h.lang = 'ja';
  titre.append(h);
  if (mot.lecture && mot.lecture !== mot.texte) titre.append(el('p', mot.lecture, 'lecture'));
  tete.append(titre, croix(fermer));

  const nature = NATURES[mot.nature] ?? mot.nature;
  const pilules = el('p', '', 'pilules-mot');
  pilules.append(el('span', nature, 'nature'));
  const su = savoir(mot);
  if (su) pilules.append(el('span', su, `savoir ${mot.etat}`));
  fiche.replaceChildren(tete, pilules);
  if (base !== mot.texte) {
    const p = el('p', 'Forme du dictionnaire : ', 'forme');
    const jp = el('span', base);
    jp.lang = 'ja';
    p.append(jp);
    fiche.append(p);
  }
  const choix = choisir(mot, place);
  if (choix) fiche.append(choix);
  if (mot.sens_kaiwa) fiche.append(el('p', `Dans Kaiwa : ${mot.sens_kaiwa}`));
  fiche.scrollTop = 0;
  fiche.hidden = false;
  place();

  try {
    // La lecture IPADIC porte sur la forme conjuguée : elle ne sert à classer que si le mot ne l'est pas.
    const lecture = mot.base === mot.texte ? mot.lecture : '';
    let resultat = await invoke<Resultat>('chercher', { forme: mot.base, nature: mot.nature, lecture });
    let forme = mot.base;
    let suru = mot.suru;
    if (!resultat.entrees.length && mot.base !== mot.texte) {
      resultat = await invoke<Resultat>('chercher', { forme: mot.texte, nature: mot.nature, lecture: mot.lecture });
      [forme, suru] = [mot.texte, false];
    }
    if (numero !== demande) return;
    const { entrees, potentielDe } = resultat;
    if (potentielDe) fiche.append(el('p', `Forme potentielle (« pouvoir ») de ${potentielDe}`, 'forme'));
    // Les particules ne s'apprennent pas en cartes.
    const cartable = ou && !['助詞', '助動詞'].includes(mot.nature);
    if (entrees.length) {
      fiche.append(...entrees.map((entree, i) => {
        const a = article(entree);
        // La carte existante est reconnue pour la première entrée seulement.
        if (cartable) a.append(ajout(entree, { jp: potentielDe ?? forme, suru, boite: i ? null : mot.boite }, ou, place));
        return a;
      }));
    }
    else fiche.append(el('p', 'Absent du dictionnaire (nom propre, onomatopée ou découpage imparfait).', 'note'));
  } catch (e) {
    if (numero === demande) fiche.append(el('p', String(e), 'note'));
  }
  fiche.append(el('footer', 'JMdict © EDRDG, CC BY-SA 4.0'));
  place();
}
