use crate::{
    categories::GameAttributes,
    engine::{pick_weighted_index, SelectionMode, SpinOperation},
    tr, UiLang, WeightedPoolGame,
};
use dioxus::prelude::*;
use std::collections::{BTreeMap, BTreeSet};

const VETO_LIMIT: usize = 2;

#[derive(Clone, Debug, Default)]
struct Member {
    name: String,
    platform: String,
    titles: BTreeSet<String>,
    ready: bool,
}

fn member(lang: UiLang, n: usize) -> Member {
    Member {
        name: format!("{} {n}", tr(lang, "Player", "Jugador")),
        platform: "Windows".into(),
        ..Default::default()
    }
}
#[derive(Clone, Debug, Default)]
pub(crate) struct Group {
    people: Vec<Member>,
    capacity: BTreeMap<String, Option<u32>>,
    crossplay: BTreeSet<String>,
    vetoes: BTreeSet<String>,
    result: Option<SpinOperation>,
    accepted: bool,
    query: String,
    limit: usize,
}

#[derive(Default)]
struct Pool {
    eligible: Vec<WeightedPoolGame>,
    unconfirmed: usize,
    insufficient: usize,
    crossplay_missing: usize,
    vetoed: usize,
}
impl Group {
    fn new(lang: UiLang) -> Self {
        Self {
            people: vec![member(lang, 1), member(lang, 2)],
            limit: 24,
            ..Default::default()
        }
    }
    fn ready(&self) -> bool {
        (2..=8).contains(&self.people.len())
            && self.people.iter().all(|person| {
                person.ready && !person.name.trim().is_empty() && !person.titles.is_empty()
            })
    }
    fn mixed(&self) -> bool {
        self.people
            .windows(2)
            .any(|pair| pair[0].platform != pair[1].platform)
    }
    fn reset_consent(&mut self) {
        self.people.iter_mut().for_each(|p| p.ready = false);
        self.result = None;
        self.accepted = false;
    }
    fn remove(&mut self, index: usize) {
        if self.people.len() > 2 && index < self.people.len() {
            self.people.remove(index);
            self.crossplay.clear();
            self.reset_consent();
        }
    }
    fn platform(&mut self, index: usize, platform: String) {
        if let Some(p) = self.people.get_mut(index) {
            p.platform = platform;
            p.titles.clear();
            self.crossplay.clear();
            self.reset_consent();
        }
    }
    fn count(&self, id: &str, attrs: &BTreeMap<String, GameAttributes>) -> Option<u32> {
        self.capacity
            .get(id)
            .copied()
            .unwrap_or_else(|| attrs.get(id).and_then(|a| a.players))
    }
    fn pool(&self, games: &[WeightedPoolGame], attrs: &BTreeMap<String, GameAttributes>) -> Pool {
        let mut pool = Pool::default();
        for g in games {
            if self.people.len() < 2
                || !self
                    .people
                    .iter()
                    .all(|person| person.titles.contains(&g.id))
            {
                pool.unconfirmed += 1;
            } else if self
                .count(&g.id, attrs)
                .is_none_or(|n| n < self.people.len() as u32)
            {
                pool.insufficient += 1;
            } else if self.mixed() && !self.crossplay.contains(&g.id) {
                pool.crossplay_missing += 1;
            } else if self.vetoes.contains(&g.id) {
                pool.vetoed += 1;
            } else {
                pool.eligible.push(g.clone());
            }
        }
        pool
    }
    fn draw(&mut self, eligible: &[WeightedPoolGame]) {
        if !self.ready() || self.result.is_some() || self.accepted || eligible.is_empty() {
            return;
        }
        let weights = vec![1.; eligible.len()];
        let index = pick_weighted_index(&weights, &mut rand::rng());
        self.result = Some(
            SpinOperation::new(0, eligible, &weights, index, &[], "", "")
                .with_mode(SelectionMode::Equal),
        );
    }
    fn veto(&mut self) {
        if self.vetoes.len() >= VETO_LIMIT || self.accepted {
            return;
        }
        if let Some(result) = self.result.take() {
            self.vetoes
                .insert(result.eligible[result.winner_index].id.clone());
            self.reset_consent();
        }
    }
}

