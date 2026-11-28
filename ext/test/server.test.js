// Which backend the extension talks to, and the buttons that change it. These are static-file
// assertions rather than browser ones on purpose: the failure they guard against is a default or a
// button drifting out of sync with each other, which no amount of driving the popup would catch —
// the popup would simply keep talking to a server nobody meant, which is the exact bug class this
// whole feature exists to make visible.
const { test, expect } = require("@playwright/test");
const path = require("path");
const fs = require("fs");

const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const POPUP_JS = read("popup.js");
const SHIP_JS = read("ship.js");
const POPUP_HTML = read("popup.html");
const MANIFEST = JSON.parse(read("manifest.json"));

// The one URL everything must agree on. popup.js and ship.js each keep their own copy of the
// default (ship.js deliberately does not import from popup.js — it also runs on pagehide), so a
// disagreement between the two is silent and only shows up as logs shipping to the wrong host.
const SNAP = "https://baltrams-delivery-39717.containers.snapdeploy.app";
const RENDER = "https://evidence-qulg.onrender.com";
const LOCAL = "http://localhost:3218";

test("the default backend is the snapdeploy instance, in popup.js and ship.js alike", () => {
  // The default = generated config.js (.env → PLST_BACK_URL, build-time) with a literal
  // fallback; the two files must keep the SAME pair so logs and imports can't diverge.
  const PAIR = 'PLST_EXT_CONFIG?.backUrl ?? "https://baltrams-delivery-39717.containers.snapdeploy.app"';
  expect(POPUP_JS).toContain(PAIR);
  expect(SHIP_JS).toContain(PAIR);
  // The old default must be gone, not merely no longer first: a leftover 127.0.0.1:8000 in
  // ship.js would ship logs to a server that is not running.
  expect(POPUP_JS).not.toContain("127.0.0.1:8000");
  expect(SHIP_JS).not.toContain("127.0.0.1:8000");
});

test("popup.html's placeholder and help text match the default", () => {
  // A placeholder naming a different host than the code uses is how someone ends up typing the
  // URL that is already the default, or believing the field is broken.
  expect(POPUP_HTML).toContain(`placeholder="${SNAP}"`);
  expect(POPUP_HTML).toContain(`Default ${SNAP}`);
});

test("the manifest statically grants the default backend's host and the wake APIs", () => {
  // Without this, the very first import against the default asks for a permission grant, and a
  // denial reads as "the server is down". localhost/127.0.0.1 are static too — the extension is
  // useless without reaching a backend at all. snapdeploy.dev / containers.somdip.dev are the
  // platform wake APIs the vendored wake-up bundle POSTs before polling a sleeping container.
  expect(MANIFEST.host_permissions).toContain(`${SNAP}/*`);
  expect(MANIFEST.host_permissions).toContain("https://snapdeploy.dev/*");
  expect(MANIFEST.host_permissions).toContain("https://containers.somdip.dev/*");
  expect(MANIFEST.host_permissions).toContain("http://localhost/*");
  expect(MANIFEST.host_permissions).toContain("http://127.0.0.1/*");
  // Other https hosts stay opt-in — the extension must not ask for the whole web at install time.
  expect(MANIFEST.optional_host_permissions).toContain("https://*/*");
});

test("all quick-set buttons exist and their URLs are the ones popup.js saves", () => {
  // The buttons are the only non-typed path to the right URL, so a dead id (renamed in the HTML,
  // not in the JS) leaves them silently doing nothing.
  expect(POPUP_HTML).toContain('id="setSnap"');
  expect(POPUP_HTML).toContain('id="setRender"');
  expect(POPUP_HTML).toContain('id="setLocal"');
  expect(POPUP_JS).toContain(`url: "${SNAP}"`);
  expect(POPUP_JS).toContain(`url: "${RENDER}"`);
  expect(POPUP_JS).toContain(`url: "${LOCAL}"`);
});

test("the popup renders the get-updates status line and waits long enough for a cold start", () => {
  // Render's free instance cold-starts from asleep and can take tens of seconds. A short timeout
  // would report a healthy backend as dead, which is worse than waiting: it sends people chasing
  // a server that is merely waking up.
  const html = read("popup.html");
  expect(html).toContain('id="serverStatus"');
  expect(POPUP_JS).toMatch(/GET_UPDATES_TIMEOUT_MS\s*=\s*([0-9_]+)/);
  const ms = Number(/GET_UPDATES_TIMEOUT_MS\s*=\s*([0-9_]+)/.exec(POPUP_JS)[1].replace(/_/g, ""));
  expect(ms).toBeGreaterThanOrEqual(60_000);
  // and the check really is wired to the backend's own endpoint, at popup open
  expect(POPUP_JS).toContain("/api/get-updates");
  expect(POPUP_JS).toContain("void checkBackend();");
});
