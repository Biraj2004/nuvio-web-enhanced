import argparse
import hashlib
import json
import os
import zipfile

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DEFAULT_EXTENSION_DIR = os.path.join(REPO_ROOT, "NuvioCorsExtension")
DEFAULT_OUT_DIR = os.path.join(REPO_ROOT, "releases")

INCLUDED_FILES = [
    "manifest.json",
    "rules.json",
    "status.js",
    "icons/icon16.png",
    "icons/icon32.png",
    "icons/icon48.png",
    "icons/icon128.png",
]


def load_manifest(extension_dir: str) -> dict:
    manifest_path = os.path.join(extension_dir, "manifest.json")
    with open(manifest_path, "r", encoding="utf-8") as fh:
        manifest = json.load(fh)

    if manifest.get("manifest_version") != 3:
        raise ValueError(f"Expected manifest_version 3, got {manifest.get('manifest_version')!r}")
    if not manifest.get("version"):
        raise ValueError("manifest.json is missing a 'version' field")

    for icon_rel in (manifest.get("icons") or {}).values():
        icon_path = os.path.join(extension_dir, icon_rel)
        if not os.path.isfile(icon_path):
            raise FileNotFoundError(f"Manifest icon missing: {icon_path}")

    rules_path = os.path.join(extension_dir, "rules.json")
    with open(rules_path, "r", encoding="utf-8") as fh:
        rules = json.load(fh)
    if not isinstance(rules, list) or len(rules) == 0:
        raise ValueError("rules.json must be a non-empty JSON array")
    rule_ids = [r.get("id") for r in rules]
    if len(set(rule_ids)) != len(rule_ids):
        raise ValueError("rules.json contains duplicate rule IDs")

    return manifest


def create_extension_zip(extension_dir: str, out_dir: str, write_sha256: bool = False) -> tuple[str, str, str]:
    manifest = load_manifest(extension_dir)
    version = str(manifest["version"]).lstrip("v")
    os.makedirs(out_dir, exist_ok=True)

    zip_filename = f"nuvio-cors-extension-v{version}.zip"
    zip_path = os.path.join(out_dir, zip_filename)

    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel_path in sorted(INCLUDED_FILES):
            full_path = os.path.join(extension_dir, rel_path)
            if not os.path.isfile(full_path):
                raise FileNotFoundError(f"Required extension asset missing: {full_path}")
            # Fixed timestamp keeps ZIP bytes reproducible across runs for identical inputs.
            info = zipfile.ZipInfo(rel_path, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            with open(full_path, "rb") as asset_fh:
                zf.writestr(info, asset_fh.read())

    digest = hashlib.sha256()
    with open(zip_path, "rb") as zip_fh:
        for chunk in iter(lambda: zip_fh.read(65536), b""):
            digest.update(chunk)
    sha256_hex = digest.hexdigest()

    if write_sha256:
        sha_path = f"{zip_path}.sha256"
        with open(sha_path, "w", encoding="utf-8") as sha_fh:
            sha_fh.write(f"{sha256_hex}  {zip_filename}\n")

    return zip_path, sha256_hex, version


def main() -> None:
    parser = argparse.ArgumentParser(description="Package Nuvio CORS Unlocker extension ZIP.")
    parser.add_argument("--extension-dir", default=DEFAULT_EXTENSION_DIR)
    parser.add_argument("--out-dir", default=DEFAULT_OUT_DIR)
    parser.add_argument("--sha256", action="store_true", help="Write sibling .sha256 checksum file.")
    args = parser.parse_args()

    zip_path, sha256_hex, version = create_extension_zip(
        extension_dir=args.extension_dir,
        out_dir=args.out_dir,
        write_sha256=args.sha256,
    )
    print(f"Packaged Nuvio CORS Unlocker v{version}")
    print(f"ZIP: {zip_path} ({os.path.getsize(zip_path)} bytes)")
    print(f"SHA256: {sha256_hex}")


if __name__ == "__main__":
    main()
