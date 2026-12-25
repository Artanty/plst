"""backend-slots wiring — the loader mounts openapi/stat-event from FEAT_* rows.

The vendored residents have their own contract tests in feat; THESE pin the plst
mounting: slot rows switch features on, openapi serves the live route table, and
stat-event skips quietly on a local (identity-less) boot.
"""
import importlib.util
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import create_app  # noqa: E402
from features import loader as feat_loader  # noqa: E402

# the loader's resident layout is a hyphenated dir (not an importable package) —
# load the vendored stat-event the same way the loader itself does: by file path
_spec = importlib.util.spec_from_file_location(
    "stat_event", Path(__file__).resolve().parent.parent / "features/stat-event/stat-event.py")
stat_event = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(stat_event)


def test_no_slot_rows_no_mount(monkeypatch):
    """Without FEAT_*_SLOT rows nothing mounts (dev default: no loader features)."""
    for key in list(__import__("os").environ):
        if key.startswith("FEAT_") and key.endswith("_SLOT"):
            __import__("os").environ.pop(key, None)
    app = create_app(store=None, library=None)
    rules = {r.rule for r in app.url_map.iter_rules()}
    assert "/openapi.json" not in rules


def test_openapi_slot_mounts(monkeypatch):
    """FEAT_OPENAPI_SLOT=route mounts the vendored openapi feature on the real app."""
    monkeypatch.setenv("FEAT_OPENAPI_SLOT", "route")
    monkeypatch.delenv("FEAT_STAT_EVENT_SLOT", raising=False)
    app = create_app(store=None, library=None)
    client = app.test_client()
    res = client.get("/openapi.json")
    assert res.status_code == 200
    spec = res.get_json()
    assert spec["info"]["title"]  # something non-empty even without app-set titles
    assert "/api/features" in spec["paths"]  # built from the LIVE route table


def test_stat_event_local_boot_skips_quietly(monkeypatch):
    """Slot present but no deploy identity: loader mounts it, boot report skips quietly."""
    monkeypatch.setenv("FEAT_STAT_EVENT_SLOT", "boot")
    monkeypatch.delenv("PROJECT_ID", raising=False)
    monkeypatch.delenv("NAMESPACE", raising=False)
    monkeypatch.delenv("TAG_VERSION", raising=False)
    app = create_app(store=None, library=None)  # must not raise
    assert stat_event.identity_skip_reason() is not None


def test_stat_event_deploy_boot_payload(monkeypatch):
    """Slot + identity: the request built from the serf-injected envs matches the spec."""
    monkeypatch.setenv("PROJECT_ID", "plst")
    monkeypatch.setenv("NAMESPACE", "back")
    monkeypatch.setenv("TAG_VERSION", "1.0.18")
    monkeypatch.setenv("WORKFLOW_RUN_ID", "12345")
    monkeypatch.setenv("COMMIT", "did the thing")
    monkeypatch.setenv("STAT_URL", "http://stat.example")

    import os

    assert stat_event.identity_skip_reason(os.environ) is None

    posted = []

    def fake_post(url, body, headers, timeout_s):
        posted.append((url, body, headers))
        return 202

    spec = stat_event.build_stat_event_request({"target": "${STAT_URL}/add-event"}, os.environ)
    ok = stat_event.fire_stat_event(spec, {"post_impl": fake_post, "retries": 0})
    assert ok is True
    url, body, headers = posted[0]
    assert url == "http://stat.example/add-event"
    assert headers["content-type"] == "application/json"
    assert b'"projectId": "plst@github"' in body
    assert b'"eventData": "1.0.18"' in body
    assert b'"workflowRunId": "12345"' in body
    assert b'"commitMessage": "did the thing"' in body


def test_loader_mounts_both_from_vendored(monkeypatch):
    """Both slot rows on: the loader resolves the vendored residents and mounts openapi's routes."""
    monkeypatch.setenv("FEAT_OPENAPI_SLOT", "route")
    monkeypatch.setenv("FEAT_STAT_EVENT_SLOT", "boot")
    monkeypatch.delenv("PROJECT_ID", raising=False)  # stat-event stays dormant locally
    from flask import Flask

    app = Flask(__name__)
    mounted = feat_loader.mount_backend_features(app)
    assert "openapi" in mounted
    assert "stat-event" in mounted
    assert any(r.rule == "/openapi.json" for r in app.url_map.iter_rules())
