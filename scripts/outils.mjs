// Prépare les outils embarqués dans l'app (src-tauri/binaries/, hors Git) :
// ffmpeg, binaire statique vérifié par son empreinte, et whisper-cli, compilé depuis une version figée.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

const FFMPEG = {
  version: 'b6.1.1',
  'aarch64-apple-darwin': ['ffmpeg-darwin-arm64.gz', '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa'],
  'x86_64-pc-windows-msvc': ['ffmpeg-win32-x64.gz', '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77'],
};
const WHISPER = 'v1.9.6';

const triplet = execFileSync('rustc', ['-vV']).toString().match(/host: (\S+)/)[1];
const windows = triplet.includes('windows');
const exe = windows ? '.exe' : '';
const dossier = resolve('src-tauri/binaries');
mkdirSync(dossier, { recursive: true });
const cible = (nom) => join(dossier, `${nom}-${triplet}${exe}`);
const lancer = (commande, args) => execFileSync(commande, args, { stdio: 'inherit' });

async function ffmpeg() {
  const sortie = cible('ffmpeg');
  if (existsSync(sortie)) return console.log('ffmpeg déjà là');
  const source = FFMPEG[triplet];
  if (!source) throw new Error(`Pas de ffmpeg prévu pour ${triplet}`);
  const [fichier, empreinte] = source;
  const reponse = await fetch(`https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG.version}/${fichier}`);
  if (!reponse.ok) throw new Error(`Téléchargement de ffmpeg impossible (${reponse.status})`);
  const archive = Buffer.from(await reponse.arrayBuffer());
  const calculee = createHash('sha256').update(archive).digest('hex');
  if (calculee !== empreinte) throw new Error(`Empreinte de ffmpeg inattendue : ${calculee}`);
  writeFileSync(sortie, gunzipSync(archive));
  chmodSync(sortie, 0o755);
  console.log(`ffmpeg ${FFMPEG.version} -> ${sortie}`);
}

function whisper() {
  const sortie = cible('whisper-cli');
  if (existsSync(sortie)) return console.log('whisper-cli déjà là');
  const sources = join(dossier, 'sources', 'whisper.cpp');
  rmSync(sources, { recursive: true, force: true });
  lancer('git', ['clone', '--quiet', '--depth', '1', '--branch', WHISPER, 'https://github.com/ggml-org/whisper.cpp.git', sources]);
  const construction = join(sources, 'build');
  lancer('cmake', ['-S', sources, '-B', construction, '-DCMAKE_BUILD_TYPE=Release', '-DBUILD_SHARED_LIBS=OFF',
    '-DWHISPER_BUILD_TESTS=OFF', '-DWHISPER_BUILD_SERVER=OFF',
    // Le programme doit tourner sur un autre processeur que celui qui le compile, sans DLL à installer.
    '-DGGML_NATIVE=OFF', '-DGGML_OPENMP=OFF',
    ...(windows ? ['-DCMAKE_POLICY_DEFAULT_CMP0091=NEW', '-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded'] : [])]);
  lancer('cmake', ['--build', construction, '--config', 'Release', '--target', 'whisper-cli', '--parallel']);
  const produit = [join(construction, 'bin', 'Release', `whisper-cli${exe}`), join(construction, 'bin', `whisper-cli${exe}`)].find(existsSync);
  if (!produit) throw new Error('whisper-cli introuvable après compilation');
  copyFileSync(produit, sortie);
  chmodSync(sortie, 0o755);
  rmSync(join(dossier, 'sources'), { recursive: true, force: true });
  console.log(`whisper.cpp ${WHISPER} -> ${sortie}`);
}

await ffmpeg();
whisper();
