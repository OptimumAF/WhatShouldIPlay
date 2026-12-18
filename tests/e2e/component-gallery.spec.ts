import { expect, test, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";

test.use({ serviceWorkers: "block", contextOptions: { reducedMotion: "reduce" } });

const fixture = readFileSync("tests/fixtures/component-gallery.html", "utf8");
const builtIndex = readFileSync("dist/index.html", "utf8");
const styles = builtIndex.match(/<link[^>]+rel="stylesheet"[^>]*>/g)?.join("\n");
if (!styles) throw new Error("Build the web app before running the component gallery.");
const gallery = fixture.replace(/<link data-app-css[^>]*>/g, "").replace("</head>", styles + "</head>");

async function openGallery(page: Page, theme: string, scheme: "light" | "dark" = "light", blockedFonts = false) {
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  await page.route("**/component-gallery.html", (route) => route.fulfill({ contentType: "text/html", body: gallery }));
  if (blockedFonts) await page.route("**/*.woff*", route => route.abort());
  await page.goto("/component-gallery.html");
  await page.locator("#theme").selectOption(theme);
  await page.evaluate(() => document.fonts.ready);
}

const measure = (page: Page, selector: string) => page.locator(selector).evaluateAll((elements) => {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const bytes = (value: string) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = value;
    ctx.fillRect(0, 0, 1, 1);
    return Array.from(ctx.getImageData(0, 0, 1, 1).data).map((v) => v / 255);
  };
  const composite = (foreground: number[], background: number[]) => {
    const alpha = foreground[3] + background[3] * (1 - foreground[3]);
    return [0, 1, 2].map((i) => alpha ? (foreground[i] * foreground[3] + background[i] * background[3] * (1 - foreground[3])) / alpha : 0).concat(alpha);
  };
  const surface = (element: Element | null): number[] => {
    if (!element) return [1,1,1,1];
    const color = bytes(getComputedStyle(element).backgroundColor);
    return color[3] === 1 ? color : composite(color, surface(element.parentElement));
  };
  const lum = (rgb: number[]) => rgb.slice(0, 3).map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
    .reduce((total, channel, index) => total + channel * [.2126,.7152,.0722][index], 0);
  const ratio = (fg: number[], bg: number[]) => {
    const one = lum(composite(fg, bg)), two = lum(bg);
    return Number(((Math.max(one, two) + .05) / (Math.min(one, two) + .05)).toFixed(2));
  };
  return elements.map((element) => {
    const css = getComputedStyle(element);
    const bg = surface(element);
    const adjacent = surface(element.parentElement);
    return {
      name: element.getAttribute("data-measure") ?? element.id,
      ratio: ratio(bytes(css.color), bg),
      border: ratio(bytes(css.borderTopColor), bg),
      startBorder: ratio(bytes(css.borderInlineStartColor), bg),
      boundary: Math.max(ratio(bg, adjacent), ratio(bytes(css.borderTopColor), adjacent)),
      focus: ratio(bytes(css.outlineColor), adjacent),
      outlineWidth: css.outlineWidth, outlineStyle: css.outlineStyle,
      background: css.backgroundColor, color: css.color,
    };
  });
});

for (const [theme, scheme] of [["light", "light"], ["dark", "dark"], ["high-contrast", "dark"], ["system", "light"], ["system", "dark"]] as const) {
  test(`component state gallery contrast, focus, hover and press in ${theme}/${scheme}`, async ({ page, browserName }, info) => {
    test.skip(browserName !== "chromium", "Computed gallery evidence uses Chromium.");
    await page.setViewportSize({ width: 1280, height: 960 });
    await openGallery(page, theme, scheme);
    const states = await measure(page, "[data-measure]");
    const interactive: Record<string, unknown>[] = [];
    for (const id of ["primary", "secondary", "selected", "brass", "gallery-help"]) {
      const button = page.locator("#" + id);
      await page.keyboard.press("Tab");
      await button.focus();
      const [focused] = await measure(page, "#" + id);
      expect.soft(focused.focus, id + " keyboard focus").toBeGreaterThanOrEqual(3);
      expect.soft(focused.outlineStyle).toBe("solid");
      expect.soft(parseFloat(focused.outlineWidth)).toBeGreaterThanOrEqual(2);
      await button.hover();
      const [hovered] = await measure(page, "#" + id);
      expect.soft(hovered.ratio, id + " hover").toBeGreaterThanOrEqual(4.5);
      const before = await button.boundingBox();
      await page.mouse.down();
      const [pressed] = await measure(page, "#" + id);
      const during = await button.boundingBox();
      expect.soft(pressed.ratio, id + " press").toBeGreaterThanOrEqual(4.5);
      expect.soft(Math.abs(during!.y - before!.y)).toBeLessThanOrEqual(2);
      await page.mouse.up();
      interactive.push({id, focus:focused.focus, hover:hovered.ratio, pressed:pressed.ratio});
    }
    for (const item of states) expect.soft(item.ratio, item.name).toBeGreaterThanOrEqual(4.5);
    for (const item of states.filter(({name}) => ["primary","secondary","selected","disabled","loading-button","help","field","select","error-field","disabled-field","brass"].includes(name))) {
      expect.soft(item.boundary, item.name + " control boundary").toBeGreaterThanOrEqual(3);
    }
    for (const item of states.filter(({name}) => name.startsWith("toast-") && name.endsWith("-surface"))) {
      expect.soft(item.startBorder, item.name + " state marker").toBeGreaterThanOrEqual(3);
    }
    const error = states.find((item) => item.name === "error-field")!;
    expect(error.border).toBeGreaterThanOrEqual(3);
    await expect(page.locator("#selected")).toHaveCSS("text-decoration-line", "underline");
    await expect(page.locator("#primary")).toHaveCSS("transform", "none");
    await expect(page.locator(".wheel")).toHaveCSS("transform", "none");
    await expect(page.locator(".mini-skeleton")).toHaveCSS("animation-name", "none");
    await page.locator("#open-dialog").press("Enter");
    await expect(page.locator("#result-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#open-dialog")).toBeFocused();
    await page.locator("#open-drawer").press("Enter");
    await expect(page.locator("#detail-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#open-drawer")).toBeFocused();
    await page.evaluate(() => window.scrollTo(0, 0));
    const screenshot = info.outputPath("gallery.png");
    await page.screenshot({path:screenshot, fullPage:true});
    await info.attach("computed contrast", { body: JSON.stringify({theme,scheme,states,interactive}, null, 2), contentType:"application/json" });
    writeFileSync(info.outputPath("contrast.json"), JSON.stringify({theme,scheme,states,interactive}, null, 2));
    console.log("gallery minimum text contrast", theme, scheme, Math.min(...states.map(item=>item.ratio)));
  });
}

