import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthGate, setAuBackUrlForTests } from './AuthGate';
import { overrideBootstrapFeatures, type FeatureConfig } from './features';
import { SessionProvider } from './session';

// FeatureSlot reads useSession even for baked bootstrap rows — the gate lives inside it.
const renderGate = () =>
  render(
    <SessionProvider>
      <AuthGate>
        <p>{CHILD}</p>
      </AuthGate>
    </SessionProvider>,
  );

const fetchMock = vi.fn();

const AUTH_ROW: FeatureConfig = {
  slot: 'auth',
  id: 'auth',
  element: 'auth-login',
  baseUrl: '',
  version: 'v2',
  namespace: 'js-web',
};
const VERSION_ROW: FeatureConfig = {
  slot: 'app-version',
  id: 'version-display',
  element: 'deploy-info',
  baseUrl: 'https://feat.example',
  version: 'v4',
  namespace: 'js-web',
};

const CHILD = 'the app subtree';

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  // featHostReady probes the feat host's manifest before script injection — the slots
  // on the gate screen ride it, so fetch must answer (the warm always resolves).
  fetchMock.mockResolvedValue({
    ok: true,
    status: 200,
    statusText: 'OK',
    text: async () => '{}',
  } as unknown as Response);
  vi.stubGlobal('fetch', fetchMock);
  setAuBackUrlForTests('');
  overrideBootstrapFeatures([AUTH_ROW, VERSION_ROW]);
});

afterEach(() => {
  cleanup(); // the gate's sign-out test flips state — a stale tree must not leak into the next one
  document.head.replaceChildren(); // the version-bundle script must not leak into the next test
  vi.unstubAllGlobals();
  setAuBackUrlForTests(null);
});

/** Every fetch that left the browser aimed at the PROJECT backend (the gate's whole point). */
const productCalls = () =>
  fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/'));

describe('AuthGate', () => {
  it('auth inactive (empty PRJ_AU_BACK_URL): a pure passthrough, never a lockout', () => {
    renderGate();
    expect(screen.getByText(CHILD)).toBeDefined();
  });

  it('auth active + signed out: the auth card alone — the app subtree never mounts', async () => {
    setAuBackUrlForTests('http://au');
    const { container } = renderGate();
    // Flush the async chains before asserting: the first version of this test passed
    // while the gate screen's FeatureSlot smuggled useFeaturesConfig → primeBootstrap
    // in — its fetch chain hadn't flushed when the (too early) zero-fetch assertion ran
    // (found live in the plist.twc1.net HAR 2026-12-28: /bootstrap + /api/features +
    // /healthz all left the browser pre-auth).
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.queryByText(CHILD)).toBeNull();
    expect(container.querySelector('.auth-gate')).not.toBeNull();
    // The version chrome is part of the BASIC pre-auth screen: the deploy-info bundle
    // loads from the FEAT host (never the project backend) even before sign-in.
    await vi.waitFor(() => {
      const srcs = [...document.head.querySelectorAll('script')].map((s) =>
        s.getAttribute('src'),
      );
      expect(srcs).toContain('https://feat.example/version-display/v4/js-web/');
    });
    // ZERO product requests pre-auth: no wake, no boot aggregate, no /api/features.
    // (The only fetches allowed are the feat host's own manifest warm — never /api/.)
    expect(productCalls()).toHaveLength(0);
  });

  it('a stored session opens the gate at once — no signed-in flash of the card', () => {
    localStorage.setItem('accessToken', 'tok-1');
    localStorage.setItem('userName', 'artyom');
    setAuBackUrlForTests('http://au');
    renderGate();
    expect(screen.getByText(CHILD)).toBeDefined();
  });

  it('auth-signed-in flips the gate to the app subtree', () => {
    setAuBackUrlForTests('http://au');
    const { container } = renderGate();
    expect(screen.queryByText(CHILD)).toBeNull();

    localStorage.setItem('accessToken', 'tok-1');
    act(() => {
      window.dispatchEvent(new Event('auth-signed-in'));
    });
    expect(screen.getByText(CHILD)).toBeDefined();
    expect(container.querySelector('.auth-gate')).toBeNull();
  });

  it('auth-signed-out flips the gate back to the card — and still no product request fires', () => {
    localStorage.setItem('accessToken', 'tok-1');
    setAuBackUrlForTests('http://au');
    renderGate();
    expect(screen.getByText(CHILD)).toBeDefined();

    localStorage.removeItem('accessToken');
    act(() => {
      window.dispatchEvent(new Event('auth-signed-out'));
    });
    expect(screen.queryByText(CHILD)).toBeNull();
    expect(productCalls()).toHaveLength(0);
  });
});
