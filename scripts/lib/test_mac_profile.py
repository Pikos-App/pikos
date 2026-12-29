"""Tests for the checks in mac_profile.py that decide whether an app will open.

    python3 -m unittest discover -s scripts/lib -p 'test_*.py'
"""

import datetime
import unittest

from mac_profile import ICLOUD, judge

NOW = datetime.datetime(2027, 1, 1)
SIGNER = b"signer"
ENTITLED = {ICLOUD: ["CloudKit"]}


def profile(expires, certificates=(SIGNER,)):
    return {"ExpirationDate": expires, "DeveloperCertificates": list(certificates)}


def run(entitlements=ENTITLED, carried=None, signer_expires=datetime.datetime(2028, 1, 1)):
    return judge(entitlements, carried, SIGNER, signer_expires, NOW)


class Judge(unittest.TestCase):
    def test_a_new_profile_passes(self):
        self.assertEqual(run(carried=profile(datetime.datetime(2045, 1, 1))), ([], []))

    def test_an_app_without_icloud_needs_no_profile(self):
        self.assertEqual(run(entitlements={}), ([], []))

    def test_an_icloud_app_without_a_profile_is_refused(self):
        errors, _ = run()
        self.assertIn("carries no profile", errors[0])

    def test_a_profile_close_to_its_end_is_refused(self):
        errors, _ = run(carried=profile(datetime.datetime(2031, 12, 1)))
        self.assertIn("expires 2031-12-01", errors[0])

    def test_a_profile_is_warned_about_before_it_is_refused(self):
        errors, warnings = run(carried=profile(datetime.datetime(2033, 6, 1)))
        self.assertEqual(errors, [])
        self.assertIn("refused from 2028-06-02", warnings[0])

    def test_a_profile_that_lists_another_certificate_is_refused(self):
        errors, _ = run(carried=profile(datetime.datetime(2045, 1, 1), [b"other"]))
        self.assertIn("doesn't list the certificate", errors[0])

    def test_a_certificate_about_to_expire_is_only_a_warning(self):
        errors, warnings = run(entitlements={}, signer_expires=datetime.datetime(2027, 2, 1))
        self.assertEqual(errors, [])
        self.assertIn("expires 2027-02-01", warnings[0])


if __name__ == "__main__":
    unittest.main()
