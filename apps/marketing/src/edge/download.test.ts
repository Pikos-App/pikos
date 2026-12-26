import { describe, expect, it } from "vitest";

import { downloadResponse } from "./download";

describe("downloadResponse", () => {
  it("sends each installer to its own file on the newest release", () => {
    const files = {
      appimage: "Pikos-linux-x86_64.AppImage",
      deb: "Pikos-linux-x86_64.deb",
      mac: "Pikos-macos-universal.dmg",
    };
    for (const [installer, file] of Object.entries(files)) {
      const response = downloadResponse(installer);
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe(
        `https://github.com/pikos-app/pikos/releases/latest/download/${file}`
      );
    }
  });

  it("refuses a name that is not an installer, including inherited ones", () => {
    for (const name of ["windows", "toString", "__proto__"]) {
      expect(downloadResponse(name).status).toBe(404);
    }
  });
});
