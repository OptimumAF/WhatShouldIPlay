import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import test from "node:test";
import { run } from "../../scripts/fetch-top-games.mjs";
import { parseSteamDbSnapshot } from "../../scripts/lib/steamDbSnapshot.mjs";
import { createFeedRequest } from "../../scripts/lib/feedRequest.mjs";
import {
  createVersionedPayload,
  mapSteamAppMetadata,
  parseItchioTopRated,
  sanitizeCachedSource,
} from "../../scripts/lib/feedMetadata.mjs";
import { topGamesPayloadSchema } from "../../src/contracts/topGamesContract";

const fixture = (name: string): any => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8"));
const steam = fixture("producer-steam-apps.json");
const itchHtml = readFileSync(new URL("../fixtures/producer-itchio.html", import.meta.url), "utf8");
const observedAt = "2026-01-02T03:00:00.000Z";

test("Steam metadata preserves USD and EUR without inventing absent or unsupported prices", () => {
  const usd = mapSteamAppMetadata(steam.usdPaid, observedAt);
  const eur = mapSteamAppMetadata(steam.eurPaid, observedAt);
  const free = mapSteamAppMetadata(steam.free, observedAt);
  const missing = mapSteamAppMetadata(steam.missingPrice, observedAt);
  const unsupported = mapSteamAppMetadata(steam.unsupportedCurrency, observedAt);
  assert.deepEqual(usd.price, { amount: 12.99, currency: "USD" });
  assert.deepEqual(eur.price, { amount: 9.5, currency: "EUR" });
  assert.equal(usd.isFree, false);
  assert.equal(free.isFree, true);
  assert.equal(free.price, undefined);
  assert.equal(missing.isFree, undefined);
  assert.equal(missing.price, undefined);
  assert.equal(unsupported.price, undefined);
  assert.equal(unsupported.isFree, undefined);
  assert.equal(mapSteamAppMetadata({ ...steam.usdPaid, price_overview: {
    ...steam.usdPaid.price_overview, final_formatted: "$13.99",
  } }, observedAt).price, undefined);
  assert.deepEqual(usd.lengthEstimate, { value: "long", method: "genreHeuristic", confidence: "low" });
  assert.equal(eur.lengthEstimate, undefined);
  assert.equal(missing.lengthEstimate, undefined);
  assert.equal(usd.metadataObservedAt, observedAt);
  assert.deepEqual(usd.platforms, ["windows", "linux"]);
  assert.deepEqual(usd.genres, ["rpg"]);
  assert.deepEqual(usd.playModes, ["single-player"]);
});

test("provider genres, play modes, features, and content classification remain distinct", () => {
  const rich = mapSteamAppMetadata({
    type: "game",
    genres: [{ description: "Action" }, { description: "Shooter" }, { description: "Free to Play" }],
    categories: [{ description: "Single-player" }, { description: "Online Co-op" }, { description: "Full controller support" },
      { description: "Adjustable Text Size" }, { description: "#category_99" }],
    header_image: "https://cdn.cloudflare.steamstatic.com/steam/apps/123/header.jpg",
  }, observedAt);
  assert.deepEqual(rich.genres, ["action", "shooter"]);
  assert.deepEqual(rich.playModes, ["single-player", "online-coop"]);
  assert.deepEqual(rich.features, ["controller-full", "accessibility-adjustable-text"]);
  assert.equal(rich.contentType, "game");
  assert.equal(rich.artworkUrl, "https://cdn.cloudflare.steamstatic.com/steam/apps/123/header.jpg");
  assert.ok(!rich.tags.includes("#category_99"));
  const software = mapSteamAppMetadata({
    type: "tool", genres: [{ description: "Simulation" }],
    header_image: "https://steamstatic.com.attacker.invalid/image.jpg",
  }, observedAt);
  assert.equal(software.contentType, "software");
  assert.equal(software.artworkUrl, undefined);
  assert.equal(software.lengthEstimate, undefined);
  assert.equal(mapSteamAppMetadata({ type: "unrecognized" }, observedAt).contentType, "unknown");
});

