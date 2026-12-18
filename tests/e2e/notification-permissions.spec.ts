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

// Run only inside the isolated Xvfb session. A real second tab changes
// document visibility. Only the page's clock and test permission are virtual.
test("Chromium delivers only an opted-in background reminder", async ({ context, page }) => {
  test.skip(process.env.WSIP_BACKGROUND_TEST !== "1", "Requires an isolated headed test display.");
  await page.clock.install();
  await page.addInitScript(() => localStorage.setItem("pickagame.onboarding.v1", "true"));
  await page.goto("/");
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.grantPermissions(["notifications"], { origin: new URL(page.url()).origin });
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "Notifications" }).click();
  const enabled = page.getByRole("checkbox", { name: /^Notifications enabled/ });
  await enabled.check();
  await page.getByRole("checkbox", { name: /^Spin reminders/ }).check();
  const optedIn = () => page.evaluate(async () => {
    const { scope } = await navigator.serviceWorker.ready;
    const cache = await caches.open(`pickagame:${encodeURIComponent(scope)}:meta-v2`);
    const response = await cache.match(new URL("__meta/notification-prefs", scope).href);
    if (!response) return null;
    const prefs = await response.json();
    return prefs.enabled && prefs.reminders;
  });
  const notices = () => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return (await registration.getNotifications()).map(({ tag, title }) => ({ tag, title }));
  });
  const visibility = () => page.evaluate(() => document.visibilityState);
  await expect.poll(optedIn).toBe(true);
  await expect.poll(visibility).toBe("visible");
  await page.clock.fastForward("01:01:00");
  expect(await notices()).toEqual([]);
  const foreground = await context.newPage();
  await foreground.bringToFront();
  await expect.poll(visibility).toBe("hidden");
  await page.clock.fastForward("01:01:00");
  await expect.poll(notices).toEqual([{ tag: "pickagame-reminder", title: "Choose your next game" }]);
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    for (const notice of await registration.getNotifications()) notice.close();
  });
  await expect.poll(notices).toEqual([]);
  await page.bringToFront();
  await enabled.uncheck();
  await expect.poll(optedIn).toBe(false);
  await foreground.bringToFront();
  await expect.poll(visibility).toBe("hidden");
  await page.clock.fastForward("01:01:00");
  expect(await notices()).toEqual([]);
});
