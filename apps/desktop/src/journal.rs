use crate::{categories::GameAttributes, current_timestamp, tr, UiLang};
use dioxus::prelude::*;
use rand::RngExt;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use time::{format_description::well_known::Rfc3339, Duration, OffsetDateTime};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum JournalKind {
    Chosen,
    Started,
    Playing,
    Played,
    Completed,
    Abandoned,
    Feedback,
    Saved,
    Snoozed,
    Favorite,
}
impl JournalKind {
    fn label(self, lang: UiLang) -> &'static str {
        match self {
            Self::Chosen => tr(lang, "Chosen", "Elegido"),
            Self::Started => tr(lang, "Started", "Iniciado"),
            Self::Playing => tr(lang, "Playing", "Jugando"),
            Self::Played => tr(lang, "Played", "Jugado"),
            Self::Completed => tr(lang, "Completed", "Completado"),
            Self::Abandoned => tr(lang, "Not tonight", "Esta noche no"),
            Self::Feedback => tr(lang, "Feedback", "Valoración"),
            Self::Saved => tr(lang, "Saved", "Guardado"),
            Self::Snoozed => tr(lang, "Snoozed", "Pospuesto"),
            Self::Favorite => tr(lang, "Favorite", "Favorito"),
        }
    }
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct JournalEvent {
    pub(crate) id: String,
    pub(crate) game_id: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub(crate) name: String,
    pub(crate) kind: JournalKind,
    pub(crate) at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) enjoyed: Option<bool>,
}
#[derive(Clone)]
struct UndoAction {
    game_id: String,
    event_id: String,
    previous: Option<GameAttributes>,
    after: GameAttributes,
}
#[derive(Clone, Copy)]
pub(crate) struct JournalState {
    pub(crate) events: Signal<Vec<JournalEvent>>,
    pub(crate) learning_reset_at: Signal<Option<String>>,
    query: Signal<String>,
    reason: Signal<String>,
    undo: Signal<Option<UndoAction>>,
    removed_event: Signal<Option<JournalEvent>>,
}
pub(crate) fn use_journal_state(events: Vec<JournalEvent>, reset: Option<String>) -> JournalState {
    JournalState {
        events: use_signal(|| events),
        learning_reset_at: use_signal(|| reset),
        query: use_signal(String::new),
        reason: use_signal(String::new),
        undo: use_signal(|| None),
        removed_event: use_signal(|| None),
    }
}
pub(crate) fn append_event(
    mut journal: JournalState,
    id: &str,
    name: &str,
    kind: JournalKind,
    reason: Option<String>,
    enjoyed: Option<bool>,
) -> Option<String> {
    let mut events = (journal.events)();
    if !matches!(
        kind,
        JournalKind::Chosen | JournalKind::Favorite | JournalKind::Snoozed
    ) && events
        .iter()
        .find(|item| item.game_id == id)
        .is_some_and(|item| item.kind == kind && item.reason == reason && item.enjoyed == enjoyed)
    {
        return None;
    }
    let event_id = format!("event:{:032x}", rand::rng().random::<u128>());
    events.insert(
        0,
        JournalEvent {
            id: event_id.clone(),
            game_id: id.into(),
            name: name.into(),
            kind,
            at: current_timestamp(),
            reason,
            enjoyed,
        },
    );
    events.truncate(1000);
    journal.events.set(events);
    Some(event_id)
}
fn apply_action(
    mut journal: JournalState,
    mut attributes: Signal<BTreeMap<String, GameAttributes>>,
    id: &str,
    name: &str,
    kind: JournalKind,
    enjoyed: Option<bool>,
) {
    let previous = attributes().get(id).cloned();
    let mut after = previous.clone().unwrap_or_default();
    let reason = (journal.reason)().trim().to_string();
    match kind {
        JournalKind::Started => after.status = Some("started".into()),
        JournalKind::Playing => after.status = Some("playing".into()),
        JournalKind::Abandoned => after.status = Some("abandoned".into()),
        JournalKind::Saved => after.status = Some("saved".into()),
        JournalKind::Snoozed => {
            after.snooze_until = (OffsetDateTime::now_utc() + Duration::days(1))
                .format(&Rfc3339)
                .ok()
        }
        JournalKind::Feedback => after.enjoyed = enjoyed,
        JournalKind::Favorite => after.favorite = Some(!after.favorite.unwrap_or(false)),
        JournalKind::Completed => after.status = None,
        _ => {}
    }
    // Repeating a selected action leaves the existing observation in place.
    if previous.as_ref() == Some(&after) && kind != JournalKind::Abandoned {
        return;
    }
    if let Some(event_id) = append_event(
        journal,
        id,
        name,
        kind,
        (!reason.is_empty() && kind == JournalKind::Abandoned).then_some(reason),
        enjoyed,
    ) {
        attributes.write().insert(id.into(), after.clone());
        journal.undo.set(Some(UndoAction {
            game_id: id.into(),
            event_id,
            previous,
            after,
        }));
        if kind == JournalKind::Abandoned {
            journal.reason.set(String::new());
        }
    }
}
pub(crate) fn snoozed(attributes: Option<&GameAttributes>, now: OffsetDateTime) -> bool {
    attributes
        .and_then(|value| value.snooze_until.as_deref())
        .and_then(|stamp| OffsetDateTime::parse(stamp, &Rfc3339).ok())
        .is_some_and(|until| now < until)
}

