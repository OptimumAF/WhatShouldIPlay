import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const css = readFileSync("shared/game-room.css", "utf8");
const luminance = (hex: string) => {
  const digits = hex.length === 4 ? hex.slice(1).replace(/./g, "$&$&") : hex.slice(1);
  return digits.match(/../g)!.map((pair) => parseInt(pair, 16) / 255)
    .map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
    .reduce((total, v, index) => total + v * [.2126, .7152, .0722][index], 0);
};

for (const theme of ["light", "dark", "high-contrast"]) {
  test("Game Room contrast on " + theme, () => {
    const tokens = new Map<string, number>();
    for (const mode of ["light", theme]) {
      const rules = css.split('[data-theme="' + mode + '"]')[1].split("}")[0];
      for (const [, key, color] of rules.matchAll(/--([a-z-]+): (#[a-f0-9]+);/g)) tokens.set(key, luminance(color));
    }
    const check = (a: string, b: string, minimum = 4.5) => {
      const [dark, light] = [tokens.get(a)!, tokens.get(b)!].sort((x, y) => x - y);
      const ratio = (light + .05) / (dark + .05);
      assert.ok(ratio >= minimum, theme + " " + a + "/" + b + " " + ratio);
    };
    for (const bg of ["paper", "canvas"]) {
      for (const fg of ["ink", "muted", "brand", "sage", "danger", "focus"]) check(fg, bg);
      check("border", bg, 3);
    }
    for (const bg of ["action", "action-hover", "action-pressed"]) check("on-action", bg);
    for (const bg of ["control-hover", "control-pressed"]) {
      check("ink", bg); check("brand", bg);
    }
    for (const bg of ["brass", "brass-hover", "brass-pressed"]) check("on-brass", bg);
    check("on-well", "well");
    check("on-brass", "brass");
    for (const s of "abcdef") check("ace".includes(s) ? "slice-light" : "slice-dark", "slice-" + s);
  });
}
