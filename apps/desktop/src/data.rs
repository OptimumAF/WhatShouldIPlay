use std::collections::HashSet;

use anyhow::{anyhow, Context, Result};
use reqwest::Client;
use scraper::{Html, Selector};
use serde::Deserialize;
use serde_json::Value;
use tokio::time::{sleep, Duration};

use crate::{
    dedupe_game_items, normalize_name, GameItem, OnlineData, TopGamesPayloadContract,
    SHARED_TOP_GAMES_URL, TOP_N, USER_AGENT,
};

async fn fetch_shared_top_games(client: &Client) -> Result<TopGamesPayloadContract> {
    const MAX_FEED_BYTES: usize = 5 * 1024 * 1024;
    let mut response = client
        .get(SHARED_TOP_GAMES_URL)
        .send()
        .await
        .context("shared top-games request failed")?
        .error_for_status()
        .context("shared top-games response unsuccessful")?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .context("shared top-games body read failed")?
    {
        if bytes.len() + chunk.len() > MAX_FEED_BYTES {
            return Err(anyhow!("shared top-games exceeds size limit"));
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice::<TopGamesPayloadContract>(&bytes)
        .context("shared top-games json parse failed")
}

fn bundled_online_data() -> Result<OnlineData> {
    let payload = serde_json::from_str::<TopGamesPayloadContract>(include_str!(
        "../../../public/data/top-games.json"
    ))
    .context("bundled top-games invalid")?;
    let mut data = crate::online_data_from_contract(payload);
    for source in &mut data.health {
        source.status = crate::source_health::HealthStatus::Bundled;
    }
    Ok(data)
}

pub(crate) async fn fetch_online_sources() -> Result<OnlineData> {
    let client = Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(20))
        .build()
        .context("failed to build fetch client")?;

    if let Ok(payload) = fetch_shared_top_games(&client).await {
        return Ok(crate::online_data_from_contract(payload));
    }
    if let Ok(bundled) = bundled_online_data() {
        return Ok(bundled);
    }

    let steamcharts_html = client
        .get("https://steamcharts.com/top")
        .send()
        .await
        .context("steamcharts request failed")?
        .error_for_status()
        .context("steamcharts status was not successful")?
        .text()
        .await
        .context("steamcharts body read failed")?;

    let steamcharts = parse_steamcharts(&steamcharts_html)?;

    let twitch_html = client
        .get("https://www.twitchmetrics.net/games/popularity")
        .send()
        .await
        .context("twitchmetrics request failed")?
        .error_for_status()
        .context("twitchmetrics status was not successful")?
        .text()
        .await
        .context("twitchmetrics body read failed")?;

    let twitchmetrics = parse_twitchmetrics(&twitch_html)?;

    let (steamdb, steamdb_note) = match fetch_steamdb_or_fallback(&client).await {
        Ok(data) => data,
        Err(err) => {
            let fallback = fetch_steam_api_top(&client)
                .await
                .context("steamdb and steam api fallback both failed")?;
            (
                fallback,
                format!("SteamDB blocked request; using Steam API fallback ({err})"),
            )
        }
    };

    use crate::{provenance::SourceId, source_health::SourceHealth};
    let health = vec![
        SourceHealth::direct(SourceId::Steamcharts, steamcharts.len(), None),
        SourceHealth::direct(SourceId::Steamdb, steamdb.len(), Some(steamdb_note.clone())),
        SourceHealth::direct(SourceId::Twitchmetrics, twitchmetrics.len(), None),
    ];
    Ok(OnlineData {
        steamcharts,
        steamdb,
        twitchmetrics,
        itchio: Vec::new(),
        steamdb_note,
        health,
    })
}

async fn fetch_steamdb_or_fallback(client: &Client) -> Result<(Vec<GameItem>, String)> {
    let html = client
        .get("https://steamdb.info/charts/")
        .send()
        .await
        .context("steamdb request failed")?
        .error_for_status()
        .context("steamdb status failed")?
        .text()
        .await
        .context("steamdb body read failed")?;

    if html.contains("Enable JavaScript and cookies to continue")
        || html.contains("cf_chl_opt")
        || html.contains("Just a moment")
    {
        return Err(anyhow!("steamdb returned Cloudflare challenge"));
    }

    let parsed = parse_steamdb_html(&html)?;
    Ok((parsed, "Direct SteamDB scrape.".to_string()))
}

fn parse_steamcharts(html: &str) -> Result<Vec<GameItem>> {
    let document = Html::parse_document(html);
    let row_selector = Selector::parse("#top-games tbody tr").unwrap();
    let name_selector = Selector::parse("td.game-name a").unwrap();
    let rank_selector = Selector::parse("td").unwrap();
    let num_selector = Selector::parse("td.num").unwrap();

    let mut items = Vec::new();
    for (index, row) in document.select(&row_selector).enumerate() {
        if items.len() >= TOP_N {
            break;
        }

        let link = row.select(&name_selector).next();
        let name = link
            .as_ref()
            .map(|n| n.text().collect::<String>())
            .map(|n| normalize_name(&n))
            .unwrap_or_default();
        if name.is_empty() {
            continue;
        }

        let rank = row
            .select(&rank_selector)
            .next()
            .map(|n| n.text().collect::<String>())
            .map(|txt| txt.replace('.', ""))
            .and_then(|txt| txt.trim().parse::<usize>().ok())
            .or(Some(index + 1));

        let score = row
            .select(&num_selector)
            .next()
            .map(|n| n.text().collect::<String>())
            .map(|txt| txt.replace(',', ""))
            .and_then(|txt| txt.trim().parse::<u64>().ok());

        let app_id = link
            .as_ref()
            .and_then(|node| node.value().attr("href"))
            .and_then(steam_app_id_from_href);
        items.push(GameItem {
            name,
            rank,
            score,
            app_id,
            metadata: Default::default(),
        });
    }

    Ok(dedupe_game_items(items))
}

fn parse_twitchmetrics(html: &str) -> Result<Vec<GameItem>> {
    let ignored = HashSet::<&'static str>::from([
        "Just Chatting",
        "Music",
        "Special Events",
        "IRL",
        "Pools, Hot Tubs, and Beaches",
        "ASMR",
        "Talk Shows & Podcasts",
        "Science & Technology",
        "Art",
        "Sports",
        "Makers & Crafting",
    ]);

    let document = Html::parse_document(html);
    let item_selector = Selector::parse("li.list-group-item").unwrap();
    let title_selector = Selector::parse("h5").unwrap();
    let score_selector = Selector::parse("samp").unwrap();

    let mut items = Vec::new();
    for item in document.select(&item_selector) {
        if items.len() >= TOP_N {
            break;
        }
        let name = item
            .select(&title_selector)
            .next()
            .map(|n| n.text().collect::<String>())
            .map(|n| normalize_name(&n))
            .unwrap_or_default();
        if name.is_empty() || ignored.contains(name.as_str()) {
            continue;
        }
        let score = item
            .select(&score_selector)
            .next()
            .map(|n| n.text().collect::<String>())
            .map(|txt| txt.replace(',', ""))
            .and_then(|txt| txt.trim().parse::<u64>().ok());
        let rank = Some(items.len() + 1);

        items.push(GameItem {
            name,
            rank,
            score,
            app_id: None,
            metadata: Default::default(),
        });
    }

    Ok(dedupe_game_items(items))
}

