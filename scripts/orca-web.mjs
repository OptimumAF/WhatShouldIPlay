import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync, statSync, openSync, readSync, closeSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";

// The CI path requires an actual desktop, Orca, and its debug speech stream.
// --keyboard-only is a separate local functional check; it never reports speech.
const keyboardOnly = process.argv.includes("--keyboard-only");
const output = process.env.WSIP_ORCA_EVIDENCE;
if (!output) throw new Error("Set WSIP_ORCA_EVIDENCE to a disposable evidence directory.");
mkdirSync(output, { recursive: true });
const debugPath = join(output, "orca-debug.log");
if (!keyboardOnly && !process.env.DISPLAY) throw new Error("No X11 display for the Orca journey.");
const base = new URL(process.env.WSIP_ORCA_PREVIEW_URL ?? "http://127.0.0.1:4173").origin;
if (new URL(base).hostname !== "127.0.0.1") throw new Error("Use a loopback production preview.");
const feed = JSON.parse(readFileSync(new URL("../tests/fixtures/top-games-identity.json", import.meta.url), "utf8"));
feed.generatedAt = new Date().toISOString();
for (const source of Object.values(feed.sources)) {
  source.fetchedAt = feed.generatedAt;
  source.attemptedAt = feed.generatedAt;
  source.status = "fresh";
}

let failedFeed = false;
let feedRequests = 0;
const evidence = { mode: keyboardOnly ? "keyboard-only, no speech verification" : "X11 keyboard, real Orca speech-dispatcher log", checkpoints: [] };
const speechFailures = [];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const mark = () => keyboardOnly ? 0 : statSync(debugPath).size;
const normalize = text => text.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();

function speechSince(offset) {
  const size = statSync(debugPath).size;
  if (size < offset || size - offset > 16 * 1024 * 1024) {
    throw new Error("Orca debug stream was truncated or exceeded the checkpoint limit.");
  }
  const bytes = Buffer.alloc(size - offset);
  const handle = openSync(debugPath, "r");
  let length;
  try { length = readSync(handle, bytes, 0, bytes.length, offset); }
  finally { closeSync(handle); }
  // Orca 46.x emits these records when invoking the real speech backend.
  // Exclude raw accessibility events, key echo, and app-supplied DOM text.
  return Array.from(bytes.subarray(0, length).toString("utf8").matchAll(
    /^\d\d:\d\d:\d\d\.\d+ - SPEECH DISPATCHER: Speaking '([^\r\n]*)' as (string|char|key)\r?$/gm,
  )).filter(match => match[2] === "string").map(match => match[1].trim());
}

function persist() {
  writeFileSync(join(output, "journey.json"), JSON.stringify(evidence, null, 2) + "\n");
}

async function speech(label, offset, required) {
  if (keyboardOnly) {
    evidence.checkpoints.push({ label, speech: "not run" });
    persist();
    return;
  }
  const matches = utterances => {
    const text = normalize(utterances.join(" "));
    return required.every(expected => expected instanceof RegExp ? expected.test(text) : text.includes(normalize(expected)));
  };
  const deadline = Date.now() + 8000;
  let utterances = speechSince(offset);
  while (!matches(utterances) && Date.now() < deadline) {
    await pause(250);
    utterances = speechSince(offset);
  }
  const passed = matches(utterances);
  evidence.checkpoints.push({ label, matched: passed, expected: required.map(String), utterances });
  persist();
  console.log(`${passed ? "PASS" : "FAIL"} Orca: ${label}`);
  if (!passed) speechFailures.push(label);
}

const browser = await chromium.launch({
  headless: keyboardOnly,
  args: ["--force-renderer-accessibility", "--disable-background-networking"],
});
const context = await browser.newContext({
  locale: "en-US",
  reducedMotion: "reduce",
  viewport: { width: 1280, height: 800 },
  serviceWorkers: "block",
});
const page = await context.newPage();
await context.route("**/*", route => {
  const url = new URL(route.request().url());
  if (url.origin !== base) return route.abort("blockedbyclient");
  if (url.pathname.endsWith("/data/top-games.json")) {
    feedRequests += 1;
    return failedFeed ? route.abort("failed") : route.fulfill({ json: feed });
  }
  return route.continue();
});

