mod analyse;
mod bibliotheque;
mod connaissances;
mod diagnostic;
mod dictionnaire;
mod envois;
mod grammaire;
mod jimaku;
mod kaiwa;
mod lecons;
mod medias;
mod taches;
mod serveur;
mod traduction;
mod sous_titres;

use analyse::{Analyseur, Mot};
use bibliotheque::{est_video, Serie};
use connaissances::{Connaissances, Etat as Savoir, Instantane, Marque};
use dictionnaire::{sans_potentiel, Dictionnaire, Entree};
use envois::{Attente, Issue, NouvelleCarte};
use grammaire::{Bloc, Tournure};
use kaiwa::{Config, Etat, Kaiwa};
use lecons::{Cours, Point};
use taches::{Demande, Resume as ResumeTaches, Taches};
use serde::Serialize;
use sous_titres::candidats;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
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

#[derive(Serialize)]
struct Ouverture {
    /// Fichier à donner au lecteur ; absent tant qu'un MKV n'est pas converti.
    lecture: Option<PathBuf>,
    candidats: Vec<Candidat>,
}

/// Autorise la lecture d'une vidéo choisie et propose les sous-titres du même épisode.
#[tauri::command(async)]
fn ouvrir_video(app: AppHandle, chemin: PathBuf) -> Result<Ouverture, String> {
    if !est_video(&chemin) {
        return Err("Format vidéo non pris en charge (MP4, M4V, MOV, WebM ou MKV).".into());
    }
    if !chemin.is_file() {
        return Err(format!("Fichier introuvable : {}", chemin.display()));
    }
    let preparee = if medias::a_convertir(&chemin) {
        let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("videos");
        medias::deja_preparee(&chemin, &cache).map(|p| (p.mp4, p.sous_titres))
    } else {
        Some((chemin.clone(), Vec::new()))
    };
    let (lecture, sortis) = match preparee {
        Some((l, s)) => (Some(l), s),
        None => (None, Vec::new()),
    };
    if let Some(l) = &lecture {
        app.asset_protocol_scope().allow_file(l).map_err(|e| e.to_string())?;
    }
    let candidat = |p: PathBuf, dossier: Option<&str>| {
        let parent = p.parent().and_then(|d| d.file_name()).map(|d| d.to_string_lossy().to_string()).unwrap_or_default();
        let fichier = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        Candidat { dossier: dossier.map_or(parent, str::to_string), fichier, chemin: p }
    };
    // Les pistes japonaises du MKV d'abord.
    let candidats = sortis.into_iter().map(|p| candidat(p, Some("intégrés au MKV"))).chain(candidats(&chemin).into_iter().map(|p| candidat(p, None))).collect();
    Ok(Ouverture { lecture, candidats })
}

/// Image d'une vidéo que la fenêtre ne sait pas décoder.
#[tauri::command(async)]
fn vignette_video(chemin: PathBuf, instant: Option<f64>, largeur: u32) -> Result<String, String> {
    if !est_video(&chemin) {
        return Err("Vidéo introuvable.".into());
    }
    medias::vignette(&chemin, instant, largeur)
}

/// Ce que la fenêtre de cette machine sait décoder.
#[tauri::command]
fn declarer_codecs(hevc: bool, av1: bool) {
    medias::declarer_codecs(hevc, av1);
}

/// Parmi ces vidéos, celles qu'il faudra convertir avant de les regarder.
#[tauri::command(async)]
fn a_convertir(app: AppHandle, videos: Vec<PathBuf>) -> Result<Vec<bool>, String> {
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("videos");
    Ok(videos.iter().map(|v| est_video(v) && medias::a_convertir(v) && medias::deja_preparee(v, &cache).is_none()).collect())
}

#[tauri::command]
fn preparer(app: AppHandle, taches: State<Arc<Taches>>, demandes: Vec<Demande>, devant: bool) {
    taches.ajouter(&app, demandes.into_iter().filter(|d| est_video(&d.video)).collect(), devant);
}

