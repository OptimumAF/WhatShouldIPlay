use std::path::{Component, Path, PathBuf};

use crate::scan::{approved_directory, read_steam_library_list};

const MAX_LIBRARIES: usize = 32;

/// Called only after an explicit Steam scan request.
pub(crate) fn discover() -> Vec<PathBuf> {
    libraries_in(&install_paths())
}

pub(crate) fn install_paths() -> Vec<PathBuf> {
    let mut installs = Vec::new();
    #[cfg(windows)]
    {
        use windows_sys::core::w;
        use windows_sys::Win32::System::Registry::{
            HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_SUBKEY_WOW6432KEY,
        };
        installs.extend(steam_registry_path(HKEY_CURRENT_USER, w!("SteamPath"), 0));
        installs.extend(steam_registry_path(
            HKEY_LOCAL_MACHINE,
            w!("InstallPath"),
            RRF_SUBKEY_WOW6432KEY,
        ));
        for variable in ["ProgramFiles(x86)", "ProgramFiles"] {
            if let Some(base) = std::env::var_os(variable) {
                installs.push(PathBuf::from(base).join("Steam"));
            }
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(data) = dirs::data_dir() {
            installs.push(data.join("Steam"));
        }
        if let Some(home) = dirs::home_dir() {
            installs.push(home.join(".local/share/Steam"));
            installs.push(home.join(".var/app/com.valvesoftware.Steam/.local/share/Steam"));
            installs.push(home.join("snap/steam/common/.local/share/Steam"));
        }
    }
    #[cfg(target_os = "macos")]
    if let Some(home) = dirs::home_dir() {
        installs.push(home.join("Library/Application Support/Steam"));
    }
    installs
        .into_iter()
        .filter(|path| safe_root(path))
        .collect()
}

#[cfg(windows)]
fn steam_registry_path(
    hive: windows_sys::Win32::System::Registry::HKEY,
    name: windows_sys::core::PCWSTR,
    view: u32,
) -> Option<PathBuf> {
    use windows_sys::{
        core::w,
        Win32::System::Registry::{RegGetValueW, RRF_RT_REG_SZ},
    };

    let mut data = [0u16; 4096];
    let mut bytes = std::mem::size_of_val(&data) as u32;
    // The callers supply static, terminated value names. RegGetValueW checks
    // the byte capacity and terminates REG_SZ on success.
    let result = unsafe {
        RegGetValueW(
            hive,
            w!("Software\\Valve\\Steam"),
            name,
            RRF_RT_REG_SZ | view,
            std::ptr::null_mut(),
            data.as_mut_ptr().cast(),
            &mut bytes,
        )
    };
    if result != 0 {
        return None;
    }
    let value = data.get(..bytes as usize / 2)?.strip_suffix(&[0])?;
    Some(PathBuf::from(String::from_utf16(value).ok()?))
}

fn safe_root(path: &Path) -> bool {
    let Some(value) = path.to_str() else {
        return false;
    };
    if !path.is_absolute()
        || value.len() > 4096
        || value.starts_with("//")
        || value.contains(['|', '"'])
        || value.chars().any(char::is_control)
        || path.components().any(|c| c == Component::ParentDir)
    {
        return false;
    }
    #[cfg(windows)]
    {
        use std::path::Prefix;
        use windows_sys::Win32::{
            Storage::FileSystem::GetDriveTypeW,
            System::WindowsProgramming::{DRIVE_FIXED, DRIVE_REMOVABLE},
        };
        let Some(Component::Prefix(prefix)) = path.components().next() else {
            return false;
        };
        let Prefix::Disk(drive) = prefix.kind() else {
            return false;
        };
        if value[2..].contains(':') {
            return false;
        }
        let volume = [u16::from(drive), b':' as u16, b'\\' as u16, 0];
        // Restrict probes to attached local drives before checking any paths.
        matches!(
            unsafe { GetDriveTypeW(volume.as_ptr()) },
            DRIVE_FIXED | DRIVE_REMOVABLE
        )
    }
    #[cfg(not(windows))]
    true
}

fn contains_root(roots: &[PathBuf], path: &Path) -> bool {
    roots.iter().any(|other| {
        #[cfg(windows)]
        {
            // SteamPath may use forward slashes while the VDF uses backslashes.
            // Compare components without following links or resolving a new path.
            let mut parts = path.iter();
            other.iter().all(|part| {
                parts
                    .next()
                    .is_some_and(|next| part.eq_ignore_ascii_case(next))
            }) && parts.next().is_none()
        }
        #[cfg(not(windows))]
        {
            other == path
        }
    })
}

fn libraries_in(installs: &[PathBuf]) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for install in installs.iter().filter(|path| safe_root(path)) {
        let primary = install.join("steamapps");
        if contains_root(&roots, &primary) || !approved_directory(&primary) {
            continue;
        }
        roots.push(primary.clone());
        // Only trusted installation locations can supply a list. An entry in a
        // VDF never causes us to open further lists or enumerate a drive.
        for list in [
            primary.join("libraryfolders.vdf"),
            install.join("config/libraryfolders.vdf"),
        ] {
            let Some(contents) = read_steam_library_list(&list) else {
                continue;
            };
            for library in library_paths(&contents) {
                if roots.len() >= MAX_LIBRARIES {
                    return roots;
                }
                if safe_root(&library) {
                    let apps = library.join("steamapps");
                    if !contains_root(&roots, &apps) && approved_directory(&apps) {
                        roots.push(apps);
                    }
                }
            }
        }
        if roots.len() >= MAX_LIBRARIES {
            break;
        }
    }
    roots
}