fn set_member(items: &mut BTreeSet<String>, id: &str, active: bool) {
    if active {
        items.insert(id.into());
    } else {
        items.remove(id);
    }
}

pub(crate) fn render_group(
    lang: UiLang,
    mut session: Signal<Option<Group>>,
    games: &[WeightedPoolGame],
    attrs: &BTreeMap<String, GameAttributes>,
) -> Element {
    let Some(group) = session() else {
        return rsx! {button {class:"ghost",onclick:move |_|session.set(Some(Group::new(lang))),{tr(lang,"Pick for a group","Elegir para un grupo")}}};
    };
    let pool = group.pool(games, attrs);
    let search = group.query.trim().to_lowercase();
    let matching: Vec<_> = games
        .iter()
        .filter(|g| g.name.to_lowercase().contains(&search))
        .collect();
    let eligible_count = pool.eligible.len();
    let mut change = move |update: &dyn Fn(&mut Group)| {
        if let Some(g) = session.write().as_mut() {
            update(g);
        }
    };
    let eligible = pool.eligible.clone();
    let valid_result = group.result.as_ref().filter(|r| {
        pool.eligible
            .iter()
            .any(|game| r.winner.id.as_ref() == Some(&game.id))
    });
    let ready = group.ready();
    rsx! {
        section {class:"panel group-pick",
            h2{{tr(lang,"Pick for a group","Elegir para un grupo")}}
            p{{tr(lang,"Pass this device around. Each person confirms the games they own and can play on their platform. Vetoes are visible to everyone. The group stays in memory and does not change personal history.","Pasa el dispositivo. Cada persona confirma los juegos que posee y puede jugar en su plataforma. Los vetos son públicos. El grupo permanece en memoria y no cambia el historial personal.")}}
            div {class:"group-members",
                for (i,person) in group.people.iter().enumerate(){
                    fieldset{key:"person-{i}",
                        legend{"{person.name}"}
                        label{{tr(lang,"Participant name","Nombre del participante")}
                            input{maxlength:"80",value:"{person.name}",oninput:move|e|change(&|g|{g.people[i].name=e.value();g.reset_consent();})}
                        }
                        label{{tr(lang,"Platform","Plataforma")}
                            select{value:"{person.platform}",onchange:move|e|change(&|g|g.platform(i,e.value())),
                                for platform in ["Windows","Mac","Linux"]{option{value:"{platform}",{if platform=="Mac"{"macOS"}else{platform}}}}
                            }
                        }
                        if group.people.len()>2{
                            button {class:"ghost",onclick:move |_|change(&|g|g.remove(i)),{tr(lang,"Remove participant","Eliminar participante")}}
                        }
                    }
                }
            }
            if group.people.len()<8{
                button{class:"ghost",onclick:move |_|change(&|g|{
                    let mut suffix=g.people.len()+1;
                    while g.people.iter().any(|p|p.name==member(lang,suffix).name){suffix+=1;}
                    g.people.push(member(lang,suffix));g.reset_consent();g.crossplay.clear();
                }),{tr(lang,"Add participant","Añadir participante")}}
            }
            label{{tr(lang,"Find group titles","Buscar títulos del grupo")}
                input{r#type:"search",value:"{group.query}",oninput:move|e|change(&|g|{g.query=e.value();g.limit=24;})}
            }
            if matching.is_empty(){p{{tr(lang,"No titles found. Clear the search or add games in Library.","No hay resultados. Borra la búsqueda o añade juegos en Biblioteca.")}}}
            div {class:"group-titles",
                for game in matching.iter().take(group.limit){
                    fieldset{key:"{game.id}",
                        legend{"{game.display_name}"}
                        for (i,person) in group.people.iter().enumerate(){
                            label{
                                input{r#type:"checkbox",checked:person.titles.contains(&game.id),onchange:{
                                    let id=game.id.clone();move|e|change(&|g|{set_member(&mut g.people[i].titles,&id,e.checked());g.reset_consent();})
                                }}
                                {format!("{} ({}) · ",person.name,if person.platform=="Mac"{"macOS"}else{person.platform.as_str()})} {tr(lang,"I own it and can play","Lo tengo y puedo jugar")}
                            }
                        }
                        label{
                            {tr(lang,"Maximum players","Máximo de jugadores")}
                            input{r#type:"number",min:"1",max:"999",placeholder:tr(lang,"Unknown","Desconocido"),
                                value:group.count(&game.id,attrs).map(|n|n.to_string()).unwrap_or_default(),oninput:{
                                    let id=game.id.clone();move|e|change(&|g|{g.capacity.insert(id.clone(),e.value().parse::<u32>().ok().filter(|n|(1..=999).contains(n)));g.reset_consent();})
                                }}
                        }
                        if group.mixed(){
                            label{input{r#type:"checkbox",checked:group.crossplay.contains(&game.id),onchange:{
                                let id=game.id.clone();move|e|change(&|g|{set_member(&mut g.crossplay,&id,e.checked());g.reset_consent();})
                            }}{tr(lang,"Crossplay confirmed for these platforms","Juego cruzado confirmado para estas plataformas")}}
                        }
                    }
                }
                if matching.len()>group.limit{button{class:"ghost",onclick:move |_|change(&|g|g.limit+=24),{tr(lang,"More titles","Más títulos")}}}
            }
            p{role:"status",
              {format!("{} · {} · {} · {} · {}",
                crate::localization::count_label(lang,eligible_count,"common game","common games","juego común","juegos comunes"),
                crate::localization::count_label(lang,pool.unconfirmed,"unconfirmed","unconfirmed","sin confirmar","sin confirmar"),
                crate::localization::count_label(lang,pool.insufficient,"insufficient or unknown capacity","insufficient or unknown capacity","capacidad insuficiente o desconocida","capacidad insuficiente o desconocida"),
                crate::localization::count_label(lang,pool.crossplay_missing,"crossplay unknown","crossplay unknown","juego cruzado desconocido","juego cruzado desconocido"),
                crate::localization::count_label(lang,pool.vetoed,"vetoed","vetoed","vetado","vetados"))}
            }
            if eligible_count==0{
                p{{tr(lang,"Confirm games, correct the player count or change participants.","Confirma juegos, corrige la capacidad o cambia los participantes.")}}
            }else{
                details{
                    summary{{tr(lang,"All common games","Todos los juegos comunes")}}
                    ol{for game in pool.eligible.iter(){li{"{game.display_name}"}}}
                }
            }
            for (index,person) in group.people.iter().enumerate(){
                label{
                    input{r#type:"checkbox", checked:person.ready,disabled:person.name.trim().is_empty()||person.titles.is_empty()||group.result.is_some(),
                        onchange:move|e|change(&|g|g.people[index].ready=e.checked())}
                    "{person.name} · "{tr(lang,"Ready and agree to draw","Acepto el sorteo")}
                }
            }
            if let Some(result)=valid_result{
                article{role:"status",class:"winner",
                  strong{"{result.winner.display_name}"}
                  p{{format!("{} · {} · {}",
                    tr(lang,"Equal odds","Probabilidades iguales"),crate::format_odds(lang,result.winner.odds),
                    crate::localization::count_label(lang,result.eligible.len(),"confirmed game at draw","confirmed games at draw","juego confirmado al elegir","juegos confirmados al elegir"))}}
                  if group.accepted{
                    p{{tr(lang,"Group choice accepted. Open it in your launcher.","Elección aceptada. Abre el juego en tu plataforma.")}}
                  }else{
                    button{onclick:move |_|change(&|g|g.accepted=true),{tr(lang,"Accept group choice","Aceptar la elección")}}
                    button{class:"ghost",disabled:group.vetoes.len()>=VETO_LIMIT,onclick:move |_|change(&|g|g.veto()),
                       {format!("{} ({})",tr(lang,"Public vetoes remaining","Vetos públicos restantes"),VETO_LIMIT-group.vetoes.len())}}
                  }
                }
            }else if group.result.is_some(){
                p{role:"alert",{tr(lang,"Availability changed. Review the group before drawing again.","La disponibilidad cambió. Revisa el grupo antes de repetir.")}}
                button{onclick:move |_|change(&|g|g.reset_consent()),{tr(lang,"Review group","Revisar grupo")}}
            }else{
                button{disabled:!ready||eligible_count==0,onclick:move |_|change(&|g|g.draw(&eligible)),{tr(lang,"Draw for everyone","Elegir para todos")}}
            }
            if !group.vetoes.is_empty(){
                button{class:"ghost",onclick:move |_|change(&|g|{g.vetoes.clear();g.reset_consent();}),{tr(lang,"Reset vetoes and request consent","Restablecer vetos y pedir consentimiento")}}
            }
            button{class:"ghost",onclick:move |_|session.set(None),{tr(lang,"End and clear group","Terminar y borrar grupo")}}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unknown_capacity_and_crossplay_require_evidence_and_reconfirmation() {
        let mut g = Group::new(UiLang::En);
        let attrs = BTreeMap::new();
        let games = vec![
            WeightedPoolGame {
                id: "shared".into(),
                ..Default::default()
            },
            WeightedPoolGame {
                id: "private".into(),
                ..Default::default()
            },
        ];
        g.people.push(member(UiLang::En, 3));
        for p in &mut g.people {
            p.titles.insert("shared".into());
            p.ready = true;
        }
        g.people[0].titles.insert("private".into());
        assert_eq!(g.pool(&games, &attrs).insufficient, 1);
        g.capacity.insert("shared".into(), Some(2));
        assert!(g.pool(&games, &attrs).eligible.is_empty());
        g.remove(2);
        assert!(!g.ready());
        assert_eq!(g.pool(&games, &attrs).eligible.len(), 1);
        g.platform(1, "Mac".into());
        assert_eq!(g.pool(&games, &attrs).unconfirmed, 2);
        g.people[1].titles.insert("shared".into());
        assert_eq!(g.pool(&games, &attrs).crossplay_missing, 1);
        g.crossplay.insert("shared".into());
        let pool = g.pool(&games, &attrs);
        g.draw(&pool.eligible);
        assert!(g.result.is_none());
        for p in &mut g.people {
            p.ready = true;
        }
        g.draw(&pool.eligible);
        let result = g.result.as_ref().unwrap();
        assert_eq!(result.winner.id.as_deref(), Some("shared"));
        assert!(result.decision_trace.is_some());
        g.veto();
        assert_eq!(g.pool(&games, &attrs).vetoed, 1);
        assert!(g.pool(&games, &attrs).eligible.is_empty());
        assert!(!g.ready());
    }
    #[test]
    fn veto_limit_and_accepted_result_lock_the_draw() {
        let mut g = Group::new(UiLang::Es);
        let games: Vec<_> = (0..3)
            .map(|i| WeightedPoolGame {
                id: i.to_string(),
                name: i.to_string(),
                ..Default::default()
            })
            .collect();
        for game in &games {
            g.capacity.insert(game.id.clone(), Some(2));
            for person in &mut g.people {
                person.titles.insert(game.id.clone());
            }
        }
        for n in 0..3 {
            g.people.iter_mut().for_each(|p| p.ready = true);
            let pool = g.pool(&games, &BTreeMap::new());
            assert_eq!(pool.eligible.len(), 3 - n);
            g.draw(&pool.eligible);
            assert_eq!(g.result.as_ref().unwrap().winner.odds, 1. / (3 - n) as f64);
            g.veto();
        }
        assert_eq!(g.vetoes.len(), 2);
        let id = g.result.as_ref().unwrap().winner.id.clone();
        g.accepted = true;
        g.draw(&games);
        assert_eq!(g.result.unwrap().winner.id, id);
    }
}
