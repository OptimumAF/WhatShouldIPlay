//! Public exchange is intentionally disjoint from the workspace and launcher schemas.
use crate::{manual_store::write_atomically, tr, SpinHistoryItem, UiLang};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use dioxus::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct PublicGame {
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    app_id: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
enum Payload {
    Result {
        version: u8,
        game: PublicGame,
    },
    Challenge {
        version: u8,
        algorithm: String,
        seed: u32,
        games: Vec<PublicGame>,
    },
}

fn valid(game: &PublicGame) -> bool {
    let title = game.name.trim();
    !title.is_empty()
        && title == game.name
        && title.encode_utf16().count() <= 180
        && !title.chars().any(|c| {
            c.is_control()
                || ('\u{202a}'..='\u{202e}').contains(&c)
                || ('\u{2066}'..='\u{2069}').contains(&c)
        })
        && !title.contains('\\')
        && !title.contains(":/")
        && !title.starts_with('/')
        && !title.split_whitespace().any(|part| part.starts_with('/'))
        && !title.contains("~/")
        && game
            .app_id
            .is_none_or(|n| (1..=9007199254740991).contains(&n))
}

fn public_result(title: &str, id: Option<&str>) -> Option<Payload> {
    let game = PublicGame {
        name: title.trim().to_string(),
        app_id: id
            .and_then(|v| v.strip_prefix("steam:"))
            .and_then(|v| v.parse::<u64>().ok())
            .filter(|n| (1..=9007199254740991).contains(n)),
    };
    valid(&game).then_some(Payload::Result { version: 1, game })
}

fn decode(input: &str) -> Option<Payload> {
    if input.len() > 6144 {
        return None;
    }
    // Treat the prefix as inert text. Never fetch or open an incoming URL.
    let (_, code) = input.trim().split_once("#share=")?;
    if code.is_empty() || code.len() > 5000 {
        return None;
    }
    let data: Payload = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(code).ok()?).ok()?;
    winner(&data)?;
    Some(data)
}
fn winner(data: &Payload) -> Option<&PublicGame> {
    match data {
        Payload::Result { version: 1, game } if valid(game) => Some(game),
        Payload::Challenge {
            version: 1,
            algorithm,
            seed,
            games,
        } if algorithm == "lcg32-v1"
            && (1..=12).contains(&games.len())
            && games.iter().all(valid) =>
        {
            let n = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            games.get(((u64::from(n) * games.len() as u64) >> 32) as usize)
        }
        _ => None,
    }
}

fn display(lang: UiLang, game: &PublicGame) -> String {
    match game.app_id {
        Some(id) => format!(
            "{} ({} {id})",
            game.name,
            tr(lang, "Steam App ID", "ID de aplicación de Steam")
        ),
        None => game.name.clone(),
    }
}

fn preview(lang: UiLang, data: &Payload) -> Option<String> {
    let game = winner(data)?;
    let code = URL_SAFE_NO_PAD.encode(serde_json::to_vec(data).ok()?);
    if code.len() > 5000 {
        return None;
    }
    Some(format!(
        "{}: {}\n#share={code}",
        tr(lang, "Game chosen", "Juego elegido"),
        display(lang, game)
    ))
}

