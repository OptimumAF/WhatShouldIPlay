use crate::{
    categories::{selected_labels, taxonomy, Categories, GameAttributes},
    contracts::{
        EstimateConfidenceContract, GameContentTypeContract, GameLengthContract,
        LengthEstimateMethodContract,
    },
    library_edit::{self, ManualControls},
    tr, DesktopDataState, GameMetadata, UiLang, WeightedPoolGame,
};
use dioxus::prelude::*;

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
    describe_categories(lang, Categories::direct_for_game(game, attributes))
}
fn describe_categories(lang: UiLang, categories: Categories) -> String {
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
        "{} · {} · {} · {}",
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
        Some(GameContentTypeContract::Software) => tr(lang, "Software", "Aplicación"),
        Some(GameContentTypeContract::Dlc) => {
            tr(lang, "Downloadable content", "Contenido descargable")
        }
        Some(GameContentTypeContract::Demo) => tr(lang, "Demo", "Demostración"),
        _ => tr(
            lang,
            "Unknown content type",
            "Tipo de contenido desconocido",
        ),
    }
}
fn format_amount(lang: UiLang, amount: f64) -> String {
    crate::localization::decimal(lang, amount, 6)
        .trim_end_matches('0')
        .trim_end_matches(['.', ','])
        .to_string()
}
fn price_label(lang: UiLang, metadata: &GameMetadata) -> String {
    let amount = if let Some(price) = &metadata.price {
        format!("{} {}", format_amount(lang, price.amount), price.currency)
    } else if let Some(price) = metadata
        .price_usd
        .filter(|price| price.is_finite() && *price >= 0.0)
    {
        format!(
            "{} USD ({})",
            format_amount(lang, price),
            tr(lang, "legacy observation", "observación antigua")
        )
    } else {
        tr(lang, "Price unknown", "Precio desconocido").into()
    };
    let free = match metadata.is_free {
        Some(true) => tr(lang, "Free", "Gratis"),
        Some(false) => tr(lang, "Paid", "De pago"),
        None => tr(lang, "Free status unknown", "Gratuidad desconocida"),
    };
    format!("{amount} · {free}")
}
fn length_label(lang: UiLang, metadata: &GameMetadata) -> String {
    let label = |value: GameLengthContract| match value {
        GameLengthContract::Short => tr(lang, "Short", "Corto"),
        GameLengthContract::Medium => tr(lang, "Medium", "Medio"),
        GameLengthContract::Long => tr(lang, "Long", "Largo"),
    };
    let length = if let Some(estimate) = &metadata.length_estimate {
        let value = label(estimate.value);
        let method = match estimate.method {
            LengthEstimateMethodContract::GenreHeuristic => {
                tr(lang, "Estimated from genre", "Estimación por género")
            }
            LengthEstimateMethodContract::Provider => {
                tr(lang, "Provider estimate", "Estimación del proveedor")
            }
            LengthEstimateMethodContract::User => tr(lang, "User estimate", "Estimación personal"),
        };
        let confidence = match estimate.confidence {
            EstimateConfidenceContract::Low => tr(lang, "Low confidence", "Confianza baja"),
            EstimateConfidenceContract::Medium => tr(lang, "Medium confidence", "Confianza media"),
            EstimateConfidenceContract::High => tr(lang, "High confidence", "Confianza alta"),
        };
        format!("{value} · {method} · {confidence}")
    } else {
        let legacy = match metadata.estimated_length.as_deref() {
            Some("short") => Some(GameLengthContract::Short),
            Some("medium") => Some(GameLengthContract::Medium),
            Some("long") => Some(GameLengthContract::Long),
            _ => None,
        };
        legacy
            .map(|value| {
                format!(
                    "{} · {}",
                    label(value),
                    tr(
                        lang,
                        "Legacy estimate, method unknown",
                        "Estimación anterior, método desconocido"
                    )
                )
            })
            .unwrap_or_else(|| tr(lang, "Unknown", "Desconocida").into())
    };
    format!(
        "{} · {length}",
        tr(lang, "Completion time", "Duración total")
    )
}
fn feature_label(lang: UiLang, value: &str) -> Option<&'static str> {
    match value {
        "controller-full" | "controller" | "controller-support" | "full-controller-support" => {
            Some(tr(
                lang,
                "Full controller support",
                "Compatibilidad total con mando",
            ))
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
pub(crate) fn safe_artwork_url(value: &str) -> Option<String> {
    let url = reqwest::Url::parse(value).ok()?;
    (url.scheme() == "https"
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none())
    .then(|| url.to_string())
}
fn platform_label(value: &str) -> Option<&'static str> {
    match value.to_ascii_lowercase().as_str() {
        "windows" => Some("Windows"),
        "linux" => Some("Linux"),
        "mac" | "macos" => Some("macOS"),
        _ => None,
    }
}
fn platforms_label(lang: UiLang, metadata: &GameMetadata) -> String {
    let mut values: Vec<_> = metadata
        .platforms
        .iter()
        .flatten()
        .filter_map(|value| platform_label(value))
        .collect();
    values.sort_unstable();
    values.dedup();
    let value = if values.is_empty() {
        tr(lang, "Unknown", "Desconocidas").into()
    } else {
        values.join(", ")
    };
    format!(
        "{} · {value}",
        tr(lang, "Provider platforms", "Plataformas del proveedor")
    )
}
fn observation_time(lang: UiLang, label: &str, value: Option<&str>) -> Element {
    let valid = value.filter(|value| {
        time::OffsetDateTime::parse(value, &time::format_description::well_known::Rfc3339).is_ok()
    });
    rsx! {p{class:"muted","{label} · "
        if let Some(at)=valid {time{datetime:"{at}",{crate::localization::timestamp(lang,at)}}}
        else {{tr(lang,"Unknown date","Fecha desconocida")}}
    }}
}
fn cover_reference(
    game: &WeightedPoolGame,
    attrs: &GameAttributes,
    lang: UiLang,
) -> Option<(String, String)> {
    if let Some(value) = attrs.cover.as_deref() {
        return safe_artwork_url(value).map(|url| {
            (
                tr(lang, "Your cover override", "Tu portada personalizada").into(),
                url,
            )
        });
    }
    game.metadata_observations.iter().find_map(|item| {
        item.metadata
            .artwork_url
            .as_deref()
            .and_then(safe_artwork_url)
            .map(|url| {
                (
                    crate::source_label_for_lang(lang, item.source.display_label()).into(),
                    url,
                )
            })
    })
}
#[derive(Clone, Copy, PartialEq)]
enum CoverMessage {
    Invalid,
    Saved,
    Restored,
}
impl CoverMessage {
    fn label(self, lang: UiLang) -> &'static str {
        match self {
            Self::Invalid => tr(
                lang,
                "Use an HTTPS artwork URL without credentials, a query or fragment.",
                "Usa una URL HTTPS de portada sin credenciales, consulta ni fragmento.",
            ),
            Self::Saved => tr(
                lang,
                "Cover override saved.",
                "Portada personalizada guardada.",
            ),
            Self::Restored => tr(
                lang,
                "Provider cover restored.",
                "Portada del proveedor restaurada.",
            ),
        }
    }
}
#[derive(Clone, Copy)]
pub(crate) struct MetadataEditor {
    cover: Signal<String>,
    message: Signal<Option<CoverMessage>>,
    consent: Signal<Option<String>>,
    artwork_failed: Signal<bool>,
    artwork_loaded: Signal<bool>,
}
impl MetadataEditor {
    pub(crate) fn reset(mut self) {
        self.cover.set(String::new());
        self.message.set(None);
        self.hide_cover();
    }
    fn hide_cover(mut self) {
        self.consent.set(None);
        self.artwork_failed.set(false);
        self.artwork_loaded.set(false);
    }
}
pub(crate) fn use_metadata_editor() -> MetadataEditor {
    MetadataEditor {
        cover: use_signal(String::new),
        message: use_signal(|| None),
        consent: use_signal(|| None),
        artwork_failed: use_signal(|| false),
        artwork_loaded: use_signal(|| false),
    }
}
pub(crate) fn render_details(
    lang: UiLang,
    game: &WeightedPoolGame,
    data: DesktopDataState,
    controls: ManualControls,
    mut editor: MetadataEditor,
) -> Element {
    let attrs = (data.category_overrides)()
        .get(&game.id)
        .cloned()
        .unwrap_or_default();
    let cover = cover_reference(game, &attrs, lang);
    let text = (editor.cover)();
    let message = (editor.message)();
    let id = game.id.clone();
    let clear_id = id.clone();
    let monogram = game
        .name
        .trim()
        .chars()
        .next()
        .map(|ch| ch.to_uppercase().to_string())
        .unwrap_or_else(|| "?".into());
    rsx! {
        section {class:"metadata-details",
            h3 {{tr(lang,"Game details","Detalles del juego")}}
            p {class:"muted","{category_summary(lang,game,Some(&attrs))}"}
            if let Some((source,url))=cover{
                {
                    let host = reqwest::Url::parse(&url).ok().and_then(|url|url.host_str().map(str::to_owned)).unwrap_or_default();
                    let approved=(editor.consent)().as_deref()==Some(url.as_str());
                    let failed = (editor.artwork_failed)();
                    let loaded = (editor.artwork_loaded)();
                    let approve_url=url.clone();
                    rsx!{
                        p{class:"muted","{source} · " {tr(lang,"Loading reveals your IP address to the remote host.","Al cargar, el servidor remoto recibe tu dirección IP.")}}
                        if approved {
                            button{class:"ghost",onclick:move |_|editor.hide_cover(),{tr(lang,"Hide remote cover","Ocultar portada remota")}}
                        } else {
                            button{class:"ghost",onclick:move |_|{editor.artwork_failed.set(false);editor.artwork_loaded.set(false);editor.consent.set(Some(approve_url.clone()));},{format!("{} {host}",tr(lang,"Load cover from","Cargar portada de"))}}
                        }
                        div{class:"artwork-preview",
                            if !approved || failed || !loaded {
                                p{class:"artwork-fallback","{monogram} · " {if failed{tr(lang,"Cover unavailable","Portada no disponible")}else if approved{tr(lang,"Loading cover","Cargando portada")}else{tr(lang,"Cover hidden","Portada oculta")}}}
                            }
                            if approved && !failed {
                                img {key:"{url}",src:"{url}",alt:format!("{} {}",tr(lang,"Cover for","Portada de"),game.name),loading:"lazy",referrerpolicy:"no-referrer",
                                    onload:move |_|editor.artwork_loaded.set(true),
                                    onerror:move |_|{editor.artwork_failed.set(true);editor.artwork_loaded.set(false);}
                                }
                            }
                            small {"{source}"}
                        }
                    }
                }
            }else{
                div{class:"artwork-preview",p{class:"artwork-fallback","{monogram} · " {tr(lang,"Cover unknown or unavailable","Portada desconocida o no disponible")}}}
            }
            label {span {{tr(lang,"Your HTTPS cover URL","Tu URL HTTPS de portada")}} input{r#type:"url",value:"{text}",oninput:move |event|{editor.cover.set(event.value());editor.message.set(None);}}}
            div{class:"button-row",
                button{class:"ghost",onclick:move |_|{
                    if let Some(url)=safe_artwork_url(&(editor.cover)()){
                        if library_edit::edit_attributes(controls,data,lang,&id,|item|item.cover=Some(url)){
                            editor.hide_cover();editor.cover.set(String::new());editor.message.set(Some(CoverMessage::Saved));
                        }
                    }else{
                        editor.message.set(Some(CoverMessage::Invalid));
                    }
                },{tr(lang,"Apply cover override","Aplicar portada personalizada")}}
                if attrs.cover.is_some(){button{class:"ghost",onclick:move |_|{
                    if library_edit::edit_attributes(controls,data,lang,&clear_id,|item|item.cover=None){editor.hide_cover();editor.cover.set(String::new());editor.message.set(Some(CoverMessage::Restored));}
                },{tr(lang,"Restore provider cover","Restaurar portada del proveedor")}}}
            }
            if let Some(message)=message {p{role:"status",{message.label(lang)}}}
            details{class:"native-catalog-facets",
                summary{{tr(lang,"Source observations and provenance","Observaciones y procedencia")}}
                if game.metadata_observations.is_empty(){p{class:"muted",{tr(lang,"Provider metadata unknown. Add your own observations below.","Datos del proveedor desconocidos. Añade tus observaciones debajo.")}}}
                for observation in &game.metadata_observations{
                    {
                        let metadata=&observation.metadata;
                        let mut features:Vec<_>=metadata.features.as_ref().into_iter().flatten().filter_map(|value|feature_label(lang,value)).collect();
                        features.sort_unstable();
                        features.dedup();
                        rsx!{
                            article{class:"metadata-observation",
                                strong {{crate::source_label_for_lang(lang,observation.source.display_label())}}
                                {observation_time(lang,tr(lang,"Source fetched","Fuente consultada"),metadata.source_fetched_at.as_deref())}
                                {observation_time(lang,tr(lang,"Metadata observed","Datos observados"),metadata.metadata_observed_at.as_deref())}
                                p {class:"muted",{content_label(lang,metadata.content_type)}}
                                p {"{price_label(lang,metadata)}"}
                                p {"{length_label(lang,metadata)}"}
                                p {{describe_categories(lang,Categories::for_metadata(metadata))}}
                                p {"{platforms_label(lang,metadata)}"}
                                if let Some(date)=metadata.release_date.as_deref().filter(|value|valid_date(value)){p {{format!("{} {}",tr(lang,"Release","Lanzamiento"),crate::localization::date(lang,date))}}}else{p{class:"muted",{tr(lang,"Release date unknown","Fecha de lanzamiento desconocida")}}}
                                if !features.is_empty(){p {class:"muted",{format!("{} · {}",tr(lang,"Provider features","Funciones del proveedor"),features.join(" · "))}}}
                            }
                        }
                    }
                }
                {observation_time(lang,tr(lang,"User override last edited","Última edición del usuario"),attrs.updated_at.as_deref())}
            }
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
    #[test]
    fn fixture_observations_keep_currency_free_status_and_duration_provenance() {
        use crate::contracts::TopGamesPayloadContract;
        let feed: TopGamesPayloadContract = serde_json::from_str(include_str!(
            "../../../tests/fixtures/top-games-producer-v1.json"
        ))
        .unwrap();
        let item = &feed.sources.steamcharts.games[0];
        let metadata = GameMetadata {
            price: item.price.clone(),
            is_free: item.is_free,
            length_estimate: item.length_estimate.clone(),
            estimated_length: item.estimated_length.clone(),
            ..Default::default()
        };
        assert_eq!(price_label(UiLang::En, &metadata), "12.99 USD · Paid");
        assert_eq!(price_label(UiLang::Es, &metadata), "12,99 USD · De pago");
        assert!(length_label(UiLang::En, &metadata)
            .contains("Completion time · Long · Estimated from genre · Low confidence"));
        assert!(length_label(UiLang::Es, &metadata)
            .contains("Duración total · Largo · Estimación por género · Confianza baja"));
        let item = &feed.sources.steamdb.games[0];
        assert_eq!(
            price_label(
                UiLang::En,
                &GameMetadata {
                    price: item.price.clone(),
                    is_free: item.is_free,
                    ..Default::default()
                }
            ),
            "9.5 EUR · Paid"
        );
        assert_eq!(
            price_label(UiLang::En, &GameMetadata::default()),
            "Price unknown · Free status unknown"
        );
        assert_eq!(
            price_label(
                UiLang::Es,
                &GameMetadata {
                    is_free: Some(true),
                    ..Default::default()
                }
            ),
            "Precio desconocido · Gratis"
        );
        assert_eq!(
            price_label(
                UiLang::En,
                &GameMetadata {
                    price: Some(crate::contracts::PriceContract {
                        amount: 0.125001,
                        currency: "EUR".into()
                    }),
                    ..Default::default()
                }
            ),
            "0.125001 EUR · Free status unknown"
        );
        assert_eq!(
            length_label(
                UiLang::Es,
                &GameMetadata {
                    estimated_length: Some("short".into()),
                    ..Default::default()
                }
            ),
            "Duración total · Corto · Estimación anterior, método desconocido"
        );
        assert_eq!(
            length_label(
                UiLang::En,
                &GameMetadata {
                    estimated_length: Some("category_99099".into()),
                    ..Default::default()
                }
            ),
            "Completion time · Unknown"
        );
        assert_eq!(feature_label(UiLang::En, "category_99099"), None);
        assert_eq!(
            feature_label(UiLang::Es, "controller-full"),
            Some("Compatibilidad total con mando")
        );
    }

    #[test]
    fn artwork_and_category_display_hide_opaque_or_unsafe_references() {
        let metadata = GameMetadata {
            tags: Some(vec![
                "category_99099".into(),
                "FPS".into(),
                "local-coop".into(),
            ]),
            platforms: Some(vec!["windows".into(), "opaque-99099".into()]),
            artwork_url: Some("https://images.example.com/cover.png".into()),
            ..Default::default()
        };
        let game = WeightedPoolGame {
            name: "Synthetic".into(),
            metadata_observations: vec![crate::SourceMetadataObservation {
                source: crate::provenance::SourceId::Steamcharts,
                metadata: metadata.clone(),
            }],
            ..Default::default()
        };
        assert!(category_summary(UiLang::En, &game, None).contains("Shooter"));
        assert!(category_summary(UiLang::En, &game, None).contains("Local co-op"));
        assert!(!category_summary(UiLang::En, &game, None).contains("category_99099"));
        let direct = Categories::direct_for_game(&game, None);
        assert!(!direct.play_modes.contains("multiplayer"));
        assert!(Categories::for_game(&game, None)
            .play_modes
            .contains("multiplayer"));
        assert_eq!(
            platforms_label(UiLang::En, &metadata),
            "Provider platforms · Windows"
        );
        assert_eq!(
            cover_reference(&game, &GameAttributes::default(), UiLang::En)
                .unwrap()
                .1,
            "https://images.example.com/cover.png"
        );
        let attrs = GameAttributes {
            cover: Some("https://user.example.com/cover.webp".into()),
            ..Default::default()
        };
        assert_eq!(
            cover_reference(&game, &attrs, UiLang::En).unwrap().1,
            "https://user.example.com/cover.webp"
        );
        for value in [
            "http://images.example.com/a",
            "https://name:pass@images.example.com/a",
            "https://images.example.com/a?token=secret",
            "https://images.example.com/a?x=1",
            "https://images.example.com/a#fragment",
            "file:///D:/cover.png",
        ] {
            assert_eq!(safe_artwork_url(value), None);
        }
    }
}