// Read Steam's quoted KeyValues subset. Trust paths only at a numeric library
// index (legacy) or directly inside that index (modern). Ignore nested app data.
fn library_paths(text: &str) -> Vec<PathBuf> {
    fn parse(text: &str) -> Option<Vec<PathBuf>> {
        let mut input = Vdf(text.trim_start_matches('\u{feff}').chars().peekable());
        if !input.quoted()?.eq_ignore_ascii_case("libraryfolders") || !input.take('{') {
            return None;
        }
        let mut paths = Vec::new();
        let mut depth = 1;
        let mut library = false;
        while depth > 0 {
            if input.take('}') {
                depth -= 1;
                continue;
            }
            let key = input.quoted()?;
            let index = depth == 1 && !key.is_empty() && key.bytes().all(|c| c.is_ascii_digit());
            if input.take('{') {
                if depth == 1 {
                    library = index;
                }
                depth += 1;
                if depth > 16 {
                    return None;
                }
                continue;
            }
            let value = input.quoted()?;
            if paths.len() < MAX_LIBRARIES
                && (index || (depth == 2 && library && key.eq_ignore_ascii_case("path")))
            {
                paths.push(PathBuf::from(value));
            }
        }
        input.space();
        input.0.next().is_none().then_some(paths)
    }
    parse(text).unwrap_or_default()
}

struct Vdf<'a>(std::iter::Peekable<std::str::Chars<'a>>);

