import { expect, test, type Page } from "@playwright/test";
import { challengeWinnerIndex, decodePublicShare } from "../../src/lib/publicShare";

test.use({ serviceWorkers: "block", contextOptions: {reducedMotion: "reduce"}, viewport: { width: 390, height: 844 } });

const seed = async (page: Page, games: { id: string; name: string }[], attributes: Record<string, unknown> = {}, excludeIds: string[] = []) => {
  await page.addInitScript(({ games, attributes, excludeIds }) => {
    if (sessionStorage.getItem("social-fixture")) return;
    sessionStorage.setItem("social-fixture", "true");
    localStorage.setItem("pickagame.onboarding.v1", "true");
    localStorage.setItem("pickagame.lang", "en");
    localStorage.setItem("pickagame.settings.v1", JSON.stringify({
      activePreset: "custom", weightedMode: false, cooldownSpins: 0,
      enabledSources: { manual: true, steamImport: false, steamcharts: false, steamdb: false, twitchmetrics: false, itchio: false },
    }));
    localStorage.setItem("pickagame.manual-records.v1", JSON.stringify(games));
    localStorage.setItem("pickagame.attributes.v1", JSON.stringify(attributes));
    localStorage.setItem("pickagame.exclusions.v1", JSON.stringify({
      excludePlayed: true, excludeCompleted: true, playedGames: [], completedGames: [],
      playedRecords: games.filter((game) => excludeIds.includes(game.id)), completedRecords: [],
    }));
    localStorage.setItem("pickagame.steam-import.v1", JSON.stringify({ steamId: "", steamApiKey: "synthetic-key-canary", steamImportGames: [] }));
    localStorage.setItem("pickagame.cloud-sync.v1", JSON.stringify({ provider: "githubGist", gistId: "", gistToken: "synthetic-token-canary" }));
    Math.random = () => 0;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: () => Promise.reject(new Error("Synthetic clipboard unavailable")),
    } });
  }, { games, attributes, excludeIds });
  await page.goto("/");
};

test("public result and pinned challenge links work across two isolated accounts-free contexts", async ({ page, browser }) => {
  const outside: string[] = [];
  await page.context().route("**/*", (route) => route.request().url().startsWith("http://127.0.0.1:") ? route.continue() : (outside.push(route.request().url()), route.abort()));
  await seed(page, [
    { id: "manual:public", name: "Public Game" },
    { id: "manual:bonus", name: "Public Bonus" },
    { id: "manual:private", name: "Private library canary" },
  ], {}, ["manual:bonus", "manual:private"]);
  await page.getByRole("button", { name: "Instant pick" }).click();
  await expect(page.locator("#winner-title")).toHaveText("Public Game");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Preview result to share" }).click();
  await expect(page.getByRole("button", { name: "Copy link" })).toBeDisabled();
  await page.getByLabel("I want to share this public content").check();
  const resultLink = await page.getByRole("textbox", { name: "Share link", exact: true }).inputValue();
  expect(decodePublicShare(new URL(resultLink).hash)).toEqual({ version: 1, kind: "result", game: { name: "Public Game" } });
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText(/Clipboard unavailable/)).toBeVisible();
  const downloadReady = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download text" }).click();
  expect((await downloadReady).suggestedFilename()).toBe("whatshouldiplay-share.txt");

  const recipient = await browser.newContext({ viewport: { width: 320, height: 844 }, serviceWorkers: "block" });
  const receiver = await recipient.newPage();
  await recipient.route("**/*", (route) => route.request().url().startsWith("http://127.0.0.1:") ? route.continue() : (outside.push(route.request().url()), route.abort()));
  await receiver.goto(resultLink);
  await expect(receiver.getByRole("dialog")).toHaveCount(0);
  expect(await receiver.evaluate(() => localStorage.getItem("pickagame.workspace.v2"))).toBeNull();
  await expect(receiver.getByRole("heading", { name: "Shared result" })).toBeVisible();
  await expect(receiver.locator(".public-game-card")).toContainText("Public Game");
  expect(await receiver.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await receiver.getByRole("button", { name: "Continue to Tonight" }).click();
  await receiver.getByRole("button", { name: "Skip" }).click();
  await expect(receiver.getByRole("heading", { name: /Your evening/ })).toBeVisible();
  expect(await receiver.evaluate(() => location.hash)).toBe("");
  const receiverData = await receiver.evaluate(() => JSON.stringify(localStorage));
  expect(receiverData).not.toContain("Private library canary");
  expect(receiverData).not.toContain("synthetic-key-canary");
  expect(receiverData).not.toContain("synthetic-token-canary");

  await page.getByRole("button", { name: "Close preview" }).click();
  await page.getByText("Create a reproducible challenge", { exact: true }).click();
  await page.getByLabel("Find titles").fill("Public");
  await page.getByRole("checkbox", { name: /Public Bonus/ }).check();
  await page.getByRole("checkbox", { name: /Public Game/ }).check();
  await page.getByLabel("Challenge seed").fill("2468");
  await page.getByRole("button", { name: "Preview challenge" }).click();
  await page.getByLabel("I want to share this public content").check();
  const challengeLink = await page.getByRole("textbox", { name: "Share link", exact: true }).inputValue();
  const challenge = decodePublicShare(new URL(challengeLink).hash);
  expect(challenge?.kind).toBe("challenge");
  if (challenge?.kind !== "challenge") throw new Error("Expected challenge");
  expect(challenge.games).toEqual([{ name: "Public Bonus" }, { name: "Public Game" }]);
  expect(challenge.seed).toBe(2468);
  await receiver.goto(challengeLink);
  await expect(receiver.getByRole("heading", { name: "A shared challenge" })).toBeVisible();
  await expect(receiver.locator(".public-game-card")).toContainText(challenge.games[challengeWinnerIndex(challenge)].name);
  await expect(receiver.locator(".public-challenge")).toContainText("lcg32-v1");
  await receiver.goto(new URL("/#share=INVALID!!", resultLink).toString());
  await expect(receiver.getByRole("heading", { name: "Invalid share link" })).toBeVisible();
  await receiver.getByRole("button", { name: "Continue to Tonight" }).click();
  await expect(receiver.getByRole("heading", { name: /Your evening/ })).toBeVisible();
  expect(outside).toEqual([]);
  await recipient.close();
});

