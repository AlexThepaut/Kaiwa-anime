//! Analyse grammaticale locale d'une réplique : rôle de chaque bloc, formes conjuguées, tournures courantes.
//! Règles simples, sans IA : elles n'expliquent que ce qui est listé ici.

use crate::analyse::{Morceau, Mot};
use serde::Serialize;

#[derive(Debug, Serialize, PartialEq)]
pub struct Bloc {
    pub texte: String,
    pub lecture: String,
    /// Forme de dictionnaire, si elle diffère du texte.
    pub base: Option<String>,
    pub nature: String,
    pub role: String,
    /// Formes grammaticales repérées dans ce bloc.
    pub formes: Vec<String>,
    /// Faut-il chercher un sens au dictionnaire (pas pour les particules et auxiliaires).
    #[serde(skip)]
    pub chercher: Option<(String, String)>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Tournure {
    pub nom: String,
    pub explication: String,
}

fn nom_nature(nature: &str) -> &'static str {
    match nature {
        "名詞" => "nom",
        "動詞" => "verbe",
        "形容詞" => "adjectif en い",
        "副詞" => "adverbe",
        "助詞" => "particule",
        "助動詞" => "auxiliaire",
        "感動詞" => "interjection",
        "連体詞" => "déterminant",
        "接続詞" => "conjonction",
        "接頭詞" => "préfixe",
        "フィラー" => "hésitation",
        _ => "",
    }
}

fn particule(surface: &str, sous: &str) -> Option<&'static str> {
    let conjonctive = sous == "接続助詞";
    Some(match surface {
        "は" => "thème : « quant à… »",
        "が" if conjonctive => "« mais » : relie deux propositions",
        "が" => "sujet",
        "を" => "complément d'objet (ou lieu traversé)",
        "に" => "cible, destination, moment ou lieu où l'on est",
        "へ" => "direction : « vers »",
        "で" => "lieu de l'action ou moyen",
        "と" if conjonctive => "« quand, dès que »",
        "と" => "« et », « avec », ou fin d'une citation",
        "から" if conjonctive => "cause : « parce que »",
        "から" => "origine : « depuis, de »",
        "まで" => "limite : « jusqu'à »",
        "の" => "lie deux noms (« de ») ; en fin de phrase, explication ou question douce",
        "も" => "« aussi » ; avec une négation, « même pas »",
        "や" => "« et » (liste non exhaustive)",
        "か" => "question, ou « ou »",
        "ね" | "ねえ" => "fin de phrase : « n'est-ce pas ? »",
        "よ" => "fin de phrase : j'insiste, je t'apprends quelque chose",
        "な" => "fin de phrase : réflexion à voix haute (ou interdiction après un verbe)",
        "なぁ" | "なあ" => "exclamation, pensée à voix haute",
        "ぞ" | "ぜ" => "fin de phrase : affirmation appuyée, familière",
        "わ" => "fin de phrase : affirmation douce",
        "さ" => "fin de phrase : « tu sais »",
        "ながら" => "« tout en… » : deux actions en même temps",
        "し" => "énumère des raisons : « et en plus »",
        "けど" | "けれど" | "けども" => "« mais »",
        "ので" => "cause : « comme, puisque »",
        "のに" => "« alors que, pourtant »",
        "って" => "citation ou thème familier (« ce qu'on appelle »)",
        "だけ" => "« seulement »",
        "しか" => "« ne… que » (avec une négation)",
        "ばかり" | "ばっかり" => "« que ça, sans arrêt »",
        "など" | "なんか" | "なんて" => "« par exemple », parfois avec dédain",
        "より" => "comparaison : « plus que »",
        "ほど" => "degré : « au point de »",
        "でも" => "« même », « ou quelque chose comme ça »",
        "とか" => "« genre…, ou… »",
        "ば" => "condition : « si »",
        "て" => "enchaîne avec la suite",
        "かな" => "« je me demande si… »",
        "かしら" => "« je me demande si… »",
        _ => return None,
    })
}

