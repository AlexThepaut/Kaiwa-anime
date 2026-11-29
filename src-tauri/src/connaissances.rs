//! Ce que l'utilisateur connaît d'après Kaiwa : cartes, mots des leçons commencées, kanji validés.
//! Lecture seule : rien ici ne modifie Kaiwa.

use crate::analyse::{a_un_kanji, en_hiragana, est_kanji, Analyseur, Mot};
use crate::dictionnaire::{sans_potentiel, Dictionnaire};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Carte {
    pub jp: String,
    #[serde(default)]
    pub reading: String,
    #[serde(default)]
    pub r#box: u8,
    #[serde(default)]
    pub fr: String,
}

/// Choix de l'utilisateur sur un mot, gardé dans l'app seulement (jamais écrit dans Kaiwa).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Marque {
    Connu,
    Ignore,
}

/// Mots marqués, par forme du dictionnaire.
pub type Marques = HashMap<String, Marque>;

/// Clé d'un mot marqué : sa forme du dictionnaire, katakana et hiragana confondus.
pub fn cle_marque(forme: &str) -> String {
    en_hiragana(forme)
}

/// Copie locale de ce qui a été lu dans Kaiwa, telle qu'elle est gardée sur le disque.
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct Instantane {
    /// Date de lecture (secondes Unix).
    pub le: u64,
    pub cartes: Vec<Carte>,
    /// `learn/state` : unités travaillées et mots additionnels ajoutés.
    pub etat: Value,
    /// `learn/seance` : réussites par kanji.
    pub seance: Value,
    /// Documents `curriculum` : (identifiant d'unité, données).
    pub programme: Vec<(String, Value)>,
    /// Document `lexique/mots` : [unité, kana, écriture, kanji nouveaux].
    pub lexique: Value,
    /// Documents `banque`.
    pub banque: Vec<Value>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Etat {
    Inconnu,
    /// Vu dans une leçon commencée, sans carte.
    Vu,
    EnCours,
    Connu,
    /// Particules et auxiliaires : grisés, jamais comptés.
    Outil,
}

#[derive(Debug, Clone, Copy)]
pub struct Su {
    pub etat: Etat,
    pub boite: Option<u8>,
}

#[derive(Default)]
pub struct Connaissances {
    /// Formes telles qu'elles sont écrites (kanji ou kana).
    ecrites: HashMap<String, Su>,
    /// Lectures des formes qui ont une écriture en kanji.
    lectures: HashMap<String, Su>,
    /// Formes connues seulement en kana : peuvent correspondre à une écriture en kanji.
    kana_seuls: HashSet<String>,
    maitrises: HashSet<char>,
    marques: Marques,
    /// Formes de Kaiwa telles qu'écrites, avec leur sens : les candidates à être des expressions.
    sens: HashMap<String, (String, String)>,
    /// Expressions de plusieurs mots, à reconnaître d'un bloc.
    expressions: HashSet<String>,
}

fn sans_balises(s: &str) -> String {
    let mut sortie = String::new();
    let mut reste = s;
    while let Some(i) = reste.find('<') {
        sortie.push_str(&reste[..i]);
        // La lecture d'un <ruby> ne fait pas partie du mot.
        if reste[i..].starts_with("<rt>") {
            reste = reste[i..].find("</rt>").map_or("", |f| &reste[i + f + 5..]);
        } else {
            reste = reste[i..].find('>').map_or("", |f| &reste[i + f + 1..]);
        }
    }
    sortie + reste
}

/// Variantes comparables d'une entrée de Kaiwa : « 〜ぐらい », « ありがとう(ございます) », « すき(な) »…
pub fn variantes(texte: &str) -> Vec<String> {
    let mut sortie: Vec<String> = Vec::new();
    for morceau in sans_balises(texte).split(['/', '／', '、', '・', ',', ';']) {
        let morceau = morceau.trim();
        let mut avec = String::new();
        let mut sans = String::new();
        let mut dedans = 0;
        for c in morceau.chars() {
            match c {
                '(' | '（' => dedans += 1,
                ')' | '）' => dedans -= 1,
                '〜' | '～' | '~' | '…' | '。' | '！' | '？' | '!' | '?' => {}
                c if c.is_whitespace() => {}
                c => {
                    avec.push(c);
                    if dedans == 0 {
                        sans.push(c);
                    }
                }
            }
        }
        for v in [sans, avec] {
            if v.chars().any(|c| matches!(c, 'ぁ'..='ゖ' | 'ァ'..='ヺ') || est_kanji(c)) && !sortie.contains(&v) {
                sortie.push(v);
            }
        }
    }
    sortie
}

fn cle(s: &str) -> String {
    en_hiragana(s)
}

fn garder(table: &mut HashMap<String, Su>, forme: &str, su: Su) {
    let ancien = table.entry(cle(forme)).or_insert(su);
    // Une carte l'emporte sur une leçon ; entre deux cartes, la boîte la plus haute.
    if (su.boite, su.etat) > (ancien.boite, ancien.etat) {
        *ancien = su;
    }
}

/// Kanji des groupes balisés `{漢字|かな}`.
fn kanji_balises(texte: &str, dans: &mut HashSet<char>) {
    for groupe in texte.split('{').skip(1) {
        if let Some((k, _)) = groupe.split_once('|') {
            dans.extend(k.chars().filter(|c| est_kanji(*c)));
        }
    }
}

/// Kanji validés selon la règle de Kaiwa : testés dans la banque, 3 réussites sur au moins 2 jours.
fn kanji_maitrises(banque: &[Value], seance: &Value) -> HashSet<char> {
    let mut testes = HashSet::new();
    for item in banque.iter().filter_map(|d| d["items"].as_array()).flatten().filter(|i| i["role"] == "kj") {
        for v in item["v"].as_array().into_iter().flatten() {
            kanji_balises(v["q"].as_str().unwrap_or(""), &mut testes);
            for choix in v["ch"].as_array().into_iter().flatten() {
                kanji_balises(choix["t"].as_str().unwrap_or(""), &mut testes);
            }
        }
    }
    testes
        .into_iter()
        .filter(|c| {
            let k = &seance["kanji"][c.to_string()];
            k["ok"].as_u64().unwrap_or(0) >= 3 && k["days"].as_array().map_or(0, Vec::len) >= 2
        })
        .collect()
}

impl Connaissances {
    /// `seuil` : boîte à partir de laquelle une carte compte comme connue.
    pub fn construire(i: &Instantane, seuil: u8) -> Self {
        let mut c = Connaissances { maitrises: kanji_maitrises(&i.banque, &i.seance), ..Default::default() };

        // kana → écritures en kanji, d'après le lexique de Kaiwa.
        let mut ecritures: HashMap<String, Vec<String>> = HashMap::new();
        for ligne in i.lexique["items"].as_array().into_iter().flatten() {
            if let (Some(kana), Some(ecrit)) = (ligne[1].as_str(), ligne[2].as_str()) {
                for k in variantes(kana) {
                    ecritures.entry(cle(&k)).or_default().extend(variantes(ecrit).into_iter().filter(|e| a_un_kanji(e)));
                }
            }
        }

        let ajouter = |c: &mut Connaissances, jp: &str, lecture: &str, su: Su| {
            let formes = variantes(jp);
            let lectures = variantes(lecture);
            for forme in &formes {
                // « 勉強する » vaut aussi pour 勉強, « すきな » pour すき.
                let mut tous = vec![forme.clone()];
                for fin in ["する", "な", "に"] {
                    // « に » n'est retiré qu'après des kanji (一緒に), pas dans いかに.
                    if let Some(radical) = forme.strip_suffix(fin).filter(|r| r.chars().count() >= 2 && (fin != "に" || a_un_kanji(r))) {
                        tous.push(radical.to_string());
                    }
                }
                for f in tous {
                    garder(&mut c.ecrites, &f, su);
                    if a_un_kanji(&f) {
                        continue;
                    }
                    match ecritures.get(&cle(&f)).filter(|e| !e.is_empty()) {
                        Some(e) => {
                            for ecrit in e {
                                garder(&mut c.ecrites, ecrit, su);
                            }
                            garder(&mut c.lectures, &f, su);
                        }
                        None => {
                            c.kana_seuls.insert(cle(&f));
                        }
                    }
                }
            }
            for l in &lectures {
                garder(&mut c.lectures, l, su);
                if let Some(radical) = l.strip_suffix("する").filter(|r| r.chars().count() >= 2) {
                    garder(&mut c.lectures, radical, su);
                }
            }
        };

        for carte in &i.cartes {
            for forme in variantes(&carte.jp) {
                c.sens.insert(cle(&forme), (forme, carte.fr.clone()));
            }
            let etat = if carte.r#box >= seuil { Etat::Connu } else { Etat::EnCours };
            ajouter(&mut c, &carte.jp, &carte.reading, Su { etat, boite: Some(carte.r#box.max(1)) });
        }

        let vu = Su { etat: Etat::Vu, boite: None };
        for (unite, donnees) in &i.programme {
            let r = &i.etat["units"][unite];
            if !(r["read"] == true || r["s"].as_f64().unwrap_or(0.0) > 0.0) {
                continue;
            }
            for mot in donnees["words"].as_array().into_iter().flatten() {
                let Some(jp) = mot["jp"].as_str() else { continue };
                // Les mots additionnels ne comptent que si l'utilisateur les a ajoutés.
                if mot["kind"] == "additional" && i.etat["words"][jp].is_null() {
                    continue;
                }
                for forme in variantes(jp) {
                    c.sens.entry(cle(&forme)).or_insert_with(|| (forme, mot["fr"].as_str().unwrap_or("").to_string()));
                }
                ajouter(&mut c, jp, mot["reading"].as_str().unwrap_or(""), vu);
            }
        }
        c
    }

    pub fn avec_marques(mut self, marques: Marques) -> Self {
        self.marques = marques;
        self
    }

    /// Repère les formes de Kaiwa que l'analyse couperait en plusieurs mots (« どうですか », « 何時に »).
    pub fn avec_expressions(mut self, analyseur: &Analyseur, dico: &Dictionnaire) -> Self {
        self.expressions = self
            .sens
            .iter()
            .filter(|(_, (forme, _))| forme.chars().count() >= 3)
            .filter(|(_, (forme, _))| analyseur.analyser(forme, &|f| dico.existe(f)).is_ok_and(|m| m.len() > 1))
            .map(|(cle, _)| cle.clone())
            .collect();
        self
    }

    /// Réunit en un seul mot les suites qui forment une expression connue de Kaiwa, la plus longue d'abord.
    pub fn regrouper(&self, mots: Vec<Mot>) -> Vec<Mot> {
        let mut sortie = Vec::with_capacity(mots.len());
        let mut i = 0;
        while i < mots.len() {
            let fin = (i + 2..=(i + 7).min(mots.len())).rev().find(|&f| {
                mots[i..f].iter().all(|m| m.cliquable) && self.expressions.contains(&cle(&mots[i..f].iter().map(|m| m.texte.as_str()).collect::<String>()))
            });
            let Some(f) = fin else {
                sortie.push(mots[i].clone());
                i += 1;
                continue;
            };
            let morceaux = &mots[i..f];
            let mut tout = morceaux[0].clone();
            tout.texte = morceaux.iter().map(|m| m.texte.as_str()).collect();
            tout.lecture = morceaux.iter().map(|m| m.lecture.as_str()).collect();
            tout.base = tout.texte.clone();
            tout.nature = "表現".into();
            tout.suru = false;
            tout.ruby = morceaux.iter().flat_map(|m| m.ruby.clone()).collect();
            tout.parties = morceaux.iter().flat_map(|m| m.parties.clone()).collect();
            tout.sens_kaiwa = self.sens.get(&cle(&tout.texte)).map(|(_, fr)| fr.clone()).filter(|fr| !fr.is_empty());
            sortie.push(tout);
            i = f;
        }
        sortie
    }

    pub fn marque(&self, mot: &Mot) -> Option<Marque> {
        let forme = if mot.suru { format!("{}する", mot.base) } else { mot.base.clone() };
        self.marques.get(&cle_marque(&forme)).copied()
    }

    pub fn kanji_maitrise(&self, c: char) -> bool {
        self.maitrises.contains(&c)
    }

    pub fn nombre_kanji_maitrises(&self) -> usize {
        self.maitrises.len()
    }

    /// Cherche une forme de dictionnaire parmi ce qui est connu.
    pub fn chercher(&self, forme: &str, nature: &str, dico: &Dictionnaire) -> Option<Su> {
        let k = cle(forme);
        if let Some(su) = self.ecrites.get(&k) {
            return Some(*su);
        }
        let en_kana = !a_un_kanji(forme);
        if en_kana {
            if let Some(su) = self.lectures.get(&k) {
                return Some(*su);
            }
        }
        // Sinon on passe par le dictionnaire : autre écriture du même mot.
        let entree = dico.chercher(forme, nature, "").ok()?.into_iter().next()?;
        if en_kana {
            entree.kanji.iter().find_map(|e| self.ecrites.get(&cle(e)).copied())
        } else {
            let par_kana = entree.kana.iter().map(|l| cle(l)).find(|l| self.kana_seuls.contains(l)).and_then(|l| self.ecrites.get(&l));
            par_kana.or_else(|| entree.kanji.iter().find_map(|e| self.ecrites.get(&cle(e)))).copied()
        }
    }

    /// État d'un mot d'une réplique ; `None` pour ce qui n'a pas à être coloré.
    pub fn etat(&self, mot: &Mot, dico: &Dictionnaire) -> Option<Su> {
        let su = self.etat_kaiwa(mot, dico);
        // Une carte de Kaiwa l'emporte toujours sur un choix fait dans l'app.
        if su.is_some_and(|s| s.boite.is_some() || s.etat == Etat::Outil) || !mot.cliquable {
            return su;
        }
        match self.marque(mot) {
            Some(Marque::Connu) => Some(Su { etat: Etat::Connu, boite: None }),
            Some(Marque::Ignore) => None,
            None => su,
        }
    }

    fn etat_kaiwa(&self, mot: &Mot, dico: &Dictionnaire) -> Option<Su> {
        if !mot.cliquable {
            return None;
        }
        if matches!(mot.nature.as_str(), "助詞" | "助動詞") {
            return Some(Su { etat: Etat::Outil, boite: None });
        }
        let sous = mot.parties.first().map_or("", |p| p.sous.as_str());
        let mut formes = vec![mot.base.clone()];
        if mot.suru {
            formes.insert(0, format!("{}する", mot.base));
        }
        if let Some(su) = formes.iter().find_map(|f| self.chercher(f, &mot.nature, dico)) {
            return Some(su);
        }
        if mot.nature == "動詞" && !dico.existe(&mot.base) {
            if let Some(su) = sans_potentiel(&mot.base).and_then(|v| self.chercher(&v, &mot.nature, dico)) {
                return Some(su);
            }
        }
        // Noms propres, nombres, suffixes, hésitations et mots absents du dictionnaire : rien à signaler.
        if matches!(sous, "固有名詞" | "数")
            || (mot.nature == "名詞" && matches!(sous, "非自立" | "接尾"))
            || matches!(mot.nature.as_str(), "感動詞" | "フィラー")
            || !(dico.existe(&mot.base) || sans_potentiel(&mot.base).is_some_and(|v| dico.existe(&v))) {
            return None;
        }
        Some(Su { etat: Etat::Inconnu, boite: None })
    }

    /// Colore les mots et dit quels furigana portent sur des kanji validés.
    pub fn annoter(&self, mots: &mut [Mot], dico: &Dictionnaire) {
        for mot in mots {
            let su = self.etat(mot, dico);
            mot.etat = su.map(|s| s.etat);
            mot.boite = su.and_then(|s| s.boite);
            mot.marque = self.marque(mot).filter(|_| mot.boite.is_none());
            for r in &mut mot.ruby {
                r.maitrise = !r.lecture.is_empty() && r.texte.chars().filter(|c| est_kanji(*c)).all(|c| self.kanji_maitrise(c));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analyse::Analyseur;
    use serde_json::json;
    use std::path::Path;

    fn dico() -> Dictionnaire {
        Dictionnaire::ouvrir(Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/ressources/jmdict.sqlite"))).unwrap()
    }

    fn carte(jp: &str, reading: &str, boite: u8) -> Carte {
        Carte { jp: jp.into(), reading: reading.into(), r#box: boite, fr: format!("sens de {jp}") }
    }

    fn exemple() -> Instantane {
        Instantane {
            cartes: vec![carte("食べる", "たべる", 5), carte("勉強する", "べんきょうする", 2), carte("〜ぐらい", "", 1), carte("ありがとう(ございます)", "", 5)],
            etat: json!({ "units": { "U1": { "s": 2 }, "U2": { "s": 0 } }, "words": {} }),
            programme: vec![
                ("U1".into(), json!({ "words": [{ "jp": "のむ", "kind": "new" }, { "jp": "すき(な)", "kind": "new" }, { "jp": "くに", "kind": "additional" }] })),
                ("U2".into(), json!({ "words": [{ "jp": "よむ", "kind": "new" }] })),
            ],
            lexique: json!({ "items": [["U1", "のむ", "飲む", ""]] }),
            banque: vec![json!({ "items": [{ "role": "kj", "v": [{ "q": "{食|た}べる", "ch": [{ "t": "{飲|の}む" }] }] }] })],
            seance: json!({ "kanji": { "食": { "ok": 3, "days": ["a", "b"] }, "飲": { "ok": 5, "days": ["a"] } } }),
            ..Default::default()
        }
    }

    fn etats(phrase: &str) -> Vec<(String, Option<Etat>)> {
        let d = dico();
        let mut mots = Analyseur::new().unwrap().analyser(phrase, &|f| d.existe(f)).unwrap();
        Connaissances::construire(&exemple(), 4).annoter(&mut mots, &d);
        mots.into_iter().map(|m| (m.texte, m.etat)).collect()
    }

    fn de(phrase: &str, mot: &str) -> Option<Etat> {
        let tous = etats(phrase);
        tous.iter().find(|(t, _)| t == mot).unwrap_or_else(|| panic!("{mot} absent de {tous:?}")).1
    }

    #[test]
    fn variantes_des_entrees_de_kaiwa() {
        assert_eq!(variantes("〜ぐらい"), ["ぐらい"]);
        assert_eq!(variantes("ありがとう(ございます)"), ["ありがとう", "ありがとうございます"]);
        assert_eq!(variantes("すき（な）"), ["すき", "すきな"]);
        assert_eq!(variantes("<ruby>茶<rt>ちゃ</rt></ruby>"), ["茶"]);
    }

    #[test]
    fn carte_lecon_inconnu_et_particule() {
        assert_eq!(de("パンを食べました", "食べました"), Some(Etat::Connu));
        assert_eq!(de("パンを食べました", "を"), Some(Etat::Outil));
        assert_eq!(de("勉強しました", "勉強しました"), Some(Etat::EnCours));
        // Mot de leçon écrit en kana dans Kaiwa, en kanji dans le sous-titre, et l'inverse.
        assert_eq!(de("水を飲む", "飲む"), Some(Etat::Vu));
        assert_eq!(de("水をのむ", "のむ"), Some(Etat::Vu));
        assert_eq!(de("パンをたべる", "たべる"), Some(Etat::Connu));
        assert_eq!(de("パンが好きです", "好き"), Some(Etat::Vu));
        // Unité pas commencée, mot additionnel pas ajouté.
        assert_eq!(de("本を読む", "読む"), Some(Etat::Inconnu));
        assert_eq!(de("国へ帰る", "国"), Some(Etat::Inconnu));
    }

    #[test]
    fn expression_de_kaiwa_reconnue_d_un_bloc() {
        let d = dico();
        let a = Analyseur::new().unwrap();
        let mut i = exemple();
        i.cartes.extend([carte("どうですか", "", 5), carte("顔", "かお", 5)]);
        let c = Connaissances::construire(&i, 4).avec_expressions(&a, &d);
        let mut mots = c.regrouper(a.analyser("これはどうですか", &|f| d.existe(f)).unwrap());
        c.annoter(&mut mots, &d);
        let bloc = mots.iter().find(|m| m.texte == "どうですか").unwrap_or_else(|| panic!("{mots:?}"));
        assert_eq!((bloc.etat, bloc.sens_kaiwa.as_deref()), (Some(Etat::Connu), Some("sens de どうですか")));
        assert_eq!(mots.iter().map(|m| m.texte.as_str()).collect::<String>(), "これはどうですか");
        // « か » puis « お » ne font pas « かお ».
        let separes = c.regrouper(a.analyser("行くかお前", &|f| d.existe(f)).unwrap());
        assert!(separes.iter().all(|m| m.texte != "かお"), "{separes:?}");
    }

    #[test]
    fn je_connais_et_ignorer() {
        let d = dico();
        let a = Analyseur::new().unwrap();
        let marques = Marques::from([(cle_marque("読む"), Marque::Connu), (cle_marque("パンダ"), Marque::Ignore), (cle_marque("勉強する"), Marque::Connu)]);
        let c = Connaissances::construire(&exemple(), 4).avec_marques(marques);
        let mut mots = a.analyser("パンダが本を読んで勉強しました", &|f| d.existe(f)).unwrap();
        c.annoter(&mut mots, &d);
        let de = |t: &str| mots.iter().find(|m| m.texte == t).unwrap_or_else(|| panic!("{mots:?}"));
        assert_eq!(de("読んで").etat, Some(Etat::Connu));
        assert_eq!((de("パンダ").etat, de("パンダ").marque), (None, Some(Marque::Ignore)));
        // La carte « 勉強する » en cours n'est pas masquée par le choix fait dans l'app.
        assert_eq!((de("勉強しました").etat, de("勉強しました").marque), (Some(Etat::EnCours), None));
    }

    #[test]
    fn furigana_des_seuls_kanji_valides() {
        let d = dico();
        let mut mots = Analyseur::new().unwrap().analyser("食べて飲む", &|f| d.existe(f)).unwrap();
        Connaissances::construire(&exemple(), 4).annoter(&mut mots, &d);
        let kanji: Vec<_> = mots.iter().flat_map(|m| &m.ruby).filter(|r| !r.lecture.is_empty()).map(|r| (r.texte.as_str(), r.maitrise)).collect();
        // 飲 : réussi un seul jour, donc pas validé.
        assert_eq!(kanji, [("食", true), ("飲", false)]);
    }

    /// Contrôle du rapprochement sur une vraie sauvegarde (jamais dans le dépôt) :
    /// KAIWA_PERSO=… KAIWA_CONTENU=… cargo test sauvegarde_reelle -- --ignored --nocapture
    #[test]
    #[ignore]
    fn sauvegarde_reelle() {
        let lire = |v: &str| -> Value { serde_json::from_slice(&std::fs::read(std::env::var(v).expect(v)).unwrap()).unwrap() };
        let (perso, contenu) = (lire("KAIWA_PERSO"), lire("KAIWA_CONTENU"));
        let docs = |s: &Value, c: &str| s["collections"][c].as_array().cloned().unwrap_or_default();
        let doc = |s: &Value, c: &str, id: &str| docs(s, c).into_iter().find(|d| d["id"] == id).map_or(Value::Null, |d| d["data"].clone());
        let i = Instantane {
            cartes: docs(&perso, "flashcards").iter().map(|d| serde_json::from_value(d["data"].clone()).unwrap()).collect(),
            etat: doc(&perso, "learn", "state"),
            seance: doc(&perso, "learn", "seance"),
            programme: docs(&contenu, "curriculum").into_iter().map(|d| (d["id"].as_str().unwrap().to_string(), d["data"].clone())).collect(),
            lexique: doc(&contenu, "lexique", "mots"),
            banque: docs(&contenu, "banque").into_iter().map(|d| d["data"].clone()).collect(),
            le: 0,
        };
        let d = dico();
        let analyseur = Analyseur::new().unwrap();
        let c = Connaissances::construire(&i, 4).avec_expressions(&analyseur, &d);
        println!("expressions : {}", c.expressions.len());
        // Chaque carte d'un seul mot, écrite comme un sous-titre l'écrirait, doit être retrouvée.
        let (mut trouvees, mut manquees) = (0, Vec::new());
        for carte in &i.cartes {
            let mut ok = false;
            for forme in variantes(&carte.jp) {
                let mots = c.regrouper(analyseur.analyser(&forme, &|f| d.existe(f)).unwrap());
                ok |= mots.len() == 1 && c.etat(&mots[0], &d).is_some_and(|s| s.boite.is_some());
            }
            if ok {
                trouvees += 1;
            } else {
                manquees.push(carte.jp.clone());
            }
        }
        println!("cartes retrouvées : {trouvees}/{} ; kanji validés : {}", i.cartes.len(), c.nombre_kanji_maitrises());
        println!("non retrouvées : {manquees:?}");
        if let Ok(srt) = std::env::var("KAIWA_SRT") {
            let texte = std::fs::read_to_string(srt).unwrap();
            let mut total: HashMap<String, usize> = HashMap::new();
            let mut inconnus: HashMap<String, usize> = HashMap::new();
            for replique in crate::sous_titres::lire_srt(&texte) {
                for ligne in replique.texte.lines() {
                    for mot in c.regrouper(analyseur.analyser(ligne, &|f| d.existe(f)).unwrap()) {
                        if mot.nature == "表現" {
                            println!("  expression dans l'épisode : {}", mot.texte);
                        }
                        let Some(su) = c.etat(&mot, &d).filter(|s| s.etat != Etat::Outil) else { continue };
                        *total.entry(format!("{:?}", su.etat)).or_default() += 1;
                        if su.etat == Etat::Inconnu {
                            *inconnus.entry(mot.base).or_default() += 1;
                        }
                    }
                }
            }
            let mut inconnus: Vec<_> = inconnus.into_iter().collect();
            inconnus.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
            println!("épisode : {total:?}\ninconnus fréquents : {:?}", &inconnus[..inconnus.len().min(40)]);
        }
    }
}
