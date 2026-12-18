const SCOPE_URL = new URL(self.registration.scope);
const SCOPE_PATH = SCOPE_URL.pathname.endsWith("/") ? SCOPE_URL.pathname : `${SCOPE_URL.pathname}/`;
const CACHE_NAMESPACE = `pickagame:${encodeURIComponent(SCOPE_URL.href)}:`;
const CACHE_VERSION = `${CACHE_NAMESPACE}runtime-v2`;
const NAVIGATION_CACHE = `${CACHE_NAMESPACE}navigation-v2`;
const DATA_CACHE = `${CACHE_NAMESPACE}data-v2`;
const META_CACHE = `${CACHE_NAMESPACE}meta-v2`;
// Vite replaces these placeholders with the actual production shell revision and file paths.
const SHELL_REVISION = "__SHELL_REVISION__";
const SHELL_FILES = /*__SHELL_FILES__*/[];
const SHELL_DIGESTS = /*__SHELL_DIGESTS__*/{};
const SHELL_CACHE_PREFIX = `${CACHE_NAMESPACE}shell-`;
const SHELL_CACHE = `${SHELL_CACHE_PREFIX}${SHELL_REVISION}`;
const SHELL_COMPLETE = new URL("__meta/shell-complete", SCOPE_URL).href;
const CURRENT_CACHES = new Set([CACHE_VERSION, NAVIGATION_CACHE, DATA_CACHE, META_CACHE, SHELL_CACHE]);
const TOP_GAMES_PATH = `${SCOPE_PATH}data/top-games.json`;
const TOP_GAMES_URL = new URL("data/top-games.json", SCOPE_URL).href;
const INDEX_URL = new URL("index.html", SCOPE_URL).href;
const isAppNavigation = (url) =>
  url.origin === SCOPE_URL.origin &&
  (url.pathname === SCOPE_PATH || url.pathname === `${SCOPE_PATH}index.html`);
const isAppAsset = (url, destination) =>
  (url.pathname.startsWith(`${SCOPE_PATH}assets/`) && ["script", "style", "image", "font"].includes(destination)) ||
  (url.pathname.startsWith(`${SCOPE_PATH}fonts/`) && destination === "font") ||
  (url.pathname.startsWith(`${SCOPE_PATH}icons/`) && destination === "image") ||
  (url.pathname === `${SCOPE_PATH}manifest.webmanifest` && destination === "manifest");
const SKIP_WAITING_MESSAGE = "SKIP_WAITING";
const UPDATE_NOTIFICATION_PREFS_MESSAGE = "UPDATE_NOTIFICATION_PREFS";
const SPIN_REMINDER_MESSAGE = "REQUEST_SPIN_REMINDER";
const TOP_GAMES_UPDATED_MESSAGE = "TOP_GAMES_UPDATED";
const GET_OFFLINE_STATUS_MESSAGE = "GET_OFFLINE_STATUS";
const OFFLINE_STATUS_MESSAGE = "OFFLINE_STATUS";
const NOTIFICATION_PREFS_KEY = new URL("__meta/notification-prefs", SCOPE_URL).href;
const LAST_TREND_ALERT_KEY = new URL("__meta/last-trend-alert", SCOPE_URL).href;
const LAST_REMINDER_KEY = new URL("__meta/last-reminder", SCOPE_URL).href;
const TREND_QUIET_MS = 15 * 60 * 1000;
const DEFAULT_NOTIFICATION_PREFS = {
  enabled: false,
  newTrends: false,
  reminders: false,
  reminderMinutes: 60,
  locale: "en",
};

const notifyClients = async (message) => {
  const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  clients.filter((client) => isAppNavigation(new URL(client.url)))
    .forEach((client) => client.postMessage(message));
};

const precacheShell = async () => {
  if (!SHELL_FILES.length) return;
  const cache = await caches.open(SHELL_CACHE);
  for (const path of SHELL_FILES) {
    const request = new Request(new URL(path, SCOPE_URL), { cache: "reload" });
    const response = await fetch(request);
    if (!response.ok) throw new Error(`Offline shell resource failed: ${path}`);
    const contentType = response.headers.get("content-type") ?? "";
    if (path !== "index.html" && /text\/html/i.test(contentType)) {
      throw new Error(`Offline shell resource returned HTML: ${path}`);
    }
    if (SHELL_DIGESTS[path]) {
      const digest = await crypto.subtle.digest("SHA-256", await response.clone().arrayBuffer());
      const received = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
      if (received !== SHELL_DIGESTS[path]) throw new Error(`Offline shell resource revision mismatch: ${path}`);
    }
    await cache.put(request, response);
  }
  await cache.put(SHELL_COMPLETE, new Response("complete"));
};

