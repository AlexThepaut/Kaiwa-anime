//! Repère dans une réplique les points de grammaire des leçons Kaiwa.
//! Les motifs sont écrits ici ; les titres, objectifs et la progression viennent de Kaiwa (lecture seule).

use crate::analyse::{Morceau, Mot};
use crate::connaissances::Instantane;
use serde::Serialize;
use std::collections::HashMap;

struct Regle {
    nom: &'static str,
    /// Unités de Kaiwa qui enseignent ce point.
    unites: &'static [&'static str],
    /// Faux pour les formes si fréquentes qu'un signal à chaque réplique serait du bruit.
    signaler: bool,
    trouve: fn(&[&Morceau], usize) -> bool,
}

fn base(m: &[&Morceau], i: usize, b: &str) -> bool {
    m.get(i).is_some_and(|x| x.base == b)
}
fn texte(m: &[&Morceau], i: usize, t: &str) -> bool {
    m.get(i).is_some_and(|x| x.surface == t)
}
fn avant(m: &[&Morceau], i: usize, n: usize) -> Option<usize> {
    let j = i.checked_sub(n)?;
    m.get(j).map(|_| j)
}
fn precede(m: &[&Morceau], i: usize, f: impl Fn(&Morceau) -> bool) -> bool {
    avant(m, i, 1).is_some_and(|j| f(m[j]))
}
fn te(m: &Morceau) -> bool {
    m.pos == "助詞" && m.sous == "接続助詞" && matches!(m.surface.as_str(), "て" | "で")
}
/// « ます » à la position donnée (ます, まし, ませ, ましょ).
fn masu(m: &[&Morceau], i: usize) -> bool {
    base(m, i, "ます")
}
fn kudasai(m: &[&Morceau], i: usize) -> bool {
    base(m, i, "くださる")
}
fn negation(m: &[&Morceau], i: usize) -> bool {
    base(m, i, "ない") || (base(m, i, "ん") && m[i].pos == "助動詞")
}
/// じゃ / では : le « être » nié.
fn copule_niee(m: &[&Morceau], i: usize) -> bool {
    texte(m, i, "じゃ") || (texte(m, i, "は") && avant(m, i, 1).is_some_and(|j| texte(m, j, "で")))
}
fn verbe_principal(m: &[&Morceau], i: usize, formes: &[&str]) -> bool {
    formes.contains(&m[i].base.as_str()) && m[i].pos == "動詞" && !precede(m, i, te)
}
fn adjectif(m: &Morceau) -> bool {
    m.pos == "形容詞"
}

