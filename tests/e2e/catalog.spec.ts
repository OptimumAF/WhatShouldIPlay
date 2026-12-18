import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block", contextOptions: { reducedMotion: "reduce" }, viewport: { width: 360, height: 780 } });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "true");
    localStorage.setItem("pickagame.onboarding.v1", "true");
    localStorage.setItem("pickagame.settings.v1", JSON.stringify({
      activePreset: "custom", weightedMode: false, cooldownSpins: 0,
      enabledSources: { manual: true, steamImport: false, twitchmetrics: false, steamcharts: false, steamdb: false, itchio: false },
    }));
    localStorage.setItem("pickagame.manual-records.v1", JSON.stringify(
      ["Alpha", "Bravo", "Charlie", "Delta"].map(name => ({ id: "manual:" + name, name }))));
    localStorage.setItem("pickagame.attributes.v1", JSON.stringify({
      "manual:Alpha": { genres: ["shooter"], playModes: ["single-player", "multiplayer"], cover: "https://art.example.test/alpha.png" },
      "manual:Bravo": { genres: ["shooter"], playModes: ["multiplayer"] },
      "manual:Charlie": { genres: ["rpg"], playModes: ["single-player"] },
    }));
  });
  await page.goto("/");
});

test("keyboard filters stay strict on reload and only transfer from Library explicitly", async ({ page }) => {
  const choose = async (id: string) => {
    const box = page.locator("#" + id);
    const summary = box.locator("xpath=ancestor::details[1]/summary");
    await summary.press("Enter");
    await box.press("Space");
    await expect(box).toBeChecked();
    await summary.press("Enter");
  };
  const wheel = page.locator(".wheel-label");
  await choose("tonight-genre-shooter");
  await expect(wheel).toHaveCount(2);
  await choose("tonight-mode-single-player");
  await expect(wheel).toHaveCount(1);
  await expect(page.locator(".category-filters")).toContainText("1 excluded for unknown");
  await page.getByLabel("Include unknown categories").check();
  await expect(wheel).toHaveCount(2);
  await expect(page.locator(".category-filters").getByRole("status")).toContainText("2 eligible games");
  await page.getByLabel("Include unknown categories").uncheck();
  // Playwright accepts beforeunload automatically. Verify the asynchronous
  // Web Lock write actually committed before forcing a navigation.
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem("pickagame.workspace.v2") ?? "{}")
      .values?.["pickagame.settings.v1"]?.filters?.includeUnknownCategories
  )).toBe(false);
  await page.reload();
  await expect(wheel).toHaveCount(1);
  await page.getByRole("button", { name: "Instant pick" }).click();
  await expect(page.locator("#winner-title")).toHaveText("Alpha");
  await expect(page.getByRole("dialog")).toHaveAccessibleDescription(/100\.0%.*Equal odds/);
  await page.keyboard.press("Escape");
  const library = page.getByRole("tab", { name: "Library" });
  await library.click();
  await choose("catalog-categories-genre-rpg");
  await expect(page.locator(".catalog-row")).toHaveCount(1);
  await expect(page.locator(".catalog-row")).toContainText("Charlie");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.getByRole("tab", { name: "Tonight" }).click();
  await expect(wheel).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Remove Shooter genre filter" })).toBeVisible();
  await library.click();
  await page.getByRole("button", { name: "Use these filters for Tonight" }).click();
  await expect(page.getByRole("button", { name: "Remove RPG genre filter" })).toBeVisible();
  await page.getByRole("button", { name: "Instant pick" }).click();
  await expect(page.locator("#winner-title")).toHaveText("Charlie");
});

test("manual details persist and remote cover requests require approval", async ({ page }) => {
  let requests = 0;
  await page.route("https://art.example.test/**", route => { requests++; return route.abort(); });
  await page.getByRole("tab", { name: "Library" }).click();
  await page.getByRole("button", { name: "Details for Alpha" }).click();
  expect(requests).toBe(0);
  await page.getByRole("button", { name: /Load cover from art.example.test/ }).click();
  await page.locator(".catalog-cover").first().scrollIntoViewIfNeeded();
  await expect.poll(() => requests).toBe(1);
  await expect(page.locator(".catalog-cover").first()).toHaveText("A");
  await page.getByRole("button", { name: "Close details" }).click();
  await page.getByRole("button", { name: "Details for Delta" }).click();
  await page.locator(".catalog-detail summary").first().click();
  await page.locator("#game-edit-genre-rpg").check();
  await page.reload();
  await page.getByRole("tab", { name: "Library" }).click();
  await page.locator("#catalog-categories-genre-rpg").locator("xpath=ancestor::details[1]/summary").click();
  await page.locator("#catalog-categories-genre-rpg").check();
  await expect(page.locator(".catalog-row")).toHaveCount(2);
});