#[derive(Serialize)]
struct ApercuIa {
    sous_titres: Option<PathBuf>,
    total: usize,
    deja: usize,
    a_faire: usize,
    /// Dépense du mois et plafond, en dollars ; absents si Kaiwa n'est pas joignable.
    depense: Option<f64>,
    plafond: Option<f64>,
}

/// Sous-titres qu'on peut expliquer pour cette vidéo, du plus probable au moins probable.
#[tauri::command(async)]
fn ia_sous_titres(app: AppHandle, video: PathBuf) -> Result<Vec<Candidat>, String> {
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("videos");
    let integres = medias::deja_preparee(&video, &cache).map(|p| p.sous_titres).unwrap_or_default();
    let candidat = |p: PathBuf, dossier: Option<&str>| {
        let parent = p.parent().and_then(|d| d.file_name()).map(|d| d.to_string_lossy().to_string()).unwrap_or_default();
        let fichier = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        Candidat { dossier: dossier.map_or(parent, str::to_string), fichier, chemin: p }
    };
    Ok(integres.into_iter().map(|p| candidat(p, Some("intégrés au MKV"))).chain(sous_titres::candidats(&video).into_iter().map(|p| candidat(p, None))).collect())
}

/// Ce que l'explication de tout l'épisode demanderait, avant de la lancer.
#[tauri::command(async)]
fn ia_apercu(app: AppHandle, kaiwa: State<Kaiwa>, video: PathBuf, sous_titres: Option<PathBuf>) -> Result<ApercuIa, String> {
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("videos");
    let choisi = sous_titres.filter(|p| p.is_file()).or_else(|| taches::sous_titres_par_defaut(&video, &cache));
    let Some(chemin) = choisi else { return Ok(ApercuIa { sous_titres: None, total: 0, deja: 0, a_faire: 0, depense: None, plafond: None }) };
    let textes: Vec<String> = sous_titres::lire(&chemin)?.into_iter().map(|r| r.texte).collect();
    let a_faire = traduction::a_demander(&kaiwa.cache_complet(), &traduction::titre_affiche(&video), &textes).len();
    Ok(ApercuIa {
        sous_titres: Some(chemin),
        total: textes.len(),
        deja: textes.len() - a_faire,
        a_faire,
        depense: kaiwa.depense_du_mois().ok(),
        plafond: kaiwa.plafond_ia().ok(),
    })
}

/// La clé d'API Jimaku est-elle enregistrée ? (La clé elle-même ne revient jamais à la fenêtre.)
#[tauri::command]
fn jimaku_etat(jimaku: State<jimaku::Jimaku>) -> bool {
    jimaku.configuree()
}

#[tauri::command]
fn jimaku_configurer(jimaku: State<jimaku::Jimaku>, cle: String) -> Result<(), String> {
    jimaku.configurer(&cle)
}

#[tauri::command]
fn jimaku_effacer(jimaku: State<jimaku::Jimaku>) {
    jimaku.effacer()
}

/// Port et jeton d'appairage de l'extension Chrome.
#[tauri::command]
fn extension_etat(serveur: State<serveur::Serveur>) -> serveur::EtatServeur {
    serveur.etat()
}

/// Nouveau jeton : l'extension déjà appairée devra être appairée de nouveau.
#[tauri::command]
fn extension_renouveler(serveur: State<serveur::Serveur>) -> Result<serveur::EtatServeur, String> {
    serveur.renouveler()
}

#[tauri::command]
fn annuler_taches(app: AppHandle, taches: State<Arc<Taches>>, video: Option<PathBuf>) {
    taches.annuler(&app, video);
}

#[tauri::command]
fn etat_taches(taches: State<Arc<Taches>>) -> ResumeTaches {
    taches.resume()
}

fn est_modele(p: &Path) -> bool {
    p.is_file() && p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("ggml-") && n.to_string_lossy().ends_with(".bin"))
}

