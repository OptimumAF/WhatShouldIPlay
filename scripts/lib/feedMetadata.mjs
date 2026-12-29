import { JSDOM } from "jsdom";
import { dedupeFeedGames } from "./feedIdentity.mjs";
import taxonomy from "../../shared/categories.json" with { type: "json" };

const TOP_N = 30;

export function normalizeName(name) {
  if (typeof name !== "string") return "";
  return name
    .replace(/Â®/g, "®")
    .replace(/Â™/g, "™")
    .replace(/â€™/g, "’")
    .replace(/â€“/g, "–")
    .replace(/Â/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function dedupeStrings(values) {
  return [...new Set(values.map((value) => normalizeName(value)).filter(Boolean))];
}

function aliasMap(entries) {
  return new Map(entries.flatMap(({ id, aliases }) => [id, ...aliases]
    .filter((alias) => !alias.startsWith("category:"))
    .map((alias) => [normalizeName(alias).toLowerCase(), id])));
}

const genreAliases = aliasMap(taxonomy.genres);
const playModeAliases = aliasMap(taxonomy.playModes);
const featureAliases = new Map([
  ["full controller support", "controller-full"],
  ["partial controller support", "controller-partial"],
  ["steam cloud", "steam-cloud"],
  ["steam achievements", "achievements"],
  ["steam workshop", "workshop"],
  ["in-app purchases", "in-app-purchases"],
  ["adjustable text size", "accessibility-adjustable-text"],
  ["camera comfort", "accessibility-camera-comfort"],
  ["color alternatives", "accessibility-color-alternatives"],
  ["custom volume controls", "accessibility-custom-volume"],
  ["playable without timed input", "accessibility-untimed-input"],
  ["subtitles", "accessibility-subtitles"],
  ["stereo sound", "audio-stereo"],
  ["surround sound", "audio-surround"],
]);

function normalizeCategories(values, aliases) {
  const known = [...new Set(values.map((value) => aliases.get(normalizeName(value).toLowerCase())).filter(Boolean))];
  return known.length ? known : undefined;
}

function gameContentType(value) {
  const type = normalizeName(value).toLowerCase();
  if (!type) return undefined;
  if (["game", "dlc", "demo"].includes(type)) return type;
  if (["tool", "application", "software"].includes(type)) return "software";
  return "unknown";
}

function observedDescriptions(entries) {
  if (!Array.isArray(entries)) return [];
  return dedupeStrings(entries.map((entry) => entry?.description))
    .filter((value) => !/^#?category[_:\s-]*\d+$/i.test(value));
}

export function providerArtwork(rawUrl, provider) {
  if (typeof rawUrl !== "string" || !rawUrl) return undefined;
  try {
    const url = new URL(rawUrl.startsWith("//") ? `https:${rawUrl}` : rawUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return undefined;
    const hosts = provider === "steam" ? ["steamstatic.com", "steamcontent.com"] : ["itch.zone", "img.itch.io"];
    if (hosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))) return url.href;
  } catch {
    // A missing or invalid provider reference stays unknown.
  }
  return undefined;
}

export function parseReleaseDate(rawValue) {
  if (!rawValue || /coming soon|tba|to be announced/i.test(rawValue)) return undefined;
  const parsed = new Date(rawValue);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString().slice(0, 10);
}

export function inferLengthEstimate(tags) {
  if (!Array.isArray(tags) || tags.length === 0) return undefined;
  const joined = tags.join(" ").toLowerCase();
  const longSignals = ["rpg", "strategy", "simulation", "open world", "mmo", "grand strategy", "4x"];
  const shortSignals = ["fps", "shooter", "battle royale", "moba", "racing", "sports", "fighting", "arena"];
  const value = longSignals.some((signal) => joined.includes(signal))
    ? "long"
    : shortSignals.some((signal) => joined.includes(signal))
      ? "short"
      : undefined;
  return value ? { value, method: "genreHeuristic", confidence: "low" } : undefined;
}

function steamPrice(priceOverview) {
  // Interpret only the two-decimal storefront currencies handled here. If the
  // response includes a formatted total, reject a disagreement with `final`.
  const currency = priceOverview?.currency;
  const final = priceOverview?.final;
  if (!["USD", "EUR"].includes(currency) || !Number.isSafeInteger(final) || final < 0) {
    return undefined;
  }
  const amount = final / 100;
  const formatted = priceOverview?.final_formatted;
  if (typeof formatted === "string") {
    const text = formatted.trim();
    const match = currency === "USD"
      ? text.match(/^(?:US)?\$\s*((?:\d{1,3}(?:,\d{3})*|\d+)\.\d{2})$/i)
      : text.match(/^€\s*(\d+(?:[.,]\d{2})?)$/)
        ?? text.match(/^(\d+(?:[.,]\d{2})?)\s*€$/);
    if (!match) return undefined;
    const displayed = Number(currency === "USD" ? match[1].replace(/,/g, "") : match[1].replace(",", "."));
    if (displayed !== amount) return undefined;
  }
  return { amount, currency };
}

export function mapSteamAppMetadata(appData, observedAt) {
  if (!appData || typeof appData !== "object") return null;
  const genreDescriptions = observedDescriptions(appData.genres);
  const categoryDescriptions = observedDescriptions(appData.categories);
  const tags = dedupeStrings([...genreDescriptions, ...categoryDescriptions]);
  const contentType = gameContentType(appData.type);
  const price = steamPrice(appData.price_overview);
  const isFree = appData.is_free === true && !(price && price.amount > 0)
    ? true
    : price && price.amount > 0 && appData.is_free !== true
      ? false
      : undefined;
  const platforms = ["windows", "mac", "linux"].filter((key) => appData.platforms?.[key] === true);
  return {
    platforms: platforms.length > 0 ? platforms : undefined,
    tags: tags.length > 0 ? tags : undefined,
    genres: normalizeCategories(genreDescriptions, genreAliases),
    playModes: normalizeCategories([...categoryDescriptions, ...genreDescriptions], playModeAliases),
    features: normalizeCategories(categoryDescriptions, featureAliases),
    contentType,
    artworkUrl: providerArtwork(appData.header_image, "steam"),
    releaseDate: parseReleaseDate(appData.release_date?.date ?? ""),
    price,
    isFree,
    lengthEstimate: contentType === undefined || contentType === "game" ? inferLengthEstimate(genreDescriptions) : undefined,
    metadataObservedAt: observedAt,
  };
}

function itchioPrice(priceText) {
  const text = normalizeName(priceText);
  if (/^free$/i.test(text)) return { isFree: true };
  const usd = text.match(/^(?:US)?\$\s*((?:\d{1,3}(?:,\d{3})*|\d+)(?:\.\d{1,2})?)$/i);
  const eur = text.match(/^€\s*(\d+(?:[.,]\d{1,2})?)$/)
    ?? text.match(/^(\d+(?:[.,]\d{1,2})?)\s*€$/);
  const amount = usd ? Number(usd[1].replace(/,/g, "")) : eur ? Number(eur[1].replace(",", ".")) : NaN;
  const currency = usd ? "USD" : eur ? "EUR" : undefined;
  if (!currency || !Number.isFinite(amount) || amount < 0) return {};
  return { price: { amount, currency }, isFree: amount === 0 };
}

export function parseItchioTopRated(html, observedAt) {
  const document = JSDOM.fragment(html);
  const games = [];
  document.querySelectorAll(".game_cell").forEach((element, index) => {
    if (games.length >= TOP_N) return;
    const name = normalizeName(element.querySelector(".game_title a.title")?.textContent);
    if (!name) return;
    const href = element.querySelector(".game_title a.title")?.getAttribute("href");
    const genre = normalizeName(element.querySelector(".game_genre")?.textContent);
    const priceText = element.querySelector(".price_value")?.textContent ?? "";
    const ratingCountText = normalizeName(element.querySelector(".rating_count")?.textContent).replace(/[(),]/g, "");
    const platforms = [];
    if (element.querySelector(".game_platform .icon-windows8")) platforms.push("windows");
    if (element.querySelector(".game_platform .icon-apple")) platforms.push("mac");
    if (element.querySelector(".game_platform .icon-tux")) platforms.push("linux");
    const tags = genre ? [genre] : undefined;
    const artwork = element.querySelector(".game_thumb img, img.game_thumb, img[data-lazy_src], img[data-src]");
    games.push({
      name,
      source: "itchio",
      rank: index + 1,
      score: Number.parseInt(ratingCountText, 10) || undefined,
      url: href?.startsWith("http") ? href : href ? `https://itch.io${href}` : undefined,
      platforms: platforms.length > 0 ? platforms : undefined,
      tags,
      genres: normalizeCategories(tags ?? [], genreAliases),
      contentType: "game",
      artworkUrl: providerArtwork(artwork?.getAttribute("data-lazy_src") ?? artwork?.getAttribute("data-src") ?? artwork?.getAttribute("src"), "itchio"),
      ...itchioPrice(priceText),
      lengthEstimate: inferLengthEstimate(tags),
      metadataObservedAt: observedAt,
    });
  });
  return dedupeFeedGames(games).slice(0, TOP_N);
}

export function sanitizeCachedSource(source, schemaVersion) {
  if (schemaVersion === 1) return source;
  return {
    ...source,
    games: source.games.map(({ priceUsd, price, isFree, estimatedLength, lengthEstimate, metadataObservedAt, ...game }) => game),
  };
}

export function createVersionedPayload(generatedAt, sources) {
  return { schemaVersion: 1, generatedAt, sources };
}
