"""Ubuntu native GUI smoke in a private Xvfb and D-Bus session.

Requires the distro AT-SPI introspection binding and Openbox/wmctrl. The
artifact report distinguishes missing accessibility infrastructure from a
running application's behavior failure. A screenshot alone is never a pass.
"""

import ast
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
import time


APP_TITLE = "WhatShouldIPlay"
CHOSEN_ID = "manual:linux-smoke-shooter"
CHOSEN_NAME = "Synthetic Linux Shooter"
OTHER_ID = "manual:linux-smoke-rpg"
STATE_VERSION = 4
STATE_FILE = "desktop-state.v4.json"
POOL_TEXT = re.compile(r"Current pool:\s*1\s+unique\s+games?\b", re.IGNORECASE)


class Unavailable(RuntimeError):
    """A prerequisite of the hosted GUI test could not be established."""


class SmokeFailure(RuntimeError):
    """The release executable ran but failed a user-path assertion."""


def require(condition, message):
    if not condition:
        raise SmokeFailure(message)


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def command(args, *, timeout=5):
    return subprocess.run(args, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          timeout=timeout, check=False)


def initialize_accessibility():
    """Activate the AT-SPI bus on this test's session, without host settings."""
    args = ["gdbus", "call", "--session", "--dest", "org.a11y.Bus", "--object-path", "/org/a11y/bus"]
    address = command([*args, "--method", "org.a11y.Bus.GetAddress"], timeout=8)
    if address.returncode:
        raise Unavailable(f"AT-SPI address unavailable: {address.stderr.strip()}")
    try:
        (bus_address,) = ast.literal_eval(address.stdout.strip())
        if not isinstance(bus_address, str) or not bus_address.startswith("unix:"):
            raise ValueError("expected a local accessibility bus")
    except (ValueError, SyntaxError, TypeError) as error:
        raise Unavailable("Could not decode the isolated AT-SPI address") from error
    os.environ["AT_SPI_BUS_ADDRESS"] = bus_address
    enabled = command([*args, "--method", "org.freedesktop.DBus.Properties.Set",
                       "org.a11y.Status", "IsEnabled", "<true>"], timeout=8)
    if enabled.returncode:
        raise Unavailable(f"AT-SPI activation failed: {enabled.stderr.strip()}")
    import gi
    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi
    if Atspi.init() not in (0, 1):
        raise Unavailable("AT-SPI initialization failed")
    Atspi.set_timeout(1200, 3000)
    return Atspi


def seed_state(state_path):
    records = [
        {"id": CHOSEN_ID, "name": CHOSEN_NAME},
        {"id": OTHER_ID, "name": "Synthetic Linux RPG"},
    ]
    settings = {
        "ui_lang": "en", "theme": "dark",
        "include_steamcharts": False, "include_steamdb": False,
        "include_twitch": False, "include_itchio": False,
        "include_steam_import": False, "include_manual": True, "include_scanned": False,
        "weighted_mode": False, "adaptive_recommendations": False,
        "cooldown_spins": 0, "reduced_spin_animation": True,
        "filters": {
            "genres": ["shooter"], "play_modes": ["single-player"],
            "include_unknown_categories": False,
        },
    }
    attributes = {
        CHOSEN_ID: {"genres": ["shooter"], "playModes": ["single-player"]},
        OTHER_ID: {"genres": ["rpg"], "playModes": ["single-player"]},
    }
    write_json(state_path, {
        "version": STATE_VERSION,
        "state": {
            "manual_records": records, "history": [], "played_ids": [],
            "completed_ids": [], "settings": settings, "category_overrides": attributes,
        },
    })
    return records


def read_state(state_path):
    stored = json.loads(state_path.read_text(encoding="utf-8"))
    require(stored.get("version") == STATE_VERSION, "Unexpected local state version")
    return stored["state"]


def matches_window(pid):
    result = command(["wmctrl", "-lp"])
    if result.returncode:
        return []
    windows = []
    for line in result.stdout.splitlines():
        parts = line.split(maxsplit=4)
        if len(parts) == 5 and parts[2] == str(pid) and parts[4].strip() == APP_TITLE:
            windows.append(parts[0])
    return windows


