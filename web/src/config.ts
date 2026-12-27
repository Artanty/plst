/**
 * Where the API lives — resolution order (see `apiBase()`):
 *
 * 1. THIS constant — the deploy workflow's sed may overwrite the line below with the real
 *    backend origin ("Inject BACK_URL into src/config.ts" step). The
 *    `export const API_BASE = '...';` line format is load-bearing: the sed pattern matches it
 *    exactly, so do not restructure that line.
 * 2. `import.meta.env.PRJ_PLST_BACK_URL` — build-time value from `web/.env` (dotenv via
 *    `vite.config.ts`, ALL modes; safe api v2 `PRJ_PLST_*` naming, legacy `BACK_URL`
 *    accepted as fallback during the v2 transition). Dev default: `http://localhost:3218`.
 *    On deploy the slave-repo `.env` carries the row and the build bakes it in — no manual step.
 * 3. `''` — same-origin: `/api/...` goes to the origin serving this page (vite dev proxy /
 *    reverse proxy).
 *
 * The backend answers cross-origin requests (`origin: true` in `back/src/server.ts`).
 * Consumers use `apiBase()`; `http.ts` normalizes the result through `normalizeBase()`
 * (scheme-less or `http:`-without-`//` typos still end up as a proper absolute URL).
 */
export const API_BASE = '';

/** The effective API origin: CI sed > web/.env PRJ_PLST_BACK_URL (legacy BACK_URL) > same-origin. */
export function apiBase(): string {
  if (API_BASE) return API_BASE;
  const v2 = (import.meta.env.PRJ_PLST_BACK_URL as string | undefined) ?? '';
  return v2 || ((import.meta.env.BACK_URL as string | undefined) ?? '') || '';
}

/**
 * The feat host for pre-backend features — build-time only (web/.env PRJ_PLST_FEAT_URL,
 * legacy FEAT_BACK_URL fallback).
 *
 * The backend cannot serve `/api/features` before it is awake, so slots that must load
 * at boot regardless of the backend (app-init → wake-up) get their bundle URL baked in
 * from here, not from the backend config. Empty string = no bootstrap features.
 */
export function featBaseUrl(): string {
  const v2 = (import.meta.env.PRJ_PLST_FEAT_URL as string | undefined) ?? '';
  const url = v2 || ((import.meta.env.FEAT_BACK_URL as string | undefined) ?? '');
  return url.replace(/\/+$/, '');
}

/**
 * The au@back auth backend (build-time, web/.env PRJ_AU_BACK_URL) — the feat `auth`
 * element's `au-back-url` attribute and the login/refresh calls all point here.
 * Uniform platform env name (every consuming project adds the same row). Empty =
 * auth feature dormant (the element renders its error state, the 401 gate rule is
 * still safe: no provider → episode fails → parked requests settle with their 401).
 */
export function auBackUrl(): string {
  return ((import.meta.env.PRJ_AU_BACK_URL as string | undefined) ?? '').replace(/\/+$/, '');
}

/**
 * Build-time app version — the git tag being deployed (`TAG_VERSION` env).
 *
 * The `export const TAG_VERSION = '...';` line format is load-bearing: the deploy workflow's
 * sed pattern matches it exactly, so do not restructure that line.
 *
 * Consumers use `apiVersion()`, which falls back to `import.meta.env.TAG_VERSION` — the value
 * `vite dev` computes (git describe, DEV-ONLY define in vite.config.ts) — so a dev server
 * shows the repo's current version instead of a blind `0.0.0.0`. A production build ships
 * exactly what CI injected into this constant; the fallback then never fires.
 */
export const TAG_VERSION = '0.0.0.0';

/** The effective displayed version: CI sed (prod) > vite dev git-describe > '0.0.0.0'. */
export function apiVersion(): string {
  if (TAG_VERSION && TAG_VERSION !== '0.0.0.0') return TAG_VERSION;
  const dev = (import.meta.env.TAG_VERSION as string | undefined) ?? '';
  return dev && dev !== '0.0.0.0' ? dev : '0.0.0.0';
}
