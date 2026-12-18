use crate::{tr, UiLang};
use dioxus::prelude::*;

pub(crate) fn use_couch_mode() -> Signal<bool> {
    let active = use_signal(|| false);
    let window = dioxus::desktop::use_window();
    use_effect(move || {
        let enabled = active();
        window.set_fullscreen(enabled);
        if enabled {
            document::eval(include_str!("couch.js"));
        } else {
            document::eval("window.__wsipCouchCleanup?.();");
        }
    });
    active
}

pub(crate) fn render_control(lang: UiLang, mut active: Signal<bool>) -> Element {
    rsx! {
        button {class:"ghost couch-toggle", "data-couch-exit": if active() {"true"} else {"false"}, onclick:move |_|active.set(!active()),
            {if active(){tr(lang,"Exit couch mode","Salir del modo sofá")}else{tr(lang,"Couch mode","Modo sofá")}}
        }
        if active() {
            section {class:"couch-help",
                p { {tr(lang,"Arrow keys move focus • Enter confirms • Escape exits. A standard-mapping controller uses the D-pad or left stick, A to confirm and B to exit.","Las flechas mueven el foco • Intro confirma • Esc sale. Un mando estándar usa la cruceta o el stick izquierdo, A confirma y B sale.")} }
                p {role:"status","data-couch-controller":"true",
                    "data-status-connected":tr(lang,"Standard controller connected","Mando estándar conectado"),
                    "data-status-disconnected":tr(lang,"No standard controller detected. Keyboard remains available.","No se detecta mando estándar. El teclado sigue disponible."),
                    "data-status-unavailable":tr(lang,"Controller API unavailable. Keyboard remains available.","API de mando no disponible. El teclado sigue disponible."),
                }
            }
        }
    }
}