def wait_for(check, seconds, message, *, error_type=SmokeFailure, proc=None):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if proc and proc.poll() is not None:
            raise SmokeFailure(f"Native executable exited with code {proc.returncode}: {message}")
        result = check()
        if result:
            return result
        time.sleep(0.2)
    raise error_type(message)


def children(accessible, deadline=None):
    try:
        count = accessible.get_child_count()
    except Exception:
        return
    for index in range(min(count, 350)):
        if deadline is not None and time.monotonic() >= deadline:
            break
        try:
            child = accessible.get_child_at_index(index)
            if child is not None:
                yield child
        except Exception:
            # Live web views can replace accessible objects between calls.
            continue


def app_accessible(atspi, pid):
    desktop = atspi.get_desktop(0)
    # Process identity on the isolated accessibility bus is essential. WebKit's
    # descendant accessibility objects can live in a different renderer PID.
    matches = []
    for app in children(desktop):
        try:
            if app.get_process_id() == pid:
                matches.append(app)
        except Exception:
            continue
    if len(matches) == 1:
        return matches[0]
    return None


def inspect_tree(root, *, max_nodes=800, seconds=5):
    """Bound remote accessibility traversal even if the renderer is stale."""
    rows = []
    pending = [(root, 0)]
    deadline = time.monotonic() + seconds
    while pending and len(rows) < max_nodes and time.monotonic() < deadline:
        node, depth = pending.pop()
        if depth > 28:
            continue
        try:
            name = node.get_name() or ""
            role = node.get_role_name() or ""
        except Exception:
            continue
        text = ""
        if not name and role in {"text", "label", "paragraph", "static", "heading"}:
            try:
                interface = node.get_text_iface()
                if interface:
                    count = interface.get_character_count()
                    if count > 0:
                        text = interface.get_text(0, min(count, 600))
            except Exception:
                pass
        rows.append((node, {"depth": depth, "role": role, "name": name, "text": text}))
        # Request attributes on web document objects so the accessibility
        # client actually enters the WebKit renderer tree.
        if "document" in role or "web" in role:
            try:
                node.get_attributes()
            except Exception:
                pass
        pending.extend((child, depth + 1) for child in reversed(list(children(node, deadline))))
    return rows


def flattened(rows):
    return "\n".join(item["name"] + " " + item["text"] for _, item in rows)


def exact_named(rows, name, *, role=None):
    return [node for node, item in rows
            if item["name"] == name and (role is None or item["role"] == role)]


def save_tree(directory, name, rows):
    write_json(directory / f"{name}-accessibility.json", [item for _, item in rows])


def capture_window(directory, name, window, report):
    if not shutil.which("import"):
        report["screenshots"].append({"name": name, "status": "unavailable: ImageMagick import missing"})
        return
    path = directory / f"{name}.png"
    try:
        result = command(["import", "-window", window, str(path)], timeout=8)
        if result.returncode or not path.is_file() or not path.stat().st_size:
            report["screenshots"].append({"name": name, "status": "capture failed", "detail": result.stderr.strip()})
        else:
            report["screenshots"].append({"name": name, "status": "captured", "path": path.name})
    except subprocess.TimeoutExpired:
        report["screenshots"].append({"name": name, "status": "capture timed out"})


def launch(binary, directory, phase):
    with (directory / f"{phase}-app.log").open("w", encoding="utf-8") as log:
        proc = subprocess.Popen([str(binary)], cwd=directory, stdout=log, stderr=subprocess.STDOUT)
    return proc


def cleanup(proc):
    if proc and proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)


def close_window(proc, window, phase_report):
    # WMCTRL asks our private Openbox to deliver a normal window close request
    # to the exact window owned by this test's release executable.
    require(window in matches_window(proc.pid), "Window ownership changed before close")
    result = command(["wmctrl", "-ic", window])
    require(result.returncode == 0, f"Native close request failed: {result.stderr.strip()}")
    try:
        code = proc.wait(timeout=12)
    except subprocess.TimeoutExpired as error:
        raise SmokeFailure("Native executable did not exit normally after window close") from error
    phase_report["closeExitCode"] = code
    require(code == 0, f"Native window close exited with code {code}")


