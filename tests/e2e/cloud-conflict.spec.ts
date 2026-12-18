import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

const gist = "https://api.github.com/gists/synthetic-gist-id";
const token = "synthetic-session-token";
const localKey = "pickagame.manual-games.v1";
const referenceKey = "pickagame.cloud-sync.reference.v1";

async function seed(page: Page) {
  await page.addInitScript(({ localKey, referenceKey }) => {
    if (localStorage.getItem("synthetic-cloud-test-initialized")) return;
    localStorage.setItem("synthetic-cloud-test-initialized", "true");
    localStorage.setItem("pickagame.onboarding.v1", "true");
    localStorage.setItem(localKey, JSON.stringify(["Local Draft"]));
    localStorage.setItem(referenceKey, JSON.stringify("gist:synthetic-gist-id:revision:r0"));
    localStorage.setItem("pickagame.cloud-sync.v1", JSON.stringify({ provider: "githubGist", gistId: "synthetic-gist-id" }));
  }, { localKey, referenceKey });
  await page.goto("/");
}

async function openSync(page: Page) {
  await page.getByRole("tab", { name: "Settings" }).click();
  const backup = page.getByRole("tab", { name: "Backup & sync" });
  await backup.click();
  await expect(page.getByLabel("GitHub token with gist scope")).toBeEmpty();
  await page.getByLabel("GitHub token with gist scope").fill(token);
}

function payload(content: string, revisions: string[]) {
  return { files: { "whatshouldiplay-sync.json": { content } }, history: revisions.map((version) => ({ version })) };
}

const localGames = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "[]"), localKey);
const localReference = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '""'), referenceKey);

test("a racing Gist update exposes the overwritten revision and merge, cancel, restore preserve local data", async ({ page }) => {
  const original = JSON.stringify({ version: 2, manualGames: ["Prior Remote"] });
  const competing = JSON.stringify({ version: 2, manualGames: ["Competing Device"] });
  let remoteContent = original;
  let revisions = ["r0"];
  let patches = 0;
  let historicalReads = 0;
  await page.route(`${gist}**`, async (route) => {
    const method = route.request().method();
    if (route.request().url().endsWith("/rOther")) {
      historicalReads++;
      await route.fulfill({ json: payload(competing, ["rOther", "r0"]) });
      return;
    }
    if (method === "PATCH") {
      patches++;
      // Simulate a second device writing after preflight: Gist ignores If-Match.
      const sent = route.request().postDataJSON();
      expect(Object.keys(sent.files)).toEqual(["whatshouldiplay-sync.json"]);
      expect(JSON.stringify(sent)).not.toContain(token);
      remoteContent = sent.files["whatshouldiplay-sync.json"].content;
      revisions = ["rMine", "rOther", "r0"];
    } else expect(method).toBe("GET");
    await route.fulfill({ json: payload(remoteContent, revisions), headers: { etag: `"${revisions[0]}"`, "access-control-expose-headers": "etag" } });
  });
  await seed(page);
  await openSync(page);
  await page.getByRole("button", { name: "Push Sync" }).click();
  await expect(page.getByRole("heading", { name: "Review upload" })).toBeVisible();
  await page.getByText("Show exact snapshot JSON").click();
  const preview = page.locator(".cloud-sync-review pre");
  await expect(preview).toContainText("Local Draft");
  await expect(preview).not.toContainText(token);
  expect(patches).toBe(0);
  await page.getByRole("button", { name: "Upload reviewed snapshot" }).click();
  await expect(page.locator(".cloud-sync-conflict")).toContainText("Remote changes need review");
  expect(patches).toBe(1);
  expect(historicalReads).toBe(1);
  await page.getByText("Show supported remote JSON").click();
  await expect(page.locator(".cloud-sync-conflict pre")).toContainText("Competing Device");
  await expect.poll(() => localGames(page)).toEqual(["Local Draft"]);
  await expect.poll(() => localReference(page)).toBe("review:synthetic-gist-id:rMine:rOther");
  await page.getByRole("button", { name: "Cancel / keep local" }).click();
  await expect(page.locator(".cloud-sync-conflict")).toHaveCount(0);
  await page.reload();
  await openSync(page);
  await page.getByRole("button", { name: "Pull Sync" }).click();
  await expect(page.locator(".cloud-sync-conflict")).toBeVisible();
  expect(historicalReads).toBe(2);
  await page.getByRole("button", { name: "Merge remote" }).click();
  await expect.poll(() => localGames(page)).toEqual(["Local Draft", "Competing Device"]);
  await expect.poll(() => localReference(page)).toBe("gist:synthetic-gist-id:revision:rMine");
  await page.getByRole("button", { name: "Restore", exact: true }).first().click();
  await expect.poll(() => localGames(page)).toEqual(["Local Draft"]);
  expect(patches).toBe(1);
});

test("permission failure and offline download preserve the library and never send an upload", async ({ page }) => {
  let offline = false;
  let requests = 0;
  await page.route(`${gist}**`, async (route) => {
    requests++;
    expect(route.request().method()).toBe("GET");
    if (offline) await route.abort("internetdisconnected");
    else await route.fulfill({ status: 403, body: "synthetic-private-provider-response" });
  });
  await seed(page);
  await openSync(page);
  await page.getByRole("button", { name: "Pull Sync" }).click();
  await expect(page.locator(".status").filter({ hasText: "403" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("synthetic-private-provider-response");
  offline = true;
  await page.getByRole("button", { name: "Pull Sync" }).click();
  await expect(page.locator(".status").filter({ hasText: "GitHub could not be reached" })).toBeVisible();
  await expect.poll(() => localGames(page)).toEqual(["Local Draft"]);
  expect(requests).toBe(2);
});

test("an upload followed by a connection loss blocks another upload until review", async ({ page }) => {
  let content = JSON.stringify({ version: 2, manualGames: ["Prior Remote"] });
  let revisions = ["r0"];
  let networkLost = false;
  let patches = 0;
  await page.route(`${gist}**`, async (route) => {
    if (route.request().method() === "PATCH") {
      patches++;
      content = route.request().postDataJSON().files["whatshouldiplay-sync.json"].content;
      revisions = ["rMine", "r0"];
      networkLost = true;
    } else if (networkLost) {
      await route.abort("internetdisconnected");
      return;
    }
    await route.fulfill({ json: payload(content, revisions) });
  });
  await seed(page);
  await openSync(page);
  await page.getByRole("button", { name: "Push Sync" }).click();
  await page.getByRole("button", { name: "Upload reviewed snapshot" }).click();
  await expect(page.locator(".status").filter({ hasText: "final revision could not be verified" })).toBeVisible();
  await expect.poll(() => localReference(page)).toBe("review:synthetic-gist-id:unverified:r0");
  networkLost = false;
  await page.reload();
  await openSync(page);
  await page.getByRole("button", { name: "Push Sync" }).click();
  await page.getByRole("button", { name: "Upload reviewed snapshot" }).click();
  await expect(page.locator(".cloud-sync-conflict")).toBeVisible();
  await expect.poll(() => localGames(page)).toEqual(["Local Draft"]);
  expect(patches).toBe(1);
});
