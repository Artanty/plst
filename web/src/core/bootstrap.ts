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
import { apiFetch, ApiError } from './http';

const BASE = '/api/library';
const BOOTSTRAP_PATH = `${BASE}/bootstrap?limit=50&offset=0`;

// The aggregate request is also the backend's readiness check: after a wake the edge
// answers while the app behind it is still warming (found live, HAR 2026-12-27: HEAD /
// 200 but every replay timed out). A failure that means "not really ready" (network
// error, timeout, 5xx) retries the SAME single request — never fans the burst out
// against a backend we have not confirmed. Only a backend that ANSWERED (any 4xx —
// e.g. an older image without /bootstrap returning 404) releases the fallback.
const DEFAULT_RETRY_DELAYS = [3000, 3000, 5000, 5000];

let retryDelays = DEFAULT_RETRY_DELAYS;
let sections: Record<string, unknown> | null = null;
let primeUser: number | null = null;
let prime: Promise<void> | null = null;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** One aggregate fetch with the retry policy above. Never rejects. */
async function runPrime(userId: number): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      const data = await apiFetch<Record<string, unknown>>(BOOTSTRAP_PATH, { userId });
      if (data && typeof data === 'object') sections = data;
      return;
    } catch (err) {
      // A 4xx is a REPLY: the backend is up (an older image 404s /bootstrap). It is safe —
      // and correct — to let every resource fall back to its own separate endpoint.
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) return;
      // No reply, or a 5xx: we do not know the backend is usable. Retry the ONE request
      // (bounded), then give up — the resources' fallback then runs, same as before.
      const delay = retryDelays[attempt];
      if (delay === undefined) return;
      await sleep(delay);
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

/** Test hook: forget the prime so each spec starts cold (and pin fast retry delays). */
export function resetBootstrapForTests(delays?: number[]): void {
  sections = null;
  primeUser = null;
  prime = null;
  retryDelays = delays ?? DEFAULT_RETRY_DELAYS;
}
