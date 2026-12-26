import { after, describe, it } from "node:test";

import { RuleTester } from "eslint";

import rule from "./no-relative-typed-date.js";

RuleTester.afterAll = after;
RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { ecmaVersion: 2022, sourceType: "module" } });
const relativeDay = [{ messageId: "relativeDay" }];
const noYear = [{ messageId: "noYear" }];

const inTest = (body) => `test("t", async ({ app }) => { ${body} });`;

tester.run("no-relative-typed-date", rule, {
  invalid: [
    { code: inTest('await quickAdd(app, "review tomorrow");'), errors: relativeDay },
    { code: inTest('await quickAdd(app, "bravo @tomorrow at 9am");'), errors: relativeDay },
    { code: inTest('await quickAdd(app, "water the plants yesterday");'), errors: relativeDay },
    { code: inTest('await quickAdd(app, "book the venue in 10 days");'), errors: relativeDay },
    { code: inTest('await quickAdd(app, "ship it next week");'), errors: relativeDay },
    { code: inTest('await quickAdd(app, "call mum next friday");'), errors: relativeDay },
    { code: inTest('await quickAdd(app, "Call the bank wed 10am");'), errors: relativeDay },
    { code: inTest('await quickAdd(app, "summit from Mon to Wed");'), errors: relativeDay },
    { code: inTest('await quickAdd(app, "dinner tonight");'), errors: relativeDay },
    { code: inTest('await quickAdd(app, "run today evening");'), errors: relativeDay },
    { code: inTest('await input.fill("Lunch with Sam thursday 1pm");'), errors: relativeDay },
    { code: inTest('await app.keyboard.type("Water the plants tomorrow");'), errors: relativeDay },
    { code: inTest('await page.keyboard.type("fri 4pm");'), errors: relativeDay },
    { code: inTest('await field.pressSequentially("tomorrow");'), errors: relativeDay },
    { code: inTest("await quickAdd(app, `${title} tomorrow`);"), errors: relativeDay },
    { code: inTest('await quickAdd(app, "review tomorrow every monday");'), errors: relativeDay },
    { code: inTest('await quickAdd(app, "review Dec 28");'), errors: noYear },
    { code: inTest('await quickAdd(app, "trip Dec 28-31");'), errors: noYear },
    { code: inTest('await quickAdd(app, "offsite Dec 28 through 31");'), errors: noYear },
    { code: inTest('await quickAdd(app, "party on 28 December");'), errors: noYear },
    { code: inTest('await quickAdd(app, "rent 12/28");'), errors: noYear },
    { code: inTest('await quickAdd(app, "rent on the 24th");'), errors: noYear },
    { code: inTest("await quickAdd(app, `Week end review Dec 20 at ${time}`);"), errors: noYear },
    { code: inTest("await quickAdd(app, `review Dec 20 ${time}`);"), errors: noYear },
    {
      code: 'test("t", async ({ page }) => { await page.clock.install({ time }); });\ntest("u", async ({ app }) => { await quickAdd(app, "review tomorrow"); });',
      errors: relativeDay,
    },
  ],
  valid: [
    inTest('await quickAdd(app, "ship release notes @today");'),
    inTest('await quickAdd(app, "Review today 3pm");'),
    inTest('await quickAdd(app, "Sprint planning today at 10am");'),
    inTest('await quickAdd(app, "standup every monday at 9am");'),
    inTest('await quickAdd(app, "yoga every other tuesday");'),
    inTest('await quickAdd(app, "gym every mon, wed and fri");'),
    inTest('await quickAdd(app, "Stand-up every Monday/Thursday at 9am");'),
    inTest('await quickAdd(app, "standup every day at 9am");'),
    inTest('await quickAdd(app, "practice piano every monday at 3pm for 4 weeks");'),
    inTest('await quickAdd(app, "review Dec 28, 2026");'),
    inTest('await quickAdd(app, "review Dec 28 2026 at 10am");'),
    inTest('await quickAdd(app, "trip Dec 28-31, 2026");'),
    inTest('await quickAdd(app, "party 28 December 2026");'),
    inTest('await quickAdd(app, "review 2026-12-28");'),
    inTest("await quickAdd(app, `Week end review ${day} at 10am`);"),
    inTest("await input.fill(`trip Mar 10-13, ${year}`);"),
    inTest("await input.fill(`review Mar 10, ${year} at 9am`);"),
    inTest("await quickAdd(app, `dentist ${await typedDate(app, 1)} at 2pm`);"),
    inTest('await quickAdd(app, "sunscreen and saturation tests");'),
    inTest('await quickAdd(app, "plan mondays");'),
    inTest('await quickAdd(app, "font size test");'),
    inTest('await palette.fill("alpha");'),
    inTest("await quickAdd(app, text);"),
    inTest('expect(chip).toHaveText("Tomorrow");'),
    inTest('await app.getByRole("button", { name: "Tomorrow" }).click();'),
    inTest('await app.getByText("Dec 28").click();'),
    inTest('await page.clock.install({ time }); await quickAdd(page, "Call the bank wed 10am");'),
    inTest('await page.clock.setFixedTime(t); await input.fill("review Dec 28");'),
    'test.describe("pinned", () => { test.beforeEach(async ({ page }) => { await page.clock.install({ time }); }); test("t", async ({ app }) => { await quickAdd(app, "review tomorrow"); }); });',
    'test.beforeEach(async ({ page }) => { await page.clock.setSystemTime(t); });\ntest("t", async ({ app }) => { await quickAdd(app, "review tomorrow"); });',
  ],
});
