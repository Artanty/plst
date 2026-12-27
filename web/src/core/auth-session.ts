import { useEffect, useState } from 'react';

/**
 * React view of the feat auth session (feat auth v1, mounted in Shell's `auth` slot).
 *
 * The auth element OWNS the tokens (localStorage accessToken/refreshToken/userName)
 * and serves `auth.session` on the feat bus. This hook mirrors it into React state:
 * one bus request on mount (polling briefly for the bus — bundles load in any order)
 * plus re-reads on the element's `auth-signed-in` / `auth-signed-out` /
 * `auth-refreshed` CustomEvents (they bubble to window).
 *
 * Interim by design: the plst backend still trusts `x-user-id` (session.tsx) until
 * it validates Bearer tokens via the feat auth js-node middleware — this hook is the
 * display/future-mapping layer, not a second session store.
 */
export interface AuthSession {
  accessToken: string;
  userName: string;
}

declare global {
  interface Window {
    featBus?: {
      request: (event: string, payload?: unknown, opts?: { timeoutMs?: number }) => Promise<unknown>;
    };
  }
}

const AUTH_EVENTS = ['auth-signed-in', 'auth-signed-out', 'auth-refreshed'];

export function readAuthSession(): AuthSession | null {
  const accessToken = localStorage.getItem('accessToken');
  if (!accessToken) return null;
  return { accessToken, userName: localStorage.getItem('userName') ?? '' };
}

export function useAuthSession(): AuthSession | null {
  const [session, setSession] = useState<AuthSession | null>(readAuthSession);

  useEffect(() => {
    const reread = () => setSession(readAuthSession());
    AUTH_EVENTS.forEach((name) => window.addEventListener(name, reread));

    // Ask the element over the bus too — it is the source of truth and may load
    // after this hook mounts. Bounded poll (the bus is an app-infra script).
    let alive = true;
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      if (window.featBus) {
        clearInterval(timer);
        window.featBus
          .request('auth.session', {}, { timeoutMs: 2000 })
          .then((s) => {
            if (!alive) return;
            const has = s && (s as AuthSession).accessToken;
            setSession(has ? (s as AuthSession) : null);
          })
          .catch(() => {}); // NO_HANDLER before the element lands — localStorage view stands
      } else if (tries > 80) {
        clearInterval(timer);
      }
    }, 250);

    return () => {
      alive = false;
      clearInterval(timer);
      AUTH_EVENTS.forEach((name) => window.removeEventListener(name, reread));
    };
  }, []);

  return session;
}
