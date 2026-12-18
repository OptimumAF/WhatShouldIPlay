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
POOL_TEXT = re.compile(r"Current pool:\s*([\d,]+)\s+unique\s+games?\b", re.IGNORECASE)
POOL_SUMMARY = "Eligible games and odds (1)"
RECEIPT_NAME = "Chosen game result"
RECEIPT_ODDS = re.compile(r"Odds this spin\s*:?\s*100(?:\.0+)?\s*%", re.IGNORECASE)
TEXT_ROLES = {"text", "label", "paragraph", "static", "heading", "status bar", "list item", "section"}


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


def read_property(errors, name, reader, default=None):
    try:
        return reader()
    except Exception as error:
        errors.append({"property": name, "error": f"{type(error).__name__}: {error}"})
        return default


def children(accessible, deadline=None, errors=None):
    errors = errors if errors is not None else []
    count = read_property(errors, "childCount", accessible.get_child_count)
    if count is None:
        return
    if count < 0:
        errors.append({"property": "childCount", "error": f"Negative child count: {count}"})
        return
    for index in range(min(count, 350)):
        if deadline is not None and time.monotonic() >= deadline:
            break
        child = read_property(errors, f"child[{index}]", lambda: accessible.get_child_at_index(index))
        if child is not None:
            yield child


def app_accessible(atspi, pid):
    desktop = atspi.get_desktop(0)
    # Process identity on the isolated accessibility bus is essential. WebKit's
    # descendant accessibility objects can live in a different renderer PID.
    matches = []
    errors = []
    for app in children(desktop, errors=errors):
        if read_property(errors, "processId", app.get_process_id) == pid:
            matches.append(app)
    if errors:
        print(f"AT-SPI application lookup diagnostics: {json.dumps(errors)}", file=sys.stderr)
    if len(matches) == 1:
        return matches[0]
    return None


def state_names(state_set):
    return [getattr(state, "value_nick", str(state)) for state in state_set.get_states()]


def inspect_tree(atspi, root, *, max_nodes=800, seconds=5):
    """Bound remote accessibility traversal even if the renderer is stale."""
    rows = []
    pending = [(root, 0)]
    deadline = time.monotonic() + seconds
    while pending and len(rows) < max_nodes and time.monotonic() < deadline:
        node, depth = pending.pop()
        if depth > 28:
            continue
        errors = []
        name = read_property(errors, "name", node.get_name, "") or ""
        role = read_property(errors, "role", node.get_role_name, "") or ""
        row = {"depth": depth, "role": role, "name": name, "text": "",
               "description": "", "errors": errors}
        rows.append((node, row))
        if role in TEXT_ROLES or name == RECEIPT_NAME:
            row["description"] = read_property(errors, "description", node.get_description, "") or ""
            interface = read_property(errors, "textInterface", node.get_text_iface)
            row["textInterface"] = interface is not None
            if interface is not None:
                # In the GI bindings, Accessible.get_text() is a deprecated
                # interface getter which shadows Text.get_text(start, end).
                # Dispatch through the interface explicitly, as pyatspi does.
                count = read_property(errors, "characterCount",
                                      lambda: atspi.Text.get_character_count(interface))
                row["characterCount"] = count
                if not isinstance(count, int) or count < 0:
                    if not any(item["property"] == "characterCount" for item in errors):
                        errors.append({"property": "characterCount", "error": "Missing or invalid character count"})
                elif count > 0:
                    text = read_property(errors, "text",
                                         lambda: atspi.Text.get_text(interface, 0, min(count, 600)))
                    if isinstance(text, str):
                        row["text"] = text
                        if not text:
                            errors.append({"property": "text", "error": "Empty text with positive character count"})
                    elif not any(item["property"] == "text" for item in errors):
                        errors.append({"property": "text", "error": f"Expected string, got {type(text).__name__}"})
        if name in {"Instant pick", RECEIPT_NAME}:
            row["states"] = read_property(errors, "states", lambda: state_names(node.get_state_set()), [])
        # Request attributes on web document objects so the accessibility
        # client actually enters the WebKit renderer tree.
        if "document" in role or "web" in role:
            read_property(errors, "documentAttributes", node.get_attributes)
        pending.extend((child, depth + 1)
                       for child in reversed(list(children(node, deadline, errors))))
    return rows