fn parse_steamdb_html(html: &str) -> Result<Vec<GameItem>> {
    let document = Html::parse_document(html);
    let selectors = [
        "table.table-products tbody tr",
        "#table-apps tbody tr",
        "table tbody tr",
    ];
    let link_selector = Selector::parse("a[href*='/app/']").unwrap();
    let td_selector = Selector::parse("td").unwrap();

    let mut results = Vec::new();

    for selector in selectors {
        let row_selector = Selector::parse(selector).unwrap();
        for row in document.select(&row_selector) {
            if results.len() >= TOP_N {
                break;
            }
            let link = row.select(&link_selector).next();
            let name = link
                .as_ref()
                .map(|n| n.text().collect::<String>())
                .map(|n| normalize_name(&n))
                .unwrap_or_default();
            if name.is_empty() {
                continue;
            }

            let score = row
                .select(&td_selector)
                .nth(3)
                .map(|n| n.text().collect::<String>())
                .map(|txt| txt.replace(',', ""))
                .and_then(|txt| txt.trim().parse::<u64>().ok());

            let rank = Some(results.len() + 1);
            let app_id = link
                .as_ref()
                .and_then(|node| node.value().attr("href"))
                .and_then(steam_app_id_from_href);
            results.push(GameItem {
                name,
                rank,
                score,
                app_id,
                metadata: Default::default(),
            });
        }
        if !results.is_empty() {
            break;
        }
    }

    if results.is_empty() {
        return Err(anyhow!("steamdb parser found no rows"));
    }

    Ok(dedupe_game_items(results))
}

