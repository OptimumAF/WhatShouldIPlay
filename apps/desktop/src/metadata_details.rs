use crate::{
    categories::{selected_labels, taxonomy, Categories, GameAttributes},
    contracts::{
        EstimateConfidenceContract, GameContentTypeContract, GameLengthContract,
        LengthEstimateMethodContract,
    },
    tr, GameMetadata, UiLang, WeightedPoolGame,
};
use dioxus::prelude::*;
use std::collections::BTreeMap;

pub(crate) fn known_usd(metadata: &[&GameMetadata]) -> Option<f64> {
    if metadata.iter().any(|item| {
        item.price
            .as_ref()
            .is_some_and(|price| price.currency != "USD")
    }) {
        return None;
    }
    metadata
        .iter()
        .filter_map(|item| {
            item.price
                .as_ref()
                .map(|price| price.amount)
                .or(item.price_usd)
        })
        .filter(|price| price.is_finite() && *price >= 0.0)
        .reduce(f64::max)
}
pub(crate) fn valid_date(value: &str) -> bool {
    time::format_description::parse_borrowed::<2>("[year]-[month]-[day]")
        .ok()
        .is_some_and(|format| time::Date::parse(value, &format).is_ok())
}
pub(crate) fn category_summary(
    lang: UiLang,
    game: &WeightedPoolGame,
    attributes: Option<&GameAttributes>,
) -> String {
    let categories = Categories::for_game(game, attributes);
    let genres = selected_labels(
        &categories.genres.into_iter().collect::<Vec<_>>(),
        &taxonomy().genres,
        lang,
    );
    let modes = selected_labels(
        &categories.play_modes.into_iter().collect::<Vec<_>>(),
        &taxonomy().play_modes,
        lang,
    );
    format!(
        "{}: {} · {}: {}",
        tr(lang, "Genre", "Género"),
        if genres.is_empty() {
            tr(lang, "Unknown", "Desconocido").into()
        } else {
            genres.join(", ")
        },
        tr(lang, "Play mode", "Modo de juego"),
        if modes.is_empty() {
            tr(lang, "Unknown", "Desconocido").into()
        } else {
            modes.join(", ")
        }
    )
}
fn content_label(lang: UiLang, value: Option<GameContentTypeContract>) -> &'static str {
    match value {
        Some(GameContentTypeContract::Game) => tr(lang, "Game", "Juego"),
        Some(GameContentTypeContract::Software) => "Software",
        Some(GameContentTypeContract::Dlc) => "DLC",
        Some(GameContentTypeContract::Demo) => "Demo",
        _ => tr(
            lang,
            "Unknown content type",
            "Tipo de contenido desconocido",
        ),
    }
}
fn price_label(lang: UiLang, metadata: &GameMetadata) -> String {
    if let Some(price) = &metadata.price {
        return format!(
            "{} {}",
            price.currency,
            crate::localization::decimal(lang, price.amount, 2)
        );
    }
    if let Some(price) = metadata.price_usd {
        return format!(
            "USD {} ({})",
            crate::localization::decimal(lang, price, 2),
            tr(lang, "legacy observation", "observación antigua")
        );
    }
    if metadata.is_free == Some(true) {
        return tr(lang, "Reported free", "Gratis según proveedor").into();
    }
    tr(lang, "Price unknown", "Precio desconocido").into()
}
fn length_label(lang: UiLang, metadata: &GameMetadata) -> String {
    if let Some(estimate) = &metadata.length_estimate {
        let value = match estimate.value {
            GameLengthContract::Short => tr(lang, "Short", "Corto"),
            GameLengthContract::Medium => tr(lang, "Medium", "Medio"),
            GameLengthContract::Long => tr(lang, "Long", "Largo"),
        };
        let method = match estimate.method {
            LengthEstimateMethodContract::GenreHeuristic => {
                tr(lang, "genre estimate", "estimación por género")
            }
            LengthEstimateMethodContract::Provider => tr(lang, "provider", "proveedor"),
            LengthEstimateMethodContract::User => {
                tr(lang, "user estimate", "estimación del usuario")
            }
        };
        let confidence = match estimate.confidence {
            EstimateConfidenceContract::Low => tr(lang, "low confidence", "confianza baja"),
            EstimateConfidenceContract::Medium => tr(lang, "medium confidence", "confianza media"),
            EstimateConfidenceContract::High => tr(lang, "high confidence", "confianza alta"),
        };
        return format!("{value} · {method} · {confidence}");
    }
    metadata
        .estimated_length
        .as_deref()
        .map(|value| {
            format!(
                "{value} ({})",
                tr(lang, "legacy estimate", "estimación antigua")
            )
        })
        .unwrap_or_else(|| {
            tr(
                lang,
                "Completion length unknown",
                "Duración total desconocida",
            )
            .into()
        })
}
fn feature_label(lang: UiLang, value: &str) -> Option<&'static str> {
    match value {
        "controller-full" | "controller" | "controller-support" | "full-controller-support" => {
            Some(tr(lang, "Controller support", "Control con mando"))
        }
        "controller-partial" | "partial-controller-support" => Some(tr(
            lang,
            "Partial controller support",
            "Mando parcialmente compatible",
        )),
        "cloud-saves" | "steam-cloud" => Some(tr(lang, "Cloud saves", "Guardado en la nube")),
        "achievements" => Some(tr(lang, "Achievements", "Logros")),
        "remote-play" => Some(tr(lang, "Remote play", "Juego remoto")),
        "accessibility" => Some(tr(
            lang,
            "Accessibility feature",
            "Función de accesibilidad",
        )),
        "workshop" => Some("Steam Workshop"),
        "in-app-purchases" => Some(tr(
            lang,
            "In-app purchases",
            "Compras dentro de la aplicación",
        )),
        "accessibility-adjustable-text" => Some(tr(
            lang,
            "Adjustable text size",
            "Tamaño de texto ajustable",
        )),
        "accessibility-camera-comfort" => Some(tr(lang, "Camera comfort", "Comodidad de cámara")),
        "accessibility-color-alternatives" => {
            Some(tr(lang, "Color alternatives", "Alternativas de color"))
        }
        "accessibility-custom-volume" => {
            Some(tr(lang, "Custom volume controls", "Controles de volumen"))
        }
        "accessibility-untimed-input" => {
            Some(tr(lang, "Untimed input", "Entrada sin límite de tiempo"))
        }
        "accessibility-subtitles" => Some(tr(lang, "Subtitles", "Subtítulos")),
        "audio-stereo" => Some(tr(lang, "Stereo sound", "Sonido estéreo")),
        "audio-surround" => Some(tr(lang, "Surround sound", "Sonido envolvente")),
        _ => None,
    }
}
#[derive(Clone, Copy)]
pub(crate) struct MetadataEditor {
    cover: Signal<String>,
    message: Signal<String>,
    artwork_visible: Signal<bool>,
}
impl MetadataEditor {
    pub(crate) fn reset(mut self) {
        self.cover.set(String::new());
        self.message.set(String::new());
        self.artwork_visible.set(false);
    }
}
pub(crate) fn use_metadata_editor() -> MetadataEditor {
    MetadataEditor {
        cover: use_signal(String::new),
        message: use_signal(String::new),
        artwork_visible: use_signal(|| false),
    }
}
pub(crate) fn render_details(
    lang: UiLang,
    game: &WeightedPoolGame,
    mut attributes: Signal<BTreeMap<String, GameAttributes>>,
    mut editor: MetadataEditor,
) -> Element {
    let attrs = attributes().get(&game.id).cloned().unwrap_or_default();
    let user_cover = attrs.cover.as_deref().and_then(crate::safe_game_page);
    let provider_cover = game.metadata_observations.iter().find_map(|item| {
        item.metadata
            .artwork_url
            .as_deref()
            .and_then(crate::safe_game_page)
            .map(|url| (item.source.display_label(), url))
    });
    let cover = user_cover
        .clone()
        .map(|url| {
            (
                tr(lang, "Your cover override", "Tu portada personalizada"),
                url,
            )
        })
        .or(provider_cover);
    let text = (editor.cover)();
    let message = (editor.message)();
    let id = game.id.clone();
    let clear_id = id.clone();
    rsx! {
        section {class:"metadata-details",
            h3 { {tr(lang,"Game details","Detalles del juego")} }
            p {class:"muted","{category_summary(lang,game,Some(&attrs))}"}
            if let Some((source,url))=cover{
                if (editor.artwork_visible)(){
                    button{class:"ghost",onclick:move |_|editor.artwork_visible.set(false),{tr(lang,"Hide remote cover","Ocultar portada remota")}}
                    div{class:"artwork-preview",
                        p{class:"artwork-fallback",{tr(lang,"Cover unavailable","Portada no disponible")}}
                        img {key:"{url}",src:"{url}",alt:format!("{} {}",tr(lang,"Cover for","Portada de"),game.name),loading:"lazy",onerror:move |_|{document::eval("document.querySelector('.artwork-preview img')?.setAttribute('hidden','');");}}
                        small {"{source}"}
                    }
                }else{
                    p{class:"muted",{tr(lang,"Cover available from a provider or your override. Loading sends a request to its remote host.","Hay portada del proveedor o personalizada. Cargarla envía una solicitud a su servidor.")}}
                    button{class:"ghost",onclick:move |_|editor.artwork_visible.set(true),{tr(lang,"Load remote cover","Cargar portada remota")}}
                }
            }else{p{class:"muted",{tr(lang,"No cover observed","Portada desconocida")}}}
            if game.metadata_observations.is_empty(){p{class:"muted",{tr(lang,"Provider metadata unknown. Add your own observations below.","Datos del proveedor desconocidos. Añade tus observaciones debajo.")}}}
            for observation in &game.metadata_observations{
                {
                    let metadata=&observation.metadata;
                    let features:Vec<_>=metadata.features.as_ref().into_iter().flatten().filter_map(|value|feature_label(lang,value)).collect();
                    rsx!{
                        article{class:"metadata-observation",
                            strong {"{observation.source.display_label()}"}
                            p {class:"muted",{content_label(lang,metadata.content_type)}}
                            p {"{price_label(lang,metadata)}"}
                            p {"{length_label(lang,metadata)}"}
                            if let Some(date)=metadata.release_date.as_deref().filter(|value|valid_date(value)){p {{format!("{} {}",tr(lang,"Release","Lanzamiento"),crate::localization::date(lang,date))}}}else{p{class:"muted",{tr(lang,"Release date unknown","Fecha de lanzamiento desconocida")}}}
                            if !features.is_empty(){p {class:"muted",{features.join(" · ")}}}
                            if let Some(at)=&metadata.metadata_observed_at{small {{format!("{} {}",tr(lang,"Metadata observed","Datos observados"),crate::localization::timestamp(lang,at))}}}
                            if let Some(at)=&metadata.source_fetched_at{small {{format!("{} {}",tr(lang,"Source fetched","Fuente consultada"),crate::localization::timestamp(lang,at))}}}
                        }
                    }
                }
            }
            label {span {{tr(lang,"Your HTTPS cover URL","Tu URL HTTPS de portada")}} input{value:"{text}",oninput:move |event|editor.cover.set(event.value())}}
            div{class:"button-row",
                button{class:"ghost",onclick:move |_|{
                    if let Some(url)=crate::safe_game_page(&(editor.cover)()){
                        let mut all=attributes.write();let item=all.entry(id.clone()).or_default();item.cover=Some(url);item.updated_at=Some(crate::current_timestamp());editor.artwork_visible.set(false);editor.cover.set(String::new());editor.message.set(tr(lang,"Cover override saved.","Portada personalizada guardada.").into());
                    }else{editor.message.set(tr(lang,"Enter a valid HTTPS URL without credentials.","Introduce una URL HTTPS válida sin credenciales.").into());}
                },{tr(lang,"Apply cover override","Aplicar portada personalizada")}}
                if user_cover.is_some(){button{class:"ghost",onclick:move |_|{if let Some(value)=attributes.write().get_mut(&clear_id){value.cover=None;value.updated_at=Some(crate::current_timestamp());editor.artwork_visible.set(false);}},{tr(lang,"Restore provider cover","Restaurar portada del proveedor")}}}
            }
            p{role:"status","{message}"}
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn currency_and_missing_metadata_stay_unknown_for_usd_comparison() {
        let usd = GameMetadata {
            price_usd: Some(20.0),
            ..Default::default()
        };
        let eur = GameMetadata {
            price: Some(crate::contracts::PriceContract {
                amount: 15.0,
                currency: "EUR".into(),
            }),
            ..Default::default()
        };
        assert_eq!(known_usd(&[&usd]), Some(20.0));
        assert_eq!(known_usd(&[&usd, &eur]), None);
        assert_eq!(known_usd(&[&GameMetadata::default()]), None);
        assert!(valid_date("2026-12-18"));
        assert!(!valid_date("2026-02-30"));
    }
}
