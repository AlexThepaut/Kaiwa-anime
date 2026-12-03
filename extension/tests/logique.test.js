const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../logique.js');

test('répliques à un instant, y compris recouvrantes', () => {
  const lignes = [
    { debut: 1, fin: 3, texte: 'a' },
    { debut: 2, fin: 6, texte: 'b' },
    { debut: 8, fin: 9, texte: 'c' },
  ];
  assert.deepEqual(L.repliquesA(lignes, 0.5), []);
  assert.deepEqual(L.repliquesA(lignes, 2.5).map((l) => l.texte), ['a', 'b']);
  assert.deepEqual(L.repliquesA(lignes, 4).map((l) => l.texte), ['b']);
  assert.deepEqual(L.repliquesA(lignes, 7), []);
  assert.deepEqual(L.repliquesA(lignes, 8).map((l) => l.texte), ['c']);
  assert.deepEqual(L.repliquesA(lignes, 9), []);
  assert.deepEqual(L.repliquesA([], 1), []);
});

test("numéro d'épisode", () => {
  assert.equal(L.extraireNumero(['Shirokuma Cafe Episode 12 - Panda']), 12);
  assert.equal(L.extraireNumero(['S1 E5 : titre']), 5);
  assert.equal(L.extraireNumero(['しろくまカフェ 第7話']), 7);
  assert.equal(L.extraireNumero(['Aucun numéro ici', 'Ep. 3']), 3);
  assert.equal(L.extraireNumero(['Rien', undefined]), null);
});

test('nom de série nettoyé', () => {
  assert.equal(L.nettoyerSerie('Watch Shirokuma Cafe Episode 1 - Crunchyroll'), 'Shirokuma Cafe');
  assert.equal(L.nettoyerSerie('Shirokuma Cafe - Watch on Crunchyroll'), 'Shirokuma Cafe');
  assert.equal(L.nettoyerSerie('Frieren E12 - Le départ'), 'Frieren');
  assert.equal(L.nettoyerSerie('しろくまカフェ 第7話'), 'しろくまカフェ');
  assert.equal(L.nettoyerSerie(undefined), '');
});

test('infos de la page : données structurées d’abord, titres en secours', () => {
  const ld = [{ '@type': 'TVEpisode', episodeNumber: '4', partOfSeries: { name: 'Shirokuma Cafe' } }];
  assert.deepEqual(L.infosDepuis({ jsonld: ld, titres: ['Autre Episode 9'] }), { serie: 'Shirokuma Cafe', episode: 4 });
  assert.deepEqual(L.infosDepuis({ jsonld: [{ '@graph': ld }] }), { serie: 'Shirokuma Cafe', episode: 4 });
  assert.deepEqual(L.infosDepuis({ lienSerie: 'Polar Bear Cafe', titres: ['Watch Polar Bear Cafe Episode 2 - Crunchyroll'] }), { serie: 'Polar Bear Cafe', episode: 2 });
  assert.deepEqual(L.infosDepuis({ titres: ['Watch Polar Bear Cafe Episode 2 - Crunchyroll'] }), { serie: 'Polar Bear Cafe', episode: 2 });
  assert.deepEqual(L.infosDepuis({}), { serie: '', episode: null });
});

test('fichiers rangés : minutage corrigé et japonais seul d’abord', () => {
  const noms = [
    '[Kamigami] Shirokuma Cafe - 01 [CHS, JPN].ass',
    '[Kamigami] Shirokuma Cafe - 01 [JPN].ass',
    '[Fixed Timing - Kamigami] Shirokuma Cafe - 01 [JPN].srt',
    'whisper Shirokuma Cafe - 01.srt',
  ].map((name) => ({ name }));
  assert.deepEqual(L.ranger(noms).map((f) => f.name), [
    '[Fixed Timing - Kamigami] Shirokuma Cafe - 01 [JPN].srt',
    '[Kamigami] Shirokuma Cafe - 01 [JPN].ass',
    'whisper Shirokuma Cafe - 01.srt',
    '[Kamigami] Shirokuma Cafe - 01 [CHS, JPN].ass',
  ]);
});

test("clé d'épisode", () => {
  assert.equal(L.cleEpisode('https://www.crunchyroll.com/fr/watch/GRDQPM1ZY/titre?x=1'), 'GRDQPM1ZY');
  assert.equal(L.cleEpisode('https://exemple.com/video/12'), '/video/12');
  assert.equal(L.cleEpisode('n’importe quoi'), 'n’importe quoi');
});

test("zone de l'image : bords noirs de chaque côté, ou au-dessus et au-dessous", () => {
  // Élément 1440 × 443 à (0, 60), image 16:9 : 787 de large, centrée.
  const z = L.zoneImage({ left: 0, top: 60, width: 1440, height: 443 }, 1920, 1080);
  assert.ok(Math.abs(z.width - 787.55) < 0.1 && z.height === 443);
  assert.ok(Math.abs(z.left - 326.2) < 0.1 && z.top === 60 && Math.abs(z.right - z.left - z.width) < 1e-9);
  // Image plus large que l'élément : bandes en haut et en bas.
  const h = L.zoneImage({ left: 10, top: 0, width: 800, height: 600 }, 1920, 1080);
  assert.deepEqual([h.left, h.width, h.height, h.top], [10, 800, 450, 75]);
  // Dimensions inconnues : l'élément entier.
  assert.deepEqual(L.zoneImage({ left: 1, top: 2, width: 30, height: 40 }, 0, 0), { left: 1, top: 2, width: 30, height: 40, right: 31, bottom: 42 });
});

test('titre français de Crunchyroll nettoyé', () => {
  assert.equal(L.nettoyerSerie('Horimiya Ça, ça ne se dit pas - Regardez sur Crunchyroll'), 'Horimiya Ça, ça ne se dit pas');
});
