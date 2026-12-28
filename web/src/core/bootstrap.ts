/**
 * The one-shot boot aggregate: GET /api/library/bootstrap returns every section the app's
 * first paint needs (users, me, notifications, imports, genres, artists, albums, playlists,
 * the first songs page, features) in ONE response. The nine separate GETs a cold boot used
 * to fire were a self-inflicted outage against a just-woken snapdeploy container — the wake
 * answered, all nine replays hit the still-warming container, and every one timed out
 * (found live 2026-12-27, HAR in input/). The separate endpoints stay unchanged: they serve
 * every later refetch, and they are the fallback when the bootstrap request fails or a
 * section is missing.
 *
 * Each section is the EXACT body the separate endpoint returns (pinned by a backend parity
 * test), so seeding is a 1:1 mapping — no shape translation anywhere.
 */
import { apiBase } from '../config';
import { apiFetch, ApiError, normalizeBase } from './http';

const BASE = '/api/library';
const BOOTSTRAP_PATH = `${BASE}/bootstrap?limit=50&offset=0`;
// Same origin resolution as apiFetch (http.ts): a RELATIVE probe on a reverse-proxied
// host hits the front web server, not the backend — found live 2026-12-28: nginx's own
// 404 for /api/* (the VH host has no /api proxy rule) was misread as "backend answered
// 4xx, it is up", releasing the nine separate requests against a SLEEPING backend.
const BOOTSTRAP_URL = `${normalizeBase(apiBase())}${BOOTSTRAP_PATH}`;

// The aggregate request is also the backend's readiness check: after a wake the edge
// answers while the app behind it is still warming (found live, HARs 2026-12-27: HEAD /
// 200 within seconds, the first real reply minutes later). A failure that means "not
// really ready" (network error, timeout, 5xx) retries the SAME single request for the
// whole budget — never fans the burst out against a backend we have not confirmed.
// Only a backend that ANSWERED (any 4xx — e.g. an older image 404ing /bootstrap)
// releases the separate-endpoint fallback. A budget spent with no reply at all ends in
// a clean give-up error, NOT a fan-out: nine doomed requests per gate episode were
// the storm the cold boot kept dying to.
const DEFAULT_RETRY_DELAYS = [3000, 3000, 5000, 5000];
const RETRY_DELAY_MAX = 10000;
const DEFAULT_BUDGET_MS = 240000;

let retryDelays = DEFAULT_RETRY_DELAYS;
let budgetMs = DEFAULT_BUDGET_MS;
let sections: Record<string, unknown> | null = null;
let primeUser: number | null = null;
let prime: Promise<void> | null = null;
let gaveUp = false;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const BOOTSTRAP_GAVE_UP_MESSAGE =
  'the plst backend did not answer for several minutes after waking — it may still be cold. Refresh the page to try again.';

/** True when the budget ran out without the backend EVER replying: no request may fan out. */
export function bootstrapGaveUp(): boolean {
  return gaveUp;
}

/**
 * A preflight can EAT a 4xx: the browser kills a preflighted request at the OPTIONS
 * stage when the route is missing (the preflight must be 2xx — a 404 preflight is
 * "does not pass access control check"), so an older backend without /bootstrap
 * surfaces as a NETWORK error, never as the 404 it actually is. One SIMPLE GET
 * (no custom headers → no preflight → any reply is readable cross-origin, the
 * backend reflects any origin) classifies it: a 4xx means the backend is UP (an old
 * image 404s /bootstrap; the new one demands x-user-id → 400) — either way the
 * separate endpoints are safe. Anything else (503/timeout/reject) = still cold.
 * Plain fetch on purpose: this must NOT ride the gate (it would be held/retried).
 */
async function classifyBySimpleRequest(): Promise<boolean> {
  try {
    const res = await fetch(BOOTSTRAP_URL, { method: 'GET', cache: 'no-store' });
    return res.status >= 400 && res.status < 500;
  } catch {
    return false;
  }
}

/** One aggregate fetch with the retry policy above. Never rejects. */
async function runPrime(userId: number): Promise<void> {
  const startedAt = Date.now();
  for (let attempt = 0; ; attempt++) {
    try {
      const data = await apiFetch<Record<string, unknown>>(BOOTSTRAP_PATH, { userId });
      if (data && typeof data === 'object') sections = data;
      return;
    } catch (err) {
      // A 4xx is a REPLY: the backend is up (an older image 404s /bootstrap). It is safe —
      // and correct — to let every resource fall back to its own separate endpoint.
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) return;
      // A network-class failure may be the preflight eating a 4xx (found live: the old
      // backend answers OPTIONS /bootstrap with 404 → the browser reports a network
      // error → the app churned its whole 4-minute budget against a perfectly awake
      // backend). Classify with one simple GET before spending any budget.
      if (err instanceof ApiError && err.status === 0 && (await classifyBySimpleRequest())) {
        return; // backend answered 4xx on the real request: confirmed up → fall back
      }
      // No reply, or a 5xx. Keep poking the ONE aggregate within the budget; a single
      // request every few seconds is a load a warming container can actually absorb.
      if (Date.now() - startedAt >= budgetMs) {
        gaveUp = true; // terminal: resources surface the error, nothing fans out
        return;
      }
      await sleep(Math.min(retryDelays[attempt] ?? RETRY_DELAY_MAX, RETRY_DELAY_MAX));
    }
  }
}

/** Which bootstrap section a resource path seeds from, or null when it never seeds. */
function sectionKey(path: string): string | null {
  if (path === '/api/features') return 'features';
  if (!path.startsWith(`${BASE}/`)) return null;
  const rel = path.slice(BASE.length + 1);
  if (
    rel === 'users' || rel === 'me' || rel === 'notifications' || rel === 'genres' ||
    rel === 'artists' || rel === 'albums' || rel === 'playlists'
  ) {
    return rel;
  }
  if (rel === 'imports/pending') return 'imports';
  // The FIRST songs page only: a filtered/paged query is not boot data.
  if (
    rel.startsWith('songs?') &&
    !/[?&]q=/.test(rel) &&
    !/(albumId|artistId|genreId)=/.test(rel) &&
    /[?&]limit=50(&|$)/.test(rel) &&
    /[?&]offset=0(&|$)/.test(rel)
  ) {
    return 'songs';
  }
  return null;
}

/**
 * Fires the ONE boot request (shared: every seeded resource awaits the same promise) and
 * caches its sections. A prime that cannot confirm the backend retries itself and only
 * then gives up — callers fall back to their separate fetches exactly when it is safe.
 */
export function primeBootstrap(userId: number): Promise<void> {
  if (!prime) {
    primeUser = userId;
    prime = runPrime(userId);
  }
  return prime;
}

/**
 * The seed for a boot resource — consumed ONCE (later effect runs: user switch, refresh
 * tick, changed filters — always fetch normally). Undefined = no seed, fetch now.
 * User guard: a bootstrap primed for another user must never seed this user's resources.
 */
export function consumeBootstrapSection<T>(path: string, userId: number): T | undefined {
  if (!sections || primeUser !== userId) return undefined;
  const key = sectionKey(path);
  if (!key || !(key in sections)) return undefined;
  const value = sections[key] as T;
  delete sections[key];
  return value;
}

/** Test hook: forget the prime so each spec starts cold (and pin fast retries/budget). */
export function resetBootstrapForTests(delays?: number[], budget?: number): void {
  sections = null;
  primeUser = null;
  prime = null;
  gaveUp = false;
  retryDelays = delays ?? DEFAULT_RETRY_DELAYS;
  budgetMs = budget ?? DEFAULT_BUDGET_MS;
}