test("itch.io fragments preserve decoded game names and ignore incomplete and inert listings", () => {
  const row = '<div class="game_cell"><div class="game_title"><a class="title" href="https://sample.itch.io/forest">Hill &amp; <b>Forest</b></a></div></div>';
  const html = '<div class="game_cell"></div><template>' + row.replace("Hill", "Hidden") + '</template>' + row;
  const games = parseItchioTopRated(html, observedAt);
  assert.equal(games.length, 1);
  assert.equal(games[0].name, "Hill & Forest");
  assert.equal(games[0].url, "https://sample.itch.io/forest");
  assert.equal(games[0].price, undefined);
});

test("itch.io listing distinguishes observed minimum, free, donation, and missing price", () => {
  const games = parseItchioTopRated(itchHtml, observedAt);
  assert.equal(games.length, 5);
  assert.deepEqual(games[0].price, { amount: 4, currency: "USD" });
  assert.deepEqual(games[0].genres, ["rpg"]);
  assert.equal(games[0].contentType, "game");
  assert.equal(games[0].artworkUrl, "https://img.itch.zone/synthetic-cover.png");
  assert.deepEqual(games[0].lengthEstimate, { value: "long", method: "genreHeuristic", confidence: "low" });
  assert.deepEqual(games[1].price, { amount: 9.5, currency: "EUR" });
  assert.equal(games[1].artworkUrl, undefined);
  for (const index of [2, 3]) {
    assert.equal(games[index].price, undefined);
    assert.equal(games[index].isFree, undefined);
    assert.equal(games[index].lengthEstimate, undefined);
  }
  assert.equal(games[4].isFree, true);
  assert.equal(games[4].price, undefined);
  assert.equal(games[0].metadataObservedAt, observedAt);
});

test("version-1 producer fixture matches offline parser output and shared contract", () => {
  const sourceAt = "2026-01-02T04:00:00.000Z";
  const payload = createVersionedPayload(sourceAt, {
    steamcharts: {
      id: "steamcharts", label: "Synthetic SteamCharts", fetchedAt: "2026-01-02T01:00:00.000Z",
      games: [{ name: "USD Paid", source: "steamcharts", appId: 10101, providerId: "10101", url: "https://steamcharts.com/app/10101", ...mapSteamAppMetadata(steam.usdPaid, observedAt) }],
    },
    steamdb: {
      id: "steamdb", label: "Synthetic SteamDB", fetchedAt: "2026-01-02T02:00:00.000Z",
      games: [{ name: "EUR Paid", source: "steamdb", appId: 20202, providerId: "20202", url: "https://steamdb.info/app/20202/", ...mapSteamAppMetadata(steam.eurPaid, observedAt) }],
    },
    twitchmetrics: { id: "twitchmetrics", label: "Synthetic TwitchMetrics", fetchedAt: sourceAt, games: [] },
    itchio: { id: "itchio", label: "Synthetic itch.io", fetchedAt: observedAt, games: parseItchioTopRated(itchHtml, observedAt) },
  });
  const parsed = topGamesPayloadSchema.parse(payload);
  assert.equal(parsed.schemaVersion, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), fixture("top-games-producer-v1.json"));
});

test("cached legacy source loses unsupported price and duration certainty without changing source time", () => {
  const source = {
    id: "itchio", label: "itch.io", fetchedAt: "2025-01-01T00:00:00.000Z",
    games: [{ name: "Unverified", source: "itchio", priceUsd: 0, isFree: true, estimatedLength: "medium", url: "https://example.invalid" }],
  };
  const sanitized = sanitizeCachedSource(source, undefined);
  assert.equal(sanitized.fetchedAt, source.fetchedAt);
  assert.deepEqual(sanitized.games[0], { name: "Unverified", source: "itchio", url: "https://example.invalid" });
  assert.deepEqual(sanitizeCachedSource(source, 1), source);
});

function syntheticChart(observedAt: string) {
  return {
    source: "steamdb", observedAt,
    games: Array.from({ length: 10 }, (_, i) => ({ appId: 20202 + i, name: "Synthetic " + i, players: 100 - i })),
  };
}

