/* Fonctions pures de l'extension : sans page ni réseau, donc testables avec `node --test extension/tests`. */
(function (racine) {
  'use strict';

  /** Répliques affichées à l'instant `t`. `lignes` est triée par début ; plusieurs peuvent se recouvrir. */
  function repliquesA(lignes, t) {
    let bas = 0;
    let haut = lignes.length - 1;
    let dernier = -1;
    while (bas <= haut) {
      const milieu = (bas + haut) >> 1;
      if (lignes[milieu].debut <= t) { dernier = milieu; bas = milieu + 1; } else haut = milieu - 1;
    }
    const actives = [];
    for (let i = dernier; i >= 0 && i > dernier - 8; i--) if (lignes[i].fin > t) actives.unshift(lignes[i]);
    return actives;
  }

  /** Numéro d'épisode lu dans des textes de la page (titre, titres de section…). */
  function extraireNumero(textes) {
    const motifs = [/第\s*(\d{1,3})\s*話/, /(?:^|[^\p{L}\d])(?:episode|épisode|ép|ep)\.?\s*(\d{1,3})\b/iu, /\bE(\d{1,3})\b/, /#\s*(\d{1,3})\b/];
    for (const motif of motifs) {
      for (const texte of textes) {
        const m = typeof texte === 'string' && texte.match(motif);
        if (m) return Number(m[1]);
      }
    }
    return null;
  }

  /** Nom de série sans les habillages du site ni le numéro d'épisode. */
  function nettoyerSerie(texte) {
    return String(texte || '')
      .replace(/\s*[-|–—]\s*(?:(?:watch|regardez|regarder)\s+(?:on|sur)\s+)?crunchyroll.*$/i, '')
      .replace(/^\s*(?:watch|regarder)\s+/i, '')
      .replace(/^\s*prime video\s*:\s*/i, '')
      .replace(/\s*[-–:]?\s*(?:episode|épisode|ep\.?|E)\s*\d+.*$/i, '')
      .replace(/\s*第\s*\d+\s*話.*$/, '')
      .trim();
  }

  function parcourir(valeur, visite) {
    if (Array.isArray(valeur)) valeur.forEach((v) => parcourir(v, visite));
    else if (valeur && typeof valeur === 'object') {
      visite(valeur);
      Object.values(valeur).forEach((v) => parcourir(v, visite));
    }
  }

  /**
   * Série et épisode d'une page de lecture, du plus fiable au moins fiable : données structurées,
   * lien vers la série, puis titres de la page. Le panneau laisse corriger à la main.
   */
  function infosDepuis({ jsonld = [], lienSerie = '', titres = [] }) {
    let serie = '';
    let episode = null;
    for (const donnees of jsonld) {
      parcourir(donnees, (o) => {
        if (!serie && o.partOfSeries && typeof o.partOfSeries.name === 'string') serie = o.partOfSeries.name;
        const n = Number(o.episodeNumber);
        if (episode === null && Number.isInteger(n) && n > 0) episode = n;
      });
    }
    if (!serie) serie = nettoyerSerie(lienSerie) || nettoyerSerie(titres.find((t) => nettoyerSerie(t)) || '');
    if (episode === null) episode = extraireNumero(titres);
    return { serie: serie.trim(), episode };
  }

  /**
   * Prime Video : titre et ligne d'épisode du lecteur (vides tant que ses commandes sont cachées), sinon le titre de
   * l'onglet. Tous les épisodes partagent la même adresse : saison et épisode vont dans le fragment, pour la clé.
   */
  function infosPrime({ titre = '', info = '', titreOnglet = '', adresse = '' }) {
    const serie = nettoyerSerie(titre) || nettoyerSerie(titreOnglet);
    const episode = extraireNumero([info]);
    const saison = (String(info).match(/(?:^|[^\p{L}\d])(?:s|saison|season)\.?\s*(\d{1,2})\b/iu) || [])[1];
    const base = String(adresse).split('#')[0];
    return { serie, episode, url: `${base}#s${saison ?? '?'}e${episode ?? '?'}` };
  }

  /** Meilleurs fichiers d'abord : minutage corrigé, japonais seul, jamais la transcription automatique. */
  function ranger(fichiers) {
    const note = (nom) =>
      (/fixed/i.test(nom) ? 100 : 0) + (/jpn|japanese|\.ja\./i.test(nom) ? 10 : 0) - (/chs|cht|chinese|eng\b/i.test(nom) ? 50 : 0) - (/whisper/i.test(nom) ? 30 : 0);
    return [...fichiers].sort((a, b) => note(b.name) - note(a.name) || a.name.localeCompare(b.name));
  }

  /** Clé stable d'un épisode : l'identifiant Crunchyroll de l'adresse, sinon son chemin. */
  function cleEpisode(adresse) {
    try {
      const u = new URL(adresse);
      const m = u.pathname.match(/\/watch\/([A-Za-z0-9]+)/);
      return m ? m[1] : u.pathname + u.hash;
    } catch {
      return String(adresse);
    }
  }

  /** Zone réellement occupée par l'image : l'élément vidéo est souvent plus large, avec des bords noirs. */
  function zoneImage(rect, largeurVideo, hauteurVideo) {
    let { width, height } = rect;
    if (largeurVideo > 0 && hauteurVideo > 0) {
      const echelle = Math.min(rect.width / largeurVideo, rect.height / hauteurVideo);
      width = largeurVideo * echelle;
      height = hauteurVideo * echelle;
    }
    const left = rect.left + (rect.width - width) / 2;
    const top = rect.top + (rect.height - height) / 2;
    return { left, top, width, height, right: left + width, bottom: top + height };
  }

  const NATURES = {
    名詞: 'nom', 動詞: 'verbe', 形容詞: 'adjectif en い', 副詞: 'adverbe', 助詞: 'particule', 助動詞: 'auxiliaire',
    感動詞: 'interjection', 連体詞: 'déterminant', 接続詞: 'conjonction', 接頭詞: 'préfixe', 表現: 'expression',
  };
  const natureFr = (nature) => NATURES[nature] || nature;

  /** Ce que Kaiwa sait de ce mot, en une phrase. */
  function savoirTexte(mot) {
    if (mot.marque) return mot.marque === 'connu' ? 'Marqué comme connu dans l’application' : 'Ignoré dans l’application';
    if (mot.etat === 'connu') return `Carte connue (boîte ${mot.boite})`;
    if (mot.etat === 'encours') return `Carte en cours (boîte ${mot.boite})`;
    if (mot.etat === 'vu') return 'Vu en leçon, sans carte';
    return mot.etat === 'inconnu' ? 'Pas dans tes cartes ni tes leçons' : '';
  }

  /** Les particules et auxiliaires ne s'apprennent pas en cartes. */
  const cartable = (mot) => !['助詞', '助動詞'].includes(mot.nature);

  const titreEpisode = (serie, episode) => (episode ? `${serie} - ${String(episode).padStart(2, '0')}` : serie);

  /** Contexte envoyé à l'IA : la ou les répliques à l'écran et deux de chaque côté, comme dans l'application. */
  function contexteDe(lignes, actives, serie, episode) {
    const premier = lignes.indexOf(actives[0]);
    const dernier = lignes.indexOf(actives[actives.length - 1]);
    const textes = (l) => l.map((x) => x.texte);
    return {
      serie: titreEpisode(serie, episode),
      avant: textes(lignes.slice(Math.max(0, premier - 2), premier)),
      phrase: textes(actives).join('\n'),
      apres: textes(lignes.slice(dernier + 1, dernier + 3)),
    };
  }

  const jourLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  /** Sens à montrer pour une entrée du dictionnaire : français, sinon anglais (signalé). */
  function sensDe(entree) {
    const fr = entree.fr.length > 0;
    const liste = fr ? entree.fr : entree.en;
    return { anglais: !fr, sens: liste.slice(0, 4).map((s) => s.gloss.slice(0, 4).join(', ')) };
  }

  /** Carte à envoyer à Kaiwa pour une entrée choisie ; le sens vient de l'utilisateur. */
  function carteDe({ entree, forme, suru, fr, phrase, episode, temps, jour }) {
    const jp = forme + (suru ? 'する' : '');
    const lecture = /[一-鿿㐀-䶿々]/.test(jp) ? (entree.kana[0] || '') + (suru ? 'する' : '') : '';
    return { jp, lecture, fr, formes: entree.kanji, jour: jour || jourLocal(), phrase, episode, temps };
  }

  /* ---- Recalage : des points « à ce moment de la vidéo, les sous-titres sont décalés de tant » ---- */
  const ECART_MIN = 120;

  /** Décalage (sous-titre − vidéo) à l'instant vidéo `v` : interpolé entre les points, constant avant le premier et après le dernier. */
  function deltaA(ancres, v) {
    if (!ancres.length) return 0;
    if (v <= ancres[0].v) return ancres[0].delta;
    const dernier = ancres[ancres.length - 1];
    if (v >= dernier.v) return dernier.delta;
    let i = 1;
    while (ancres[i].v < v) i++;
    const a = ancres[i - 1];
    const b = ancres[i];
    return a.delta + ((b.delta - a.delta) * (v - a.v)) / (b.v - a.v);
  }

  /** Instant du sous-titre à afficher quand la vidéo en est à `v`. `decalage` s'ajoute à tout, pour les retouches manuelles. */
  const tempsSousTitre = (ancres, decalage, v) => v + deltaA(ancres, v) + decalage;

  /** Ajoute un point en gardant la liste triée ; un point trop proche d'un autre le remplace. */
  function ajouterAncre(ancres, point) {
    const reste = ancres.filter((a) => Math.abs(a.v - point.v) >= ECART_MIN);
    return [...reste, point].sort((x, y) => x.v - y.v);
  }

  /** Rang de la réplique qui vient de commencer à l'instant `s`, sinon de la première à venir. */
  function indexProche(lignes, s) {
    let rang = 0;
    for (let i = 0; i < lignes.length && lignes[i].debut <= s; i++) rang = i;
    return rang;
  }

  const formaterTemps = (secondes) => {
    const t = Math.max(0, Math.round(secondes));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const sec = String(t % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  };

  const formaterDelta = (d) => `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(1).replace('.', ',')} s`;

  const api = { deltaA, tempsSousTitre, ajouterAncre, indexProche, formaterTemps, formaterDelta, ECART_MIN, natureFr, savoirTexte, cartable, titreEpisode, contexteDe, jourLocal, sensDe, carteDe, zoneImage, repliquesA, extraireNumero, nettoyerSerie, infosDepuis, infosPrime, ranger, cleEpisode };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else racine.KaiwaLogique = api;
})(typeof self !== 'undefined' ? self : globalThis);
