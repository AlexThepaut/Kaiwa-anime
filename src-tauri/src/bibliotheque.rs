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
pub struct Saison {
    /// Vide pour une série qui n'a pas de dossiers de saison.
    pub nom: String,
    pub episodes: Vec<Episode>,
}

#[derive(Debug, Serialize)]
pub struct Serie {
    pub nom: String,
    pub saisons: Vec<Saison>,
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

fn nom_de(p: &Path) -> String {
    p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
}

/// « Saison 1 », « Season 02 », « S3 ».
fn est_saison(p: &Path) -> bool {
    let nom = nom_de(p).to_lowercase();
    let reste = ["saison", "season", "s"].iter().find_map(|prefixe| nom.strip_prefix(prefixe)).map(|r| r.trim_start_matches([' ', '_', '-']));
    p.is_dir() && reste.is_some_and(|r| (1..=2).contains(&r.len()) && r.chars().all(|c| c.is_ascii_digit()))
}

/// Génériques sans crédits et menus de disque : pas des épisodes, et leurs numéros prêteraient à confusion.
fn est_bonus(p: &Path) -> bool {
    let nom = nom_de(p);
    let mut dedans = 0;
    let hors: String = nom
        .chars()
        .filter(|c| match c {
            '[' | '(' => { dedans += 1; false }
            ']' | ')' => { dedans -= 1; false }
            _ => dedans == 0,
        })
        .collect();
    hors.to_lowercase().split(|c: char| !c.is_alphanumeric()).any(|m| matches!(m.trim_end_matches(|c: char| c.is_ascii_digit()), "ncop" | "nced" | "menu"))
}

/// Épisodes d'un dossier, en descendant d'au plus `profondeur` sous-dossiers.
fn episodes(dossier: &Path, profondeur: u8) -> Vec<Episode> {
    let mut tous = Vec::new();
    fichiers(dossier, profondeur, &mut tous);
    let mut numerotes: BTreeMap<u32, Episode> = BTreeMap::new();
    let mut autres = Vec::new();
    for p in tous.into_iter().filter(|p| !est_bonus(p)) {
        let nom = nom_de(&p);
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
                let titre = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
                autres.push(Episode { numero: None, titre, video: Some(p), sous_titres });
            }
            None => {}
        }
    }
    let mut tout: Vec<Episode> = numerotes.into_values().collect();
    tout.extend(autres);
    tout
}

fn numero_saison(p: &Path) -> u32 {
    nom_de(p).chars().filter(char::is_ascii_digit).collect::<String>().parse().unwrap_or(u32::MAX)
}

/// La série d'un dossier. Des sous-dossiers « Saison N » deviennent ses saisons ; les autres sous-dossiers qui ont des
/// vidéos (OVA, films…) et les vidéos posées à côté s'y ajoutent.
fn serie(dossier: &Path) -> Option<Serie> {
    let contenu = enfants(dossier);
    let a_video = |e: &[Episode]| e.iter().any(|x| x.video.is_some());
    let mut numerotees: Vec<&PathBuf> = contenu.iter().filter(|p| est_saison(p)).collect();
    let saisons = if numerotees.is_empty() {
        vec![Saison { nom: String::new(), episodes: episodes(dossier, 3) }]
    } else {
        numerotees.sort_by_key(|p| numero_saison(p));
        let mut saisons: Vec<Saison> = numerotees.iter().map(|p| Saison { nom: nom_de(p), episodes: episodes(p, 3) }).collect();
        saisons.extend(
            contenu
                .iter()
                .filter(|p| p.is_dir() && !est_saison(p))
                .map(|p| Saison { nom: nom_de(p), episodes: episodes(p, 3) })
                .filter(|s| a_video(&s.episodes)),
        );
        let a_cote = episodes(dossier, 0);
        if a_video(&a_cote) {
            saisons.push(Saison { nom: "Autres".into(), episodes: a_cote });
        }
        saisons
    };
    let saisons: Vec<Saison> = saisons.into_iter().filter(|s| !s.episodes.is_empty()).collect();
    (!saisons.is_empty()).then(|| Serie { nom: nom_de(dossier), saisons })
}

/// Un dossier qui contient directement des vidéos (ou « sous-titres/ ») est une série ;
/// sinon chacun de ses sous-dossiers en est une.
pub fn lister(dossier: &Path) -> Vec<Serie> {
    let directs = enfants(dossier);
    let est_serie = directs.iter().any(|p| est_saison(p) || est_video(p) || est_sous_titres(p) || (p.is_dir() && p.ends_with("sous-titres")));
    if est_serie {
        serie(dossier).into_iter().collect()
    } else {
        directs.iter().filter(|p| p.is_dir()).filter_map(|p| serie(p)).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Ce qu'un vrai dossier donne : KAIWA_DOSSIER=… cargo test dossier_reel -- --ignored --nocapture
    #[test]
    #[ignore]
    fn dossier_reel() {
        for s in lister(Path::new(&std::env::var("KAIWA_DOSSIER").expect("KAIWA_DOSSIER"))) {
            println!("SÉRIE « {} »", s.nom);
            for saison in &s.saisons {
                let videos = saison.episodes.iter().filter(|e| e.video.is_some()).count();
                let avec = saison.episodes.iter().filter(|e| e.sous_titres).count();
                println!("   saison « {} » : {} épisodes, {videos} vidéos, {avec} avec sous-titres", saison.nom, saison.episodes.len());
            }
        }
    }

    #[test]
    fn une_serie_avec_ses_saisons_sans_les_bonus() {
        let racine = std::env::temp_dir().join(format!("kaiwa-anime-saisons-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&racine);
        for f in [
            "Anime/Horimiya/Saison 10/Horimiya - 01.mp4",
            "Anime/Horimiya/Saison 2/Horimiya - 01.mp4",
            "Anime/Horimiya/Saison 2/Horimiya - NCED 02.mp4",
            "Anime/Horimiya/OVA/Horimiya OVA.mp4",
            "Anime/Horimiya/Scans/couverture.jpg",
            "Anime/Autre/Autre - 01.mkv",
            "Anime/Autre/Autre - Menu.mkv",
        ] {
            std::fs::create_dir_all(racine.join(f).parent().unwrap()).unwrap();
            std::fs::write(racine.join(f), "").unwrap();
        }
        let resume = |d: &str| {
            lister(&racine.join(d))
                .into_iter()
                .map(|s| (s.nom, s.saisons.into_iter().map(|x| (x.nom, x.episodes.len())).collect::<Vec<_>>()))
                .collect::<Vec<_>>()
        };
        let horimiya = ("Horimiya".to_string(), vec![("Saison 2".to_string(), 1), ("Saison 10".to_string(), 1), ("OVA".to_string(), 1)]);
        assert_eq!(resume("Anime"), [("Autre".to_string(), vec![(String::new(), 1)]), horimiya.clone()]);
        assert_eq!(resume("Anime/Horimiya"), [horimiya]);
        std::fs::remove_dir_all(racine).unwrap();
    }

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
            let e = &s[0].saisons[0].episodes;
            assert_eq!(e.len(), 2);
            assert!(e[0].video.is_some() && e[0].sous_titres);
            assert!(e[1].video.is_none() && e[1].sous_titres);
        }
        std::fs::remove_dir_all(racine).unwrap();
    }
}
