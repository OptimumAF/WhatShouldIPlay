use std::{
    collections::{HashMap, HashSet},
    sync::OnceLock,
};

use dioxus::prelude::*;
use serde::{Deserialize, Serialize};

use crate::{tr, UiLang, WeightedPoolGame};

#[derive(Debug, Deserialize)]
pub(crate) struct Category {
    pub(crate) id: String,
    pub(crate) label: String,
    pub(crate) es: String,
    aliases: Vec<String>,
}
impl Category {
    fn label(&self, lang: UiLang) -> &str {
        match lang {
            UiLang::En => &self.label,
            UiLang::Es => &self.es,
        }
    }
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Taxonomy {
    version: u32,
    pub(crate) genres: Vec<Category>,
    pub(crate) play_modes: Vec<Category>,
}
pub(crate) fn taxonomy() -> &'static Taxonomy {
    static VALUE: OnceLock<Taxonomy> = OnceLock::new();
    VALUE.get_or_init(|| {
        let value: Taxonomy = serde_json::from_str(include_str!("../../../shared/categories.json"))
            .expect("shared taxonomy must parse");
        assert_eq!(value.version, 1);
        value
    })
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct GameAttributes {
    pub(crate) genres: Option<Vec<String>>,
    pub(crate) play_modes: Option<Vec<String>>,
    pub(crate) owned: Option<bool>,
    pub(crate) installed: Option<bool>,
    pub(crate) favorite: Option<bool>,
    pub(crate) enjoyed: Option<bool>,
    pub(crate) status: Option<String>,
    pub(crate) snooze_until: Option<String>,
    pub(crate) session_minutes: Option<u32>,
    pub(crate) players: Option<u32>,
    pub(crate) tags: Option<Vec<String>>,
    pub(crate) platforms: Option<Vec<String>>,
    pub(crate) updated_at: Option<String>,
    pub(crate) linked_to: Option<String>,
    pub(crate) cover: Option<String>,
}

fn normalized(value: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    value.nfkc().collect::<String>().trim().to_lowercase()
}
pub(crate) fn classify_genres(values: &[String]) -> HashSet<String> {
    static ALIASES: OnceLock<HashMap<String, String>> = OnceLock::new();
    classify(values, &taxonomy().genres, &ALIASES)
}
pub(crate) fn classify_modes(values: &[String]) -> HashSet<String> {
    static ALIASES: OnceLock<HashMap<String, String>> = OnceLock::new();
    classify(values, &taxonomy().play_modes, &ALIASES)
}
fn classify(
    values: &[String],
    categories: &[Category],
    slot: &OnceLock<HashMap<String, String>>,
) -> HashSet<String> {
    let aliases = slot.get_or_init(|| {
        categories
            .iter()
            .flat_map(|category| {
                std::iter::once(&category.id)
                    .chain(category.aliases.iter())
                    .map(|alias| (normalized(alias), category.id.clone()))
            })
            .collect()
    });
    values
        .iter()
        .filter_map(|value| aliases.get(&normalized(value)).cloned())
        .collect()
}
fn expand_modes(mut modes: HashSet<String>) -> HashSet<String> {
    if modes.contains("local-coop") || modes.contains("online-coop") {
        modes.insert("coop".into());
    }
    if modes.contains("coop") || modes.contains("competitive-multiplayer") {
        modes.insert("multiplayer".into());
    }
    modes
}

#[derive(Clone, Debug)]
pub(crate) struct Categories {
    pub(crate) genres: HashSet<String>,
    pub(crate) play_modes: HashSet<String>,
}
impl Categories {
    fn from_observations(
        tags: &[String],
        explicit_genres: Option<&[String]>,
        explicit_modes: Option<&[String]>,
        overrides: Option<&GameAttributes>,
    ) -> Self {
        let genres = overrides
            .and_then(|value| value.genres.as_deref())
            .or(explicit_genres)
            .unwrap_or(tags);
        let modes = overrides
            .and_then(|value| value.play_modes.as_deref())
            .or(explicit_modes)
            .unwrap_or(tags);
        Self {
            genres: classify_genres(genres),
            play_modes: classify_modes(modes),
        }
    }

    pub(crate) fn for_game(game: &WeightedPoolGame, overrides: Option<&GameAttributes>) -> Self {
        let mut categories = Self::direct_for_game(game, overrides);
        categories.play_modes = expand_modes(categories.play_modes);
        categories
    }

