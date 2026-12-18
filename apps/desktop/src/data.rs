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

async fn fetch_shared_top_games(client: &Client) -> Result<Value> {
    const MAX_FEED_BYTES: usize = 1024 * 1024;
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
    serde_json::from_slice::<Value>(&bytes).context("shared top-games json parse failed")
}

// A newer document may still contain an older observation for one provider.
// Decode each provider independently so one bad entry cannot hide a valid peer.
fn reviewed_source(
    feed: &Value,
    id: &str,
    bundled: &crate::contracts::SourcePayloadContract,
) -> Option<crate::contracts::SourcePayloadContract> {
    use crate::contracts::{SourcePayloadContract, SourceStatusContract};
    use time::{format_description::well_known::Rfc3339, OffsetDateTime};
    let parse = |s: &str| OffsetDateTime::parse(s, &Rfc3339).ok();
    if feed
        .get("schemaVersion")
        .is_some_and(|v| v.as_u64() != Some(1))
    {
        return None;
    }
    let published = parse(feed.get("generatedAt")?.as_str()?)?;
    let source: SourcePayloadContract = serde_json::from_value(feed["sources"][id].clone()).ok()?;
    let observed = parse(&source.fetched_at)?;
    if observed < parse(&bundled.fetched_at)?
        || observed > published
        || published > OffsetDateTime::now_utc() + time::Duration::minutes(5)
        || source.id != id
        || source.label.trim().is_empty()
        || !(1..=TOP_N).contains(&source.games.len())
        || source.games.iter().any(|game| {
            game.name.trim().is_empty()
                || game.name.chars().count() > 300
                || game.source.as_deref() != Some(id)
                || game.rank == Some(0)
                || game.app_id == Some(0)
                || game
                    .app_id
                    .zip(game.provider_id.as_ref())
                    .is_some_and(|(app, provider)| *provider != app.to_string())
        })
    {
        return None;
    }
    if let Some(at) = &source.attempted_at {
        let attempt = parse(at)?;
        if attempt > published
            || (source.status == Some(SourceStatusContract::Fresh) && attempt > observed)
            || (source.status == Some(SourceStatusContract::Cached) && attempt < observed)
        {
            return None;
        }
    } else if source.status.is_some() {
        return None;
    }
    Some(source)
}

fn resolve_online_data(remote: Option<Value>) -> Result<OnlineData> {
    use crate::provenance::SourceId;
    let mut payload = serde_json::from_str::<TopGamesPayloadContract>(include_str!(
        "../../../public/data/top-games.json"
    ))
    .context("bundled top-games invalid")?;
    let mut chosen = HashSet::new();
    if let Some(feed) = remote {
        let sources = &mut payload.sources;
        for (id, slot) in [
            (SourceId::Steamcharts, &mut sources.steamcharts),
            (SourceId::Steamdb, &mut sources.steamdb),
            (SourceId::Twitchmetrics, &mut sources.twitchmetrics),
            (SourceId::Itchio, &mut sources.itchio),
        ] {
            if let Some(incoming) = reviewed_source(&feed, id.as_str(), slot) {
                *slot = incoming;
                chosen.insert(id);
            }
        }
    }
    let mut data = crate::online_data_from_contract(payload);
    for source in &mut data.health {
        if !chosen.contains(&source.id) {
            source.status = crate::source_health::HealthStatus::Bundled;
        }
    }
    Ok(data)
}

