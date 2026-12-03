//! Serveur local pour l'extension Chrome : l'app reste le moteur (analyse, dictionnaire, IA, Kaiwa),
//! l'extension n'affiche que le résultat.
//!
//! Garde-fous : écoute sur 127.0.0.1 seulement, jeton d'appairage obligatoire, et refus de toute requête dont
//! l'origine n'est pas une extension (une page web ne peut donc pas s'en servir, même par rebond DNS).

use crate::jimaku::Jimaku;
use crate::kaiwa::{ecrire, lire, Kaiwa};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::Read;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager};

/// Premier port essayé ; les suivants servent si celui-ci est pris.
pub const PORT_DEPART: u16 = 47653;
const ESSAIS: u16 = 10;
const CORPS_MAX: u64 = 1 << 20;

#[derive(Serialize, Deserialize)]
struct Fichier {
    jeton: String,
}

pub struct Serveur {
    fichier: PathBuf,
    jeton: Arc<Mutex<String>>,
    port: Mutex<Option<u16>>,
}

#[derive(Serialize)]
pub struct EtatServeur {
    port: Option<u16>,
    jeton: String,
}

fn nouveau_jeton() -> Result<String, String> {
    let mut octets = [0u8; 24];
    getrandom::fill(&mut octets).map_err(|e| format!("Pas de hasard disponible : {e}"))?;
    Ok(octets.iter().map(|o| format!("{o:02x}")).collect())
}

impl Serveur {
    pub fn new(dossier: PathBuf) -> Result<Self, String> {
        let fichier = dossier.join("extension.json");
        let jeton = match lire::<Fichier>(&fichier).map(|f| f.jeton).filter(|j| j.len() >= 32) {
            Some(j) => j,
            None => {
                let j = nouveau_jeton()?;
                ecrire(&fichier, &Fichier { jeton: j.clone() })?;
                j
            }
        };
        Ok(Self { fichier, jeton: Arc::new(Mutex::new(jeton)), port: Mutex::new(None) })
    }

    pub fn etat(&self) -> EtatServeur {
        EtatServeur {
            port: *self.port.lock().unwrap_or_else(|e| e.into_inner()),
            jeton: self.jeton.lock().unwrap_or_else(|e| e.into_inner()).clone(),
        }
    }

    /// Remplace le jeton : l'extension déjà appairée est alors refusée.
    pub fn renouveler(&self) -> Result<EtatServeur, String> {
        let j = nouveau_jeton()?;
        ecrire(&self.fichier, &Fichier { jeton: j.clone() })?;
        *self.jeton.lock().unwrap_or_else(|e| e.into_inner()) = j;
        Ok(self.etat())
    }
}

/// Une requête, réduite à ce dont la décision a besoin.
pub struct Requete {
    pub methode: String,
    pub chemin: String,
    pub host: Option<String>,
    pub origine: Option<String>,
    pub autorisation: Option<String>,
    pub corps: Vec<u8>,
}

pub struct Reponse {
    pub statut: u16,
    pub corps: Value,
    /// Origine à autoriser en retour (CORS), jamais autre chose qu'une extension.
    pub origine: Option<String>,
}

