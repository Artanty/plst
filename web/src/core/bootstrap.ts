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
import { apiFetch } from './http';

const BASE = '/api/library';
const BOOTSTRAP_PATH = `${BASE}/bootstrap?limit=50&offset=0`;

let sections: Record<string, unknown> | null = null;
let primeUser: number | null = null;
let prime: Promise<void> | null = null;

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
 * caches its sections. A failed prime is not an error state — every caller falls back to
 * its own separate fetch, which is exactly the pre-bootstrap behavior.
 */
export function primeBootstrap(userId: number): Promise<void> {
  if (!prime) {
    primeUser = userId;
    prime = apiFetch<Record<string, unknown>>(BOOTSTRAP_PATH, { userId })
      .then((data) => {
        if (data && typeof data === 'object') sections = data;
      })
      .catch(() => {
        /* fall back to the separate endpoints */
      });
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

/** Test hook: forget the prime so each spec starts cold. */
export function resetBootstrapForTests(): void {
  sections = null;
  primeUser = null;
  prime = null;
}
