"""Tests for ios_ui_results.py, on the shape Xcode 27's xcresulttool writes.

    python3 -m unittest discover -s scripts/lib -p 'test_*.py'
"""

import json
import pathlib
import subprocess
import sys
import tempfile
import unittest

from ios_ui_results import cases, filed_failures, is_flaky, merge, never_ran, report, succeeded, to_rerun

SCRIPT = pathlib.Path(__file__).with_name("ios_ui_results.py")


def message(text, line):
    path = "/repo/apps/ios/PikosUITests/Sources/SettingsTests.swift"
    return {"nodeType": "Failure Message", "name": text, "sourceLocation": {"filePath": path, "lineNumber": line}}


def attempt(result, *children):
    return {"nodeType": "Repetition", "name": "Run", "result": result, "children": list(children)}


def case(name, result, *children):
    return {
        "nodeType": "Test Case",
        "nodeIdentifier": f"SettingsTests/{name}()",
        "result": result,
        "children": list(children),
    }


def run(*tests):
    suite = {"nodeType": "Test Suite", "name": "SettingsTests", "children": list(tests)}
    bundle = {"nodeType": "UI test bundle", "name": "PikosUITests", "children": [suite]}
    return {"testNodes": [{"nodeType": "Test Plan", "name": "Pikos", "children": [bundle]}]}


class Report(unittest.TestCase):
    def test_a_failure_says_its_message_at_its_file_and_line(self):
        results = run(case("testA", "Passed"), case("testB", "Failed", message("the switch is on", 12)))

        self.assertEqual(
            report(results, "/repo", 1, 30, 35),
            "✗ SettingsTests/testB\n"
            "    apps/ios/PikosUITests/Sources/SettingsTests.swift:12: the switch is on\n"
            "1 failed, 1 passed on 1 simulator in 30s, 35s with the build",
        )
        self.assertFalse(succeeded(results))

    def test_a_retry_that_fails_the_same_way_is_said_once(self):
        tries = [attempt("Failed", message("the switch is on", 12))] * 2

        lines = report(run(case("testB", "Failed", *tries)), "/repo", 1, 30, 35)

        self.assertEqual(lines.count("the switch is on"), 1)

    def test_a_test_that_passed_on_its_retry_is_flaky_and_fails_nothing(self):
        results = run(
            case("testA", "Passed"),
            case("testB", "Passed", attempt("Failed", message("the switch is on", 12)), attempt("Passed")),
        )

        self.assertEqual([is_flaky(one) for one in cases(results)], [False, True])
        self.assertIn("~ SettingsTests/testB passed only on a retry", report(results, "/repo", 1, 30, 35))
        self.assertTrue(succeeded(results))

    def test_a_run_that_reported_no_test_did_not_succeed(self):
        self.assertEqual(report(run(), "/repo", 1, 30, 35), "No test ran.")
        self.assertFalse(succeeded(run()))

    def test_a_crash_with_no_line_still_says_its_message(self):
        crash = {"nodeType": "Failure Message", "name": "Pikos crashed"}

        self.assertIn("    Pikos crashed\n", report(run(case("testA", "Failed", crash)), "/repo", 1, 30, 35))

    def test_a_test_asked_for_and_missing_from_the_results_is_named_and_fails_the_run(self):
        results = run(case("testA", "Passed"), case("testB", "Skipped"))
        asked = ["SettingsTests/testA", "SettingsTests/testB", "FolderTests/testC"]

        missing = never_ran(results, asked)

        self.assertEqual(missing, ["FolderTests/testC"])
        self.assertIn("? FolderTests/testC never ran\n", report(results, "/repo", 1, 30, 35, missing))
        self.assertFalse(succeeded(results, missing))

    def test_a_run_that_reported_every_test_asked_for_succeeded(self):
        results = run(case("testA", "Passed"))

        self.assertTrue(succeeded(results, never_ran(results, ["SettingsTests/testA"])))

    def test_a_filed_failure_names_its_item_and_still_fails_the_run(self):
        results = run(case("testA", "Failed"), case("testB", "Failed"))

        lines = report(results, "/repo", 1, 30, 35, filed={"testA": "C1"})

        self.assertIn("✗ SettingsTests/testA (already filed, C1)\n", lines)
        self.assertIn("✗ SettingsTests/testB\n", lines)
        self.assertIn("2 failed on", lines)
        self.assertFalse(succeeded(results))