    // Editor selections show exact observed/override categories. Aggregate
    // membership belongs to matching, not to the stored user selection.
    pub(crate) fn direct_for_game(
        game: &WeightedPoolGame,
        overrides: Option<&GameAttributes>,
    ) -> Self {
        let tags: Vec<_> = game
            .metadata_observations
            .iter()
            .filter_map(|observation| observation.metadata.tags.as_ref())
            .flatten()
            .cloned()
            .collect();
        let genres: Vec<_> = game
            .metadata_observations
            .iter()
            .filter_map(|observation| observation.metadata.genres.as_ref())
            .flatten()
            .cloned()
            .collect();
        let modes: Vec<_> = game
            .metadata_observations
            .iter()
            .filter_map(|observation| observation.metadata.play_modes.as_ref())
            .flatten()
            .cloned()
            .collect();
        let explicit_genres = game
            .metadata_observations
            .iter()
            .any(|observation| observation.metadata.genres.is_some())
            .then_some(genres.as_slice());
        let explicit_modes = game
            .metadata_observations
            .iter()
            .any(|observation| observation.metadata.play_modes.is_some())
            .then_some(modes.as_slice());
        Self::from_observations(&tags, explicit_genres, explicit_modes, overrides)
    }

    pub(crate) fn for_metadata(metadata: &crate::GameMetadata) -> Self {
        Self::from_observations(
            metadata.tags.as_deref().unwrap_or_default(),
            metadata.genres.as_deref(),
            metadata.play_modes.as_deref(),
            None,
        )
    }

    pub(crate) fn unknown_for(&self, genres: &[String], modes: &[String]) -> bool {
        (!genres.is_empty() && self.genres.is_empty())
            || (!modes.is_empty() && self.play_modes.is_empty())
    }

    pub(crate) fn matches(
        &self,
        genres: &[String],
        modes: &[String],
        include_unknown: bool,
    ) -> bool {
        let group = |selected: &[String], known: &HashSet<String>| {
            selected.is_empty()
                || selected.iter().any(|id| known.contains(id))
                || (known.is_empty() && include_unknown)
        };
        group(genres, &self.genres) && group(modes, &self.play_modes)
    }
}

pub(crate) fn selected_labels(
    values: &[String],
    categories: &[Category],
    lang: UiLang,
) -> Vec<String> {
    categories
        .iter()
        .filter(|item| values.contains(&item.id))
        .map(|item| item.label(lang).to_string())
        .collect()
}

pub(crate) fn render_category_group(
    lang: UiLang,
    title: &str,
    choices: &'static [Category],
    selected: Vec<String>,
    change: impl FnMut(Vec<String>) + Clone + 'static,
) -> Element {
    rsx! {
        details {class:"category-picker",
            summary { "{title} · " {if selected.is_empty(){tr(lang,"Any","Cualquiera").to_string()}else{selected_labels(&selected,choices,lang).join(", ")}} }
            fieldset {
                legend { "{title}" }
                div {class:"category-options",
                    for category in choices {
                        {
                            let id = category.id.clone();
                            let checked = selected.contains(&id);
                            let current = selected.clone();
                            let mut callback=change.clone();
                            rsx! {
                                label { key:"{id}", input {r#type:"checkbox",checked,onchange:move |event|{
                                    let mut next=current.clone();
                                    next.retain(|value|value!=&id);
                                    if event.checked(){next.push(id.clone());}
                                    callback(next);
                                }} "{category.label(lang)}" }
                            }
                        }
                    }
                }
            }
        }
        div {class:"category-chips",
            for category in choices.iter().filter(|category|selected.contains(&category.id)) {
                {
                    let id=category.id.clone();
                    let current=selected.clone();
                    let mut callback=change.clone();
                    rsx! {button {class:"ghost", onclick:move |_|{
                        let mut next=current.clone();next.retain(|value|value!=&id);callback(next);
                    }, {format!("{} ×",category.label(lang))}}}
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[derive(Deserialize)]
    struct Fixture {
        games: Vec<FixtureGame>,
        cases: Vec<FixtureCase>,
    }
    #[derive(Deserialize)]
    struct FixtureGame {
        id: String,
        tags: Vec<String>,
        overrides: Option<GameAttributes>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct FixtureCase {
        name: String,
        genres: Vec<String>,
        play_modes: Vec<String>,
        include_unknown_categories: bool,
        eligible_ids: Vec<String>,
    }
    #[test]
    fn golden_category_filters_agree_with_shared_fixture() {
        let fixture: Fixture = serde_json::from_str(include_str!(
            "../../../tests/fixtures/category-selection-v1.json"
        ))
        .unwrap();
        for case in fixture.cases {
            let eligible: Vec<_> = fixture
                .games
                .iter()
                .filter(|game| {
                    let mut categories = Categories::from_observations(
                        &game.tags,
                        None,
                        None,
                        game.overrides.as_ref(),
                    );
                    categories.play_modes = expand_modes(categories.play_modes);
                    categories.matches(
                        &case.genres,
                        &case.play_modes,
                        case.include_unknown_categories,
                    )
                })
                .map(|game| game.id.clone())
                .collect();
            assert_eq!(eligible, case.eligible_ids, "{}", case.name);
        }
    }
}