test("SteamDB import rejects stale, malformed or ambiguous charts without quoting the input", () => {
  const chart = syntheticChart(observedAt);
  const now = Date.parse(observedAt) + 1_000;
  const first = chart.games[0];
  for (const row of [
    { appId: 20203 }, { appId: 1.5 }, { appId: 2 ** 32 }, { players: -1 }, { players: 1 },
    { name: " " }, { name: "test\nrow" }, { url: "https://example.org" }, { price: { amount: 1 } },
  ]) {
    const games = [{ ...first, ...row }, ...chart.games.slice(1)];
    assert.throws(() => parseSteamDbSnapshot(JSON.stringify({ ...chart, games }), null, now), /SteamDB/);
  }
  for (const input of [
    "private-canary", " ".repeat(50_000), JSON.stringify({ ...chart, source: "steamcharts" }),
    JSON.stringify({ ...chart, games: chart.games.slice(1) }),
    JSON.stringify({ ...chart, games: Array(31).fill(first) }),
    JSON.stringify({ ...chart, observedAt: new Date(now + 1).toISOString() }),
    JSON.stringify({ ...chart, observedAt: new Date(now - 86_400_000).toISOString() }),
  ]) {
    assert.throws(() => parseSteamDbSnapshot(input, null, now), (e: Error) =>
      /SteamDB/.test(e.message) && !e.message.includes("private-canary"));
  }
});

