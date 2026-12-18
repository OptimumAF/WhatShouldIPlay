import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";

const scope = "https://example.test/WhatShouldIPlay/";
const scopePath = "/WhatShouldIPlay/";
const namespace = `pickagame:${encodeURIComponent(scope)}:`;
const script = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
const firstFeed = JSON.parse(readFileSync(new URL("../fixtures/top-games-identity.json", import.meta.url), "utf8"));
const secondFeed = structuredClone(firstFeed);
secondFeed.generatedAt = "2026-01-02T00:00:00.000Z";
secondFeed.sources.steamcharts.games[0].name = "Updated title";

const requestKey = (request: string | { url: string }) => typeof request === "string" ? request : request.url;

const createWorker = (options: {
  revision?: string;
  shellFiles?: string[];
  sharedStores?: Map<string, Map<string, Response>>;
  failedResource?: string;
  notificationPermission?: string;
  now?: () => number;
  visibility?: () => "visible" | "hidden";
} = {}) => {
  const listeners = new Map<string, (event: any) => void>();
  const stores = options.sharedStores ?? new Map<string, Map<string, Response>>();
  const deleted: string[] = [];
  const messages: Array<{ client: string; type: string }> = [];
  const network: string[] = [];
  const notifications: Array<{ title: string; tag: string }> = [];
  let topGamesBody = JSON.stringify(firstFeed);
  let topGamesStatus = 200;
  let feedFetchOrder: (() => Promise<Response>) | undefined;
  const cacheStorage = {
    keys: async () => [...stores.keys()],
    delete: async (name: string) => {
      deleted.push(name);
      return stores.delete(name);
    },
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name)!;
      return {
        match: async (request: string | { url: string }) => store.get(requestKey(request))?.clone(),
        put: async (request: string | { url: string }, response: Response) => {
          store.set(requestKey(request), response.clone());
        },
      };
    },
  };
  const worker = {
    location: { origin: "https://example.test" },
    registration: {
      scope,
      showNotification: async (title: string, options: { tag: string }) => {
        notifications.push({ title, tag: options.tag });
      },
    },
    Notification: { permission: options.notificationPermission ?? "denied" },
    clients: {
      claim: async () => undefined,
      matchAll: async () => [
        { url: scope, visibilityState: options.visibility?.() ?? "hidden", postMessage: (message: { type: string }) => messages.push({ client: "app", type: message.type }) },
        { url: "https://example.test/other/", visibilityState: "visible", postMessage: (message: { type: string }) => messages.push({ client: "other", type: message.type }) },
      ],
    },
    addEventListener: (type: string, listener: (event: any) => void) => listeners.set(type, listener),
    skipWaiting: () => undefined,
  };
  const workerScript = script
    .replace('"__SHELL_REVISION__"', JSON.stringify(options.revision ?? "__SHELL_REVISION__"))
    .replace("/*__SHELL_FILES__*/[]", JSON.stringify(options.shellFiles ?? []));
  runInNewContext(workerScript, {
    self: worker,
    caches: cacheStorage,
    URL,
    Request,
    TextDecoder,
    AbortSignal,
    Date: class extends Date { static now() { return options.now?.() ?? Date.now(); } },
    Response,
    fetch: async (request: { url: string }) => {
      network.push(request.url);
      if (options.failedResource && request.url.endsWith(options.failedResource)) return new Response("missing", { status: 404 });
      return request.url.endsWith("top-games.json")
        ? feedFetchOrder ? feedFetchOrder() : new Response(topGamesBody, { status: topGamesStatus })
        : new Response(`app asset ${options.revision ?? ""}`);
    },
  });
  const activate = async () => {
    let completion: Promise<unknown> | undefined;
    listeners.get("activate")!({ waitUntil: (promise: Promise<unknown>) => { completion = promise; } });
    await completion;
  };
  const install = async () => {
    let completion: Promise<unknown> | undefined;
    listeners.get("install")!({ waitUntil: (promise: Promise<unknown>) => { completion = promise; } });
    await completion;
  };
  const fetchRequest = async (pathname: string, mode = "same-origin", destination = "") => {
    let response: Promise<Response> | undefined;
    listeners.get("fetch")!({
      request: { url: `https://example.test${pathname}`, method: "GET", mode, destination },
      respondWith: (promise: Promise<Response>) => { response = promise; },
    });
    return response ? await response : undefined;
  };
  const dispatchMessage = async (data: object, sourceUrl = scope, visibilityState = "hidden") => {
    let completion: Promise<unknown> | undefined;
    listeners.get("message")!({
      data, source: { url: sourceUrl, visibilityState },
      waitUntil: (promise: Promise<unknown>) => { completion = promise; },
    });
    await completion;
  };
  return {
    stores, deleted, messages, network, notifications, install, activate, fetchRequest, dispatchMessage,
    setFeedFetchOrder: (callback: () => Promise<Response>) => { feedFetchOrder = callback; },
    setTopGamesBody: (body: string, status = 200) => { topGamesBody = body; topGamesStatus = status; },
  };
};

