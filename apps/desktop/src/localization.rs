use crate::{tr, UiLang};
use time::{format_description::well_known::Rfc3339, OffsetDateTime, UtcOffset};

pub(crate) fn decimal(lang: UiLang, value: f64, precision: usize) -> String {
    if !value.is_finite() {
        return tr(lang, "Unknown", "Desconocido").into();
    }
    let formatted = format!("{value:.precision$}");
    if let Some((whole, fraction)) = formatted.split_once('.') {
        format!(
            "{}{}{fraction}",
            group_digits(lang, whole),
            if matches!(lang, UiLang::Es) { ',' } else { '.' }
        )
    } else {
        group_digits(lang, &formatted)
    }
}

fn group_digits(lang: UiLang, whole: &str) -> String {
    let separator = if matches!(lang, UiLang::Es) { '.' } else { ',' };
    let (sign, digits) = whole
        .strip_prefix('-')
        .map_or(("", whole), |value| ("-", value));
    let mut out = String::from(sign);
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index) % 3 == 0 {
            out.push(separator);
        }
        out.push(digit);
    }
    out
}

pub(crate) fn count(lang: UiLang, value: usize) -> String {
    group_digits(lang, &value.to_string())
}

pub(crate) fn count_label(
    lang: UiLang,
    value: usize,
    en_singular: &'static str,
    en_plural: &'static str,
    es_singular: &'static str,
    es_plural: &'static str,
) -> String {
    let label = if value == 1 {
        tr(lang, en_singular, es_singular)
    } else {
        tr(lang, en_plural, es_plural)
    };
    format!("{} {label}", count(lang, value))
}

pub(crate) fn parse_date(value: &str) -> Option<time::Date> {
    let format = time::format_description::parse_borrowed::<2>("[year]-[month]-[day]").ok()?;
    time::Date::parse(value, &format).ok()
}

pub(crate) fn date(lang: UiLang, value: &str) -> String {
    let Some(date) = parse_date(value) else {
        return tr(lang, "Date unknown", "Fecha desconocida").into();
    };
    let month = u8::from(date.month());
    match lang {
        UiLang::En => format!("{month:02}/{:02}/{:04}", date.day(), date.year()),
        UiLang::Es => format!("{:02}/{month:02}/{:04}", date.day(), date.year()),
    }
}

pub(crate) fn timestamp(lang: UiLang, value: &str) -> String {
    let Ok(at) = OffsetDateTime::parse(value, &Rfc3339) else {
        return tr(lang, "Time unknown", "Hora desconocida").into();
    };
    let at = at.to_offset(UtcOffset::UTC);
    let date_text = format!(
        "{:04}-{:02}-{:02}",
        at.year(),
        u8::from(at.month()),
        at.day()
    );
    format!(
        "{} {:02}:{:02} UTC",
        date(lang, &date_text),
        at.hour(),
        at.minute()
    )
}

pub(crate) fn freshness(lang: UiLang, value: &str) -> String {
    let Ok(at) = OffsetDateTime::parse(value, &Rfc3339) else {
        return tr(lang, "Freshness unknown", "Actualización desconocida").into();
    };
    let elapsed = OffsetDateTime::now_utc() - at;
    if elapsed.is_negative() {
        return tr(
            lang,
            "Observation time is in the future",
            "La fecha observada es futura",
        )
        .into();
    }
    let days = elapsed.whole_days();
    let hours = elapsed.whole_hours();
    let mins = elapsed.whole_minutes();
    let (amount, unit) = if days > 0 {
        (
            days,
            if days == 1 {
                tr(lang, "day", "día")
            } else {
                tr(lang, "days", "días")
            },
        )
    } else if hours > 0 {
        (
            hours,
            if hours == 1 {
                tr(lang, "hour", "hora")
            } else {
                tr(lang, "hours", "horas")
            },
        )
    } else if mins > 0 {
        (
            mins,
            if mins == 1 {
                tr(lang, "minute", "minuto")
            } else {
                tr(lang, "minutes", "minutos")
            },
        )
    } else {
        return tr(lang, "Just now", "Ahora mismo").into();
    };
    let amount = group_digits(lang, &amount.to_string());
    match lang {
        UiLang::En => format!("{amount} {unit} ago"),
        UiLang::Es => format!("Hace {amount} {unit}"),
    }
}

