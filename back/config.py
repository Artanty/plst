"""Settings — loaded from .env (dotenv), same keys/defaults as the node build's src/config.ts.

Every consumer reads `settings`, mirroring back-node-js/src/config.ts field-for-field.
"""
import os
from dataclasses import dataclass

from dotenv import load_dotenv

load_dotenv()

# safe api v2 renamed the logging rows to PRJ_LOG_* (owner, 2026-12-25), but the vendored
# lib/logger.py (feat project, contract-pinned) reads unprefixed LOG_*. Bridge here, before
# any consumer constructs a Logger: a set legacy name always wins (local dev .env).
for _key in ("LOG_CONSOLE", "LOG_DIR", "LOG_DISABLED", "LOG_MAX_BYTES", "LOG_MAX_FILES", "LOG_SKIP_POLL"):
    if not os.environ.get(_key) and os.environ.get("PRJ_" + _key):
        os.environ[_key] = os.environ["PRJ_" + _key]
del _key


def _opt(name: str):
    value = os.environ.get(name)
    return value if value else None


def _opt_v2(*names: str):
    """safe api v2 read: first set name wins, legacy unprefixed fallback last.

    v2 slave .env rows are entity-prefixed (PRJ_PLST_* project_data rows verbatim;
    the DB_* static project fields are emitted as PRJ_DB_*), so e.g.
    `_opt_v2("PRJ_PLST_YANDEX_TOKEN", "YANDEX_TOKEN")` keeps local dev (.env, old
    names) and deploys (v2 rows) working through the transition.
    """
    for name in names:
        value = os.environ.get(name)
        if value:
            return value
    return None


@dataclass
class Settings:
    yandex_token: str | None
    yandex_proxy: str | None
    ytm_proxy: str | None
    ytm_timeout: float
    search_concurrency: int
    match_accept: float
    match_uncertain: float
    duration_tolerance: int
    db_host: str | None
    db_port: int
    db_name: str | None
    db_user: str | None
    db_password: str | None
    host: str


settings = Settings(
    yandex_token=_opt_v2("PRJ_PLST_YANDEX_TOKEN", "YANDEX_TOKEN"),
    yandex_proxy=_opt("YANDEX_PROXY"),
    ytm_proxy=_opt("YTM_PROXY"),
    ytm_timeout=float(os.environ.get("YTM_TIMEOUT") or 20000),
    search_concurrency=int(os.environ.get("SEARCH_CONCURRENCY") or 4),
    match_accept=float(os.environ.get("MATCH_ACCEPT") or 0.75),
    match_uncertain=float(os.environ.get("MATCH_UNCERTAIN") or 0.55),
    duration_tolerance=int(os.environ.get("DURATION_TOLERANCE") or 5),
    db_host=_opt_v2("PRJ_DB_HOST", "DB_HOST"),
    db_port=int(os.environ.get("DB_PORT") or 3306),
    db_name=_opt_v2("PRJ_DB_DATABASE", "DB_DATABASE"),
    db_user=_opt_v2("PRJ_DB_USERNAME", "DB_USERNAME"),
    db_password=_opt_v2("PRJ_DB_PASSWORD", "DB_PASSWORD"),
    host=os.environ.get("HOST") or "0.0.0.0",
)

# Auth (au service) — the JWT secret is SHARED with au (au/back/utils/auth.ts reads
# PRJ_AU_JWT_SECRET with the same fallback chain), so this back can validate tokens locally.
# AU_URL is the profile endpoint base for JIT provisioning; unset → placeholder usernames.
# AU_ORIGIN, when set, must match the token's hostOrigin claim (cross-host replay guard).
AU_JWT_SECRET = _opt_v2("PRJ_AU_JWT_SECRET", "AU_JWT_SECRET")
AU_URL = _opt_v2("PRJ_PLST_AU_URL", "AU_URL")
AU_ORIGIN = _opt_v2("PRJ_PLST_AU_ORIGIN", "AU_ORIGIN")

# The port the server listens on (node read it directly in server.ts; kept out of Settings for
# parity with the node code's shape).
PORT = int(os.environ.get("PORT") or 3218)
# Normalize: an env like "api" (no leading slash) produced route rules Flask rejects
# ("URL rule 'api/get-updates' must start with a slash") — crashed the snapdeploy boot.
_api_prefix = (_opt_v2("PRJ_PLST_API_PREFIX") or "").strip().lstrip("/")
API_PREFIX = f"/{_api_prefix}" if _api_prefix else "/api"


def apply_ytm_proxy():
    """Mirror YTM_PROXY into the process-level proxy envs, like the node build's applyYtmProxy."""
    if settings.ytm_proxy:
        for key in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
            os.environ[key] = settings.ytm_proxy
