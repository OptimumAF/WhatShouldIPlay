use dioxus::prelude::*;
use serde::{Deserialize, Serialize};

use crate::{
    categories::{render_category_group, taxonomy, Categories, GameAttributes},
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
    pub(crate) session_minutes: Option<u32>,
    pub(crate) min_players: Option<u32>,
    pub(crate) preference_tag: String,
    pub(crate) collection_scope: String,
    pub(crate) collection_id: Option<String>,
    pub(crate) session_party: String,
    pub(crate) include_unknown_session: bool,
    pub(crate) games_only: bool,
    pub(crate) metadata_tag: String,
    pub(crate) release_from: String,
    pub(crate) release_to: String,
    pub(crate) max_price_usd: f64,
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
            session_minutes: None,
            min_players: None,
            preference_tag: String::new(),
            collection_scope: "any".into(),
            collection_id: None,
            session_party: "any".into(),
            include_unknown_session: false,
            games_only: false,
            metadata_tag: String::new(),
            release_from: String::new(),
            release_to: String::new(),
            max_price_usd: 70.0,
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
            && self
                .session_minutes
                .is_none_or(|value| value > 0 && value <= 10080)
            && self
                .min_players
                .is_none_or(|value| value > 0 && value <= 64)
            && self.preference_tag.len() <= 256
            && self
                .collection_id
                .as_ref()
                .is_none_or(|id| !id.is_empty() && id.len() <= 256)
            && matches!(
                self.collection_scope.as_str(),
                "any" | "my-list" | "collection" | "discover"
            )
            && matches!(self.session_party.as_str(), "any" | "solo" | "group")
            && self.metadata_tag.len() <= 256
            && (self.release_from.is_empty()
                || crate::metadata_details::valid_date(&self.release_from))
            && (self.release_to.is_empty() || crate::metadata_details::valid_date(&self.release_to))
            && self.max_price_usd.is_finite()
            && (0.0..=120.0).contains(&self.max_price_usd)
            && self.tag.len() <= 256
            && self.play_mode.len() <= 256
    }

    pub(crate) fn selected_genres(&self) -> Vec<String> {
        if self.genres.is_empty() && self.tag != "any" {
            crate::categories::classify_genres(&[self.tag.clone()])
                .into_iter()
                .collect()
        } else {
            self.genres.clone()
        }
    }
    pub(crate) fn selected_modes(&self) -> Vec<String> {
        if self.play_modes.is_empty() && self.play_mode != "any" {
            crate::categories::classify_modes(&[self.play_mode.clone()])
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
        category_overrides: Option<&GameAttributes>,
    ) -> bool {
        let observed = catalog_game.unwrap_or(game);
        let owned = category_overrides
            .and_then(|value| value.owned)
            .unwrap_or_else(|| observed.source_ids.contains(&SourceId::SteamImport));
        let installed = category_overrides
            .and_then(|value| value.installed)
            .unwrap_or_else(|| {
                observed
                    .scan_evidence
                    .iter()
                    .any(|evidence| evidence.kind == ScanEvidenceKind::Manifest)
            });
        if self.availability == "owned" && !owned || self.availability == "installed" && !installed
        {
            return false;
        }
        let in_collection = owned
            || installed
            || observed
                .source_ids
                .iter()
                .any(|source| matches!(source, SourceId::Manual | SourceId::SteamImport));
        if matches!(self.collection_scope.as_str(), "my-list" | "collection") && !in_collection
            || self.collection_scope == "discover" && in_collection
        {
            return false;
        }
        if let Some(maximum) = self.session_minutes {
            if !category_overrides
                .and_then(|value| value.session_minutes)
                .map_or(self.include_unknown_session, |minutes| minutes <= maximum)
            {
                return false;
            }
        }
        let minimum = if self.session_party == "group" {
            Some(self.min_players.unwrap_or(2).max(2))
        } else {
            self.min_players
        };
        if let Some(minimum) = minimum {
            if !category_overrides
                .and_then(|value| value.players)
                .map_or(self.include_unknown_session, |players| players >= minimum)
            {
                return false;
            }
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
            && !category_overrides
                .and_then(|value| value.platforms.as_ref())
                .is_some_and(|platforms| platforms.contains(&self.platform))
        {
            return false;
        }
        if self.games_only
            && metadata
                .iter()
                .filter_map(|item| item.content_type.as_ref())
                .any(|kind| {
                    !matches!(
                        kind,
                        crate::contracts::GameContentTypeContract::Game
                            | crate::contracts::GameContentTypeContract::Unknown
                    )
                })
        {
            return false;
        }
        let categories = Categories::for_game(observed, category_overrides);
        if self.session_party == "solo"
            && !categories.matches(&[], &["single-player".into()], self.include_unknown_session)
        {
            return false;
        }
        if self.session_party == "group" && !categories.matches(&[], &["multiplayer".into()], true)
        {
            return false;
        }
        if !categories.matches(
            &self.selected_genres(),
            &self.selected_modes(),
            self.include_unknown_categories,
        ) {
            return false;
        }
        if !self.metadata_tag.is_empty() {
            let tags: Vec<_> = metadata
                .iter()
                .filter_map(|item| item.tags.as_ref())
                .flatten()
                .chain(
                    category_overrides
                        .and_then(|value| value.tags.as_ref())
                        .into_iter()
                        .flatten(),
                )
                .filter(|value| !value.starts_with("category:") && !value.starts_with("#category"))
                .collect();
            if !tags
                .iter()
                .any(|value| value.eq_ignore_ascii_case(&self.metadata_tag))
                && !(tags.is_empty() && self.include_unknowns)
            {
                return false;
            }
        }
        if !self.release_from.is_empty() || !self.release_to.is_empty() {
            if !self.release_from.is_empty()
                && !self.release_to.is_empty()
                && self.release_from > self.release_to
            {
                return false;
            }
            let dates: Vec<_> = metadata
                .iter()
                .filter_map(|item| item.release_date.as_deref())
                .filter(|value| crate::metadata_details::valid_date(value))
                .collect();
            if !dates.iter().any(|date| {
                (self.release_from.is_empty() || *date >= self.release_from.as_str())
                    && (self.release_to.is_empty() || *date <= self.release_to.as_str())
            }) && !(dates.is_empty() && self.include_unknowns)
            {
                return false;
            }
        }
        let known_free = metadata.iter().any(|item| item.is_free == Some(true))
            && !metadata.iter().any(|item| item.is_free == Some(false));
        if !self.free_only && self.max_price_usd != 70.0 && !known_free {
            if !crate::metadata_details::known_usd(&metadata)
                .map_or(self.include_unknowns, |price| price <= self.max_price_usd)
            {
                return false;
            }
        }
        if self.length != "any" {
            let lengths: Vec<_> = metadata
                .iter()
                .filter_map(|item| {
                    item.length_estimate
                        .as_ref()
                        .map(|estimate| match estimate.value {
                            crate::contracts::GameLengthContract::Short => "short",
                            crate::contracts::GameLengthContract::Medium => "medium",
                            crate::contracts::GameLengthContract::Long => "long",
                        })
                        .or(item.estimated_length.as_deref())
                })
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

impl LocalFilters {
    pub(crate) fn preference_multiplier(
        &self,
        game: &WeightedPoolGame,
        attributes: Option<&GameAttributes>,
    ) -> f64 {
        let desired = self.preference_tag.trim();
        if desired.is_empty() || desired == "any" {
            return 1.0;
        }
        let authored = attributes
            .and_then(|value| value.tags.as_ref())
            .is_some_and(|tags| tags.iter().any(|tag| tag.eq_ignore_ascii_case(desired)));
        let observed = game
            .metadata_observations
            .iter()
            .filter_map(|item| item.metadata.tags.as_ref())
            .flatten()
            .any(|tag| tag.eq_ignore_ascii_case(desired));
        if authored || observed {
            1.25
        } else {
            1.0
        }
    }
}

pub(crate) fn render_game_context(
    lang: UiLang,
    id: &str,
    mut attributes: Signal<std::collections::BTreeMap<String, GameAttributes>>,
) -> Element {
    let value = attributes().get(id).cloned().unwrap_or_default();
    let owned = match value.owned {
        Some(true) => "yes",
        Some(false) => "no",
        None => "unknown",
    };
    let installed = match value.installed {
        Some(true) => "yes",
        Some(false) => "no",
        None => "unknown",
    };
    let minutes = value
        .session_minutes
        .map(|value| value.to_string())
        .unwrap_or_default();
    let players = value
        .players
        .map(|value| value.to_string())
        .unwrap_or_default();
    let platforms = value.platforms.clone().unwrap_or_default();
    let tags = value.tags.unwrap_or_default().join(", ");
    let id = id.to_string();
    let owned_id = id.clone();
    let installed_id = id.clone();
    let minutes_id = id.clone();
    let players_id = id.clone();
    let platform_id = id.clone();
    rsx! {
        fieldset {
            legend { {tr(lang,"My confirmed platforms","Mis plataformas confirmadas")} }
            div {class:"button-row",
                for (platform,label) in [("windows","Windows"),("mac","macOS"),("linux","Linux")] {
                    {
                        let key=platform_id.clone();
                        let checked=platforms.iter().any(|value|value==platform);
                        rsx!{label{input{r#type:"checkbox",checked,onchange:move |event|{
                            let mut all=attributes.write();
                            let item=all.entry(key.clone()).or_default();
                            let values=item.platforms.get_or_insert_with(Vec::new);
                            values.retain(|value|value!=platform);
                            if event.checked(){values.push(platform.into());}
                            item.updated_at=Some(crate::current_timestamp());
                        }}"{label}"}}
                    }
                }
            }
        }
        div {class:"filter-grid",
            label {span { {tr(lang,"My ownership confirmation","Mi confirmación de propiedad")} }
                select {value:"{owned}",onchange:move |event|attributes.write().entry(owned_id.clone()).or_default().owned=match event.value().as_str(){"yes"=>Some(true),"no"=>Some(false),_=>None},
                    option {value:"unknown",{tr(lang,"Unknown","Desconocido")}}
                    option {value:"yes",{tr(lang,"Confirmed owned","Propiedad confirmada")}}
                    option {value:"no",{tr(lang,"Not owned","No lo tengo")}}
                }
            }
            label {span { {tr(lang,"My installation confirmation","Mi confirmación de instalación")} }
                select {value:"{installed}",onchange:move |event|attributes.write().entry(installed_id.clone()).or_default().installed=match event.value().as_str(){"yes"=>Some(true),"no"=>Some(false),_=>None},
                    option {value:"unknown",{tr(lang,"Unknown","Desconocido")}}
                    option {value:"yes",{tr(lang,"Confirmed installed","Instalación confirmada")}}
                    option {value:"no",{tr(lang,"Not installed","No instalado")}}
                }
            }
            label {span { {tr(lang,"My session estimate (minutes)","Mi estimación de sesión (minutos)")} }
                input{r#type:"number",min:"1",max:"10080",value:"{minutes}",oninput:move |event|{
                    let value=event.value();
                    if value.is_empty()||value.parse::<u32>().is_ok_and(|item|item>0&&item<=10080){attributes.write().entry(minutes_id.clone()).or_default().session_minutes=value.parse().ok();}
                }}
            }
            label {span { {tr(lang,"My supported player count","Número de jugadores según yo")} }
                input{r#type:"number",min:"1",max:"64",value:"{players}",oninput:move |event|{
                    let value=event.value();
                    if value.is_empty()||value.parse::<u32>().is_ok_and(|item|item>0&&item<=64){attributes.write().entry(players_id.clone()).or_default().players=value.parse().ok();}
                }}
            }
            label{span {{tr(lang,"My mood / energy tags (comma separated)","Mis etiquetas de ánimo o energía (separadas por comas)")}}
                input{value:"{tags}",oninput:move |event|attributes.write().entry(id.clone()).or_default().tags=Some(event.value().split(',').map(str::trim).filter(|value|!value.is_empty()).take(100).map(|value|value.chars().take(256).collect()).collect())}
            }
        }
    }
}
pub(crate) fn render_filters(
    lang: UiLang,
    mut filters: Signal<LocalFilters>,
    collections: &[crate::collections::Collection],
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
    let session_minutes = current
        .session_minutes
        .map(|value| value.to_string())
        .unwrap_or_default();
    let min_players = current
        .min_players
        .map(|value| value.to_string())
        .unwrap_or_default();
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
                label {span {{tr(lang,"Source or user tag","Etiqueta de fuente o usuario")}} input{value:"{current.metadata_tag}",maxlength:"256",oninput:move |event|filters.write().metadata_tag=event.value()}}
                label {span {{tr(lang,"Release from","Lanzado desde")}} input{r#type:"date",value:"{current.release_from}",oninput:move |event|filters.write().release_from=event.value()}}
                label {span {{tr(lang,"Release through","Lanzado hasta")}} input{r#type:"date",value:"{current.release_to}",oninput:move |event|filters.write().release_to=event.value()}}
                label {span {{tr(lang,"Maximum USD (70 is unrestricted default)","Máximo USD (70 es valor sin límite)")}}input{r#type:"range",min:"0",max:"120",step:"1",value:"{current.max_price_usd}",oninput:move |event|{if let Ok(value)=event.value().parse::<f64>(){filters.write().max_price_usd=value;}}}strong{{format!("USD {:.0}",current.max_price_usd)}}}
                label { input { r#type:"checkbox", checked: current.free_only, onchange: move |event| filters.write().free_only = event.checked() } {tr(lang, "Free only", "Solo gratis")} }
                label { input { r#type:"checkbox", checked: current.include_unknowns, onchange: move |event| filters.write().include_unknowns = event.checked() } {tr(lang,"Include unknown metadata","Incluir datos desconocidos")} }
            }
            label {span { {tr(lang,"Named collection","Colección con nombre")} } select{
                value:current.collection_id.as_deref().unwrap_or(""),onchange:move |event|filters.write().collection_id=Some(event.value()).filter(|id|!id.is_empty()),
                option{value:"",{tr(lang,"Any collection","Cualquier colección")}}
                if let Some(id)=current.collection_id.as_deref(){if !collections.iter().any(|collection|collection.id==id){option{value:"{id}",{tr(lang,"Unavailable saved collection","Colección guardada no disponible")}}}}
                for collection in collections{option{value:"{collection.id}","{collection.name}"}}
            }}
            h3 { {tr(lang,"Session context","Contexto de sesión")} }
            p {class:"muted",{tr(lang,"Time and player count are hard constraints using your estimates. The mood tag adds 25% weight in weighted modes when it matches. Equal draws stay equal.","El tiempo y los jugadores son restricciones según tus estimaciones. La etiqueta de ánimo añade 25% de peso en modos ponderados. Las elecciones iguales no cambian.")}}
            div {class:"filter-grid",
                label {span {{tr(lang,"Time budget (minutes)","Tiempo disponible (minutos)")}}
                    input{r#type:"number",min:"1",max:"10080",value:"{session_minutes}",oninput:move |event|{let value=event.value();if value.is_empty()||value.parse::<u32>().is_ok_and(|item|item>0&&item<=10080){filters.write().session_minutes=value.parse().ok();}}}}
                label {span {{tr(lang,"Minimum players","Jugadores mínimos")}}
                    input{r#type:"number",min:"1",max:"64",value:"{min_players}",oninput:move |event|{let value=event.value();if value.is_empty()||value.parse::<u32>().is_ok_and(|item|item>0&&item<=64){filters.write().min_players=value.parse().ok();}}}}
                label{span {{tr(lang,"Mood / energy preference","Preferencia de ánimo o energía")}}input{value:"{current.preference_tag}",maxlength:"256",oninput:move |event|filters.write().preference_tag=event.value()}}
                label{span {{tr(lang,"Browse scope","Ámbito de búsqueda")}}select{value:"{current.collection_scope}",onchange:move |event|filters.write().collection_scope=event.value(),option{value:"any",{tr(lang,"Any","Cualquiera")}}option{value:"collection",{tr(lang,"My collection","Mi colección")}}option{value:"discover",{tr(lang,"Discover outside my collection","Descubrir fuera de mi colección")}}}}
            }
            div {class:"filter-grid",
                label {span {{tr(lang,"Party","Grupo")}}select{value:"{current.session_party}",onchange:move |event|filters.write().session_party=event.value(),option{value:"any",{tr(lang,"Any","Cualquiera")}}option{value:"solo",{tr(lang,"Solo","Solo")}}option{value:"group",{tr(lang,"Group","Grupo")}}}}
                label {input{r#type:"checkbox",checked:current.include_unknown_session,onchange:move |event|filters.write().include_unknown_session=event.checked()}{tr(lang,"Include unknown session/player data","Incluir datos de sesión y jugadores desconocidos")}}
                label {input{r#type:"checkbox",checked:current.games_only,onchange:move |event|filters.write().games_only=event.checked()}{tr(lang,"Games only (known game content)","Solo juegos (contenido conocido)")}}
            }
            button {class:"ghost",onclick:move |_|{let mut state=filters.write();state.session_minutes=None;state.min_players=None;state.preference_tag=String::new();state.collection_scope="any".into();state.session_party="any".into();state.include_unknown_session=false;},{tr(lang,"Reset session context","Restablecer contexto de sesión")}}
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
    fn session_requires_user_estimates_and_allows_only_explicit_unknowns() {
        let game = WeightedPoolGame::default();
        let mut filters = LocalFilters {
            session_minutes: Some(30),
            min_players: Some(2),
            preference_tag: "calm".into(),
            ..Default::default()
        };
        assert!(!filters.matches(&game, None, None));
        filters.include_unknown_session = true;
        assert!(filters.matches(&game, None, None));
        let attrs = GameAttributes {
            session_minutes: Some(45),
            players: Some(4),
            tags: Some(vec!["calm".into()]),
            ..Default::default()
        };
        assert!(!filters.matches(&game, None, Some(&attrs)));
        filters.session_minutes = Some(60);
        assert!(filters.matches(&game, None, Some(&attrs)));
        assert_eq!(filters.preference_multiplier(&game, Some(&attrs)), 1.25);
    }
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
