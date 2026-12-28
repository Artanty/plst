import { useEffect, useState } from 'react';
import { featBaseUrl } from '../config';
import { bootstrapGaveUp, consumeBootstrapSection, primeBootstrap } from './bootstrap';
import { apiFetch } from './http';
import { useSession } from './session';

/** One remote feature the app can mount into a named slot (see layout/FeatureSlot.tsx).
 * Mirrors the mock `GET /api/features` payload in back/src/server.ts — keep both in sync
 * until the configuration GUI owns the data. */
export interface FeatureConfig {
  /** The app's named mount point — what `<FeatureSlot slot="…">` matches. */
  slot: string;
  /** feat feature name (directory under feat's features/). */
  id: string;
  /** The custom element name the feature's bundle defines — OPTIONAL: script-only
   * features (bus, http-gate, …) load their bundle and render nothing. */
  element?: string;
  /** feat host the bundle is loaded from. */
  baseUrl: string;
  /** Pinned feature version directory (e.g. "v3"). */
  version: string;
  /** Bundle namespace segment (e.g. "js-web"). */
  namespace: string;
}

export interface FeaturesConfig {
  features: FeatureConfig[];
}

/**
 * Slots that must load at boot WITHOUT the backend: the sleeping snapdeploy backend
 * cannot serve `/api/features` before wake-up answers, so these rows are baked in from
 * the build-time `FEAT_BACK_URL` (web/.env) instead of fetched. FeatureSlot resolves
 * bootstrap rows first; backend rows stay authoritative for everything else.
 *
 * Two slots:
 * - `app-init` — wake-up v2 in MANUAL mode: resident but dormant. It only serves bus
 *   `wake-up` requests; the http-gate v3 sends them — proactively, when its boot
 *   /healthz preflight fails, before any product request is sent (v2 sent them when a
 *   product apiFetch saw a 503). (v1 woke on page load — a snapdeploy wake POST per
 *   visit, against a rate-limited API.)
 * - `app-infra` — script-only features, no element: the bus (request/reply transport),
 *   the gate config's recovery provider target is set in core/feat-gate.ts.
 *   http-gate is v4: per-rule recovery — the 401 rule recovers via `auth.refresh`
 *   (feat auth), 503/NETWORK keep the global wake-up.
 * - `auth` — the feat auth element (`<auth-login>`): login UI + session storage +
 *   the gate's 401 recovery provider. Its `au-back-url` attr (build-time, from
 *   PRJ_AU_BACK_URL) is passed by the FeatureSlot mount in Shell. v2 also serves
 *   `auth.signout`; the AuthGate (core/AuthGate.tsx) holds ALL project requests
 *   until this element's session exists.
 * - `auth-display` — v2's `<auth-user>`: signed-in name + sign-out control for the
 *   header (Shell's auth-display slot).
 */
export function bootstrapFeatures(featUrl: string): FeatureConfig[] {
  featUrl = featUrl.replace(/\/+$/, '');
  if (!featUrl) return [];
  const row = (id: string, version: string, element?: string): FeatureConfig => ({
    slot: 'app-infra',
    id,
    ...(element ? { element } : {}),
    baseUrl: featUrl,
    version,
    namespace: 'js-web',
  });
  return [
    {
      slot: 'app-init',
      id: 'wake-up',
      element: 'wake-server',
      baseUrl: featUrl,
      version: 'v5',
      namespace: 'js-web',
    },
    {
      slot: 'auth',
      id: 'auth',
      element: 'auth-login',
      baseUrl: featUrl,
      version: 'v2',
      namespace: 'js-web',
    },
    // v2's second element: the signed-in display chrome (name + sign-out) for the
    // header — renders nothing while signed out, so it is safe even pre-gate.
    {
      slot: 'auth-display',
      id: 'auth',
      element: 'auth-user',
      baseUrl: featUrl,
      version: 'v2',
      namespace: 'js-web',
    },
    // Version chrome (deploy-info) is a BASIC pre-auth screen element (the auth
    // gating recipe): it must render on the gate screen, where the config fetch
    // is banned — so the row is baked here, mirroring the backend's
    // features_payload() exactly (version-display v4). Baked rows win the slot,
    // so Shell renders the same element either way.
    {
      slot: 'app-version',
      id: 'version-display',
      element: 'deploy-info',
      baseUrl: featUrl,
      version: 'v4',
      namespace: 'js-web',
    },
    row('bus', 'v1'),
    row('global-loading', 'v1'),
    row('http-gate', 'v4'),
  ];
}