/// Comparaison sans court-circuit, pour ne pas révéler le jeton par le temps de réponse.
fn egaux(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub type Executeur = dyn Fn(&str, Value) -> Option<Result<Value, String>> + Send + Sync;

/// Décide de la réponse. `executer` fait le travail d'une route et rend `None` si elle n'existe pas.
pub fn traiter(req: &Requete, jeton: &str, port: u16, executer: &Executeur) -> Reponse {
    let refus = |statut: u16, message: &str| Reponse { statut, corps: json!({ "erreur": message }), origine: None };
    let hotes = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    if !req.host.as_ref().is_some_and(|h| hotes.contains(h)) {
        return refus(403, "Adresse refusée.");
    }
    if req.origine.as_ref().is_some_and(|o| !o.starts_with("chrome-extension://")) {
        return refus(403, "Seule l'extension peut appeler l'application.");
    }
    let origine = req.origine.clone();
    let avec = |mut r: Reponse| {
        r.origine = origine.clone();
        r
    };
    if req.methode == "OPTIONS" {
        return avec(Reponse { statut: 204, corps: Value::Null, origine: None });
    }
    let chemin = req.chemin.split('?').next().unwrap_or("");
    if req.methode == "GET" && chemin == "/api/ping" {
        return avec(Reponse { statut: 200, corps: json!({ "app": "kaiwa-anime", "version": env!("CARGO_PKG_VERSION") }), origine: None });
    }
    let autorise = req.autorisation.as_deref().and_then(|a| a.strip_prefix("Bearer ")).is_some_and(|t| egaux(t, jeton));
    if !autorise {
        return avec(refus(401, "Jeton manquant ou invalide : appaire l'extension dans les Paramètres."));
    }
    let Some(nom) = chemin.strip_prefix("/api/").filter(|n| !n.is_empty() && !n.contains('/')) else {
        return avec(refus(404, "Route inconnue."));
    };
    if req.methode != "POST" {
        return avec(refus(405, "Méthode non permise."));
    }
    let entree: Value = if req.corps.is_empty() {
        json!({})
    } else {
        match serde_json::from_slice(&req.corps) {
            Ok(v) => v,
            Err(_) => return avec(refus(400, "Corps JSON illisible.")),
        }
    };
    avec(match executer(nom, entree) {
        None => refus(404, "Route inconnue."),
        Some(Ok(v)) => Reponse { statut: 200, corps: v, origine: None },
        Some(Err(e)) => refus(400, &e),
    })
}

fn en_tete(nom: &str, valeur: &str) -> Option<tiny_http::Header> {
    tiny_http::Header::from_bytes(nom.as_bytes(), valeur.as_bytes()).ok()
}

fn servir_une(mut requete: tiny_http::Request, port: u16, jeton: &Mutex<String>, executer: &Executeur) {
    let (mut host, mut origine, mut autorisation) = (None, None, None);
    for h in requete.headers() {
        let champ = match h.field.as_str().as_str().to_ascii_lowercase().as_str() {
            "host" => &mut host,
            "origin" => &mut origine,
            "authorization" => &mut autorisation,
            _ => continue,
        };
        *champ = Some(h.value.as_str().to_string());
    }
    let mut corps = Vec::new();
    let trop_gros = requete.as_reader().take(CORPS_MAX + 1).read_to_end(&mut corps).map_or(true, |n| n as u64 > CORPS_MAX);
    let req = Requete {
        methode: requete.method().as_str().to_uppercase(),
        chemin: requete.url().to_string(),
        host,
        origine,
        autorisation,
        corps,
    };
    let reponse = if trop_gros {
        Reponse { statut: 413, corps: json!({ "erreur": "Requête trop grande." }), origine: None }
    } else {
        let j = jeton.lock().unwrap_or_else(|e| e.into_inner()).clone();
        traiter(&req, &j, port, executer)
    };
    // Seul « 204 » n'a pas de corps : une réponse `null` (rien en cache) doit rester du JSON valide.
    let texte = if reponse.statut == 204 { String::new() } else { reponse.corps.to_string() };
    let mut sortie = tiny_http::Response::from_string(texte).with_status_code(reponse.statut);
    for h in [en_tete("Content-Type", "application/json; charset=utf-8"), en_tete("Cache-Control", "no-store"), en_tete("Vary", "Origin")].into_iter().flatten() {
        sortie.add_header(h);
    }
    if let Some(o) = &reponse.origine {
        for h in [
            en_tete("Access-Control-Allow-Origin", o),
            en_tete("Access-Control-Allow-Headers", "authorization, content-type"),
            en_tete("Access-Control-Allow-Methods", "GET, POST, OPTIONS"),
        ]
        .into_iter()
        .flatten()
        {
            sortie.add_header(h);
        }
    }
    let _ = requete.respond(sortie);
}

/// Sert les requêtes tant que le serveur vit ; une requête lente (IA) ne bloque pas les autres.
pub fn servir(http: tiny_http::Server, port: u16, jeton: Arc<Mutex<String>>, executer: Arc<Executeur>) {
    for requete in http.incoming_requests() {
        let (jeton, executer) = (jeton.clone(), executer.clone());
        std::thread::spawn(move || servir_une(requete, port, &jeton, &*executer));
    }
}

fn arg<T: for<'a> Deserialize<'a>>(v: Value) -> Result<T, String> {
    serde_json::from_value(v).map_err(|e| format!("Paramètres invalides : {e}"))
}

fn rendre<T: Serialize>(r: Result<T, String>) -> Result<Value, String> {
    r.and_then(|x| serde_json::to_value(x).map_err(|e| e.to_string()))
}

/// Les routes de l'application : les mêmes fonctions que les commandes de la fenêtre.
fn executer_app(app: &AppHandle, nom: &str, v: Value) -> Option<Result<Value, String>> {
    #[derive(Deserialize)]
    struct Texte {
        texte: String,
    }
    #[derive(Deserialize)]
    struct Mot {
        forme: String,
        nature: String,
        #[serde(default)]
        lecture: String,
    }
    #[derive(Deserialize)]
    struct Explication {
        serie: String,
        #[serde(default)]
        avant: Vec<String>,
        phrase: String,
        #[serde(default)]
        apres: Vec<String>,
        #[serde(default)]
        cache_seul: bool,
        refaire: Option<bool>,
    }
    #[derive(Deserialize)]
    struct Seuil {
        seuil: u8,
    }
    #[derive(Deserialize)]
    struct Recherche {
        requete: String,
    }
    #[derive(Deserialize)]
    struct Episode {
        id: i64,
        episode: Option<u32>,
    }
    #[derive(Deserialize)]
    struct Telechargement {
        url: String,
        nom: String,
        seuil: u8,
    }
    Some(match nom {
        "jimaku_chercher" => arg::<Recherche>(v).and_then(|a| rendre(app.state::<Jimaku>().chercher(&a.requete))),
        "jimaku_fichiers" => arg::<Episode>(v).and_then(|a| rendre(app.state::<Jimaku>().fichiers(a.id, a.episode))),
        // Télécharge puis analyse : l'extension reçoit les répliques prêtes à afficher, jamais un chemin de fichier.
        "jimaku_charger" => arg::<Telechargement>(v).and_then(|a| {
            let chemin = app.state::<Jimaku>().telecharger(&a.url, &a.nom)?;
            rendre(crate::charger_sous_titres(app.state(), app.state(), chemin, a.seuil))
        }),
        "etat" => rendre(Ok(app.state::<Kaiwa>().etat())),
        "analyser" => arg::<Texte>(v).and_then(|a| rendre(crate::analyser_phrase(app.state(), app.state(), a.texte))),
        "chercher" => arg::<Mot>(v).and_then(|a| rendre(crate::chercher(app.state(), a.forme, a.nature, a.lecture))),
        "expliquer" => arg::<Explication>(v).and_then(|a| {
            rendre(crate::expliquer(app.state(), a.serie, a.avant, a.phrase, a.apres, a.cache_seul, a.refaire))
        }),
        "connaissances" => arg::<Seuil>(v).and_then(|a| rendre(Ok(crate::connaissances_resume(app.state(), a.seuil)))),
        "ajouter_carte" => arg(v).and_then(|carte| rendre(crate::ajouter_carte(app.state(), carte))),
        _ => return None,
    })
}

/// Lance le serveur sur le premier port libre ; sans port libre, l'app fonctionne sans l'extension.
pub fn demarrer(app: &AppHandle) {
    let serveur = app.state::<Serveur>();
    let Some((http, port)) = (PORT_DEPART..PORT_DEPART + ESSAIS)
        .find_map(|p| tiny_http::Server::http(("127.0.0.1", p)).ok().map(|s| (s, p)))
    else {
        eprintln!("Serveur de l'extension : aucun port libre entre {PORT_DEPART} et {}.", PORT_DEPART + ESSAIS - 1);
        return;
    };
    *serveur.port.lock().unwrap_or_else(|e| e.into_inner()) = Some(port);
    let jeton = serveur.jeton.clone();
    let poignee = app.clone();
    let executer: Arc<Executeur> = Arc::new(move |nom, v| executer_app(&poignee, nom, v));
    std::thread::spawn(move || servir(http, port, jeton, executer));
}

#[cfg(test)]
mod tests {
    use super::*;

    const J: &str = "jeton-de-test-assez-long-0123456789";

    fn faux(nom: &str, v: Value) -> Option<Result<Value, String>> {
        match nom {
            "echo" => Some(Ok(v)),
            "echec" => Some(Err("raté".into())),
            "rien" => Some(Ok(Value::Null)),
            _ => None,
        }
    }

    fn requete(methode: &str, chemin: &str, origine: Option<&str>, jeton: Option<&str>, corps: &str) -> Requete {
        Requete {
            methode: methode.into(),
            chemin: chemin.into(),
            host: Some("127.0.0.1:47653".into()),
            origine: origine.map(str::to_string),
            autorisation: jeton.map(|j| format!("Bearer {j}")),
            corps: corps.as_bytes().to_vec(),
        }
    }

    fn rep(r: &Requete) -> Reponse {
        traiter(r, J, 47653, &faux)
    }

    const EXT: Option<&str> = Some("chrome-extension://abcdef");

    #[test]
    fn jeton_origine_et_adresse() {
        assert_eq!(rep(&requete("POST", "/api/echo", EXT, None, "{}")).statut, 401);
        assert_eq!(rep(&requete("POST", "/api/echo", EXT, Some("faux"), "{}")).statut, 401);
        // Une page web ne passe pas, même avec le bon jeton.
        assert_eq!(rep(&requete("POST", "/api/echo", Some("https://evil.example"), Some(J), "{}")).statut, 403);
        let mut rebond = requete("POST", "/api/echo", None, Some(J), "{}");
        rebond.host = Some("evil.example:47653".into());
        assert_eq!(rep(&rebond).statut, 403);
        rebond.host = None;
        assert_eq!(rep(&rebond).statut, 403);
        let bonne = rep(&requete("POST", "/api/echo", EXT, Some(J), r#"{"a":1}"#));
        assert_eq!((bonne.statut, bonne.corps, bonne.origine.as_deref()), (200, json!({"a": 1}), EXT));
    }

    #[test]
    fn ping_preflight_et_erreurs() {
        let ping = rep(&requete("GET", "/api/ping", EXT, None, ""));
        assert_eq!((ping.statut, ping.corps["app"].as_str()), (200, Some("kaiwa-anime")));
        assert_eq!(rep(&requete("OPTIONS", "/api/echo", EXT, None, "")).statut, 204);
        assert_eq!(rep(&requete("POST", "/api/inconnue", EXT, Some(J), "{}")).statut, 404);
        assert_eq!(rep(&requete("POST", "/api/a/b", EXT, Some(J), "{}")).statut, 404);
        assert_eq!(rep(&requete("GET", "/api/echo", EXT, Some(J), "")).statut, 405);
        assert_eq!(rep(&requete("POST", "/api/echo", EXT, Some(J), "pas du json")).statut, 400);
        let e = rep(&requete("POST", "/api/echec", EXT, Some(J), ""));
        assert_eq!((e.statut, e.corps["erreur"].as_str()), (400, Some("raté")));
    }

    #[test]
    fn jeton_cree_puis_renouvele() {
        let dossier = std::env::temp_dir().join(format!("kaiwa-serveur-{}", std::process::id()));
        let s = Serveur::new(dossier.clone()).unwrap();
        let premier = s.etat().jeton;
        assert!(premier.len() >= 32);
        // Relu à l'identique au lancement suivant.
        assert_eq!(Serveur::new(dossier.clone()).unwrap().etat().jeton, premier);
        let second = s.renouveler().unwrap().jeton;
        assert_ne!(second, premier);
        assert_eq!(Serveur::new(dossier.clone()).unwrap().etat().jeton, second);
        std::fs::remove_dir_all(dossier).unwrap();
    }

    #[test]
    fn de_bout_en_bout_sur_le_reseau() {
        let http = tiny_http::Server::http(("127.0.0.1", 0)).unwrap();
        let port = http.server_addr().to_ip().unwrap().port();
        let jeton = Arc::new(Mutex::new(J.to_string()));
        std::thread::spawn(move || servir(http, port, jeton, Arc::new(faux)));
        let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
        let url = format!("http://127.0.0.1:{port}/api/echo");
        let mut ok = agent
            .post(&url)
            .header("Authorization", &format!("Bearer {J}"))
            .header("Origin", "chrome-extension://abcdef")
            .send(r#"{"x":"é"}"#)
            .unwrap();
        assert_eq!(ok.status().as_u16(), 200);
        assert_eq!(ok.headers().get("access-control-allow-origin").unwrap(), "chrome-extension://abcdef");
        assert_eq!(ok.body_mut().read_json::<Value>().unwrap(), json!({"x": "é"}));
        let mut rien = agent.post(&url.replace("echo", "rien")).header("Authorization", &format!("Bearer {J}")).send("{}").unwrap();
        assert_eq!(rien.body_mut().read_json::<Value>().unwrap(), Value::Null);
        let refuse = agent.post(&url).header("Origin", "https://evil.example").header("Authorization", &format!("Bearer {J}")).send("{}").unwrap();
        assert_eq!(refuse.status().as_u16(), 403);
        assert!(refuse.headers().get("access-control-allow-origin").is_none());
    }
}