test("session preview doesn't change the pool until apply, and shortlist uses one eligible decision", async ({ page }) => {
  await page.locator(".session-prompt summary").press("Enter");
  await page.getByLabel("Solo / group").selectOption("solo");
  await expect(page.locator(".session-controls")).toContainText("Preview: 2 eligible");
  await expect(page.locator(".wheel-label")).toHaveCount(4);
  await page.getByRole("button", { name: "Apply session choices" }).press("Enter");
  await expect(page.locator(".wheel-label")).toHaveCount(2);
  await page.getByRole("button", { name: "Show three" }).press("Enter");
  const cards = page.locator(".shortlist-card");
  await expect(cards).toHaveCount(2);
  await expect(page.locator(".shortlist-grid")).not.toContainText("Bravo");
  const refresh = page.getByRole("button", { name: /Refresh choices/ });
  for (let i=0; i<3; i++) await refresh.click();
  await expect(refresh).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.getByRole("button", { name: "Choose Alpha" }).press("Enter");
  await expect(page.locator("#winner-title")).toHaveText("Alpha");
  await expect(page.getByRole("dialog")).toHaveAccessibleDescription(/Wheel odds 50\.0%.*Equal odds/);
  await expect(page.locator(".winner-tag")).toHaveText("Your shortlist choice");
  await expect(page.locator(".winner-moment-grid")).toContainText(/50(?:\.0+)?%/);
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.locator(".wheel-label")).toHaveCount(2);
  await expect(page.getByText(/Shortlist · wheel odds/)).toBeAttached();
  await page.locator(".session-prompt summary").click();
  await page.getByLabel("Time budget").fill("30");
  await page.getByRole("button", { name: "Apply session choices" }).click();
  await expect(page.getByRole("button", { name: "Show three" })).toBeDisabled();
  await page.getByRole("button", { name: "Reset session choices" }).click();
  await expect(page.locator(".wheel-label")).toHaveCount(4);
});

test("collections constrain Tonight, persist through profile switches and recover on deletion", async ({page}) => {
  const library = page.getByRole("tab", {name: "Library"});
  const tonight = page.getByRole("tab", {name: "Tonight"});
  const button = (name: string) => page.getByRole("button",{name, exact:true});
  const profile = page.getByLabel("Profile name", {exact:true});
  await library.click();
  await profile.fill("All");
  await button("Create profile").click();
  await page.getByLabel("Collection name").fill("Friday");
  await button("Add collection").click();
  await page.getByTestId("collection-member-row").getByRole("checkbox",{name:"Alpha",exact:true}).check();
  await button("Use collection for Tonight").click();
  await expect(page.locator(".wheel-label")).toHaveCount(1);
  await library.click();
  await profile.fill("Friday only");
  await button("Create profile").click();
  await tonight.click();
  await page.getByRole("button",{ name:/Remove collection · Friday/ }).click();
  await expect(page.locator(".wheel-label")).toHaveCount(4);
  const menu = page.getByRole("combobox",{name:"Local profile"});
  await menu.selectOption({label:"All"});
  await expect(page.locator(".wheel-label")).toHaveCount(1);
  await page.reload();
  await expect(page.locator(".wheel-label")).toHaveCount(1);
  await menu.selectOption({label:"Friday only"});
  await expect(page.locator(".wheel-label")).toHaveCount(4);
  await menu.selectOption({label:"All"});
  await library.click();
  await page.locator("#collection-select").selectOption({label:"Friday (1)"});
  await button("Remove collection").click();
  await tonight.click();
  await expect(button("Pick my game")).toBeDisabled();
  await page.getByRole("button",{name:/Remove collection · Unavailable/}).click();
  await expect(page.locator(".wheel-label")).toHaveCount(4);
});

