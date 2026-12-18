use crate::{data::fetch_steam_owned_games, normalize_name, tr, GameItem, GameMetadata, UiLang};
use dioxus::prelude::*;
use serde_json::Value;
use std::{collections::BTreeMap, io::Read};

pub(crate) const MAX_STEAM_BYTES: usize = 10 * 1024 * 1024;
type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug)]
pub(crate) struct SteamPreview {
    pub(crate) games: Vec<GameItem>,
    duplicates: usize,
}

fn make_game(app_id: u64, name: &str, score: Option<u64>) -> Result<GameItem> {
    let name = normalize_name(name);
    if app_id == 0
        || app_id > u64::from(u32::MAX)
        || name.is_empty()
        || name.chars().count() > 500
        || name.starts_with('/')
        || name.starts_with("\\\\")
        || name.contains(":\\")
        || name.contains(":/")
    {
        return Err("Invalid game ID or title.".into());
    }
    Ok(GameItem {
        app_id: Some(app_id),
        name,
        rank: None,
        score,
        metadata: GameMetadata {
            provider_id: Some(app_id.to_string()),
            url: Some(format!("https://store.steampowered.com/app/{app_id}/")),
            ..Default::default()
        },
    })
}
fn deduplicate(items: Vec<GameItem>) -> SteamPreview {
    let count = items.len();
    let mut by_id = BTreeMap::<u64, GameItem>::new();
    for game in items {
        let id = game.app_id.expect("validated Steam ID");
        if !by_id.contains_key(&id) || by_id[&id].score < game.score {
            by_id.insert(id, game);
        }
    }
    SteamPreview {
        duplicates: count - by_id.len(),
        games: by_id.into_values().collect(),
    }
}
fn parse_row(row: &Value, id_key: &str, score_key: &str) -> Result<GameItem> {
    let id = row
        .get(id_key)
        .and_then(Value::as_u64)
        .ok_or("Steam App ID missing or invalid.")?;
    let name = row
        .get("name")
        .and_then(Value::as_str)
        .ok_or("Game names unavailable. Export owned games with include_appinfo=1.")?;
    let score = match row.get(score_key) {
        Some(value) => Some(value.as_u64().ok_or("Invalid Steam playtime.")?),
        None => None,
    };
    make_game(id, name, score)
}
pub(crate) fn parse_steam_file(text: &str) -> Result<SteamPreview> {
    if text.len() > MAX_STEAM_BYTES {
        return Err("Steam import exceeds 10 MiB.".into());
    }
    let text = text.trim_start_matches('\u{feff}').trim();
    if !text.starts_with('{') {
        let mut reader = csv::ReaderBuilder::new()
            .trim(csv::Trim::All)
            .from_reader(text.as_bytes());
        let headers = reader.headers().map_err(|_| "Invalid Steam CSV.")?;
        let id = headers
            .iter()
            .position(|value| matches!(value.to_ascii_lowercase().as_str(), "appid" | "app_id"))
            .ok_or("CSV requires appid and name columns.")?;
        let name = headers
            .iter()
            .position(|value| value.eq_ignore_ascii_case("name"))
            .ok_or("CSV requires appid and name columns.")?;
        let playtime = headers.iter().position(|value| {
            matches!(
                value.to_ascii_lowercase().as_str(),
                "playtime_forever" | "playtimeminutes" | "playtime_minutes"
            )
        });
        let mut items = Vec::new();
        for row in reader.records() {
            let row = row.map_err(|_| "Invalid Steam CSV row.")?;
            let app_id = row
                .get(id)
                .and_then(|raw| raw.parse::<u64>().ok())
                .ok_or("Invalid Steam App ID.")?;
            let score = playtime
                .and_then(|index| row.get(index))
                .filter(|value| !value.is_empty())
                .map(|value| value.parse::<u64>())
                .transpose()
                .map_err(|_| "Invalid Steam playtime.")?;
            items.push(make_game(
                app_id,
                row.get(name).ok_or("Missing name.")?,
                score,
            )?);
        }
        return Ok(deduplicate(items));
    }
    let raw: Value = serde_json::from_str(text).map_err(|_| "Invalid Steam JSON.")?;
    if let Some(version) = raw.get("version") {
        if !matches!(version.as_u64(), Some(1 | 2)) {
            return Err("Unsupported portable Steam backup version.".into());
        }
        let rows = raw
            .get("steamImport")
            .and_then(|value| value.get("steamImportGames"))
            .and_then(Value::as_array)
            .ok_or("Portable backup has no Steam game list.")?;
        let items = rows
            .iter()
            .map(|row| parse_row(row, "appId", "score"))
            .collect::<Result<Vec<_>>>()?;
        return Ok(deduplicate(items));
    }
    let response = raw
        .get("response")
        .and_then(Value::as_object)
        .ok_or("GetOwnedGames response missing.")?;
    let Some(rows) = response.get("games").and_then(Value::as_array) else {
        if response.get("game_count").and_then(Value::as_u64) == Some(0) {
            return Ok(deduplicate(Vec::new()));
        }
        return Err("Library is private, hidden, or missing games.".into());
    };
    if let Some(count) = response.get("game_count") {
        if count.as_u64() != Some(rows.len() as u64) {
            return Err("Game count does not match the Steam rows.".into());
        }
    }
    let items = rows
        .iter()
        .map(|row| parse_row(row, "appid", "playtime_forever"))
        .collect::<Result<Vec<_>>>()?;
    Ok(deduplicate(items))
}

