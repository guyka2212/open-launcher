mod auth;
mod config;
mod extras;
mod games;
mod settings;
mod setup;

use tauri::{Emitter, Manager};

/// Brings the main window back (from the tray, a second launch or a deep link).
#[cfg(desktop)]
fn show_main(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

#[cfg(desktop)]
fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let show = MenuItem::with_id(app, "show", "Open Launcher", true, None::<&str>)?;
    let library = MenuItem::with_id(app, "library", "Library", true, None::<&str>)?;
    let store = MenuItem::with_id(app, "store", "Store", true, None::<&str>)?;
    let downloads = MenuItem::with_id(app, "downloads", "Downloads", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&show, &sep, &store, &library, &downloads, &sep, &quit])?;

    TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().cloned().expect("app icon"))
        .tooltip("Open Launcher")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "quit" => app.exit(0),
            "show" => show_main(app),
            route @ ("library" | "store" | "downloads") => {
                show_main(app);
                let _ = app.emit("navigate", format!("/{route}"));
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        // A second launch focuses the running launcher instead of opening another one.
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
            .plugin(tauri_plugin_autostart::init(
                tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                Some(vec!["--minimized"]),
            ))
            .plugin(tauri_plugin_updater::Builder::new().build());
    }

    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .manage(auth::AuthState::default())
        .manage(games::GamesState::default())
        .setup(|app| {
            #[cfg(target_os = "android")]
            auth::init_storage(app.handle());
            #[cfg(desktop)]
            {
                setup_tray(app)?;
                // Started at login with "start minimized": stay in the tray.
                let minimized = std::env::args().any(|a| a == "--minimized");
                if minimized && settings::load(app.handle()).start_minimized {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.hide();
                    }
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window keeps the launcher in the tray (downloads and play time continue).
            #[cfg(desktop)]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if settings::load(window.app_handle()).close_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
            #[cfg(not(desktop))]
            let _ = (window, event);
        })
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
            games::games_set_executable,
            games::games_setups,
            settings::settings_get,
            settings::settings_set,
            settings::games_dir_default,
            settings::system_info,
            extras::saves_state,
            extras::saves_upload,
            extras::saves_download
        ])
        .run(tauri::generate_context!())
        .expect("error while running Open Launcher");
}
