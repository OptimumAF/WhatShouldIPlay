import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

const STEAM_CANARY = "synthetic-steam-key-never-export";
const GIST_CANARY = "synthetic-gist-token-never-export";

test("Cloud Sync explains secret Gists and disconnect keeps the local library", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("pickagame.onboarding.v1", JSON.stringify(true));
    localStorage.setItem("pickagame.manual-games.v1", JSON.stringify(["Local Only Game"]));
  });
  await page.goto("/");
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "Backup & sync" }).click();
  await expect(page.getByText(/Secret Gists are unlisted/)).toBeVisible();
  await expect(page.getByText(/Anyone with the URL can read them/)).toBeVisible();
  await expect(page.getByText(/Uploads settings, profiles, manual and imported games/)).toBeVisible();

  await page.getByLabel("GitHub token with gist scope").fill(GIST_CANARY);
  await page.getByLabel("Sync Gist ID").fill("synthetic-gist-id");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Disconnect" }).click();
  await expect(page.getByLabel("GitHub token with gist scope")).toBeEmpty();
  await expect(page.getByLabel("Sync Gist ID")).toBeEmpty();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("pickagame.cloud-sync.v1"))).not.toContain(
    "synthetic-gist-id",
  );
  await expect.poll(() => page.evaluate(() => localStorage.getItem("pickagame.manual-games.v1"))).toContain(
    "Local Only Game",
  );
});

test("a rejected Steam file never displays provider text or a credential", async ({ page }) => {
  const canary = "synthetic-secret-in-provider-response";
  await page.addInitScript(() => localStorage.setItem("pickagame.onboarding.v1", "true"));
  const steamRequests: string[] = [];
  await page.route("https://api.steampowered.com/**", async route => {
    steamRequests.push(route.request().url());
    await route.abort();
  });
  await page.goto("/");
  await page.getByRole("tab", { name: "Settings" }).click();
  await expect(page.getByLabel("Steam Web API Key")).toHaveCount(0);
  await page.getByLabel("Choose Steam library file").setInputFiles({
    name: "error.json", mimeType: "application/json", buffer: Buffer.from("rejected " + canary),
  });
  await expect(page.getByText(/file is malformed/)).toBeVisible();
  await expect(page.locator("body")).not.toContainText(canary);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(canary);
  expect(steamRequests).toEqual([]);
});

test("legacy browser storage drops retained credentials but keeps imported games and IDs", async ({ page }) => {
  await page.addInitScript(({ steamCanary, gistCanary }) => {
    localStorage.setItem("pickagame.onboarding.v1", JSON.stringify(true));
    localStorage.setItem(
      "pickagame.steam-import.v1",
      JSON.stringify({
        steamApiKey: steamCanary,
        steamId: "synthetic-steam-id",
        steamImportGames: [{ name: "Synthetic Owned Game", appId: 42 }],
      }),
    );
    localStorage.setItem(
      "pickagame.cloud-sync.v1",
      JSON.stringify({ provider: "githubGist", gistId: "synthetic-gist-id", gistToken: gistCanary }),
    );
  }, { steamCanary: STEAM_CANARY, gistCanary: GIST_CANARY });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "WhatShouldIPlay" })).toBeVisible();

  const storedSteam = () => page.evaluate(() => localStorage.getItem("pickagame.steam-import.v1"));
  const storedGist = () => page.evaluate(() => localStorage.getItem("pickagame.cloud-sync.v1"));
  await expect.poll(storedSteam).toContain("Synthetic Owned Game");
  await expect.poll(storedSteam).not.toContain(STEAM_CANARY);
  await expect.poll(storedGist).toContain("synthetic-gist-id");
  await expect.poll(storedGist).not.toContain(GIST_CANARY);

  await page.getByRole("tab", { name: "Settings" }).click();
  await expect(page.getByLabel("Steam Web API Key")).toHaveCount(0);
  await page.getByRole("tab", { name: "Backup & sync" }).click();
  await expect(page.getByText(/Updating the Gist file does not erase its revision history/)).toBeVisible();
  await expect(page.getByLabel("GitHub token with gist scope")).toBeEmpty();
  await expect(page.getByLabel("Sync Gist ID")).toHaveValue("synthetic-gist-id");
});