#[derive(Debug, Deserialize)]
struct SteamMostPlayedResponse {
    response: SteamMostPlayedInner,
}

#[derive(Debug, Deserialize)]
struct SteamMostPlayedInner {
    ranks: Vec<SteamRank>,
}

#[derive(Debug, Deserialize)]
struct SteamRank {
    rank: usize,
    appid: u32,
    peak_in_game: Option<u64>,
}

async fn fetch_steam_api_top(client: &Client) -> Result<Vec<GameItem>> {
    let data = client
        .get("https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/")
        .send()
        .await
        .context("steam api request failed")?
        .error_for_status()
        .context("steam api returned non-success status")?
        .json::<SteamMostPlayedResponse>()
        .await
        .context("steam api json parse failed")?;

    let top = data
        .response
        .ranks
        .into_iter()
        .take(TOP_N)
        .collect::<Vec<_>>();
    let mut items = Vec::new();

    for entry in top {
        let name = fetch_steam_app_name(client, entry.appid)
            .await
            .unwrap_or_else(|_| format!("App {}", entry.appid));
        items.push(GameItem {
            name,
            rank: Some(entry.rank),
            score: entry.peak_in_game,
            app_id: Some(u64::from(entry.appid)),
            metadata: Default::default(),
        });
        sleep(Duration::from_millis(60)).await;
    }

    Ok(dedupe_game_items(items))
}

async fn fetch_steam_app_name(client: &Client, app_id: u32) -> Result<String> {
    let url =
        format!("https://store.steampowered.com/api/appdetails?appids={app_id}&filters=basic");
    let json = client
        .get(url)
        .send()
        .await
        .context("appdetails request failed")?
        .error_for_status()
        .context("appdetails status failed")?
        .json::<Value>()
        .await
        .context("appdetails json parse failed")?;

    let key = app_id.to_string();
    let name = json
        .get(&key)
        .and_then(|item| item.get("success"))
        .and_then(|v| v.as_bool())
        .filter(|ok| *ok)
        .and_then(|_| json.get(&key))
        .and_then(|item| item.get("data"))
        .and_then(|data| data.get("name"))
        .and_then(|name| name.as_str())
        .map(normalize_name)
        .ok_or_else(|| anyhow!("appdetails had no name for app {}", app_id))?;

    Ok(name)
}

#[cfg(test)]
#[cfg(test)]
#[derive(Debug, Deserialize)]
struct SteamOwnedGamesResponse {
    response: SteamOwnedGamesInner,
}

#[cfg(test)]
#[derive(Debug, Deserialize, Default)]
struct SteamOwnedGamesInner {
    games: Option<Vec<SteamOwnedGame>>,
}

#[derive(Debug, Deserialize)]
struct SteamOwnedGame {
    appid: u32,
    name: String,
    playtime_forever: Option<u64>,
}

pub(crate) async fn fetch_steam_owned_games(
    api_key: &str,
    steam_id: &str,
) -> Result<crate::steam_import::SteamPreview> {
    let client = Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| anyhow!("Could not start the Steam request."))?;
    // Keep the key and account ID in request parameters. Report bounded,
    // credential-free error messages rather than URLs emitted by transport errors.
    let mut url =
        reqwest::Url::parse("https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/")
            .expect("fixed Steam endpoint");
    url.query_pairs_mut().extend_pairs([
        ("key", api_key),
        ("steamid", steam_id),
        ("include_appinfo", "1"),
        ("include_played_free_games", "1"),
        ("format", "json"),
    ]);
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|_| anyhow!("Steam network request failed or timed out."))?;
    match response.status().as_u16() {
        401 | 403 => return Err(anyhow!("Steam authentication or library access failed.")),
        429 => return Err(anyhow!("Steam rate limited the request; retry later.")),
        200 => {}
        _ => return Err(anyhow!("Steam returned an unsuccessful response.")),
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| anyhow!("Steam response interrupted."))?
    {
        if bytes.len() + chunk.len() > crate::steam_import::MAX_STEAM_BYTES {
            return Err(anyhow!("Steam response exceeds 10 MiB."));
        }
        bytes.extend_from_slice(&chunk);
    }
    let text = String::from_utf8(bytes).map_err(|_| anyhow!("Steam returned invalid UTF-8."))?;
    crate::steam_import::parse_steam_file(&text).map_err(|error| anyhow!(error))
}

