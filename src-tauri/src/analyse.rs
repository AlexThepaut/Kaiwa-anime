//! Découpage d'une réplique en mots cliquables (Lindera + IPADIC).
//! IPADIC découpe très fin (食べ|まし|た) : on regroupe pour qu'un clic porte sur le mot entier.

use lindera::dictionary::load_dictionary;
use lindera::mode::Mode;
use lindera::segmenter::Segmenter;
use crate::connaissances::{Etat, Marque};
use serde::Serialize;
use std::borrow::Cow;

#[derive(Debug, Clone, Serialize)]
pub struct Mot {
    /// Texte tel qu'il apparaît dans la réplique.
    pub texte: String,
    /// Forme de dictionnaire à chercher.
    pub base: String,
    /// Lecture en hiragana de la forme telle qu'elle apparaît (vide si inconnue).
    pub lecture: String,
    /// Nature principale selon IPADIC (名詞, 動詞, 助詞…).
    pub nature: String,
    pub cliquable: bool,
    /// Verbe formé d'un nom + する (la recherche porte sur le nom).
    pub suru: bool,
    /// Découpage pour les furigana : la lecture n'est donnée que pour les kanji.
    pub ruby: Vec<Ruby>,
    /// Ce que l'utilisateur en sait d'après Kaiwa (rempli par `connaissances`).
    pub etat: Option<Etat>,
    /// Boîte de la carte correspondante.
    pub boite: Option<u8>,
    /// Choix fait dans l'app (« Je connais », « Ignorer ») pour ce mot.
    pub marque: Option<Marque>,
    /// Sens noté dans Kaiwa, pour les expressions reconnues d'un bloc.
    pub sens_kaiwa: Option<String>,
    /// Morphèmes réunis dans ce mot, pour l'analyse grammaticale.
    #[serde(skip)]
    pub parties: Vec<Morceau>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Ruby {
    pub texte: String,
    /// Vide quand il n'y a pas de furigana à mettre.
    pub lecture: String,
    /// Tous les kanji du groupe sont validés dans Kaiwa.
    pub maitrise: bool,
}

#[derive(Debug, Clone)]
pub struct Morceau {
    pub surface: String,
    pub pos: String,
    pub sous: String,
    /// Forme conjuguée selon IPADIC (連用形, 命令ｅ…).
    pub forme: String,
    pub base: String,
    pub lecture: String,
}

pub struct Analyseur(Segmenter);

pub fn en_hiragana(s: &str) -> String {
    s.chars()
        .map(|c| if ('ァ'..='ヶ').contains(&c) { char::from_u32(c as u32 - 0x60).unwrap_or(c) } else { c })
        .collect()
}

pub fn est_kanji(c: char) -> bool {
    matches!(c, '一'..='龯' | '㐀'..='䶿' | '々')
}

pub fn a_un_kanji(s: &str) -> bool {
    s.chars().any(est_kanji)
}

fn ruby(texte: &str, lecture: &str) -> Ruby {
    Ruby { texte: texte.into(), lecture: lecture.into(), maitrise: false }
}

/// Répartit la lecture d'un morphème sur ses seuls kanji : 食べる / たべる → 食(た) べる.
pub fn aligner(surface: &str, lecture: &str) -> Vec<Ruby> {
    if !a_un_kanji(surface) || lecture.is_empty() {
        return vec![ruby(surface, "")];
    }
    let mut groupes: Vec<(bool, String)> = Vec::new();
    for c in surface.chars() {
        match groupes.last_mut() {
            Some((k, g)) if *k == est_kanji(c) => g.push(c),
            _ => groupes.push((est_kanji(c), c.to_string())),
        }
    }
    fn placer(groupes: &[(bool, String)], lecture: &str) -> Option<Vec<Ruby>> {
        let Some(((kanji, texte), suite)) = groupes.split_first() else {
            return lecture.is_empty().then(Vec::new);
        };
        if !kanji {
            let reste = lecture.strip_prefix(&en_hiragana(texte))?;
            let mut v = placer(suite, reste)?;
            v.insert(0, ruby(texte, ""));
            return Some(v);
        }
        lecture.char_indices().map(|(i, c)| i + c.len_utf8()).find_map(|fin| {
            let mut v = placer(suite, &lecture[fin..])?;
            v.insert(0, ruby(texte, &lecture[..fin]));
            Some(v)
        })
    }
    // Lecture impossible à répartir : on la met au-dessus du mot entier.
    placer(&groupes, lecture).unwrap_or_else(|| vec![ruby(surface, lecture)])
}

fn est_japonais(s: &str) -> bool {
    s.chars().any(|c| matches!(c, 'ぁ'..='ゖ' | 'ァ'..='ヺ' | '一'..='龯' | '々' | 'ｦ'..='ﾟ'))
}

impl Analyseur {
    pub fn new() -> Result<Self, String> {
        let dico = load_dictionary("embedded://ipadic").map_err(|e| e.to_string())?;
        Ok(Self(Segmenter::new(Mode::Normal, dico, None)))
    }

