use dioxus::prelude::*;

use crate::{
    data::fetch_online_sources, on_off_label, tr, GameItem, ManualGameRecord, SpinHistoryItem,
    UiLang,
};

#[allow(clippy::too_many_arguments)]
pub(crate) fn render_settings_sidebar(
    lang: UiLang,
    mut active_settings_section: Signal<String>,
    mut include_steamcharts: Signal<bool>,
    mut include_steamdb: Signal<bool>,
    mut include_twitch: Signal<bool>,
    mut include_itchio: Signal<bool>,
    mut include_steam_import: Signal<bool>,
    mut include_manual: Signal<bool>,
    mut include_scanned: Signal<bool>,
    mut weighted_mode: Signal<bool>,
    mut adaptive_recommendations: Signal<bool>,
    mut reduced_spin_animation: Signal<bool>,
    mut cooldown_spins: Signal<usize>,
    mut spin_speed_profile: Signal<String>,
    mut steamcharts_weight: Signal<f64>,
    mut steamdb_weight: Signal<f64>,
    mut twitch_weight: Signal<f64>,
    mut itchio_weight: Signal<f64>,
    mut steam_import_weight: Signal<f64>,
    mut manual_weight: Signal<f64>,
    mut scanned_weight: Signal<f64>,
    steamcharts_games: Signal<Vec<GameItem>>,
    steamdb_games: Signal<Vec<GameItem>>,
    twitch_games: Signal<Vec<GameItem>>,
    itchio_games: Signal<Vec<GameItem>>,
    steam_import_games: Signal<Vec<GameItem>>,
    scanned_games: Signal<Vec<crate::provenance::ScanCandidate>>,
    scan: crate::scan::ScanState,
    manual_games: Signal<Vec<ManualGameRecord>>,
    _manual_text: Signal<String>,
    _manual_edit_id: Signal<String>,
    _manual_edit_text: Signal<String>,
    _spin_history: Signal<Vec<SpinHistoryItem>>,
    _played_ids: Signal<Vec<String>>,
    _completed_ids: Signal<Vec<String>>,
    _journal: crate::journal::JournalState,
    manual_storage_error: Signal<Option<String>>,
    _manual_storage_blocked: Signal<bool>,
    steam_api_key: Signal<String>,
    steam_id: Signal<String>,
    steam_import_status: Signal<String>,
    steam_controls: crate::steam_import::SteamImportControls,
    status: Signal<String>,
    source_health: Signal<Vec<crate::source_health::SourceHealth>>,
    library_task: bool,
    _ui_lang: Signal<UiLang>,
    weighted_mode_label: &'static str,
    adaptive_recommendations_label: &'static str,
    reduced_spin_animation_label: &'static str,
    profile_label: &'static str,
    behavior_signal_count: usize,
    behavior_signal_status_label: &'static str,
    spin_duration_label: String,
    steamcharts_weight_label: String,
    steamdb_weight_label: String,
    twitch_weight_label: String,
    steam_import_weight_label: String,
    manual_weight_label: String,
    scanned_weight_label: String,
    suggested_steamcharts_weight: f64,
    suggested_steamdb_weight: f64,
    suggested_twitch_weight: f64,
    suggested_steam_import_weight: f64,
    suggested_manual_weight: f64,
    suggested_scanned_weight: f64,
    suggested_steamcharts_weight_label: String,
    suggested_steamdb_weight_label: String,
    suggested_twitch_weight_label: String,
    suggested_steam_import_weight_label: String,
    suggested_manual_weight_label: String,
    suggested_scanned_weight_label: String,
) -> Element {
    let source_state = status();
    let loading_sources = source_state == "loading";
    rsx! {
        aside { class: "sidebar",
            if !library_task {
            section { class: "panel",
                h2 { "{tr(lang, \"Settings Workspace\", \"Espacio de ajustes\")}" }
                div { class: "settings-section-switcher",
                    button {
                        class: if active_settings_section() == "sources" { "ghost settings-section-trigger is-active" } else { "ghost settings-section-trigger" },
                        onclick: move |_| active_settings_section.set("sources".to_string()),
                        {tr(lang, "Sources", "Fuentes")}
                    }
                    button {
                        class: if active_settings_section() == "rules" { "ghost settings-section-trigger is-active" } else { "ghost settings-section-trigger" },
                        onclick: move |_| active_settings_section.set("rules".to_string()),
                        {tr(lang, "Rules", "Reglas")}
                    }
                    button {
                        class: if active_settings_section() == "library" { "ghost settings-section-trigger is-active" } else { "ghost settings-section-trigger" },
                        onclick: move |_| active_settings_section.set("library".to_string()),
                        {tr(lang, "Library", "Biblioteca")}
                    }
                }
            }
            }
            if active_settings_section() == "rules" {
                section { class: "panel",
                    h2 { "{tr(lang, \"Mode Presets + Odds\", \"Modos predefinidos + probabilidades\")}" }
                    div { class: "button-row",
                        button {
                            class: "ghost",
                            onclick: move |_| {
                                include_steamcharts.set(true);
                                include_steamdb.set(true);
                                include_twitch.set(true);
                                include_itchio.set(true);
                                include_steam_import.set(true);
                                include_manual.set(true);
                                include_scanned.set(true);
                                weighted_mode.set(true);
                                cooldown_spins.set(2);
                                steamcharts_weight.set(1.2);
                                steamdb_weight.set(1.15);
                                twitch_weight.set(1.0);
                                itchio_weight.set(1.0);
                                steam_import_weight.set(1.35);
                                manual_weight.set(0.9);
                                scanned_weight.set(1.0);
                            },
                            {tr(lang, "Balanced Mix", "Mezcla equilibrada")}
                        }
                        button {
                            class: "ghost",
                            onclick: move |_| {
                                include_steamcharts.set(true);
                                include_steamdb.set(true);
                                include_twitch.set(true);
                                include_itchio.set(true);
                                include_steam_import.set(true);
                                include_manual.set(true);
                                include_scanned.set(true);
                                weighted_mode.set(false);
                                cooldown_spins.set(0);
                            },
                            {tr(lang, "Quick Pick", "Elección rápida")}
                        }
                        button {
                            class: "ghost",
                            onclick: move |_| {
                                include_steamcharts.set(true);
                                include_steamdb.set(true);
                                include_twitch.set(true);
                                include_itchio.set(true);
                                include_steam_import.set(true);
                                include_manual.set(true);
                                include_scanned.set(true);
                                weighted_mode.set(true);
                                cooldown_spins.set(8);
                            },
                            {tr(lang, "No Repeats", "Sin repeticiones")}
                        }
                        button {
                            class: "ghost",
                            onclick: move |_| {
                                include_steamcharts.set(false);
                                include_steamdb.set(false);
                                include_twitch.set(false);
                                include_itchio.set(false);
                                include_steam_import.set(true);
                                include_manual.set(true);
                                include_scanned.set(true);
                                weighted_mode.set(true);
                                cooldown_spins.set(5);
                                steam_import_weight.set(1.8);
                                manual_weight.set(1.1);
                            },
                            {tr(lang, "Owned Focus", "Énfasis en biblioteca propia")}
                        }
                    }
                    div { class: "control-grid",
                        div { class: "control-row",
                            span { "{tr(lang, \"Weighted wheel\", \"Ruleta ponderada\")}" }
                            button {
                                class: "ghost",
                                "aria-label":tr(lang,"Weighted wheel","Ruleta ponderada"),
                                "aria-pressed":if weighted_mode(){"true"}else{"false"},
                                onclick: move |_| weighted_mode.set(!weighted_mode()),
                                "{weighted_mode_label}"
                            }
                        }
                        div { class: "control-row",
                            span { "{tr(lang, \"Adaptive recommendations\", \"Recomendaciones adaptativas\")}" }
                            button {
                                class: "ghost",
                                "aria-label":tr(lang,"Adaptive recommendations","Recomendaciones adaptativas"),
                                "aria-pressed":if adaptive_recommendations(){"true"}else{"false"},
                                onclick: move |_| adaptive_recommendations.set(!adaptive_recommendations()),
                                "{adaptive_recommendations_label}"
                            }
                            strong { "{crate::localization::count_label(lang,behavior_signal_count,\"signal\",\"signals\",\"señal\",\"señales\")}" }
                        }
                        label { class: "control-row",
                            span { "{tr(lang, \"Cooldown spins\", \"Giros de enfriamiento\")}" }
                            input {
                                r#type: "range",
                                min: "0",
                                max: "20",
                                value: format!("{}", cooldown_spins()),
                                oninput: move |evt| {
                                    if let Ok(value) = evt.value().parse::<usize>() {
                                        cooldown_spins.set(value);
                                    }
                                }
                            }
                            strong { "{cooldown_spins}" }
                        }
                        label { class: "control-row",
                            span { "{tr(lang, \"Spin speed profile\", \"Perfil de velocidad\")}" }
                            select {
                                value: "{spin_speed_profile}",
                                oninput: move |evt| spin_speed_profile.set(evt.value()),
                                option { value: "cinematic", "{tr(lang, \"Cinematic\", \"Cinemático\")}" }
                                option { value: "balanced", "{tr(lang, \"Balanced\", \"Equilibrado\")}" }
                                option { value: "rapid", "{tr(lang, \"Rapid\", \"Rápido\")}" }
                            }
                            strong { "{profile_label}" }
                        }
                        div { class: "control-row",
                            span { "{tr(lang, \"Reduced spin animation\", \"Animación de giro reducida\")}" }
                            button {
                                class: "ghost",
                                "aria-label":tr(lang,"Reduced spin animation","Animación de giro reducida"),
                                "aria-pressed":if reduced_spin_animation(){"true"}else{"false"},
                                onclick: move |_| reduced_spin_animation.set(!reduced_spin_animation()),
                                "{reduced_spin_animation_label}"
                            }
                            strong { "{spin_duration_label}" }
                        }
                        label { class: "control-row",
                            span { "{tr(lang, \"SteamCharts weight\", \"Peso SteamCharts\")}" }
                            input {
                                r#type: "range",
                                min: "0.1",
                                max: "3",
                                step: "0.1",
                                value: format!("{:.1}", steamcharts_weight()),
                                oninput: move |evt| {
                                    if let Ok(value) = evt.value().parse::<f64>() {
                                        steamcharts_weight.set(value);
                                    }
                                }
                            }
                            strong { "{steamcharts_weight_label}" }
                        }
                        label { class: "control-row",
                            span { "{tr(lang, \"SteamDB weight\", \"Peso SteamDB\")}" }
                            input {
                                r#type: "range",
                                min: "0.1",
                                max: "3",
                                step: "0.1",
                                value: format!("{:.1}", steamdb_weight()),
                                oninput: move |evt| {
                                    if let Ok(value) = evt.value().parse::<f64>() {
                                        steamdb_weight.set(value);
                                    }
                                }
                            }
                            strong { "{steamdb_weight_label}" }
                        }
                        label { class: "control-row",
                            span { "{tr(lang, \"Twitch weight\", \"Peso Twitch\")}" }
                            input {
                                r#type: "range",
                                min: "0.1",
                                max: "3",
                                step: "0.1",
                                value: format!("{:.1}", twitch_weight()),
                                oninput: move |evt| {
                                    if let Ok(value) = evt.value().parse::<f64>() {
                                        twitch_weight.set(value);
                                    }
                                }
                            }
                            strong { "{twitch_weight_label}" }
                        }
                        label { class: "control-row",
                            span { "itch.io" }
                            input {
                                r#type: "range",
                                min: "0.1",
                                max: "3",
                                step: "0.1",
                                value: "{itchio_weight}",
                                oninput: move |event| {
                                    if let Ok(weight) = event.value().parse::<f64>() {
                                        itchio_weight.set(weight);
                                    }
                                }
                            }
                            strong { "{crate::localization::decimal(lang,itchio_weight(),1)}×" }
                        }
                        label { class: "control-row",
                            span { "{tr(lang, \"Steam import weight\", \"Peso de la importación Steam\")}" }
                            input {
                                r#type: "range",
                                min: "0.1",
                                max: "3",
                                step: "0.1",
                                value: format!("{:.1}", steam_import_weight()),
                                oninput: move |evt| {
                                    if let Ok(value) = evt.value().parse::<f64>() {
                                        steam_import_weight.set(value);
                                    }
                                }
                            }
                            strong { "{steam_import_weight_label}" }
                        }
                        label { class: "control-row",
                            span { "{tr(lang, \"Manual weight\", \"Peso manual\")}" }
                            input {
                                r#type: "range",
                                min: "0.1",
                                max: "3",
                                step: "0.1",
                                value: format!("{:.1}", manual_weight()),
                                oninput: move |evt| {
                                    if let Ok(value) = evt.value().parse::<f64>() {
                                        manual_weight.set(value);
                                    }
                                }
                            }
                            strong { "{manual_weight_label}" }
                        }
                        label { class: "control-row",
                            span { "{tr(lang, \"Scanned weight\", \"Peso escaneado\")}" }
                            input {
                                r#type: "range",
                                min: "0.1",
                                max: "3",
                                step: "0.1",
                                value: format!("{:.1}", scanned_weight()),
                                oninput: move |evt| {
                                    if let Ok(value) = evt.value().parse::<f64>() {
                                        scanned_weight.set(value);
                                    }
                                }
                            }
                            strong { "{scanned_weight_label}" }
                        }
                        div { class: "control-row",
                            span { "{tr(lang, \"Apply behavior suggestions\", \"Aplicar sugerencias de comportamiento\")}" }
                            button {
                                class: "ghost",
                                disabled: behavior_signal_count < 3,
                                onclick: move |_| {
                                    steamcharts_weight.set(suggested_steamcharts_weight);
                                    steamdb_weight.set(suggested_steamdb_weight);
                                    twitch_weight.set(suggested_twitch_weight);
                                    steam_import_weight.set(suggested_steam_import_weight);
                                    manual_weight.set(suggested_manual_weight);
                                    scanned_weight.set(suggested_scanned_weight);
                                    weighted_mode.set(true);
                                },
                                {tr(lang, "Apply", "Aplicar")}
                            }
                            strong { "{behavior_signal_status_label}" }
                        }
                        div { class: "control-row suggested-row",
                            span { "{tr(lang, \"SteamCharts suggested\", \"Sugerido SteamCharts\")}" }
                            div { class: "suggested-bar" }
                            strong { "{suggested_steamcharts_weight_label}" }
                        }
                        div { class: "control-row suggested-row",
                            span { "{tr(lang, \"SteamDB suggested\", \"Sugerido SteamDB\")}" }
                            div { class: "suggested-bar" }
                            strong { "{suggested_steamdb_weight_label}" }
                        }
                        div { class: "control-row suggested-row",
                            span { "{tr(lang, \"Twitch suggested\", \"Sugerido Twitch\")}" }
                            div { class: "suggested-bar" }
                            strong { "{suggested_twitch_weight_label}" }
                        }
                        div { class: "control-row suggested-row",
                            span { "{tr(lang, \"Steam import suggested\", \"Sugerido importacion Steam\")}" }
                            div { class: "suggested-bar" }
                            strong { "{suggested_steam_import_weight_label}" }
                        }
                        div { class: "control-row suggested-row",
                            span { "{tr(lang, \"Manual suggested\", \"Sugerido manual\")}" }
                            div { class: "suggested-bar" }
                            strong { "{suggested_manual_weight_label}" }
                        }
                        div { class: "control-row suggested-row",
                            span { "{tr(lang, \"Scanned suggested\", \"Sugerido escaneado\")}" }
                            div { class: "suggested-bar" }
                            strong { "{suggested_scanned_weight_label}" }
                        }
                    }
                    p { class: "muted", "{tr(lang, \"Adaptive mode uses explicit played or completed game signals to adjust source weights. Apply suggested weights for a persistent baseline.\", \"El modo adaptativo usa tus marcas de juegos jugados o completados para ajustar los pesos. Aplica sugerencias para una base persistente.\")}" }
                }
            }
            if matches!(active_settings_section().as_str(), "sources" | "library") {
                {crate::scan::render_scan_controls(lang, scan, scanned_games)}
                if !include_scanned() {
                    p {class:"muted",{tr(lang,"Local games are currently excluded from the wheel.","Los juegos locales están excluidos de la ruleta.")}}
                    button {class:"ghost",onclick:move |_|include_scanned.set(true),{tr(lang,"Include local games","Incluir juegos locales")}}
                }
                if let Some(error) = manual_storage_error() {
                    p { role: "alert", "{crate::localization::storage_notice(lang,&error)}" }
                }
            }
            if active_settings_section() == "sources" {
                {crate::steam_import::render_import(lang,steam_controls,steam_import_games,steam_api_key,steam_id,steam_import_status)}
                section { class: "panel",
                    h2 { "{tr(lang, \"Online Sources\", \"Fuentes en línea\")}" }
                    div { class: "button-row",
                        button {
                            disabled: loading_sources,
                            onclick: move |_| {
                                let mut status = status;
                                if status.peek().as_str() == "loading" {
                                    return;
                                }
                                status.set("loading".into());
                                let mut steamcharts_games = steamcharts_games;
                                let mut steamdb_games = steamdb_games;
                                let mut twitch_games = twitch_games;
                                let mut itchio_games = itchio_games;
                                let mut source_health=source_health;
                                spawn(async move {
                                    match fetch_online_sources().await {
                                        Ok(data) => {
                                            use crate::provenance::SourceId;
                                            let old=source_health();
                                            let incoming=&data.health;
                                            let replace=|id|crate::source_health::replace_observation(old.iter().find(|item|item.id==id),incoming.iter().find(|item|item.id==id));
                                            if replace(SourceId::Steamcharts){steamcharts_games.set(data.steamcharts);}
                                            if replace(SourceId::Steamdb){steamdb_games.set(data.steamdb);}
                                            if replace(SourceId::Twitchmetrics){twitch_games.set(data.twitchmetrics);}
                                            if replace(SourceId::Itchio){itchio_games.set(data.itchio);}
                                            let merged=crate::source_health::merged_health(&old,incoming);
                                            status.set(crate::source_health::load_status(&merged).into());
                                            source_health.set(merged);
                                        }
                                        Err(_) => status.set("failed".into()),
                                    }
                                });
                            },
                            {crate::source_health::load_label(lang, &source_state)}
                        }
                    }
                    div { class: "button-row", role: "group",
                        "aria-label": tr(lang, "Include in the pool", "Incluir en el grupo"),
                        button {
                            class: "ghost",
                            "aria-pressed":if include_steamcharts(){"true"}else{"false"},
                            onclick: move |_| include_steamcharts.set(!include_steamcharts()),
                            {format!("{}: {}", tr(lang, "SteamCharts", "SteamCharts"), on_off_label(lang, include_steamcharts()))}
                        }
                        button {
                            class: "ghost",
                            "aria-pressed":if include_steamdb(){"true"}else{"false"},
                            onclick: move |_| include_steamdb.set(!include_steamdb()),
                            {format!("{}: {}", tr(lang, "SteamDB", "SteamDB"), on_off_label(lang, include_steamdb()))}
                        }
                        button {
                            class: "ghost",
                            "aria-pressed":if include_twitch(){"true"}else{"false"},
                            onclick: move |_| include_twitch.set(!include_twitch()),
                            {format!("{}: {}", tr(lang, "TwitchMetrics", "TwitchMetrics"), on_off_label(lang, include_twitch()))}
                        }
                        button {
                            class: "ghost",
                            "aria-pressed":if include_itchio(){"true"}else{"false"},
                            onclick: move |_| include_itchio.set(!include_itchio()),
                            {format!("itch.io: {}", on_off_label(lang, include_itchio()))}
                        }
                        button {
                            class: "ghost",
                            "aria-pressed":if include_steam_import(){"true"}else{"false"},
                            onclick: move |_| include_steam_import.set(!include_steam_import()),
                            {format!("{}: {}", tr(lang, "Steam Import", "Importación de Steam"), on_off_label(lang, include_steam_import()))}
                        }
                    }
                    {crate::source_health::render_health(lang, &source_health(), loading_sources)}
                }

            }
            if active_settings_section() == "library" {
                section { class: "panel",
                    h2 { "{tr(lang, \"Manual + Scan\", \"Manual + Escaneo\")}" }
                    p {class:"muted",{tr(lang,"Add, rename and manage manual titles in the Library catalog.","Añade, renombra y gestiona títulos manuales en el catálogo de Biblioteca.")}}
                    div {class:"button-row",
                        button {
                            class: "ghost",
                            onclick: move |_| include_manual.set(!include_manual()),
                            {format!("{}: {}", tr(lang, "Manual", "Manual"), on_off_label(lang, include_manual()))}
                        }
                        button {
                            class: "ghost",
                            onclick: move |_| include_scanned.set(!include_scanned()),
                            {format!("{}: {}", tr(lang, "Local candidates", "Posibles juegos locales"), on_off_label(lang, include_scanned()))}
                        }
                    }
                    p { class: "muted", "{tr(lang, \"Manual games\", \"Juegos manuales\")}: {manual_games().len()} | {tr(lang, \"Local candidates\", \"Posibles juegos locales\")}: {scanned_games().len()}" }
                }
            }
        }
    }
}
