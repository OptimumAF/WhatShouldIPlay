use super::{availability_summary, source_chip_attr, source_label_for_display};
use crate::categories::GameAttributes;
use crate::{
    library_edit::{self, PAGE_SIZE},
    localization::{count, count_label},
    tr, DesktopDataState, UiLang, WeightedPoolGame,
};
use dioxus::prelude::*;
use std::collections::{BTreeMap, HashSet};

fn status_label(lang: UiLang, status: &str) -> &'static str {
    match status {
        "played" => tr(lang, "Played", "Jugado"),
        "completed" => tr(lang, "Completed", "Completado"),
        "started" => tr(lang, "Started", "Iniciado"),
        "playing" => tr(lang, "Playing", "Jugando"),
        "abandoned" => tr(lang, "Not tonight", "Esta noche no"),
        "saved" => tr(lang, "Saved", "Guardado"),
        "snoozed" => tr(lang, "Snoozed", "Pospuesto"),
        _ => tr(lang, "Eligible", "Disponible"),
    }
}
fn return_focus(id: &str) {
    let encoded = serde_json::to_string(id).unwrap_or_else(|_| "\"\"".into());
    // The WebView may process eval before Dioxus removes the dialog. Close it
    // first so the row is no longer inert, including programmatic gamepad clicks.
    document::eval(&format!(
        r#"
        (() => {{
            document.getElementById('native-game-detail')?.close();
            requestAnimationFrame(() => {{
                // Native Escape may already have returned focus. Keep any
                // subsequent keyboard or pointer navigation made in this frame.
                const active = document.activeElement;
                if (active && active !== document.body && active !== document.documentElement) return;
                const rows = document.querySelectorAll('[data-native-details]');
                const trigger = [...rows].find(item => item.dataset.nativeDetails === {encoded});
                (trigger || document.getElementById('native-catalog-search'))?.focus();
            }});
        }})();
        "#
    ));
}
#[derive(Props, Clone)]
pub(crate) struct NativeCatalogProps {
    pub lang: UiLang,
    pub games: Vec<WeightedPoolGame>,
    pub query: Signal<String>,
    pub page: Signal<usize>,
    pub played: Signal<Vec<String>>,
    pub completed: Signal<Vec<String>>,
    pub overrides: Signal<BTreeMap<String, GameAttributes>>,
    pub editing: Signal<Option<String>>,
    pub controls: library_edit::ManualControls,
    pub data: DesktopDataState,
    pub all_catalog: Vec<WeightedPoolGame>,
    pub link_target: Signal<String>,
    pub metadata_editor: crate::metadata_details::MetadataEditor,
    pub library_filters: Signal<crate::filters::LocalFilters>,
    pub category_unknown: usize,
}
impl PartialEq for NativeCatalogProps {
    fn eq(&self, other: &Self) -> bool {
        // Signal handles are stable for the app lifetime. Compare snapshot contents
        // and handles actually consumed by browsing; query updates stay in this scope.
        self.lang == other.lang
            && self.games == other.games
            && self.all_catalog == other.all_catalog
            && self.query == other.query
            && self.page == other.page
            && self.played == other.played
            && self.completed == other.completed
            && self.overrides == other.overrides
            && self.editing == other.editing
            && self.library_filters == other.library_filters
            && self.category_unknown == other.category_unknown
    }
}
#[allow(non_snake_case)]
pub(crate) fn NativeCatalog(props: NativeCatalogProps) -> Element {
    let NativeCatalogProps {
        lang,
        games,
        mut query,
        mut page,
        played,
        completed,
        overrides,
        mut editing,
        mut controls,
        mut data,
        all_catalog,
        mut link_target,
        metadata_editor,
        mut library_filters,
        category_unknown,
    } = props;
    let games = &games;
    let all_catalog = &all_catalog;
    let primary = library_filters();
    let search = query();
    let browse = (controls.browse)();
    let attrs = overrides();
    let canonical = crate::identity::canonical_attributes(&attrs);
    let raw_played = played();
    let raw_completed = completed();
    let matching =
        library_edit::catalog_matches(games, &search, &browse, &attrs, &raw_played, &raw_completed);
    let played_ids: HashSet<_> = crate::identity::canonical_ids(&raw_played, &attrs)
        .into_iter()
        .collect();
    let completed_ids: HashSet<_> = crate::identity::canonical_ids(&raw_completed, &attrs)
        .into_iter()
        .collect();
    let page_count = matching.len().div_ceil(PAGE_SIZE).max(1);
    let current_page = page().min(page_count - 1);
    let start_page = current_page
        .saturating_sub(2)
        .min(page_count.saturating_sub(5));
    let end_page = (start_page + 5).min(page_count);
    let detail = editing().and_then(|id| all_catalog.iter().find(|game| game.id == id));
    rsx! {
        section{class:"panel native-library-catalog",
            div{class:"native-catalog-heading",
                h1{{tr(lang,"Your library","Tu biblioteca")}}
                p{role:"status","data-native-catalog-count":"true",{format!("{} / {}",count(lang,matching.len()),count_label(lang,all_catalog.len(),"library title","library titles","título de la biblioteca","títulos de la biblioteca"))}}
            }
            div{class:"native-catalog-toolbar",
                label{class:"catalog-search",
                    span{{tr(lang,"Search games or sources","Buscar juegos o fuentes")}}
                    input{id:"native-catalog-search",r#type:"search",value:"{query}",oninput:move |event|{query.set(event.value());page.set(0);}}
                }
                div{class:"button-row",
                    for (mode,label) in [("list",tr(lang,"List","Lista")),("grid",tr(lang,"Grid","Cuadrícula"))]{
                        button{class:if browse.view==mode{"ghost is-active"}else{"ghost"},"aria-pressed":browse.view==mode,onclick:move |_|{controls.browse.write().view=mode.into();},"{label}"}
                    }
                }
            }
            div{class:"native-catalog-primary",
                {crate::categories::render_category_group(lang,tr(lang,"Genre","Género"),&crate::categories::taxonomy().genres,primary.selected_genres(),move|values|{let mut state=library_filters.write();state.genres=values;state.tag="any".into();page.set(0);})}
                {crate::categories::render_category_group(lang,tr(lang,"Play mode","Modo de juego"),&crate::categories::taxonomy().play_modes,primary.selected_modes(),move|values|{let mut state=library_filters.write();state.play_modes=values;state.play_mode="any".into();page.set(0);})}
                label{class:"native-catalog-check", input{r#type:"checkbox",checked:primary.include_unknown_categories,onchange:move|event|{library_filters.write().include_unknown_categories=event.checked();page.set(0);}}{tr(lang,"Include unknown categories","Incluir categorías desconocidas")}}
                if category_unknown>0{small{{count_label(lang,category_unknown,"unknown active category","unknown active categories","categoría activa desconocida","categorías activas desconocidas")}}}
            }
            details{class:"native-catalog-facets",
                summary{{tr(lang,"Source, status, scope and sort","Fuente, estado, ámbito y orden")} if browse.source!="any"||browse.status!="any"||browse.scope!="any"||browse.sort!="title"||browse.missing{ " · " {tr(lang,"Active","Activo")}}}
                div{class:"native-catalog-controls",
                label{span{{tr(lang,"Collection scope","Ámbito de colección")}}select{value:"{browse.scope}",onchange:move |event|{controls.browse.write().scope=event.value();page.set(0);},
                    option{value:"any",{tr(lang,"All titles","Todos los títulos")}}
                    option{value:"collection",{tr(lang,"My collection","Mi colección")}}
                    option{value:"discover",{tr(lang,"Discover","Descubrir")}}
                }}
                label{span{{tr(lang,"Source","Fuente")}}select{value:"{browse.source}",onchange:move |event|{controls.browse.write().source=event.value();page.set(0);},
                    option{value:"any",{tr(lang,"Any source","Cualquier fuente")}}option{value:"manual",{tr(lang,"Manual","Manual")}}option{value:"steamImport",{tr(lang,"Steam import","Importación de Steam")}}option{value:"scan",{tr(lang,"Local scan","Escaneo local")}}option{value:"steamcharts","SteamCharts"}option{value:"steamdb","SteamDB"}option{value:"twitchmetrics","TwitchMetrics"}option{value:"itchio","itch.io"}
                }}
                label{span{{tr(lang,"Status","Estado")}}select{value:"{browse.status}",onchange:move |event|{controls.browse.write().status=event.value();page.set(0);},
                    option{value:"any",{tr(lang,"Any status","Cualquier estado")}}
                    for value in ["eligible","started","playing","saved","snoozed","abandoned","played","completed"]{option{value:"{value}",{status_label(lang,value)}}}
                    option{value:"favorite",{tr(lang,"Favorites","Favoritos")}}
                }}
                label{span{{tr(lang,"Sort","Orden")}}select{value:"{browse.sort}",onchange:move |event|{controls.browse.write().sort=event.value();page.set(0);},
                    option{value:"title",{tr(lang,"Title A–Z","Título A–Z")}}option{value:"title-desc",{tr(lang,"Title Z–A","Título Z–A")}}option{value:"status",{tr(lang,"Status","Estado")}}option{value:"source",{tr(lang,"Source","Fuente")}}
                }}
                label{class:"native-catalog-check",input{r#type:"checkbox",checked:browse.missing,onchange:move |event|{controls.browse.write().missing=event.checked();page.set(0);}}{tr(lang,"Missing details","Datos faltantes")}}
            }
            }
            details{class:"native-catalog-import",open:(data.manual_games)().is_empty(),summary{{tr(lang,"Add manual games / CSV","Añadir juegos manuales / CSV")}}{library_edit::render_manual_input(lang,controls,data)}}
            {library_edit::render_bulk(lang,controls,data,&matching,all_catalog)}
            if matching.is_empty(){
                p{class:"muted",{tr(lang,"No titles match your Library filters. Clear browsing criteria or review the category filters above.","No hay coincidencias en la biblioteca. Borra la búsqueda o revisa los filtros de categoría.")}}
                button{class:"ghost",onclick:move |_|{query.set(String::new());let view=(controls.browse)().view;controls.browse.set(library_edit::CatalogBrowse{view,..Default::default()});library_filters.set(Default::default());page.set(0);document::eval("requestAnimationFrame(()=>document.querySelector('#native-catalog-search')?.focus());");},{tr(lang,"Clear catalog search and filters","Borrar búsqueda y filtros del catálogo")}}
            }
            ul{class:if browse.view=="grid"{"catalog-list native-catalog-grid"}else{"catalog-list native-catalog-list"},
                for game in matching.iter().skip(current_page*PAGE_SIZE).take(PAGE_SIZE){
                    {
                        let id=game.id.clone();let display_name=game.display_name.clone();let game_name=game.name.clone();
                        let status=library_edit::status_for(game,&attrs,&canonical,&played_ids,&completed_ids);
                        let (owned,installed)=library_edit::availability(game,attrs.get(&game.id));
                        let monogram=game.display_name.chars().next().map(|ch|ch.to_uppercase().to_string()).unwrap_or_else(||"?".into());
                        let details_label=format!("{} {display_name}",tr(lang,"Details for","Detalles de"));
                        let has_link=attrs.get(&game.id).and_then(|value|value.linked_to.as_ref()).is_some();
                        let minutes=attrs.get(&game.id).and_then(|value|value.session_minutes);
                        rsx!{
                            li{key:"{game.id}",class:"catalog-row native-catalog-row",
                                {library_edit::render_select(lang,controls,game)}
                                div{class:"native-catalog-cover","aria-hidden":"true","{monogram}"}
                                div{class:"native-catalog-title",
                                    strong{"{display_name}"}
                                    div{class:"source-chip-row native-catalog-sources",
                                        for source in &game.sources {span{class:"source-chip","data-source":source_chip_attr(source),{source_label_for_display(lang,source)}}}
                                    }
                                    small{{crate::metadata_details::category_summary(lang,game,attrs.get(&game.id))}}
                                    if has_link{small{{tr(lang,"Linked identity","Identidad vinculada")}}}
                                }
                                div{class:"native-catalog-evidence",
                                    small{{match owned{Some(true)=>tr(lang,"Owned","Propio"),Some(false)=>tr(lang,"Not owned","No propio"),None=>tr(lang,"Ownership unknown","Propiedad desconocida")}}}
                                    small{{match installed{Some(true)=>tr(lang,"Installed evidence","Evidencia de instalación"),Some(false)=>tr(lang,"Not installed","No instalado"),None=>tr(lang,"Installation unknown","Instalación desconocida")}}}
                                    small{{status_label(lang,&status)}}
                                    small{{minutes.map(|value|format!("{} min ({})",count(lang,value as usize),tr(lang,"your estimate","tu estimación"))).unwrap_or_else(||tr(lang,"Time unknown","Tiempo desconocido").into())}}
                                }
                                button{class:"ghost","data-native-details":"{game.id}","aria-label":"{details_label}",onclick:move |_|{
                                    link_target.set(String::new());metadata_editor.reset();
                                    if id.starts_with("manual:"){data.manual_edit_id.set(id.clone());data.manual_edit_text.set(game_name.clone());}
                                    editing.set(Some(id.clone()));
                                },{tr(lang,"Details","Detalles")}}
                            }
                        }
                    }
                }
            }
            if page_count>1{
                nav{class:"button-row native-catalog-pages","aria-label":tr(lang,"Catalog pages","Páginas del catálogo"),
                    button{class:"ghost",disabled:current_page==0,onclick:move |_|page.set(current_page-1),{tr(lang,"Previous page","Página anterior")}}
                    for index in start_page..end_page{
                        button{class:if current_page==index{"ghost is-active"}else{"ghost"},"aria-current":if current_page==index{"page"}else{"false"},
                            "aria-label":format!("{} {}",tr(lang,"Page","Página"),count(lang,index+1)),onclick:move |_|page.set(index),{count(lang,index+1)}}
                    }
                    button{class:"ghost",disabled:current_page+1>=page_count,onclick:move |_|page.set(current_page+1),{tr(lang,"Next page","Página siguiente")}}
                    span{class:"muted",{format!("{} / {}",count(lang,current_page+1),count(lang,page_count))}}
                }
            }
        }
        if let Some(game)=detail{
            {
                let id=game.id.clone();let close_id=id.clone();let escape_id=id.clone();
                let current=attrs.get(&id).cloned().unwrap_or_default();let inferred=crate::categories::Categories::direct_for_game(game,Some(&current));
                let genre_id=id.clone();let mode_id=id.clone();let restore_id=id.clone();let restore_genre=id.clone();let restore_mode=id.clone();
                let game_status=library_edit::status_for(game,&attrs,&canonical,&played_ids,&completed_ids);
                rsx!{
                    dialog{id:"native-game-detail",class:"native-catalog-detail", "aria-labelledby":"native-game-heading",
                        onmounted:move |_|{document::eval("document.getElementById('native-game-detail')?.showModal();document.querySelector('#native-close-detail')?.focus();");},
                        onkeydown:move |event|{if event.key()==Key::Escape{editing.set(None);return_focus(&escape_id);}},
                        div{class:"native-detail-header",
                            h2{id:"native-game-heading","{game.display_name}"}
                            button{id:"native-close-detail",class:"ghost",onclick:move |_|{editing.set(None);return_focus(&close_id);},{tr(lang,"Close details","Cerrar detalles")}}
                        }
                        p{class:"muted",{availability_summary(lang,&game.source_ids,&game.scan_evidence)}}
                        {library_edit::render_detail_status(lang,controls,data,game,&game_status)}
                        {library_edit::render_favorite(lang,controls,data,game)}
                        {library_edit::render_detail_collection(lang,controls,data,&id)}
                        {library_edit::render_manual_details(lang,controls,data,game,editing)}
                        if (controls.message)()!=library_edit::LibraryMessage::Idle{p{role:"status",{(controls.message)().label(lang)}}}
                        {crate::metadata_details::render_details(lang,game,data,controls,metadata_editor)}
                        h3{{tr(lang,"Your metadata overrides","Tus datos personalizados")}}
                        p{class:"muted",{tr(lang,"Your category choices replace provider classifications in that dimension. Reset details to use provider observations again.","Tus categorías reemplazan las clasificaciones del proveedor en esa dimensión. Restablece los datos para usar las observaciones del proveedor.")}}
                        p{class:"muted",{if current.genres.is_some(){tr(lang,"Genre · Your override","Género · Tu personalización")}else{tr(lang,"Genre · Provider observations","Género · Observaciones del proveedor")}}}
                        p{class:"muted",{if current.play_modes.is_some(){tr(lang,"Play mode · Your override","Modo de juego · Tu personalización")}else{tr(lang,"Play mode · Provider observations","Modo de juego · Observaciones del proveedor")}}}
                        {crate::categories::render_category_group(lang,tr(lang,"Genre","Género"),&crate::categories::taxonomy().genres,inferred.genres.into_iter().collect(),move |values|{library_edit::edit_attributes(controls,data,lang,&genre_id,|item|item.genres=Some(values));})}
                        {crate::categories::render_category_group(lang,tr(lang,"Play mode","Modo de juego"),&crate::categories::taxonomy().play_modes,inferred.play_modes.into_iter().collect(),move |values|{library_edit::edit_attributes(controls,data,lang,&mode_id,|item|item.play_modes=Some(values));})}
                        div{class:"button-row",
                            if current.genres.is_some(){button{class:"ghost",onclick:move |_|{library_edit::edit_attributes(controls,data,lang,&restore_genre,|item|item.genres=None);},{tr(lang,"Restore provider genres","Restaurar géneros del proveedor")}}}
                            if current.play_modes.is_some(){button{class:"ghost",onclick:move |_|{library_edit::edit_attributes(controls,data,lang,&restore_mode,|item|item.play_modes=None);},{tr(lang,"Restore provider play modes","Restaurar modos del proveedor")}}}
                        }
                        {crate::filters::render_game_context(lang,&id,data,controls)}
                        {crate::identity::render_link_editor(lang,game,all_catalog,overrides,link_target,move |id,target|library_edit::set_link(controls,data,lang,id,target))}
                        button{class:"ghost",onclick:move |_|{if library_edit::edit_attributes(controls,data,lang,&restore_id,library_edit::clear_metadata_overrides){metadata_editor.reset();}},{tr(lang,"Reset details to provider","Restablecer datos del proveedor")}}
                    }
                }
            }
        }
    }
}
