use crate::{
    categories::GameAttributes, tr, DesktopDataState, ManualGameRecord, UiLang, WeightedPoolGame,
};
use dioxus::prelude::*;

#[derive(Clone)]
struct RemovedManual {
    index: usize,
    record: ManualGameRecord,
    played: bool,
    completed: bool,
    attributes: Option<GameAttributes>,
    collections: Vec<String>,
    incoming_links: Vec<String>,
}
#[derive(Clone, Copy)]
pub(crate) struct ManualControls {
    selected: Signal<Vec<String>>,
    undo: Signal<Vec<RemovedManual>>,
}
pub(crate) fn use_manual_controls() -> ManualControls {
    ManualControls {
        selected: use_signal(Vec::new),
        undo: use_signal(Vec::new),
    }
}
fn remove_manual(mut controls: ManualControls, mut data: DesktopDataState, ids: &[String]) {
    let originals = (data.manual_games)();
    let played = (data.played_ids)();
    let completed = (data.completed_ids)();
    let attributes = (data.category_overrides)();
    let collections = (data.collections.items)();
    let removed: Vec<_> = originals
        .iter()
        .enumerate()
        .filter(|(_, record)| ids.contains(&record.id))
        .map(|(index, record)| RemovedManual {
            index,
            record: record.clone(),
            played: played.contains(&record.id),
            completed: completed.contains(&record.id),
            attributes: attributes.get(&record.id).cloned(),
            incoming_links: attributes
                .iter()
                .filter(|(_, value)| value.linked_to.as_deref() == Some(&record.id))
                .map(|(id, _)| id.clone())
                .collect(),
            collections: collections
                .iter()
                .filter(|collection| collection.game_ids.contains(&record.id))
                .map(|collection| collection.id.clone())
                .collect(),
        })
        .collect();
    if removed.is_empty() {
        return;
    }
    (data.manual_games)
        .write()
        .retain(|record| !ids.contains(&record.id));
    (data.played_ids).write().retain(|id| !ids.contains(id));
    (data.completed_ids).write().retain(|id| !ids.contains(id));
    (data.category_overrides)
        .write()
        .retain(|id, _| !ids.contains(id));
    for value in data.category_overrides.write().values_mut() {
        if value
            .linked_to
            .as_ref()
            .is_some_and(|target| ids.contains(target))
        {
            value.linked_to = None;
        }
    }
    data.collections
        .items
        .write()
        .iter_mut()
        .for_each(|collection| collection.game_ids.retain(|id| !ids.contains(id)));
    controls.selected.write().retain(|id| !ids.contains(id));
    controls.undo.set(removed);
}
fn undo_remove(mut controls: ManualControls, mut data: DesktopDataState) {
    let removed = (controls.undo)();
    let mut records = (data.manual_games)();
    for item in removed {
        if records.iter().any(|record| record.id == item.record.id) {
            continue;
        }
        let id = item.record.id.clone();
        records.insert(item.index.min(records.len()), item.record);
        if item.played && (data.played_ids)().iter().all(|value| value != &id) {
            data.played_ids.write().push(id.clone());
        }
        if item.completed && (data.completed_ids)().iter().all(|value| value != &id) {
            data.completed_ids.write().push(id.clone());
        }
        if let Some(attributes) = item.attributes {
            data.category_overrides
                .write()
                .insert(id.clone(), attributes);
        }
        for alias in item.incoming_links {
            if let Some(value) = data.category_overrides.write().get_mut(&alias) {
                if value.linked_to.is_none() {
                    value.linked_to = Some(id.clone());
                }
            }
        }
        for collection in data
            .collections
            .items
            .write()
            .iter_mut()
            .filter(|collection| item.collections.contains(&collection.id))
        {
            if !collection.game_ids.contains(&id) {
                collection.game_ids.push(id.clone());
            }
        }
    }
    data.manual_games.set(records);
    controls.undo.set(Vec::new());
}
pub(crate) fn render_bulk(
    lang: UiLang,
    mut controls: ManualControls,
    data: DesktopDataState,
    games: &[&WeightedPoolGame],
) -> Element {
    let matching: Vec<_> = games
        .iter()
        .filter(|game| game.id.starts_with("manual:"))
        .map(|game| game.id.clone())
        .collect();
    let selected = (controls.selected)();
    let removed = (controls.undo)().len();
    rsx! {
        div{class:"button-row",
            button{class:"ghost",disabled:matching.is_empty(),onclick:move |_|controls.selected.set(matching.clone()),{tr(lang,"Select matching manual games","Seleccionar juegos manuales coincidentes")}}
            button{class:"ghost",disabled:selected.is_empty(),onclick:move |_|controls.selected.set(Vec::new()),{tr(lang,"Clear selection","Borrar selección")}}
            button{class:"ghost",disabled:selected.is_empty(),onclick:move |_|remove_manual(controls,data,&(controls.selected)()),{format!("{} ({})",tr(lang,"Remove selected manual games","Eliminar juegos manuales seleccionados"),selected.len())}}
            if removed>0{button{class:"ghost",onclick:move |_|undo_remove(controls,data),{format!("{} ({removed})",tr(lang,"Undo manual removal","Deshacer eliminación manual"))}}}
        }
    }
}
pub(crate) fn render_manual_row(
    lang: UiLang,
    mut controls: ManualControls,
    mut data: DesktopDataState,
    game: &WeightedPoolGame,
) -> Element {
    if !game.id.starts_with("manual:") {
        return rsx! {};
    }
    let id = game.id.clone();
    let remove_id = id.clone();
    let rename_id = id.clone();
    let rename_name = game.name.clone();
    let checked = (controls.selected)().contains(&id);
    rsx! {
        label{input{r#type:"checkbox","aria-label":format!("{} {}",tr(lang,"Select","Seleccionar"),game.display_name),checked,onchange:move |event|{
            let mut selected=controls.selected.write();selected.retain(|other|other!=&id);if event.checked(){selected.push(id.clone());}
        }}{tr(lang,"Select","Seleccionar")}}
        button{class:"ghost",onclick:move |_|{data.manual_edit_id.set(rename_id.clone());data.manual_edit_text.set(rename_name.clone());document::eval("requestAnimationFrame(()=>document.querySelector('[data-manual-rename]')?.focus());");},{tr(lang,"Rename","Renombrar")}}
        button{class:"ghost",onclick:move |_|remove_manual(controls,data,std::slice::from_ref(&remove_id)),{tr(lang,"Remove manual game","Eliminar juego manual")}}
    }
}