#[component]
pub(crate) fn PublicExchange(lang: UiLang, receipt: Option<SpinHistoryItem>) -> Element {
    let mut input = use_signal(String::new);
    let mut confirm = use_signal(|| None::<String>);
    let mut saved = use_signal(|| None::<bool>);
    let received = decode(&input());
    let outgoing = receipt
        .as_ref()
        .and_then(|entry| public_result(&entry.name, entry.id.as_deref()))
        .and_then(|payload| preview(lang, &payload));
    rsx! {
        details {class:"public-exchange",
          summary {{tr(lang,"Share a result or view a challenge","Compartir un resultado o ver un reto")}}
          if let Some(text)=outgoing{
            p{{tr(lang,"Public preview. Anyone with this text can see the title and optional Steam App ID. Only this game is encoded.","Vista previa pública. Cualquiera podrá leer el título y el ID de aplicación de Steam opcional. Solo se codifica este juego.")}}
            textarea {readonly:true,rows:4,value:"{text}","aria-label":tr(lang,"Public result text","Texto del resultado público")}
            label {
              input {r#type:"checkbox",checked:confirm().as_ref()==Some(&text),onchange:{
                let value=text.clone(); move |event|{confirm.set(event.checked().then(||value.clone()));saved.set(None);}
              }}
              {tr(lang,"I want to save this public result","Quiero guardar este resultado público")}
            }
            button {class:"ghost",disabled:confirm().as_ref()!=Some(&text),onclick:move |_|{
                 if confirm().as_ref()!=Some(&text){return;}
                 if let Some(path)=rfd::FileDialog::new().add_filter(tr(lang,"Text","Texto"),&["txt"]).set_file_name("whatshouldiplay-result.txt").save_file(){
                    saved.set(Some(write_atomically(&path,text.as_bytes()).is_ok()));
                 }
            },{tr(lang,"Save shared text","Guardar texto para compartir")}}
            if let Some(ok)=saved(){p {role:"status", {if ok{tr(lang,"Text saved.","Texto guardado.")}else{tr(lang,"Could not save. Select the preview text to copy it.","No se pudo guardar. Selecciona el texto para copiarlo.")}}}}
          }else if receipt.is_some(){
            p {role:"status",{tr(lang,"This title cannot be shared. Check its length or remove private paths.","No se puede compartir este título. Comprueba la longitud o quita las rutas privadas.")}}
          }else{
            p{{tr(lang,"Pick a game to preview a share.","Elige un juego para ver la vista previa.")}}
          }
          label {
            {tr(lang,"Paste a shared result or challenge link","Pegar un resultado compartido o enlace de reto")}
            textarea {rows:3, maxlength:"6144",value:"{input}", oninput:move |event|input.set(event.value())}
          }
          if !input().trim().is_empty(){
            if let Some(data)=received{
              if let Some(game)=winner(&data){
                p{role:"status",strong{{tr(lang,"Shared pick","Elección compartida")}} " · {display(lang,game)}"}
              }
              if let Payload::Challenge{games,seed,algorithm,..}=data{
                p{{format!("{} {seed} · {} {algorithm}",tr(lang,"Pinned pool · seed","Lista fija · semilla"),tr(lang,"Draw algorithm","Algoritmo de elección"))}}
                ol{for game in games{li{"{display(lang,&game)}"}}}
              }
            }else{
              p{role:"alert",{tr(lang,"Invalid or unsupported share. Check the entire code.","Contenido no válido o incompatible. Revisa el código completo.")}}
            }
            button{class:"ghost",onclick:move |_|input.set(String::new()),{tr(lang,"Clear shared preview","Borrar vista previa")}}
          }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn public_payload_accepts_only_game_fields_and_versioned_pools() {
        let result = public_result("Night Star", Some("manual:private-canary")).unwrap();
        let text = preview(UiLang::En, &result).unwrap();
        assert!(!text.contains("private-canary"));
        assert_eq!(decode(&text), Some(result));
        let fixtures: serde_json::Value =
            serde_json::from_str(include_str!("../../../tests/fixtures/public-exchange.json"))
                .unwrap();
        for row in fixtures.as_array().unwrap() {
            let parsed = decode(row["fragment"].as_str().unwrap());
            assert_eq!(
                parsed.as_ref().and_then(winner).map(|g| g.name.as_str()),
                row["winner"].as_str()
            );
        }
        assert!(public_result(r"Title D:\Private", None).is_none());
        assert!(decode(&format!("#share={}", "A".repeat(5001))).is_none());
        let steam = public_result("Noche", Some("steam:123")).unwrap();
        assert_eq!(winner(&steam).unwrap().app_id, Some(123));
    }
}