pub(crate) async fn fetch_online_sources() -> Result<OnlineData> {
    let client = Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(20))
        .build()
        .context("failed to build fetch client")?;

    if let Ok(data) = resolve_online_data(fetch_shared_top_games(&client).await.ok()) {
        return Ok(data);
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

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum SteamFetchError {
    Initialization,
    Authentication,
    AccessDenied,
    RateLimited,
    ServiceUnavailable,
    UnexpectedStatus,
    Timeout,
    Network,
    Interrupted,
    Oversized,
    InvalidUtf8,
    InvalidResponse(String),
}

impl std::fmt::Display for SteamFetchError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let message = match self {
            Self::Initialization => "Could not start the Steam request.",
            Self::Authentication => "Steam authentication failed. Check the API key.",
            Self::AccessDenied => {
                "Steam denied library access. Check profile visibility and permissions."
            }
            Self::RateLimited => "Steam rate limited the request; retry later.",
            Self::ServiceUnavailable => "Steam service unavailable; retry later.",
            Self::UnexpectedStatus => "Steam returned an unsuccessful response.",
            Self::Timeout => "Steam request timed out. Retry when the service is available.",
            Self::Network => "Steam network request failed. Check your connection.",
            Self::Interrupted => "Steam response interrupted.",
            Self::Oversized => "Steam response exceeds 10 MiB.",
            Self::InvalidUtf8 => "Steam returned invalid UTF-8.",
            Self::InvalidResponse(message) => message.as_str(),
        };
        formatter.write_str(message)
    }
}

type SteamResult<T> = std::result::Result<T, SteamFetchError>;

fn steam_request_builder(timeout: Duration) -> reqwest::ClientBuilder {
    Client::builder()
        .user_agent(USER_AGENT)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(8).min(timeout))
        .timeout(timeout)
}

pub(crate) async fn fetch_steam_owned_games(
    api_key: &str,
    steam_id: &str,
) -> SteamResult<crate::steam_import::SteamPreview> {
    let client = steam_request_builder(Duration::from_secs(20))
        .https_only(true)
        .build()
        .map_err(|_| SteamFetchError::Initialization)?;
    let url = reqwest::Url::parse("https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/")
        .expect("fixed Steam endpoint");
    request_steam_owned_games(
        &client,
        url,
        api_key,
        steam_id,
        crate::steam_import::MAX_STEAM_BYTES,
    )
    .await
}

