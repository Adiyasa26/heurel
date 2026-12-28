import { describe, expect, it } from "vite-plus/test";

import {
  formatDayAwareTimestamp,
  formatUpcomingAt,
  formatUpcomingTimestamp,
} from "./timestampFormat";

describe("timestamps in an explicit time zone", () => {
  // 23:00 UTC on July 1 is 7 PM on July 1 in New York, whatever the host zone.
  const now = Date.parse("2026-07-01T23:00:00.000Z");
  const zone = "America/New_York";

  it("picks relative days from the calendar in that zone", () => {
    expect(formatUpcomingTimestamp("2026-07-02T00:30:00.000Z", "12-hour", now, zone)).not.toMatch(
      /tomorrow/,
    );
    expect(formatUpcomingTimestamp("2026-07-02T05:30:00.000Z", "12-hour", now, zone)).toMatch(
      /^tomorrow at /,
    );
    expect(formatDayAwareTimestamp("2026-07-01T03:30:00.000Z", "12-hour", now, zone)).toMatch(
      /^yesterday at /,
    );
  });

  it("formats upcoming times phrased to follow a verb", () => {
    expect(formatUpcomingAt("2026-07-02T00:30:00.000Z", "24-hour", now, zone)).toMatch(
      /^at 20[:.]30$/,
    );
    expect(formatUpcomingAt("2026-07-02T05:30:00.000Z", "24-hour", now, zone)).toMatch(
      /^tomorrow at 0?1[:.]30$/,
    );
    expect(formatUpcomingAt("2026-07-04T15:40:00.000Z", "24-hour", now, zone)).toMatch(
      /^on .+ at 11[:.]40$/,
    );
  });
});