test("producer writes a version-1 feed from offline provider responses", async () => {
  const originalFetch = globalThis.fetch;
  const requests: string[] = [];
  const steamChartsHtml = `<table id="top-games"><tbody><tr><td>1.</td><td class="game-name"><a href="/app/10101">USD Paid</a></td><td class="num">1,234</td></tr></tbody></table>`;
  const steamApi = "https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/";
  const twitchHtml = `<li class="list-group-item"><h5>Twitch Only</h5><samp>200</samp><a href="/g/twitch-only"></a></li>`;
  const responses = new Map([
    ["https://steamcharts.com/top", steamChartsHtml],
    [steamApi, JSON.stringify({response:{ranks:[{appid:20202, rank:1, peak_in_game:567}]}})],
    ["https://www.twitchmetrics.net/games/popularity", twitchHtml],
    ["https://itch.io/games/top-rated", itchHtml],
  ]);
  globalThis.fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    if (url.startsWith("https://store.steampowered.com/api/appdetails?")) {
      const query = new URL(url).searchParams;
      const appId = query.get("appids");
      if (query.get("filters") === "basic" && appId === "20202") {
        return Response.json({20202:{success:true, data:{name:"EUR Paid"}}});
      }
      // An unspecified storefront can return a currency outside our contract.
      const data = query.get("cc") !== "us" || query.get("l") !== "english"
        ? steam.unsupportedCurrency
        : appId === "10101" ? steam.usdPaid : appId === "20202" ? steam.eurPaid : undefined;
      if (!data) throw new Error(`Unexpected App ID: ${appId}`);
      return new Response(JSON.stringify({ [appId]: { success: true, data } }), { status: 200 });
    }
    const body = responses.get(url);
    if (body === undefined) throw new Error(`Unexpected provider URL: ${url}`);
    return new Response(body, { status: 200 });
  };
  const directory = await mkdtemp(join(tmpdir(), "wsp-feed-"));
  const destinationPath = join(directory, "top-games.json");
  const options = { destinationPath, log: () => {}, sleep: async () => {}, minimumFreshGames: 1 };
  try {
    await run(options);
    const emitted = topGamesPayloadSchema.parse(JSON.parse(await readFile(destinationPath, "utf8")));
    assert.equal(emitted.schemaVersion, 1);
    assert.ok(requests.includes(steamApi));
    assert.ok(!requests.some(url => new URL(url).hostname === "steamdb.info"));
    assert.match(emitted.sources.steamdb.note!, /Steam charts API fallback/);
    assert.equal(emitted.sources.steamdb.games[0].url, "https://store.steampowered.com/app/20202/");
    assert.equal(emitted.sources.steamcharts.games[0].providerId, "10101");
    assert.deepEqual(emitted.sources.steamcharts.games[0].price, { amount: 12.99, currency: "USD" });
    assert.equal(emitted.sources.steamdb.games[0].providerId, "20202");
    assert.deepEqual(emitted.sources.steamdb.games[0].price, { amount: 9.5, currency: "EUR" });
    assert.equal(emitted.sources.steamcharts.games[0].priceUsd, undefined);
    assert.equal(emitted.sources.itchio.games[2].isFree, undefined);
    assert.equal(emitted.sources.itchio.games[3].price, undefined);
    assert.equal(emitted.sources.itchio.games[0].lengthEstimate?.confidence, "low");
    assert.equal(emitted.sources.itchio.games[1].lengthEstimate, undefined);
    assert.equal(emitted.sources.itchio.games[0].metadataObservedAt, emitted.sources.itchio.fetchedAt);
    assert.ok(Date.parse(emitted.sources.steamcharts.fetchedAt) <= Date.parse(emitted.sources.steamcharts.games[0].metadataObservedAt!));
    assert.ok(requests.length >= 6);
    assert.equal(emitted.sources.steamcharts.status, "fresh");
    assert.ok(Date.parse(emitted.sources.steamcharts.attemptedAt!) <= Date.parse(emitted.sources.steamcharts.fetchedAt));

    // A supplied chart takes precedence over Valve's different ranking, but
    // never over Steam Store metadata. No raw input or credentials are needed.
    const chart = syntheticChart(new Date(Date.now() - 60_000).toISOString());
    const chartPath = join(directory, "snapshot-output.json");
    requests.length = 0;
    const imported = await run({ ...options, destinationPath: chartPath, steamDbSnapshot: JSON.stringify(chart) });
    const source = imported.sources.steamdb;
    assert.equal(source.status, "fresh");
    assert.equal(source.fetchedAt, chart.observedAt);
    assert.equal(source.attemptedAt, chart.observedAt);
    assert.equal(source.note, "SteamDB chart snapshot.");
    assert.deepEqual(source.games[0].price, { amount: 9.5, currency: "EUR" });
    assert.equal(source.games[0].score, 100);
    assert.equal(source.games[9].rank, 10);
    assert.equal(source.games[9].providerId, "20211");
    assert.ok(!requests.includes(steamApi));
    assert.ok(!requests.some(url => new URL(url).hostname === "steamdb.info"));
    requests.length = 0;
    const original = await readFile(chartPath);
    for (const steamDbSnapshot of ["{", JSON.stringify(chart)]) {
      await assert.rejects(run({ ...options, destinationPath: chartPath, steamDbSnapshot }), /SteamDB/);
      assert.deepEqual(await readFile(chartPath), original);
    }
    assert.equal(requests.length, 0);

    const listing = globalThis.fetch;
    const waits: number[] = [];
    let calls = 0;
    globalThis.fetch = async (input) => {
      if (String(input) === "https://itch.io/games/top-rated" && ++calls === 1) {
        return new Response("", { status: 429, headers: { "retry-after": "75" } });
      }
      return listing(input);
    };
    const retried = await run({ ...options, sleep: async (ms: number) => { waits.push(ms); } });
    assert.equal(calls, 2);
    assert.ok(waits.includes(75_000));
    assert.equal(retried.sources.itchio.status, "fresh");
    const saved = JSON.parse(await readFile(destinationPath, "utf8")).sources.itchio;
    calls = 0;
    waits.length = 0;
    globalThis.fetch = async input => {
      if (new URL(String(input)).hostname !== "itch.io") return listing(input);
      calls++;
      return new Response("", { status: 429 });
    };
    const throttled = await run({ ...options, sleep: async (ms: number) => { waits.push(ms); } });
    assert.equal(calls, 2);
    assert.ok(waits.includes(60_000));
    assert.equal(throttled.sources.itchio.status, "cached");
    calls = 0;
    globalThis.fetch = async input => {
      if (new URL(String(input)).hostname !== "itch.io") return listing(input);
      calls++;
      return new Response("", { status: 429, headers: { "retry-after": "600" } });
    };
    const limited = await run(options);
    assert.equal(calls, 1);
    assert.equal(limited.sources.itchio.status, "cached");
    assert.match(limited.sources.itchio.note, /429/);
    assert.equal(limited.sources.itchio.fetchedAt, retried.sources.itchio.fetchedAt);
    assert.deepEqual(limited.sources.itchio.games, saved.games);
    await writeFile(destinationPath, JSON.stringify(emitted));

    const firstFile = await readFile(destinationPath, "utf8");
    globalThis.fetch = async () => new Response("Unavailable", { status: 503 });
    await assert.rejects(run(options), /All providers failed/);
    assert.equal(await readFile(destinationPath, "utf8"), firstFile);

    // A successful Twitch response plus malformed Steam/itch.io markup must
    // retain the last good listings and their metadata observation times.
    globalThis.fetch = async (input) => {
      if (String(input) === "https://www.twitchmetrics.net/games/popularity") {
        return new Response(twitchHtml);
      }
      return new Response("<html>Layout changed</html>");
    };
    await run(options);
    const cached = topGamesPayloadSchema.parse(JSON.parse(await readFile(destinationPath, "utf8")));
    assert.equal(cached.sources.steamcharts.fetchedAt, emitted.sources.steamcharts.fetchedAt);
    assert.equal(cached.sources.steamcharts.status, "cached");
    assert.equal(cached.sources.twitchmetrics.status, "fresh");
    assert.deepEqual(cached.sources.steamcharts.games, emitted.sources.steamcharts.games);
    assert.deepEqual(cached.sources.steamcharts.games[0].price, { amount: 12.99, currency: "USD" });
    assert.equal(cached.sources.itchio.fetchedAt, emitted.sources.itchio.fetchedAt);
    assert.equal(cached.sources.itchio.status, "cached");

    const legacy = JSON.parse(JSON.stringify(cached));
    delete legacy.schemaVersion;
    legacy.sources.itchio.games[2].priceUsd = 0;
    legacy.sources.itchio.games[2].isFree = true;
    legacy.sources.itchio.games[2].estimatedLength = "medium";
    await writeFile(destinationPath, JSON.stringify(legacy), "utf8");
    await run(options);
    const recovered = topGamesPayloadSchema.parse(JSON.parse(await readFile(destinationPath, "utf8")));
    assert.equal(recovered.schemaVersion, 1);
    assert.equal(recovered.sources.itchio.fetchedAt, emitted.sources.itchio.fetchedAt);
    assert.equal(recovered.sources.itchio.games[2].priceUsd, undefined);
    assert.equal(recovered.sources.itchio.games[2].isFree, undefined);
    assert.equal(recovered.sources.itchio.games[2].estimatedLength, undefined);

    // In the absence of an existing valid source, a suspiciously small
    // result fails publication even if another provider succeeds.
    const invalid = JSON.parse(JSON.stringify(recovered));
    invalid.sources.steamcharts.games = [];
    await writeFile(destinationPath, JSON.stringify(invalid), "utf8");
    await assert.rejects(run(options), /No valid last-known-good source for steamcharts/);
    assert.deepEqual(JSON.parse(await readFile(destinationPath, "utf8")), invalid);
  } finally {
    globalThis.fetch = originalFetch;
    assert.ok(resolve(directory).startsWith(`${resolve(tmpdir())}${sep}`));
    await rm(directory, { recursive: true, force: true });
  }
});