const REGLES: &[Regle] = &[
    Regle { nom: "〜を ください", unites: &["L2-U8"], signaler: true, trouve: |m, i| kudasai(m, i) && precede(m, i, |p| p.surface == "を" || p.pos == "名詞") },
    Regle { nom: "N じゃないです", unites: &["L2-U6"], signaler: true, trouve: |m, i| negation(m, i) && !texte(m, i + 1, "た") && !base(m, i + 1, "た") && avant(m, i, 1).is_some_and(|j| copule_niee(m, j) && !precede(m, j, |p| p.pos == "動詞")) },
    Regle { nom: "〜ます / 〜ません", unites: &["L3-U1", "L3-U2", "L3-U3"], signaler: false, trouve: |m, i| masu(m, i) && !base(m, i + 1, "た") && !texte(m, i + 1, "う") && !texte(m, i + 2, "か") },
    Regle { nom: "〜ませんか", unites: &["L3-U10"], signaler: true, trouve: |m, i| masu(m, i) && texte(m, i, "ませ") && texte(m, i + 1, "ん") && texte(m, i + 2, "か") },
    Regle { nom: "あります", unites: &["L4-U1", "L4-U4"], signaler: false, trouve: |m, i| verbe_principal(m, i, &["ある"]) },
    Regle { nom: "います", unites: &["L4-U2"], signaler: false, trouve: |m, i| verbe_principal(m, i, &["いる"]) },
    Regle { nom: "でした / じゃなかった", unites: &["L4-U7"], signaler: true, trouve: |m, i| (base(m, i, "です") && base(m, i + 1, "た")) || (base(m, i, "ない") && base(m, i + 1, "た") && avant(m, i, 1).is_some_and(|j| copule_niee(m, j))) },
    Regle { nom: "〜ました / 〜ませんでした", unites: &["L4-U8"], signaler: true, trouve: |m, i| masu(m, i) && (base(m, i + 1, "た") || (texte(m, i + 1, "ん") && base(m, i + 2, "です") && base(m, i + 3, "た"))) },
    Regle { nom: "adjectif en い : 〜くない", unites: &["L5-U1", "L5-U2"], signaler: true, trouve: |m, i| adjectif(m[i]) && m[i].surface.ends_with('く') && base(m, i + 1, "ない") },
    Regle { nom: "adjectif en い : 〜かった", unites: &["L5-U5"], signaler: true, trouve: |m, i| adjectif(m[i]) && m[i].surface.ends_with("かっ") && base(m, i + 1, "た") },
    Regle { nom: "好き / きらい", unites: &["L5-U8"], signaler: true, trouve: |m, i| matches!(m[i].base.as_str(), "好き" | "大好き" | "嫌い" | "きらい" | "すき" | "だいすき") && m[i].pos == "名詞" },
    Regle { nom: "〜ましょう / 〜ましょうか", unites: &["L5-U9", "L6-U11"], signaler: true, trouve: |m, i| masu(m, i) && texte(m, i + 1, "う") },
    Regle { nom: "forme en て", unites: &["L6-U1", "L6-U2", "L6-U3", "L6-U4", "L6-U5"], signaler: false, trouve: |m, i| te(m[i]) },
    Regle { nom: "〜てください", unites: &["L6-U6"], signaler: true, trouve: |m, i| kudasai(m, i) && precede(m, i, te) },
    Regle { nom: "〜てもいい", unites: &["L6-U8"], signaler: true, trouve: |m, i| te(m[i]) && texte(m, i + 1, "も") && (base(m, i + 2, "いい") || base(m, i + 2, "よい")) },
    Regle { nom: "〜てはいけない", unites: &["L6-U9"], signaler: true, trouve: |m, i| (te(m[i]) && texte(m, i + 1, "は") && (base(m, i + 2, "いける") || base(m, i + 2, "だめ"))) || (matches!(m[i].surface.as_str(), "ちゃ" | "じゃ") && te(m[i]) && (base(m, i + 1, "いける") || base(m, i + 1, "だめ") || base(m, i + 1, "ダメ"))) },
    Regle { nom: "〜から (raison)", unites: &["L6-U10", "L9-U10"], signaler: true, trouve: |m, i| texte(m, i, "から") && m[i].sous == "接続助詞" && !precede(m, i, te) },
    Regle { nom: "〜ている", unites: &["L7-U3", "L7-U4", "L7-U5", "L7-U6"], signaler: true, trouve: |m, i| (te(m[i]) && base(m, i + 1, "いる")) || (m[i].pos == "動詞" && matches!(m[i].base.as_str(), "てる" | "でる") && m[i].sous == "非自立") },
    Regle { nom: "adjectif en い + て", unites: &["L7-U8a"], signaler: true, trouve: |m, i| adjectif(m[i]) && m[i].surface.ends_with('く') && texte(m, i + 1, "て") },
    Regle { nom: "〜が (mais)", unites: &["L7-U8b"], signaler: false, trouve: |m, i| texte(m, i, "が") && m[i].sous == "接続助詞" },
    Regle { nom: "base + に行く / 来る", unites: &["L7-U10"], signaler: true, trouve: |m, i| texte(m, i, "に") && precede(m, i, |p| p.pos == "動詞" && p.forme.starts_with("連用")) && matches!(m.get(i + 1).map(|x| x.base.as_str()), Some("行く" | "いく" | "来る" | "くる" | "帰る" | "かえる")) },
    Regle { nom: "〜と思う", unites: &["L8-U6", "L9-U6"], signaler: true, trouve: |m, i| texte(m, i, "と") && (base(m, i + 1, "思う") || base(m, i + 1, "おもう")) },
    Regle { nom: "〜と言っていた", unites: &["L8-U9", "L9-U7"], signaler: true, trouve: |m, i| matches!(m[i].surface.as_str(), "と" | "って") && (base(m, i + 1, "言う") || base(m, i + 1, "いう")) && m.get(i + 2).is_some_and(|x| te(x)) },
    Regle { nom: "〜ないでください", unites: &["L8-U10"], signaler: true, trouve: |m, i| negation(m, i) && texte(m, i + 1, "で") && kudasai(m, i + 2) },
    Regle { nom: "verbe + のが 好き / 上手…", unites: &["L8-U11"], signaler: true, trouve: |m, i| texte(m, i, "の") && precede(m, i, |p| p.pos == "動詞") && texte(m, i + 1, "が") && m.get(i + 2).is_some_and(|x| matches!(x.base.as_str(), "好き" | "大好き" | "嫌い" | "上手" | "下手" | "すき" | "じょうず" | "へた")) },
    Regle { nom: "もう〜ました / まだ〜ていません", unites: &["L9-U9"], signaler: true, trouve: |m, i| (texte(m, i, "まだ") && m[i + 1..].windows(2).any(|w| te(w[0]) && w[1].base == "いる")) || (texte(m, i, "もう") && m[i + 1..].windows(2).any(|w| w[0].base == "ます" && w[1].base == "た")) },
    Regle { nom: "comparaison : より / ほうが", unites: &["L10-U1", "L10-U2"], signaler: true, trouve: |m, i| (texte(m, i, "より") && m[i].pos == "助詞") || (texte(m, i, "の") && matches!(m.get(i + 1).map(|x| x.surface.as_str()), Some("ほう" | "方")) && texte(m, i + 2, "が")) },
    Regle { nom: "いちばん", unites: &["L10-U6"], signaler: true, trouve: |m, i| matches!(m[i].surface.as_str(), "いちばん" | "一番") },
    Regle { nom: "〜つもり", unites: &["L10-U8", "L10-U9"], signaler: true, trouve: |m, i| texte(m, i, "つもり") },
    Regle { nom: "〜くなる / 〜になる", unites: &["L10-U10", "L10-U11"], signaler: true, trouve: |m, i| base(m, i, "なる") && m[i].pos == "動詞" && precede(m, i, |p| (adjectif(p) && p.surface.ends_with('く')) || p.surface == "に") },
    Regle { nom: "〜たい", unites: &["L11-U1", "L11-U2", "L11-U4"], signaler: true, trouve: |m, i| base(m, i, "たい") && m[i].pos == "助動詞" },
    Regle { nom: "〜たがる", unites: &["L11-U3"], signaler: true, trouve: |m, i| base(m, i, "たがる") },
    Regle { nom: "〜たり〜たりする", unites: &["L11-U5", "L11-U6"], signaler: true, trouve: |m, i| matches!(m[i].surface.as_str(), "たり" | "だり") && m[i].pos == "助詞" },
    Regle { nom: "〜ことがある", unites: &["L11-U7", "L11-U8", "L11-U9", "L11-U10"], signaler: true, trouve: |m, i| texte(m, i, "こと") && (base(m, i + 1, "ある") || (matches!(m.get(i + 1).map(|x| x.surface.as_str()), Some("が" | "は" | "も")) && (base(m, i + 2, "ある") || base(m, i + 2, "ない")))) },
    Regle { nom: "N や N", unites: &["L11-U11"], signaler: false, trouve: |m, i| texte(m, i, "や") && m[i].sous == "並立助詞" },
    Regle { nom: "〜んです", unites: &["L12-U1", "L12-U2", "L12-U3", "L12-U4", "L12-U5"], signaler: true, trouve: |m, i| matches!(m[i].surface.as_str(), "ん" | "の") && m[i].pos == "名詞" && m[i].sous == "非自立" && (base(m, i + 1, "です") || base(m, i + 1, "だ")) },
    Regle { nom: "〜すぎる", unites: &["L12-U6", "L12-U7"], signaler: true, trouve: |m, i| (base(m, i, "すぎる") || base(m, i, "過ぎる")) && m[i].sous == "非自立" },
    Regle { nom: "〜ほうがいい", unites: &["L12-U8", "L12-U9"], signaler: true, trouve: |m, i| matches!(m[i].surface.as_str(), "ほう" | "方") && texte(m, i + 1, "が") && (base(m, i + 2, "いい") || base(m, i + 2, "よい")) },
    Regle { nom: "〜ので", unites: &["L12-U10", "L12-U11"], signaler: true, trouve: |m, i| texte(m, i, "ので") && m[i].pos == "助詞" },
    Regle { nom: "〜なければ / 〜なきゃ いけない", unites: &["L12-U12", "L12-U13"], signaler: true, trouve: |m, i| negation(m, i) && m[i].pos == "助動詞" && (m[i].surface.starts_with("なきゃ") || (m[i].surface == "なけれ" && texte(m, i + 1, "ば"))) },
    Regle { nom: "〜でしょう", unites: &["L12-U14", "L12-U15"], signaler: true, trouve: |m, i| base(m, i, "です") && texte(m, i, "でしょ") },
];

