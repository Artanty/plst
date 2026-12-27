import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetBootstrapForTests } from './bootstrap';
import { LibraryApiProvider, useLibraryApi } from './library-api';
import { SessionProvider } from './session';

const fetchMock = vi.fn();

const wrapper = ({ children }: { children: ReactNode }) => (
  <SessionProvider>
    <LibraryApiProvider>{children}</LibraryApiProvider>
  </SessionProvider>
);

const setup = () => renderHook(() => useLibraryApi(), { wrapper });

const callsTo = (needle: string) =>
  fetchMock.mock.calls.filter(([url]) => String(url).includes(needle)) as [string, RequestInit][];

/** The single POST the "build playlist" drawer sends for import 7, parsed. */
const importBody = () => {
  const calls = fetchMock.mock.calls
    .map(([url, init]) => [String(url), init as RequestInit] as const)
    .filter(([url, init]) => url === '/api/library/imports/7/playlist' && init.method === 'POST');
  expect(calls).toHaveLength(1);
  return JSON.parse(calls[0][1].body as string) as Record<string, unknown>;
};

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  resetBootstrapForTests();
  fetchMock.mockResolvedValue({
    ok: true,
    status: 200,
    statusText: 'OK',
    text: async () => '{}',
  } as unknown as Response);
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LibraryApi song selection', () => {
  it('toggles a song on and off', () => {
    const { result } = setup();
    act(() => result.current.toggleSelected(7));
    expect(result.current.isSelected(7)).toBe(true);
    expect(result.current.selectedCount).toBe(1);
    act(() => result.current.toggleSelected(7));
    expect(result.current.isSelected(7)).toBe(false);
    expect(result.current.selectedCount).toBe(0);
  });

  it('keeps the selection when the page changes', () => {
    // The regression this guards: the songs resource is paged, so a selection held by the page
    // component would be rebuilt from the visible rows and page 1's ticks would vanish on "next".
    const { result } = setup();
    act(() => {
      result.current.toggleSelected(1);
      result.current.toggleSelected(2);
    });
    act(() => result.current.setOffset(50));
    expect([...result.current.selectedList].sort((a, b) => a - b)).toEqual([1, 2]);
    act(() => result.current.setOffset(0));
    expect([...result.current.selectedList].sort((a, b) => a - b)).toEqual([1, 2]);
  });

  it('survives a filter change too', () => {
    const { result } = setup();
    act(() => result.current.toggleSelected(3));
    act(() => result.current.setQuery('roxanne'));
    expect(result.current.selectedList).toEqual([3]);
  });

  it('selectPage only touches the ids it is given', () => {
    const { result } = setup();
    act(() => result.current.toggleSelected(99));
    act(() => result.current.selectPage([1, 2], true));
    expect([...result.current.selectedList].sort((a, b) => a - b)).toEqual([1, 2, 99]);
    act(() => result.current.selectPage([1], false));
    expect([...result.current.selectedList].sort((a, b) => a - b)).toEqual([2, 99]);
  });

  it('clear empties everything', () => {
    const { result } = setup();
    act(() => {
      result.current.toggleSelected(1);
      result.current.toggleSelected(2);
    });
    act(() => result.current.clearSelection());
    expect(result.current.selectedCount).toBe(0);
  });
});

describe('LibraryApi youtube endpoints', () => {
  it('asks for the JSON export so the UI can report what did not match', async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.exportYoutube({ playlistId: 3 });
    });
    const [url, init] = callsTo('export/youtube')[0];
    expect(url).toBe('/api/library/export/youtube?playlistId=3');
    expect((init.headers as Record<string, string>)['x-user-id']).toBe('1');
  });

  it('serialises a multi-song export as songIds', async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.exportYoutube({ songIds: [4, 5, 6] });
    });
    expect(callsTo('export/youtube')[0][0]).toBe('/api/library/export/youtube?songIds=4,5,6');
  });

  it('posts to the playlist match endpoint', async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.matchPlaylist(2);
    });
    const [url, init] = callsTo('/playlists/2/match')[0];
    expect(url).toBe('/api/library/playlists/2/match');
    expect(init.method).toBe('POST');
  });
});

describe('LibraryApi refresh', () => {
  it('refetches the songs page on refresh(), so a match shows up without a reload', async () => {
    // The Angular resource's url function did not read the tick, so `refresh()` after a match left
    // the table stale until a full page reload. The songs page must follow the tick here.
    const { result } = setup();
    await act(async () => {});
    const before = callsTo('/songs?').length;
    expect(before).toBeGreaterThan(0);

    act(() => result.current.refresh());
    await act(async () => {});
    expect(callsTo('/songs?').length).toBeGreaterThan(before);
  });
});