def accessible_home(atspi, proc, directory, window, phase, report):
    latest = []

    def inspect():
        nonlocal latest
        app = app_accessible(atspi, proc.pid)
        if app is None:
            return None
        latest = inspect_tree(app)
        save_tree(directory, f"{phase}-latest", latest)
        # A registered GTK window alone cannot establish web accessibility.
        if not exact_named(latest, "Instant pick", role="push button") or not POOL_TEXT.search(flattened(latest)):
            return None
        return latest

    try:
        rows = wait_for(inspect, 20, "Native window mapped, but accessible web controls were unavailable",
                        error_type=Unavailable, proc=proc)
    except Unavailable:
        capture_window(directory, f"{phase}-accessibility-unavailable", window, report)
        if exact_named(latest, "Instant pick", role="push button"):
            raise SmokeFailure("Accessible instant pick was present but the singleton pool count was incorrect")
        raise
    require(POOL_TEXT.search(flattened(rows)), "Accessible UI did not report one eligible game")
    require(len(exact_named(rows, "Instant pick", role="push button")) == 1,
            "Expected exactly one accessible instant pick button")
    save_tree(directory, f"{phase}-home", rows)
    return rows


def receipt_tree(atspi, proc, directory, phase):
    def inspect():
        app = app_accessible(atspi, proc.pid)
        if app is None:
            return None
        rows = inspect_tree(app)
        save_tree(directory, f"{phase}-latest", rows)
        receipts = exact_named(rows, "Chosen game result")
        if len(receipts) != 1:
            return None
        receipt = inspect_tree(receipts[0])
        text = flattened(receipt)
        if CHOSEN_NAME not in text or not re.search(r"100(?:\.0)?\s*%", text):
            return None
        save_tree(directory, f"{phase}-receipt", receipt)
        return receipt

    return wait_for(inspect, 15, "Accessible receipt did not show the expected game and 100% odds",
                    proc=proc)


def activate_pick(atspi, button):
    states = button.get_state_set()
    require(states.contains(atspi.StateType.ENABLED) and states.contains(atspi.StateType.SHOWING),
            "Accessible instant pick button is disabled or hidden")
    action = button.get_action_iface()
    require(action is not None, "Accessible instant pick control lacks an action")
    names = [action.get_action_name(index) for index in range(action.get_n_actions())]
    choices = [index for index, name in enumerate(names) if name.lower() in {"click", "press", "activate"}]
    require(len(choices) == 1, f"Unexpected accessible instant pick actions: {names}")
    # Only invoke the exact game-picking action. Never invoke links, launch
    # buttons, account imports or any input outside this app's accessible tree.
    require(action.do_action(choices[0]), "AT-SPI instant pick action failed")
    return names[choices[0]]


def verify_persistence(state_path, records):
    def saved():
        try:
            state = read_state(state_path)
        except (OSError, json.JSONDecodeError):
            return None
        return state if len(state["history"]) >= 1 else None

    state = wait_for(saved, 10, "Native pick was not saved to the synthetic workspace")
    require(state["manual_records"] == records, "Manual game IDs changed during pick")
    require(len(state["history"]) == 1, "Expected one persisted receipt")
    receipt = state["history"][0]
    require(receipt["id"] == CHOSEN_ID and receipt["name"] == CHOSEN_NAME and receipt["odds"] == 1,
            f"Unexpected persisted receipt: {receipt}")
    require(state["settings"]["filters"]["genres"] == ["shooter"] and
            state["settings"]["filters"]["play_modes"] == ["single-player"],
            "Category selection changed during pick")
    require(any(event["gameId"] == CHOSEN_ID and event["kind"] == "chosen" for event in state["journal"]),
            "Matching chosen journal entry was not saved")
    return state


