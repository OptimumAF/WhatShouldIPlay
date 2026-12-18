use crate::{tr, UiLang};
use time::{format_description::well_known::Rfc3339, OffsetDateTime, UtcOffset};

pub(crate) fn decimal(lang: UiLang, value: f64, precision: usize) -> String {
    let formatted = format!("{value:.precision$}");
    if matches!(lang, UiLang::Es) {
        formatted.replace('.', ",")
    } else {
        formatted
    }
}

pub(crate) fn date(lang: UiLang, value: &str) -> String {
    let parts = value.split('-').collect::<Vec<_>>();
    if parts.len() != 3
        || parts
            .iter()
            .any(|part| part.is_empty() || !part.bytes().all(|byte| byte.is_ascii_digit()))
    {
        return tr(lang, "Date unknown", "Fecha desconocida").into();
    }
    match lang {
        UiLang::En => format!("{}/{}/{}", parts[1], parts[2], parts[0]),
        UiLang::Es => format!("{}/{}/{}", parts[2], parts[1], parts[0]),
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
    match lang {
        UiLang::En => format!("{amount} {unit} ago"),
        UiLang::Es => format!("Hace {amount} {unit}"),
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
            "Shared feed unavailable; bundled snapshot loaded.",
            "Fuente compartida no disponible; instantánea incluida cargada.",
        ),
        "loaded" => tr(lang, "Loaded online sources.", "Fuentes en línea cargadas."),
        "failed" => tr(
            lang,
            "Online load failed. Try again in Settings.",
            "Falló la carga en línea. Vuelve a intentar en Ajustes.",
        ),
        _ => tr(lang, "Idle", "En espera"),
    }
}

pub(crate) fn storage_notice(lang: UiLang, notice: &str) -> String {
    if matches!(lang, UiLang::En) {
        return notice.to_string();
    }
    let message = if notice.starts_with("Desktop state could not be loaded") {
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
        .filter(|code| code.bytes().all(|byte| byte.is_ascii_digit()));
    if let Some(code) = code {
        format!("{message} Código del sistema: {code}.")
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
    }
}
