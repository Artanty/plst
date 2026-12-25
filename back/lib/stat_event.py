"""stat-event feature — 'runtime started' boot report to a stat backend (py).

Contract: back/spec/stat-event.md. Consumers load this via the backend-slots
loader (FEAT_STAT_EVENT_SLOT row; attach(app, settings) fires ONCE at mount =
backend init phase) or vendor + attach directly:

    from stat_event import attach_stat_event
    attach_stat_event(app, {})

The event's identity comes from the serf-injected deploy envs (PROJECT_ID /
NAMESPACE / TAG_VERSION / WORKFLOW_RUN_ID / COMMIT in the deployed .env) — the
feature itself is pure config: WHERE to send is FEAT_STAT_EVENT_TARGET (default
${STAT_URL}/add-event), WHAT stage is FEAT_STAT_EVENT_STAGE (default RUNTIME_START).
stat groups the event into its deploy run card by (projectId, namespace, tag).

Fire-and-forget with retries on a daemon thread: never blocks or fails the host
boot — failures are logged as [feat-stat-event] and forgotten (the deploy itself
is NOT telemetry-critical). py3.6-compatible and dependency-free (stdlib only).
"""
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request

KIND = "boot"
DEFAULT_TIMEOUT_S = 10
DEFAULT_STAGE = "RUNTIME_START"
DEFAULT_BACKOFF_S = (1.0, 3.0)
# the getVersion() placeholder for "no TAG_VERSION row" — a local/dev boot, not a deploy
NON_DEPLOY_VERSIONS = frozenset(["", "0.0.0.0"])
_ENV_REF_RE = re.compile(r"\$\{([A-Z0-9_]+)\}")


def _misconfigured(detail):
    return ValueError("stat-event misconfigured: %s" % detail)


def expand_env_refs(template, env):
    """Resolve ${NAME} references against env; unset referenced env -> ValueError."""
    def _replace(match):
        name = match.group(1)
        val = env.get(name)
        if not isinstance(val, str) or val.strip() == "":
            raise _misconfigured("references unset env %s" % name)
        return val.strip()

    return _ENV_REF_RE.sub(_replace, template)


def build_stat_event_request(settings=None, env=None):
    """Build {url, stage, payload, timeout_s} from settings + deploy identity envs.

    Pure; raises ValueError on misconfiguration. Omits empty optional fields so
    stat stores NULLs, not empty strings.
    """
    settings = settings or {}
    env = os.environ if env is None else env

    target_raw = (settings.get("target") if settings.get("target") is not None else "${STAT_URL}/add-event")
    url = expand_env_refs(str(target_raw).strip(), env)
    if not re.match(r"^https?://", url, re.IGNORECASE):
        raise _misconfigured("target must be http(s), got '%s'" % url)

    stage = str(settings.get("stage") or "").strip() or DEFAULT_STAGE

    timeout_s = DEFAULT_TIMEOUT_S
    timeout_raw = settings.get("timeout_s")
    if timeout_raw is None:
        timeout_raw = settings.get("timeoutS")
    if timeout_raw is not None and str(timeout_raw).strip() != "":
        raw_str = str(timeout_raw).strip()
        try:
            n = int(raw_str)
        except ValueError:
            raise _misconfigured("timeout_s must be a positive integer")
        if str(n) != raw_str or n <= 0:
            raise _misconfigured("timeout_s must be a positive integer")
        timeout_s = n

    payload = {
        "projectId": "%s@github" % (env.get("PROJECT_ID") or "").strip(),
        "namespace": (env.get("NAMESPACE") or "").strip(),
        "stage": stage,
        "eventData": (env.get("TAG_VERSION") or "").strip(),
    }
    workflow_run_id = (env.get("WORKFLOW_RUN_ID") or "").strip()
    if workflow_run_id:
        payload["workflowRunId"] = workflow_run_id
    commit = (env.get("COMMIT") or "").strip()
    if commit:
        payload["commitMessage"] = commit

    return {"url": url, "stage": stage, "payload": payload, "timeout_s": timeout_s}


