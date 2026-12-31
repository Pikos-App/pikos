"""What a run of the iPhone's UI tests came to, from `xcresulttool get test-results tests`.

    python3 scripts/lib/ios_ui_results.py report results.json --asked asked.txt --backlog <dir> \
        --root <repo> --simulators 1 --seconds 358 --total 381 --flaky flaky.txt
    python3 scripts/lib/ios_ui_results.py rerun results.json --asked asked.txt --backlog <dir>
    python3 scripts/lib/ios_ui_results.py failed results.json
    python3 scripts/lib/ios_ui_results.py merge results.json retry.json

`report` prints each failure with its file and line, each test that passed only on a retry, each
test asked for that the results don't have, and one line with the result. Exits 1 when a test failed
or is missing: xcodebuild can end with success having run nothing.

`rerun` prints the tests that failed or never ran, one a line, and says on stderr which failures it
left out because they're already filed. Exits 1 when the run left no results.

`failed` prints every test that failed, filed or not, one a line. `merge` rewrites results.json with
the second try of each of them, from a run of only those.
"""

import argparse
import json
import pathlib
import re
import sys


def walk(nodes, node_type):
    for node in nodes:
        if node["nodeType"] == node_type:
            yield node
        else:
            yield from walk(node.get("children", []), node_type)


def cases(results):
    return list(walk(results["testNodes"], "Test Case"))


def name(case):
    return case["nodeIdentifier"].removesuffix("()")


def is_flaky(case):
    tries = walk(case.get("children", []), "Repetition")
    return case["result"] == "Passed" and any(one["result"] == "Failed" for one in tries)


def failure_lines(case, root):
    """One line per distinct failure, so a retry that failed the same way isn't said twice."""
    lines = []
    for message in walk(case.get("children", []), "Failure Message"):
        source = message.get("sourceLocation")
        where = f"{source['filePath'].removeprefix(f'{root}/')}:{source['lineNumber']}: " if source else ""
        line = where + message["name"]
        if line not in lines:
            lines.append(line)
    return lines or ["no message; the run's log has what happened"]


def never_ran(results, asked):
    ran = {name(case) for case in cases(results)}
    return [test for test in asked if test not in ran]


def filed_failures(backlog):
    """The item each failing test is filed under, from the titles of the open backlog items.

    Only a title that says "fail" counts. Items also name tests that pass, like a slow one, and
    taking one of those for a filed failure would hide a new one. A checkout without the backlog has
    nothing filed.
    """
    filed = {}
    for item in sorted(backlog.glob("*.md")):
        title = item.read_text().partition("\n")[0]
        if re.search(r"\bfail", title):
            for test in re.findall(r"\btest[A-Z]\w*", title):
                filed.setdefault(test, item.stem)
    return filed


def filed_under(test, filed):
    return filed.get(test.rpartition("/")[2])


def merge(results, retried):
    """Gives each failed test its second try, in the shape Xcode writes its own repeats.

    Only a pass on the second try clears a failure: a retry that skipped or never ran proves nothing.
    """
    second_tries = {name(case): case for case in cases(retried)}
    for case in cases(results):
        second = second_tries.get(name(case))
        if case["result"] != "Failed" or second is None:
            continue

        case["children"] = [
            {"nodeType": "Repetition", "name": label, "result": one["result"], "children": one.get("children", [])}
            for label, one in (("First Run", case), ("Retry 1", second))
        ]
        if second["result"] == "Passed":
            case["result"] = "Passed"


def to_rerun(results, asked, filed):
    """The tests to run again, and the failures left out because an item has them."""
    failed = [name(case) for case in cases(results) if case["result"] == "Failed"]
    left_out = [test for test in failed if filed_under(test, filed)]
    again = [test for test in failed if test not in left_out]
    return again + never_ran(results, asked), left_out


def report(results, root, simulators, seconds, total, missing=(), filed={}):
    ran = cases(results)
    if not ran:
        return "No test ran."

    lines = []
    for case in ran:
        if case["result"] == "Failed":
            item = filed_under(name(case), filed)
            lines.append(f"✗ {name(case)}" + (f" (already filed, {item})" if item else ""))
            lines += [f"    {line}" for line in failure_lines(case, root)]
        elif is_flaky(case):
            lines.append(f"~ {name(case)} passed only on a retry")
            lines += [f"    {line}" for line in failure_lines(case, root)]

    lines += [f"? {test} never ran" for test in missing]

    counts = []
    for result in ("Failed", "Passed", "Skipped"):
        count = sum(case["result"] == result for case in ran)
        if count:
            counts.append(f"{count} {result.lower()}")
    if missing:
        counts.append(f"{len(missing)} never ran")
    on = "1 simulator" if simulators == 1 else f"{simulators} simulators"
    lines.append(f"{', '.join(counts)} on {on} in {seconds}s, {total}s with the build")
    return "\n".join(lines)


def succeeded(results, missing=()):
    ran = cases(results)
    return bool(ran) and not missing and all(case["result"] != "Failed" for case in ran)


def print_report(args):
    results = json.loads(args.results.read_text())
    args.flaky.write_text("".join(f"{name(case)}\n" for case in cases(results) if is_flaky(case)))
    missing = never_ran(results, args.asked.read_text().split())
    filed = filed_failures(args.backlog)
    print(report(results, args.root, args.simulators, args.seconds, args.total, missing, filed))
    sys.exit(0 if succeeded(results, missing) else 1)


def print_rerun(args):
    if not args.results.exists():
        sys.exit("The last run was stopped or left no results, so name the tests to run.")

    results = json.loads(args.results.read_text())
    filed = filed_failures(args.backlog)
    again, left_out = to_rerun(results, args.asked.read_text().split(), filed)
    for test in left_out:
        print(f"left out {test}: already filed, {filed_under(test, filed)}", file=sys.stderr)
    for test in again:
        print(test)


def print_failed(args):
    for case in cases(json.loads(args.results.read_text())):
        if case["result"] == "Failed":
            print(name(case))


def write_merged(args):
    results = json.loads(args.results.read_text())
    merge(results, json.loads(args.retried.read_text()))
    args.results.write_text(json.dumps(results, indent=2))


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(required=True)

    of_run = argparse.ArgumentParser(add_help=False)
    of_run.add_argument("results", type=pathlib.Path)
    of_run.add_argument("--asked", type=pathlib.Path, required=True)
    of_run.add_argument("--backlog", type=pathlib.Path, required=True)

    reporting = commands.add_parser("report", parents=[of_run])
    reporting.add_argument("--root", required=True)
    reporting.add_argument("--simulators", type=int, required=True)
    reporting.add_argument("--seconds", type=int, required=True)
    reporting.add_argument("--total", type=int, required=True)
    reporting.add_argument("--flaky", type=pathlib.Path, required=True)
    reporting.set_defaults(run=print_report)

    commands.add_parser("rerun", parents=[of_run]).set_defaults(run=print_rerun)

    failing = commands.add_parser("failed")
    failing.add_argument("results", type=pathlib.Path)
    failing.set_defaults(run=print_failed)

    merging = commands.add_parser("merge")
    merging.add_argument("results", type=pathlib.Path)
    merging.add_argument("retried", type=pathlib.Path)
    merging.set_defaults(run=write_merged)

    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()
