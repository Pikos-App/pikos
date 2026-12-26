import assert from "node:assert/strict";
import { test } from "node:test";

import { nextBase, readReview, reviewProblem } from "./check-diff-review.mjs";

const answered = "- [x] **A tag is lost.** `a.ts:1` → fixed";
const review = (...lines) => readReview(["## `v1..aaa` · 2026-12-25", "", ...lines].join("\n"));
const here = () => true;
const unchanged = () => [];
const problem = (read, changed = unchanged) => reviewProblem(read, "v1", here, changed);

test("a release nobody read, or read for another release, waits", () => {
  assert.match(problem(readReview("")), /nobody has read what changed since v1/);
  assert.match(reviewProblem(review(answered), "v2", here, unchanged), /since v2/);
  assert.match(
    reviewProblem(review(answered), "v1", () => false, unchanged),
    /nobody has read/
  );
});

test("a finding holds the release until it's ticked and says what came of it", () => {
  assert.match(problem(review("- [ ] **A tag is lost.** `a.ts:1`")), /1 finding.*A tag is lost/);
  assert.match(problem(review("- [x] **A tag is lost.** `a.ts:1`")), /1 finding/);
  assert.equal(problem(review(answered, "  Its detail, on a line of its own.")), null);
  assert.equal(problem(review("No findings.")), null);
});

test("app code changed since the last read holds the release, and only it is read next", () => {
  const twice = review(answered, "", "## `aaa..bbb` · 2026-12-26", "", "No findings.");
  assert.equal(nextBase(twice, "v1", here), "bbb");
  assert.match(
    problem(twice, (commit) => (commit === "bbb" ? ["apps/desktop/src/App.tsx"] : [])),
    /1 file.*read at bbb.*App\.tsx/
  );
});