test("grayscale depth and narrow 200% fallback-font controls stay usable", async ({ page, browserName }, info) => {
  test.skip(browserName !== "chromium", "Visual evidence uses Chromium.");
  await page.setViewportSize({width:1280,height:900});
  await openGallery(page, "light");
  await page.emulateMedia({ reducedMotion:"no-preference" });
  const action = page.locator("#primary");
  await action.hover();
  await page.waitForTimeout(180);
  const hover = await action.boundingBox();
  await page.mouse.down();
  await page.waitForTimeout(180);
  const active = await action.boundingBox();
  await page.mouse.up();
  expect(Math.abs(active!.y - hover!.y)).toBeLessThanOrEqual(2.1);
  await page.addStyleTag({content: "html { filter: grayscale(1); }"});
  await page.screenshot({path:info.outputPath("grayscale.png"),fullPage:true});
  await page.setViewportSize({width:320,height:844});
  await openGallery(page, "dark", "dark", true);
  await page.evaluate(() => {document.documentElement.style.fontSize = "200%";});
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const clipped = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("button,input,select")]
    .map(el => el instanceof HTMLInputElement && el.type === "checkbox" ? el.labels?.[0] ?? el : el)
    .filter(el=>el.getBoundingClientRect().width>0 && (el.getBoundingClientRect().right>innerWidth+1 || el.getBoundingClientRect().left < -1 || el.getBoundingClientRect().height < 43.9))
    .map(el=>[el.tagName,el.id,el.textContent]));
  expect(clipped).toEqual([]);
  await page.screenshot({path:info.outputPath("fallback-200.png"),fullPage:true});
  await page.locator("#open-dialog").press("Enter");
  await expect(page.locator("#result-dialog")).toBeVisible();
  await page.screenshot({path:info.outputPath("dialog-fallback-200.png")});
});


test("native styles resolve dark and contrast state tokens at the nested Dioxus theme host", async ({ page, browserName }, info) => {
  test.skip(browserName !== "chromium", "Rendered CSS parity uses Chromium.");
  const shared = readFileSync("shared/game-room.css", "utf8");
  const native = readFileSync("apps/desktop/src/desktop.css", "utf8");
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${shared}\n${native}</style><body>
  <main class="layout" data-theme="dark"><header class="room-header"><div class="room-brand"><strong data-measure="native-brand">WhatShouldIPlay</strong><span data-measure="native-muted">Game Room</span></div><nav><button class="nav-tab active">Tonight</button><button class="nav-tab">Library</button></nav></header>
  <section class="panel"><h2>Native states</h2><div class="button-row"><button id="native-primary" data-measure="native-primary">Pick my game</button><button class="ghost is-active" id="native-selected" data-measure="native-selected">Selected</button><button disabled data-measure="native-disabled">No eligible titles</button></div>
  <label>Game name <input aria-invalid="true" data-measure="native-field" value="Unknown"></label><p role="alert" data-measure="native-error">Enter a game name.</p><span class="source-chip" data-measure="native-chip">Manual library</span></section>
  <section class="wheel-stage"><p class="wheel-caption" data-measure="native-well">Draw from the current pool</p><div class="wheel-shell"><div class="wheel" style="--wheel-bg:conic-gradient(var(--slice-a) 0deg 180deg,var(--slice-b) 180deg 360deg);--rotation:0deg;--transition:none"></div><div class="wheel-hub"></div></div></section>
  <section class="winner"><strong data-measure="native-result">Orchard of stars</strong><p data-measure="native-result-detail">50% odds</p></section></main></body></html>`;
  await page.route("**/native-gallery.html", (route) => route.fulfill({ contentType:"text/html", body:html }));
  await page.setViewportSize({width:816,height:639});
  await page.goto("/native-gallery.html");
  for (const theme of ["light","dark","high-contrast"]) {
    await page.locator("main").evaluate((el, next) => el.setAttribute("data-theme", next),theme);
    const readings = await measure(page,"[data-measure]");
    for (const item of readings) expect.soft(item.ratio, theme+" "+item.name).toBeGreaterThanOrEqual(4.5);
    for (const id of ["native-primary","native-selected"]) {
      const button = page.locator("#"+id);
      await page.keyboard.press("Tab");
      await button.focus();
      expect.soft((await measure(page,"#"+id))[0].focus).toBeGreaterThanOrEqual(3);
      await button.hover();
      expect.soft((await measure(page,"#"+id))[0].ratio).toBeGreaterThanOrEqual(4.5);
    }
    await page.screenshot({path:info.outputPath("native-css-"+theme+".png"),fullPage:true});
    writeFileSync(info.outputPath("native-contrast-"+theme+".json"),JSON.stringify(readings,null,2));
  }
});
