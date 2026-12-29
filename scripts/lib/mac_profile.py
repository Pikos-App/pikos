"""Whether a signed Mac app's iCloud provisioning profile will keep it opening.

    python3 -I scripts/lib/mac_profile.py <Some.app>

macOS reads the embedded profile at every launch and refuses the app once it has expired, and an app
that won't open can't update itself either. So a build has to carry years of life: that is how long
someone who never updates has to take a newer one.

Prints each problem and exits 1 on one that would stop the app. `::warning::` puts the rest on the
GitHub run's page.
"""

import datetime
import hashlib
import pathlib
import plistlib
import subprocess
import sys
import tempfile

ICLOUD = "com.apple.developer.icloud-services"
YEAR = datetime.timedelta(days=365)
# Apple issues a Developer ID profile for 18 years, so five left means one made 13 years ago.
LEAST_LIFE = 5 * YEAR
WARN_LIFE = 7 * YEAR
WARN_CERTIFICATE = datetime.timedelta(days=60)
RENEW = "Make a new Developer ID profile at developer.apple.com/account/resources/profiles"


def judge(entitlements, profile, signer, signer_expires, now):
    """(errors, warnings) for an app signed by the certificate `signer`, in DER. `profile` is None
    when the app carries none. Dates are naive UTC, as plistlib reads them."""
    errors, warnings = [], []

    if profile is None:
        if ICLOUD in entitlements:
            errors.append(f"the app asks for iCloud and carries no profile, so it won't open. {RENEW}.")
    else:
        expires = profile["ExpirationDate"]
        left = expires - now
        if left < LEAST_LIFE:
            errors.append(
                f"the iCloud profile expires {expires:%Y-%m-%d}, and every installed copy stops opening "
                f"that day. A build needs {LEAST_LIFE // YEAR} years left. {RENEW}."
            )
        elif left < WARN_LIFE:
            warnings.append(
                f"the iCloud profile expires {expires:%Y-%m-%d}. Builds are refused from "
                f"{expires - LEAST_LIFE:%Y-%m-%d}. {RENEW}."
            )

        if signer not in profile["DeveloperCertificates"]:
            errors.append(
                "the iCloud profile doesn't list the certificate this app is signed with, so it won't "
                f"open. {RENEW}, with that certificate ticked."
            )

    if signer_expires - now < WARN_CERTIFICATE:
        warnings.append(
            f"the signing certificate {hashlib.sha1(signer).hexdigest()[:8].upper()} expires "
            f"{signer_expires:%Y-%m-%d}. Installed copies keep opening, but nothing can be signed with it "
            "after that. Sign with a newer one, and remake the iCloud profiles to list it."
        )

    return errors, warnings


def output(*command, **options):
    return subprocess.run(command, check=True, stdout=subprocess.PIPE, **options).stdout


def signing_certificate(app):
    with tempfile.TemporaryDirectory() as folder:
        # codesign writes the chain to codesign0, codesign1 and on, the signer first.
        output("codesign", "-d", "--extract-certificates", app, cwd=folder, stderr=subprocess.DEVNULL)
        return (pathlib.Path(folder) / "codesign0").read_bytes()


def certificate_expiry(certificate):
    line = output("openssl", "x509", "-inform", "DER", "-noout", "-enddate", input=certificate)
    return datetime.datetime.strptime(line.decode().strip(), "notAfter=%b %d %H:%M:%S %Y GMT")


def main(app):
    app = pathlib.Path(app).resolve()
    signed = output("codesign", "-d", "--entitlements", "-", "--xml", app, stderr=subprocess.DEVNULL)
    entitlements = plistlib.loads(signed) if signed else {}
    embedded = app / "Contents/embedded.provisionprofile"
    profile = plistlib.loads(output("security", "cms", "-D", "-i", embedded)) if embedded.exists() else None
    signer = signing_certificate(app)
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)

    errors, warnings = judge(entitlements, profile, signer, certificate_expiry(signer), now)

    for warning in warnings:
        print(f"::warning::{warning}")
    for error in errors:
        print(f"::error::{error}")
    if errors:
        return 1

    print(f"iCloud profile valid until {profile['ExpirationDate']:%Y-%m-%d}" if profile else "no iCloud profile to expire")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
