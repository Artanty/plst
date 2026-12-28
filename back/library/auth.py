"""Bearer auth for the library API — local validation of au JWTs (the "future round" of auth
gating, now the back is the enforcer).

The au service signs {id, hostOrigin} HS256 with PRJ_AU_JWT_SECRET (au/back/utils/auth.ts).
Every /api/library route except healthz requires a valid token; the au `id` resolves to a local
users row (users.au_user_id), JIT-provisioned on first sight. The name for a fresh row comes
from au's /auth-token/profile — ONE call per user ever; if au is unreachable (or AU_URL unset)
the row is created as a placeholder `au-<id>` and the profile is not retried for PROFILE_RETRY_TTL,
so a sleeping au never adds a network hop to ordinary requests.
"""
import time
from urllib.parse import unquote

import jwt
import requests
from flask import g, request

import config  # read AU_* at call time — tests monkeypatch config.AU_ORIGIN
from lib.logger import logger

PROFILE_TIMEOUT = 8
# After a failed profile fetch, don't retry au for this au id until the TTL lapses.
PROFILE_RETRY_TTL = 15 * 60
# au id -> monotonic time of the last failed profile fetch (process-local, like au's own wake).
_failed_profile_at: dict[int, float] = {}


class NotConfigured(Exception):
    """Raised when the shared secret is missing — the back must fail closed, not open."""


def _bearer_token():
    header = request.headers.get("Authorization", "")
    if header[:7].lower() == "bearer " and header[7:].strip():
        return header[7:].strip()
    return None


def _fetch_profile(token):
    """username/display_name from au's profile endpoint; (None, None) on any failure."""
    if not config.AU_URL:
        return None, None
    try:
        resp = requests.post(
            config.AU_URL.rstrip("/") + "/auth-token/profile",
            headers={"Authorization": "Bearer " + token},
            timeout=PROFILE_TIMEOUT,
        )
        data = resp.json() if resp.ok else None
    except Exception as err:  # network/timeout/parse — any of it just means "no name yet"
        logger.warn("library: au profile fetch failed", {"error": str(err)})
        return None, None
    user = data.get("data") if isinstance(data, dict) else None
    if not isinstance(user, dict):
        return None, None
    username = str(user.get("username") or "").strip()
    display = str(user.get("email") or user.get("username") or "").strip()
    return (username, display) if username else (None, None)


def resolve_viewer(store, token):
    """Token → local users row. Raises NotConfigured / ValueError / KeyError-style failures
    mapped by the caller to HTTP errors."""
    if not config.AU_JWT_SECRET:
        raise NotConfigured("PRJ_AU_JWT_SECRET is not set — the library API cannot authenticate")
    claims = jwt.decode(token, config.AU_JWT_SECRET, algorithms=["HS256"])  # exp verified here
    if not claims.get("hostOrigin"):
        raise ValueError("token has no hostOrigin claim")
    if config.AU_ORIGIN and unquote(str(claims["hostOrigin"])) != config.AU_ORIGIN:
        raise ValueError("token was issued for another host")
    au_id = claims.get("id")
    if not isinstance(au_id, int) or au_id <= 0:
        raise ValueError("token id claim must be a positive integer")

    user = store.get_user_by_au(au_id)
    if not user:
        username, display = None, None
        if time.monotonic() - _failed_profile_at.get(au_id, 0) > PROFILE_RETRY_TTL:
            username, display = _fetch_profile(token)
        if not username:
            # placeholder: unique by construction, upgraded on a later process/retry
            _failed_profile_at[au_id] = time.monotonic()
            username, display = f"au-{au_id}", f"au-{au_id}"
        user = store.ensure_au_user(au_id, username, display)
        if not user:
            raise ValueError("could not provision a local user for this token")
    return {"id": user["id"], "username": user["username"], "display_name": user["display_name"]}


def install_library_auth(bp, store, exempt_paths):
    """before_request guard for the library blueprint: healthz (and any other exempt path)
    stays public, everything else requires a valid au Bearer token."""
    @bp.before_request
    def _require_auth():
        from .routes import HttpError  # deferred: routes imports this module at registration

        # OPTIONS preflight carries no Authorization by definition — Flask answers it with
        # the CORS after_request headers; guarding it would 401 every browser preflight.
        if request.method == "OPTIONS" or request.path in exempt_paths:
            return None
        token = _bearer_token()
        if token is None:
            raise HttpError(401, "auth required")
        try:
            g.viewer = resolve_viewer(store, token)
        except NotConfigured as err:
            raise HttpError(500, str(err))
        except (jwt.exceptions.InvalidTokenError, ValueError) as err:
            logger.warn("library: auth rejected", {"error": str(err)})
            raise HttpError(401, "auth required")
        return None