/// Source notes are diagnostics from the feed or provider, and may contain
/// raw HTTP exceptions. Render the supported outcomes in the interface locale.
pub(crate) fn provider_note(lang: UiLang, note: &str) -> &'static str {
    if note.trim().is_empty() {
        ""
    } else if note.starts_with("SteamDB chart snapshot.") {
        tr(
            lang,
            "Rankings from a SteamDB chart snapshot.",
            "Clasificación de una captura de SteamDB.",
        )
    } else if note.starts_with("Steam charts API fallback.") {
        tr(
            lang,
            "Rankings from the Steam charts API.",
            "Clasificación de la API de Steam.",
        )
    } else if note.starts_with("Direct SteamDB scrape") {
        tr(
            lang,
            "SteamDB supplied a direct observation.",
            "SteamDB proporcionó una observación directa.",
        )
    } else if note.starts_with("SteamDB blocked") {
        tr(lang,"SteamDB was unavailable. The Steam charts API supplied these observations.","SteamDB no estaba disponible. La API de listas de Steam proporcionó estas observaciones.")
    } else if note.starts_with("Using cached data from") {
        if note.contains("because refresh failed: Request failed (429) for ") {
            return tr(
                lang,
                "The source limited requests. These games are from the last successful update.",
                "La fuente limitó las solicitudes. Estos juegos son de la última actualización correcta.",
            );
        }
        tr(
            lang,
            "The latest refresh failed. The previous valid observation is available.",
            "Falló la última actualización. La última observación válida está disponible.",
        )
    } else if note.starts_with("A refresh provided no newer valid observation") {
        tr(
            lang,
            "The refresh did not provide newer valid data.",
            "La actualización no proporcionó datos válidos más recientes.",
        )
    } else {
        tr(lang,"Additional source diagnostic reported. See the observation status and times.","La fuente informó un diagnóstico adicional. Consulta el estado y las fechas de observación.")
    }
}

pub(crate) fn source_status(lang: UiLang, state: &str) -> &'static str {
    match state {
        "loading" => tr(
            lang,
            "Loading online sources…",
            "Cargando fuentes en línea…",
        ),
        "retained" => tr(
            lang,
            "Some earlier observations were retained.",
            "Se conservaron algunas observaciones anteriores.",
        ),
        "bundled" => tr(
            lang,
            "Used the bundled snapshot where online data was unavailable or older.",
            "Se usó la instantánea incluida cuando faltaban datos en línea válidos o eran anteriores.",
        ),
        "cached" => tr(
            lang,
            "Some sources supplied cached games. Check the dates in Settings.",
            "Algunas fuentes usaron juegos en caché. Consulta las fechas en Ajustes.",
        ),
        "loaded" => tr(lang, "Loaded online sources.", "Fuentes en línea cargadas."),
        "failed" => tr(
            lang,
            "Online load failed. Check your connection and retry in Settings.",
            "Falló la carga en línea. Comprueba la conexión y vuelve a intentarlo en Ajustes.",
        ),
        _ => tr(lang, "Idle", "En espera"),
    }
}

