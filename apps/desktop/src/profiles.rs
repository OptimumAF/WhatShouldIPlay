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

const MAX_PROFILES: usize = 100;

fn name_key(name: &str) -> String {
    name.trim().to_lowercase()
}

fn profile_display_name(profile: &LocalProfile, records: &[LocalProfile]) -> String {
    let key = name_key(&profile.name);
    if records
        .iter()
        .any(|other| other.id != profile.id && name_key(&other.name) == key)
    {
        format!("{} · {}", profile.name, profile.id)
    } else {
        profile.name.clone()
    }
}

fn save_active_settings(
    records: &mut [LocalProfile],
    active: Option<&str>,
    current: &LocalSettings,
    timestamp: &str,
) {
    if let Some(profile) = records
        .iter_mut()
        .find(|profile| Some(profile.id.as_str()) == active)
    {
        if profile.settings != *current {
            profile.settings = current.clone();
            profile.updated_at = timestamp.to_string();
        }
    }
}

fn switch_profile(
    records: &mut [LocalProfile],
    active: Option<&str>,
    target: &str,
    current: &LocalSettings,
    timestamp: &str,
) -> Option<LocalSettings> {
    if !records.iter().any(|profile| profile.id == target) {
        return None;
    }
    save_active_settings(records, active, current, timestamp);
    records
        .iter()
        .find(|profile| profile.id == target)
        .map(|profile| profile.settings.clone())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CreateProfileError {
    Name,
    Limit,
    MissingSource,
}

fn create_profile(
    records: &mut Vec<LocalProfile>,
    active: Option<&str>,
    current: &LocalSettings,
    id: String,
    name: String,
    duplicate_id: Option<&str>,
    timestamp: &str,
) -> Result<LocalSettings, CreateProfileError> {
    let name = name.trim().to_string();
    if records.len() >= MAX_PROFILES {
        return Err(CreateProfileError::Limit);
    }
    if name.is_empty()
        || records
            .iter()
            .any(|profile| name_key(&profile.name) == name_key(&name) || profile.id == id)
    {
        return Err(CreateProfileError::Name);
    }
    if duplicate_id.is_some_and(|id| !records.iter().any(|profile| profile.id == id)) {
        return Err(CreateProfileError::MissingSource);
    }
    save_active_settings(records, active, current, timestamp);
    let settings = duplicate_id
        .and_then(|source| records.iter().find(|profile| profile.id == source))
        .map(|profile| profile.settings.clone())
        .unwrap_or_else(|| current.clone());
    records.push(LocalProfile {
        id,
        name,
        updated_at: timestamp.to_string(),
        settings: settings.clone(),
    });
    Ok(settings)
}

fn profile_create_error(error: CreateProfileError, lang: UiLang) -> &'static str {
    match error {
        CreateProfileError::Name => tr(
            lang,
            "Choose a unique profile name.",
            "Elige un nombre de perfil único.",
        ),
        CreateProfileError::Limit => tr(
            lang,
            "Up to 100 profiles are supported.",
            "Se admiten hasta 100 perfiles.",
        ),
        CreateProfileError::MissingSource => tr(
            lang,
            "The selected profile is unavailable.",
            "El perfil seleccionado no está disponible.",
        ),
    }
}