/// Formes portées par les morphèmes qui suivent la tête d'un verbe ou d'un adjectif.
fn formes(parties: &[Morceau]) -> Vec<String> {
    let mut f: Vec<&str> = Vec::new();
    let mut apres_te = false;
    for (i, m) in parties.iter().enumerate() {
        if m.forme.starts_with("命令") && m.base != "くださる" && m.base != "なさる" {
            f.push("impératif");
        }
        if i == 0 {
            continue;
        }
        let auxiliaire_de_te = if apres_te {
            match m.base.as_str() {
                "いる" | "る" => Some("〜ている : action en cours ou état"),
                "しまう" => Some("〜てしまう : action achevée, parfois regrettée"),
                "くださる" => Some("〜てください : demande polie"),
                "みる" => Some("〜てみる : essayer de"),
                "おく" => Some("〜ておく : faire à l'avance"),
                "ある" => Some("〜てある : résultat laissé en place"),
                "くる" => Some("〜てくる : mouvement ou changement vers maintenant"),
                "いく" => Some("〜ていく : mouvement ou changement à partir de maintenant"),
                "くれる" => Some("〜てくれる : quelqu'un fait cela pour moi"),
                "あげる" => Some("〜てあげる : faire cela pour quelqu'un"),
                "もらう" => Some("〜てもらう : se faire faire quelque chose"),
                "ほしい" => Some("〜てほしい : vouloir que quelqu'un fasse"),
                _ => None,
            }
        } else {
            None
        };
        apres_te = m.pos == "助詞" && matches!(m.surface.as_str(), "て" | "で");
        if let Some(a) = auxiliaire_de_te {
            f.push(a);
            continue;
        }
        let forme = match m.base.as_str() {
            "ます" => "forme polie (ます)",
            "た" if m.surface.ends_with('ら') => "〜たら : « si, quand »",
            "た" => "passé",
            "ない" if m.surface.starts_with("なきゃ") => "〜なきゃ : « il faut »",
            "ない" => "négation",
            "ん" if m.pos == "助動詞" => "négation (familière)",
            "ぬ" => "négation",
            "たい" => "〜たい : avoir envie de",
            "れる" | "られる" => "passif, potentiel ou forme de respect",
            "せる" | "させる" => "causatif : faire (ou laisser) faire",
            "う" | "よう" => "volitif : « allons… », intention",
            "ば" => "〜ば : « si »",
            "なさる" => "〜なさい : ordre doux (parent, professeur)",
            "くださる" => "demande polie (ください)",
            "てる" | "でる" => "〜てる (= ている) : action en cours ou état",
            "ちゃう" | "じゃう" => "〜ちゃう (= てしまう) : achevé, parfois regretté",
            "すぎる" => "〜すぎる : trop",
            "やすい" => "〜やすい : facile à",
            "にくい" => "〜にくい : difficile à",
            "はじめる" | "始める" => "〜始める : se mettre à",
            "です" => "forme polie (です)",
            "ながら" => "〜ながら : « tout en »",
            "だ" if m.surface == "なら" => "〜なら : « si c'est le cas »",
            _ => continue,
        };
        f.push(forme);
    }
    if parties.len() > 1 && parties[parties.len() - 2].base == "ない" && parties.last().is_some_and(|m| m.surface == "で") {
        f.retain(|x| *x != "négation");
        f.push("〜ないで : « sans faire », ou « ne fais pas »");
    }
    // て seul en fin de verbe : enchaînement ou demande familière.
    else if parties.last().is_some_and(|m| m.pos == "助詞" && matches!(m.surface.as_str(), "て" | "で")) {
        f.push("forme en て : enchaînement, ou demande familière");
    }
    let mut vues = Vec::new();
    for x in f {
        if !vues.iter().any(|v| v == x) {
            vues.push(x.to_string());
        }
    }
    vues
}

