#!/usr/bin/env python3
"""Package ns3 extensions deterministically and regenerate registry.json.

Reads every subdirectory inside `extensions/` containing `manifest.json` and
`index.js`, writes `packages/<id>.ns3ext` with fixed ZIP timestamps so checksums
only change when extension content changes, and outputs `registry.json` matching
ns3's registry schema v1.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXTENSIONS_DIR = ROOT / "extensions"
PACKAGES_DIR = ROOT / "packages"
REGISTRY_PATH = ROOT / "registry.json"

REPO_RAW_BASE = (
    os.environ.get("NS3_EXTENSIONS_RAW_BASE", "").strip().rstrip("/")
    or "https://raw.githubusercontent.com/ns3app/ns3-extensions/main"
)

NAME_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")
SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$")
FIXED_ZIP_TIME = (2026, 1, 1, 0, 0, 0)


def validate_manifest(ext_dir: Path, manifest: dict) -> tuple[str, str]:
    name = str(manifest.get("name", "")).strip()
    version = str(manifest.get("version", "")).strip()
    if not NAME_RE.match(name):
        raise ValueError(f"{ext_dir.name}: invalid manifest name {name!r}")
    if name != ext_dir.name:
        raise ValueError(
            f"{ext_dir.name}: directory name must match manifest name {name!r}"
        )
    if not SEMVER_RE.match(version):
        raise ValueError(f"{name}: invalid semver version {version!r}")
    min_app = manifest.get("minAppVersion")
    if isinstance(min_app, str) and min_app.strip():
        if not SEMVER_RE.match(min_app.strip()):
            raise ValueError(f"{name}: invalid minAppVersion {min_app!r}")
    return name, version


def write_deterministic_zip(out_path: Path, files: dict[str, bytes]) -> bytes:
    tmp_path = out_path.with_suffix(".ns3ext.tmp")
    with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for rel_name in sorted(files):
            info = zipfile.ZipInfo(filename=rel_name, date_time=FIXED_ZIP_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            zf.writestr(info, files[rel_name])
    data = tmp_path.read_bytes()
    if out_path.exists() and out_path.read_bytes() == data:
        tmp_path.unlink()
    else:
        tmp_path.replace(out_path)
    return data


def main() -> int:
    if not EXTENSIONS_DIR.is_dir():
        print(f"Missing directory: {EXTENSIONS_DIR}", file=sys.stderr)
        return 1

    PACKAGES_DIR.mkdir(parents=True, exist_ok=True)
    expected_packages: set[str] = set()
    entries: list[dict] = []

    for ext_dir in sorted(p for p in EXTENSIONS_DIR.iterdir() if p.is_dir()):
        manifest_path = ext_dir / "manifest.json"
        index_path = ext_dir / "index.js"
        if not manifest_path.is_file() or not index_path.is_file():
            raise FileNotFoundError(
                f"{ext_dir.name}: must contain both manifest.json and index.js"
            )

        manifest_bytes = manifest_path.read_bytes()
        index_bytes = index_path.read_bytes()
        manifest = json.loads(manifest_bytes.decode("utf-8"))
        name, version = validate_manifest(ext_dir, manifest)

        pkg_filename = f"{name}.ns3ext"
        expected_packages.add(pkg_filename)
        pkg_bytes = write_deterministic_zip(
            PACKAGES_DIR / pkg_filename,
            {"index.js": index_bytes, "manifest.json": manifest_bytes},
        )
        digest = hashlib.sha256(pkg_bytes).hexdigest()

        entry: dict = {
            "id": name,
            "displayName": str(manifest.get("displayName") or name).strip(),
            "description": str(manifest.get("description") or "").strip(),
            "version": version,
            "url": f"{REPO_RAW_BASE}/packages/{pkg_filename}",
            "sha256": digest,
        }
        min_app = manifest.get("minAppVersion")
        if isinstance(min_app, str) and min_app.strip():
            entry["minAppVersion"] = min_app.strip()
        if manifest.get("autoInstall") is False:
            entry["autoInstall"] = False

        entries.append(entry)
        print(f"Packed {pkg_filename} v{version} ({len(pkg_bytes)} bytes, sha256={digest[:12]}...)")

    # Remove stale packages whose source folders were deleted.
    for existing in sorted(PACKAGES_DIR.glob("*.ns3ext")):
        if existing.name not in expected_packages:
            existing.unlink()
            print(f"Removed stale package {existing.name}")

    registry = {
        "schemaVersion": 1,
        "extensions": entries,
    }
    rendered = json.dumps(registry, indent=2, ensure_ascii=False) + "\n"
    if not REGISTRY_PATH.exists() or REGISTRY_PATH.read_text("utf-8") != rendered:
        REGISTRY_PATH.write_text(rendered, "utf-8")
        print(f"Updated {REGISTRY_PATH.name} ({len(entries)} extensions)")
    else:
        print(f"{REGISTRY_PATH.name} already up to date ({len(entries)} extensions)")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