test("pulling a legacy Gist never restores or re-uploads a legacy Steam key", async ({ page }) => {
  const remoteKey = "synthetic-legacy-remote-key";
  const methods: string[] = [];
  let revision = "legacy-revision";
  let content = JSON.stringify({
    version: 1,
    manualGames: ["Legacy Game"],
    steamImport: {
      steamApiKey: remoteKey,
      steamId: "legacy-steam-id",
      steamImportGames: [{ name: "Legacy Owned Game", appId: 77 }],
    },
  });
  await page.addInitScript(() => {
    localStorage.setItem("pickagame.onboarding.v1", JSON.stringify(true));
  });
  await page.route("https://api.github.com/gists/synthetic-gist-id", async (route) => {
    const method = route.request().method();
    methods.push(method);
    if (method === "PATCH") {
      content = route.request().postDataJSON().files["whatshouldiplay-sync.json"].content;
      revision = "new-revision";
    }
    if (method === "GET" || method === "PATCH") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { etag: `"${revision}"`, "access-control-expose-headers": "etag" },
        body: JSON.stringify({
          files: {
            "whatshouldiplay-sync.json": {
              content,
            },
          },
          history: (revision === "legacy-revision" ? [revision] : [revision, "legacy-revision"]).map((version) => ({ version })),
        }),
      });
    } else {
      await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    }
  });
  await page.goto("/");
  await page.getByRole("tab", { name: "Settings" }).click();
  await expect(page.getByLabel("Steam Web API Key")).toHaveCount(0);
  await page.getByRole("tab", { name: "Backup & sync" }).click();
  await page.getByLabel("GitHub token with gist scope").fill("synthetic-auth-only");
  await page.getByLabel("Sync Gist ID").fill("synthetic-gist-id");
  await page.getByRole("button", { name: "Pull Sync" }).click();
  await page.getByRole("button", { name: "Replace included sections" }).click();

  await expect.poll(() => page.evaluate(() => localStorage.getItem("pickagame.manual-games.v1"))).toContain("Legacy Game");
  await page.getByRole("tab", { name: "Sources" }).click();
  await expect(page.getByLabel("Steam Web API Key")).toHaveCount(0);
  await page.getByRole("tab", { name: "Backup & sync" }).click();
  const requestPromise = page.waitForRequest(
    (request) => request.url() === "https://api.github.com/gists/synthetic-gist-id" && request.method() === "PATCH",
  );
  await page.getByRole("button", { name: "Push Sync" }).click();
  await page.getByRole("button", { name: "Upload reviewed snapshot" }).click();
  const request = await requestPromise;
  const body = JSON.stringify(request.postDataJSON());
  expect(body).not.toContain(remoteKey);
  expect(body).not.toContain("steamApiKey");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(remoteKey);
  await expect.poll(() => methods).toEqual(["GET", "GET", "GET", "PATCH", "GET"]);
});

test("legacy restore points are scrubbed and Gist upload contains only portable data", async ({ page }) => {
  await page.addInitScript((canary) => {
    localStorage.setItem("pickagame.onboarding.v1", JSON.stringify(true));
    localStorage.setItem("pickagame.manual-games.v1", JSON.stringify(["Synthetic Game"]));
    localStorage.setItem(
      "pickagame.steam-import.v1",
      JSON.stringify({ steamApiKey: canary, steamId: "synthetic-steam-id", steamImportGames: [] }),
    );
    localStorage.setItem(
      "pickagame.cloud-sync.restore-points.v1",
      JSON.stringify([
        {
          id: "legacy-point",
          createdAt: "2026-09-28T00:00:00.000Z",
          reason: "synthetic test",
          snapshot: {
            version: 1,
            manualGames: ["Synthetic Game"],
            steamImport: { steamApiKey: canary, steamId: "synthetic-steam-id", steamImportGames: [] },
          },
        },
      ]),
    );
  }, STEAM_CANARY);

  let createdFile = "";
  await page.route("https://api.github.com/gists", async (route) => {
    createdFile = route.request().postDataJSON().files["whatshouldiplay-sync.json"].content;
    await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ id: "synthetic-gist-id" }) });
  });
  await page.route("https://api.github.com/gists/synthetic-gist-id", async (route) => {
    await route.fulfill({ json: { files: { "whatshouldiplay-sync.json": { content: createdFile } }, history: [{ version: "created-revision" }] } });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "WhatShouldIPlay" })).toBeVisible();

  const storedPoints = () => page.evaluate(() => localStorage.getItem("pickagame.cloud-sync.restore-points.v1"));
  await expect.poll(storedPoints).toContain("Synthetic Game");
  await expect.poll(storedPoints).not.toContain(STEAM_CANARY);
  const restored = await page.evaluate(() => JSON.parse(localStorage.getItem("pickagame.cloud-sync.restore-points.v1") ?? "[]"));
  expect(restored[0].snapshot.manualGames).toEqual(["Synthetic Game"]);

  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "Backup & sync" }).click();
  await page.getByLabel("GitHub token with gist scope").fill("synthetic-auth-only");
  const requestPromise = page.waitForRequest(
    (request) => request.url() === "https://api.github.com/gists" && request.method() === "POST",
  );
  await page.getByRole("button", { name: "Create Gist + Push" }).click();
  await page.getByRole("button", { name: "Upload reviewed snapshot" }).click();
  const request = await requestPromise;
  const body = request.postDataJSON();
  expect(JSON.stringify(body)).not.toContain(STEAM_CANARY);
  const snapshot = JSON.parse(body.files["whatshouldiplay-sync.json"].content);
  expect(snapshot.manualGames).toEqual(["Synthetic Game"]);
  expect(snapshot.steamImport.steamId).toBe("synthetic-steam-id");
});
