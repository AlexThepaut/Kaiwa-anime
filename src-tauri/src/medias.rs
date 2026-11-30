//! Outils embarqués : ffmpeg (MKV, son, vignettes) et whisper-cli (transcription). Tout reste sur l'ordinateur.

use std::collections::VecDeque;
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::UNIX_EPOCH;

pub const ANNULE: &str = "Annulé.";

/// La fenêtre sait-elle décoder le HEVC ? Oui sur macOS ; ailleurs, elle le dit au démarrage.
static HEVC: AtomicBool = AtomicBool::new(cfg!(target_os = "macos"));

/// L'AV1 dépend lui aussi de la machine : rien n'est supposé avant que la fenêtre le dise.
static AV1: AtomicBool = AtomicBool::new(false);

pub fn declarer_codecs(hevc: bool, av1: bool) {
    HEVC.store(hevc, Ordering::SeqCst);
    AV1.store(av1, Ordering::SeqCst);
}

/// Chemin d'un outil : à côté du programme ; en développement et en test, dans `src-tauri/binaries/`.
fn outil(nom: &str) -> Result<PathBuf, String> {
    let exe = std::env::consts::EXE_SUFFIX;
    let voisin = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join(format!("{nom}{exe}"))));
    let developpement = Path::new(env!("CARGO_MANIFEST_DIR")).join("binaries").join(format!("{nom}-{}{exe}", env!("CIBLE")));
    voisin
        .into_iter()
        .chain([developpement])
        .find(|p| p.is_file())
        .ok_or_else(|| format!("Outil « {nom} » introuvable : réinstalle l'application."))
}

fn commande(nom: &str) -> Result<Command, String> {
    let mut c = Command::new(outil(nom)?);
    c.stdin(Stdio::null());
    // Sans cela, Windows ouvrirait une console à chaque appel.
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000);
    Ok(c)
}

#[derive(Debug, Default, PartialEq)]
pub struct Flux {
    pub index: usize,
    /// « Video », « Audio », « Subtitle »…
    pub genre: String,
    pub codec: String,
    pub langue: String,
    pub titre: String,
    pub details: String,
}

#[derive(Debug, Default)]
pub struct Sonde {
    pub duree: f64,
    pub flux: Vec<Flux>,
}

fn secondes(horloge: &str) -> Option<f64> {
    horloge.trim().split(':').try_fold(0.0, |total, p| p.parse::<f64>().ok().map(|v| total * 60.0 + v))
}

/// Lit ce que `ffmpeg -i fichier` écrit sur sa sortie d'erreur.
pub fn analyser_sonde(texte: &str) -> Sonde {
    let mut sonde = Sonde::default();
    for ligne in texte.lines() {
        let l = ligne.trim();
        if let Some(reste) = l.strip_prefix("Duration:") {
            sonde.duree = reste.split(',').next().and_then(secondes).unwrap_or(0.0);
        } else if let Some(reste) = l.strip_prefix("Stream #0:") {
            let index: String = reste.chars().take_while(char::is_ascii_digit).collect();
            let Some((entete, suite)) = reste.split_once(": ") else { continue };
            let Some((genre, description)) = suite.split_once(": ") else { continue };
            let langue = entete.split_once('(').and_then(|(_, r)| r.split_once(')')).map_or("", |(l, _)| l);
            sonde.flux.push(Flux {
                index: index.parse().unwrap_or(0),
                genre: genre.to_string(),
                codec: description.split([' ', ',']).next().unwrap_or("").to_string(),
                langue: langue.to_string(),
                titre: String::new(),
                details: description.to_string(),
            });
        } else if let (Some(reste), Some(flux)) = (l.strip_prefix("title"), sonde.flux.last_mut()) {
            if let Some((_, titre)) = reste.split_once(':') {
                flux.titre = titre.trim().to_string();
            }
        }
    }
    sonde
}

pub fn sonder(video: &Path) -> Result<Sonde, String> {
    let sortie = commande("ffmpeg")?.arg("-hide_banner").arg("-i").arg(video).output().map_err(|e| e.to_string())?;
    let sonde = analyser_sonde(&String::from_utf8_lossy(&sortie.stderr));
    if sonde.flux.is_empty() {
        return Err("Ce fichier n'est pas une vidéo lisible.".into());
    }
    Ok(sonde)
}

