use crate::{
    apply_local_settings, capture_local_settings, tr, DesktopDataState, DesktopSettingsState,
    LocalSettings, UiLang,
};
use dioxus::prelude::*;
use rand::RngExt;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct LocalProfile {
    pub(crate) id: String,
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) updated_at: String,
    pub(crate) settings: LocalSettings,
}

#[derive(Clone, Copy)]
pub(crate) struct ProfileState {
    pub(crate) items: Signal<Vec<LocalProfile>>,
    pub(crate) active: Signal<Option<String>>,
    selected: Signal<String>,
    name: Signal<String>,
    deleted: Signal<Option<LocalProfile>>,
    message: Signal<String>,
}

pub(crate) fn use_profile_state(items: Vec<LocalProfile>, active: Option<String>) -> ProfileState {
    ProfileState {
        items: use_signal(|| items),
        selected: use_signal(|| active.clone().unwrap_or_default()),
        active: use_signal(|| active),
        name: use_signal(String::new),
        deleted: use_signal(|| None),
        message: use_signal(String::new),
    }
}

pub(crate) fn render_profiles(
    lang: UiLang,
    mut profiles: ProfileState,
    data: DesktopDataState,
    settings: DesktopSettingsState,
) -> Element {
    let records = (profiles.items)();
    let selected = (profiles.selected)();
    let selected_record = records
        .iter()
        .find(|profile| profile.id == selected)
        .cloned();
    let name = (profiles.name)();
    let active_id = (profiles.active)();
    let active = records
        .iter()
        .find(|profile| Some(profile.id.as_str()) == active_id.as_deref())
        .map(|profile| profile.name.as_str())
        .unwrap_or_else(|| tr(lang, "No profile applied", "Sin perfil aplicado"));
    let message = (profiles.message)();
    let save_enabled = !name.trim().is_empty() && records.len() < 100;
    rsx! {
        section {class:"panel",
            h2 { {tr(lang,"Local profiles","Perfiles locales")} }
            p { class:"muted", {format!("{} {}",tr(lang,"Applied:", "Aplicado:"),active)} }
            p { class:"muted", {tr(lang,"Save the current source, selection, filter and display settings under a name. Your game library and journal stay shared on this device.","Guarda las fuentes, reglas, filtros y aspecto actuales con un nombre. Tu biblioteca y diario siguen compartidos en este dispositivo.")} }
            div {class:"input-grid",
                label {span { {tr(lang,"Saved profile","Perfil guardado")} }
                    select {
                        value:"{selected}",
                        onchange: move |event| {
                            let id = event.value();
                            let name = (profiles.items)().iter().find(|profile| profile.id == id).map(|profile|profile.name.clone()).unwrap_or_default();
                            profiles.selected.set(id);
                            profiles.name.set(name);
                        },
                        option {value:"", {tr(lang,"Choose profile","Elegir perfil")} }
                        for profile in records.iter() { option {value:"{profile.id}", "{profile.name}"} }
                    }
                }
                label {
                    span { {tr(lang,"Profile name","Nombre del perfil")} }
                    input {value:"{name}", maxlength:"100", oninput:move |event| profiles.name.set(event.value())}
                }
            }
            div {class:"button-row",
                button {
                    disabled: !save_enabled,
                    onclick: move |_| {
                        let name = (profiles.name)().trim().to_string();
                        if name.is_empty() || (profiles.items)().iter().any(|profile| profile.name.eq_ignore_ascii_case(&name)) {
                            profiles.message.set(tr(lang,"Choose a unique profile name.","Elige un nombre de perfil único.").into());
                            return;
                        }
                        let id = format!("profile:{:032x}",rand::rng().random::<u128>());
                        profiles.items.write().push(LocalProfile {id:id.clone(),name,updated_at:crate::current_timestamp(),settings:capture_local_settings(data,settings)});
                        profiles.selected.set(id.clone());
                        profiles.active.set(Some(id));
                        profiles.message.set(tr(lang,"Profile saved.","Perfil guardado.").into());
                    },
                    {tr(lang,"Save new profile","Guardar nuevo perfil")}
                }
                if let Some(profile) = selected_record {
                    {
                        let apply_profile=profile.clone();
                        let update_id=profile.id.clone();
                        let remove_id=profile.id.clone();
                        rsx! {
                            button { class:"ghost", onclick:move |_| {
                                apply_local_settings(data,settings,apply_profile.settings.clone());
                                profiles.active.set(Some(apply_profile.id.clone()));
                                profiles.message.set(tr(lang,"Profile applied.","Perfil aplicado.").into());
                            }, {tr(lang,"Apply profile","Aplicar perfil")} }
                            button { class:"ghost", onclick:move |_| {
                                let name=(profiles.name)().trim().to_string();
                                if name.is_empty() || (profiles.items)().iter().any(|item| item.id != update_id && item.name.eq_ignore_ascii_case(&name)) {
                                    profiles.message.set(tr(lang,"Choose a unique profile name.","Elige un nombre de perfil único.").into());
                                    return;
                                }
                                if let Some(item)=profiles.items.write().iter_mut().find(|item|item.id==update_id) {
                                    item.name=name;
                                    item.updated_at=crate::current_timestamp();
                                    item.settings=capture_local_settings(data,settings);
                                }
                                profiles.message.set(tr(lang,"Selected profile updated.","Perfil seleccionado actualizado.").into());
                            }, {tr(lang,"Update name and settings","Actualizar nombre y ajustes")} }
                            button { class:"ghost", onclick:move |_| {
                                if let Some(item)=(profiles.items)().iter().find(|item|item.id==remove_id).cloned() {
                                    profiles.deleted.set(Some(item));
                                    profiles.items.write().retain(|item|item.id!=remove_id);
                                    if (profiles.active)().as_deref()==Some(&remove_id){profiles.active.set(None);}
                                    profiles.selected.set(String::new());
                                    profiles.name.set(String::new());
                                }
                            }, {tr(lang,"Remove profile","Eliminar perfil")} }
                        }
                    }
                }
                if (profiles.deleted)().is_some() {
                    button {class:"ghost",onclick:move |_| {
                        if let Some(item)=(profiles.deleted)() {
                            if !(profiles.items)().iter().any(|profile|profile.id==item.id){
                                profiles.items.write().push(item);
                            }
                            profiles.deleted.set(None);
                        }
                    }, {tr(lang,"Undo removal","Deshacer eliminación")} }
                }
            }
            p {role:"status", "{message}"}
        }
    }
}
