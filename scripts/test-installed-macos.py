"""Unpublished macOS candidate rehearsal on an ephemeral GitHub runner.

Run: python3 scripts/test-installed-macos.py candidate "$RUNNER_TEMP/wsip-rehearsal"
This launches the actual bundled binary and checks its workspace writer lease.
It does not drive the UI, sign, notarize, or install in a real Applications folder.
"""

import hashlib
import json
import os
from pathlib import Path
import platform
import plistlib
import re
import shutil
import stat
import subprocess
import sys
import time
import zipfile


BUNDLE = "WhatShouldIPlay.app"
EXECUTABLE = "pick-a-game-desktop"
IDENTIFIER = "io.optimumaf.whatshouldiplay"
LOCK = "desktop-state.writer.lock"
LEGACY = "desktop-state.v3.json"
CURRENT = "desktop-state.v4.json"
ARCHITECTURES = {"arm64": "arm64", "x64": "x86_64"}


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def sha256(path):
    with path.open("rb") as handle:
        digest = hashlib.sha256()
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
        return digest.hexdigest()


def regular(path):
    require(path.is_file() and not path.is_symlink(), f"Expected regular file: {path}")
    return path


def new_directory(path, runner_temp):
    """Resolve the existing parent before creating anything; never reuse a directory."""
    require(runner_temp.is_dir() and path.is_absolute(), "Use an absolute directory inside RUNNER_TEMP")
    require(path.name not in {"", ".", ".."}, "Name a new rehearsal directory")
    root = runner_temp.resolve(strict=True)
    parent = path.parent.resolve(strict=True)
    target = parent / path.name
    require(target != root and target.is_relative_to(root), "Rehearsal directory must be inside RUNNER_TEMP")
    require(not target.exists() and not target.is_symlink(), "Rehearsal directory must be new")
    return target


def check_plist(info, manifest):
    expected = {
        "CFBundleIdentifier": IDENTIFIER,
        "CFBundleName": "WhatShouldIPlay",
        "CFBundleDisplayName": "WhatShouldIPlay",
        "CFBundlePackageType": "APPL",
        "CFBundleExecutable": EXECUTABLE,
        "CFBundleShortVersionString": manifest["version"],
    }
    for key, value in expected.items():
        require(info.get(key) == value, f"Unexpected {key}: {info.get(key)!r} (expected {value!r})")
    # cargo-bundle 0.12 uses a UTC YYYYMMDD.HHMMSS build stamp here.
    build = info.get("CFBundleVersion")
    require(isinstance(build, str) and re.fullmatch(r"\d{8}\.\d{6}", build), "Missing bundle build stamp")
    time.strptime(build, "%Y%m%d.%H%M%S")
    return dict(expected, CFBundleVersion=build)


def check_archive(package, manifest):
    """Preflight the ditto archive; no path traversal, links, or special files."""
    with zipfile.ZipFile(package) as archive:
        seen = set()
        for member in archive.infolist():
            name = member.filename.rstrip("/")
            parts = name.split("/")
            require(all(part not in {"", ".", ".."} and ":" not in part and "\\" not in part for part in parts),
                    f"Unsafe ZIP path: {member.filename}")
            require(parts[0] in {BUNDLE, "__MACOSX"}, f"Unexpected ZIP root: {member.filename}")
            folded = name.casefold()
            require(folded not in seen, f"Duplicate ZIP member: {member.filename}")
            seen.add(folded)
            kind = stat.S_IFMT(member.external_attr >> 16)
            require(kind in {0, stat.S_IFREG, stat.S_IFDIR}, f"Unsafe ZIP member: {member.filename}")
        plist = plistlib.loads(archive.read(f"{BUNDLE}/Contents/Info.plist"))
        require(f"{BUNDLE}/Contents/MacOS/{EXECUTABLE}".casefold() in seen,
                "The archive lacks the declared executable")
        return check_plist(plist, manifest)


