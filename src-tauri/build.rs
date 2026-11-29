fn main() {
    // Le triplet nomme les outils embarqués en développement.
    println!("cargo:rustc-env=CIBLE={}", std::env::var("TARGET").unwrap_or_default());
    tauri_build::build()
}