fn localized_status(lang: UiLang, status: &str) -> String {
    if matches!(lang, UiLang::En) || status.is_empty() {
        return status.to_string();
    }
    match status {
        "CSV requires appid and name columns." => "El CSV requiere las columnas appid y name.",
        "Cannot read Steam file." => "No se pudo leer el archivo de Steam.",
        "Check API key and SteamID64." => "Comprueba la clave API y el SteamID64.",
        "Could not start the Steam request." => "No se pudo iniciar la solicitud a Steam.",
        "File ready to preview." => "Archivo listo para revisar.",
        "Game count does not match the Steam rows." => {
            "La cantidad de juegos difiere de los registros de Steam."
        }
        "Game names unavailable. Export owned games with include_appinfo=1." => {
            "Nombres de juegos no disponibles. Exporta con include_appinfo=1."
        }
        "GetOwnedGames response missing." => "Falta la respuesta de GetOwnedGames.",
        "Invalid Steam App ID." => "ID de aplicación de Steam inválido.",
        "Invalid Steam CSV row." => "Fila del CSV de Steam inválida.",
        "Invalid Steam CSV." => "CSV de Steam inválido.",
        "Invalid Steam JSON." => "JSON de Steam inválido.",
        "Invalid Steam playtime." => "Tiempo de juego de Steam inválido.",
        "Invalid game ID or title." => "ID o título del juego inválido.",
        "Library is private, hidden, or missing games." => {
            "La biblioteca es privada, está oculta o faltan juegos."
        }
        "Missing name." => "Falta el nombre.",
        "Portable backup has no Steam game list." => {
            "La copia portátil carece de lista de juegos de Steam."
        }
        "Previous Steam library restored." => "Biblioteca Steam anterior restaurada.",
        "Requesting Steam library…" => "Solicitando biblioteca de Steam…",
        "Review the proposed changes." => "Revisa los cambios propuestos.",
        "Steam App ID missing or invalid." => "Falta el ID de aplicación de Steam o es inválido.",
        "Steam authentication or library access failed." => {
            "Falló la autenticación o el acceso a la biblioteca."
        }
        "Steam file must be UTF-8." => "El archivo de Steam debe estar en UTF-8.",
        "Steam import cleared." => "Importación eliminada.",
        "Steam import exceeds 10 MiB." => "La importación de Steam supera 10 MiB.",
        "Steam import merged." => "Importación combinada.",
        "Steam import replaced." => "Importación reemplazada.",
        "Steam network request failed or timed out." => {
            "Falló la solicitud a Steam o se agotó el tiempo de espera."
        }
        "Steam rate limited the request; retry later." => {
            "Steam limitó la solicitud; vuelve a intentar más tarde."
        }
        "Steam response exceeds 10 MiB." => "La respuesta de Steam supera 10 MiB.",
        "Steam response interrupted." => "Se interrumpió la respuesta de Steam.",
        "Steam returned an unsuccessful response." => "Steam devolvió una respuesta de error.",
        "Steam returned invalid UTF-8." => "Steam devolvió UTF-8 inválido.",
        "Unsupported portable Steam backup version." => {
            "Versión de copia portátil de Steam no compatible."
        }
        _ => "No se pudo completar la importación de Steam.",
    }
    .into()
}