test("activation deletes only obsolete caches owned by this deployment scope", async () => {
  const worker = createWorker();
  const names = [
    "other-application-cache",
    "pickagame-runtime-v1",
    `pickagame:${encodeURIComponent("https://example.test/other/")}:runtime-v1`,
    `${namespace}runtime-v1`,
    `${namespace}data-v2`,
  ];
  for (const name of names) worker.stores.set(name, new Map());
  await worker.activate();
  assert.deepEqual(worker.deleted, [`${namespace}runtime-v1`]);
  for (const name of names.filter((name) => name !== `${namespace}runtime-v1`)) {
    assert.equal(worker.stores.has(name), true, `${name} must survive activation`);
  }
});

test("fetch only handles this app's navigation, data, and asset paths", async () => {
  const worker = createWorker();
  assert.equal(await worker.fetchRequest("/other/", "navigate"), undefined);
  assert.equal(await worker.fetchRequest("/other/assets/other.js", "same-origin", "script"), undefined);
  assert.equal(await worker.fetchRequest("/other/data/top-games.json"), undefined);
  assert.ok(await worker.fetchRequest(scopePath, "navigate"));
  assert.ok(await worker.fetchRequest(`${scopePath}assets/index.js`, "same-origin", "script"));
  assert.ok(await worker.fetchRequest(`${scopePath}data/top-games.json`));
  assert.equal(worker.network.length, 3);
  assert.equal([...worker.stores.keys()].every((name) => name.startsWith(namespace)), true);
});

test("a changed app data response updates its cache and only alerts this app's clients", async () => {
  const worker = createWorker();
  const path = `${scopePath}data/top-games.json`;
  assert.deepEqual(await (await worker.fetchRequest(path))?.json(), firstFeed);
  worker.setTopGamesBody(JSON.stringify(secondFeed));
  assert.deepEqual(await (await worker.fetchRequest(path))?.json(), secondFeed);
  const cache = worker.stores.get(`${namespace}data-v2`);
  assert.deepEqual(await cache?.get(`https://example.test${path}`)?.json(), secondFeed);
  assert.deepEqual(worker.messages.filter((message) => message.type === "TOP_GAMES_UPDATED"), [{ client: "app", type: "TOP_GAMES_UPDATED" }]);
});

test("unsupported versions, malformed data, and HTTP errors preserve the last valid feed", async () => {
  const worker = createWorker();
  const path = `${scopePath}data/top-games.json`;
  await worker.fetchRequest(path);
  for (const [body, status] of [
    ["<html>unavailable</html>", 200],
    [JSON.stringify({ ...firstFeed, schemaVersion: 99 }), 200],
    [JSON.stringify(firstFeed), 503],
    [JSON.stringify({ generatedAt: firstFeed.generatedAt, sources: {} }), 200],
  ] as const) {
    worker.setTopGamesBody(body, status);
    assert.deepEqual(await (await worker.fetchRequest(path))?.json(), firstFeed);
  }
  assert.deepEqual(worker.messages.filter((message) => message.type === "TOP_GAMES_UPDATED"), []);
  const invalidOnly = createWorker();
  invalidOnly.setTopGamesBody("oops");
  await assert.rejects(invalidOnly.fetchRequest(path), /Network and cache both unavailable/);
});

test("a complete shell installs before activation, and one previous shell survives an update and rollback", async () => {
  const shellFiles = ["index.html", "assets/index.js", "assets/font.woff2"];
  const first = createWorker({ revision: "first", shellFiles });
  await first.install();
  await first.activate();
  assert.equal(await (await first.fetchRequest(scopePath, "navigate"))?.text(), "app asset first");
  const failed = createWorker({ revision: "failed", shellFiles, sharedStores: first.stores, failedResource: "font.woff2" });
  await assert.rejects(failed.install(), /Offline shell resource failed/);
  assert.equal(await (await first.fetchRequest(scopePath, "navigate"))?.text(), "app asset first");
  const second = createWorker({ revision: "second", shellFiles, sharedStores: first.stores });
  await second.install();
  await second.activate();
  assert.equal(await (await second.fetchRequest(scopePath, "navigate"))?.text(), "app asset second");
  // A failed partial shell must not displace the previous known-complete build.
  assert.equal(first.stores.has(`${namespace}shell-first`), true);
  const rollback = createWorker({ revision: "first", shellFiles, sharedStores: first.stores });
  await rollback.install();
  await rollback.activate();
  assert.equal(await (await rollback.fetchRequest(scopePath, "navigate"))?.text(), "app asset first");
});

