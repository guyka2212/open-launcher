/// Base URL of the Open Launcher API, fixed at build time (`OPEN_LAUNCHER_API_URL`).
/// The webview reads the same value from `VITE_API_URL`.
pub const API_URL: &str = match option_env!("OPEN_LAUNCHER_API_URL") {
    Some(url) => url,
    None => "http://127.0.0.1:8787",
};