#[derive(Clone, Copy)]
pub(crate) struct SteamImportControls {
    text: Signal<String>,
    preview: Signal<Option<SteamPreview>>,
    undo: Signal<Option<Vec<GameItem>>>,
    busy: Signal<bool>,
}
pub(crate) fn use_steam_import_controls() -> SteamImportControls {
    SteamImportControls {
        text: use_signal(String::new),
        preview: use_signal(|| None),
        undo: use_signal(|| None),
        busy: use_signal(|| false),
    }
}
pub(crate) fn render_import(
    lang: UiLang,
    mut controls: SteamImportControls,
    mut games: Signal<Vec<GameItem>>,
    mut key: Signal<String>,
    mut steam_id: Signal<String>,
    mut status: Signal<String>,
) -> Element {
    let preview = (controls.preview)();
    let current = games();
    let busy = (controls.busy)();
    let text = (controls.text)();
    rsx! {
        section {class:"panel",
            h2 { {tr(lang,"Steam library import","Importar biblioteca de Steam")} }
            p {class:"muted", {tr(lang,"Review Steam GetOwnedGames JSON, a portable Steam list, or CSV with appid and name. Import establishes a library observation, not installation. Account credentials stay in memory.","Revisa JSON GetOwnedGames, una copia portátil de Steam o CSV con appid y name. Importar refleja la biblioteca, no la instalación. Las credenciales permanecen en memoria.")} }
            textarea {rows:"4","aria-label":tr(lang,"Steam JSON or CSV","JSON o CSV de Steam"),value:"{text}",disabled:busy,oninput:move |event|{controls.text.set(event.value());controls.preview.set(None);}}
            div {class:"button-row",
                button {class:"ghost",disabled:busy,onclick:move |_|{
                    if let Some(path)=rfd::FileDialog::new().add_filter(tr(lang,"Steam JSON or CSV","JSON o CSV de Steam"),&["json","csv"]).pick_file(){
                        let result=(||->Result<String>{
                            let mut bytes=Vec::new();
                            std::fs::File::open(path).map_err(|_|"Cannot read Steam file.")?.take((MAX_STEAM_BYTES+1) as u64).read_to_end(&mut bytes).map_err(|_|"Cannot read Steam file.")?;
                            if bytes.len()>MAX_STEAM_BYTES{return Err("Steam import exceeds 10 MiB.".into());}
                            String::from_utf8(bytes).map_err(|_|"Steam file must be UTF-8.".into())
                        })();
                        match result{Ok(value)=>{controls.text.set(value);controls.preview.set(None);status.set("File ready to preview.".into());},Err(error)=>status.set(error)}
                    }
                },{tr(lang,"Open Steam file","Abrir archivo de Steam")}}
                button {class:"ghost",disabled:busy,onclick:move |_|{
                    match parse_steam_file(&(controls.text)()){Ok(value)=>{controls.preview.set(Some(value));status.set("Review the proposed changes.".into());},Err(error)=>{controls.preview.set(None);status.set(error);}}
                },{tr(lang,"Preview Steam file","Revisar archivo de Steam")}}
            }
            details {summary { {tr(lang,"Import directly with Steam Web API","Importar con Steam Web API")} }
                p {class:"muted",{tr(lang,"Enter your 32-character API key and numeric SteamID64. The library must be publicly accessible.","Introduce tu clave API de 32 caracteres y SteamID64 numérico. La biblioteca debe ser pública.")}}
                div {class:"input-grid",
                    label {span {{tr(lang,"Steam Web API key","Clave de Steam Web API")}} input {r#type:"password",value:"{key}",autocomplete:"off",oninput:move |event|key.set(event.value())}}
                    label {span {"SteamID64"} input {value:"{steam_id}",autocomplete:"off",oninput:move |event|steam_id.set(event.value())}}
                }
                div {class:"button-row",
                    button {disabled:busy,onclick:move |_|{
                        let api_key=key().trim().to_string();let id=steam_id().trim().to_string();
                        if api_key.len()!=32 || !api_key.bytes().all(|byte|byte.is_ascii_hexdigit()) || id.len()!=17 || id.parse::<u64>().is_err(){
                            status.set("Check API key and SteamID64.".into());return;
                        }
                        controls.busy.set(true);controls.preview.set(None);
                        status.set("Requesting Steam library…".into());
                        spawn(async move{
                            match fetch_steam_owned_games(&api_key,&id).await{
                                Ok(value)=>{controls.preview.set(Some(value));status.set("Review the proposed changes.".into());}
                                Err(error)=>status.set(error.to_string())
                            }
                            controls.busy.set(false);
                        });
                    },{tr(lang,"Fetch Steam preview","Obtener vista previa de Steam")}}
                    button {class:"ghost",onclick:move |_|{key.set(String::new());steam_id.set(String::new());},{tr(lang,"Clear credentials","Borrar credenciales")}}
                }
            }
            if let Some(preview)=preview {
                {
                    let old:std::collections::HashSet<_>=current.iter().filter_map(|game|game.app_id).collect();
                    let incoming:std::collections::HashSet<_>=preview.games.iter().filter_map(|game|game.app_id).collect();
                    let additions=incoming.difference(&old).count();let matches=incoming.intersection(&old).count();let removals=old.difference(&incoming).count();
                    let merge_preview=preview.clone();
                    rsx!{
                        p { {format!("{} {} · {} {} · {} {} · {} {}",additions,tr(lang,"new","nuevos"),matches,tr(lang,"matched","coincidentes"),removals,tr(lang,"removed on replacement","eliminados al reemplazar"),preview.duplicates,tr(lang,"duplicate rows","filas duplicadas"))} }
                        if preview.games.is_empty(){p {role:"alert",{tr(lang,"The import explicitly reports an empty library. Replacement will clear imported games.","Esta importación indica una biblioteca vacía. Reemplazar eliminará los juegos importados.")}}}
                        ul {class:"history-list",for game in preview.games.iter().take(12){li {"{game.name} · {game.app_id.unwrap_or_default()}"}}}
                        div {class:"button-row",
                            button {onclick:move |_|{
                                let previous=games();let mut merged:BTreeMap<_,_>=previous.iter().filter_map(|game|game.app_id.map(|id|(id,game.clone()))).collect();
                                for item in &merge_preview.games{if let Some(id)=item.app_id{merged.insert(id,item.clone());}}
                                controls.undo.set(Some(previous));games.set(merged.into_values().collect());controls.preview.set(None);status.set("Steam import merged.".into());
                            },{tr(lang,"Merge Steam games","Combinar juegos Steam")}}
                            button {class:"ghost",onclick:move |_|{
                                controls.undo.set(Some(games()));games.set(preview.games.clone());controls.preview.set(None);status.set("Steam import replaced.".into());
                            },{tr(lang,"Replace imported games","Reemplazar juegos importados")}}
                            button {class:"ghost",onclick:move |_|controls.preview.set(None),{tr(lang,"Cancel preview","Cancelar vista previa")}}
                        }
                    }
                }
            }
            div {class:"button-row",
                button {class:"ghost",disabled:busy||current.is_empty(),onclick:move |_|{controls.undo.set(Some(games()));games.set(Vec::new());controls.preview.set(None);status.set("Steam import cleared.".into());},{tr(lang,"Clear Steam import","Borrar importación de Steam")}}
                if (controls.undo)().is_some(){button {class:"ghost",disabled:busy,onclick:move |_|{if let Some(previous)=(controls.undo)(){games.set(previous);controls.undo.set(None);status.set("Previous Steam library restored.".into());}},{tr(lang,"Undo Steam change","Deshacer cambio de Steam")}}}
            }
            p {role:"status","{localized_status(lang, &status())}"}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn steam_preview_keeps_distinct_ids_and_rejects_hidden_or_malformed() {
        let parsed=parse_steam_file(r#"{"response":{"game_count":3,"games":[{"appid":101,"name":"Echo"},{"appid":102,"name":"Echo"},{"appid":101,"name":"Echo 1","playtime_forever":10}]}}"#).unwrap();
        assert_eq!(parsed.games.len(), 2);
        assert_eq!(parsed.duplicates, 1);
        assert_eq!(parsed.games[0].name, "Echo 1");
        assert!(parse_steam_file(r#"{"response":{}}"#).is_err());
        assert!(
            parse_steam_file(r#"{"response":{"game_count":1,"games":[{"appid":101}]}}"#).is_err()
        );
        assert!(parse_steam_file(r#"{"response":{"game_count":0}}"#)
            .unwrap()
            .games
            .is_empty());
        assert_eq!(
            parse_steam_file("appid,name\n101,\"Echo, Harbor\"\n")
                .unwrap()
                .games[0]
                .name,
            "Echo, Harbor"
        );
    }
}
