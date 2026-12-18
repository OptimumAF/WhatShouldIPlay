use crate::{filters::LocalFilters, tr, UiLang};
use dioxus::prelude::*;
use rand::RngExt;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Collection {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) game_ids: Vec<String>,
}
#[derive(Clone, Copy)]
pub(crate) struct CollectionState {
    pub(crate) items: Signal<Vec<Collection>>,
    selected: Signal<String>,
    name: Signal<String>,
    removed: Signal<Option<Collection>>,
    message: Signal<String>,
}
pub(crate) fn use_collection_state(items: Vec<Collection>) -> CollectionState {
    CollectionState {
        items: use_signal(|| items),
        selected: use_signal(String::new),
        name: use_signal(String::new),
        removed: use_signal(|| None),
        message: use_signal(String::new),
    }
}
pub(crate) fn contains(items: &[Collection], selected: Option<&str>, id: &str) -> bool {
    selected.is_none_or(|selected| {
        items
            .iter()
            .find(|collection| collection.id == selected)
            .is_some_and(|collection| collection.game_ids.iter().any(|game| game == id))
    })
}

pub(crate) fn render_tools(
    lang: UiLang,
    mut state: CollectionState,
    mut library: Signal<LocalFilters>,
    mut tonight: Signal<LocalFilters>,
) -> Element {
    let items = (state.items)();
    let selected = (state.selected)();
    let name = (state.name)();
    let message = (state.message)();
    let current = items
        .iter()
        .find(|collection| collection.id == selected)
        .cloned();
    rsx! {
        section {class:"panel",
            h2 { {tr(lang,"Saved collections","Colecciones guardadas")} }
            p{class:"muted",{tr(lang,"Create a named list, then add or remove exact game IDs from Library rows. Apply a collection filter explicitly.","Crea una lista con nombre y añade o elimina juegos por ID exacto desde la Biblioteca. Aplica un filtro de colección explícitamente.")}}
            div{class:"input-grid",
                label{span{{tr(lang,"Collection","Colección")}}select{value:"{selected}",onchange:move |event|{
                    let id=event.value();let name=(state.items)().iter().find(|item|item.id==id).map(|item|item.name.clone()).unwrap_or_default();
                    state.selected.set(id);state.name.set(name);
                },option{value:"",{tr(lang,"Choose collection","Elegir colección")}}for item in items.iter(){option{value:"{item.id}","{item.name}"}}}}
                label{span{{tr(lang,"Collection name","Nombre de colección")}}input{value:"{name}",maxlength:"100",oninput:move |event|state.name.set(event.value())}}
            }
            div{class:"button-row",
                button{disabled:name.trim().is_empty()||items.len()>=1000,onclick:move |_|{
                    let name=(state.name)().trim().to_string();
                    if name.is_empty()||(state.items)().iter().any(|item|item.name.eq_ignore_ascii_case(&name)){
                        state.message.set(tr(lang,"Choose a unique collection name.","Elige un nombre único.").into());return;
                    }
                    let id=format!("collection:{:032x}",rand::rng().random::<u128>());
                    state.items.write().push(Collection{id:id.clone(),name,game_ids:Vec::new()});
                    state.selected.set(id);state.message.set(tr(lang,"Collection created.","Colección creada.").into());
                },{tr(lang,"Create collection","Crear colección")}}
                if let Some(current)=current{
                    {
                        let rename=current.id.clone();let remove=current.id.clone();let browse=current.id.clone();let choose=current.id.clone();
                        rsx!{
                            button {class:"ghost",onclick:move |_|{
                                let name=(state.name)().trim().to_string();
                                if name.is_empty()||(state.items)().iter().any(|item|item.id!=rename&&item.name.eq_ignore_ascii_case(&name)){state.message.set(tr(lang,"Choose a unique collection name.","Elige un nombre único.").into());return;}
                                if let Some(item)=state.items.write().iter_mut().find(|item|item.id==rename){item.name=name;}
                            },{tr(lang,"Rename collection","Renombrar colección")}}
                            button {class:"ghost",onclick:move |_|{
                                if let Some(item)=(state.items)().iter().find(|item|item.id==remove).cloned(){state.removed.set(Some(item));state.items.write().retain(|item|item.id!=remove);state.selected.set(String::new());state.name.set(String::new());}
                            },{tr(lang,"Remove collection","Eliminar colección")}}
                            button {class:"ghost",onclick:move |_|library.write().collection_id=Some(browse.clone()),{tr(lang,"Browse this collection","Explorar esta colección")}}
                            button {class:"ghost",onclick:move |_|tonight.write().collection_id=Some(choose.clone()),{tr(lang,"Use collection for Tonight","Usar colección esta noche")}}
                            p {class:"muted",{format!("{} {}",current.game_ids.len(),tr(lang,"saved IDs","IDs guardados"))}}
                        }
                    }
                }
                if (state.removed)().is_some(){button{class:"ghost",onclick:move |_|{if let Some(item)=(state.removed)(){if !(state.items)().iter().any(|other|other.id==item.id){state.items.write().push(item);}state.removed.set(None);}},{tr(lang,"Undo collection removal","Deshacer eliminación de colección")}}}
            }
            p {role:"status","{message}"}
        }
    }
}
pub(crate) fn render_membership(lang: UiLang, mut state: CollectionState, id: &str) -> Element {
    let selected = (state.selected)();
    let items = (state.items)();
    let Some(collection) = items.iter().find(|item| item.id == selected) else {
        return rsx! {};
    };
    let member = collection.game_ids.iter().any(|item| item == id);
    let name = collection.name.clone();
    let id = id.to_string();
    rsx! {button {class:"ghost","aria-pressed":member,onclick:move |_|{
        if let Some(item)=state.items.write().iter_mut().find(|item|item.id==selected){
            if item.game_ids.contains(&id){item.game_ids.retain(|other|other!=&id);}
            else if item.game_ids.len()<100000{item.game_ids.push(id.clone());}
        }
    }, {format!("{} {}",if member{tr(lang,"Remove from","Quitar de")}else{tr(lang,"Add to","Añadir a")},name)}}}
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn named_collection_matches_only_exact_ids_and_missing_collection_stays_empty() {
        let items = [Collection {
            id: "collection:one".into(),
            name: "Shelf".into(),
            game_ids: vec!["manual:alpha".into()],
        }];
        assert!(contains(&items, Some("collection:one"), "manual:alpha"));
        assert!(!contains(&items, Some("collection:one"), "manual:beta"));
        assert!(!contains(
            &items,
            Some("collection:missing"),
            "manual:alpha"
        ));
        assert!(contains(&items, None, "manual:beta"));
    }
}
