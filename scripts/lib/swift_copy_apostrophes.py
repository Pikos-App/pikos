"""Find a straight apostrophe in the words the Swift apps show, where the desktop writes ’.

    git ls-files -- '*.swift' | python3 scripts/lib/swift_copy_apostrophes.py

Prints `path:line: text` for each. A log line, or the reason a crash gives, is for whoever debugs and is
left alone. One that is meant says why with `// straight-ok:` on the line or the one above it.
"""

import re
import sys

# `yyyy-MM-dd'T'HH:mm` quotes a letter in a date format, so its marks aren't apostrophes.
FORMAT_LITERAL = re.compile(r"'T'")
STRAIGHT = re.compile(r"[A-Za-z)]'[A-Za-z]|s' ")
FOR_DEBUGGING = re.compile(
    r"(\b\w*[lL]og(ger)?\.\w+|\b(fatalError|preconditionFailure|precondition|assertionFailure|assert))$"
)


def literals(source):
    """Each string literal as (start, text, whether it's inside a debugging call)."""
    found = []
    calls = []  # for each open bracket, whether it is a debugging call's
    strings = []  # for each string an interpolation interrupts: its start, text so far, quote, bracket depth
    i = 0

    while i < len(source):
        if source.startswith("//", i):
            end = source.find("\n", i)
            i = len(source) if end < 0 else end
            continue
        if source.startswith("/*", i):
            end = source.find("*/", i)
            i = len(source) if end < 0 else end + 2
            continue

        # A raw string is a pattern or a sample, never words someone reads.
        if source.startswith('#"', i):
            end = source.find('"#', i + 2)
            i = len(source) if end < 0 else end + 2
            continue

        char = source[i]
        ends_interpolation = char == ")" and strings and strings[-1][3] == len(calls)
        if char == '"' or ends_interpolation:
            if ends_interpolation:
                start, text, quote, _ = strings.pop()
                text += ")"
                i += 1
            else:
                quote = '"""' if source.startswith('"""', i) else '"'
                start, text = i, ""
                i += len(quote)

            while i < len(source) and not source.startswith(quote, i):
                if source.startswith("\\(", i):
                    strings.append((start, text, quote, len(calls)))
                    break
                step = 2 if source[i] == "\\" else 1
                text += source[i : i + step]
                i += step
            is_interrupted = source.startswith("\\(", i)
            i += 2 if is_interrupted else len(quote)
            if not is_interrupted:
                found.append((start, text, any(calls)))
            continue

        if char == "(":
            calls.append(bool(FOR_DEBUGGING.search(source[max(0, i - 80) : i])))
        elif char == ")" and calls:
            calls.pop()
        i += 1

    return found


def findings(source):
    """(line number, text) for each literal, or line of one, with a straight apostrophe."""
    lines = source.splitlines()
    found = []

    for start, text, is_for_debugging in literals(source):
        if is_for_debugging:
            continue
        first = source.count("\n", 0, start) + 1
        for offset, line in enumerate(text.split("\n")):
            number = first + offset
            is_meant = any("straight-ok:" in near for near in lines[max(0, number - 2) : number])
            if STRAIGHT.search(FORMAT_LITERAL.sub("", line)) and not is_meant:
                found.append((number, line.strip()))

    return sorted(found)


def main():
    for path in sys.stdin.read().split("\n"):
        if not path:
            continue
        with open(path, encoding="utf-8") as file:
            for line, text in findings(file.read()):
                print(f"{path}:{line}: {text}")


if __name__ == "__main__":
    main()