def inspect_candidate(directory, expected_commit=None, expected_arch=None):
    require(directory.is_dir() and not directory.is_symlink(), "Candidate directory unavailable")
    manifests = list(directory.glob("*-candidate.json"))
    require(len(manifests) == 1, "Expected one candidate manifest")
    manifest = json.loads(regular(manifests[0]).read_text(encoding="utf-8-sig"))
    version, commit, architecture = (manifest.get(key) for key in ("version", "commit", "architecture"))
    require(isinstance(version, str) and re.fullmatch(r"\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?", version),
            "Malformed candidate version")
    require(isinstance(commit, str) and re.fullmatch(r"[a-f0-9]{40}", commit), "Malformed candidate commit")
    require(not expected_commit or commit == expected_commit, "Candidate commit differs from this CI revision")
    require(architecture in ARCHITECTURES and (not expected_arch or architecture == expected_arch),
            "Candidate architecture differs from this runner")
    require(manifest.get("platform") == "macos" and manifest.get("format") == "app-bundle",
            "Expected macOS app bundle candidate")
    require(manifest.get("signing") == manifest.get("notarization") == "not-verified",
            "Unexpected macOS signing or notarization manifest status")
    stem = f"WhatShouldIPlay-{version}-macos-{architecture}-app-bundle"
    require(manifests[0].name == f"{stem}-candidate.json" and manifest.get("package") == f"{stem}.app.zip"
            and manifest.get("checksum") == f"{stem}-SHA256SUMS.txt", "Candidate filenames differ from manifest")
    packages = list(directory.glob("*.app.zip"))
    require(len(packages) == 1 and packages[0].name == manifest["package"], "Expected one declared app archive")
    package = regular(packages[0])
    digest = sha256(package)
    require(digest == manifest.get("sha256"), "Candidate archive SHA-256 mismatch")
    checksum = regular(directory / manifest["checksum"]).read_text(encoding="ascii").strip()
    require(checksum == f"{digest} *{package.name}", "Candidate checksum file mismatch")
    return package, manifest, check_archive(package, manifest)


def checked_bundle(bundle, manifest):
    require(bundle.is_dir() and not bundle.is_symlink(), "Expected an app bundle directory")
    digest = hashlib.sha256()
    for path in sorted(bundle.rglob("*")):
        require(not path.is_symlink() and (path.is_file() or path.is_dir()), f"Unexpected bundle entry: {path}")
        if path.is_file():
            digest.update(path.relative_to(bundle).as_posix().encode("utf-8") + b"\0")
            digest.update(bytes.fromhex(sha256(path)))
    with regular(bundle / "Contents" / "Info.plist").open("rb") as handle:
        info = check_plist(plistlib.load(handle), manifest)
    executable = regular(bundle / "Contents" / "MacOS" / EXECUTABLE)
    require(os.access(executable, os.X_OK), "Bundled binary is not executable")
    return executable, digest.hexdigest(), info


def ditto(source, target, *, extract=False):
    require(not target.exists() and not target.is_symlink(), f"Refusing to replace {target}")
    args = ["/usr/bin/ditto", "-x", "-k"] if extract else ["/usr/bin/ditto"]
    subprocess.run([*args, str(source), str(target)], check=True, timeout=90)


def move_test_app(source, target, root):
    require(source.name == target.name == BUNDLE, "Expected only the test app bundle")
    require(not source.is_symlink() and source.is_dir(), "Test app bundle missing")
    require(source.resolve(strict=True).is_relative_to(root)
            and target.parent.resolve(strict=True).is_relative_to(root), "Move must stay within the rehearsal")
    require(not target.exists() and not target.is_symlink(), "Archive destination must be new")
    source.rename(target)


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")


def synthetic_state(version):
    records = [{"id": "manual:mac-shooter", "name": "Synthetic Mac Shooter"},
               {"id": "manual:mac-rpg", "name": "Synthetic Mac RPG"}]
    return {"version": version, "state": {
        "manual_records": records,
        "history": [{"id": records[0]["id"], "name": records[0]["name"], "display_name": records[0]["name"],
                     "sources": "Manual library", "source_ids": ["manual"], "odds": 1.0}],
        "played_ids": [records[0]["id"]], "completed_ids": [],
        "settings": {"ui_lang": "en", "theme": "dark", "include_manual": True,
                     "include_steamcharts": False, "include_steamdb": False, "include_twitch": False,
                     "include_itchio": False, "include_steam_import": False, "include_scanned": False,
                     "weighted_mode": False, "adaptive_recommendations": False, "cooldown_spins": 0,
                     "reduced_spin_animation": True},
    }}


