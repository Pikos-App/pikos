"""Find Swift that breaks a reader's settings: an icon-only control with no name, a font that can't
grow with the text size, and a colour with no dark value.

    git ls-files -- '*.swift' | python3 scripts/lib/swift_access_rules.py

Prints `path:line:rule: code` for each. One that is meant says why with `// access-ok:` on the line or
the one above it.
"""

import re
import sys

CONTROL = re.compile(r"\b(Button|Menu|NavigationLink|Link|ShareLink|PhotosPicker)\b(?=\s*[({])")
ICON = re.compile(r"\bImage\(")
NAME = re.compile(r"\b(Text|Label|TextField)\(|accessibilityLabel\(")
MODIFIER = re.compile(r"\s*\.\w+")
NEXT_CLOSURE = re.compile(r"\s*(\w+\s*:\s*)?(?=\{)")

# A variable size comes from ScaledMetric, so only a number is fixed.
FIXED_FONT = re.compile(r"(\.system\(size:|systemFont\(ofSize:|\.custom\([^)]*size:)\s*[0-9]")

NAMED = "red|orange|yellow|green|mint|teal|cyan|blue|indigo|purple|pink|brown|white|black|gray"
COLOR = re.compile(
    rf"\bColor\.({NAMED})\b"
    rf"|\bUIColor\.({NAMED})\b"
    rf"|\((color: )?\.({NAMED})\b"
    rf"|:\s*Color\s*\{{\s*\.({NAMED})\b"
    r"|\b(UI)?Color\((\.sRGB, )?(red|white|hue): *[0-9]"
    r"|\bUIColor\.system[A-Z]|#colorLiteral"
)
# Black let through is a shadow or a scrim, which darkens what is under it in either appearance.
SHADE = re.compile(r"\.black\.opacity\(")


def blanked(source):
    """The source with comments and string contents as spaces, so brackets in them don't count."""
    out = []
    closers = []  # for each interpolation open inside a string, how many of its brackets are open
    in_string = False
    i = 0
    while i < len(source):
        two = source[i : i + 2]
        char = source[i]
        if in_string:
            if two == "\\(":
                closers.append(0)
                in_string = False
                out.append("  ")
                i += 2
                continue
            if char == "\\":
                out.append("  ")
                i += 2
                continue
            if char == '"':
                in_string = False
            out.append(char if char in '"\n' else " ")
            i += 1
            continue

        if two == "//":
            end = source.find("\n", i)
            end = len(source) if end < 0 else end
            out.append(" " * (end - i))
            i = end
            continue
        if two == "/*":
            end = source.find("*/", i)
            end = len(source) if end < 0 else end + 2
            out.append(re.sub(r"[^\n]", " ", source[i:end]))
            i = end
            continue

        if char == '"':
            in_string = True
        elif closers and char == "(":
            closers[-1] += 1
        elif closers and char == ")":
            if closers[-1] == 0:
                closers.pop()
                in_string = True
                out.append(" ")
                i += 1
                continue
            closers[-1] -= 1
        out.append(char)
        i += 1
    return "".join(out)


def after_group(code, start):
    """The index past the bracket that closes the one at `start`."""
    depth = 0
    for i in range(start, len(code)):
        if code[i] in "([{":
            depth += 1
        elif code[i] in ")]}":
            depth -= 1
            if depth == 0:
                return i + 1
    return len(code)


def skip_space(code, i):
    while i < len(code) and code[i].isspace():
        i += 1
    return i


def closures(code, i):
    """Each trailing closure from `i` as (name, body), and the index past the last."""
    found = []
    while match := NEXT_CLOSURE.match(code, i):
        end = after_group(code, match.end())
        found.append(((match.group(1) or "").strip(" :\n"), code[match.end() : end]))
        i = end
    return found, i


def unnamed_icon_controls(code):
    for match in CONTROL.finditer(code):
        i = skip_space(code, match.end())
        args = ""
        if code[i] == "(":
            end = after_group(code, i)
            args = code[i:end]
            i = end

        bodies, i = closures(code, i)
        labels = [body for name, body in bodies if name == "label"] or [body for _, body in bodies[:1]]
        label = "".join(labels)

        modifiers = i
        while step := MODIFIER.match(code, i):
            i = step.end()
            if i < len(code) and code[i] == "(":
                i = after_group(code, i)
            _, i = closures(code, i)

        has_title = re.match(r'\(\s*"', args) is not None
        is_icon_only = ICON.search(label) and not NAME.search(label)
        is_named = has_title or "accessibilityLabel(" in code[modifiers:i]
        if is_icon_only and not is_named:
            yield code.count("\n", 0, match.start())


def findings(source):
    """(line number, rule) for each break, skipping those marked `access-ok:`."""
    code = blanked(source)
    found = [(line, "icon with no accessibilityLabel") for line in unnamed_icon_controls(code)]
    for number, line in enumerate(code.split("\n")):
        if FIXED_FONT.search(line):
            found.append((number, "font size that can't grow"))
        if COLOR.search(SHADE.sub("", line)):
            found.append((number, "colour that isn't a token"))

    lines = source.split("\n")

    def is_meant(number):
        return any("access-ok:" in line for line in lines[max(0, number - 1) : number + 1])

    return [(number + 1, rule) for number, rule in sorted(found) if not is_meant(number)]


def main():
    for path in sys.stdin.read().splitlines():
        with open(path, encoding="utf-8") as file:
            source = file.read()
        for number, rule in findings(source):
            print(f"{path}:{number}:{rule}: {source.splitlines()[number - 1].strip()}")


if __name__ == "__main__":
    main()
