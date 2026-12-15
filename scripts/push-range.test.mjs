import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const LIB = join(dirname(fileURLToPath(import.meta.url)), "lib/push-range.sh");
const root = mkdtempSync(join(tmpdir(), "push-range-"));
after(() => rmSync(root, { force: true, recursive: true }));

// Run from a git hook, GIT_INDEX_FILE and the like point at the real repo, and a throwaway repo's
// commits would land in its index. None of them may reach the git this test runs.
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_AUTHOR_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
};
const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const write = (cwd, path, text) => {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), text);
};
const commit = (cwd, path, text) => {
  write(cwd, path, text);
  git(cwd, "add", "-A");
  git(cwd, "commit", "-qm", path);
};

let n = 0;
/** A clone of a remote holding main, and a beta branch one Rust change ahead of it. */
function repo() {
  const dir = join(root, String(n++));
  git(root, "init", "-q", "--bare", `${dir}.git`);
  git(root, "clone", "-q", `${dir}.git`, dir);
  commit(dir, "crates/lib.rs", "a");
  git(dir, "push", "-q", "origin", "HEAD:main");
  git(dir, "checkout", "-qb", "beta");
  commit(dir, "crates/lib.rs", "b");
  git(dir, "push", "-q", "origin", "beta");
  return dir;
}

/** The files the hook would gate for the branch checked out in `dir`, and whether it would skip. */
function gated(dir) {
  const range = execFileSync("sh", ["-c", `. "${LIB}"; push_range`], {
    cwd: dir,
    encoding: "utf8",
    env,
  }).trim();
  const files = range ? git(dir, "diff", "--name-only", range).split("\n").filter(Boolean) : null;
  return { files, skips: files !== null && onlyDocsAndCi(files) };
}
const onlyDocsAndCi = (paths) => {
  try {
    execFileSync("sh", ["-c", `. "${LIB}"; only_docs_and_ci`], { input: paths.join("\n") });
    return true;
  } catch {
    return false;
  }
};

test("a branch's first push from beta gates its own commits, not beta's lead over main", () => {
  const dir = repo();
  git(dir, "checkout", "-qb", "ci-only");
  commit(dir, ".github/workflows/x.yml", "w");
  assert.deepEqual(gated(dir), { files: [".github/workflows/x.yml"], skips: true });
});

test("a code change off beta still runs the gates, on its own files", () => {
  const dir = repo();
  git(dir, "checkout", "-qb", "code");
  commit(dir, "crates/other.rs", "c");
  assert.deepEqual(gated(dir), { files: ["crates/other.rs"], skips: false });
});

test("a push after rebasing onto a beta that moved gates only the rebased commits", () => {
  const dir = repo();
  git(dir, "checkout", "-qb", "tracked");
  commit(dir, ".github/workflows/t.yml", "t");
  git(dir, "push", "-q", "-u", "origin", "tracked");
  git(dir, "checkout", "-q", "beta");
  commit(dir, "crates/new.rs", "r");
  git(dir, "push", "-q", "origin", "beta");
  git(dir, "checkout", "-q", "tracked");
  commit(dir, ".github/workflows/u.yml", "u");
  git(dir, "rebase", "-q", "beta");
  assert.deepEqual(gated(dir), {
    files: [".github/workflows/t.yml", ".github/workflows/u.yml"],
    skips: true,
  });
});

test("new commits on two remote commits fall back to where the branch left main", () => {
  const dir = repo();
  git(dir, "checkout", "-qb", "main2", "origin/main");
  commit(dir, "main.txt", "m");
  git(dir, "push", "-q", "origin", "HEAD:main");
  git(dir, "checkout", "-qb", "merged", "beta");
  commit(dir, ".github/workflows/z.yml", "z");
  git(dir, "merge", "-q", "--no-edit", "-s", "ours", "origin/main");
  const { files, skips } = gated(dir);
  assert.ok(files.includes("crates/lib.rs"), "beta's Rust change is in the fallback range");
  assert.equal(skips, false);
});

test("only docs and CI files skip; anything else, or nothing, runs the gates", () => {
  assert.equal(onlyDocsAndCi(["docs/a.md", ".github/workflows/ci.yml", "LICENSE"]), true);
  assert.equal(onlyDocsAndCi([".github/actions/x/action.yml", "notes.txt"]), true);
  assert.equal(onlyDocsAndCi([".github/workflows/ci.yml", "scripts/build.sh"]), false);
  assert.equal(onlyDocsAndCi([".husky/pre-push"]), false);
  assert.equal(onlyDocsAndCi(["docs/.github/x.yml"]), false);
  assert.equal(onlyDocsAndCi([]), false);
});

const prBranchesOnly = (...remoteRefs) => {
  const lines = remoteRefs.map((ref) => `refs/heads/x ${"a".repeat(40)} ${ref} ${"0".repeat(40)}`);
  try {
    execFileSync("sh", ["-c", `. "${LIB}"; pr_branches_only`], { input: lines.join("\n") });
    return true;
  } catch {
    return false;
  }
};

test("a pull request's branch pushes light; main, a release branch, a tag or nothing keep the full gate", () => {
  assert.equal(prBranchesOnly("refs/heads/fix/sync-retry"), true);
  assert.equal(prBranchesOnly("refs/heads/feat/ios-search", "refs/heads/ci/cache"), true);
  assert.equal(prBranchesOnly("refs/heads/main"), false);
  assert.equal(prBranchesOnly("refs/heads/feat/1.0.0-beta.2"), false);
  assert.equal(prBranchesOnly("refs/heads/fix/x", "refs/heads/feat/1.0.0"), false);
  assert.equal(prBranchesOnly("refs/tags/v1.0.0"), false);
  assert.equal(prBranchesOnly(), false);
});