test("manual batch duplicate preview, removal and undo preserve explicit distinct IDs", async ({ page }) => {
  await page.getByRole("tab", { name: "Library" }).click();
  await page.getByText("Manual library tools", { exact: true }).click();
  const paste = page.getByLabel("Paste titles", { exact: true });
  await paste.fill("Alpha\nNew Title\nNew Title");
  await page.getByRole("button", { name: "Preview paste" }).click();
  await expect(page.getByText("3 titles, 2 duplicate names")).toBeVisible();
  await page.getByRole("button", { name: "Add previewed titles" }).click();
  await expect(page.locator(".catalog-row").filter({ hasText: "New Title" })).toHaveCount(1);
  await page.getByRole("button", { name: "Undo last manual edit" }).click();
  await expect(page.locator(".catalog-row").filter({ hasText: "New Title" })).toHaveCount(0);
  await paste.fill("New Title\nNew Title");
  await page.getByRole("button", { name: "Preview paste" }).click();
  await page.getByLabel("Keep duplicate titles as separate entries").check();
  await page.getByRole("button", { name: "Add previewed titles" }).click();
  const rows = page.locator(".catalog-row").filter({ hasText: "New Title" });
  await expect(rows).toHaveCount(2);
  const manualIds = async () => await page.evaluate(() => (JSON.parse(localStorage.getItem("pickagame.manual-records.v1") ?? "[]") as { id: string; name: string }[]).filter((record) => record.name === "New Title").map((record) => record.id).sort());
  await expect.poll(manualIds).toHaveLength(2);
  const originalIds = await manualIds();
  expect(new Set(originalIds).size).toBe(2);
  await rows.first().getByRole("checkbox").check();
  await rows.last().getByRole("checkbox").check();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Remove selected manual titles" }).click();
  await expect(rows).toHaveCount(0);
  await page.getByRole("button", { name: "Undo last manual edit" }).click();
  await expect(rows).toHaveCount(2);
  await expect.poll(manualIds).toEqual(originalIds);
});

test("compact catalog fits mobile and desktop and native detail dialog returns keyboard focus", async ({ page }) => {
  await page.getByRole("tab", { name: "Library" }).click();
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0); });
    const row = page.locator(".catalog-row").first();
    const box = await row.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeLessThan(844);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const details = row.getByRole("button", { name: "Details for Alpha" });
    await expect.poll(async () => (await details.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await details.press("Enter");
    const modal = page.getByRole("dialog");
    await expect(modal).toBeVisible();
    const modalBox = await modal.boundingBox();
    expect(modalBox!.width).toBeLessThanOrEqual(width);
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(details).toBeFocused();
  }
});

test("current availability on a receipt follows explicit Library evidence without changing the draw", async ({page}) => {
  const tab = (name: string) => page.getByRole("tab", {name, exact:true});
  const edit = async (name: string) => {
    await tab("Library").click();
    await page.getByRole("button",{name:"Details for " + name}).click();
  };
  await page.getByRole("button",{name:"Pick my game"}).click();
  const title = (await page.locator("#winner-title").innerText()).trim();
  const receipt = page.locator(".winner-popup");
  const odds = await receipt.locator(".winner-moment-grid").innerText();
  await expect(receipt).not.toContainText("Your library now");
  await page.keyboard.press("Escape");
  await edit(title);
  await page.locator(".catalog-detail").getByLabel("Ownership").selectOption("true");
  await page.locator(".catalog-detail").getByLabel("Installation").selectOption("false");
  await page.getByRole("button",{name:"Close details"}).click();
  await tab("Tonight").click();
  await expect(page.locator(".last-result")).toContainText("Your library now · You own this · Not installed");
  await page.reload();
  await page.getByRole("button",{name:"Reopen result"}).click();
  await expect(receipt).toContainText("Your library now · You own this · Not installed");
  expect(await receipt.locator(".winner-moment-grid").innerText()).toBe(odds);
  await page.keyboard.press("Escape");
  await edit(title);
  await page.getByRole("button",{name:"Reset details to provider"}).click();
  await page.getByRole("button",{name:"Close details"}).click();
  await tab("Tonight").click();
  await expect(page.locator(".last-result")).not.toContainText("Your library now");
});