impl Vdf<'_> {
    fn space(&mut self) {
        loop {
            while self.0.next_if(|c| c.is_whitespace()).is_some() {}
            if self.0.peek() != Some(&'/') || self.0.clone().nth(1) != Some('/') {
                break;
            }
            self.0.by_ref().find(|c| *c == '\n');
        }
    }

    fn take(&mut self, expected: char) -> bool {
        self.space();
        self.0.next_if_eq(&expected).is_some()
    }

    fn quoted(&mut self) -> Option<String> {
        if !self.take('"') {
            return None;
        }
        let mut s = String::new();
        loop {
            match self.0.next()? {
                '"' => return Some(s),
                '\\' if matches!(self.0.peek(), Some('\\' | '"')) => s.push(self.0.next()?),
                c if c.is_control() => return None,
                c => s.push(c),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn reads_only_steam_library_fields_in_both_formats() {
        let vdf = r#"
            "LibraryFolders" { // previous client
                "TimeNextStatsReport" "123"
                "1" "D:\\Games"
                "2" {
                    "path" "E:\\Steam Library\\Été"
                    "apps" { "42" "200" "path" "ignored" }
                }
                "metadata" { "path" "ignored" }
            }
        "#;
        assert_eq!(
            library_paths(vdf),
            [
                PathBuf::from(r"D:\Games"),
                PathBuf::from(r"E:\Steam Library\Été")
            ]
        );
        assert_eq!(
            library_paths("\u{feff}\"libraryfolders\" { \"0\" { \"path\" \"/games\" } }"),
            [PathBuf::from("/games")]
        );
    }

    #[test]
    fn discards_broken_lists_and_limits_candidate_probes() {
        for bad in [
            r#""libraryfolders" { "1" "/valid" "#,
            r#""libraryfolders" { "1" "/valid" } junk"#,
            r#""libraryfolders" { "1" { "path" "truncated } }"#,
            r#""other" { "1" "/unrelated" }"#,
            r#""libraryfolders" { "1" "/line
steam|/injected" }"#,
        ] {
            assert!(library_paths(bad).is_empty());
        }
        let repeated = r#""1" "/valid" "#.repeat(MAX_LIBRARIES + 1);
        assert_eq!(
            library_paths(&format!(r#""libraryfolders" {{ {repeated} }}"#)).len(),
            MAX_LIBRARIES
        );
    }

    #[test]
    fn rejects_nonlocal_paths_traversal_and_scan_text_injection() {
        for value in [
            "relative",
            "//host/share",
            "/escape/../path",
            "/bad|name",
            "/bad\nname",
        ] {
            assert!(!safe_root(Path::new(value)));
        }
        #[cfg(windows)]
        for value in [
            r"\\host\share",
            r"\\?\C:\Steam",
            r"C:\Steam\..\Other",
            r"C:\Steam:stream",
            r"C:relative",
        ] {
            assert!(!safe_root(Path::new(value)));
        }
    }

    #[cfg(windows)]
    #[test]
    fn registry_and_vdf_separators_identify_one_library() {
        let roots = [PathBuf::from(r"c:/program files (x86)/steam\steamapps")];
        assert!(contains_root(
            &roots,
            Path::new(r"C:\Program Files (x86)\Steam\SteamApps")
        ));
        for other in [
            r"C:\Program Files (x86)\Steam",
            r"C:\Program Files (x86)\Steam\steamapps\common",
            r"D:\Program Files (x86)\Steam\steamapps",
        ] {
            assert!(!contains_root(&roots, Path::new(other)));
        }
    }

    #[test]
    fn suggests_existing_libraries_once_and_never_follows_a_second_list() {
        let temp = tempfile::tempdir().unwrap();
        #[cfg(windows)]
        let root = temp.path().to_path_buf();
        #[cfg(not(windows))]
        let root = fs::canonicalize(temp.path()).unwrap();
        let steam = root.join("Steam");
        let primary = steam.join("steamapps");
        let secondary = root.join("Other Library");
        let extra = secondary.join("steamapps");
        let unrelated = root.join("Unrelated");
        for dir in [&primary, &extra, &unrelated.join("steamapps")] {
            fs::create_dir_all(dir).unwrap();
        }
        let list = primary.join("libraryfolders.vdf");
        let vdf = |path: &Path| {
            format!(
                r#""libraryfolders" {{ "1" {{ "path" "{}" }} }}"#,
                path.to_string_lossy().replace('\\', "\\\\")
            )
        };
        #[cfg(windows)]
        assert!(contains_root(
            std::slice::from_ref(&primary),
            &steam.join("SteamApps")
        ));
        fs::write(extra.join("libraryfolders.vdf"), vdf(&unrelated)).unwrap();
        fs::write(&list, vdf(&secondary)).unwrap();
        assert_eq!(
            libraries_in(&[steam.clone(), steam.clone()]),
            [primary.clone(), extra]
        );
        for invalid in [
            vdf(&root.join("Missing")),
            vdf(&root.join("Steam/../Unrelated")),
            "x".repeat(512 * 1024 + 1),
        ] {
            fs::write(&list, invalid).unwrap();
            assert_eq!(
                libraries_in(std::slice::from_ref(&steam)),
                std::slice::from_ref(&primary)
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn skips_linked_install_and_config() {
        use std::os::unix::fs::symlink;
        let temp = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(temp.path()).unwrap();
        let install = root.join("Steam");
        let primary = install.join("steamapps");
        fs::create_dir_all(&primary).unwrap();
        symlink(&install, root.join("alias")).unwrap();
        assert!(libraries_in(&[root.join("alias")]).is_empty());
        fs::write(
            root.join("redirect"),
            format!(r#""libraryfolders" {{ "1" "{}" }}"#, root.display()),
        )
        .unwrap();
        fs::create_dir(root.join("steamapps")).unwrap();
        symlink(root.join("redirect"), primary.join("libraryfolders.vdf")).unwrap();
        assert_eq!(libraries_in(&[install]), [primary]);
    }
}