test("a regional price outage cannot replace the feed, while churn and missing quotes stay honest", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wsp-prices-"));
  const destinationPath = join(directory, "top-games.json");
  const logs: string[] = [];
  const options = { destinationPath, log: (line: string) => logs.push(line), sleep: async () => {}, minimumFreshGames: 1 };
  const original = globalThis.fetch;
  let charts = [1, 2, 3, 4, 5, 6];
  let offers = new Map<number, unknown>();
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    switch (url.hostname) {
      case "steamcharts.com":
        return new Response('<table id="top-games"><tbody>' + charts.map(id =>
          `<tr><td>1</td><td class="game-name"><a href="/app/${id}">Game ${id}</a></td></tr>`,
        ).join("") + "</tbody></table>");
      case "api.steampowered.com":
        return Response.json({response:{ranks:[{appid:7, rank:1, peak_in_game:123}]}});
      case "www.twitchmetrics.net":
        return new Response('<li class="list-group-item"><h5>Stream</h5><a href="/g/stream"></a></li>');
      case "itch.io":
        return new Response(itchHtml);
      case "store.steampowered.com": {
        const id = Number(url.searchParams.get("appids"));
        if (url.searchParams.get("filters") === "basic" && id === 7) {
          return Response.json({7:{success:true, data:{name:"Other"}}});
        }
        const data = offers.get(id) ?? steam.usdPaid;
        return Response.json({ [id]: { success: true, data } });
      }
      default: throw new Error("Unexpected provider");
    }
  };
  try {
    await run(options);
    const before = await readFile(destinationPath);
    // Valid basic metadata but no usable quotes on one list. A healthy peer
    // and a new priced title must not hide the loss on returning app IDs.
    offers = new Map(charts.map(id => [id, steam.unsupportedCurrency]));
    charts.push(8);
    await assert.rejects(run(options), /steamcharts.*price coverage.*0\/6/i);
    assert.deepEqual(await readFile(destinationPath), before);
    assert.ok(logs.some(line => line.includes("JPY")));

    // One failure per two returning titles is still a systemic loss.
    offers = new Map([1, 2, 3].map(id => [id, steam.missingPrice]));
    await assert.rejects(run(options), /steamcharts.*price coverage.*3\/6/i);
    assert.deepEqual(await readFile(destinationPath), before);

    charts = [1, 2, 3, 8];
    offers = new Map([[1, steam.missingPrice], [2, steam.free]]);
    const updated = await run(options);
    const games = updated.sources.steamcharts.games;
    assert.equal(games[0].price, undefined);
    assert.equal(games[0].isFree, undefined);
    assert.equal(games[1].isFree, true);
    assert.equal(games[1].price, undefined);
    assert.deepEqual(games[2].price, { amount: 12.99, currency: "USD" });
    assert.deepEqual(games[3].price, { amount: 12.99, currency: "USD" });
  } finally {
    globalThis.fetch = original;
    assert.ok(resolve(directory).startsWith(`${resolve(tmpdir())}${sep}`));
    await rm(directory, { recursive: true, force: true });
  }
});

