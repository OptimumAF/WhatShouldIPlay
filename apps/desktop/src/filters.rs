use dioxus::prelude::*;
use serde::{Deserialize, Serialize};

use crate::{
    provenance::{ScanEvidenceKind, SourceId},
    tr, UiLang, WeightedPoolGame,
};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub(crate) struct LocalFilters {
    pub(crate) platform: String,
    pub(crate) tag: String,
    pub(crate) play_mode: String,
    pub(crate) length: String,
    pub(crate) availability: String,
    pub(crate) free_only: bool,
    pub(crate) include_unknowns: bool,
}

impl Default for LocalFilters {
    fn default() -> Self {
        Self {
            platform: "any".into(),
            tag: "any".into(),
            play_mode: "any".into(),
            length: "any".into(),
            availability: "any".into(),
            free_only: false,
            include_unknowns: false,
        }
    }
}

impl LocalFilters {
    pub(crate) fn valid(&self) -> bool {
        matches!(self.platform.as_str(), "any" | "windows" | "linux" | "mac")
            && matches!(self.length.as_str(), "any" | "short" | "medium" | "long")
            && matches!(self.availability.as_str(), "any" | "owned" | "installed")
            && self.tag.len() <= 256
            && self.play_mode.len() <= 256
    }

    pub(crate) fn matches(
        &self,
        game: &WeightedPoolGame,
        catalog_game: Option<&WeightedPoolGame>,
    ) -> bool {
        let observed = catalog_game.unwrap_or(game);
        if self.availability == "owned" && !observed.source_ids.contains(&SourceId::SteamImport) {
            return false;
        }
        if self.availability == "installed"
            && !observed
                .scan_evidence
                .iter()
                .any(|evidence| evidence.kind == ScanEvidenceKind::Manifest)
        {
            return false;
        }
        let metadata: Vec<_> = game
            .metadata_observations
            .iter()
            .map(|observation| &observation.metadata)
            .collect();
        if self.platform != "any"
            && !metadata
                .iter()
                .filter_map(|item| item.platforms.as_ref())
                .flatten()
                .any(|platform| platform.eq_ignore_ascii_case(&self.platform))
        {
            return false;
        }
        let tags: Vec<_> = metadata
            .iter()
            .filter_map(|item| item.tags.as_ref())
            .flatten()
            .map(|tag| normalize_tag(tag))
            .collect();
        for tag in [&self.tag, &self.play_mode] {
            if tag != "any"
                && !tags.contains(&normalize_tag(tag))
                && !(tags.is_empty() && self.include_unknowns)
            {
                return false;
            }
        }
        if self.length != "any" {
            let lengths: Vec<_> = metadata
                .iter()
                .filter_map(|item| item.estimated_length.as_deref())
                .collect();
            if !lengths
                .iter()
                .any(|length| length.eq_ignore_ascii_case(&self.length))
                && !(lengths.is_empty() && self.include_unknowns)
            {
                return false;
            }
        }
        if self.free_only {
            let free: Vec<_> = metadata.iter().filter_map(|item| item.is_free).collect();
            if free.contains(&false) || (free.is_empty() && !self.include_unknowns) {
                return false;
            }
        }
        true
    }
}

