"""Shuts down the booted simulators nothing is using, since each one left open holds memory.

    python3 scripts/lib/close_idle_simulators.py --keep "Pikos UI Tests"

Prints each simulator it closed, and each it left open with the reason. A shutdown keeps the
simulator's data. The copies Xcode makes for parallel tests are in a device set of their own, which
`simctl list` leaves out, so they're never touched.
"""

import argparse
import json
import re
import subprocess

# What SpringBoard logs when an app starts, such as
# [com.apple.FrontBoard:Process] [app<app.pikos.ios.dev>:868] Bootstrap success!
LAUNCH = re.compile(r"\[app<([^>(]+)")
LAUNCHES = 'process == "SpringBoard" AND eventMessage BEGINSWITH "[app<" AND eventMessage ENDSWITH "Bootstrap success!"'
LOG_TIMEOUT_SECONDS = 60


def names_simulator(command, simulator):
    """Whether a command line was given this simulator, by its ID or as an xcodebuild destination."""
    # The simulator's own processes and apps run from this folder, so it's on every open one.
    own_folder = f"/Devices/{simulator['udid']}/"
    by_id = simulator["udid"] in command.replace(own_folder, "")
    by_name = re.search(rf"name={re.escape(simulator['name'])}(,|\s-|$)", command)
    return by_id or bool(by_name)


def reason_to_keep(simulator, commands, launched):
    """Why a simulator stays open, or None when it's idle.

    `commands` is the process ID and command line of every process on the Mac. `launched` is the
    bundle IDs of the apps started on the simulator within the last hour, or None when its log
    couldn't be read.
    """
    for command in commands:
        if names_simulator(command, simulator):
            return f"a running process names it: {command.strip()[:100]}"

    if launched is None:
        return "its log couldn't be read, so there's no telling whether it's in use"

    for bundle_id in launched:
        if not bundle_id.startswith("com.apple."):
            return f"{bundle_id} was launched on it within the last hour"

    return None


def output_of(*command, timeout=None):
    return subprocess.run(command, check=True, capture_output=True, text=True, timeout=timeout).stdout


def booted_simulators():
    devices = json.loads(output_of("xcrun", "simctl", "list", "devices", "booted", "-j"))["devices"]
    return [device for runtime in devices.values() for device in runtime]


def recently_launched(udid):
    show = ("log", "show", "--last", "1h", "--style", "compact", "--predicate", LAUNCHES)
    try:
        return LAUNCH.findall(output_of("xcrun", "simctl", "spawn", udid, *show, timeout=LOG_TIMEOUT_SECONDS))
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
        print(f"couldn't read the log of simulator {udid}: {error}")
        return None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--keep", required=True, help="the name of the simulator about to be used")
    args = parser.parse_args()

    for simulator in booted_simulators():
        if simulator["name"] == args.keep:
            continue

        launched = recently_launched(simulator["udid"])
        commands = output_of("ps", "-axww", "-o", "pid=,command=").splitlines()
        reason = reason_to_keep(simulator, commands, launched)
        if reason:
            print(f"left {simulator['name']} open: {reason}")
            continue

        try:
            output_of("xcrun", "simctl", "shutdown", simulator["udid"])
            print(f"closed {simulator['name']}, which nothing was using")
        except subprocess.CalledProcessError as error:
            print(f"couldn't close {simulator['name']}: {error.stderr.strip()}")


if __name__ == "__main__":
    main()
