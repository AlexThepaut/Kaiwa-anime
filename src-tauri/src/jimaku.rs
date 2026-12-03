//! Client de Jimaku (jimaku.cc), annuaire communautaire de sous-titres japonais.
//!
//! La clé d'API est celle du compte de l'utilisateur : il la colle lui-même dans les Paramètres, elle reste dans un
//! fichier lisible par lui seul et ne repart que vers Jimaku.

use crate::kaiwa::{ecrire, lire};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const ADRESSE: &str = "https://jimaku.cc";
const EXTENSIONS: [&str; 4] = ["srt", "ass", "ssa", "vtt"];
/// Un fichier de sous-titres pèse quelques centaines de ko : au-delà, ce n'en est pas un.
const TAILLE_MAX: u64 = 5 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
struct Fichier {
    cle: String,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct Entree {
    pub id: i64,
    pub name: String,
    pub japanese_name: Option<String>,
    pub english_name: Option<String>,
    pub anilist_id: Option<i64>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct Sous {
    pub name: String,
    pub size: u64,
    pub url: String,
}

pub struct Jimaku {
    dossier: PathBuf,
    base: String,
    agent: ureq::Agent,
}

/// Nom de fichier sûr : jamais de chemin, jamais de caractère de contrôle.
fn nom_sur(nom: &str) -> String {
    let net: String = nom.chars().map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { '_' } else { c }).collect();
    net.trim_matches(['.', ' ']).to_string()
}

/// Empreinte stable (FNV-1a) : distingue deux fichiers de même nom venus d'adresses différentes.
fn empreinte(texte: &str) -> String {
    let h = texte.bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100000001b3));
    format!("{h:016x}")
}

fn extension_permise(nom: &str) -> bool {
    Path::new(nom).extension().and_then(|e| e.to_str()).is_some_and(|e| EXTENSIONS.contains(&e.to_lowercase().as_str()))
}

impl Jimaku {
    pub fn new(dossier: PathBuf) -> Self {
        Self::vers(dossier, ADRESSE.to_string())
    }

