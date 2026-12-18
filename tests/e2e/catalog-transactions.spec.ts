import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block", contextOptions: { reducedMotion: "reduce" }, viewport: { width: 390, height: 844 } });

const workspaceKey = "pickagame.workspace.v2";
const recordsKey = "pickagame.manual-records.v1";
const attributesKey = "pickagame.attributes.v1";
const exclusionsKey = "pickagame.exclusions.v1";
const collectionsKey = "pickagame.collections.v1";
const journalKey = "pickagame.journal.v1";
const historyKey = "pickagame.spin-history.v1";
const at = "2026-12-18T20:00:00.000Z";
const receipt = { id: "receipt", gameId: "manual:a", name: "Twin", kind: "chosen", at };
const history = [{ id: "manual:a", name: "Twin", sources: ["manual"], odds: 0.5, spunAt: at }];
const records = [{ id: "manual:a", name: "Twin" }, { id: "manual:b", name: "Twin" }, { id: "manual:c", name: "Other" }];
const attributes = {
  "manual:a": { owned: true, genres: ["shooter"] },
  "manual:b": { linkedTo: "manual:a", favorite: true, status: "playing" },
  "steam:42": { linkedTo: "manual:a", installed: true },
  "manual:c": { tags: ["unaffected"] },
};
const collections = [
  { id: "shelf", name: "Shelf", gameIds: ["manual:a", "manual:b", "steam:42"] },
  { id: "other", name: "Other shelf", gameIds: ["manual:c"] },
  { id: "empty", name: "Empty shelf", gameIds: [] },
];
const exclusions = {
  excludePlayed: true, excludeCompleted: true, playedGames: ["Twin"], completedGames: [],
  playedRecords: [{ id: "manual:a", name: "Twin" }], completedRecords: [{ id: "manual:b", name: "Twin" }],
};

async function seed(page: Page, empty = false, attributeValues: Record<string, unknown> = attributes) {
  const feed = {
    schemaVersion: 1, generatedAt: at,
    sources: Object.fromEntries(["steamcharts", "steamdb", "twitchmetrics", "itchio"].map(id =>
      [id, { id, label: id, fetchedAt: at, games: [] }])),
  };
  await page.route("**/data/top-games.json", route => route.fulfill({ json: feed }));
  await page.addInitScript(({ seedValues, workspaceKey }) => {
    localStorage.setItem("pickagame.onboarding.v1", "true");
    if (!localStorage.getItem(workspaceKey)) {
      for (const [key, value] of Object.entries(seedValues)) localStorage.setItem(key, JSON.stringify(value));
    }
  }, { workspaceKey, seedValues: {
    "pickagame.settings.v1": { activePreset: "custom", weightedMode: false, enabledSources: { manual: true, steamImport: false, steamcharts: false, steamdb: false, twitchmetrics: false, itchio: false } },
    [recordsKey]: empty ? [] : records,
    [attributesKey]: empty ? {} : attributeValues,
    [collectionsKey]: empty ? [{ id: "empty", name: "Empty shelf", gameIds: [] }] : collections,
    [exclusionsKey]: empty ? { excludePlayed: false, excludeCompleted: false, playedRecords: [], completedRecords: [] } : exclusions,
    [journalKey]: empty ? [] : [receipt],
    [historyKey]: empty ? [] : history,
  } });
  await page.goto("/#library");
  await expect(page.locator("#catalog-search")).toBeVisible();
  await expect.poll(() => raw(page)).not.toBeNull();
}
const raw = (page: Page) => page.evaluate(key => localStorage.getItem(key), workspaceKey);
const values = async (page: Page): Promise<Record<string, unknown>> => JSON.parse((await raw(page))!).values;
const row = (page: Page, id: string) => page.locator(`[data-catalog-game-id="${id}"]`);
const select = (page: Page, id: string) => row(page, id).getByRole("checkbox").check();
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const bulk = (page: Page) => page.locator(".catalog-bulk");
const drawer = (page: Page) => page.locator(".catalog-detail");
const remove = async (page: Page, accept = true) => {
  page.once("dialog", dialog => accept ? dialog.accept() : dialog.dismiss());
  await button(page, "Remove selected manual titles").click();
};
async function failWrites(page: Page, key = workspaceKey) {
  await page.evaluate(key => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (this === localStorage && name === key) throw new DOMException("Injected quota", "QuotaExceededError");
      original.call(this, name, value);
    };
  }, key);
}
const expectRolledBack = async (page: Page, before: string | null) => {
  await expect(page.getByText("Save failed. Original records restored.", { exact: true }).first()).toBeVisible();
  expect(await raw(page)).toBe(before);
};