class Retry(unittest.TestCase):
    def test_a_failure_that_passes_on_its_retry_is_flaky_and_keeps_its_message(self):
        results = run(case("testA", "Passed"), case("testB", "Failed", message("the switch is on", 12)))

        merge(results, run(case("testB", "Passed")))

        self.assertEqual([is_flaky(one) for one in cases(results)], [False, True])
        self.assertIn("SettingsTests.swift:12: the switch is on", report(results, "/repo", 1, 30, 35))
        self.assertTrue(succeeded(results))

    def test_a_failure_that_fails_again_says_both_messages_and_fails_the_run(self):
        results = run(case("testB", "Failed", message("the switch is on", 12)))

        merge(results, run(case("testB", "Failed", message("the row is gone", 20))))

        lines = report(results, "/repo", 1, 30, 35)
        self.assertIn("the switch is on", lines)
        self.assertIn("the row is gone", lines)
        self.assertFalse(succeeded(results))

    def test_a_retry_that_skipped_or_never_ran_leaves_the_failure(self):
        results = run(case("testA", "Failed"), case("testB", "Failed"))

        merge(results, run(case("testA", "Skipped")))

        self.assertEqual([one["result"] for one in cases(results)], ["Failed", "Failed"])


class Rerun(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = pathlib.Path(folder.name)

    def rerun(self):
        (self.folder / "asked.txt").write_text("SettingsTests/testA\nSettingsTests/testB\n")
        paths = ["results.json", "--asked", "asked.txt", "--backlog", "backlog"]
        return subprocess.run(
            [sys.executable, SCRIPT, "rerun", *paths], cwd=self.folder, capture_output=True, text=True
        )

    def test_only_what_failed_or_never_ran_runs_again(self):
        results = run(case("testA", "Passed"), case("testB", "Failed"), case("testC", "Skipped"))
        asked = ["SettingsTests/testA", "SettingsTests/testB", "SettingsTests/testC", "FolderTests/testD"]

        self.assertEqual(to_rerun(results, asked, {}), (["SettingsTests/testB", "FolderTests/testD"], []))

    def test_a_filed_failure_is_left_out_but_a_filed_test_that_never_ran_is_not(self):
        results = run(case("testA", "Failed"), case("testB", "Failed"))
        asked = ["SettingsTests/testA", "SettingsTests/testB", "SettingsTests/testC"]

        again, left_out = to_rerun(results, asked, {"testA": "C1", "testC": "C2"})

        self.assertEqual(again, ["SettingsTests/testB", "SettingsTests/testC"])
        self.assertEqual(left_out, ["SettingsTests/testA"])

    def test_a_failure_is_filed_only_by_a_title_that_says_it_fails(self):
        (self.folder / "C1.md").write_text("# C1 · Two tests fail: testOne (A.swift) and testTwo\n\ntestThree fails\n")
        (self.folder / "C2.md").write_text("# C2 · The slowest test is testFour\n")

        self.assertEqual(filed_failures(self.folder), {"testOne": "C1", "testTwo": "C1"})

    def test_a_checkout_without_the_backlog_has_nothing_filed(self):
        self.assertEqual(filed_failures(self.folder / "missing"), {})

    def test_the_command_prints_the_tests_alone_and_says_what_it_left_out(self):
        (self.folder / "results.json").write_text(json.dumps(run(case("testA", "Failed"), case("testB", "Failed"))))
        (self.folder / "backlog").mkdir()
        (self.folder / "backlog" / "C1.md").write_text("# C1 · testA fails\n")

        result = self.rerun()

        self.assertEqual(result.stdout, "SettingsTests/testB\n")
        self.assertEqual(result.stderr, "left out SettingsTests/testA: already filed, C1\n")

    def test_a_stopped_run_has_nothing_to_go_by(self):
        result = self.rerun()

        self.assertEqual((result.returncode, result.stdout), (1, ""))
        self.assertIn("name the tests to run", result.stderr)


if __name__ == "__main__":
    unittest.main()
