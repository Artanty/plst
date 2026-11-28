#!/usr/bin/env node
/**
 * Vendor the js-ext feature bundles from the feat project into ext/vendor/feat/.
 *
 * feat (../feat) is the CANONICAL home: specs in feat/back/spec/, implementations in
 * feat/back/features/<feature>/v2/js-ext/, contract tests in feat/back/test/. Never
 * edit the vendored copies in place — edit feat, then re-run `npm run features:sync`.
 *
 * MV3 CSP (script-src 'self') forbids loading bundles from the feat host at runtime,
 * so the extension ships copies — same pattern as back/'s py vendoring
 * (back/scripts/sync_features.py).
 */
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const FEAT_DIR = process.env.FEAT_DIR ?? join(ROOT, "..", "..", "..", "feat");
const DEST = join(ROOT, "..", "vendor", "feat");

const VENDOR = {
  "wake-up": "wake-up.js",
  "http-gate": "http-gate.js",
};

// Single-file vendors with an explicit relative path inside feat. version-display:
// index.js only — without a `manifest` attribute the shell never fetches render.js
// and renders with its built-in fallback (identical markup), so one file is enough.
const VENDOR_SINGLE = {
  "version-display/v4/js-web/index.js": "version-display.js",
};

mkdirSync(DEST, { recursive: true });
for (const [feature, file] of Object.entries(VENDOR)) {
  const src = join(FEAT_DIR, "back", "features", feature, "v2", "js-ext", "index.js");
  const dst = join(DEST, file);
  copyFileSync(src, dst);
  console.log(`vendored ${feature}/v2/js-ext -> ${dst}`);
}
for (const [rel, file] of Object.entries(VENDOR_SINGLE)) {
  const src = join(FEAT_DIR, "back", "features", rel);
  const dst = join(DEST, file);
  copyFileSync(src, dst);
  console.log(`vendored ${rel} -> ${dst}`);
}
