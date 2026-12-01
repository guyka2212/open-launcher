//! Games shipped as setup programs (Inno Setup, NSIS, InstallShield, MSI).
//!
//! The launcher runs the setup once and waits for it, then finds where it put the game by
//! reading Windows' list of installed programs (the Uninstall registry keys): a key that appeared
//! during setup wins, else one whose name matches the game. From then on Play starts the game's
//! own .exe, and Uninstall runs the game's uninstaller.

use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};

/// One entry in Windows' list of installed programs.
#[derive(Clone, Debug, Default)]
pub struct Program {
    pub key: String,
    pub name: String,
    pub version: String,
    pub location: Option<PathBuf>,
    pub icon: Option<PathBuf>,
    pub uninstall: Option<String>,
}

/// Lowercase letters and digits only, so "Kart Racing" and "KartRacingSetup" compare.
pub fn normalize(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_ascii_lowercase()
}

/// A setup file's name without the words installers add ("setup", "installer", "x64", versions).
pub fn product_stem(file_name: &str) -> String {
    let stem = Path::new(file_name).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let mut n = normalize(&stem);
    for w in ["installer", "install", "setup", "win64", "win32", "windows", "x64", "x86", "amd64"] {
        n = n.replace(w, "");
    }
    n.trim_end_matches(|c: char| c.is_ascii_digit()).to_string()
}

fn names_match(a: &str, b: &str) -> bool {
    let (a, b) = (normalize(a), normalize(b));
    a.len() >= 4 && b.len() >= 4 && (a.contains(&b) || b.contains(&a))
}

fn strip_v(v: &str) -> &str {
    v.trim().trim_start_matches(['v', 'V'])
}

/// True when an .exe is an installer rather than the game: by its name, or by the marker strings
/// the common setup builders embed near the start of the file.
pub fn is_setup_exe(path: &Path) -> bool {
    let name = path.file_name().map(|s| s.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    if !name.ends_with(".exe") {
        return false;
    }
    if name.contains("setup") || name.contains("install") {
        return true;
    }
    let Ok(mut f) = File::open(path) else { return false };
    let mut buf = Vec::with_capacity(8 << 20);
    if f.by_ref().take(8 << 20).read_to_end(&mut buf).is_err() {
        return false;
    }
    const MARKERS: [&[u8]; 4] = [b"Inno Setup", b"Nullsoft Install System", b"InstallShield", b"WixBundle"];
    MARKERS.iter().any(|m| buf.windows(m.len()).any(|w| w == *m))
}

/// Picks the program a setup installed: a key that appeared during setup first, otherwise one
/// whose name matches the game title or the setup file's name. With `want_version`, a matching
/// entry of another version is skipped, so an update still runs its setup.
pub fn pick_program<'a>(
    before: &[String],
    after: &'a [Program],
    title: &str,
    setup_file: &str,
    want_version: Option<&str>,
) -> Option<&'a Program> {
    let stem = product_stem(setup_file);
    let named = |p: &Program| names_match(&p.name, title) || names_match(&p.name, &stem);
    let version_ok = |p: &Program| want_version.map_or(true, |v| p.version.is_empty() || strip_v(&p.version) == strip_v(v));
    let new: Vec<&Program> = after.iter().filter(|p| !before.contains(&p.key)).collect();
    new.iter()
        .find(|p| named(p))
        .or_else(|| if new.len() == 1 { new.first() } else { None })
        .copied()
        .or_else(|| after.iter().find(|p| named(p) && version_ok(p)))
}