self.addEventListener("install", (event) => {
  // A failed shell installation leaves the existing worker controlling clients.
  event.waitUntil(precacheShell());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      // Retain one complete previous shell for tabs that keep their live state
      // during an update. Legacy v2 runtime assets remain available for migration.
      const previousShells = names.filter((name) => name.startsWith(SHELL_CACHE_PREFIX) && name !== SHELL_CACHE).reverse();
      let previousShell;
      for (const name of previousShells) {
        if (await (await caches.open(name)).match(SHELL_COMPLETE)) {
          previousShell = name;
          break;
        }
      }
      await Promise.all(names
        .filter((name) => name.startsWith(CACHE_NAMESPACE) && !CURRENT_CACHES.has(name) && name !== previousShell)
        .map((name) => caches.delete(name)));
      // Old unscoped pickagame-v1 caches are left untouched because their owner cannot be proven.
      await self.clients.claim();
      // Feed delivery is optional for the saved manual library. A valid existing
      // feed survives a failed fetch; the page can report the actual cache state.
      if (SHELL_FILES.length) {
        try { await networkFirstTopGames(new Request(TOP_GAMES_URL)); } catch {}
        await notifyClients({ type: OFFLINE_STATUS_MESSAGE, ...(await offlineStatus()) });
      }
    })(),
  );
});

const cacheFirst = async (request, cacheName) => {
  if (SHELL_FILES.length) {
    const names = [SHELL_CACHE, ...(await caches.keys()).filter((name) =>
      name.startsWith(SHELL_CACHE_PREFIX) && name !== SHELL_CACHE)];
    for (const name of names) {
      // Module requests add Origin, unlike installation fetches. Only this
      // same-origin, digest-verified static shell is independent of Vary.
      const shell = await caches.open(name);
      if (!(await shell.match(SHELL_COMPLETE))) continue;
      const match = await shell.match(request, { ignoreVary: true });
      if (match) return match;
    }
  }
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok && !/text\/html/i.test(response.headers.get("content-type") ?? "")) {
    await cache.put(request, response.clone());
  }
  return response;
};

const networkFirst = async (request, cacheName) => {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(request, response.clone());
    }
    if (response.ok) return response;
    throw new Error(`Network navigation returned ${response.status}`);
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw new Error("Network and cache both unavailable.");
  }
};

const normalizedNotificationPrefs = (prefs) => {
  const minutes = Number(prefs?.reminderMinutes);
  return {
    enabled: prefs?.enabled === true,
    newTrends: prefs?.newTrends === true,
    reminders: prefs?.reminders === true,
    reminderMinutes: Number.isFinite(minutes) ? Math.min(720, Math.max(15, minutes)) : 60,
    locale: prefs?.locale === "es" ? "es" : "en",
  };
};

const readNotificationPrefs = async () => {
  const cache = await caches.open(META_CACHE);
  const cached = await cache.match(NOTIFICATION_PREFS_KEY);
  if (!cached) return DEFAULT_NOTIFICATION_PREFS;
  try {
    const parsed = await cached.json();
    return normalizedNotificationPrefs(parsed);
  } catch {
    return DEFAULT_NOTIFICATION_PREFS;
  }
};

const writeNotificationPrefs = async (prefs) => {
  const cache = await caches.open(META_CACHE);
  const safePrefs = normalizedNotificationPrefs(prefs);
  await cache.put(
    NOTIFICATION_PREFS_KEY,
    new Response(JSON.stringify(safePrefs), {
      headers: {
        "content-type": "application/json",
      },
    }),
  );
};

// Keep notification checks, preference writes and deduplication markers
// serialized across concurrent feed fetches and requests from multiple tabs.
let notificationQueue = Promise.resolve();
const queueNotificationWork = (work) => {
  const pending = notificationQueue.then(work, work);
  notificationQueue = pending.catch(() => {});
  return pending;
};

const notificationText = {
  en: {
    trendTitle: "New game trends available",
    trendBody: "Top game rankings changed. Open the app to browse them.",
    reminderTitle: "Choose your next game",
    reminderBody: "Your game room is open. Spin when you are ready.",
  },
  es: {
    trendTitle: "Nuevas tendencias de juegos",
    trendBody: "Las clasificaciones cambiaron. Abre la aplicación para verlas.",
    reminderTitle: "Elige tu próximo juego",
    reminderBody: "Tu sala de juegos está abierta. Gira cuando quieras.",
  },
};

