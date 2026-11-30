//! Diagnostic des dossiers ajoutés : ce que la bibliothèque ignore, confond ou ne sait pas lire. Lecture seule.

use crate::bibliotheque::{dossiers_de_series, enfants, est_bonus, est_video, nom_de, parties, Partie};
use crate::medias;
use crate::sous_titres::{candidats, est_sous_titres, lire, numero_episode};
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};

/// Formats vidéo courants que l'app n'ouvre pas.
const NON_PRIS: [&str; 8] = ["avi", "wmv", "flv", "ts", "m2ts", "ogm", "rmvb", "mpg"];

#[derive(Debug, Serialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Niveau {
    Probleme,
    Info,
}

#[derive(Debug, Serialize)]
pub struct Constat {
    pub niveau: Niveau,
    /// Série et saison concernées ; vide pour le dossier entier.
    pub ou: String,
    pub message: String,
    pub fichiers: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct Rapport {
    pub dossier: PathBuf,
    pub series: usize,
    pub videos: usize,
    pub constats: Vec<Constat>,
}

fn tous_les_fichiers(dossier: &Path, profondeur: u8, trouves: &mut Vec<(PathBuf, u8)>) {
    for p in enfants(dossier) {
        if p.is_dir() {
            if profondeur < 8 {
                tous_les_fichiers(&p, profondeur + 1, trouves);
            }
        } else {
            trouves.push((p, profondeur));
        }
    }
}

fn extension(p: &Path) -> String {
    p.extension().map(|x| x.to_string_lossy().to_lowercase()).unwrap_or_default()
}

/// Saison annoncée par un nom comme « Titre.S02E01.… ».
fn saison_annoncee(nom: &str) -> Option<u32> {
    let o = nom.as_bytes();
    (0..o.len()).find_map(|i| {
        let chiffres = |debut: usize| o[debut.min(o.len())..].iter().take_while(|c| c.is_ascii_digit()).count();
        if !matches!(o[i], b'S' | b's') || (i > 0 && o[i - 1].is_ascii_alphanumeric()) {
            return None;
        }
        let s = chiffres(i + 1);
        let e = i + 1 + s;
        ((1..=2).contains(&s) && matches!(o.get(e), Some(b'E' | b'e')) && chiffres(e + 1) > 0).then(|| nom[i + 1..e].parse().ok()).flatten()
    })
}

/// « 3, 5-7 ».
fn plages(numeros: &[u32]) -> String {
    let mut sortie: Vec<(u32, u32)> = Vec::new();
    for &n in numeros {
        match sortie.last_mut() {
            Some((_, fin)) if *fin + 1 == n => *fin = n,
            _ => sortie.push((n, n)),
        }
    }
    sortie.iter().map(|(a, b)| if a == b { a.to_string() } else { format!("{a}-{b}") }).collect::<Vec<_>>().join(", ")
}

struct Examen<'a> {
    racine: &'a Path,
    constats: Vec<Constat>,
    videos: usize,
}

