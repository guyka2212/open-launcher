mod auth;
mod config;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(auth::AuthState::default())
        .invoke_handler(tauri::generate_handler![
            auth::auth_login,
            auth::auth_access_token,
            auth::auth_logout
        ])
        .run(tauri::generate_context!())
        .expect("error while running Open Launcher");
}
