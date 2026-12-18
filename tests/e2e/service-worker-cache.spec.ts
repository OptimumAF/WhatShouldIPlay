import { preview } from "vite";
import { expect, test } from "@playwright/test";

test("activation preserves sibling caches and caches this app's data under its scope", async ({ page }) => {
  await page.route("**/__sw-test-blank", (route) => route.fulfill({
    status: 200,
    contentType: "text/html",
    body: "<!doctype html><title>Cache setup</title>",
  }));
  await page.goto("/__sw-test-blank");
  const ownObsoleteName = await page.evaluate(async () => {
    const scope = new URL("/", location.href).href;
    const obsolete = `pickagame:${encodeURIComponent(scope)}:runtime-v1`;
    await caches.open("other-application-cache");
    await caches.open("pickagame-runtime-v1");
    await caches.open(obsolete);
    return obsolete;
  });

  await page.goto("/");
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  const result = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const dataUrl = new URL("data/top-games.json", registration.scope).href;
    const response = await fetch(dataUrl);
    const namespace = `pickagame:${encodeURIComponent(registration.scope)}:`;
    const dataCache = await caches.open(`${namespace}data-v2`);
    return {
      keys: await caches.keys(),
      responseOk: response.ok,
      cached: Boolean(await dataCache.match(dataUrl)),
    };
  });
  expect(result.keys).toContain("other-application-cache");
  expect(result.keys).toContain("pickagame-runtime-v1");
  expect(result.keys).not.toContain(ownObsoleteName);
  expect(result.responseOk).toBe(true);
  expect(result.cached).toBe(true);
});

test("first service-worker claim and later replacement preserve the active page and draft", async ({ page }) => {
  await page.addInitScript(() => {
    const serviceWorker = navigator.serviceWorker;
    const addListener = serviceWorker.addEventListener.bind(serviceWorker);
    let controller: object | null = null;
    Object.defineProperty(serviceWorker, "controller", { configurable: true, get: () => controller });
    (window as any).__setTestController = (id: number) => { controller = { id }; };
    (window as any).__controllerListenerCount = 0;
    serviceWorker.addEventListener = ((type: string, listener: EventListener) => {
      if (type === "controllerchange") (window as any).__controllerListenerCount += 1;
      addListener(type, listener);
    }) as typeof serviceWorker.addEventListener;
    serviceWorker.register = (() => new Promise(() => undefined)) as typeof serviceWorker.register;
  });
  let appNavigations = 0;
  // A task hash change is a same-document navigation. Count document
  // requests so an automatic reload, even with the same hash, fails the test.
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame() && new URL(request.url()).pathname === "/") {
      appNavigations += 1;
    }
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Skip" }).click();
  await page.getByRole("tab", { name: "Library" }).click();
  const draft = page.locator("#manual-input");
  await draft.fill("Unsaved draft");
  await page.waitForFunction(() => (window as any).__controllerListenerCount > 0);
  await page.evaluate(() => {
    (window as any).__setTestController(1);
    navigator.serviceWorker.dispatchEvent(new Event("controllerchange"));
  });
  await page.waitForTimeout(300);
  expect(appNavigations).toBe(1);

  await page.evaluate(() => {
    (window as any).__setTestController(2);
    navigator.serviceWorker.dispatchEvent(new Event("controllerchange"));
  });
  await expect(page.getByText("New version activated. Reload when you have saved your work.")).toBeVisible();
  await expect(draft).toHaveValue("Unsaved draft");
  expect(appNavigations).toBe(1);
});

test("an online installation can reopen and pick from a saved manual library offline", async ({ page, context, browserName }) => {
  // WebKit's protocol-level offline switch rejects even a navigation already
  // handled by the active worker. Shut the actual origin down for the cold start.
  const isolated = browserName === "webkit"
    ? await preview({ configFile: false, preview: { host: "127.0.0.1", port: 0 } })
    : null;
  try {
    await page.goto(isolated ? isolated.resolvedUrls!.local[0] : "/");
    await page.getByRole("button", { name: "Skip" }).click();
    await page.getByRole("tab", { name: "Settings" }).click();
    await page.locator(".settings-section-switcher").getByRole("tab", { name: "Rules" }).click();
    await page.getByRole("button", { name: /My collection/ }).click();
    await page.getByLabel("Reduced spin animation").check();
    await page.getByRole("tab", { name: "Library" }).click();
    await page.locator("#manual-input").fill("Offline orchard, Offline harbor");
    await page.getByRole("button", { name: "Add Games" }).click();
    await expect(page.getByText("Ready for offline use with saved trends and your library.")).toBeVisible();
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe("activated");
    const origin = new URL(page.url()).origin;
    await page.close();
    if (isolated) {
      await isolated.close();
      await expect(fetch(origin)).rejects.toThrow();
    } else {
      await context.setOffline(true);
    }
    const reopened = await context.newPage();
    reopened.on("pageerror", (error) => console.error("Offline page error", error.message));
    reopened.on("requestfailed", (request) => console.error("Offline request", request.url(), request.failure()?.errorText));
    await reopened.goto(origin + "/");
    if (isolated) {
      await expect(reopened.getByRole("tab", { name: "Tonight" })).toBeVisible();
      expect(await reopened.evaluate(() => navigator.serviceWorker.controller?.state)).toBe("activated");
      await context.setOffline(true);
    }
    await expect(reopened.getByText(/Offline\. Saved games and cached trends remain available/)).toBeVisible();
    await reopened.getByRole("tab", { name: "Tonight" }).click();
    await expect(reopened.locator(".wheel-label span")).toHaveCount(2);
    await reopened.getByRole("button", { name: "Pick my game" }).click();
    await expect(reopened.locator(".winner.winner-rich")).toBeVisible({ timeout: 10_000 });
  } finally {
    if (isolated?.httpServer.listening) await isolated.close();
  }
});