def verify_state(path, fixture, version):
    actual = json.loads(regular(path).read_text(encoding="utf-8"))
    require(actual["version"] == version, "Unexpected workspace version")
    actual_state = actual["state"]
    expected = fixture["state"]
    for key in ("manual_records", "played_ids", "completed_ids"):
        require(actual_state[key] == expected[key], f"Saved workspace changed {key}")
    require(len(actual_state["history"]) == len(expected["history"]), "Saved receipt count changed")
    for actual_receipt, expected_receipt in zip(actual_state["history"], expected["history"]):
        require(all(actual_receipt.get(key) == value for key, value in expected_receipt.items()), "Saved receipt changed")
    require(all(actual_state["settings"].get(key) == value for key, value in expected.get("settings", {}).items()),
            "Saved settings changed")
    return sha256(path)


def locked(path):
    import fcntl
    with regular(path).open("r+b") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return True
        fcntl.flock(handle, fcntl.LOCK_UN)
        return False


def launch(executable, state_dir, root, phase):
    env = os.environ.copy()
    env.update({"WSIP_DATA_DIR": str(state_dir), "HOME": str(root / "home"), "TMPDIR": str(root / "tmp")})
    for variable in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
        env[variable] = "http://127.0.0.1:9"
    env.update(NO_PROXY="", no_proxy="")
    phase["dataDirectory"] = str(state_dir)
    logfile = root / f"{phase['name']}.log"
    with logfile.open("wb") as log:
        proc = subprocess.Popen([str(executable)], cwd=root, env=env, stdout=log, stderr=subprocess.STDOUT)
        phase["pid"] = proc.pid
        writer = state_dir / LOCK
        try:
            deadline = time.monotonic() + 25
            while time.monotonic() < deadline:
                require(proc.poll() is None, f"App exited during startup: {proc.returncode}")
                if writer.is_file() and locked(writer):
                    break
                time.sleep(0.25)
            else:
                raise RuntimeError("App did not acquire the workspace writer lease")
            time.sleep(2)
            require(proc.poll() is None and locked(writer), "App lost liveness or its writer lease")
            phase["writerLeaseHeld"] = True
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=5)
            phase["exitCode"] = proc.returncode
        require(proc.returncode in {0, -15}, "App failed or required forced cleanup")
        require(not locked(writer), "App writer lease was not released after stopping")
        phase["writerLeaseReleased"] = True