/// The game's .exe inside its install folder: the creator's file name if given, else the best
/// match by name, else the largest .exe that isn't an uninstaller, crash reporter or redistributable.
pub fn find_game_exe(dir: &Path, hint: Option<&str>, title: &str, icon: Option<&Path>) -> Option<PathBuf> {
    let mut exes = Vec::new();
    collect_exes(dir, 0, &mut exes);
    if let Some(h) = hint.and_then(|h| Path::new(h).file_name()).map(|s| s.to_string_lossy().to_ascii_lowercase()) {
        if let Some(p) = exes.iter().find(|p| p.file_name().is_some_and(|n| n.to_string_lossy().to_ascii_lowercase() == h)) {
            return Some(p.clone());
        }
    }
    if let Some(icon) = icon.filter(|i| i.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe"))) {
        if exes.iter().any(|p| p == icon) {
            return Some(icon.to_path_buf());
        }
    }
    const SKIP: [&str; 10] = ["unins", "uninst", "setup", "install", "crash", "redist", "vc_", "dxsetup", "helper", "updater"];
    let candidates: Vec<&PathBuf> = exes
        .iter()
        .filter(|p| {
            let n = p.file_name().map(|s| s.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
            !SKIP.iter().any(|s| n.contains(s))
        })
        .collect();
    let size = |p: &PathBuf| std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
    candidates
        .iter()
        .find(|p| p.file_stem().is_some_and(|s| names_match(&s.to_string_lossy(), title)))
        .or_else(|| candidates.iter().max_by_key(|p| size(p)))
        .map(|p| (*p).clone())
}

fn collect_exes(dir: &Path, depth: u8, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            if depth < 2 {
                collect_exes(&p, depth + 1, out);
            }
        } else if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("exe")) {
            out.push(p);
        }
    }
}

/// Where a program lives: InstallLocation, else the folder of its icon or uninstaller.
pub fn program_dir(p: &Program) -> Option<PathBuf> {
    if let Some(l) = p.location.as_ref().filter(|l| l.is_dir()) {
        return Some(l.clone());
    }
    let from_cmd = p.uninstall.as_deref().map(split_command).map(|(prog, _)| PathBuf::from(prog));
    [p.icon.clone(), from_cmd].into_iter().flatten().filter_map(|f| f.parent().map(Path::to_path_buf)).find(|d| d.is_dir())
}

/// Splits `"C:\Path With Spaces\unins000.exe" /SILENT` into the program and its arguments.
pub fn split_command(cmd: &str) -> (String, String) {
    let cmd = cmd.trim();
    if let Some(rest) = cmd.strip_prefix('"') {
        if let Some(end) = rest.find('"') {
            return (rest[..end].to_string(), rest[end + 1..].trim().to_string());
        }
    }
    let lower = cmd.to_ascii_lowercase();
    if let Some(i) = lower.find(".exe") {
        return (cmd[..i + 4].to_string(), cmd[i + 4..].trim().to_string());
    }
    (cmd.to_string(), String::new())
}

// ---------- Windows ----------

