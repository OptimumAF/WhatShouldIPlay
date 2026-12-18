use crate::{categories::GameAttributes, collections::Collection, tr, UiLang, WeightedPoolGame};
use dioxus::prelude::*;
use std::collections::{BTreeMap, HashSet};

pub(crate) fn canonical_identity(
    id: &str,
    attributes: &BTreeMap<String, GameAttributes>,
) -> String {
    let mut current = id;
    let mut visited = HashSet::new();
    while let Some(target) = attributes
        .get(current)
        .and_then(|value| value.linked_to.as_deref())
    {
        if !visited.insert(current) {
            return id.to_string();
        }
        current = target;
    }
    current.to_string()
}
pub(crate) fn canonical_ids(
    ids: &[String],
    attributes: &BTreeMap<String, GameAttributes>,
) -> Vec<String> {
    let mut result: Vec<_> = ids
        .iter()
        .map(|id| canonical_identity(id, attributes))
        .collect();
    result.sort();
    result.dedup();
    result
}
pub(crate) fn collection_members(
    collections: &[Collection],
    selected: Option<&str>,
    attributes: &BTreeMap<String, GameAttributes>,
) -> Option<HashSet<String>> {
    selected.map(|selected| {
        collections
            .iter()
            .find(|collection| collection.id == selected)
            .map(|collection| {
                collection
                    .game_ids
                    .iter()
                    .map(|id| canonical_identity(id, attributes))
                    .collect()
            })
            .unwrap_or_default()
    })
}
fn overlay_attributes(mut existing: GameAttributes, newer: &GameAttributes) -> GameAttributes {
    macro_rules! overlay {($($field:ident),*) => { $(if newer.$field.is_some(){existing.$field=newer.$field.clone();})* }}
    overlay!(
        genres,
        play_modes,
        owned,
        installed,
        favorite,
        enjoyed,
        status,
        snooze_until,
        session_minutes,
        players,
        tags,
        platforms,
        updated_at,
        cover
    );
    existing.linked_to = None;
    existing
}
pub(crate) fn canonical_attributes(
    attributes: &BTreeMap<String, GameAttributes>,
) -> BTreeMap<String, GameAttributes> {
    let mut result = BTreeMap::new();
    for (id, value) in attributes {
        let target = canonical_identity(id, attributes);
        if target != *id {
            let current = result.remove(&target).unwrap_or_default();
            result.insert(target, overlay_attributes(current, value));
        }
    }
    for (id, value) in attributes {
        if canonical_identity(id, attributes) == *id {
            let current = result.remove(id).unwrap_or_default();
            result.insert(id.clone(), overlay_attributes(current, value));
        }
    }
    result
}
pub(crate) fn canonical_observations(
    games: &[WeightedPoolGame],
    attributes: &BTreeMap<String, GameAttributes>,
) -> Vec<WeightedPoolGame> {
    let mut output = BTreeMap::<String, WeightedPoolGame>::new();
    for game in games {
        let id = canonical_identity(&game.id, attributes);
        let entry = output.entry(id.clone()).or_insert_with(|| {
            let mut value = game.clone();
            value.id = id.clone();
            value
        });
        if game.id == id {
            entry.name = game.name.clone();
            entry.display_name = game.display_name.clone();
        }
        for source in &game.source_ids {
            if !entry.source_ids.contains(source) {
                entry.source_ids.push(*source);
                entry.sources.push(source.display_label().into());
            }
        }
        for evidence in &game.scan_evidence {
            if !entry.scan_evidence.contains(evidence) {
                entry.scan_evidence.push(*evidence);
            }
        }
        for observation in &game.metadata_observations {
            if !entry.metadata_observations.contains(observation) {
                entry.metadata_observations.push(observation.clone());
            }
        }
    }
    output.into_values().collect()
}

