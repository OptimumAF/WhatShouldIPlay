use crate::{categories::GameAttributes, current_timestamp, tr, UiLang};
use dioxus::prelude::*;
use rand::RngExt;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use time::{format_description::well_known::Rfc3339, Duration, OffsetDateTime};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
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
    snooze_date: Signal<String>,
    undo: Signal<Option<UndoAction>>,
    removed_event: Signal<Option<JournalEvent>>,
    export_message: Signal<JournalExportMessage>,
}
#[derive(Clone, Copy, Default)]
enum JournalExportMessage {
    #[default]
    Idle,
    NoMatches,
    Saved {
        count: usize,
        matching_count: usize,
    },
    SaveFailed,
    PrepareFailed,
}
impl JournalExportMessage {
    fn label(self, lang: UiLang) -> String {
        match self {
            Self::Idle => String::new(),
            Self::NoMatches => tr(
                lang,
                "No portable journal events match this search.",
                "No hay eventos portátiles coincidentes.",
            )
            .into(),
            Self::Saved {
                count,
                matching_count,
            } => format!(
                "{} / {} {}",
                crate::localization::count(lang, count),
                crate::localization::count(lang, matching_count),
                if count == 1 {
                    tr(
                        lang,
                        "matching event exported (portable IDs only).",
                        "evento coincidente exportado (solo IDs portátiles).",
                    )
                } else {
                    tr(
                        lang,
                        "matching events exported (portable IDs only).",
                        "eventos coincidentes exportados (solo IDs portátiles).",
                    )
                }
            ),
            Self::SaveFailed => tr(
                lang,
                "Unable to save the journal file.",
                "No se pudo guardar el diario.",
            )
            .into(),
            Self::PrepareFailed => tr(
                lang,
                "Unable to prepare the journal export.",
                "No se pudo preparar la exportación del diario.",
            )
            .into(),
        }
    }
}
pub(crate) fn use_journal_state(events: Vec<JournalEvent>, reset: Option<String>) -> JournalState {
    JournalState {
        events: use_signal(|| events),
        learning_reset_at: use_signal(|| reset),
        query: use_signal(String::new),
        reason: use_signal(String::new),
        snooze_date: use_signal(String::new),
        undo: use_signal(|| None),
        removed_event: use_signal(|| None),
        export_message: use_signal(JournalExportMessage::default),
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
        .is_some_and(|item| {
            item.kind == kind
                && item.reason == reason
                && item.enjoyed == enjoyed
                && !(journal.learning_reset_at)()
                    .as_deref()
                    .and_then(parse_timestamp)
                    .is_some_and(|reset| parse_timestamp(&item.at).is_some_and(|at| at <= reset))
        })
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
    until: Option<String>,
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
            let until = until.or_else(|| {
                (OffsetDateTime::now_utc() + Duration::days(1))
                    .format(&Rfc3339)
                    .ok()
            });
            if !until
                .as_deref()
                .and_then(parse_timestamp)
                .is_some_and(|at| at > OffsetDateTime::now_utc())
            {
                return;
            }
            if after.snooze_until.as_deref().and_then(parse_timestamp)
                == until.as_deref().and_then(parse_timestamp)
            {
                return;
            }
            after.snooze_until = until;
        }
        JournalKind::Feedback => after.enjoyed = enjoyed,
        JournalKind::Favorite => after.favorite = Some(!after.favorite.unwrap_or(false)),
        JournalKind::Completed => after.status = None,
        _ => {}
    }
    // Repeating a selected action leaves the existing observation in place.
    let renewed_feedback = kind == JournalKind::Feedback
        && enjoyed == Some(true)
        && (journal.learning_reset_at)()
            .as_deref()
            .and_then(parse_timestamp)
            .is_some_and(|reset| {
                !(journal.events)().iter().any(|event| {
                    event.game_id == id
                        && event.kind == JournalKind::Feedback
                        && event.enjoyed == Some(true)
                        && parse_timestamp(&event.at).is_some_and(|at| at > reset)
                })
            });
    if previous.as_ref() == Some(&after) && kind != JournalKind::Abandoned && !renewed_feedback {
        return;
    }
    after.updated_at = Some(current_timestamp());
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