test("pass-and-play group requires common confirmed capacity, crossplay and readiness, with bounded veto and reset", async ({ page }) => {
  const outside: string[] = [];
  await page.context().route("**/*", (route) => route.request().url().startsWith("http://127.0.0.1:") ? route.continue() : (outside.push(route.request().url()), route.abort()));
  await seed(page, [
    { id: "manual:group-a", name: "Group Alpha" },
    { id: "manual:group-b", name: "Group Bravo" },
    { id: "manual:group-c", name: "Group Charlie" },
  ], { "manual:group-a": { players: 2, platforms: ["windows"] }, "manual:group-b": { players: 2 } });
  const before = () => page.evaluate(() => localStorage.getItem("pickagame.workspace.v2"));
  await expect.poll(before).toContain("Group Alpha");
  const accepted = await before();
  const accordion = page.locator(".social-group > summary");
  await accordion.press("Enter");
  const group = page.locator(".social-group");
  await expect(group.getByText("0 common eligible games", { exact: true })).toBeVisible();
  await expect(group.getByRole("button", { name: "Pick for the group" })).toBeDisabled();
  await expect(group.getByText(/Confirm launcher, account and game compatibility/)).toBeVisible();
  await group.getByLabel("Find group titles").fill("Group");
  const people = group.locator(".group-person");
  const one = people.nth(0), two = people.nth(1);
  await one.getByLabel("Participant name").fill("Friend Canary A");
  await two.getByLabel("Participant name").fill("Friend Canary B");
  await two.getByRole("combobox", { name: "Platform", exact: true }).selectOption("mac");
  await one.getByText(/Own and can play/).click();
  await two.getByText(/Own and can play/).click();
  await one.getByRole("checkbox", { name: /Group Alpha/ }).check();
  await one.getByRole("checkbox", { name: /Group Bravo/ }).check();
  await one.getByRole("checkbox", { name: /Group Charlie/ }).check();
  await two.getByRole("checkbox", { name: /Group Alpha/ }).check();
  await two.getByRole("checkbox", { name: /Group Bravo/ }).check();
  await expect(two.getByText(/Provider lists another platform/)).toBeVisible();
  await expect(group.getByText("0 common eligible games", { exact: true })).toBeVisible();
  await expect(group.locator(".group-pool-summary")).toContainText("2 lack cross-platform confirmation");
  const capacities = group.locator(".group-capability-row");
  await capacities.filter({ hasText: "Group Alpha" }).getByLabel("Cross-platform play confirmed for this group").check();
  await capacities.filter({ hasText: "Group Bravo" }).getByLabel("Cross-platform play confirmed for this group").check();
  await expect(group.getByText("2 common eligible games", { exact: true })).toBeVisible();
  const ready = async () => {
    await people.nth(0).getByLabel("Ready and consent to the group draw").check();
    await people.nth(1).getByLabel("Ready and consent to the group draw").check();
  };
  await ready();
  await group.getByRole("button", { name: "Pick for the group" }).click();
  await expect(group.locator(".group-result")).toContainText("Group Alpha");
  await expect(group.locator(".group-result")).toContainText("50.0%");
  await group.getByRole("button", { name: "Public veto (2 left)" }).click();
  await expect(group.getByRole("button", { name: "Pick for the group" })).toBeDisabled();
  await ready();
  await group.getByRole("button", { name: "Pick for the group" }).click();
  await expect(group.locator(".group-result")).toContainText("Group Bravo");
  await expect(group.locator(".group-result")).toContainText("100.0%");
  await group.getByRole("button", { name: "Public veto (1 left)" }).click();
  await expect(group.getByText("0 common eligible games", { exact: true })).toBeVisible();
  await group.getByRole("button", { name: "Reset local group" }).click();
  await expect(group.getByText("0 common eligible games", { exact: true })).toBeVisible();
  await group.getByRole("button", { name: "Add participant" }).click();
  await expect(people).toHaveCount(3);
  await people.nth(2).getByRole("button", { name: "Remove participant" }).click();
  await expect(people).toHaveCount(2);
  await page.setViewportSize({ width: 320, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await group.getByRole("button", { name: "End group session" }).click();
  await expect(group).not.toHaveAttribute("open");
  expect(await before()).toBe(accepted);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("Friend Canary");
  expect(outside).toEqual([]);
});

test("removing a participant requires fresh crossplay evidence and consent for the remaining group", async ({ page }) => {
  await seed(page, [{ id: "manual:group-coop", name: "Group Co-op" }]);
  const group = page.locator(".social-group");
  await group.locator(":scope > summary").press("Enter");
  const add = group.getByRole("button", { name: "Add participant" });
  await add.click();
  const people = group.locator(".group-person");
  await people.nth(2).getByRole("combobox", { name: "Platform", exact: true }).selectOption("mac");
  await group.getByLabel("Find group titles").fill("Group Co-op");
  for (const person of await people.all()) {
    await person.getByText(/Own and can play/).click();
    await person.getByRole("checkbox", { name: /Group Co-op/ }).check();
  }
  const limit = group.getByLabel("Maximum simultaneous players");
  const crossplay = group.getByLabel("Cross-platform play confirmed for this group");
  const consent = group.getByLabel("Ready and consent to the group draw");
  const draw = group.getByRole("button", { name: "Pick for the group" });
  await limit.fill("3");
  await crossplay.check();
  for (const checkbox of await consent.all()) await checkbox.check();
  await draw.click();
  await expect(group.locator(".group-result")).toContainText("Group Co-op");

  await people.nth(1).getByRole("button", { name: "Remove participant" }).click();
  await expect(people).toHaveCount(2);
  await expect(group.locator(".group-result")).toHaveCount(0);
  await expect(limit).toHaveValue("3");
  await expect(crossplay).not.toBeChecked();
  await expect(group.locator(".group-pool-summary")).toContainText("1 lacks cross-platform confirmation");
  for (const checkbox of await consent.all()) await expect(checkbox).not.toBeChecked();
  await crossplay.check();
  await consent.first().check();
  await expect(draw).toBeDisabled();
  await consent.last().check();
  await expect(draw).toBeEnabled();

  await add.click();
  await expect(people.nth(1).getByLabel("Participant name")).toHaveValue("Player 3");
  await expect(people.nth(2).getByLabel("Participant name")).toHaveValue("Player 4");
  await expect(draw).toBeDisabled();
});
