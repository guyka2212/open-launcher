//! Sign-in with GitHub through the Open Launcher API.
//!
//! Flow: generate a PKCE verifier, listen on a random 127.0.0.1 port, open the browser at
//! `/v1/auth/github/start`, receive `?code=` on the loopback port, exchange code + verifier for
//! tokens. Tokens live in the OS keychain (Windows Credential Manager, macOS Keychain,
//! Secret Service on Linux), never in plain files.

use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::async_runtime::Mutex;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::config::API_URL;

#[cfg(not(target_os = "android"))]
const KEYRING_SERVICE: &str = "org.openlauncher.app";
#[cfg(not(target_os = "android"))]
const KEYRING_USER: &str = "session";
const LOGIN_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Clone, Serialize, Deserialize)]
struct Session {
    access_token: String,
    access_expires_at: u64,
    refresh_token: String,
    refresh_expires_at: u64,
}

/// What the webview gets: the short-lived access token only.
#[derive(Serialize)]
pub struct AccessToken {
    access_token: String,
    access_expires_at: u64,
}

impl From<&Session> for AccessToken {
    fn from(s: &Session) -> Self {
        Self { access_token: s.access_token.clone(), access_expires_at: s.access_expires_at }
    }
}

/// Holds the session in memory. The async mutex also makes refreshes single-flight:
/// two parallel refreshes would trip the server's refresh-token reuse detection.
#[derive(Default)]
pub struct AuthState {
    session: Mutex<Option<Session>>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn http() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent(concat!("OpenLauncher/", env!("CARGO_PKG_VERSION")))
        .timeout(Duration::from_secs(20))
        .build()
        .expect("http client")
}

// ---------- session storage ----------
// Desktop: the OS keychain. Android has no keychain backend in the keyring crate, so the session
// goes to a file in the app's private data folder (only this app can read it).

#[cfg(not(target_os = "android"))]
fn keyring_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| format!("keychain: {e}"))
}

#[cfg(not(target_os = "android"))]
fn load_saved() -> Option<Session> {
    let secret = keyring_entry().ok()?.get_password().ok()?;
    serde_json::from_str(&secret).ok()
}

#[cfg(not(target_os = "android"))]
fn save(session: &Session) -> Result<(), String> {
    let json = serde_json::to_string(session).map_err(|e| e.to_string())?;
    keyring_entry()?.set_password(&json).map_err(|e| format!("keychain: {e}"))
}

#[cfg(not(target_os = "android"))]
fn forget() {
    if let Ok(entry) = keyring_entry() {
        let _ = entry.delete_credential();
    }
}

#[cfg(target_os = "android")]
static SESSION_FILE: std::sync::OnceLock<std::path::PathBuf> = std::sync::OnceLock::new();

/// Android: remember where the private session file lives (called once at startup).
#[cfg(target_os = "android")]
pub fn init_storage(app: &AppHandle) {
    use tauri::Manager;
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = std::fs::create_dir_all(&dir);
        let _ = SESSION_FILE.set(dir.join("session.json"));
    }
}

#[cfg(target_os = "android")]
fn load_saved() -> Option<Session> {
    let bytes = std::fs::read(SESSION_FILE.get()?).ok()?;
    serde_json::from_slice(&bytes).ok()
}