def rehearse(root, package, manifest, archive_plist, report):
    for directory in ("Applications", "archive", "data", "home", "tmp"):
        (root / directory).mkdir(mode=0o700)
    archive = root / "archive"
    unpacked = root / "extracted"
    ditto(package, unpacked, extract=True)
    bundled = unpacked / BUNDLE
    binary, fingerprint, plist = checked_bundle(bundled, manifest)
    require(plist == archive_plist, "Extracted bundle plist changed")
    arches = subprocess.check_output(["/usr/bin/lipo", "-archs", str(binary)], text=True, timeout=15).split()
    require(arches == [ARCHITECTURES[manifest["architecture"]]], "Mach-O architecture differs from manifest")
    report.update(bundlePlist=plist, binaryArchitecture=arches, bundleContentSha256=fingerprint)

    installed = root / "Applications" / BUNDLE
    ditto(bundled, installed)
    protected = archive / "pre-replacement"
    protected.mkdir()
    ditto(installed, protected / BUNDLE)

    def check_copy(bundle):
        executable, digest, info = checked_bundle(bundle, manifest)
        require(digest == fingerprint and info == plist, "Candidate copy content changed")
        return executable

    def run(name, data):
        phase = {"name": name}
        report["phases"].append(phase)
        launch(check_copy(installed), data, root, phase)
        write_json(root / "report.json", report)
        return phase

    fresh = root / "data" / "fresh"
    fresh.mkdir()
    phase = run("fresh", fresh)
    phase["currentStateCreated"] = (fresh / CURRENT).exists()
    if phase["currentStateCreated"]:
        saved = json.loads(regular(fresh / CURRENT).read_text(encoding="utf-8"))
        require(saved["version"] == 4 and all(saved["state"][key] == [] for key in
                ("manual_records", "history", "played_ids", "completed_ids")), "Fresh workspace contains unexpected data")

    legacy = root / "data" / "legacy"
    legacy.mkdir()
    shutil.copy2(Path(__file__).resolve().parents[1] / "tests" / "fixtures" / LEGACY, legacy / LEGACY)
    fixture = json.loads((legacy / LEGACY).read_text(encoding="utf-8"))
    shutil.copy2(legacy / LEGACY, protected / LEGACY)
    legacy_hash = sha256(legacy / LEGACY)
    replaced = archive / "replaced"
    replaced.mkdir()
    move_test_app(installed, replaced / BUNDLE, root)
    ditto(bundled, installed)
    phase = run("same-candidate-replacement-legacy-workspace", legacy)
    require(sha256(legacy / LEGACY) == legacy_hash, "Legacy workspace bytes changed during replacement")
    phase["legacySha256"] = legacy_hash
    # Loading V3 is read-only. A real application edit would persist V4.
    if (legacy / CURRENT).exists():
        phase["migration"] = {"status": "app wrote V4", "sha256": verify_state(legacy / CURRENT, fixture, 4)}
    else:
        phase["migration"] = {"status": "V4 was not written on startup. Migration save remains untested."}

    current = root / "data" / "current"
    current.mkdir()
    fixture = synthetic_state(4)
    write_json(current / CURRENT, fixture)
    shutil.copy2(current / CURRENT, protected / CURRENT)
    current_hash = sha256(current / CURRENT)
    phase = run("replacement-current-workspace-fixture", current)
    phase["preservedStateSha256"] = verify_state(current / CURRENT, fixture, 4)
    require(phase["preservedStateSha256"] == current_hash, "Current fixture bytes changed without edits")

    removed = archive / "removed"
    removed.mkdir()
    move_test_app(installed, removed / BUNDLE, root)
    require(not installed.exists(), "Simulated Applications dir still contains test app")
    check_copy(removed / BUNDLE)
    require(sha256(current / CURRENT) == current_hash and sha256(legacy / LEGACY) == legacy_hash,
            "Portable app removal changed local workspace data")
    report["phases"].append({"name": "portable-removal", "preservedStateSha256": current_hash})

    check_copy(protected / BUNDLE)
    require(sha256(protected / CURRENT) == current_hash and sha256(protected / LEGACY) == legacy_hash,
            "Protected rollback fixtures changed")
    ditto(protected / BUNDLE, installed)
    rollback = root / "data" / "rollback"
    rollback.mkdir()
    shutil.copy2(protected / CURRENT, rollback / CURRENT)
    phase = run("protected-same-candidate-rollback", rollback)
    phase["restoredStateSha256"] = verify_state(rollback / CURRENT, fixture, 4)
    require(phase["restoredStateSha256"] == current_hash and sha256(current / CURRENT) == current_hash
            and sha256(legacy / LEGACY) == legacy_hash, "Rollback changed protected or existing data")


def main():
    require(len(sys.argv) == 3, "Usage: test-installed-macos.py CANDIDATE NEW_RUNNER_TEMP_DIRECTORY")
    require(sys.platform == "darwin" and os.environ.get("GITHUB_ACTIONS") == "true",
            "Run this rehearsal on an ephemeral macOS GitHub Actions runner")
    require(os.environ.get("RUNNER_TEMP"), "RUNNER_TEMP is required")
    root = new_directory(Path(sys.argv[2]), Path(os.environ["RUNNER_TEMP"]))
    candidate = Path(sys.argv[1]).resolve(strict=True)
    require(not root.is_relative_to(candidate), "Candidate and rehearsal directories must be separate")
    arch = {"arm64": "arm64", "x86_64": "x64"}.get(platform.machine())
    require(arch is not None, "Unsupported macOS runner architecture")
    package, manifest, plist = inspect_candidate(candidate, os.environ.get("GITHUB_SHA"), arch)
    root.mkdir(mode=0o700)
    report = {"status": "running", "manifest": manifest, "host": platform.platform(), "phases": [],
              "scope": "Same-candidate replacement and rollback with synthetic saved state, process and writer lease evidence.",
              "network": "failed loopback proxies, no provider or account actions"}
    try:
        rehearse(root, package, manifest, plist, report)
        report["status"] = "pass"
    except Exception as error:
        report["status"] = "fail"
        report["reason"] = repr(error)
        raise
    finally:
        write_json(root / "report.json", report)
        print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
