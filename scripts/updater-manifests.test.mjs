import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const { endpoints } = JSON.parse(read("apps/desktop/src-tauri/tauri.conf.json")).plugins.updater;
const asked = endpoints.map((url) => url.split("/").at(-1));

test("the app asks for its own manifest first, and falls back to the one older copies read", () => {
  assert.deepEqual(asked, ["update.json", "latest.json"]);
});

test("a release uploads every manifest the app asks for", () => {
  const [, step] = read(".github/workflows/release.yml").split(
    "- name: Upload the updater manifests to release"
  );
  const uploaded = step
    .split("files: |")[1]
    .split("\n")
    .map((line) => line.trim());

  for (const file of asked) assert.ok(uploaded.includes(file), `${file} is not uploaded`);
});