#[derive(Clone, Copy, Default)]
enum ProfileMessage {
    #[default]
    Idle,
    Saved,
    Applied,
    Duplicated,
    Updated,
    Removed,
    Restored,
    Error(CreateProfileError),
}
impl ProfileMessage {
    fn label(self, lang: UiLang) -> &'static str {
        match self {
            Self::Idle => "",
            Self::Saved => tr(lang, "Profile saved.", "Perfil guardado."),
            Self::Applied => tr(lang, "Profile applied.", "Perfil aplicado."),
            Self::Duplicated => tr(lang, "Profile duplicated.", "Perfil duplicado."),
            Self::Updated => tr(
                lang,
                "Selected profile updated.",
                "Perfil seleccionado actualizado.",
            ),
            Self::Removed => tr(lang, "Profile removed.", "Perfil eliminado."),
            Self::Restored => tr(lang, "Profile restored.", "Perfil restaurado."),
            Self::Error(error) => profile_create_error(error, lang),
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) struct ProfileState {
    pub(crate) items: Signal<Vec<LocalProfile>>,
    pub(crate) active: Signal<Option<String>>,
    selected: Signal<String>,
    name: Signal<String>,
    deleted: Signal<Option<LocalProfile>>,
    message: Signal<ProfileMessage>,
}

pub(crate) fn use_profile_state(items: Vec<LocalProfile>, active: Option<String>) -> ProfileState {
    let selected = active.clone().unwrap_or_default();
    let name = items
        .iter()
        .find(|profile| profile.id == selected)
        .map(|profile| profile.name.clone())
        .unwrap_or_default();
    ProfileState {
        items: use_signal(|| items),
        selected: use_signal(|| selected),
        active: use_signal(|| active),
        name: use_signal(|| name),
        deleted: use_signal(|| None),
        message: use_signal(ProfileMessage::default),
    }
}

pub(crate) fn render_profiles(
    lang: UiLang,
    mut profiles: ProfileState,
    data: DesktopDataState,
    settings: DesktopSettingsState,
) -> Element {
    let records = (profiles.items)();
    let requested_selection = (profiles.selected)();
    let selected = if records
        .iter()
        .any(|profile| profile.id == requested_selection)
    {
        requested_selection
    } else {
        String::new()
    };
    let selected_record = records
        .iter()
        .find(|profile| profile.id == selected)
        .cloned();
    let name = (profiles.name)();
    let active_id = (profiles.active)();
    let active_record = records
        .iter()
        .find(|profile| Some(profile.id.as_str()) == active_id.as_deref());
    let active = active_record
        .map(|profile| profile_display_name(profile, &records))
        .unwrap_or_else(|| tr(lang, "No profile applied", "Sin perfil aplicado").to_string());
    let dirty = active_record
        .is_some_and(|profile| profile.settings != capture_local_settings(data, settings));
    let message = (profiles.message)().label(lang);
    let save_enabled = !name.trim().is_empty() && records.len() < MAX_PROFILES;
    rsx! {
        section {class:"panel",
            h2 { {tr(lang,"Local profiles","Perfiles locales")} }
            p { class:"muted", {format!("{} {}",tr(lang,"Applied:", "Aplicado:"),active)} }
            p { class:"muted", {tr(lang,"Save the current source, selection, filter and display settings under a name. Your game library and journal stay shared on this device. Pending settings are saved before switching profiles.","Guarda las fuentes, reglas, filtros y aspecto actuales con un nombre. Tu biblioteca y diario siguen compartidos en este dispositivo. Los cambios pendientes se guardan antes de cambiar de perfil.")} }
            if dirty {p {role:"status", {tr(lang,"Settings have pending changes.","Hay cambios de configuración pendientes.")}}}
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
                        option {value:"", selected:selected.is_empty(), {tr(lang,"Choose profile","Elegir perfil")} }
                        for profile in records.iter() { option {value:"{profile.id}", selected:profile.id==selected, {profile_display_name(profile, &records)}} }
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
                        let id = format!("profile:{:032x}",rand::rng().random::<u128>());
                        let current = capture_local_settings(data, settings);
                        let result = create_profile(&mut profiles.items.write(), (profiles.active)().as_deref(), &current, id.clone(), (profiles.name)(), None, &crate::current_timestamp());
                        match result {
                            Ok(_) => {
                                profiles.selected.set(id.clone());
                                profiles.active.set(Some(id));
                                profiles.message.set(ProfileMessage::Saved);
                            }
                            Err(error) => profiles.message.set(ProfileMessage::Error(error)),
                        }
                    },
                    {tr(lang,"Save new profile","Guardar nuevo perfil")}
                }
                if let Some(profile) = selected_record {
                    {
                        let apply_id=profile.id.clone();
                        let duplicate_id=profile.id.clone();
                        let update_id=profile.id.clone();
                        let remove_id=profile.id.clone();
                        rsx! {
                            button { class:"ghost", onclick:move |_| {
                                let current = capture_local_settings(data, settings);
                                let selected = switch_profile(&mut profiles.items.write(), (profiles.active)().as_deref(), &apply_id, &current, &crate::current_timestamp());
                                if let Some(selected) = selected {
                                    apply_local_settings(data,settings,selected);
                                    profiles.active.set(Some(apply_id.clone()));
                                    profiles.message.set(ProfileMessage::Applied);
                                }
                            }, {tr(lang,"Apply profile","Aplicar perfil")} }
                            button {class:"ghost", disabled:!save_enabled, onclick:move |_| {
                                let id = format!("profile:{:032x}",rand::rng().random::<u128>());
                                let current = capture_local_settings(data, settings);
                                let result = create_profile(&mut profiles.items.write(), (profiles.active)().as_deref(), &current, id.clone(), (profiles.name)(), Some(&duplicate_id), &crate::current_timestamp());
                                match result {
                                    Ok(duplicate) => {
                                        apply_local_settings(data,settings,duplicate);
                                        profiles.selected.set(id.clone()); profiles.active.set(Some(id));
                                        profiles.message.set(ProfileMessage::Duplicated);
                                    }
                                    Err(error) => profiles.message.set(ProfileMessage::Error(error)),
                                }
                            }, {tr(lang,"Duplicate profile","Duplicar perfil")} }
                            button { class:"ghost", onclick:move |_| {
                                let name=(profiles.name)().trim().to_string();
                                if name.is_empty() || (profiles.items)().iter().any(|item| item.id != update_id && name_key(&item.name) == name_key(&name)) {
                                    profiles.message.set(ProfileMessage::Error(CreateProfileError::Name));
                                    return;
                                }
                                if let Some(item)=profiles.items.write().iter_mut().find(|item|item.id==update_id) {
                                    item.name=name;
                                    item.updated_at=crate::current_timestamp();
                                    item.settings=capture_local_settings(data,settings);
                                    profiles.message.set(ProfileMessage::Updated);
                                }
                            }, {tr(lang,"Update name and settings","Actualizar nombre y ajustes")} }
                            button { class:"ghost", onclick:move |_| {
                                if let Some(item)=(profiles.items)().iter().find(|item|item.id==remove_id).cloned() {
                                    profiles.deleted.set(Some(item));
                                    profiles.items.write().retain(|item|item.id!=remove_id);
                                    if (profiles.active)().as_deref()==Some(&remove_id){profiles.active.set(None);}
                                    profiles.selected.set(String::new());
                                    profiles.name.set(String::new());
                                    profiles.message.set(ProfileMessage::Removed);
                                }
                            }, {tr(lang,"Remove profile","Eliminar perfil")} }
                        }
                    }
                }
                if (profiles.deleted)().is_some() {
                    button {class:"ghost",onclick:move |_| {
                        if let Some(item)=(profiles.deleted)() {
                            if (profiles.items)().len() >= MAX_PROFILES {
                                profiles.message.set(ProfileMessage::Error(CreateProfileError::Limit));
                                return;
                            }
                            if !(profiles.items)().iter().any(|profile|profile.id==item.id){
                                profiles.items.write().push(item);
                                profiles.message.set(ProfileMessage::Restored);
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_status_follows_the_active_locale_without_renaming_profiles() {
        assert_eq!(
            ProfileMessage::Applied.label(UiLang::En),
            "Profile applied."
        );
        assert_eq!(
            ProfileMessage::Applied.label(UiLang::Es),
            "Perfil aplicado."
        );
        assert_eq!(
            ProfileMessage::Error(CreateProfileError::Name).label(UiLang::Es),
            "Elige un nombre de perfil único."
        );
    }

    fn profile(id: &str, name: &str, cooldown: usize, genre: &str) -> LocalProfile {
        let mut settings = LocalSettings {
            cooldown_spins: cooldown,
            ..Default::default()
        };
        settings.filters.genres = vec![genre.into()];
        LocalProfile {
            id: id.into(),
            name: name.into(),
            updated_at: "2026-01-01T00:00:00Z".into(),
            settings,
        }
    }

    #[test]
    fn switching_saves_pending_settings_for_exact_profile_id() {
        let mut records = vec![
            profile("profile-a", "Evening", 2, "shooter"),
            profile("profile-b", "Evening", 5, "rpg"),
        ];
        let mut current = records[0].settings.clone();
        current.cooldown_spins = 4;
        current.filters.genres.push("adventure".into());
        current.filters.play_modes = vec!["single-player".into()];
        let timestamp = "2026-12-18T00:00:00Z";
        let selected = switch_profile(
            &mut records,
            Some("profile-a"),
            "profile-b",
            &current,
            timestamp,
        )
        .unwrap();
        assert_eq!(records[0].settings, current);
        assert_eq!(records[0].updated_at, timestamp);
        assert_eq!(selected.cooldown_spins, 5);
        assert_eq!(selected.filters.genres, ["rpg"]);
        let restored = switch_profile(
            &mut records,
            Some("profile-b"),
            "profile-a",
            &selected,
            timestamp,
        )
        .unwrap();
        assert_eq!(restored, current);
        assert_eq!(
            profile_display_name(&records[0], &records),
            "Evening · profile-a"
        );
        assert_eq!(
            profile_display_name(&records[1], &records),
            "Evening · profile-b"
        );
    }

    #[test]
    fn create_and_duplicate_preserve_active_edits_and_reject_invalid_requests_without_mutation() {
        let mut records = vec![
            profile("profile-a", "Écho", 2, "shooter"),
            profile("profile-b", "Evening", 5, "rpg"),
        ];
        let mut current = records[0].settings.clone();
        current.cooldown_spins = 8;
        current.filters.play_modes = vec!["online-coop".into()];
        let timestamp = "2026-12-18T00:00:00Z";
        let before = records.clone();
        assert_eq!(
            create_profile(
                &mut records,
                Some("profile-a"),
                &current,
                "profile-conflict".into(),
                "écho".into(),
                None,
                timestamp
            ),
            Err(CreateProfileError::Name)
        );
        assert_eq!(records, before);
        assert_eq!(
            create_profile(
                &mut records,
                Some("profile-a"),
                &current,
                "profile-missing".into(),
                "Missing".into(),
                Some("unknown"),
                timestamp
            ),
            Err(CreateProfileError::MissingSource)
        );
        assert_eq!(records, before);
        let duplicate = create_profile(
            &mut records,
            Some("profile-a"),
            &current,
            "profile-copy".into(),
            "Evening copy".into(),
            Some("profile-a"),
            timestamp,
        )
        .unwrap();
        assert_eq!(duplicate, current);
        assert_eq!(records[0].settings, current);
        assert_eq!(records[2].settings, current);
        assert_eq!(records[2].id, "profile-copy");
        let inactive = create_profile(
            &mut records,
            Some("profile-a"),
            &current,
            "profile-rpg-copy".into(),
            "RPG copy".into(),
            Some("profile-b"),
            timestamp,
        )
        .unwrap();
        assert_eq!(inactive, records[1].settings);
        let new = create_profile(
            &mut records,
            Some("profile-copy"),
            &current,
            "profile-new".into(),
            "New".into(),
            None,
            timestamp,
        )
        .unwrap();
        assert_eq!(new, current);
        assert_eq!(profile_display_name(&records[0], &records), "Écho");
    }

    #[test]
    fn reaching_shared_cap_keeps_existing_profiles_and_dirty_settings() {
        let mut records = (0..MAX_PROFILES)
            .map(|index| {
                profile(
                    &format!("profile-{index}"),
                    &format!("Name {index}"),
                    2,
                    "rpg",
                )
            })
            .collect::<Vec<_>>();
        let mut current = records[0].settings.clone();
        current.cooldown_spins = 9;
        let before = records.clone();
        assert_eq!(
            create_profile(
                &mut records,
                Some("profile-0"),
                &current,
                "profile-extra".into(),
                "Extra".into(),
                None,
                "now"
            ),
            Err(CreateProfileError::Limit)
        );
        assert_eq!(records, before);
        assert_eq!(
            switch_profile(&mut records, Some("profile-0"), "missing", &current, "now"),
            None
        );
        assert_eq!(records, before);
    }
}
