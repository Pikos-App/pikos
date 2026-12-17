import { after, describe, it } from "node:test";

import { RuleTester } from "eslint";

import rule from "./no-bare-outline-none.js";

RuleTester.afterAll = after;
RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    parserOptions: { ecmaFeatures: { jsx: true } },
    sourceType: "module",
  },
});
const bare = [{ messageId: "bareOutlineNone" }];

tester.run("no-bare-outline-none", rule, {
  invalid: [
    { code: '<button className="rounded focus:outline-none" />', errors: bare },
    { code: '<button className="rounded outline-none" />', errors: bare },
    { code: '<div className="focus-visible:outline-none" />', errors: bare },
    { code: 'cn("rounded focus:outline-none", isOn && "text-sm")', errors: bare },
    { code: "const c = `rounded ${size} focus:outline-none`;", errors: bare },
    { code: '<button className="hover:outline-none outline-none" />', errors: bare },
    { code: '<button className="outline-none focus-ring-thing" />', errors: bare },
  ],
  valid: [
    '<button className="rounded focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" />',
    '<button className="outline-none focus-visible:ring-[3px]" />',
    '<button className="outline-none focus-ring" />',
    '<button className="outline-none focus:border-primary/60" />',
    '<div className="outline-none focus-within:ring-2" />',
    "const c = `rounded ${size} focus:outline-none focus-visible:ring-2`;",
    '<input className="bg-transparent outline-none" />',
    '<textarea className={cn("outline-none", big && "text-lg")} />',
    '<button className="rounded" />',
  ],
});