pub(crate) fn learning_signals(
    journal: JournalState,
    attributes: &BTreeMap<String, GameAttributes>,
    played: &[String],
    completed: &[String],
) -> (Vec<String>, Vec<String>) {
    let reset = (journal.learning_reset_at)()
        .and_then(|value| OffsetDateTime::parse(&value, &Rfc3339).ok());
    let mut lower = if reset.is_none() {
        played.to_vec()
    } else {
        Vec::new()
    };
    let mut higher = if reset.is_none() {
        completed.to_vec()
    } else {
        Vec::new()
    };
    if reset.is_none() {
        higher.extend(
            attributes
                .iter()
                .filter(|(_, value)| value.enjoyed == Some(true) || value.favorite == Some(true))
                .map(|(id, _)| id.clone()),
        );
    } else {
        for event in (journal.events)().iter().filter(|event| {
            OffsetDateTime::parse(&event.at, &Rfc3339)
                .ok()
                .is_some_and(|at| Some(at) > reset)
        }) {
            if event.kind == JournalKind::Played {
                lower.push(event.game_id.clone());
            }
            if event.kind == JournalKind::Completed
                || attributes.get(&event.game_id).is_some_and(|value| {
                    (event.kind == JournalKind::Feedback && value.enjoyed == Some(true))
                        || (event.kind == JournalKind::Favorite && value.favorite == Some(true))
                })
            {
                higher.push(event.game_id.clone());
            }
        }
    }
    lower.sort();
    lower.dedup();
    higher.sort();
    higher.dedup();
    (lower, higher)
}

pub(crate) fn render_result_actions(
    lang: UiLang,
    journal: JournalState,
    attributes: Signal<BTreeMap<String, GameAttributes>>,
    id: &str,
    name: &str,
) -> Element {
    let actions = [
        (
            JournalKind::Started,
            tr(lang, "I'll play this", "Voy a jugarlo"),
        ),
        (
            JournalKind::Playing,
            tr(lang, "Continue playing", "Seguir jugando"),
        ),
        (
            JournalKind::Saved,
            tr(lang, "Save for later", "Guardar para después"),
        ),
        (
            JournalKind::Snoozed,
            tr(lang, "Snooze one day", "Posponer un día"),
        ),
        (
            JournalKind::Abandoned,
            tr(lang, "Not tonight", "Esta noche no"),
        ),
        (
            JournalKind::Favorite,
            tr(lang, "Toggle favorite", "Cambiar favorito"),
        ),
    ];
    let id = id.to_string();
    let name = name.to_string();
    let reason = (journal.reason)();
    let mut reason_signal = journal.reason;
    let attrs = attributes().get(&id).cloned().unwrap_or_default();
    rsx! {
        div {class:"button-row",
            for (kind,label) in actions {
                {
                    let action_id=id.clone();let action_name=name.clone();
                    rsx!{button{class:"ghost",onclick:move |_|apply_action(journal,attributes,&action_id,&action_name,kind,None),"{label}"}}
                }
            }
        }
        label {span { {tr(lang,"Optional Not tonight reason","Razón opcional para esta noche no")} } input {value:"{reason}",maxlength:"240",oninput:move |event|reason_signal.set(event.value())}}
        div {class:"button-row",
            for (enjoyed,label) in [(true,tr(lang,"I enjoyed it","Me gustó")),(false,tr(lang,"I did not enjoy it","No me gustó"))] {
                {
                    let action_id=id.clone();let action_name=name.clone();
                    rsx!{button{class:"ghost",onclick:move |_|apply_action(journal,attributes,&action_id,&action_name,JournalKind::Feedback,Some(enjoyed)),"{label}"}}
                }
            }
        }
        if attrs.favorite==Some(true){p {class:"muted", {tr(lang,"Favorite","Favorito")}}}
        if let Some(status)=attrs.status{p {class:"muted",{format!("{} {}",tr(lang,"Current intent:","Intención actual:"),match status.as_str(){"started"=>tr(lang,"Started","Iniciado"),"playing"=>tr(lang,"Playing","Jugando"),"saved"=>tr(lang,"Saved","Guardado"),_=>tr(lang,"Not tonight","Esta noche no")})}}}
        {render_undo(lang,journal,attributes)}
    }
}