pub(crate) fn render_link_editor(
    lang: UiLang,
    game: &WeightedPoolGame,
    catalog: &[WeightedPoolGame],
    attributes: Signal<BTreeMap<String, GameAttributes>>,
    mut pending: Signal<String>,
    on_change: impl Fn(&str, Option<String>) -> bool + Clone + 'static,
) -> Element {
    if !game.id.starts_with("manual:") {
        return rsx! {};
    }
    let current = attributes()
        .get(&game.id)
        .and_then(|value| value.linked_to.clone());
    let candidates: Vec<_> = catalog
        .iter()
        .filter(|other| {
            !other.id.starts_with("manual:")
                && !other.id.starts_with("scan:")
                && !other.id.starts_with("source:scan:")
                && other.name.eq_ignore_ascii_case(&game.name)
        })
        .cloned()
        .collect();
    let selected = pending();
    let candidate_exists = candidates.iter().any(|other| other.id == selected);
    let id = game.id.clone();
    let unlink_id = id.clone();
    let unlink = on_change.clone();
    let candidate_ids: HashSet<_> = candidates.iter().map(|game| game.id.clone()).collect();
    rsx! {
        section {class:"identity-review",
            h3 { {tr(lang,"Duplicate identity review","Revisión de identidad duplicada")} }
            if let Some(target)=current{
                p{class:"muted",{format!("{} {}",tr(lang,"Linked to", "Vinculado a"),catalog.iter().find(|other|other.id==target).map(|other|other.display_name.as_str()).unwrap_or_else(||tr(lang,"Unavailable provider entry","Entrada de proveedor no disponible")))}}
                button{class:"ghost",onclick:move |_|{unlink(&unlink_id,None);}, {tr(lang,"Unlink identities","Desvincular identidades")}}
            }else if candidates.is_empty(){
                p{class:"muted",{tr(lang,"No matching provider title is loaded. This manual ID stays distinct.","No hay un título de proveedor coincidente. Este ID manual sigue siendo distinto.")}}
            }else{
                p {class:"muted",{tr(lang,"Review matching provider entries. Link only if they represent the same game. Both records and your original history remain available; choosing uses one canonical identity.","Revisa las entradas coincidentes. Vincula solo si representan el mismo juego. Se conservan ambos registros y el historial; la elección usa una identidad canónica.")}}
                label{span{{tr(lang,"Review exact provider entry","Revisar entrada exacta")}}
                    select{value:if candidate_exists{selected.as_str()}else{""},onchange:move |event|pending.set(event.value()),
                        option{value:"",{tr(lang,"Choose provider identity","Elegir identidad de proveedor")}}
                        for other in candidates.iter(){option{value:"{other.id}",{format!("{} — {} ({})",other.display_name,crate::localize_source_chain(lang,&other.sources.join(" + ")),other.id)}}}
                    }
                }
                button{class:"ghost",disabled:!candidate_exists,onclick:move |_|{
                    let target=pending();
                    if !candidate_ids.contains(&target){return;}
                    if on_change(&id,Some(target)){pending.set(String::new());}
                },{tr(lang,"Confirm identity link","Confirmar vínculo de identidad")}}
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explicit_links_are_reversible_and_canonicalize_relationships_without_title_guess() {
        let mut attrs = BTreeMap::from([(
            "manual:one".into(),
            GameAttributes {
                linked_to: Some("steam:1".into()),
                genres: Some(vec!["shooter".into()]),
                ..Default::default()
            },
        )]);
        attrs.insert(
            "steam:1".into(),
            GameAttributes {
                favorite: Some(true),
                ..Default::default()
            },
        );
        assert_eq!(canonical_identity("manual:one", &attrs), "steam:1");
        assert_eq!(canonical_identity("steam:2", &attrs), "steam:2");
        let canonical = canonical_attributes(&attrs);
        assert_eq!(canonical["steam:1"].genres, Some(vec!["shooter".into()]));
        assert_eq!(canonical["steam:1"].favorite, Some(true));
        assert_eq!(
            canonical_ids(&["manual:one".into(), "steam:1".into()], &attrs),
            ["steam:1"]
        );
        attrs.get_mut("manual:one").unwrap().linked_to = None;
        assert_eq!(canonical_identity("manual:one", &attrs), "manual:one");
        assert_eq!(attrs["manual:one"].genres, Some(vec!["shooter".into()]));
    }
}