def flattened(rows):
    return "\n".join(" ".join(item.get(field, "") for field in ("name", "text", "description"))
                     for _, item in rows)


def exact_named(rows, name, *, role=None):
    return [node for node, item in rows
            if item["name"] == name and (role is None or item["role"] == role)]


def singleton_evidence(rows):
    counts = POOL_TEXT.findall(flattened(rows))
    summary = len(exact_named(rows, POOL_SUMMARY)) == 1
    # The candidate summary is independently exposed on WebKitGTK even if
    # the paragraph has no readable Text interface. Never use it to override
    # an accessible paragraph reporting a different pool size.
    if counts and any(count != "1" for count in counts):
        return None
    if counts and summary:
        return "current pool paragraph and eligible-odds summary"
    if counts:
        return "current pool paragraph"
    if summary:
        return "eligible-odds summary"
    return None


def receipt_matches(rows):
    title = any(item.get(field, "").strip() == CHOSEN_NAME
                for _, item in rows for field in ("name", "text"))
    if rows and not title:
        description = rows[0][1].get("description", "")
        title = bool(re.search(rf"\b{re.escape(CHOSEN_NAME)}(?=\s*(?:[.!,:;·]|$|Odds this spin))",
                               description))
    return title and bool(RECEIPT_ODDS.search(flattened(rows)))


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
        latest = inspect_tree(atspi, app)
        save_tree(directory, f"{phase}-latest", latest)
        # A registered GTK window alone cannot establish web accessibility.
        if not exact_named(latest, "Instant pick", role="push button") or not singleton_evidence(latest):
            return None
        return latest

    try:
        rows = wait_for(inspect, 20, "Native window mapped, but accessible web controls were unavailable",
                        error_type=Unavailable, proc=proc)
    except Unavailable:
        capture_window(directory, f"{phase}-accessibility-unavailable", window, report)
        if exact_named(latest, "Instant pick", role="push button"):
            raise SmokeFailure("Accessible instant pick was present but the singleton pool count could not be verified")
        raise
    report["phases"][-1]["singletonEvidence"] = singleton_evidence(rows)
    require(singleton_evidence(rows), "Accessible UI did not report one eligible game")
    require(len(exact_named(rows, "Instant pick", role="push button")) == 1,
            "Expected exactly one accessible instant pick button")
    save_tree(directory, f"{phase}-home", rows)
    return rows


def receipt_tree(atspi, proc, directory, phase):
    def inspect():
        app = app_accessible(atspi, proc.pid)
        if app is None:
            return None
        rows = inspect_tree(atspi, app)
        save_tree(directory, f"{phase}-latest", rows)
        receipts = exact_named(rows, RECEIPT_NAME)
        if len(receipts) != 1:
            return None
        receipt = inspect_tree(atspi, receipts[0])
        save_tree(directory, f"{phase}-receipt-latest", receipt)
        if not receipt_matches(receipt):
            return None
        save_tree(directory, f"{phase}-receipt", receipt)
        return receipt

    return wait_for(inspect, 15, "Accessible receipt did not show the expected game and 100% odds",
                    proc=proc)


def read_speech(debug_file, offset):
    """Accept only complete speech-output records, never accessible-tree debug text."""
    with debug_file.open("rb") as handle:
        handle.seek(offset)
        lines = handle.read().decode("utf-8", errors="replace").split("\n")[:-1]
    pattern = re.compile(r"^\d\d:\d\d:\d\d\.\d+ - SPEECH DISPATCHER: Speaking '(.*)' as string\r?$")
    return [m.group(1) for line in lines if (m := pattern.match(line))]


