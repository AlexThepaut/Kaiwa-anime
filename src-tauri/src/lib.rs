mod analyse;
mod bibliotheque;
mod dictionnaire;
mod grammaire;
mod sous_titres;

use analyse::{Analyseur, Mot};
use bibliotheque::{est_video, Serie};
use dictionnaire::{sans_potentiel, Dictionnaire, Entree};
use grammaire::{Bloc, Tournure};
use serde::Serialize;
use sous_titres::{candidats, lire_srt};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{path::BaseDirectory, AppHandle, Manager, State};

struct Outils {
    analyseur: Analyseur,
    dico: Mutex<Dictionnaire>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Resultat {
    potentiel_de: Option<String>,
    entrees: Vec<Entree>,
}

#[derive(Serialize)]
struct Candidat {
    chemin: PathBuf,
    dossier: String,
    fichier: String,
}

#[derive(Serialize)]
struct Ligne {
    debut: f64,
    fin: f64,
    texte: String,
    /// Une liste de mots par ligne affichée.
    lignes: Vec<Vec<Mot>>,
}

/// Autorise la lecture d'une vidéo choisie et propose les sous-titres du même épisode.
#[tauri::command]
fn ouvrir_video(app: AppHandle, chemin: PathBuf) -> Result<Vec<Candidat>, String> {
    if !est_video(&chemin) {
        return Err("Format vidéo non pris en charge (MP4, M4V, MOV ou WebM).".into());
    }
    if !chemin.is_file() {
        return Err(format!("Fichier introuvable : {}", chemin.display()));
    }
    app.asset_protocol_scope().allow_file(&chemin).map_err(|e| e.to_string())?;
    Ok(candidats(&chemin)
        .into_iter()
        .map(|p| {
            let dossier = p.parent().and_then(|d| d.file_name()).map(|d| d.to_string_lossy().to_string()).unwrap_or_default();
            let fichier = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            Candidat { chemin: p, dossier, fichier }
        })
        .collect())
}

/// Vidéo ou dossier passé au lancement (`kaiwa-anime episode.mp4`).
#[tauri::command]
fn chemin_au_lancement() -> Option<(PathBuf, bool)> {
    let p = std::env::args_os().nth(1).map(PathBuf::from).filter(|p| p.exists())?;
    let dossier = p.is_dir();
    Some((p, dossier))
}

#[tauri::command(async)]
fn bibliotheque(dossier: PathBuf) -> Vec<Serie> {
    bibliotheque::lister(&dossier)
}

#[derive(Serialize)]
struct Sens {
    texte: String,
    anglais: bool,
}

#[derive(Serialize)]
struct BlocAvecSens {
    #[serde(flatten)]
    bloc: Bloc,
    sens: Option<Sens>,
}

#[derive(Serialize)]
struct Analyse {
    blocs: Vec<BlocAvecSens>,
    tournures: Vec<Tournure>,
}

fn premier_sens(entree: &Entree) -> Option<Sens> {
    let (sens, anglais) = if entree.fr.is_empty() { (&entree.en, true) } else { (&entree.fr, false) };
    let gloses = sens.first()?.gloss.iter().take(3).cloned().collect::<Vec<_>>().join(", ");
    Some(Sens { texte: gloses, anglais })
}

#[tauri::command(async)]
fn analyser_phrase(outils: State<Outils>, texte: String) -> Result<Analyse, String> {
    let dico = outils.dico.lock().map_err(|e| e.to_string())?;
    let mut mots = Vec::new();
    for ligne in texte.lines() {
        mots.extend(outils.analyseur.analyser(ligne, &|f| dico.existe(f))?);
    }
    let mut blocs = Vec::new();
    for mut bloc in grammaire::blocs(&mots) {
        let mut sens = None;
        if let Some((forme, nature)) = &bloc.chercher {
            let mut entrees = dico.chercher(forme, nature, "")?;
            if entrees.is_empty() && nature == "動詞" {
                if let Some(verbe) = sans_potentiel(forme) {
                    entrees = dico.chercher(&verbe, nature, "")?;
                    if !entrees.is_empty() {
                        bloc.formes.insert(0, format!("potentiel de {verbe} : « pouvoir »"));
                    }
                }
            }
            sens = entrees.first().and_then(premier_sens);
        }
        blocs.push(BlocAvecSens { bloc, sens });
    }
    Ok(Analyse { tournures: grammaire::tournures(&mots), blocs })
}

#[tauri::command(async)]
fn charger_sous_titres(outils: State<Outils>, chemin: PathBuf) -> Result<Vec<Ligne>, String> {
    if !chemin.extension().is_some_and(|x| x.eq_ignore_ascii_case("srt")) {
        return Err("Pour l'instant, seuls les sous-titres .srt sont pris en charge.".into());
    }
    let octets = std::fs::read(&chemin).map_err(|e| format!("Lecture impossible : {e}"))?;
    let contenu = String::from_utf8(octets).map_err(|_| "Le fichier n'est pas en UTF-8.".to_string())?;
    let dico = outils.dico.lock().map_err(|e| e.to_string())?;
    lire_srt(&contenu)
        .into_iter()
        .map(|r| {
            let lignes = r
                .texte
                .lines()
                .map(|l| outils.analyseur.analyser(l, &|f| dico.existe(f)))
                .collect::<Result<Vec<_>, _>>()?;
            Ok(Ligne { debut: r.debut, fin: r.fin, lignes, texte: r.texte })
        })
        .collect()
}

#[tauri::command]
fn chercher(outils: State<Outils>, forme: String, nature: String, lecture: String) -> Result<Resultat, String> {
    let dico = outils.dico.lock().map_err(|e| e.to_string())?;
    let entrees = dico.chercher(&forme, &nature, &lecture)?;
    if entrees.is_empty() && nature == "動詞" {
        if let Some(verbe) = sans_potentiel(&forme) {
            let entrees = dico.chercher(&verbe, &nature, "")?;
            if !entrees.is_empty() {
                return Ok(Resultat { potentiel_de: Some(verbe), entrees });
            }
        }
    }
    Ok(Resultat { potentiel_de: None, entrees })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let base = app.path().resolve("jmdict.sqlite", BaseDirectory::Resource)?;
            app.manage(Outils { analyseur: Analyseur::new()?, dico: Mutex::new(Dictionnaire::ouvrir(&base)?) });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![ouvrir_video, chemin_au_lancement, bibliotheque, charger_sous_titres, chercher, analyser_phrase])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de Kaiwa Anime");
}