const sendNotification = (kind) => queueNotificationWork(async () => {
  const prefs = await readNotificationPrefs();
  if (!prefs.enabled || !(kind === "trend" ? prefs.newTrends : prefs.reminders)) return;
  if (!self.registration?.showNotification) return;
  if ("Notification" in self && self.Notification.permission !== "granted") return;
  const clients = await self.clients.matchAll({ type: "window" });
  const appClients = clients.filter((client) => isAppNavigation(new URL(client.url)));
  if (!appClients.length || appClients.some((client) => client.visibilityState === "visible")) return;

  const cache = await caches.open(META_CACHE);
  const key = kind === "trend" ? LAST_TREND_ALERT_KEY : LAST_REMINDER_KEY;
  const lastResponse = await cache.match(key);
  const last = lastResponse ? Number(await lastResponse.text()) : 0;
  const now = Date.now();
  const quietMs = kind === "trend" ? TREND_QUIET_MS : prefs.reminderMinutes * 60 * 1000;
  if (Number.isFinite(last) && now - last < quietMs) return;
  const content = notificationText[prefs.locale];
  await self.registration.showNotification(kind === "trend" ? content.trendTitle : content.reminderTitle, {
    body: kind === "trend" ? content.trendBody : content.reminderBody,
    tag: `pickagame-${kind}`,
  });
  await cache.put(key, new Response(String(now)));
});

const notifyTopGamesUpdate = async () => {
  await notifyClients({ type: TOP_GAMES_UPDATED_MESSAGE });
  await sendNotification("trend");
};

