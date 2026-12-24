import { describe, expect, it } from "vitest";

import { caldavSendsPasswordInClear } from "./caldavIdentity";

describe("caldavSendsPasswordInClear", () => {
  it("is true for plain http to another host, on a LAN or not", () => {
    expect(caldavSendsPasswordInClear("http://nas.local/dav")).toBe(true);
    expect(caldavSendsPasswordInClear("  HTTP://192.168.1.20:5232  ")).toBe(true);
    expect(caldavSendsPasswordInClear("http://caldav.example.com")).toBe(true);
  });

  it("is false for https, a bare host, this machine, or something unparseable", () => {
    expect(caldavSendsPasswordInClear("https://caldav.example.com")).toBe(false);
    expect(caldavSendsPasswordInClear("caldav.example.com")).toBe(false);
    expect(caldavSendsPasswordInClear("http://localhost:5232")).toBe(false);
    expect(caldavSendsPasswordInClear("http://127.0.0.1:5232")).toBe(false);
    expect(caldavSendsPasswordInClear("http://[::1]:5232")).toBe(false);
    expect(caldavSendsPasswordInClear("http://")).toBe(false);
  });
});
