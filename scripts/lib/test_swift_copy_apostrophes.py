"""Tests for swift_copy_apostrophes.py.

    python3 -m unittest discover -s scripts/lib -p 'test_*.py'
"""

import unittest

from swift_copy_apostrophes import findings


class Copy(unittest.TestCase):
    def test_a_contraction_or_a_possessive_is_found(self):
        self.assertEqual(findings('Text("Couldn\'t save")'), [(1, "Couldn't save")])
        self.assertEqual(findings('Text("The pages\' dates")'), [(1, "The pages' dates")])
        self.assertEqual(findings('Text("Couldn’t save")'), [])

    def test_a_possessive_after_an_interpolation_is_found(self):
        self.assertEqual(findings('Text("\\(name)\'s pages")'), [(1, ")'s pages")])

    def test_a_string_inside_an_interpolation_is_read_too(self):
        source = 'Text("\\(count == 1 ? "it\'s" : "they’re") gone")'
        self.assertEqual(findings(source), [(1, "it's")])

    def test_words_after_an_interpolation_with_brackets_are_still_copy(self):
        source = 'Text("\\(count.formatted()) changes haven\'t gone")'
        self.assertEqual(findings(source), [(1, ") changes haven't gone")])

    def test_a_long_text_names_the_line(self):
        source = 'let text = """\n    Say "hello".\n    You don\'t need it.\n    """\n'
        self.assertEqual(findings(source), [(3, "You don't need it.")])

    def test_logs_crash_reasons_comments_and_date_formats_are_left_alone(self):
        source = """
// a comment that isn't copy
Self.log.error("couldn't read \\(FailureText.kind(error), privacy: .public)")
log.info(
    "iCloud isn't there")
intentLog.notice("couldn't open")
fatalError("couldn't add \\(line)")
formatter.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
"""
        self.assertEqual(findings(source), [])

    def test_copy_after_a_log_call_is_still_copy(self):
        source = 'log.error("isn\'t (read)")\nText("isn\'t read")'
        self.assertEqual(findings(source), [(2, "isn't read")])

    def test_quotes_in_a_raw_string_do_not_hide_what_follows(self):
        source = 'let id = #"name: "([^"]*)"#\nText("couldn\'t read")'
        self.assertEqual(findings(source), [(2, "couldn't read")])

    def test_a_reason_lets_one_through(self):
        source = '// straight-ok: matched against speech\n"What\'s on my list",'
        self.assertEqual(findings(source), [])


if __name__ == "__main__":
    unittest.main()
