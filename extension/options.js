'use strict';
const champ = document.getElementById('jeton');
const etat = document.getElementById('etat');

function dire(texte, ok) {
  etat.textContent = texte;
  etat.className = ok ? 'ok' : 'non';
}

async function tester() {
  const r = await chrome.runtime.sendMessage({ type: 'api', route: 'etat' });
  if (r.erreur) return dire(r.erreur, false);
  dire(r.ok.configure ? `Appairée. Kaiwa relié (${r.ok.email}).` : 'Appairée, mais Kaiwa n’est pas relié dans l’application.', true);
}

document.getElementById('enregistrer').addEventListener('click', async () => {
  await chrome.storage.local.set({ jeton: champ.value.trim() });
  champ.value = '';
  await tester();
});

chrome.storage.local.get('jeton').then(({ jeton }) => {
  if (jeton) { champ.placeholder = 'Jeton enregistré (colle-en un autre pour le remplacer)'; void tester(); }
});