def identity_skip_reason(env=None):
    """Why this boot is not a deploy worth reporting; None = report it.

    Evaluated BEFORE target validation — a local boot is skipped quietly, never
    flagged as misconfigured for also lacking STAT_URL.
    """
    env = os.environ if env is None else env
    if (env.get("PROJECT_ID") or "").strip() == "":
        return "PROJECT_ID is not set (no serf deploy identity)"
    if (env.get("NAMESPACE") or "").strip() == "":
        return "NAMESPACE is not set (no serf deploy identity)"
    tag = (env.get("TAG_VERSION") or "").strip()
    if tag in NON_DEPLOY_VERSIONS:
        return "TAG_VERSION '%s' is not a deployed tag (local boot)" % tag
    return None


def _default_post(url, body_bytes, headers, timeout_s):
    """POST JSON bytes via urllib; returns HTTP status code."""
    req = urllib.request.Request(url, data=body_bytes, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as res:  # nosec - configured stat URL
            res.read()  # drain; response is deliberately discarded
            return res.status
    except urllib.error.HTTPError as err:
        try:
            err.read()
        except Exception:  # noqa: BLE001
            pass
        return err.code


def fire_stat_event(req_spec, opts=None):
    """POST the event with retries (default 2 retries, 1s/3s backoff).

    Returns True/False, NEVER raises.
    opts: {'post_impl': fn(url, body_bytes, headers, timeout_s) -> status,
           'retries': int, 'backoff_s': sequence of floats}.
    """
    opts = opts or {}
    do_post = opts.get("post_impl") or _default_post
    backoff_s = opts.get("backoff_s")
    if backoff_s is None:
        backoff_s = DEFAULT_BACKOFF_S
    retries = opts.get("retries")
    if retries is None:
        retries = len(backoff_s)

    body_bytes = json.dumps(req_spec["payload"]).encode("utf-8")
    headers = {"content-type": "application/json"}
    url = req_spec["url"]
    timeout_s = req_spec["timeout_s"]

    for attempt in range(retries + 1):
        if attempt > 0:
            delay = backoff_s[min(attempt - 1, len(backoff_s) - 1)] if backoff_s else 1.0
            if delay > 0:
                time.sleep(delay)
        try:
            status = do_post(url, body_bytes, headers, timeout_s)
            if 200 <= status < 300:
                print("[feat-stat-event] fired -> POST %s (HTTP %s)" % (url, status))
                return True
            sys.stderr.write("[feat-stat-event] attempt %d -> HTTP %s\n" % (attempt + 1, status))
        except Exception as err:  # noqa: BLE001
            sys.stderr.write("[feat-stat-event] attempt %d -> %s\n" % (attempt + 1, err))

    sys.stderr.write("[feat-stat-event] giving up after %d attempts -> POST %s\n" % (retries + 1, url))
    return False


def attach_stat_event(app, settings=None, opts=None):
    """Standard backend-feature entry (back/spec/backend-slots.md).

    Validates config synchronously at mount time (raises on bad target/timeout so
    the loader logs + skips = dormant), skips quietly on local-dev identity, and
    fires the boot event on a background daemon thread (returns the Thread, or
    None when skipped) so it never blocks host boot.
    """
    settings = settings or {}
    opts = opts or {}
    env = opts.get("env")
    if env is None:
        env = settings.get("env")
    if env is None:
        env = os.environ

    skip = identity_skip_reason(env)
    if skip:
        sys.stderr.write("[feat-stat-event] skip: %s\n" % skip)
        return None

    req_spec = build_stat_event_request(settings, env)

    if opts.get("sync"):
        return fire_stat_event(req_spec, opts)

    t = threading.Thread(target=fire_stat_event, args=(req_spec, opts), daemon=True)
    t.start()
    return t


def attach(app, settings=None):
    """Loader entry — legacy attach form, works on py loader v4."""
    return attach_stat_event(app, settings or {})
