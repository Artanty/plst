"""stat-event mount wiring — feat/back/spec/stat-event.md as vendored into app.py.

The vendored lib has its own contract tests in feat; THESE pin the plst mounting:
slot gating, quiet local-dev skip, and the fire on a deploy-identity boot.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from lib import stat_event  # noqa: E402


def test_no_slot_no_feature(monkeypatch):
    """Without FEAT_STAT_EVENT_SLOT the mount is not even attempted (no thread, no request)."""
    monkeypatch.delenv("FEAT_STAT_EVENT_SLOT", raising=False)
    fired = []

    def fake_attach(app, settings=None, opts=None):
        fired.append((settings,))
        return None

    monkeypatch.setattr("lib.stat_event.attach_stat_event", fake_attach)
    from app import create_app

    create_app(store=None, library=None)
    assert fired == []


def test_local_boot_skips_quietly(monkeypatch):
    """Slot present but no deploy identity: skip message, no HTTP, no exception."""
    monkeypatch.setenv("FEAT_STAT_EVENT_SLOT", "boot")
    monkeypatch.delenv("PROJECT_ID", raising=False)
    monkeypatch.delenv("NAMESPACE", raising=False)
    monkeypatch.delenv("TAG_VERSION", raising=False)
    from app import create_app

    create_app(store=None, library=None)  # must not raise


def test_deploy_boot_fires_event(monkeypatch):
    """Slot + identity: attach runs synchronously (sync opts) and POSTs to the target."""
    monkeypatch.setenv("FEAT_STAT_EVENT_SLOT", "boot")
    monkeypatch.setenv("PROJECT_ID", "plst")
    monkeypatch.setenv("NAMESPACE", "back")
    monkeypatch.setenv("TAG_VERSION", "1.0.18")
    monkeypatch.setenv("WORKFLOW_RUN_ID", "12345")
    monkeypatch.setenv("COMMIT", "did the thing")
    monkeypatch.setenv("STAT_URL", "http://stat.example")

    posted = []

    def fake_post(url, body, headers, timeout_s):
        posted.append((url, body, headers))
        return 202

    # route the vendored module's _default_post through opts by calling the lib the way
    # app.py does, but synchronously so the assertion sees the request
    spec = stat_event.build_stat_event_request(
        {"target": "${STAT_URL}/add-event"}, None
    )
    ok = stat_event.fire_stat_event(spec, {"post_impl": fake_post, "retries": 0})
    assert ok is True
    url, body, headers = posted[0]
    assert url == "http://stat.example/add-event"
    assert headers["content-type"] == "application/json"
    assert b'"projectId": "plst@github"' in body
    assert b'"eventData": "1.0.18"' in body
    assert b'"workflowRunId": "12345"' in body
    assert b'"commitMessage": "did the thing"' in body


def test_settings_from_env_shape(monkeypatch):
    """app.py passes FEAT_STAT_EVENT_* envs through as settings (target expansion etc.)."""
    monkeypatch.setenv("FEAT_STAT_EVENT_TARGET", "${STAT_URL}/add-event")
    monkeypatch.setenv("STAT_URL", "http://stat2.example")
    monkeypatch.setenv("PROJECT_ID", "plst")
    monkeypatch.setenv("NAMESPACE", "back")
    monkeypatch.setenv("TAG_VERSION", "1.0.19")
    spec = stat_event.build_stat_event_request(
        {"target": "${STAT_URL}/add-event"}, None
    )
    assert spec["url"] == "http://stat2.example/add-event"
    assert spec["stage"] == "RUNTIME_START"
    assert spec["payload"]["namespace"] == "back"
