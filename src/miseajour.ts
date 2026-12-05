import { getVersion } from '@tauri-apps/api/app';
import { ask } from '@tauri-apps/plugin-dialog';
import { relaunch } from '@tauri-apps/plugin-process';
import { check } from '@tauri-apps/plugin-updater';

export const versionActuelle = () => getVersion().catch(() => '');

/**
 * Cherche une nouvelle version sur GitHub (paquet signé : le plugin refuse tout ce qui ne l'est pas avec notre clé),
 * propose de l'installer, puis relance. Renvoie un message à afficher, ou « » si rien n'est à dire.
 */
export async function chercherMiseAJour(): Promise<string> {
  const maj = await check();
  if (!maj) return 'Tu as la dernière version.';
  const notes = maj.body ? `\n\n${maj.body}` : '';
  const oui = await ask(`La version ${maj.version} est disponible. L’installer maintenant ? L’application redémarrera.${notes}`, { title: 'Mise à jour', kind: 'info' });
  if (!oui) return `La version ${maj.version} est disponible.`;
  await maj.downloadAndInstall();
  await relaunch();
  return 'Mise à jour installée.';
}

/** Au lancement : silencieux, sans connexion ou sans version publiée on ne dit rien. */
export function verifierAuLancement() {
  void chercherMiseAJour().catch(() => {});
}
