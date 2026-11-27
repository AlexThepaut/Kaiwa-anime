//! Recherche dans la base JMdict construite par `scripts/construire-dico.mjs`.

use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Serialize, Deserialize)]
pub struct Sens {
    pub pos: Vec<String>,
    pub misc: Vec<String>,
    pub gloss: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Entree {
    pub kanji: Vec<String>,
    pub kana: Vec<String>,
    pub fr: Vec<Sens>,
    pub en: Vec<Sens>,
}

pub struct Dictionnaire(Connection);

/// Verbe godan dont `forme` serait le potentiel (泳げる → 泳ぐ), que JMdict ne liste pas toujours.
pub fn sans_potentiel(forme: &str) -> Option<String> {
    let mut lettres: Vec<char> = forme.strip_suffix('る')?.chars().collect();
    let u = match lettres.pop()? {
        'え' => 'う', 'け' => 'く', 'げ' => 'ぐ', 'せ' => 'す', 'て' => 'つ', 'ね' => 'ぬ', 'べ' => 'ぶ', 'め' => 'む', 'れ' => 'る',
        _ => return None,
    };
    if lettres.is_empty() {
        return None;
    }
    lettres.push(u);
    Some(lettres.into_iter().collect())
}

/// Natures JMdict compatibles avec la nature IPADIC du mot cliqué.
fn compatible(nature: &str, pos: &str) -> bool {
    match nature {
        "助詞" => pos == "prt",
        "動詞" => pos.starts_with('v'),
        "形容詞" => pos.starts_with("adj-i"),
        "名詞" => pos == "n" || pos == "pn" || pos.starts_with("adj-na") || pos == "num" || pos == "ctr",
        "副詞" => pos.starts_with("adv"),
        "感動詞" => pos == "int",
        "連体詞" => pos == "adj-pn",
        "接続詞" => pos == "conj",
        "助動詞" => pos.starts_with("aux") || pos == "cop",
        _ => false,
    }
}

impl Dictionnaire {
    pub fn ouvrir(chemin: &Path) -> Result<Self, String> {
        Connection::open_with_flags(chemin, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map(Self)
            .map_err(|e| format!("Dictionnaire illisible ({}) : {e}. Lance « npm run dico ».", chemin.display()))
    }

    pub fn existe(&self, forme: &str) -> bool {
        self.0
            .prepare_cached("select 1 from formes where forme = ?1 limit 1")
            .and_then(|mut s| s.exists([forme]))
            .unwrap_or(false)
    }

    /// Entrées pour une forme, les plus plausibles d'abord.
    pub fn chercher(&self, forme: &str, nature: &str, lecture: &str) -> Result<Vec<Entree>, String> {
        let err = |e: rusqlite::Error| e.to_string();
        let mut req = self
            .0
            .prepare_cached("select e.donnees, f.commun from formes f join entrees e on e.id = f.entree where f.forme = ?1 order by e.id")
            .map_err(err)?;
        let lignes = req.query_map([forme], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?))).map_err(err)?;
        let mut notees = Vec::new();
        for ligne in lignes {
            let (json, commun) = ligne.map_err(err)?;
            let e: Entree = serde_json::from_str(&json).map_err(|e| e.to_string())?;
            let mut note = 0;
            if e.en.iter().any(|s| s.pos.iter().any(|p| compatible(nature, p))) {
                note += 8;
            }
            if commun {
                note += 4;
            }
            // Mot écrit en kana : préférer l'entrée qui s'écrit d'habitude en kana.
            let kana_seul = e.kana.iter().any(|k| k == forme);
            if kana_seul && (e.kanji.is_empty() || e.en.first().is_some_and(|s| s.misc.iter().any(|m| m == "uk"))) {
                note += 3;
            }
            if e.kana.first().is_some_and(|k| k == lecture) {
                note += 2;
            }
            notees.push((note, e));
        }
        notees.sort_by_key(|(note, _)| std::cmp::Reverse(*note));
        Ok(notees.into_iter().take(4).map(|(_, e)| e).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dico() -> Dictionnaire {
        Dictionnaire::ouvrir(Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/ressources/jmdict.sqlite"))).unwrap()
    }
    fn premiere(forme: &str, nature: &str, lecture: &str) -> Entree {
        dico().chercher(forme, nature, lecture).unwrap().remove(0)
    }

    #[test]
    fn taberu_a_une_lecture_et_un_sens_francais() {
        let e = premiere("食べる", "動詞", "たべる");
        assert_eq!(e.kana[0], "たべる");
        assert!(e.fr.iter().any(|s| s.gloss.iter().any(|g| g.contains("manger"))), "{:?}", e.fr);
    }

    #[test]
    fn la_nature_departage_les_homographes() {
        assert!(premiere("は", "助詞", "は").en[0].pos.contains(&"prt".to_string()));
        assert!(premiere("いる", "動詞", "いる").en[0].pos.iter().any(|p| p.starts_with('v')));
    }

    #[test]
    fn potentiel_ramene_au_verbe() {
        assert_eq!(sans_potentiel("泳げる").as_deref(), Some("泳ぐ"));
        assert_eq!(sans_potentiel("運べる").as_deref(), Some("運ぶ"));
        assert_eq!(sans_potentiel("見る"), None);
        assert_eq!(sans_potentiel("寝る"), None);
    }

    #[test]
    fn mot_inconnu() {
        assert!(dico().chercher("ぽはぁ", "名詞", "").unwrap().is_empty());
    }
}
