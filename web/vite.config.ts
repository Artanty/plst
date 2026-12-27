/// <reference types="vitest/config" />
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import dotenv from 'dotenv';
import { defineConfig } from 'vite';

// PRJ_PLST_BACK_URL / PRJ_PLST_FEAT_URL come from web/.env at BUILD time (the established
// frontend convention: dotenv, no VITE_ prefixes; names follow the safe api v2 `PRJ_<PROJECT>_`
// project_data rows). Dev default points straight at the backend (vite proxy in back/.env
// runs on 3218; the backend answers cross-origin via `origin: true` in back/src/server.ts).
// PLST_API/YAUM_API still override the DEV proxy target below. Legacy unprefixed names
// (BACK_URL / FEAT_BACK_URL) stay as fallbacks until every slave .env carries the v2 rows.
// Under vitest, drop them BEFORE dotenv runs (dotenv never overrides existing vars):
// vitest mirrors process.env into import.meta.env, and specs must not depend on the
// developer's local rows.
if (process.env.VITEST) {
  process.env.PRJ_PLST_BACK_URL = '';
  process.env.PRJ_PLST_FEAT_URL = '';
  process.env.PRJ_AU_BACK_URL = '';
  process.env.PRJ_THRU_URL = '';
  process.env.BACK_URL = '';
  process.env.FEAT_BACK_URL = '';
}
dotenv.config();

/**
 * The version a DEV server shows in the version badge (import.meta.env.TAG_VERSION).
 *
 * Prod builds must ship exactly what CI seds into src/config.ts, so this is defined for
 * `vite dev` only: TAG_VERSION from the environment if set, else the repo's current git
 * describe (`v1.0.14.0.0.17` — the nearest tag; the `-<commits>-g<sha>` tail is stripped, it
 * only adds noise in a corner badge).
 */
function devTagVersion(): string {
  // `-2-gbf34827` → gone; a leading `v` → gone too (the deploy-info element adds its own,
  // and prod's injected TAG_VERSION carries no prefix — `1.0.16.0.0.27`, not `v1.…`).
  const strip = (value: string) => value.replace(/-\d+-g[0-9a-f]{4,}$/, '').replace(/^v/, '');
  if (process.env.TAG_VERSION) return strip(process.env.TAG_VERSION);
  try {
    return strip(
      execSync('git describe --tags --always', {
        cwd: new URL('..', import.meta.url).pathname,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
        .toString()
        .trim(),
    );
  } catch {
    return '';
  }
}

/** The version this build ships (the exact value define bakes below). */
function buildTagVersion(): string {
  return process.env.TAG_VERSION ?? devTagVersion();
}

export default defineConfig(({ command, mode }) => ({
  plugins: [
    react(),
    // feat `deploy-verify` (stat v3): the build writes dist/version.json so the stat-side
    // poll route can confirm the deployed web actually serves THIS tag. Spec:
    // feat/back/spec/deploy-verify.md — `{"tag_version": "<TAG_VERSION>"}`, cache-busted
    // by the poller via ?_= now.
    {
      name: 'write-version-json',
      closeBundle() {
        writeFileSync(
          new URL('./dist/version.json', import.meta.url),
          JSON.stringify({ tag_version: buildTagVersion() }),
        );
      },
    },
  ],
  // Dev and build bake the web/.env BACK_URL into the bundle (vitest emptied it above).
  // TAG_VERSION: an exported env var wins (CI can pin it), else the repo's git describe —
  // the deploy workflow no longer seds src/config.ts (the old "Inject TAG_VERSION" step
  // is gone), so without this a prod build ships '0.0.0.0' and version-display v4 stays
  // silent by design (found live on plist.twc1.net, 2026-11-14).
  define: {
    'import.meta.env.PRJ_PLST_BACK_URL': JSON.stringify(process.env.PRJ_PLST_BACK_URL ?? process.env.BACK_URL ?? ''),
    'import.meta.env.PRJ_PLST_FEAT_URL': JSON.stringify(process.env.PRJ_PLST_FEAT_URL ?? process.env.FEAT_BACK_URL ?? ''),
    'import.meta.env.PRJ_AU_BACK_URL': JSON.stringify(process.env.PRJ_AU_BACK_URL ?? ''),
    'import.meta.env.PRJ_THRU_URL': JSON.stringify(process.env.PRJ_THRU_URL ?? process.env.THRU_URL ?? ''),
    'import.meta.env.TAG_VERSION': JSON.stringify(process.env.TAG_VERSION ?? devTagVersion()),
  },
  server: {
    proxy: {
      // Fallback only: without BACK_URL the app talks same-origin ('' in config.ts), and
      // /api must still reach the backend in dev. PLST_API overrides the target.
      '/api': {
        target: process.env.PLST_API || process.env.YAUM_API || 'http://localhost:3218',
        changeOrigin: true,
        secure: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.spec.{ts,tsx}'],
    restoreMocks: true,
  },
}));
