/**
 * Build-time config for the feat http-gate (feat feature `http-gate/v1/js-web`),
 * set as a global BEFORE the gate's bundle loads (FeatureSlot mounts it in the
 * `app-infra` slot). The gate never fetches config at runtime — feature contract.
 *
 * The recovery provider is feat `wake-up` v2 in `manual` mode (also app-infra): the
 * first 503 out of apiFetch parks/holds traffic, the gate requests `wake-up` over the
 * bus, the container wakes, parked requests retry once. global-loading (app-infra)
 * shows its blocking backdrop meanwhile — the gate signals it, not us.
 *
 * Dev (local back): no 503s ever match, the gate is a no-op passthrough.
 */
import { apiBase, featBaseUrl } from '../config';
import { featHostReady } from './features';
import { normalizeBase } from './http';

/** Absolute URL of the app's own backend — the thing a 503 means is asleep. */
export function gateWakeTarget(): string {
  return normalizeBase(apiBase()) || window.location.origin;
}

declare global {
  interface Window {
    FEAT_GATE_CONFIG?: unknown;
  }
}

/**
 * The noy proxy (wake-up mode=noy): the always-on VDS service wakes the snapdeploy
 * backend SERVER-SIDE — one browser request, the wake POST and the readiness polling
 * (GET <target>, no CORS layer involved) both happen on the VDS, and the browser just
 * waits for `{request: "completed", wake: {awake: true, …}}`. lang@web has used this
 * pattern against its own snapdeploy back all along (works in production); plst's
 * browser-side wake fought CORS preflight failures against the warming app (the
 * 2026-12-27 console logs). Build-time row: safe PRJ_THRU_URL, baked by vite define.
 * Empty (dev/local, or a missing row) → the DIRECT wake below as fallback.
 */
export function thruBaseUrl(): string {
  const v2 = (import.meta.env.PRJ_THRU_URL as string | undefined) ?? '';
  return (v2 || ((import.meta.env.THRU_URL as string | undefined) ?? '')).replace(/\/+$/, '');
}

export function installFeatGateConfig(): void {
  const thru = thruBaseUrl();
  window.FEAT_GATE_CONFIG = {
    // Both rules: while the snapdeploy container sleeps, simple GETs get a readable
    // 503, but our preflighted calls (x-user-id / content-type) die as network errors
    // because the sleeping edge does not answer CORS preflights — seen live in the
    // plist.twc1.net HAR. http-gate understands both.
    rules: [
      // http-gate v4 per-rule recovery: an expired token is fixed by the feat auth
      // element (featBus 'auth.refresh' — refresh, or re-login) — NOT by waking the
      // backend. The bus default timeout would cut a human login short; 60s covers it.
      { on: 'ERROR', trigger: 401, recovery: { event: 'auth.refresh', timeoutMs: 60000 } },
      { on: 'ERROR', trigger: 503 },
      { on: 'NETWORK' },
    ],
    recovery: {
      event: 'wake-up',
      payload: thru
        ? {
            // lang's proven pattern (wake-up v5 mode=noy): noy wakes + polls the
            // /healthz URL server-side within its budget, the browser makes ONE
            // request total and never touches the warming backend.
            target: `${gateWakeTarget()}/healthz`,
            mode: 'noy',
            proxy: thru,
            project: 'plst',
          }
        : {
            // No proxy baked: direct wake with the v5 PREFLIGHTED probe — resolve only
            // when a request of the app's own class genuinely succeeds (HEAD / 200
            // from the edge is a lie; found live, HARs 2026-12-27).
            target: gateWakeTarget(),
            project: 'plst',
            probe: { path: '/healthz', method: 'GET', headers: { 'x-plst-probe': '1' } },
          },
    },
    // bus default is 5s; a snapdeploy cold start runs ~3 min — keep above wake-up's budget
    timeoutMs: 200000,
    // http-gate v3: ONE cheap /healthz probe before the app's first product request.
    // The sleeping edge answers a simple GET with a readable 503 in ~50ms, so the
    // boot burst (users/me/albums/songs… ~9 GETs) is held and the wake episode starts
    // BEFORE any of them is sent, instead of every one timing out first (found live:
    // the whole burst hit the sleeping container ungated while the gate bundle was
    // still loading). Same-origin dev resolves to '/healthz' — the dev proxy answers
    // 404, a non-matching failure: held requests release immediately, no wake.
    preflight: { url: `${normalizeBase(apiBase())}/healthz`, timeoutMs: 8000 },
  };
}

/**
 * apiFetch waits on this before its FIRST request: the app's boot fetches race the
 * app-infra script loads, and a 503 that slips past before http-gate exists is a dead
 * user-visible error for no reason (found live: /api/users failed while the gate was
 * still loading — and later, the WHOLE boot burst went out ungated because the 3s cap
 * expired while the cold feat host was still warming). The wait is now warm-aware:
 * FeatureSlot polls the feat host's /manifest.json until it answers (bounded 30s)
 * before injecting scripts, so after the warm resolves the gate arrives within a short
 * grace; if the host never warms, we stop waiting and the requests go out ungated
 * exactly like before. Without FEAT_BACK_URL (dev/tests) it resolves at once.
 */
let gateReady: Promise<void> | null = null;

export function waitForFeatGate(): Promise<void> {
  if (window.featGate || !featBaseUrl()) return Promise.resolve();
  if (!gateReady) {
    gateReady = (async () => {
      await featHostReady(); // bounded 30s, always resolves
      const grace = Date.now() + 3000; // scripts inject right after the warm
      while (!window.featGate && Date.now() < grace) {
        await new Promise((r) => setTimeout(r, 50));
      }
    })();
  }
  return gateReady;
}
