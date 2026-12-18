import { expect, test } from "@playwright/test";

// The minimal headless shell always reports Notification.permission as
// denied even when the isolated Permissions API returns granted.
test.use({ channel: "chromium" });
test.skip(({ browserName }) => browserName !== "chromium", "Full Chromium permission integration.");
test("Chromium forwards isolated permission revocation to the worker without a reload", async ({context, page}) => {
  await page.addInitScript(() => localStorage.setItem("pickagame.onboarding.v1","true"));
  await page.goto("/");
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  const origin = new URL(page.url()).origin;
  // Only override the test context. Keep the app visible and reminders off.
  await context.grantPermissions(["notifications"], {origin});
  await expect.poll(() => page.evaluate(() => Notification.permission)).toBe("granted");
  await page.getByRole("tab",{name:"Settings"}).click();
  await page.getByRole("tab",{name:"Notifications"}).click();
  const enabled = page.getByRole("checkbox",{name:/^Notifications enabled/});
  await expect(enabled).not.toBeChecked();
  const accepted = () => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const cache = await caches.open(`pickagame:${encodeURIComponent(registration.scope)}:meta-v2`);
    const response = await cache.match(new URL("__meta/notification-prefs",registration.scope).href);
    return response && (await response.json()).enabled;
  });
  await enabled.check();
  await expect.poll(accepted).toBe(true);
  await context.clearPermissions();
  await expect(enabled).not.toBeChecked();
  await expect.poll(accepted).toBe(false);
  await expect(page.getByText(/Permission is unset|permission was denied/)).toBeVisible();
  await expect.poll(() => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).length)).toBe(0);
});

// Playwright emulates focus on every page. Use a separate browser session
// for this journey so the worker sees Chromium's real window visibility.
test("Chromium delivers only an opted-in background reminder", async ({ baseURL }) => {
  test.skip(process.env.WSIP_BACKGROUND_TEST !== "1", "Requires an isolated headed test display.");
  const { default: puppeteer } = await import("puppeteer-core");
  const browser = await puppeteer.launch({ executablePath: process.env.WSIP_TEST_CHROME, headless: false, pipe: true });
  try {
    const context = await browser.createBrowserContext();
    await context.setPermission(baseURL!, { permission: { name: "notifications" }, state: "granted" });
    const page = await context.newPage();
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem("pickagame.onboarding.v1", "true");
      // Advance only the default two-hour reminder. Leave permission, worker,
      // quiet periods, notification delivery and tab visibility intact.
      const interval = window.setInterval.bind(window);
      window.setInterval = ((fn: TimerHandler, delay?: number, ...args: unknown[]) =>
        interval(fn, delay === 120 * 60_000 ? 500 : delay, ...args)) as typeof window.setInterval;
    });
    await page.goto(baseURL!);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.locator("::-p-aria(Settings[role=\"tab\"])").click();
    await page.locator("#settings-alerts").click();
    const boxes = await page.$$("section[aria-labelledby=notification-heading] input[type=checkbox]");
    expect(boxes).toHaveLength(3);
    const [enabled, , reminder] = boxes;
    await enabled.click();
    await page.waitForFunction(element => !(element as HTMLInputElement).disabled, {}, reminder);
    expect(await page.$eval(".cooldown-control input[type=range]", elem => (elem as HTMLInputElement).value)).toBe("120");
    await reminder.click();
    const optedIn = () => page.evaluate(async () => {
      const { scope } = await navigator.serviceWorker.ready;
      const cache = await caches.open(`pickagame:${encodeURIComponent(scope)}:meta-v2`);
      const response = await cache.match(new URL("__meta/notification-prefs", scope).href);
      if (!response) return null;
      const prefs = await response.json();
      return prefs.enabled && prefs.reminders;
    });
    const notices = () => page.evaluate(async () =>
      (await (await navigator.serviceWorker.ready).getNotifications()).map(({ tag, title }) => ({ tag, title })));
    const visibility = () => page.evaluate(() => document.visibilityState);
    await expect.poll(optedIn).toBe(true);
    expect(await visibility()).toBe("visible");
    // Observe multiple scheduled ticks for each negative assertion.
    const expectQuiet = async () => {
      for (let tick = 0; tick < 4; tick++) {
        await new Promise(resolve => setTimeout(resolve, 550));
        expect(await notices()).toEqual([]);
      }
    };
    await expectQuiet();
    const foreground = await context.newPage();
    await foreground.bringToFront();
    await expect.poll(visibility).toBe("hidden");
    await expect.poll(notices).toEqual([{ tag: "pickagame-reminder", title: "Choose your next game" }]);
    await page.evaluate(async () => {
      for (const notice of await (await navigator.serviceWorker.ready).getNotifications()) notice.close();
    });
    await expect.poll(notices).toEqual([]);
    await expectQuiet();
    await page.bringToFront();
    await enabled.click();
    await expect.poll(optedIn).toBe(false);
    await foreground.bringToFront();
    await expect.poll(visibility).toBe("hidden");
    await expectQuiet();
  } finally {
    await browser.close();
  }
});
