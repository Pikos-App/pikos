import { execFileSync } from "node:child_process";

import { pikosCli } from "./cli";
import { testNow } from "./clock";
import { test as appTest, bridgeCall, expect, flushWrites, quickAdd, typedDate } from "./fixtures";

/** Longer than any step here takes, and far short of the edges a run could land on. */
const A_FEW_MINUTES = 5 * 60_000;

appTest("the page keeps the run's clock, and its own timers", async ({ app }) => {
  const page = await app.evaluate(() => ({
    at: Date.now(),
    fromCall: Date.parse(Date()),
    fromNew: new Date().getTime(),
    isDate: new Date() instanceof Date,
    typed: new Date("2020-02-29T12:00:00Z").toISOString(),
  }));

  for (const read of [page.at, page.fromCall, page.fromNew])
    expect(Math.abs(read - testNow().getTime())).toBeLessThan(A_FEW_MINUTES);
  expect(page.isDate).toBe(true);
  expect(page.typed).toBe("2020-02-29T12:00:00.000Z");
});

appTest("the writer and the CLI keep the page's clock", async ({ app, storage }) => {
  appTest.skip(storage !== "bridge", "the mock has no writer of its own");
  await quickAdd(app, "Water the ferns today");
  await quickAdd(app, `Buy more soil ${await typedDate(app, 1)}`);
  await flushWrites(app);

  await appTest.step("the writer stamps a page with the run's day", async () => {
    const pages = await bridgeCall<{ createdAt: string }[]>(app, "list_pages");
    expect(pages).toHaveLength(2);
    for (const { createdAt } of pages)
      expect(Math.abs(Date.parse(createdAt) - testNow().getTime())).toBeLessThan(A_FEW_MINUTES);
  });

  await appTest.step("the CLI's today leaves out the page due the day after", async () => {
    const db = await bridgeCall<string>(app, "bridge_workspace_path");
    const today = JSON.parse(
      execFileSync(pikosCli(), ["--db", db, "--json", "today"], { encoding: "utf8" })
    ) as { title: string }[];
    expect(today.map((page) => page.title)).toEqual(["Water the ferns"]);
  });
});
