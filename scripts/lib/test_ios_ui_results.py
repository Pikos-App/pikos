"""Tests for ios_ui_results.py, on the shape Xcode 27's xcresulttool writes.

    python3 -m unittest discover -s scripts/lib -p 'test_*.py'
"""

import unittest

from ios_ui_results import cases, is_flaky, never_ran, report, succeeded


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


if __name__ == "__main__":
    unittest.main()
