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
npm run outils # une fois : ffmpeg et whisper-cli dans src-tauri/binaries/ (demande git et cmake)
npm run app
```

`data/` doit contenir `jmdict-fre-*.json` et `jmdict-eng-*.json`, tirés des
[versions de jmdict-simplified](https://github.com/scriptin/jmdict-simplified/releases).

Application installable : `npm run tauri build`.

## Builds Windows et macOS

GitHub Actions construit l'app (`.github/workflows/build.yml`) à chaque envoi sur `main`, ou à la demande avec « Run
workflow » : onglet « Actions », dernier passage « Build », puis en bas de page :

- `kaiwa-anime-windows` : l'installateur Windows ;
- `kaiwa-anime-windows-portable` : à décompresser puis lancer avec « Kaiwa Anime.exe », en gardant les autres fichiers à
  côté ;
- `kaiwa-anime-mac` : le `.dmg` pour les Mac Apple Silicon.

Aucun n'est signé par un compte développeur. Sous Windows, SmartScreen demande « Informations complémentaires » puis
« Exécuter quand même » ; WebView2 doit être présent (Windows 11, ou Windows 10 à jour). Sous macOS, autoriser l'app
après le premier refus dans « Réglages Système → Confidentialité et sécurité » (« Ouvrir quand même »).

Sur un autre ordinateur : copier vidéos et sous-titres, fournir le modèle Whisper et se reconnecter à Kaiwa. Reprises,
réglages, mots marqués et envois en attente restent propres à chaque ordinateur.

### Mises à jour automatiques

L'application cherche une nouvelle version à chaque lancement (et dans Paramètres → Mise à jour), propose de
l'installer, puis redémarre. Les versions sont des *releases* GitHub signées : le fichier `latest.json` de la dernière
release dit où télécharger, et l'application refuse tout paquet qui n'est pas signé avec notre clé (la clé publique est
dans `src-tauri/tauri.conf.json`). Le dépôt doit donc être public.

Publier une version :

1. une fois : générer la clé (`npx tauri signer generate -w ~/.tauri/kaiwa-anime.key`), mettre le **contenu** du fichier
   dans le secret de dépôt `TAURI_SIGNING_PRIVATE_KEY` (Settings → Secrets and variables → Actions) et la clé publique
   dans `tauri.conf.json` ; sans la clé privée, plus aucune mise à jour n'est possible : la sauvegarder ;
2. changer le numéro dans `package.json`, `src-tauri/Cargo.toml` et `src-tauri/tauri.conf.json` ;
3. `git tag v0.2.0 && git push origin v0.2.0` : le workflow « Release » compile Windows et macOS et publie la release.

La première installation d'une version contenant ce mécanisme se fait à la main ; les suivantes sont automatiques.
Sur Mac, l'app n'a pas de signature de développeur Apple : la mise à jour automatique reste à essayer.

## Utilisation

**Accueil** : « Ajouter un dossier » (celui d'une série, ou celui qui les contient). L'épisode en cours est à la une,
chaque série forme une rangée ; un anime rangé en « Saison 1 », « Saison 2 »… reste une seule série, avec un choix de saison (les autres sous-dossiers à vidéos, comme « OVA », s'y ajoutent) ; « Vocabulaire » apparaît au survol d'un épisode. Le titre d'une série (ou « Tous les
épisodes ») ouvre sa page, avec la liste des épisodes par tranches de dix (Échap pour revenir). Les
vignettes sont tirées des vidéos à mesure qu'elles deviennent visibles. « Ouvrir une vidéo » ouvre un fichier isolé. On
peut aussi glisser-déposer, ou passer un chemin au lancement. Un dossier se retire dans « Paramètres ».

**Panneau** : on glisse son bord pour le redimensionner (double-clic pour revenir). L'icône en haut du panneau le place
à droite (défaut), à gauche, en haut, en bas, ou dans une **fenêtre séparée** (analyse et répliques ; les réglages
restent à côté de la vidéo). « Rattacher » ou la fermeture de la fenêtre reviennent au lecteur.

**Lecteur** : une seule barre en bas (survol d'une icône : son nom et sa touche). Analyse, répliques et réglages
partagent un panneau à droite, à onglets ; il reste ouvert jusqu'à « × », Échap ou un second clic sur son icône. L'analyse
suit la réplique à l'écran, en lecture comme en pause ; demander une traduction à l'IA met la vidéo en pause. Clic sur un mot pour sa fiche ; clic sur l'image pour la fermer et
reprendre. Les commandes s'effacent pendant la lecture. Les sous-titres (`.srt`, `.vtt`, `.ass`, `.ssa`) du même épisode sont cherchés dans le dossier de la vidéo et ses sous-dossiers.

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

## Diagnostic des dossiers

« Paramètres » → « Vérifier les dossiers » examine chaque dossier ajouté, sans rien modifier : formats non pris en
charge, fichiers rangés trop profondément, numéros en double ou manquants, vidéos sans sous-titres, sous-titres non
rattachés (numéro non reconnu, autre saison, illisibles) et vidéos qui seront converties. « Copier le rapport » en donne
la version texte complète.

## MKV et transcription

ffmpeg et whisper.cpp sont **embarqués** dans l'app (rien à installer) ; tout se fait sur l'ordinateur.

- **Codecs** : si cette machine ne décode pas l'image (HEVC sous Windows sans prise en charge, H.264 10 bits), la vidéo
  est convertie comme un MKV, ce qui peut prendre plusieurs minutes par épisode. Les vignettes passent alors par ffmpeg.
- **MKV** : converti en MP4 à la première ouverture (ou d'avance avec « Préparer » sur la page de la série). La vidéo
  H.264 8 bits est recopiée, ce qui est rapide ; le reste (10 bits…) est réencodé, bien plus long. Les sous-titres
  textuels japonais du MKV sont extraits ; les sous-titres en images ne sont pas lus. Les MP4 convertis restent dans le
  cache de l'app (de l'ordre de la taille des vidéos) : supprimer ce dossier libère la place.
- **Transcription** : pour un épisode sans sous-titres (« Préparer », « Générer les sous-titres », ou dans les réglages du
  lecteur). Résultat dans `sous-titres/whisper/` à côté de la vidéo ; tout sous-titre fait à la main reste prioritaire.
  La transcription contient des erreurs, surtout sur les voix qui se chevauchent, les noms et les chansons.
- **Modèle**, fourni à part : `ggml-large-v3-turbo-q5_0.bin` (547 Mo) du dépôt Hugging Face `ggerganov/whisper.cpp`, à
  choisir dans « Paramètres » ou à déposer dans `modeles/` (dossier de configuration de l'app, ou à côté du programme).

ffmpeg vient des binaires `eugeneware/ffmpeg-static` (licence GPL) : à revoir avant toute distribution.

## Expliquer tout l'épisode

« Expliquer (IA) » sur la page d'une série, ou « Expliquer tout l'épisode (IA) » dans les réglages du lecteur, demande à
l'IA de Kaiwa (fonction `sample`) d'expliquer **toutes les répliques** par petits lots. Les réponses vont dans le
cache de l'onglet Analyse, qui les affiche ensuite sans rien redemander ; les répliques déjà expliquées ne sont jamais
redemandées. **Cela consomme ton plafond mensuel d'IA** : la fenêtre de confirmation montre la dépense du mois et le
plafond, demande **quels sous-titres expliquer** (par défaut ceux choisis dans le lecteur, repérés par ★ ; les réponses ne servent que pour un texte identique), propose un niveau « Rapide » ou « Précis », et un **essai sur 10 répliques** qui mesure le coût réel (relevé
dans la consommation que Kaiwa enregistre) avant de tout lancer. Une réponse n'existe en cache que pour les répliques
isolées : celles qui se recouvrent dans le temps sont réexpliquées à l'ouverture.

## Grammaire des leçons

Quand une réplique emploie un point de grammaire d'une leçon commencée, une pastille discrète le nomme au-dessus du
sous-titre (clic : analyse). L'analyse liste les points reconnus, avec l'unité et son objectif, y compris ceux « à
venir ». Les formes omniprésentes (ます, forme en て, あります…) ne sont pas signalées sous la vidéo. Désactivable dans les
réglages. Les motifs sont écrits dans `src-tauri/src/lecons.rs` (unités L2 à L12) : ils peuvent se tromper, et une leçon
ajoutée dans Kaiwa n'est pas reconnue sans règle.

## Explication par l'IA (via Kaiwa)

Dans l'onglet Analyse, « Traduire et expliquer avec l'IA » affiche la traduction sous la phrase japonaise, chaque
groupe français de la même couleur que le mot qu'il traduit ; survoler l'un éclaire l'autre et montre le détail du mot.
Suivent quelques points expliqués et une remarque sur le ton. La correspondance vient de l'IA : elle peut être
approximative. La demande passe par la fonction Edge `sample` de Kaiwa : la clé de l'API Claude reste côté serveur et le
plafond mensuel du compte s'applique. Niveau `default` (Sonnet), de l'ordre de 0,01 $ par réplique (estimation). La
réplique, ses voisines et le nom de l'épisode sont envoyés ; rien d'autre.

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

Vidéos MP4/MOV/WebM/MKV. Sous-titres en UTF-8 ou UTF-16 ; dans un `.ass`, seul le dialogue japonais est gardé (panneaux, génériques et
karaoké écartés, d'après les noms de styles et les codes : un fichier inhabituel peut tromper ce tri). Pas encore :
capture d'image ou de son sur les cartes.

Logo : `swift scripts/logo.swift` puis `npx tauri icon assets/logo.png` (macOS).

JMdict est la propriété de l'Electronic Dictionary Research and Development Group (licence CC BY-SA 4.0).

## Extension Chrome (en préparation)

L'application ouvre un petit serveur local, `127.0.0.1` seulement (port 47653, ou le suivant s'il est pris), qui sert de
moteur à l'extension : analyse, dictionnaire, explications IA et cartes Kaiwa. Il exige un **jeton d'appairage**
(Paramètres → Extension Chrome) et refuse toute requête dont l'origine n'est pas une extension Chrome : une page web
ne peut pas s'en servir. Routes (POST JSON sous `/api/`, jeton en `Authorization: Bearer …`) : `etat`, `analyser`,
`chercher`, `expliquer`, `connaissances`, `ajouter_carte` ; `GET /api/ping` sert à détecter l'application.

Sous-titres japonais : l'application interroge Jimaku (jimaku.cc) avec **ta** clé d'API, à coller dans Paramètres →
Sous-titres Jimaku (elle reste dans un fichier à droits restreints). Routes pour l'extension : `jimaku_chercher`
(`requete`), `jimaku_fichiers` (`id`, `episode`) et `jimaku_charger` (`url`, `nom`, `seuil`), qui télécharge un
fichier .srt/.ass/.ssa/.vtt de Jimaku dans le cache de l'application et rend les répliques analysées.

### Installer l'extension (essai)

Dossier `extension/`. Dans Chrome : `chrome://extensions` → activer le **mode développeur** → **Charger l'extension non
empaquetée** → choisir le dossier `extension`. Ouvrir ses **options**, y coller le jeton (Paramètres de l'application →
Extension Chrome), puis sur un épisode Crunchyroll cliquer sur le bouton « 字 » en haut à droite de la vidéo : le
panneau cherche la série sur Jimaku, propose les fichiers de l'épisode et affiche celui qu'on choisit, avec un
décalage réglable. Le choix est retenu par épisode. Crunchyroll incruste ses sous-titres dans l'image : la case
« Masquer les sous-titres incrustés du site » pose une bande noire réglable en bas de l'image (elle s'efface
quelques secondes quand la souris bouge, pour laisser voir les commandes du lecteur). Un clic sur un mot du sous-titre (la vidéo se met en pause) ouvre sa fiche : sens du dictionnaire, ce que Kaiwa en
sait, « ＋ flashcard » (jamais d'écrasement d'une carte existante, comme dans l'application) et la traduction avec
explication de la phrase par l'IA (celle déjà en cache s'affiche seule ; sinon elle consomme ton plafond mensuel, sur
clic). Recalage : si le fichier dérive (coupures pub, version différente), mettre en pause au moment où une réplique
est prononcée, choisir cette réplique avec ◀ ▶ et cliquer « Elle est dite maintenant » ; refaire vers la fin de
l'épisode (au moins 2 min d'écart) et le décalage est interpolé entre les points. Les points sont retenus par épisode.
**Prime Video** (`primevideo.com`) est pris en charge de la même façon : le titre et l'épisode viennent du lecteur
(`S.1 Ép.3` → saison 1, épisode 3 ; si les commandes sont cachées, le titre de l'onglet sert de repli et on peut
corriger dans le panneau), et le changement d'épisode est suivi sans recharger. Ses sous-titres étant du texte, la case
« Masquer les sous-titres du site » les cache sans bande noire. Le numéro d'épisode est celui de la saison : pour une
saison 2, choisir la bonne entrée Jimaku dans la liste. Pas encore testé sur un vrai compte hors du banc d'essai.
Tests des fonctions pures : `node --test extension/tests`.