fn render_undo(
    lang: UiLang,
    mut journal: JournalState,
    mut attributes: Signal<BTreeMap<String, GameAttributes>>,
) -> Element {
    let available =
        (journal.undo)().filter(|undo| attributes().get(&undo.game_id) == Some(&undo.after));
    rsx! {
        if let Some(undo)=available {
            button {class:"ghost",onclick:move |_|{
                if attributes().get(&undo.game_id)!=Some(&undo.after){return;}
                if let Some(previous)=undo.previous.clone(){attributes.write().insert(undo.game_id.clone(),previous);}else{attributes.write().remove(&undo.game_id);}
                journal.events.write().retain(|item|item.id!=undo.event_id);
                journal.undo.set(None);
            },{tr(lang,"Undo last outcome","Deshacer último resultado")}}
        }
    }
}

pub(crate) fn render_journal(
    lang: UiLang,
    mut journal: JournalState,
    attributes: Signal<BTreeMap<String, GameAttributes>>,
    catalog: &[crate::WeightedPoolGame],
) -> Element {
    let events = (journal.events)();
    let query = (journal.query)().to_lowercase();
    let attrs = attributes();
    let latest = |id: &str| {
        events
            .iter()
            .find(|item| item.game_id == id)
            .map(|event| event.name.clone())
            .filter(|name| !name.is_empty())
            .or_else(|| {
                catalog
                    .iter()
                    .find(|game| game.id == id)
                    .map(|game| game.name.clone())
            })
            .unwrap_or_else(|| {
                tr(lang, "Game no longer listed", "Juego ya no disponible").to_string()
            })
    };
    let attention = attrs
        .iter()
        .filter(|(_, value)| {
            matches!(
                value.status.as_deref(),
                Some("started" | "playing" | "saved")
            ) || value.favorite == Some(true)
        })
        .take(12)
        .map(|(id, value)| (id.clone(), latest(id), value.clone()))
        .collect::<Vec<_>>();
    rsx! {
        section {class:"panel",
            h2 { {tr(lang,"Continue, saved and favorites","Continuar, guardados y favoritos")} }
            if attention.is_empty(){p {class:"muted",{tr(lang,"Choose or save a game to start your shelf.","Elige o guarda un juego para iniciar tu lista.")}}}
            ul {class:"history-list",
                for (id,name,_) in attention{
                    li {strong {"{name}"} {render_result_actions(lang,journal,attributes,&id,&name)}}
                }
            }
        }
        section {class:"panel",
            h2 { {tr(lang,"Activity journal","Diario de actividad")} }
            label {span { {tr(lang,"Search journal","Buscar diario")} } input {r#type:"search",value:"{journal.query}",oninput:move |event|journal.query.set(event.value())}}
            ul {class:"history-list",
                for event in events.iter().filter(|item|item.name.to_lowercase().contains(&query)||item.kind.label(lang).to_lowercase().contains(&query)).take(100){
                    {
                        let event_id=event.id.clone();
                        rsx!{li {div {strong {"{event.name}"} small {"{event.kind.label(lang)} · {crate::localization::timestamp(lang,&event.at)}"} if let Some(reason)=&event.reason{small {"{reason}"}} if let Some(enjoyed)=event.enjoyed{small {{if enjoyed{tr(lang,"Enjoyed","Me gustó")}else{tr(lang,"Did not enjoy","No me gustó")}}}}}
                            button {class:"ghost",onclick:move |_|{
                                if let Some(event)=(journal.events)().iter().find(|item|item.id==event_id).cloned(){journal.removed_event.set(Some(event));journal.events.write().retain(|item|item.id!=event_id);}
                            },{tr(lang,"Remove entry","Eliminar entrada")}}
                        }}
                    }
                }
            }
            if (journal.removed_event)().is_some(){button{class:"ghost",onclick:move |_|{if let Some(event)=(journal.removed_event)(){let mut events=(journal.events)();if !events.iter().any(|item|item.id==event.id){events.push(event);events.sort_by(|left,right|right.at.cmp(&left.at));events.truncate(1000);journal.events.set(events);}journal.removed_event.set(None);}},{tr(lang,"Undo entry removal","Deshacer eliminación de entrada")}}}
            button {class:"ghost",onclick:move |_|journal.learning_reset_at.set(Some(current_timestamp())),{tr(lang,"Reset adaptive learning","Reiniciar aprendizaje adaptativo")}}
            if (journal.learning_reset_at)().is_some(){p{class:"muted",{tr(lang,"Learning now uses only new explicit feedback.","El aprendizaje solo usa nuevas valoraciones explícitas.")}}}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn snooze_is_strictly_before_utc_expiry() {
        let until = OffsetDateTime::from_unix_timestamp(1800000000).unwrap();
        let attr = GameAttributes {
            snooze_until: Some(until.format(&Rfc3339).unwrap()),
            ..Default::default()
        };
        assert!(snoozed(Some(&attr), until - Duration::seconds(1)));
        assert!(!snoozed(Some(&attr), until));
    }
}
