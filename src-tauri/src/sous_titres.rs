//! Lecture des sous-titres `.srt`, `.vtt`, `.ass` / `.ssa` et recherche du fichier qui correspond à un épisode.

use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Debug, Serialize, PartialEq)]
pub struct Replique {
    pub debut: f64,
    pub fin: f64,
    pub texte: String,
}

pub const EXTENSIONS: [&str; 4] = ["srt", "ass", "ssa", "vtt"];

pub fn est_sous_titres(p: &Path) -> bool {
    p.extension().is_some_and(|x| EXTENSIONS.iter().any(|e| x.eq_ignore_ascii_case(e)))
}

/// UTF-8, ou UTF-16 signalé par sa marque d'ordre des octets.
fn decoder(octets: &[u8]) -> Result<String, String> {
    let utf16 = |paire: fn([u8; 2]) -> u16| {
        let unites: Vec<u16> = octets[2..].chunks_exact(2).map(|c| paire([c[0], c[1]])).collect();
        String::from_utf16(&unites).map_err(|_| "Le fichier UTF-16 est illisible.".to_string())
    };
    match octets {
        [0xFF, 0xFE, ..] => utf16(u16::from_le_bytes),
        [0xFE, 0xFF, ..] => utf16(u16::from_be_bytes),
        _ => String::from_utf8(octets.to_vec()).map_err(|_| "Le fichier n'est ni en UTF-8 ni en UTF-16.".to_string()),
    }
}

/// Répliques d'un fichier de sous-titres, d'après son extension.
pub fn lire(chemin: &Path) -> Result<Vec<Replique>, String> {
    let extension = chemin.extension().map(|x| x.to_string_lossy().to_lowercase()).unwrap_or_default();
    if !EXTENSIONS.contains(&extension.as_str()) {
        return Err("Sous-titres pris en charge : .srt, .vtt, .ass et .ssa.".into());
    }
    let contenu = decoder(&std::fs::read(chemin).map_err(|e| format!("Lecture impossible : {e}"))?)?;
    Ok(match extension.as_str() {
        "ass" | "ssa" => lire_ass(&contenu),
        _ => lire_srt(&contenu),
    })
}

/// « 01:02:03,456 » (SRT), « 02:03.456 » (VTT) ou « 1:02:03.45 » (ASS).
fn temps(s: &str) -> Option<f64> {
    let s = s.trim().replace(',', ".");
    let parts: Vec<&str> = s.split(':').collect();
    if !(2..=3).contains(&parts.len()) {
        return None;
    }
    parts.iter().try_fold(0.0, |total, p| p.parse::<f64>().ok().map(|v| total * 60.0 + v))
}