def main():
    if platform.system() != "Linux" or len(sys.argv) != 3:
        print("Run in the isolated Linux smoke wrapper.", file=sys.stderr)
        return 2
    binary, directory = (Path(value).resolve() for value in sys.argv[1:])
    state_dir = directory / "state"
    if Path(os.environ.get("WSIP_DATA_DIR", "/")).resolve() != state_dir or not os.environ.get("DISPLAY"):
        print("Synthetic state and Xvfb session required.", file=sys.stderr)
        return 2
    report_path = directory / "report.json"
    with binary.open("rb") as executable:
        digest = hashlib.file_digest(executable, "sha256").hexdigest()
    report = {
        "status": "running", "revision": os.environ.get("GITHUB_SHA", "local"),
        "binary": str(binary), "sha256": digest,
        "host": platform.platform(), "phases": [], "screenshots": [],
        "network": "disabled sources and failed loopback proxy; no live provider actions",
    }
    write_json(report_path, report)
    proc = None
    manager = None
    try:
        try:
            atspi = initialize_accessibility()
        except (ImportError, subprocess.TimeoutExpired) as error:
            raise Unavailable("AT-SPI runtime could not initialize") from error
        with (directory / "openbox.log").open("w", encoding="utf-8") as log:
            manager = subprocess.Popen(["openbox", "--sm-disable"], cwd=directory,
                                       stdout=log, stderr=subprocess.STDOUT)
        wait_for(lambda: "Name: Openbox" in command(["wmctrl", "-m"]).stdout, 8,
                 "Private window manager unavailable", error_type=Unavailable, proc=manager)
        state_path = state_dir / STATE_FILE
        records = seed_state(state_path)
        shutil.copy2(state_path, directory / "seed-state.json")
        for phase in ["pick", "restart"]:
            proc = launch(binary, directory, phase)
            current = {"phase": phase, "pid": proc.pid}
            report["phases"].append(current)
            write_json(report_path, report)
            windows = wait_for(lambda: matches_window(proc.pid), 20,
                               f"{phase}: app window did not map", proc=proc)
            require(len(windows) == 1, f"Expected one process-owned {APP_TITLE} window")
            window = windows[0]
            current["window"] = window
            resized = command(["wmctrl", "-ir", window, "-e", "0,30,30,1180,820"])
            current["resizeAccepted"] = resized.returncode == 0
            capture_window(directory, phase + "-window", window, report)
            rows = accessible_home(atspi, proc, directory, window, phase, report)
            current["accessibleHome"] = True
            if phase == "pick":
                button = exact_named(rows, "Instant pick", role="push button")[0]
                current["action"] = activate_pick(atspi, button)
                receipt_tree(atspi, proc, directory, phase)
                saved = verify_persistence(state_path, records)
                current["persistedReceiptId"] = saved["history"][0]["id"]
                capture_window(directory, "pick-receipt", window, report)
                shutil.copy2(state_path, directory / "after-pick.json")
            else:
                receipt_tree(atspi, proc, directory, phase)
                restored = verify_persistence(state_path, records)
                require(restored == saved, "Local workspace changed during restart")
                current["restoredReceiptId"] = restored["history"][0]["id"]
                capture_window(directory, "restart-receipt", window, report)
            close_window(proc, window, current)
            proc = None
            write_json(report_path, report)
        report["status"] = "pass"
        code = 0
    except Unavailable as error:
        report["status"] = "unavailable"
        report["reason"] = str(error)
        code = 2
    except Exception as error:
        report["status"] = "fail"
        report["reason"] = repr(error)
        code = 1
    finally:
        # Failure screenshots and cleanup use only the exact processes started
        # in this private virtual display. A forced cleanup never counts as a
        # successful normal close.
        try:
            if proc and proc.poll() is None:
                windows = matches_window(proc.pid)
                if len(windows) == 1:
                    capture_window(directory, "incomplete-window", windows[0], report)
        except subprocess.TimeoutExpired:
            report["cleanupScreenshot"] = "window query timed out"
        finally:
            try:
                cleanup(proc)
            finally:
                cleanup(manager)
        write_json(report_path, report)
    print(json.dumps(report, indent=2))
    return code


if __name__ == "__main__":
    # An outer timeout can terminate the whole private Xvfb/D-Bus process group.
    # No unrelated desktop process is queried, targeted or terminated.
    sys.exit(main())
