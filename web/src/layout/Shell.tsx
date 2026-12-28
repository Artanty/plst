import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import './shell.scss';
import { apiBase, apiVersion, auBackUrl } from '../config';
import { authHeaderPrefixes } from '../core/http';
import { useLibraryApi } from '../core/library-api';
import { useSession } from '../core/session';
import { storedTheme, toggleTheme, type Theme } from '../core/theme';
import { FeatureSlot } from './FeatureSlot';
import { Loader } from './Loader';

/** routerLinkActive="on" — a section stays lit on its detail pages too (`end` defaults to false). */
const navClass = ({ isActive }: { isActive: boolean }) => (isActive ? 'on' : undefined);

export function Shell({ children }: { children: ReactNode }) {
  const api = useLibraryApi();
  const session = useSession();

  const pendingImports = api.me.data?.pendingImports ?? 0;
  const unread = api.me.data?.unreadNotifications ?? 0;
  const librarySongs = api.me.data?.librarySongs ?? 0;
  const sharedWithMe = api.me.data?.sharedWithMe ?? 0;

  // index.html applied the stored theme pre-paint; the state here only drives the toggle.
  const [theme, setTheme] = useState<Theme>(storedTheme);

  const users = api.users.data?.users;
  const setUsers = session.setUsers;

  // The users API is the app's identity source (who the switcher can act as), so page content
  // stays unavailable until it answers: <main> shows the loader instead of the route. Once it
  // has answered, `data` survives every refetch, so the gate never re-blanks the screen.
  const usersAnswered = api.users.data !== null;

  // The user list is the switcher's options, so it has to be loaded before it can be rendered.
  useEffect(() => {
    if (users) setUsers(users);
  }, [users, setUsers]);

  const onSwitch = (value: number) => {
    session.switchTo(value);
    // The badge counts and every list resource key off userId, but notifications do not, so a
    // forced refresh keeps the header honest the moment you switch.
    api.refresh();
  };

  return (
    <div className="shell">
      <header className="bar">
        <Link className="brand" to="/library">
          plst<span>library</span>
        </Link>

        <nav>
          <NavLink className={navClass} to="/library">
            Library
          </NavLink>
          <NavLink className={navClass} to="/imports">
            Imports
            {pendingImports > 0 && (
              <span className="badge warn" aria-label={`${pendingImports} pending imports`}>
                {pendingImports}
              </span>
            )}
          </NavLink>
          <NavLink className={navClass} to="/playlists">
            Playlists
            {sharedWithMe > 0 && (
              <span className="badge" aria-label={`${sharedWithMe} shared with you`}>
                {sharedWithMe}
              </span>
            )}
          </NavLink>
          <NavLink className={navClass} to="/notifications">
            Alerts
            {unread > 0 && (
              <span className="badge" aria-label={`${unread} unread notifications`}>
                {unread}
              </span>
            )}
          </NavLink>
        </nav>

        <div className="spacer" />

        <span className="stat" title="songs in the library">
          {librarySongs} songs
        </span>

        {/* Dark is the default; the stored choice is applied pre-paint in index.html. */}
        <button
          className="ghost theme-toggle"
          onClick={() => setTheme(toggleTheme())}
          aria-label={`switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
        >
          {theme === 'dark' ? 'light' : 'dark'}
        </button>

        {/* No login yet: picking a user here IS the login, and the backend trusts the x-user-id header.
            Disabled until the users API answers — before that the dropdown has no options. */}
        <label className="switcher">
          <span className="sr">acting as</span>
          <select
            value={session.userId}
            disabled={!usersAnswered}
            onChange={(e) => onSwitch(Number(e.target.value))}
          >
            {session.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.display_name || u.username}
              </option>
            ))}
          </select>
        </label>

        {/* Bootstrap slots (baked-in rows, must not wait for the backend). wake-up v2 is
            MANUAL: dormant until the http-gate sees a 503 and requests 'wake-up' over the
            bus — no unconditional snapdeploy wake POST per page load anymore. */}
        <FeatureSlot
          slot="app-init"
          attrs={{ target: apiBase() || window.location.origin, project: 'plst', manual: '' }}
        />

        {/* Script-only infra (no element, no UI): the bus (request/reply transport),
            global-loading (blocking backdrop while a recovery runs), http-gate (routes
            apiFetch traffic, config in core/feat-gate.ts). */}
        <FeatureSlot slot="app-infra" />

        {/* Login/session chrome (feat auth v2): renders the signed-in badge or the
            login form, keeps tokens in localStorage, serves auth.session/auth.refresh/
            auth.signout on the bus (the gate's 401 recovery). auto-header makes the element inject
            Authorization at SEND time (below the gate) — for BOTH au's own endpoints and the
            plst backend (the back validates the token itself now). apiFetch must NOT set it
            itself or gate replays would carry a stale token (spec/auth.md). */}
        <FeatureSlot slot="auth" attrs={{ 'au-back-url': auBackUrl(), 'auto-header': authHeaderPrefixes() }} />

        {/* auth v2's display element: signed-in name + sign-out (renders nothing while
            signed out). The gate (core/AuthGate.tsx) keeps this whole header post-auth. */}
        <FeatureSlot slot="auth-display" />

        {/* Version chrome. The BAKED bootstrap row wins this slot (it must also render
            on the AuthGate's pre-auth screen, where the config fetch is banned) and pins
            the same version-display v4 the backend's features payload serves. */}
        <FeatureSlot slot="app-version" attrs={{ version: apiVersion(), project: 'plst', namespace: 'web' }} />
      </header>

      <main>
        {usersAnswered ? (
          children
        ) : api.users.error ? (
          <p className="load-err" role="alert">
            could not load the user list: {api.users.error}{' '}
            <button className="ghost" onClick={api.users.refetch}>
              retry
            </button>
          </p>
        ) : (
          <Loader label="loading the app…" />
        )}
      </main>

      {pendingImports > 0 && (
        <div className="toast" role="status">
          {pendingImports} scan{pendingImports === 1 ? '' : 's'} waiting — turn{' '}
          {pendingImports === 1 ? 'it' : 'them'} into a playlist <Link to="/imports">open</Link>
        </div>
      )}
    </div>
  );
}
