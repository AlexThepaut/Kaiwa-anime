mod analyse;
mod bibliotheque;
mod connaissances;
mod dictionnaire;
mod envois;
mod grammaire;
mod kaiwa;
mod lecons;
mod sous_titres;

use analyse::{Analyseur, Mot};
use bibliotheque::{est_video, Serie};
use connaissances::{Connaissances, Etat as Savoir, Instantane, Marque};
use dictionnaire::{sans_potentiel, Dictionnaire, Entree};
use envois::{Attente, Issue, NouvelleCarte};
use grammaire::{Bloc, Tournure};
use kaiwa::{Config, Etat, Kaiwa};
use lecons::{Cours, Point};
use serde::Serialize;
use sous_titres::{candidats, lire_srt};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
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
    /// Points de grammaire vus en leçon, présents dans la réplique.
    points: Vec<&'static str>,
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

/// Autorise la lecture d'une vidéo de la bibliothèque, le temps d'en tirer une vignette.
#[tauri::command(async)]
fn autoriser_video(app: AppHandle, chemin: PathBuf) -> Result<(), String> {
    if !est_video(&chemin) || !chemin.is_file() {
        return Err("Vidéo introuvable.".into());
    }
    app.asset_protocol_scope().allow_file(&chemin).map_err(|e| e.to_string())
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
    /// Points de grammaire des leçons Kaiwa (vide sans compte relié).
    lecons: Vec<Point>,
    tournures: Vec<Tournure>,
}

fn premier_sens(entree: &Entree) -> Option<Sens> {
    let (sens, anglais) = if entree.fr.is_empty() { (&entree.en, true) } else { (&entree.fr, false) };
    let gloses = sens.first()?.gloss.iter().take(3).cloned().collect::<Vec<_>>().join(", ");
    Some(Sens { texte: gloses, anglais })
}

#[tauri::command(async)]
fn analyser_phrase(outils: State<Outils>, kaiwa: State<Kaiwa>, texte: String) -> Result<Analyse, String> {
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
    let lecons = kaiwa.instantane().map(|i| Cours::construire(&i).points(&mots)).unwrap_or_default();
    Ok(Analyse { tournures: grammaire::tournures(&mots), blocs, lecons })
}

fn repliques(chemin: &Path) -> Result<Vec<sous_titres::Replique>, String> {
    if !chemin.extension().is_some_and(|x| x.eq_ignore_ascii_case("srt")) {
        return Err("Pour l'instant, seuls les sous-titres .srt sont pris en charge.".into());
    }
    let octets = std::fs::read(chemin).map_err(|e| format!("Lecture impossible : {e}"))?;
    let contenu = String::from_utf8(octets).map_err(|_| "Le fichier n'est pas en UTF-8.".to_string())?;
    Ok(lire_srt(&contenu))
}

fn connaissances(kaiwa: &Kaiwa, outils: &Outils, seuil: u8) -> Result<Option<Connaissances>, String> {
    let Some(i) = kaiwa.instantane() else { return Ok(None) };
    let dico = outils.dico.lock().map_err(|e| e.to_string())?;
    Ok(Some(Connaissances::construire(&i, seuil).avec_marques(kaiwa.marques()).avec_expressions(&outils.analyseur, &dico)))
}

/// Compte les mots d'un épisode par forme et nature (particules et mots non colorés exclus).
fn compter(outils: &Outils, savoir: &Connaissances, repliques: &[sous_titres::Replique]) -> Result<HashMap<(String, String), (Savoir, usize)>, String> {
    let dico = outils.dico.lock().map_err(|e| e.to_string())?;
    let mut compte: HashMap<(String, String), (Savoir, usize)> = HashMap::new();
    for r in repliques {
        for ligne in r.texte.lines() {
            for mot in savoir.regrouper(outils.analyseur.analyser(ligne, &|f| dico.existe(f))?) {
                let Some(su) = savoir.etat(&mot, &dico).filter(|s| s.etat != Savoir::Outil) else { continue };
                let base = if mot.suru { format!("{}する", mot.base) } else { mot.base };
                compte.entry((base, mot.nature)).or_insert((su.etat, 0)).1 += 1;
            }
        }
    }
    Ok(compte)
}

#[tauri::command(async)]
fn charger_sous_titres(outils: State<Outils>, kaiwa: State<Kaiwa>, chemin: PathBuf, seuil: u8) -> Result<Vec<Ligne>, String> {
    let repliques = repliques(&chemin)?;
    let savoir = connaissances(&kaiwa, &outils, seuil)?;
    let cours = kaiwa.instantane().map(|i| Cours::construire(&i));
    let dico = outils.dico.lock().map_err(|e| e.to_string())?;
    repliques
        .into_iter()
        .map(|r| {
            let lignes = r
                .texte
                .lines()
                .map(|l| {
                    let mut mots = outils.analyseur.analyser(l, &|f| dico.existe(f))?;
                    if let Some(s) = &savoir {
                        mots = s.regrouper(mots);
                        s.annoter(&mut mots, &dico);
                    }
                    Ok(mots)
                })
                .collect::<Result<Vec<_>, String>>()?;
            let points = cours.as_ref().map(|c| c.signaux(&lignes.concat())).unwrap_or_default();
            Ok(Ligne { debut: r.debut, fin: r.fin, lignes, texte: r.texte, points })
        })
        .collect()
}

