/* Script de contenu : trouve la vidéo, propose des sous-titres Jimaku et les affiche par-dessus.
   Sur Crunchyroll le lecteur est dans un iframe : la vidéo et l'affichage sont dans l'iframe, le titre de l'épisode
   dans la page qui le contient (les deux échangent un message). */
(() => {
  'use strict';
  if (window.__kaiwaAnime) return;
  window.__kaiwaAnime = true;

  const L = self.KaiwaLogique;
  const EST_HAUT = window.top === window;
  const ORIGINE_SITE = /^https:\/\/([a-z0-9-]+\.)*crunchyroll\.com$/;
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
  function lirePage() {
    const jsonld = [...document.querySelectorAll('script[type="application/ld+json"]')]
      .map((s) => { try { return JSON.parse(s.textContent); } catch { return null; } })
      .filter(Boolean);
    const titres = [document.querySelector('meta[property="og:title"]')?.content, document.title, document.querySelector('h1')?.textContent];
    const lienSerie = document.querySelector('a[href*="/series/"]')?.textContent ?? '';
    return { ...L.infosDepuis({ jsonld, lienSerie, titres }), url: location.href };
  }

  if (EST_HAUT) {
    window.addEventListener('message', (e) => {
      if (e.data?.kaiwa === 'infos?' && ORIGINE_SITE.test(e.origin)) e.source.postMessage({ kaiwa: 'infos', ...lirePage() }, e.origin);
    });
  }

  function demanderInfos() {
    return new Promise((fin) => {
      if (EST_HAUT) return fin(lirePage());
      const recu = (e) => {
        if (e.source !== parent || e.data?.kaiwa !== 'infos' || !ORIGINE_SITE.test(e.origin)) return;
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
  #statut { margin: 0; font-size: 12px; color: #a9a391; min-height: 1.4em; } #statut.erreur { color: #FF9E8A; }
</style>
<div id="masque"></div>
<div id="sous" aria-live="off"></div>
<button id="bouton" type="button" title="Kaiwa Anime : sous-titres japonais" aria-label="Kaiwa Anime : sous-titres japonais">字</button>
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
  <label class="coche"><span><input id="masque-actif" type="checkbox"> Masquer les sous-titres incrustés du site</span></label>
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
  let bougee = false;

  const statut = (texte, erreur = false) => { $('statut').textContent = texte; $('statut').className = erreur ? 'erreur' : ''; };
  const formaterDecalage = () => `${decalage >= 0 ? '+' : '−'}${Math.abs(decalage).toFixed(1).replace('.', ',')} s`;
  const stocker = () => chrome.storage.local.set({ [`ep:${cle}`]: { choix, decalage } }).catch(() => {});

  function placer() {
    const parent = document.fullscreenElement && document.fullscreenElement.tagName !== 'VIDEO' ? document.fullscreenElement : document.documentElement;
    if (hote.parentNode !== parent) parent.append(hote);
  }

  /* ---- Sous-titres à l'écran ---- */
  function mot(m) {
    const span = document.createElement('span');
    if (m.etat) span.className = `e-${m.etat}`;
    for (const r of m.ruby) {
      if (!r.lecture || r.maitrise) { span.append(r.texte); continue; }
      const ruby = document.createElement('ruby');
      ruby.append(r.texte);
      const rt = document.createElement('rt');
      rt.textContent = r.lecture;
      ruby.append(rt);
      span.append(ruby);
    }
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
    const visible = masque.actif && (!bougee || !$('panneau').hidden);
    Object.assign($('masque').style, {
      display: visible ? 'block' : 'none', left: px(image.left), width: px(image.width),
      bottom: px(Math.max(0, innerHeight - image.bottom)), height: px(image.height * masque.hauteur / 100),
    });
    const droite = Math.max(8, innerWidth - image.right + 10);
    const haut = Math.max(8, image.top + 10);
    Object.assign(bouton.style, { right: px(droite), top: px(haut) });
    Object.assign($('panneau').style, { right: px(droite), top: px(haut + 48), maxHeight: px(Math.max(200, innerHeight - haut - 60)) });
  }

  function afficher() {
    disposer();
    if (!lignes.length) return zoneSous.replaceChildren();
    const actives = L.repliquesA(lignes, video.currentTime + decalage);
    const signature = actives.map((l) => l.debut).join('|');
    if (signature === derniere) return;
    derniere = signature;
    zoneSous.replaceChildren(...actives.flatMap((l) => l.lignes.map((mots) => {
      const div = document.createElement('div');
      div.className = 'ligne';
      div.append(...mots.map(mot));
      return div;
    })));
  }

  /* ---- Recherche et chargement ---- */
  async function charger(fichier) {
    statut('Téléchargement et analyse…');
    try {
      lignes = await api('jimaku_charger', { url: fichier.url, nom: fichier.name, seuil: SEUIL_KAIWA });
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

  /* ---- Branchements ---- */
  const bouton = $('bouton');
  let masquage = 0;
  function reveler() {
    bougee = true;
    bouton.classList.add('visible');
    clearTimeout(masquage);
    masquage = setTimeout(() => { bougee = false; if ($('panneau').hidden) bouton.classList.remove('visible'); }, 3000);
  }
  const basculer = (ouvert) => { $('panneau').hidden = !ouvert; if (ouvert) bouton.classList.add('visible'); else reveler(); };
  bouton.addEventListener('click', () => basculer($('panneau').hidden));
  $('fermer').addEventListener('click', () => basculer(false));
  $('chercher').addEventListener('click', () => void chercher());
  $('entrees').addEventListener('change', (e) => void montrerFichiers(Number(e.target.value)));
  for (const b of ombre.querySelectorAll('[data-pas]')) {
    b.addEventListener('click', () => {
      decalage = Math.round((decalage + Number(b.dataset.pas)) * 10) / 10;
      $('decalage').textContent = formaterDecalage();
      derniere = '';
      stocker();
    });
  }
  const reglerMasque = () => {
    masque = { actif: $('masque-actif').checked, hauteur: Number($('masque-hauteur').value) };
    $('zone-hauteur').hidden = !masque.actif;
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
    $('zone-hauteur').hidden = !masque.actif;
    infos = await demanderInfos();
    cle = L.cleEpisode(infos.url);
    $('serie').value = infos.serie;
    $('episode').value = infos.episode ?? '';
    const enregistre = (await chrome.storage.local.get(`ep:${cle}`).catch(() => ({})))[`ep:${cle}`];
    if (enregistre) {
      decalage = enregistre.decalage ?? 0;
      $('decalage').textContent = formaterDecalage();
      if (enregistre.choix) await charger(enregistre.choix);
    } else {
      bouton.classList.add('pret');
    }
  }

  let lancee = false;
  setInterval(() => {
    const candidates = [...document.querySelectorAll('video')].filter((v) => v.isConnected && v.offsetWidth >= 300 && v.offsetHeight >= 150);
    video = candidates.sort((a, b) => b.offsetWidth * b.offsetHeight - a.offsetWidth * a.offsetHeight)[0] ?? null;
    if (video && !lancee) {
      lancee = true;
      placer();
      reveler();
      void demarrer();
    }
    if (video) afficher();
    else { zoneSous.replaceChildren(); $('masque').style.display = 'none'; }
  }, 100);
})();