#[cfg(test)]
fn map_steam_owned_games(games: Vec<SteamOwnedGame>) -> Vec<GameItem> {
    let mut items = Vec::new();
    for (index, game) in games.into_iter().enumerate() {
        let name = normalize_name(&game.name);
        if name.is_empty() {
            continue;
        }
        items.push(GameItem {
            name,
            rank: Some(index + 1),
            score: game.playtime_forever,
            app_id: Some(u64::from(game.appid)),
            metadata: crate::GameMetadata {
                provider_id: Some(game.appid.to_string()),
                ..Default::default()
            },
        });
    }

    dedupe_game_items(items)
}

fn steam_app_id_from_href(href: &str) -> Option<u64> {
    let tail = href.split("/app/").nth(1)?;
    let digits = tail
        .chars()
        .take_while(|character| character.is_ascii_digit())
        .collect::<String>();
    digits.parse::<u64>().ok().filter(|id| *id > 0)
}

#[cfg(test)]
mod identity_tests {
    use super::{map_steam_owned_games, steam_app_id_from_href, SteamOwnedGamesResponse};
    use crate::{engine::build_weighted_pool, provenance::SourceId};

    #[test]
    fn bundled_feed_requires_no_request_and_labels_cached_records() {
        let data = super::bundled_online_data().unwrap();
        assert_eq!(data.health.len(), 4);
        assert!(data.health.iter().all(|source| source.status
            == crate::source_health::HealthStatus::Bundled
            && source.count > 0
            && source.fetched_at.is_some()));
        let mut previous = data.health[0].clone();
        previous.fetched_at = Some("2099-01-01T00:00:00Z".into());
        assert!(!crate::source_health::replace_observation(
            Some(&previous),
            Some(&data.health[0])
        ));
        let merged = crate::source_health::merged_health(&[previous], &data.health);
        assert_eq!(
            merged[0].status,
            crate::source_health::HealthStatus::Retained
        );
    }
    #[test]
    fn steam_import_keeps_equal_titles_with_distinct_app_ids() {
        let response: SteamOwnedGamesResponse = serde_json::from_str(
            r#"{"response":{"games":[
              {"appid":10101,"name":"Echo Harbor"},
              {"appid":20202,"name":"Echo Harbor"},
              {"appid":10101,"name":"ECHO HARBOR"}
            ]}}"#,
        )
        .expect("synthetic import response must parse");
        let games = map_steam_owned_games(response.response.games.unwrap_or_default());
        assert_eq!(
            games.iter().map(|game| game.app_id).collect::<Vec<_>>(),
            [Some(10101), Some(20202)]
        );
        assert_eq!(games[0].metadata.provider_id.as_deref(), Some("10101"));
        let pool = build_weighted_pool(
            false,
            false,
            false,
            true,
            false,
            false,
            false,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            1.0,
            &[],
            &[],
            &[],
            &games,
            &[],
            &[],
        );
        assert_eq!(pool.len(), 2);
        assert_eq!(pool[0].source_ids, [SourceId::SteamImport]);
        assert_eq!(
            pool[0].metadata_observations[0]
                .metadata
                .provider_id
                .as_deref(),
            Some("10101")
        );
    }

    #[test]
    fn direct_source_links_keep_positive_steam_app_ids() {
        assert_eq!(
            steam_app_id_from_href("https://store.steampowered.com/app/10101/Echo_Harbor"),
            Some(10101)
        );
        assert_eq!(steam_app_id_from_href("/app/20202/"), Some(20202));
        assert_eq!(steam_app_id_from_href("/app/not-an-id/"), None);
        assert_eq!(steam_app_id_from_href("/game/10101"), None);
    }
}
