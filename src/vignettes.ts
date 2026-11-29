/* Images tirées des vidéos elles-mêmes, une à la fois, quand la carte approche de l'écran. */
import { convertFileSrc, invoke } from '@tauri-apps/api/core';

const memoire = new Map<string, string>();

function dejaFaite(cle: string) {
  try {
    return memoire.get(cle) ?? localStorage.getItem(cle);
  } catch {
    return memoire.get(cle) ?? null;
  }
}

function garder(cle: string, image: string, durable: boolean) {
  memoire.set(cle, image);
  if (!durable) return;
  // Stockage plein : l'image reste en mémoire pour cette fois.
  try { localStorage.setItem(cle, image); } catch { /* rien à faire */ }
}

const attendre = (video: HTMLVideoElement, evenement: string) => new Promise<void>((ok, echec) => {
  const delai = window.setTimeout(echec, 8000);
  video.addEventListener(evenement, () => { window.clearTimeout(delai); ok(); }, { once: true });
  video.addEventListener('error', () => { window.clearTimeout(delai); echec(); }, { once: true });
});

/** Une image toute noire (fondu, ou fenêtre masquée qui ne dessine pas) ne vaut pas d'être gardée. */
function noire(dessin: CanvasRenderingContext2D, l: number, h: number) {
  const pixels = dessin.getImageData(0, 0, l, h).data;
  for (let i = 0; i < pixels.length; i += 4 * 97) {
    if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 60) return false;
  }
  return true;
}

async function capturer(chemin: string, instant: number | null, largeur: number) {
  // Ce que la fenêtre ne décode pas (MKV, HEVC sous Windows…), ffmpeg en tire l'image.
  const parFfmpeg = () => invoke<string>('vignette_video', { chemin, instant, largeur });
  if (/\.mkv$/i.test(chemin)) return parFfmpeg();
  return capturerIci(chemin, instant, largeur).then((image) => image ?? parFfmpeg(), parFfmpeg);
}

async function capturerIci(chemin: string, instant: number | null, largeur: number) {
  await invoke('autoriser_video', { chemin });
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  try {
    video.src = convertFileSrc(chemin);
    await attendre(video, 'loadeddata');
    if (!video.videoWidth) return null;
    // Par défaut : au quart de l'épisode, passé le générique.
    video.currentTime = Math.min(instant ?? video.duration * 0.25, Math.max(0, video.duration - 1));
    await attendre(video, 'seeked');
    const toile = document.createElement('canvas');
    toile.width = Math.min(largeur, video.videoWidth);
    toile.height = Math.round((toile.width * video.videoHeight) / video.videoWidth);
    const dessin = toile.getContext('2d', { willReadFrequently: true });
    if (!dessin || !toile.width) return null;
    dessin.drawImage(video, 0, 0, toile.width, toile.height);
    return noire(dessin, toile.width, toile.height) ? null : toile.toDataURL('image/jpeg', 0.72);
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

let file: Promise<unknown> = Promise.resolve();

interface Demande { chemin: string; instant: number | null; largeur: number }
const demandes = new WeakMap<Element, Demande>();

function poser(image: HTMLImageElement, source: string) {
  image.src = source;
  image.hidden = false;
}

const cleDe = (chemin: string, instant: number | null, largeur: number) =>
  `vignette:${largeur}:${instant === null ? '' : Math.round(instant)}:${chemin}`;

/** Cadres dont la capture a échoué (fenêtre masquée) : à reprendre quand elle revient. */
const rates = new Set<Element>();

const guetteur = new IntersectionObserver((entrees) => {
  for (const { isIntersecting, target } of entrees) {
    const d = demandes.get(target);
    const cible = target.querySelector('img');
    if (!isIntersecting || !d || !cible) continue;
    guetteur.unobserve(target);
    const cle = cleDe(d.chemin, d.instant, d.largeur);
    // Ce qui est déjà connu s'affiche tout de suite, sans attendre les captures en cours.
    const connue = dejaFaite(cle);
    if (connue) {
      poser(cible, connue);
      continue;
    }
    // Grande image : en attendant, ou à défaut, la vignette de l'épisode.
    const petite = d.largeur > 384 ? dejaFaite(cleDe(d.chemin, null, 384)) : null;
    if (petite) poser(cible, petite);
    file = file.then(async () => {
      if (!target.isConnected) return;
      const faite = await capturer(d.chemin, d.instant, d.largeur);
      if (!faite) {
        rates.add(target);
        return;
      }
      // L'image à la position de reprise change à chaque fois : inutile de la conserver.
      garder(cle, faite, d.instant === null);
      poser(cible, faite);
    }).catch(() => { rates.add(target); });
  }
}, { rootMargin: '200px' });

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  for (const cadre of rates) if (cadre.isConnected) guetteur.observe(cadre);
  rates.clear();
});

/** Remplit l'`img` de `cadre` avec une image de la vidéo quand il devient visible. */
export function vignette(cadre: HTMLElement, chemin: string, instant: number | null = null, largeur = 384) {
  demandes.set(cadre, { chemin, instant, largeur });
  guetteur.observe(cadre);
}
