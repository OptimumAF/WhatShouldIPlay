use dioxus::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use time::OffsetDateTime;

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

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum ExclusionReason {
    Collection,
    Scope,
    Availability,
    Platform,
    ContentType,
    Genre,
    PlayMode,
    Tag,
    Length,
    ReleaseDate,
    Price,
    SessionMinutes,
    Party,
    Players,
}
impl ExclusionReason {
    fn label(self, lang: UiLang) -> &'static str {
        match self {
            Self::Collection => tr(lang, "Collection", "Colección"),
            Self::Scope => tr(lang, "Library scope", "Ámbito"),
            Self::Availability => tr(lang, "Availability", "Disponibilidad"),
            Self::Platform => tr(lang, "Platform", "Plataforma"),
            Self::ContentType => tr(lang, "Games only", "Solo juegos"),
            Self::Genre => tr(lang, "Genre", "Género"),
            Self::PlayMode => tr(lang, "Play mode", "Modo de juego"),
            Self::Tag => tr(lang, "Tag", "Etiqueta"),
            Self::Length => tr(lang, "Completion time", "Duración total"),
            Self::ReleaseDate => tr(lang, "Release date", "Fecha de lanzamiento"),
            Self::Price => tr(lang, "Price", "Precio"),
            Self::SessionMinutes => tr(lang, "Session time", "Tiempo de sesión"),
            Self::Party => tr(lang, "Party", "Grupo"),
            Self::Players => tr(lang, "Players", "Jugadores"),
        }
    }
    fn remove(self, filters: &mut LocalFilters) {
        match self {
            Self::Collection => filters.collection_id = None,
            Self::Scope => filters.collection_scope = "any".into(),
            Self::Availability => filters.availability = "any".into(),
            Self::Platform => filters.platform = "any".into(),
            Self::ContentType => filters.games_only = false,
            Self::Genre => {
                filters.genres.clear();
                filters.tag = "any".into();
            }
            Self::PlayMode => {
                filters.play_modes.clear();
                filters.play_mode = "any".into();
            }
            Self::Tag => filters.metadata_tag.clear(),
            Self::Length => filters.length = "any".into(),
            Self::ReleaseDate => {
                filters.release_from.clear();
                filters.release_to.clear();
            }
            Self::Price => {
                filters.free_only = false;
                filters.max_price_usd = LocalFilters::default().max_price_usd;
            }
            Self::SessionMinutes => filters.session_minutes = None,
            Self::Party => filters.session_party = "any".into(),
            Self::Players => {
                filters.min_players = None;
                if filters.session_party == "group" {
                    filters.session_party = "any".into();
                }
            }
        }
    }
}
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct SessionChoices {
    session_minutes: Option<u32>,
    min_players: Option<u32>,
    preference_tag: String,
    collection_scope: String,
    collection_id: Option<String>,
    availability: String,
    session_party: String,
    include_unknown_session: bool,
    games_only: bool,
}
impl SessionChoices {
    fn from_filters(filters: &LocalFilters) -> Self {
        Self {
            session_minutes: filters.session_minutes,
            min_players: filters.min_players,
            preference_tag: filters.preference_tag.clone(),
            collection_scope: filters.collection_scope.clone(),
            collection_id: filters.collection_id.clone(),
            availability: filters.availability.clone(),
            session_party: filters.session_party.clone(),
            include_unknown_session: filters.include_unknown_session,
            games_only: filters.games_only,
        }
    }
    fn apply(&self, filters: &mut LocalFilters) {
        filters.session_minutes = self.session_minutes;
        filters.min_players = self.min_players;
        filters.preference_tag = self.preference_tag.clone();
        filters.collection_scope = self.collection_scope.clone();
        filters.collection_id = self.collection_id.clone();
        filters.availability = self.availability.clone();
        filters.session_party = self.session_party.clone();
        filters.include_unknown_session = self.include_unknown_session;
        filters.games_only = self.games_only;
    }
}
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct SessionDraft {
    baseline: SessionChoices,
    choices: SessionChoices,
}
impl SessionDraft {
    pub(crate) fn preview(&self, current: &LocalFilters) -> Option<LocalFilters> {
        if self.baseline != SessionChoices::from_filters(current) {
            return None;
        }
        let mut preview = current.clone();
        self.choices.apply(&mut preview);
        Some(preview)
    }
}
fn update_session(
    mut filters: Signal<LocalFilters>,
    draft: Option<Signal<Option<SessionDraft>>>,
    update: impl FnOnce(&mut SessionChoices),
) {
    let baseline = SessionChoices::from_filters(&filters());
    if let Some(mut draft) = draft {
        let mut pending = draft()
            .filter(|item| item.baseline == baseline)
            .unwrap_or_else(|| SessionDraft {
                baseline: baseline.clone(),
                choices: baseline,
            });
        update(&mut pending.choices);
        draft.set((pending.choices != pending.baseline).then_some(pending));
    } else {
        let mut choices = baseline;
        update(&mut choices);
        choices.apply(&mut filters.write());
    }
}
pub(crate) struct StagedPool {
    pub(crate) eligible: Vec<WeightedPoolGame>,
    pub(crate) reasons: BTreeMap<ExclusionReason, usize>,
    pub(crate) snoozed: usize,
    pub(crate) category_unknown: usize,
}
impl StagedPool {
    pub(crate) fn excluded(&self) -> usize {
        self.reasons.values().sum()
    }
}
pub(crate) fn stage_pool(
    pool: &[WeightedPoolGame],
    catalog: &[WeightedPoolGame],
    filters: &LocalFilters,
    attributes: &BTreeMap<String, GameAttributes>,
    members: Option<&HashSet<String>>,
    now: OffsetDateTime,
) -> StagedPool {
    let observed: HashMap<_, _> = catalog
        .iter()
        .map(|game| (game.id.as_str(), game))
        .collect();
    let mut stage = StagedPool {
        eligible: Vec::new(),
        reasons: BTreeMap::new(),
        snoozed: 0,
        category_unknown: 0,
    };
    let invalid = filters.invalid_range();
    for game in pool {
        let authored = attributes.get(&game.id);
        let source = observed.get(game.id.as_str()).copied();
        let reason = invalid.or_else(|| {
            if members.is_some_and(|ids| !ids.contains(&game.id)) {
                Some(ExclusionReason::Collection)
            } else {
                filters.first_exclusion(game, source, authored)
            }
        });
        if let Some(reason) = reason {
            *stage.reasons.entry(reason).or_default() += 1;
            if matches!(reason, ExclusionReason::Genre | ExclusionReason::PlayMode) {
                let categories = Categories::for_game(source.unwrap_or(game), authored);
                let unknown = if reason == ExclusionReason::Genre {
                    categories.unknown_for(&filters.selected_genres(), &[])
                } else {
                    categories.unknown_for(&[], &filters.selected_modes())
                };
                if unknown {
                    stage.category_unknown += 1;
                }
            }
        } else if crate::journal::snoozed(authored, now) {
            stage.snoozed += 1;
        } else {
            let mut entry = game.clone();
            entry.weight *= filters.preference_multiplier(game, authored);
            stage.eligible.push(entry);
        }
    }
    stage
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

    pub(crate) fn invalid_range(&self) -> Option<ExclusionReason> {
        if (!self.release_from.is_empty()
            && !crate::metadata_details::valid_date(&self.release_from))
            || (!self.release_to.is_empty()
                && !crate::metadata_details::valid_date(&self.release_to))
            || (!self.release_from.is_empty()
                && !self.release_to.is_empty()
                && self.release_from > self.release_to)
        {
            return Some(ExclusionReason::ReleaseDate);
        }
        if !self.max_price_usd.is_finite() || !(0.0..=120.0).contains(&self.max_price_usd) {
            return Some(ExclusionReason::Price);
        }
        if self
            .session_minutes
            .is_some_and(|value| value == 0 || value > 10080)
        {
            return Some(ExclusionReason::SessionMinutes);
        }
        if self.min_players.is_some_and(|value| {
            value == 0
                || value > 64
                || (self.session_party == "solo" && value > 1)
                || (self.session_party == "group" && value < 2)
        }) {
            return Some(ExclusionReason::Players);
        }
        None
    }
    pub(crate) fn matches(
        &self,
        game: &WeightedPoolGame,
        catalog_game: Option<&WeightedPoolGame>,
        category_overrides: Option<&GameAttributes>,
    ) -> bool {
        self.invalid_range()
            .or_else(|| self.first_exclusion(game, catalog_game, category_overrides))
            .is_none()
    }
    fn first_exclusion(
        &self,
        game: &WeightedPoolGame,
        catalog_game: Option<&WeightedPoolGame>,
        category_overrides: Option<&GameAttributes>,
    ) -> Option<ExclusionReason> {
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
        let in_collection = owned
            || installed
            || observed.source_ids.iter().any(|source| {
                matches!(
                    source,
                    SourceId::Manual | SourceId::SteamImport | SourceId::Scan
                )
            });
        if matches!(self.collection_scope.as_str(), "my-list" | "collection") && !in_collection
            || self.collection_scope == "discover" && in_collection
        {
            return Some(ExclusionReason::Scope);
        }
        if self.availability == "owned" && !owned || self.availability == "installed" && !installed
        {
            return Some(ExclusionReason::Availability);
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
            return Some(ExclusionReason::Platform);
        }
        use crate::contracts::GameContentTypeContract as Kind;
        let known: Vec<_> = metadata
            .iter()
            .filter_map(|item| item.content_type.as_ref())
            .filter(|kind| **kind != Kind::Unknown)
            .collect();
        if self.games_only
            && known.first().is_some_and(|first| {
                **first != Kind::Game && known.iter().all(|kind| kind == first)
            })
        {
            return Some(ExclusionReason::ContentType);
        }
        let categories = Categories::for_game(observed, category_overrides);
        if !categories.matches(
            &self.selected_genres(),
            &[],
            self.include_unknown_categories,
        ) {
            return Some(ExclusionReason::Genre);
        }
        if !categories.matches(&[], &self.selected_modes(), self.include_unknown_categories) {
            return Some(ExclusionReason::PlayMode);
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
                return Some(ExclusionReason::Tag);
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
                return Some(ExclusionReason::Length);
            }
        }
        if !self.release_from.is_empty() || !self.release_to.is_empty() {
            if !self.release_from.is_empty()
                && !self.release_to.is_empty()
                && self.release_from > self.release_to
            {
                return Some(ExclusionReason::ReleaseDate);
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
                return Some(ExclusionReason::ReleaseDate);
            }
        }
        let known_free = metadata.iter().any(|item| item.is_free == Some(true))
            && !metadata.iter().any(|item| item.is_free == Some(false));
        if !self.free_only && self.max_price_usd != 70.0 && !known_free {
            if !crate::metadata_details::known_usd(&metadata)
                .map_or(self.include_unknowns, |price| price <= self.max_price_usd)
            {
                return Some(ExclusionReason::Price);
            }
        }
        if self.free_only {
            let free: Vec<_> = metadata.iter().filter_map(|item| item.is_free).collect();
            if free.contains(&false) || (free.is_empty() && !self.include_unknowns) {
                return Some(ExclusionReason::Price);
            }
        }
        if let Some(maximum) = self.session_minutes {
            if !category_overrides
                .and_then(|value| value.session_minutes)
                .map_or(self.include_unknown_session, |minutes| minutes <= maximum)
            {
                return Some(ExclusionReason::SessionMinutes);
            }
        }
        if self.session_party == "solo"
            && !categories.matches(&[], &["single-player".into()], self.include_unknown_session)
        {
            return Some(ExclusionReason::Party);
        }
        if self.session_party == "group" && !categories.matches(&[], &["multiplayer".into()], true)
        {
            return Some(ExclusionReason::Party);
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
                return Some(ExclusionReason::Players);
            }
        }
        None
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
    data: crate::DesktopDataState,
    controls: crate::library_edit::ManualControls,
) -> Element {
    let value = (data.category_overrides)()
        .get(id)
        .cloned()
        .unwrap_or_default();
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
                        rsx!{label{class:"native-catalog-check",input{r#type:"checkbox",checked,onchange:move |event|{
                            crate::library_edit::edit_attributes(controls,data,lang,&key,|item|{
                                let values=item.platforms.get_or_insert_with(Vec::new);
                                values.retain(|value|value!=platform);
                                if event.checked(){values.push(platform.into());}
                            });
                        }}"{label}"}}
                    }
                }
            }
        }
        div {class:"filter-grid personal-evidence",
            label {span { {tr(lang,"My ownership confirmation","Mi confirmación de propiedad")} }
                select {value:"{owned}",onchange:move |event|{crate::library_edit::edit_attributes(controls,data,lang,&owned_id,|item|item.owned=match event.value().as_str(){"yes"=>Some(true),"no"=>Some(false),_=>None});},
                    option {value:"unknown",{tr(lang,"Unconfirmed","Sin confirmar")}}
                    option {value:"yes",{tr(lang,"Owned","Lo tengo")}}
                    option {value:"no",{tr(lang,"Not owned","No lo tengo")}}
                }
            }
            label {span { {tr(lang,"My installation confirmation","Mi confirmación de instalación")} }
                select {value:"{installed}",onchange:move |event|{crate::library_edit::edit_attributes(controls,data,lang,&installed_id,|item|item.installed=match event.value().as_str(){"yes"=>Some(true),"no"=>Some(false),_=>None});},
                    option {value:"unknown",{tr(lang,"Unconfirmed","Sin confirmar")}}
                    option {value:"yes",{tr(lang,"Installed","Instalado")}}
                    option {value:"no",{tr(lang,"Not installed","No instalado")}}
                }
            }
            label {span { {tr(lang,"My session estimate (minutes)","Mi estimación de sesión (minutos)")} }
                input{r#type:"number",min:"1",max:"10080",value:"{minutes}",oninput:move |event|{
                    let value=event.value();
                    if value.is_empty()||value.parse::<u32>().is_ok_and(|item|item>0&&item<=10080){crate::library_edit::edit_attributes(controls,data,lang,&minutes_id,|item|item.session_minutes=value.parse().ok());}
                }}
            }
            label {span { {tr(lang,"My supported player count","Número de jugadores según yo")} }
                input{r#type:"number",min:"1",max:"64",value:"{players}",oninput:move |event|{
                    let value=event.value();
                    if value.is_empty()||value.parse::<u32>().is_ok_and(|item|item>0&&item<=64){crate::library_edit::edit_attributes(controls,data,lang,&players_id,|item|item.players=value.parse().ok());}
                }}
            }
            label{span {{tr(lang,"My mood / energy tags (comma separated)","Mis etiquetas de ánimo o energía (separadas por comas)")}}
                input{value:"{tags}",onchange:move |event|{crate::library_edit::edit_attributes(controls,data,lang,&id,|item|{item.tags=Some(event.value().split(',').map(str::trim).filter(|value|!value.is_empty()).take(100).map(|value|value.chars().take(256).collect()).collect());});}}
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
    session_draft: Option<Signal<Option<SessionDraft>>>,
    session_preview_count: Option<usize>,
    eligible_count: usize,
    reason_counts: Option<&BTreeMap<ExclusionReason, usize>>,
) -> Element {
    let current = filters();
    let session = session_draft
        .and_then(|draft| draft().and_then(|item| item.preview(&current)))
        .unwrap_or_else(|| current.clone());
    let session_dirty =
        SessionChoices::from_filters(&session) != SessionChoices::from_filters(&current);
    let session_invalid = matches!(
        session.invalid_range(),
        Some(ExclusionReason::SessionMinutes | ExclusionReason::Players)
    );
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
    let session_minutes = session
        .session_minutes
        .map(|value| value.to_string())
        .unwrap_or_default();
    let min_players = session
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
            h2 { {if browsing {tr(lang,"Library constraints","Restricciones de biblioteca")}else{tr(lang,"Choose for tonight","Elige para esta noche")}} }
            if !browsing {
            {render_category_group(lang,tr(lang,"Genre","Género"),&taxonomy().genres,current.selected_genres(),move |values|{let mut state=filters.write();state.genres=values;state.tag="any".into();})}
            {render_category_group(lang,tr(lang,"Play mode","Modo de juego"),&taxonomy().play_modes,current.selected_modes(),move |values|{let mut state=filters.write();state.play_modes=values;state.play_mode="any".into();})}
            label { input {r#type:"checkbox",checked:current.include_unknown_categories,onchange:move |event|filters.write().include_unknown_categories=event.checked()} {tr(lang,"Include unknown categories","Incluir categorías desconocidas")} }
            p { class:"muted", {crate::localization::count_label(lang,unknown_count,"game has an unknown active category.","games have an unknown active category.","juego tiene una categoría activa desconocida.","juegos tienen una categoría activa desconocida.")} }
            }
            div { class: "filter-grid",
                label { span { {tr(lang,"Platform","Plataforma")} } select { value: "{current.platform}", onchange: move |event| filters.write().platform = event.value(), for (value, label) in platforms { option {value:"{value}", "{label}"} } } }
                label { span { {tr(lang,"Estimated game length","Duración estimada")} } select { value: "{current.length}", onchange: move |event| filters.write().length = event.value(), for (value, label) in lengths { option {value:"{value}", "{label}"} } } }
                label { span { {tr(lang,"Availability","Disponibilidad")} } select { value: "{session.availability}", onchange: move |event| update_session(filters,session_draft,|value|value.availability=event.value()), for (value, label) in availability { option {value:"{value}", "{label}"} } } }
                label {span {{tr(lang,"Source or user tag","Etiqueta de fuente o usuario")}} input{value:"{current.metadata_tag}",maxlength:"256",oninput:move |event|filters.write().metadata_tag=event.value()}}
                label {span {{tr(lang,"Release from","Lanzado desde")}} input{r#type:"date",value:"{current.release_from}",oninput:move |event|filters.write().release_from=event.value()}}
                label {span {{tr(lang,"Release through","Lanzado hasta")}} input{r#type:"date",value:"{current.release_to}",oninput:move |event|filters.write().release_to=event.value()}}
                label {span {{tr(lang,"Maximum USD (70 is unrestricted default)","Máximo USD (70 es valor sin límite)")}}input{r#type:"range",min:"0",max:"120",step:"1",value:"{current.max_price_usd}",oninput:move |event|{if let Ok(value)=event.value().parse::<f64>(){filters.write().max_price_usd=value;}}}strong{{format!("USD {}",crate::localization::decimal(lang,current.max_price_usd,0))}}}
                label { input { r#type:"checkbox", checked: current.free_only, onchange: move |event| filters.write().free_only = event.checked() } {tr(lang, "Free only", "Solo gratis")} }
                label { input { r#type:"checkbox", checked: current.include_unknowns, onchange: move |event| filters.write().include_unknowns = event.checked() } {tr(lang,"Include unknown metadata","Incluir datos desconocidos")} }
            }
            label {span { {tr(lang,"Named collection","Colección con nombre")} } select{
                value:session.collection_id.as_deref().unwrap_or(""),onchange:move |event|update_session(filters,session_draft,|value|value.collection_id=Some(event.value()).filter(|id|!id.is_empty())),
                option{value:"",{tr(lang,"Any collection","Cualquier colección")}}
                if let Some(id)=session.collection_id.as_deref(){if !collections.iter().any(|collection|collection.id==id){option{value:"{id}",{tr(lang,"Unavailable saved collection","Colección guardada no disponible")}}}}
                for collection in collections{option{value:"{collection.id}","{collection.name}"}}
            }}
            h3 { {tr(lang,"Session context","Contexto de sesión")} }
            p {class:"muted",{tr(lang,"Time and player count are hard constraints using your estimates. The mood tag adds 25% weight in weighted modes when it matches. Equal draws stay equal.","El tiempo y los jugadores son restricciones según tus estimaciones. La etiqueta de ánimo añade 25% de peso en modos ponderados. Las elecciones iguales no cambian.")}}
            div {class:"filter-grid",
                label {span {{tr(lang,"Time budget (minutes)","Tiempo disponible (minutos)")}}
                    input{r#type:"number",min:"1",max:"10080",value:"{session_minutes}",oninput:move |event|{let value=event.value();if value.is_empty()||value.parse::<u32>().is_ok_and(|item|item>0&&item<=10080){update_session(filters,session_draft,|choices|choices.session_minutes=value.parse().ok());}}}}
                label {span {{tr(lang,"Minimum players","Jugadores mínimos")}}
                    input{r#type:"number",min:"1",max:"64",value:"{min_players}",oninput:move |event|{let value=event.value();if value.is_empty()||value.parse::<u32>().is_ok_and(|item|item>0&&item<=64){update_session(filters,session_draft,|choices|choices.min_players=value.parse().ok());}}}}
                label{span {{tr(lang,"Mood / energy preference","Preferencia de ánimo o energía")}}input{value:"{session.preference_tag}",maxlength:"256",oninput:move |event|update_session(filters,session_draft,|choices|choices.preference_tag=event.value())}}
                label{span {{tr(lang,"Browse scope","Ámbito de búsqueda")}}select{value:"{session.collection_scope}",onchange:move |event|update_session(filters,session_draft,|choices|choices.collection_scope=event.value()),option{value:"any",{tr(lang,"Any","Cualquiera")}}option{value:"collection",{tr(lang,"My collection","Mi colección")}}option{value:"discover",{tr(lang,"Discover outside my collection","Descubrir fuera de mi colección")}}}}
            }
            div {class:"filter-grid",
                label {span {{tr(lang,"Party","Grupo")}}select{value:"{session.session_party}",onchange:move |event|update_session(filters,session_draft,|choices|{choices.session_party=event.value(); choices.min_players=if choices.session_party=="group"{Some(choices.min_players.unwrap_or(2).max(2))}else{None};}),option{value:"any",{tr(lang,"Any","Cualquiera")}}option{value:"solo",{tr(lang,"Solo","Solo")}}option{value:"group",{tr(lang,"Group","Grupo")}}}}
                label {input{r#type:"checkbox",checked:session.include_unknown_session,onchange:move |event|update_session(filters,session_draft,|choices|choices.include_unknown_session=event.checked())}{tr(lang,"Include unknown session/player data","Incluir datos de sesión y jugadores desconocidos")}}
                label {input{r#type:"checkbox",checked:session.games_only,onchange:move |event|update_session(filters,session_draft,|choices|choices.games_only=event.checked())}{tr(lang,"Games only (known game content)","Solo juegos (contenido conocido)")}}
            }
            if let Some(mut draft)=session_draft {
                if session_invalid { p {role:"alert",{tr(lang,"Check session minutes and number of players.","Comprueba los minutos y número de jugadores.")}} }
                p {role:"status",{if session_dirty{crate::localization::count_label(lang,session_preview_count.unwrap_or(eligible_count),"eligible game in preview","eligible games in preview","juego elegible en vista previa","juegos elegibles en vista previa")}else{crate::localization::count_label(lang,eligible_count,"eligible game","eligible games","juego elegible","juegos elegibles")}}}
                div{class:"button-row",
                    button{disabled:!session_dirty||session_invalid,onclick:move |_|{if let Some(next)=draft().and_then(|item|item.preview(&filters())){if !matches!(next.invalid_range(),Some(ExclusionReason::SessionMinutes|ExclusionReason::Players)){filters.set(next);draft.set(None);}}},{tr(lang,"Apply session choices","Aplicar opciones de sesión")}}
                    if session_dirty {button{class:"ghost",onclick:move |_|draft.set(None),{tr(lang,"Cancel session changes","Cancelar cambios de sesión")}}}
                }
            }
            button {class:"ghost",onclick:move |_|{SessionChoices::from_filters(&LocalFilters::default()).apply(&mut filters.write());if let Some(mut draft)=session_draft{draft.set(None);}},{tr(lang,"Reset session context","Restablecer contexto de sesión")}}
            if let Some(reason)=current.invalid_range(){
                p{role:"alert",{format!("{}: {}",tr(lang,"Invalid range","Intervalo inválido"),reason.label(lang))}}
            }
            if let Some(reasons)=reason_counts{
                div{class:"button-row",
                    for (reason,count) in reasons.iter().map(|(reason,count)|(*reason,*count)){
                        button{class:"ghost",onclick:move |_|reason.remove(&mut filters.write()),{format!("{} {} ({})",tr(lang,"Remove","Quitar"),reason.label(lang),crate::localization::count(lang,count))}}
                    }
                }
            }
            p { class: "muted", {format!("{}. {}",crate::localization::count_label(lang,excluded_count,"game excluded by your filters","games excluded by your filters","juego excluido por tus filtros","juegos excluidos por tus filtros"),tr(lang,"Platform and availability require evidence.","La plataforma y la disponibilidad requieren evidencia."))} }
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
    #[test]
    fn shared_session_fixture_reconciles_every_stage() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../tests/fixtures/session-decision-v1.json"
        ))
        .unwrap();
        let mut attributes = BTreeMap::new();
        let mut games = fixture["games"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| {
                let id = entry["id"].as_str().unwrap().to_string();
                attributes.insert(
                    id.clone(),
                    serde_json::from_value::<GameAttributes>(entry["attributes"].clone()).unwrap(),
                );
                let source = if entry["source"] == "manual" {
                    SourceId::Manual
                } else {
                    SourceId::Steamdb
                };
                WeightedPoolGame {
                    id,
                    display_name: entry["name"].as_str().unwrap().into(),
                    name: entry["name"].as_str().unwrap().into(),
                    source_ids: vec![source],
                    weight: 1.0,
                    metadata_observations: vec![SourceMetadataObservation {
                        source,
                        metadata: GameMetadata {
                            tags: serde_json::from_value(entry["tags"].clone()).ok(),
                            ..Default::default()
                        },
                    }],
                    ..Default::default()
                }
            })
            .collect::<Vec<_>>();
        games.sort_by(|a, b| a.id.cmp(&b.id));
        for case in fixture["cases"].as_array().unwrap() {
            let raw = &case["filters"];
            let filters = LocalFilters {
                session_party: raw["sessionParty"].as_str().unwrap_or("any").into(),
                session_minutes: raw["sessionMinutes"].as_u64().map(|value| value as u32),
                min_players: raw["minPlayers"].as_u64().map(|value| value as u32),
                include_unknown_session: raw["includeUnknownSession"].as_bool().unwrap_or(false),
                include_unknowns: raw["includeUnknowns"].as_bool().unwrap_or(false),
                availability: raw["availability"].as_str().unwrap_or("any").into(),
                release_from: raw["releaseFrom"].as_str().unwrap_or("").into(),
                release_to: raw["releaseTo"].as_str().unwrap_or("").into(),
                metadata_tag: raw["tag"].as_str().unwrap_or("").into(),
                ..Default::default()
            };
            let now = OffsetDateTime::parse(
                case["now"]
                    .as_str()
                    .unwrap_or(fixture["now"].as_str().unwrap()),
                &time::format_description::well_known::Rfc3339,
            )
            .unwrap();
            let stage = stage_pool(&games, &games, &filters, &attributes, None, now);
            let ids = |field: &str| {
                serde_json::from_value::<Vec<String>>(case[field].clone()).unwrap_or_default()
            };
            let history = ids("cooldown")
                .into_iter()
                .map(|id| crate::SpinHistoryItem {
                    id: Some(id),
                    ..Default::default()
                })
                .collect::<Vec<_>>();
            let derived = crate::engine::derive_selection_data(
                &stage.eligible,
                &history,
                history.len(),
                false,
                false,
                &ids("played"),
                &[],
            );
            let actual = derived
                .spin_pool
                .iter()
                .map(|game| game.id.clone())
                .collect::<Vec<_>>();
            assert_eq!(actual, ids("expected"), "{:?}", case["name"]);
            assert_eq!(
                vec![
                    stage.excluded(),
                    stage.snoozed,
                    derived.status_excluded_count,
                    derived.cooldown_excluded_count
                ],
                serde_json::from_value::<Vec<usize>>(case["excluded"].clone()).unwrap(),
                "{:?}",
                case["name"]
            );
            assert_eq!(
                actual.len()
                    + stage.excluded()
                    + stage.snoozed
                    + derived.status_excluded_count
                    + derived.cooldown_excluded_count,
                games.len()
            );
        }
    }
    #[test]
    fn session_draft_does_not_overwrite_other_filter_changes_and_reset_preserves_hard_rules() {
        let mut current = LocalFilters {
            platform: "windows".into(),
            genres: vec!["shooter".into()],
            session_minutes: Some(15),
            collection_id: Some("shelf".into()),
            availability: "owned".into(),
            games_only: true,
            ..Default::default()
        };
        let baseline = SessionChoices::from_filters(&current);
        let mut choices = baseline.clone();
        choices.session_minutes = Some(45);
        let draft = SessionDraft { baseline, choices };
        current.platform = "linux".into();
        let preview = draft.preview(&current).unwrap();
        assert_eq!(preview.session_minutes, Some(45));
        assert_eq!(preview.platform, "linux");
        assert_eq!(current.session_minutes, Some(15));
        current.session_minutes = Some(30);
        assert!(draft.preview(&current).is_none());
        SessionChoices::from_filters(&LocalFilters::default()).apply(&mut current);
        assert_eq!(current.platform, "linux");
        assert_eq!(current.genres, vec!["shooter"]);
        assert_eq!(current.collection_id, None);
        assert_eq!(current.availability, "any");
        assert!(!current.games_only);
    }
}