// The production caller supplies a fixed HTTPS endpoint, a bounded client and
// a 10 MiB limit. Fixture tests supply an isolated loopback server instead.
async fn request_steam_owned_games(
    client: &Client,
    mut url: reqwest::Url,
    api_key: &str,
    steam_id: &str,
    limit: usize,
) -> SteamResult<crate::steam_import::SteamPreview> {
    // Only fixed diagnostic messages are returned. Transport errors may hold
    // the credential-bearing URL, and response bodies may echo credentials.
    url.query_pairs_mut().extend_pairs([
        ("key", api_key),
        ("steamid", steam_id),
        ("include_appinfo", "1"),
        ("include_played_free_games", "1"),
        ("format", "json"),
    ]);
    let mut response = client.get(url).send().await.map_err(|error| {
        if error.is_timeout() {
            SteamFetchError::Timeout
        } else {
            SteamFetchError::Network
        }
    })?;
    match response.status().as_u16() {
        401 => return Err(SteamFetchError::Authentication),
        403 => return Err(SteamFetchError::AccessDenied),
        429 => return Err(SteamFetchError::RateLimited),
        500..=599 => return Err(SteamFetchError::ServiceUnavailable),
        200 => {}
        _ => return Err(SteamFetchError::UnexpectedStatus),
    }
    if response
        .content_length()
        .is_some_and(|length| length > limit as u64)
    {
        return Err(SteamFetchError::Oversized);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| {
        if error.is_timeout() {
            SteamFetchError::Timeout
        } else {
            SteamFetchError::Interrupted
        }
    })? {
        if chunk.len() > limit.saturating_sub(bytes.len()) {
            return Err(SteamFetchError::Oversized);
        }
        bytes.extend_from_slice(&chunk);
    }
    let text = String::from_utf8(bytes).map_err(|_| SteamFetchError::InvalidUtf8)?;
    let preview = crate::steam_import::parse_steam_api_response(&text)
        .map_err(SteamFetchError::InvalidResponse)?;
    let key = api_key.to_ascii_lowercase();
    if preview.games.iter().any(|game| {
        (!key.is_empty() && game.name.to_ascii_lowercase().contains(&key))
            || (!steam_id.is_empty() && game.name.contains(steam_id))
    }) {
        return Err(SteamFetchError::InvalidResponse(
            "Steam response contained credential text.".into(),
        ));
    }
    Ok(preview)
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
mod steam_http_tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
        thread,
    };

    const KEY: &str = "synthetic-key-never-used";
    const ACCOUNT: &str = "synthetic-account-never-used";

    fn client(timeout: Duration) -> Client {
        steam_request_builder(timeout).no_proxy().build().unwrap()
    }

    fn fixture(
        headers: String,
        body: Vec<u8>,
        header_delay: Duration,
        body_delay: Duration,
    ) -> (reqwest::Url, thread::JoinHandle<()>) {
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).unwrap();
        let address = listener.local_addr().unwrap();
        listener.set_nonblocking(true).unwrap();
        let worker = thread::spawn(move || {
            let deadline = std::time::Instant::now() + Duration::from_secs(3);
            let mut socket = loop {
                match listener.accept() {
                    Ok((socket, _)) => break socket,
                    Err(error)
                        if error.kind() == std::io::ErrorKind::WouldBlock
                            && std::time::Instant::now() < deadline =>
                    {
                        thread::sleep(Duration::from_millis(5))
                    }
                    Err(_) => return,
                }
            };
            socket.set_nonblocking(false).unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut input = BufReader::new(&mut socket);
            // Discard the synthetic query and headers. Never log credentials.
            let mut bytes = 0;
            loop {
                let mut line = Vec::new();
                let count = input.read_until(b'\n', &mut line).unwrap_or_default();
                bytes += count;
                if count == 0 || line == b"\r\n" || bytes > 16384 {
                    break;
                }
            }
            drop(input);
            thread::sleep(header_delay);
            if socket.write_all(headers.as_bytes()).is_ok() {
                thread::sleep(body_delay);
                let _ = socket.write_all(&body);
            }
        });
        (
            reqwest::Url::parse(&format!("http://{address}/owned-games")).unwrap(),
            worker,
        )
    }

    fn fixed(
        status: &str,
        body: &[u8],
        delay: Duration,
        timeout: Duration,
        limit: usize,
    ) -> SteamResult<crate::steam_import::SteamPreview> {
        let headers=format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",body.len());
        run(
            headers,
            body.to_vec(),
            delay,
            Duration::ZERO,
            timeout,
            limit,
        )
    }

    fn run(
        headers: String,
        body: Vec<u8>,
        header_delay: Duration,
        body_delay: Duration,
        timeout: Duration,
        limit: usize,
    ) -> SteamResult<crate::steam_import::SteamPreview> {
        let (url, worker) = fixture(headers, body, header_delay, body_delay);
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let result = runtime.block_on(request_steam_owned_games(
            &client(timeout),
            url,
            KEY,
            ACCOUNT,
            limit,
        ));
        worker.join().unwrap();
        result
    }

    fn assert_error(
        result: SteamResult<crate::steam_import::SteamPreview>,
        expected: SteamFetchError,
    ) {
        let error = result.unwrap_err();
        assert_eq!(error, expected);
        assert!(!error.to_string().contains(KEY) && !error.to_string().contains(ACCOUNT));
        assert!(!format!("{error:?}").contains(KEY) && !format!("{error:?}").contains(ACCOUNT));
    }

    #[test]
    fn http_statuses_are_distinct_and_never_echo_response_bodies() {
        for (status, expected) in [
            ("401 Unauthorized", SteamFetchError::Authentication),
            ("403 Forbidden", SteamFetchError::AccessDenied),
            ("429 Too Many Requests", SteamFetchError::RateLimited),
            (
                "500 Internal Server Error",
                SteamFetchError::ServiceUnavailable,
            ),
            (
                "503 Service Unavailable",
                SteamFetchError::ServiceUnavailable,
            ),
            ("302 Found", SteamFetchError::UnexpectedStatus),
        ] {
            assert_error(
                fixed(
                    status,
                    KEY.as_bytes(),
                    Duration::ZERO,
                    Duration::from_secs(2),
                    1024,
                ),
                expected,
            );
        }
        assert_error(run("HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/blocked-redirect\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into(),vec![],Duration::ZERO,Duration::ZERO,Duration::from_secs(2),1024),SteamFetchError::UnexpectedStatus);
    }

    #[test]
    fn declared_and_streamed_oversize_and_interrupted_body_are_rejected() {
        assert_error(
            run(
                "HTTP/1.1 200 OK\r\nContent-Length: 129\r\nConnection: close\r\n\r\n".into(),
                vec![],
                Duration::ZERO,
                Duration::ZERO,
                Duration::from_secs(2),
                128,
            ),
            SteamFetchError::Oversized,
        );
        assert_error(
            run(
                "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n".into(),
                b"5\r\nabcde\r\n5\r\nfghij\r\n0\r\n\r\n".to_vec(),
                Duration::ZERO,
                Duration::ZERO,
                Duration::from_secs(2),
                8,
            ),
            SteamFetchError::Oversized,
        );
        assert_error(
            run(
                "HTTP/1.1 200 OK\r\nContent-Length: 100\r\nConnection: close\r\n\r\n".into(),
                b"bad".to_vec(),
                Duration::ZERO,
                Duration::ZERO,
                Duration::from_secs(2),
                1024,
            ),
            SteamFetchError::Interrupted,
        );
        assert_error(
            run(
                String::new(),
                Vec::new(),
                Duration::ZERO,
                Duration::ZERO,
                Duration::from_secs(2),
                1024,
            ),
            SteamFetchError::Network,
        );
    }

    #[test]
    fn header_and_body_timeout_are_bounded_and_retry_can_succeed() {
        let body = b"{\"response\":{\"game_count\":0}}";
        let timeout = Duration::from_millis(80);
        let delay = Duration::from_millis(250);
        assert_error(
            fixed("200 OK", body, delay, timeout, 1024),
            SteamFetchError::Timeout,
        );
        let headers = format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        assert_error(
            run(headers, body.to_vec(), Duration::ZERO, delay, timeout, 1024),
            SteamFetchError::Timeout,
        );
        let preview = fixed("200 OK", body, Duration::ZERO, Duration::from_secs(2), 1024).unwrap();
        assert!(preview.games.is_empty());
    }

    #[test]
    fn api_requires_owned_games_json_and_protects_credential_text() {
        let good=br#"{"response":{"game_count":2,"games":[{"appid":101,"name":"Synthetic Echo"},{"appid":102,"name":"Synthetic Echo"}]}}"#;
        let preview = fixed("200 OK", good, Duration::ZERO, Duration::from_secs(2), 2048).unwrap();
        assert_eq!(
            preview
                .games
                .iter()
                .filter_map(|game| game.app_id)
                .collect::<Vec<_>>(),
            [101, 102]
        );
        for (body, expected) in [
            (
                br#"{"response":{}}"#.as_slice(),
                "Library is private, hidden, or missing games.",
            ),
            (
                br#"{"response":{"games":[]}}"#.as_slice(),
                "Steam response omitted the game count.",
            ),
            (
                br#"{"response":{"game_count":0,"games":null}}"#.as_slice(),
                "Steam games list is malformed.",
            ),
            (
                br#"{"response":{"game_count":1,"games":[]}}"#.as_slice(),
                "Game count does not match the Steam rows.",
            ),
            (
                b"appid,name\n101,Synthetic".as_slice(),
                "Invalid Steam JSON.",
            ),
            (
                br#"{"version":2,"steamImport":{"steamImportGames":[]}}"#.as_slice(),
                "GetOwnedGames response missing.",
            ),
            (KEY.as_bytes(), "Invalid Steam JSON."),
        ] {
            assert_error(
                fixed("200 OK", body, Duration::ZERO, Duration::from_secs(2), 2048),
                SteamFetchError::InvalidResponse(expected.into()),
            );
        }
        assert_error(
            fixed(
                "200 OK",
                &[0xff, 0xfe],
                Duration::ZERO,
                Duration::from_secs(2),
                2048,
            ),
            SteamFetchError::InvalidUtf8,
        );
        let credential_echo = format!(
            r#"{{"response":{{"game_count":1,"games":[{{"appid":101,"name":"{KEY}"}}]}}}}"#
        );
        assert_error(
            fixed(
                "200 OK",
                credential_echo.as_bytes(),
                Duration::ZERO,
                Duration::from_secs(2),
                2048,
            ),
            SteamFetchError::InvalidResponse("Steam response contained credential text.".into()),
        );
    }

    #[test]
    fn canceled_slow_response_cannot_complete_newer_request_generation() {
        use crate::steam_import::RequestGeneration;
        fn payload(id: u32) -> Vec<u8> {
            format!(r#"{{"response":{{"game_count":1,"games":[{{"appid":{id},"name":"Synthetic title"}}]}}}}"#).into_bytes()
        }
        fn headers(body: &[u8]) -> String {
            format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            )
        }
        let old_body = payload(101);
        let new_body = payload(202);
        let (old_url, old_worker) = fixture(
            headers(&old_body),
            old_body,
            Duration::from_millis(250),
            Duration::ZERO,
        );
        let (new_url, new_worker) =
            fixture(headers(&new_body), new_body, Duration::ZERO, Duration::ZERO);
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        runtime.block_on(async move {
            let mut requests = RequestGeneration::default();
            let old_ticket = requests.begin().unwrap();
            let old = tokio::spawn(async move {
                request_steam_owned_games(
                    &client(Duration::from_secs(2)),
                    old_url,
                    KEY,
                    ACCOUNT,
                    2048,
                )
                .await
            });
            tokio::time::sleep(Duration::from_millis(30)).await;
            assert!(requests.cancel());
            let new_ticket = requests.begin().unwrap();
            let fresh = request_steam_owned_games(
                &client(Duration::from_secs(2)),
                new_url,
                KEY,
                ACCOUNT,
                2048,
            )
            .await
            .unwrap();
            assert_eq!(fresh.games[0].app_id, Some(202));
            assert!(requests.complete(new_ticket));
            let late = old.await.unwrap().unwrap();
            assert_eq!(late.games[0].app_id, Some(101));
            assert!(
                !requests.complete(old_ticket),
                "canceled response must not become the current preview"
            );
        });
        old_worker.join().unwrap();
        new_worker.join().unwrap();
    }
}

#[cfg(test)]
mod identity_tests {
    use super::{map_steam_owned_games, steam_app_id_from_href, SteamOwnedGamesResponse};
    use crate::{engine::build_weighted_pool, provenance::SourceId};

    #[test]
    fn first_online_load_cannot_downgrade_a_newer_package() {
        let mut remote: serde_json::Value =
            serde_json::from_str(include_str!("../../../public/data/top-games.json")).unwrap();
        for source in remote["sources"].as_object_mut().unwrap().values_mut() {
            source["fetchedAt"] = "2020-09-29T00:45:26Z".into();
            source.as_object_mut().unwrap().remove("attemptedAt");
            source.as_object_mut().unwrap().remove("status");
            source["games"][0]["name"] = "Older publication".into();
        }
        let data = super::resolve_online_data(Some(remote)).unwrap();
        assert_eq!(
            data.health,
            super::resolve_online_data(None).unwrap().health
        );
        assert_ne!(data.steamcharts[0].name, "Older publication");
    }

    #[test]
    fn one_bad_provider_does_not_discard_other_valid_observations() {
        let mut remote: serde_json::Value =
            serde_json::from_str(include_str!("../../../public/data/top-games.json")).unwrap();
        remote["sources"]["steamcharts"]["games"] = serde_json::json!([]);
        remote["sources"]["steamdb"]["games"][0]["source"] = "itchio".into();
        remote["sources"]["twitchmetrics"]["games"][0]["name"] = "Reviewed change".into();
        remote["sources"]["itchio"]["games"] = "invalid".into();
        let data = super::resolve_online_data(Some(remote)).unwrap();
        let fallback = super::resolve_online_data(None).unwrap();
        assert_eq!(data.steamcharts[0].name, fallback.steamcharts[0].name);
        assert_eq!(data.steamdb[0].name, fallback.steamdb[0].name);
        assert_eq!(data.itchio[0].name, fallback.itchio[0].name);
        assert_eq!(data.twitchmetrics[0].name, "Reviewed change");
        for item in &data.health {
            assert_eq!(
                item.status == crate::source_health::HealthStatus::Bundled,
                item.id != SourceId::Twitchmetrics
            );
        }
    }
    #[test]
    fn bundled_feed_requires_no_request_and_labels_cached_records() {
        let data = super::resolve_online_data(None).unwrap();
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