test("cancel, exact removal, focus, restart and undo preserve relationships and receipts", async ({ page }) => {
  await seed(page);
  const original = await values(page), originalRaw = await raw(page);
  await select(page, "manual:a");
  await remove(page, false);
  expect(await raw(page)).toBe(originalRaw);
  await expect(row(page, "manual:a")).toBeVisible();
  await remove(page);
  await expect.poll(async () => (await values(page))[recordsKey]).toEqual(records.slice(1));
  await expect(row(page, "manual:a")).toHaveCount(0);
  await expect(row(page, "manual:b").getByRole("button")).toBeFocused();
  const removed = await values(page);
  expect(removed[attributesKey]).toEqual({
    "manual:b": { favorite: true, status: "playing" }, "steam:42": { installed: true }, "manual:c": attributes["manual:c"],
  });
  expect(removed[collectionsKey]).toEqual([{ ...collections[0], gameIds: ["manual:b", "steam:42"] }, ...collections.slice(1)]);
  expect(removed[exclusionsKey]).toEqual({ ...exclusions, playedRecords: [] });
  expect(removed[journalKey]).toEqual(original[journalKey]);
  expect(removed[historyKey]).toEqual(original[historyKey]);
  await button(page, "Undo last manual edit").click();
  await expect.poll(() => values(page)).toEqual(original);
  await expect(row(page, "manual:a")).toBeVisible();
  await page.reload();
  await expect(row(page, "manual:a")).toBeVisible();
  expect(await values(page)).toEqual(original);
});

test("canonical bulk status journal is idempotent, raw shelf memberships are exact, and a single title can edit membership", async ({ page }) => {
  await seed(page);
  const original = await values(page);
  await select(page, "manual:a"); await select(page, "manual:b");
  await bulk(page).getByRole("button", { name: "Mark played", exact: true }).click();
  await expect.poll(async () => (await values(page))[exclusionsKey]).toEqual({
    ...exclusions, playedGames: [], playedRecords: [{ id: "manual:a", name: "Twin" }], completedRecords: [],
  });
  const marked = await values(page);
  expect(marked[journalKey]).toEqual([expect.objectContaining({ gameId: "manual:a", kind: "played" }), receipt]);
  expect(marked[attributesKey]).toMatchObject({ "manual:b": { linkedTo: "manual:a", favorite: true } });
  expect((marked[attributesKey] as Record<string, Record<string, unknown>>)["manual:b"].status).toBeUndefined();
  const markedRaw = await raw(page);
  await bulk(page).getByRole("button", { name: "Mark played", exact: true }).click();
  expect(await raw(page)).toBe(markedRaw);
  await button(page, "Undo last library edit").click();
  await expect.poll(() => values(page)).toEqual(original);

  await bulk(page).getByLabel("Collection").selectOption("empty");
  await button(page, "Add selected to collection").click();
  await expect.poll(async () => (await values(page))[collectionsKey]).toEqual([...collections.slice(0, 2), { ...collections[2], gameIds: ["manual:a", "manual:b"] }]);
  await button(page, "Remove selected from collection").click();
  await expect.poll(async () => (await values(page))[collectionsKey]).toEqual(collections);
  await button(page, "Undo last library edit").click();
  await expect.poll(async () => (await values(page))[collectionsKey]).toEqual([...collections.slice(0, 2), { ...collections[2], gameIds: ["manual:a", "manual:b"] }]);

  await row(page, "manual:c").getByRole("button").click();
  await drawer(page).getByText("Collection membership", { exact: true }).click();
  await drawer(page).getByRole("combobox", { name: "Collection", exact: true }).selectOption("empty");
  await drawer(page).getByRole("button", { name: "Add to collection", exact: true }).click();
  await expect.poll(async () => (await values(page))[collectionsKey]).toEqual([...collections.slice(0, 2), { ...collections[2], gameIds: ["manual:a", "manual:b", "manual:c"] }]);
  await drawer(page).getByRole("button", { name: "Remove from collection", exact: true }).click();
  await expect.poll(async () => (await values(page))[collectionsKey]).toEqual([...collections.slice(0, 2), { ...collections[2], gameIds: ["manual:a", "manual:b"] }]);
});

