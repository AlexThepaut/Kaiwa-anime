/* Service worker : seul à parler à l'application de bureau (127.0.0.1) et seul à connaître le jeton. */
'use strict';

const PORTS = Array.from({ length: 10 }, (_, i) => 47653 + i);
/** Les seules routes que les pages de l'extension peuvent demander. */
const ROUTES = new Set(['etat', 'chercher', 'expliquer', 'ajouter_carte', 'jimaku_chercher', 'jimaku_fichiers', 'jimaku_charger']);
let port = null;

async function repond(p) {
  try {
    const r = await fetch(`http://127.0.0.1:${p}/api/ping`, { signal: AbortSignal.timeout(800) });
    return (await r.json()).app === 'kaiwa-anime';
  } catch {
    return false;
  }
}

async function trouverPort() {
  if (port !== null && (await repond(port))) return port;
  port = null;
  for (const p of PORTS) {
    if (await repond(p)) { port = p; return p; }
  }
  throw new Error('Kaiwa Anime ne répond pas : lance l’application sur cet ordinateur.');
}

async function appel(route, corps) {
  if (!ROUTES.has(route)) return { erreur: `Demande « ${route} » inconnue de cette version de l’extension : recharge-la dans chrome://extensions, puis recharge la page.` };
  const { jeton } = await chrome.storage.local.get('jeton');
  if (!jeton) return { erreur: 'Extension non appairée : ouvre ses options et colle le jeton de l’application.' };
  try {
    const p = await trouverPort();
    const r = await fetch(`http://127.0.0.1:${p}/api/${route}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jeton}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(corps ?? {}),
    });
    const donnees = await r.json().catch(() => null);
    if (r.status === 401) return { erreur: 'Jeton refusé : copie-le de nouveau depuis les Paramètres de l’application.' };
    if (!r.ok) return { erreur: donnees?.erreur ?? `Erreur ${r.status}.` };
    return { ok: donnees };
  } catch (e) {
    return { erreur: e.message };
  }
}

chrome.runtime.onMessage.addListener((message, expediteur, repondre) => {
  if (expediteur.id !== chrome.runtime.id || message?.type !== 'api') return false;
  appel(message.route, message.corps).then(repondre);
  return true;
});
