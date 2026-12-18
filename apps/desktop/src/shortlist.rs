use crate::{
    categories::GameAttributes, engine::pick_weighted_index, tr, UiLang, WeightedPoolGame,
};
use dioxus::prelude::*;
use std::collections::BTreeMap;

#[derive(Clone, Debug)]
struct ShortlistSnapshot {
    ids: Vec<String>,
    weights: Vec<f64>,
    choices: Vec<usize>,
    attempts: u8,
}
#[derive(Clone, Copy)]
pub(crate) struct ShortlistState {
    pub(crate) showing: Signal<bool>,
    snapshot: Signal<Option<ShortlistSnapshot>>,
}
pub(crate) fn use_shortlist_state() -> ShortlistState {
    ShortlistState {
        showing: use_signal(|| false),
        snapshot: use_signal(|| None),
    }
}
fn sample(weights: &[f64], rng: &mut impl rand::Rng) -> Vec<usize> {
    let sanitized = crate::engine::calculate_effective_weights(weights, weights.len());
    let mut remaining: Vec<_> = sanitized
        .iter()
        .enumerate()
        .map(|(index, weight)| (index, *weight))
        .collect();
    let mut choices = Vec::new();
    while choices.len() < 3 && !remaining.is_empty() {
        let draw_weights: Vec<_> = remaining.iter().map(|(_, weight)| *weight).collect();
        if draw_weights.iter().sum::<f64>() <= 0.0 {
            break;
        }
        let drawn = pick_weighted_index(&draw_weights, rng);
        choices.push(remaining.remove(drawn).0);
    }
    choices
}
pub(crate) fn render_switch(lang: UiLang, mut state: ShortlistState, disabled: bool) -> Element {
    rsx! {
        div {class:"button-row","data-choice-modes":"true",
            button {class:if (state.showing)(){"ghost"}else{"ghost is-active"},"aria-pressed":!(state.showing)(),disabled,onclick:move |_|state.showing.set(false),{tr(lang,"Pick for me","Elige por mí")}}
            button {class:if (state.showing)(){"ghost is-active"}else{"ghost"},"aria-pressed":(state.showing)(),disabled,onclick:move |_|state.showing.set(true),{tr(lang,"Show three","Mostrar tres")}}
        }
    }
}
pub(crate) fn render_shortlist(
    lang: UiLang,
    mut state: ShortlistState,
    pool: &[WeightedPoolGame],
    weights: &[f64],
    catalog: &[WeightedPoolGame],
    attributes: Signal<BTreeMap<String, GameAttributes>>,
    spinning: Signal<bool>,
    choose: impl Fn(usize) + Clone + 'static,
) -> Element {
    let ids: Vec<_> = pool.iter().map(|game| game.id.clone()).collect();
    let snapshot = (state.snapshot)();
    let live = snapshot.filter(|saved| saved.ids == ids && saved.weights == weights);
    let attempts = live.as_ref().map_or(0, |saved| saved.attempts);
    let candidates = live.as_ref().map_or(Vec::new(), |saved| {
        saved
            .choices
            .iter()
            .filter_map(|index| pool.get(*index).map(|game| (*index, game.clone())))
            .collect()
    });
    let weights = weights.to_vec();
    let attrs = crate::identity::canonical_attributes(&attributes());
    let total: f64 = weights.iter().sum();
    let odds = weights
        .iter()
        .map(|value| if total > 0.0 { value / total } else { 0.0 })
        .collect::<Vec<_>>();
    let current_ids = ids.clone();
    let current_weights = weights.clone();
    let empty = pool.is_empty();
    rsx! {
        section {class:"shortlist",
            h3 { {tr(lang,"A short list for tonight","Lista corta para esta noche")} }
            p {class:"muted",{tr(lang,"Up to three different eligible games, sampled without replacement with the current draw weights. Zero-weight entries are not offered once positive weights run out. You choose the final game.","Hasta tres juegos distintos elegibles, seleccionados sin reemplazo con los pesos actuales. Las entradas con peso cero no se ofrecen cuando se agotan los pesos positivos. Tú eliges el juego final.")}}
            if empty{p {class:"muted",{tr(lang,"No eligible games for this shortlist.","No hay juegos elegibles para la lista.")}}}
            else {
                button {class:"ghost",disabled:spinning()||attempts>=4,onclick:move |_|{
                    let choices=sample(&weights,&mut rand::rng());
                    state.snapshot.set(Some(ShortlistSnapshot{ids:ids.clone(),weights:weights.clone(),choices,attempts:attempts+1}));
                }, {if attempts==0{tr(lang,"Generate shortlist","Generar lista corta")}else{tr(lang,"Refresh shortlist","Actualizar lista corta")}}}
                p {class:"muted",{format!("{attempts}/4 {}",tr(lang,"generations for these rules","generaciones para estas reglas"))}}
                if attempts>=4{p{role:"status",{tr(lang,"Shortlist refreshes exhausted until the eligible pool changes.","Actualizaciones agotadas hasta que cambie la lista elegible.")}}}
                div {class:"shortlist-grid",
                    for (index,game) in candidates {
                        {
                            let action=choose.clone();
                            let metadata=attrs.get(&game.id);
                            let observed=catalog.iter().find(|item|item.id==game.id).unwrap_or(&game);
                            let owned=metadata.and_then(|value|value.owned);
                            let installed=metadata.and_then(|value|value.installed);
                            let ownership=match owned{Some(true)=>tr(lang,"Owned · confirmed","Propio · confirmado"),Some(false)=>tr(lang,"Not owned","No propio"),None if observed.source_ids.contains(&crate::provenance::SourceId::SteamImport)=>tr(lang,"Owned · Steam import","Propio · Steam"),None=>tr(lang,"Ownership unknown","Propiedad desconocida")};
                            let installation=match installed{Some(true)=>tr(lang,"Installed · confirmed","Instalado · confirmado"),Some(false)=>tr(lang,"Not installed","No instalado"),None if observed.scan_evidence.iter().any(|evidence|evidence.kind==crate::provenance::ScanEvidenceKind::Manifest)=>tr(lang,"Manifest and directory observed","Manifiesto y carpeta observados"),None=>tr(lang,"Installation unknown","Instalación desconocida")};
                            let choice_ids=current_ids.clone();let choice_weights=current_weights.clone();
                            let label=format!("{} {}",tr(lang,"Choose","Elegir"),game.display_name);
                            let chance=crate::format_odds(lang,odds.get(index).copied().unwrap_or(0.0));
                            let time=metadata.and_then(|value|value.session_minutes).map(|value|format!("{} min ({})",crate::localization::count(lang,value as usize),tr(lang,"your estimate","tu estimación"))).unwrap_or_else(||tr(lang,"Session time unknown","Tiempo de sesión desconocido").into());
                            let players=metadata.and_then(|value|value.players).map(|value|format!("{} ({})",crate::localization::count_label(lang,value as usize,"player","players","jugador","jugadores"),tr(lang,"your estimate","tu estimación"))).unwrap_or_else(||tr(lang,"Players unknown","Jugadores desconocidos").into());
                            rsx!{
                                article {class:"shortlist-card",key:"{game.id}",
                                    h3 {"{game.display_name}"}
                                    p {class:"muted","{crate::localize_source_chain(lang,&game.sources.join(\" + \"))}"}
                                    p {class:"muted","{ownership} · {installation}"}
                                    p {class:"muted","{time} · {players}"}
                                    p {class:"muted",{format!("{} · {} {chance}",tr(lang,"Meets your active eligibility constraints","Cumple tus restricciones activas"),tr(lang,"Wheel odds","Probabilidad en ruleta"))}}
                                    button {"aria-label":"{label}",disabled:spinning(),onclick:move |_|{if spinning(){return;}if let Some(mut snapshot)=(state.snapshot)().filter(|entry|entry.ids==choice_ids&&entry.weights==choice_weights&&entry.choices.contains(&index)){snapshot.choices.clear();state.snapshot.set(Some(snapshot));action(index);}},{tr(lang,"Choose this game","Elegir este juego")}}
                                }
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
    fn shortlist_stops_when_positive_weights_are_exhausted() {
        assert_eq!(sample(&[0.0, 1.0, 0.0], &mut rand::rng()), vec![1]);
        let all_zero = sample(&[0.0, 0.0, 0.0], &mut rand::rng());
        assert_eq!(
            all_zero.len(),
            3,
            "all-zero initial pool uses equal fallback"
        );
    }
    #[test]
    fn shortlist_returns_three_distinct_eligible_indices_at_most() {
        for size in [0, 1, 2, 3, 100] {
            let indices = sample(&vec![1.0; size], &mut rand::rng());
            assert_eq!(indices.len(), size.min(3));
            assert!(indices.iter().all(|index| *index < size));
            let unique: std::collections::HashSet<_> = indices.iter().collect();
            assert_eq!(indices.len(), unique.len());
        }
    }
}
