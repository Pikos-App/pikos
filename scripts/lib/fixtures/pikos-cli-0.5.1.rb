class PikosCli < Formula
  desc "Headless access to your local Pikos workspace"
  homepage "https://pikos.app/"
  license "BUSL-1.1"

  # Only `pikos add` needs it: the natural-language parser is single-sourced in
  # the TypeScript core and runs in a one-shot node subprocess. Every other
  # command is pure Rust against SQLite.
  depends_on "node"

  on_macos do
    on_arm do
      url "https://github.com/pikos-app/pikos/releases/download/v0.5.1/pikos-cli-0.5.1-aarch64-apple-darwin.tar.gz"
      sha256 "a48676c2f3e7b223e973f9ed121a8a15415e4e3f7bf46447521d40bf7283a765"
    end
    on_intel do
      url "https://github.com/pikos-app/pikos/releases/download/v0.5.1/pikos-cli-0.5.1-x86_64-apple-darwin.tar.gz"
      sha256 "a2438573c66d10dd4b63417cfc69170d9ce695542afb6528c64f852e54ef4a63"
    end
  end

  # Nested inside `on_intel` rather than sitting directly in `on_linux`, which
  # current Homebrew refuses to parse. Only x86_64 is published.
  on_linux do
    on_intel do
      url "https://github.com/pikos-app/pikos/releases/download/v0.5.1/pikos-cli-0.5.1-x86_64-unknown-linux-gnu.tar.gz"
      sha256 "b11003fb3d197b6fc51d7ef1b60129dab937d65ba957d21b14e3a33879013ee8"
    end
  end

  def install
    libexec.install "bin/pikos"
    libexec.install "bridge"
    # Pinned rather than left to the binary's relative lookup, which resolves
    # against the real executable path and would miss the bridge if Homebrew's
    # bin entry were ever followed differently.
    (bin/"pikos").write_env_script libexec/"pikos",
                                   PIKOS_BRIDGE_JS: libexec/"bridge/bridge.mjs"
    doc.install "README.md"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/pikos --version")
    # No workspace in the sandbox, so the failure is the expected one and the
    # exit code is the contract.
    output = shell_output("#{bin}/pikos --db #{testpath}/missing.db today 2>&1", 5)
    assert_match "No Pikos workspace found", output
  end
end