pub fn blocs(mots: &[Mot]) -> Vec<Bloc> {
    let utiles: Vec<&Mot> = mots.iter().filter(|m| m.cliquable).collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < utiles.len() {
        let m = utiles[i];
        let premier = &m.parties[0];

        // の / ん qui transforme ce qui précède en nom : のは, んです…
        if matches!(m.texte.as_str(), "の" | "ん") && premier.pos == "名詞" && premier.sous == "非自立" {
            let suite = utiles.get(i + 1).filter(|s| matches!(s.texte.as_str(), "は" | "が" | "を" | "です" | "だ" | "だろ" | "でしょ"));
            if let Some(s) = suite {
                let role = match s.texte.as_str() {
                    "は" => "の transforme ce qui précède en nom, は en fait le thème",
                    "が" => "の transforme ce qui précède en nom, が en fait le sujet",
                    "を" => "の transforme ce qui précède en nom, を en fait l'objet",
                    _ => "ton explicatif : « c'est que… »",
                };
                out.push(Bloc {
                    texte: format!("{}{}", m.texte, s.texte),
                    lecture: String::new(),
                    base: None,
                    nature: "tournure".into(),
                    role: role.into(),
                    formes: Vec::new(),
                    chercher: None,
                });
                i += 2;
                continue;
            }
        }

        // で + も se lit d'un bloc.
        if m.texte == "で" && premier.pos == "助詞" && utiles.get(i + 1).is_some_and(|s| s.texte == "も") {
            out.push(Bloc {
                texte: "でも".into(),
                lecture: String::new(),
                base: None,
                nature: "particule".into(),
                role: particule("でも", "").unwrap_or_default().into(),
                formes: Vec::new(),
                chercher: None,
            });
            i += 2;
            continue;
        }

        let mut role = String::new();
        let mut chercher = Some((m.base.clone(), m.nature.clone()));
        match m.nature.as_str() {
            "名詞" if m.texte == "さ" && premier.sous == "接尾" => {
                role = "suffixe qui transforme un adjectif en nom".into();
                chercher = None;
            }
            "助詞" => {
                if let Some(r) = particule(&m.texte, &premier.sous) {
                    role = r.into();
                    chercher = None;
                }
            }
            "助動詞" => {
                let r = match (premier.base.as_str(), m.texte.as_str()) {
                    ("だ", "な") => Some("relie un adjectif en な au nom"),
                    ("だ", "なら") => Some("« si c'est… »"),
                    ("だ", "だろ" | "だろう") => Some("« sans doute », « hein ? »"),
                    ("だ", _) => Some("« être » (familier)"),
                    ("です", "でしょ" | "でしょう") => Some("« sans doute », « n'est-ce pas ? » (poli)"),
                    ("です", _) => Some("« être » (poli)"),
                    ("みたい", _) => Some("« on dirait »"),
                    ("らしい", _) => Some("« il paraît que »"),
                    _ => None,
                };
                if let Some(r) = r {
                    role = r.into();
                    chercher = None;
                }
            }
            _ => {}
        }
        let conjugable = matches!(m.nature.as_str(), "動詞" | "形容詞");
        let base = if m.suru { format!("{}する", m.base) } else { m.base.clone() };
        out.push(Bloc {
            texte: m.texte.clone(),
            lecture: if m.lecture == m.texte { String::new() } else { m.lecture.clone() },
            base: (base != m.texte && conjugable).then_some(base),
            nature: nom_nature(&m.nature).into(),
            role,
            formes: if conjugable { formes(&m.parties) } else { Vec::new() },
            chercher,
        });
        i += 1;
    }
    out
}

const TOURNURES: &[(&[&str], &str, &str)] = &[
    (&["てください", "でください"], "〜てください", "demande polie : « s'il te plaît, fais… »"),
    (&["なきゃ", "なくちゃ", "なければ", "ないといけ"], "〜なきゃ / 〜なければ", "obligation : « il faut »"),
    (&["てもいい", "でもいいですか"], "〜てもいい", "permission : « on peut »"),
    (&["てはいけ", "ちゃだめ", "ちゃダメ", "じゃだめ"], "〜てはいけない", "interdiction : « il ne faut pas »"),
    (&["ことがあ", "ことある"], "〜ことがある", "« il arrive que » ; après un passé, « avoir déjà… »"),
    (&["ことができ"], "〜ことができる", "« pouvoir »"),
    (&["ことにし"], "〜ことにする", "« décider de »"),
    (&["ことになっ", "ことになり", "ことになる"], "〜ことになる", "« il est décidé que »"),
    (&["ようになっ", "ようになり", "ようになる"], "〜ようになる", "« en venir à »"),
    (&["ほうがい", "方がい"], "〜ほうがいい", "conseil : « il vaut mieux »"),
    (&["かもしれ"], "〜かもしれない", "« peut-être »"),
    (&["と思"], "〜と思う", "« je pense que »"),
    (&["という", "っていう", "と言う"], "〜という", "« qu'on appelle », « le fait que »"),
    (&["てから"], "〜てから", "« après avoir »"),
    (&["前に", "まえに"], "〜前に", "« avant de »"),
    (&["つもり"], "〜つもり", "intention : « compter faire »"),
    (&["はず"], "〜はず", "« normalement, ça devrait »"),
    (&["じゃない", "じゃん"], "〜じゃない", "négation de « être », ou « n'est-ce pas ? »"),
    (&["んです", "んだ", "のです", "のだ"], "〜んです / 〜んだ", "ton explicatif : « c'est que… »"),
    (&["そうです", "そうだ"], "〜そう", "« il paraît que » ou « avoir l'air »"),
    (&["みたい"], "〜みたい", "« on dirait, comme »"),
    (&["ために"], "〜ために", "but : « pour »"),
    (&["ながら"], "〜ながら", "« tout en » : deux actions en même temps"),
    (&["どうしよう"], "どうしよう", "« qu'est-ce que je vais faire ? »"),
];

