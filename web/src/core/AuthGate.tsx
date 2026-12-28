import { type ReactNode } from 'react';
import { apiBase, apiVersion, auBackUrl } from '../config';
import { FeatureSlot } from '../layout/FeatureSlot';
import { authHeaderPrefixes } from './http';
import { useAuthSession } from './auth-session';
import { BOOTSTRAP_FEATURES } from './features';

/**
 * Gate-before-data (feat docs/feature-slots.md "Auth gating recipe"; tot p@web proved the
 * UX): when the auth feature is ACTIVE (a baked `auth` bootstrap row AND a non-empty
 * PRJ_AU_BACK_URL row), the app does not exist until the user is signed in.
 *
 * Pre-auth screen: the auth card ALONE — the app-infra scripts (bus, global-loading) so
 * the auth element finds featBus, and the `<auth-login>` card. No Shell, no routes, no
 * LibraryApiProvider → NOTHING project-bound mounts: no wake episode, no boot aggregate,
 * no /api/features (the cold-backend storm the wake/bootstrap machinery was built to
 * survive now simply never starts before it has a token to ride). Sign-in flips the gate
 * (the `auth-*` CustomEvents re-read the localStorage session — auth-session.ts); the
 * real app subtree mounts for the first time and the regular boot runs gated.
 *
 * Auth INACTIVE (no bootstrap row / empty PRJ_AU_BACK_URL — dev, local, vitest): a pure
 * passthrough, never a lockout. Dev caveat: a non-empty localhost au row means the local
 * au@back must run for the gate to open.
 */
let auUrlOverride: string | null = null;

/** Test hook: pin the au URL (vitest empties the baked env rows). `null` restores. */
export function setAuBackUrlForTests(url: string | null): void {
  auUrlOverride = url;
}

export function authGateActive(): boolean {
  const url = auUrlOverride !== null ? auUrlOverride : auBackUrl();
  if (!url) return false;
  return BOOTSTRAP_FEATURES.some((f) => f.slot === 'auth');
}

function AuthScreen() {
  const au = auBackUrl();
  return (
    <div className="auth-gate">
      {/* Script-only: bus (the auth element's transport), global-loading. http-gate is
          included for free — it routes nothing until the first request, which is post-auth.
          bootstrapOnly: the config fetch would fire the product boot pre-auth (found live
          in the 2026-12-28 HAR — /healthz + /bootstrap + /api/features left pre-sign-in). */}
      <FeatureSlot slot="app-infra" bootstrapOnly />
      {/* The wake provider TOO (same attrs as Shell's app-init): a session flip between
          this screen and the app must never leave the page without a wake-server —
          found live 2026-12-28: the flip unmounted Shell mid-wake and the gate's bus
          request dangled (wake-up v5.1 makes the episode survive, this keeps a live
          element mounted as well). Manual mode: dormant, invisible, bus-only. */}
      <FeatureSlot
        slot="app-init"
        attrs={{ target: apiBase() || window.location.origin, project: 'plst', manual: '' }}
        bootstrapOnly
      />
      {/* The same attrs Shell passes: au-back-url for the login/refresh calls, auto-header
          so every post-auth product request carries the CURRENT token at SEND time — for
          au's endpoints AND the plst backend (the back validates the token itself).
          bootstrapOnly for the same reason as above. */}
      <FeatureSlot slot="auth" attrs={{ 'au-back-url': au, 'auto-header': authHeaderPrefixes() }} bootstrapOnly />

      {/* Version chrome is part of the BASIC pre-auth screen (the recipe): the user
          should see WHAT they are about to log into even before the app exists. Baked
          bootstrap row + bootstrapOnly — no config fetch, no backend. */}
      <FeatureSlot
        slot="app-version"
        attrs={{ version: apiVersion(), project: 'plst', namespace: 'web' }}
        bootstrapOnly
      />
    </div>
  );
}

export function AuthGate({ children }: { children: ReactNode }) {
  const session = useAuthSession();
  if (!authGateActive()) return <>{children}</>;
  return session ? <>{children}</> : <AuthScreen />;
}