fn japonais(f: &Flux) -> bool {
    let titre = f.titre.to_lowercase();
    matches!(f.langue.as_str(), "jpn" | "ja" | "jp") || ["japan", "jpn", "日本", "日文", "日语"].iter().any(|m| titre.contains(m))
}

/// La piste son japonaise, sinon la première.
pub fn piste_son(sonde: &Sonde) -> Option<usize> {
    let sons = || sonde.flux.iter().filter(|f| f.genre == "Audio");
    sons().find(|f| japonais(f)).or_else(|| sons().next()).map(|f| f.index)
}

/// Pistes de sous-titres textuels à extraire : les japonaises, sinon celles de langue inconnue.
pub fn pistes_texte(sonde: &Sonde) -> Vec<(usize, &'static str)> {
    let textes: Vec<&Flux> = sonde
        .flux
        .iter()
        .filter(|f| f.genre == "Subtitle" && matches!(f.codec.as_str(), "ass" | "ssa" | "subrip" | "webvtt" | "mov_text"))
        .collect();
    let japonaises = textes.iter().any(|f| japonais(f));
    textes
        .into_iter()
        .filter(|f| if japonaises { japonais(f) } else { matches!(f.langue.as_str(), "" | "und") })
        .map(|f| (f.index, if matches!(f.codec.as_str(), "ass" | "ssa") { "ass" } else { "srt" }))
        .collect()
}

/// La vidéo peut-elle être reprise telle quelle dans un MP4 que la fenêtre sait lire ?
pub fn video_copiable(f: &Flux) -> bool {
    copiable(f, HEVC.load(Ordering::SeqCst))
}

fn copiable(f: &Flux, hevc: bool) -> bool {
    let huit_bits = f.details.contains("yuv420p") && !f.details.contains("yuv420p10") && !f.details.contains("yuv420p12");
    match f.codec.as_str() {
        "h264" => huit_bits,
        // Safari lit le HEVC ; sous Windows cela dépend de la machine.
        "hevc" => hevc,
        "av1" => AV1.load(Ordering::SeqCst),
        _ => false,
    }
}