/// Retire les balises `<i>`, `<font …>`, `<v Nom>`, les lectures `<rt>` et les codes `{\an8}`.
fn nettoyer(ligne: &str) -> String {
    let mut ligne = ligne.to_string();
    while let Some(debut) = ligne.find("<rt>") {
        let fin = ligne[debut..].find("</rt>").map_or(ligne.len(), |f| debut + f + 5);
        ligne.replace_range(debut..fin, "");
    }
    let mut out = String::new();
    let mut fermant: Option<char> = None;
    for c in ligne.chars() {
        match fermant {
            Some(f) if c == f => fermant = None,
            Some(_) => {}
            None if c == '<' => fermant = Some('>'),
            None if c == '{' => fermant = Some('}'),
            None => out.push(c),
        }
    }
    let out = out.replace("\\N", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ").replace("&lrm;", "").replace("&rlm;", "").replace("&amp;", "&");
    out.trim().to_string()
}

/// Génériques de l'équipe de sous-titrage (chinois, adresses web) glissés parmi les répliques.
fn est_generique(texte: &str) -> bool {
    ["字幕組", "字幕组", "字幕由", "www.", "翻译", "校对", "时间轴"].iter().any(|m| texte.contains(m))
}

pub fn lire_srt(contenu: &str) -> Vec<Replique> {
    let contenu = contenu.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let mut repliques = Vec::new();
    let mut lignes = contenu.lines().peekable();
    while let Some(ligne) = lignes.next() {
        let Some((a, b)) = ligne.split_once("-->") else { continue };
        let (Some(debut), Some(fin)) = (temps(a), temps(b.split_whitespace().next().unwrap_or(""))) else { continue };
        let mut texte = Vec::new();
        while let Some(l) = lignes.peek() {
            if l.trim().is_empty() || l.contains("-->") {
                break;
            }
            let propre = nettoyer(lignes.next().unwrap_or_default());
            if !propre.is_empty() {
                texte.push(propre);
            }
        }
        if !texte.is_empty() && fin > debut && !texte.iter().any(|t| est_generique(t)) {
            repliques.push(Replique { debut, fin, texte: texte.join("\n") });
        }
    }
    repliques.sort_by(|a, b| a.debut.total_cmp(&b.debut));
    repliques
}

fn japonais(s: &str) -> bool {
    s.chars().any(|c| matches!(c, 'ぁ'..='ゖ' | 'ァ'..='ヺ' | '一'..='龯' | '々' | 'ｦ'..='ﾟ'))
}

/// Mots d'un nom de style : « OP_JP » → op, jp.
fn mots_de_style(style: &str) -> Vec<String> {
    style
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .map(|m| m.trim_end_matches(|c: char| c.is_ascii_digit()).to_string())
        .filter(|m| !m.is_empty())
        .collect()
}

fn a_un_mot(style: &str, mots: &[&str]) -> bool {
    mots_de_style(style).iter().any(|m| mots.contains(&m.as_str()))
}

/// Styles qui ne portent pas de dialogue : panneaux, génériques, titres, notes, karaoké.
fn hors_dialogue(style: &str) -> bool {
    let bas = style.to_lowercase();
    a_un_mot(style, &["op", "ed", "sign", "signs", "title", "titles", "note", "notes", "staff", "credit", "credits", "screen", "song", "lyrics"])
        || ["karaoke", "タイトル", "画面", "歌詞", "注釈", "标题", "注释", "片头", "片尾", "广告", "制作", "tittle", "title"].iter().any(|m| bas.contains(m))
}

/// Texte d'une ligne ASS sans ses codes `{…}`.
fn texte_ass(brut: &str) -> String {
    let mut out = String::new();
    let mut dans = false;
    for c in brut.chars() {
        match c {
            '{' => dans = true,
            '}' => dans = false,
            c if !dans => out.push(c),
            _ => {}
        }
    }
    out.replace("\\N", "\n").replace("\\n", " ").replace("\\h", " ").lines().map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join("\n")
}

/// Dialogue d'un fichier ASS / SSA. Dans un fichier bilingue, seul le japonais est gardé.
pub fn lire_ass(contenu: &str) -> Vec<Replique> {
    struct Ligne {
        style: String,
        placee: bool,
        replique: Replique,
    }
    let mut colonnes: Vec<String> = Vec::new();
    let mut dans_evenements = false;
    let mut lignes = Vec::new();
    for l in contenu.trim_start_matches('\u{feff}').lines() {
        let l = l.trim();
        if l.starts_with('[') {
            dans_evenements = l.eq_ignore_ascii_case("[events]");
            continue;
        }
        if !dans_evenements {
            continue;
        }
        if let Some(format) = l.strip_prefix("Format:") {
            colonnes = format.split(',').map(|c| c.trim().to_lowercase()).collect();
            continue;
        }
        let Some(valeurs) = l.strip_prefix("Dialogue:") else { continue };
        // Le texte est la dernière colonne : ses virgules lui appartiennent.
        let champs: Vec<&str> = valeurs.splitn(colonnes.len().max(1), ',').collect();
        let champ = |nom: &str| colonnes.iter().position(|c| c == nom).and_then(|i| champs.get(i)).map(|v| v.trim());
        let (Some(debut), Some(fin), Some(brut)) = (champ("start").and_then(temps), champ("end").and_then(temps), champ("text")) else { continue };
        let style = champ("style").unwrap_or("").to_string();
        // Dessins vectoriels et karaoké syllabe par syllabe : jamais du dialogue.
        if brut.contains("\\p1") || brut.contains("\\k") || brut.contains("\\K") || hors_dialogue(&style) {
            continue;
        }
        let texte = texte_ass(brut);
        if fin > debut && japonais(&texte) && !est_generique(&texte) {
            let placee = brut.contains("\\pos(") || brut.contains("\\move(");
            lignes.push(Ligne { style, placee, replique: Replique { debut, fin, texte } });
        }
    }
    // Un texte placé à l'écran est d'ordinaire un panneau ; sauf si presque tout le fichier est placé.
    if lignes.iter().filter(|l| l.placee).count() * 2 < lignes.len() {
        lignes.retain(|l| !l.placee);
    }
    // Les noms chinois et japonais se collent au reste (« 白熊日文 ») : on les cherche n'importe où.
    let japonaise = |style: &str| {
        a_un_mot(style, &["jp", "ja", "jpn", "jap", "japanese"]) || ["日文", "日语", "日語", "日本語"].iter().any(|m| style.contains(m))
    };
    let chinoise = |style: &str| a_un_mot(style, &["ch", "chs", "cht", "chi", "chn", "zh", "sc", "tc", "cn"]) || style.contains("中文");
    if lignes.iter().any(|l| japonaise(&l.style)) {
        lignes.retain(|l| japonaise(&l.style));
    } else {
        lignes.retain(|l| !chinoise(&l.style));
    }
    let mut repliques: Vec<Replique> = lignes.into_iter().map(|l| l.replique).collect();
    repliques.sort_by(|a, b| a.debut.total_cmp(&b.debut));
    // Calques superposés (contour, ombre) : une même réplique répétée.
    repliques.dedup_by(|a, b| a.debut == b.debut && a.texte == b.texte);
    repliques
}

/// Saison et épisode d'un « S02E05 », quel que soit ce qui l'entoure (points, espaces, texte japonais).
pub fn saison_episode(nom: &str) -> Option<(u32, u32)> {
    let o = nom.as_bytes();
    let chiffres = |debut: usize| o[debut.min(o.len())..].iter().take_while(|c| c.is_ascii_digit()).count();
    (0..o.len()).find_map(|i| {
        if !matches!(o[i], b'S' | b's') || (i > 0 && o[i - 1].is_ascii_alphanumeric()) {
            return None;
        }
        let s = chiffres(i + 1);
        let e = i + 1 + s;
        if !(1..=2).contains(&s) || !matches!(o.get(e), Some(b'E' | b'e')) {
            return None;
        }
        let n = chiffres(e + 1);
        if !(1..=3).contains(&n) {
            return None;
        }
        Some((nom[i + 1..e].parse().ok()?, nom[e + 1..e + 1 + n].parse().ok()?))
    })
}

/// « 05 », « E05 » ou « 05v2 ».
fn nombre(mot: &str) -> Option<u32> {
    let mot = mot.strip_prefix('E').unwrap_or(mot);
    let mot = match mot.split_once(['v', 'V']) {
        Some((n, version)) if !version.is_empty() && version.chars().all(|c| c.is_ascii_digit()) => n,
        _ => mot,
    };
    ((1..=3).contains(&mot.len()) && mot.chars().all(|c| c.is_ascii_digit())).then(|| mot.parse().ok()).flatten()
}

/// Numéro d'épisode d'un nom de fichier : « S01E05 », sinon « - 05 » ou « E05 » hors crochets (résolution, codecs),
/// sinon un crochet qui ne contient que le numéro : « [05] ».
pub fn numero_episode(nom: &str) -> Option<u32> {
    if let Some((_, episode)) = saison_episode(nom) {
        return Some(episode);
    }
    let mut hors = String::new();
    let mut crochets = Vec::new();
    let mut dedans = String::new();
    let mut profondeur = 0;
    for c in nom.chars() {
        match c {
            '[' | '(' | '{' | '【' => {
                profondeur += 1;
                dedans.clear();
            }
            ']' | ')' | '}' | '】' => {
                profondeur -= 1;
                crochets.push(std::mem::take(&mut dedans));
            }
            _ if profondeur == 0 => hors.push(c),
            _ => dedans.push(c),
        }
    }
    let stem = hors.rsplit_once('.').map_or(hors.as_str(), |(s, _)| s);
    let dehors = stem
        .split(|c: char| c.is_whitespace() || c == '_' || c == '-')
        .filter_map(|mot| nombre(mot.split('.').next().unwrap_or(mot)))
        .last();
    // 480 et 720 entre crochets sont des résolutions.
    dehors.or_else(|| crochets.iter().filter_map(|c| nombre(c.trim())).find(|n| !matches!(n, 480 | 720)))
}

fn parcourir(dossier: &Path, profondeur: u8, trouves: &mut Vec<PathBuf>) {
    let Ok(entrees) = std::fs::read_dir(dossier) else { return };
    for e in entrees.flatten() {
        let p = e.path();
        if p.is_dir() && profondeur > 0 {
            parcourir(&p, profondeur - 1, trouves);
        } else if est_sous_titres(&p) {
            trouves.push(p);
        }
    }
}

/// Fichiers de sous-titres voisins de la vidéo (même dossier et sous-dossiers) pour le même épisode,
/// du plus probable au moins probable.
pub fn candidats(video: &Path) -> Vec<PathBuf> {
    let (Some(dossier), Some(stem)) = (video.parent(), video.file_stem().map(|s| s.to_string_lossy().to_string())) else {
        return Vec::new();
    };
    let numero = video.file_name().and_then(|n| numero_episode(&n.to_string_lossy()));
    let mut tous = Vec::new();
    parcourir(dossier, 2, &mut tous);
    let rang = |p: &PathBuf| {
        let chemin = p.to_string_lossy().to_lowercase();
        if p.file_stem().is_some_and(|s| s.to_string_lossy() == stem) && !chemin.contains("whisper") {
            0
        } else if chemin.contains("fixed") {
            1
        } else if chemin.contains("whisper") {
            // Une transcription automatique passe après tout sous-titre fait à la main.
            3
        } else {
            2
        }
    };
    tous.retain(|p| {
        let nom = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        p.file_stem().is_some_and(|s| s.to_string_lossy() == stem) || (numero.is_some() && numero_episode(&nom) == numero)
    });
    tous.sort_by_key(|p| (rang(p), p.clone()));
    tous
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn srt_avec_bom_crlf_balises_et_repliques_vides() {
        let srt = "\u{feff}1\r\n00:00:04,000 --> 00:00:04,000\r\n\r\n\r\n2\r\n00:00:05,500 --> 00:00:07,000\r\n<i>{\\an8}こんにちは</i>\r\n元気？\r\n\r\n3\r\n00:01:00,000 --> 00:01:01,000\r\nはい\r\n";
        let r = lire_srt(srt);
        assert_eq!(r.len(), 2);
        assert_eq!(r[0], Replique { debut: 5.5, fin: 7.0, texte: "こんにちは\n元気？".into() });
        assert_eq!(r[1].debut, 60.0);
    }

    #[test]
    fn generique_de_fansub_ignore() {
        let srt = "1\n00:00:01,000 --> 00:00:02,000\n本字幕由諸神字幕組出品\n\n2\n00:00:03,000 --> 00:00:04,000\nはい\n";
        assert_eq!(lire_srt(srt).len(), 1);
    }

    #[test]
    fn vtt_avec_balises_et_temps_courts() {
        let vtt = "WEBVTT\n\nNOTE ceci n'est pas une réplique\n\nintro\n00:04.000 --> 00:06.500 line:80%\n<v Panda><ruby>笹<rt>ささ</rt></ruby>をください &amp; 水も\n\n01:00:00.000 --> 01:00:01.000\nはい\n";
        let r = lire_srt(vtt);
        assert_eq!(r[0], Replique { debut: 4.0, fin: 6.5, texte: "笹をください & 水も".into() });
        assert_eq!(r[1].debut, 3600.0);
    }

    const ASS: &str = "\u{feff}[Script Info]\nTitle: x\n[V4+ Styles]\nFormat: Name\nStyle: Default\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n";

    fn ass(lignes: &[&str]) -> Vec<String> {
        let contenu = ASS.to_string() + &lignes.iter().map(|l| format!("{l}\n")).collect::<String>();
        lire_ass(&contenu).into_iter().map(|r| r.texte).collect()
    }

    #[test]
    fn ass_ne_garde_que_le_dialogue() {
        let r = ass(&[
            "Dialogue: 0,0:00:05.00,0:00:07.00,Default,,0,0,0,,{\\i1}笹を、ください{\\i0}\\Nはい, どうぞ",
            "Dialogue: 1,0:00:05.00,0:00:07.00,Default,,0,0,0,,笹を、ください\\Nはい, どうぞ",
            "Dialogue: 0,0:00:01.00,0:00:02.00,OP_JP,,0,0,0,,オープニングの歌",
            "Dialogue: 0,0:00:02.00,0:00:03.00,Sign,,0,0,0,,しろくまカフェ",
            "Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,{\\pos(10,20)}看板",
            "Dialogue: 0,0:00:04.00,0:00:04.50,Default,,0,0,0,,{\\k20}か{\\k30}ら",
            "Dialogue: 0,0:00:06.00,0:00:06.50,Default,,0,0,0,,{\\p1}m 0 0 l 10 10{\\p0}",
            "Comment: 0,0:00:08.00,0:00:09.00,Default,,0,0,0,,コメント",
            "Dialogue: 0,0:00:09.00,0:00:10.00,Default,,0,0,0,,only english",
        ]);
        assert_eq!(r, ["笹を、ください\nはい, どうぞ"]);
    }

    #[test]
    fn ass_bilingue_garde_le_japonais() {
        let r = ass(&[
            "Dialogue: 0,0:00:01.00,0:00:02.00,Dial-CHS,,0,0,0,,请给我竹子",
            "Dialogue: 0,0:00:01.00,0:00:02.00,Dial-JP,,0,0,0,,大丈夫",
        ]);
        assert_eq!(r, ["大丈夫"]);
    }

    #[test]
    fn ass_styles_colles_au_nom_de_la_serie() {
        let r = ass(&[
            "Dialogue: 0,0:00:01.00,0:00:02.00,白熊中文,,0,0,0,,来了",
            "Dialogue: 0,0:00:01.00,0:00:02.00,白熊日文,,0,0,0,,はい",
            "Dialogue: 0,0:00:03.00,0:00:04.00,片尾曲,,0,0,0,,エンディングの歌",
            "Dialogue: 0,0:00:05.00,0:00:06.00,白熊制作成员,,0,0,0,,翻訳した人",
        ]);
        assert_eq!(r, ["はい"]);
    }

    #[test]
    fn utf16_reconnu() {
        let octets: Vec<u8> = [0xFF, 0xFE].into_iter().chain("はい".encode_utf16().flat_map(u16::to_le_bytes)).collect();
        assert_eq!(decoder(&octets).unwrap(), "はい");
        assert!(decoder(&[0x82, 0xA0]).is_err());
    }

    /// Passe en revue de vrais fichiers : KAIWA_ST=dossier cargo test fichiers_reels -- --ignored --nocapture
    #[test]
    #[ignore]
    fn fichiers_reels() {
        let mut tous = Vec::new();
        parcourir(Path::new(&std::env::var("KAIWA_ST").expect("KAIWA_ST")), 3, &mut tous);
        tous.sort();
        let mut bilan: std::collections::BTreeMap<String, (usize, usize, usize, usize)> = Default::default();
        for p in &tous {
            let cle = format!("{}/{}", p.parent().unwrap().file_name().unwrap().to_string_lossy(), p.extension().unwrap().to_string_lossy());
            let e = bilan.entry(cle).or_insert((0, usize::MAX, 0, 0));
            match lire(p) {
                Ok(r) => {
                    e.0 += 1;
                    e.1 = e.1.min(r.len());
                    e.2 = e.2.max(r.len());
                }
                Err(_) => e.3 += 1,
            }
        }
        println!("dossier : (lus, min répliques, max, illisibles)\n{bilan:#?}");
        if let Ok(v) = std::env::var("KAIWA_VOIR") {
            let r = lire(Path::new(&v)).unwrap();
            println!("{} répliques", r.len());
            for x in r.iter().take(12).chain(r.iter().rev().take(5)) {
                println!("{:8.2} {}", x.debut, x.texte.replace('\n', " ⏎ "));
            }
        }
    }

    #[test]
    fn numero_episode_ignore_resolution_et_codecs() {
        assert_eq!(numero_episode("{B.O.Team} Shirokuma Cafe - 01 (BD 1920x1080 x.264 Flac) [MASSI Upload Team].mp4"), Some(1));
        assert_eq!(numero_episode("[Fixed Timing - Kamigami] Shirokuma Cafe - 12 [1280x720 x264 AAC][JPN].srt"), Some(12));
        assert_eq!(numero_episode("Shirokuma Cafe - E07 [TV].srt"), Some(7));
        assert_eq!(numero_episode("film.mp4"), None);
        // Noms rencontrés sur de vraies séries.
        for (nom, attendu) in [
            ("Skip.and.Loafer.S01E07.1080p.BluRay.10-Bit.FLAC2.0.x265-YURASUKA.mkv", 7),
            ("スキップとローファー.S01E02.そわそわ.うろうろ.WEBRip.Netflix.ja[cc].srt", 2),
            ("正反対な君と僕.S01E10.第10話.修学旅行！（前編）.WEBRip.Amazon.ja-jp[sdh].srt", 10),
            ("ホリミヤ.S02E13.page.13「卒業」.WEBRip.Netflix.ja[cc].srt", 13),
            ("Horimiya S01E03 Retimed.srt", 3),
            ("[Nekomoe kissaten] Skip to Loafer [05][BDRip].JPSC.ass", 5),
            ("[KitaujiSub] Kaoru Hana wa Rin to Saku [12][WebRip][HEVC_AAC][CHS, JPN].ass", 12),
            ("[XKsub] Horimiya [01][HEVC-10bit 1080p AAC][JPN].ass", 1),
            ("[Haruhana] Kaoru Hana wa Rin to Saku - 10v2 [WebRip][HEVC-10bit 1080p][JPN].ass", 10),
            ("[Asakura] Seihantai na Kimi to Boku - 01 [BDRip 1920x1080 x265 10bit FLAC] [2D2C4A2A].mkv", 1),
            ("Skip to Loafer - 03 「フワフワ バチバチ」 (NHKE 1920x1080 x264 AAC).srt", 3),
        ] {
            assert_eq!(numero_episode(nom), Some(attendu), "{nom}");
        }
        assert_eq!(numero_episode("Film [720].mp4"), None);
        assert_eq!(saison_episode("Titres 2E3.srt"), None);
    }
}