    fn morceaux(&self, ligne: &str) -> Result<Vec<Morceau>, String> {
        let mut tokens = self.0.segment(Cow::Borrowed(ligne)).map_err(|e| e.to_string())?;
        Ok(tokens
            .iter_mut()
            .map(|t| {
                let surface = t.surface.to_string();
                let d: Vec<String> = t.details().iter().map(|s| s.to_string()).collect();
                let champ = |i: usize| d.get(i).filter(|v| v.as_str() != "*").cloned().unwrap_or_default();
                Morceau {
                    pos: champ(0),
                    sous: champ(1),
                    forme: champ(5),
                    base: Some(champ(6)).filter(|b| !b.is_empty()).unwrap_or_else(|| surface.clone()),
                    lecture: en_hiragana(&champ(7)),
                    surface,
                }
            })
            .collect())
    }

    /// `existe` dit si une forme figure au dictionnaire : sert à recoller les noms composés.
    pub fn analyser(&self, ligne: &str, existe: &dyn Fn(&str) -> bool) -> Result<Vec<Mot>, String> {
        // IPADIC avale les espaces, qui rythment les sous-titres : on découpe autour d'eux.
        let mut mots = Vec::new();
        let mut reste = ligne;
        while let Some(premier) = reste.chars().next() {
            let blanc = premier.is_whitespace();
            let fin = reste.find(|c: char| c.is_whitespace() != blanc).unwrap_or(reste.len());
            let (bloc, suite) = reste.split_at(fin);
            if blanc {
                mots.push(Mot { texte: bloc.into(), base: bloc.into(), lecture: String::new(), nature: "記号".into(), cliquable: false, suru: false, ruby: vec![ruby(bloc, "")], etat: None, boite: None, marque: None, sens_kaiwa: None, parties: Vec::new() });
            } else {
                mots.extend(self.analyser_bloc(bloc, existe)?);
            }
            reste = suite;
        }
        Ok(mots)
    }