#[cfg(target_os = "android")]
fn save(session: &Session) -> Result<(), String> {
    let path = SESSION_FILE.get().ok_or("storage not ready")?;
    std::fs::write(path, serde_json::to_vec(session).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

#[cfg(target_os = "android")]
fn forget() {
    if let Some(p) = SESSION_FILE.get() {
        let _ = std::fs::remove_file(p);
    }
}

// ---------- PKCE ----------
fn pkce_pair() -> (String, String) {
    let mut bytes = [0u8; 32];
    rand::rng().fill_bytes(&mut bytes);
    let verifier = URL_SAFE_NO_PAD.encode(bytes); // 43 chars
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    (verifier, challenge)
}

// ---------- loopback ----------
enum CallbackResult {
    Code(String),
    Error(String),
}

const PAGE_OK: &str = r#"<!doctype html><meta charset="utf-8"><title>Open Launcher</title><body style="background:#0B0D12;color:#fff;font-family:system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h1>You're signed in</h1><p style="color:#A9B1C2">You can close this tab and go back to Open Launcher.</p></div></body>"#;
const PAGE_ERR: &str = r#"<!doctype html><meta charset="utf-8"><title>Open Launcher</title><body style="background:#0B0D12;color:#fff;font-family:system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h1>Sign-in failed</h1><p style="color:#A9B1C2">Close this tab and try again from Open Launcher.</p></div></body>"#;

fn html(body: &'static str) -> tiny_http::Response<std::io::Cursor<Vec<u8>>> {
    tiny_http::Response::from_string(body).with_header(
        "Content-Type: text/html; charset=utf-8".parse::<tiny_http::Header>().expect("header"),
    )
}

/// Blocks until the browser hits /callback, or the timeout passes.
fn wait_for_callback(server: tiny_http::Server) -> CallbackResult {
    let deadline = Instant::now() + LOGIN_TIMEOUT;
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return CallbackResult::Error("timeout".into());
        }
        let req = match server.recv_timeout(left) {
            Ok(Some(r)) => r,
            Ok(None) => return CallbackResult::Error("timeout".into()),
            Err(_) => return CallbackResult::Error("loopback_failed".into()),
        };
        let Ok(url) = url::Url::parse(&format!("http://127.0.0.1{}", req.url())) else {
            let _ = req.respond(tiny_http::Response::empty(400));
            continue;
        };
        if url.path() != "/callback" {
            let _ = req.respond(tiny_http::Response::empty(404)); // e.g. /favicon.ico
            continue;
        }
        let mut code = None;
        let mut error = None;
        for (k, v) in url.query_pairs() {
            match k.as_ref() {
                "code" => code = Some(v.into_owned()),
                "error" => error = Some(v.into_owned()),
                _ => {}
            }
        }
        return match (code, error) {
            (Some(c), None) if c.len() >= 20 && c.len() <= 200 => {
                let _ = req.respond(html(PAGE_OK));
                CallbackResult::Code(c)
            }
            (_, err) => {
                let _ = req.respond(html(PAGE_ERR));
                CallbackResult::Error(err.unwrap_or_else(|| "github_error".into()))
            }
        };
    }
}

async fn api_error_code(res: reqwest::Response) -> String {
    #[derive(Deserialize)]
    struct Body {
        error: Option<Inner>,
    }
    #[derive(Deserialize)]
    struct Inner {
        code: String,
    }
    let status = res.status();
    match res.json::<Body>().await {
        Ok(Body { error: Some(e) }) => e.code,
        _ => format!("http_{}", status.as_u16()),
    }
}

// ---------- commands ----------

/// Runs the browser sign-in and stores the session. Errors are short codes the UI maps to text.
#[tauri::command]
pub async fn auth_login(app: AppHandle, state: State<'_, AuthState>) -> Result<AccessToken, String> {
    let (verifier, challenge) = pkce_pair();
    let server = tiny_http::Server::http("127.0.0.1:0").map_err(|_| "loopback_failed".to_string())?;
    let port = server
        .server_addr()
        .to_ip()
        .map(|a| a.port())
        .ok_or_else(|| "loopback_failed".to_string())?;

    let mut start = url::Url::parse(&format!("{API_URL}/v1/auth/github/start")).map_err(|e| e.to_string())?;
    start
        .query_pairs_mut()
        .append_pair("code_challenge", &challenge)
        .append_pair("redirect_port", &port.to_string());
    app.opener()
        .open_url(start.as_str(), None::<&str>)
        .map_err(|_| "browser_failed".to_string())?;

    let result = tauri::async_runtime::spawn_blocking(move || wait_for_callback(server))
        .await
        .map_err(|_| "loopback_failed".to_string())?;
    let code = match result {
        CallbackResult::Code(c) => c,
        CallbackResult::Error(e) => return Err(e),
    };

    let res = http()
        .post(format!("{API_URL}/v1/auth/token"))
        .json(&serde_json::json!({ "code": code, "code_verifier": verifier }))
        .send()
        .await
        .map_err(|_| "network".to_string())?;
    if !res.status().is_success() {
        return Err(api_error_code(res).await);
    }
    let session: Session = res.json().await.map_err(|_| "bad_response".to_string())?;
    save(&session)?;
    let out = AccessToken::from(&session);
    *state.session.lock().await = Some(session);
    Ok(out)
}

