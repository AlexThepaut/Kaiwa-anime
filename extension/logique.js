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
    const motifs = [/第\s*(\d{1,3})\s*話/, /\b(?:episode|épisode|ep\.?)\s*(\d{1,3})\b/i, /\bE(\d{1,3})\b/, /#\s*(\d{1,3})\b/];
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
      return m ? m[1] : u.pathname;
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

  const api = { zoneImage, repliquesA, extraireNumero, nettoyerSerie, infosDepuis, ranger, cleEpisode };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else racine.KaiwaLogique = api;
})(typeof self !== 'undefined' ? self : globalThis);
