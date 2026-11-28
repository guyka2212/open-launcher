fn main() {
    println!("cargo:rerun-if-env-changed=OPEN_LAUNCHER_API_URL");
    tauri_build::build()
}