fn parse_timestamp(value: &str) -> Option<OffsetDateTime> {
    OffsetDateTime::parse(value, &Rfc3339).ok()
}
fn parse_utc_input(value: &str) -> Option<String> {
    let format =
        time::format_description::parse_borrowed::<2>("[year]-[month]-[day]T[hour]:[minute]")
            .ok()?;
    let date = time::PrimitiveDateTime::parse(value, &format)
        .ok()?
        .assume_utc();
    (date > OffsetDateTime::now_utc())
        .then(|| date.format(&Rfc3339).ok())
        .flatten()
}
pub(crate) fn learning_signals(
    journal: JournalState,
    attributes: &BTreeMap<String, GameAttributes>,
    played: &[String],
    completed: &[String],
) -> (Vec<String>, Vec<String>) {
    derive_learning_signals(
        &(journal.events)(),
        (journal.learning_reset_at)().as_deref(),
        attributes,
        played,
        completed,
    )
}
fn derive_learning_signals(
    events: &[JournalEvent],
    cutoff: Option<&str>,
    attributes: &BTreeMap<String, GameAttributes>,
    played: &[String],
    completed: &[String],
) -> (Vec<String>, Vec<String>) {
    let reset = cutoff.and_then(parse_timestamp);
    let canonical = crate::identity::canonical_attributes(attributes);
    let recent: HashSet<_> = events
        .iter()
        .filter(|event| {
            reset.is_some_and(|cutoff| parse_timestamp(&event.at).is_some_and(|at| at > cutoff))
                && (event.kind != JournalKind::Feedback || event.enjoyed == Some(true))
        })
        .map(|event| {
            (
                crate::identity::canonical_identity(&event.game_id, attributes),
                event.kind,
            )
        })
        .collect();
    let learns =
        |kind: JournalKind, id: &str| reset.is_none() || recent.contains(&(id.to_string(), kind));
    let lower = crate::identity::canonical_ids(played, attributes)
        .into_iter()
        .filter(|id| learns(JournalKind::Played, id))
        .collect::<Vec<_>>();
    let mut higher = crate::identity::canonical_ids(completed, attributes)
        .into_iter()
        .filter(|id| learns(JournalKind::Completed, id))
        .collect::<Vec<_>>();
    higher.extend(
        canonical
            .iter()
            .filter(|(id, value)| {
                (value.enjoyed == Some(true) && learns(JournalKind::Feedback, id))
                    || (value.favorite == Some(true) && learns(JournalKind::Favorite, id))
            })
            .map(|(id, _)| id.clone()),
    );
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
    let mut snooze_date = journal.snooze_date;
    let date = snooze_date();
    let custom_until = parse_utc_input(&date);
    let snooze_id = id.clone();
    let snooze_name = name.clone();
    rsx! {
        div {class:"button-row",
            for (kind,label) in actions {
                {
                    let action_id=id.clone();let action_name=name.clone();
                    rsx!{button{class:"ghost",onclick:move |_|apply_action(journal,attributes,&action_id,&action_name,kind,None,None),"{label}"}}
                }
            }
        }
        label {span{ {tr(lang,"Snooze until (UTC)","Posponer hasta (UTC)")} } input{r#type:"datetime-local",value:"{date}",oninput:move |event|snooze_date.set(event.value())}}
        button{class:"ghost",disabled:custom_until.is_none(),onclick:move |_|{if let Some(until)=custom_until.clone(){apply_action(journal,attributes,&snooze_id,&snooze_name,JournalKind::Snoozed,None,Some(until));}},{tr(lang,"Set snooze date","Fijar fecha de aplazamiento")}}
        label {span { {tr(lang,"Optional Not tonight reason","Motivo opcional para dejarlo para otro día")} } input {value:"{reason}",maxlength:"240",oninput:move |event|reason_signal.set(event.value())}}
        div {class:"button-row",
            for (enjoyed,label) in [(true,tr(lang,"I enjoyed it","Me gustó")),(false,tr(lang,"I did not enjoy it","No me gustó"))] {
                {
                    let action_id=id.clone();let action_name=name.clone();
                    rsx!{button{class:"ghost",onclick:move |_|apply_action(journal,attributes,&action_id,&action_name,JournalKind::Feedback,Some(enjoyed),None),"{label}"}}
                }
            }
        }
        if attrs.favorite==Some(true){p {class:"muted", {tr(lang,"Favorite","Favorito")}}}
        if let Some(until)=attrs.snooze_until.as_deref(){
            p {class:"muted",{format!("{} {}",if snoozed(Some(&attrs),OffsetDateTime::now_utc()){tr(lang,"Snoozed until","Pospuesto hasta")}else{tr(lang,"Snooze expired","Aplazamiento vencido")},crate::localization::timestamp(lang,until))}}
        }
        if let Some(status)=attrs.status{p {class:"muted",{format!("{} {}",tr(lang,"Current intent:","Intención actual:"),match status.as_str(){"started"=>tr(lang,"Started","Iniciado"),"playing"=>tr(lang,"Playing","Jugando"),"saved"=>tr(lang,"Saved","Guardado"),"abandoned"=>tr(lang,"Not tonight","Esta noche no"),_=>tr(lang,"Unknown","Desconocido")})}}}
        {render_undo(lang,journal,attributes)}
    }
}

fn render_undo(
    lang: UiLang,
    mut journal: JournalState,
    mut attributes: Signal<BTreeMap<String, GameAttributes>>,
) -> Element {
    let available = (journal.undo)().filter(|undo| {
        attributes().get(&undo.game_id) == Some(&undo.after)
            && (journal.events)()
                .iter()
                .any(|event| event.id == undo.event_id)
    });
    rsx! {
        if let Some(undo)=available {
            button {class:"ghost",onclick:move |_|{
                if attributes().get(&undo.game_id)!=Some(&undo.after)||!(journal.events)().iter().any(|event|event.id==undo.event_id){return;}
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
    let query = (journal.query)().trim().to_lowercase();
    let matching = events
        .iter()
        .filter(|item| {
            item.name.to_lowercase().contains(&query)
                || item.kind.label(lang).to_lowercase().contains(&query)
                || item
                    .reason
                    .as_deref()
                    .unwrap_or("")
                    .to_lowercase()
                    .contains(&query)
        })
        .cloned()
        .collect::<Vec<_>>();
    let matching_count = matching.len();
    let export = matching.clone();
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
            p {role:"status",{format!("{} / {} {}",crate::localization::count(lang,matching_count),crate::localization::count(lang,events.len()),if matching_count==1{tr(lang,"event matching search","evento coincidente")}else{tr(lang,"events matching search","eventos coincidentes")})}}
            button {class:"ghost",disabled:matching_count==0,onclick:move |_|{
                match crate::portable::export_journal(&export){
                    Ok((text,count))=>{if count==0{journal.export_message.set(JournalExportMessage::NoMatches);return;}if let Some(path)=rfd::FileDialog::new().add_filter("JSON",&["json"]).set_file_name("whatshouldiplay-journal.json").save_file(){
                        journal.export_message.set(if crate::manual_store::write_atomically(&path,text.as_bytes()).is_ok(){JournalExportMessage::Saved{count,matching_count}}else{JournalExportMessage::SaveFailed});
                    }},
                    Err(_)=>journal.export_message.set(JournalExportMessage::PrepareFailed)
                }
            },{tr(lang,"Export matching journal events","Exportar eventos coincidentes")}}
            if !matches!((journal.export_message)(),JournalExportMessage::Idle){p{role:"status","{(journal.export_message)().label(lang)}"}}
            ul {class:"history-list",
                for event in matching.iter().take(100){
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
            if (journal.removed_event)().is_some(){button{class:"ghost",onclick:move |_|{if let Some(event)=(journal.removed_event)(){let mut events=(journal.events)();if !events.iter().any(|item|item.id==event.id){events.push(event);events.sort_by(|left,right|parse_timestamp(&right.at).cmp(&parse_timestamp(&left.at)).then_with(||right.at.cmp(&left.at)));events.truncate(1000);journal.events.set(events);}journal.removed_event.set(None);}},{tr(lang,"Undo entry removal","Deshacer eliminación de entrada")}}}
            button {class:"ghost",onclick:move |_|journal.learning_reset_at.set(Some(current_timestamp())),{tr(lang,"Reset adaptive learning","Reiniciar aprendizaje adaptativo")}}
            if (journal.learning_reset_at)().is_some(){p{class:"muted",{tr(lang,"Learning now uses only new explicit feedback.","El aprendizaje solo usa nuevas valoraciones explícitas.")}}}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn journal_export_count_and_outcome_statuses_localize_after_language_change() {
        let saved = JournalExportMessage::Saved {
            count: 1,
            matching_count: 1000,
        };
        assert_eq!(
            saved.label(UiLang::En),
            "1 / 1,000 matching event exported (portable IDs only)."
        );
        assert_eq!(
            saved.label(UiLang::Es),
            "1 / 1.000 evento coincidente exportado (solo IDs portátiles)."
        );
        assert_eq!(JournalKind::Abandoned.label(UiLang::Es), "Esta noche no");
        assert_eq!(JournalKind::Played.label(UiLang::Es), "Jugado");
    }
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
    #[test]
    fn learning_reset_requires_current_state_and_positive_new_feedback() {
        let cutoff = "2026-12-01T03:00:00Z";
        let event = |id: &str, kind: JournalKind, at: &str, enjoyed: Option<bool>| JournalEvent {
            id: format!("event:{id}"),
            game_id: id.into(),
            name: id.into(),
            kind,
            at: at.into(),
            reason: None,
            enjoyed,
        };
        let attrs = BTreeMap::from([
            (
                String::from("liked"),
                GameAttributes {
                    enjoyed: Some(true),
                    ..Default::default()
                },
            ),
            (
                String::from("old"),
                GameAttributes {
                    favorite: Some(true),
                    ..Default::default()
                },
            ),
        ]);
        let events = vec![
            event(
                "corrected",
                JournalKind::Completed,
                "2026-12-01T03:00:01Z",
                None,
            ),
            event("kept", JournalKind::Played, "2026-12-01T03:00:01Z", None),
            event(
                "liked",
                JournalKind::Feedback,
                "2026-12-01T03:00:01Z",
                Some(true),
            ),
            event(
                "old",
                JournalKind::Favorite,
                "2026-12-01T03:59:00+01:00",
                None,
            ),
        ];
        let (lower, higher) =
            derive_learning_signals(&events, Some(cutoff), &attrs, &["kept".into()], &[]);
        assert_eq!(lower, vec!["kept"]);
        assert_eq!(higher, vec!["liked"]);
    }
}