/// Modèle de transcription, fourni à part : celui choisi, sinon un `ggml-*.bin` dans le dossier de l'app ou à côté du programme.
pub(crate) fn modele(app: &AppHandle) -> Option<PathBuf> {
    let config = app.path().app_config_dir().ok()?;
    if let Some(choisi) = std::fs::read_to_string(config.join("modele.txt")).ok().map(PathBuf::from).filter(|p| p.is_file()) {
        return Some(choisi);
    }
    let programme = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf));
    let dossiers = [Some(config.join("modeles")), programme.as_ref().map(|d| d.join("modeles")), programme];
    dossiers.into_iter().flatten().find_map(|d| {
        let mut trouves: Vec<PathBuf> = std::fs::read_dir(d).ok()?.flatten().map(|e| e.path()).filter(|p| est_modele(p)).collect();
        trouves.sort();
        trouves.into_iter().next()
    })
}

#[derive(Serialize)]
struct Modele {
    chemin: Option<PathBuf>,
    /// Dossier où déposer le modèle.
    dossier: PathBuf,
}

#[tauri::command(async)]
fn modele_etat(app: AppHandle) -> Result<Modele, String> {
    let dossier = app.path().app_config_dir().map_err(|e| e.to_string())?.join("modeles");
    Ok(Modele { chemin: modele(&app), dossier })
}

#[tauri::command(async)]
fn choisir_modele(app: AppHandle, chemin: PathBuf) -> Result<(), String> {
    if !est_modele(&chemin) {
        return Err("Choisis un modèle whisper.cpp (fichier ggml-….bin).".into());
    }
    let config = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&config).map_err(|e| e.to_string())?;
    std::fs::write(config.join("modele.txt"), chemin.to_string_lossy().as_bytes()).map_err(|e| e.to_string())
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

/// Ce que l'app comprend (ou non) des dossiers ajoutés.
#[tauri::command(async)]
fn diagnostiquer(dossiers: Vec<PathBuf>) -> Vec<diagnostic::Rapport> {
    dossiers.iter().map(|d| diagnostic::examiner(d)).collect()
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
    sous_titres::lire(chemin)
}

fn connaissances(kaiwa: &Kaiwa, outils: &Outils, seuil: u8) -> Result<Option<Connaissances>, String> {
    let Some(i) = kaiwa.instantane() else { return Ok(None) };
    let dico = outils.dico.lock().map_err(|e| e.to_string())?;
    Ok(Some(Connaissances::construire(&i, seuil).avec_marques(kaiwa.marques()).avec_expressions(&outils.analyseur, &dico)))
}

struct Compte {
    etat: Savoir,
    fois: usize,
    /// Rang de la première réplique qui emploie le mot.
    premiere: usize,
}