/// Tournures présentes dans la phrase. Un motif doit commencer au début d'un morphème,
/// pour ne pas voir « んだ » dans 読んだ.
pub fn tournures(mots: &[Mot]) -> Vec<Tournure> {
    let phrase: String = mots.iter().map(|m| m.texte.as_str()).collect();
    let mut debuts = Vec::new();
    let mut position = 0;
    for m in mots {
        if m.parties.is_empty() {
            position += m.texte.len();
        }
        for p in &m.parties {
            debuts.push(position);
            position += p.surface.len();
        }
    }
    TOURNURES
        .iter()
        .filter(|(motifs, _, _)| motifs.iter().any(|motif| phrase.match_indices(motif).any(|(i, _)| debuts.contains(&i))))
        .map(|(_, nom, explication)| Tournure { nom: (*nom).into(), explication: (*explication).into() })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analyse::Analyseur;

    fn analyser(phrase: &str) -> (Vec<Bloc>, Vec<String>) {
        let mots = Analyseur::new().unwrap().analyser(phrase, &|_| false).unwrap();
        (blocs(&mots), tournures(&mots).into_iter().map(|t| t.nom).collect())
    }
    fn bloc<'a>(b: &'a [Bloc], texte: &str) -> &'a Bloc {
        b.iter().find(|x| x.texte == texte).unwrap_or_else(|| panic!("{texte} absent de {b:#?}"))
    }
    fn a_la_forme(b: &Bloc, debut: &str) -> bool {
        b.formes.iter().any(|f| f.starts_with(debut))
    }

    #[test]
    fn phrase_de_l_episode() {
        let (b, t) = analyser("笹を食べながらのんびりするのは最高だなぁ。");
        assert!(bloc(&b, "を").role.starts_with("complément d'objet"));
        assert!(bloc(&b, "ながら").role.starts_with("« tout en"));
        assert!(bloc(&b, "のは").role.contains("thème"));
        assert!(b.iter().all(|x| x.texte != "。"));
        assert!(t.contains(&"〜ながら".to_string()), "{t:?}");
    }

    #[test]
    fn passe_poli_negation_et_te_iru() {
        let (b, _) = analyser("食べました");
        let v = bloc(&b, "食べました");
        assert_eq!(v.base.as_deref(), Some("食べる"));
        assert!(a_la_forme(v, "forme polie") && a_la_forme(v, "passé"), "{v:?}");
        let (b, _) = analyser("見ていない");
        let v = bloc(&b, "見ていない");
        assert!(a_la_forme(v, "〜ている") && a_la_forme(v, "négation"), "{v:?}");
    }

    #[test]
    fn demande_et_ordre_doux() {
        let (b, t) = analyser("ちょっと待ってください");
        assert!(a_la_forme(bloc(&b, "待ってください"), "〜てください"), "{b:#?}");
        assert!(t.contains(&"〜てください".to_string()));
        let (b, _) = analyser("どきなさい");
        assert!(a_la_forme(bloc(&b, "どきなさい"), "〜なさい"), "{b:#?}");
    }

    #[test]
    fn naide_et_demo() {
        let (b, _) = analyser("働かないでバイトでも探して");
        assert_eq!(bloc(&b, "働かないで").formes, vec!["〜ないで : « sans faire », ou « ne fais pas »".to_string()]);
        assert!(bloc(&b, "でも").role.contains("même"));
    }

    #[test]
    fn pas_de_fausse_tournure_au_milieu_d_un_mot() {
        let (_, t) = analyser("本を読んだ");
        assert!(!t.contains(&"〜んです / 〜んだ".to_string()), "{t:?}");
        let (_, t) = analyser("行くんだ");
        assert!(t.contains(&"〜んです / 〜んだ".to_string()), "{t:?}");
    }
}