#[derive(Serialize)]
struct Resume {
    /// Date de la dernière lecture de Kaiwa (secondes Unix).
    le: u64,
    cartes: usize,
    connues: usize,
    kanji: usize,
}

fn resume(i: &Instantane, seuil: u8) -> Resume {
    Resume {
        le: i.le,
        cartes: i.cartes.len(),
        connues: i.cartes.iter().filter(|c| c.r#box >= seuil).count(),
        kanji: Connaissances::construire(i, seuil).nombre_kanji_maitrises(),
    }
}

#[tauri::command(async)]
fn connaissances_resume(kaiwa: State<Kaiwa>, seuil: u8) -> Option<Resume> {
    kaiwa.instantane().map(|i| resume(&i, seuil))
}

#[tauri::command(async)]
fn kaiwa_synchroniser(kaiwa: State<Kaiwa>, seuil: u8) -> Result<Resume, String> {
    // D'abord ce qui attend, pour que la lecture en tienne compte.
    kaiwa.envoyer()?;
    kaiwa.synchroniser().map(|i| resume(&i, seuil))
}

#[tauri::command(async)]
fn ajouter_carte(kaiwa: State<Kaiwa>, carte: NouvelleCarte) -> Result<Issue, String> {
    kaiwa.ajouter_carte(carte)
}

#[tauri::command(async)]
fn envois_en_attente(kaiwa: State<Kaiwa>) -> Attente {
    kaiwa.attente()
}

#[derive(Serialize)]
struct MotBilan {
    base: String,
    lecture: String,
    sens: Option<Sens>,
    etat: Savoir,
    fois: usize,
}

#[derive(Serialize)]
struct Bilan {
    /// Occurrences par état (particules et noms propres exclus).
    total: usize,
    connus: usize,
    encours: usize,
    vus: usize,
    inconnus: usize,
    /// Mots pas encore connus, les plus fréquents d'abord.
    mots: Vec<MotBilan>,
}

/// Aperçu du vocabulaire d'un épisode avant de le regarder.
#[tauri::command(async)]
fn bilan(outils: State<Outils>, kaiwa: State<Kaiwa>, video: PathBuf, choisis: Option<PathBuf>, seuil: u8) -> Result<Bilan, String> {
    let chemin = choisis
        .filter(|p| p.is_file())
        .or_else(|| candidats(&video).into_iter().next())
        .ok_or("Pas de sous-titres .srt pour cet épisode.")?;
    let savoir = connaissances(&kaiwa, &outils, seuil)?.ok_or("Connecte-toi à Kaiwa (Paramètres) pour faire le bilan.")?;
    let repliques = repliques(&chemin)?;
    let compte = compter(&outils, &savoir, &repliques)?;
    let dico = outils.dico.lock().map_err(|e| e.to_string())?;
    let de = |e: Savoir| compte.values().filter(|v| v.0 == e).map(|v| v.1).sum::<usize>();
    let (connus, encours, vus, inconnus) = (de(Savoir::Connu), de(Savoir::EnCours), de(Savoir::Vu), de(Savoir::Inconnu));
    let mut restants: Vec<_> = compte.into_iter().filter(|(_, v)| v.0 != Savoir::Connu).collect();
    restants.sort_by(|a, b| b.1 .1.cmp(&a.1 .1).then_with(|| a.0.cmp(&b.0)));
    let mots = restants
        .into_iter()
        .map(|((base, nature), (etat, fois))| {
            let forme = base.strip_suffix("する").filter(|r| !r.is_empty()).unwrap_or(&base);
            let entree = dico.chercher(forme, &nature, "")?.into_iter().next();
            let lecture = entree.as_ref().and_then(|e| e.kana.first()).filter(|k| **k != forme).cloned().unwrap_or_default();
            Ok(MotBilan { sens: entree.as_ref().and_then(premier_sens), base, lecture, etat, fois })
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok(Bilan { total: connus + encours + vus + inconnus, connus, encours, vus, inconnus, mots })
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

#[tauri::command(async)]
fn kaiwa_etat(kaiwa: State<Kaiwa>) -> Etat {
    kaiwa.etat()
}

#[tauri::command(async)]
fn kaiwa_configurer(kaiwa: State<Kaiwa>, url: String, cle: String) -> Result<(), String> {
    kaiwa.configurer(Config { url, cle })
}

/// Reprend l'adresse et la clé publique d'un fichier `.env` de Kaiwa choisi par l'utilisateur.
#[tauri::command(async)]
fn kaiwa_configurer_depuis_env(kaiwa: State<Kaiwa>, chemin: PathBuf) -> Result<(), String> {
    let contenu = std::fs::read_to_string(&chemin).map_err(|e| format!("Lecture impossible : {e}"))?;
    let config = kaiwa::depuis_env(&contenu).ok_or("Ce fichier ne contient pas l'adresse et la clé publique Supabase.")?;
    kaiwa.configurer(config)
}

#[tauri::command(async)]
fn kaiwa_demander_lien(kaiwa: State<Kaiwa>, email: String) -> Result<(), String> {
    kaiwa.demander_lien(email.trim())
}

#[tauri::command(async)]
fn kaiwa_verifier(kaiwa: State<Kaiwa>, email: String, saisie: String) -> Result<Etat, String> {
    kaiwa.verifier(email.trim(), &saisie)
}

#[tauri::command(async)]
fn kaiwa_deconnecter(kaiwa: State<Kaiwa>) {
    kaiwa.deconnecter()
}

/// Explication d'une réplique. Avec `cache_seul`, ne contacte aucun serveur.
#[tauri::command(async)]
fn expliquer(
    kaiwa: State<Kaiwa>,
    serie: String,
    avant: Vec<String>,
    phrase: String,
    apres: Vec<String>,
    cache_seul: bool,
    refaire: Option<bool>,
) -> Result<Option<serde_json::Value>, String> {
    let message = kaiwa::message(&serie, &avant, &phrase, &apres);
    // `refaire` : une explication d'avant l'alignement est redemandée à la demande de l'utilisateur.
    if let Some(reponse) = kaiwa.en_cache(&message).filter(|_| !refaire.unwrap_or(false)) {
        return Ok(Some(reponse));
    }
    if cache_seul {
        return Ok(None);
    }
    kaiwa.demander(&message, kaiwa::SYSTEME, &message).map(Some)
}

#[derive(Serialize)]
struct Part {
    /// Pourcentages des mots de l'épisode.
    connus: u8,
    familiers: u8,
}

#[derive(serde::Deserialize)]
struct Episode {
    video: PathBuf,
    choisis: Option<PathBuf>,
}

/// Part du vocabulaire de chaque épisode : connu, ou déjà rencontré (en cours, vu en leçon).
#[tauri::command(async)]
fn parts(outils: State<Outils>, kaiwa: State<Kaiwa>, episodes: Vec<Episode>, seuil: u8) -> Result<Vec<Option<Part>>, String> {
    let Some(savoir) = connaissances(&kaiwa, &outils, seuil)? else { return Ok(Vec::new()) };
    episodes
        .into_iter()
        .map(|e| {
            let Some(chemin) = e.choisis.filter(|p| p.is_file()).or_else(|| candidats(&e.video).into_iter().next()) else { return Ok(None) };
            let Ok(repliques) = repliques(&chemin) else { return Ok(None) };
            let compte = compter(&outils, &savoir, &repliques)?;
            let total: usize = compte.values().map(|v| v.1).sum();
            if total == 0 {
                return Ok(None);
            }
            let part = |garder: &dyn Fn(Savoir) -> bool| (compte.values().filter(|v| garder(v.0)).map(|v| v.1).sum::<usize>() * 100 / total) as u8;
            Ok(Some(Part { connus: part(&|e| e == Savoir::Connu), familiers: part(&|e| matches!(e, Savoir::EnCours | Savoir::Vu)) }))
        })
        .collect()
}

#[tauri::command(async)]
fn marquer(kaiwa: State<Kaiwa>, forme: String, marque: Option<Marque>) -> Result<(), String> {
    kaiwa.marquer(&forme, marque)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // Fermer le lecteur ferme aussi le panneau détaché.
        .on_window_event(|fenetre, evenement| {
            if fenetre.label() == "main" && matches!(evenement, tauri::WindowEvent::Destroyed) {
                fenetre.app_handle().exit(0);
            }
        })
        .setup(|app| {
            let base = app.path().resolve("jmdict.sqlite", BaseDirectory::Resource)?;
            app.manage(Outils { analyseur: Analyseur::new()?, dico: Mutex::new(Dictionnaire::ouvrir(&base)?) });
            app.manage(Kaiwa::new(app.path().app_config_dir()?));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ouvrir_video,
            autoriser_video,
            chemin_au_lancement,
            bibliotheque,
            charger_sous_titres,
            chercher,
            analyser_phrase,
            kaiwa_etat,
            kaiwa_configurer,
            kaiwa_configurer_depuis_env,
            kaiwa_demander_lien,
            kaiwa_verifier,
            kaiwa_deconnecter,
            expliquer,
            connaissances_resume,
            kaiwa_synchroniser,
            ajouter_carte,
            envois_en_attente,
            bilan,
            parts,
            marquer
        ])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de Kaiwa Anime");
}