/// Compte les mots d'un épisode par forme et nature (particules et mots non colorés exclus).
fn compter(outils: &Outils, savoir: &Connaissances, repliques: &[sous_titres::Replique]) -> Result<HashMap<(String, String), Compte>, String> {
    let dico = outils.dico.lock().map_err(|e| e.to_string())?;
    let mut compte: HashMap<(String, String), Compte> = HashMap::new();
    for (rang, r) in repliques.iter().enumerate() {
        for ligne in r.texte.lines() {
            for mot in savoir.regrouper(outils.analyseur.analyser(ligne, &|f| dico.existe(f))?) {
                let Some(su) = savoir.etat(&mot, &dico).filter(|s| s.etat != Savoir::Outil) else { continue };
                let base = if mot.suru { format!("{}する", mot.base) } else { mot.base };
                compte.entry((base, mot.nature)).or_insert(Compte { etat: su.etat, fois: 0, premiere: rang }).fois += 1;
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
    /// Écritures en kanji de l'entrée : servent à reconnaître une carte existante.
    formes: Vec<String>,
    /// Première réplique qui emploie le mot, et son début en secondes.
    phrase: String,
    temps: f64,
}

#[derive(Serialize)]
struct Bilan {
    /// Occurrences par état (particules et noms propres exclus).
    total: usize,
    connus: usize,
    encours: usize,
    vus: usize,
    inconnus: usize,
    /// Mots distincts de l'épisode, et ceux qui ne sont ni en carte ni en leçon.
    differents: usize,
    nouveaux: usize,
    /// Mots pas encore connus, les plus fréquents d'abord.
    mots: Vec<MotBilan>,
}

fn nouveaux(compte: &HashMap<(String, String), Compte>) -> usize {
    compte.values().filter(|v| v.etat == Savoir::Inconnu).count()
}

/// Vocabulaire d'un épisode, avant de le regarder ou une fois fini.
#[tauri::command(async)]
fn bilan(outils: State<Outils>, kaiwa: State<Kaiwa>, video: PathBuf, choisis: Option<PathBuf>, seuil: u8) -> Result<Bilan, String> {
    let chemin = choisis
        .filter(|p| p.is_file())
        .or_else(|| candidats(&video).into_iter().next())
        .ok_or("Pas de sous-titres pour cet épisode.")?;
    let savoir = connaissances(&kaiwa, &outils, seuil)?.ok_or("Connecte-toi à Kaiwa (Paramètres) pour faire le bilan.")?;
    let repliques = repliques(&chemin)?;
    let compte = compter(&outils, &savoir, &repliques)?;
    let dico = outils.dico.lock().map_err(|e| e.to_string())?;
    let de = |e: Savoir| compte.values().filter(|v| v.etat == e).map(|v| v.fois).sum::<usize>();
    let (connus, encours, vus, inconnus) = (de(Savoir::Connu), de(Savoir::EnCours), de(Savoir::Vu), de(Savoir::Inconnu));
    let (differents, nouveaux) = (compte.len(), nouveaux(&compte));
    let mut restants: Vec<_> = compte.into_iter().filter(|(_, v)| v.etat != Savoir::Connu).collect();
    restants.sort_by(|a, b| b.1.fois.cmp(&a.1.fois).then_with(|| a.0.cmp(&b.0)));
    let mots = restants
        .into_iter()
        .map(|((base, nature), Compte { etat, fois, premiere })| {
            let radical = base.strip_suffix("する").filter(|r| !r.is_empty());
            let forme = radical.unwrap_or(&base);
            let entree = dico.chercher(forme, &nature, "")?.into_iter().next();
            let lecture = entree.as_ref().and_then(|e| e.kana.first()).filter(|k| **k != forme).map(|k| if radical.is_some() { format!("{k}する") } else { k.clone() }).unwrap_or_default();
            let replique = &repliques[premiere];
            Ok(MotBilan {
                sens: entree.as_ref().and_then(premier_sens),
                formes: entree.map(|e| e.kanji).unwrap_or_default(),
                phrase: replique.texte.split('\n').collect::<Vec<_>>().join(" "),
                temps: replique.debut,
                base,
                lecture,
                etat,
                fois,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok(Bilan { total: connus + encours + vus + inconnus, connus, encours, vus, inconnus, differents, nouveaux, mots })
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
    /// Mots distincts qui ne sont ni en carte ni en leçon.
    nouveaux: usize,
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
            let total: usize = compte.values().map(|v| v.fois).sum();
            if total == 0 {
                return Ok(None);
            }
            let part = |garder: &dyn Fn(Savoir) -> bool| (compte.values().filter(|v| garder(v.etat)).map(|v| v.fois).sum::<usize>() * 100 / total) as u8;
            Ok(Some(Part { connus: part(&|e| e == Savoir::Connu), familiers: part(&|e| matches!(e, Savoir::EnCours | Savoir::Vu)), nouveaux: nouveaux(&compte) }))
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
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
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
            app.manage(jimaku::Jimaku::new(app.path().app_config_dir()?));
            app.manage(serveur::Serveur::new(app.path().app_config_dir()?)?);
            serveur::demarrer(app.handle());
            let taches = Arc::new(Taches::default());
            app.manage(taches.clone());
            let poignee = app.handle().clone();
            std::thread::spawn(move || taches.executer(&poignee));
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
            marquer,
            vignette_video,
            declarer_codecs,
            diagnostiquer,
            a_convertir,
            preparer,
            annuler_taches,
            ia_apercu,
            ia_sous_titres,
            jimaku_etat,
            jimaku_configurer,
            jimaku_effacer,
            extension_etat,
            extension_renouveler,
            etat_taches,
            modele_etat,
            choisir_modele
        ])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de Kaiwa Anime");
}
