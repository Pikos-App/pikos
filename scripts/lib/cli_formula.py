"""Rewrites the tap's Formula/pikos-cli.rb for a release, for scripts/brew-bump.sh.

The CLI shipped a Node parser bridge up to 0.5.1. From the release after it the CLI parses in
Rust and its tarball holds no bridge/, so a formula that still installs one fails every
`brew install`. The bump drops the bridge in the same push that moves the formula past 0.5.1,
since moving it any earlier would break `pikos add` for 0.5.1's binary, which still calls it.
"""

import re

# The newest release whose CLI tarball carries bridge/ and whose `pikos add` runs it under Node.
LAST_BRIDGE_VERSION = "0.5.1"


def _key(version):
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)(?:-(.+))?", version)
    if not match:
        raise ValueError(f"not a release version: {version}")
    major, minor, patch, pre = match.groups()
    return (int(major), int(minor), int(patch), 0 if pre else 1, pre or "")


def ships_bridge(version):
    return _key(version) <= _key(LAST_BRIDGE_VERSION)


_NODE_DEPENDENCY = re.compile(r"\n(?:  #[^\n]*\n)*  depends_on \"node\"\n")
_INSTALL = re.compile(r"  def install\n.*?\n  end\n", re.S)
_PLAIN_INSTALL = """  def install
    bin.install "bin/pikos"
    doc.install "README.md"
  end
"""


def drop_bridge(text):
    """The formula without Node, the bridge folder or the env script that pointed at it."""
    if 'libexec.install "bridge"' not in text:
        return text
    text = _NODE_DEPENDENCY.sub("", text, count=1)
    text, installs = _INSTALL.subn(_PLAIN_INSTALL, text, count=1)
    if installs != 1:
        raise ValueError("the formula has no install block to replace")
    if "bridge" in text or 'depends_on "node"' in text:
        raise ValueError("the formula still names the bridge or Node after dropping them")
    return text


def bump(text, version, digest_of):
    """The formula at `version`, each tarball's URL and checksum from `digest_of(asset name)`."""
    if not ships_bridge(version):
        text = drop_bridge(text)
    lines = text.split("\n")
    for i, line in enumerate(lines):
        url = re.search(r'pikos-cli-[^/"]+?-((?:aarch64|x86_64)-[a-z0-9_-]+)\.tar\.gz', line)
        if not url:
            continue
        target = url.group(1)
        lines[i] = re.sub(
            r"/v[^/]+/pikos-cli-[^/\"]+\.tar\.gz", f"/v{version}/pikos-cli-{version}-{target}.tar.gz", line
        )
        lines[i + 1] = re.sub(
            r'sha256 "[0-9a-f]{64}"', f'sha256 "{digest_of(f"pikos-cli-{version}-{target}.tar.gz")}"', lines[i + 1]
        )
    return "\n".join(lines)