test("worker deduplicates reminder and trend notifications across tabs, respects permission, visibility, and disabling", async () => {
  let now = Date.parse("2026-01-03T00:00:00.000Z");
  let visibility: "visible" | "hidden" = "hidden";
  const worker = createWorker({
    notificationPermission: "granted",
    now: () => now,
    visibility: () => visibility,
  });
  const prefs = { enabled: true, newTrends: true, reminders: true, reminderMinutes: 15, locale: "es" };
  const reminder = { type: "REQUEST_SPIN_REMINDER" };
  await worker.dispatchMessage({ type: "UPDATE_NOTIFICATION_PREFS", payload: prefs });
  await Promise.all([worker.dispatchMessage(reminder), worker.dispatchMessage(reminder)]);
  assert.deepEqual(worker.notifications, [{ title: "Elige tu próximo juego", tag: "pickagame-reminder" }]);
  now += 15 * 60 * 1000;
  visibility = "visible";
  await worker.dispatchMessage(reminder);
  assert.equal(worker.notifications.length, 1);
  visibility = "hidden";
  await worker.dispatchMessage(reminder, "https://example.test/other/");
  assert.equal(worker.notifications.length, 1);
  await worker.dispatchMessage(reminder);
  assert.equal(worker.notifications.length, 2);

  const feedPath = `${scopePath}data/top-games.json`;
  await worker.fetchRequest(feedPath);
  worker.setTopGamesBody(JSON.stringify({ ...firstFeed, generatedAt: "2026-01-02T00:00:00.000Z" }));
  await worker.fetchRequest(feedPath);
  assert.equal(worker.notifications.length, 2, "timestamp-only refresh must be silent");
  worker.setTopGamesBody(JSON.stringify(secondFeed));
  await worker.fetchRequest(feedPath);
  assert.equal(worker.notifications[2].tag, "pickagame-trend");
  await worker.dispatchMessage({ type: "UPDATE_NOTIFICATION_PREFS", payload: { ...prefs, enabled: false } });
  now += 15 * 60 * 1000;
  await worker.dispatchMessage(reminder);
  assert.equal(worker.notifications.length, 3);

  const denied = createWorker({ notificationPermission: "denied", now: () => now });
  await denied.dispatchMessage({ type: "UPDATE_NOTIFICATION_PREFS", payload: prefs });
  await denied.dispatchMessage(reminder);
  assert.deepEqual(denied.notifications, []);
});


test("concurrent responses cannot replace newer cached data with an older feed", async () => {
  const worker = createWorker();
  const path = `${scopePath}data/top-games.json`;
  const third = structuredClone(secondFeed);
  third.generatedAt = "2026-01-03T00:00:00.000Z";
  third.sources.steamcharts.games[0].name = "Newest title";
  let resolveOld!: (response: Response) => void;
  const delayed = new Promise<Response>((resolve) => { resolveOld = resolve; });
  let requests = 0;
  worker.setFeedFetchOrder(async () => ++requests === 1 ? delayed : new Response(JSON.stringify(third)));
  const older = worker.fetchRequest(path);
  const newer = worker.fetchRequest(path);
  assert.deepEqual(await (await newer)?.json(), third);
  resolveOld(new Response(JSON.stringify(secondFeed)));
  assert.deepEqual(await (await older)?.json(), third);
  assert.deepEqual(await worker.stores.get(`${namespace}data-v2`)?.get(`https://example.test${path}`)?.json(), third);
});

test("feed cache rejects invalid artwork, empty taxonomy entries and malformed strict metadata", async () => {
  const worker = createWorker();
  const path = `${scopePath}data/top-games.json`;
  await worker.fetchRequest(path);
  for (const bad of [{ artworkUrl: "https://" }, { genres: [""] }, { price: { amount: 10, currency: "USD", unexpected: true } }]) {
    const invalid = structuredClone(secondFeed);
    Object.assign(invalid.sources.steamcharts.games[0], bad);
    worker.setTopGamesBody(JSON.stringify(invalid));
    assert.deepEqual(await (await worker.fetchRequest(path))?.json(), firstFeed);
  }
});

test("a new publication preserves better observations while refreshing healthy peers, including offline", async () => {
  const worker = createWorker();
  const path = `${scopePath}data/top-games.json`;
  await worker.fetchRequest(path);
  const mixed = structuredClone(secondFeed);
  mixed.sources.steamcharts.fetchedAt = "2025-12-20T00:00:00Z";
  mixed.sources.itchio.games = [];
  mixed.sources.steamdb.games[0].name = "New peer";
  worker.setTopGamesBody(JSON.stringify(mixed));
  const result = await (await worker.fetchRequest(path))!.json();
  assert.equal(result.sources.steamdb.games[0].name, "New peer");
  for (const id of ["steamcharts", "itchio"]) {
    assert.deepEqual(result.sources[id], { ...firstFeed.sources[id], status: "cached" });
  }
  worker.setFeedFetchOrder(async () => { throw Error("offline"); });
  assert.deepEqual(await (await worker.fetchRequest(path))!.json(), result);
  worker.setFeedFetchOrder(async () => new Response(JSON.stringify(secondFeed)));
  assert.deepEqual(await (await worker.fetchRequest(path))!.json(), secondFeed);
});