/// Arguments de ffmpeg pour obtenir un MP4 lisible : copie quand c'est possible, réencodage sinon.
pub fn arguments_conversion(sonde: &Sonde, entree: &Path, sortie: &Path) -> Vec<OsString> {
    let mut a: Vec<OsString> = vec!["-y".into(), "-i".into(), entree.into()];
    let mut ajouter = |valeurs: &[&str]| a.extend(valeurs.iter().map(OsString::from));
    if let Some(v) = sonde.flux.iter().find(|f| f.genre == "Video") {
        ajouter(&["-map", &format!("0:{}", v.index)]);
        if video_copiable(v) {
            ajouter(&["-c:v", "copy"]);
            if v.codec == "hevc" {
                ajouter(&["-tag:v", "hvc1"]);
            }
        } else if cfg!(target_os = "macos") {
            // « allow_sw » : repli logiciel quand la puce d'encodage n'est pas disponible (machine virtuelle).
            ajouter(&["-c:v", "h264_videotoolbox", "-allow_sw", "1", "-b:v", "5M", "-pix_fmt", "yuv420p"]);
        } else {
            ajouter(&["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]);
        }
    }
    if let Some(i) = piste_son(sonde) {
        ajouter(&["-map", &format!("0:{i}")]);
        if sonde.flux.iter().any(|f| f.index == i && f.codec == "aac") {
            ajouter(&["-c:a", "copy"]);
        } else {
            ajouter(&["-c:a", "aac", "-b:a", "192k", "-ac", "2"]);
        }
    }
    ajouter(&["-sn", "-dn", "-movflags", "+faststart", "-f", "mp4"]);
    a.push(sortie.into());
    a
}

/// Lance un outil en suivant ses lignes ; tue le processus si l'annulation est demandée.
fn suivre(mut c: Command, sur_erreur: bool, annule: &AtomicBool, mut ligne: impl FnMut(&str)) -> Result<(), String> {
    c.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut enfant = c.spawn().map_err(|e| format!("Lancement impossible : {e}"))?;
    let sortie: Box<dyn Read + Send> = Box::new(enfant.stdout.take().ok_or("Sortie indisponible.")?);
    let erreur: Box<dyn Read + Send> = Box::new(enfant.stderr.take().ok_or("Sortie indisponible.")?);
    let (suivie, autre) = if sur_erreur { (erreur, sortie) } else { (sortie, erreur) };
    // L'autre flux est vidé à part, sinon le programme se bloquerait quand son tampon est plein.
    let reste = std::thread::spawn(move || {
        let mut fin: VecDeque<String> = VecDeque::new();
        for l in BufReader::new(autre).lines().map_while(Result::ok) {
            fin.push_back(l);
            if fin.len() > 6 {
                fin.pop_front();
            }
        }
        Vec::from(fin).join("\n")
    });
    for l in BufReader::new(suivie).split(b'\n').map_while(Result::ok) {
        if annule.load(Ordering::SeqCst) {
            break;
        }
        ligne(&String::from_utf8_lossy(&l));
    }
    if annule.load(Ordering::SeqCst) {
        let _ = enfant.kill();
        let _ = enfant.wait();
        return Err(ANNULE.into());
    }
    let statut = enfant.wait().map_err(|e| e.to_string())?;
    let fin = reste.join().unwrap_or_default();
    if statut.success() {
        Ok(())
    } else {
        Err(format!("L'outil a échoué : {}", fin.lines().last().unwrap_or("raison inconnue")))
    }
}

/// ffmpeg avec progression (0 à 1).
fn ffmpeg(arguments: Vec<OsString>, duree: f64, annule: &AtomicBool, progres: &mut dyn FnMut(f64)) -> Result<(), String> {
    let mut c = commande("ffmpeg")?;
    c.args(["-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1"]).args(arguments);
    suivre(c, false, annule, |l| {
        if let Some(us) = l.strip_prefix("out_time_us=").and_then(|v| v.trim().parse::<f64>().ok()) {
            if duree > 0.0 {
                progres((us / 1e6 / duree).clamp(0.0, 1.0));
            }
        }
    })
}

/// Identifiant d'un fichier dans le cache : change si le fichier change.
pub fn cle(video: &Path) -> String {
    let meta = std::fs::metadata(video).ok();
    let taille = meta.as_ref().map_or(0, std::fs::Metadata::len);
    let date = meta.and_then(|m| m.modified().ok()).and_then(|d| d.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs());
    let hache = format!("{}|{taille}|{date}", video.display()).bytes().fold(0xcbf2_9ce4_8422_2325_u64, |h, o| (h ^ u64::from(o)).wrapping_mul(0x100_0000_01b3));
    format!("{hache:016x}")
}

/// Un MKV se convertit toujours ; un autre fichier seulement si son image ne pourrait pas s'afficher.
pub fn a_convertir(video: &Path) -> bool {
    let extension = video.extension().map(|x| x.to_string_lossy().to_lowercase()).unwrap_or_default();
    match extension.as_str() {
        "mkv" => true,
        "mp4" | "m4v" | "mov" => sonder(video).is_ok_and(|s| illisible(&s, HEVC.load(Ordering::SeqCst))),
        _ => false,
    }
}

fn illisible(sonde: &Sonde, hevc: bool) -> bool {
    sonde.flux.iter().find(|f| f.genre == "Video").is_some_and(|v| matches!(v.codec.as_str(), "h264" | "hevc" | "av1") && !copiable(v, hevc))
}

#[derive(Debug)]
pub struct Preparee {
    pub mp4: PathBuf,
    /// Sous-titres sortis du MKV.
    pub sous_titres: Vec<PathBuf>,
}

pub fn deja_preparee(video: &Path, cache: &Path) -> Option<Preparee> {
    let cle = cle(video);
    let mp4 = cache.join(format!("{cle}.mp4"));
    if !mp4.is_file() {
        return None;
    }
    let mut sous_titres: Vec<PathBuf> = std::fs::read_dir(cache.join(cle)).into_iter().flatten().flatten().map(|e| e.path()).collect();
    sous_titres.sort();
    Some(Preparee { mp4, sous_titres })
}

/// Convertit un MKV pour le lecteur et en sort les sous-titres textuels.
pub fn preparer(video: &Path, cache: &Path, annule: &AtomicBool, progres: &mut dyn FnMut(f64)) -> Result<Preparee, String> {
    if let Some(p) = deja_preparee(video, cache) {
        return Ok(p);
    }
    let sonde = sonder(video)?;
    let cle = cle(video);
    let dossier = cache.join(&cle);
    std::fs::create_dir_all(&dossier).map_err(|e| e.to_string())?;
    for (index, extension) in pistes_texte(&sonde) {
        let sortie = dossier.join(format!("piste-{index}.{extension}"));
        let arguments = ["-y".into(), "-i".into(), video.into(), "-map".into(), format!("0:{index}").into(), sortie.clone().into()];
        // Une piste abîmée ne doit pas empêcher de regarder.
        if ffmpeg(arguments.to_vec(), 0.0, annule, &mut |_| {}).is_err() {
            let _ = std::fs::remove_file(sortie);
        }
    }
    let partiel = cache.join(format!("{cle}.partiel"));
    let resultat = ffmpeg(arguments_conversion(&sonde, video, &partiel), sonde.duree, annule, progres);
    if let Err(e) = resultat {
        let _ = std::fs::remove_file(&partiel);
        return Err(e);
    }
    std::fs::rename(&partiel, cache.join(format!("{cle}.mp4"))).map_err(|e| e.to_string())?;
    deja_preparee(video, cache).ok_or_else(|| "Conversion introuvable.".into())
}

/// « whisper_print_progress_callback: progress =  45% » → 0.45.
pub fn progression_whisper(ligne: &str) -> Option<f64> {
    let (_, reste) = ligne.split_once("progress =")?;
    reste.trim().trim_end_matches('%').parse::<f64>().ok().map(|p| p / 100.0)
}

/// Transcrit le son japonais d'une vidéo en sous-titres SRT. `etape` annonce « son » puis « transcription ».
pub fn transcrire(video: &Path, modele: &Path, travail: &Path, annule: &AtomicBool, etape: &mut dyn FnMut(&str, f64)) -> Result<String, String> {
    std::fs::create_dir_all(travail).map_err(|e| e.to_string())?;
    let son = travail.join("son.wav");
    let srt = travail.join("transcription.srt");
    let _ = std::fs::remove_file(&srt);
    let sonde = sonder(video)?;
    let piste = piste_son(&sonde).ok_or("Cette vidéo n'a pas de son.")?;
    let mut arguments: Vec<OsString> = vec!["-y".into(), "-i".into(), video.into(), "-map".into(), format!("0:{piste}").into()];
    arguments.extend(["-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le"].map(OsString::from));
    arguments.push(son.clone().into());
    etape("son", 0.0);
    ffmpeg(arguments, sonde.duree, annule, &mut |p| etape("son", p))?;

    etape("transcription", 0.0);
    let coeurs = std::thread::available_parallelism().map_or(4, |n| n.get().min(8));
    let mut c = commande("whisper-cli")?;
    // Noms relatifs : whisper-cli gère mal les chemins non latins sous Windows.
    c.current_dir(travail)
        .arg("-m")
        .arg(modele)
        .args(["-f", "son.wav", "-l", "ja", "-osrt", "-of", "transcription", "-pp"])
        // Sans mémoire du texte précédent, les répétitions en boucle sont plus rares.
        .args(["-mc", "0", "-t", &coeurs.to_string()]);
    let resultat = suivre(c, true, annule, |l| {
        if let Some(p) = progression_whisper(l) {
            etape("transcription", p);
        }
    });
    let _ = std::fs::remove_file(&son);
    resultat?;
    let contenu = std::fs::read(&srt).map_err(|_| "La transcription n'a rien produit.".to_string())?;
    let _ = std::fs::remove_file(&srt);
    Ok(sans_inventions(&String::from_utf8_lossy(&contenu)))
}

/// Retire les formules de fin de vidéo que Whisper invente sur de la musique ou du silence.
fn sans_inventions(srt: &str) -> String {
    const INVENTIONS: [&str; 3] = ["ご視聴ありがとうございま", "チャンネル登録", "字幕視聴ありがとう"];
    srt.replace("\r\n", "\n").split("\n\n").filter(|bloc| !INVENTIONS.iter().any(|i| bloc.contains(i))).collect::<Vec<_>>().join("\n\n")
}

fn base64(octets: &[u8]) -> String {
    const SIGNES: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut sortie = String::with_capacity(octets.len().div_ceil(3) * 4);
    for bloc in octets.chunks(3) {
        let n = bloc.iter().enumerate().fold(0u32, |n, (i, o)| n | u32::from(*o) << (16 - 8 * i));
        for i in 0..4 {
            sortie.push(if i <= bloc.len() { char::from(SIGNES[(n >> (18 - 6 * i) & 63) as usize]) } else { '=' });
        }
    }
    sortie
}

/// Image d'une vidéo que la fenêtre ne sait pas lire (MKV), en `data:` JPEG.
pub fn vignette(video: &Path, instant: Option<f64>, largeur: u32) -> Result<String, String> {
    let instant = match instant {
        Some(t) => t,
        None => sonder(video)?.duree * 0.25,
    };
    let sortie = commande("ffmpeg")?
        .args(["-hide_banner", "-loglevel", "error", "-ss", &format!("{instant:.2}"), "-i"])
        .arg(video)
        .args(["-frames:v", "1", "-vf", &format!("scale={}:-2", largeur.clamp(64, 1280)), "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"])
        .output()
        .map_err(|e| e.to_string())?;
    if sortie.stdout.is_empty() {
        return Err("Pas d'image à cet instant.".into());
    }
    Ok(format!("data:image/jpeg;base64,{}", base64(&sortie.stdout)))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SONDE: &str = "Input #0, matroska,webm, from 'x.mkv':
  Duration: 00:24:26.05, start: 0.000000, bitrate: 2000 kb/s
  Stream #0:0(und): Video: h264 (High 10), yuv420p10le(progressive), 1280x720, 23.98 fps (default)
  Stream #0:1(eng): Audio: aac (LC), 48000 Hz, stereo, fltp
    Metadata:
      title           : English dub
  Stream #0:2(jpn): Audio: flac, 48000 Hz, stereo, s16 (default)
  Stream #0:3(chi): Subtitle: ass (default)
  Stream #0:4: Subtitle: subrip
    Metadata:
      title           : 日本語
  Stream #0:5(jpn): Subtitle: hdmv_pgs_subtitle";

    #[test]
    fn sonde_pistes_et_arguments() {
        let s = analyser_sonde(SONDE);
        assert!((s.duree - 1466.05).abs() < 0.01);
        assert_eq!(s.flux.len(), 6);
        assert_eq!(s.flux[4].titre, "日本語");
        assert_eq!(piste_son(&s), Some(2));
        // La piste japonaise textuelle seulement : ni le chinois, ni les sous-titres en images.
        assert_eq!(pistes_texte(&s), [(4, "srt")]);
        // 10 bits : à réencoder.
        assert!(!video_copiable(&s.flux[0]));
        let a = arguments_conversion(&s, Path::new("x.mkv"), Path::new("y.mp4"));
        let a: Vec<_> = a.iter().map(|x| x.to_string_lossy().into_owned()).collect();
        assert!(a.windows(2).any(|w| w == ["-map", "0:2"]) && a.windows(2).any(|w| w == ["-c:a", "aac"]), "{a:?}");
        assert!(!a.windows(2).any(|w| w == ["-c:v", "copy"]));
    }

    #[test]
    fn hevc_illisible_selon_la_machine() {
        let s = analyser_sonde("  Stream #0:0[0x1](und): Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv), 1280x720");
        assert!(illisible(&s, false) && !illisible(&s, true));
        let h264 = analyser_sonde("  Stream #0:0: Video: h264 (High), yuv420p(progressive), 640x360");
        assert!(!illisible(&h264, false));
        let dix_bits = analyser_sonde("  Stream #0:0: Video: h264 (High 10), yuv420p10le, 640x360");
        assert!(illisible(&dix_bits, true));
    }

    #[test]
    fn formules_inventees_retirees() {
        let srt = "1\n00:00:01,000 --> 00:00:02,000\nはい\n\n2\n00:00:03,000 --> 00:00:04,000\nご視聴ありがとうございました\n";
        let r = crate::sous_titres::lire_srt(&sans_inventions(srt));
        assert_eq!(r.iter().map(|x| x.texte.as_str()).collect::<Vec<_>>(), ["はい"]);
    }

    #[test]
    fn progression_et_base64() {
        assert_eq!(progression_whisper("whisper_print_progress_callback: progress =  45%"), Some(0.45));
        assert_eq!(progression_whisper("[00:00:00.000 --> 00:00:02.000] はい"), None);
        assert_eq!(base64(b"Man"), "TWFu");
        assert_eq!(base64(b"Ma"), "TWE=");
        assert_eq!(base64(b"M"), "TQ==");
    }

    /// Transcription réelle : KAIWA_VIDEO=… KAIWA_MODELE=… KAIWA_SORTIE=… cargo test transcription_reelle -- --ignored --nocapture
    #[test]
    #[ignore]
    fn transcription_reelle() {
        let var = |v: &str| PathBuf::from(std::env::var_os(v).expect(v));
        let sortie = var("KAIWA_SORTIE");
        let debut = std::time::Instant::now();
        let mut annonces = Vec::new();
        let srt = transcrire(&var("KAIWA_VIDEO"), &var("KAIWA_MODELE"), &sortie, &AtomicBool::new(false), &mut |e, f| annonces.push((e.to_string(), f))).unwrap();
        std::fs::write(sortie.join("resultat.srt"), &srt).unwrap();
        let repliques = crate::sous_titres::lire_srt(&srt);
        let dernier = annonces.iter().rev().find(|a| a.0 == "transcription").map(|a| a.1);
        println!("durée : {:?} ; répliques : {} ; dernière progression : {dernier:?}", debut.elapsed(), repliques.len());
    }

    /// Un vrai MKV est fabriqué, converti et illustré avec le ffmpeg embarqué.
    #[test]
    fn mkv_converti_avec_sa_piste_japonaise() {
        let d = std::env::temp_dir().join(format!("kaiwa-anime-mkv-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let srt = d.join("st.srt");
        std::fs::write(&srt, "1\n00:00:00,200 --> 00:00:01,500\nはい\n").unwrap();
        let mkv = d.join("essai - 01.mkv");
        let fabrique = commande("ffmpeg")
            .expect("lance « npm run outils »")
            .args(["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=24", "-f", "lavfi", "-i", "sine=frequency=440"])
            .arg("-i")
            .arg(&srt)
            .args(["-t", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p10le", "-c:a", "flac", "-c:s", "srt", "-metadata:s:s:0", "language=jpn"])
            .arg(&mkv)
            .status()
            .unwrap();
        assert!(fabrique.success());
        let cache = d.join("cache");
        let mut derniere = 0.0;
        let p = preparer(&mkv, &cache, &AtomicBool::new(false), &mut |f| derniere = f).unwrap();
        let converti = sonder(&p.mp4).unwrap();
        assert!(converti.flux.iter().any(|f| f.codec == "h264" && video_copiable(f)), "{:?}", converti.flux);
        assert!(converti.flux.iter().any(|f| f.codec == "aac"));
        assert_eq!(p.sous_titres.len(), 1);
        assert_eq!(crate::sous_titres::lire(&p.sous_titres[0]).unwrap()[0].texte, "はい");
        assert!(derniere > 0.5, "{derniere}");
        assert!(vignette(&mkv, None, 160).unwrap().starts_with("data:image/jpeg;base64,"));
        // Une annulation demandée avant de commencer ne laisse pas de MP4.
        std::fs::remove_dir_all(&cache).unwrap();
        assert_eq!(preparer(&mkv, &cache, &AtomicBool::new(true), &mut |_| {}).unwrap_err(), ANNULE);
        assert!(deja_preparee(&mkv, &cache).is_none());
        std::fs::remove_dir_all(&d).unwrap();
    }
}
