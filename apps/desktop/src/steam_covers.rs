use base64::{engine::general_purpose::STANDARD, Engine};
use dioxus::prelude::*;
use std::path::Path;

fn cached_cover(install: &Path, id: u32) -> Option<String> {
    let cache = install.join("appcache/librarycache");
    [
        cache.join(id.to_string()).join("library_600x900.jpg"),
        cache.join(format!("{id}_library_600x900.jpg")),
    ]
    .into_iter()
    .find_map(|path| {
        let bytes = crate::scan::read_cover_bytes(&path)?;
        (bytes.starts_with(&[0xff, 0xd8, 0xff]) && bytes.ends_with(&[0xff, 0xd9]))
            .then(|| format!("data:image/jpeg;base64,{}", STANDARD.encode(bytes)))
    })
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
    fn local_cover_is_bounded_and_never_interprets_markup() {
        let temp = tempfile::tempdir().unwrap();
        let cache = temp.path().join("appcache/librarycache/42");
        std::fs::create_dir_all(&cache).unwrap();
        let path = cache.join("library_600x900.jpg");
        std::fs::write(&path, "<svg/>").unwrap();
        assert!(cached_cover(temp.path(), 42).is_none());
        std::fs::write(&path, [0xff, 0xd8, 0xff, 0xff, 0xd9]).unwrap();
        assert!(cached_cover(temp.path(), 42)
            .unwrap()
            .starts_with("data:image/jpeg;base64,"));
        assert!(cached_cover(temp.path(), 43).is_none());
        std::fs::File::create(&path)
            .unwrap()
            .set_len(1024 * 1024)
            .unwrap();
        assert!(cached_cover(temp.path(), 42).is_none());
    }
}
