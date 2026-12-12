"""What a run of the iPhone's UI tests came to, from `xcresulttool get test-results tests`.

    python3 scripts/lib/ios_ui_results.py results.json --root <repo> --simulators 1 \
        --seconds 358 --total 381 --asked asked.txt --flaky flaky.txt

Prints each failure with its file and line, each test that passed only on a retry, each test asked
for that the results don't have, and one line with the result. Exits 1 when a test failed or is
missing: xcodebuild can end with success having run nothing.
"""

import argparse
import json
import pathlib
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


def report(results, root, simulators, seconds, total, missing=()):
    ran = cases(results)
    if not ran:
        return "No test ran."

    lines = []
    for case in ran:
        if case["result"] == "Failed":
            lines.append(f"✗ {name(case)}")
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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("results", type=pathlib.Path)
    parser.add_argument("--root", required=True)
    parser.add_argument("--simulators", type=int, required=True)
    parser.add_argument("--seconds", type=int, required=True)
    parser.add_argument("--total", type=int, required=True)
    parser.add_argument("--asked", type=pathlib.Path, required=True)
    parser.add_argument("--flaky", type=pathlib.Path, required=True)
    args = parser.parse_args()

    results = json.loads(args.results.read_text())
    args.flaky.write_text("".join(f"{name(case)}\n" for case in cases(results) if is_flaky(case)))
    missing = never_ran(results, args.asked.read_text().split())
    print(report(results, args.root, args.simulators, args.seconds, args.total, missing))
    sys.exit(0 if succeeded(results, missing) else 1)


if __name__ == "__main__":
    main()