const SOURCES = ["steamcharts", "steamdb", "twitchmetrics", "itchio"];
const isTimestamp = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));
const optional = (value, condition) => value === undefined || condition(value);
const isStrings = (value) => Array.isArray(value) && value.every((entry) => typeof entry === "string");
const isNonemptyStrings = (value) => isStrings(value) && value.every((entry) => entry.length > 0);
const hasExactKeys = (value, keys) => value && typeof value === "object" && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const isHttpsUrl = (value) => {
  try { return typeof value === "string" && /^https:\/\//i.test(value) && new URL(value).protocol === "https:"; }
  catch { return false; }
};
const isNonnegative = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isGameLength = (value) => ["short", "medium", "long"].includes(value);

const isGame = (game, source) => game && typeof game.name === "string" && game.name.trim() &&
  game.source === source &&
  optional(game.url, (value) => typeof value === "string" && /^https?:\/\//i.test(value)) &&
  optional(game.providerId, (value) => typeof value === "string" && Boolean(value.trim())) &&
  optional(game.appId, (value) => Number.isSafeInteger(value) && value > 0) &&
  optional(game.rank, Number.isFinite) &&
  optional(game.score, Number.isFinite) &&
  optional(game.tags, isStrings) &&
  optional(game.genres, isNonemptyStrings) &&
  optional(game.playModes, isNonemptyStrings) &&
  optional(game.features, isNonemptyStrings) &&
  optional(game.contentType, (value) => ["game", "software", "dlc", "demo", "unknown"].includes(value)) &&
  optional(game.artworkUrl, isHttpsUrl) &&
  optional(game.platforms, (value) => isStrings(value) && value.every((item) => ["windows", "mac", "linux"].includes(item))) &&
  optional(game.releaseDate, (value) => typeof value === "string") &&
  optional(game.isFree, (value) => typeof value === "boolean") &&
  optional(game.priceUsd, isNonnegative) &&
  optional(game.estimatedLength, isGameLength) &&
  optional(game.price, (value) => hasExactKeys(value, ["amount", "currency"]) && isNonnegative(value.amount) &&
    typeof value.currency === "string" && /^[A-Z]{3}$/.test(value.currency)) &&
  optional(game.lengthEstimate, (value) => hasExactKeys(value, ["value", "method", "confidence"]) && isGameLength(value.value) &&
    ["genreHeuristic", "provider", "user"].includes(value.method) && ["low", "medium", "high"].includes(value.confidence)) &&
  optional(game.metadataObservedAt, isTimestamp);

const isFeed = (payload) => payload && (payload.schemaVersion === undefined || payload.schemaVersion === 1) &&
  isTimestamp(payload.generatedAt) && SOURCES.every((source) => {
    const value = payload.sources?.[source];
    return value && value.id === source && typeof value.label === "string" && isTimestamp(value.fetchedAt) &&
      optional(value.attemptedAt, isTimestamp) && optional(value.status, (status) => ["fresh", "cached"].includes(status)) &&
      optional(value.note, (note) => typeof note === "string") &&
      Array.isArray(value.games) && value.games.length <= 30 && value.games.every((game) => isGame(game, source));
  });

const parseFeed = async (response) => {
  try {
    if (!response?.ok || Number(response.headers.get("content-length")) > 1024 * 1024) return null;
    const reader = response.clone().body?.getReader();
    if (!reader) return null;
    let body = "";
    let bytes = 0;
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 1024 * 1024) {
          void reader.cancel().catch(() => {});
          return null;
        }
        body += decoder.decode(value, { stream: true });
      }
      body += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    const parsed = JSON.parse(body);
    return isFeed(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const offlineStatus = async () => {
  const shell = await caches.open(SHELL_CACHE);
  const cachedFiles = await Promise.all(SHELL_FILES.map((path) => shell.match(new URL(path, SCOPE_URL).href)));
  const data = await (await caches.open(DATA_CACHE)).match(TOP_GAMES_URL);
  return {
    shellReady: SHELL_FILES.length > 0 && cachedFiles.every(Boolean),
    dataReady: Boolean(await parseFeed(data)),
  };
};

const gameListings = (payload) => JSON.stringify(SOURCES.map((id) =>
  payload.sources[id].games.map(({ metadataObservedAt, ...game }) => game)));

let feedCommitQueue = Promise.resolve();
const networkFirstTopGames = async (request) => {
  const cache = await caches.open(DATA_CACHE);
  try {
    const response = await fetch(request, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    const next = await parseFeed(response);
    if (!next) throw new Error("Invalid top games feed");
    const commit = feedCommitQueue.then(async () => {
      const latestCached = await cache.match(TOP_GAMES_URL);
      const latest = await parseFeed(latestCached);
      if (latest && Date.parse(latest.generatedAt) > Date.parse(next.generatedAt)) return latestCached;
      // A newer publication can still contain an empty or older provider.
      // Keep that provider's real observation time while accepting healthy peers.
      let retained = false;
      if (latest) {
        for (const id of SOURCES) {
          const prior = latest.sources[id];
          const incoming = next.sources[id];
          if (prior.games.length && (!incoming.games.length ||
              Date.parse(incoming.fetchedAt) < Date.parse(prior.fetchedAt))) {
            next.sources[id] = { ...prior, status: "cached" };
            retained = true;
          }
        }
      }
      const result = retained ? Response.json(next) : response;
      if (retained && !(await parseFeed(result))) return latestCached;
      await cache.put(TOP_GAMES_URL, result.clone());
      if (latest && gameListings(latest) !== gameListings(next)) {
        await notifyTopGamesUpdate().catch(() => {});
      }
      if (!latest) await notifyClients({ type: OFFLINE_STATUS_MESSAGE, ...(await offlineStatus()) }).catch(() => {});
      return result;
    });
    feedCommitQueue = commit.catch(() => {});
    return await commit;
  } catch {
    await feedCommitQueue;
    const cached = await cache.match(TOP_GAMES_URL);
    if (await parseFeed(cached)) return cached;
    throw new Error("Network and cache both unavailable.");
  }
};

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== SCOPE_URL.origin) {
    return;
  }

  if (request.mode === "navigate" && isAppNavigation(url)) {
    event.respondWith((async () => {
      if (SHELL_FILES.length) {
        const cached = await (await caches.open(SHELL_CACHE)).match(INDEX_URL);
        if (cached) return cached;
      }
      return networkFirst(request, NAVIGATION_CACHE);
    })());
    return;
  }

  if (url.pathname === TOP_GAMES_PATH) {
    event.respondWith(networkFirstTopGames(request));
    return;
  }

  if (isAppAsset(url, request.destination)) {
    event.respondWith(cacheFirst(request, CACHE_VERSION));
  }
});

self.addEventListener("message", (event) => {
  if (event.data?.type === SKIP_WAITING_MESSAGE) {
    if (!event.source?.url || !isAppNavigation(new URL(event.source.url))) return;
    event.waitUntil(self.skipWaiting());
    return;
  }

  if (event.data?.type === UPDATE_NOTIFICATION_PREFS_MESSAGE) {
    if (!event.source?.url || !isAppNavigation(new URL(event.source.url))) return;
    event.waitUntil(queueNotificationWork(() => writeNotificationPrefs(event.data.payload)));
  }
  if (event.data?.type === SPIN_REMINDER_MESSAGE) {
    if (!event.source?.url || !isAppNavigation(new URL(event.source.url)) || event.source.visibilityState === "visible") return;
    event.waitUntil(sendNotification("reminder"));
  }
  if (event.data?.type === GET_OFFLINE_STATUS_MESSAGE && event.source?.url && isAppNavigation(new URL(event.source.url))) {
    event.waitUntil(offlineStatus().then((status) => event.source.postMessage({ type: OFFLINE_STATUS_MESSAGE, ...status })));
  }
});
