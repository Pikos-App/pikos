import { afterEach, beforeEach } from "vitest";

/**
 * Runs the enclosing describe's tests with the viewer in `zone`. A scenario worked out for one
 * viewer, like "Tokyo's 08:00 is the day before in UTC", pins that viewer here, since the suites
 * also run in UTC+14 to catch a day worked out in the wrong zone.
 */
export function pinViewerZone(zone: string) {
  let saved: string | undefined;

  beforeEach(() => {
    saved = process.env["TZ"];
    process.env["TZ"] = zone;
  });

  afterEach(() => {
    process.env["TZ"] = saved;
  });
}
