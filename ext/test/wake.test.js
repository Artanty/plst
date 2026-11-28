// The vendored feat js-ext bundles (vendor/feat/*) are the extension's wake-up machinery:
// a snapdeploy backend asleep refuses with 503 / network errors until the platform wake
// API brings it up, and the popup routes its calls through the gate so one wake covers
// every request. These tests pin the behavior of the SHIPPED copies (not feat's repo —
// the point is that a stale or broken vendor sync is caught here).
const { test, expect } = require("@playwright/test");
const path = require("path");
const fs = require("fs");

const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const POPUP_JS = read("popup.js");
const SHIP_JS = read("ship.js");
const POPUP_HTML = read("popup.html");

test("the version badge is vendored, mounted, and fed the extension's own version", () => {
  // the bundle must load before popup.js sets the attribute
  const vd = POPUP_HTML.indexOf('src="vendor/feat/version-display.js"');
  expect(vd).toBeGreaterThanOrEqual(0);
  expect(vd).toBeLessThan(POPUP_HTML.indexOf('src="popup.js"'));
  expect(POPUP_HTML).toContain('<deploy-info project="plst" namespace="ext">');
  // position:static override — the shadow :host is fixed bottom-right, useless in a popup
  expect(POPUP_HTML).toMatch(/deploy-info\s*\{\s*position:\s*static/);
  // the version travels from the manifest at runtime, via setAttribute (attrs, not props)
  expect(POPUP_JS).toContain('document.querySelector("deploy-info")?.setAttribute("version", chrome.runtime.getManifest().version)');
});

test("popup loads config.js (build-time envs) before everything that reads it", () => {
  const config = POPUP_HTML.indexOf('src="config.js"');
  expect(config).toBeGreaterThanOrEqual(0);
  expect(config).toBeLessThan(POPUP_HTML.indexOf('src="vendor/feat/wake-up.js"'));
  expect(config).toBeLessThan(POPUP_HTML.indexOf('src="ship.js"'));
});

test("popup loads the vendored bundles before its own code, wake-up first", () => {
  const wake = POPUP_HTML.indexOf('src="vendor/feat/wake-up.js"');
  const gate = POPUP_HTML.indexOf('src="vendor/feat/http-gate.js"');
  const ship = POPUP_HTML.indexOf('src="ship.js"');
  const popup = POPUP_HTML.indexOf('src="popup.js"');
  expect(wake).toBeGreaterThanOrEqual(0);
  // http-gate's recover calls featWakeUp directly — it must exist by then.
  expect(wake).toBeLessThan(gate);
  expect(gate).toBeLessThan(ship);
  expect(gate).toBeLessThan(popup);
});

test("popup routes its calls through the gate with 503 + NETWORK rules", () => {
  expect(POPUP_JS).toContain('globalThis.featGate?.request(url, init) ?? fetch(url, init)');
  expect(POPUP_JS).toContain('{ on: "ERROR", trigger: 503 }');
  expect(POPUP_JS).toContain('{ on: "NETWORK" }');
  // the recovery target follows the popup's current server, not the build-time default
  expect(POPUP_JS).toContain("FEAT_GATE_CONFIG.recovery.target = base()");
});

test("ship.js joins a wake when a send fails instead of burning its backoff blind", () => {
  expect(SHIP_JS).toContain("featWakeUp?.wakeServer(server()).catch");
  const ms = Number(/TIMEOUT_MS = ([0-9_]+)/.exec(SHIP_JS)[1].replace(/_/g, ""));
  // 4s never survived a cold start; the wake needs a window that a waking backend can answer in
  expect(ms).toBeGreaterThanOrEqual(15_000);
});

// The vendored copies must expose the js-ext contract the wiring above relies on.
test("vendored bundles expose featWakeUp + featGate", async () => {
  const ctx = await (await chromium()).newContext();
  // evaluate the bundles in a page so their IIFEs run against a real globalThis
  await ctx.addInitScript({ path: path.join(__dirname, "..", "vendor", "feat", "wake-up.js") });
  await ctx.addInitScript({ path: path.join(__dirname, "..", "vendor", "feat", "http-gate.js") });
  const page = await ctx.newPage();
  await page.goto("about:blank");
  const api = await page.evaluate(() => ({
    wake: typeof globalThis.featWakeUp?.wakeServer,
    gate: typeof globalThis.featGate?.request,
  }));
  expect(api.wake).toBe("function");
  expect(api.gate).toBe("function");
  await ctx.close();
});

async function chromium() {
  const { chromium: c } = require("@playwright/test");
  return c.launch();
}
