//! Achievements SDK server and cloud saves.
//!
//! **SDK.** Each launched game gets a tiny HTTP server on 127.0.0.1 and three environment variables:
//! `OPEN_LAUNCHER_SDK_URL`, `OPEN_LAUNCHER_SDK_TOKEN`, `OPEN_LAUNCHER_GAME_ID`. The game unlocks an
//! achievement with `POST {url}/v1/achievements/{apiName}` and `Authorization: Bearer {token}`.
//! The launcher forwards it to the webview, which records it with the API.
//!
//! **Cloud saves.** The developer names a save folder ("{documents}/My Game/saves"). After a play
//! session the folder is zipped and uploaded if its contents changed; before launch, a newer cloud
//! copy replaces an unchanged local folder (the old folder is kept as a backup).

use std::collections::{BTreeMap, HashMap};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

use crate::config::API_URL;

const SAVE_MAX_BYTES: u64 = 4 * 1024 * 1024;

// ---------- SDK ----------

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SdkUnlock {
    game_id: String,
    api_name: String,
}

pub struct SdkServer {
    server: std::sync::Arc<tiny_http::Server>,
    pub url: String,
    pub token: String,
}

impl SdkServer {
    pub fn stop(&self) {
        self.server.unblock();
    }
}

fn random_token() -> String {
    use rand::RngCore;
    let mut b = [0u8; 24];
    rand::rng().fill_bytes(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Starts the SDK server for one game session.
pub fn start_sdk(app: &AppHandle, game_id: &str) -> Option<SdkServer> {
    let server = std::sync::Arc::new(tiny_http::Server::http("127.0.0.1:0").ok()?);
    let port = server.server_addr().to_ip()?.port();
    let token = random_token();
    let (srv, tok, app, gid) = (server.clone(), token.clone(), app.clone(), game_id.to_string());
    std::thread::spawn(move || {
        for mut req in srv.incoming_requests() {
            let auth_ok = req
                .headers()
                .iter()
                .any(|h| h.field.equiv("Authorization") && h.value.as_str() == format!("Bearer {tok}"));
            let path = req.url().split('?').next().unwrap_or("").to_string();
            let mut body = String::new();
            let _ = req.as_reader().take(4096).read_to_string(&mut body);
            let (status, reply) = if !auth_ok {
                (401, r#"{"error":"bad token"}"#.to_string())
            } else if req.method() == &tiny_http::Method::Get && path == "/v1/ping" {
                (200, format!(r#"{{"ok":true,"gameId":"{gid}"}}"#))
            } else if let (Some(name), true) = (path.strip_prefix("/v1/achievements/"), req.method() == &tiny_http::Method::Post) {
                if !name.is_empty() && name.len() <= 64 && name.chars().all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c)) {
                    let _ = app.emit("sdk://achievement", SdkUnlock { game_id: gid.clone(), api_name: name.to_string() });
                    (202, r#"{"ok":true}"#.to_string())
                } else {
                    (400, r#"{"error":"bad achievement name"}"#.to_string())
                }
            } else {
                (404, r#"{"error":"not found"}"#.to_string())
            };
            let header = tiny_http::Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).expect("header");
            let _ = req.respond(tiny_http::Response::from_string(reply).with_status_code(status).with_header(header));
        }
    });
    Some(SdkServer { server, url: format!("http://127.0.0.1:{port}"), token })
}

// ---------- cloud saves ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveState {
    pub path: String,
    pub exists: bool,
    /// Hash of the folder's contents now (None when the folder is missing or empty).
    pub content_sha: Option<String>,
    /// Hash at the last upload or download.
    pub synced_sha: Option<String>,
}

fn sync_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("saves.json"))
}

fn read_synced(app: &AppHandle) -> HashMap<String, String> {
    sync_file(app).ok().and_then(|p| fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn write_synced(app: &AppHandle, game_id: &str, sha: &str) -> Result<(), String> {
    let mut map = read_synced(app);
    map.insert(game_id.to_string(), sha.to_string());
    fs::write(sync_file(app)?, serde_json::to_vec(&map).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

/// Turns "{documents}/My Game/saves" into a real folder. Rejects anything that could escape it.
pub fn resolve_save_path(app: &AppHandle, game_id: &str, pattern: &str) -> Result<PathBuf, String> {
    let (root, rest) = match pattern.split_once('/') {
        Some((r, rest)) => (r, rest),
        None => (pattern, ""),
    };
    let p = app.path();
    let base = match root {
        "{documents}" => p.document_dir().map_err(|e| e.to_string())?,
        "{appdata}" => p.data_dir().map_err(|e| e.to_string())?,
        "{localappdata}" => p.local_data_dir().map_err(|e| e.to_string())?,
        "{home}" => p.home_dir().map_err(|e| e.to_string())?,
        "{install}" => crate::games::installed_dir(app, game_id).ok_or("The game isn't installed")?,
        _ => return Err("Unknown save folder".into()),
    };
    let mut out = base;
    for c in Path::new(rest).components() {
        match c {
            Component::Normal(s) => out.push(s),
            Component::CurDir => {}
            _ => return Err("Invalid save path".into()),
        }
    }
    Ok(out)
}

fn files_sorted(dir: &Path) -> Vec<(String, PathBuf)> {
    fn walk(base: &Path, dir: &Path, out: &mut BTreeMap<String, PathBuf>) {
        let Ok(rd) = fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(base, &p, out);
            } else if let Ok(rel) = p.strip_prefix(base) {
                out.insert(rel.to_string_lossy().replace('\\', "/"), p);
            }
        }
    }
    let mut map = BTreeMap::new();
    walk(dir, dir, &mut map);
    map.into_iter().collect()
}

/// Order-independent of timestamps: hashes each file's relative path and bytes.
fn content_sha(dir: &Path) -> io::Result<Option<String>> {
    let files = files_sorted(dir);
    if files.is_empty() {
        return Ok(None);
    }
    let mut h = Sha256::new();
    for (rel, path) in files {
        h.update(rel.as_bytes());
        h.update([0]);
        let mut f = File::open(path)?;
        io::copy(&mut f, &mut h)?;
        h.update([0]);
    }
    Ok(Some(h.finalize().iter().map(|b| format!("{b:02x}")).collect()))
}

fn zip_dir(dir: &Path) -> Result<Vec<u8>, String> {
    let mut buf = io::Cursor::new(Vec::new());
    {
        let mut w = zip::ZipWriter::new(&mut buf);
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (rel, path) in files_sorted(dir) {
            w.start_file(rel, opts).map_err(|e| e.to_string())?;
            let mut f = File::open(path).map_err(|e| e.to_string())?;
            io::copy(&mut f, &mut w).map_err(|e| e.to_string())?;
        }
        w.finish().map_err(|e| e.to_string())?;
    }
    Ok(buf.into_inner())
}

fn http() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent(concat!("OpenLauncher/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(60))
        .build()
        .expect("http client")
}

#[tauri::command]
pub fn saves_state(app: AppHandle, game_id: String, save_path: String) -> Result<SaveState, String> {
    let dir = resolve_save_path(&app, &game_id, &save_path)?;
    let exists = dir.is_dir();
    let content = if exists { content_sha(&dir).map_err(|e| e.to_string())? } else { None };
    Ok(SaveState {
        path: dir.to_string_lossy().to_string(),
        exists,
        content_sha: content,
        synced_sha: read_synced(&app).get(&game_id).cloned(),
    })
}

/// Zips and uploads the save folder if it changed since the last sync. Returns true if uploaded.
#[tauri::command]
pub async fn saves_upload(app: AppHandle, game_id: String, save_path: String, token: String, device_name: String) -> Result<bool, String> {
    let dir = resolve_save_path(&app, &game_id, &save_path)?;
    let synced = read_synced(&app).get(&game_id).cloned();
    // Hash first; only zip when the contents changed since the last sync.
    let packed = tauri::async_runtime::spawn_blocking(move || -> Result<Option<(String, Vec<u8>)>, String> {
        let Some(sha) = content_sha(&dir).map_err(|e| e.to_string())? else { return Ok(None) };
        if synced.as_deref() == Some(sha.as_str()) {
            return Ok(None);
        }
        Ok(Some((sha, zip_dir(&dir)?)))
    })
    .await
    .map_err(|e| e.to_string())??;
    let Some((sha, zip)) = packed else { return Ok(false) };
    if zip.len() as u64 > SAVE_MAX_BYTES {
        return Err("Your save is larger than 4 MB, so it wasn't uploaded".into());
    }
    let res = http()
        .put(format!("{API_URL}/v1/library/{game_id}/cloud-save"))
        .bearer_auth(token)
        .header("Content-Type", "application/zip")
        .header("X-Content-Sha256", &sha)
        .header("X-Device-Name", device_name.chars().take(60).collect::<String>())
        .body(zip)
        .send()
        .await
        .map_err(|e| format!("Cloud save upload failed: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("Cloud save upload failed (HTTP {})", res.status().as_u16()));
    }
    write_synced(&app, &game_id, &sha)?;
    Ok(true)
}

/// Replaces the local save folder with the cloud copy. The old folder is moved to "<folder>.backup".
#[tauri::command]
pub async fn saves_download(app: AppHandle, game_id: String, save_path: String, token: String) -> Result<(), String> {
    let dir = resolve_save_path(&app, &game_id, &save_path)?;
    let res = http()
        .get(format!("{API_URL}/v1/library/{game_id}/cloud-save/data"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|e| format!("Cloud save download failed: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("Cloud save download failed (HTTP {})", res.status().as_u16()));
    }
    let bytes = res.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() as u64 > SAVE_MAX_BYTES * 2 {
        return Err("Cloud save is too large".into());
    }
    let dir2 = dir.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let tmp = dir2.with_extension("ol-incoming");
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
        let mut zip = zip::ZipArchive::new(io::Cursor::new(bytes.to_vec())).map_err(|e| format!("Bad cloud save: {e}"))?;
        for i in 0..zip.len() {
            let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
            let Some(rel) = entry.enclosed_name() else { continue };
            let out = tmp.join(rel);
            if entry.is_dir() {
                fs::create_dir_all(&out).map_err(|e| e.to_string())?;
                continue;
            }
            if let Some(p) = out.parent() {
                fs::create_dir_all(p).map_err(|e| e.to_string())?;
            }
            let mut f = File::create(&out).map_err(|e| e.to_string())?;
            io::copy(&mut entry, &mut f).map_err(|e| e.to_string())?;
            f.flush().ok();
        }
        if dir2.exists() {
            let backup = dir2.with_extension("backup");
            let _ = fs::remove_dir_all(&backup);
            fs::rename(&dir2, &backup).map_err(|e| format!("Couldn't back up the current save: {e}"))?;
        }
        if let Some(p) = dir2.parent() {
            fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        fs::rename(&tmp, &dir2).map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;
    if let Ok(Some(sha)) = content_sha(&dir) {
        write_synced(&app, &game_id, &sha)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn content_hash_ignores_timestamps_and_tracks_changes() {
        let dir = std::env::temp_dir().join(format!("ol-saves-{}", random_token()));
        fs::create_dir_all(dir.join("slot1")).unwrap();
        fs::write(dir.join("slot1/save.dat"), b"level 3").unwrap();
        let a = content_sha(&dir).unwrap().unwrap();
        fs::write(dir.join("slot1/save.dat"), b"level 3").unwrap();
        assert_eq!(content_sha(&dir).unwrap().unwrap(), a);
        fs::write(dir.join("slot1/save.dat"), b"level 4").unwrap();
        assert_ne!(content_sha(&dir).unwrap().unwrap(), a);
        let zip = zip_dir(&dir).unwrap();
        assert_eq!(&zip[..2], b"PK");
        fs::remove_dir_all(&dir).ok();
    }
}