test("linked rows and status filters share canonical favorite/outcome precedence and live snooze expiry", async ({ page }) => {
  await page.clock.install({ time: new Date(at) });
  await seed(page, false, { ...attributes, "manual:b": { ...attributes["manual:b"], snoozeUntil: "2026-12-18T20:01:00.000Z" } });
  for (const id of ["manual:a", "manual:b"]) {
    await expect(row(page, id).locator("[data-status]")).toHaveText("Completed ★");
  }
  const filters = page.locator(".catalog-more-filters");
  await filters.locator("summary").click();
  const status = filters.getByRole("combobox", { name: "Status", exact: true });
  await status.selectOption("favorite");
  await expect(page.locator(".catalog-row")).toHaveCount(2);
  await status.selectOption("resting");
  await expect(page.locator(".catalog-row")).toHaveCount(0);
  await status.selectOption("all");
  await select(page, "manual:b");
  await bulk(page).getByRole("button", { name: "Clear recorded status", exact: true }).click();
  await expect.poll(async () => ((await values(page))[exclusionsKey] as { completedRecords: unknown[] }).completedRecords).toEqual([]);
  await status.selectOption("resting");
  await expect(page.locator(".catalog-row")).toHaveCount(2);
  await expect(row(page, "manual:a").locator("[data-status]")).toHaveText("Resting ★");
  await page.clock.fastForward(61_000);
  await expect(page.locator(".catalog-row")).toHaveCount(0);
  await status.selectOption("playing");
  await expect(page.locator(".catalog-row")).toHaveCount(2);
  await expect(row(page, "manual:a").locator("[data-status]")).toHaveText("Playing ★");
});

for (const operation of ["remove", "mark", "collection", "undo", "quick-add", "preview"] as const) {
  test(`quota failure during ${operation} rolls back every library relationship`, async ({ page }) => {
    await seed(page);
    if (operation === "undo") {
      await select(page, "manual:a"); await remove(page);
      await expect.poll(async () => (await values(page))[recordsKey]).toEqual(records.slice(1));
    } else if (operation === "preview") {
      await page.getByText("Manual library tools", { exact: true }).click();
      await page.getByRole("textbox", { name: "Paste titles", exact: true }).fill("One new title\nTwo new titles");
      await button(page, "Preview paste").click();
    } else if (operation === "quick-add") {
      await page.locator("#manual-input").fill("New quick title");
    } else {
      await select(page, "manual:a"); await select(page, "manual:b");
      if (operation === "collection") await bulk(page).getByLabel("Collection").selectOption("empty");
    }
    const before = await raw(page);
    await failWrites(page, operation === "collection" ? "pickagame.workspace.recovery.v2" : workspaceKey);
    if (operation === "remove") await remove(page);
    else if (operation === "mark") await bulk(page).getByRole("button", { name: "Mark played", exact: true }).click();
    else if (operation === "collection") await button(page, "Add selected to collection").click();
    else if (operation === "undo") await button(page, "Undo last manual edit").click();
    else if (operation === "quick-add") await button(page, "Add Games").click();
    else await button(page, "Add previewed titles").click();
    await expectRolledBack(page, before);
    if (operation === "undo") {
      await expect(row(page, "manual:a")).toHaveCount(0);
      await expect(button(page, "Undo last manual edit")).toBeVisible();
    } else {
      await expect(row(page, "manual:a")).toBeVisible();
      if (operation === "quick-add") await expect(page.locator("#manual-input")).toHaveValue("New quick title");
      if (operation === "preview") {
        await expect(page.getByRole("textbox", { name: "Paste titles", exact: true })).toHaveValue("One new title\nTwo new titles");
        await expect(button(page, "Add previewed titles")).toBeVisible();
      }
    }
    await page.reload();
    await expect(page.locator("#catalog-search")).toBeVisible();
    expect(await raw(page)).toBe(before);
  });
}

test("malformed preview is correctable and cancel leaves the accepted revision intact", async ({ page }) => {
  await seed(page);
  const before = await raw(page);
  await page.getByText("Manual library tools", { exact: true }).click();
  await page.getByLabel("Import text format").selectOption("csv");
  const paste = page.getByRole("textbox", { name: "Paste titles", exact: true });
  await paste.fill("name,notes\n,missing\nValid,ok");
  await button(page, "Preview paste").click();
  await expect(page.getByRole("alert")).toContainText("CSV row 2");
  await expect(paste).toBeFocused();
  await expect(button(page, "Add previewed titles")).toBeDisabled();
  await paste.fill('name,notes\n"Twin, Deluxe",ok\nTwin,duplicate');
  await button(page, "Preview paste").click();
  await expect(page.getByText("2 titles, 1 duplicate name")).toBeVisible();
  await button(page, "Cancel preview").click();
  await expect(paste).toBeFocused();
  expect(await raw(page)).toBe(before);
});

