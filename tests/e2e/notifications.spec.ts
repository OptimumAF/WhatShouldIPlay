import { expect, test } from "@playwright/test";

// Permission-state tests supply the missing delivery capability on browsers
// without worker notifications. The unsupported browser test uses the real surface.
function supplyWorkerCapability() {
  if (typeof ServiceWorkerRegistration.prototype.showNotification !== "function") {
    ServiceWorkerRegistration.prototype.showNotification = async () => { throw Error("Unexpected delivery in permission test"); };
  }
}

test("notification permission is explicit, denial is recoverable, and revocation disables alerts", async ({ page }) => {
  await page.addInitScript(supplyWorkerCapability);
  await page.addInitScript(() => {
    const testState = {
      permission: "default" as NotificationPermission,
      next: "denied" as NotificationPermission,
      prompts: 0,
    };
    Object.assign(window, { testNotificationState: testState });
    Object.defineProperty(Notification, "permission", { configurable: true, get: () => testState.permission });
    Notification.requestPermission = async () => {
      testState.prompts++;
      testState.permission = testState.next;
      return testState.permission;
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Skip" }).click();
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.locator(".settings-section-switcher").getByRole("tab", { name: "Notifications" }).click();
  const enabled = page.getByRole("checkbox", { name: /^Notifications enabled/ });
  await expect(enabled).not.toBeChecked();
  expect(await page.evaluate(() => (window as any).testNotificationState.prompts)).toBe(0);
  await enabled.click();
  await expect(page.getByText("Notification permission was denied.")).toBeVisible();
  await expect(enabled).not.toBeChecked();
  expect(await page.evaluate(() => (window as any).testNotificationState.prompts)).toBe(1);

  await page.evaluate(() => {
    (window as any).testNotificationState.permission = "default";
    (window as any).testNotificationState.next = "granted";
  });
  await enabled.click();
  await expect(enabled).toBeChecked();
  await expect(page.getByRole("paragraph").filter({ hasText: "Closing the app stops reminders" })).toBeVisible();
  await page.evaluate(() => {
    (window as any).testNotificationState.permission = "denied";
    window.dispatchEvent(new Event("focus"));
  });
  await expect(enabled).not.toBeChecked();
  await expect(page.getByText("Notification permission was denied.")).toBeVisible();
});


test("unsupported notification interfaces are reported without prompting or enabling alerts", async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(window, "Notification", { configurable: true, value: undefined }); });
  await page.goto("/");
  await page.getByRole("button", { name: "Skip" }).click();
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "Notifications" }).click();
  const enabled = page.getByRole("checkbox", { name: /^Notifications enabled/ });
  await enabled.click();
  await expect(enabled).not.toBeChecked();
  await expect(page.getByText(/Notifications are not supported/i)).toBeVisible();
});


test("an old tab cannot re-enable worker preferences after another tab disables them", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "Cache and worker lifecycle assertion uses Chromium.");
  await context.addInitScript(() => {
    localStorage.setItem("pickagame.onboarding.v1", "true");
    Object.defineProperty(Notification, "permission", { configurable: true, get: () => "granted" });
  });
  await page.goto("/");
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await page.getByRole("tab", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "Notifications" }).click();
  const isEnabled = () => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const cache = await caches.open(`pickagame:${encodeURIComponent(registration.scope)}:meta-v2`);
    const saved = await cache.match(new URL("__meta/notification-prefs", registration.scope).href);
    return saved ? (await saved.json()).enabled : false;
  });
  const enabled = page.getByRole("checkbox", { name: /^Notifications enabled/ });
  await enabled.check();
  await expect.poll(isEnabled).toBe(true);
  const second = await context.newPage();
  await second.goto("/");
  await second.getByRole("tab", { name: "Settings" }).click();
  await second.getByRole("tab", { name: "Notifications" }).click();
  await expect(second.getByRole("checkbox", { name: /^Notifications enabled/ })).toBeChecked();
  await enabled.uncheck();
  await expect.poll(isEnabled).toBe(false);
  await second.evaluate(() => navigator.serviceWorker.dispatchEvent(new Event("controllerchange")));
  await second.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 300)));
  expect(await isEnabled()).toBe(false);
  await second.close();
});

test("a dismissed permission request stays off and its recovery follows the language", async ({page}) => {
  await page.addInitScript(supplyWorkerCapability);
  await page.addInitScript(() => {
    localStorage.setItem("pickagame.onboarding.v1","true");
    Object.defineProperty(Notification, "permission", { configurable:true, get: () => "default" });
    Notification.requestPermission = async () => "default";
  });
  await page.goto("/");
  const tab = (name:string) => page.getByRole("tab", {name, exact:true});
  await tab("Settings").click();
  await tab("Notifications").click();
  const enabled = page.getByRole("checkbox",{name:/^Notifications enabled/});
  await enabled.click();
  await expect(enabled).not.toBeChecked();
  await expect(page.getByText(/Permission is unset/)).toBeVisible();
  await tab("Appearance & language").click();
  await page.locator(".lang-picker select").selectOption("es");
  await tab("Notificaciones").click();
  await expect(page.getByText(/Permiso sin configurar/)).toBeVisible();
  await expect(page.getByText(/Permission is unset/)).toHaveCount(0);
});