    fn vers(dossier: PathBuf, base: String) -> Self {
        let agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(30)))
            .build()
            .into();
        Self { dossier, base: base.trim_end_matches('/').to_string(), agent }
    }

    fn fichier_cle(&self) -> PathBuf {
        self.dossier.join("jimaku.json")
    }

    fn cle(&self) -> Result<String, String> {
        lire::<Fichier>(&self.fichier_cle())
            .map(|f| f.cle)
            .filter(|c| !c.is_empty())
            .ok_or_else(|| "Clé d'API Jimaku absente : colle-la dans les Paramètres.".to_string())
    }

    pub fn configuree(&self) -> bool {
        self.cle().is_ok()
    }

    pub fn configurer(&self, cle: &str) -> Result<(), String> {
        let cle = cle.trim();
        if cle.is_empty() || cle.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err("Clé d'API Jimaku invalide.".into());
        }
        ecrire(&self.fichier_cle(), &Fichier { cle: cle.to_string() })
    }

    pub fn effacer(&self) {
        let _ = std::fs::remove_file(self.fichier_cle());
    }

    fn lire_json<T: for<'a> Deserialize<'a>>(&self, chemin: &str, parametres: &[(&str, String)]) -> Result<T, String> {
        let mut requete = self
            .agent
            .get(format!("{}{chemin}", self.base))
            .header("Authorization", self.cle()?)
            .header("User-Agent", concat!("KaiwaAnime/", env!("CARGO_PKG_VERSION")));
        for (k, v) in parametres {
            requete = requete.query(k, v);
        }
        let mut reponse = requete.call().map_err(|e| format!("Jimaku est injoignable : {e}"))?;
        match reponse.status().as_u16() {
            200..=299 => reponse.body_mut().read_json().map_err(|e| format!("Réponse de Jimaku illisible : {e}")),
            401 => Err("Jimaku a refusé la clé d'API : vérifie-la dans les Paramètres.".into()),
            404 => Err("Introuvable sur Jimaku.".into()),
            429 => {
                let attente = reponse.headers().get("x-ratelimit-reset-after").and_then(|v| v.to_str().ok()).unwrap_or("quelques");
                Err(format!("Trop de requêtes vers Jimaku : réessaie dans {attente} s."))
            }
            statut => Err(format!("Jimaku a répondu par une erreur ({statut}).")),
        }
    }

    /// Séries dont le nom (romaji, anglais ou japonais) ressemble à la recherche.
    pub fn chercher(&self, requete: &str) -> Result<Vec<Entree>, String> {
        let requete = requete.trim();
        if requete.is_empty() {
            return Ok(Vec::new());
        }
        self.lire_json("/api/entries/search", &[("anime", "true".into()), ("query", requete.to_string())])
    }

    /// Fichiers d'une série, ceux d'un seul épisode si on le précise ; les archives ne sont pas proposées.
    pub fn fichiers(&self, id: i64, episode: Option<u32>) -> Result<Vec<Sous>, String> {
        let parametres: Vec<(&str, String)> = episode.map(|e| ("episode", e.to_string())).into_iter().collect();
        let tous: Vec<Sous> = self.lire_json(&format!("/api/entries/{id}/files"), &parametres)?;
        Ok(tous.into_iter().filter(|f| extension_permise(&f.name)).collect())
    }

    /// Télécharge un fichier de sous-titres de Jimaku dans le cache de l'application, s'il n'y est pas déjà.
    pub fn telecharger(&self, url: &str, nom: &str) -> Result<PathBuf, String> {
        // Seules les adresses de Jimaku : l'extension ne doit pas pouvoir faire télécharger n'importe quoi.
        if !url.starts_with(&format!("{}/", self.base)) {
            return Err("Adresse de téléchargement refusée : elle ne vient pas de Jimaku.".into());
        }
        let nom = nom_sur(nom);
        if !extension_permise(&nom) {
            return Err("Seuls les sous-titres .srt, .ass, .ssa et .vtt sont acceptés.".into());
        }
        let chemin = self.dossier.join("jimaku").join(format!("{}-{nom}", empreinte(url)));
        if chemin.is_file() {
            return Ok(chemin);
        }
        let mut reponse = self
            .agent
            .get(url)
            .header("Authorization", self.cle()?)
            .header("User-Agent", concat!("KaiwaAnime/", env!("CARGO_PKG_VERSION")))
            .call()
            .map_err(|e| format!("Jimaku est injoignable : {e}"))?;
        if !(200..=299).contains(&reponse.status().as_u16()) {
            return Err(format!("Téléchargement refusé par Jimaku ({}).", reponse.status().as_u16()));
        }
        let octets = reponse
            .body_mut()
            .with_config()
            .limit(TAILLE_MAX)
            .read_to_vec()
            .map_err(|e| format!("Fichier de sous-titres illisible ou trop gros : {e}"))?;
        std::fs::create_dir_all(chemin.parent().unwrap_or(Path::new("."))).map_err(|e| e.to_string())?;
        std::fs::write(&chemin, octets).map_err(|e| format!("Impossible d'écrire {} : {e}", chemin.display()))?;
        Ok(chemin)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    /// Faux Jimaku : rend les réponses prévues et note les requêtes reçues (chemin, clé, agent).
    fn faux(reponses: Vec<(&'static str, u16, &'static str)>) -> (String, Arc<Mutex<Vec<(String, Option<String>, Option<String>)>>>) {
        let http = tiny_http::Server::http(("127.0.0.1", 0)).unwrap();
        let adresse = format!("http://127.0.0.1:{}", http.server_addr().to_ip().unwrap().port());
        let recu = Arc::new(Mutex::new(Vec::new()));
        let journal = recu.clone();
        std::thread::spawn(move || {
            for r in http.incoming_requests() {
                let (mut cle, mut agent) = (None, None);
                for h in r.headers() {
                    match h.field.as_str().as_str().to_ascii_lowercase().as_str() {
                        "authorization" => cle = Some(h.value.as_str().to_string()),
                        "user-agent" => agent = Some(h.value.as_str().to_string()),
                        _ => {}
                    }
                }
                journal.lock().unwrap().push((r.url().to_string(), cle, agent));
                let (statut, corps) = reponses
                    .iter()
                    .find(|(debut, _, _)| r.url().starts_with(debut))
                    .map_or((404, "{}"), |(_, s, c)| (*s, *c));
                let _ = r.respond(tiny_http::Response::from_string(corps).with_status_code(statut));
            }
        });
        (adresse, recu)
    }

    fn client(base: String, nom: &str) -> Jimaku {
        let dossier = std::env::temp_dir().join(format!("kaiwa-jimaku-{nom}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dossier);
        Jimaku::vers(dossier, base)
    }

    #[test]
    fn cle_gardee_validee_et_effacee() {
        let j = client("http://x".into(), "cle");
        assert!(!j.configuree());
        assert!(j.chercher("a").unwrap_err().contains("Clé d'API"));
        assert!(j.configurer("  ").is_err());
        assert!(j.configurer("a b").is_err());
        j.configurer(" abc123 ").unwrap();
        assert!(j.configuree());
        j.effacer();
        assert!(!j.configuree());
        let _ = std::fs::remove_dir_all(&j.dossier);
    }

    #[test]
    fn recherche_et_fichiers_avec_cle_et_agent() {
        let (base, recu) = faux(vec![
            ("/api/entries/search", 200, r#"[{"id":7,"name":"Shirokuma Cafe","japanese_name":"しろくまカフェ","english_name":"Polar Bear Cafe","anilist_id":10,"flags":{}}]"#),
            ("/api/entries/7/files", 200, r#"[{"name":"Shirokuma Cafe - 01.ass","size":100,"url":"http://x/a","last_modified":"2020-01-01T00:00:00Z"},{"name":"tout.zip","size":9,"url":"http://x/b","last_modified":"2020-01-01T00:00:00Z"}]"#),
        ]);
        let j = client(base, "recherche");
        j.configurer("ma-cle").unwrap();
        let entrees = j.chercher("shirokuma café").unwrap();
        assert_eq!(entrees[0].id, 7);
        assert_eq!(entrees[0].japanese_name.as_deref(), Some("しろくまカフェ"));
        let fichiers = j.fichiers(7, Some(1)).unwrap();
        // L'archive n'est pas proposée.
        assert_eq!(fichiers.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["Shirokuma Cafe - 01.ass"]);
        let journal = recu.lock().unwrap();
        assert!(journal[0].0.contains("query=shirokuma") && journal[0].0.contains("anime=true"));
        assert!(journal[1].0.ends_with("/api/entries/7/files?episode=1"));
        assert!(journal.iter().all(|(_, cle, agent)| cle.as_deref() == Some("ma-cle") && agent.as_deref().is_some_and(|a| a.starts_with("KaiwaAnime/"))));
        let _ = std::fs::remove_dir_all(&j.dossier);
    }

    #[test]
    fn erreurs_lisibles() {
        let (base, _) = faux(vec![("/api/entries/search", 401, "{}"), ("/api/entries/1/files", 429, "{}"), ("/api/entries/2/files", 404, "{}")]);
        let j = client(base, "erreurs");
        j.configurer("k").unwrap();
        assert!(j.chercher("x").unwrap_err().contains("refusé la clé"));
        assert!(j.fichiers(1, None).unwrap_err().contains("Trop de requêtes"));
        assert!(j.fichiers(2, None).unwrap_err().contains("Introuvable"));
        let _ = std::fs::remove_dir_all(&j.dossier);
    }

    #[test]
    fn telechargement_limite_a_jimaku_et_mis_en_cache() {
        let (base, recu) = faux(vec![("/entry/7/download/", 200, "1\n00:00:01,000 --> 00:00:02,000\nこんにちは\n")]);
        let j = client(base.clone(), "telechargement");
        j.configurer("k").unwrap();
        let url = format!("{base}/entry/7/download/ep01.srt");
        // Ailleurs que Jimaku, ou autre chose que des sous-titres : refusé sans aucun appel réseau.
        assert!(j.telecharger("https://evil.example/ep01.srt", "ep01.srt").unwrap_err().contains("ne vient pas de Jimaku"));
        assert!(j.telecharger(&format!("{base}.evil.example/x.srt"), "x.srt").is_err());
        assert!(j.telecharger(&url, "archive.zip").unwrap_err().contains("Seuls les sous-titres"));
        assert!(recu.lock().unwrap().is_empty());
        let p = j.telecharger(&url, "ep01.srt").unwrap();
        assert!(std::fs::read_to_string(&p).unwrap().contains("こんにちは"));
        // Le nom ne peut pas sortir du cache.
        let piege = j.telecharger(&url, "../../evil.srt").unwrap();
        assert!(piege.starts_with(j.dossier.join("jimaku")));
        // Deuxième demande : lue dans le cache.
        let avant = recu.lock().unwrap().len();
        assert_eq!(j.telecharger(&url, "ep01.srt").unwrap(), p);
        assert_eq!(recu.lock().unwrap().len(), avant);
        let _ = std::fs::remove_dir_all(&j.dossier);
    }
}
