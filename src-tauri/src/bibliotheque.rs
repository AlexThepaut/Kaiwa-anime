//! Séries et épisodes trouvés dans un dossier choisi par l'utilisateur.

use crate::sous_titres::{est_sous_titres, numero_episode, EXTENSIONS};
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub const VIDEOS: [&str; 5] = ["mp4", "m4v", "mov", "webm", "mkv"];

#[derive(Debug, Serialize)]
pub struct Episode {
    pub numero: Option<u32>,
    pub titre: String,
    pub video: Option<PathBuf>,
    pub sous_titres: bool,
}

#[derive(Debug, Serialize)]
pub struct Serie {
    pub nom: String,
    pub episodes: Vec<Episode>,
}

pub fn est_video(p: &Path) -> bool {
    p.extension().is_some_and(|x| VIDEOS.iter().any(|v| x.eq_ignore_ascii_case(v)))
}

fn enfants(dossier: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dossier)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| !p.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.')))
        .collect();
    v.sort();
    v
}

fn fichiers(dossier: &Path, profondeur: u8, trouves: &mut Vec<PathBuf>) {
    for p in enfants(dossier) {
        if p.is_dir() {
            if profondeur > 0 {
                fichiers(&p, profondeur - 1, trouves);
            }
        } else if est_video(&p) || est_sous_titres(&p) {
            trouves.push(p);
        }
    }
}

fn serie(dossier: &Path) -> Option<Serie> {
    let mut tous = Vec::new();
    fichiers(dossier, 3, &mut tous);
    let mut numerotes: BTreeMap<u32, Episode> = BTreeMap::new();
    let mut autres = Vec::new();
    for p in tous {
        let nom = p.file_name()?.to_string_lossy().to_string();
        let video = est_video(&p);
        match numero_episode(&nom) {
            Some(n) => {
                let e = numerotes.entry(n).or_insert_with(|| Episode {
                    numero: Some(n),
                    titre: format!("Épisode {n}"),
                    video: None,
                    sous_titres: false,
                });
                if video {
                    e.video.get_or_insert(p);
                } else {
                    e.sous_titres = true;
                }
            }
            None if video => {
                let genere = crate::taches::sous_titres_generes(&p).is_some_and(|s| s.is_file());
                let sous_titres = genere || EXTENSIONS.iter().any(|e| p.with_extension(e).is_file());
                autres.push(Episode { numero: None, titre: p.file_stem()?.to_string_lossy().to_string(), video: Some(p), sous_titres });
            }
            None => {}
        }
    }
    let mut episodes: Vec<Episode> = numerotes.into_values().collect();
    episodes.extend(autres);
    (!episodes.is_empty()).then(|| Serie { nom: dossier.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(), episodes })
}

/// Un dossier qui contient directement des vidéos (ou « sous-titres/ ») est une série ;
/// sinon chacun de ses sous-dossiers en est une.
pub fn lister(dossier: &Path) -> Vec<Serie> {
    let directs = enfants(dossier);
    let est_serie = directs.iter().any(|p| est_video(p) || est_sous_titres(p) || (p.is_dir() && p.ends_with("sous-titres")));
    if est_serie {
        serie(dossier).into_iter().collect()
    } else {
        directs.iter().filter(|p| p.is_dir()).filter_map(|p| serie(p)).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn episodes_avec_et_sans_video() {
        let racine = std::env::temp_dir().join(format!("kaiwa-anime-test-{}", std::process::id()));
        let st = racine.join("Ma Série/sous-titres/a");
        std::fs::create_dir_all(&st).unwrap();
        for f in ["Ma Série/Ma Série - 01.mp4", "Ma Série/sous-titres/a/Ma Série - 01.srt", "Ma Série/sous-titres/a/Ma Série - 02.srt"] {
            std::fs::write(racine.join(f), "").unwrap();
        }
        for dossier in [racine.clone(), racine.join("Ma Série")] {
            let s = lister(&dossier);
            assert_eq!(s.len(), 1, "{s:?}");
            assert_eq!(s[0].nom, "Ma Série");
            assert_eq!(s[0].episodes.len(), 2);
            assert!(s[0].episodes[0].video.is_some() && s[0].episodes[0].sous_titres);
            assert!(s[0].episodes[1].video.is_none() && s[0].episodes[1].sous_titres);
        }
        std::fs::remove_dir_all(racine).unwrap();
    }
}
