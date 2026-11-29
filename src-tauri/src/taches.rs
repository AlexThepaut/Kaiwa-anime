//! File de préparation des épisodes : conversion des MKV et transcription, une vidéo à la fois.

use crate::medias::{self, ANNULE};
use crate::sous_titres::{candidats, lire_srt};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum Transcrire {
    #[default]
    Non,
    /// Seulement si l'épisode n'a aucun sous-titre.
    SiAbsent,
    Toujours,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Demande {
    pub video: PathBuf,
    #[serde(default)]
    pub transcrire: Transcrire,
}

#[derive(Debug, Clone, Serialize)]
pub struct EnCours {
    video: PathBuf,
    /// « conversion », « son » ou « transcription ».
    etape: String,
    fraction: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Resume {
    en_cours: Option<EnCours>,
    attente: Vec<PathBuf>,
}

#[derive(Debug, Clone, Serialize)]
struct Fin {
    video: PathBuf,
    erreur: Option<String>,
    annulee: bool,
}

#[derive(Default)]
struct Etat {
    attente: VecDeque<Demande>,
    en_cours: Option<EnCours>,
}

#[derive(Default)]
pub struct Taches {
    etat: Mutex<Etat>,
    reveil: Condvar,
    annule: AtomicBool,
}

/// Ajoute une demande sans doublon ; `devant` : la vidéo qu'on veut regarder maintenant.
fn inserer(attente: &mut VecDeque<Demande>, mut demande: Demande, devant: bool) {
    if let Some(i) = attente.iter().position(|d| d.video == demande.video) {
        if let Some(ancienne) = attente.remove(i) {
            demande.transcrire = demande.transcrire.max(ancienne.transcrire);
        }
    }
    if devant {
        attente.push_front(demande);
    } else {
        attente.push_back(demande);
    }
}

/// Fichier des sous-titres générés, à côté de la vidéo.
pub fn sous_titres_generes(video: &Path) -> Option<PathBuf> {
    Some(video.parent()?.join("sous-titres").join("whisper").join(format!("{}.srt", video.file_stem()?.to_string_lossy())))
}

impl Taches {
    pub fn resume(&self) -> Resume {
        let etat = self.etat.lock().unwrap_or_else(|e| e.into_inner());
        Resume { en_cours: etat.en_cours.clone(), attente: etat.attente.iter().map(|d| d.video.clone()).collect() }
    }

    pub fn ajouter(&self, app: &AppHandle, demandes: Vec<Demande>, devant: bool) {
        {
            let mut etat = self.etat.lock().unwrap_or_else(|e| e.into_inner());
            for d in demandes {
                // Déjà en cours : rien à ajouter, sauf si l'on demande en plus de transcrire.
                if etat.en_cours.as_ref().is_some_and(|c| c.video == d.video) && d.transcrire == Transcrire::Non {
                    continue;
                }
                inserer(&mut etat.attente, d, devant);
            }
        }
        self.reveil.notify_one();
        let _ = app.emit("taches", self.resume());
    }

    /// Annule une vidéo, ou tout si `video` est absent.
    pub fn annuler(&self, app: &AppHandle, video: Option<PathBuf>) {
        {
            let mut etat = self.etat.lock().unwrap_or_else(|e| e.into_inner());
            etat.attente.retain(|d| video.as_ref().is_some_and(|v| *v != d.video));
            if etat.en_cours.as_ref().is_some_and(|c| video.as_ref().is_none_or(|v| *v == c.video)) {
                self.annule.store(true, Ordering::SeqCst);
            }
        }
        let _ = app.emit("taches", self.resume());
    }

    fn avancer(&self, app: &AppHandle, video: &Path, etape: &str, fraction: f64) {
        let nouveau = {
            let mut etat = self.etat.lock().unwrap_or_else(|e| e.into_inner());
            // Pas plus d'une annonce par pour cent.
            let change = etat.en_cours.as_ref().is_none_or(|c| c.etape != etape || fraction - c.fraction >= 0.01);
            if change {
                etat.en_cours = Some(EnCours { video: video.into(), etape: etape.into(), fraction });
            }
            change
        };
        if nouveau {
            let _ = app.emit("taches", self.resume());
        }
    }

    fn traiter(&self, app: &AppHandle, demande: &Demande) -> Result<(), String> {
        let video = &demande.video;
        let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("videos");
        std::fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
        let mut sortis = Vec::new();
        if medias::a_convertir(video) {
            self.avancer(app, video, "conversion", 0.0);
            sortis = medias::preparer(video, &cache, &self.annule, &mut |f| self.avancer(app, video, "conversion", f))?.sous_titres;
        }
        let existe = || sortis.iter().chain(&candidats(video)).any(|p| crate::sous_titres::lire(p).is_ok_and(|r| !r.is_empty()));
        if demande.transcrire == Transcrire::Non || (demande.transcrire == Transcrire::SiAbsent && existe()) {
            return Ok(());
        }
        let modele = crate::modele(app).ok_or("Modèle de transcription introuvable : choisis-le dans les Paramètres.")?;
        let travail = cache.join("transcription");
        let srt = medias::transcrire(video, &modele, &travail, &self.annule, &mut |etape, f| self.avancer(app, video, etape, f))?;
        if lire_srt(&srt).is_empty() {
            return Err("La transcription ne contient aucune réplique.".into());
        }
        let sortie = sous_titres_generes(video).ok_or("Emplacement des sous-titres introuvable.")?;
        let ecrire = || -> std::io::Result<()> {
            std::fs::create_dir_all(sortie.parent().unwrap_or(Path::new(".")))?;
            std::fs::write(&sortie, srt)
        };
        ecrire().map_err(|e| format!("Impossible d'écrire {} : {e}", sortie.display()))
    }

    /// Boucle de travail, dans son propre fil.
    pub fn executer(&self, app: &AppHandle) {
        loop {
            let demande = {
                let mut etat = self.etat.lock().unwrap_or_else(|e| e.into_inner());
                while etat.attente.is_empty() {
                    etat = self.reveil.wait(etat).unwrap_or_else(|e| e.into_inner());
                }
                self.annule.store(false, Ordering::SeqCst);
                let Some(d) = etat.attente.pop_front() else { continue };
                etat.en_cours = Some(EnCours { video: d.video.clone(), etape: "attente".into(), fraction: 0.0 });
                d
            };
            let resultat = self.traiter(app, &demande);
            self.etat.lock().unwrap_or_else(|e| e.into_inner()).en_cours = None;
            let annulee = resultat.as_ref().is_err_and(|e| e == ANNULE);
            let fin = Fin { video: demande.video, erreur: resultat.err().filter(|e| e != ANNULE), annulee };
            let _ = app.emit("tache-finie", fin);
            let _ = app.emit("taches", self.resume());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn demande(video: &str, transcrire: Transcrire) -> Demande {
        Demande { video: video.into(), transcrire }
    }

    #[test]
    fn file_sans_doublon_et_priorite() {
        let mut f = VecDeque::new();
        inserer(&mut f, demande("a", Transcrire::SiAbsent), false);
        inserer(&mut f, demande("b", Transcrire::Non), false);
        // L'épisode qu'on veut voir passe devant, sans oublier la transcription déjà demandée.
        inserer(&mut f, demande("a", Transcrire::Non), true);
        inserer(&mut f, demande("b", Transcrire::Toujours), false);
        assert_eq!(f.iter().map(|d| (d.video.to_str().unwrap(), d.transcrire)).collect::<Vec<_>>(),
            [("a", Transcrire::SiAbsent), ("b", Transcrire::Toujours)]);
    }

    #[test]
    fn sous_titres_generes_a_cote_de_la_video() {
        let p = sous_titres_generes(Path::new("/s/Série - 01.mkv")).unwrap();
        assert_eq!(p, Path::new("/s/sous-titres/whisper/Série - 01.srt"));
    }
}