def check_speech(debug_file, offset, phase, step, patterns):
    deadline = time.monotonic() + 10
    while True:
        utterances = read_speech(debug_file, offset)
        transcript = " ".join(utterances)
        if all(re.search(pattern, transcript, re.I) for pattern in patterns):
            phase[step] = utterances
            print(f"PASS desktop Orca {step}: {utterances}")
            return
        if time.monotonic() >= deadline:
            phase[step] = utterances
            raise SmokeFailure(f"Missing desktop Orca speech at {step}: {utterances}")
        time.sleep(0.25)


def keyboard_pick(atspi, window, button, debug_file, phase):
    # Orca and the test app share a fresh virtual display. Refuse input
    # unless the active top-level window belongs to our spawned process.
    require(command(["wmctrl", "-ia", window]).returncode == 0, "Could not activate the test window")
    active = command(["xdotool", "getactivewindow"])
    require(active.stdout.strip() == str(int(window, 16)), "Unexpected active test window")
    offset = debug_file.stat().st_size
    component = button.get_component_iface()
    require(component and atspi.Component.grab_focus(component), "Cannot focus the accessible pick button")
    check_speech(debug_file, offset, phase, "focusSpeech", [r"\bInstant pick\b", r"\bbutton\b"])
    require(button.get_state_set().contains(atspi.StateType.FOCUSED), "Pick button lost focus")
    offset = debug_file.stat().st_size
    require(command(["xdotool", "getactivewindow"]).stdout.strip() == str(int(window, 16)),
            "Active test window changed")
    require(command(["xdotool", "key", "Return"]).returncode == 0, "Could not activate the focused pick")
    phase["action"] = "AT-SPI focus, keyboard Return"
    return offset


def activate_pick(atspi, button):
    states = button.get_state_set()
    observed = state_names(states)
    enabled = states.contains(atspi.StateType.ENABLED) or states.contains(atspi.StateType.SENSITIVE)
    showing = states.contains(atspi.StateType.SHOWING)
    if not showing and states.contains(atspi.StateType.VISIBLE):
        component = button.get_component_iface()
        if component is not None:
            bounds = atspi.Component.get_extents(component, atspi.CoordType.SCREEN)
            showing = bounds.x >= 0 and bounds.y >= 0 and bounds.width > 0 and bounds.height > 0
    require(enabled and showing and not states.contains(atspi.StateType.DEFUNCT),
            f"Accessible instant pick button is disabled, hidden or defunct: {observed}")
    action = button.get_action_iface()
    require(action is not None, "Accessible instant pick control lacks an action")
    names = [atspi.Action.get_action_name(action, index)
             for index in range(atspi.Action.get_n_actions(action))]
    choices = [index for index, name in enumerate(names) if name and name.lower() in {"click", "press", "activate"}]
    require(len(choices) == 1, f"Unexpected accessible instant pick actions: {names}")
    # Only invoke the exact game-picking action. Never invoke links, launch
    # buttons, account imports or any input outside this app's accessible tree.
    require(atspi.Action.do_action(action, choices[0]), "AT-SPI instant pick action failed")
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
        speech_log = None
        if os.environ.get("WSIP_ORCA_NATIVE") and os.environ.get("WSIP_ORCA_SESSION") == "1":
            speech_log = directory / "orca-debug.log"
            require(speech_log.is_file(), "Orca did not start")
        else:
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
                if speech_log:
                    offset = keyboard_pick(atspi, window, button, speech_log, current)
                else:
                    current["action"] = activate_pick(atspi, button)
                receipt_tree(atspi, proc, directory, phase)
                if speech_log:
                    check_speech(speech_log, offset, current, "receiptSpeech",
                                 [re.escape(CHOSEN_NAME), r"\bodds\b", r"100(?:[.,]0+)?\s*(?:%|percent)"])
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
