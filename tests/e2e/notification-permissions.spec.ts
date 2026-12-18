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