const button = name => page.getByRole("button", { name, exact: true });
const tab = name => page.getByRole("tab", { name, exact: true });
const xkey = { Enter: "Return", Space: "space", Escape: "Escape", Tab: "Tab" };
async function key(name) {
  if (keyboardOnly) await page.keyboard.press(name);
  else execFileSync("xdotool", ["key", "--clearmodifiers", xkey[name] ?? name]);
}
async function type(text) {
  for (const [index, line] of text.split("\n").entries()) {
    if (index) await key("Enter");
    if (keyboardOnly) await page.keyboard.type(line);
    else execFileSync("xdotool", ["type", "--clearmodifiers", "--delay", "42", "--", line]);
  }
}
async function focus(locator, label, spoken = label) {
  const offset = mark();
  if (await locator.evaluate(element => element === document.activeElement)) {
    await key("Tab");
    await expect(locator).not.toBeFocused();
    // Allow the reader to process the intervening focus change rather
    // than coalescing two transitions onto the same Retry button.
    if (!keyboardOnly) await pause(500);
  }
  await locator.focus();
  await expect(locator).toBeFocused();
  await speech(label, offset, [spoken]);
  await expect(locator).toBeFocused();
}
async function activate(locator, label) {
  await focus(locator, `Focus ${label}`, label);
  const offset = mark();
  await key("Enter");
  return offset;
}
async function chooseCategory(id, label, checkSpeech) {
  const checkbox = page.locator("#" + id);
  const summary = checkbox.locator("xpath=ancestor::details[1]/summary");
  await summary.focus();
  if (!keyboardOnly) await pause(250);
  await key("Enter");
  await expect(checkbox).toBeVisible();
  if (checkSpeech) await focus(checkbox, `Focus ${label} checkbox`, label === "Single-player" ? /single[- ]player/ : label);
  else { await checkbox.focus(); if (!keyboardOnly) await pause(250); }
  const offset = mark();
  await key("Space");
  await expect(checkbox).toBeChecked();
  if (checkSpeech) await speech(`Toggle ${label}`, offset, [/(?<!not )\bchecked\b/]);
  await summary.focus();
  if (!keyboardOnly) await pause(250);
  await key("Enter");
}

const count = page.getByTestId("catalog-result-count");
const details = name => button("Details for " + name);

