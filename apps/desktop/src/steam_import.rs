use crate::{
    data::fetch_steam_owned_games, normalize_name, tr, GameItem, GameMetadata, SteamImportRecord,
    UiLang,
};
use dioxus::{core::Task, prelude::*};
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
    let name = name.trim();
    if app_id == 0
        || app_id > u64::from(u32::MAX)
        || !crate::portable::valid_name(name)
        || name.chars().count() > 500
    {
        return Err("Invalid game ID or title.".into());
    }
    // Imported minutes must round-trip through a JavaScript number in a web backup.
    if score.is_some_and(|minutes| minutes > (1_u64 << 53) - 1) {
        return Err("Invalid Steam playtime.".into());
    }
    Ok(GameItem {
        app_id: Some(app_id),
        name: normalize_name(name),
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

fn decimal(value: &str) -> Option<u64> {
    if !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    value.parse().ok()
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
                .and_then(decimal)
                .ok_or("Invalid Steam App ID.")?;
            let score = playtime
                .and_then(|index| row.get(index))
                .filter(|value| !value.is_empty())
                .map(|value| decimal(value).ok_or("Invalid Steam playtime."))
                .transpose()?;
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
        // A local manifest carries no account observation. The full backup
        // reader can restore that distinction. A partial Steam import cannot.
        if rows.iter().any(|row| {
            row.get("manifestOnly")
                .is_some_and(|flag| flag.as_bool() != Some(false))
        }) {
            return Err("Use full backup restore to keep locally scanned games separate.".into());
        }
        let items = rows
            .iter()
            .map(|row| parse_row(row, "appId", "score"))
            .collect::<Result<Vec<_>>>()?;
        return Ok(deduplicate(items));
    }
    parse_owned_response(&raw, false)
}

pub(crate) fn parse_steam_api_response(text: &str) -> Result<SteamPreview> {
    if text.len() > MAX_STEAM_BYTES {
        return Err("Steam import exceeds 10 MiB.".into());
    }
    let raw: Value = serde_json::from_str(text).map_err(|_| "Invalid Steam JSON.")?;
    parse_owned_response(&raw, true)
}

fn parse_owned_response(raw: &Value, require_count: bool) -> Result<SteamPreview> {
    let response = raw
        .get("response")
        .and_then(Value::as_object)
        .ok_or("GetOwnedGames response missing.")?;
    let count = response
        .get("game_count")
        .map(|value| value.as_u64().ok_or("Steam game count is invalid."))
        .transpose()?;
    let rows = match response.get("games") {
        Some(Value::Array(rows)) => rows,
        None if count == Some(0) => return Ok(deduplicate(Vec::new())),
        None => return Err("Library is private, hidden, or missing games.".into()),
        Some(_) => return Err("Steam games list is malformed.".into()),
    };
    if require_count && count.is_none() {
        return Err("Steam response omitted the game count.".into());
    }
    if count.is_some_and(|count| count != rows.len() as u64) {
        return Err("Game count does not match the Steam rows.".into());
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
        "Steam game count is invalid." => "La cantidad de juegos de Steam es inválida.",
        "Steam games list is malformed." => "La lista de juegos de Steam está mal formada.",
        "Steam response omitted the game count." => "La respuesta de Steam no incluye la cantidad de juegos.",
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
        "Steam authentication failed. Check the API key." => "Falló la autenticación de Steam. Comprueba la clave API.",
        "Steam denied library access. Check profile visibility and permissions." => "Steam denegó el acceso a la biblioteca. Comprueba la visibilidad y los permisos del perfil.",
        "Steam service unavailable; retry later." => "El servicio de Steam no está disponible. Vuelve a intentar más tarde.",
        "Steam request timed out. Retry when the service is available." => "Se agotó el tiempo de espera de Steam. Vuelve a intentar cuando el servicio esté disponible.",
        "Steam network request failed. Check your connection." => "Falló la solicitud de red a Steam. Comprueba tu conexión.",
        "Steam request canceled. The imported library is unchanged." => "Solicitud de Steam cancelada. Se conservó la biblioteca importada.",
        "Credentials changed. The Steam request was canceled." => "Las credenciales cambiaron. Se canceló la solicitud de Steam.",
        "Credentials changed. Fetch a new Steam preview." => "Las credenciales cambiaron. Obtén una nueva vista previa de Steam.",
        "Credentials cleared." => "Credenciales borradas.",
        "Steam response contained credential text." => "La respuesta de Steam contenía texto de las credenciales.",
        "Steam library changed. Preview again before applying." => "La biblioteca de Steam cambió. Revisa de nuevo antes de aplicar.",
        "Steam library changed after import. The previous library was not restored." => "La biblioteca de Steam cambió después de importar. No se restauró la biblioteca previa.",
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
        "Use full backup restore to keep locally scanned games separate." => "Usa la restauración completa para conservar los juegos escaneados por separado.",
        "Unsupported portable Steam backup version." => {
            "Versión de copia portátil de Steam no compatible."
        }
        _ => "No se pudo completar la importación de Steam.",
    }
    .into()
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct RequestGeneration {
    next: u64,
    active: Option<u64>,
}

impl RequestGeneration {
    pub(crate) fn begin(&mut self) -> Option<u64> {
        if self.active.is_some() {
            return None;
        }
        self.next = self.next.wrapping_add(1);
        self.active = Some(self.next);
        self.active
    }

    pub(crate) fn complete(&mut self, ticket: u64) -> bool {
        if self.active != Some(ticket) {
            return false;
        }
        self.active = None;
        true
    }

    pub(crate) fn cancel(&mut self) -> bool {
        self.active.take().is_some()
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum PreviewOrigin {
    File,
    Api,
}

fn observations(games: &[GameItem]) -> Vec<SteamImportRecord> {
    let mut records: Vec<_> = games
        .iter()
        .filter_map(SteamImportRecord::from_game)
        .collect();
    records.sort_by_key(|record| record.app_id);
    records
}

#[derive(Clone)]
struct ImportPlan {
    proposal: SteamPreview,
    baseline: Vec<SteamImportRecord>,
    origin: PreviewOrigin,
}

impl ImportPlan {
    fn matches(&self, games: &[GameItem]) -> bool {
        self.baseline == observations(games)
    }
}

#[derive(Clone)]
struct ImportUndo {
    previous: Vec<GameItem>,
    expected: Vec<SteamImportRecord>,
}

impl ImportUndo {
    fn matches(&self, games: &[GameItem]) -> bool {
        self.expected == observations(games)
    }
}

#[derive(Clone, Copy)]
pub(crate) struct SteamImportControls {
    text: Signal<String>,
    preview: Signal<Option<ImportPlan>>,
    undo: Signal<Option<ImportUndo>>,
    request: Signal<RequestGeneration>,
    task: Signal<Option<Task>>,
}

impl SteamImportControls {
    fn cancel_request(mut self) -> bool {
        if !self.request.write().cancel() {
            return false;
        }
        let task = self.task.write().take();
        if let Some(task) = task {
            task.cancel();
        }
        true
    }

    fn credentials_changed(mut self, mut status: Signal<String>) {
        let canceled = self.cancel_request();
        let api_preview = (self.preview)().is_some_and(|plan| plan.origin == PreviewOrigin::Api);
        if api_preview {
            self.preview.set(None);
        }
        if canceled {
            status.set("Credentials changed. The Steam request was canceled.".into());
        } else if api_preview {
            status.set("Credentials changed. Fetch a new Steam preview.".into());
        }
    }
}

fn reviewed_games(
    previous: &[GameItem],
    mut incoming: Vec<GameItem>,
    replace: bool,
) -> Vec<GameItem> {
    let mut unmatched: BTreeMap<_, _> = previous
        .iter()
        .filter_map(|game| game.app_id.map(|id| (id, game)))
        .collect();
    for game in &mut incoming {
        if let Some(prior) = game.app_id.and_then(|id| unmatched.remove(&id)) {
            game.score = game.score.or(prior.score);
            game.rank = game.rank.or(prior.rank);
        }
    }
    if !replace {
        incoming.extend(unmatched.into_values().cloned());
        incoming.sort_by_key(|game| game.app_id);
    }
    incoming
}

fn apply_review(
    mut controls: SteamImportControls,
    mut games: Signal<Vec<GameItem>>,
    mut status: Signal<String>,
    replace: bool,
) {
    let Some(plan) = (controls.preview)() else {
        return;
    };
    let previous = games();
    if !plan.matches(&previous) {
        controls.preview.set(None);
        status.set("Steam library changed. Preview again before applying.".into());
        return;
    }
    let next = reviewed_games(&previous, plan.proposal.games, replace);
    let expected = observations(&next);
    if observations(&previous) != expected {
        controls.undo.set(Some(ImportUndo { previous, expected }));
        games.set(next);
    }
    controls.preview.set(None);
    status.set(
        if replace {
            "Steam import replaced."
        } else {
            "Steam import merged."
        }
        .into(),
    );
}

fn request_preview(
    mut controls: SteamImportControls,
    games: Signal<Vec<GameItem>>,
    api_key: String,
    id: String,
    mut status: Signal<String>,
) {
    if api_key.len() != 32
        || !api_key.bytes().all(|byte| byte.is_ascii_hexdigit())
        || id.len() != 17
        || !id.bytes().all(|byte| byte.is_ascii_digit())
        || !id.parse::<u64>().is_ok_and(|value| value > 0)
    {
        status.set("Check API key and SteamID64.".into());
        return;
    }
    let Some(ticket) = controls.request.write().begin() else {
        return;
    };
    let baseline = observations(&games());
    controls.preview.set(None);
    status.set("Requesting Steam library…".into());
    let task = spawn(async move {
        let result = fetch_steam_owned_games(&api_key, &id).await;
        // Dropping the task cancels the HTTP future. If a reply raced a cancel
        // or a subsequent request, its obsolete ticket still cannot publish.
        if !controls.request.write().complete(ticket) {
            return;
        }
        controls.task.set(None);
        match result {
            Ok(value) if baseline == observations(&games()) => {
                controls.preview.set(Some(ImportPlan {
                    proposal: value,
                    baseline,
                    origin: PreviewOrigin::Api,
                }));
                status.set("Review the proposed changes.".into());
            }
            Ok(_) => status.set("Steam library changed. Preview again before applying.".into()),
            Err(error) => status.set(error.to_string()),
        }
    });
    if controls.request.peek().active == Some(ticket) {
        controls.task.set(Some(task));
    } else {
        task.cancel();
    }
}
pub(crate) fn use_steam_import_controls() -> SteamImportControls {
    SteamImportControls {
        text: use_signal(String::new),
        preview: use_signal(|| None),
        undo: use_signal(|| None),
        request: use_signal(RequestGeneration::default),
        task: use_signal(|| None),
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
    let busy = (controls.request)().active.is_some();
    let text = (controls.text)();
    rsx! {
        section {class:"panel",
            h2 { {tr(lang,"Import a Steam library file","Importar un archivo de biblioteca de Steam")} }
            p {class:"muted", {tr(lang,"To include games you haven’t installed, open or paste GetOwnedGames JSON, a portable Steam list or a CSV with appid and name. Only the imported list changes.","Para incluir juegos que no hayas instalado, abre o pega JSON GetOwnedGames, una lista portátil de Steam o un CSV con appid y name. Solo cambia la lista importada.")} }
            textarea {rows:"4","aria-label":tr(lang,"Steam JSON or CSV","JSON o CSV de Steam"),value:"{text}",disabled:busy,oninput:move |event|{controls.text.set(event.value());controls.preview.set(None);status.set(String::new());}}
            div {class:"button-row",
                button {class:"ghost",disabled:busy,onclick:move |_|{
                    if let Some(path)=rfd::FileDialog::new().add_filter(tr(lang,"Steam JSON or CSV","JSON o CSV de Steam"),&["json","csv"]).pick_file(){
                        controls.preview.set(None);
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
                    match parse_steam_file(&(controls.text)()){Ok(value)=>{controls.preview.set(Some(ImportPlan{proposal:value,baseline:observations(&games()),origin:PreviewOrigin::File}));status.set("Review the proposed changes.".into());},Err(error)=>{controls.preview.set(None);status.set(error);}}
                },{tr(lang,"Preview Steam file","Revisar archivo de Steam")}}
            }
            details {class:"pool-preview",summary { {tr(lang,"Optional Steam Web API import","Importación opcional con Steam Web API")} }
                p {class:"muted",{tr(lang,"Enter your 32-character API key and numeric SteamID64 to request a public library. You can clear both after preview.","Introduce tu clave API de 32 caracteres y SteamID64 numérico para consultar una biblioteca pública. Puedes borrar ambos tras la vista previa.")}}
                div {class:"input-grid",
                    label {span {{tr(lang,"Steam Web API key","Clave de Steam Web API")}} input {r#type:"password",value:"{key}",autocomplete:"off",oninput:move |event|{controls.credentials_changed(status);key.set(event.value());}}}
                    label {span {"SteamID64"} input {value:"{steam_id}",autocomplete:"off",oninput:move |event|{controls.credentials_changed(status);steam_id.set(event.value());}}}
                }
                div {class:"button-row",
                    button {disabled:busy,onclick:move |_|request_preview(controls,games,key().trim().to_string(),steam_id().trim().to_string(),status),{tr(lang,"Fetch Steam preview","Obtener vista previa de Steam")}}
                    if busy {button {class:"ghost",onclick:move |_|{if controls.cancel_request(){status.set("Steam request canceled. The imported library is unchanged.".into());}},{tr(lang,"Cancel Steam request","Cancelar solicitud de Steam")}}}
                    button {class:"ghost",onclick:move |_|{controls.credentials_changed(status);key.set(String::new());steam_id.set(String::new());status.set("Credentials cleared.".into());},{tr(lang,"Clear credentials","Borrar credenciales")}}
                }
            }
            if let Some(plan)=preview {
                {
                    let stale=!plan.matches(&current);
                    let preview=plan.proposal;
                    let old:std::collections::HashSet<_>=current.iter().filter_map(|game|game.app_id).collect();
                    let incoming:std::collections::HashSet<_>=preview.games.iter().filter_map(|game|game.app_id).collect();
                    let additions=incoming.difference(&old).count();let matches=incoming.intersection(&old).count();let removals=old.difference(&incoming).count();
                    rsx!{
                        if stale {p {role:"alert",{localized_status(lang,"Steam library changed. Preview again before applying.")}}}
                        p { {format!("{} · {} · {} · {}",crate::localization::count_label(lang,additions,"new","new","nuevo","nuevos"),crate::localization::count_label(lang,matches,"matched","matched","coincidente","coincidentes"),crate::localization::count_label(lang,removals,"removed on replacement","removed on replacement","eliminado al reemplazar","eliminados al reemplazar"),crate::localization::count_label(lang,preview.duplicates,"duplicate row","duplicate rows","fila duplicada","filas duplicadas"))} }
                        if preview.games.is_empty(){p {role:"alert",{tr(lang,"The import explicitly reports an empty library. Replacement will clear imported games.","Esta importación indica una biblioteca vacía. Reemplazar eliminará los juegos importados.")}}}
                        ul {class:"history-list",for game in preview.games.iter().take(12){li {"{game.name} · {game.app_id.unwrap_or_default()}"}}}
                        div {class:"button-row",
                            button {disabled:stale||busy,onclick:move |_|apply_review(controls,games,status,false),{tr(lang,"Merge Steam games","Combinar juegos Steam")}}
                            button {class:"ghost",disabled:stale||busy,onclick:move |_|apply_review(controls,games,status,true),{tr(lang,"Replace imported games","Reemplazar juegos importados")}}
                            button {class:"ghost",onclick:move |_|{controls.preview.set(None);status.set(String::new());},{tr(lang,"Cancel preview","Cancelar vista previa")}}
                        }
                    }
                }
            }
            div {class:"button-row",
                button {class:"ghost",disabled:busy||current.is_empty(),onclick:move |_|{let previous=games();if previous.is_empty(){return;}controls.undo.set(Some(ImportUndo{previous,expected:Vec::new()}));games.set(Vec::new());controls.preview.set(None);status.set("Steam import cleared.".into());},{tr(lang,"Clear Steam import","Borrar importación de Steam")}}
                if (controls.undo)().is_some(){button {class:"ghost",disabled:busy,onclick:move |_|{if let Some(undo)=(controls.undo)(){if undo.matches(&games()){games.set(undo.previous);controls.undo.set(None);controls.preview.set(None);status.set("Previous Steam library restored.".into());}else{status.set("Steam library changed after import. The previous library was not restored.".into());}}},{tr(lang,"Undo Steam change","Deshacer cambio de Steam")}}}
            }
            p {role:"status","{localized_status(lang, &status())}"}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancellation_and_replacement_invalidate_obsolete_tickets() {
        let mut requests = RequestGeneration::default();
        let first = requests.begin().unwrap();
        assert_eq!(requests.begin(), None);
        assert!(requests.cancel());
        assert!(!requests.cancel());
        let second = requests.begin().unwrap();
        assert_ne!(first, second);
        assert!(!requests.complete(first));
        assert!(requests.complete(second));
        assert!(!requests.complete(second));
        assert!(requests.begin().is_some());
    }

    #[test]
    fn merge_and_replace_preserve_unreported_playtime_by_id_and_accept_explicit_zero() {
        let previous =
            parse_steam_file("appid,name,playtimeMinutes\n1,First,42\n2,Second,5\n3,Other,18")
                .unwrap()
                .games;
        let incoming =
            parse_steam_file("appid,name,playtimeMinutes\n1,Renamed,\n2,Second,0\n4,Fourth,3")
                .unwrap()
                .games;
        for replace in [false, true] {
            let next = reviewed_games(&previous, incoming.clone(), replace);
            assert_eq!(next[0].name, "Renamed");
            assert_eq!(next[0].score, Some(42));
            assert_eq!(next[1].score, Some(0));
            assert_eq!(next.iter().any(|game| game.app_id == Some(3)), !replace);
            assert_eq!(next.last().unwrap().score, Some(3));
            let repeated = reviewed_games(&next, incoming.clone(), replace);
            assert_eq!(observations(&repeated), observations(&next));
        }
    }

    #[test]
    fn partial_steam_import_cannot_turn_local_observations_into_ownership() {
        let backup = r#"{"version":2,"steamImport":{"steamImportGames":[{"appId":42,"name":"Local","manifestOnly":true},{"appId":43,"name":"Library"}]}}"#;
        assert!(parse_steam_file(backup)
            .unwrap_err()
            .contains("full backup restore"));
        let imported = parse_steam_file(&backup.replace("true", "false")).unwrap();
        assert_eq!(imported.games.len(), 2);
    }

    #[test]
    fn file_and_api_imports_require_valid_ids_names_and_portable_minutes() {
        for id in ["0", "-1", "1.5", "4294967296", "null", "true", r#""101""#] {
            let json = format!(
                r#"{{"response":{{"game_count":1,"games":[{{"appid":{id},"name":"First"}}]}}}}"#
            );
            assert!(parse_steam_file(&json).is_err());
            assert!(parse_steam_api_response(&json).is_err());
        }
        for invalid in ["0x10", "1e2", "+42", "-1", "1.5", "9007199254740993"] {
            assert!(parse_steam_file(&format!("appid,name\n{invalid},First")).is_err());
            assert!(
                parse_steam_file(&format!("appid,name,playtimeMinutes\n7,First,{invalid}"))
                    .is_err()
            );
        }
        for name in [r"Storage D:\private", "First\0game", &"遊".repeat(342)] {
            assert!(parse_steam_file(&format!("appid,name\n7,{name}")).is_err());
        }
        let body = r#"{"response":{"game_count":1,"games":[{"appid":7,"name":"First","playtime_forever":9007199254740993}]}}"#;
        assert!(parse_steam_api_response(body).is_err());
        let valid = parse_steam_file("appid,name,playtimeMinutes\n 7 ,First, 0 \n4294967295,Last,")
            .unwrap();
        assert_eq!(valid.games[0].score, Some(0));
        assert_eq!(valid.games[1].app_id, Some(u64::from(u32::MAX)));
        assert_eq!(valid.games[1].score, None);
    }

    #[test]
    fn stale_preview_and_undo_detect_changed_imported_observations() {
        let prior = parse_steam_file("appid,name,playtime_forever\n101,First,20\n102,Second,10\n")
            .unwrap()
            .games;
        let plan = ImportPlan {
            proposal: parse_steam_file("appid,name\n202,Third\n").unwrap(),
            baseline: observations(&prior),
            origin: PreviewOrigin::File,
        };
        let mut reordered = prior.clone();
        reordered.reverse();
        assert!(plan.matches(&reordered));
        let mut changed = prior.clone();
        changed[0].score = Some(40);
        assert!(!plan.matches(&changed));
        changed = prior.clone();
        changed[1].name = "Changed title".into();
        assert!(!plan.matches(&changed));
        assert!(!plan.matches(&[]));
        let current = plan.proposal.games;
        let undo = ImportUndo {
            previous: prior.clone(),
            expected: observations(&current),
        };
        assert!(undo.matches(&current));
        assert!(!undo.matches(&changed));
        assert!(!undo.matches(&[]));
        assert_eq!(observations(&undo.previous), observations(&prior));
    }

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
