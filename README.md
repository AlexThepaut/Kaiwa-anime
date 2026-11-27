# Kaiwa Anime

Lecteur d'immersion japonaise (usage personnel) : vidéo locale, sous-titres japonais, clic sur un mot pour voir sa
lecture et son sens, et analyse la grammaire d'une réplique. Application de bureau Tauri (Rust + TypeScript).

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

**Accueil** : « Ajouter un dossier » (celui d'une série, ou celui qui les contient) liste les épisodes et propose de
reprendre. « Ouvrir une vidéo » ouvre un fichier isolé. On peut aussi glisser-déposer, ou passer un chemin au lancement.

**Lecteur** : clic sur un mot pour sa fiche ; clic sur l'image pour la fermer et reprendre. Les commandes s'effacent
pendant la lecture. Les `.srt` du même épisode sont cherchés dans le dossier de la vidéo et ses sous-dossiers.

| Touche | Action |
|---|---|
| espace | lecture / pause |
| ← → | réplique précédente / suivante |
| R | réécouter la réplique |
| G | analyser la phrase |
| T | liste des répliques |
| P | pause après chaque réplique |
| M, puis V | masquer les sous-titres, voir celui en cours |
| F | plein écran |
| Échap | fermer ce qui est ouvert |

**Analyse de phrase** : règles locales (`src-tauri/src/grammaire.rs`) : rôle des particules, formes verbales et
tournures courantes, avec le sens JMdict. Elle ne traduit pas la phrase et n'explique que ce qui est listé.

## Fichiers

- `media/<série>/` : vidéos ; `media/<série>/sous-titres/<source>/` : sous-titres. Ignoré par Git.
- Pour Shirokuma Cafe, les sous-titres `kamigami-fixed` sont calés sur la version BD ; ceux de `tv` ne le sont pas.

## Limites de cette version

Vidéos MP4/MOV/WebM, sous-titres `.srt`. Pas encore : lien avec Kaiwa, `.ass`/`.vtt`, MKV, traduction et explication par IA.

Logo : `swift scripts/logo.swift` puis `npx tauri icon assets/logo.png` (macOS).

JMdict est la propriété de l'Electronic Dictionary Research and Development Group (licence CC BY-SA 4.0).
