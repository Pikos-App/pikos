"""Tests for cli_formula.py against the tap's formula as it stood at 0.5.1.

    python3 -m unittest discover -s scripts/lib -p 'test_*.py'
"""

import pathlib
import unittest

from cli_formula import LAST_BRIDGE_VERSION, bump, drop_bridge, ships_bridge

FORMULA_0_5_1 = (pathlib.Path(__file__).parent / "fixtures/pikos-cli-0.5.1.rb").read_text()


def digest(name):
    return format(abs(hash(name)) % (16**64), "064x")


class Bump(unittest.TestCase):
    def test_a_release_after_the_last_bridge_drops_node_and_the_bridge(self):
        formula = bump(FORMULA_0_5_1, "0.6.0", digest)

        self.assertNotIn('depends_on "node"', formula)
        self.assertNotIn("bridge", formula)
        self.assertNotIn("PIKOS_BRIDGE_JS", formula)
        self.assertIn('bin.install "bin/pikos"', formula)
        self.assertIn('doc.install "README.md"', formula)
        # brew audit --strict runs Homebrew's style check, which refuses two blank lines in a row.
        self.assertNotIn("\n\n\n", formula)

    def test_every_tarball_moves_to_the_new_version_with_its_digest(self):
        formula = bump(FORMULA_0_5_1, "0.6.0", digest)

        for target in ("aarch64-apple-darwin", "x86_64-apple-darwin", "x86_64-unknown-linux-gnu"):
            name = f"pikos-cli-0.6.0-{target}.tar.gz"
            self.assertIn(f"/v0.6.0/{name}", formula)
            self.assertIn(f'sha256 "{digest(name)}"', formula)
        self.assertNotIn("0.5.1", formula)

    def test_the_test_block_and_platform_blocks_are_kept(self):
        formula = bump(FORMULA_0_5_1, "0.6.0", digest)

        self.assertIn('assert_match "No Pikos workspace found", output', formula)
        self.assertIn("on_linux do", formula)
        self.assertIn("on_macos do", formula)

    def test_the_last_bridge_release_keeps_its_bridge(self):
        formula = bump(FORMULA_0_5_1, LAST_BRIDGE_VERSION, digest)

        self.assertIn('depends_on "node"', formula)
        self.assertIn('libexec.install "bridge"', formula)

    def test_a_formula_already_without_the_bridge_is_left_as_it_is(self):
        once = drop_bridge(FORMULA_0_5_1)

        self.assertEqual(drop_bridge(once), once)

    def test_versions_on_either_side_of_the_last_bridge(self):
        self.assertTrue(ships_bridge("0.5.0"))
        self.assertTrue(ships_bridge("0.5.1"))
        self.assertFalse(ships_bridge("0.6.0"))
        self.assertFalse(ships_bridge("1.0.0-beta.1"))


if __name__ == "__main__":
    unittest.main()
