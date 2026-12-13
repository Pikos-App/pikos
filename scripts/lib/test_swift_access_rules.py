"""Tests for swift_access_rules.py.

    python3 -m unittest discover -s scripts/lib -p 'test_*.py'
"""

import unittest

from swift_access_rules import findings

ICON = "icon with no accessibilityLabel"
FONT = "font size that can't grow"
COLOR = "colour that isn't a token"


class IconControls(unittest.TestCase):
    def test_an_icon_only_button_needs_a_name(self):
        source = """
Button(action: onAdd) {
    Image(systemName: "plus")
        .frame(width: 44, height: 44)
}
.buttonStyle(.plain)
"""
        self.assertEqual(findings(source), [(2, ICON)])
        self.assertEqual(findings(source + '.accessibilityLabel("New page")\n'), [])

    def test_a_name_on_the_next_view_does_not_count(self):
        source = """
Button { add() } label: { Image(systemName: "plus") }
Text("Today").accessibilityLabel("Today, 3 pages")
"""
        self.assertEqual(findings(source), [(2, ICON)])

    def test_a_menu_is_named_by_its_label_not_its_items(self):
        source = """
Menu {
    Button("Rename") { rename() }
} label: {
    Image(systemName: "ellipsis")
}
"""
        self.assertEqual(findings(source), [(2, ICON)])

    def test_a_title_or_text_beside_the_icon_names_it(self):
        self.assertEqual(findings('Button("Add") { Image(systemName: "plus") }'), [])
        self.assertEqual(
            findings('Button { } label: { Image(systemName: "plus"); Text("Add") }'), []
        )

    def test_brackets_in_strings_and_comments_do_not_end_the_control(self):
        source = """
Button { log("} \\(name(of: "a)")) {") } label: {
    // a stray }
    Image(systemName: "plus")
}
.accessibilityLabel("Add")
"""
        self.assertEqual(findings(source), [])


class Fonts(unittest.TestCase):
    def test_a_fixed_number_is_caught_and_a_scaled_size_is_not(self):
        self.assertEqual(findings(".font(.system(size: 15, weight: .medium))"), [(1, FONT)])
        self.assertEqual(findings(".font(.system(size: size * 0.5))"), [])
        self.assertEqual(findings(".font(.system(.caption, weight: .semibold))"), [])


class Colors(unittest.TestCase):
    def test_a_named_or_built_colour_is_caught(self):
        for line in [
            ".foregroundStyle(.red)",
            ".fill(Color.blue)",
            "let ink = Color(red: 0.1, green: 0.2, blue: 0.3)",
            "view.backgroundColor = UIColor.systemBackground",
            "static var alert: Color { .red }",
            ".shadow(color: .blue, radius: 4)",
        ]:
            self.assertEqual(findings(line), [(1, COLOR)], line)

    def test_tokens_shadows_and_scrims_pass(self):
        for line in [
            ".foregroundStyle(.textAction)",
            "Color(hex: folder.color)",
            ".shadow(color: .black.opacity(0.14), radius: 24)",
            "Color.black.opacity(0.5)",
            "Color.clear",
        ]:
            self.assertEqual(findings(line), [], line)


class Meant(unittest.TestCase):
    def test_a_reason_on_the_line_or_above_lets_it_through(self):
        self.assertEqual(findings("// access-ok: always on dark\n.fill(.white)"), [])
        self.assertEqual(findings("// access-ok: always on dark\n\n.fill(.white)"), [(3, COLOR)])


if __name__ == "__main__":
    unittest.main()