describe('LibraryApi boot bootstrap (the ONE start request)', () => {
  /** The aggregate the backend serves at /api/library/bootstrap — every section is the
   *  exact body its separate endpoint returns (pinned by a backend parity test). */
  const BOOT = {
    users: { users: [{ id: 1, username: 'artyom', display_name: 'Artyom' }] },
    me: {
      user: { id: 1, username: 'artyom', display_name: 'Artyom' },
      pendingImports: 0, unreadNotifications: 0, myPlaylists: 0, sharedWithMe: 0, librarySongs: 3,
    },
    notifications: { notifications: [], unread: 0, pendingImports: 0 },
    imports: { imports: [] },
    genres: { genres: [] },
    artists: { artists: [] },
    albums: { albums: [] },
    playlists: { mine: [], shared: [] },
    songs: { total: 3, limit: 50, offset: 0, songs: [{ id: 1, title: 'Roxanne' }] },
  };

  it('seeds every resource from the ONE /bootstrap request — no separate boot GETs', async () => {
    fetchMock.mockImplementation((url: unknown) =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => (String(url).includes('/bootstrap') ? JSON.stringify(BOOT) : '{}'),
      } as unknown as Response),
    );

    const { result } = setup();
    await act(async () => {});

    // ONE aggregate request, zero of the nine separate endpoints.
    expect(callsTo('/bootstrap')).toHaveLength(1);
    for (const p of ['/users', '/me', '/notifications', '/imports/pending', '/genres', '/artists', '/albums', '/playlists', '/songs?']) {
      expect(callsTo(p)).toHaveLength(0);
    }
    expect(result.current.users.data).toEqual(BOOT.users);
    expect(result.current.me.data).toEqual(BOOT.me);
    expect(result.current.songs.data).toEqual(BOOT.songs);
    expect(result.current.playlists.data).toEqual(BOOT.playlists);
    for (const r of [result.current.users, result.current.me, result.current.songs]) {
      expect(r.loading).toBe(false);
      expect(r.error).toBeNull();
    }
  });

  it('refetches through the separate endpoints after the seed (refresh, user switch)', async () => {
    fetchMock.mockImplementation((url: unknown) =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => (String(url).includes('/bootstrap') ? JSON.stringify(BOOT) : '{}'),
      } as unknown as Response),
    );

    const { result } = setup();
    await act(async () => {});
    expect(callsTo('/bootstrap')).toHaveLength(1);

    act(() => result.current.refresh());
    await act(async () => {});
    // The seed is consumed once: a refresh goes back to the unchanged separate endpoints.
    expect(callsTo('/songs?')).toHaveLength(1);
    expect(callsTo('/me')).toHaveLength(1);
    expect(callsTo('/bootstrap')).toHaveLength(1); // no second aggregate
  });

  it('falls back to the separate endpoints when the bootstrap request fails', async () => {
    // A 404 is a REPLY: an older backend image without /bootstrap is up and usable — the
    // resources must fall back immediately, no retries burning seconds against nothing.
    fetchMock.mockImplementation((url: unknown) =>
      Promise.resolve(
        String(url).includes('/bootstrap')
          ? { ok: false, status: 404, statusText: 'Not Found', text: async () => 'not found' }
          : { ok: true, status: 200, statusText: 'OK', text: async () => '{}' },
      ),
    );

    const { result } = setup();
    await act(async () => {});
    expect(callsTo('/bootstrap')).toHaveLength(1);
    // The pre-bootstrap behavior, verbatim: every resource fetches its own endpoint.
    expect(callsTo('/users')).toHaveLength(1);
    expect(callsTo('/songs?')).toHaveLength(1);
    expect(result.current.users.data).toEqual({});
  });

  it('retries the ONE aggregate when the backend gives no reply — never fans the burst out blind', async () => {
    resetBootstrapForTests([0, 0]);
    // The just-woken container: the aggregate (a PREFLIGHTED request, x-user-id header)
    // dies as a network error twice while warming; the classify probe (a simple GET,
    // no headers) reads a 503 each time — not a 4xx, so the retry loop continues —
    // then the app behind the edge finishes warming and answers.
    let gatedCalls = 0;
    fetchMock.mockImplementation((url: unknown, init?: RequestInit) => {
      if (String(url).includes('/bootstrap')) {
        if ((init?.headers as Record<string, string> | undefined)?.['x-user-id']) {
          gatedCalls += 1;
          return gatedCalls <= 2
            ? Promise.reject(new TypeError('Failed to fetch'))
            : Promise.resolve({ ok: true, status: 200, statusText: 'OK', text: async () => JSON.stringify(BOOT) } as unknown as Response);
        }
        // the classify probe: still cold, 503 is not a 4xx → keep retrying
        return Promise.resolve({ ok: false, status: 503, statusText: 'Service Unavailable', text: async () => '' } as unknown as Response);
      }
      return Promise.resolve({ ok: true, status: 200, statusText: 'OK', text: async () => '{}' } as unknown as Response);
    });

    const { result } = setup();
    // the retries ride setTimeout(0) macrotasks — let them run before asserting
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    // THREE gated aggregate attempts + two classify probes, zero separate requests.
    expect(gatedCalls).toBe(3);
    for (const p of ['/users', '/me', '/notifications', '/imports/pending', '/genres', '/artists', '/albums', '/playlists', '/songs?', '/api/features']) {
      expect(callsTo(p)).toHaveLength(0);
    }
    expect(result.current.users.data).toEqual(BOOT.users);
    expect(result.current.songs.data).toEqual(BOOT.songs);
  });

  it('a preflight-eaten 404 (old image, no /bootstrap): classify probe falls back AT ONCE — no budget churn', async () => {
    // Found live: an older backend answers OPTIONS /bootstrap with 404, the browser kills
    // the preflighted request as a network error, and the app churned its whole retry
    // budget against a perfectly awake backend. The classify probe (simple GET, no
    // preflight) reads the real 404 → confirmed up → the separate endpoints take over.
    resetBootstrapForTests([0, 0]);
    let classifyCalls = 0;
    fetchMock.mockImplementation((url: unknown, init?: RequestInit) => {
      if (String(url).includes('/bootstrap')) {
        if ((init?.headers as Record<string, string> | undefined)?.['x-user-id']) {
          return Promise.reject(new TypeError('Failed to fetch')); // the preflight eaten
        }
        classifyCalls += 1;
        return Promise.resolve({ ok: false, status: 404, statusText: 'Not Found', text: async () => 'not found' } as unknown as Response);
      }
      return Promise.resolve({ ok: true, status: 200, statusText: 'OK', text: async () => '{}' } as unknown as Response);
    });

    const { result } = setup();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(classifyCalls).toBe(1);
    // Confirmed up on the FIRST failure: the separate endpoints serve immediately.
    expect(callsTo('/users')).toHaveLength(1);
    expect(callsTo('/songs?')).toHaveLength(1);
    expect(result.current.users.data).toEqual({});
  });

  it('budget spent with NO backend reply ever: a clean error, zero fan-out — no storm', async () => {
    resetBootstrapForTests([0], 0); // zero budget: give up after the first no-reply
    fetchMock.mockImplementation((url: unknown) =>
      String(url).includes('/bootstrap')
        ? Promise.reject(new TypeError('Failed to fetch'))
        : Promise.resolve({ ok: true, status: 200, statusText: 'OK', text: async () => '{}' } as unknown as Response),
    );

    const { result } = setup();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(callsTo('/bootstrap')).toHaveLength(2); // the gated attempt + its classify probe
    // The terminal give-up is the whole point: NOT ONE separate request leaves.
    for (const p of ['/users', '/me', '/notifications', '/imports/pending', '/genres', '/artists', '/albums', '/playlists', '/songs?', '/api/features']) {
      expect(callsTo(p)).toHaveLength(0);
    }
    expect(result.current.users.data).toBeNull();
    expect(result.current.users.loading).toBe(false);
    expect(result.current.users.error).toMatch(/backend did not answer/);
  });
});

describe('LibraryApi building a playlist from an import', () => {
  it('omits songIds from an untouched import, so the backend "all new songs" default wins', async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.createPlaylistFromImport(7, 'Scanned playlist');
    });
    const body = importBody();
    expect(body).toEqual({ name: 'Scanned playlist' });
    expect('songIds' in body).toBe(false);
  });

  it('sends songIds only when the user actually deselected something', async () => {
    const { result } = setup();
    await act(async () => {
      await result.current.createPlaylistFromImport(7, 'Scanned playlist', [1, 2]);
    });
    expect(importBody()).toEqual({ name: 'Scanned playlist', songIds: [1, 2] });
  });
});