pub(crate) fn validation_detail(lang: UiLang, detail: &str) -> Option<&'static str> {
    Some(match detail {
        "invalid manual ID" => tr(
            lang,
            "Invalid manual game ID.",
            "ID de juego manual inválido.",
        ),
        "empty manual game name" => tr(
            lang,
            "A manual game name is empty.",
            "Falta el nombre de un juego manual.",
        ),
        "duplicate manual ID" => tr(
            lang,
            "Duplicate manual game ID.",
            "ID de juego manual duplicado.",
        ),
        "invalid desktop settings" => tr(
            lang,
            "Invalid desktop settings.",
            "Configuración de escritorio inválida.",
        ),
        "too many profiles" => tr(lang, "Too many profiles.", "Demasiados perfiles."),
        "invalid local profile" => tr(lang, "Invalid local profile.", "Perfil local inválido."),
        "unknown active profile ID" => tr(
            lang,
            "The active profile ID is unknown.",
            "El ID del perfil activo es desconocido.",
        ),
        "invalid Steam import record" => tr(
            lang,
            "Invalid Steam import record.",
            "Registro de Steam inválido.",
        ),
        "too many collections" => tr(lang, "Too many collections.", "Demasiadas colecciones."),
        "invalid collection" => tr(lang, "Invalid collection.", "Colección inválida."),
        "too many journal events" => tr(
            lang,
            "Too many journal events.",
            "Demasiados eventos del diario.",
        ),
        "invalid journal event" => tr(
            lang,
            "Invalid journal event.",
            "Evento del diario inválido.",
        ),
        "too many spin history entries" => tr(
            lang,
            "Too many spin history entries.",
            "Demasiadas entradas del historial de giros.",
        ),
        "too many category overrides" => tr(
            lang,
            "Too many category overrides.",
            "Demasiadas categorías personalizadas.",
        ),
        "unsafe cover reference" => tr(
            lang,
            "Invalid or unsafe cover URL.",
            "URL de portada inválida o insegura.",
        ),
        "invalid or cyclic identity link" => tr(
            lang,
            "Invalid or cyclic identity link.",
            "Vínculo de identidad inválido o circular.",
        ),
        "invalid game attributes" => tr(
            lang,
            "Invalid game attributes.",
            "Atributos de juego inválidos.",
        ),
        "invalid category override" => tr(
            lang,
            "Invalid category override.",
            "Categoría personalizada inválida.",
        ),
        "invalid or conflicting status ID" => tr(
            lang,
            "Invalid or conflicting game status.",
            "Estado de juego inválido o en conflicto.",
        ),
        "invalid spin history entry" => tr(
            lang,
            "Invalid spin history entry.",
            "Entrada del historial de giros inválida.",
        ),
        "duplicate spin history source ID" => tr(
            lang,
            "Duplicate source in a history entry.",
            "Fuente duplicada en una entrada del historial.",
        ),
        "unsupported manual library version" => tr(
            lang,
            "Unsupported manual library version.",
            "Versión de biblioteca manual no compatible.",
        ),
        "primary desktop state is missing" | "primary missing; explicit recovery required" => tr(
            lang,
            "The primary workspace is missing. Recovery confirmation is required.",
            "Falta el espacio de trabajo principal. Confirma la recuperación.",
        ),
        "desktop state exceeds size limit" => tr(
            lang,
            "Desktop workspace exceeds the size limit.",
            "El espacio de escritorio supera el límite de tamaño.",
        ),
        "unsupported desktop state version" | "unsupported legacy desktop state version" => tr(
            lang,
            "Unsupported desktop workspace version.",
            "Versión del espacio de escritorio no compatible.",
        ),
        _ => return None,
    })
}

