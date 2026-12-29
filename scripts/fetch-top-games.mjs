import { open, readFile, rename, stat, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { dedupeFeedGames } from "./lib/feedIdentity.mjs";
import {
  createVersionedPayload,
  mapSteamAppMetadata,
  normalizeName,
  parseItchioTopRated,
  sanitizeCachedSource,
} from "./lib/feedMetadata.mjs";
import { createFeedRequest, wait } from "./lib/feedRequest.mjs";
import { checkSteamPriceCoverage, MAX_FEED_BYTES, MAX_GAMES, MIN_FRESH_GAMES, validatePayload, validateSource } from "./lib/feedValidation.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");
const outputPath = path.join(projectRoot, "public", "data", "top-games.json");

const TOP_N = MAX_GAMES;
const STEAM_STORE_INTERVAL_MS = 1500;
const STEAM_STORE_BUDGET_MS = 5 * 60 * 1000;

const nonGameTwitchEntries = new Set([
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

function parseCount(raw) {
  const value = normalizeName(raw);
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value)) return undefined;
  const parsed = Number(value.replace(/,/g, ""));
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

// The shared catalog uses a USD budget and English category names. Without
// an explicit storefront, runner location can change the returned currency.
function steamStoreUrl(appId, filters) {
  return `https://store.steampowered.com/api/appdetails?appids=${appId}&cc=us&l=english&filters=${filters}`;
}

async function fetchSteamAppMetadata(appId, request, log) {
  const data = await request(steamStoreUrl(appId, "basic,genres,categories,release_date,price_overview,is_free"));
  const appData = data?.[appId]?.success ? data[appId]?.data : null;
  if (!appData) return null;

  const metadata = mapSteamAppMetadata(appData, new Date().toISOString());
  if (appData.price_overview && !metadata?.price) {
    const currency = appData.price_overview.currency;
    const code = typeof currency === "string" && /^[A-Z]{3}$/.test(currency) ? currency : "unknown";
    log(`Steam app ${appId}: rejected ${code} price. Check currency and formatted total.`);
  }
  return metadata;
}

async function buildAppMetadataMap(appIds, request, log) {
  const uniqueAppIds = [...new Set(appIds.filter(Number.isFinite))];
  const map = new Map();

  for (const appId of uniqueAppIds) {
    try {
      const metadata = await fetchSteamAppMetadata(appId, request, log);
      if (metadata) map.set(appId, metadata);
    } catch (error) {
      log(`Steam metadata unavailable for app ${appId}: ${error.message}`);
    }
  }

  return map;
}

function enrichSourceWithMetadata(source, metadataByAppId, previous) {
  if (source.status === "cached") return source;
  const previousGames = new Map(previous?.games.map((game) => [game.appId, game]));
  return {
    ...source,
    games: source.games.map((game) => {
      if (!game.appId) return game;
      const metadata = metadataByAppId.get(game.appId);
      if (metadata) return { ...game, ...metadata };
      const oldGame = previousGames.get(game.appId);
      if (!oldGame?.metadataObservedAt) return game;
      const {
        platforms, tags, genres, playModes, features, contentType, artworkUrl,
        releaseDate, price, isFree, lengthEstimate, metadataObservedAt,
      } = oldGame;
      return {
        ...game, platforms, tags, genres, playModes, features, contentType, artworkUrl,
        releaseDate, price, isFree, lengthEstimate, metadataObservedAt,
      };
    }),
  };
}

export function parseSteamCharts(html) {
  const document = JSDOM.fragment(html);
  const games = [];

  document.querySelectorAll("#top-games tbody tr").forEach((row, index) => {
    if (games.length >= TOP_N) return;
    const name = normalizeName(row.querySelector("td.game-name a")?.textContent);
    const rankText = normalizeName(row.querySelector("td")?.textContent).replace(".", "");
    const currentPlayersText = row.querySelector("td.num")?.textContent;
    const urlPath = row.querySelector("td.game-name a")?.getAttribute("href");
    const appId = urlPath?.match(/\/app\/(\d+)(?:\/|$)/)?.[1];
    const parsedAppId = appId && Number.isSafeInteger(Number(appId)) && Number(appId) > 0
      ? Number(appId)
      : undefined;

    if (!name || !parsedAppId) return;
    games.push({
      name,
      source: "steamcharts",
      rank: parseCount(rankText) || index + 1,
      score: parseCount(currentPlayersText),
      appId: parsedAppId,
      providerId: parsedAppId ? String(parsedAppId) : undefined,
      url: urlPath ? `https://steamcharts.com${urlPath}` : undefined,
    });
  });

  return dedupeFeedGames(games);
}

export function parseTwitchMetrics(html) {
  const document = JSDOM.fragment(html);
  const games = [];

  document.querySelectorAll("li.list-group-item").forEach((element, index) => {
    if (games.length >= TOP_N) return;
    const name = normalizeName(element.querySelector("h5")?.textContent);
    const scoreText = element.querySelector("samp")?.textContent;
    const href = element.querySelector("a[href^='/g/']")?.getAttribute("href");
    if (!name || !href || nonGameTwitchEntries.has(name)) return;

    games.push({
      name,
      source: "twitchmetrics",
      rank: index + 1,
      score: parseCount(scoreText),
      url: href ? `https://www.twitchmetrics.net${href}` : undefined,
    });
  });

  return dedupeFeedGames(games).slice(0, TOP_N);
}

export function parseSteamDbPage(html) {
  if (/cf_chl_opt|Enable JavaScript and cookies to continue|Just a moment/i.test(html)) {
    throw new Error("SteamDB blocked request with Cloudflare challenge");
  }

  const document = JSDOM.fragment(html);
  const games = [];
  const selectors = [
    "table.table-products tbody tr",
    "#table-apps tbody tr",
    "table tbody tr",
  ];

  for (const selector of selectors) {
    document.querySelectorAll(selector).forEach((row, index) => {
      if (games.length >= TOP_N) return;
      const candidate = normalizeName(row.querySelector("a[href*='/app/']")?.textContent);
      if (!candidate) return;
      const href = row.querySelector("a[href*='/app/']")?.getAttribute("href") ?? "";
      const scoreText = row.querySelectorAll("td")[3]?.textContent;
      const appId = href.match(/\/app\/(\d+)(?:\/|$)/)?.[1];
      const parsedAppId = appId && Number.isSafeInteger(Number(appId)) && Number(appId) > 0
        ? Number(appId)
        : undefined;
      if (!parsedAppId) return;
      games.push({
        name: candidate,
        source: "steamdb",
        rank: index + 1,
        score: parseCount(scoreText),
        appId: parsedAppId,
        providerId: parsedAppId ? String(parsedAppId) : undefined,
        url: href ? `https://steamdb.info${href}` : undefined,
      });
    });
    if (games.length > 0) {
      break;
    }
  }

  if (games.length === 0) {
    throw new Error("SteamDB parsing selectors returned no rows");
  }

  return dedupeFeedGames(games).slice(0, TOP_N);
}

async function fetchSteamAppName(appId, request) {
  const url = steamStoreUrl(appId, "basic");
  try {
    const data = await request(url);
    if (data?.[appId]?.success && data?.[appId]?.data?.name) {
      return normalizeName(data[appId].data.name);
    }
  } catch {
    // ignore and fallback
  }
  return undefined;
}

async function fetchSteamDbFallbackFromSteamApi(fetchJson, requestStore) {
  const data = await fetchJson("https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/");
  const ranks = data?.response?.ranks;
  if (!Array.isArray(ranks) || ranks.length === 0) {
    throw new Error("Steam API did not return ranks");
  }

  const sliced = ranks.slice(0, TOP_N).filter((entry) => Number.isSafeInteger(Number(entry.appid)) && Number(entry.appid) > 0);
  const ids = [...new Set(sliced.map((entry) => Number(entry.appid)))];

  const names = new Map();
  for (const appId of ids) {
    const name = await fetchSteamAppName(appId, requestStore);
    if (name) names.set(appId, name);
  }

  return sliced.filter((entry) => names.has(Number(entry.appid))).map((entry, index) => ({
    name: names.get(Number(entry.appid)),
    source: "steamdb",
    rank: Number(entry.rank) || index + 1,
    score: Number(entry.peak_in_game) || undefined,
    appId: Number(entry.appid),
    providerId: String(entry.appid),
    url: `https://steamdb.info/app/${entry.appid}/`,
  }));
}

async function fetchSteamDbGames(fetchText, fetchJson, requestStore) {
  try {
    const html = await fetchText("https://steamdb.info/charts/");
    const parsed = parseSteamDbPage(html);
    return {
      games: parsed,
      note: "Direct SteamDB scrape.",
    };
  } catch (error) {
    const fallback = await fetchSteamDbFallbackFromSteamApi(fetchJson, requestStore);
    return {
      games: dedupeFeedGames(fallback).slice(0, TOP_N),
      note: `SteamDB blocked scraping; used Steam charts API fallback. (${error.message})`,
    };
  }
}

async function readExistingData(destinationPath, log) {
  try {
    if ((await stat(destinationPath)).size > MAX_FEED_BYTES) throw new Error("Existing feed exceeds size limit");
    const raw = await readFile(destinationPath, "utf8");
    const payload = JSON.parse(raw);
    if (payload.schemaVersion !== undefined && payload.schemaVersion !== 1) {
      throw new Error("Unsupported existing feed version");
    }
    return payload;
  } catch (error) {
    if (error.code !== "ENOENT") log(`Existing feed unavailable: ${error.message}`);
    return null;
  }
}

async function writeAtomically(destinationPath, contents) {
  const temporaryPath = `${destinationPath}.${randomUUID()}.tmp`;
  const file = await open(temporaryPath, "wx");
  try {
    try {
      await file.writeFile(contents, "utf8");
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporaryPath, destinationPath);
  } catch (error) {
    // This unique temporary file belongs to this operation.
    await unlink(temporaryPath).catch(() => {});
    throw error;
  }
}

export async function run({
  destinationPath = outputPath,
  log = console.log,
  sleep = wait,
  timeoutMs,
  minimumFreshGames = MIN_FRESH_GAMES,
} = {}) {
  const { text: fetchText, json: fetchJson } = createFeedRequest({ sleep, timeoutMs });
  const storeDeadline = Date.now() + STEAM_STORE_BUDGET_MS;
  let storeUnavailable;
  const requestStore = async (url) => {
    if (storeUnavailable) throw storeUnavailable;
    if (Date.now() >= storeDeadline) throw new Error("Steam Store request budget exceeded");
    try {
      return await fetchJson(url);
    } catch (error) {
      if ([403, 429].includes(error.status)) storeUnavailable = error;
      throw error;
    } finally {
      await sleep(STEAM_STORE_INTERVAL_MS);
    }
  };
  const existing = await readExistingData(destinationPath, log);
  const previousSources = {};

  const providers = {
    steamcharts: {
      label: "SteamCharts",
      load: async () => ({ games: parseSteamCharts(await fetchText("https://steamcharts.com/top")) }),
    },
    steamdb: {
      label: "SteamDB",
      load: () => fetchSteamDbGames(fetchText, fetchJson, requestStore),
    },
    twitchmetrics: {
      label: "TwitchMetrics",
      load: async () => ({ games: parseTwitchMetrics(await fetchText("https://www.twitchmetrics.net/games/popularity")) }),
    },
    itchio: {
      label: "itch.io",
      load: async () => {
        // One cooldown instead of retrying a throttled listing after 1.5s.
        // Longer Retry-After values defer the listing to a future refresh.
        const html = await fetchText("https://itch.io/games/top-rated", {
          cooldownMs: 60_000, maxWaitMs: 120_000,
        });
        const fetchedAt = new Date().toISOString();
        return { games: parseItchioTopRated(html, fetchedAt), fetchedAt };
      },
    },
  };
  for (const id of Object.keys(providers)) {
    if (!existing?.sources?.[id]) continue;
    try {
      previousSources[id] = validateSource(
        sanitizeCachedSource(existing.sources[id], existing.schemaVersion), id,
      );
    } catch (error) {
      log(`Ignoring invalid cached ${id}: ${error.message}`);
    }
  }

  const sources = {};
  const unavailable = [];
  let refreshed = 0;
  for (const [id, { label, load }] of Object.entries(providers)) {
    const attemptedAt = new Date().toISOString();
    const previous = previousSources[id];
    try {
      const loaded = await load();
      const minimum = Math.max(minimumFreshGames, Math.ceil((previous?.games.length ?? 0) * 0.6));
      const source = validateSource({
        id, label, fetchedAt: new Date().toISOString(), ...loaded, attemptedAt, status: "fresh",
      }, id, minimum);
      sources[id] = source;
      refreshed++;
      log(`${id}: refreshed ${source.games.length} games at ${source.fetchedAt}`);
    } catch (error) {
      log(`${id}: refresh failed: ${error.message}`);
      if (!previous) {
        unavailable.push(id);
        continue;
      }
      const priorObservationNote = previous.note?.split("\nLast observation: ")[1] ??
        (previous.status !== "cached" ? previous.note : undefined);
      sources[id] = {
        ...previous,
        attemptedAt,
        status: "cached",
        note: `Using cached data from ${previous.fetchedAt} because refresh failed: ${error.message.slice(0, 500)}` +
          (priorObservationNote ? `\nLast observation: ${priorObservationNote.slice(0, 500)}` : ""),
      };
      log(`${id}: preserving ${previous.games.length} games from ${previous.fetchedAt}`);
    }
  }

  if (unavailable.length) throw new Error(`No valid last-known-good source for ${unavailable.join(", ")}; existing feed preserved`);
  if (!refreshed) throw new Error("All providers failed; existing feed preserved without changing timestamps");

  const steamSources = [sources.steamcharts, sources.steamdb];
  const appIds = steamSources.filter((source) => source.status === "fresh").flatMap((source) => source.games.map((game) => game.appId));
  const metadataByAppId = await buildAppMetadataMap(appIds, requestStore, log);
  for (const source of steamSources) {
    const previous = previousSources[source.id];
    const enriched = enrichSourceWithMetadata(source, metadataByAppId, previous);
    checkSteamPriceCoverage(enriched, previous, log);
    sources[source.id] = enriched;
  }
  const payload = createVersionedPayload(new Date().toISOString(), sources);
  const contents = validatePayload(payload);
  await writeAtomically(destinationPath, contents);
  log(`Wrote ${destinationPath}`);
  return payload;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
