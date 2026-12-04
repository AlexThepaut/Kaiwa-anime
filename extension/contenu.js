/* Script de contenu : trouve la vidéo, propose des sous-titres Jimaku et les affiche par-dessus.
   Sur Crunchyroll le lecteur est dans un iframe : la vidéo et l'affichage sont dans l'iframe, le titre de l'épisode
   dans la page qui le contient (les deux échangent un message). */
(() => {
  'use strict';
  if (window.__kaiwaAnime) return;
  window.__kaiwaAnime = true;

  const L = self.KaiwaLogique;
  const EST_HAUT = window.top === window;

  /* ---- Les sites pris en charge ---- */
  const CRUNCHYROLL = {
    nom: 'Crunchyroll',
    origine: /^https:\/\/([a-z0-9-]+\.)*crunchyroll\.com$/,
    cssMasque: null, // sous-titres incrustés dans l'image : on les cache par une bande noire
    video: (v) => v.offsetWidth >= 300 && v.offsetHeight >= 150,
    lire() {
      const jsonld = [...document.querySelectorAll('script[type="application/ld+json"]')]
        .map((s) => { try { return JSON.parse(s.textContent); } catch { return null; } })
        .filter(Boolean);
      const titres = [document.querySelector('meta[property="og:title"]')?.content, document.title, document.querySelector('h1')?.textContent];
      const lienSerie = document.querySelector('a[href*="/series/"]')?.textContent ?? '';
      return { ...L.infosDepuis({ jsonld, lienSerie, titres }), url: location.href };
    },
  };
  const PRIME = {
    nom: 'Prime Video',
    origine: /^https:\/\/([a-z0-9-]+\.)*primevideo\.com$/,
    // Ses sous-titres sont du texte dans la page : on les cache sans bande noire.
    cssMasque: '.atvwebplayersdk-captions-text { visibility: hidden !important; }',
    video: (v) => v.offsetWidth >= 300 && v.offsetHeight >= 150 && !!v.closest('#dv-web-player'),
    lire() {
      const texte = (sel) => document.querySelector(sel)?.textContent.trim() ?? '';
      return L.infosPrime({
        titre: texte('.atvwebplayersdk-title-text'), info: texte('.atvwebplayersdk-episode-info'),
        titreOnglet: document.title, adresse: location.href,
      });
    },
  };
  const SITE = /(^|\.)primevideo\.com$/.test(location.hostname) ? PRIME : CRUNCHYROLL;
  const SEUIL_KAIWA = 4;
  const POLICE_MIN = 18;

  const api = async (route, corps) => {
    try {
      const r = await chrome.runtime.sendMessage({ type: 'api', route, corps });
      if (r?.erreur) throw new Error(r.erreur);
      return r.ok;
    } catch (e) {
      throw new Error(/context invalidated/i.test(e.message) ? 'Extension mise à jour : recharge la page.' : e.message);
    }
  };

  /* ---- Ce que la page sait de l'épisode ---- */
  const lirePage = () => SITE.lire();

  if (EST_HAUT) {
    window.addEventListener('message', (e) => {
      if (e.data?.kaiwa === 'infos?' && SITE.origine.test(e.origin)) e.source.postMessage({ kaiwa: 'infos', ...lirePage() }, e.origin);
    });
  }

  function demanderInfos() {
    return new Promise((fin) => {
      if (EST_HAUT) return fin(lirePage());
      const recu = (e) => {
        if (e.source !== parent || e.data?.kaiwa !== 'infos' || !SITE.origine.test(e.origin)) return;
        window.removeEventListener('message', recu);
        fin({ serie: String(e.data.serie ?? ''), episode: Number.isInteger(e.data.episode) ? e.data.episode : null, url: String(e.data.url ?? '') });
      };
      window.addEventListener('message', recu);
      parent.postMessage({ kaiwa: 'infos?' }, '*');
      setTimeout(() => { window.removeEventListener('message', recu); fin({ serie: '', episode: null, url: document.referrer || location.href }); }, 1500);
    });
  }

  /* ---- Affichage ---- */
  const hote = document.createElement('div');
  hote.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const ombre = hote.attachShadow({ mode: 'closed' });
  ombre.innerHTML = `
<style>
  :host { all: initial; }
  [hidden] { display: none !important; }
  * { box-sizing: border-box; font-family: system-ui, "Hiragino Sans", "Yu Gothic", sans-serif; }
  #masque { position: fixed; background: #000; pointer-events: none; display: none; }
  #sous { position: fixed; display: flex; flex-direction: column; align-items: center; gap: 4px; pointer-events: none; text-align: center; }
  #sous .ligne { background: rgb(0 0 0 / .6); color: #fff; padding: 2px 12px; border-radius: 6px; line-height: 1.7; text-shadow: 0 1px 2px #000; }
  #sous .e-encours { color: #FFD479; } #sous .e-vu { color: #9CCBFF; } #sous .e-inconnu { color: #FF9E8A; } #sous .e-outil { color: #A9A595; }
  rt { font-size: .5em; }
  #sous .mot { pointer-events: auto; cursor: pointer; border-radius: 4px; }
  #sous .mot:hover, #sous .mot.choisi { background: rgb(255 255 255 / .25); }
  #fiche { position: fixed; z-index: 3; width: 340px; max-width: 46vw; overflow: auto; pointer-events: auto; background: #1b1d17; color: #efe8d8;
    border: 1px solid #4a4535; border-radius: 12px; padding: 12px 14px; font-size: 14px; display: flex; flex-direction: column; gap: 8px; }
  #fiche[hidden] { display: none; }
  #fiche h3 { margin: 0; font-size: 26px; font-weight: 600; } #fiche .tete { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
  #fiche p { margin: 0; } #fiche .lecture { color: #86BB90; } #fiche .note, #fiche .forme { font-size: 12px; color: #a9a391; }
  #fiche .erreur { color: #FF9E8A; font-size: 13px; } #fiche article { border-top: 1px solid #38342a; padding-top: 6px; }
  #fiche h4 { margin: 0 0 2px; font-size: 16px; } #fiche h4 small { font-weight: 400; color: #86BB90; margin-left: 8px; font-size: 13px; }
  #fiche ol { margin: 2px 0 6px; padding-left: 20px; } #fiche form { display: flex; gap: 6px; } #fiche form input { flex: 1; min-width: 0; }
  #fiche .traduction { font-size: 15px; color: #fff; } #fiche .points { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
  #fiche .points li { background: #232e20; border-radius: 8px; padding: 6px 10px; } #fiche .points strong { color: #9ED0A8; }
  #fiche footer { font-size: 11px; color: #77705f; }
  #bouton { position: fixed; top: 14px; right: 14px; z-index: 2; pointer-events: auto; width: 40px; height: 40px; border-radius: 50%; border: 0;
    background: rgb(20 32 15 / .85); color: #86BB90; font-size: 20px; cursor: pointer; opacity: 0; transition: opacity .2s; }
  #bouton.visible, #bouton:focus-visible, #bouton:hover { opacity: 1; }
  #bouton.pret::after { content: ""; position: absolute; top: 4px; right: 4px; width: 9px; height: 9px; border-radius: 50%; background: #FFD479; }
  #panneau { position: fixed; top: 62px; right: 14px; z-index: 3; width: min(360px, calc(100vw - 28px)); max-height: calc(100vh - 90px); overflow: auto; pointer-events: auto;
    background: #1b1d17; color: #efe8d8; border: 1px solid #4a4535; border-radius: 12px; padding: 12px 14px; font-size: 14px; display: flex; flex-direction: column; gap: 8px; }
  #panneau[hidden] { display: none; }
  h2 { margin: 0; font-size: 15px; display: flex; justify-content: space-between; align-items: center; }
  label { display: flex; flex-direction: column; gap: 2px; font-size: 12px; color: #a9a391; }
  label.coche { font-size: 13px; color: #efe8d8; } label.coche input { margin-right: 6px; }
  input, select, button.b { font: inherit; color: inherit; background: #26281f; border: 1px solid #4a4535; border-radius: 8px; padding: 5px 8px; }
  button.b { cursor: pointer; } button.b:hover { border-color: #86BB90; }
  button.p { background: #3F6B4A; border-color: #3F6B4A; font-weight: 700; }
  #fichiers { display: flex; flex-direction: column; gap: 4px; }
  #fichiers button { text-align: left; overflow-wrap: anywhere; font-size: 12px; }
  #fichiers button.actif { border-color: #86BB90; background: #232e20; }
  .rangee { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; } .rangee .b { padding: 3px 8px; }
  #calage { display: flex; flex-direction: column; gap: 6px; border-top: 1px solid #38342a; padding-top: 8px; }
  #calage p { margin: 0; font-size: 12px; color: #a9a391; } #ref { flex: 1; font-size: 13px; overflow-wrap: anywhere; }
  #ancres { margin: 0; padding: 0; list-style: none; font-size: 12px; } #ancres li { display: flex; justify-content: space-between; align-items: center; padding: 2px 0; }
  #ancres button { padding: 0 6px; }
  #statut { margin: 0; font-size: 12px; color: #a9a391; min-height: 1.4em; } #statut.erreur { color: #FF9E8A; }
</style>
<div id="masque"></div>
<div id="sous" aria-live="off"></div>
<button id="bouton" type="button" title="Kaiwa Anime : sous-titres japonais" aria-label="Kaiwa Anime : sous-titres japonais">字</button>
<div id="fiche" hidden role="dialog" aria-label="Fiche du mot"></div>
<div id="panneau" hidden>
  <h2>Kaiwa Anime <button class="b" id="fermer" type="button" aria-label="Fermer">×</button></h2>
  <label>Série<input id="serie"></label>
  <label>Épisode<input id="episode" type="number" min="1" max="999"></label>
  <button class="b p" id="chercher" type="button">Chercher sur Jimaku</button>
  <label id="zone-entrees" hidden>Série trouvée<select id="entrees"></select></label>
  <div id="fichiers"></div>
  <div class="rangee">Décalage
    <button class="b" data-pas="-0.5" type="button">−0,5</button><button class="b" data-pas="-0.1" type="button">−0,1</button>
    <b id="decalage">0,0 s</b>
    <button class="b" data-pas="0.1" type="button">+0,1</button><button class="b" data-pas="0.5" type="button">+0,5</button>
  </div>
  <div id="calage">
    <p>Recalage : mets la vidéo en pause au moment où une réplique est prononcée, choisis-la ici, puis clique. À répéter vers la fin de l’épisode si le décalage change.</p>
    <div class="rangee"><button class="b" id="prec" type="button" aria-label="Réplique précédente">◀</button><span id="ref" lang="ja"></span><button class="b" id="suiv" type="button" aria-label="Réplique suivante">▶</button></div>
    <button class="b" id="caler" type="button">Elle est dite maintenant</button>
    <ul id="ancres"></ul>
  </div>
  <label class="coche"><span><input id="masque-actif" type="checkbox"> <span id="masque-texte">Masquer les sous-titres incrustés du site</span></span></label>
  <label id="zone-hauteur">Hauteur de la bande noire<input id="masque-hauteur" type="range" min="8" max="40" step="1"></label>
  <p id="statut" role="status"></p>
</div>`;
  const $ = (id) => ombre.getElementById(id);
  const zoneSous = $('sous');

  /* ---- État ---- */
  let video = null;
  let lignes = [];
  let decalage = 0;
  let cle = '';
  let infos = { serie: '', episode: null, url: '' };
  let choix = null;
  let derniere = '';
  let masque = { actif: false, hauteur: 20 };
  let ancres = [];
  let rangRef = 0;
  let bougee = false;

  const statut = (texte, erreur = false) => { $('statut').textContent = texte; $('statut').className = erreur ? 'erreur' : ''; };
  const formaterDecalage = () => `${decalage >= 0 ? '+' : '−'}${Math.abs(decalage).toFixed(1).replace('.', ',')} s`;
  const stocker = () => chrome.storage.local.set({ [`ep:${cle}`]: { choix, decalage, ancres } }).catch(() => {});

  function placer() {
    const parent = document.fullscreenElement && document.fullscreenElement.tagName !== 'VIDEO' ? document.fullscreenElement : document.documentElement;
    if (hote.parentNode !== parent) parent.append(hote);
  }

  /* ---- Sous-titres à l'écran ---- */
  function mot(m, actives) {
    const span = document.createElement('span');
    span.className = [m.etat ? `e-${m.etat}` : '', m.cliquable ? 'mot' : ''].filter(Boolean).join(' ');
    for (const r of m.ruby) {
      if (!r.lecture || r.maitrise) { span.append(r.texte); continue; }
      const ruby = document.createElement('ruby');
      ruby.append(r.texte);
      const rt = document.createElement('rt');
      rt.textContent = r.lecture;
      ruby.append(rt);
      span.append(ruby);
    }
    if (m.cliquable) span.addEventListener('click', () => void ouvrirFiche(m, actives, span));
    return span;
  }

  /** Place tout ce qui dépend de l'image : sous-titres, bande de masquage, bouton et panneau. */
  function disposer() {
    const image = L.zoneImage(video.getBoundingClientRect(), video.videoWidth, video.videoHeight);
    const px = (n) => `${Math.round(n)}px`;
    Object.assign(zoneSous.style, {
      left: px(image.left), width: px(image.width), bottom: px(Math.max(0, innerHeight - image.bottom) + image.height * 0.1),
      fontSize: px(Math.max(POLICE_MIN, image.height * 0.045)),
    });
    // La bande ne doit pas cacher les commandes du lecteur : elle s'efface quand la souris bouge, sauf pendant le réglage.
    const visible = masque.actif && !SITE.cssMasque && (!bougee || !$('panneau').hidden);
    Object.assign($('masque').style, {
      display: visible ? 'block' : 'none', left: px(image.left), width: px(image.width),
      bottom: px(Math.max(0, innerHeight - image.bottom)), height: px(image.height * masque.hauteur / 100),
    });
    Object.assign(zoneFiche.style, {
      left: px(image.left + 10), top: px(Math.max(8, image.top + 10)), maxHeight: px(Math.max(160, image.height - 20)),
    });
    const droite = Math.max(8, innerWidth - image.right + 10);
    const haut = Math.max(8, image.top + 10);
    Object.assign(bouton.style, { right: px(droite), top: px(haut) });
    Object.assign($('panneau').style, { right: px(droite), top: px(haut + 48), maxHeight: px(Math.max(200, innerHeight - haut - 60)) });
  }

  function afficher() {
    disposer();
    if (!lignes.length) return zoneSous.replaceChildren();
    const actives = L.repliquesA(lignes, L.tempsSousTitre(ancres, decalage, video.currentTime));
    const signature = actives.map((l) => l.debut).join('|');
    if (signature === derniere) return;
    derniere = signature;
    zoneSous.replaceChildren(...actives.flatMap((l) => l.lignes.map((mots) => {
      const div = document.createElement('div');
      div.className = 'ligne';
      div.append(...mots.map((m) => mot(m, actives)));
      return div;
    })));
  }

  /* ---- Fiche d'un mot ---- */
  const zoneFiche = $('fiche');
  let numeroFiche = 0;

  const el = (tag, texte = '', classe = '') => {
    const e = document.createElement(tag);
    if (texte) e.textContent = texte;
    if (classe) e.className = classe;
    return e;
  };
  const boutonDe = (texte, action, classe = 'b') => {
    const b = el('button', texte, classe);
    b.type = 'button';
    b.addEventListener('click', action);
    return b;
  };

  function fermerFiche() {
    numeroFiche++;
    zoneFiche.hidden = true;
    for (const c of zoneSous.querySelectorAll('.choisi')) c.classList.remove('choisi');
  }

  function articleDe(entree) {
    const a = el('article');
    const titre = el('h4', entree.kanji[0] ?? entree.kana[0]);
    titre.lang = 'ja';
    if (entree.kanji.length) titre.append(el('small', entree.kana.slice(0, 2).join('・')));
    a.append(titre);
    const { anglais, sens } = L.sensDe(entree);
    if (anglais) a.append(el('p', 'En anglais (pas de sens français) :', 'note'));
    const ol = el('ol');
    ol.lang = anglais ? 'en' : 'fr';
    for (const s of sens) ol.append(el('li', s));
    a.append(ol);
    return a;
  }

  /** « ＋ flashcard » : le sens est proposé puis modifiable ; une carte qui existe déjà n'est jamais écrasée (c'est l'app qui y veille). */
  function ajoutCarte(entree, forme, suru, existe, contexte) {
    const zone = el('div');
    const fr = entree.fr[0]?.gloss.slice(0, 3).join(', ') ?? '';
    const envoyer = async (sens) => {
      zone.replaceChildren(el('p', 'Envoi à Kaiwa…', 'note'));
      try {
        const issue = await api('ajouter_carte', {
          carte: L.carteDe({ entree, forme, suru, fr: sens, phrase: contexte.phrase, episode: contexte.serie, temps: video.currentTime }),
        });
        const jp = issue.jp;
        const messages = {
          creee: `Carte « ${jp} » créée dans Kaiwa, à réviser dès aujourd’hui.`,
          phrase_ajoutee: `Tu as déjà la carte « ${jp} » : la phrase y est ajoutée, ta progression ne change pas.`,
          deja_presente: `Cette phrase est déjà sur la carte « ${jp} ».`,
          en_attente: 'Gardé dans l’application, envoi au prochain lancement ou avec « Actualiser ».',
        };
        zone.replaceChildren(el('p', messages[issue.statut] ?? 'Carte envoyée.', 'note'));
        if (issue.erreur) zone.append(el('p', issue.erreur, 'erreur'));
      } catch (e) {
        zone.replaceChildren(el('p', e.message, 'erreur'));
      }
    };
    const saisir = () => {
      const formulaire = el('form');
      const champ = el('input');
      champ.type = 'text';
      champ.value = fr;
      champ.placeholder = 'Sens en français';
      champ.required = true;
      champ.setAttribute('aria-label', 'Sens écrit sur la carte');
      formulaire.append(champ, el('button', 'Ajouter', 'b p'));
      formulaire.addEventListener('submit', (e) => { e.preventDefault(); if (champ.value.trim()) void envoyer(champ.value.trim()); });
      zone.replaceChildren(formulaire);
      champ.focus();
    };
    zone.append(boutonDe(existe ? '＋ Ajouter la phrase à la carte' : '＋ flashcard', () => (existe ? void envoyer(fr || entree.en[0]?.gloss[0] || forme) : saisir())));
    return zone;
  }

  /** Traduction et explication de la phrase : celle déjà en cache s'affiche seule, sinon un bouton la demande. */
  async function zoneIA(contexte, numero) {
    const zone = el('div');
    const montrer = (r) => {
      const blocs = [el('p', r.traduction, 'traduction')];
      if (r.points?.length) {
        const ul = el('ul', '', 'points');
        for (const p of r.points) {
          const li = el('li');
          const jp = el('strong', p.japonais);
          jp.lang = 'ja';
          li.append(jp, el('p', p.explication));
          ul.append(li);
        }
        blocs.push(ul);
      }
      if (r.nuance) blocs.push(el('p', r.nuance, 'note'));
      blocs.push(el('p', 'Générée par IA : elle peut se tromper.', 'note'));
      zone.replaceChildren(...blocs);
    };
    const demander = async () => {
      zone.replaceChildren(el('p', 'L’IA traduit…', 'note'));
      try {
        montrer(await api('expliquer', { ...contexte, cache_seul: false }));
      } catch (e) {
        zone.replaceChildren(el('p', e.message, 'erreur'), boutonDe('Réessayer', () => void demander()));
      }
    };
    try {
      const connue = await api('expliquer', { ...contexte, cache_seul: true });
      if (numero !== numeroFiche) return zone;
      if (connue) montrer(connue);
      else zone.append(boutonDe('Traduire et expliquer avec l’IA', () => void demander(), 'b p'));
    } catch (e) {
      zone.append(el('p', e.message, 'erreur'));
    }
    return zone;
  }

  async function ouvrirFiche(m, actives, span) {
    const numero = ++numeroFiche;
    video.pause();
    for (const c of zoneSous.querySelectorAll('.choisi')) c.classList.remove('choisi');
    span.classList.add('choisi');
    const contexte = L.contexteDe(lignes, actives, infos.serie || SITE.nom, infos.episode);
    const base = m.suru ? `${m.base}する` : m.base;

    const tete = el('div', '', 'tete');
    const titre = el('div');
    const h = el('h3', m.texte);
    h.lang = 'ja';
    titre.append(h);
    if (m.lecture && m.lecture !== m.texte) titre.append(el('p', m.lecture, 'lecture'));
    tete.append(titre, boutonDe('×', fermerFiche));
    const nature = L.natureFr(m.nature);
    zoneFiche.replaceChildren(tete, el('p', base !== m.texte ? `${nature} · forme du dictionnaire : ${base}` : nature, 'forme'));
    const su = L.savoirTexte(m);
    if (su) zoneFiche.append(el('p', su, 'forme'));
    if (m.sens_kaiwa) zoneFiche.append(el('p', `Dans Kaiwa : ${m.sens_kaiwa}`));
    zoneFiche.scrollTop = 0;
    zoneFiche.hidden = false;

    try {
      // La lecture IPADIC porte sur la forme conjuguée : elle ne sert à classer que si le mot ne l'est pas.
      const lecture = m.base === m.texte ? m.lecture : '';
      let resultat = await api('chercher', { forme: m.base, nature: m.nature, lecture });
      let forme = m.base;
      let suru = m.suru;
      if (!resultat.entrees.length && m.base !== m.texte) {
        resultat = await api('chercher', { forme: m.texte, nature: m.nature, lecture: m.lecture });
        [forme, suru] = [m.texte, false];
      }
      if (numero !== numeroFiche) return;
      const { entrees, potentielDe } = resultat;
      if (potentielDe) zoneFiche.append(el('p', `Forme potentielle (« pouvoir ») de ${potentielDe}`, 'forme'));
      if (entrees.length) {
        zoneFiche.append(...entrees.map((entree, i) => {
          const a = articleDe(entree);
          // La carte existante n'est reconnue que pour la première entrée.
          if (L.cartable(m)) a.append(ajoutCarte(entree, potentielDe ?? forme, suru, i === 0 && m.boite != null, contexte));
          return a;
        }));
      } else {
        zoneFiche.append(el('p', 'Absent du dictionnaire (nom propre, onomatopée ou découpage imparfait).', 'note'));
      }
    } catch (e) {
      if (numero === numeroFiche) zoneFiche.append(el('p', e.message, 'erreur'));
    }
    if (numero !== numeroFiche) return;
    zoneFiche.append(el('h4', 'Phrase'));
    zoneFiche.append(await zoneIA(contexte, numero));
    zoneFiche.append(el('footer', 'JMdict © EDRDG, CC BY-SA 4.0'));
  }

  /* ---- Recherche et chargement ---- */
  async function charger(fichier) {
    statut('Téléchargement et analyse…');
    try {
      lignes = await api('jimaku_charger', { url: fichier.url, nom: fichier.name, seuil: SEUIL_KAIWA });
      // Un autre fichier n'a pas les mêmes minutages : l'ancien calage ne vaut plus.
      if (choix?.name !== fichier.name) { ancres = []; majAncres(); }
      derniere = '';
      choix = { url: fichier.url, name: fichier.name };
      stocker();
      statut(`${lignes.length} répliques chargées : ${fichier.name}`);
      for (const b of $('fichiers').children) b.classList.toggle('actif', b.title === fichier.name);
    } catch (e) {
      statut(e.message, true);
    }
  }

  async function montrerFichiers(id) {
    const episode = Number($('episode').value);
    statut('Recherche des fichiers…');
    try {
      const fichiers = L.ranger(await api('jimaku_fichiers', { id, episode: Number.isInteger(episode) && episode > 0 ? episode : undefined }));
      $('fichiers').replaceChildren(...fichiers.map((f) => {
        const b = document.createElement('button');
        b.className = 'b';
        b.type = 'button';
        b.textContent = f.name;
        b.title = f.name;
        b.classList.toggle('actif', choix?.name === f.name);
        b.addEventListener('click', () => void charger(f));
        return b;
      }));
      statut(fichiers.length ? `${fichiers.length} fichier(s) : choisis-en un.` : 'Aucun fichier pour cet épisode : vérifie le numéro.', !fichiers.length);
    } catch (e) {
      statut(e.message, true);
    }
  }

  async function chercher() {
    const requete = $('serie').value.trim();
    if (!requete) return statut('Écris le nom de la série.', true);
    statut('Recherche sur Jimaku…');
    $('fichiers').replaceChildren();
    try {
      const entrees = await api('jimaku_chercher', { requete });
      $('zone-entrees').hidden = entrees.length < 2;
      $('entrees').replaceChildren(...entrees.map((e) => {
        const o = document.createElement('option');
        o.value = String(e.id);
        o.textContent = [e.name, e.japanese_name].filter(Boolean).join(' · ');
        return o;
      }));
      if (!entrees.length) return statut('Aucune série trouvée sur Jimaku : essaie un autre nom.', true);
      await montrerFichiers(entrees[0].id);
    } catch (e) {
      statut(e.message, true);
    }
  }

  /* ---- Recalage ---- */
  const sousTitreMaintenant = () => L.tempsSousTitre(ancres, decalage, video.currentTime);

  function majRef() {
    if (!lignes.length) { $('ref').textContent = 'Charge d’abord des sous-titres.'; return; }
    rangRef = Math.min(Math.max(rangRef, 0), lignes.length - 1);
    const l = lignes[rangRef];
    $('ref').textContent = `${L.formaterTemps(l.debut)} · ${l.texte.replace(/\s+/g, ' ')}`;
  }

  function majAncres() {
    $('ancres').replaceChildren(...ancres.map((a) => {
      const li = document.createElement('li');
      li.append(`À ${L.formaterTemps(a.v)} : ${L.formaterDelta(a.delta)}`);
      const retirer = document.createElement('button');
      retirer.className = 'b';
      retirer.type = 'button';
      retirer.textContent = '×';
      retirer.title = 'Retirer ce point';
      retirer.addEventListener('click', () => { ancres = ancres.filter((x) => x !== a); derniere = ''; majAncres(); stocker(); });
      li.append(retirer);
      return li;
    }));
  }

  function caler() {
    if (!lignes.length) return statut('Charge d’abord des sous-titres.', true);
    const v = video.currentTime;
    // Les retouches manuelles sont absorbées dans le point : « delta » dit tout le décalage voulu à cet instant.
    ancres = L.ajouterAncre(ancres, { v, delta: lignes[rangRef].debut - v - decalage });
    derniere = '';
    majAncres();
    stocker();
    statut(`Calé : cette réplique commence à ${L.formaterTemps(v)}.`);
  }

  /* ---- Branchements ---- */
  const bouton = $('bouton');
  let masquage = 0;
  function reveler() {
    bougee = true;
    bouton.classList.add('visible');
    clearTimeout(masquage);
    masquage = setTimeout(() => { bougee = false; if ($('panneau').hidden) bouton.classList.remove('visible'); }, 3000);
  }
  const basculer = (ouvert) => {
    $('panneau').hidden = !ouvert;
    if (ouvert) {
      bouton.classList.add('visible');
      if (video && lignes.length) rangRef = L.indexProche(lignes, sousTitreMaintenant());
      majRef();
      majAncres();
    } else reveler();
  };
  bouton.addEventListener('click', () => basculer($('panneau').hidden));
  $('fermer').addEventListener('click', () => basculer(false));
  $('chercher').addEventListener('click', () => void chercher());
  $('prec').addEventListener('click', () => { rangRef--; majRef(); });
  $('suiv').addEventListener('click', () => { rangRef++; majRef(); });
  $('caler').addEventListener('click', caler);
  document.addEventListener('pause', () => { if (!$('panneau').hidden && video) { rangRef = L.indexProche(lignes, sousTitreMaintenant()); majRef(); } }, true);
  $('entrees').addEventListener('change', (e) => void montrerFichiers(Number(e.target.value)));
  for (const b of ombre.querySelectorAll('[data-pas]')) {
    b.addEventListener('click', () => {
      decalage = Math.round((decalage + Number(b.dataset.pas)) * 10) / 10;
      $('decalage').textContent = formaterDecalage();
      derniere = '';
      stocker();
    });
  }
  // Sur un site dont les sous-titres sont du texte, une feuille de style les cache au lieu de la bande noire.
  const styleMasque = document.createElement('style');
  const appliquerMasque = () => {
    if (!SITE.cssMasque) return;
    styleMasque.textContent = masque.actif ? SITE.cssMasque : '';
    if (!styleMasque.isConnected) document.head.append(styleMasque);
  };
  if (SITE.cssMasque) $('masque-texte').textContent = 'Masquer les sous-titres du site';
  const reglerMasque = () => {
    masque = { actif: $('masque-actif').checked, hauteur: Number($('masque-hauteur').value) };
    $('zone-hauteur').hidden = !masque.actif || !!SITE.cssMasque;
    appliquerMasque();
    chrome.storage.local.set({ masque }).catch(() => {});
  };
  $('masque-actif').addEventListener('change', reglerMasque);
  $('masque-hauteur').addEventListener('input', reglerMasque);
  // Les touches tapées dans le panneau ne doivent pas déclencher les raccourcis du lecteur.
  for (const evenement of ['keydown', 'keyup', 'keypress']) hote.addEventListener(evenement, (e) => e.stopPropagation());
  document.addEventListener('mousemove', reveler, { passive: true });
  document.addEventListener('fullscreenchange', placer);

  /* ---- Démarrage : attendre une vraie vidéo ---- */
  async function demarrer() {
    const m = (await chrome.storage.local.get('masque').catch(() => ({}))).masque;
    if (m && typeof m.hauteur === 'number') masque = { actif: !!m.actif, hauteur: Math.min(40, Math.max(8, m.hauteur)) };
    $('masque-actif').checked = masque.actif;
    $('masque-hauteur').value = String(masque.hauteur);
    $('zone-hauteur').hidden = !masque.actif || !!SITE.cssMasque;
    appliquerMasque();
    infos = await demanderInfos();
    cle = L.cleEpisode(infos.url);
    $('serie').value = infos.serie;
    $('episode').value = infos.episode ?? '';
    const enregistre = (await chrome.storage.local.get(`ep:${cle}`).catch(() => ({})))[`ep:${cle}`];
    if (enregistre) {
      decalage = enregistre.decalage ?? 0;
      ancres = Array.isArray(enregistre.ancres) ? enregistre.ancres.filter((a) => Number.isFinite(a.v) && Number.isFinite(a.delta)) : [];
      $('decalage').textContent = formaterDecalage();
      if (enregistre.choix) { choix = enregistre.choix; await charger(enregistre.choix); }
    } else {
      bouton.classList.add('pret');
    }
  }

  /* Prime Video enchaîne les épisodes sans recharger la page : on relance quand le lecteur en annonce un autre. */
  let derniereLecture = '';
  async function surveillerEpisode() {
    if (SITE !== PRIME || !lancee) return;
    const lu = SITE.lire();
    // Commandes cachées : le lecteur ne dit rien, on garde ce qu'on sait.
    if (lu.episode === null || lu.url === derniereLecture) return;
    const inconnuAvant = derniereLecture.endsWith('e?');
    derniereLecture = lu.url;
    if (lu.url === infos.url) return;
    // Épisode jusque-là inconnu et déjà des sous-titres choisis : on ne les écrase pas.
    if (inconnuAvant && lignes.length) return;
    lignes = []; choix = null; ancres = []; decalage = 0; derniere = '';
    $('fichiers').replaceChildren();
    $('decalage').textContent = formaterDecalage();
    await demarrer();
  }
  setInterval(() => void surveillerEpisode(), 1000);

  let lancee = false;
  setInterval(() => {
    const candidates = [...document.querySelectorAll('video')].filter((v) => v.isConnected && SITE.video(v));
    video = candidates.sort((a, b) => b.offsetWidth * b.offsetHeight - a.offsetWidth * a.offsetHeight)[0] ?? null;
    if (video && !lancee) {
      lancee = true;
      derniereLecture = SITE.lire().url;
      placer();
      reveler();
      void demarrer();
    }
    if (video) afficher();
    else { zoneSous.replaceChildren(); $('masque').style.display = 'none'; }
  }, 100);
})();