#[derive(Debug, Clone, Serialize)]
pub struct Unite {
    pub id: String,
    pub titre: String,
    pub objectif: String,
    /// Leçon commencée dans Kaiwa.
    pub vue: bool,
}

#[derive(Debug, Serialize)]
pub struct Point {
    pub nom: &'static str,
    pub vu: bool,
    /// L'unité à montrer : la dernière vue, sinon la première à venir.
    pub unite: Unite,
}

/// Unités de Kaiwa, avec leur progression.
pub struct Cours(HashMap<String, Unite>);

impl Cours {
    pub fn construire(i: &Instantane) -> Self {
        let champ = |d: &serde_json::Value, n: &str| d[n].as_str().unwrap_or("").to_string();
        Cours(
            i.programme
                .iter()
                .map(|(id, d)| {
                    let r = &i.etat["units"][id];
                    let vue = r["read"] == true || r["s"].as_f64().unwrap_or(0.0) > 0.0;
                    (id.clone(), Unite { id: id.clone(), titre: champ(d, "title"), objectif: champ(d, "goal"), vue })
                })
                .collect(),
        )
    }

    fn reperer<'a>(&'a self, mots: &[Mot]) -> impl Iterator<Item = (&'static Regle, Unite)> + 'a {
        let m: Vec<Morceau> = mots.iter().flat_map(|x| x.parties.clone()).collect();
        let trouvees: Vec<&'static Regle> = {
            let r: Vec<&Morceau> = m.iter().collect();
            REGLES.iter().filter(|regle| (0..r.len()).any(|i| (regle.trouve)(&r, i))).collect()
        };
        trouvees.into_iter().filter_map(|regle| {
            let unites = || regle.unites.iter().filter_map(|u| self.0.get(*u));
            let unite = unites().filter(|u| u.vue).last().or_else(|| unites().next())?;
            Some((regle, unite.clone()))
        })
    }

    /// Points présents dans une phrase, ceux des leçons vues d'abord.
    pub fn points(&self, mots: &[Mot]) -> Vec<Point> {
        let mut p: Vec<Point> = self.reperer(mots).map(|(r, unite)| Point { nom: r.nom, vu: unite.vue, unite }).collect();
        p.sort_by_key(|x| !x.vu);
        p
    }

    /// Ce qui mérite d'être signalé sous les yeux : un point vu en leçon, et pas omniprésent.
    pub fn signaux(&self, mots: &[Mot]) -> Vec<&'static str> {
        self.reperer(mots).filter(|(r, u)| r.signaler && u.vue).map(|(r, _)| r.nom).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analyse::Analyseur;
    use serde_json::json;

    /// Cours où toutes les unités citées existent ; celles de L1 à L5 sont vues.
    fn cours() -> Cours {
        let mut unites = serde_json::Map::new();
        let programme = REGLES
            .iter()
            .flat_map(|r| r.unites)
            .map(|u| {
                if ["L2-", "L3-", "L4-", "L5-"].iter().any(|p| u.starts_with(p)) {
                    unites.insert(u.to_string(), json!({ "s": 3 }));
                }
                (u.to_string(), json!({ "title": u, "goal": "" }))
            })
            .collect();
        Cours::construire(&Instantane { programme, etat: json!({ "units": unites }), ..Default::default() })
    }

    #[test]
    fn chaque_point_est_reconnu_dans_sa_phrase() {
        let a = Analyseur::new().unwrap();
        let c = cours();
        for (phrase, attendu) in [
            ("これをください", "〜を ください"),
            ("魚じゃないです", "N じゃないです"),
            ("毎晩寝ます", "〜ます / 〜ません"),
            ("映画を見ませんか", "〜ませんか"),
            ("あそこにバス停がありますよ", "あります"),
            ("猫がいます", "います"),
            ("昨日は日曜日でした", "でした / じゃなかった"),
            ("友達に会いました", "〜ました / 〜ませんでした"),
            ("カフェに行きませんでした", "〜ました / 〜ませんでした"),
            ("高くないです", "adjectif en い : 〜くない"),
            ("楽しかったです", "adjectif en い : 〜かった"),
            ("テニスが大好きです", "好き / きらい"),
            ("ゲームをやりましょう", "〜ましょう / 〜ましょうか"),
            ("ちょっと待ってください", "〜てください"),
            ("食べてもいいですか", "〜てもいい"),
            ("吸ってはいけません", "〜てはいけない"),
            ("暑いから帰る", "〜から (raison)"),
            ("ゴロゴロしている", "〜ている"),
            ("何してるの", "〜ている"),
            ("映画を見に行く", "base + に行く / 来る"),
            ("ないと思います", "〜と思う"),
            ("行きたいと言っていました", "〜と言っていた"),
            ("吸わないでください", "〜ないでください"),
            ("寝るのが好きだ", "verbe + のが 好き / 上手…"),
            ("まだ食べていません", "もう〜ました / まだ〜ていません"),
            ("パンより米がいい", "comparaison : より / ほうが"),
            ("一番好き", "いちばん"),
            ("行くつもりです", "〜つもり"),
            ("寒くなる", "〜くなる / 〜になる"),
            ("働きたくない", "〜たい"),
            ("読んだり寝たりする", "〜たり〜たりする"),
            ("行ったことがあります", "〜ことがある"),
            ("行くんです", "〜んです"),
            ("食べすぎた", "〜すぎる"),
            ("寝たほうがいい", "〜ほうがいい"),
            ("雨なので帰る", "〜ので"),
            ("働かなきゃ", "〜なければ / 〜なきゃ いけない"),
            ("そうでしょう", "〜でしょう"),
        ] {
            let mots = a.analyser(phrase, &|_| false).unwrap();
            let noms: Vec<_> = c.points(&mots).iter().map(|p| p.nom).collect();
            assert!(noms.contains(&attendu), "{phrase} : {attendu} absent de {noms:?}");
        }
    }

    #[test]
    fn pas_de_confusion_entre_formes_voisines() {
        let a = Analyseur::new().unwrap();
        let c = cours();
        let noms = |phrase: &str| c.points(&a.analyser(phrase, &|_| false).unwrap()).iter().map(|p| p.nom).collect::<Vec<_>>();
        assert!(!noms("映画を見ませんか").contains(&"〜ます / 〜ません"));
        assert!(!noms("食べています").contains(&"います"));
        assert!(!noms("ちょっと待ってください").contains(&"〜を ください"));
        assert!(!noms("東京から来た").contains(&"〜から (raison)"));
        assert!(!noms("魚じゃなかったです").contains(&"N じゃないです"));
        assert!(!noms("前からあるじゃない").contains(&"N じゃないです"));
        assert!(!noms("ダジャレがなければなぁ").contains(&"〜なければ / 〜なきゃ いけない"));
    }

    /// KAIWA_PERSO=… KAIWA_CONTENU=… KAIWA_SRT=… cargo test points_d_un_episode -- --ignored --nocapture
    #[test]
    #[ignore]
    fn points_d_un_episode() {
        let lire = |v: &str| -> serde_json::Value { serde_json::from_slice(&std::fs::read(std::env::var(v).expect(v)).unwrap()).unwrap() };
        let (perso, contenu) = (lire("KAIWA_PERSO"), lire("KAIWA_CONTENU"));
        let docs = |s: &serde_json::Value, c: &str| s["collections"][c].as_array().cloned().unwrap_or_default();
        let i = Instantane {
            etat: docs(&perso, "learn").into_iter().find(|d| d["id"] == "state").unwrap()["data"].clone(),
            programme: docs(&contenu, "curriculum").into_iter().map(|d| (d["id"].as_str().unwrap().to_string(), d["data"].clone())).collect(),
            ..Default::default()
        };
        let c = Cours::construire(&i);
        for r in REGLES {
            for u in r.unites {
                assert!(c.0.contains_key(*u), "unité inconnue de Kaiwa : {u}");
            }
        }
        let a = Analyseur::new().unwrap();
        let mut exemples: std::collections::BTreeMap<(bool, &str), Vec<String>> = Default::default();
        let (mut total, mut signalees) = (0, 0);
        for r in crate::sous_titres::lire_srt(&std::fs::read_to_string(std::env::var("KAIWA_SRT").unwrap()).unwrap()) {
            let mots: Vec<Mot> = r.texte.lines().flat_map(|l| a.analyser(l, &|_| false).unwrap()).collect();
            total += 1;
            signalees += usize::from(!c.signaux(&mots).is_empty());
            for p in c.points(&mots) {
                exemples.entry((p.vu, p.nom)).or_default().push(r.texte.replace('\n', " "));
            }
        }
        println!("répliques avec un signal : {signalees}/{total}");
        for ((vu, nom), ex) in exemples {
            println!("{} {nom} ×{} : {}", if vu { "VU    " } else { "à venir" }, ex.len(), ex.iter().take(3).cloned().collect::<Vec<_>>().join(" ‖ "));
        }
    }

    #[test]
    fn seuls_les_points_vus_et_peu_frequents_sont_signales() {
        let a = Analyseur::new().unwrap();
        let c = cours();
        let s = |phrase: &str| c.signaux(&a.analyser(phrase, &|_| false).unwrap());
        assert_eq!(s("映画を見ませんか"), ["〜ませんか"]);
        // Fréquent, ou pas encore vu : rien.
        assert!(s("猫がいます").is_empty());
        assert!(s("ちょっと待ってください").is_empty());
    }
}
