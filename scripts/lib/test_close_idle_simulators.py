"""Tests for close_idle_simulators.py.

    python3 -m unittest discover -s scripts/lib -p 'test_*.py'
"""

import unittest

from close_idle_simulators import LAUNCH, reason_to_keep

UDID = "A6BD23E5-087B-4B8C-AE8C-54654AB4C348"
PROBE = {"name": "Probe A", "udid": UDID}
DEVICE_FOLDER = f"/Users/me/Library/Developer/CoreSimulator/Devices/{UDID}/data"
ITS_OWN = [
    f"launchd_sim {DEVICE_FOLDER}/var/run/launchd_bootstrap.plist",
    f"{DEVICE_FOLDER}/Containers/Bundle/Application/4AC4/Probe.app/Probe",
]


class ReasonToKeep(unittest.TestCase):
    def test_an_idle_one_has_none(self):
        self.assertIsNone(reason_to_keep(PROBE, ["/sbin/launchd", *ITS_OWN], ["com.apple.mobilecal"]))

    def test_a_test_run_on_it_keeps_it(self):
        by_id = f"xcodebuild test-without-building -destination platform=iOS Simulator,id={UDID} -quiet"
        by_name = "xcodebuild test -destination platform=iOS Simulator,name=Probe A -quiet"

        for command in (by_id, by_name, f"{by_name},OS=26.5"):
            self.assertIn("a running process names it", reason_to_keep(PROBE, [*ITS_OWN, command], []))

    def test_a_run_on_one_whose_name_starts_the_same_does_not(self):
        simulator = {"name": "iPhone 17 Pro", "udid": UDID}
        command = "xcodebuild test -destination platform=iOS Simulator,name=iPhone 17 Pro Max"

        self.assertIsNone(reason_to_keep(simulator, [command], []))

    def test_an_app_launched_within_the_hour_keeps_it(self):
        self.assertEqual(
            reason_to_keep(PROBE, ITS_OWN, ["com.apple.mobilecal", "app.syncbench.probe"]),
            "app.syncbench.probe was launched on it within the last hour",
        )

    def test_one_whose_log_cannot_be_read_is_kept(self):
        self.assertIn("no telling", reason_to_keep(PROBE, ITS_OWN, None))


class Launch(unittest.TestCase):
    def test_reads_the_app_from_the_line_springboard_logs(self):
        line = (
            "2026-12-12 12:52:19.456 Df SpringBoard[97111:d4437] [com.apple.FrontBoard:Process] "
            "[app<app.pikos.ios.dev>:868] Bootstrap success!"
        )

        self.assertEqual(LAUNCH.findall(line), ["app.pikos.ios.dev"])


if __name__ == "__main__":
    unittest.main()
