// Hashes the server's own sources into SIGNAL_SOURCE_HASH, so /version.json changes when the
// server is rebuilt from changed code (connected pages then reload themselves).
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

fn files(dir: &Path, out: &mut Vec<PathBuf>) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                files(&path, out);
            } else {
                out.push(path);
            }
        }
    }
}

fn main() {
    let mut all = vec![PathBuf::from("Cargo.toml"), PathBuf::from("build.rs")];
    files(Path::new("src"), &mut all);
    all.sort();
    let mut hash = Sha256::new();
    for file in &all {
        println!("cargo:rerun-if-changed={}", file.display());
        hash.update(file.to_string_lossy().as_bytes());
        hash.update(std::fs::read(file).unwrap_or_default());
    }
    println!("cargo:rerun-if-changed=src");
    let digest = hash.finalize();
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    println!("cargo:rustc-env=SIGNAL_SOURCE_HASH={}", &hex[..16]);
}