#[cfg(windows)]
mod win {
    use super::Program;
    use std::os::windows::process::CommandExt;
    use std::path::PathBuf;
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const ROOTS: [(winreg::HKEY, &str); 3] = [
        (HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"),
        (HKEY_LOCAL_MACHINE, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"),
        (HKEY_LOCAL_MACHINE, r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
    ];

    fn clean_path(s: String) -> Option<PathBuf> {
        // DisplayIcon may be `"C:\x\game.exe",0`.
        let s = s.trim().trim_matches('"');
        let s = s.rsplit_once(',').filter(|(_, idx)| idx.trim().parse::<i32>().is_ok()).map_or(s, |(p, _)| p);
        let s = s.trim().trim_matches('"');
        (!s.is_empty()).then(|| PathBuf::from(s))
    }

    pub fn installed_programs() -> Vec<Program> {
        let mut out = Vec::new();
        for (hive, path) in ROOTS {
            let Ok(root) = RegKey::predef(hive).open_subkey(path) else { continue };
            for name in root.enum_keys().flatten() {
                let Ok(k) = root.open_subkey(&name) else { continue };
                let Ok(display) = k.get_value::<String, _>("DisplayName") else { continue };
                out.push(Program {
                    key: format!("{path}\\{name}"),
                    name: display,
                    version: k.get_value("DisplayVersion").unwrap_or_default(),
                    location: k.get_value::<String, _>("InstallLocation").ok().and_then(clean_path),
                    icon: k.get_value::<String, _>("DisplayIcon").ok().and_then(clean_path),
                    uninstall: k.get_value::<String, _>("UninstallString").ok().filter(|s| !s.trim().is_empty()),
                });
            }
        }
        out
    }

    /// Runs a program through the shell (so a UAC prompt appears when it needs admin) and
    /// optionally waits until it exits.
    pub fn shell_run(program: &str, args: &str, wait: bool) -> std::io::Result<std::process::ExitStatus> {
        let mut c = std::process::Command::new("cmd");
        c.arg("/C").arg("start").arg("\"\"");
        if wait {
            c.arg("/WAIT");
        }
        c.raw_arg(format!("\"{program}\""));
        if !args.is_empty() {
            c.raw_arg(args);
        }
        c.creation_flags(CREATE_NO_WINDOW).status()
    }
}

#[cfg(windows)]
pub use win::{installed_programs, shell_run};

#[cfg(not(windows))]
pub fn installed_programs() -> Vec<Program> {
    Vec::new()
}

#[cfg(not(windows))]
pub fn shell_run(program: &str, args: &str, _wait: bool) -> std::io::Result<std::process::ExitStatus> {
    std::process::Command::new(program).args(args.split_whitespace()).status()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn prog(key: &str, name: &str, version: &str) -> Program {
        Program { key: key.into(), name: name.into(), version: version.into(), ..Default::default() }
    }

    #[test]
    fn stems_and_names() {
        assert_eq!(product_stem("KartRacingSetup.exe"), "kartracing");
        assert_eq!(product_stem("MyGame-Installer-x64-2.exe"), "mygame");
        assert!(names_match("Kart Racing", "kartracing"));
        assert!(!names_match("Kart", "Bowling Night"));
    }

    #[test]
    fn picks_new_key_then_name_then_version() {
        let after = vec![prog("a", "Some Tool", "1"), prog("b", "Kart Racing", "1.0.4")];
        // b appeared during setup
        assert_eq!(pick_program(&["a".into()], &after, "karting sim", "KartRacingSetup.exe", None).unwrap().key, "b");
        // already installed before: matched by the setup file's name, version must match
        let before: Vec<String> = vec!["a".into(), "b".into()];
        assert_eq!(pick_program(&before, &after, "karting sim", "KartRacingSetup.exe", Some("v1.0.4")).unwrap().key, "b");
        assert!(pick_program(&before, &after, "karting sim", "KartRacingSetup.exe", Some("1.0.5")).is_none());
    }

    #[test]
    fn splits_uninstall_commands() {
        assert_eq!(split_command(r#""C:\Program Files\Kart Racing\unins000.exe" /SILENT"#), (r"C:\Program Files\Kart Racing\unins000.exe".into(), "/SILENT".into()));
        assert_eq!(split_command(r"MsiExec.exe /X{ABC}"), ("MsiExec.exe".into(), "/X{ABC}".into()));
    }

    #[test]
    fn finds_the_game_exe() {
        let dir = std::env::temp_dir().join(format!("ol-setup-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for (n, size) in [("unins000.exe", 900), ("UnityCrashHandler64.exe", 2000), ("KartRacing.exe", 600), ("big_other.exe", 1500)] {
            std::fs::write(dir.join(n), vec![0u8; size]).unwrap();
        }
        let exe = find_game_exe(&dir, None, "Kart Racing", None).unwrap();
        assert_eq!(exe.file_name().unwrap(), "KartRacing.exe");
        let hinted = find_game_exe(&dir, Some("big_other.exe"), "Kart Racing", None).unwrap();
        assert_eq!(hinted.file_name().unwrap(), "big_other.exe");
        std::fs::remove_dir_all(&dir).ok();
    }
}
