//! Launcher preferences stored as JSON in the app data folder.

use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Folder for installed games; None = "<app data>/games".
    pub install_dir: Option<String>,
    /// Closing the window keeps the launcher running in the tray.
    pub close_to_tray: bool,
    /// Start hidden in the tray (used with launch at login).
    pub start_minimized: bool,
    /// Check for launcher updates on startup.
    pub check_updates: bool,
    /// UI language code ("en", "he"); None = follow the system.
    pub language: Option<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self { install_dir: None, close_to_tray: true, start_minimized: false, check_updates: true, language: None }
    }
}

fn path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("settings.json"))
}

pub fn load(app: &AppHandle) -> Settings {
    path(app).and_then(|p| fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

#[tauri::command]
pub fn settings_get(app: AppHandle) -> Settings {
    load(&app)
}

#[tauri::command]
pub fn settings_set(app: AppHandle, settings: Settings) -> Result<Settings, String> {
    if let Some(dir) = settings.install_dir.as_deref().filter(|d| !d.trim().is_empty()) {
        let p = PathBuf::from(dir);
        if !p.is_absolute() {
            return Err("Choose a full folder path".into());
        }
        fs::create_dir_all(&p).map_err(|e| format!("Can't use that folder: {e}"))?;
    }
    let file = path(&app).ok_or("No app data folder")?;
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&file, serde_json::to_vec_pretty(&settings).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(settings)
}

/// The games folder in use (the custom one, or the default) so Settings can show it.
#[tauri::command]
pub fn games_dir_default(app: AppHandle) -> Result<String, String> {
    crate::games::games_root(&app).map(|p| p.to_string_lossy().to_string())
}

#[derive(Serialize)]
pub struct SystemInfo {
    /// Computer name, used to label this device for remote installs.
    pub name: String,
    pub platform: &'static str,
}

#[tauri::command]
pub fn system_info() -> SystemInfo {
    let name = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()
        .or_else(|| fs::read_to_string("/etc/hostname").ok().map(|s| s.trim().to_string()))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "My computer".into());
    let platform = if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "android") {
        "android"
    } else {
        "linux"
    };
    SystemInfo { name: name.chars().take(60).collect(), platform }
}
