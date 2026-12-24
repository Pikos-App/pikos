import assert from "node:assert/strict";
import { test } from "node:test";

import { screenReviewProblem, unsettledReviewProblem } from "./check-screen-review.mjs";

const record = { desktop: { commit: "aaaaaaaaaa", date: "2026-11-26" } };
const nothingChanged = () => [];

test("a review of this very commit passes", () => {
  assert.equal(
    screenReviewProblem(record, "desktop", "aaaaaaaaaa", () => assert.fail()),
    null
  );
});

test("a review of an earlier commit passes when no screen file changed since", () => {
  assert.equal(screenReviewProblem(record, "desktop", "bbbbbbbbbb", nothingChanged), null);
});

test("a screen file changed since the review refuses the release and names it", () => {
  const problem = screenReviewProblem(record, "desktop", "bbbbbbbbbb", () => [
    "apps/desktop/src/App.tsx",
  ]);
  assert.match(problem, /1 file\(s\) a person sees changed/);
  assert.match(problem, /apps\/desktop\/src\/App\.tsx/);
});

test("a review on a commit outside this history refuses the release", () => {
  assert.match(
    screenReviewProblem(record, "desktop", "bbbbbbbbbb", () => null),
    /isn't in this branch's history/
  );
});

test("no review for the platform refuses the release", () => {
  assert.match(
    screenReviewProblem(record, "ios", "bbbbbbbbbb", nothingChanged),
    /no ios screen review/
  );
  assert.match(
    screenReviewProblem(null, "desktop", "bbbbbbbbbb", nothingChanged),
    /no desktop screen review/
  );
});

test("a finding nobody settled refuses the release and names it", () => {
  const review = {
    before: "v0.5.1",
    open: [
      { finding: "| bug | Today | a |", settled: "C12" },
      { finding: "| blocker | Icons | b |" },
    ],
  };
  assert.match(unsettledReviewProblem(review, "desktop"), /^1 finding\(s\) .*Icons/);
  review.open[1].settled = "fixed";
  assert.equal(unsettledReviewProblem(review, "desktop"), null);
});

test("a desktop review that skipped the last release's screens refuses the release", () => {
  assert.match(unsettledReviewProblem({ before: "", open: [] }, "desktop"), /last release/);
  assert.equal(unsettledReviewProblem({ before: "", open: [] }, "ios"), null);
});

test("a review from before findings were listed refuses the release", () => {
  assert.match(unsettledReviewProblem({ before: "v0.5.1" }, "desktop"), /doesn't list/);
});