test("Spanish import validation and removal undo retain localized feedback", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pickagame.lang", "es"));
  await seed(page);
  await page.getByText("Herramientas de biblioteca manual", { exact: true }).click();
  await page.getByRole("combobox", { name: "Formato del texto" }).selectOption("csv");
  await page.getByRole("textbox", { name: "Pegar títulos", exact: true }).fill("name,notes\n,mal");
  await button(page, "Vista previa de texto").click();
  await expect(page.getByRole("alert")).toContainText("Fila CSV 2");
  await expect(button(page, "Añadir títulos de la vista previa")).toBeDisabled();
  await button(page, "Cancelar vista previa").click();
  await select(page, "manual:a");
  page.once("dialog", dialog => dialog.accept());
  await button(page, "Eliminar títulos manuales seleccionados").click();
  await expect.poll(async () => (await values(page))[recordsKey]).toEqual(records.slice(1));
  await expect(page.getByText(/Se eliminó 1 título manual/)).toBeVisible();
  await button(page, "Deshacer última edición manual").click();
  await expect.poll(async () => (await values(page))[recordsKey]).toEqual(records);
});

test("quick add has stable IDs and a one-step undo; stale undo protects newer metadata edits", async ({ page }) => {
  await seed(page);
  const before = await values(page);
  await page.locator("#manual-input").fill("Fresh\nFresh");
  await button(page, "Add Games").click();
  await expect.poll(async () => ((await values(page))[recordsKey] as {id:string; name:string}[]).filter(item => item.name === "Fresh").length).toBe(2);
  const added = (await values(page))[recordsKey] as { id: string; name: string }[];
  expect(new Set(added.filter(item => item.name === "Fresh").map(item => item.id)).size).toBe(2);
  await button(page, "Undo last manual edit").click();
  await expect.poll(() => values(page)).toEqual(before);
  await select(page, "manual:a");await remove(page);
  await expect.poll(async () => (await values(page))[recordsKey]).toEqual(records.slice(1));
  await row(page, "manual:c").getByRole("button").click();
  await drawer(page).getByLabel("Session estimate in minutes").fill("26");
  await expect.poll(async () => ((await values(page))[attributesKey] as Record<string,{sessionMinutes?:number}>)["manual:c"].sessionMinutes).toBe(26);
  await drawer(page).getByRole("button", { name: "Close details", exact: true }).click();
  const newer = await raw(page);
  await button(page, "Undo last manual edit").click();
  await expect(page.getByText(/Undo is unavailable to protect newer edits/)).toBeVisible();
  expect(await raw(page)).toBe(newer);
  await expect(row(page, "manual:a")).toHaveCount(0);
});

test("preview 1,000 manual titles, select all results, mark and undo a bulk collection change", async ({ page }) => {
  test.setTimeout(90_000);
  await seed(page, true);
  await page.getByText("Manual library tools", { exact: true }).click();
  await page.getByRole("textbox", { name: "Paste titles", exact: true }).fill(Array.from({ length: 1000 }, (_, index) => `Synthetic title ${index}`).join("\n"));
  await button(page, "Preview paste").click();
  await expect(page.getByText("1,000 titles, 0 duplicate names")).toBeVisible();
  await button(page, "Add previewed titles").click();
  await expect.poll(async () => ((await values(page))[recordsKey] as unknown[]).length).toBe(1000);
  await expect(page.locator(".catalog-row")).toHaveCount(40);
  await page.locator(".catalog-row").first().getByRole("checkbox").check();
  await button(page, "Select all matches").click();
  await expect(bulk(page)).toContainText("1,000 selected");
  await bulk(page).getByRole("button", { name: "Mark completed", exact: true }).click();
  await expect.poll(async () => ((await values(page))[exclusionsKey] as {completedRecords:unknown[]}).completedRecords.length).toBe(1000);
  await expect.poll(async () => ((await values(page))[journalKey] as unknown[]).length).toBe(1000);
  await bulk(page).getByLabel("Collection").selectOption("empty");
  await button(page, "Add selected to collection").click();
  await expect.poll(async () => ((await values(page))[collectionsKey] as {gameIds:string[]}[])[0].gameIds.length).toBe(1000);
  await button(page, "Undo last library edit").click();
  await expect.poll(async () => ((await values(page))[collectionsKey] as {gameIds:string[]}[])[0].gameIds).toEqual([]);
  await page.reload();
  await expect(page.locator(".catalog-row")).toHaveCount(40);
  expect(((await values(page))[exclusionsKey] as {completedRecords:unknown[]}).completedRecords.length).toBe(1000);
});
