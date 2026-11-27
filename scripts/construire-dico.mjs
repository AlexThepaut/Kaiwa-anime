// Convertit JMdict (format jmdict-simplified, français + anglais) en une base SQLite embarquée dans l'app.
// Entrées attendues dans data/ : jmdict-fre-*.json et jmdict-eng-*.json
import { readFileSync, readdirSync, rmSync, mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const lire = (langue) => {
  const nom = readdirSync('data').filter((f) => f.startsWith(`jmdict-${langue}-`) && f.endsWith('.json')).sort().pop();
  if (!nom) throw new Error(`data/jmdict-${langue}-*.json introuvable (voir README)`);
  return JSON.parse(readFileSync(`data/${nom}`, 'utf8')).words;
};
const sens = (w) => w.sense
  .map((s) => ({ pos: s.partOfSpeech, misc: s.misc, gloss: s.gloss.map((g) => g.text) }))
  .filter((s) => s.gloss.length);

const fr = new Map(lire('fre').map((w) => [w.id, sens(w)]));
mkdirSync('src-tauri/ressources', { recursive: true });
const sortie = 'src-tauri/ressources/jmdict.sqlite';
rmSync(sortie, { force: true });
const db = new DatabaseSync(sortie);
db.exec(`
  create table entrees (id integer primary key, donnees text not null);
  create table formes (forme text not null, entree integer not null, commun integer not null);
  begin;
`);
const insE = db.prepare('insert into entrees values (?, ?)');
const insF = db.prepare('insert into formes values (?, ?, ?)');
const eng = lire('eng');
for (const w of eng) {
  const id = Number(w.id);
  insE.run(id, JSON.stringify({
    kanji: w.kanji.map((k) => k.text),
    kana: w.kana.map((k) => k.text),
    en: sens(w),
    fr: fr.get(w.id) ?? [],
  }));
  const vues = new Set();
  for (const f of [...w.kanji, ...w.kana]) {
    if (vues.has(f.text)) continue;
    vues.add(f.text);
    insF.run(f.text, id, f.common ? 1 : 0);
  }
}
db.exec('commit; create index formes_forme on formes (forme);');
db.close();
console.log(`${eng.length} entrées, dont ${[...fr.values()].filter((s) => s.length).length} avec un sens français -> ${sortie}`);
