use base64::{engine::general_purpose::STANDARD, Engine};
use dioxus::prelude::*;
use std::path::Path;

fn jpeg(path: &Path) -> Option<String> {
    let bytes = crate::scan::read_cover_bytes(path)?;
    (bytes.starts_with(&[0xff, 0xd8, 0xff]) && bytes.ends_with(&[0xff, 0xd9]))
        .then(|| format!("data:image/jpeg;base64,{}", STANDARD.encode(bytes)))
}

fn portrait(dir: &Path) -> Option<String> {
    ["library_600x900.jpg", "library_capsule.jpg"]
        .iter()
        .find_map(|name| jpeg(&dir.join(name)))
}

fn cached_cover(install: &Path, id: u32) -> Option<String> {
    let cache = install.join("appcache/librarycache");
    let app = cache.join(id.to_string());
    if let Some(image) =
        portrait(&app).or_else(|| jpeg(&cache.join(format!("{id}_library_600x900.jpg"))))
    {
        return Some(image);
    }
    // Steam also keeps each portrait in its own content-hash directory.
    // Inspect only direct children of the requested App ID, never a cache-wide walk.
    if !crate::scan::approved_directory(&app) {
        return None;
    }
    let mut versions: Vec<_> = std::fs::read_dir(&app)
        .ok()?
        .take(64)
        .flatten()
        .filter(|entry| {
            let name = entry.file_name();
            let bytes = name.as_encoded_bytes();
            bytes.len() == 40
                && bytes.iter().all(u8::is_ascii_hexdigit)
                && entry.file_type().is_ok_and(|kind| kind.is_dir())
        })
        .map(|entry| entry.path())
        .collect();
    versions.sort();
    versions.iter().take(16).find_map(|dir| portrait(dir))
}

pub(crate) fn preview(stable_id: Option<&str>, name: &str) -> Element {
    let Some(id) = stable_id
        .and_then(|value| value.strip_prefix("steam:"))
        .and_then(|value| value.parse::<u32>().ok())
        .filter(|id| *id > 0)
    else {
        return rsx! {};
    };
    let initial = name.chars().next().unwrap_or('?');
    rsx! { LocalCover { key: "{id}", id, initial } }
}

#[component]
fn LocalCover(id: u32, initial: char) -> Element {
    let mut image = use_signal(|| None::<String>);
    use_future(move || async move {
        let cover = tokio::task::spawn_blocking(move || {
            crate::steam_libraries::install_paths()
                .iter()
                .find_map(|install| cached_cover(install, id))
        })
        .await
        .ok()
        .flatten();
        image.set(cover);
    });
    rsx! {
        span { class:"scan-cover", "aria-hidden":"true",
            if let Some(src) = image() {
                img { src, alt: "", onerror: move |_| image.set(None) }
            } else {
                "{initial}"
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn versioned_portraits_are_scoped_to_one_app_and_one_hash_level() {
        let fixture = tempfile::tempdir().unwrap();
        let temp = fixture.path().canonicalize().unwrap();
        let app = temp.join("appcache/librarycache/17");
        let bytes = [0xff, 0xd8, 0xff, 1, 0xff, 0xd9];
        let version = app.join("ab".repeat(20));
        for dir in [app.join("z".repeat(40)), version.join("aa".repeat(20))] {
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("library_capsule.jpg"), bytes).unwrap();
        }
        assert!(cached_cover(&temp, 17).is_none());
        std::fs::write(version.join("library_capsule.jpg"), bytes).unwrap();
        let image = cached_cover(&temp, 17).unwrap();
        assert!(image.ends_with(&STANDARD.encode(bytes)));
        assert!(cached_cover(&temp, 18).is_none());
        std::fs::rename(
            version.join("library_capsule.jpg"),
            version.join("library_600x900.jpg"),
        )
        .unwrap();
        assert_eq!(cached_cover(&temp, 17), Some(image));
    }

    #[cfg(unix)]
    #[test]
    fn linked_version_is_not_an_art_source() {
        let fixture = tempfile::tempdir().unwrap();
        let root = fixture.path().canonicalize().unwrap();
        let app = root.join("appcache/librarycache/17");
        std::fs::create_dir_all(&app).unwrap();
        std::fs::write(
            root.join("library_capsule.jpg"),
            [0xff, 0xd8, 0xff, 0xff, 0xd9],
        )
        .unwrap();
        std::os::unix::fs::symlink(&root, app.join("f".repeat(40))).unwrap();
        assert!(cached_cover(&root, 17).is_none());
    }

    #[test]
    fn local_cover_is_bounded_and_never_interprets_markup() {
        let fixture = tempfile::tempdir().unwrap();
        let temp = fixture.path().canonicalize().unwrap();
        let cache = temp.join("appcache/librarycache/42");
        std::fs::create_dir_all(&cache).unwrap();
        let path = cache.join("library_600x900.jpg");
        std::fs::write(&path, "<svg/>").unwrap();
        assert!(cached_cover(&temp, 42).is_none());
        std::fs::write(&path, [0xff, 0xd8, 0xff, 0xff, 0xd9]).unwrap();
        assert!(cached_cover(&temp, 42)
            .unwrap()
            .starts_with("data:image/jpeg;base64,"));
        assert!(cached_cover(&temp, 43).is_none());
        std::fs::File::create(&path)
            .unwrap()
            .set_len(1024 * 1024)
            .unwrap();
        assert!(cached_cover(&temp, 42).is_none());
    }
}