impl Examen<'_> {
    fn noter(&mut self, niveau: Niveau, ou: &str, message: impl Into<String>, fichiers: &[PathBuf]) {
        let relatif = |p: &PathBuf| p.strip_prefix(self.racine).unwrap_or(p).display().to_string();
        let fichiers = fichiers.iter().map(relatif).collect();
        self.constats.push(Constat { niveau, ou: ou.into(), message: message.into(), fichiers });
    }

    /// Examine une saison (ou une série sans saisons).
    fn partie(&mut self, ou: &str, partie: &Partie) {
        let mut fichiers = Vec::new();
        tous_les_fichiers(&partie.dossier, 0, &mut fichiers);
        // Les vidéos posées à côté des saisons se limitent au dossier lui-même.
        if partie.profondeur == 0 {
            fichiers.retain(|(_, p)| *p == 0);
        }
        let choisir = |garder: &dyn Fn(&Path, u8) -> bool| fichiers.iter().filter(|(f, p)| garder(f, *p)).map(|(f, _)| f.clone()).collect::<Vec<_>>();

        let autres = choisir(&|f, _| NON_PRIS.contains(&extension(f).as_str()));
        if !autres.is_empty() {
            self.noter(Niveau::Probleme, ou, "Format vidéo non pris en charge : ces fichiers sont ignorés.", &autres);
        }
        let profonds = choisir(&|f, p| p > partie.profondeur && (est_video(f) || est_sous_titres(f)));
        if !profonds.is_empty() {
            self.noter(Niveau::Probleme, ou, "Rangés trop profondément (plus de trois sous-dossiers) : ignorés.", &profonds);
        }
        let bonus = choisir(&|f, p| p <= partie.profondeur && est_video(f) && est_bonus(f));
        if !bonus.is_empty() {
            self.noter(Niveau::Info, ou, "Génériques seuls ou menus de disque : volontairement absents de la liste.", &bonus);
        }

        let videos = choisir(&|f, p| p <= partie.profondeur && est_video(f) && !est_bonus(f));
        let sous_titres = choisir(&|f, p| p <= partie.profondeur && est_sous_titres(f));
        self.videos += videos.len();

        let mut numerotes: BTreeMap<u32, Vec<PathBuf>> = BTreeMap::new();
        let mut sans_numero = Vec::new();
        for v in &videos {
            match numero_episode(&nom_de(v)) {
                Some(n) => numerotes.entry(n).or_default().push(v.clone()),
                None => sans_numero.push(v.clone()),
            }
        }
        for (n, memes) in numerotes.iter().filter(|(_, v)| v.len() > 1) {
            self.noter(Niveau::Probleme, ou, format!("Épisode {n} : plusieurs vidéos portent ce numéro, seule la première est affichée."), memes);
        }
        if !sans_numero.is_empty() {
            self.noter(Niveau::Info, ou, "Sans numéro d'épisode reconnu : affichées à la fin, sous leur nom de fichier.", &sans_numero);
        }
        if let (Some(&premier), Some(&dernier)) = (numerotes.keys().next(), numerotes.keys().next_back()) {
            let manquants: Vec<u32> = (premier..=dernier).filter(|n| !numerotes.contains_key(n)).collect();
            if !manquants.is_empty() {
                self.noter(Niveau::Info, ou, format!("Épisodes sans vidéo dans la numérotation : {}.", plages(&manquants)), &[]);
            }
        }

        // Ce que le lecteur propose réellement pour chaque vidéo.
        let mut utilises: HashSet<PathBuf> = HashSet::new();
        let mut muettes = Vec::new();
        for v in &videos {
            let proposes = candidats(v);
            if proposes.is_empty() {
                muettes.push(v.clone());
            }
            utilises.extend(proposes);
        }
        if !muettes.is_empty() {
            self.noter(Niveau::Probleme, ou, "Aucun sous-titre proposé pour ces vidéos.", &muettes);
        }
        if !videos.is_empty() {
            let orphelins: Vec<PathBuf> = sous_titres.iter().filter(|s| !utilises.contains(*s)).cloned().collect();
            let (illisibles_nom, sans_video): (Vec<PathBuf>, Vec<PathBuf>) = orphelins.into_iter().partition(|s| numero_episode(&nom_de(s)).is_none());
            if !illisibles_nom.is_empty() {
                self.noter(Niveau::Probleme, ou, "Sous-titres sans numéro d'épisode reconnu : proposés pour aucune vidéo.", &illisibles_nom);
            }
            if !sans_video.is_empty() {
                self.noter(Niveau::Info, ou, "Sous-titres sans vidéo correspondante.", &sans_video);
            }
        } else if !sous_titres.is_empty() {
            self.noter(Niveau::Info, ou, format!("{} fichiers de sous-titres, mais aucune vidéo.", sous_titres.len()), &[]);
        }

        let numero = partie.nom.chars().filter(char::is_ascii_digit).collect::<String>().parse::<u32>().ok();
        if let Some(saison) = numero {
            let ailleurs: Vec<PathBuf> = sous_titres.iter().filter(|s| saison_annoncee(&nom_de(s)).is_some_and(|n| n != saison)).cloned().collect();
            if !ailleurs.is_empty() {
                self.noter(Niveau::Probleme, ou, "Sous-titres dont le nom annonce une autre saison.", &ailleurs);
            }
        }

        let abimes: Vec<PathBuf> = sous_titres.iter().filter(|s| lire(s).map_or(true, |r| r.is_empty())).cloned().collect();
        if !abimes.is_empty() {
            self.noter(Niveau::Probleme, ou, "Sous-titres illisibles, ou sans aucune réplique japonaise exploitable.", &abimes);
        }

        let a_convertir: Vec<PathBuf> = videos.iter().filter(|v| medias::a_convertir(v)).cloned().collect();
        if !a_convertir.is_empty() {
            self.noter(Niveau::Info, ou, format!("{} vidéo(s) à convertir avant lecture sur cet ordinateur.", a_convertir.len()), &a_convertir);
        }
    }
}

