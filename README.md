# Kaiwa Anime

Lecteur d'immersion japonaise (usage personnel) : vidéo locale, sous-titres japonais, clic sur un mot pour voir sa
lecture et son sens, et analyse la grammaire d'une réplique. Application de bureau Tauri (Rust + TypeScript).

## Connaissances, furigana et bilan

Une fois le compte relié (accueil → « Paramètres »), l'app **lit** dans Kaiwa les cartes, les mots des leçons
commencées et les kanji validés, au lancement et sur « Actualiser ». La copie locale
(`connaissances.json`) sert hors ligne et disparaît à la déconnexion.

| Couleur | Sens |
|---|---|
| blanc | carte à partir de la boîte 4 (réglable) — aussi les mots non classés : noms propres, nombres, hésitations |
| jaune | carte pas encore à ce niveau |
| bleu | dans une leçon commencée, sans carte |
| rouge | ni carte ni leçon |
| gris | particule ou auxiliaire |

**Furigana** : sur les kanji pas encore validés (règle de Kaiwa : testé dans la banque, 3 réussites sur 2 jours), sur
tous, ou aucun. Les lectures viennent d'IPADIC et peuvent se tromper (私, 何…).

**Je connais / Ignorer** (fiche d'un mot sans carte, touches K et I) : « Je connais » le compte comme connu, « Ignorer »
ne le colore plus (noms de personnages…). Ces choix restent dans l'app (`marques.json`) ; une carte créée ensuite dans
Kaiwa l'emporte. « Annuler » est dans la même fiche.

**Expressions** : les formes de plusieurs mots présentes dans tes cartes ou tes leçons (どうですか, 何時に…) sont
réunies en un seul mot, avec leur sens noté dans Kaiwa. La page d'une série indique la part du vocabulaire de chaque
épisode déjà connue ou rencontrée.

**＋ flashcard** (dans la fiche d'un mot) : c'est la seule écriture dans Kaiwa. Si le mot n'a pas de carte, elle est
créée (boîte 1, à réviser le jour même, `source: video`) avec la réplique, l'épisode et la position. S'il en a une, même
écrite autrement, seule la phrase est ajoutée à ses exemples : boîte, dates et sens ne changent pas. Hors ligne, l'envoi
attend dans `envois.json` et repart au lancement suivant ou avec « Actualiser ». Kaiwa conserve la phrase mais ne
l'affiche pas encore pendant les révisions.

**Vocabulaire** (au survol d'un épisode) : part des mots connus et liste des autres, les plus fréquents d'abord.

Limites : une expression n'est reconnue que sous la forme exacte notée dans Kaiwa ; un mot de grammaire absent du vocabulaire des leçons (それ, どう…) apparaît en rouge.

## Lancer

Prérequis : Node 24+, Rust (`rustup`).

```bash
npm install
npm run dico   # une fois : construit src-tauri/ressources/jmdict.sqlite depuis data/
npm run app
```

`data/` doit contenir `jmdict-fre-*.json` et `jmdict-eng-*.json`, tirés des
[versions de jmdict-simplified](https://github.com/scriptin/jmdict-simplified/releases).

Application installable : `npm run tauri build`.

## Utilisation

**Accueil** : « Ajouter un dossier » (celui d'une série, ou celui qui les contient). L'épisode en cours est à la une,
chaque série forme une rangée ; « Vocabulaire » apparaît au survol d'un épisode. Le titre d'une série (ou « Tous les
épisodes ») ouvre sa page, avec la liste des épisodes par tranches de dix (Échap pour revenir). Les
vignettes sont tirées des vidéos à mesure qu'elles deviennent visibles. « Ouvrir une vidéo » ouvre un fichier isolé. On
peut aussi glisser-déposer, ou passer un chemin au lancement. Un dossier se retire dans « Paramètres ».

**Lecteur** : clic sur un mot pour sa fiche ; clic sur l'image pour la fermer et reprendre. Les commandes s'effacent
pendant la lecture. Les `.srt` du même épisode sont cherchés dans le dossier de la vidéo et ses sous-dossiers.

| Touche | Action |
|---|---|
| espace | lecture / pause |
| ← → | réplique précédente / suivante |
| R | réécouter la réplique |
| B | répéter la réplique en boucle, avec un silence de même durée pour la redire |
| S | vitesse : 1×, 0,9×, 0,75×, 0,6× |
| A, puis Entrée | ajouter la flashcard du mot dont la fiche est ouverte (Échap pour la fermer) |
| G | analyser la phrase |
| T | liste des répliques |
| P | pause après chaque réplique |
| M, puis V | masquer les sous-titres, voir celui en cours |
| F | plein écran |
| Échap | fermer ce qui est ouvert |

**Analyse de phrase** : règles locales (`src-tauri/src/grammaire.rs`) : rôle des particules, formes verbales et
tournures courantes, avec le sens JMdict. Elle ne traduit pas la phrase et n'explique que ce qui est listé.

## Explication par l'IA (via Kaiwa)

Dans l'analyse d'une phrase, « Expliquer avec l'IA » donne une traduction et une explication. La demande passe par la
fonction Edge `sample` de Kaiwa : la clé de l'API Claude reste côté serveur et le plafond mensuel du compte
s'applique. Niveau `default` (Sonnet), environ 0,01 $ par explication (estimation). La réplique, ses voisines et le nom
de l'épisode sont envoyés ; rien d'autre.

Première fois sur un ordinateur :
1. « Choisir le fichier .env.local » de Kaiwa (seules l'adresse et la clé publique sont lues), ou saisir ces deux valeurs.
2. Saisir son e-mail et demander l'e-mail de connexion (aucun compte n'est créé).
3. Dans l'e-mail, **copier le lien sans l'ouvrir** et le coller dans l'app (ou le code, si l'e-mail en contient un).

La configuration, la session et le cache des explications sont dans le dossier de configuration de l'app
(macOS : `~/Library/Application Support/dev.kaiwa.anime/`). La session y est dans un fichier lisible par le seul
utilisateur, pas dans le trousseau. Une explication déjà obtenue reste disponible hors ligne.

## Fichiers

- `media/<série>/` : vidéos ; `media/<série>/sous-titres/<source>/` : sous-titres. Ignoré par Git.
- Pour Shirokuma Cafe, les sous-titres `kamigami-fixed` sont calés sur la version BD ; ceux de `tv` ne le sont pas.

## Limites de cette version

Vidéos MP4/MOV/WebM, sous-titres `.srt`. Pas encore : `.ass`/`.vtt`, MKV, capture d'image ou de son sur les cartes.

Logo : `swift scripts/logo.swift` puis `npx tauri icon assets/logo.png` (macOS).

JMdict est la propriété de l'Electronic Dictionary Research and Development Group (licence CC BY-SA 4.0).