test("bounded request retries transient failures and rejects oversize or rate-limited responses", async () => {
  const originalFetch = globalThis.fetch;
  const waits: number[] = [];
  const request = createFeedRequest({ sleep: async (delay: number) => { waits.push(delay); }, timeoutMs: 20 });
  try {
    let attempts = 0;
    globalThis.fetch = async () => ++attempts === 1
      ? new Response("", { status: 503 })
      : new Response("recovered");
    assert.equal(await request.text("https://example.invalid"), "recovered");
    assert.equal(attempts, 2);
    assert.equal(waits.length, 1);

    attempts = 0;
    globalThis.fetch = async () => {
      attempts++;
      return new Response("", { status: 429, headers: { "retry-after": "120" } });
    };
    await assert.rejects(request.text("https://example.invalid"), /429/);
    assert.equal(attempts, 1);

    globalThis.fetch = async () => new Response(new Uint8Array(4 * 1024 * 1024 + 1));
    await assert.rejects(request.text("https://example.invalid"), /size limit/);

    attempts = 0;
    globalThis.fetch = async (_input, options) => new Promise((_resolve, reject) => {
      attempts++;
      assert.ok(options?.signal);
      options.signal.addEventListener("abort", () => reject(options.signal?.reason), { once: true });
    });
    // The AbortSignal timeout is unref'd by Node; keep a referenced deadline
    // while the mock has no real socket or active read to keep the loop alive.
    const deadline = setTimeout(() => {}, 1000);
    try {
      await assert.rejects(request.text("https://example.invalid"), { name: "TimeoutError" });
      assert.equal(attempts, 2);
    } finally {
      clearTimeout(deadline);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});
