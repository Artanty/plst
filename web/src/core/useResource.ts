import { useCallback, useEffect, useState } from 'react';
import {
  bootstrapGaveUp,
  BOOTSTRAP_GAVE_UP_MESSAGE,
  consumeBootstrapSection,
  primeBootstrap,
} from './bootstrap';
import { apiFetch, errorText } from './http';

/**
 * The `httpResource` equivalent: fetches `path` eagerly, refetches whenever `path` or `key`
 * changes, and reports data/loading/error.
 *
 * Two details are load-bearing and are deliberately NOT what a naive fetch hook does:
 *
 * - `data` survives a refetch, so a refresh (user switch, post-mutation) never blanks the screen;
 * - `error` survives a refetch *start*. A hook that clears `error` the moment it refetches cannot
 *   tell "first load, nothing yet" from "the refetch is retrying something that 404s", and the second
 *   one re-renders through the empty branch and back — a flicker, and (in Angular) an NG0100.
 *   A later success clears it.
 */
export interface Resource<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

export function useResource<T>(
  path: string | undefined,
  key: string | number,
  userId?: number,
  /**
   * Boot seeding (see core/bootstrap.ts): the FIRST matching effect run consumes this
   * path's section of the one-shot /bootstrap response instead of fetching. Later runs
   * (user switch, refresh tick, changed filters) always fetch normally — the seed is
   * consumed once. Missing seed/failed prime = plain fetch, the pre-bootstrap behavior.
   */
  seed = false,
): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(path !== undefined);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (path === undefined) {
      setData(null);
      setLoading(false);
      setError(null);
      return;
    }
    let alive = true;
    const run = () => {
      if (seed && userId !== undefined) {
        const seeded = consumeBootstrapSection<T>(path, userId);
        if (seeded !== undefined) {
          setData(seeded);
          setError(null);
          setLoading(false);
          return;
        }
        // The budget ran out without the backend EVER replying: surface one clean error
        // instead of fanning the burst out into a backend we could not confirm.
        if (bootstrapGaveUp()) {
          setError(BOOTSTRAP_GAVE_UP_MESSAGE);
          setLoading(false);
          return;
        }
      }
      setLoading(true);
      apiFetch<T>(path, { userId })
        .then((value) => {
          if (!alive) return;
          setData(value);
          setError(null);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (!alive) return;
          setError(errorText(err));
          setLoading(false);
        });
    };
    // Seeded resources ride the ONE shared bootstrap request (it primes on first call);
    // everything else fetches immediately.
    if (seed && userId !== undefined) primeBootstrap(userId).then(run);
    else run();
    return () => {
      alive = false;
    };
  }, [path, key, nonce, userId, seed]);

  const refetch = useCallback(() => setNonce((n) => n + 1), []);

  return { data, loading, error, refetch };
}