    fn analyser_bloc(&self, ligne: &str, existe: &dyn Fn(&str) -> bool) -> Result<Vec<Mot>, String> {
        let m = self.morceaux(ligne)?;
        let mut mots = Vec::new();
        let mut i = 0;
        while i < m.len() {
            let tete = &m[i];
            let mut mot = Mot {
                texte: tete.surface.clone(),
                base: tete.base.clone(),
                lecture: tete.lecture.clone(),
                nature: tete.pos.clone(),
                cliquable: tete.pos != "記号" && est_japonais(&tete.surface),
                suru: false,
                ruby: Vec::new(),
                etat: None,
                boite: None,
                marque: None,
                sens_kaiwa: None,
                parties: Vec::new(),
            };
            let mut j = i + 1;

            // Noms composés présents au dictionnaire : le plus long d'abord.
            if matches!(tete.pos.as_str(), "名詞" | "接頭詞") {
                let fin = (i + 2..=(i + 4).min(m.len())).rev().find(|&f| {
                    m[i + 1..f].iter().all(|x| x.pos == "名詞") && existe(&m[i..f].iter().map(|x| x.surface.as_str()).collect::<String>())
                });
                if let Some(f) = fin {
                    let tout: String = m[i..f].iter().map(|x| x.surface.as_str()).collect();
                    mot.lecture = m[i..f].iter().map(|x| x.lecture.as_str()).collect();
                    mot.base = tout.clone();
                    mot.texte = tout;
                    mot.nature = "名詞".into();
                    j = f;
                }
            }

            // Nom d'action + する : 勉強しました.
            let nom_d_action = mot.nature == "名詞" && m[j - 1].sous == "サ変接続";
            if nom_d_action && m.get(j).is_some_and(|x| x.pos == "動詞" && x.base == "する") {
                mot.texte.push_str(&m[j].surface);
                mot.lecture.push_str(&m[j].lecture);
                mot.nature = "動詞".into();
                mot.suru = true;
                j += 1;
            }

            // Verbes et adjectifs : on rattache auxiliaires, て/で/ば et verbes auxiliaires.
            if matches!(mot.nature.as_str(), "動詞" | "形容詞" | "助動詞") && tete.pos != "助動詞" {
                while let Some(x) = m.get(j) {
                    let suite = x.pos == "助動詞"
                        || (x.pos == "助詞" && x.sous == "接続助詞" && matches!(x.surface.as_str(), "て" | "で" | "ば" | "ちゃ" | "じゃ"))
                        || (matches!(x.pos.as_str(), "動詞" | "形容詞") && matches!(x.sous.as_str(), "非自立" | "接尾"));
                    if !suite {
                        break;
                    }
                    mot.texte.push_str(&x.surface);
                    mot.lecture.push_str(&x.lecture);
                    j += 1;
                }
            }

            mot.parties = m[i..j].to_vec();
            mot.ruby = mot.parties.iter().flat_map(|p| aligner(&p.surface, &p.lecture)).collect();
            mots.push(mot);
            i = j;
        }
        Ok(mots)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn decoupe(phrase: &str) -> Vec<(String, String)> {
        let a = Analyseur::new().unwrap();
        a.analyser(phrase, &|f| f == "動物園")
            .unwrap()
            .into_iter()
            .map(|m| (m.texte, m.base))
            .collect()
    }
    fn contient(r: &[(String, String)], texte: &str, base: &str) -> bool {
        r.iter().any(|(t, b)| t == texte && b == base)
    }

    #[test]
    fn verbe_poli_au_passe_ramene_au_dictionnaire() {
        let r = decoupe("パンを食べました。");
        assert!(contient(&r, "食べました", "食べる"), "{r:?}");
        assert!(contient(&r, "を", "を"), "{r:?}");
    }

    #[test]
    fn forme_en_te_iru_et_adjectif() {
        let r = decoupe("笹を食べています。高くなかった");
        assert!(contient(&r, "食べています", "食べる"), "{r:?}");
        assert!(contient(&r, "高く", "高い") || contient(&r, "高くなかった", "高い"), "{r:?}");
    }

    #[test]
    fn nom_plus_suru_et_nom_compose() {
        let r = decoupe("動物園で勉強しました");
        assert!(contient(&r, "動物園", "動物園"), "{r:?}");
        assert!(contient(&r, "勉強しました", "勉強"), "{r:?}");
    }

    #[test]
    fn furigana_sur_les_seuls_kanji() {
        let t = |s: &str, l: &str| aligner(s, l).into_iter().map(|r| (r.texte, r.lecture)).collect::<Vec<_>>();
        let p = |a: &str, b: &str| (a.to_string(), b.to_string());
        assert_eq!(t("食べる", "たべる"), [p("食", "た"), p("べる", "")]);
        assert_eq!(t("お茶", "おちゃ"), [p("お", ""), p("茶", "ちゃ")]);
        assert_eq!(t("取り引き", "とりひき"), [p("取", "と"), p("り", ""), p("引", "ひ"), p("き", "")]);
        assert_eq!(t("今日", "きょう"), [p("今日", "きょう")]);
        assert_eq!(t("パンダ", "ぱんだ"), [p("パンダ", "")]);
    }

    #[test]
    fn le_decoupage_ne_perd_aucun_caractere_visible() {
        let phrase = "（パンダくん）ん～　ぽはぁ～。";
        let colle: String = decoupe(phrase).into_iter().map(|(t, _)| t).collect();
        assert_eq!(colle, phrase);
    }
}