/// A valid access token, refreshing it when needed. `None` means signed out.
#[tauri::command]
pub async fn auth_access_token(state: State<'_, AuthState>) -> Result<Option<AccessToken>, String> {
    let mut guard = state.session.lock().await;
    if guard.is_none() {
        *guard = load_saved();
    }
    let Some(session) = guard.clone() else { return Ok(None) };

    let now = now_ms();
    if session.access_expires_at > now + 60_000 {
        return Ok(Some(AccessToken::from(&session)));
    }
    if session.refresh_expires_at <= now {
        *guard = None;
        forget();
        return Ok(None);
    }

    let res = http()
        .post(format!("{API_URL}/v1/auth/refresh"))
        .json(&serde_json::json!({ "refresh_token": session.refresh_token }))
        .send()
        .await
        .map_err(|_| "network".to_string())?;
    let status = res.status();
    if status == reqwest::StatusCode::UNAUTHORIZED || status == reqwest::StatusCode::FORBIDDEN {
        *guard = None;
        forget();
        return Ok(None);
    }
    if !status.is_success() {
        return Err(api_error_code(res).await);
    }
    let fresh: Session = res.json().await.map_err(|_| "bad_response".to_string())?;
    save(&fresh)?;
    let out = AccessToken::from(&fresh);
    *guard = Some(fresh);
    Ok(Some(out))
}

/// Revokes the session on the server (best effort) and clears the keychain.
#[tauri::command]
pub async fn auth_logout(state: State<'_, AuthState>) -> Result<(), String> {
    let mut guard = state.session.lock().await;
    let session = guard.take().or_else(load_saved);
    forget();
    if let Some(s) = session {
        let _ = http()
            .post(format!("{API_URL}/v1/auth/logout"))
            .bearer_auth(&s.access_token)
            .json(&serde_json::json!({ "refresh_token": s.refresh_token }))
            .send()
            .await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_challenge_matches_rfc7636_s256() {
        let (verifier, challenge) = pkce_pair();
        assert_eq!(verifier.len(), 43);
        let expected = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        assert_eq!(challenge, expected);
        // RFC 7636 appendix B test vector
        let v = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert_eq!(URL_SAFE_NO_PAD.encode(Sha256::digest(v.as_bytes())), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn loopback_returns_code_and_ignores_other_paths() {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let handle = std::thread::spawn(move || wait_for_callback(server));
        let get = |path: &str| {
            use std::io::{Read, Write};
            let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(s, "GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n").unwrap();
            let mut out = String::new();
            let _ = s.read_to_string(&mut out);
            out
        };
        assert!(get("/favicon.ico").starts_with("HTTP/1.1 404"));
        let code = "a".repeat(43);
        assert!(get(&format!("/callback?code={code}")).contains("signed in"));
        match handle.join().unwrap() {
            CallbackResult::Code(c) => assert_eq!(c, code),
            CallbackResult::Error(e) => panic!("unexpected error {e}"),
        }
    }

    #[test]
    fn loopback_passes_errors_through() {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let handle = std::thread::spawn(move || wait_for_callback(server));
        let _ = std::net::TcpStream::connect(("127.0.0.1", port)).map(|mut s| {
            use std::io::{Read, Write};
            write!(s, "GET /callback?error=access_denied HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n").unwrap();
            let mut out = String::new();
            let _ = s.read_to_string(&mut out);
        });
        match handle.join().unwrap() {
            CallbackResult::Error(e) => assert_eq!(e, "access_denied"),
            CallbackResult::Code(_) => panic!("expected error"),
        }
    }
}
