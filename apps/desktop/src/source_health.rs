use crate::{
    contracts::{SourcePayloadContract, SourceStatusContract},
    provenance::SourceId,
    tr, UiLang,
};
use dioxus::prelude::*;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum HealthStatus {
    Fresh,
    Cached,
    Legacy,
    Bundled,
    Direct,
    Retained,
}
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct SourceHealth {
    pub(crate) id: SourceId,
    pub(crate) status: HealthStatus,
    pub(crate) fetched_at: Option<String>,
    pub(crate) attempted_at: Option<String>,
    pub(crate) note: Option<String>,
    pub(crate) count: usize,
}
impl SourceHealth {
    pub(crate) fn from_contract(id: SourceId, source: &SourcePayloadContract) -> Self {
        Self {
            id,
            status: match source.status {
                Some(SourceStatusContract::Fresh) => HealthStatus::Fresh,
                Some(SourceStatusContract::Cached) => HealthStatus::Cached,
                None => HealthStatus::Legacy,
            },
            fetched_at: Some(source.fetched_at.clone()),
            attempted_at: source.attempted_at.clone(),
            note: source.note.clone(),
            count: source.games.len(),
        }
    }
    pub(crate) fn direct(id: SourceId, count: usize, note: Option<String>) -> Self {
        Self {
            id,
            status: HealthStatus::Direct,
            fetched_at: None,
            attempted_at: Some(crate::current_timestamp()),
            note,
            count,
        }
    }
}
pub(crate) fn replace_observation(
    old: Option<&SourceHealth>,
    incoming: Option<&SourceHealth>,
) -> bool {
    let Some(incoming) = incoming else {
        return false;
    };
    let Some(old) = old else {
        return true;
    };
    let parse = |value: Option<&str>| {
        value.and_then(|value| {
            time::OffsetDateTime::parse(value, &time::format_description::well_known::Rfc3339).ok()
        })
    };
    match (
        parse(old.fetched_at.as_deref()),
        parse(incoming.fetched_at.as_deref()),
    ) {
        (Some(old), Some(new)) => new >= old,
        (Some(_), None) => false,
        _ => true,
    }
}
pub(crate) fn merged_health(old: &[SourceHealth], new: &[SourceHealth]) -> Vec<SourceHealth> {
    [
        SourceId::Steamcharts,
        SourceId::Steamdb,
        SourceId::Twitchmetrics,
        SourceId::Itchio,
    ]
    .into_iter()
    .filter_map(|id| {
        let prior = old.iter().find(|item| item.id == id);
        let incoming = new.iter().find(|item| item.id == id);
        if replace_observation(prior, incoming) {
            incoming.cloned()
        } else {
            prior.cloned().map(|mut value| {
                value.status = HealthStatus::Retained;
                value.attempted_at = Some(crate::current_timestamp());
                value.note = Some("A refresh provided no newer valid observation.".into());
                value
            })
        }
    })
    .collect()
}

pub(crate) fn load_status(health: &[SourceHealth]) -> &'static str {
    let has = |status| health.iter().any(|item| item.status == status);
    if has(HealthStatus::Retained) {
        "retained"
    } else if has(HealthStatus::Bundled) {
        "bundled"
    } else if has(HealthStatus::Cached) {
        "cached"
    } else {
        "loaded"
    }
}

pub(crate) fn load_label(lang: UiLang, state: &str) -> &'static str {
    match state {
        "idle" => tr(lang, "Load Online Sources", "Cargar fuentes en línea"),
        "loading" => tr(lang, "Loading sources…", "Cargando fuentes…"),
        "failed" | "bundled" => tr(lang, "Retry online load", "Reintentar carga en línea"),
        _ => tr(lang, "Refresh sources", "Actualizar fuentes"),
    }
}

pub(crate) fn render_health(lang: UiLang, health: &[SourceHealth], loading: bool) -> Element {
    rsx! {
        div {class:"source-health-grid", "aria-busy":if loading{"true"}else{"false"},
            for id in [SourceId::Steamcharts,SourceId::Steamdb,SourceId::Twitchmetrics,SourceId::Itchio]{
                {
                    let record=health.iter().find(|item|item.id==id);
                    let label=match record.map(|value|value.status){
                        Some(HealthStatus::Fresh)=>tr(lang,"Reported fresh","Actualizado según fuente"),
                        Some(HealthStatus::Cached)=>tr(lang,"Cached games","Juegos en caché"),
                        Some(HealthStatus::Legacy)=>tr(lang,"Freshness unknown","Actualización desconocida"),
                        Some(HealthStatus::Bundled)=>tr(lang,"Bundled snapshot","Instantánea incluida"),
                        Some(HealthStatus::Direct)=>tr(lang,"Direct fallback","Fuente alternativa directa"),
                        Some(HealthStatus::Retained)=>tr(lang,"Kept earlier games","Se conservaron los juegos anteriores"),
                        None if loading=>tr(lang,"Loading…","Cargando…"),
                        None=>tr(lang,"Not loaded","No cargado")
                    };
                    rsx!{
                        article {class:"source-health-card",key:"{id.as_str()}",
                            strong{"{id.display_label()}"}
                            p {class:"muted",
                                "{label}"
                                if let Some(record)=record {
                                    " · "
                                    {crate::localization::count_label(lang, record.count, "game", "games", "juego", "juegos")}
                                }
                            }
                            if let Some(record)=record{
                                if let Some(value)=&record.fetched_at{small {{format!("{} {} · {}",tr(lang,"Observed","Observado"),crate::localization::timestamp(lang,value),crate::localization::freshness(lang,value))}}}
                                if let Some(value)=&record.attempted_at{small {{format!("{} {}",tr(lang,"Attempted","Intentado"),crate::localization::timestamp(lang,value))}}}
                                if record.status==HealthStatus::Retained{small {{tr(lang,"A refresh provided no newer valid observation.","La actualización no proporcionó datos válidos más recientes.")}}}else if let Some(note)=&record.note{small {"{crate::localization::provider_note(lang,note)}"}}
                            }
                        }
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_partial_refresh_reports_the_fallback_and_offers_the_right_action() {
        let mut items = [
            SourceHealth::direct(SourceId::Steamcharts, 1, None),
            SourceHealth::direct(SourceId::Itchio, 1, None),
        ];
        assert_eq!(load_status(&items), "loaded");
        items[1].status = HealthStatus::Cached;
        assert_eq!(load_status(&items), "cached");
        assert_eq!(
            load_label(UiLang::En, load_status(&items)),
            "Refresh sources"
        );
        items[0].status = HealthStatus::Bundled;
        assert_eq!(load_status(&items), "bundled");
        assert_eq!(
            load_label(UiLang::Es, load_status(&items)),
            "Reintentar carga en línea"
        );
        items[1].status = HealthStatus::Retained;
        assert_eq!(load_status(&items), "retained");
        assert_eq!(load_label(UiLang::En, "failed"), "Retry online load");
    }
}
