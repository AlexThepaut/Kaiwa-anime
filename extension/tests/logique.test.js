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

test('contexte envoyé à l’IA', () => {
  const l = ['a', 'b', 'c', 'd', 'e', 'f'].map((texte, i) => ({ texte, debut: i, fin: i + 1 }));
  const c = L.contexteDe(l, [l[2], l[3]], 'Horimiya', 5);
  assert.deepEqual(c, { serie: 'Horimiya - 05', avant: ['a', 'b'], phrase: 'c\nd', apres: ['e', 'f'] });
  assert.deepEqual(L.contexteDe(l, [l[0]], 'X', null), { serie: 'X', avant: [], phrase: 'a', apres: ['b', 'c'] });
  assert.equal(L.contexteDe(l, [l[5]], 'X', 12).apres.length, 0);
});

test('savoir, nature et sens', () => {
  assert.equal(L.savoirTexte({ etat: 'connu', boite: 4 }), 'Carte connue (boîte 4)');
  assert.equal(L.savoirTexte({ etat: 'inconnu' }), 'Pas dans tes cartes ni tes leçons');
  assert.equal(L.savoirTexte({ etat: 'inconnu', marque: 'ignore' }), 'Ignoré dans l’application');
  assert.equal(L.savoirTexte({ etat: 'outil' }), '');
  assert.equal(L.natureFr('動詞'), 'verbe');
  assert.equal(L.natureFr('autre'), 'autre');
  assert.equal(L.cartable({ nature: '助詞' }), false);
  assert.equal(L.cartable({ nature: '名詞' }), true);
  const fr = { kanji: ['食べる'], kana: ['たべる'], fr: [{ gloss: ['manger', 'se nourrir', 'a', 'b', 'c'] }], en: [{ gloss: ['to eat'] }] };
  assert.deepEqual(L.sensDe(fr), { anglais: false, sens: ['manger, se nourrir, a, b'] });
  assert.deepEqual(L.sensDe({ ...fr, fr: [] }), { anglais: true, sens: ['to eat'] });
});

test('carte pour Kaiwa', () => {
  const entree = { kanji: ['勉強'], kana: ['べんきょう'], fr: [], en: [] };
  const base = { entree, fr: 'étude', phrase: 'p', episode: 'Série - 01', temps: 12.5, jour: '2026-12-03' };
  assert.deepEqual(L.carteDe({ ...base, forme: '勉強', suru: true }), {
    jp: '勉強する', lecture: 'べんきょうする', fr: 'étude', formes: ['勉強'], jour: '2026-12-03', phrase: 'p', episode: 'Série - 01', temps: 12.5,
  });
  // Mot en kana : pas de lecture à part.
  assert.equal(L.carteDe({ ...base, entree: { kanji: [], kana: ['ねえ'], fr: [], en: [] }, forme: 'ねえ', suru: false }).lecture, '');
  assert.match(L.jourLocal(), /^\d{4}-\d{2}-\d{2}$/);
});

test('recalage : interpolation entre les points, constant au-delà', () => {
  assert.equal(L.deltaA([], 100), 0);
  assert.equal(L.deltaA([{ v: 100, delta: 2 }], 5), 2);
  assert.equal(L.deltaA([{ v: 100, delta: 2 }], 900), 2);
  const deux = [{ v: 100, delta: 1 }, { v: 1300, delta: 3 }];
  assert.equal(L.deltaA(deux, 50), 1);
  assert.equal(L.deltaA(deux, 700), 2);
  assert.equal(L.deltaA(deux, 1300), 3);
  assert.equal(L.deltaA(deux, 2000), 3);
  const trois = [...deux, { v: 2500, delta: -1 }];
  assert.equal(L.deltaA(trois, 1900), 1);
  // Le décalage manuel s'ajoute à tout.
  assert.equal(L.tempsSousTitre(deux, 0.5, 700), 700 + 2 + 0.5);
  assert.equal(L.tempsSousTitre([], -1, 10), 9);
});

test('recalage : points triés, un point voisin est remplacé', () => {
  let a = L.ajouterAncre([], { v: 1300, delta: 3 });
  a = L.ajouterAncre(a, { v: 100, delta: 1 });
  assert.deepEqual(a.map((x) => x.v), [100, 1300]);
  a = L.ajouterAncre(a, { v: 150, delta: 1.5 });
  assert.deepEqual(a, [{ v: 150, delta: 1.5 }, { v: 1300, delta: 3 }]);
  a = L.ajouterAncre(a, { v: 700, delta: 9 });
  assert.equal(a.length, 3);
});

test('réplique proche et formats', () => {
  const l = [{ debut: 5 }, { debut: 10 }, { debut: 20 }];
  assert.equal(L.indexProche(l, 0), 0);
  assert.equal(L.indexProche(l, 10), 1);
  assert.equal(L.indexProche(l, 99), 2);
  assert.equal(L.indexProche([], 3), 0);
  assert.equal(L.formaterTemps(75), '1:15');
  assert.equal(L.formaterTemps(3725), '1:02:05');
  assert.equal(L.formaterDelta(-1.84), '−1,8 s');
  assert.equal(L.formaterDelta(0.04), '+0,0 s');
});

test('Prime Video : série, épisode et clé distincte par épisode', () => {
  const a = L.infosPrime({ titre: 'Domestic Girlfriend - Love x Dilemma', info: 'S.1 Ép.1 Tu veux coucher avec moi ?', titreOnglet: 'Prime Video: X', adresse: 'https://www.primevideo.com/region/eu/detail/0LHE?ref_=a#vieux' });
  assert.deepEqual(a, { serie: 'Domestic Girlfriend - Love x Dilemma', episode: 1, url: 'https://www.primevideo.com/region/eu/detail/0LHE?ref_=a#s1e1' });
  const b = L.infosPrime({ titre: '', info: '', titreOnglet: 'Prime Video: Domestic Girlfriend - Love x Dilemma', adresse: 'https://www.primevideo.com/region/eu/detail/0LHE' });
  assert.equal(b.serie, 'Domestic Girlfriend - Love x Dilemma');
  assert.equal(b.episode, null);
  assert.equal(L.infosPrime({ titre: 'A', info: 'Saison 2 Épisode 11', adresse: 'https://p.test/d/1' }).url, 'https://p.test/d/1#s2e11');
  assert.notEqual(L.cleEpisode(a.url), L.cleEpisode('https://www.primevideo.com/region/eu/detail/0LHE#s1e2'));
  assert.equal(L.extraireNumero(['S.1 Ép.4 Titre']), 4);
  assert.equal(L.extraireNumero(['Step 5']), null);
});
