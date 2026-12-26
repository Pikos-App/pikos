import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/**
 * Builds the release `pikos` binary, able to keep the run's clock, and names it in PIKOS_CLI_BIN, for a lane's global setup.
 * Built inside a test instead, the synchronous cargo call sat past Playwright's timeout, which
 * can't interrupt it, and on a loaded machine a test stalled for minutes and passed on retry.
 */
export function buildPikosCli(): void {
  if (process.env["PIKOS_CLI_BIN"]) return;

  execFileSync("cargo", ["build", "--release", "-p", "pikos-cli", "--features", "shifted-clock"], {
    cwd: ROOT,
    stdio: "ignore",
  });
  process.env["PIKOS_CLI_BIN"] = join(ROOT, "target/release/pikos");
}

/** The release `pikos` binary. CI builds it once per run; locally the lane's global setup does. */
export function pikosCli(): string {
  buildPikosCli();
  return process.env["PIKOS_CLI_BIN"]!;
}
