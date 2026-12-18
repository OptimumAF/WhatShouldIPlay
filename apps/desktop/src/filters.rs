use dioxus::prelude::*;
use serde::{Deserialize, Serialize};

use crate::{
    categories::{render_category_group, taxonomy, Categories, CategoryOverrides},
    provenance::{ScanEvidenceKind, SourceId},
    tr, UiLang, WeightedPoolGame,
};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub(crate) struct LocalFilters {
    pub(crate) platform: String,
    pub(crate) tag: String,
    pub(crate) play_mode: String,
    pub(crate) genres: Vec<String>,
    pub(crate) play_modes: Vec<String>,
    pub(crate) include_unknown_categories: bool,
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
            genres: Vec::new(),
            play_modes: Vec::new(),
            include_unknown_categories: false,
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
            && self.genres.len() <= taxonomy().genres.len()
            && self.play_modes.len() <= taxonomy().play_modes.len()
            && self
                .genres
                .iter()
                .all(|id| taxonomy().genres.iter().any(|category| &category.id == id))
            && self.play_modes.iter().all(|id| {
                taxonomy()
                    .play_modes
                    .iter()
                    .any(|category| &category.id == id)
            })
            && (self.tag == "any" || !self.selected_genres().is_empty())
            && (self.play_mode == "any" || !self.selected_modes().is_empty())
            && self.tag.len() <= 256
            && self.play_mode.len() <= 256
    }

    pub(crate) fn selected_genres(&self) -> Vec<String> {
        if self.genres.is_empty() && self.tag != "any" {
            crate::categories::classify(&[self.tag.clone()], &taxonomy().genres)
                .into_iter()
                .collect()
        } else {
            self.genres.clone()
        }
    }
    pub(crate) fn selected_modes(&self) -> Vec<String> {
        if self.play_modes.is_empty() && self.play_mode != "any" {
            crate::categories::classify(&[self.play_mode.clone()], &taxonomy().play_modes)
                .into_iter()
                .collect()
        } else {
            self.play_modes.clone()
        }
    }

    pub(crate) fn matches(
        &self,
        game: &WeightedPoolGame,
        catalog_game: Option<&WeightedPoolGame>,
        category_overrides: Option<&CategoryOverrides>,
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
        let categories = Categories::for_game(observed, category_overrides);
        if !categories.matches(
            &self.selected_genres(),
            &self.selected_modes(),
            self.include_unknown_categories,
        ) {
            return false;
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

pub(crate) fn render_filters(
    lang: UiLang,
    mut filters: Signal<LocalFilters>,
    excluded_count: usize,
    unknown_count: usize,
    browsing: bool,
) -> Element {
    let current = filters();
    let platforms = [
        ("any", tr(lang, "Any", "Cualquiera")),
        ("windows", "Windows"),
        ("mac", "macOS"),
        ("linux", "Linux"),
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
            h2 { {if browsing {tr(lang,"Browse by category","Explorar por categoría")}else{tr(lang,"Choose for tonight","Elige para esta noche")}} }
            {render_category_group(lang,tr(lang,"Genre","Género"),&taxonomy().genres,current.selected_genres(),move |values|{let mut state=filters.write();state.genres=values;state.tag="any".into();})}
            {render_category_group(lang,tr(lang,"Play mode","Modo de juego"),&taxonomy().play_modes,current.selected_modes(),move |values|{let mut state=filters.write();state.play_modes=values;state.play_mode="any".into();})}
            label { input {r#type:"checkbox",checked:current.include_unknown_categories,onchange:move |event|filters.write().include_unknown_categories=event.checked()} {tr(lang,"Include unknown categories","Incluir categorías desconocidas")} }
            p { class:"muted", {format!("{} {}",unknown_count,tr(lang,"have an unknown active category.","tienen una categoría activa desconocida."))} }
            div { class: "filter-grid",
                label { span { {tr(lang,"Platform","Plataforma")} } select { value: "{current.platform}", onchange: move |event| filters.write().platform = event.value(), for (value, label) in platforms { option {value:"{value}", "{label}"} } } }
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
        assert!(settings.matches(&game, None, None));
        settings.play_mode = "single-player".into();
        assert!(!settings.matches(&game, None, None));
        settings.play_mode = "any".into();
        settings.include_unknowns = true;
        settings.availability = "owned".into();
        assert!(!settings.matches(&game, None, None));
        settings.availability = "any".into();
        settings.platform = "mac".into();
        assert!(!settings.matches(&game, None, None));
    }
}