fn normalize_tag(value: &str) -> String {
    let normalized: String = value
        .chars()
        .filter(|character| character.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect();
    match normalized.as_str() {
        "cooperative" | "onlinecoop" | "localcoop" | "onlinecooperative" | "localcooperative" => {
            "coop".into()
        }
        "singleplayergame" | "singleplay" => "singleplayer".into(),
        "fps" | "firstpersonshooter" | "thirdpersonshooter" => "shooter".into(),
        _ => normalized,
    }
}

pub(crate) fn render_filters(
    lang: UiLang,
    mut filters: Signal<LocalFilters>,
    excluded_count: usize,
) -> Element {
    let current = filters();
    let platforms = [
        ("any", tr(lang, "Any", "Cualquiera")),
        ("windows", "Windows"),
        ("mac", "macOS"),
        ("linux", "Linux"),
    ];
    let genres = [
        ("any", tr(lang, "Any", "Cualquiera")),
        ("shooter", tr(lang, "Shooter", "Disparos")),
        ("action", tr(lang, "Action", "Acción")),
        ("adventure", tr(lang, "Adventure", "Aventura")),
        ("rpg", "RPG"),
        ("strategy", tr(lang, "Strategy", "Estrategia")),
        ("simulation", tr(lang, "Simulation", "Simulación")),
        ("puzzle", tr(lang, "Puzzle", "Rompecabezas")),
    ];
    let modes = [
        ("any", tr(lang, "Any", "Cualquiera")),
        ("single-player", tr(lang, "Single-player", "Un jugador")),
        ("co-op", tr(lang, "Co-op", "Cooperativo")),
        ("multiplayer", tr(lang, "Multiplayer", "Multijugador")),
    ];
    let lengths = [
        ("any", tr(lang, "Any", "Cualquiera")),
        ("short", tr(lang, "Short", "Corto")),
        ("medium", tr(lang, "Medium", "Medio")),
        ("long", tr(lang, "Long", "Largo")),
    ];
    let availability = [
        ("any", tr(lang, "Any", "Cualquiera")),
        (
            "owned",
            tr(
                lang,
                "Observed Steam ownership",
                "Propiedad observada de Steam",
            ),
        ),
        (
            "installed",
            tr(
                lang,
                "Manifest + directory observed",
                "Manifiesto + carpeta observados",
            ),
        ),
    ];
    rsx! {
        section { class: "panel",
            h2 { {tr(lang,"Choose for tonight","Elige para esta noche")} }
            div { class: "filter-grid",
                label { span { {tr(lang,"Platform","Plataforma")} } select { value: "{current.platform}", onchange: move |event| filters.write().platform = event.value(), for (value, label) in platforms { option {value:"{value}", "{label}"} } } }
                label { span { {tr(lang,"Genre","Género")} } select { value: "{current.tag}", onchange: move |event| filters.write().tag = event.value(),
                    if !genres.iter().any(|(value, _)| *value == current.tag) { option {value:"{current.tag}", "{current.tag}"} }
                    for (value, label) in genres { option {value:"{value}", "{label}"} } } }
                label { span { {tr(lang,"Play mode","Modo de juego")} } select { value: "{current.play_mode}", onchange: move |event| filters.write().play_mode = event.value(),
                    if !modes.iter().any(|(value, _)| *value == current.play_mode) { option {value:"{current.play_mode}", "{current.play_mode}"} }
                    for (value, label) in modes { option {value:"{value}", "{label}"} } } }
                label { span { {tr(lang,"Estimated game length","Duración estimada")} } select { value: "{current.length}", onchange: move |event| filters.write().length = event.value(), for (value, label) in lengths { option {value:"{value}", "{label}"} } } }
                label { span { {tr(lang,"Availability","Disponibilidad")} } select { value: "{current.availability}", onchange: move |event| filters.write().availability = event.value(), for (value, label) in availability { option {value:"{value}", "{label}"} } } }
                label { input { r#type:"checkbox", checked: current.free_only, onchange: move |event| filters.write().free_only = event.checked() } {tr(lang, "Free only", "Solo gratis")} }
                label { input { r#type:"checkbox", checked: current.include_unknowns, onchange: move |event| filters.write().include_unknowns = event.checked() } {tr(lang,"Include unknown metadata","Incluir datos desconocidos")} }
            }
            p { class: "muted", {format!("{} {}",excluded_count,tr(lang,"excluded by your filters; platform and availability require evidence.","excluidos por tus filtros; plataforma y disponibilidad requieren evidencia."))} }
            button { class:"ghost", onclick: move |_| filters.set(LocalFilters::default()), {tr(lang,"Clear filters","Borrar filtros")} }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{GameMetadata, SourceMetadataObservation};
    #[test]
    fn genre_mode_and_unknown_availability_are_independent_constraints() {
        let game = WeightedPoolGame {
            metadata_observations: vec![SourceMetadataObservation {
                source: SourceId::Steamcharts,
                metadata: GameMetadata {
                    tags: Some(vec!["FPS".into(), "Online Co-op".into()]),
                    platforms: Some(vec!["windows".into()]),
                    ..Default::default()
                },
            }],
            ..Default::default()
        };
        let mut settings = LocalFilters {
            tag: "shooter".into(),
            play_mode: "co-op".into(),
            platform: "windows".into(),
            ..Default::default()
        };
        assert!(settings.matches(&game, None));
        settings.play_mode = "single-player".into();
        assert!(!settings.matches(&game, None));
        settings.play_mode = "any".into();
        settings.include_unknowns = true;
        settings.availability = "owned".into();
        assert!(!settings.matches(&game, None));
        settings.availability = "any".into();
        settings.platform = "mac".into();
        assert!(!settings.matches(&game, None));
    }
}