pub fn examiner(dossier: &Path) -> Rapport {
    let mut e = Examen { racine: dossier, constats: Vec::new(), videos: 0 };
    let mut series = 0;
    if std::fs::read_dir(dossier).is_err() {
        e.noter(Niveau::Probleme, "", "Dossier introuvable ou illisible (disque débranché ?).", &[]);
    } else {
        for serie in dossiers_de_series(dossier) {
            let avant = e.videos;
            let nom = nom_de(&serie);
            for partie in parties(&serie) {
                // Un sous-dossier sans vidéo qui n'est pas une saison (Scans, polices…) ne regarde pas la bibliothèque.
                let mut contenu = Vec::new();
                tous_les_fichiers(&partie.dossier, 0, &mut contenu);
                let pertinent = contenu.iter().any(|(f, p)| (partie.profondeur > 0 || *p == 0) && (est_video(f) || NON_PRIS.contains(&extension(f).as_str())));
                if partie.exige_video && !pertinent {
                    continue;
                }
                let ou = if partie.nom.is_empty() { nom.clone() } else { format!("{nom} · {}", partie.nom) };
                e.partie(&ou, &partie);
            }
            if e.videos > avant {
                series += 1;
            } else {
                e.noter(Niveau::Info, &nom, "Aucune vidéo lisible dans ce dossier.", &[]);
            }
        }
        if e.videos == 0 {
            e.noter(Niveau::Probleme, "", "Aucune vidéo trouvée.", &[]);
        }
    }
    e.constats.sort_by_key(|c| c.niveau != Niveau::Probleme);
    Rapport { dossier: dossier.to_path_buf(), series, videos: e.videos, constats: e.constats }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saisons_annoncees_et_plages() {
        assert_eq!(saison_annoncee("ホリミヤ.S02E01.page.1.WEBRip.srt"), Some(2));
        assert_eq!(saison_annoncee("Show s1e03.srt"), Some(1));
        assert_eq!(saison_annoncee("[AV1ARY] Horimiya - 01.srt"), None);
        assert_eq!(saison_annoncee("Titres 2E3.srt"), None);
        assert_eq!(plages(&[3, 5, 6, 7, 9]), "3, 5-7, 9");
    }

    #[test]
    fn les_bizarreries_sont_signalees() {
        let racine = std::env::temp_dir().join(format!("kaiwa-anime-diag-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&racine);
        let srt = "1\n00:00:01,000 --> 00:00:02,000\nはい\n";
        for (f, contenu) in [
            ("S/Saison 1/S - 01.webm", ""),
            ("S/Saison 1/S - 01 v2.webm", ""),
            ("S/Saison 1/S - 03.webm", ""),
            ("S/Saison 1/film.avi", ""),
            ("S/Saison 1/S - NCOP.webm", ""),
            ("S/Saison 1/Subs/S - 01.srt", srt),
            ("S/Saison 1/Subs/S.S02E01.ja.srt", srt),
            ("S/Saison 1/Subs/S - 09.srt", "vide"),
        ] {
            std::fs::create_dir_all(racine.join(f).parent().unwrap()).unwrap();
            std::fs::write(racine.join(f), contenu).unwrap();
        }
        let r = examiner(&racine);
        assert_eq!((r.series, r.videos), (1, 3));
        let messages = r.constats.iter().map(|c| c.message.as_str()).collect::<Vec<_>>().join("\n");
        for attendu in ["non pris en charge", "Épisode 1 : plusieurs", "dans la numérotation : 2.", "Aucun sous-titre proposé", "sans numéro d'épisode reconnu",
            "sans vidéo correspondante", "autre saison", "illisibles", "Génériques seuls"] {
            assert!(messages.contains(attendu), "{attendu} absent de\n{messages}");
        }
        assert_eq!(r.constats[0].niveau, Niveau::Probleme);
        assert!(examiner(&racine.join("absent")).constats[0].message.contains("introuvable"));
        std::fs::remove_dir_all(racine).unwrap();
    }

    /// KAIWA_DOSSIER=… cargo test rapport_reel -- --ignored --nocapture
    #[test]
    #[ignore]
    fn rapport_reel() {
        let r = examiner(Path::new(&std::env::var("KAIWA_DOSSIER").expect("KAIWA_DOSSIER")));
        println!("séries {} vidéos {}", r.series, r.videos);
        for c in r.constats {
            println!("[{:?}] {} : {} ({} fichiers)", c.niveau, c.ou, c.message, c.fichiers.len());
            for f in c.fichiers.iter().take(3) {
                println!("      {f}");
            }
        }
    }
}