/** The app's baked-in rows: empty when FEAT_BACK_URL is unset (e.g. vitest — specs use
 * overrideBootstrapFeatures() instead, the build-time env is baked and not stubbable). */
export let BOOTSTRAP_FEATURES = bootstrapFeatures(featBaseUrl());

/** Test hook: swap the baked-in bootstrap rows. */
export function overrideBootstrapFeatures(rows: FeatureConfig[]) {
  BOOTSTRAP_FEATURES = rows;
}

/**
 * The feat host (feat.twc1.net) is a cold app: after idle the first request burst can
 * fail fast at connection level — script tags die, http-gate never loads, and apiFetch's
 * gate wait expires with every boot request ungated (found live: the whole ~9-request
 * boot burst hit a sleeping backend ungated because the gate bundle was late). This
 * shared promise warms the host BEFORE any feature script is injected: poll
 * /manifest.json (the cheap endpoint) every 1s until it answers ok, bounded at 30s.
 * Always RESOLVES (a warm failure just means the scripts get their chance anyway) —
 * one warm attempt per page, shared by all slots and the gate wait.
 */
export function featHostReady(): Promise<void> {
  const base = featBaseUrl();
  if (!base) return Promise.resolve();
  if (!(featHostReady as unknown as { __promise?: Promise<void> }).__promise) {
    (featHostReady as unknown as { __promise?: Promise<void> }).__promise = new Promise<void>(
      (resolve) => {
        const startedAt = Date.now();
        const ping = () =>
          fetch(`${base}/manifest.json`, { cache: 'no-store' }).then(
            (r) => {
              if (r.ok || Date.now() - startedAt > 30000) resolve();
              else setTimeout(ping, 1000);
            },
            () => {
              if (Date.now() - startedAt > 30000) resolve();
              else setTimeout(ping, 1000);
            },
          );
        ping();
      },
    );
  }
  return (featHostReady as unknown as { __promise?: Promise<void> }).__promise!;
}

// Module-level cache: N slots render on one page but the config must be fetched once.
let configPromise: Promise<FeaturesConfig> | null = null;

/** Test hook: forget the cached config fetch. */
export function resetFeaturesConfigCache() {
  configPromise = null;
}

function fetchFeaturesConfig(userId?: number): Promise<FeaturesConfig> {
  if (!configPromise) {
    configPromise = (async () => {
      // Preferred source: the features section of the ONE boot request (the backend's
      // bootstrap aggregate carries it, so a cold start does not pay a second round trip).
      if (userId !== undefined) {
        await primeBootstrap(userId);
        const seeded = consumeBootstrapSection<FeaturesConfig>('/api/features', userId);
        if (seeded) return seeded;
        // The budget ran out without the backend EVER replying: do NOT fire another
        // request into an unconfirmed backend — the slot just stays unrendered.
        if (bootstrapGaveUp()) throw new Error('bootstrap gave up: backend never replied');
      }
      // Fallback: the separate endpoint — now through apiFetch, i.e. gated. A plain fetch
      // here fired UNGATED at boot (found live in the HAR: a raw 503 while the backend
      // slept, and the cached rejection killed the version badge for the whole session).
      return apiFetch<FeaturesConfig>('/api/features', { userId });
    })().catch((err: unknown) => {
      // A cold-boot failure must not poison the whole session: forget the cached
      // rejection so a later mount can retry (the gate will have woken the backend).
      // EXCEPT the terminal give-up: no retry may fan out for the rest of this page load.
      if (!bootstrapGaveUp()) configPromise = null;
      throw err;
    });
  }
  return configPromise;
}

/** `null` while loading, undefined on failure — FeatureSlot renders nothing in both cases. */
export function useFeaturesConfig(): FeaturesConfig | null | undefined {
  const { userId } = useSession();
  const [config, setConfig] = useState<FeaturesConfig | null | undefined>(null);
  useEffect(() => {
    let alive = true;
    fetchFeaturesConfig(userId).then(
      (value) => alive && setConfig(value),
      () => alive && setConfig(undefined),
    );
    return () => {
      alive = false;
    };
  }, [userId]);
  return config;
}
