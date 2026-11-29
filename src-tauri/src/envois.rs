//! « ＋ flashcard » : file d'envoi locale vers les cartes de Kaiwa.
//!
//! Règle absolue : une carte existante n'est jamais écrasée. On crée la carte si le mot n'en a pas ; sinon on ajoute
//! seulement la phrase d'exemple (colonne `extra`), sans toucher à la boîte ni aux dates de révision.
//! Rejouer un envoi ne change rien : l'opération est idempotente.

use crate::analyse::{a_un_kanji, en_hiragana};
use crate::connaissances::{variantes, Carte};
use crate::kaiwa::{ecrire, lire, maintenant, Kaiwa};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const EXEMPLES_MAX: usize = 20;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NouvelleCarte {
    /// Forme du dictionnaire.
    pub jp: String,
    /// Lecture en kana, vide si le mot s'écrit déjà en kana.
    pub lecture: String,
    pub fr: String,
    /// Écritures en kanji de l'entrée choisie : servent à reconnaître une carte existante.
    #[serde(default)]
    pub formes: Vec<String>,
    pub phrase: String,
    pub episode: String,
    /// Position dans la vidéo, en secondes.
    pub temps: f64,
    /// Date locale du clic (AAAA-MM-JJ) : première révision.
    pub jour: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Envoi {
    /// Compte pour lequel le mot a été ajouté : jamais envoyé à un autre.
    email: String,
    carte: NouvelleCarte,
    erreur: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Statut {
    Creee,
    PhraseAjoutee,
    DejaPresente,
    EnAttente,
}

#[derive(Debug, Serialize)]
pub struct Issue {
    pub statut: Statut,
    /// Mot de la carte concernée (celle qui existait peut s'écrire autrement).
    pub jp: String,
    /// Pourquoi l'envoi attend.
    pub erreur: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Attente {
    pub nombre: usize,
    pub erreur: Option<String>,
}

/// Identifiant d'une carte tel que Kaiwa le calcule : `w_` + UTF-8 en hexadécimal.
pub fn identifiant(jp: &str) -> String {
    jp.bytes().fold("w_".to_string(), |s, o| s + &format!("{o:02x}"))
}

fn cles(texte: &str) -> Vec<String> {
    variantes(texte)
        .into_iter()
        .map(|v| {
            // « 勉強 » et « 勉強する » sont la même carte.
            let radical = v.strip_suffix("する").filter(|r| r.chars().count() >= 2).map(str::to_string);
            en_hiragana(&radical.unwrap_or(v))
        })
        .collect()
}

fn commun(a: &[String], b: &[String]) -> bool {
    a.iter().any(|x| b.contains(x))
}

/// La carte de Kaiwa qui porte déjà ce mot, s'il y en a une.
fn existante<'a>(cartes: &'a [Value], nouvelle: &NouvelleCarte) -> Option<&'a Value> {
    let id = identifiant(&nouvelle.jp);
    let jp = cles(&nouvelle.jp);
    let formes: Vec<String> = nouvelle.formes.iter().flat_map(|f| cles(f)).collect();
    let lecture = cles(&nouvelle.lecture);
    let texte = |c: &Value| c["jp"].as_str().unwrap_or("").to_string();
    cartes
        .iter()
        .find(|c| c["id"] == id)
        .or_else(|| cartes.iter().find(|c| commun(&cles(&texte(c)), &jp)))
        .or_else(|| cartes.iter().find(|c| commun(&cles(&texte(c)), &formes)))
        // Carte écrite en kana, mot rencontré en kanji.
        .or_else(|| cartes.iter().find(|c| a_un_kanji(&nouvelle.jp) && !a_un_kanji(&texte(c)) && commun(&cles(&texte(c)), &lecture)))
}

fn exemple(c: &NouvelleCarte) -> Value {
    json!({ "phrase": c.phrase, "episode": c.episode, "temps": c.temps.round() as i64, "jour": c.jour })
}

/// `extra` avec la phrase en plus, ou `None` si elle y est déjà.
fn avec_exemple(extra: &Value, c: &NouvelleCarte) -> Option<Value> {
    let mut objet = extra.as_object().cloned().unwrap_or_default();
    let mut exemples = objet.get("exemples").and_then(Value::as_array).cloned().unwrap_or_default();
    if objet.get("ex").and_then(Value::as_str) == Some(&c.phrase) || exemples.iter().any(|e| e["phrase"] == c.phrase) {
        return None;
    }
    exemples.push(exemple(c));
    let trop = exemples.len().saturating_sub(EXEMPLES_MAX);
    exemples.drain(..trop);
    objet.insert("exemples".into(), Value::Array(exemples));
    Some(Value::Object(objet))
}

/// Un échec : `Passager` (réseau, session) laisse l'envoi tel quel, `Refus` note ce que Kaiwa a répondu.
enum Echec {
    Passager(String),
    Refus(String),
}

fn verifier(statut: u16) -> Result<(), Echec> {
    match statut {
        200..=299 => Ok(()),
        401 | 429 | 500..=599 => Err(Echec::Passager(format!("Kaiwa a répondu {statut}, nouvel essai plus tard."))),
        _ => Err(Echec::Refus(format!("Kaiwa a refusé l'envoi ({statut})."))),
    }
}

impl Kaiwa {
    /// Envoie une carte : création, ou ajout de la phrase à la carte existante.
    fn transmettre(&self, c: &NouvelleCarte) -> Result<(Statut, String, u8), Echec> {
        // Quelques essais : la carte peut changer (révision dans Kaiwa) entre la lecture et l'écriture.
        for _ in 0..3 {
            let cartes = self.lignes("flashcards?select=id,jp,reading,box,extra,updated_at&order=id").map_err(Echec::Passager)?;
            let Some(ancienne) = existante(&cartes, c) else {
                let (statut, utilisateur) = self.requete("GET", "/auth/v1/user", None, None).map_err(Echec::Passager)?;
                verifier(statut)?;
                let Some(utilisateur) = utilisateur["id"].as_str() else { return Err(Echec::Passager("Compte Kaiwa illisible.".into())) };
                let mut extra = json!({ "ex": c.phrase });
                extra["exemples"] = json!([exemple(c)]);
                let ligne = json!({
                    "user_id": utilisateur, "id": identifiant(&c.jp), "jp": c.jp, "reading": c.lecture, "fr": c.fr,
                    "box": 1, "streak": 0, "lapses": 0, "source": "video", "next_review": c.jour, "extra": extra,
                });
                // « ignore-duplicates » : si la carte est apparue entre-temps, rien n'est écrit.
                let (statut, v) = self
                    .requete("POST", "/rest/v1/flashcards?on_conflict=user_id,id", Some("resolution=ignore-duplicates,return=representation"), Some(&ligne))
                    .map_err(Echec::Passager)?;
                verifier(statut)?;
                if v.as_array().is_some_and(|a| !a.is_empty()) {
                    return Ok((Statut::Creee, c.jp.clone(), 1));
                }
                continue;
            };
            let jp = ancienne["jp"].as_str().unwrap_or(&c.jp).to_string();
            let boite = ancienne["box"].as_u64().unwrap_or(1) as u8;
            let Some(extra) = avec_exemple(&ancienne["extra"], c) else { return Ok((Statut::DejaPresente, jp, boite)) };
            let (Some(id), Some(version)) = (ancienne["id"].as_str(), ancienne["updated_at"].as_str()) else {
                return Err(Echec::Refus("Carte existante illisible.".into()));
            };
            // Seule la colonne `extra` est écrite, et seulement si la carte n'a pas changé depuis la lecture.
            let chemin = format!("/rest/v1/flashcards?id=eq.{id}&updated_at=eq.{}", version.replace('+', "%2B"));
            let (statut, v) = self.requete("PATCH", &chemin, Some("return=representation"), Some(&json!({ "extra": extra }))).map_err(Echec::Passager)?;
            verifier(statut)?;
            if v.as_array().is_some_and(|a| !a.is_empty()) {
                return Ok((Statut::PhraseAjoutee, jp, boite));
            }
        }
        Err(Echec::Passager("La carte change en même temps dans Kaiwa, nouvel essai plus tard.".into()))
    }

    fn file(&self) -> Vec<Envoi> {
        lire(&self.fichier("envois.json")).unwrap_or_default()
    }

    /// Met la carte en file puis tente l'envoi. Hors ligne, elle y reste.
    pub fn ajouter_carte(&self, carte: NouvelleCarte) -> Result<Issue, String> {
        if carte.jp.trim().is_empty() || carte.fr.trim().is_empty() {
            return Err("Il manque le mot ou son sens.".into());
        }
        let email = self.etat().email.ok_or("Relie d'abord Kaiwa (accueil → Paramètres).")?;
        {
            let _seul = self.envoi.lock().map_err(|e| e.to_string())?;
            let mut file = self.file();
            file.retain(|e| !(e.email == email && e.carte.jp == carte.jp && e.carte.phrase == carte.phrase));
            file.push(Envoi { email, carte: carte.clone(), erreur: None });
            ecrire(&self.fichier("envois.json"), &file)?;
        }
        let issue = self.envoyer()?.into_iter().find(|(c, _)| c.jp == carte.jp && c.phrase == carte.phrase).map(|(_, i)| i);
        Ok(issue.unwrap_or(Issue { statut: Statut::EnAttente, jp: carte.jp, erreur: None }))
    }

    /// Envoie ce qui attend pour le compte connecté.
    pub fn envoyer(&self) -> Result<Vec<(NouvelleCarte, Issue)>, String> {
        let _seul = self.envoi.lock().map_err(|e| e.to_string())?;
        let Some(email) = self.etat().email else { return Ok(Vec::new()) };
        let mut reste = Vec::new();
        let mut issues = Vec::new();
        let mut coupe: Option<String> = None;
        for mut e in self.file() {
            if e.email != email {
                reste.push(e);
                continue;
            }
            let resultat = match &coupe {
                Some(m) => Err(Echec::Passager(m.clone())),
                None => self.transmettre(&e.carte),
            };
            match resultat {
                Ok((statut, jp, boite)) => {
                    if statut == Statut::Creee {
                        self.noter(Carte { jp: jp.clone(), reading: e.carte.lecture.clone(), r#box: boite, fr: e.carte.fr.clone() })?;
                    }
                    issues.push((e.carte, Issue { statut, jp, erreur: None }));
                }
                Err(echec) => {
                    let message = match echec {
                        Echec::Passager(m) => {
                            // Inutile d'insister : la suite attendra aussi.
                            coupe = Some(m.clone());
                            m
                        }
                        Echec::Refus(m) => m,
                    };
                    e.erreur = Some(message.clone());
                    issues.push((e.carte.clone(), Issue { statut: Statut::EnAttente, jp: e.carte.jp.clone(), erreur: Some(message) }));
                    reste.push(e);
                }
            }
        }
        if !issues.is_empty() {
            ecrire(&self.fichier("envois.json"), &reste)?;
        }
        Ok(issues)
    }

    /// Ajoute la carte créée à la copie locale, pour que le mot change de couleur sans tout relire.
    fn noter(&self, carte: Carte) -> Result<(), String> {
        if let Some(mut i) = self.instantane() {
            i.cartes.push(carte);
            i.le = maintenant();
            ecrire(&self.fichier("connaissances.json"), &i)?;
        }
        Ok(())
    }

    pub fn attente(&self) -> Attente {
        let email = self.etat().email;
        let file: Vec<Envoi> = self.file().into_iter().filter(|e| Some(&e.email) == email.as_ref()).collect();
        Attente { nombre: file.len(), erreur: file.iter().rev().find_map(|e| e.erreur.clone()) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::kaiwa::tests::{client, serveur};

    const SESSION: (u16, &str) = (200, r#"{"access_token":"a1","refresh_token":"r1","expires_in":3600,"user":{"email":"a@b.fr"}}"#);

    fn carte() -> NouvelleCarte {
        NouvelleCarte {
            jp: "食べる".into(),
            lecture: "たべる".into(),
            fr: "manger".into(),
            formes: vec!["食べる".into(), "喰べる".into()],
            phrase: "笹を食べる".into(),
            episode: "Shirokuma Cafe - 01".into(),
            temps: 198.4,
            jour: "2026-11-29".into(),
        }
    }

    fn connecte(reponses: Vec<(u16, &'static str)>, nom: &str) -> (Kaiwa, std::sync::mpsc::Receiver<String>) {
        let (url, recu) = serveur([vec![SESSION], reponses].concat());
        let k = client(url, nom);
        k.verifier("a@b.fr", "123456").unwrap();
        recu.recv().unwrap();
        (k, recu)
    }

    fn corps(requete: &str) -> Value {
        serde_json::from_str(&requete[requete.find(['{', '[']).unwrap()..]).unwrap()
    }

    #[test]
    fn identifiant_comme_kaiwa() {
        assert_eq!(identifiant("〜頃"), "w_e3809ce9a083");
    }

    #[test]
    fn reconnait_une_carte_ecrite_autrement() {
        let cartes = [json!({ "id": "x", "jp": "たべる" }), json!({ "id": "y", "jp": "勉強する" })];
        assert_eq!(existante(&cartes, &carte()).unwrap()["id"], "x");
        let mut c = carte();
        (c.jp, c.lecture, c.formes) = ("勉強".into(), "べんきょう".into(), vec!["勉強".into()]);
        assert_eq!(existante(&cartes, &c).unwrap()["id"], "y");
        (c.jp, c.lecture, c.formes) = ("飲む".into(), "のむ".into(), vec!["飲む".into()]);
        assert!(existante(&cartes, &c).is_none());
        // Homophones écrits en kanji : ce sont deux mots.
        let cartes = [json!({ "id": "z", "jp": "橋" })];
        (c.jp, c.lecture, c.formes) = ("箸".into(), "はし".into(), vec!["箸".into()]);
        assert!(existante(&cartes, &c).is_none());
    }

    #[test]
    fn cree_la_carte_quand_le_mot_n_en_a_pas() {
        let (k, recu) = connecte(vec![(200, "[]"), (200, r#"{"id":"u-1"}"#), (201, r#"[{"id":"w"}]"#)], "creation");
        assert_eq!(k.ajouter_carte(carte()).unwrap().statut, Statut::Creee);
        recu.recv().unwrap();
        recu.recv().unwrap();
        let envoi = recu.recv().unwrap();
        assert!(envoi.starts_with("POST /rest/v1/flashcards?on_conflict=user_id,id"), "{envoi}");
        assert!(envoi.to_lowercase().contains("resolution=ignore-duplicates"));
        let ligne = corps(&envoi);
        assert_eq!((ligne["source"].as_str(), ligne["box"].as_u64(), ligne["user_id"].as_str()), (Some("video"), Some(1), Some("u-1")));
        assert_eq!(ligne["extra"]["exemples"][0]["episode"], "Shirokuma Cafe - 01");
        assert_eq!(k.attente().nombre, 0);
    }

    #[test]
    fn carte_existante_seule_la_phrase_est_ajoutee() {
        let avant = r#"[{"id":"w_x","jp":"食べる","box":5,"extra":{"wOk":2},"updated_at":"2026-11-20T10:00:00+00:00"}]"#;
        let apres = r#"[{"id":"w_x","jp":"食べる","box":5,"extra":{"wOk":3},"updated_at":"2026-11-21T10:00:00+00:00"}]"#;
        // La première écriture ne trouve plus la version lue (révision entre-temps) : on relit.
        let (k, recu) = connecte(vec![(200, avant), (200, "[]"), (200, apres), (200, r#"[{"id":"w_x"}]"#)], "ajout");
        assert_eq!(k.ajouter_carte(carte()).unwrap().statut, Statut::PhraseAjoutee);
        recu.recv().unwrap();
        let premiere = recu.recv().unwrap();
        assert!(premiere.starts_with("PATCH /rest/v1/flashcards?id=eq.w_x&updated_at=eq.2026-11-20T10:00:00%2B00:00"), "{premiere}");
        recu.recv().unwrap();
        let ecrit = corps(&recu.recv().unwrap());
        // Ni boîte, ni dates, ni sens : seulement `extra`, où rien n'est perdu.
        assert_eq!(ecrit.as_object().unwrap().keys().collect::<Vec<_>>(), ["extra"]);
        assert_eq!((ecrit["extra"]["wOk"].as_u64(), ecrit["extra"]["exemples"][0]["phrase"].as_str()), (Some(3), Some("笹を食べる")));
    }

    #[test]
    fn rejouer_ne_change_rien() {
        let (k, recu) = connecte(vec![(200, r#"[{"id":"w_x","jp":"食べる","box":2,"extra":{"ex":"笹を食べる"},"updated_at":"t"}]"#)], "rejeu");
        assert_eq!(k.ajouter_carte(carte()).unwrap().statut, Statut::DejaPresente);
        assert!(recu.recv().unwrap().starts_with("GET /rest/v1/flashcards"));
        assert!(recu.try_recv().is_err());
    }

    #[test]
    fn en_cas_de_panne_le_mot_attend() {
        let (k, _recu) = connecte(vec![(503, "{}")], "panne");
        let issue = k.ajouter_carte(carte()).unwrap();
        assert_eq!(issue.statut, Statut::EnAttente);
        assert!(issue.erreur.is_some());
        // Ajouter deux fois le même mot et la même phrase ne fait qu'un envoi.
        assert_eq!(k.ajouter_carte(carte()).unwrap().statut, Statut::EnAttente);
        assert_eq!(k.attente().nombre, 1);
        // La déconnexion ne perd pas la file ; elle attend le retour de ce compte.
        k.deconnecter();
        assert_eq!(k.attente().nombre, 0);
        assert!(k.envoyer().unwrap().is_empty());
        assert_eq!(k.file().len(), 1);
    }
}
