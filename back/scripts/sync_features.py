#!/usr/bin/env python3
"""Vendor the py builds of the shared server features from the feat project.

feat (/Users/artyomantoshkin/server/feat) is the CANONICAL home: specs in feat/back/spec/,
implementations in feat/back/features/<feature>/<vN>/py/, contract tests in feat/back/test/.
Never edit the vendored copies in place — edit feat, then re-run
`python3 scripts/sync_features.py` (or `.venv/bin/python -m scripts.sync_features`).

Set FEAT_DIR to point at a different feat checkout.

Two destinations, two consumption models (lang's shape):
- lib/          code the app imports DIRECTLY (logging, db-diag) — not loader features.
- features/     backend-slots residents mounted by features/loader.py from FEAT_*_SLOT rows
                (openapi, stat-event); layout features/<id>/<id>.py is the loader's
                local-first pin, the hyphenated dir name is load-bearing.
"""
import os
import shutil
from pathlib import Path

FEAT_DIR = Path(os.environ.get("FEAT_DIR") or Path(__file__).resolve().parents[3] / "feat")
FEATURES = FEAT_DIR / "back" / "features"
DEST = Path(__file__).resolve().parent.parent / "lib"
FEATS = Path(__file__).resolve().parent.parent / "features"

# feature name -> [source file, destination filename]  (index.py is feat's router entry, NOT vendored)
VENDOR = {
    "logging": [
        ("logger.py", "logger.py"),
        ("ext_log.py", "ext_log.py"),
        ("__init__.py", "__init__.py"),
    ],
    "db-diag": [
        ("db_diag.py", "db_diag.py"),
    ],
}

# backend-slots residents: feature name + version -> loader-layout copy (id dir = hyphenated name)
SLOTS = {
    "loader": ("v4", "loader.py"),
    "openapi": ("v2", "openapi.py"),
    "stat-event": ("v1", "stat-event.py"),
}


def main():
    DEST.mkdir(parents=True, exist_ok=True)
    # lib is a package: the vendored ext_log uses `from .logger import Logger`.
    init = DEST / "__init__.py"
    if not init.exists():
        init.write_text('"""Vendored from the feat project — edit THERE, then re-run sync_features."""\n')
    for feature, files in VENDOR.items():
        src = FEATURES / feature / "v1" / "py"
        for from_name, to_name in files:
            shutil.copyfile(src / from_name, DEST / to_name)
            print(f"vendored {feature}/{from_name} -> lib/{to_name}")

    FEATS.mkdir(parents=True, exist_ok=True)
    feats_init = FEATS / "__init__.py"
    if not feats_init.exists():
        feats_init.write_text('"""Vendored feat backend features — edit in feat/, re-run sync_features."""\n')
    for feature, (version, file_name) in SLOTS.items():
        src = FEATURES / feature / version / "py" / file_name
        if feature == "loader":
            # host module imported by the app, not a slot resident: features/loader.py
            shutil.copyfile(src, FEATS / file_name)
            print(f"vendored {feature}/{version}/py/{file_name} -> features/{file_name}")
            continue
        dest_dir = FEATS / feature  # loader id layout: stat-event/stat-event.py
        dest_dir.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dest_dir / file_name)
        print(f"vendored {feature}/{version}/py/{file_name} -> features/{feature}/{file_name}")
    print("done — run the backend suite to verify")


if __name__ == "__main__":
    main()
