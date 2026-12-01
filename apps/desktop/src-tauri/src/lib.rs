mod auth;
mod config;
mod games;
mod settings;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(auth::AuthState::default())
        .manage(games::GamesState::default())
        .invoke_handler(tauri::generate_handler![
            auth::auth_login,
            auth::auth_access_token,
            auth::auth_logout,
            games::games_installed,
            games::games_jobs,
            games::games_running,
            games::games_free_space,
            games::games_install,
            games::games_pause,
            games::games_resume,
            games::games_cancel,
            games::games_dismiss,
            games::games_uninstall,
            games::games_verify,
            games::games_open_folder,
            games::games_launch,
            settings::settings_get,
            settings::settings_set
        ])
        .run(tauri::generate_context!())
        .expect("error while running Open Launcher");
}
