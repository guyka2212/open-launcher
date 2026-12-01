//! Installing, launching and removing games.
//!
//! - Downloads stream to `<games>/.downloads/<game>-<version>.part`, resume with HTTP Range after a
//!   pause or a crash, and are checked against the release's SHA-256 when GitHub provides one.
//! - Archives (.zip, .tar.gz) are extracted with path-traversal protection; single files
//!   (.exe, .AppImage, raw binaries) are copied in; installers (.dmg, .apk) are kept and opened.
//! - Setup programs (an .exe made by Inno Setup, NSIS and the like, or an .msi on Windows) run once;
//!   the launcher then finds the installed game and starts it from there (see `setup.rs`).
//! - `installed.json` in the app data folder records what is installed and where.
//! - Launching tracks the process so the webview can record play sessions.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

const RUN: u8 = 0;
const PAUSE: u8 = 1;
const CANCEL: u8 = 2;

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

// ---------- types shared with the webview ----------

/// What the API's `GET /games/:id/download` returns (camelCase JSON).
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadInfo {
    pub game_id: String,
    pub version_id: String,
    pub version: String,
    pub os: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub url: String,
    pub sha256: Option<String>,
    pub archive_type: String,
    pub launch_executable: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallRequest {
    pub slug: String,
    pub title: String,
    pub download: DownloadInfo,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledGame {
    pub game_id: String,
    pub slug: String,
    pub title: String,
    pub version_id: String,
    pub version: String,
    pub archive_type: String,
    pub install_dir: String,
    /// Relative to install_dir.
    pub launch_path: String,
    /// "app" runs launch_path; "installer" opens it with the OS (dmg, apk); "setup" runs the setup
    /// once and becomes "external": a game installed outside our folder, at install_dir.
    pub kind: String,
    pub size_bytes: u64,
    pub installed_at: u64,
    /// (relative path, size) of every installed file, for "Verify files".
    #[serde(default)]
    pub files: Vec<(String, u64)>,
    /// Our folder holding the downloaded setup file, once the game lives elsewhere.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub setup_dir: Option<String>,
    /// The game's own uninstaller (from Windows' list of installed programs).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uninstall_cmd: Option<String>,
    /// The creator's launch file name, used to pick the right .exe after setup.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub launch_hint: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SetupEvent {
    game_id: String,
    /// running | done | locate | error
    phase: String,
    error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub game_id: String,
    pub title: String,
    /// queued | downloading | paused | verifying | installing | done | error | cancelled
    pub phase: String,
    pub received: u64,
    pub total: u64,
    pub bytes_per_sec: u64,
    pub error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GameRun {
    game_id: String,
    started_at: u64,
    ended_at: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyResult {
    pub ok: bool,
    pub checked: usize,
    pub missing: usize,
    pub changed: usize,
}

// ---------- state ----------

struct Job {
    req: InstallRequest,
    flag: Arc<AtomicU8>,
    last: Progress,
}

#[derive(Default)]
pub struct GamesState {
    jobs: Mutex<HashMap<String, Job>>,
    running: Mutex<HashMap<String, u64>>,
    setups: Mutex<std::collections::HashSet<String>>,
    manifest_lock: Mutex<()>,
}

fn app_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

/// Where games go. Settings can override it (`install_dir` in settings.json).
pub fn games_root(app: &AppHandle) -> Result<PathBuf, String> {
    let custom = crate::settings::load(app).install_dir;
    let root = match custom {
        Some(p) if !p.trim().is_empty() => PathBuf::from(p),
        _ => app_dir(app)?.join("games"),
    };
    fs::create_dir_all(&root).map_err(|e| format!("Can't create the games folder: {e}"))?;
    Ok(root)
}

fn manifest_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_dir(app)?.join("installed.json"))
}

fn read_manifest(app: &AppHandle) -> Vec<InstalledGame> {
    manifest_path(app)
        .ok()
        .and_then(|p| fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn write_manifest(app: &AppHandle, games: &[InstalledGame]) -> Result<(), String> {
    let path = manifest_path(app)?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(games).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

fn safe_id(id: &str) -> Result<&str, String> {
    if !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        Ok(id)
    } else {
        Err("invalid id".into())
    }
}

/// Rejects absolute paths and `..` so a launch path can't point outside the game folder.
fn safe_relative(p: &str) -> Option<PathBuf> {
    let path = Path::new(p);
    if p.is_empty() || path.is_absolute() {
        return None;
    }
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::Normal(s) => out.push(s),
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(out)
}

fn emit(app: &AppHandle, state: &GamesState, p: Progress) {
    if let Some(job) = state.jobs.lock().unwrap().get_mut(&p.game_id) {
        job.last = p.clone();
    }
    let _ = app.emit("install://progress", p);
}

// ---------- commands ----------

/// Install folder of an installed game (used to resolve "{install}" save paths).
pub fn installed_dir(app: &AppHandle, game_id: &str) -> Option<PathBuf> {
    read_manifest(app).into_iter().find(|g| g.game_id == game_id).map(|g| PathBuf::from(g.install_dir))
}

#[tauri::command]
pub fn games_installed(app: AppHandle) -> Vec<InstalledGame> {
    read_manifest(&app)
}

/// Current downloads (so a reloaded webview can show them again).
#[tauri::command]
pub fn games_jobs(state: State<'_, GamesState>) -> Vec<Progress> {
    state.jobs.lock().unwrap().values().map(|j| j.last.clone()).collect()
}

#[tauri::command]
pub fn games_running(state: State<'_, GamesState>) -> Vec<String> {
    state.running.lock().unwrap().keys().cloned().collect()
}

#[tauri::command]
pub fn games_free_space(app: AppHandle) -> Result<u64, String> {
    fs2::available_space(games_root(&app)?).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn games_install(app: AppHandle, state: State<'_, GamesState>, req: InstallRequest) -> Result<(), String> {
    safe_id(&req.download.game_id)?;
    safe_id(&req.download.version_id)?;
    if !req.download.url.starts_with("https://") {
        return Err("Downloads must use https".into());
    }
    let id = req.download.game_id.clone();
    {
        let mut jobs = state.jobs.lock().unwrap();
        if let Some(j) = jobs.get(&id) {
            if !matches!(j.last.phase.as_str(), "error" | "cancelled" | "done" | "paused") {
                return Err("already_downloading".into());
            }
        }
        let progress = Progress {
            game_id: id.clone(),
            title: req.title.clone(),
            phase: "queued".into(),
            received: 0,
            total: req.download.size_bytes,
            bytes_per_sec: 0,
            error: None,
        };
        jobs.insert(id.clone(), Job { req: req.clone(), flag: Arc::new(AtomicU8::new(RUN)), last: progress });
    }
    spawn_job(app, id);
    Ok(())
}

#[tauri::command]
pub fn games_pause(state: State<'_, GamesState>, game_id: String) {
    if let Some(j) = state.jobs.lock().unwrap().get(&game_id) {
        j.flag.store(PAUSE, Ordering::SeqCst);
    }
}

#[tauri::command]
pub fn games_resume(app: AppHandle, state: State<'_, GamesState>, game_id: String) -> Result<(), String> {
    {
        let mut jobs = state.jobs.lock().unwrap();
        let j = jobs.get_mut(&game_id).ok_or("no such download")?;
        if j.last.phase != "paused" && j.last.phase != "error" {
            return Ok(());
        }
        j.flag = Arc::new(AtomicU8::new(RUN));
    }
    spawn_job(app, game_id);
    Ok(())
}

#[tauri::command]
pub fn games_cancel(app: AppHandle, state: State<'_, GamesState>, game_id: String) {
    let job = state.jobs.lock().unwrap().remove(&game_id);
    if let Some(j) = job {
        j.flag.store(CANCEL, Ordering::SeqCst);
        if let Ok(root) = games_root(&app) {
            let _ = fs::remove_file(part_path(&root, &j.req.download));
        }
        let mut p = j.last;
        p.phase = "cancelled".into();
        let _ = app.emit("install://progress", p);
    }
}

/// Forget a finished/failed download in the list.
#[tauri::command]
pub fn games_dismiss(state: State<'_, GamesState>, game_id: String) {
    let mut jobs = state.jobs.lock().unwrap();
    if jobs.get(&game_id).is_some_and(|j| matches!(j.last.phase.as_str(), "done" | "error" | "cancelled")) {
        jobs.remove(&game_id);
    }
}

#[tauri::command]
pub fn games_uninstall(app: AppHandle, state: State<'_, GamesState>, game_id: String) -> Result<(), String> {
    if state.running.lock().unwrap().contains_key(&game_id) {
        return Err("Close the game before uninstalling it".into());
    }
    let _guard = state.manifest_lock.lock().unwrap();
    let mut games = read_manifest(&app);
    let Some(pos) = games.iter().position(|g| g.game_id == game_id) else { return Ok(()) };
    let g = games.remove(pos);
    let root = games_root(&app)?;
    if g.kind == "external" {
        // The game lives outside our folder: its own uninstaller removes it.
        if let Some(cmd) = &g.uninstall_cmd {
            let (prog, args) = crate::setup::split_command(cmd);
            crate::setup::shell_run(&prog, &args, false).map_err(|e| format!("Couldn't start the uninstaller: {e}"))?;
        }
    }
    // Only ever delete folders inside our games folder.
    for dir in [Some(g.install_dir.clone()), g.setup_dir.clone()].into_iter().flatten().map(PathBuf::from) {
        if dir.starts_with(&root) && dir != root {
            if let Err(e) = fs::remove_dir_all(&dir) {
                if e.kind() != io::ErrorKind::NotFound {
                    return Err(format!("Couldn't delete the game files: {e}"));
                }
            }
        }
    }
    write_manifest(&app, &games)
}

#[tauri::command]
pub fn games_verify(app: AppHandle, game_id: String) -> Result<VerifyResult, String> {
    let g = read_manifest(&app).into_iter().find(|g| g.game_id == game_id).ok_or("Not installed")?;
    let dir = PathBuf::from(&g.install_dir);
    if g.kind == "external" {
        let ok = dir.join(&g.launch_path).is_file();
        return Ok(VerifyResult { ok, checked: 1, missing: usize::from(!ok), changed: 0 });
    }
    let (mut missing, mut changed) = (0, 0);
    for (rel, size) in &g.files {
        match fs::metadata(dir.join(rel)) {
            Ok(m) if m.len() == *size => {}
            Ok(_) => changed += 1,
            Err(_) => missing += 1,
        }
    }
    Ok(VerifyResult { ok: missing == 0 && changed == 0, checked: g.files.len(), missing, changed })
}

#[tauri::command]
pub fn games_open_folder(app: AppHandle, game_id: String) -> Result<(), String> {
    let g = read_manifest(&app).into_iter().find(|g| g.game_id == game_id).ok_or("Not installed")?;
    app.opener().open_path(g.install_dir, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn games_launch(app: AppHandle, state: State<'_, GamesState>, game_id: String) -> Result<(), String> {
    launch(&app, &state, game_id)
}

fn launch(app: &AppHandle, state: &GamesState, game_id: String) -> Result<(), String> {
    let app = app.clone();
    let g = read_manifest(&app).into_iter().find(|g| g.game_id == game_id).ok_or("Not installed")?;
    if state.running.lock().unwrap().contains_key(&game_id) {
        return Err("already_running".into());
    }
    if state.setups.lock().unwrap().contains(&game_id) {
        return Err("setup_running".into());
    }
    let dir = PathBuf::from(&g.install_dir);
    let rel = safe_relative(&g.launch_path).ok_or("Invalid launch path")?;
    let target = dir.join(&rel);
    if !target.exists() {
        return Err("The game's files are missing. Verify or reinstall it.".into());
    }

    // A setup program (also one installed before setups were detected): run it once, then play.
    if cfg!(windows) && (g.kind == "setup" || (g.kind == "app" && crate::setup::is_setup_exe(&target))) {
        return start_setup(&app, state, g, target);
    }

    if g.kind == "installer" {
        // dmg / apk: hand it to the OS. No play time tracking for installers.
        return app.opener().open_path(target.to_string_lossy().to_string(), None::<&str>).map_err(|e| e.to_string());
    }

    let mut cmd = launch_command(&target);
    cmd.current_dir(target.parent().unwrap_or(&dir));
    // Achievements SDK: the game finds the launcher through these variables.
    let sdk = crate::extras::start_sdk(&app, &game_id);
    if let Some(s) = &sdk {
        cmd.env("OPEN_LAUNCHER_SDK_URL", &s.url).env("OPEN_LAUNCHER_SDK_TOKEN", &s.token).env("OPEN_LAUNCHER_GAME_ID", &game_id);
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            if let Some(s) = &sdk {
                s.stop();
            }
            return Err(format!("Couldn't start the game: {e}"));
        }
    };

    let started_at = now_ms();
    state.running.lock().unwrap().insert(game_id.clone(), started_at);
    let _ = app.emit("game://started", GameRun { game_id: game_id.clone(), started_at, ended_at: None });

    let app2 = app.clone();
    std::thread::spawn(move || {
        let _ = child.wait();
        if let Some(s) = sdk {
            s.stop();
        }
        let ended_at = now_ms();
        app2.state::<GamesState>().running.lock().unwrap().remove(&game_id);
        let _ = app2.emit("game://exited", GameRun { game_id, started_at, ended_at: Some(ended_at) });
    });
    Ok(())
}

// ---------- setup programs ----------

fn setup_event(app: &AppHandle, game_id: &str, phase: &str, error: Option<String>) {
    let _ = app.emit("game://setup", SetupEvent { game_id: game_id.into(), phase: phase.into(), error });
}

/// Records the program a setup installed (now or earlier) as the game: kind "external".
/// Returns false when its folder or .exe can't be found.
fn adopt_program(app: &AppHandle, game_id: &str, p: &crate::setup::Program) -> Result<bool, String> {
    let state = app.state::<GamesState>();
    let _guard = state.manifest_lock.lock().unwrap();
    let mut games = read_manifest(app);
    let Some(g) = games.iter_mut().find(|g| g.game_id == game_id) else { return Err("Not installed".into()) };
    let Some(dir) = crate::setup::program_dir(p) else { return Ok(false) };
    let Some(exe) = crate::setup::find_game_exe(&dir, g.launch_hint.as_deref(), &g.title, p.icon.as_deref()) else {
        return Ok(false);
    };
    let Ok(rel) = exe.strip_prefix(&dir) else { return Ok(false) };
    if g.setup_dir.is_none() {
        g.setup_dir = Some(g.install_dir.clone());
    }
    g.install_dir = dir.to_string_lossy().to_string();
    g.launch_path = rel.to_string_lossy().to_string();
    g.kind = "external".into();
    g.uninstall_cmd = p.uninstall.clone();
    g.files.clear();
    write_manifest(app, &games)?;
    Ok(true)
}

fn start_setup(app: &AppHandle, state: &GamesState, g: InstalledGame, setup_file: PathBuf) -> Result<(), String> {
    let file_name = setup_file.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    // Installed by an earlier run of this setup: adopt it without running the setup again.
    let programs = crate::setup::installed_programs();
    let before: Vec<String> = programs.iter().map(|p| p.key.clone()).collect();
    if let Some(p) = crate::setup::pick_program(&before, &programs, &g.title, &file_name, Some(&g.version)) {
        if adopt_program(app, &g.game_id, p)? {
            setup_event(app, &g.game_id, "done", None);
            return launch(app, state, g.game_id);
        }
    }

    state.setups.lock().unwrap().insert(g.game_id.clone());
    setup_event(app, &g.game_id, "running", None);
    let app2 = app.clone();
    std::thread::spawn(move || {
        let id = g.game_id.clone();
        let result = crate::setup::shell_run(&setup_file.to_string_lossy(), "", true);
        let state = app2.state::<GamesState>();
        state.setups.lock().unwrap().remove(&id);
        if let Err(e) = result {
            setup_event(&app2, &id, "error", Some(format!("Couldn't run the setup: {e}")));
            return;
        }
        let after = crate::setup::installed_programs();
        let adopted = crate::setup::pick_program(&before, &after, &g.title, &file_name, None).map(|p| adopt_program(&app2, &id, p));
        match adopted {
            Some(Ok(true)) => {
                setup_event(&app2, &id, "done", None);
                if let Err(e) = launch(&app2, &state, id.clone()) {
                    setup_event(&app2, &id, "error", Some(e));
                }
            }
            Some(Err(e)) => setup_event(&app2, &id, "error", Some(e)),
            _ => setup_event(&app2, &id, "locate", None),
        }
    });
    Ok(())
}

/// The player points at the game's .exe when the launcher can't find it after setup.
#[tauri::command]
pub fn games_set_executable(app: AppHandle, state: State<'_, GamesState>, game_id: String, path: String) -> Result<(), String> {
    let exe = PathBuf::from(&path);
    let is_program = exe.is_file() && (!cfg!(windows) || exe.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe")));
    if !is_program {
        return Err("Pick the game's .exe file".into());
    }
    let dir = exe.parent().ok_or("Invalid path")?.to_path_buf();
    let _guard = state.manifest_lock.lock().unwrap();
    let mut games = read_manifest(&app);
    let g = games.iter_mut().find(|g| g.game_id == game_id).ok_or("Not installed")?;
    if g.setup_dir.is_none() && g.kind != "external" {
        g.setup_dir = Some(g.install_dir.clone());
    }
    g.install_dir = dir.to_string_lossy().to_string();
    g.launch_path = exe.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    g.kind = "external".into();
    g.files.clear();
    write_manifest(&app, &games)
}

/// Games whose setup program is running right now.
#[tauri::command]
pub fn games_setups(state: State<'_, GamesState>) -> Vec<String> {
    state.setups.lock().unwrap().iter().cloned().collect()
}

fn launch_command(target: &Path) -> std::process::Command {
    #[cfg(target_os = "macos")]
    if target.extension().is_some_and(|e| e == "app") {
        // -W waits until the app quits so play time is tracked.
        let mut c = std::process::Command::new("open");
        c.arg("-W").arg(target);
        return c;
    }
    std::process::Command::new(target)
}

// ---------- the install job ----------

fn part_path(root: &Path, d: &DownloadInfo) -> PathBuf {
    root.join(".downloads").join(format!("{}-{}.part", d.game_id, d.version_id))
}

fn spawn_job(app: AppHandle, game_id: String) {
    tauri::async_runtime::spawn(async move {
        let state = app.state::<GamesState>();
        let (req, flag) = match state.jobs.lock().unwrap().get(&game_id) {
            Some(j) => (j.req.clone(), j.flag.clone()),
            None => return,
        };
        let mut p = Progress {
            game_id: game_id.clone(),
            title: req.title.clone(),
            phase: "downloading".into(),
            received: 0,
            total: req.download.size_bytes,
            bytes_per_sec: 0,
            error: None,
        };
        match run_job(&app, &req, &flag, &mut p).await {
            Ok(JobEnd::Done) => {
                p.phase = "done".into();
                p.received = p.total;
                emit(&app, &state, p);
            }
            Ok(JobEnd::Paused) => {
                p.phase = "paused".into();
                p.bytes_per_sec = 0;
                emit(&app, &state, p);
            }
            Ok(JobEnd::Cancelled) => {}
            Err(e) => {
                p.phase = "error".into();
                p.bytes_per_sec = 0;
                p.error = Some(e);
                emit(&app, &state, p);
            }
        }
    });
}

enum JobEnd {
    Done,
    Paused,
    Cancelled,
}

async fn run_job(app: &AppHandle, req: &InstallRequest, flag: &AtomicU8, p: &mut Progress) -> Result<JobEnd, String> {
    let state = app.state::<GamesState>();
    let d = &req.download;
    let root = games_root(app)?;
    let part = part_path(&root, d);
    fs::create_dir_all(part.parent().unwrap()).map_err(|e| e.to_string())?;

    // Room for the download plus the extracted files.
    let needed = if matches!(d.archive_type.as_str(), "zip" | "tar.gz") { d.size_bytes * 3 } else { d.size_bytes * 2 };
    if let Ok(free) = fs2::available_space(&root) {
        if free < needed {
            return Err(format!(
                "Not enough disk space: {} MB needed, {} MB free",
                needed / 1_048_576,
                free / 1_048_576
            ));
        }
    }

    // ----- download (resumable) -----
    let mut have = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if have > d.size_bytes {
        let _ = fs::remove_file(&part);
        have = 0;
    }
    let mut hasher = Sha256::new();
    if have > 0 {
        hash_file_into(&part, &mut hasher).map_err(|e| e.to_string())?;
    }
    p.received = have;
    emit(app, &state, p.clone());

    if have < d.size_bytes || d.size_bytes == 0 {
        let client = reqwest::Client::builder()
            .user_agent(concat!("OpenLauncher/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(20))
            .build()
            .map_err(|e| e.to_string())?;
        let mut rq = client.get(&d.url);
        if have > 0 {
            rq = rq.header(reqwest::header::RANGE, format!("bytes={have}-"));
        }
        let res = rq.send().await.map_err(|e| format!("Download failed: {e}"))?;
        let status = res.status();
        if have > 0 && status == reqwest::StatusCode::OK {
            // Server ignored Range: start over.
            have = 0;
            hasher = Sha256::new();
            p.received = 0;
        } else if !status.is_success() {
            return Err(format!("Download failed (HTTP {})", status.as_u16()));
        }
        if let Some(len) = res.content_length() {
            p.total = have + len;
        }
        let mut file = fs::OpenOptions::new()
            .create(true)
            .write(true)
            .append(have > 0)
            .truncate(have == 0)
            .open(&part)
            .map_err(|e| e.to_string())?;
        let mut stream = res.bytes_stream();
        let mut window_start = Instant::now();
        let mut window_bytes = 0u64;
        let mut last_emit = Instant::now();
        while let Some(chunk) = stream.next().await {
            match flag.load(Ordering::SeqCst) {
                PAUSE => {
                    file.flush().ok();
                    return Ok(JobEnd::Paused);
                }
                CANCEL => return Ok(JobEnd::Cancelled),
                _ => {}
            }
            let chunk = chunk.map_err(|e| format!("Download interrupted: {e}. Press Resume to continue."))?;
            file.write_all(&chunk).map_err(|e| format!("Couldn't write the download: {e}"))?;
            hasher.update(&chunk);
            p.received += chunk.len() as u64;
            window_bytes += chunk.len() as u64;
            let el = window_start.elapsed();
            if el >= Duration::from_secs(1) {
                p.bytes_per_sec = (window_bytes as f64 / el.as_secs_f64()) as u64;
                window_start = Instant::now();
                window_bytes = 0;
            }
            if last_emit.elapsed() >= Duration::from_millis(250) {
                last_emit = Instant::now();
                emit(app, &state, p.clone());
            }
        }
        file.flush().map_err(|e| e.to_string())?;
    }

    // ----- verify -----
    p.phase = "verifying".into();
    p.bytes_per_sec = 0;
    emit(app, &state, p.clone());
    let digest = hex(&hasher.finalize());
    if let Some(expected) = &d.sha256 {
        if !expected.eq_ignore_ascii_case(&digest) {
            let _ = fs::remove_file(&part);
            return Err("The download is corrupted (checksum mismatch). Try again.".into());
        }
    }

    // ----- install -----
    p.phase = "installing".into();
    emit(app, &state, p.clone());
    let app2 = app.clone();
    let req2 = req.clone();
    let part2 = part.clone();
    let root2 = root.clone();
    let installed = tauri::async_runtime::spawn_blocking(move || install_files(&root2, &part2, &req2))
        .await
        .map_err(|e| e.to_string())??;
    let _ = fs::remove_file(&part);

    {
        let _guard = state.manifest_lock.lock().unwrap();
        let mut games = read_manifest(&app2);
        let old = games.iter().position(|g| g.game_id == installed.game_id).map(|i| games.remove(i));
        games.push(installed.clone());
        write_manifest(&app2, &games)?;
        // An update replaces the previous version's folder.
        if let Some(old) = old {
            for dir in [Some(old.install_dir.clone()), old.setup_dir.clone()].into_iter().flatten().map(PathBuf::from) {
                if dir.as_path() != Path::new(&installed.install_dir) && dir.starts_with(&root) && dir != root {
                    let _ = fs::remove_dir_all(dir);
                }
            }
        }
    }
    let _ = app.emit("install://installed", installed);
    Ok(JobEnd::Done)
}

fn hash_file_into(path: &Path, hasher: &mut Sha256) -> io::Result<()> {
    let mut r = BufReader::new(File::open(path)?);
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = r.read(&mut buf)?;
        if n == 0 {
            return Ok(());
        }
        hasher.update(&buf[..n]);
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Puts the downloaded file in place and returns the manifest entry.
fn install_files(root: &Path, part: &Path, req: &InstallRequest) -> Result<InstalledGame, String> {
    let d = &req.download;
    let dir = root.join(&d.game_id).join(&d.version_id);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file_name = Path::new(&d.file_name)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "game".into());

    let (launch_path, kind) = match d.archive_type.as_str() {
        "zip" => {
            extract_zip(part, &dir)?;
            (find_launch(&dir, d.launch_executable.as_deref())?, "app")
        }
        "tar.gz" => {
            extract_tar_gz(part, &dir)?;
            (find_launch(&dir, d.launch_executable.as_deref())?, "app")
        }
        "msi" if cfg!(windows) => {
            fs::copy(part, dir.join(&file_name)).map_err(|e| e.to_string())?;
            (file_name.clone(), "setup")
        }
        "msi" | "dmg" | "apk" => {
            fs::copy(part, dir.join(&file_name)).map_err(|e| e.to_string())?;
            (file_name.clone(), "installer")
        }
        _ => {
            // exe, AppImage, raw binary
            let target = dir.join(&file_name);
            fs::copy(part, &target).map_err(|e| e.to_string())?;
            make_executable(&target);
            (file_name.clone(), if crate::setup::is_setup_exe(&target) { "setup" } else { "app" })
        }
    };

    let mut files = Vec::new();
    collect_files(&dir, &dir, &mut files);
    let size_bytes = files.iter().map(|(_, s)| *s).sum();
    Ok(InstalledGame {
        game_id: d.game_id.clone(),
        slug: req.slug.clone(),
        title: req.title.clone(),
        version_id: d.version_id.clone(),
        version: d.version.clone(),
        archive_type: d.archive_type.clone(),
        install_dir: dir.to_string_lossy().to_string(),
        launch_path,
        kind: kind.into(),
        size_bytes,
        installed_at: now_ms(),
        files,
        setup_dir: None,
        uninstall_cmd: None,
        launch_hint: d.launch_executable.clone(),
    })
}

/// Resolves the creator's launch file; if an archive has a single top folder, looks inside it too.
fn find_launch(dir: &Path, wanted: Option<&str>) -> Result<String, String> {
    let wanted = wanted.ok_or("This build doesn't say which file starts the game")?;
    let rel = safe_relative(wanted).ok_or("Invalid launch file")?;
    if dir.join(&rel).exists() {
        let target = dir.join(&rel);
        make_executable(&target);
        return Ok(rel.to_string_lossy().to_string());
    }
    let entries: Vec<_> = fs::read_dir(dir).map_err(|e| e.to_string())?.filter_map(|e| e.ok()).collect();
    if entries.len() == 1 && entries[0].path().is_dir() {
        let nested = PathBuf::from(entries[0].file_name()).join(&rel);
        if dir.join(&nested).exists() {
            make_executable(&dir.join(&nested));
            return Ok(nested.to_string_lossy().to_string());
        }
    }
    Err(format!("The archive doesn't contain {wanted}"))
}

fn extract_zip(archive: &Path, dir: &Path) -> Result<(), String> {
    let mut zip = zip::ZipArchive::new(File::open(archive).map_err(|e| e.to_string())?)
        .map_err(|e| format!("Not a valid zip file: {e}"))?;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
        // enclosed_name() drops entries that would escape the folder (zip slip).
        let Some(rel) = entry.enclosed_name() else { continue };
        let out = dir.join(rel);
        if entry.is_dir() {
            fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = out.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut f = File::create(&out).map_err(|e| e.to_string())?;
        io::copy(&mut entry, &mut f).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        if let Some(mode) = entry.unix_mode() {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&out, fs::Permissions::from_mode(mode & 0o777));
        }
    }
    Ok(())
}

fn extract_tar_gz(archive: &Path, dir: &Path) -> Result<(), String> {
    let gz = flate2::read::GzDecoder::new(BufReader::new(File::open(archive).map_err(|e| e.to_string())?));
    let mut tar = tar::Archive::new(gz);
    tar.set_preserve_permissions(true);
    for entry in tar.entries().map_err(|e| format!("Not a valid .tar.gz file: {e}"))? {
        let mut entry = entry.map_err(|e| e.to_string())?;
        // unpack_in refuses paths outside `dir`; skip links to be safe.
        let kind = entry.header().entry_type();
        if kind.is_symlink() || kind.is_hard_link() {
            continue;
        }
        entry.unpack_in(dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn make_executable(_path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(m) = fs::metadata(_path) {
            let mut perm = m.permissions();
            perm.set_mode(perm.mode() | 0o755);
            let _ = fs::set_permissions(_path, perm);
        }
    }
}

fn collect_files(base: &Path, dir: &Path, out: &mut Vec<(String, u64)>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            collect_files(base, &p, out);
        } else if let (Ok(rel), Ok(m)) = (p.strip_prefix(base), e.metadata()) {
            out.push((rel.to_string_lossy().replace('\\', "/"), m.len()));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_escaping_paths() {
        assert!(safe_relative("../evil.exe").is_none());
        assert!(safe_relative("/etc/passwd").is_none());
        assert!(safe_relative("bin/../../x").is_none());
        assert_eq!(safe_relative("bin/game").unwrap(), PathBuf::from("bin").join("game"));
        assert_eq!(safe_relative("./Game.exe").unwrap(), PathBuf::from("Game.exe"));
    }

    #[test]
    fn validates_ids() {
        assert!(safe_id("01abc-DEF_9").is_ok());
        assert!(safe_id("../x").is_err());
        assert!(safe_id("").is_err());
    }

    #[test]
    fn zip_slip_is_blocked() {
        let tmp = std::env::temp_dir().join(format!("ol-zip-{}", now_ms()));
        fs::create_dir_all(&tmp).unwrap();
        let archive = tmp.join("a.zip");
        {
            let mut w = zip::ZipWriter::new(File::create(&archive).unwrap());
            let opts = zip::write::SimpleFileOptions::default();
            w.start_file("../escape.txt", opts).unwrap();
            w.write_all(b"bad").unwrap();
            w.start_file("game/run.sh", opts).unwrap();
            w.write_all(b"ok").unwrap();
            w.finish().unwrap();
        }
        let out = tmp.join("out");
        fs::create_dir_all(&out).unwrap();
        extract_zip(&archive, &out).unwrap();
        assert!(!tmp.join("escape.txt").exists());
        assert!(out.join("game/run.sh").exists());
        assert_eq!(find_launch(&out, Some("run.sh")).unwrap().replace('\\', "/"), "game/run.sh");
        fs::remove_dir_all(&tmp).ok();
    }
}
