//! Lecture des sous-titres `.srt` et recherche du fichier qui correspond à un épisode.

use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Debug, Serialize, PartialEq)]
pub struct Replique {
    pub debut: f64,
    pub fin: f64,
    pub texte: String,
}

fn temps(s: &str) -> Option<f64> {
    let s = s.trim().replace(',', ".");
    let mut parts = s.split(':');
    let h: f64 = parts.next()?.parse().ok()?;
    let m: f64 = parts.next()?.parse().ok()?;
    let sec: f64 = parts.next()?.parse().ok()?;
    Some(h * 3600.0 + m * 60.0 + sec)
}

/// Retire les balises `<i>`, `<font …>` et les codes `{\an8}`.
fn nettoyer(ligne: &str) -> String {
    let mut out = String::new();
    let mut fermant: Option<char> = None;
    for c in ligne.chars() {
        match fermant {
            Some(f) if c == f => fermant = None,
            Some(_) => {}
            None if c == '<' => fermant = Some('>'),
            None if c == '{' => fermant = Some('}'),
            None => out.push(c),
        }
    }
    out.replace("\\N", " ").trim().to_string()
}

/// Génériques de l'équipe de sous-titrage (chinois, adresses web) glissés parmi les répliques.
fn est_generique(texte: &str) -> bool {
    ["字幕組", "字幕组", "字幕由", "www.", "翻译", "校对", "时间轴"].iter().any(|m| texte.contains(m))
}

pub fn lire_srt(contenu: &str) -> Vec<Replique> {
    let contenu = contenu.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let mut repliques = Vec::new();
    let mut lignes = contenu.lines().peekable();
    while let Some(ligne) = lignes.next() {
        let Some((a, b)) = ligne.split_once("-->") else { continue };
        let (Some(debut), Some(fin)) = (temps(a), temps(b.split_whitespace().next().unwrap_or(""))) else { continue };
        let mut texte = Vec::new();
        while let Some(l) = lignes.peek() {
            if l.trim().is_empty() || l.contains("-->") {
                break;
            }
            let propre = nettoyer(lignes.next().unwrap_or_default());
            if !propre.is_empty() {
                texte.push(propre);
            }
        }
        if !texte.is_empty() && fin > debut && !texte.iter().any(|t| est_generique(t)) {
            repliques.push(Replique { debut, fin, texte: texte.join("\n") });
        }
    }
    repliques.sort_by(|a, b| a.debut.total_cmp(&b.debut));
    repliques
}

/// Numéro d'épisode d'un nom de fichier : « - 01 » ou « E01 », hors crochets (résolution, codecs).
pub fn numero_episode(nom: &str) -> Option<u32> {
    let mut hors = String::new();
    let mut profondeur = 0;
    for c in nom.chars() {
        match c {
            '[' | '(' | '{' => profondeur += 1,
            ']' | ')' | '}' => profondeur -= 1,
            _ if profondeur == 0 => hors.push(c),
            _ => {}
        }
    }
    let stem = hors.rsplit_once('.').map_or(hors.as_str(), |(s, _)| s);
    stem.split(|c: char| c.is_whitespace() || c == '_' || c == '-')
        .filter_map(|mot| {
            let m = mot.strip_prefix('E').unwrap_or(mot);
            let m = m.split('.').next().unwrap_or(m);
            if (1..=3).contains(&m.len()) && m.chars().all(|c| c.is_ascii_digit()) { m.parse().ok() } else { None }
        })
        .last()
}

fn parcourir(dossier: &Path, profondeur: u8, trouves: &mut Vec<PathBuf>) {
    let Ok(entrees) = std::fs::read_dir(dossier) else { return };
    for e in entrees.flatten() {
        let p = e.path();
        if p.is_dir() && profondeur > 0 {
            parcourir(&p, profondeur - 1, trouves);
        } else if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("srt")) {
            trouves.push(p);
        }
    }
}

/// Fichiers `.srt` voisins de la vidéo (même dossier et sous-dossiers) pour le même épisode,
/// du plus probable au moins probable.
pub fn candidats(video: &Path) -> Vec<PathBuf> {
    let (Some(dossier), Some(stem)) = (video.parent(), video.file_stem().map(|s| s.to_string_lossy().to_string())) else {
        return Vec::new();
    };
    let numero = video.file_name().and_then(|n| numero_episode(&n.to_string_lossy()));
    let mut tous = Vec::new();
    parcourir(dossier, 2, &mut tous);
    let rang = |p: &PathBuf| {
        let chemin = p.to_string_lossy().to_lowercase();
        if p.file_stem().is_some_and(|s| s.to_string_lossy() == stem) {
            0
        } else if chemin.contains("fixed") {
            1
        } else {
            2
        }
    };
    tous.retain(|p| {
        let nom = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        p.file_stem().is_some_and(|s| s.to_string_lossy() == stem) || (numero.is_some() && numero_episode(&nom) == numero)
    });
    tous.sort_by_key(|p| (rang(p), p.clone()));
    tous
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn srt_avec_bom_crlf_balises_et_repliques_vides() {
        let srt = "\u{feff}1\r\n00:00:04,000 --> 00:00:04,000\r\n\r\n\r\n2\r\n00:00:05,500 --> 00:00:07,000\r\n<i>{\\an8}こんにちは</i>\r\n元気？\r\n\r\n3\r\n00:01:00,000 --> 00:01:01,000\r\nはい\r\n";
        let r = lire_srt(srt);
        assert_eq!(r.len(), 2);
        assert_eq!(r[0], Replique { debut: 5.5, fin: 7.0, texte: "こんにちは\n元気？".into() });
        assert_eq!(r[1].debut, 60.0);
    }

    #[test]
    fn generique_de_fansub_ignore() {
        let srt = "1\n00:00:01,000 --> 00:00:02,000\n本字幕由諸神字幕組出品\n\n2\n00:00:03,000 --> 00:00:04,000\nはい\n";
        assert_eq!(lire_srt(srt).len(), 1);
    }

    #[test]
    fn numero_episode_ignore_resolution_et_codecs() {
        assert_eq!(numero_episode("{B.O.Team} Shirokuma Cafe - 01 (BD 1920x1080 x.264 Flac) [MASSI Upload Team].mp4"), Some(1));
        assert_eq!(numero_episode("[Fixed Timing - Kamigami] Shirokuma Cafe - 12 [1280x720 x264 AAC][JPN].srt"), Some(12));
        assert_eq!(numero_episode("Shirokuma Cafe - E07 [TV].srt"), Some(7));
        assert_eq!(numero_episode("film.mp4"), None);
    }
}