try {
  await page.goto(base);
  await page.bringToFront();
  if (!keyboardOnly) {
    const title = await page.title();
    let windowTitle = "";
    for (let attempt = 0; attempt < 20 && !windowTitle.includes(title); attempt += 1) {
      windowTitle = execFileSync("xdotool", ["getactivewindow", "getwindowname"], { encoding: "utf8" }).trim();
      if (!windowTitle.includes(title)) await pause(250);
    }
    if (!title || !windowTitle.includes(title)) throw new Error("The active X11 window is not the web application.");
    evidence.activeWindow = windowTitle;
    evidence.chromium = browser.version();
  }

  // Fresh, account-free entry. Tab traversal from the input is an actual key,
  // and later checkpoint focus positioning does not invoke control actions.
  const starter = page.locator("#starter-list");
  await expect(starter).toBeVisible();
  if (!keyboardOnly) {
    // Orca can still be reading the page summary when the input mounts.
    // Interrupt continuous reading, then enter the field from the next
    // focus target. Keep the normal focus and typing speech enabled.
    await pause(1500);
    await key("Control_L");
    await pause(300);
    if (await starter.evaluate(element => document.activeElement === element)) {
      await key("Tab");
      await pause(200);
    }
  }
  const landingOffset = mark();
  await starter.focus();
  await expect(starter).toBeFocused();
  await speech("Starter title entry", landingOffset, ["Paste titles"]);
  await type("Orca Alpha, Orca Beta, Orca Gamma");
  await expect(starter).toHaveValue("Orca Alpha, Orca Beta, Orca Gamma");
  let offset = mark();
  await key("Tab");
  await expect(button("Use my list")).toBeFocused();
  await speech("Tab to starter confirmation", offset, ["Use my list"]);
  await key("Enter");
  await expect(starter).toHaveCount(0);
  await expect(page.locator(".wheel-label")).toHaveCount(3);
  await expect(button("Pick my game")).toBeFocused();

  await activate(tab("Library"), "Library");
  const manual = page.locator("#manual-input");
  await expect(manual).toBeVisible();
  await focus(manual, "Manual title entry", "Manual List");
  await type("Orca Delta");
  offset = await activate(button("Add Games"), "Add Games");
  await expect(details("Orca Delta")).toBeVisible();
  await speech("Added manual title count", offset, [await count.innerText()]);

  const tools = page.getByText("Manual library tools", { exact: true });
  await activate(tools, "Manual library tools");
  const paste = page.locator(".catalog-management textarea");
  await focus(paste, "Batch paste entry", "Paste titles");
  await type("Orca Nova\nOrca Quasar\nOrca Quasar");
  await expect(paste).toHaveValue("Orca Nova\nOrca Quasar\nOrca Quasar");
  await activate(button("Preview paste"), "Preview paste");
  await expect(page.getByText(/3 titles, 1 duplicate name\b|3 titles, 1 duplicate names\b/)).toBeVisible();
  offset = await activate(button("Add previewed titles"), "Add previewed titles");
  await expect(details("Orca Nova")).toBeVisible();
  await expect(details("Orca Quasar")).toBeVisible();
  await speech("Batch import count", offset, [await count.innerText()]);
  offset = await activate(button("Undo last manual edit"), "Undo last manual edit");
  await expect(details("Orca Nova")).toHaveCount(0);
  await expect(details("Orca Quasar")).toHaveCount(0);
  await expect(details("Orca Delta")).toBeVisible();
  await expect(page.getByText("Last library edit undone.")).toBeVisible();
  await speech("Undo confirmation", offset, ["Last library edit undone"]);

  await activate(details("Orca Alpha"), "Details for Orca Alpha");
  const dialog = page.getByRole("dialog", { name: "Details for Orca Alpha" });
  await expect(dialog).toBeVisible();
  await chooseCategory("game-edit-genre-shooter", "Shooter", false);
  await chooseCategory("game-edit-mode-single-player", "Single-player", false);
  await key("Escape");
  await expect(dialog).toHaveCount(0);
  await activate(tab("Settings"), "Settings");
  await activate(page.locator(".settings-section-switcher").getByRole("tab", { name: "Rules" }), "Rules");
  const cooldown = page.locator(".cooldown-control input");
  await focus(cooldown, "Cooldown setting", "Cooldown spins");
  await key("Home");
  await expect(cooldown).toHaveValue("0");
  await activate(tab("Tonight"), "Tonight");
  await chooseCategory("tonight-genre-shooter", "Shooter", true);
  await expect(page.locator(".wheel-label")).toHaveCount(1);
  await chooseCategory("tonight-mode-single-player", "Single-player", true);
  await expect(page.locator(".wheel-label")).toHaveCount(1);
  const unknown = page.getByLabel("Include unknown categories");
  await focus(unknown, "Unknown-category inclusion", "Include unknown categories");
  offset = mark();
  await key("Space");
  await expect(unknown).toBeChecked();
  await expect(page.locator(".wheel-label")).toHaveCount(4);
  await speech("Unknown-category recovery", offset, ["4 eligible games"]);
  await key("Space");
  await expect(unknown).not.toBeChecked();
  await expect(page.locator(".wheel-label")).toHaveCount(1);

  offset = await activate(button("Instant pick"), "Instant pick");
  await expect(page.locator("#winner-title")).toHaveText("Orca Alpha");
  const odds = await page.locator(".winner-moment-grid strong").first().innerText();
  evidence.winner = { title: "Orca Alpha", odds };
  await speech("Committed winner and odds", offset, ["Orca Alpha", "odds", /100(?:[.,]0+)?\s*(?:%|percent)/]);
  await key("Escape");
  await expect(button("Instant pick")).toBeFocused();

  // Chromium's real online/offline state and a failed/successful local feed.
  // The route uses synthetic bundled data; no credentials or real network feed.
  offset = mark();
  await context.setOffline(true);
  await expect(page.getByText(/Offline\. Saved manual games remain available\./)).toBeVisible();
  await speech("Offline manual-library recovery", offset, ["Offline", "Saved manual games remain available"]);
  await context.setOffline(false);
  await expect(page.getByText(/Offline\. Saved manual games remain available\./)).toHaveCount(0);
  await activate(tab("Settings"), "Settings");
  await activate(page.locator(".settings-section-switcher").getByRole("tab", { name: "Sources" }), "Sources");
  failedFeed = true;
  const requestsBeforeFailure = feedRequests;
  offset = await activate(button("Retry latest feed"), "Retry latest feed");
  await expect(page.getByText("Couldn’t refresh trends. Saved games remain available.")).toBeVisible({ timeout: 20000 });
  expect(feedRequests).toBeGreaterThan(requestsBeforeFailure);
  await speech("Feed failure and local data retained", offset, ["Couldn't refresh trends", "Saved games remain available"]);
  failedFeed = false;
  // The disabled retry button can surrender DOM focus while Orca still
  // tracks it. Revisit the active section before navigating back to retry.
  await focus(page.locator(".settings-section-switcher").getByRole("tab", { name: "Sources" }), "Sources after failure", "Sources");
  const requestsBeforeRecovery = feedRequests;
  await activate(button("Retry latest feed"), "Retry latest feed");
  await expect(page.getByText("Couldn’t refresh trends. Saved games remain available.")).toHaveCount(0);
  await expect(button("Retry latest feed")).toBeEnabled();
  expect(feedRequests).toBeGreaterThan(requestsBeforeRecovery);
  const source = page.locator(".source-card").filter({ hasText: "SteamDB" });
  await expect(source).toContainText("Fresh");
  await focus(source.locator("input"), "Recovered source health", /steamdb.*fresh/);
  await activate(tab("Library"), "Library");
  await expect(details("Orca Delta")).toBeVisible();
  await expect(details("Orca Alpha")).toBeVisible();
  evidence.functionalJourney = "passed";
  await page.screenshot({ path: join(output, "final-library.png"), fullPage: true });
} catch (error) {
  evidence.functionalJourney = "failed";
  evidence.error = error instanceof Error ? error.stack : String(error);
  await page.screenshot({ path: join(output, "failure.png"), fullPage: true }).catch(() => {});
  throw error;
} finally {
  evidence.speechFailures = speechFailures;
  persist();
  await browser.close();
}
if (speechFailures.length) throw new Error("Missing Orca speech checkpoints: " + speechFailures.join(", "));