pub(crate) fn storage_notice(lang: UiLang, notice: &str) -> String {
    let message = if notice.starts_with("Library save failed") {
        tr(
            lang,
            "Library changes could not be saved. The previous state is preserved.",
            "No se pudieron guardar los cambios de la biblioteca. Se conservó el estado anterior.",
        )
    } else if notice.starts_with("Library undo failed") {
        tr(
            lang,
            "The library undo could not be saved. The previous state is preserved.",
            "No se pudo guardar la restauración de la biblioteca. Se conservó el estado anterior.",
        )
    } else if matches!(lang, UiLang::En) {
        return notice.to_string();
    } else if notice.starts_with("Desktop state could not be loaded") {
        if notice.contains("prior saved copy") {
            "No se pudo cargar el estado. La copia anterior está abierta en memoria. Confirma la recuperación para guardar los cambios y conservar el archivo dañado."
        } else {
            "No se pudo cargar el estado. El archivo original se conservó."
        }
    } else if notice.starts_with("Desktop state could not be saved") {
        "No se pudo guardar el estado. Los cambios siguen disponibles durante esta sesión."
    } else if notice.starts_with("Recovery failed") {
        "Falló la recuperación. Los datos originales se conservaron."
    } else if notice.starts_with("Manual rename was not applied") {
        "No se pudo cambiar el nombre del juego manual."
    } else if notice.starts_with("Manual status could not be saved") {
        "No se pudo guardar el estado del juego manual. Se conservó su estado anterior."
    } else {
        "No se pudo actualizar el espacio local."
    };
    let code = notice
        .split_once("(os error ")
        .and_then(|(_, remaining)| remaining.split_once(')'))
        .map(|(code, _)| code)
        .filter(|code| !code.is_empty() && code.bytes().all(|byte| byte.is_ascii_digit()));
    if let Some(code) = code {
        format!(
            "{message} {}: {code}.",
            tr(lang, "System error code", "Código del sistema")
        )
    } else if let Some(detail) = notice
        .split_once('(')
        .and_then(|(_, rest)| rest.split_once(')'))
        .and_then(|(detail, _)| validation_detail(lang, detail))
    {
        format!("{message} {detail}")
    } else {
        message.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn display_only_formatting_preserves_utc_and_explicit_unknowns() {
        assert_eq!(decimal(UiLang::En, 1.25, 2), "1.25");
        assert_eq!(decimal(UiLang::Es, 1.25, 2), "1,25");
        assert_eq!(
            timestamp(UiLang::En, "2026-12-18T04:31:02-08:00"),
            "12/18/2026 12:31 UTC"
        );
        assert_eq!(
            timestamp(UiLang::Es, "2026-12-18T04:31:02-08:00"),
            "18/12/2026 12:31 UTC"
        );
        assert_eq!(timestamp(UiLang::Es, ""), "Hora desconocida");
        assert_eq!(decimal(UiLang::En, 1234.5, 2), "1,234.50");
        assert_eq!(decimal(UiLang::Es, -1234.5, 2), "-1.234,50");
        assert_eq!(count(UiLang::Es, 5000), "5.000");
        assert_eq!(
            count_label(UiLang::En, 1, "game", "games", "juego", "juegos"),
            "1 game"
        );
        assert_eq!(
            count_label(UiLang::Es, 2, "game", "games", "juego", "juegos"),
            "2 juegos"
        );
        assert_eq!(date(UiLang::Es, "2026-02-30"), "Fecha desconocida");
        assert_eq!(date(UiLang::En, "2026-12-18"), "12/18/2026");
    }

    #[test]
    fn provider_diagnostics_do_not_echo_raw_request_details() {
        let limited = "Using cached data from 2026-12-18T22:03:57.043Z because refresh failed: Request failed (429) for https://itch.io/games/top-rated";
        assert!(provider_note(UiLang::En, limited).contains("limited requests"));
        assert!(provider_note(UiLang::Es, limited).contains("limitó las solicitudes"));
        assert!(!provider_note(UiLang::Es, limited).contains("https://"));
        assert!(
            !provider_note(UiLang::En, &limited.replace("429", "503")).contains("limited requests")
        );
        assert!(provider_note(UiLang::En, "SteamDB chart snapshot.").contains("SteamDB"));
        assert!(provider_note(UiLang::Es, "Steam charts API fallback.").contains("API de Steam"));
        let note="SteamDB blocked scraping; used Steam charts API fallback. (Request failed (403) for https://example.test/private)";
        assert_eq!(provider_note(UiLang::Es,note),"SteamDB no estaba disponible. La API de listas de Steam proporcionó estas observaciones.");
        assert!(!provider_note(UiLang::En, note).contains("https://"));
        assert!(!provider_note(
            UiLang::Es,
            "Unhandled transport error at https://example.test/"
        )
        .contains("transport"));
    }

    #[test]
    fn library_storage_notices_are_safe_in_both_languages() {
        let failure =
            "Library save failed (synthetic private path). The previous state is preserved.";
        assert_eq!(
            storage_notice(UiLang::En, failure),
            "Library changes could not be saved. The previous state is preserved."
        );
        assert_eq!(
            storage_notice(UiLang::Es, failure),
            "No se pudieron guardar los cambios de la biblioteca. Se conservó el estado anterior."
        );
        let undo = "Library undo failed (Permission denied (os error 5)). The previous state is preserved.";
        assert_eq!(storage_notice(UiLang::En, undo), "The library undo could not be saved. The previous state is preserved. System error code: 5.");
        assert_eq!(storage_notice(UiLang::Es, undo), "No se pudo guardar la restauración de la biblioteca. Se conservó el estado anterior. Código del sistema: 5.");
    }
}
