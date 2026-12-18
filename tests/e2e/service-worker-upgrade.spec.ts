import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";

const mime: Record<string, string> = {
  ".html": "text/html", ".js": "text/javascript", ".json": "application/json",
  ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json", ".png": "image/png",
};

test("production worker rejects a broken upgrade and supports scoped two-tab activation and rollback", async ({ context, page, browserName }, info) => {
  test.skip(browserName !== "chromium", "Production worker lifecycle acceptance is exercised in Chromium.");
  test.setTimeout(120_000);
  const original = resolve("dist");
  const next = info.outputPath("production-build-b");
  const tag = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  execFileSync(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--outDir", next], {
    env: { ...process.env, GITHUB_SHA: tag }, stdio: "pipe",
  });
  let activeBuild = original;
  let failedShell = false;
  let failedFeed = false;
  const path = "/WhatShouldIPlay/";
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const relative = pathname.startsWith(path) ? pathname.slice(path.length) || "index.html" : "";
    if (!relative) { response.writeHead(404); response.end(); return; }
    if (failedShell && relative === "index.html") { response.writeHead(503); response.end("Broken upgrade"); return; }
    if (failedFeed && relative === "data/top-games.json") { response.writeHead(200, { "content-type": "text/html" }); response.end("<html>bad feed</html>"); return; }
    const target = resolve(join(activeBuild, relative));
    if (!target.startsWith(resolve(activeBuild) + sep)) { response.writeHead(404); response.end(); return; }
    try {
      const body = await readFile(target);
      response.writeHead(200, { "content-type": mime[extname(relative)] ?? "application/octet-stream", "cache-control": "no-store" });
      response.end(body);
    } catch { response.writeHead(404); response.end(); }
  });
  await new Promise<void>((done, fail) => server.listen(0, "127.0.0.1", done).once("error", fail));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server unavailable");
  const url = `http://127.0.0.1:${address.port}${path}`;
  await context.route("**/*", (route) => route.request().url().startsWith(url) ? route.continue() : route.abort());
  await context.addInitScript(() => {
    if (localStorage.getItem("pickagame.workspace.v2")) return;
    localStorage.setItem("pickagame.onboarding.v1", "true");
    localStorage.setItem("pickagame.settings.v1", JSON.stringify({
      activePreset: "custom", weightedMode: false, cooldownSpins: 0,
      enabledSources: { manual: true, steamImport: false, steamcharts: false, steamdb: false, twitchmetrics: false, itchio: false },
    }));
    localStorage.setItem("pickagame.manual-games.v1", JSON.stringify(["Upgrade orchard", "Upgrade harbor"]));
  });

  const update = () => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const nextState = new Promise<string>((done) => {
      registration.addEventListener("updatefound", () => {
        const worker = registration.installing!;
        worker.addEventListener("statechange", () => {
          if (worker.state === "installed" || worker.state === "redundant") done(worker.state);
        });
      }, { once: true });
    });
    await registration.update();
    return nextState;
  });
  const activeScript = () => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL);
  const rememberController = () => page.evaluate(() => {
    Object.assign(window, { originalWorker: navigator.serviceWorker.controller });
  });
  const sameController = () => page.evaluate(() => Reflect.get(window, "originalWorker") === navigator.serviceWorker.controller);
  try {
    await page.goto(url);
    await expect(page.getByText("Ready for offline use with saved trends and your library.")).toBeVisible();
    expect(await activeScript()).toBe(url + "sw.js");
    await rememberController();
    await page.evaluate(() => caches.open("other-app-cache"));
    await expect.poll(() => page.evaluate(() => localStorage.getItem("pickagame.workspace.v2"))).toContain("Upgrade orchard");

    const sibling = await context.newPage();
    await sibling.goto(url);
    await sibling.getByRole("tab", { name: "Library" }).click();
    const draft = sibling.locator("#manual-input");
    await draft.fill("Unsaved second-tab draft");

    const originalFeed = await page.evaluate(async () => (await fetch("./data/top-games.json")).json());
    failedFeed = true;
    expect(await page.evaluate(async () => (await fetch("./data/top-games.json")).json())).toEqual(originalFeed);
    failedFeed = false;

    activeBuild = next;
    failedShell = true;
    expect(await update()).toBe("redundant");
    expect(await sameController()).toBe(true);
    expect(await draft.inputValue()).toBe("Unsaved second-tab draft");

    failedShell = false;
    expect(await update()).toBe("installed");
    await expect(page.getByRole("button", { name: "Activate update" })).toBeVisible();
    await sibling.getByRole("button", { name: "Later" }).click();
    await expect(draft).toHaveValue("Unsaved second-tab draft");
    await page.getByRole("button", { name: "Pick my game" }).click();
    await page.getByRole("button", { name: "Activate update" }).click();
    await expect(page.getByText(/New version activated/)).toBeVisible();
    await expect(page.locator(".winner.winner-rich")).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("Escape");
    await expect(draft).toHaveValue("Unsaved second-tab draft");
    // Lazy-loaded settings in an already open tab can still use the old shell.
    await sibling.getByRole("tab", { name: "Settings" }).click();
    await expect(sibling.getByText(/Web build/)).toBeVisible();
    await sibling.getByRole("tab", { name: "Library" }).click();
    await expect(draft).toHaveValue("Unsaved second-tab draft");
    expect(await sameController()).toBe(false);
    expect(await page.evaluate(() => caches.keys())).toContain("other-app-cache");

    await page.reload();
    await page.getByRole("tab", { name: "Settings" }).click();
    await expect(page.getByText(/Web build bbbbbbbb/)).toBeVisible();
    await rememberController();

    activeBuild = original;
    expect(await update()).toBe("installed");
    await page.getByRole("button", { name: "Activate update" }).click();
    await expect(page.getByText(/New version activated/)).toBeVisible();
    expect(await sameController()).toBe(false);
    await expect(draft).toHaveValue("Unsaved second-tab draft");
    await sibling.close();
    await page.close();
    await context.setOffline(true);
    const reopened = await context.newPage();
    await reopened.goto(url);
    await expect(reopened.getByText(/Offline\. Saved games and cached trends remain available/)).toBeVisible();
    await reopened.getByRole("tab", { name: "Settings" }).click();
    await expect(reopened.getByText(/Web build/)).toBeVisible();
    await expect(reopened.getByText(/Web build bbbbbbbb/)).toHaveCount(0);
    await reopened.getByRole("tab", { name: "Tonight" }).click();
    await reopened.getByRole("button", { name: "Instant pick" }).click();
    await expect(reopened.locator("#winner-title")).toContainText(/Upgrade (harbor|orchard)/);
  } finally {
    await context.setOffline(false);
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  }
});
